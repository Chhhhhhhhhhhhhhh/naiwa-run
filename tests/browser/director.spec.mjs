import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && fs.existsSync('E:\\playwright-browsers')) process.env.PLAYWRIGHT_BROWSERS_PATH = 'E:\\playwright-browsers';
const { chromium } = require('playwright');

const rootDir = path.resolve(import.meta.dirname, '..', '..');
const shotsDir = path.join(rootDir, 'screenshots');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.glb': 'model/gltf-binary',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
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
      const ext = path.extname(fp).toLowerCase();
      const stat = fs.statSync(fp);
      const range = req.headers.range && /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
      if (range) {
        const start = Number(range[1]);
        const end = range[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
        res.writeHead(206, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Access-Control-Allow-Origin': '*' });
        fs.createReadStream(fp, { start, end }).pipe(res);
        return;
      }
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': stat.size, 'Access-Control-Allow-Origin': '*' });
      if (req.method === 'HEAD') res.end(); else fs.createReadStream(fp).pipe(res);
    } catch (e) { res.writeHead(500); res.end(String(e)); }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, origin: `http://127.0.0.1:${server.address().port}` })));
}

const allErrors = [];
async function newPage(browser, origin, { viewport = { width: 960, height: 600 }, label = 'page' } = {}) {
  const context = await browser.newContext({ viewport });
  await context.route('https://fonts.googleapis.com/**', r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await context.route('https://raw.githubusercontent.com/**', r => r.fulfill({ status: 404, body: '{}' }));
  await context.route('https://waitaoxiao985.github.io/**', r => r.fulfill({ status: 404, body: '{}' }));
  const page = await context.newPage();
  page.on('pageerror', e => { const m = `[${label}] ${e.message}`; allErrors.push(m); console.log('  PAGEERROR', m); });
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|fonts/.test(m.text())) console.log(`  [${label}] console.error:`, m.text()); });
  return { context, page };
}

async function waitFor(page, fn, timeout = 30000, arg) {
  await page.waitForFunction(fn, arg, { polling: 120, timeout });
}
async function waitGameTime(page, sec, timeout = 60000) {
  const start = await page.evaluate(() => window.__NAIWA_TEST__.snapshot().runPlayTime);
  await waitFor(page, ({ start, sec }) => { const s = window.__NAIWA_TEST__.snapshot(); return s.runPlayTime - start >= sec; }, timeout, { start, sec });
}

async function startRun(page, origin, { query = '?test=1', mode = null, skill = null } = {}) {
  await page.goto(`${origin}/index.html${query}`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(({ mode, skill }) => {
    try {
      if (mode) localStorage.setItem('naiwa-play-mode', mode);
      if (skill) localStorage.setItem('naiwa-skill-choice', skill);
    } catch (e) {}
  }, { mode, skill });
  await waitFor(page, () => window.__NAIWA_TEST__ && window.NaiwaGameBridge && window.DirectorSys && !document.getElementById('btn-start').disabled, 90000);
  await page.evaluate(() => document.getElementById('btn-start').click());
  await waitFor(page, () => { const s = window.NaiwaGameBridge.getState(); return s === 'intro' || s === 'play'; }, 60000);
  if (await page.evaluate(() => window.NaiwaGameBridge.getState() === 'intro')) {
    await page.keyboard.press('Enter');
    await waitFor(page, () => window.NaiwaGameBridge.getState() === 'play', 20000);
  }
}

async function snap(page) { return page.evaluate(() => window.__NAIWA_TEST__.snapshot()); }

async function isolate(page, startDist = 200) {
  await page.evaluate(d => { const T = window.__NAIWA_TEST__; T.setDebug(true); T.freezeSpawn(true); T.jumpToDistance(d); }, startDist);
  await page.waitForTimeout(250);
}

async function restartIsolated(page, startDist = 200) {
  const st = await page.evaluate(() => window.NaiwaGameBridge.getState());
  if (st !== 'play') {
    await page.evaluate(() => { const b = document.getElementById('btn-restart'); if (b) b.click(); });
    await waitFor(page, () => window.NaiwaGameBridge.getState() === 'play' || window.NaiwaGameBridge.getState() === 'intro', 30000);
    if (await page.evaluate(() => window.NaiwaGameBridge.getState() === 'intro')) { await page.keyboard.press('Enter'); await waitFor(page, () => window.NaiwaGameBridge.getState() === 'play', 20000); }
  }
  await isolate(page, startDist);
}

const results = [];
function ok(name) { results.push(name); console.log('  ✓', name); }

async function main() {
  const { server, origin } = await startServer();
  const browser = await chromium.launch({ headless: true, args: ['--enable-webgl', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  try {
    /* ---------- 1. Menu layout & overflow ---------- */
    {
      console.log('1) menu layout & overflow');
      for (const [w, h, label] of [[1280, 800, 'desktop'], [390, 844, 'mobile-portrait'], [844, 390, 'mobile-landscape']]) {
        const { context, page } = await newPage(browser, origin, { viewport: { width: w, height: h }, label: `menu-${label}` });
        await page.goto(`${origin}/index.html?test=1`, { waitUntil: 'domcontentloaded' });
        await waitFor(page, () => window.DirectorSys && window.__NAIWA_TEST__, 40000);
        await page.waitForTimeout(900);
        const info = await page.evaluate(() => {
          const r = document.getElementById('btn-start').getBoundingClientRect();
          return {
            overflow: document.documentElement.scrollWidth - window.innerWidth,
            start: { x: r.x, y: r.y, w: r.width, h: r.height },
            vw: window.innerWidth, vh: window.innerHeight,
            modes: [...document.querySelectorAll('#mode-switch .mode-btn')].map(b => ({ m: b.dataset.mode, on: b.classList.contains('is-active') })),
            skills: document.querySelectorAll('#skill-picker .skill-chip').length,
            daily: document.getElementById('daily-menu-count').textContent,
          };
        });
        assert.ok(info.overflow <= 1, `${label} horizontal overflow ${info.overflow}px`);
        assert.ok(info.start.y >= 0 && info.start.y + info.start.h <= info.vh + 1, `${label} start button not visible in first screen: ${JSON.stringify(info.start)} vh=${info.vh}`);
        assert.ok(info.modes.find(m => m.m === 'director').on, 'default mode should be director');
        assert.equal(info.skills, 3);
        await page.screenshot({ path: path.join(rootDir, '.tmp', `menu-${label}.png`) });
        ok(`menu ${w}x${h} no overflow & start visible`);
        await context.close();
      }
    }

    /* ---------- 2. Default director + classic challenge isolation ---------- */
    {
      console.log('2) default director / classic challenge');
      const { context, page } = await newPage(browser, origin, { label: 'mode' });
      await startRun(page, origin);
      let s = await snap(page);
      assert.equal(s.mode, 'director');
      assert.equal(s.director.active, true);
      assert.equal(s.director.scheduleNextStart, 450, 'first event scheduled at 450m');
      assert.equal(s.director.schedulePlanned !== null, true);
      ok('default run enters director mode with scheduled first event');
      await context.close();

      const c2 = await newPage(browser, origin, { label: 'challenge' });
      await startRun(c2.page, origin, { query: '?seed=12345&test=1', mode: 'director', skill: 'shockwave' });
      let cs = await snap(c2.page);
      assert.equal(cs.mode, 'classic');
      assert.equal(cs.director.active, false);
      assert.equal(cs.director.scheduleNextStart, null);
      await c2.page.evaluate(() => { const T = window.__NAIWA_TEST__; T.setDebug(true); T.freezeSpawn(true); T.jumpToDistance(900); });
      await waitGameTime(c2.page, 0.8);
      cs = await snap(c2.page);
      assert.equal(cs.state, 'play');
      assert.equal(cs.director.draftOpen, false);
      assert.equal(cs.director.eventId, null);
      assert.equal(cs.director.active, false);
      assert.equal(await c2.page.evaluate(() => !document.getElementById('challenge-hud').classList.contains('hidden')), true);
      ok('?seed forces classic rules: no events / drafts, challenge HUD visible');
      await c2.context.close();
    }

    /* ---------- 3. Six events ---------- */
    {
      console.log('3) six street events');
      const { context, page } = await newPage(browser, origin, { label: 'events' });
      await startRun(page, origin);
      await isolate(page, 200);

      // --- parcel_storm ---
      await page.evaluate(() => window.__NAIWA_TEST__.forceEvent('parcel_storm'));
      await waitFor(page, () => (window.__NAIWA_TEST__.snapshot().objectCounts['obs:parcel'] || 0) >= 2, 30000);
      let s = await snap(page);
      assert.equal(s.director.eventId, 'parcel_storm');
      assert.ok(s.director.eventInst.nextWaveTrackPos > 212, 'lattice cursor advanced');
      assert.equal(await page.evaluate(() => !document.getElementById('event-banner').classList.contains('hidden')), true);
      await page.evaluate(() => { const T = window.__NAIWA_TEST__; T.jumpToDistance(T.snapshot().distance); });
      const beforeParcel = await snap(page);
      await page.evaluate(() => window.__NAIWA_TEST__.spawnParcelAt(1, 3));
      await waitFor(page, prev => window.__NAIWA_TEST__.snapshot().coins >= prev + 1, 15000, beforeParcel.coins);
      let afterParcel = await snap(page);
      assert.equal(afterParcel.state, 'play');
      assert.equal(afterParcel.coins, beforeParcel.coins + 1, `soft box should grant exactly +1 coin, got ${afterParcel.coins - beforeParcel.coins}`);
      assert.equal(afterParcel.grace, 0, 'soft box must not cause stumble');
      assert.equal(afterParcel.shield, 0);
      assert.ok(afterParcel.combo >= 1, 'soft box adds combo');
      ok('parcel_storm: waves spawn, soft box smashed (+1 coin, no stumble, combo up)');

      await page.evaluate(() => { const T = window.__NAIWA_TEST__; T.jumpToDistance(T.snapshot().distance); });
      await page.evaluate(() => window.__NAIWA_TEST__.spawnIronAt(1, 3));
      await waitFor(page, () => { const x = window.__NAIWA_TEST__.snapshot(); return x.grace > 0 || x.chaseActive; }, 15000);
      const afterIron = await snap(page);
      assert.equal(afterIron.state, 'play');
      assert.equal(afterIron.shield, 0);
      ok('parcel_storm: ironbox is solid (stumble/chase triggered)');
      await page.evaluate(() => window.__NAIWA_TEST__.jumpToDistance(565));
      await waitFor(page, () => window.__NAIWA_TEST__.snapshot().director.eventId === null, 25000);
      s = await snap(page);
      assert.equal(s.director.eventsSeen.includes('parcel_storm'), true);
      assert.equal(s.director.eventMods.gravityFactor, 1);
      assert.equal(s.director.eventMods.neonSpeedFactor, 1);
      assert.ok(s.director.scheduleNextStart >= 740, 'next event scheduled >= 180m after end');
      ok('parcel_storm completes -> schedule advances, mods reset');

      // --- low_gravity ---
      await restartIsolated(page, 200);
      await page.evaluate(() => window.__NAIWA_TEST__.forceEvent('low_gravity'));
      await waitFor(page, () => { const m = window.__NAIWA_TEST__.snapshot().director.eventMods; return m.gravityFactor < 0.6 && m.jumpVyFactor > 1.1; }, 30000);
      s = await snap(page);
      assert.ok(Math.abs(s.director.eventMods.gravityFactor - 0.58) < 0.03, `gravity factor ≈0.58, got ${s.director.eventMods.gravityFactor}`);
      assert.ok(Math.abs(s.director.eventMods.jumpVyFactor - 1.12) < 0.03);
      await page.keyboard.press('ArrowUp');
      await page.waitForTimeout(450);
      const jumpS = await snap(page);
      assert.ok(jumpS.py > 0.7, `low gravity jump should rise high, got py=${jumpS.py.toFixed(2)}`);
      assert.ok(jumpS.vy > 7.6 || jumpS.py > 1.2, `low gravity jump initial vy should exceed base, vy=${jumpS.vy.toFixed(2)}`);
      await waitFor(page, () => window.__NAIWA_TEST__.snapshot().grounded === true, 15000);
      await page.evaluate(() => window.__NAIWA_TEST__.jumpToDistance(565));
      await waitFor(page, () => window.__NAIWA_TEST__.snapshot().director.eventId === null, 30000);
      s = await snap(page);
      assert.equal(s.director.eventMods.gravityFactor, 1);
      assert.equal(s.director.eventMods.jumpVyFactor, 1);
      ok('low_gravity: gravity≈0.58, higher jump, fades back to baseline');

      // --- teacher_quiz ---
      await restartIsolated(page, 200);
      await page.evaluate(() => window.__NAIWA_TEST__.forceEvent('teacher_quiz'));
      await waitFor(page, () => { const d = window.__NAIWA_TEST__.snapshot().director; return d.eventInst && d.eventInst.quizWindow > 0 && d.eventInst.quizKind; }, 30000);
      s = await snap(page);
      const kind = s.director.eventInst.quizKind;
      assert.ok(['jump', 'slide', 'lane'].includes(kind));
      assert.equal(await page.evaluate(() => !document.getElementById('quiz-card').classList.contains('hidden')), true);
      const c0 = s.coins, e0 = s.director.skillState.energy, combo0 = s.combo;
      const keyFor = { jump: 'ArrowUp', slide: 'ArrowDown', lane: 'ArrowLeft' };
      await page.keyboard.press(keyFor[kind]);
      await waitFor(page, prev => window.__NAIWA_TEST__.snapshot().director.eventInst.quizConsecutiveSuccess > prev, 8000, s.director.eventInst.quizConsecutiveSuccess);
      s = await snap(page);
      assert.equal(s.coins, c0 + 2, `quiz correct +2 bottles, delta=${s.coins - c0}`);
      assert.ok(s.director.skillState.energy >= e0 + 11, `quiz correct +12 energy, delta=${(s.director.skillState.energy - e0).toFixed(2)}`);
      assert.ok(s.combo >= combo0 + 2, 'quiz correct +2 combo');
      ok(`teacher_quiz: prompt kind=${kind}, correct action rewarded (+2🍼 +12⚡ +2 combo)`);
      await waitFor(page, prev => { const d = window.__NAIWA_TEST__.snapshot().director; return d.eventInst && d.eventInst.quizWindow > 0 && d.eventInst.quizKind && d.eventInst.quizConsecutiveSuccess === prev; }, 30000, s.director.eventInst.quizConsecutiveSuccess);
      const beforeTimeout = await snap(page);
      await waitFor(page, () => { const d = window.__NAIWA_TEST__.snapshot().director; return d.eventInst && d.eventInst.quizConsecutiveSuccess === 0; }, 30000);
      s = await snap(page);
      assert.equal(s.state, 'play', 'timeout must not kill player');
      assert.equal(s.grace, 0, 'timeout must not trigger stumble/grace');
      assert.equal(s.chaseActive, false, 'timeout must not trigger teacher chase');
      assert.equal(s.shield, beforeTimeout.shield, 'timeout must not cost shield');
      ok('teacher_quiz: timeout is non-punitive (no grace/chase/shield loss, streak resets)');
      await page.evaluate(() => window.__NAIWA_TEST__.jumpToDistance(565));
      await waitFor(page, () => window.__NAIWA_TEST__.snapshot().director.eventId === null, 30000);
      s = await snap(page);
      assert.equal(s.director.eventMods.gravityFactor, 1);
      assert.equal(await page.evaluate(() => document.getElementById('quiz-card').classList.contains('hidden')), true);
      ok('teacher_quiz ends and clears quiz UI');

      // --- magnet_tide ---
      await restartIsolated(page, 200);
      await page.evaluate(() => window.__NAIWA_TEST__.forceEvent('magnet_tide'));
      await waitFor(page, () => window.__NAIWA_TEST__.snapshot().director.eventInst.polarity === 1, 10000);
      s = await snap(page);
      assert.equal(s.director.eventMods.outerBonusLaneX, 2.4);
      assert.equal(s.director.eventMods.magnetRange, 6);
      await page.evaluate(() => { const T = window.__NAIWA_TEST__; T.jumpToDistance(T.snapshot().distance); });
      let cBefore = (await snap(page)).coins;
      await page.evaluate(() => window.__NAIWA_TEST__.spawnCoinAt(2, 5, 0.6));
      await waitFor(page, prev => window.__NAIWA_TEST__.snapshot().coins > prev, 15000, cBefore);
      s = await snap(page);
      assert.equal(s.coins - cBefore, 2, `right outer-lane coin should be ×2 (+2), delta=${s.coins - cBefore}`);
      assert.equal(s.objectCounts['obs:ironbox'] || 0, 0, 'magnet tide must not spawn solid obstacles');
      await waitFor(page, () => window.__NAIWA_TEST__.snapshot().director.eventInst && window.__NAIWA_TEST__.snapshot().director.eventInst.polarity === -1, 30000);
      s = await snap(page);
      assert.equal(s.director.eventMods.outerBonusLaneX, -2.4);
      await page.evaluate(() => { const T = window.__NAIWA_TEST__; T.jumpToDistance(T.snapshot().distance); });
      cBefore = (await snap(page)).coins;
      await page.evaluate(() => window.__NAIWA_TEST__.spawnCoinAt(0, 5, 0.6));
      await waitFor(page, prev => window.__NAIWA_TEST__.snapshot().coins > prev, 15000, cBefore);
      s = await snap(page);
      assert.equal(s.coins - cBefore, 2, `left outer-lane coin should be ×2 after flip, delta=${s.coins - cBefore}`);
      ok('magnet_tide: right outer lane ×2 -> flips -> left outer lane ×2, no solid obstacles spawned');
      await page.evaluate(() => window.__NAIWA_TEST__.jumpToDistance(565));
      await waitFor(page, () => window.__NAIWA_TEST__.snapshot().director.eventId === null, 30000);
      s = await snap(page);
      assert.equal(s.director.eventMods.outerBonusLaneX, null);
      assert.equal(s.director.eventMods.magnetRange, 0);
      ok('magnet_tide ends: outer bonus & magnet reset');

      // --- neon_rush ---
      await restartIsolated(page, 200);
      await page.evaluate(() => window.__NAIWA_TEST__.forceEvent('neon_rush'));
      await waitFor(page, () => window.__NAIWA_TEST__.snapshot().director.eventMods.neonSpeedFactor > 1.1, 30000);
      s = await snap(page);
      assert.ok(Math.abs(s.director.eventMods.neonSpeedFactor - 1.12) < 0.015, `neon speed factor ≈1.12, got ${s.director.eventMods.neonSpeedFactor}`);
      assert.equal(s.director.eventMods.spawnGapMult, 1.2);
      const cNeon = s.coins;
      await waitFor(page, prev => window.__NAIWA_TEST__.snapshot().coins >= prev + 5, 30000, cNeon);
      s = await snap(page);
      assert.ok(s.coins - cNeon >= 5, 'neon red packet +5 bottles');
      ok('neon_rush: speed ×1.12, gap ×1.2, red packet +5 bottles');
      await page.evaluate(() => window.__NAIWA_TEST__.jumpToDistance(565));
      await waitFor(page, () => window.__NAIWA_TEST__.snapshot().director.eventId === null, 30000);
      s = await snap(page);
      assert.equal(s.director.eventMods.neonSpeedFactor, 1);
      assert.equal(s.director.eventMods.spawnGapMult, 1);
      ok('neon_rush ends after fade: speed & gap back to baseline');

      // --- bubble_lane ---
      await restartIsolated(page, 200);
      await page.evaluate(() => window.__NAIWA_TEST__.forceEvent('bubble_lane'));
      await waitFor(page, () => (window.__NAIWA_TEST__.snapshot().objectCounts['pad:bubblepad'] || 0) >= 1, 30000);
      s = await snap(page);
      assert.equal(s.objectCounts['obs:ironbox'] || 0, 0);
      await page.evaluate(() => { const T = window.__NAIWA_TEST__; T.jumpToDistance(200); T.spawnPadAt(1, 2.6); });
      await waitFor(page, () => window.__NAIWA_TEST__.snapshot().py > 0.6, 15000);
      s = await snap(page);
      assert.equal(s.state, 'play');
      ok(`bubble_lane: pads spawn & bounce player (py=${s.py.toFixed(2)}m)`);
      await page.evaluate(() => window.__NAIWA_TEST__.jumpToDistance(565));
      await waitFor(page, () => window.__NAIWA_TEST__.snapshot().director.eventId === null, 30000);
      s = await snap(page);
      assert.equal(s.director.eventMods.gravityFactor, 1);
      ok('bubble_lane ends cleanly');
      await context.close();
    }

    /* ---------- 4. Draft freeze & fusions ---------- */
    {
      console.log('4) draft freeze, choices & fusions');
      const { context, page } = await newPage(browser, origin, { label: 'draft' });
      await startRun(page, origin);
      await isolate(page, 200);
      const opts = await page.evaluate(() => window.__NAIWA_TEST__.forceDraft());
      assert.equal(Array.isArray(opts), true);
      assert.equal(opts.length, 3, `draft should offer 3 cards, got ${JSON.stringify(opts)}`);
      assert.equal(new Set(opts).size, 3, 'cards must be unique');
      let s = await snap(page);
      assert.equal(s.state, 'draft');
      assert.equal(s.director.draftOpen, true);
      assert.equal(await page.evaluate(() => !document.getElementById('draft-overlay').classList.contains('hidden')), true);
      const d1 = s.distance;
      await page.keyboard.press('Escape');
      await page.waitForTimeout(600);
      s = await snap(page);
      assert.equal(s.state, 'draft', 'Escape must not close draft');
      assert.equal(s.distance, d1, `world must be frozen during draft, moved ${s.distance - d1}`);
      ok('draft opens with 3 unique cards, world frozen (distance unchanged), Escape cannot skip');
      await page.keyboard.press('1');
      await page.waitForTimeout(250);
      s = await snap(page);
      assert.equal(s.state, 'play');
      assert.equal(Object.keys(s.director.levels).length, 1, 'one blessing picked');
      assert.ok(s.invuln >= 1.0, `post-draft invulnerability should be active, invuln=${s.invuln}`);
      const dAfterPick = s.distance;
      await waitFor(page, prev => window.__NAIWA_TEST__.snapshot().distance > prev + 0.5, 15000, dAfterPick);
      ok('pressing 1 picks card, resumes play with post-draft invulnerability');

      await page.evaluate(() => { const T = window.__NAIWA_TEST__; T.grantBlessing('spring_knees', 1); T.grantBlessing('magnet_soul', 1); });
      let opts2 = await page.evaluate(() => window.__NAIWA_TEST__.forceDraft());
      assert.equal(opts2[0], 'ev_galaxy_straw', `fusion should occupy slot 0, got ${JSON.stringify(opts2)}`);
      await page.keyboard.press('1');
      await page.waitForTimeout(200);
      s = await snap(page);
      assert.ok(s.director.fusions.includes('ev_galaxy_straw'));
      assert.equal(s.director.blessingMods.galaxyPulseRange, 22);
      ok('ev_galaxy_straw offered in slot 0 & activates (galaxyPulseRange 22)');

      await page.evaluate(() => { const T = window.__NAIWA_TEST__; T.grantBlessing('near_miss_fan', 1); T.grantBlessing('smash_party', 1); });
      let opts3 = await page.evaluate(() => window.__NAIWA_TEST__.forceDraft());
      assert.equal(opts3[0], 'ev_showstopper', `showstopper fusion slot 0 expected, got ${JSON.stringify(opts3)}`);
      await page.keyboard.press('1');
      await page.waitForTimeout(200);
      s = await snap(page);
      assert.ok(s.director.fusions.includes('ev_showstopper'));
      assert.equal(s.director.blessingMods.showstopperBonusEnergy, 12);
      ok('ev_showstopper activates');

      await page.evaluate(() => { const T = window.__NAIWA_TEST__; T.grantBlessing('skill_battery', 1); T.grantBlessing('combo_clock', 1); });
      let opts4 = await page.evaluate(() => window.__NAIWA_TEST__.forceDraft());
      assert.equal(opts4[0], 'ev_endless_cut', `endless cut fusion slot 0 expected, got ${JSON.stringify(opts4)}`);
      await page.keyboard.press('1');
      await page.waitForTimeout(200);
      s = await snap(page);
      assert.equal(s.director.fusions.length, 3);
      assert.equal(s.director.blessingMods.comboLockDuration, 5);
      ok('ev_endless_cut activates; 3 fusions active');

      await page.evaluate(() => { const T = window.__NAIWA_TEST__; T.grantBlessing('spring_knees', 2); T.jumpToDistance(300); });
      await page.waitForTimeout(250);
      s = await snap(page);
      assert.equal(s.director.blessingMods.maxAirJumps, 1);
      assert.equal(s.director.blessingMods.doubleJumpRise, 1.35);
      await page.keyboard.press('ArrowUp');
      await page.waitForTimeout(350);
      const mid = await snap(page);
      assert.ok(mid.py > 0.4 && mid.airJumpsUsed === 0, `first jump airborne py=${mid.py.toFixed(2)}`);
      await page.keyboard.press('ArrowUp');
      await page.waitForTimeout(200);
      s = await snap(page);
      assert.equal(s.airJumpsUsed, 1, 'second jump in air consumes air jump');
      assert.ok(s.vy > 0 || s.py > mid.py, 'double jump pushes upward');
      ok('spring_knees Lv2 unlocks one mid-air jump (rise 1.35m)');
      await context.close();
    }

    /* ---------- 5. Active skills ---------- */
    {
      console.log('5) active skills');
      const p1 = await newPage(browser, origin, { label: 'skill-shock' });
      await startRun(p1.page, origin, { skill: 'shockwave' });
      await isolate(p1.page, 200);
      await p1.page.evaluate(() => { const T = window.__NAIWA_TEST__; T.spawnObsAt('alarm', 1, 8); T.spawnObsAt('alarm', 0, 12); T.spawnObsAt('alarm', 2, 16); });
      let s = await snap(p1.page);
      assert.equal(s.objectCounts['obs:alarm'], 3);
      const cShock = s.coins;
      await p1.page.evaluate(() => window.__NAIWA_TEST__.setSkillEnergy(100));
      await p1.page.evaluate(() => document.getElementById('btn-skill').click());
      await p1.page.waitForTimeout(300);
      s = await snap(p1.page);
      assert.equal(s.state, 'play');
      assert.equal(s.objectCounts['obs:alarm'] || 0, 0, 'shockwave should clear obstacles ahead');
      assert.equal(s.coins - cShock, 3, `shockwave grants 1 bottle per hard obstacle (3), delta=${s.coins - cShock}`);
      assert.ok(s.director.skillState.cooldown > 10.5 && s.director.skillState.cooldown <= 12);
      assert.ok(s.director.skillState.energy < 1, `energy should reset near 0 (passive regen only), got ${s.director.skillState.energy}`);
      assert.equal(s.directorWorldScale, 1);
      ok('shockwave (HUD button): clears obstacles, +1 bottle each, energy reset, cooldown 12s');
      await p1.context.close();

      const p2 = await newPage(browser, origin, { label: 'skill-time' });
      await startRun(p2.page, origin, { skill: 'timewarp' });
      await isolate(p2.page, 200);
      let a = await snap(p2.page);
      await waitGameTime(p2.page, 0.8);
      let b = await snap(p2.page);
      const normalRate = (b.distance - a.distance) / Math.max(0.01, b.runPlayTime - a.runPlayTime);
      assert.ok(normalRate > 10, `normal travel rate should be >10 m/s, got ${normalRate.toFixed(2)}`);
      await p2.page.evaluate(() => window.__NAIWA_TEST__.setSkillEnergy(100));
      await p2.page.keyboard.press('e');
      await p2.page.waitForTimeout(200);
      a = await snap(p2.page);
      assert.ok(Math.abs(a.directorWorldScale - 0.48) < 0.001, `timewarp worldScale 0.48, got ${a.directorWorldScale}`);
      await waitGameTime(p2.page, 0.7);
      b = await snap(p2.page);
      const slowRate = (b.distance - a.distance) / Math.max(0.01, b.runPlayTime - a.runPlayTime);
      assert.ok(slowRate < normalRate * 0.62 && slowRate > normalRate * 0.35, `timewarp rate should be ≈0.48× normal: ${slowRate.toFixed(2)} vs ${normalRate.toFixed(2)}`);
      ok(`timewarp: 5s world scale 0.48 (rate ${slowRate.toFixed(1)} m/s vs normal ${normalRate.toFixed(1)} m/s)`);
      await p2.page.evaluate(() => window.__NAIWA_TEST__.forceEvent('neon_rush'));
      await waitFor(p2.page, () => window.__NAIWA_TEST__.snapshot().director.eventMods.neonSpeedFactor > 1.05, 15000);
      s = await snap(p2.page);
      assert.ok(Math.abs(s.directorWorldScale - 0.48) < 0.001, 'timewarp still active alongside neon');
      ok('neon_rush & timewarp stack multiplicatively (speedFactor>1 & worldScale 0.48)');
      await waitFor(p2.page, () => window.__NAIWA_TEST__.snapshot().directorWorldScale === 1, 45000);
      ok('timewarp expires back to normal speed');
      await p2.context.close();

      const p3 = await newPage(browser, origin, { label: 'skill-guard' });
      await startRun(p3.page, origin, { skill: 'guardian' });
      await isolate(p3.page, 200);
      await p3.page.evaluate(() => window.__NAIWA_TEST__.setSkillEnergy(100));
      await p3.page.keyboard.press('E');
      await p3.page.waitForTimeout(200);
      s = await snap(p3.page);
      assert.equal(s.shield, 2, `guardian +2 shields, got ${s.shield}`);
      assert.ok(s.magnet > 5.0, `guardian 6s strong magnet, got ${s.magnet}`);
      assert.ok(s.director.skillState.energy < 1, `guardian energy reset near 0, got ${s.director.skillState.energy}`);
      ok('guardian: +2 shields & 6s strong magnet');
      await p3.context.close();
    }

    /* ---------- 6. Ghost race ---------- */
    {
      console.log('6) best ghost');
      const { context, page } = await newPage(browser, origin, { label: 'ghost' });
      await startRun(page, origin);
      await page.evaluate(() => { const T = window.__NAIWA_TEST__; T.freezeSpawn(true); T.noDraft(true); });
      await waitFor(page, () => window.__NAIWA_TEST__.snapshot().distance > 105, 90000);
      let s = await snap(page);
      assert.ok(s.director.ghost === null, 'first run has no ghost yet');
      await page.evaluate(() => window.__NAIWA_TEST__.finishRunNow());
      await page.waitForTimeout(400);
      const saved = await page.evaluate(() => {
        try {
          const raw = localStorage.getItem('naiwa-ghost-director-v1');
          const by = JSON.parse(localStorage.getItem('naiwa-best-by-mode-v1') || '{}');
          const g = raw ? JSON.parse(raw) : null;
          return { exists: !!raw, samples: g ? g.samples.length / 4 : 0, bestDistance: g ? g.bestDistance : 0, by };
        } catch (e) { return { err: String(e) }; }
      });
      assert.equal(saved.exists, true, 'ghost must be saved after first record run');
      assert.ok(saved.samples >= 20, `ghost samples >= 20, got ${saved.samples}`);
      assert.ok(saved.by.director >= 100, 'bestByMode director updated');
      ok(`ghost saved after record run (${saved.samples} samples, bestByMode=${saved.by.director}m)`);
      await page.evaluate(() => document.getElementById('btn-restart').click());
      await waitFor(page, () => window.NaiwaGameBridge.getState() === 'play', 20000);
      await page.evaluate(() => { const T = window.__NAIWA_TEST__; T.freezeSpawn(true); T.noDraft(true); });
      await waitFor(page, () => { const s = window.__NAIWA_TEST__.snapshot(); return s.runPlayTime > 0.3; }, 15000);
      s = await snap(page);
      assert.ok(s.director.ghost && s.director.ghost.samples >= 20, 'ghost loaded for next run');
      assert.equal(await page.evaluate(() => !document.getElementById('ghost-hud').classList.contains('hidden')), true, 'ghost HUD visible');
      const ghostHudText = await page.evaluate(() => document.getElementById('ghost-hud-text').textContent);
      assert.ok(/影子 [+-]\d+m/.test(ghostHudText), `ghost HUD text format: ${ghostHudText}`);
      ok(`second run loads ghost & HUD shows "${ghostHudText}"`);
      await page.evaluate(() => { const T = window.__NAIWA_TEST__; T.jumpToDistance(T.snapshot().distance + 45); });
      const energyBefore = s.director.skillState.energy;
      await waitFor(page, () => window.__NAIWA_TEST__.snapshot().director.ghostPassed === true, 60000);
      s = await snap(page);
      assert.equal(s.director.ghostPassed, true);
      assert.ok(s.director.skillState.energy >= energyBefore + 14 - 0.1, `ghost pass grants +15 energy (before=${energyBefore.toFixed(1)}, after=${s.director.skillState.energy.toFixed(1)})`);
      ok('ghost pass triggers once with +15 energy');
      await waitGameTime(page, 0.5);
      s = await snap(page);
      assert.equal(s.director.ghostPassed, true);
      assert.equal(await page.evaluate(() => !!localStorage.getItem('naiwa-ghost-director-v1')), true);
      ok('ghost persists in localStorage');
      await context.close();
    }

    /* ---------- 7. Daily tasks + save/import/undo ---------- */
    {
      console.log('7) daily tasks & save migration');
      const { context, page } = await newPage(browser, origin, { label: 'daily-save' });
      await startRun(page, origin);
      await isolate(page, 200);
      const dailyBefore = await snap(page);
      const tasks = dailyBefore.director.daily.tasks;
      assert.equal(tasks.length, 3, 'three daily tasks');
      assert.ok(tasks.filter(t => t.directorOnly).length <= 1, 'at most one director-only daily task');
      const cStart = dailyBefore.coins;
      await page.evaluate(() => {
        const T = window.__NAIWA_TEST__;
        for (const m of ['run_distance', 'near_miss', 'roof_land', 'max_combo', 'parcel_smash', 'skill_use', 'quiz_correct', 'draft_pick', 'bing_slide', 'elbow_smash']) T.dailyMetric(m, 99999);
      });
      await page.waitForTimeout(250);
      let s = await snap(page);
      const expectedReward = tasks.reduce((a, t) => a + t.reward, 0);
      assert.equal(s.director.daily.tasks.every(t => t.completed && t.rewarded), true, 'all daily tasks completed');
      assert.equal(s.coins - cStart, expectedReward, `daily reward coins delta=${s.coins - cStart}, expected ${expectedReward}`);
      const cAfter = s.coins;
      await page.evaluate(() => { const T = window.__NAIWA_TEST__; for (const m of ['run_distance', 'near_miss', 'parcel_smash']) T.dailyMetric(m, 99999); });
      await page.waitForTimeout(200);
      s = await snap(page);
      assert.equal(s.coins, cAfter, 'daily rewards are idempotent (no double grant)');
      assert.equal(await page.evaluate(() => document.getElementById('daily-menu-count').textContent), '3/3');
      ok(`daily tasks: 3 tasks complete, rewards granted once (+${expectedReward}🍼), badge 3/3`);

      await page.evaluate(() => window.__NAIWA_TEST__.finishRunNow());
      await page.waitForTimeout(250);
      await page.evaluate(() => window.showMenu());
      await page.waitForTimeout(350);
      assert.equal(await page.evaluate(() => window.NaiwaGameBridge.getState()), 'menu');
      await page.evaluate(() => ShopSys.addBottles(50, { fromRun: false }));
      const walletA = await page.evaluate(() => ShopSys.getBottles());
      await page.evaluate(() => ShopSys.flushSave());
      const code = await page.evaluate(() => window.NaiwaSaveSys.exportCode());
      assert.ok(code.startsWith('NW2.'), 'save code format');
      await page.evaluate(() => ShopSys.addBottles(20, { fromRun: false }));
      assert.equal(await page.evaluate(() => ShopSys.getBottles()), walletA + 20);

      await page.evaluate(() => document.getElementById('btn-settings-menu').click());
      await waitFor(page, () => !document.getElementById('settings-modal').classList.contains('hidden'), 5000);
      await page.fill('#save-import-input', 'NW2.broken.00000000');
      await page.evaluate(() => document.getElementById('btn-save-import-code').click());
      await page.waitForTimeout(300);
      let status = await page.evaluate(() => document.getElementById('save-migrate-status').textContent);
      assert.ok(status.includes('校验失败'), `invalid code shows error: ${status}`);
      assert.equal(await page.evaluate(() => ShopSys.getBottles()), walletA + 20, 'invalid code leaves wallet untouched');
      ok('invalid save code rejected with clear message, wallet unchanged');

      await page.fill('#save-import-input', code);
      page.once('dialog', d => d.accept());
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => null),
        page.evaluate(() => document.getElementById('btn-save-import-code').click()),
      ]);
      await waitFor(page, () => window.DirectorSys && window.NaiwaSaveSys && window.NaiwaGameBridge && typeof ShopSys !== 'undefined', 45000);
      let walletAfter = await page.evaluate(() => ShopSys.getBottles());
      assert.equal(walletAfter, walletA, `import restores wallet: ${walletAfter} vs ${walletA}`);
      assert.equal(await page.evaluate(() => window.NaiwaSaveSys.canUndoImport()), true, 'undo available after import');
      ok(`valid save code import restores wallet (${walletAfter}) & enables undo`);

      await page.evaluate(() => document.getElementById('btn-settings-menu').click());
      await waitFor(page, () => !document.getElementById('settings-modal').classList.contains('hidden'), 5000);
      assert.equal(await page.evaluate(() => document.getElementById('btn-save-undo').disabled), false, 'undo button enabled');
      page.once('dialog', d => d.accept());
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => null),
        page.evaluate(() => document.getElementById('btn-save-undo').click()),
      ]);
      await waitFor(page, () => window.DirectorSys && window.NaiwaSaveSys && window.NaiwaGameBridge && typeof ShopSys !== 'undefined', 45000);
      walletAfter = await page.evaluate(() => ShopSys.getBottles());
      assert.equal(walletAfter, walletA + 20, `undo restores pre-import wallet: ${walletAfter} vs ${walletA + 20}`);
      ok(`undo last import restores previous wallet (${walletAfter})`);

      await page.evaluate(() => document.getElementById('btn-daily').click());
      await waitFor(page, () => !document.getElementById('daily-modal').classList.contains('hidden'), 5000);
      assert.equal(await page.evaluate(() => document.querySelectorAll('#daily-task-list .daily-task-card').length), 3, 'daily modal shows 3 task cards');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
      assert.equal(await page.evaluate(() => document.getElementById('daily-modal').classList.contains('hidden')), true);
      ok('daily modal lists 3 tasks & Escape closes it');
      await context.close();
    }

    /* ---------- 8. High-speed stress ---------- */
    {
      console.log('8) high-speed stress');
      const { context, page } = await newPage(browser, origin, { label: 'stress' });
      await startRun(page, origin);
      await page.evaluate(() => { const T = window.__NAIWA_TEST__; T.setDebug(true); T.noDraft(true); T.jumpToDistance(3100); T.setInvuln(999); T.forceEvent('parcel_storm'); });
      const d0 = (await snap(page)).distance;
      await waitGameTime(page, 4.5, 90000);
      const s = await snap(page);
      assert.equal(s.state, 'play');
      assert.ok(s.distance - d0 > 120, `should keep moving at high speed, moved ${(s.distance - d0).toFixed(1)}m`);
      const totalObjs = Object.values(s.objectCounts).reduce((a, b) => a + b, 0);
      assert.ok(totalObjs < 450, `object count should stay bounded, got ${totalObjs}`);
      ok(`3100m+ parcel_storm stress 4.5 game-seconds: moved ${(s.distance - d0).toFixed(0)}m, objects=${totalObjs}, no crash`);
      await context.close();
    }

    /* ---------- 9. Screenshots for README / website ---------- */
    {
      console.log('9) capture new gameplay screenshots');
      fs.mkdirSync(shotsDir, { recursive: true });
      const { context, page } = await newPage(browser, origin, { label: 'shots', viewport: { width: 1280, height: 800 } });
      await startRun(page, origin);
      await page.evaluate(() => { const T = window.__NAIWA_TEST__; T.setDebug(true); T.noDraft(true); T.setInvuln(999); T.jumpToDistance(420); T.forceEvent('parcel_storm'); });
      await waitFor(page, () => (window.__NAIWA_TEST__.snapshot().objectCounts['obs:parcel'] || 0) >= 4, 30000);
      await waitFor(page, () => window.__NAIWA_TEST__.snapshot().distance > 438, 20000);
      await page.screenshot({ path: path.join(shotsDir, '13-director-parcel.png') });
      await page.evaluate(() => { const T = window.__NAIWA_TEST__; T.jumpToDistance(500); T.forceEvent('low_gravity'); });
      await waitFor(page, () => { const s = window.__NAIWA_TEST__.snapshot(); return s.director.eventMods.gravityFactor < 0.6 && (s.objectCounts['coin:coin'] || 0) >= 6; }, 30000);
      await waitFor(page, () => window.__NAIWA_TEST__.snapshot().distance > 520, 20000);
      await page.screenshot({ path: path.join(shotsDir, '14-director-lowgrav.png') });
      await page.evaluate(() => { const T = window.__NAIWA_TEST__; T.jumpToDistance(530); T.forceEvent('teacher_quiz'); });
      await waitFor(page, () => { const d = window.__NAIWA_TEST__.snapshot().director; return d.eventInst && d.eventInst.quizWindow > 0; }, 30000);
      await page.waitForTimeout(200);
      await page.screenshot({ path: path.join(shotsDir, '15-director-quiz.png') });
      await page.evaluate(() => { const T = window.__NAIWA_TEST__; T.freezeSpawn(true); T.jumpToDistance(600); });
      await page.waitForTimeout(500);
      await page.evaluate(() => { const T = window.__NAIWA_TEST__; T.grantBlessing('spring_knees', 1); T.grantBlessing('greedy_mouth', 1); T.forceDraft(); });
      await page.waitForTimeout(700);
      await page.screenshot({ path: path.join(shotsDir, '16-director-draft.png') });
      for (const f of ['13-director-parcel.png', '14-director-lowgrav.png', '15-director-quiz.png', '16-director-draft.png']) {
        const sz = fs.statSync(path.join(shotsDir, f)).size;
        assert.ok(sz > 100000, `screenshot ${f} too small: ${sz}`);
      }
      ok('captured 4 new gameplay screenshots');
      await context.close();
    }

    assert.deepEqual(allErrors, [], `Unexpected page errors: ${allErrors.join(' | ')}`);
    console.log('\nDIRECTOR_SPEC_OK:', JSON.stringify(results));
  } finally {
    await browser.close().catch(() => {});
    await new Promise(r => server.close(r));
  }
}

main().catch(err => { console.error('\nDIRECTOR_SPEC_FAIL:', err?.stack || err); process.exit(1); });
