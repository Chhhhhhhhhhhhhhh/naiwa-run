// 官网电影级滚动动效实测（Playwright，本地运行：node website/tests/motion-smoke.mjs）
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && fs.existsSync('E:\\playwright-browsers')) {
  process.env.PLAYWRIGHT_BROWSERS_PATH = 'E:\\playwright-browsers';
}
const { chromium } = require('playwright');

const SITE_DIR = path.resolve(import.meta.dirname, '..');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff2': 'font/woff2', '.txt': 'text/plain',
};

function startServer() {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    let rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html';
    if (rel.includes('..')) { res.writeHead(403); res.end(); return; }
    const fp = path.join(SITE_DIR, rel);
    fs.readFile(fp, (err, data) => {
      if (err) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(data);
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, origin: `http://127.0.0.1:${server.address().port}` })));
}

async function mockOffline(page) {
  await page.route('https://raw.githubusercontent.com/**', r => r.fulfill({ status: 404, body: '' }));
  await page.route('https://waitaoxiao985.github.io/**', r => r.fulfill({ status: 404, body: '' }));
}

async function main() {
  const { server, origin } = await startServer();
  const browser = await chromium.launch({ headless: true, args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  const passed = [];
  const ok = label => { passed.push(label); console.log('  ✔ ' + label); };
  try {
    /* 1. 桌面端：首屏逐字入场 + 显影 + 胶片横向推进 + 章节/进度条 + 更新卡片 */
    {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      const errors = [];
      page.on('pageerror', err => errors.push(String(err && err.message || err)));
      await mockOffline(page);
      await page.goto(`${origin}/index.html`, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => window.__siteMotionReady === true, null, { timeout: 10000 });
      await page.waitForTimeout(1800);

      const boot = await page.evaluate(() => ({
        chars: document.querySelectorAll('#hero-title .char').length,
        titleOpacity: getComputedStyle(document.getElementById('hero-title')).opacity,
        heroShotOpacity: getComputedStyle(document.querySelector('.hero-shot')).opacity,
        lenis: document.documentElement.classList.contains('lenis'),
        btnTransform: getComputedStyle(document.querySelector('.hero-actions .btn')).transform,
        hintTop: Math.round(document.getElementById('ua-hint').getBoundingClientRect().top),
        btnBottom: Math.round(document.querySelector('.hero-actions .btn').getBoundingClientRect().bottom),
      }));
      assert.ok(boot.chars >= 8, `hero title should be split into chars, got ${boot.chars}`);
      assert.equal(boot.titleOpacity, '1');
      assert.equal(boot.heroShotOpacity, '1');
      assert.equal(boot.lenis, true, 'Lenis smooth scroll should be active');
      assert.ok(boot.btnTransform === 'none' || /matrix\(1, 0, 0, 1, 0, 0\)/.test(boot.btnTransform), `button should settle at y=0, got ${boot.btnTransform}`);
      assert.ok(boot.hintTop > boot.btnBottom, 'UA hint must not overlap download buttons');
      ok('首屏标题逐字入场、按钮/实机图落位正确，Lenis 平滑滚动启用');

      const shotsTop = await page.evaluate(() => document.getElementById('shots').getBoundingClientRect().top + window.scrollY);
      await page.evaluate(y => window.scrollTo(0, y + 10), shotsTop);
      await page.waitForTimeout(1100);
      const start = await page.evaluate(() => ({
        pin: document.querySelectorAll('.pin-spacer').length,
        pos: getComputedStyle(document.getElementById('shots')).position,
        index: document.getElementById('film-index').textContent,
        active: document.querySelector('.chapter-item.is-active')?.getAttribute('data-chapter-dot'),
        railDark: document.querySelector('.chapter-rail').classList.contains('is-dark'),
      }));
      assert.equal(start.pin, 1, 'desktop film strip should pin the shots section');
      assert.equal(start.pos, 'fixed');
      assert.equal(start.active, 'shots');
      assert.equal(start.railDark, true, 'chapter rail should invert on dark cinema section');
      await page.evaluate(() => window.scrollBy(0, 700));
      await page.waitForTimeout(1000);
      const mid = await page.evaluate(() => ({
        track: getComputedStyle(document.getElementById('film-track')).transform,
        index: document.getElementById('film-index').textContent,
        bar: document.getElementById('film-progress').style.transform,
      }));
      assert.ok(!/matrix\(1, 0, 0, 1, 0, 0\)/.test(mid.track), `film track should translate horizontally, got ${mid.track}`);
      assert.notEqual(mid.index, start.index, 'film index should advance');
      assert.ok(/scaleX\(0\.\d+\)/.test(mid.bar), `film progress bar should advance, got ${mid.bar}`);
      ok('实机画面钉住并横向推进，帧号/进度条/章节高亮同步');

      for (const [id, chapter] of [['download', 'download'], ['updates', 'updates'], ['faq', 'faq']]) {
        const top = await page.evaluate(sectionId => document.getElementById(sectionId).getBoundingClientRect().top + window.scrollY, id);
        await page.evaluate(y => window.scrollTo(0, y + 40), top);
        await page.waitForTimeout(1100);
        const state = await page.evaluate(sectionId => ({
          revealed: document.querySelectorAll(`#${sectionId} [data-reveal].is-revealed`).length,
          total: document.querySelectorAll(`#${sectionId} [data-reveal]`).length,
          hidden: [...document.querySelectorAll(`#${sectionId} [data-reveal]`)].filter(el => getComputedStyle(el).opacity === '0').length,
          active: document.querySelector('.chapter-item.is-active')?.getAttribute('data-chapter-dot'),
          cards: [...document.querySelectorAll('#release-list .release-card')].map(c => getComputedStyle(c).opacity),
        }), id);
        assert.ok(state.revealed >= 1 && state.hidden === 0, `${id} reveal failed: ${JSON.stringify(state)}`);
        assert.equal(state.active, chapter, `${id} chapter dot mismatch`);
        if (id === 'updates') assert.ok(state.cards.length >= 1 && state.cards.every(o => o === '1'), 'dynamic release cards must be revealed');
      }
      ok('下载/更新/问答逐段显影，动态发布记录卡片同步显影，章节指示正确');

      await page.click('.site-nav a[href="#download"]');
      await page.waitForTimeout(1800);
      const anchor = await page.evaluate(() => ({
        top: Math.round(document.getElementById('download-title').getBoundingClientRect().top),
        header: Math.round(document.querySelector('.site-header').getBoundingClientRect().height),
        active: document.querySelector('.chapter-item.is-active')?.getAttribute('data-chapter-dot'),
      }));
      assert.ok(anchor.top > anchor.header, `anchor scroll must leave heading below sticky header: ${JSON.stringify(anchor)}`);
      assert.equal(anchor.active, 'download');
      ok('导航锚点经 Lenis 平滑滚动并避开吸顶导航');
      assert.deepEqual(errors, [], `desktop page errors: ${errors.join('; ')}`);
      await page.close();
    }

    /* 2. 移动端：不钉住、纵向逐帧显影、无横向溢出 */
    {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
      const errors = [];
      page.on('pageerror', err => errors.push(String(err && err.message || err)));
      await mockOffline(page);
      await page.goto(`${origin}/index.html`, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => window.__siteMotionReady === true, null, { timeout: 10000 });
      await page.waitForTimeout(800);
      const before = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        pins: document.querySelectorAll('.pin-spacer').length,
        rail: getComputedStyle(document.querySelector('.chapter-rail')).display,
        track: getComputedStyle(document.getElementById('film-track')).transform,
      }));
      assert.equal(before.overflow, 0, 'mobile must not overflow horizontally');
      assert.equal(before.pins, 0, 'mobile should not pin film section');
      assert.equal(before.rail, 'none');
      await page.evaluate(() => document.getElementById('shots').scrollIntoView());
      await page.waitForTimeout(1000);
      const frames = await page.evaluate(() => [...document.querySelectorAll('.film-frame')].map(f => ({ opacity: getComputedStyle(f).opacity, top: f.getBoundingClientRect().top })));
      assert.ok(frames.some(f => f.opacity === '1' && f.top < 844), `first mobile frame should reveal on scroll: ${JSON.stringify(frames)}`);
      assert.deepEqual(errors, [], `mobile page errors: ${errors.join('; ')}`);
      ok('移动端降级为纵向逐帧显影，无横向溢出、无钉住抖动');
      await page.close();
    }

    /* 3. 减少动态效果：跳过全部动效且内容完全可见 */
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', err => errors.push(String(err && err.message || err)));
      await mockOffline(page);
      await page.goto(`${origin}/index.html`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(500);
      const r = await page.evaluate(() => ({
        ready: window.__siteMotionReady,
        lenis: document.documentElement.classList.contains('lenis'),
        hidden: [...document.querySelectorAll('[data-reveal]')].filter(el => getComputedStyle(el).opacity === '0').length,
        heroOpacity: getComputedStyle(document.querySelector('.hero-copy')).opacity,
        chars: document.querySelectorAll('#hero-title .char').length,
      }));
      assert.equal(r.ready, 'reduced');
      assert.equal(r.lenis, false);
      assert.equal(r.hidden, 0);
      assert.equal(r.heroOpacity, '1');
      assert.equal(r.chars, 0, 'reduced motion should not split headline into animated chars');
      assert.deepEqual(errors, [], `reduced-motion page errors: ${errors.join('; ')}`);
      ok('prefers-reduced-motion 下零动效、零隐藏内容');
      await ctx.close();
    }

    console.log(`\nMOTION_SMOKE_OK: ${passed.length} groups passed.`);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(err => {
  console.error('\nMOTION_SMOKE_FAIL:', err && err.stack || err);
  process.exit(1);
});
