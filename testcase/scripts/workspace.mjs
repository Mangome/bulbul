import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'vite';
import { browserEngine } from './browser.mjs';
import { reviewFixture } from './reviewFixture.mjs';

const output = 'temp/qa/workspace';
mkdirSync(output, { recursive: true });
const browser = await browserEngine().launch({
  channel: process.env.QA_BROWSER || (process.platform === 'win32' ? 'msedge' : undefined),
  headless: true,
  args: ['--no-proxy-server'],
});
const errors = [];
async function pageFor(url, options = {}, fixture = true) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, ...options });
  page.setDefaultTimeout(7000);
  page.on('pageerror', (err) => errors.push(err.message));
  if (fixture)
    await page.addInitScript(reviewFixture, { sample: true, sizes: [12, 1, 4, 3, 30, 2, 1] });
  await page.goto(url);
  await page.locator('[data-photo]').first().waitFor();
  await page.waitForFunction(() => document.querySelector('[data-photo] canvas')?.width > 300);
  return page;
}
const button = (p, name) => p.getByRole('button', { name, exact: true });
const shot = (p, name) => p.screenshot({ path: output + '/' + name + '.png' });
const key = (p, k) => p.keyboard.press(k);
async function checkSize(p, label) {
  await p.waitForTimeout(180);
  const over = await p.evaluate(() => {
    const vw = document.documentElement.clientWidth,
      vh = document.documentElement.clientHeight;
    const bad = [];
    for (const el of document.querySelectorAll(
      'header,nav,header button,nav button,section button',
    )) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || el.matches('[aria-current]')) continue;
      if (
        r.left < -0.6 ||
        r.top < -0.6 ||
        r.bottom > vh + 0.6 ||
        r.right > vw + 0.6 ||
        (el.matches('header,nav') && el.scrollWidth > el.clientWidth + 1)
      )
        bad.push(el.getAttribute('aria-label') || el.tagName);
    }
    return bad;
  });
  assert.deepEqual(over, [], label);
}
async function sample(page, legacy) {
  const metrics = await page.evaluate(async () => {
    const layer = document.querySelector('[data-viewport]');
    const edge = layer.getBoundingClientRect();
    const complete = [...layer.querySelectorAll('[data-photo]')].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.top >= edge.top - 0.1 && r.bottom <= edge.bottom + 0.1;
    }).length;
    const photo = layer.querySelector('[data-photo]');
    const elapsed = [];
    const frame = () => new Promise((done) => requestAnimationFrame(() => done()));
    for (let i = 0; i < 24; i++) {
      const t = performance.now();
      photo.click();
      await frame();
      await frame();
      if (photo.getAttribute('aria-pressed') !== String(i % 2 === 0)) throw Error('选片反馈不一致');
      elapsed.push(performance.now() - t);
    }
    elapsed.sort((a, b) => a - b);
    return {
      complete,
      scroll: layer.scrollHeight - layer.clientHeight,
      p95Ms: Math.round(elapsed[22]),
    };
  });
  console.log(legacy ? 'baseline' : 'workspace', metrics);
  if (!legacy) {
    assert.equal(metrics.complete, 12);
    assert.equal(metrics.scroll, 0);
    assert.ok(metrics.p95Ms <= 100, '选片反馈 P95 超过100ms');
  }
}
async function local(root, legacy) {
  const server = await createServer({
    root,
    plugins: legacy
      ? [
          {
            name: 'qa-reference-samples',
            configureServer(s) {
              s.middlewares.use((req, res, next) => {
                if (!['/temp/qa/bird0.jpg', '/temp/qa/bird1.jpg'].includes(req.url)) return next();
                res.setHeader('Content-Type', 'image/jpeg');
                res.end(readFileSync(req.url.slice(1)));
              });
            },
          },
        ]
      : [],
    server: {
      host: '127.0.0.1',
      port: 0,
      strictPort: true,
      hmr: false,
      fs: { allow: [process.cwd()] },
    },
  });
  await server.listen();
  try {
    const url = 'http://127.0.0.1:' + server.httpServer.address().port;
    const page = await pageFor(url);
    await sample(page, legacy);
    if (legacy) {
      await page.close();
      return;
    }
    const directions = await page.evaluate(async () => {
      const { decodeOriginal } = await import('/src/components/review/decodeOriginal.ts');
      const { paint } = await import('/src/components/review/Preview.tsx');
      const { orient } = await import('/src/components/review/geometry.ts');
      const canvas = document.createElement('canvas');
      canvas.width = 240;
      canvas.height = 160;
      const context = canvas.getContext('2d');
      const colors = ['#ff0000', '#00ff00', '#0000ff', '#ffffff'];
      colors.forEach((color, i) => {
        context.fillStyle = color;
        context.fillRect((i % 2) * 120, Math.floor(i / 2) * 80, 120, 80);
      });
      const raw = new Uint8Array(
        await (await new Promise((done) => canvas.toBlob(done, 'image/jpeg'))).arrayBuffer(),
      );
      const results = [];
      for (let o = 1; o <= 8; o++) {
        const exif = [
          255,
          225,
          0,
          34,
          69,
          120,
          105,
          102,
          0,
          0,
          73,
          73,
          42,
          0,
          8,
          0,
          0,
          0,
          1,
          0,
          18,
          1,
          3,
          0,
          1,
          0,
          0,
          0,
          o,
          0,
          0,
          0,
          0,
          0,
          0,
          0,
        ];
        const file = new Blob([raw.slice(0, 2), new Uint8Array(exif), raw.slice(2)], {
          type: 'image/jpeg',
        });
        const original = await decodeOriginal(file, o);
        const dest = document.createElement('canvas');
        paint(dest, original, o, 4096);
        original.close();
        const matches = colors.every((_, i) => {
          const point = orient({ x: (i % 2) * 0.5 + 0.25, y: Math.floor(i / 2) * 0.5 + 0.25 }, o);
          const rgb = dest
            .getContext('2d')
            .getImageData(dest.width * point.x, dest.height * point.y, 1, 1).data;
          return [0, 1, 2].every(
            (ch) =>
              rgb[ch] > (i === 3 || ch === i ? 240 : -1) &&
              rgb[ch] < (i === 3 || ch === i ? 256 : 15),
          );
        });
        if (matches && dest.width === (o >= 5 ? 160 : 240)) results.push(o);
      }
      return results;
    });
    assert.deepEqual(directions, [1, 2, 3, 4, 5, 6, 7, 8]);
    console.log('PASS EXIF 1-8');
    for (const [w, h, scale] of [
      [520, 460, 1],
      [920, 640, 1],
      [1280, 800, 1.25],
      [1280, 800, 1.5],
      [1920, 1080, 1],
    ]) {
      const p = await pageFor(url, {
        viewport: { width: Math.floor(w / scale), height: Math.floor(h / scale) },
        deviceScaleFactor: scale,
      });
      const label = w + 'x' + h + '-' + scale;
      for (const theme of ['light', 'dark']) {
        if (theme === 'dark') {
          await button(p, '更多操作').click();
          await button(p, '深色外观').click();
        }
        assert.equal(await p.locator('html').getAttribute('data-theme'), theme);
        await checkSize(p, label + theme);
        await shot(p, label + theme);
        await key(p, 'c');
        const left = p.locator('[data-side=left]');
        await p.waitForTimeout(275);
        const initial = await left.boundingBox();
        for (let j = 0; j < 10; j++) await key(p, 'ArrowRight');
        assert.equal(
          await p.locator('[data-side=right] [data-photo]').getAttribute('data-photo'),
          '0-11',
        );
        assert.deepEqual(await left.boundingBox(), initial);
        await key(p, 'z');
        await p.locator('[data-finder]').waitFor();
        await checkSize(p, label + '-pair');
        await key(p, 'Escape');
        await key(p, 'Escape');
      }
      await p.close();
      console.log('PASS', label);
    }
    await page.locator('nav [aria-label^="第 4 组"]').click();
    await key(page, 'z');
    await page.waitForFunction(() => document.querySelectorAll('[data-photo]').length === 6);
    await shot(page, 'short');
    await page.setViewportSize({ width: 800, height: 700 });
    await page.waitForTimeout(100);
    const shortRects = await page
      .locator('[data-photo]')
      .evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().toJSON()));
    for (const [i, rect] of shortRects.entries()) {
      for (const other of shortRects.slice(i + 1)) {
        assert.ok(
          rect.right <= other.left ||
            rect.left >= other.right ||
            rect.top >= other.bottom ||
            rect.bottom <= other.top,
          '短组局部重叠',
        );
      }
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await key(page, 'Escape');
    await key(page, 'd');
    await page.locator('[data-photo="4-0"]').waitFor();
    await page.locator('[data-viewport]').evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await page.locator('[data-photo="4-29"]').waitFor();
    const scrollBefore = await page.locator('[data-viewport]').evaluate((el) => el.scrollTop);
    assert.ok(scrollBefore > 0);
    await key(page, 'c');
    await page.locator('[data-side="right"]').waitFor();
    await page.waitForTimeout(250);
    await key(page, 'Escape');
    await page.locator('[data-photo="4-29"]').waitFor();
    // Check the settled layout as well as the first frame after leaving comparison.
    await page.waitForTimeout(250);
    assert.equal(
      await page.locator('[data-viewport]').evaluate((el) => el.scrollTop),
      scrollBefore,
    );
    await button(page, '回到当前帧').or(page.locator('[title="回到当前帧"]')).first().click();
    await page.locator('[data-photo="4-0"]').waitFor();
    await key(page, 'd');
    await key(page, 'c');
    assert.equal(await button(page, '下一张').count(), 0);
    await key(page, 'Escape');
    await key(page, 'h');
    const dialog = page.getByRole('dialog', { name: '键盘快捷键' });
    await dialog.waitFor();
    await key(page, 'Tab');
    await key(page, 'Shift+Tab');
    assert.ok(await dialog.evaluate((el) => el.contains(document.activeElement)));
    await key(page, 'Escape');
    await page.waitForTimeout(280);
    await button(page, '更多操作').focus();
    await key(page, 'Space');
    await button(page, '设置').focus();
    await key(page, 'Enter');
    await button(page, '关闭设置').waitFor();
    await key(page, 'Escape');
    await page.waitForTimeout(290);
    assert.equal(
      await page.evaluate(() => document.activeElement.getAttribute('aria-label')),
      '更多操作',
    );
    await page.close();
  } finally {
    await server.close();
  }
}
try {
  if (process.env.BULBUL_BASELINE && existsSync(process.env.BULBUL_BASELINE))
    await local(resolve(process.env.BULBUL_BASELINE), true);
  await local(process.cwd(), false);
  if (process.env.BULBUL_PREVIEW_URL) {
    const p = await pageFor(
      process.env.BULBUL_PREVIEW_URL,
      { viewport: { width: 412, height: 852 }, isMobile: true, hasTouch: true },
      false,
    );
    await checkSize(p, 'phone');
    await p.locator('[data-photo]').nth(0).tap();
    await p.locator('[data-photo]').nth(4).tap();
    await button(p, '已选 2').waitFor();
    await button(p, '对比').tap();
    await button(p, '定位放大').tap();
    const fixed = p.locator('[data-side=left] [data-photo]');
    const rect = await fixed.boundingBox();
    await fixed.tap({ position: { x: rect.width * 0.427, y: rect.height * 0.24 } });
    await p.locator('[data-finder]').waitFor();
    await button(p, '已选 2').waitFor();
    await checkSize(p, 'phone zoom');
    await shot(p, 'phone');
    await button(p, '恢复全图 (Z)').tap();
    const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    const session = await p.context().newCDPSession(p);
    for (const radius of [24, 48, 72, 0]) {
      await session.send('Input.dispatchTouchEvent', {
        type: radius === 24 ? 'touchStart' : radius ? 'touchMove' : 'touchEnd',
        touchPoints: radius
          ? [
              { x: center.x - radius, y: center.y, id: 1 },
              { x: center.x + radius, y: center.y, id: 2 },
            ]
          : [],
      });
    }
    await p.locator('[data-finder]').waitFor();
    await button(p, '已选 2').waitFor();
    await session.detach();
    console.log('PASS two-finger pinch');
    await button(p, '退出对比').tap();
    await button(p, '已选 2').tap();
    await p.locator('[data-photo]').first().tap();
    await button(p, '已选 1').waitFor();
    console.log('PASS phone');
    await p.close();
  }
  assert.deepEqual(errors, []);
  console.log('PASS · 亮暗 / 缩放 / 触控 / 焦点 / 连翻 / 三张同步 / 长组回位');
} finally {
  await browser.close();
}
