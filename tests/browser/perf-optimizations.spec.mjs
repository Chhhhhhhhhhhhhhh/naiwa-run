// v1.9.0 性能优化专项回归：GLB 首屏预取提前、弹窗/暂停休眠、街景实例化合批、角色 GLB 量化、自托管字体、配音延后预取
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
  await page.waitForFunction(() => window.__NAIWA_TEST__ && window.__NAIWA_TEST__.isBootReady() && !document.getElementById('btn-start').disabled, null, { timeout: 120000, polling: 120 });
  return page;
}

async function startAndEnterPlay(page) {
  await page.evaluate(() => document.getElementById('btn-start').click());
  await page.waitForFunction(() => G.state === 'intro' || G.state === 'play', null, { timeout: 20000, polling: 100 });
  if (await page.evaluate(() => G.state === 'intro')) {
    await page.evaluate(() => document.getElementById('btn-intro-skip').click());
  }
  await page.waitForFunction(() => G.state === 'play', null, { timeout: 20000, polling: 100 });
}

let passed = 0;
function ok(label) { passed += 1; console.log(`  ✔ [${passed}] ${label}`); }

async function main() {
  const { server, origin } = await startServer();
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--enable-webgl', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    ],
  });
  try {
    /* 1. 首屏预取：preload-glb.js 在 head 执行，GLB 请求早于底部的 vendor/three.min.js；角色 GLB 已量化并带原始包围盒 */
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await bootPage(ctx, origin);
      const prefetch = await page.evaluate(() => {
        const res = performance.getEntriesByType('resource');
        const startOf = re => { const e = res.find(r => re.test(r.name)); return e ? e.startTime : null; };
        const meta = window.__naiwaGlbFetchMeta || {};
        const starts = Object.values(meta).map(m => m.startMs).filter(Number.isFinite);
        return {
          preload: startOf(/preload-glb\.js/), three: startOf(/vendor\/three\.min\.js/),
          minGlbStart: starts.length ? Math.min(...starts) : null,
          glbCount: starts.length,
          glbOk: Object.values(meta).filter(m => m.ok).length,
        };
      });
      assert.ok(prefetch.glbCount === 5 && prefetch.glbOk === 5, `all 5 GLBs should be prefetched, got ${JSON.stringify(prefetch)}`);
      assert.ok(prefetch.preload !== null && prefetch.three !== null && prefetch.preload < prefetch.three,
        `preload-glb.js must execute before vendor scripts: ${JSON.stringify(prefetch)}`);
      assert.ok(prefetch.minGlbStart < 2000, `GLB prefetch should start early: ${prefetch.minGlbStart}`);
      ok(`GLB 预取提前：preload-glb ${Math.round(prefetch.preload)}ms < three ${Math.round(prefetch.three)}ms，5/5 成功`);

      const chars = await page.evaluate(() => {
        const info = rig => {
          let normalizedPos = false, normalizedWeight = false;
          rig.model.traverse(n => {
            if (!n.isSkinnedMesh) return;
            const p = n.geometry.getAttribute('position');
            const w = n.geometry.getAttribute('skinWeight');
            if (p && p.normalized) normalizedPos = true;
            if (w && w.normalized) normalizedWeight = true;
          });
          return { scale: rig.model.scale.x, normalizedPos, normalizedWeight };
        };
        return { runner: info(runnerRig), chaser: info(chaserRig) };
      });
      assert.ok(Math.abs(chars.runner.scale - 1.9 / 2.98) < 0.002, `naiwa height scale mismatch: ${chars.runner.scale}`);
      assert.ok(Math.abs(chars.chaser.scale - 2.15 / 3.16) < 0.002, `doubao height scale mismatch: ${chars.chaser.scale}`);
      assert.ok(chars.runner.normalizedPos && chars.chaser.normalizedPos, 'character POSITION should be quantized');
      assert.ok(chars.runner.normalizedWeight && chars.chaser.normalizedWeight, 'character WEIGHTS should be quantized');
      ok('角色 GLB 量化且按原始包围盒还原身高比例');

      const font = await page.evaluate(() => ({
        loaded: document.fonts.check('16px "ZCOOL KuaiLe"'),
        localLink: Boolean(document.querySelector('link[href*="zcool-kuaile-subset"]')),
        googleLink: Boolean(document.querySelector('link[href*="fonts.googleapis"], link[href*="fonts.gstatic"]')),
      }));
      assert.ok(font.localLink && !font.googleLink, `font should be self-hosted: ${JSON.stringify(font)}`);
      assert.equal(font.loaded, true, 'self-hosted ZCOOL KuaiLe should be loaded');
      ok('自托管 ZCOOL KuaiLe 字体子集生效，无 Google Fonts 外链');

      await page.waitForFunction(() => typeof AudioSys !== 'undefined' && AudioSys.voicesFetched === true, null, { timeout: 8000, polling: 100 });
      ok('配音在 bootReady 后空闲阶段才开始预取');
      assert.deepEqual(page.__errors, [], `no page errors during boot: ${page.__errors.join('; ')}`);
      await ctx.close();
    }

    /* 2. 渲染门控：设置弹窗遮挡时停绘休眠、关闭即恢复；暂停休眠、恢复即继续 */
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await bootPage(ctx, origin);
      await page.evaluate(() => {
        window.__renderCount = 0;
        const orig = renderer.render.bind(renderer);
        renderer.render = (...args) => { window.__renderCount++; return orig(...args); };
      });
      await page.evaluate(() => document.getElementById('btn-settings-menu').click());
      await page.waitForFunction(() => menuHomeCovered() && loopSleeping === true, null, { timeout: 5000, polling: 80 });
      const coveredRenders = await page.evaluate(async () => {
        const r0 = window.__renderCount;
        await new Promise(r => setTimeout(r, 700));
        return window.__renderCount - r0;
      });
      assert.equal(coveredRenders, 0, 'home stage must not render while settings modal covers it');
      await page.evaluate(() => document.getElementById('btn-settings-close').click());
      await page.waitForFunction(() => loopSleeping === false, null, { timeout: 5000, polling: 80 });
      await page.waitForFunction(() => window.__renderCount > 0, null, { timeout: 5000, polling: 80 });
      ok('设置弹窗遮挡首页时 0 次渲染并休眠，关闭后立即恢复');

      await startAndEnterPlay(page);
      await page.evaluate(() => togglePause());
      await page.waitForFunction(() => G.state === 'pause' && loopSleeping === true, null, { timeout: 5000, polling: 80 });
      const pausedRenders = await page.evaluate(async () => {
        const r0 = window.__renderCount;
        await new Promise(r => setTimeout(r, 700));
        return window.__renderCount - r0;
      });
      assert.equal(pausedRenders, 0, 'paused state should not render while idle');
      await page.evaluate(() => togglePause());
      await page.waitForFunction(() => G.state === 'play' && loopSleeping === false, null, { timeout: 5000, polling: 80 });
      await page.waitForFunction(() => window.__renderCount > 0, null, { timeout: 5000, polling: 80 });
      ok('暂停时停绘休眠，恢复后唤醒继续渲染');
      assert.deepEqual(page.__errors, [], `no page errors during menu/pause gating: ${page.__errors.join('; ')}`);
      await ctx.close();
    }

    /* 3. 街景实例化合批：?start=200 开局后大量街景走 InstancedMesh，总 Draw Call 明显低于旧版 ~250 */
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await bootPage(ctx, origin, '?test=1&start=200');
      await startAndEnterPlay(page);
      await page.evaluate(() => {
        window.__NAIWA_TEST__.setDebug(true); window.__NAIWA_TEST__.freezeSpawn(true);
        for (let i = 0; i < 40; i++) ensureWorld();
      });
      await page.waitForTimeout(500);
      const batch = await page.evaluate(() => {
        let visibleInstanced = 0, instanceTotal = 0;
        Models.sceneryBatchRoot.traverse(o => { if (o.isInstancedMesh && o.visible && o.count > 0) { visibleInstanced++; instanceTotal += o.count; } });
        return {
          batched: G.buildings.filter(b => b.mesh && b.mesh.userData && b.mesh.userData.sceneryInstanced).length,
          visibleInstanced, instanceTotal,
          drawCalls: renderer.info.render.calls,
        };
      });
      assert.ok(batch.batched >= 40, `expected most scenery batched, got ${batch.batched}`);
      assert.ok(batch.visibleInstanced >= 10 && batch.instanceTotal >= 60, `expected instanced batches active: ${JSON.stringify(batch)}`);
      assert.ok(batch.drawCalls > 0 && batch.drawCalls < 200, `expected draw calls under 200 (legacy ~250), got ${batch.drawCalls}`);
      ok(`街景实例化生效：${batch.batched} 个街景代理、${batch.visibleInstanced} 个实例批次、Draw ${batch.drawCalls}`);

      const drawCalls = await page.evaluate(() => renderer.info.render.calls);
      const noBatch = await (async () => {
        const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
        const p2 = await bootPage(ctx2, origin, '?test=1&start=200&nobatch=1');
        await startAndEnterPlay(p2);
        await p2.evaluate(() => {
          window.__NAIWA_TEST__.setDebug(true); window.__NAIWA_TEST__.freezeSpawn(true);
          for (let i = 0; i < 40; i++) ensureWorld();
        });
        await p2.waitForTimeout(500);
        const r = await p2.evaluate(() => ({ calls: renderer.info.render.calls, inst: G.buildings.filter(b => b.mesh && b.mesh.userData && b.mesh.userData.sceneryInstanced).length }));
        await ctx2.close();
        return r;
      })();
      assert.equal(noBatch.inst, 0, 'nobatch debug flag should disable instancing');
      assert.ok(drawCalls < noBatch.calls - 40, `instancing should cut draw calls: batched=${drawCalls}, nobatch=${noBatch.calls}`);
      ok(`同场景 Draw Call：实例化 ${drawCalls} vs 关闭实例化 ${noBatch.calls}`);
      assert.deepEqual(page.__errors, [], `no page errors during play: ${page.__errors.join('; ')}`);
      await ctx.close();
    }

    console.log(`\nPERF_OPTIMIZATIONS_OK: ${passed} groups passed.`);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(err => {
  console.error('\nPERF_OPTIMIZATIONS_FAIL:', err && err.stack || err);
  process.exit(1);
});
