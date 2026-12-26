// Exercise only an isolated development build and local copies of public samples.
// No QA entry point is added to the normal Vite config or the distributed app.
import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';

async function exercise({ folderPath, targetDir, empty, invalid, cancelled, damaged, count, testEyes }) {
  if (!window.__TAURI_INTERNALS__) return;
  const send = (data) => fetch('/__bulbul_qa', { method: 'POST', body: JSON.stringify(data) });
  const check = (condition, message) => {
    if (!condition) throw Error(message);
  };
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, label, timeout = 9000) => {
    const start = performance.now();
    while (!fn()) {
      if (performance.now() - start > timeout)
        throw Error(label + ' / ' + document.body.innerText.slice(0, 160));
      await pause(60);
    }
  };
  try {
    const api = window.__TAURI_INTERNALS__;
    const label = api.metadata.currentWindow.label;
    await send({ label });
    check(label === 'main', '应直接创建主窗口');
    const { useAppStore: app } = await import('/src/stores/useAppStore.ts');
    const { useSelectionStore: selection } = await import('/src/stores/useSelectionStore.ts');
    const { listen } = await import('/node_modules/@tauri-apps/api/event.js');
    const progress = new Set();
    let scores = 0,
      exported = 0;
    let scoringDone = false;
    await listen('processing-progress', ({ payload }) => {
      progress.add(payload.state);
      if (payload.state === 'focus_scoring' && payload.message === '合焦评分完成') scoringDone = true;
    });
    let firstScore;
    await listen('focus-score-update', ({ payload }) => {
      scores++;
      if (!firstScore) firstScore = payload;
    });
    await listen('export-progress', ({ payload }) => (exported = payload.current));
    const find = (selector) => document.querySelector(selector);
    const photo = (hash) => find('[data-photo="' + hash + '"]');
    const visible = (hash) =>
      photo(hash)?.querySelector('canvas')?.width > 0 &&
      photo(hash).querySelector('canvas').width !== 300;
    await until(() => find('[data-photo]'), '扫描与渲染', 160000);
    check((await api.invoke('get_current_folder')) === folderPath, '当前目录不一致');
    const { groups, totalImages } = app.getState();
    const hashes = groups.flatMap((g) => g.pictureHashes);
    await send({ groups: groups.map((g) => g.imageCount), totalImages, progress: [...progress] });
    check(totalImages === count && hashes.length === count, '混合目录总数不一致');
    await until(() => visible(hashes[0]), '首图未载入');
    async function detectionSnapshot() {
      const metadata = await api.invoke('get_batch_metadata', { hashes });
      return hashes.map((hash) => {
        const { focusScore, focusScoreMethod, detectionBboxes } = metadata[hash];
        return [focusScore, focusScoreMethod, detectionBboxes];
      });
    }
    if (sessionStorage.getItem('reopen')) {
      check(JSON.stringify(hashes) === sessionStorage.getItem('reopen'), '缓存重开改变照片顺序');
      check(!progress.has('analyzing'), '缓存重开重复分析');
      check(
        JSON.stringify(await detectionSnapshot()) === sessionStorage.getItem('detections'),
        '缓存重开后物种、检测框或合焦分数改变',
      );
      if (testEyes) {
        const { hash, point } = JSON.parse(sessionStorage.eyeCase);
        const after = await api.invoke('get_bird_eye', { hash });
        check(JSON.stringify(after) === JSON.stringify(point), '重开后眼点或评分改变');
        await send({ eyeReopened: after });
      }
      await send({ done: true, reopened: totalImages });
      return;
    }
    const meta = await api.invoke('get_batch_metadata', { hashes });
    const info = groups.flatMap((g, i) =>
      g.pictureHashes.map((hash, j) => ({ hash, i, name: g.pictureNames[j] })),
    );
    const raw = info.find((p) => p.name.toLowerCase().endsWith('.nef'));
    const portrait = info.find((p) => p.name === 'portrait.jpg');
    check(
      raw && portrait && meta[portrait.hash].imageWidth < meta[portrait.hash].imageHeight,
      '缺少竖幅或 NEF',
    );
    const original = await api.invoke('get_image_url', { hash: raw.hash, size: 'original' });
    const img = new Image();
    img.src = api.convertFileSrc(original);
    await img.decode();
    check(img.width > 600, 'NEF 未提取预览');
    const go = async (index) => {
      const first = groups[index].pictureHashes[0];
      document.querySelectorAll('nav [aria-current]')[index].click();
      await until(() => visible(first), '分组首图');
    };
    const large = groups.findIndex((g) => g.imageCount >= 12);
    check(large !== -1, '需要同组连拍');
    await go(large);
    const viewport = find('[data-viewport]');
    const seq = groups[large].pictureHashes;
    if (testEyes) {
      const eye = () => find('[aria-label="对齐鸟眼"]');
      const key = (key) => window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      const transform = (hash) => photo(hash)?.querySelector('span')?.style.transform ?? '';
      await until(() => eye()?.title.includes('12/12'), '连拍眼点', 120000);
      const hash = seq[0];
      const point = await api.invoke('get_bird_eye', { hash });
      check(Math.abs(point.x - 0.44) < 0.05 && Math.abs(point.y - 0.24) < 0.05, '翠鸟眼点偏移');
      check(Number.isInteger(point.focusScore) && point.focusScore > 0 && point.focusScore <= 100,
        '眼周评分超出范围');
      sessionStorage.eyeCase = JSON.stringify({ hash, point });
      eye().click();
      await until(() => transform(hash).includes('scale(4)'), '眼点未放大');
      check(photo(hash).querySelector('[data-best-eye]')?.textContent === '眼周 ' + point.focusScore,
        '眼周分显示不一致或并列时误标最高');
      const tx = transform(hash).match(/translate\(([-.0-9]+)%, ([-.0-9]+)%/);
      check(tx && Math.abs(+tx[1] - (0.5 - 4 * point.x) * 100) < 0.01 &&
        Math.abs(+tx[2] - (0.5 - 4 * point.y) * 100) < 0.01, '未对准眼点');
      key('c');
      await until(() => find('[data-mode="compare"]') && eye(), '进入对比');
      const pinned = transform(hash);
      key('ArrowRight');
      await until(() => find('[data-side="right"] [data-photo]')?.dataset.photo === seq[2], '候选未切换');
      check(pinned === transform(hash), '左侧参照移动');
      key('c');
      await until(() => find('[data-mode="grid"]'), '回到连拍');
      key('f');
      await until(() => find('[data-mode="single"]') && eye(), '进入单张');
      key('e');
      await until(() => transform(hash).includes('scale(4)'), '单张未对齐');
      key('Escape');
      await until(() => transform(hash).includes('scale(1)'), 'Esc 未恢复');
      key('f');
      await until(() => find('[data-mode="grid"]'), '退出单张');
      check(selection.getState().selectedCount === 0, '鸟眼操作改变选片');
      await send({ eyeGroup: seq.length, point, pinned });
    }
    photo(seq[0]).click();
    await until(() => selection.getState().selectedCount === 1, '连拍选片');
    const density = [...document.querySelectorAll('nav button')].find(
      (b) => b.textContent === '看大图',
    );
    check(density, '缺少密度切换');
    density.click();
    await pause(180);
    viewport.scrollTop = viewport.scrollHeight;
    await until(() => visible(seq.at(-1)), '长组末帧');
    check(viewport.scrollTop > 0, '未发生滚动');
    await go(raw.i);
    photo(raw.hash).click();
    await until(() => selection.getState().selectedCount === 2, '跨组选择');
    await go(portrait.i);
    await until(() => visible(portrait.hash), '竖幅渲染');
    const canvas = photo(portrait.hash).querySelector('canvas');
    check(canvas.height > canvas.width, '竖幅被翻转');
    const before = [...selection.getState().selectedHashes];
    const result = await api.invoke('regroup', { similarityThreshold: 99, timeGapSeconds: 2 });
    app.getState().setGroups(result.groups, result.totalImages);
    await pause(200);
    check(
      JSON.stringify(before) === JSON.stringify([...selection.getState().selectedHashes]),
      '重分组丢失选择',
    );
    Array.from(document.querySelectorAll('header button'))
      .find((el) => el.textContent.includes('已选'))
      .click();
    await until(() => find('[data-mode="review"]') && before.every(visible), '跨组复核');
    const emptyResult = await api.invoke('process_folder', { folderPath: empty });
    check(!emptyResult.groups.length, '空目录应无分组');
    let offline = false;
    try {
      await api.invoke('process_folder', { folderPath: invalid });
    } catch {
      offline = true;
    }
    check(offline, '离线目录应报错');
    const failures = await api.invoke('process_folder', { folderPath: damaged });
    check(!failures.groups.length && failures.failedPreviews?.length === 1, '损坏预览明细');
    let cancelling;
    const unlisten = await listen('processing-progress', ({ payload }) => {
      if (!cancelling && payload.state === 'processing')
        cancelling = api.invoke('cancel_processing');
    });
    const partial = await api.invoke('process_folder', { folderPath: cancelled }).catch((e) => {
      if (!String(e).includes('已取消')) throw e;
      return { groups: [] };
    });
    await cancelling;
    unlisten();
    check(cancelling && !partial.groups.length, '取消新目录未生效');
    check((await api.invoke('get_current_folder')) === folderPath, '回退目录不一致');
    check(
      before.every((h) => selection.getState().selectedHashes.has(h)),
      '目录回退丢失选片',
    );
    const output = await api.invoke('export_images', {
      hashes: [...before, 'missing-qa-photo'],
      targetDir,
    });
    await until(() => exported === 3, '导出进度');
    check(
      output.exportedCount === 2 &&
        output.failedHashes.length === 1 &&
        output.failedHashes[0] === 'missing-qa-photo',
      '导出统计',
    );
    await until(() => scores > 0, '后台评分', 60000);
    const currentMeta = await api.invoke('get_metadata', { hash: firstScore.hash });
    check(
      currentMeta.focusScore === firstScore.score &&
        currentMeta.focusScoreMethod === firstScore.method,
      '评分事件与后续元数据查询不一致',
    );
    await send({
      scoreConsistent: true,
      selected: before.map((h) => info.find((p) => p.hash === h).name),
      scores,
      exported,
      raw: [img.width, img.height],
      regroup: result.groups.length,
    });
    await until(() => scoringDone, '后台融合完成', 120000);
    const domestic = await detectionSnapshot();
    const noGrid = { minLat: 0, maxLat: 0, minLng: 0, maxLng: 0 };
    await api.invoke('reclassify', { ...noGrid, chinaPrior: false });
    const global = await detectionSnapshot();
    check(global.some(([, , boxes]) => boxes.some((b) => b.speciesName)), '未获得物种名');
    await api.invoke('reclassify', { minLat: 20.2, maxLat: 25.5, minLng: 109.7, maxLng: 117.3, chinaPrior: true });
    const local = await detectionSnapshot();
    const withoutSpecies = (rows) =>
      JSON.stringify(rows.map(([score, method, boxes]) => [
        score, method, boxes.map(({ x1, y1, x2, y2, confidence }) => [x1, y1, x2, y2, confidence]),
      ]));
    check(withoutSpecies(global) === withoutSpecies(local), '地域分类改变检测框或合焦分数');
    check(withoutSpecies(domestic) === withoutSpecies(global), '全国分类改变检测框或合焦分数');
    await api.invoke('reclassify', { ...noGrid, chinaPrior: false });
    check(JSON.stringify(await detectionSnapshot()) === JSON.stringify(global), '清空地域后未恢复全球分类');
    await api.invoke('reclassify', { ...noGrid, chinaPrior: true });
    const restored = JSON.stringify(await detectionSnapshot());
    check(restored === JSON.stringify(domestic), '未恢复默认全国分类');
    sessionStorage.setItem('detections', restored);
    sessionStorage.setItem('reopen', JSON.stringify(hashes));
    await pause(500);
    location.reload();
  } catch (e) {
    await send({ error: String(e), stack: e?.stack?.slice(0, 480) });
  }
}

assert.equal(process.platform, 'win32', '此脚本使用 Windows WebView2 开发版');
const samples = resolve(process.env.BULBUL_QA_SAMPLES || 'temp/qa');
const temp = mkdtempSync(join(tmpdir(), 'bulbul-qa-'));
const folderPath = join(temp, '连拍');
const targetDir = join(temp, 'export');
let server, child, timer, selected;
let trace = '';
try {
  mkdirSync(folderPath);
  mkdirSync(targetDir);
  const originals = new Map();
  function fixture(source, name) {
    copyFileSync(source, join(folderPath, name));
    originals.set(name, readFileSync(source));
    writeFileSync(join(targetDir, name), 'sentinel');
  }
  for (let i = 0; i < 12; i++)
    fixture(join(samples, 'bird0.jpg'), 'burst' + String(i).padStart(2, '0') + '.jpg');
  fixture(join(samples, 'bird1.jpg'), 'portrait.jpg');
  fixture(process.env.BULBUL_TEST_NEF || join(samples, 'nikon.NEF'), 'raw.NEF');
  let done, fail;
  const result = new Promise((resolve, reject) => {
    done = resolve;
    fail = reject;
  });
  const empty = join(temp, '空目录');
  mkdirSync(empty);
  const cancelled = join(temp, '中途取消'),
    damaged = join(temp, '预览损坏');
  mkdirSync(cancelled);
  mkdirSync(damaged);
  writeFileSync(join(damaged, 'bad.jpg'), 'not a photograph');
  for (let j = 0; j < 12; j++)
    copyFileSync(join(samples, 'bird0.jpg'), join(cancelled, j + '.jpg'));
  const config = JSON.stringify({
    folderPath,
    testEyes: process.env.BULBUL_TEST_EYES === '1',
    targetDir,
    empty,
    cancelled,
    damaged,
    invalid: join(temp, '不存在'),
    count: originals.size,
  });
  server = await createServer({
    server: { host: '127.0.0.1', port: 5180, strictPort: true, hmr: false },
    plugins: [
      {
        name: 'bulbul-desktop-qa',
        enforce: 'pre',
        // 只在隔离的测试 WebView 中读写设置，避免启动时读取或覆盖用户的目录。
        resolveId(id) {
          if (id === '@tauri-apps/plugin-fs') return '\0qa-settings';
        },
        load(id) {
          if (id === '\0qa-settings')
            return `
            export const BaseDirectory = { AppData: 0 };
            export const exists = async () => true;
            export const mkdir = async () => {};
            export const readTextFile = async () => sessionStorage.settings || ${JSON.stringify(JSON.stringify({ lastFolder: folderPath }))};
            export const writeTextFile = async (_, value) => { sessionStorage.settings = value };
          `;
        },
        transformIndexHtml() {
          return [
            { tag: 'script', attrs: { type: 'module', src: '/__bulbul_qa.js' }, injectTo: 'body' },
          ];
        },
        configureServer(server) {
          server.middlewares.use('/__bulbul_qa.js', (_, res) => {
            res.setHeader('Content-Type', 'text/javascript');
            res.end('(' + exercise.toString() + ')(' + config + ');');
          });
          server.middlewares.use('/__bulbul_qa', (req, res) => {
            let body = '';
            req.on('data', (chunk) => (body += chunk));
            req.on('end', () => {
              res.end('ok');
              try {
                const report = JSON.parse(body);
                console.log(report);
                if (report.selected) selected = report.selected;
                if (report.error) fail(Error(report.error));
                if (report.done) done();
              } catch (error) {
                fail(error);
              }
            });
          });
        },
      },
    ],
  });
  await server.listen();
  child = spawn(resolve('src-tauri/target/debug/bulbul.exe'), [], {
    windowsHide: true,
    cwd: resolve('src-tauri'),
    env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: join(temp, 'webview') },
  });
  for (const stream of [child.stdout, child.stderr])
    stream.setEncoding('utf8').on('data', (chunk) => {
      trace += chunk;
    });
  child.once('error', fail);
  child.once('exit', (code) => fail(Error('桌面程序提前退出 ' + code)));
  timer = setTimeout(() => fail(Error('桌面回归超时')), 240000);
  await result;
  assert.match(trace, /缓存全部命中/);
  assert.equal(selected.length, 2);
  assert.equal(readdirSync(targetDir).length, originals.size + selected.length);
  for (const [name, bytes] of originals) {
    assert.ok(readFileSync(join(folderPath, name)).equals(bytes), name);
    assert.equal(readFileSync(join(targetDir, name), 'utf8'), 'sentinel');
    if (selected.includes(name)) {
      const copy = name.replace(/(\.[^.]+)$/, '_1$1');
      assert.ok(readFileSync(join(targetDir, copy)).equals(bytes), copy);
    }
  }
  console.log(
    'PASS · Tauri / 真实预览 / 空与失败目录回退 / 滚动 / 跨组复核 / 重分组 / 导出逐字节一致 / 同名保护 / 地域重分类 / 识别缓存重开',
  );
} catch (error) {
  console.error(trace.slice(-1100));
  throw error;
} finally {
  clearTimeout(timer);
  if (child?.pid && child.exitCode === null && child.signalCode === null) {
    const exit = once(child, 'exit');
    child.kill();
    await exit;
  }
  await server?.close();
  if (dirname(temp) === tmpdir() && temp.startsWith(join(tmpdir(), 'bulbul-qa-')))
    await rm(temp, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 });
}
