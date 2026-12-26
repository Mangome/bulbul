import { reviewFixture } from './reviewFixture.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { createServer } from 'vite';
import { browserEngine } from './browser.mjs';

const engine = browserEngine();
const server = await createServer({
  server: { host: '127.0.0.1', port: 0, strictPort: true, hmr: false },
});
let browser;
const output = process.env.BULBUL_QA_OUTPUT || 'temp/qa';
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
  const sample = existsSync('temp/qa/bird0.jpg') && existsSync('temp/qa/bird1.jpg');
  await page.addInitScript(reviewFixture, { sample });
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port);
  await photo('0-0').waitFor();
  assert.equal(await page.evaluate(() => window.qa.pickers), 1);
  assert.equal(
    await page.evaluate(() => JSON.parse(sessionStorage.settings).lastFolder),
    '/qa/晨间观鸟',
  );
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
  assert.equal(await page.locator('[data-frame]').count(), 12);
  const available = await page
    .locator('[data-viewport]')
    .evaluate((el) => [el.scrollHeight, el.clientHeight]);
  assert.equal(available[0], available[1]);
  await page.locator('button[aria-label="对齐鸟眼"][title*="2/12"]').waitFor();
  const eye = button('对齐鸟眼');
  const mark = photo('0-0').locator('b');
  await eye.hover();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('[data-photo="0-0"] b')).opacity === '1');
  assert.deepEqual(await mark.evaluate((el) => [el.style.left, el.style.top]), ['45%', '25%']);
  const eyeFrameStyle = () => mark.evaluate((el) => {
    const s = getComputedStyle(el);
    return [s.borderTopColor, s.borderRadius, s.width === s.height, s.backgroundColor, s.pointerEvents];
  });
  const frameStyle = await eyeFrameStyle();
  assert.deepEqual(frameStyle, ['rgb(0, 255, 64)', '0px', true, 'rgba(0, 0, 0, 0)', 'none']);
  const eyeWidth = (hash) => photo(hash).locator('b').evaluate((el) => el.offsetWidth);
  const initialWidth = await eyeWidth('0-0');
  assert.ok(initialWidth >= 14 && (await eyeWidth('0-1')) > initialWidth);
  await photo('0-1').hover();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('[data-photo="0-0"] b')).opacity === '0');
  assert.equal(await photo('0-1').locator('b').evaluate((el) => getComputedStyle(el).opacity), '1');
  await key('e');
  await finder.waitFor();
  const transform = (h) => photo(h).locator('span').first().evaluate((el) => el.style.transform);
  assert.equal(await transform('0-0'), 'translate(-130%, -50%) scale(4)');
  assert.equal(await transform('0-1'), 'translate(-150%, -50%) scale(4)');
  await photo('0-1').locator('[data-best-eye=true]').waitFor();
  assert.equal(await photo('0-1').locator('[data-best-eye=true]').innerText(), '眼周 78 · 最高');
  assert.equal(await photo('0-0').locator('[data-best-eye=false]').innerText(), '眼周 61');
  await shot('eyes');
  assert.equal(await page.locator('[aria-label="组内合焦最高"]').count(), 1);
  assert.deepEqual(await mark.evaluate((el) => [el.style.left, el.style.top]), ['50%', '50%']);
  assert.deepEqual(await eyeFrameStyle(), frameStyle);
  assert.ok((await eyeWidth('0-0')) > initialWidth);
  assert.ok((await eyeWidth('0-1')) > (await eyeWidth('0-0')));
  await count(0);
  await key('Escape');
  await finder.waitFor({ state: 'detached' });
  assert.equal(await eyeWidth('0-0'), initialWidth);
  await page.locator('nav [aria-label^="第 2 组"]').click();
  await page.locator('[data-eye-state=missing]').waitFor();
  assert.equal(await eye.getAttribute('aria-disabled'), 'true');
  // Verify a physical pointer press is inert even when the button can receive focus.
  const rect = await eye.boundingBox();
  await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await key('e');
  assert.equal(await finder.count(), 0);
  await button('查看选项').click();
  await button('自动对齐鸟眼').click();
  await key('Escape');
  await page.waitForFunction(() => JSON.parse(sessionStorage.settings).autoAlignEyes === true);
  await page.locator('nav [aria-label^="第 1 组"]').click();
  await finder.waitFor();
  assert.equal(await transform('0-0'), 'translate(-130%, -50%) scale(4)');
  await key('Escape');
  await page.reload();
  await finder.waitFor();
  await button('查看选项').click();
  assert.equal(await button('自动对齐鸟眼').getAttribute('aria-pressed'), 'true');
  await button('自动对齐鸟眼').click();
  await key('Escape');
  await page.waitForFunction(() => JSON.parse(sessionStorage.settings).autoAlignEyes === false);
  await key('Escape');
  await finder.waitFor({ state: 'detached' });
  await page.locator('nav [aria-label^="第 2 组"]').click();
  await key('Space');
  await count(1);
  await key('Control+z');
  await page.locator('nav [aria-label^="第 1 组"]').click();
  await photo('0-0').click();
  await photo('0-2').click();
  await key('c');
  assert.equal(await current('left'), '0-2');
  assert.equal(await current('right'), '0-0');
  await photo('0-2').click();
  await count(1);
  await key('Space');
  await count(0);
  await button('只看已选').click();
  await page.getByText('本组没有其他入选').waitFor();
  await button('看全组').first().click();
  await key('Escape');
  await key('ArrowLeft');
  await key('ArrowLeft');
  await button('单张').click();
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
  await page.locator('[data-mode="single"]').waitFor();
  await key('Escape');
  await button('看大图').click();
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
  const scores = page.getByRole('table', { name: '左侧固定参照与右侧候选评分' });
  await scores.getByRole('rowheader', { name: '合焦' }).waitFor();
  const scorePosition = await scores.boundingBox();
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
  await button('微调候选').click();
  const beforeLeft = await photo('0-0').locator('span').first().getAttribute('style');
  await photo('0-11').hover();
  await page.mouse.wheel(0, 64);
  await wait(140);
  assert.equal(await photo('0-0').locator('span').first().getAttribute('style'), beforeLeft);
  await button('重新联动').click();
  await button('交换参照图').click();
  await wait(250);
  assert.equal(await current('left'), '0-11');
  await key('ArrowRight');
  assert.equal(await current('right'), '0-1');
  assert.deepEqual(await scores.boundingBox(), scorePosition);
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
  await button('本组操作').click();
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
  await page.getByText('已取消', { exact: true }).waitFor();
  await count(1);
  await key('Control+z');
  await count(2);
  await button('清空已选…').click();
  await key('Escape');
  await count(2);
  await key('f');
  await page.locator('[data-mode="single"]').waitFor();
  await key('Escape');
  await page.locator('[data-mode="review"]').waitFor();
  await button('定位原组 DSC_0-1.NEF').click();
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
  await page.evaluate(() => {
    window.qa.low = '0-1';
  });
  await key('f');
  await button('仅中图 · 重试').waitFor();
  await page.evaluate(() => {
    window.qa.low = '';
  });
  await button('仅中图 · 重试').click();
  await page
    .getByText(/内嵌预览/)
    .first()
    .waitFor();
  await key('Escape');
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
    window.qa.decline = true;
    window.qa.emit('tauri://close-requested', {});
  });
  await page.waitForFunction(() => window.qa.confirms.some((m) => m.includes('尚未导出')));
  assert.equal(await page.evaluate(() => !!window.qa.closed), false);
  await page.evaluate(() => {
    window.qa.confirms = [];
    window.qa.decline = false;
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
  await page
    .getByText(/已复制 1 张 · 打开目录/)
    .first()
    .click();
  await page.waitForFunction(() => window.qa.receipt);
  await page.evaluate(() => {
    window.qa.slowExport = true;
  });
  await key('Control+e');
  await page.getByRole('status', { name: '正在复制原片' }).waitFor();
  await key('Space');
  await key('Control+e');
  await key('Control+o');
  assert.deepEqual(
    await page.evaluate(() => [window.qa.exports.length, window.qa.pickers]),
    [3, 0],
  );
  await page.evaluate(() => window.qa.finishExport());
  await page.getByRole('status', { name: '正在复制原片' }).waitFor({ state: 'hidden' });
  await count(2);
  await button('更多操作').click();
  await button('设置').click();
  await page.evaluate(() => { window.qa.updateError = true; });
  await button('检查更新').click();
  await page.getByText(/GitHub 最新正式版为 v0\.7\.15/).waitFor();
  assert.equal(await button('下载并安装').count(), 0);
  await button('查看正式发布页').waitFor();
  await page.evaluate(() => { window.qa.updateError = false; });
  await button('检查更新').click();
  await page.getByText('当前已是最新版本').waitFor();
  assert.equal(await button('查看正式发布页').count(), 0);
  await page.getByRole('slider', { name: '相似度阈值' }).click();
  await page.waitForFunction(() => window.qa.regroup);
  const slider = page.getByRole('slider', { name: '相似度阈值' });
  const applied = await slider.getAttribute('aria-valuenow');
  await page.evaluate(() => {
    window.qa.groupError = true;
  });
  await slider.press('ArrowRight');
  await page.getByText('重分组失败，已还原').first().waitFor();
  assert.equal(await slider.getAttribute('aria-valuenow'), applied);
  await page.evaluate(() => {
    window.qa.groupError = false;
  });
  await button('重试').click();
  await page
    .getByText(/保留 2 张入选/)
    .first()
    .waitFor();
  await page.getByLabel('直方图开关').click();
  await button('关闭设置').click();
  await page.locator('[aria-label="RGB 直方图"]').first().waitFor();
  await page.locator('nav [aria-current=true][aria-label^="第 3 组"]').waitFor();
  await count(2);
  await wait(300);
  await button('更多操作').click();
  await button('鸟种统计').click();
  const region = page.getByRole('button', { name: /拍摄地域/ });
  await region.click();
  await page.getByLabel('搜索地域').fill('不存在的地域');
  await page.getByText('没有匹配的地域').waitFor();
  await key('Escape');
  assert.ok(await region.evaluate((el) => el === document.activeElement));
  await region.click();
  await page.getByLabel('搜索地域').fill('广东');
  await page.getByRole('button', { name: /广东/ }).first().click();
  await page.waitForFunction(() => window.qa.region?.minLat > 0);
  await key('Escape');
  await button('更多操作').click();
  await button('鸟种统计').click();
  await page.getByRole('button', { name: /拍摄地域，广东/ }).waitFor();
  // 结果到达顺序与重分组后的拍摄顺序相反。预览和定位都应使用第一组的竖幅。
  await page.evaluate(() => {
    const box = {
      x1: 0.3, y1: 0.1, x2: 0.6, y2: 0.4, confidence: 0.9,
      speciesName: '普通翠鸟', speciesConfidence: 0.85,
    };
    for (const hash of ['0-0', '2-1']) {
      window.qa.emit('focus-score-update', {
        hash, score: 77, method: 'BirdRegion', detectionBboxes: [box, box],
      });
    }
  });
  const speciesRow = page.getByRole('button', { name: /普通翠鸟，2 张/ });
  await speciesRow.locator('canvas').waitFor();
  if (sample) {
    await page.waitForFunction(() => {
      const canvas = document.querySelector('button[aria-label^="普通翠鸟"] canvas');
      return canvas && canvas.height > canvas.width;
    });
  }
  await speciesRow.click();
  await page
    .locator('[data-frame="2-1"] [data-current="true"]')
    .getByText('DSC_2-1.NEF', { exact: true })
    .waitFor();
  await button('查看鸟种统计，普通翠鸟').click();
  await page.getByRole('button', { name: /普通翠鸟，2 张，已选 0 张/ }).waitFor();
  await key('Escape');
  await wait(270);
  await key('Space');
  await button('查看鸟种统计，普通翠鸟').click();
  await page.getByRole('button', { name: /普通翠鸟，2 张，已选 1 张/ }).waitFor();
  await key('Escape');
  await wait(270);
  await key('Control+z');
  await count(2);
  await button('分组总览').click();
  await page
    .getByRole('dialog', { name: '分组总览' })
    .getByRole('button', { name: /已选/ })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /第 1 组/ })
    .click();
  await photo('2-0').waitFor();
  await key('Control+a');
  await count(5);
  await key('Control+z');
  await count(2);
  await button('已选 2').click();
  await button('清空已选…').click();
  await button('清空标记').click();
  await count(0);
  await key('Control+z');
  await count(2);
  await key('Escape');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await button('更多操作').click();
  await button('设置').click();
  const settings = page.getByRole('dialog', { name: '设置' });
  await settings.waitFor();
  assert.equal(
    await settings.evaluate((el) => {
      const transform = getComputedStyle(el).transform;
      return transform === 'none' || new DOMMatrixReadOnly(transform).isIdentity;
    }),
    true,
  );
  await key('Escape');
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
  await page.evaluate(() => {
    window.qa.decline = true;
  });
  await key('Control+o');
  await page.waitForFunction(() => window.qa.confirms.length === 1);
  assert.equal(await page.evaluate(() => window.qa.opened.length), 1);
  await count(2);
  await page.evaluate(() => {
    window.qa.decline = false;
    window.qa.emit('tauri://drag-drop', { paths: ['/qa/离线'], position: { x: 1, y: 1 } });
  });
  await page.waitForFunction(() => window.qa.opened.at(-1) === '/qa/离线');
  await page
    .getByText(/读取失败，已保留/)
    .first()
    .waitFor();
  await count(2);
  await page.evaluate(() => {
    window.qa.destination = '/qa/取消';
  });
  await key('Control+o');
  await page.waitForFunction(() => !!window.qa.finish);
  await key('Escape');
  await page.waitForFunction(() => !document.querySelector('[data-mode]').inert);
  await count(2);
  await page.evaluate(() => {
    window.qa.destination = '';
  });
  await button('目录操作').click();
  await button('切换目录').click();
  await button('已选 0').waitFor();
  await count(0);
  await key('Control+z');
  await count(0);
  await photo('large-0').waitFor();
  const largeStart = Date.now();
  await page.locator('[data-viewport]').evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await photo('large-999').waitFor();
  const largeEnd = Date.now();
  assert.ok((await page.locator('[data-photo]').count()) < 25);
  await key('c');
  await key('ArrowLeft');
  await page.locator('nav [aria-current=true][aria-label="large-999"]').waitFor();
  assert.ok((await page.locator('nav [aria-current]').count()) < 25);
  assert.equal(await current('left'), 'large-0');
  assert.equal(await current('right'), 'large-999');
  await page.waitForFunction(() => window.qa.eyeCalls.includes('large-999'));
  console.log('千帧滚到底部耗时 ms', largeEnd - largeStart, '换到末帧时已发眼点请求',
    await page.evaluate(() => window.qa.eyeCalls.filter((h) => h.startsWith('large-')).length));
  assert.ok(await page.evaluate(() => window.qa.eyeCalls.filter((h) => h.startsWith('large-')).length < 50));
  await key('ArrowRight');
  await page.locator('nav [aria-current=true][aria-label="large-1"]').waitFor();
  await count(0);
  await page.evaluate(() => {
    sessionStorage.settings = JSON.stringify({ lastFolder: '/qa/晨间观鸟', autoAlignEyes: true });
    sessionStorage.waitEye = '1';
  });
  await page.reload();
  await page.locator('[data-eye-state=searching]').waitFor();
  await page.waitForFunction(() => window.qa.resume !== undefined);
  await key('Escape');
  await page.evaluate(() => {
    sessionStorage.removeItem('waitEye');
    window.qa.resume();
  });
  await page.locator('[data-eye-state=ready][title$="2/12 张"]').waitFor();
  assert.equal(await finder.count(), 0);
  await eye.click();
  await finder.waitFor();
  await page.evaluate(() => { sessionStorage.noEyeModel = '1'; });
  await page.reload();
  await page.locator('[data-eye-state=unavailable]').waitFor();
  assert.equal(await finder.count(), 0);
  assert.equal(await page.evaluate(() => window.qa.eyeCalls.length), 1);
  await key('c');
  await scores.getByRole('rowheader', { name: '合焦' }).waitFor();
  assert.equal(await scores.getByRole('rowheader', { name: '眼周' }).count(), 0);
  await key('Escape');
  await button('定位放大').click();
  await photo('0-0').click();
  await finder.waitFor();
  await count(0);
  await page.evaluate(() => { sessionStorage.removeItem('noEyeModel'); });
  for (const [folder, message] of [
    ['离线', '无法读取照片'],
    ['空白', '当前目录没有可用照片'],
    ['取消', '已取消处理'],
  ]) {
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
    assert.equal(
      await page.evaluate(() => JSON.parse(sessionStorage.settings).lastFolder),
      '/qa/' + folder,
    );
  }
  await page.evaluate(() => {
    sessionStorage.removeItem('settings');
    sessionStorage.cancelPicker = '1';
  });
  await page.reload();
  await page.getByText('拖入照片文件夹').waitFor();
  assert.equal(await page.evaluate(() => window.qa.pickers), 1);
  await page.evaluate(() => {
    window.qa.emit('tauri://drag-drop', { paths: ['/qa/拖入'], position: { x: 50, y: 40 } });
  });
  await photo('0-0').waitFor();
  assert.deepEqual(await page.evaluate(() => window.qa.opened), ['/qa/拖入']);
  assert.deepEqual(errors, []);
  console.log(
    'PASS · 12 帧整组 / 选片焦点 / 目录拒绝与回退 / 地域 / 高清重试 / 1000 帧首尾往返 / 窄屏 / 减少动态 / 设置重分组 / 全选 / 不留 / 短组平移 / 清空确认 / 12 帧跨屏 / 捏合两条路径 / 稳定定位 / 图钉 / 单帧 / 复核定位 / 撤销 / 导出取消与重试 / 目录隔离',
  );
} finally {
  await browser?.close();
  await server.close();
}
