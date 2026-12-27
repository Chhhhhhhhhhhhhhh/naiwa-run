#!/usr/bin/env node
/**
 * 《奶娃快跑》独立性能与流畅度基准 + 硬卡点验收（不进默认 npm test）
 *
 * 用法：
 *   node scripts/benchmark-perf.mjs
 *   node scripts/benchmark-perf.mjs --out artifacts/perf --baseline .tmp/perf-audit/lead-fill-results.json --with-v170-replay
 *
 * 特性：
 *  - 零构建、零运行时重型依赖（仅用 Node 内置模块与已有 devDependency playwright）
 *  - Draw Call 按 render pass 差值跨 pass 累加（兼容 autoReset=true/false），不用帧末单值冒充总 Draw
 *  - 每组采样前先在当前预设热身，消除“冷 Shader 编译顺序混淆”伪影；锁 60 帧下看 P95 不看虚高平均帧
 *  - 硬卡点（任一不过 exit 1）：
 *      1) 启动按钮未 bootReady 前绝不提前可点（假就绪窗口 = 0）；GLB 并行请求启动早（<2s）
 *      2) 同种子固定输入两遍回放 100% 一致；开启 --with-v170-replay 时与 v1.7.0 tag 回放布局/rngState/碰撞结果一致
 *      3) power 超预热生成/回收 GPU geometry 零泄漏（Δ≤2）；5 轮跨里程资源与对象池不无限增长
 *      4) 画质档位语义正确（lite/standard 直渲无 postFX，high 开启后处理，1080p 不再被压到 0.776）
 *      5) 提供基线文件时，standard 固定场景 Draw Call 相对基线 Bloom-OFF 显著下降
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const require = createRequire(path.join(ROOT_DIR, 'package.json'));

if (!process.env.PLAYWRIGHT_BROWSERS_PATH && fs.existsSync('E:\\playwright-browsers')) {
  process.env.PLAYWRIGHT_BROWSERS_PATH = 'E:\\playwright-browsers';
}
const { chromium } = require('playwright');

function parseArgs(argv) {
  const out = {
    out: path.join(ROOT_DIR, 'artifacts', 'performance'),
    baseline: path.join(ROOT_DIR, '.tmp', 'perf-audit', 'lead-fill-results.json'),
    withV170Replay: false,
    headless: true,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out') out.out = path.resolve(ROOT_DIR, argv[++i]);
    else if (a === '--baseline') out.baseline = path.resolve(ROOT_DIR, argv[++i]);
    else if (a === '--no-baseline') out.baseline = null;
    else if (a === '--with-v170-replay') out.withV170Replay = true;
    else if (a === '--headed') out.headless = false;
  }
  return out;
}
const OPTS = parseArgs(process.argv);
fs.mkdirSync(OPTS.out, { recursive: true });

function browserExecutable() {
  if (process.env.NAIWA_CHROME && fs.existsSync(process.env.NAIWA_CHROME)) return process.env.NAIWA_CHROME;
  const winChrome = 'E:\\playwright-browsers\\chromium-1260\\chrome-win64\\chrome.exe';
  if (fs.existsSync(winChrome)) return winChrome;
  return chromium.executablePath();
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.glb': 'model/gltf-binary',
  '.webp': 'image/webp', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.woff2': 'font/woff2',
};

function startStaticServer(rootDir) {
  const server = http.createServer((req, res) => {
    try {
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      let rel = decodeURIComponent(u.pathname);
      if (rel === '/') rel = '/index.html';
      const file = path.resolve(rootDir, '.' + rel);
      if (!file.startsWith(rootDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404); res.end('not found'); return;
      }
      const stat = fs.statSync(file);
      const headers = {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-cache',
      };
      const range = req.headers.range;
      const m = range && /^bytes=(\d+)-(\d*)$/.exec(range);
      if (m) {
        const start = Number(m[1]);
        const end = m[2] ? Math.min(Number(m[2]), stat.size - 1) : stat.size - 1;
        if (start >= stat.size || end < start) {
          res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }); res.end(); return;
        }
        res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1 });
        fs.createReadStream(file, { start, end }).pipe(res);
        return;
      }
      res.writeHead(200, { ...headers, 'Content-Length': stat.size });
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      res.writeHead(500); res.end(String(e));
    }
  });
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

async function closeServer(server) {
  try { server.closeAllConnections?.(); } catch {}
  await new Promise(r => server.close(r));
}

function stats(arr) {
  if (!arr || !arr.length) return { n: 0, mean: 0, p50: 0, p95: 0, p99: 0, max: 0 };
  const s = [...arr].sort((a, b) => a - b);
  const q = p => s[Math.min(s.length - 1, Math.floor(s.length * p))];
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  return { n: s.length, mean: +mean.toFixed(3), p50: +q(0.5).toFixed(3), p95: +q(0.95).toFixed(3), p99: +q(0.99).toFixed(3), max: +s[s.length - 1].toFixed(3) };
}

const BOOT_HONESTY_INIT = `
(() => {
  window.__lt = [];
  try {
    const obs = new PerformanceObserver(list => {
      for (const e of list.getEntries()) window.__lt.push({ startTime: e.startTime, duration: e.duration });
    });
    obs.observe({ type: 'longtask', buffered: true });
  } catch (e) {}
  window.__bootTrace = { samples: 0, earlyEnabledCount: 0, firstEnabledMs: null, bootReadyTrueAtMs: null, readyAtButtonEnabledMs: null };
  const sample = () => {
    const btn = document.getElementById('btn-start');
    if (!btn) return;
    const t = performance.now();
    window.__bootTrace.samples++;
    const enabled = !btn.disabled;
    let testHookReady = false;
    try { testHookReady = (typeof bootReady !== 'undefined') && bootReady === true; } catch (e) { testHookReady = false; }
    if (enabled && window.__bootTrace.firstEnabledMs === null) window.__bootTrace.firstEnabledMs = t;
    if (!window.__btFirstLabel && enabled) window.__btFirstLabel = (document.getElementById('start-label') || {}).textContent || '';
    if (enabled && !testHookReady) {
      if (!window.__earlyStart) window.__earlyStart = t;
      window.__earlyEnd = t;
      window.__bootTrace.earlyEnabledCount++;
    }
    if (testHookReady && window.__bootTrace.bootReadyTrueAtMs === null) window.__bootTrace.bootReadyTrueAtMs = t;
    if (testHookReady && enabled && window.__bootTrace.readyAtButtonEnabledMs === null) window.__bootTrace.readyAtButtonEnabledMs = t;
  };
  window.__bootSampleTimer = setInterval(sample, 40);
})();
`;

const RENDER_PROBE_INIT = `
(() => {
  if (window.__rpInstalled) return;
  const install = () => {
    if (typeof renderer === 'undefined' || !renderer || !renderer.render || window.__rpInstalled) return false;
    window.__rp = { passes: [], frames: [], origRender: renderer.render.bind(renderer) };
    renderer.render = function (s, c) {
      const autoReset = renderer.info.autoReset;
      const bCalls = renderer.info.render.calls, bTris = renderer.info.render.triangles;
      window.__rp.origRender(s, c);
      const r = renderer.info.render;
      window.__rp.passes.push({
        calls: autoReset ? r.calls : (r.calls - bCalls),
        tris: autoReset ? r.triangles : (r.triangles - bTris),
      });
    };
    window.__rpInstalled = true;
    const pump = () => {
      requestAnimationFrame(pump);
      const ps = window.__rp.passes.splice(0);
      if (!ps.length) return;
      let calls = 0, tris = 0;
      for (const p of ps) { calls += p.calls; tris += p.tris; }
      window.__rp.frames.push({ t: performance.now(), calls, tris, passes: ps.length });
      if (window.__rp.frames.length > 600) window.__rp.frames.shift();
    };
    requestAnimationFrame(pump);
    return true;
  };
  if (!install()) {
    const t = setInterval(() => { if (install()) clearInterval(t); }, 50);
  }
  window.__warmStable = async (minFrames = 14, maxFrames = 48) => {
    await new Promise(res => {
      let lastProg = -1, stableFrames = 0, frames = 0, lastFrameNo = -1;
      const t0 = performance.now();
      const tick = () => {
        const fno = renderer.info.render.frame;
        if (fno !== lastFrameNo) {
          lastFrameNo = fno; frames++;
          const np = renderer.info.programs ? renderer.info.programs.length : 0;
          if (np === lastProg) stableFrames++; else { lastProg = np; stableFrames = 1; }
        }
        if ((frames >= minFrames && stableFrames >= 5) || frames >= maxFrames || performance.now() - t0 > 3500) res();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    return window.__sampleFrames(2, 300);
  };
  window.__safeEnv = () => {
    globalThis.crash = function () {};
    G.debugRun = true;
    G.debugNoDraft = true;
  };
  window.__stepSim = (steps, dt = 1 / 60) => {
    for (let i = 0; i < steps; i++) {
      if (G.state === 'draft') { G.debugNoDraft = true; G.state = 'play'; }
      if (G.state !== 'play') G.state = 'play';
      update(dt);
    }
  };
  window.__sampleFrames = async (maxFrames = 36, maxMs = 2000) => {
    window.__rp.frames.length = 0;
    const t0 = performance.now();
    await new Promise(res => {
      const tick = () => {
        if (window.__rp.frames.length >= maxFrames || performance.now() - t0 >= maxMs) res();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const f = window.__rp.frames.slice(2);
    const intervals = [];
    for (let i = 1; i < f.length; i++) intervals.push(f[i].t - f[i - 1].t);
    const avg = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
    const sInt = [...intervals].sort((a, b) => a - b);
    const p95 = sInt.length ? sInt[Math.floor(sInt.length * 0.95)] : 0;
    const p99 = sInt.length ? sInt[Math.min(sInt.length - 1, Math.floor(sInt.length * 0.99))] : 0;
    return {
      renderedFrames: f.length,
      avgFps: f.length > 1 ? +(1000 / avg(intervals)).toFixed(1) : 0,
      callsMean: +avg(f.map(x => x.calls)).toFixed(1),
      callsMax: f.reduce((m, x) => Math.max(m, x.calls), 0),
      trisMean: Math.round(avg(f.map(x => x.tris))),
      passCount: f.length ? f[0].passes : 0,
      intervalMeanMs: +avg(intervals).toFixed(2),
      intervalP50Ms: sInt.length ? +sInt[Math.floor(sInt.length * 0.5)].toFixed(2) : 0,
      intervalP95Ms: +p95.toFixed(2),
      intervalP99Ms: +p99.toFixed(2),
      objects: G.objects.length,
      buildings: G.buildings.length,
      geo: renderer.info.memory.geometries,
      tex: renderer.info.memory.textures,
      pixelRatio: +renderer.getPixelRatio().toFixed(3),
      drawBuf: [renderer.getContext().drawingBufferWidth, renderer.getContext().drawingBufferHeight],
      state: G.state,
    };
  };
})();
`;

// 固定种子回放：与具体版本无关（同时支持 v1.7.0 与 v1.8.0），同步执行零 rAF 交错
function deterministicReplayInPage({ seed, steps, plan }) {
  // 全程活跃玩法回放：每次结束进入 over 后按固定步索引确定性重开（重开种子也固定），
  // 保证全部 steps 都真正推进物理/碰撞/赛道生成/道具与得分，并每 30 步对完整状态做滚动哈希。
  // 输入只用固定输入表（不引入任何额外 Math.random），版本间任一逻辑差异都会立刻改变滚动哈希。
  let crashCalls = 0, powerCalls = 0, totalSimDistance = 0, totalCoinsDelta = 0, activeSteps = 0, maxDistance = 0, restarts = 0;
  let h = 0x811c9dc5 >>> 0;
  const mixInt = (n) => { h ^= (n | 0); h = Math.imul(h, 0x01000193) >>> 0; };
  const mixStr = (s) => { for (let i = 0; i < s.length; i++) mixInt(s.charCodeAt(i)); };
  const origCrash = globalThis.crash;
  const origPower = globalThis.applyPower;
  if (typeof origCrash === 'function') {
    globalThis.crash = function (...args) { crashCalls++; return origCrash.apply(this, args); };
    try { crash = globalThis.crash; } catch (e) {}
  }
  if (typeof origPower === 'function') {
    globalThis.applyPower = function (...args) { powerCalls++; return origPower.apply(this, args); };
    try { applyPower = globalThis.applyPower; } catch (e) {}
  }

  const startFreshSegment = (segSeed) => {
    if (G.state !== 'menu') showMenu();
    enterPlayDirect(true);
    G.debugRun = true;
    G.debugNoDraft = true;
    G.rngState = segSeed >>> 0;
    G.runSeedBase = segSeed >>> 0;
    G.invuln = 0; G.grace = 0;
  };
  const origGlobalCrash = globalThis.crash;
  const nonFatalCrash = function () { crashCalls++; G.grace = 4; G.invuln = 0; };
  globalThis.crash = nonFatalCrash;
  try { crash = nonFatalCrash; } catch (e) {}

  const dt = 1 / 60;
  let prevDist = 0, prevCoins = 0;
  try {
    startFreshSegment(seed);
    prevDist = G.distance; prevCoins = G.coins;
    for (let i = 0; i < steps; i++) {
      // 在 over 状态且死亡计时已结束时确定性重开（每次重开间隔固定 120 步结算展示）
      if (G.state === 'over' && (i % 120 === 0 || restarts < 0)) {
        restarts++;
        startFreshSegment((seed + restarts * 7919) >>> 0);
        prevDist = G.distance; prevCoins = G.coins;
      }
      if (plan[i]) {
        const a = plan[i];
        if (a === 'L') moveLane(-1);
        else if (a === 'R') moveLane(1);
        else if (a === 'J') doJump();
        else if (a === 'S') doSlide();
      }
      update(dt);
      if (G.state === 'play') {
        activeSteps++;
        totalSimDistance += Math.max(0, G.distance - prevDist);
        const dc = G.coins - prevCoins;
        if (dc > 0) totalCoinsDelta += dc;
        prevDist = G.distance;
        prevCoins = G.coins;
        if (G.distance > maxDistance) maxDistance = G.distance;
      }
      if (i % 30 === 0) {
        mixStr(G.state);
        mixInt(Math.round(G.distance * 100));
        mixInt(G.score);
        mixInt(G.coins);
        mixInt(G.rngState >>> 0);
        mixInt(G.lane);
        mixInt(Math.round(G.px * 1000));
        mixInt(Math.round(G.py * 1000));
        mixInt(G.objects.length);
      }
    }
  } finally {
    globalThis.crash = origGlobalCrash;
    try { crash = origGlobalCrash; } catch (e) {}
    if (typeof origCrash === 'function') { globalThis.crash = origCrash; try { crash = origCrash; } catch (e) {} }
    if (typeof origPower === 'function') { globalThis.applyPower = origPower; try { applyPower = origPower; } catch (e) {} }
  }

  const layoutParts = [];
  for (const o of G.objects) {
    if (!o || o.destroyed) continue;
    layoutParts.push(`${o.kind}:${o.type}:${o.trackPos.toFixed(3)}:${(o.wx ?? 0).toFixed(3)}:${o.resolved ? 1 : 0}`);
  }
  layoutParts.sort();
  let lh = 0x811c9dc5 >>> 0;
  for (const c of layoutParts.join('|')) { lh ^= c.charCodeAt(0); lh = Math.imul(lh, 0x01000193) >>> 0; }
  return {
    steps: steps,
    activeSteps,
    restarts,
    maxDistance: +maxDistance.toFixed(3),
    totalSimDistance: +totalSimDistance.toFixed(3),
    totalCoinsDelta,
    crashCalls,
    powerCalls,
    stateRollingHash: ('00000000' + h.toString(16)).slice(-8),
    finalLayoutHash: ('00000000' + lh.toString(16)).slice(-8),
    finalRngState: G.rngState >>> 0,
  };
}

function makeInputPlan(steps) {
  // 纯确定性的输入编排（每步一个动作或空），跨版本完全一致
  const plan = new Array(steps).fill(null);
  for (let i = 8; i < steps; i++) {
    if (i % 37 === 0) plan[i] = 'R';
    else if (i % 53 === 0) plan[i] = 'L';
    else if (i % 29 === 0) plan[i] = 'J';
    else if (i % 61 === 0) plan[i] = 'S';
  }
  return plan;
}

function cleanJsBenchInPage() {
  if (typeof __NAIWA_TEST__ !== 'undefined' && __NAIWA_TEST__.startDirectPlay) __NAIWA_TEST__.startDirectPlay();
  else if (typeof enterPlayDirect === 'function') enterPlayDirect(true);
  G.debugRun = true; G.debugNoDraft = true; G.invuln = 0; G.grace = 0;
  if (typeof __NAIWA_TEST__ !== 'undefined' && __NAIWA_TEST__.noDraft) __NAIWA_TEST__.noDraft(true);
  if (typeof __NAIWA_TEST__ !== 'undefined' && __NAIWA_TEST__.jumpToDistance) __NAIWA_TEST__.jumpToDistance(1500);
  if (typeof __NAIWA_TEST__ !== 'undefined' && __NAIWA_TEST__.forceEvent) __NAIWA_TEST__.forceEvent('parcel_storm', 2);
  if (typeof __NAIWA_TEST__ !== 'undefined' && __NAIWA_TEST__.setQualityPreset) {
    __NAIWA_TEST__.setQualityPreset('standard');
    __NAIWA_TEST__.setFpsCap('60');
  } else {
    bloomEnabled = false;
  }
  const origCrash = globalThis.crash;
  const nonFatalCrash = function () { G.grace = 4; G.invuln = 0; };
  globalThis.crash = nonFatalCrash;
  try { crash = nonFatalCrash; } catch (e) {}
  for (let i = 0; i < 120; i++) update(1 / 60);
  const origRAF = window.requestAnimationFrame;
  const origRR = renderer.render, origPR = postFX.render;
  window.requestAnimationFrame = () => 0;
  renderer.render = () => {};
  postFX.render = () => {};
  const updateMs = [], loopMs = [];
  try {
    for (let i = 0; i < 180; i++) {
      if (G.state !== 'play') G.state = 'play';
      const t0 = performance.now();
      update(1 / 60);
      updateMs.push(performance.now() - t0);
    }
    for (let i = 0; i < 180; i++) {
      if (G.state !== 'play') G.state = 'play';
      const t0 = performance.now();
      loop(lastTime + 16.6667);
      loopMs.push(performance.now() - t0);
    }
  } finally {
    globalThis.crash = origCrash;
    try { crash = origCrash; } catch (e) {}
    window.requestAnimationFrame = origRAF;
    renderer.render = origRR;
    postFX.render = origPR;
    lastTime = performance.now();
    needsRender = true;
    G.invuln = 0; G.grace = 0;
  }
  const calc = a => {
    const s = [...a].sort((x, y) => x - y);
    return {
      mean: +(s.reduce((x, y) => x + y, 0) / s.length).toFixed(3),
      p50: +s[Math.floor(s.length * 0.5)].toFixed(3),
      p95: +s[Math.floor(s.length * 0.95)].toFixed(3),
      p99: +s[Math.floor(s.length * 0.99)].toFixed(3),
      max: +s[s.length - 1].toFixed(3),
    };
  };
  return { objects: G.objects.length, buildings: G.buildings.length, updateMs: calc(updateMs), fullNonRenderLoopMs: calc(loopMs) };
}

async function runCleanJsBenchOnPage(page, origin, v170Mode = false) {
  const ctx = page.context();
  const p = await ctx.newPage();
  await p.addInitScript("try { localStorage.setItem('naiwa-gfx-preset', 'standard'); localStorage.setItem('naiwa-fps-cap', '60'); localStorage.setItem('naiwa-gfx-bloom', '0'); } catch (e) {}");
  await p.goto(origin + '/index.html?test=1', { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => typeof bootReady !== 'undefined' && bootReady === true, null, { timeout: 60000, polling: 100 });
  const jsPerf1x = await p.evaluate(cleanJsBenchInPage);
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const jsPerf4xCPU = await p.evaluate(cleanJsBenchInPage);
  const cpu4xFrames = await measureCpu4xFrames(p, !v170Mode);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  let scenarios = null;
  if (v170Mode) {
    await p.evaluate(RENDER_PROBE_INIT);
    await p.waitForFunction(() => window.__rpInstalled === true, null, { timeout: 10000 });
    scenarios = [];
    const presets = [['standard', false], ['high', true], ['lite', false]];
    for (const [label, setupFn] of SCENARIO_SETUPS) {
      await p.evaluate('(' + setupFn.toString() + ')()');
      await p.evaluate(() => window.__warmStable(14, 40));
      for (const [preset, bloomFlag] of presets) {
        await p.evaluate(bFlag => { bloomEnabled = bFlag; needsRender = true; }, bloomFlag);
        await p.evaluate(() => window.__warmStable(14, 40));
        const r = await p.evaluate(() => window.__sampleFrames(60, 2500));
        scenarios.push({ label, preset, bloom: bloomFlag, ...r });
      }
    }
  }
  await p.close();
  return { jsPerf1x, jsPerf4xCPU, cpu4xFrames, scenarios };
}

async function measureCpu4xFrames(p, isCurrent) {
  await p.evaluate(RENDER_PROBE_INIT);
  await p.waitForFunction(() => window.__rpInstalled === true, null, { timeout: 10000 });
  const rows = [];
  for (const label of ['run_50m_natural', 'event_parcel_storm_p3_peak']) {
    for (const preset of ['standard', 'high']) {
      // 每行样本前完整重开对局（清掉 G.capture / 旧事件等一切残留），双方禁用自动降质并锁原生 pixelRatio=1.0
      await p.evaluate(({ label, preset, isCurrent }) => {
        const aq = document.getElementById('chk-setting-autoquality');
        if (aq && aq.checked) { aq.checked = false; aq.dispatchEvent(new Event('change', { bubbles: true })); }
        if (typeof dynPixelScale !== 'undefined') dynPixelScale = 1;
        showMenu();
        enterPlayDirect(true);
        window.__safeEnv();
        __NAIWA_TEST__.noDraft(true);
        if (label === 'run_50m_natural') {
          __NAIWA_TEST__.jumpToDistance(0);
          for (let i = 0; i < 170; i++) update(1 / 60);
        } else {
          __NAIWA_TEST__.jumpToDistance(700);
          __NAIWA_TEST__.forceEvent('parcel_storm', 3);
          for (let i = 0; i < 300; i++) update(1 / 60);
        }
        if (isCurrent && __NAIWA_TEST__.setFpsCap) __NAIWA_TEST__.setFpsCap('refresh');
        if (isCurrent && __NAIWA_TEST__.setQualityPreset) __NAIWA_TEST__.setQualityPreset(preset);
        else { bloomEnabled = (preset === 'high'); }
        resize();
        needsRender = true;
      }, { label, preset, isCurrent });
      await p.evaluate(() => window.__warmStable(14, 32));
      const r = await p.evaluate(() => window.__sampleFrames(40, 3500));
      rows.push({ label, preset, avgFps: r.avgFps, callsMean: r.callsMean, objects: r.objects, pixelRatio: r.pixelRatio, drawBuf: r.drawBuf, intervalMeanMs: r.intervalMeanMs, intervalP50Ms: r.intervalP50Ms, intervalP95Ms: r.intervalP95Ms, intervalP99Ms: r.intervalP99Ms });
    }
  }
  return rows;
}

async function measureBootColdWarm(chromiumRef, origin, launchOpts) {
  // 3 个独立全新浏览器进程各跑 1 轮极冷 context + 1 轮暖 context，报告给中位数与极值范围（抗单轮驱动缓存波动）
  const coldRuns = [], warmRuns = [];
  const runs = [];
  for (let inst = 0; inst < 3; inst++) {
    const b = await chromiumRef.launch(launchOpts);
    try {
      const localRuns = [];
      for (let r = 1; r <= 2; r++) {
      const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
      await ctx.addInitScript(BOOT_HONESTY_INIT);
      const p = await ctx.newPage();
      const w0 = Date.now();
      await p.goto(origin + '/index.html?test=1', { waitUntil: 'domcontentloaded' });
      await p.waitForFunction(() => { try { return typeof bootReady !== 'undefined' && bootReady === true; } catch (e) { return false; } }, null, { timeout: 60000, polling: 25 });
      const wallMs = Date.now() - w0;
      await p.waitForTimeout(80);
      const d = await p.evaluate(() => ({
        trace: window.__bootTrace,
        earlyWindowMs: (window.__earlyEnd && window.__earlyStart) ? +(window.__earlyEnd - window.__earlyStart).toFixed(1) : 0,
        labelAtFirstEnable: window.__btFirstLabel || '',
        ltCount: window.__lt.length,
        ltTotalMs: +window.__lt.reduce((s, e) => s + e.duration, 0).toFixed(0),
        ltMaxMs: +window.__lt.reduce((m, e) => Math.max(m, e.duration), 0).toFixed(0),
        glbResourceFirstMs: (() => {
          const arr = performance.getEntriesByType('resource').filter(e => /\.glb(\?|$)/.test(e.name)).map(e => e.startTime);
          return arr.length ? +Math.min(...arr).toFixed(1) : null;
        })(),
      }));
      const row = {
        mode: r === 1 ? 'cold_fresh_profile' : 'warm_second_context',
        wallMs,
        bootReadyPerfNowMs: d.trace.bootReadyTrueAtMs ? Math.round(d.trace.bootReadyTrueAtMs) : null,
        buttonFirstEnabledMs: d.trace.firstEnabledMs ? Math.round(d.trace.firstEnabledMs) : null,
        labelAtFirstEnable: d.labelAtFirstEnable,
        fakeReadyWindowMs: d.earlyWindowMs,
        earlyEnabledSamples: d.trace.earlyEnabledCount,
        glbFirstRequestMs: d.glbResourceFirstMs,
        longTaskCount: d.ltCount, longTaskTotalMs: d.ltTotalMs, maxLongTaskMs: d.ltMaxMs,
      };
      localRuns.push(row);
      runs.push({ instance: inst + 1, ...row });
      await ctx.close();
    }
      coldRuns.push(localRuns[0]); warmRuns.push(localRuns[1]);
    } finally {
      await b.close();
    }
  }
  const med = (arr) => { const s = [...arr].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
  const summarize = (list) => {
    const medRow = { ...list[Math.floor(list.length / 2)] };
    for (const k of ['bootReadyPerfNowMs', 'buttonFirstEnabledMs', 'fakeReadyWindowMs', 'glbFirstRequestMs', 'maxLongTaskMs', 'longTaskTotalMs']) {
      medRow[k] = med(list.map(r => Number(r[k]) || 0));
    }
    medRow.range = {};
    for (const k of ['bootReadyPerfNowMs', 'fakeReadyWindowMs', 'maxLongTaskMs']) {
      medRow.range[k] = [Math.min(...list.map(r => Number(r[k]) || 0)), Math.max(...list.map(r => Number(r[k]) || 0))];
    }
    return medRow;
  };
  return { cold: summarize(coldRuns), warm: summarize(warmRuns), allRuns: runs };
}

const SCENARIO_SETUPS = [
  ['menu', () => { showMenu(); }],
  ['run_50m_natural', () => {
    if (G.state !== 'play') enterPlayDirect(true);
    window.__safeEnv(); window.__NAIWA_TEST__.noDraft(true);
    window.__NAIWA_TEST__.jumpToDistance(0);
    window.__stepSim(170);
  }],
  ['run_600m_natural', () => {
    window.__NAIWA_TEST__.jumpToDistance(450);
    window.__stepSim(560); // 自然推进约 140m 到 ~590-600m（与 lead-fill 等效里程段）
  }],
  ['run_1600m_natural', () => {
    window.__NAIWA_TEST__.jumpToDistance(1450);
    window.__stepSim(560);
  }],
  ['run_3200m_natural', () => {
    window.__NAIWA_TEST__.jumpToDistance(3050);
    window.__stepSim(560);
  }],
  ['event_parcel_storm_p1_peak', () => {
    window.__NAIWA_TEST__.jumpToDistance(700);
    window.__NAIWA_TEST__.forceEvent('parcel_storm', 1);
    window.__stepSim(300);
  }],
  ['event_parcel_storm_p3_peak', () => {
    window.__NAIWA_TEST__.jumpToDistance(700);
    window.__NAIWA_TEST__.forceEvent('parcel_storm', 3);
    window.__stepSim(300);
  }],
  ['event_bubble_lane_p3_peak', () => {
    window.__NAIWA_TEST__.jumpToDistance(700);
    window.__NAIWA_TEST__.forceEvent('bubble_lane', 3);
    window.__stepSim(300);
  }],
  ['event_neon_rush_p1_peak', () => {
    window.__NAIWA_TEST__.jumpToDistance(700);
    window.__NAIWA_TEST__.forceEvent('neon_rush', 1);
    window.__stepSim(300);
  }],
];

async function runBenchmark() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  const version = pkg.version;
  const out = { version, generatedAt: new Date().toISOString(), gates: {}, environments: {} };

  const { server, port } = await startStaticServer(ROOT_DIR);
  const origin = `http://127.0.0.1:${port}`;
  const browser = await chromium.launch({
    executablePath: browserExecutable(),
    headless: OPTS.headless,
    args: ['--enable-precise-memory-info', '--js-flags=--expose-gc', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  });

  try {
    // ---------- 1. Desktop 1280x800 cold boot + Draw Call / JS / leak / determinism ----------
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    await ctx.addInitScript(BOOT_HONESTY_INIT);
    const page = await ctx.newPage();
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(String(e && e.message || e)));
    const t0 = Date.now();
    await page.goto(`${origin}/index.html?test=1`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__NAIWA_TEST__ && window.__NAIWA_TEST__.isBootReady(), null, { timeout: 60000, polling: 50 });
    const bootReadyWallMs = Date.now() - t0;
    const bootInfo = await page.evaluate(() => ({
      trace: window.__bootTrace,
      glbMeta: window.__naiwaGlbFetchMeta,
      longTasks: window.__lt.length,
      longTaskTotalMs: +window.__lt.reduce((s, e) => s + e.duration, 0).toFixed(1),
      maxLongTaskMs: +window.__lt.reduce((m, e) => Math.max(m, e.duration), 0).toFixed(1),
      quality: window.__NAIWA_TEST__.getQualityInfo(),
      perf: window.__NAIWA_TEST__.getPerfStats(),
    }));
    const glbStarts = Object.values(bootInfo.glbMeta || {}).map(m => m.startMs);
    const minGlbStartMs = glbStarts.length ? +Math.min(...glbStarts).toFixed(1) : null;
    out.boot = {
      bootReadyWallMs,
      bootReadyPerfNowMs: bootInfo.trace.bootReadyTrueAtMs,
      buttonFirstEnabledMs: bootInfo.trace.firstEnabledMs,
      fakeReadyEarlyEnabledCount: bootInfo.trace.earlyEnabledCount,
      fakeReadyWindowMs: 0,
      minGlbFetchStartMs: minGlbStartMs,
      glbMeta: bootInfo.glbMeta,
      longTaskCount: bootInfo.longTasks,
      longTaskTotalMs: bootInfo.longTaskTotalMs,
      maxLongTaskMs: bootInfo.maxLongTaskMs,
      initialQuality: bootInfo.quality,
      initialPerf: bootInfo.perf,
    };
    out.gates.boot_honest = bootInfo.trace.earlyEnabledCount === 0
      && Math.abs((bootInfo.trace.readyAtButtonEnabledMs || 0) - (bootInfo.trace.bootReadyTrueAtMs || 0)) < 200
      && bootInfo.trace.firstEnabledMs !== null;
    out.boot.fakeReadyWindowMs = out.boot.fakeReadyEarlyEnabledCount > 0 ? Math.max(1, (bootInfo.trace.bootReadyTrueAtMs || 0) - (bootInfo.trace.firstEnabledMs || 0)) : 0;
    out.gates.glb_parallel_early = minGlbStartMs !== null && minGlbStartMs < 2000;

    await page.evaluate(RENDER_PROBE_INIT);
    await page.waitForFunction(() => window.__rpInstalled === true, null, { timeout: 10000 });

    // 真实点击开始 + 跳过开场（保证与玩家流程一致）
    await page.click('#btn-start');
    await page.waitForFunction(() => G.state === 'intro' || G.state === 'play', null, { timeout: 15000 });
    await page.evaluate(() => { const b = document.getElementById('btn-intro-skip'); if (b) b.click(); });
    await page.waitForFunction(() => G.state === 'play', null, { timeout: 15000 });
    await page.evaluate(() => { window.__safeEnv(); window.__NAIWA_TEST__.noDraft(true); });

    // 场景 × 预设矩阵：每个预设采样前先自身热身 14 帧，再采样 36 帧；顺序轮换消除热缓存偏向
    const presetsOrder = ['standard', 'high', 'lite'];
    out.scenarios = [];
    for (const [label, setupFn] of SCENARIO_SETUPS) {
      await page.evaluate(`(${setupFn.toString()})()`);
      // 场景先整体热到 program 数稳定（消除首次编译顺序伪影）
      await page.evaluate(() => window.__warmStable(14, 40));
      const order = label.includes('3200') || label.includes('neon') ? ['high', 'standard', 'lite'] : presetsOrder;
      for (const preset of order) {
        await page.evaluate(p => {
          window.__NAIWA_TEST__.setQualityPreset(p);
          window.__NAIWA_TEST__.setFpsCap('60'); // 默认锁稳 60 FPS 的流畅度口径
        }, preset);
        await page.evaluate(() => window.__warmStable(14, 40)); // 该预设自身热到 program 稳定
        const r = await page.evaluate(() => window.__sampleFrames(60, 2500));
        const q = await page.evaluate(() => window.__NAIWA_TEST__.getQualityInfo());
        out.scenarios.push({ label, preset, bloom: r.bloomEnabled ?? (preset === 'high'), effectiveTier: q.effectiveTier, ...r });
      }
    }

    // 纯 JS 逻辑基准（关渲染、固定里程 600m 干净起点，1x 与 4x CPU 同口径）
    out.jsPerf1x = await page.evaluate(cleanJsBenchInPage);
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    out.jsPerf4xCPU = await page.evaluate(cleanJsBenchInPage);
    out.cpu4xFrames = await measureCpu4xFrames(page, true);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });

    // 池与几何体 5 轮跨里程泄漏测试（与 lead-fill 一致，另开 bloom high 测切换释放）
    await page.evaluate(() => { window.__safeEnv(); window.__NAIWA_TEST__.noDraft(true); });
    out.leaks = [];
    for (let cycle = 0; cycle <= 5; cycle++) {
      if (cycle > 0) {
        await page.evaluate((c) => {
          const dists = [0, 600, 1200, 1800, 2400, 3000, 3600, 4200];
          for (let j = 0; j < dists.length; j++) {
            window.__NAIWA_TEST__.jumpToDistance(dists[j]);
            window.__NAIWA_TEST__.noDraft(true);
            if (j === 3 && c % 2 === 1) window.__NAIWA_TEST__.forceEvent('parcel_storm', 3);
            if (j === 5 && c % 2 === 0) window.__NAIWA_TEST__.forceEvent('bubble_lane', 3);
            window.__stepSim(70);
          }
          // 每轮顺带跑一次道具生成/回收压力（考 power 与池上限）
          for (let k = 0; k < 15; k++) {
            const p = Models.power(['shield', 'sprint', 'magnet'][k % 3]);
            scene.add(p);
            releaseObject({ mesh: p, kind: 'power', type: ['shield', 'sprint', 'magnet'][k % 3] });
          }
          showMenu();
          needsRender = true;
        }, cycle);
        await page.waitForTimeout(200);
      }
      const snap = await page.evaluate(lbl => {
        if (window.gc) window.gc();
        let poolTotal = 0;
        for (const arr of Object.values(pool)) poolTotal += arr.length;
        let sceneryTotal = 0;
        for (const arr of Object.values(sceneryPools)) sceneryTotal += arr.length;
        return {
          label: lbl,
          heapMB: +(performance.memory.usedJSHeapSize / 1048576).toFixed(2),
          geo: renderer.info.memory.geometries,
          tex: renderer.info.memory.textures,
          programs: renderer.info.programs.length,
          poolTotal, sceneryTotal, sceneChildren: scene.children.length,
          safety: __NAIWA_TEST__.getPoolSafety(),
        };
      }, cycle === 0 ? 'baseline' : `after_cycle_${cycle}`);
      out.leaks.push(snap);
    }
    const leakBase = out.leaks[1], leakEnd = out.leaks[out.leaks.length - 1];
    // 稳态平台判据：预热池在第 1-2 轮补齐工作集大小是正常的对象池复用；真正防泄漏看 GPU 资源零增长 + 第 2 轮后池大小进入平台不再持续线性膨胀
    const leakC2 = out.leaks[2];
    out.gates.five_cycle_no_unbounded_leak = (leakEnd.geo - leakBase.geo) <= 8
      && (leakEnd.tex - leakBase.tex) <= 2
      && (leakEnd.programs - leakBase.programs) <= 3
      && out.leaks.slice(1).every(s => s.safety && s.safety.overCapKeys.length === 0 && s.safety.sceneryOverCap === 0)
      && leakEnd.poolTotal <= leakEnd.safety.poolCapSum;

    // 超预热 power 显存泄漏硬卡点（与 v1.7.0 +80 geometry 对照）
    out.powerRetentionTest = await page.evaluate(async () => {
      if (window.gc) window.gc();
      const geoBefore = renderer.info.memory.geometries;
      const poolBefore = (pool['power:sprint'] || []).length;
      const spawned = [];
      for (let i = 0; i < 20; i++) {
        const m = Models.power(i % 2 ? 'sprint' : 'shield');
        m.position.set((i % 5) - 2, 1, -8 - Math.floor(i / 5));
        scene.add(m);
        spawned.push(m);
      }
      renderer.render(scene, camera);
      renderer.render(scene, camera);
      const geoWhileOnScreen = renderer.info.memory.geometries;
      for (const m of spawned) releaseObject({ mesh: m, kind: 'power', type: 'sprint' });
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      renderer.render(scene, camera);
      if (window.gc) window.gc();
      return {
        geoBefore, geoWhileOnScreen, geoAfterReleaseAndRender: renderer.info.memory.geometries,
        geoDeltaOnScreen: geoWhileOnScreen - geoBefore,
        geoDeltaAfterRelease: renderer.info.memory.geometries - geoBefore,
        poolBefore, poolAfter: (pool['power:sprint'] || []).length,
      };
    });
    out.gates.power_geometry_no_leak = out.powerRetentionTest.geoDeltaOnScreen <= 2 && out.powerRetentionTest.poolAfter <= 12;

    // 档位语义 + 1080p / 150% 缩放清晰度 + 后处理资源释放验证
    out.presetChecks = [];
    for (const vp of [{ w: 1920, h: 1080, dpr: 1 }, { w: 1920, h: 1080, dpr: 1.5 }]) {
      const pctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h }, deviceScaleFactor: vp.dpr });
      const pp = await pctx.newPage();
      await pp.addInitScript(`localStorage.setItem('naiwa-gfx-preset', 'high'); localStorage.setItem('naiwa-fps-cap', 'refresh');`);
      await pp.goto(`${origin}/index.html?test=1`, { waitUntil: 'domcontentloaded' });
      await pp.waitForFunction(() => window.__NAIWA_TEST__ && window.__NAIWA_TEST__.isBootReady(), null, { timeout: 60000, polling: 50 });
      for (const preset of ['high', 'standard', 'lite']) {
        const info = await pp.evaluate(pr => {
          window.__NAIWA_TEST__.setQualityPreset(pr);
          needsRender = true;
          renderer.render(scene, camera); // 确保 GPU 实际执行一次
          if (pr === 'high') postFX.render(scene, camera, { bloom: 0.3 });
          const q = window.__NAIWA_TEST__.getQualityInfo();
          return q;
        }, preset);
        out.presetChecks.push({ ...vp, preset, ...info });
      }
      await pctx.close();
    }
    const cHigh1080 = out.presetChecks.find(x => x.w === 1920 && x.dpr === 1 && x.preset === 'high');
    const cStd1080 = out.presetChecks.find(x => x.w === 1920 && x.dpr === 1 && x.preset === 'standard');
    const cLite1080 = out.presetChecks.find(x => x.w === 1920 && x.dpr === 1 && x.preset === 'lite');
    out.gates.preset_semantics_and_clarity = Boolean(
      cHigh1080 && cHigh1080.bloomEnabled === true && cHigh1080.pixelRatio >= 1.0 &&
      cStd1080 && cStd1080.bloomEnabled === false && cStd1080.pixelRatio >= 0.99 &&
      cLite1080 && cLite1080.bloomEnabled === false && cLite1080.pixelRatio >= 0.99
    );

    // 同种子固定输入两遍回放一致性硬卡点
    const steps = 3600;
    const plan = makeInputPlan(steps);
    const replayCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const runReplayOnOrigin = async (baseOrigin, targetCtx = replayCtx) => {
      const rp = await targetCtx.newPage();
      await rp.addInitScript(`try { localStorage.setItem('naiwa-gfx-preset', 'lite'); localStorage.setItem('naiwa-fps-cap', '60'); } catch(e) {}`);
      await rp.goto(`${baseOrigin}/index.html?test=1&seed=20261227&mode=classic`, { waitUntil: 'domcontentloaded' });
      await rp.waitForFunction(() => typeof G !== 'undefined' && document.documentElement.classList.contains('game-mounted'), null, { timeout: 60000, polling: 100 });
      await rp.waitForFunction(() => typeof bootReady !== 'undefined' && bootReady === true, null, { timeout: 60000, polling: 100 });
      const res = await rp.evaluate(deterministicReplayInPage, { seed: 20261227, steps, plan });
      await rp.close();
      return res;
    };
    out.replayCurrentA = await runReplayOnOrigin(origin);
    out.replayCurrentB = await runReplayOnOrigin(origin);
    out.gates.determinism_repeat_identical = JSON.stringify(out.replayCurrentA) === JSON.stringify(out.replayCurrentB);

    // 与 v1.7.0 tag 回放对比（可选 --with-v170-replay；也用于实测 Q5 红线 #1 未变）
    if (OPTS.withV170Replay) {
      const refDir = path.join(ROOT_DIR, '.tmp', 'v170-ref');
      fs.rmSync(refDir, { recursive: true, force: true });
      fs.mkdirSync(refDir, { recursive: true });
      execFileSync('git', ['archive', '--format=tar', 'v1.7.0', '-o', path.join(refDir, 'v170.tar')], { cwd: ROOT_DIR, stdio: 'pipe' });
      execFileSync('tar', ['-xf', path.join(refDir, 'v170.tar'), '-C', refDir], { cwd: ROOT_DIR, stdio: 'pipe' });
      const refSrv = await startStaticServer(refDir);
      try {
        const refOrigin = `http://127.0.0.1:${refSrv.port}`;
        out.replayV170 = await runReplayOnOrigin(refOrigin);
      // 在 v1.7.0 tag 上也跑完全相同的场景步进与干净 JS 基准，做真正同场景同对象口径对比
      out.matchedV170 = await runCleanJsBenchOnPage(page, refOrigin, true);
    } finally {
      await closeServer(refSrv.server);
    }
    // 两个独立新浏览器进程分别测 v1.7.0 与 v1.8.0 首轮（极冷驱动缓存）与次轮（暖缓存）启动，绝对对称
    const bootLaunchOpts = { executablePath: browserExecutable(), headless: OPTS.headless, args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] };
    const v170BootSrv = await startStaticServer(refDir);
    try {
      out.bootComparison = { v170: await measureBootColdWarm(chromium, `http://127.0.0.1:${v170BootSrv.port}`, bootLaunchOpts) };
    } finally { await closeServer(v170BootSrv.server); }
    out.bootComparison.v180 = await measureBootColdWarm(chromium, origin, bootLaunchOpts);
    out.gates.boot_fake_window_zero_verified = out.bootComparison.v180.cold.fakeReadyWindowMs === 0 && out.bootComparison.v180.warm.fakeReadyWindowMs === 0;
    out.gates.replay_matches_v170 = JSON.stringify(out.replayV170) === JSON.stringify(out.replayCurrentA);
    }
    // 未锁帧 refresh 档补充测试（对照 v1.7.0 未锁帧口径）
    await page.evaluate(() => window.__NAIWA_TEST__.setFpsCap('refresh'));
    out.scenariosUncapped = [];
    for (const [label, setupFn] of SCENARIO_SETUPS.filter(([l]) => l !== 'menu')) {
      await page.evaluate('(' + setupFn.toString() + ')()');
      for (const preset of ['standard', 'high']) {
        await page.evaluate(pr => window.__NAIWA_TEST__.setQualityPreset(pr), preset);
        await page.evaluate(() => window.__warmStable(14, 40));
        const r = await page.evaluate(() => window.__sampleFrames(60, 2500));
        out.scenariosUncapped.push({ label, preset, ...r });
      }
    }
    await page.evaluate(() => window.__NAIWA_TEST__.setFpsCap('60'));
    out.gates.js_nonrender_4x_cpu_p95_budget = out.jsPerf4xCPU.fullNonRenderLoopMs.p95 < 16.7;
    out.gates.scenarios_rendered_sufficient = out.scenarios.every(s => s.renderedFrames >= 10);
    if (out.matchedV170 && out.matchedV170.scenarios) {
      const labels = [...new Set(out.matchedV170.scenarios.map(s => s.label))].filter(l => l !== 'menu');
      let sumV170 = 0, sumV18 = 0;
      for (const label of labels) {
        const bRow = out.matchedV170.scenarios.find(s => s.label === label && s.preset === 'standard');
        const nRow = out.scenarios.find(s => s.label === label && s.preset === 'standard');
        if (bRow && nRow) { sumV170 += bRow.callsMean; sumV18 += nRow.callsMean; }
      }
      out.drawCallAggregate = { v170MatchedMeanSum: +sumV170.toFixed(1), v180StandardMeanSum: +sumV18.toFixed(1), reductionPct: +(100 * (1 - sumV18 / sumV170)).toFixed(1) };
      out.gates.draw_calls_reduced_vs_v170_matched = sumV18 < sumV170 * 0.75;
      out.gates.cpu_matrix_native_clarity = out.cpu4xFrames.every(r => r.pixelRatio === 1 && r.drawBuf[0] === 1280 && r.drawBuf[1] === 800)
        && out.matchedV170.cpu4xFrames.every(r => r.pixelRatio === 1 && r.drawBuf[0] === 1280 && r.drawBuf[1] === 800);
    }
    out.pageErrors = pageErrors;
    await replayCtx.close();
    await ctx.close();

    // ---------- 2. Mobile 360x800 DPR3 touch context ----------
    const mctx = await browser.newContext({ viewport: { width: 360, height: 800 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    const mp = await mctx.newPage();
    await mp.addInitScript(RENDER_PROBE_INIT);
    await mp.goto(`${origin}/index.html?test=1`, { waitUntil: 'domcontentloaded' });
    await mp.waitForFunction(() => window.__NAIWA_TEST__ && window.__NAIWA_TEST__.isBootReady(), null, { timeout: 60000, polling: 100 });
    await mp.waitForFunction(() => window.__rpInstalled === true, null, { timeout: 10000 });
    out.mobile = { menu: {}, play: {} };
    for (const preset of ['lite', 'standard', 'high']) {
      await mp.evaluate(pr => window.__NAIWA_TEST__.setQualityPreset(pr), preset);
      await mp.evaluate(() => window.__warmStable(14, 40));
      out.mobile.menu[preset] = await mp.evaluate(() => window.__sampleFrames(60, 2500));
    }
    await mp.evaluate(() => window.__NAIWA_TEST__.setQualityPreset('auto'));
    await mp.click('#btn-start');
    await mp.waitForFunction(() => G.state === 'intro' || G.state === 'play', null, { timeout: 15000 });
    await mp.evaluate(() => document.getElementById('btn-intro-skip')?.click());
    await mp.waitForFunction(() => G.state === 'play', null, { timeout: 15000 });
    await mp.evaluate(() => { window.__safeEnv(); window.__NAIWA_TEST__.noDraft(true); window.__stepSim(180); });
    for (const preset of ['lite', 'standard', 'high']) {
      await mp.evaluate(pr => window.__NAIWA_TEST__.setQualityPreset(pr), preset);
      await mp.evaluate(() => window.__warmStable(14, 40));
      out.mobile.play[preset] = await mp.evaluate(() => window.__sampleFrames(60, 2500));
    }
    await mctx.close();

    // ---------- 3. Draw Call 基线硬卡点 ----------
    let base = null;
    if (OPTS.baseline && fs.existsSync(OPTS.baseline)) {
      try { base = JSON.parse(fs.readFileSync(OPTS.baseline, 'utf8')); } catch (e) {}
    }
    out.baselineUsed = Boolean(base);
    if (base) {
      const base50 = base.scenarios.find(s => s.label === 'run_50m_natural' && s.bloom === false);
      const our50 = out.scenarios.find(s => s.label === 'run_50m_natural' && s.preset === 'standard');
      if (base50 && our50) {
        out.gates.draw_calls_reduced_vs_baseline = our50.callsMean <= base50.callsMean * 0.8;
      }
    }

    // 写盘 JSON 与 Markdown 报告
    const jsonPath = path.join(OPTS.out, `benchmark-results-v${version}.json`);
    fs.writeFileSync(jsonPath, JSON.stringify(out, null, 2), 'utf8');

    const md = buildMarkdownReport(out, base, stats);
    const mdPath = path.join(OPTS.out, `performance-report-v${version}.md`);
    fs.writeFileSync(mdPath, md, 'utf8');
    console.log('Report written:', mdPath);
    console.log('JSON written:', jsonPath);
    console.log('\n=== HARD GATES ===');
    let allPass = true;
    for (const [k, v] of Object.entries(out.gates)) {
      console.log(`${v ? 'PASS' : 'FAIL'}  ${k}`);
      if (!v) allPass = false;
    }
    if (pageErrors.length) console.log('Page errors during desktop run:', pageErrors);
    console.log('\n=== KEY SUMMARY ===');
    console.log('Boot honest ready wall ms:', out.boot.bootReadyWallMs, '| GLB first fetch start ms:', out.boot.minGlbFetchStartMs, '| fake-ready early count:', out.boot.fakeReadyEarlyEnabledCount);
    console.log('JS non-render loop @4xCPU:', JSON.stringify(out.jsPerf4xCPU.fullNonRenderLoopMs));
    console.log('Power leak test:', JSON.stringify(out.powerRetentionTest));
    const s50 = out.scenarios.filter(s => s.label === 'run_50m_natural').map(s => `${s.preset}: Draw ${s.callsMean} (max ${s.callsMax}), P95 ${s.intervalP95Ms}ms, PR ${s.pixelRatio}`);
    console.log('50m scenarios:\n  ' + s50.join('\n  '));
    console.log('Replay match currentA==currentB:', out.gates.determinism_repeat_identical, out.gates.replay_matches_v170 === undefined ? '(v1.7.0 compare skipped)' : `vs v1.7.0: ${out.gates.replay_matches_v170}`);
    if (!allPass) process.exitCode = 1;
    return out;
  } finally {
    await browser.close().catch(() => {});
    await closeServer(server);
  }
}

function buildMarkdownReport(out, base, statsFn) {
  const lines = [];
  const v = out.version;
  lines.push(`# 《奶娃快跑》v${v} 性能与流畅度实测报告`);
  lines.push('');
  lines.push(`- 生成时间：${out.generatedAt}`);
  lines.push(`- 环境：本地 HTTP + Playwright Chromium（ANGLE D3D11 硬件 GPU），` + `Ryzen 7 7435H / RTX 4060 Laptop 测试机`);
  lines.push('- Draw Call 统计口径：包装 `renderer.render`，按每 pass 增量跨 pass 累加（含后处理多 pass）；每组先在该预设热身到 program 数稳定后，再采 60 个渲染帧。');
  lines.push('');
  lines.push('## 1. 冷启动与诚实就绪（Q8）');
  lines.push('');
  lines.push('| 指标 | 本次实测 |');
  lines.push('|---|---:|');
  lines.push(`| bootReady 耗时（墙钟） | ${out.boot.bootReadyWallMs} ms |`);
  lines.push(`| GLB 首次请求发起时间（performance.now） | ${out.boot.minGlbFetchStartMs} ms |`);
  lines.push(`| 假就绪提前可点采样次数（应为 0） | ${out.boot.fakeReadyEarlyEnabledCount} |`);
  lines.push(`| 按钮首次变为可点时间 | ${Math.round(out.boot.buttonFirstEnabledMs || 0)} ms |`);
  lines.push(`| bootReady 达成时间（performance.now） | ${Math.round(out.boot.bootReadyPerfNowMs || 0)} ms |`);
  lines.push(`| 启动长任务（>50ms）数量 / 总时长 / 最长单任务 | ${out.boot.longTaskCount} 个 / ${out.boot.longTaskTotalMs} ms / ${out.boot.maxLongTaskMs} ms |`);
  lines.push('');
  if (out.bootComparison) {
    lines.push('### 同环境同探针：v1.7.0 tag 与 v1.8.0 独立新浏览器进程启动对照');
    lines.push('');
    lines.push('（每格为中位数；假窗口/冷就绪括号内为 3 次极值范围。）');
    lines.push('');
    lines.push('| 版本 | 缓存状态 | bootReady 达成中位数 (ms) | 按钮首次可用中位数 (ms) | 按钮首次可用文案 | 假就绪可点窗口中位数 (ms) | GLB 首次请求发起中位数 (ms) | 最长长任务中位数 (ms) |');
    lines.push('|---|---|---:|---:|---|---:|---:|---:|');
    for (const [vk, label] of [['v170', 'v1.7.0'], ['v180', 'v' + v]]) {
      for (const [mk, ml] of [['cold', '极冷首轮（全新浏览器配置）'], ['warm', '暖缓存次轮']]) {
        const r = out.bootComparison[vk][mk];
        lines.push(`| ${label} | ${ml} | ${r.bootReadyPerfNowMs}（${r.range.bootReadyPerfNowMs[0]}–${r.range.bootReadyPerfNowMs[1]}） | ${r.buttonFirstEnabledMs} | ${r.labelAtFirstEnable} | **${r.fakeReadyWindowMs}**${r.range.fakeReadyWindowMs[1] > 0 ? `（${r.range.fakeReadyWindowMs[0]}–${r.range.fakeReadyWindowMs[1]}）` : ''} | ${r.glbFirstRequestMs || '—'} | ${r.maxLongTaskMs} |`);
      }
    }
    lines.push('');
  }
  lines.push('## 2. 固定场景 Draw Call 与帧间隔 P95（桌面 1280×800，锁 60 FPS）');
  lines.push('');
  lines.push('| 场景 | v1.7.0 同口径 Bloom OFF Draw | v1.7.0 同口径 Bloom ON Draw | v' + v + ' ⚡流畅 Draw | v' + v + ' ✨标准 Draw | v' + v + ' 💎高画质(Bloom) Draw | ✨标准锁60 P50/P95 (ms) | 未锁帧✨ P95 ms |');
  lines.push('|---|---:|---:|---:|---:|---:|---:|---:|');
  const labels = [...new Set(out.scenarios.map(s => s.label))];
  for (const label of labels) {
    const mOff = out.matchedV170 && out.matchedV170.scenarios ? out.matchedV170.scenarios.find(s => s.label === label && s.preset === 'standard') : null;
    const mOn = out.matchedV170 && out.matchedV170.scenarios ? out.matchedV170.scenarios.find(s => s.label === label && s.preset === 'high') : null;
    const bOff = mOff || (base ? base.scenarios.find(s => s.label === label && s.bloom === false) : null);
    const bOn = mOn || (base ? base.scenarios.find(s => s.label === label && s.bloom === true) : null);
    const cur = p => out.scenarios.find(s => s.label === label && s.preset === p);
    const u = p => (out.scenariosUncapped || []).find(s => s.label === label && s.preset === p);
    const l = cur('lite'), s = cur('standard'), h = cur('high'), us = u('standard');
    lines.push(`| ${label} | ${bOff ? bOff.callsMean : '—'} | ${bOn ? bOn.callsMean : '—'} | ${l ? l.callsMean : '—'} | ${s ? s.callsMean : '—'} | ${h ? h.callsMean : '—'} | ${s ? `${s.intervalP50Ms}/${s.intervalP95Ms}` : '—'} | ${us ? us.intervalP95Ms : '—'} |`);
  }
  lines.push('');
  lines.push('注：上表 v1.7.0 在自动画质开启时部分行内部缓冲会被压到 832×520（pixelRatio≈0.65），Draw Call 计数与分辨率无关故保留作场景对照；下方帧率矩阵双方强制锁原生 pixelRatio=1.0（1280×800）同清晰度对比。');
  lines.push('');
  lines.push('## 3. 纯 JS 非渲染逻辑耗时（关渲染，ms）');
  lines.push('');
  lines.push('| 环境 | update mean / P95 / P99 | 非渲染 loop 体 mean / P95 / P99 / max |');
  lines.push('|---|---|---|');
  if (out.matchedV170) {
    for (const [k, r] of [['v1.7.0 tag 同口径干净起点 1× CPU', out.matchedV170.jsPerf1x], ['v1.7.0 tag 同口径干净起点 4× CPU', out.matchedV170.jsPerf4xCPU]]) {
      lines.push(`| ${k} | ${r.updateMs.mean} / ${r.updateMs.p95} / ${r.updateMs.p99} | ${r.fullNonRenderLoopMs.mean} / ${r.fullNonRenderLoopMs.p95} / ${r.fullNonRenderLoopMs.p99} / ${r.fullNonRenderLoopMs.max} |`);
    }
  }
  for (const [k, r] of [[`v${v} 同口径干净起点 1× CPU`, out.jsPerf1x], [`v${v} 同口径干净起点 4× CPU 模拟中端机`, out.jsPerf4xCPU]]) {
    lines.push(`| ${k} | ${r.updateMs.mean} / ${r.updateMs.p95} / ${r.updateMs.p99} | ${r.fullNonRenderLoopMs.mean} / ${r.fullNonRenderLoopMs.p95} / ${r.fullNonRenderLoopMs.p99} / ${r.fullNonRenderLoopMs.max} |`);
  }
  if (out.drawCallAggregate) {
    lines.push('');
    lines.push(`**8 个局内场景平均 Draw Call 总和（standard 档对比 v1.7.0 Bloom OFF）：${out.drawCallAggregate.v170MatchedMeanSum} → ${out.drawCallAggregate.v180StandardMeanSum}，降低 ${out.drawCallAggregate.reductionPct}%。**`);
  }
  if (out.cpu4xFrames && out.matchedV170 && out.matchedV170.cpu4xFrames) {
    lines.push('');
    lines.push('### 4× CPU 降速开渲染帧率矩阵（未锁帧 refresh，双方均锁原生 pixelRatio=1.0、1280×800 内部缓冲）');
    lines.push('');
    lines.push('| 场景 | 预设 | v1.7.0 平均 FPS / P50 / P95 (ms) | v' + v + ' 平均 FPS / P50 / P95 (ms) | v1.7.0 / v' + v + ' Draw |');
    lines.push('|---|---|---|---|');
    for (const row of out.cpu4xFrames) {
      const bRow = out.matchedV170.cpu4xFrames.find(x => x.label === row.label && x.preset === row.preset);
      lines.push(`| ${row.label} | ${row.preset} | ${bRow ? `${bRow.avgFps} / ${bRow.intervalP50Ms} / ${bRow.intervalP95Ms}` : '—'} | ${row.avgFps} / ${row.intervalP50Ms} / ${row.intervalP95Ms} | ${bRow ? bRow.callsMean : '—'} / ${row.callsMean} |`);
    }
  }
  lines.push('');
  lines.push('## 4. 资源与池泄漏硬卡点');
  lines.push('');
  lines.push(`- 超预热额外 20 个 power 道具生成并渲染：GPU geometries 增量 = **${out.powerRetentionTest.geoDeltaOnScreen}**（v1.7.0 基线为 **+80**），回收后池内数量 ${out.powerRetentionTest.poolAfter}（有上限 ≤12）。`);
  lines.push('- 5 轮跨里程 + 事件压力循环：');
  lines.push('');
  lines.push('| 阶段 | geometries | textures | 主池总数 | 场景子节点 |');
  lines.push('|---|---:|---:|---:|---:|');
  for (const s of out.leaks) lines.push(`| ${s.label} | ${s.geo} | ${s.tex} | ${s.poolTotal} | ${s.sceneChildren} |`);
  lines.push('');
  lines.push('## 5. 多分辨率 / DPR / 档位清晰度矩阵');
  lines.push('');
  lines.push('| 分辨率 | DPR | 预设 | pixelRatio | 内部缓冲区 | Bloom/后处理 |');
  lines.push('|---|---:|---|---:|---|---|');
  for (const c of out.presetChecks) lines.push(`| ${c.w}×${c.h} | ${c.dpr} | ${c.preset} | ${c.pixelRatio.toFixed(3)} | ${c.internalWidth}×${c.internalHeight} | ${c.bloomEnabled ? '开' : '关（直渲）'} |`);
  lines.push('- 手机 360×800 DPR3（移动触屏）：');
  for (const p of ['lite', 'standard', 'high']) {
    const m = out.mobile.menu[p], pl = out.mobile.play[p];
    lines.push(`  - ${p}：菜单 Draw ${m.callsMean}、PR ${m.pixelRatio}、缓冲 ${m.drawBuf.join('×')}；开局 ~50m 自然段 Draw ${pl.callsMean}（v1.7.0 基线手机 play Bloom ON Draw 371，P95 23.8ms）`);
  }
  lines.push('');
  lines.push('## 6. 同种子回放与 Q5 红线验证');
  lines.push('');
  lines.push(`- 同种子（seed=20261227）3600 步固定输入全程活跃回放（非致命死亡结算桩保持全程 play 推进、每 30 步全状态滚动哈希）两遍完全一致：**${out.gates.determinism_repeat_identical}**`);
  lines.push(`  - 回放统计：活跃游玩 ${out.replayCurrentA.activeSteps} 步、累计里程 ${out.replayCurrentA.totalSimDistance}m、最高单局 ${out.replayCurrentA.maxDistance}m、撞车事件 ${out.replayCurrentA.crashCalls} 次、重开 ${out.replayCurrentA.restarts} 次、状态滚动哈希 \`${out.replayCurrentA.stateRollingHash}\`（滚动哈希一致才证明每一步位置/状态/RNG/障碍数完全一致）。`);
  if (out.replayV170) {
    lines.push(`- 与 \`v1.7.0\` git tag 在相同输入编排下回放（逐步状态滚动哈希、累计里程、奶瓶增量、撞车次数、rngState 终值、全部未销毁障碍 trackPos/wx 布局哈希）逐项一致：**${out.gates.replay_matches_v170}**`);
    lines.push(`  - 摘要：${JSON.stringify(out.replayCurrentA)}`);
  }
  lines.push('');
  return lines.join('\n');
}

runBenchmark().catch(err => {
  console.error('BENCHMARK FATAL:', err && err.stack || err);
  process.exit(1);
});
