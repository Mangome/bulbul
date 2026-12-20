import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { createServer } from 'vite';
import { browserEngine } from './browser.mjs';

const engine = browserEngine();
const server = await createServer({
  server: { host: '127.0.0.1', port: 0, strictPort: true, hmr: false },
});
let browser;
const output = 'temp/qa';
mkdirSync(output, { recursive: true });
try {
  await server.listen();
  const channel = process.env.QA_BROWSER || (process.platform === 'win32' ? 'msedge' : undefined);
  browser = await engine.launch({ channel, headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  page.setDefaultTimeout(4000);
  const wait = (ms) => page.waitForTimeout(ms);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const key = (value) => page.keyboard.press(value);
  const photo = (hash) => page.locator('[data-photo="' + hash + '"]');
  const shot = async (name) => {
    await wait(270);
    await page.screenshot({ path: output + '/' + name + '.png' });
  };
  // Render the actual React entry. Only the native boundary is substituted.
  await page.addInitScript(
    ({ sample }) => {
      const callbacks = new Map(),
        listeners = new Map();
      const fixtures = [12, 1, 4].map((n, i) => {
        const hashes = Array.from({ length: n }, (_, j) => i + '-' + j);
        return {
          id: [80, 7, 119][i],
          name: '分组 ' + i,
          imageCount: n,
          avgSimilarity: 95,
          representativeHash: hashes[0],
          pictureHashes: hashes,
          pictureNames: hashes.map((h) => 'DSC_' + h + '.NEF'),
          picturePaths: [],
        };
      });
      const meta = Object.fromEntries(
        fixtures.flatMap((g) =>
          g.pictureHashes.map((hash) => [
            hash,
            {
              imageWidth: hash.startsWith('2-') ? 478 : 1500,
              imageHeight: hash.startsWith('2-') ? 850 : 1000,
              orientation: 1,
              focusScore: hash === '1-0' ? null : 73 + Number(hash.split('-')[1]),
              focusScoreMethod: hash === '1-0' ? 'Undetected' : 'BirdRegion',
              detectionBboxes:
                hash === '1-0' ? [] : [{ x1: 0.32, y1: 0.15, x2: 0.57, y2: 0.38, confidence: 0.9 }],
              histogramR: [1, 2, 3],
              histogramG: [],
              histogramB: [],
            },
          ]),
        ),
      );
      let next = 0;
      window.qa = {
        exports: [],
        pickers: 0,
        opened: [],
        emit: (event, payload) => {
          for (const id of listeners.get(event) ?? []) callbacks.get(id)?.({ event, payload, id });
        },
      };
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback(fn) {
          callbacks.set(++next, fn);
          return next;
        },
        unregisterCallback(id) {
          callbacks.delete(id);
        },
        convertFileSrc: (path) => path,
        async invoke(cmd, args = {}) {
          switch (cmd) {
            case 'plugin:event|listen': {
              if (!listeners.has(args.event)) listeners.set(args.event, new Set());
              listeners.get(args.event).add(args.handler);
              return args.handler;
            }
            case 'plugin:event|unlisten':
              return listeners.get(args.event)?.delete(args.eventId);
            case 'get_folder_info':
              return { name: '晨间观鸟', path: args.path, imageCount: 17, fileCount: 17 };
            case 'process_folder':
              window.qa.opened.push(args.folderPath);
              if (args.folderPath === '/qa/离线') throw Error('找不到目录');
              if (args.folderPath === '/qa/空白') return { groups: [], totalImages: 0 };
              if (args.folderPath === '/qa/取消') {
                return new Promise((resolve) => { window.qa.finish = resolve; });
              }
              if (args.folderPath.endsWith('另一目录')) {
                const pictureHashes = Array.from({ length: 1000 }, (_, i) => 'large-' + i);
                return {
                  groups: [
                    {
                      ...fixtures[0],
                      pictureHashes,
                      pictureNames: pictureHashes,
                      representativeHash: pictureHashes[0],
                      imageCount: 1000,
                    },
                  ],
                  totalImages: 1000,
                };
              }
              return { groups: fixtures, totalImages: 17 };
            case 'get_batch_metadata':
              return meta;
            case 'get_image_url':
              return sample
                ? args.hash.startsWith('2-')
                  ? '/temp/qa/bird1.jpg'
                  : '/temp/qa/bird0.jpg'
                : '/src/assets/app-icon.png';
            case 'plugin:fs|exists':
              return !!sessionStorage.settings;
            case 'plugin:fs|read_text_file':
              return Array.from(new TextEncoder().encode(sessionStorage.settings));
            case 'plugin:fs|write_text_file':
              sessionStorage.settings = new TextDecoder().decode(args);
              return;
            case 'cancel_processing':
              window.qa.emit('processing-progress', { state: 'cancelled' });
              window.qa.finish({ groups: [], totalImages: 0 });
              return;
            case 'plugin:updater|check':
              return null;
            case 'select_export_dir':
              return window.qa.cancel ? null : '/qa/out';
            case 'export_images': {
              window.qa.exports.push(args);
              const failed = window.qa.exports.length === 1 ? [args.hashes[0]] : [];
              return {
                failedHashes: failed,
                failedFiles: failed.map((h) => h + ' 读取失败'),
                exportedCount: args.hashes.length - failed.length,
                totalCount: args.hashes.length,
                targetDir: args.targetDir,
              };
            }
            case 'select_folder':
              window.qa.pickers++;
              if (sessionStorage.cancelPicker) return null;
              return sessionStorage.settings ? '/qa/另一目录' : '/qa/晨间观鸟';
            case 'plugin:app|version':
              return '0.0.0';
            case 'get_cache_size':
              return { totalSize: 0, fileCount: 0 };
            case 'regroup':
              window.qa.regroup = args;
              return { groups: fixtures.slice().reverse(), totalImages: 17 };
            default:
              return null;
          }
        },
      };
    },
    { sample: existsSync(output + '/bird0.jpg') && existsSync(output + '/bird1.jpg') },
  );
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port);
  await photo('0-0').waitFor();
  assert.equal(await page.evaluate(() => window.qa.pickers), 1);
  assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.settings).lastFolder), '/qa/晨间观鸟');
  await page.reload();
  await photo('0-0').waitFor();
  assert.equal(await page.evaluate(() => window.qa.pickers), 0);
  assert.deepEqual(await page.evaluate(() => window.qa.opened), ['/qa/晨间观鸟']);
  await page.waitForFunction(
    () =>
      document.querySelector('[data-photo] canvas')?.width > 0 &&
      document.querySelector('[data-photo] canvas')?.width !== 300,
  );
  const count = async (n) => assert.equal(await button('已选 ' + n).count(), 1);
  const current = async (side) =>
    page.locator('[data-side=' + side + '] [data-photo]').getAttribute('data-photo');
  const finder = page.locator('[data-finder]');
  const pose = () => finder.locator('i').getAttribute('style');
  await shot('initial');
  await button('单张查看').click();
  await page.locator('[data-mode="single"]').waitFor();
  await key('ArrowRight');
  await photo('0-1').waitFor();
  await key('Space');
  await button('已入选').waitFor();
  await shot('single');
  await page.mouse.move(400, 300);
  await page.locator('[data-quiet="true"]').waitFor({ state: 'attached' });
  await page.mouse.move(410, 300);
  await page.locator('[data-quiet="false"]').waitFor({ state: 'attached' });
  await key('d');
  await photo('1-0').waitFor();
  await key('a');
  await key('f');
  await count(1);
  await key('Control+z');
  await count(0);
  await key('f');
  await key('c');
  assert.equal(await current('left'), '0-0');
  await key('Escape');
  await photo('0-0').hover();
  await wait(380);
  assert.equal(await finder.count(), 0);
  await key('z');
  await finder.waitFor();
  await shot('zoomed');
  const box = await finder.boundingBox();
  await page.mouse.click(box.x + 36, box.y + 17);
  const begin = await pose();
  await page.mouse.move(box.x + 12, box.y + 7);
  await wait(330);
  await page.mouse.move(442, 260, { steps: 15 });
  assert.equal(await pose(), begin);
  await finder.locator('i').hover();
  await page.mouse.down();
  await page.mouse.move(box.x + 31, box.y + 12, { steps: 8 });
  await page.mouse.up();
  const moved = await pose();
  assert.notEqual(moved, begin);
  await page.mouse.move(426, 223, { steps: 18 });
  await page.mouse.wheel(0, 800);
  await wait(325);
  await photo('0-11').waitFor();
  assert.equal(await pose(), moved);
  await count(0);
  await page.evaluate(() =>
    window.qa.emit('focus-score-update', {
      hash: '0-11',
      score: 99,
      method: 'BirdRegion',
      detectionBboxes: [],
    }),
  );
  await wait(100);
  assert.equal(await pose(), moved);
  assert.ok(await page.locator('[data-viewport]').evaluate((el) => el.scrollTop > 0));
  await key('c');
  await key('ArrowLeft');
  await wait(270);
  assert.equal(await current('left'), '0-0');
  assert.equal(await current('right'), '0-11');
  await shot('comparison');
  // A trackpad scroll pans a pair, while a longer grid keeps native scrolling.
  const pairPoint = await pose();
  await photo('0-11').hover();
  await page.mouse.wheel(68, 40);
  await wait(200);
  assert.notEqual(await pose(), pairPoint);
  await page.mouse.down();
  await page.mouse.move(830, 290, { steps: 6 });
  await page.mouse.up();
  await count(0);
  await finder.waitFor();
  await button('固定右图').click();
  await wait(250);
  assert.equal(await current('left'), '0-11');
  await key('ArrowRight');
  assert.equal(await current('right'), '0-1');
  await key('Space');
  await count(1);
  await key('Escape');
  assert.equal(await finder.count(), 0);
  await key('Escape');
  await count(1);
  await key('d');
  assert.ok(await button('对比').isDisabled());
  await key('c');
  assert.equal(await page.locator('[data-side]').count(), 0);
  await key('z');
  await finder.waitFor();
  await key('Escape');
  await button('更多操作').click();
  await button('本组不留').click();
  await page.locator('nav [aria-label*="不留"]').waitFor();
  await key('Control+z');
  assert.equal(await page.locator('nav [aria-label*="不留"]').count(), 0);
  await key('d');
  await wait(260);
  await photo('2-0').click();
  await count(2);
  await button('已选 2').click();
  await shot('review');
  await button('取消入选 DSC_2-0.NEF').click();
  await count(1);
  await key('Control+z');
  await count(2);
  await button('更多操作').click();
  await button('清空已选…').click();
  await key('Escape');
  await count(2);
  await button('定位 DSC_0-1.NEF').click();
  await wait(250);
  assert.equal(await photo('0-1').getAttribute('aria-pressed'), 'true');
  await key('h');
  await page.getByRole('dialog', { name: '键盘快捷键' }).waitFor();
  await key('Control+a');
  await key('Escape');
  await count(2);
  await button('更多操作').click();
  await button('深色外观').click();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  await shot('dark');
  await page.mouse.move(236, 239);
  await page.mouse.wheel(0, -40);
  await photo('0-0').evaluate((el) => {
    const rect = el.getBoundingClientRect();
    el.dispatchEvent(
      new WheelEvent('wheel', {
        cancelable: true,
        bubbles: true,
        ctrlKey: true,
        clientX: rect.x + 130,
        clientY: rect.y + 90,
        deltaY: -86,
      }),
    );
  });
  await finder.waitFor();
  await key('Escape');
  await photo('0-0').evaluate((el) => {
    for (const name of ['gesturestart', 'gesturechange', 'gestureend']) {
      el.dispatchEvent(
        Object.assign(new Event(name, { cancelable: true, bubbles: true }), {
          clientX: 130,
          clientY: 140,
          scale: 2.5,
        }),
      );
    }
  });
  await finder.waitFor();
  await key('Escape');
  await page.evaluate(() => {
    window.qa.cancel = true;
  });
  await button('导出').click();
  await count(2);
  await page.evaluate(() => {
    window.qa.cancel = false;
  });
  await button('导出').click();
  await button('仅重试失败项').click();
  await page.waitForFunction(() => window.qa.exports.length === 2);
  const [first, last] = await page.evaluate(() => window.qa.exports);
  assert.deepEqual(first.hashes, ['0-1', '2-0']);
  assert.deepEqual(last.hashes, ['0-1']);
  assert.equal(last.targetDir, first.targetDir);
  await wait(615);
  await count(2);
  await button('更多操作').click();
  await button('设置').click();
  await page.getByRole('slider', { name: '相似度阈值' }).click();
  await page.waitForFunction(() => window.qa.regroup);
  await page.getByLabel('直方图开关').click();
  await button('关闭设置').click();
  await page.locator('[aria-label="RGB 直方图"]').first().waitFor();
  await page.locator('nav [aria-current=true][aria-label^="第 3 组"]').waitFor();
  await count(2);
  await wait(300);
  await button('更多操作').click();
  await button('分组总览').click();
  await page.locator('[data-filmstrip-index="0"]').click();
  await photo('2-0').waitFor();
  await key('Control+a');
  await count(5);
  await key('Control+z');
  await count(2);
  await button('已选 2').click();
  await button('更多操作').click();
  await button('清空已选…').click();
  await button('清空标记').click();
  await count(0);
  await key('Control+z');
  await count(2);
  await key('Escape');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 780, height: 620 });
  await key('z');
  await finder.waitFor();
  assert.equal(
    await page
      .locator('[data-photo] span')
      .first()
      .evaluate((el) => getComputedStyle(el).transitionDuration),
    '0s',
  );
  for (const size of [780, 540, 420]) {
    await page.setViewportSize({ width: size, height: 620 });
    await wait(125);
    assert.ok(await finder.isVisible());
    assert.ok(await page.locator('nav').evaluate((el) => el.scrollWidth <= el.clientWidth));
    assert.ok(await page.locator('header').evaluate((el) => el.scrollWidth <= el.clientWidth));
  }
  await key('Escape');
  await page.setViewportSize({ width: 1280, height: 800 });
  await button('更多操作').click();
  await button('切换目录').click();
  await button('已选 0').waitFor();
  await count(0);
  await key('Control+z');
  await count(0);
  await photo('large-0').waitFor();
  await page.locator('[data-viewport]').evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await photo('large-999').waitFor();
  assert.ok((await page.locator('[data-photo]').count()) < 25);
  await key('c');
  await key('ArrowLeft');
  await page.locator('nav [aria-current=true][aria-label="large-999"]').waitFor();
  assert.ok((await page.locator('nav [aria-current]').count()) < 25);
  assert.equal(await current('left'), 'large-0');
  assert.equal(await current('right'), 'large-999');
  await key('ArrowRight');
  await page.locator('nav [aria-current=true][aria-label="large-1"]').waitFor();
  await count(0);
  for (const [folder, message] of [['离线', '无法读取照片'], ['空白', '当前文件夹中没有可用照片'], ['取消', '已取消处理']]) {
    await page.evaluate((name) => {
      sessionStorage.settings = JSON.stringify({ lastFolder: '/qa/' + name });
    }, folder);
    await page.reload();
    if (folder === '取消') {
      await page.waitForFunction(() => Boolean(window.qa.finish));
      await key('Escape');
    }
    await page.getByText(message, { exact: false }).waitFor();
    assert.equal(await page.evaluate(() => window.qa.pickers), 0);
    assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.settings).lastFolder), '/qa/' + folder);
  }
  await page.evaluate(() => {
    sessionStorage.removeItem('settings');
    sessionStorage.cancelPicker = '1';
  });
  await page.reload();
  await page.getByText('也可以直接拖入照片文件夹').waitFor();
  assert.equal(await page.evaluate(() => window.qa.pickers), 1);
  await page.evaluate(() => {
    window.qa.emit('tauri://drag-drop', { paths: ['/qa/拖入'], position: { x: 50, y: 40 } });
  });
  await photo('0-0').waitFor();
  assert.deepEqual(await page.evaluate(() => window.qa.opened), ['/qa/拖入']);
  assert.deepEqual(errors, []);
  console.log(
    'PASS · 1000 帧首尾往返 / 窄屏 / 减少动态 / 设置重分组 / 全选 / 不留 / 短组平移 / 清空确认 / 12 帧跨屏 / 捏合两条路径 / 稳定定位 / 图钉 / 单帧 / 复核定位 / 撤销 / 导出取消与重试 / 目录隔离',
  );
} finally {
  await browser?.close();
  await server.close();
}
