// v1.8.2 恶性 Bug 修复专项回归：弹窗键盘/手柄穿透、空祝福池死锁、金牌误扣盾、后台 intro 裸跑、调试局吞任务奖、同种子挑战 RNG 污染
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
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.glb': 'model/gltf-binary',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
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
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(fp).pipe(res);
    } catch (e) { res.writeHead(500); res.end(String(e)); }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, origin: `http://127.0.0.1:${server.address().port}` })));
}

async function bootPage(context, origin, query = '?test=1') {
  const page = await context.newPage();
  page.__errors = [];
  page.on('pageerror', err => page.__errors.push(String(err && err.message || err)));
  await page.goto(`${origin}/index.html${query}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__NAIWA_TEST__ && window.__NAIWA_TEST__.isBootReady() && !document.getElementById('btn-start').disabled, null, { timeout: 120000, polling: 200 });
  await page.evaluate(() => {
    if (!window.__focusIv) window.__focusIv = setInterval(() => window.dispatchEvent(new Event('focus')), 250);
  });
  return page;
}

async function startAndEnterPlay(page) {
  await page.click('#btn-start');
  await page.waitForFunction(() => G.state === 'intro' || G.state === 'play', null, { timeout: 15000, polling: 100 });
  if (await page.evaluate(() => G.state === 'intro')) await page.click('#btn-intro-skip');
  await page.waitForFunction(() => G.state === 'play', null, { timeout: 15000, polling: 100 });
}

let passed = 0;
function ok(label) { passed += 1; console.log(`  ✔ [${passed}] ${label}`); }

async function main() {
  const { server, origin } = await startServer();
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    ],
  });

  try {
    /* 1. 菜单/暂停设置弹窗拦截键盘 Enter/Space/P 与手柄 Start，且开局自动关闭残留弹窗 */
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await bootPage(ctx, origin, '?test=1');
      await page.click('#btn-settings-menu');
      await page.waitForFunction(() => !document.getElementById('settings-modal').classList.contains('hidden'), null, { timeout: 5000, polling: 100 });
      await page.focus('#select-gfx-preset');
      await page.keyboard.press('Enter');
      await page.keyboard.press('Space');
      await page.keyboard.press('p');
      await page.keyboard.press('Escape');
      // Escape 被弹窗自己处理或拦截关闭均可，但绝不能在菜单底下触发开局
      const menuState = await page.evaluate(() => G.state);
      assert.equal(menuState, 'menu', `settings modal must block Enter/Space from starting run in menu, got ${menuState}`);
      // 重新打开设置测试手柄 Start 与暂停穿透
      await page.evaluate(() => { document.getElementById('btn-settings-menu').click(); });
      await page.waitForFunction(() => DirectorSys.isModalOpen(), null, { timeout: 5000, polling: 100 });
      await page.evaluate(() => {
        window.__gpPressed = false;
        navigator.getGamepads = () => [{ connected: true, index: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: window.__gpPressed && i === 9, value: window.__gpPressed && i === 9 ? 1 : 0 })) }];
        pollGamepad();
        window.__gpPressed = true;
        pollGamepad();
      });
      assert.equal(await page.evaluate(() => G.state), 'menu', 'gamepad Start must not act through settings modal');
      await page.click('#btn-settings-close');

      await startAndEnterPlay(page);
      await page.evaluate(() => togglePause());
      assert.equal(await page.evaluate(() => G.state), 'pause');
      await page.click('#btn-settings-pause');
      await page.waitForFunction(() => DirectorSys.isModalOpen(), null, { timeout: 5000, polling: 100 });
      await page.focus('#select-gfx-preset');
      await page.keyboard.press('Enter');
      await page.keyboard.press('p');
      await page.evaluate(() => { window.__gpPressed = false; pollGamepad(); window.__gpPressed = true; pollGamepad(); });
      assert.equal(await page.evaluate(() => G.state), 'pause', 'keyboard P / Enter and gamepad Start must not resume under open settings modal');

      // 暂停恢复路径：弹窗关闭后 togglePause 正常恢复 play
      await page.click('#btn-settings-close');
      await page.evaluate(() => togglePause());
      assert.equal(await page.evaluate(() => G.state), 'play', 'togglePause resumes cleanly once settings closed');

      // 回菜单后开着设置面板直接 startGame：开局清理器必须同步关闭弹窗与内部标记
      await page.evaluate(() => { togglePause(); showMenu(); });
      await page.waitForFunction(() => G.state === 'menu', null, { timeout: 5000, polling: 100 });
      await page.click('#btn-settings-menu');
      await page.waitForFunction(() => DirectorSys.isModalOpen(), null, { timeout: 5000, polling: 100 });
      await page.evaluate(() => startGame());
      await page.waitForFunction(() => G.state === 'intro' || G.state === 'play', null, { timeout: 10000, polling: 100 });
      const clean = await page.evaluate(() => ({ modal: DirectorSys.isModalOpen(), hidden: document.getElementById('settings-modal').classList.contains('hidden') }));
      assert.deepEqual(clean, { modal: false, hidden: true }, 'startGame closes lingering settings modal & flag cleanly');
      assert.deepEqual(page.__errors, [], 'no page errors in overlay test');
      await ctx.close();
      ok('overlay keyboard/gamepad isolation + startGame auto-closes blocking modals');
    }

    /* 2. P0 祝福池抽空不再进入 0 张卡的 draft 死锁，改为保底奶瓶并留在 play */
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await bootPage(ctx, origin, '?test=1');
      await startAndEnterPlay(page);
      const res = await page.evaluate(() => {
        const T = window.__NAIWA_TEST__;
        T.noDraft(true);
        const ids = ['spring_knees', 'greedy_mouth', 'near_miss_fan', 'roof_king', 'magnet_soul', 'ward_charge', 'combo_clock', 'smash_party', 'skill_battery', 'slow_coach', 'slide_pro', 'lucky_fountain'];
        for (const id of ids) T.grantBlessing(id, 2);
        for (const fid of ['ev_galaxy_straw', 'ev_showstopper', 'ev_endless_cut']) T.grantFusion(fid);
        T.noDraft(false);
        const beforeCoins = G.coins, beforeBottles = ShopSys.getBottles();
        const optionsReturned = T.forceDraft();
        for (let i = 0; i < 120; i++) update(1 / 60);
        return {
          state: G.state,
          draftOpen: DirectorSys.isDraftOpen(),
          overlayHidden: document.getElementById('draft-overlay').classList.contains('hidden'),
          rewardDelta: (G.coins - beforeCoins) + (ShopSys.getBottles() - beforeBottles),
          optionsReturned,
        };
      });
      assert.equal(res.state, 'play', `exhausted blessing pool must keep playing, got ${res.state}`);
      assert.equal(res.draftOpen, false);
      assert.equal(res.overlayHidden, true);
      assert.ok(res.rewardDelta >= 10, `fallback milestone bottles granted, delta=${res.rewardDelta}`);
      assert.equal(res.optionsReturned, null);
      assert.deepEqual(page.__errors, []);
      await ctx.close();
      ok('P0 exhausted blessing pool never softlocks into empty draft (grants fallback +10 bottles)');
    }

    /* 3. 金牌免死 throwObstacle({free:true}) 不误扣已有多层护盾 */
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      await ctx.addInitScript(() => {
        localStorage.setItem('naiwa-shop-v1', JSON.stringify({
          version: 1, bottles: 500, totalEarned: 500, totalSpent: 0, lastRunBottles: 0,
          counts: {}, armedBoosts: {}, levels: {},
          unlockedSkins: { skin_pass: true }, equippedSkins: { skin_pass: true },
        }));
      });
      const page = await bootPage(ctx, origin, '?test=1');
      await startAndEnterPlay(page);
      const res = await page.evaluate(() => {
        window.__NAIWA_TEST__.freezeSpawn(true);
        G.shield = 4; G.passUsed = false; G.invuln = 0; G.grace = 0; G.sprint = 0; G.jetDescent = 0; G.chaseActive = false;
        window.__NAIWA_TEST__.spawnParcelAt(G.lane, 2);
        window.__NAIWA_TEST__.spawnParcelAt(G.lane, 3);
        window.__NAIWA_TEST__.spawnParcelAt(G.lane, 4);
        const before = G.shield;
        crash();
        return { before, after: G.shield, passUsed: G.passUsed, state: G.state };
      });
      assert.equal(res.passUsed, true, 'pass save consumed');
      assert.equal(res.state, 'play', 'survived lethal hit via pass');
      assert.equal(res.after, res.before, `pass save must not drain stacked shields (before=${res.before}, after=${res.after})`);
      assert.deepEqual(page.__errors, []);
      await ctx.close();
      ok('pass-save throws obstacles free of charge (stacked shields preserved)');
    }

    /* 4. nativeBgSuspended 在 document.hidden=false 的半透明后台场景冻结 intro，回前台恢复 */
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await bootPage(ctx, origin, '?test=1');
      await page.click('#btn-start');
      await page.waitForFunction(() => G.state === 'intro', null, { timeout: 15000, polling: 100 });
      const bgRes = await page.evaluate(async () => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
        window.dispatchEvent(new Event('focus'));
        intro.t = (typeof INTRO_LENGTH !== 'undefined' ? INTRO_LENGTH : 4) - 0.05;
        window.dispatchEvent(new CustomEvent('naiwa-app-state', { detail: { isActive: false } }));
        const t0 = intro.t;
        await new Promise(r => setTimeout(r, 700));
        const stayedIntro = G.state === 'intro' && Math.abs(intro.t - t0) < 1e-6;
        window.dispatchEvent(new CustomEvent('naiwa-app-state', { detail: { isActive: true } }));
        return { stayedIntro, afterResumeState: G.state };
      });
      assert.equal(bgRes.stayedIntro, true, 'native background (document.hidden=false) must freeze intro timer & transition');
      await page.waitForFunction(() => G.state === 'play', null, { timeout: 8000, polling: 100 });
      assert.deepEqual(page.__errors, []);
      await ctx.close();
      ok('nativeBgSuspended freezes intro while backgrounded and resumes cleanly on foreground');
    }

    /* 5. ?start= 调试空降局真实推进距离时不推进每日导演单（保护任务奖励不被吞） */
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await bootPage(ctx, origin, '?test=1&start=1500');
      await startAndEnterPlay(page);
      const dailyRes = await page.evaluate(() => {
        try { crash = function () {}; } catch (e) {}
        globalThis.crash = function () {};
        window.__NAIWA_TEST__.freezeSpawn(true);
        const before = DirectorSys._debugState().daily;
        const pBefore = before.tasks.map(t => t.progress);
        const d0 = G.distance;
        for (let i = 0; i < 300; i++) { G.grace = 5; update(1 / 60); }
        const after = DirectorSys._debugState().daily;
        const pAfter = after.tasks.map(t => t.progress);
        return { distDelta: G.distance - d0, sameProgress: JSON.stringify(pBefore) === JSON.stringify(pAfter), pBefore, pAfter };
      });
      assert.ok(dailyRes.distDelta > 20, `run actually advanced in debug start (delta=${dailyRes.distDelta})`);
      assert.equal(dailyRes.sameProgress, true, `debug ?start= run must not consume/advance daily task rewards (${dailyRes.pBefore} -> ${dailyRes.pAfter})`);
      assert.deepEqual(page.__errors, []);
      await ctx.close();
      ok('?start= debug runs do not advance/consume daily director task rewards');
    }

    /* 6. 同种子挑战局：本地开局消耗品与火箭飞行均不偏移主赛道 RNG 与障碍布局 */
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      await ctx.addInitScript(() => {
        if (sessionStorage.getItem('__case6_seeded')) return;
        sessionStorage.setItem('__case6_seeded', '1');
        localStorage.setItem('naiwa-shop-v1', JSON.stringify({
          version: 1, bottles: 500, totalEarned: 500, totalSpent: 0, lastRunBottles: 0,
          counts: { start_rocket: 3, start_shield: 2, double_milk: 1 },
          armedBoosts: { start_rocket: true, start_shield: true, double_milk: true },
          levels: {}, unlockedSkins: {}, equippedSkins: {},
        }));
      });
      // 同一页面串行跑两轮，避免两个 SwiftShader WebGL 页面同时渲染菜单 3D 互相抢 CPU
      const page = await bootPage(ctx, origin, '?test=1&seed=12345');

      const runSim = async (page, withRocket) => page.evaluate((doRocket) => {
        // 冻结 rAF loop() 对状态/随机数的任何外部推进，随后在同一同步任务内调用正式开局入口并步进
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        window.dispatchEvent(new Event('blur'));
        try { crash = function () {}; } catch (e) {}
        globalThis.crash = function () {};
        window.__NAIWA_TEST__.noDraft(true);
        enterPlayDirect(false);
        const initialSprint = G.sprint;
        const initialShield = G.shield;
        const initialDoubleMilk = !!G.doubleMilk;
        const seen = new Map();
        const obsSeen = new Map();
        const kindCounts = {};
        const rngTrace = [];
        let prevRng = G.rngState;
        const collect = () => {
          for (const o of G.objects) {
            if (seen.has(o) || obsSeen.has(o)) continue;
            kindCounts[o.kind] = (kindCounts[o.kind] || 0) + 1;
            if (o.kind === 'obs' && o.type !== 'chalk') obsSeen.set(o, `${o.type}@${Number(o.wx).toFixed(3)}:${Math.round(o.trackPos * 100)}`);
            else if (o.kind === 'power') seen.set(o, `power:${o.type}@${Number(o.wx).toFixed(3)}:${Math.round(o.trackPos * 100)}`);
          }
        };
        let steps = 0, rocketFired = false;
        collect();
        while (G.distance < 1300 && steps < 40000) {
          if (G.state !== 'play') break;
          if (doRocket && !rocketFired && steps === 120) {
            triggerRocketFlight(false);
            rocketFired = true;
          }
          G.grace = 10; G.invuln = 10; G.chaseActive = false; G.chaseTime = 999; G.chaseFromStumble = false;
          update(1 / 60);
          if (G.rngState !== prevRng) {
            rngTrace.push(`s${steps}|d${Math.round(G.distance * 100)}|nsp${Math.round(G.nextSpawn * 100)}|lane${G.openLane}|rng${G.rngState}`);
            prevRng = G.rngState;
          }
          collect();
          steps += 1;
        }
        const posOf = s => Number(s.slice(s.lastIndexOf(':') + 1));
        const byPos = (x, y) => (posOf(x) - posOf(y)) || (x < y ? -1 : x > y ? 1 : 0);
        const log = Array.from(obsSeen.values()).sort(byPos);
        const powerLog = Array.from(seen.values()).sort(byPos);
        return { challenge: challengeState.active, mode: G.mode, challenge: challengeState.active, initialSprint, initialShield, initialDoubleMilk, rocketFired, steps, dist: G.distance, endState: G.state, kindCounts, log, powerLog, rngTrace };
      }, withRocket);

      const a = await runSim(page, true);
      // 清空商店消耗品后重载，跑同种子无道具对照组
      await page.evaluate(() => {
        localStorage.setItem('naiwa-shop-v1', JSON.stringify({
          version: 1, bottles: 0, totalEarned: 0, totalSpent: 0, lastRunBottles: 0,
          counts: {}, armedBoosts: {}, levels: {}, unlockedSkins: {}, equippedSkins: {},
        }));
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__NAIWA_TEST__ && window.__NAIWA_TEST__.isBootReady() && !document.getElementById('btn-start').disabled, null, { timeout: 120000, polling: 200 });
      const b = await runSim(page, false);
      assert.equal(a.challenge, true, 'seed URL activates challenge mode');
      assert.equal(b.challenge, true);
      assert.equal(a.initialSprint, 0, 'challenge mode ignores armed start_rocket loadout at start');
      assert.equal(a.initialShield, b.initialShield, 'challenge mode does not grant armed start_shield');
      assert.equal(a.initialDoubleMilk, b.initialDoubleMilk, 'challenge mode does not apply double_milk loadout');
      assert.equal(a.rocketFired, true);
      assert.ok(a.dist >= 1300 && b.dist >= 1300, `both sims reached 1300m (A=${a.dist.toFixed(1)} ${a.endState} steps=${a.steps}, B=${b.dist.toFixed(1)} ${b.endState} steps=${b.steps})`);
      assert.ok(a.log.length > 30, `track objects generated (${a.log.length})`);
      const maxPos = 120000; // 1200m 以内（双方都安全驶过且已完整生成）
      const minPos = 3000; // 跳过开局前 30m 固定缓冲区
      const posOf = s => Number(s.slice(s.lastIndexOf(':') + 1));
      const norm = arr => arr.filter(s => posOf(s) >= minPos && posOf(s) <= maxPos);
      assert.ok(norm(a.log).length > 20, `common-prefix obstacle sample non-trivial (${norm(a.log).length}, kindsA=${JSON.stringify(a.kindCounts)})`);
      const rngNum = s => s.slice(s.lastIndexOf('|rng') + 4);
      const ta = a.rngTrace.map(rngNum), tb = b.rngTrace.map(rngNum);
      let firstDiff = -1;
      for (let i = 0; i < Math.min(ta.length, tb.length); i++) { if (ta[i] !== tb[i]) { firstDiff = i; break; } }
      const rngDiag = firstDiff >= 0
        ? `rngState diverged at trace #${firstDiff}: A=[${a.rngTrace.slice(Math.max(0, firstDiff - 3), firstDiff + 3).join(' | ')}] B=[${b.rngTrace.slice(Math.max(0, firstDiff - 3), firstDiff + 3).join(' | ')}] modeA=${a.mode} stepsA=${a.steps} stepsB=${b.steps}`
        : `rngTrace prefix matches (${ta.length} vs ${tb.length}), modeA=${a.mode} stepsA=${a.steps} stepsB=${b.steps}`;
      assert.deepEqual(norm(a.log), norm(b.log), `track obstacle layout must be bit-for-bit identical despite rocket flight & loadout difference\n${rngDiag}`);
      assert.deepEqual(page.__errors, []);
      await ctx.close();
      ok('seeded challenge layout stays identical regardless of rocket flight or local shop consumables');
    }

    console.log(`\nSTABILITY_REGRESSION_OK: ${passed}/6 stability regression groups passed.`);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(err => {
  console.error('STABILITY_REGRESSION_FAILED:', err && err.stack ? err.stack : err);
  process.exit(1);
});
