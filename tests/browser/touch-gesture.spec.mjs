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

const rootDir = path.resolve(import.meta.dirname, '..', '..');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.glb': 'model/gltf-binary', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
};

function startServer() {
  const server = http.createServer((req, res) => {
    try {
      const u = new URL(req.url, 'http://127.0.0.1');
      let rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
      if (!rel) rel = 'index.html';
      if (rel.includes('..')) { res.writeHead(403); res.end(); return; }
      const fp = path.join(rootDir, rel);
      if (!fp.startsWith(rootDir) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream' });
      fs.createReadStream(fp).pipe(res);
    } catch (e) { res.writeHead(500); res.end(String(e)); }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, origin: `http://127.0.0.1:${server.address().port}` })));
}

async function main() {
  const { server, origin } = await startServer();
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--enable-webgl', '--ignore-gpu-blocklist',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    ],
  });
  const results = [];
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 1,
    });
    await context.route('https://fonts.googleapis.com/**', r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
    await context.route('**/update.json*', r => r.fulfill({ status: 503, body: '{}' }));
    await context.addInitScript(() => {
      try { localStorage.clear(); localStorage.setItem('naiwa-play-mode', 'classic'); } catch (e) {}
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(String(e?.message || e)));

    await page.goto(`${origin}/index.html?test=1`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__NAIWA_TEST__ && window.__NAIWA_TEST__.isBootReady() && !document.getElementById('btn-start').disabled, null, { timeout: 60000 });
    await page.click('#btn-start');
    await page.waitForFunction(() => G.state === 'intro' || G.state === 'play', null, { timeout: 15000 });
    if (await page.evaluate(() => G.state === 'intro')) {
      await page.click('#btn-intro-skip');
    }
    await page.waitForFunction(() => G.state === 'play', null, { timeout: 15000 });

    // 经典模式 + 冻结刷怪隔离障碍，挂载动作计数器
    await page.evaluate(() => {
      const T = window.__NAIWA_TEST__;
      T.freezeSpawn(true); T.noDraft(true);
      T.jumpToDistance(50);
      const nc = function () { G.grace = 4; };
      globalThis.crash = nc; try { crash = nc; } catch (e) {}
      window.__graceIv = setInterval(() => { if (G.state === 'play') { G.grace = Math.max(G.grace || 0, 3); G.invuln = 0; globalThis.crash = nc; } }, 60);
      // 防止本机桌面其他窗口短暂抢焦点触发游戏 blur 节能暂停导致测试时间静止
      window.dispatchEvent(new Event('focus'));
      window.__focusIv = setInterval(() => window.dispatchEvent(new Event('focus')), 300);
      window.__act = { laneMove: 0, jump: 0, slide: 0 };
      window.__djCalls = 0;
      const origAct = DirectorSys.onAction.bind(DirectorSys);
      DirectorSys.onAction = (kind, ...rest) => { if (window.__act[kind] !== undefined) window.__act[kind]++; return origAct(kind, ...rest); };
      const origDj = DirectorSys.tryDoubleJump.bind(DirectorSys);
      DirectorSys.tryDoubleJump = (...a) => { window.__djCalls++; return origDj(...a); };

      window.__fireTouch = function (type, active, changed) {
        const cv = renderer.domElement;
        const mk = p => new Touch({ identifier: p[0], target: cv, clientX: p[1], clientY: p[2], pageX: p[1], pageY: p[2], screenX: p[1], screenY: p[2], radiusX: 6, radiusY: 6, force: 1 });
        const a = active.map(mk), c = changed.map(mk);
        const ev = new TouchEvent(type, { bubbles: true, cancelable: true, touches: a, targetTouches: a, changedTouches: c });
        cv.dispatchEvent(ev);
      };
      window.__swipeSteps = async function (fromX, fromY, toX, toY, steps = 8, id = 1) {
        const sleep = ms => new Promise(r => setTimeout(r, ms));
        window.__fireTouch('touchstart', [[id, fromX, fromY]], [[id, fromX, fromY]]);
        for (let i = 1; i <= steps; i++) {
          const x = fromX + (toX - fromX) * (i / steps);
          const y = fromY + (toY - fromY) * (i / steps);
          window.__fireTouch('touchmove', [[id, x, y]], [[id, x, y]]);
          await sleep(12);
        }
        window.__fireTouch('touchend', [], [[id, toX, toY]]);
      };
      G.lane = 0;
    });
    await page.waitForTimeout(100);

    // 1) 核心回归：一次 260px 多步横滑，必须从 lane 0 只到 lane 1，绝不连变两道
    await page.evaluate(() => { G.lane = 0; window.__act.laneMove = 0; window.__act.jump = 0; });
    await page.evaluate(() => window.__swipeSteps(40, 600, 300, 600, 10, 1));
    await page.waitForTimeout(120);
    const s1 = await page.evaluate(() => ({ lane: G.lane, act: window.__act, py: G.py }));
    assert.equal(s1.lane, 1, `one long horizontal swipe must change exactly 1 lane (0->1), got lane=${s1.lane}`);
    assert.equal(s1.act.laneMove, 1, `laneMove action count must be 1, got ${s1.act.laneMove}`);
    assert.equal(s1.act.jump, 0, 'swipe end must NOT also trigger tap-jump');
    results.push('one long horizontal swipe changes exactly one lane and never tap-jumps');

    // 2) 抬手后新的一次反向长滑也只变一道（1 -> 0）
    await page.evaluate(() => { window.__act.laneMove = 0; });
    await page.evaluate(() => window.__swipeSteps(300, 600, 60, 600, 10, 2));
    await page.waitForTimeout(100);
    const s2 = await page.evaluate(() => ({ lane: G.lane, lm: window.__act.laneMove }));
    assert.equal(s2.lane, 0, `second fresh swipe must return 1 -> 0 (state=${await page.evaluate(() => G.state)}, lm=${s2.lm})`);
    assert.equal(s2.lm, 1, 'left swipe must fire laneMove once');
    results.push('reverse fresh swipe also changes exactly one lane');

    // 3) 微抖动 (<阈值) 不触发变道；另起一次纯同步快速点按（dur≈0ms）必跳且只跳一次
    await page.evaluate(() => { G.lane = 1; G.sprint = 0; G.sliding = 0; G.jumpBuffer = 0; for (const o of G.objects) { if (o.kind === 'power') o.resolved = true; } window.__act.laneMove = 0; window.__act.jump = 0; });
    await page.evaluate(() => {
      window.__fireTouch('touchstart', [[3, 195, 600]], [[3, 195, 600]]);
      for (const [dx, dy] of [[6, -3], [10, 4], [8, -5], [12, 2], [5, 6]]) {
        window.__fireTouch('touchmove', [[3, 195 + dx, 600 + dy]], [[3, 195 + dx, 600 + dy]]);
      }
    });
    const midJ = await page.evaluate(() => ({ lane: G.lane, act: { ...window.__act } }));
    assert.equal(midJ.act.laneMove, 0, 'micro jitter below threshold must not move lane');
    assert.equal(midJ.act.jump, 0, 'micro jitter before lift must not jump');
    assert.equal(midJ.lane, 1);
    // 抬起抖动手指并重置地面状态
    await page.evaluate(() => {
      window.__fireTouch('touchend', [], [[3, 200, 606]]);
      G.vy = 0; G.py = 0; G.grounded = true; G.jumpBuffer = 0; window.__act.jump = 0;
      window.__fireTouch('touchstart', [[30, 195, 600]], [[30, 195, 600]]);
      window.__fireTouch('touchend', [], [[30, 195, 600]]);
    });
    assert.equal(await page.evaluate(() => window.__act.jump), 1, 'short tap jumps exactly once');
    assert.equal(await page.evaluate(() => G.grounded), false, 'tap jump enters airborne state');
    results.push('micro jitter never swipes, short tap jumps once');

    // 4) 一次长上滑 (180px) 只触发一次起跳（固定地面采样，若误连调 doJump 计数必 >1）
    await page.evaluate(() => {
      window.__pinGround = setInterval(() => { G.py = 0; G.vy = 0; G.grounded = true; G.jumpBuffer = 0; }, 15);
      G.sprint = 0; G.sliding = 0; G.coyote = 0; G.jumping = false;
      window.__act.jump = 0; window.__djCalls = 0;
    });
    await page.evaluate(() => window.__swipeSteps(195, 620, 195, 440, 9, 4));
    const s4 = await page.evaluate(() => { clearInterval(window.__pinGround); return { jump: window.__act.jump, dj: window.__djCalls }; });
    assert.equal(s4.jump, 1, `long vertical swipe must start jump once, got ${s4.jump}`);
    assert.equal(s4.dj, 0, `long vertical swipe must NOT trigger double-jump branch from same finger, got ${s4.dj}`);
    results.push('one long vertical swipe jumps once without double-jump chaining');

    // 5) 悬空 touchmove（无 touchstart，模拟弹窗关闭找回旧触点）不得立即变道；抬手重按后恢复
    await page.evaluate(() => {
      window.__fireTouch('touchend', [], [[5, 195, 600]]);
      window.__act.laneMove = 0;
      window.__fireTouch('touchmove', [[99, 250, 600]], [[99, 250, 600]]);
      window.__fireTouch('touchmove', [[99, 340, 600]], [[99, 340, 600]]);
    });
    assert.equal(await page.evaluate(() => window.__act.laneMove), 0, 'recovered anchor without touchstart must not move lane immediately');
    await page.evaluate(() => window.__fireTouch('touchend', [], [[99, 340, 600]]));
    await page.evaluate(() => { G.lane = 0; });
    await page.evaluate(() => window.__swipeSteps(60, 600, 260, 600, 6, 100));
    assert.equal(await page.evaluate(() => G.lane), 1, 'fresh touchstart after recovery lock works normally');
    results.push('recovered touch anchor stays locked until finger lifted and re-pressed');

    assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join(' | ')}`);
    console.log('TOUCH_GESTURE_SPEC_OK:', JSON.stringify(results));
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
