// v1.8.3 模型素材加载自愈回归：真实 HTTP 坏缓存自愈、启动后后台重试热替换备用造型、障碍物/货车/街景晚到刷新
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

function resolveFile(rawUrl) {
  const u = new URL(rawUrl, 'http://127.0.0.1');
  let rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
  if (!rel) rel = 'index.html';
  if (rel.includes('..')) return null;
  const fp = path.join(rootDir, rel);
  if (!fp.startsWith(rootDir) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) return null;
  return fp;
}

function startServer() {
  const server = http.createServer((req, res) => {
    try {
      const fp = resolveFile(req.url);
      if (!fp) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(fp).pipe(res);
    } catch (e) { res.writeHead(500); res.end(String(e)); }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, origin: `http://127.0.0.1:${server.address().port}` })));
}

// 真实 HTTP 缓存场景：第一次请求 doubao-teacher.glb 返回可被强缓存的 HTML 坏响应（ETag: "bad-html"），
// 之后返回正确 GLB（ETag: "good-glb"）。用于验证 no-cache 条件校验 + cache:'reload' 绕过缓存。
function startCacheServer() {
  const state = { badRemaining: 1, badServed: 0, goodServed: 0, conditionalHits: 0 };
  const server = http.createServer((req, res) => {
    try {
      const u = new URL(req.url, 'http://127.0.0.1');
      const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
      if (rel === 'assets/doubao-teacher.glb') {
        if (state.badRemaining > 0) {
          state.badRemaining -= 1;
          state.badServed += 1;
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'public, max-age=3600',
            'ETag': '"bad-html"',
          });
          res.end('<!doctype html><title>stale cached error</title><p>not a glb</p>');
          return;
        }
        const inm = req.headers['if-none-match'];
        if (inm) state.conditionalHits += 1;
        if (inm === '"good-glb"') {
          res.writeHead(304, { 'ETag': '"good-glb"', 'Cache-Control': 'public, max-age=600' });
          res.end();
          return;
        }
        const fp = path.join(rootDir, rel);
        state.goodServed += 1;
        res.writeHead(200, {
          'Content-Type': 'model/gltf-binary',
          'Content-Length': fs.statSync(fp).size,
          'Cache-Control': 'public, max-age=600',
          'ETag': '"good-glb"',
        });
        fs.createReadStream(fp).pipe(res);
        return;
      }
      const fp = resolveFile(req.url);
      if (!fp) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(fp).pipe(res);
    } catch (e) { res.writeHead(500); res.end(String(e)); }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, origin: `http://127.0.0.1:${server.address().port}`, state })));
}

async function newContextPage(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  page.__errors = [];
  page.on('pageerror', err => page.__errors.push(String((err && err.message) || err)));
  return { ctx, page };
}

async function waitBoot(page) {
  await page.waitForFunction(() => window.__NAIWA_TEST__ && window.__NAIWA_TEST__.isBootReady() && !document.getElementById('btn-start').disabled, null, { timeout: 120000, polling: 100 });
  // 无头 Chromium 偶发失焦会冻结主循环（windowFocused=false），与其他浏览器回归套件一致保持 focus 事件
  await page.evaluate(() => { if (!window.__focusIv) window.__focusIv = setInterval(() => window.dispatchEvent(new Event('focus')), 250); });
}

const artStatus = page => page.evaluate(() => window.__NAIWA_TEST__.getArtStatus());
const assetOf = (status, name) => status.assets.find(a => a.url === `assets/${name}`);
const waitArt = (page, predicate, arg, timeout = 30000) => page.waitForFunction(predicate, arg, { timeout, polling: 150 });

let passed = 0;
function ok(label) { passed += 1; console.log(`  ✔ [${passed}] ${label}`); }

async function main() {
  const { server, origin } = await startServer();
  const cacheSrv = await startCacheServer();
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    ],
  });
  try {
    /* 1. 正常加载：全部素材一次到位，不出现备用造型 */
    {
      const { ctx, page } = await newContextPage(browser);
      await page.goto(`${origin}/index.html?test=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await waitBoot(page);
      const s = await artStatus(page);
      assert.equal(s.chaserRig, true, '豆包老师 GLB 应加载成功');
      assert.equal(s.runnerRig, true, '奶娃 GLB 应加载成功');
      assert.equal(s.chaserBackupVisible, false, '备用造型应隐藏');
      assert.equal(s.streetKitReady, true, '街景 GLB 应加载成功');
      assert.ok(s.models && s.models.street > 0 && s.models.obstacles > 0 && s.models.thanos, '街景/障碍/灭霸 GLB 应安装完成');
      assert.equal(s.partialVisible, false, '正常加载不应显示部分素材备用提示');
      assert.equal(s.loadingStage, '赛道准备好了');
      for (const a of s.assets) {
        assert.equal(a.installed, true, `${a.url} 应安装成功`);
        assert.equal(a.failed, false, `${a.url} 不应标记失败`);
        assert.equal(a.attempts, 1, `${a.url} 正常加载应一次成功`);
        assert.equal(a.error, null, `${a.url} 不应记录错误`);
      }
      assert.deepEqual(page.__errors, [], '正常加载不应有页面错误');
      await ctx.close();
      ok('正常加载：5 个 GLB 均一次成功，豆包老师/奶娃/街景/障碍物全部使用高清模型');
    }

    /* 2. 真实 HTTP 坏缓存：强缓存 HTML 垃圾响应 → cache-bust 自愈；再次刷新走 no-cache 条件校验恢复 */
    {
      const { ctx, page } = await newContextPage(browser);
      await page.goto(`${cacheSrv.origin}/index.html?test=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await waitBoot(page);
      const first = await artStatus(page);
      assert.equal(cacheSrv.state.badServed, 1, '首次预取应拿到一次坏缓存响应');
      assert.ok(cacheSrv.state.goodServed >= 1, '解析失败后应绕过缓存重新下载正确 GLB');
      assert.equal(first.chaserRig, true, '绕过缓存重试后豆包老师 GLB 应安装成功');
      assert.equal(first.chaserBackupVisible, false, '豆包老师备用造型应隐藏');
      assert.equal(first.partialVisible, false, '重试成功后不应停留在部分素材备用状态');
      assert.equal(first.loadingStage, '赛道准备好了');
      assert.ok(assetOf(first, 'doubao-teacher.glb').attempts >= 2, '首次加载应记录至少 2 次尝试');

      // 第二次刷新：同一浏览器上下文复用 HTTP 缓存，预取必须带 If-None-Match 重新校验并拿到正确 GLB
      const condBefore = cacheSrv.state.conditionalHits;
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
      await waitBoot(page);
      const second = await artStatus(page);
      assert.ok(cacheSrv.state.conditionalHits > condBefore, '再次刷新时 no-cache 预取必须发起条件校验（If-None-Match）');
      assert.equal(cacheSrv.state.badServed, 1, '坏缓存响应只应出现一次，刷新后必须重新拿到正确 GLB');
      assert.equal(second.chaserRig, true, '刷新后豆包老师 GLB 应直接成功');
      assert.equal(second.chaserBackupVisible, false);
      assert.equal(second.partialVisible, false);
      assert.equal(assetOf(second, 'doubao-teacher.glb').attempts, 1, '坏缓存被纠正后刷新应一次成功');
      assert.deepEqual(page.__errors, [], '真实缓存自愈不应产生页面错误');
      await ctx.close();
      ok('真实 HTTP 坏缓存自愈：首次 cache-bust 重试成功，刷新后 no-cache 条件校验纠正原始缓存条目');
    }

    /* 3. 启动期持续失败 → 先备用造型诚实提示，后台重试成功后豆包老师与奶娃都无刷新热替换 */
    {
      const { ctx, page } = await newContextPage(browser);
      let blocked = true;
      let failHits = 0;
      await page.route(/(doubao-teacher|naiwa-runner)\.glb/, route => {
        if (blocked) { failHits += 1; return route.abort('failed'); }
        return route.continue();
      });
      await page.goto(`${origin}/index.html?test=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await waitBoot(page);
      const before = await artStatus(page);
      assert.equal(before.chaserRig, false, '启动期失败时豆包老师 GLB 尚未安装');
      assert.equal(before.runnerRig, false, '启动期失败时奶娃 GLB 尚未安装');
      assert.equal(before.chaserBackupVisible, true, '启动期失败时应显示备用几何造型');
      assert.equal(await page.evaluate(() => player.userData.torso.visible), true, '奶娃备用躯干应可见');
      assert.equal(before.partialVisible, true, '启动期失败时应显示部分素材备用提示');
      assert.equal(before.loadingStage, '可以开跑，部分素材使用备用造型');
      assert.equal(assetOf(before, 'doubao-teacher.glb').installed, false);
      assert.equal(assetOf(before, 'naiwa-runner.glb').installed, false);
      assert.ok(assetOf(before, 'doubao-teacher.glb').attempts >= 3, '豆包老师启动期应完成预取 + 两次 cache-bust 重试');
      assert.ok(assetOf(before, 'naiwa-runner.glb').attempts >= 3, '奶娃启动期应完成预取 + 两次 cache-bust 重试');
      assert.ok(failHits >= 6, '两个角色素材启动期应至少各发起 3 次请求');

      blocked = false;
      await waitArt(page, () => {
        const s = window.__NAIWA_TEST__.getArtStatus();
        return s.chaserRig && s.runnerRig;
      }, null, 20000);
      await waitArt(page, () => window.__NAIWA_TEST__.getArtStatus().partialVisible === false, null, 10000);
      await page.waitForFunction(() => player.userData.torso.visible === false, null, { timeout: 15000, polling: 100 });
      const after = await artStatus(page);
      assert.equal(after.chaserRig, true, '后台重试成功后应安装高清豆包老师');
      assert.equal(after.runnerRig, true, '后台重试成功后应安装高清奶娃');
      assert.equal(after.chaserBackupVisible, false, '热替换后豆包老师备用造型应隐藏');
      assert.equal(await page.evaluate(() => player.userData.torso.visible), false, '热替换后奶娃备用躯干应隐藏');
      assert.equal(after.loadingStage, '赛道准备好了', '全部恢复后提示应变为赛道准备好了');
      assert.equal(assetOf(after, 'doubao-teacher.glb').installed, true);
      assert.equal(assetOf(after, 'naiwa-runner.glb').installed, true);
      assert.ok(assetOf(after, 'doubao-teacher.glb').attempts >= 4, '豆包老师后台重试应继续累加尝试次数');
      assert.ok(assetOf(after, 'naiwa-runner.glb').attempts >= 4, '奶娃后台重试应继续累加尝试次数');
      assert.deepEqual(page.__errors, [], '后台自愈不应产生页面错误');
      await ctx.close();
      ok('启动后自愈：先展示备用豆包老师与奶娃，后台退避重试成功后无刷新热替换为高清模型');
    }

    /* 4. 街景/障碍物/货车/灭霸启动期全部失败 → 后台恢复后刷新对象池与备用建筑，后续生成高清模型 */
    {
      const { ctx, page } = await newContextPage(browser);
      let blocked = true;
      const isKit = url => /(street-kit|obstacle-kit|thanos-obstacle)\.glb/.test(url);
      await page.route('**/*.glb*', route => {
        if (blocked && isKit(route.request().url())) return route.abort('failed');
        return route.continue();
      });
      await page.goto(`${origin}/index.html?test=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await waitBoot(page);
      const before = await artStatus(page);
      assert.equal(before.streetKitReady, false);
      assert.equal(before.models.street, 0);
      assert.equal(before.models.obstacles, 0);
      assert.equal(before.models.thanos, false);
      assert.equal(before.partialVisible, true);
      assert.ok(before.obstaclePool.alarm >= 1 && before.obstaclePool.thanos >= 1, '启动时应用备用造型预热障碍物/灭霸池');
      assert.ok(before.obstaclePool.truck >= 1 && before.obstaclePool.oncoming >= 1, '启动时应用备用造型预热货车池');

      // 直接补几段街景，制造真实的备用建筑（菜单态 streetKitReady=false 时主循环不会自动 ensureWorld）
      await page.evaluate(() => { for (let k = 0; k < 14; k++) ensureWorld(); });
      const streetBefore = await page.evaluate(() => {
        const fallbackIdx = G.buildings.findIndex(b => b.fallbackFactory);
        const hideIdx = G.buildings.findIndex(b => b.fallbackFactory && b.key && !/^(building|backdrop|alley|landmark|crosswalk)/.test(b.key));
        if (hideIdx >= 0) G.buildings[hideIdx].mesh.visible = false;
        return { total: G.buildings.length, fallback: G.buildings.filter(b => b.fallbackFactory).length, hideIdx };
      });
      assert.ok(streetBefore.total > 0 && streetBefore.fallback > 0, '应先生成备用街景建筑');
      assert.ok(streetBefore.hideIdx >= 0, '应找到可测试可见性的备用街景条目');

      const kitModelBefore = await page.evaluate(() => {
        const hasPainted = g => {
          let found = false;
          g.traverse(n => {
            if (n.isMesh && n.userData && n.userData.sharedAsset && !n.userData.contactShadow) found = true;
          });
          return found;
        };
        return { alarm: hasPainted(Models.obstacle('alarm')), truck: hasPainted(Models.truck(false, 0xf6c536, false)) };
      });
      assert.equal(kitModelBefore.alarm, false, '恢复前闹钟应是备用几何造型');
      assert.equal(kitModelBefore.truck, false, '恢复前货车应是备用几何造型');
      // 模拟一只正被肘飞（不在 G.objects）的备用障碍，恢复时也必须被标记 kitStale
      await page.evaluate(() => {
        const mesh = acquire('obs', 'alarm');
        G.flyingObstacles.push({ obstacle: { kind: 'obs', type: 'alarm', mesh } });
      });

      blocked = false;
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await waitArt(page, () => {
        const s = window.__NAIWA_TEST__.getArtStatus();
        return s.streetKitReady && s.models.street > 0 && s.models.obstacles > 0 && s.models.thanos;
      }, null, 15000);
      await waitArt(page, () => window.__NAIWA_TEST__.getArtStatus().partialVisible === false, null, 10000);
      const after = await artStatus(page);
      assert.equal(after.obstaclePool.alarm, 0, '恢复后应清空旧的备用闹钟池');
      assert.equal(after.obstaclePool.thanos, 0, '恢复后应清空旧的备用灭霸池');
      assert.equal(after.obstaclePool.truck, 0, '恢复后应清空旧的备用货车池');
      assert.equal(after.obstaclePool.oncoming, 0, '恢复后应清空旧的备用来车池');
      const kitModelAfter = await page.evaluate(() => {
        const hasPainted = g => {
          let found = false;
          g.traverse(n => {
            if (n.isMesh && n.userData && n.userData.sharedAsset && !n.userData.contactShadow) found = true;
          });
          return found;
        };
        return { alarm: hasPainted(Models.obstacle('alarm')), truck: hasPainted(Models.truck(false, 0xf6c536, false)) };
      });
      assert.equal(kitModelAfter.alarm, true, '恢复后新建的闹钟应使用 GLB 高清模型');
      assert.equal(kitModelAfter.truck, true, '恢复后新建的货车应使用 GLB 高清模型');
      const flyingStale = await page.evaluate(() => {
        const f = G.flyingObstacles[G.flyingObstacles.length - 1];
        const stale = Boolean(f && f.obstacle && f.obstacle.mesh.userData.kitStale);
        if (f) { G.flyingObstacles.splice(G.flyingObstacles.indexOf(f), 1); release(f.obstacle); }
        return stale;
      });
      assert.equal(flyingStale, true, '正在肘飞的备用障碍也应被标记 kitStale，回收时直接释放');
      const streetAfter = await page.evaluate(hideIdx => {
        const b = G.buildings[hideIdx];
        return {
          total: G.buildings.length,
          fallback: G.buildings.filter(x => x.fallbackFactory).length,
          hiddenStill: Boolean(b && b.mesh && b.mesh.visible === false),
        };
      }, streetBefore.hideIdx);
      assert.ok(streetAfter.total > 0, '恢复后街景建筑应仍存在');
      assert.equal(streetAfter.fallback, 0, '恢复后街景不应残留备用建筑');
      assert.equal(streetAfter.hiddenStill, true, '街景替换应保留原条目的可见性状态');
      assert.deepEqual(page.__errors, [], '素材晚到恢复不应产生页面错误');
      await ctx.close();
      ok('障碍物/货车/街景/灭霸晚到自愈：清空旧备用池、替换备用建筑、保留可见性并改用高清模型');
    }
  } finally {
    await browser.close();
    server.close();
    cacheSrv.server.close();
  }
  console.log(`\nAll ${passed} asset self-heal checks passed.`);
}

main().catch(err => { console.error(err); process.exit(1); });
