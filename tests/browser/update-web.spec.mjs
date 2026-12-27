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
      if (!fp.startsWith(rootDir) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
        res.writeHead(404); res.end('not found'); return;
      }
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

function validManifest(version, extra = {}) {
  const tag = `v${version}`;
  const [a, b, c] = version.split('.').map(Number);
  const base = `https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/download/${tag}`;
  const sha = 'd'.repeat(64);
  return {
    schema: 1, version, versionCode: a * 1000000 + b * 1000 + c, tag,
    publishedAt: '2026-12-26T00:00:00.000Z', notes: [`亮点 ${version} A`, `亮点 ${version} B`],
    releaseUrl: `https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/tag/${tag}`,
    web: { version, url: 'https://chhhhhhhhhhhhhhh.github.io/naiwa-run/' },
    windows: { fileName: 'NaiwaRun-Setup.exe', url: `${base}/NaiwaRun-Setup.exe`, sha256: sha, size: 90000000 },
    android: { fileName: 'NaiwaRun.apk', versionCode: a * 1000000 + b * 1000 + c, url: `${base}/NaiwaRun.apk`, sha256: sha, size: 30000000 },
    ...extra,
  };
}

async function main() {
  const { server, origin } = await startServer();
  const browser = await chromium.launch({ headless: true, args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  const results = [];
  try {
    let modeA = { status: 500, body: null };
    let modeB = { status: 500, body: null };
    let docServeCount = 0;
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await context.route('https://fonts.googleapis.com/**', r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
    await context.route('https://raw.githubusercontent.com/Chhhhhhhhhhhhhhh/naiwa-run/release-meta/update.json*', r => r.fulfill({ status: modeA.status, contentType: 'application/json', body: JSON.stringify(modeA.body || {}) }));
    await context.route('https://waitaoxiao985.github.io/naiwa-run-official/data/update.json*', r => r.fulfill({ status: modeB.status, contentType: 'application/json', body: JSON.stringify(modeB.body || {}) }));
    // Track index reloads via special response header check? Local server already serves index.html with 1.7.0
    await context.route(`${origin}/**`, r => {
      const u = new URL(r.request().url());
      if (u.pathname.endsWith('/') || u.pathname.endsWith('/index.html')) docServeCount++;
      return r.continue();
    });

    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', e => { pageErrors.push(String(e?.message || e)); console.error('PAGEERROR:', e?.message || e); });
    page.on('console', m => { if (m.type() === 'error' && !m.text().includes('404') && !m.text().includes('500')) console.error('CONSOLE_ERR:', m.text()); });
    page.on('requestfailed', r => { if (!r.url().includes('fonts.g')) console.error('REQ_FAIL:', r.url(), r.failure()?.errorText); });

    await page.addInitScript(() => {
      window.__testGameState = 'menu';
      window.NaiwaGameBridge = { getState: () => window.__testGameState };
    });

    await page.goto(`${origin}/index.html?test=1`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.UpdateClient && typeof window.UpdateClient.checkNow === 'function', null, { polling: 200, timeout: 30000 });
    // game.js 自动加载后会挂载真实 NaiwaGameBridge，这里等挂载完成后重新装上可控的测试桩
    await page.waitForFunction(() => document.documentElement.classList.contains('game-mounted'), null, { polling: 200, timeout: 30000 }).catch(() => {});
    await page.evaluate(() => { window.__testGameState = 'menu'; window.NaiwaGameBridge = { getState: () => window.__testGameState }; });

    // 1) Both failing -> manual modal shows message, no crash, no navigation
    await page.evaluate(() => window.UpdateClient.checkNow({ manual: true }));
    assert.equal(await page.evaluate(() => !document.getElementById('update-modal').classList.contains('hidden')), true);
    results.push('both-fail modal shown');

    // Close modal via Escape
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.getElementById('update-modal').classList.contains('hidden')), true);

    // 2) Anti-downgrade via cached newer manifest (fetchedAt now, publishedAt 30d old)
    await page.evaluate(m => {
      localStorage.setItem('naiwa-last-manifest', JSON.stringify({ manifest: m, fetchedAt: Date.now() }));
      window.__testGameState = 'play';
    }, validManifest('1.7.1'));
    modeB = { status: 200, body: validManifest('1.7.0') };
    await page.evaluate(() => window.UpdateClient.checkNow({ manual: false }));
    assert.equal(await page.evaluate(() => window.UpdateClient.getState().remoteVersion), '1.7.1');
    results.push('anti-downgrade cache wins');

    // 3) Remote newer 9.9.9 from B while A fails; gameState play => defer no navigation
    await page.evaluate(() => {
      localStorage.removeItem('naiwa-last-manifest');
      window.__testGameState = 'play';
    });
    modeA = { status: 500, body: null };
    modeB = { status: 200, body: validManifest('9.9.9') };
    await page.evaluate(() => window.UpdateClient.checkNow({ manual: false }));
    await page.waitForTimeout(600);
    assert.ok(page.url().includes('test=1') && !page.url().includes('_v='), `mid-run must not navigate, got ${page.url()}`);
    const capsuleVisible = await page.evaluate(() => {
      const el = document.getElementById('update-capsule');
      return !el.classList.contains('hidden') && el.textContent.includes('9.9.9');
    });
    assert.equal(capsuleVisible, true, 'capsule should show ready version during play');
    results.push('mid-run deferred with capsule');

    // 4) Q9: Return to menu => NEVER auto-navigate even after 3s+; capsule shows prompt; manual click updates once, no loop
    await page.evaluate(() => { window.__testGameState = 'menu'; });
    assert.equal(await page.evaluate(() => window.UpdateClient.getState().remoteVersion), '9.9.9');
    await page.waitForTimeout(3200);
    assert.ok(page.url().includes('test=1') && !page.url().includes('_v='), `menu must NOT auto-navigate, got ${page.url()}`);
    const promptCapsule = await page.evaluate(() => {
      const el = document.getElementById('update-capsule');
      return !el.classList.contains('hidden') && el.textContent.includes('点此更新');
    });
    assert.equal(promptCapsule, true, 'menu capsule should show click-to-update prompt');
    results.push('menu never auto-reloads, shows click prompt');

    const navPromise = page.waitForURL(u => u.searchParams.get('_v') === '9.9.9' && u.searchParams.get('test') === '1', { timeout: 45000 });
    await page.evaluate(() => document.getElementById('update-capsule').click());
    await navPromise;
    const firstNavUrl = page.url();
    await page.waitForFunction(() => window.UpdateClient && document.documentElement.classList.contains('game-mounted'), null, { polling: 200, timeout: 60000 });
    await page.evaluate(() => {
      window.__testGameState = 'menu';
      window.NaiwaGameBridge = { getState: () => window.__testGameState };
      window.UpdateClient.checkNow({ manual: false });
    });
    await page.waitForTimeout(3200);
    assert.equal(page.url(), firstNavUrl, 'after manual update navigation, cached page must NOT auto-reload loop');
    results.push('manual click navigates once and never auto-loops');

    // 5) Forged manifest pointing to evil domain rejected
    await page.evaluate(() => { localStorage.removeItem('naiwa-last-manifest'); });
    modeB = { status: 200, body: validManifest('8.0.0', { windows: { fileName: 'NaiwaRun-Setup.exe', url: 'https://evil.example.com/NaiwaRun-Setup.exe', sha256: 'a'.repeat(64), size: 90000000 } }) };
    modeA = { status: 500, body: null };
    await page.evaluate(() => window.UpdateClient.checkNow({ manual: false }));
    assert.notEqual(await page.evaluate(() => window.UpdateClient.getState().remoteVersion), '8.0.0');
    results.push('forged URL rejected');

    // 5b) Remote older than local app (e.g. remote 1.7.0 while local 1.8.0) -> never show capsule and never navigate to _v
    await page.evaluate(() => { localStorage.removeItem('naiwa-last-manifest'); });
    modeA = { status: 500, body: null };
    modeB = { status: 200, body: validManifest('1.7.0') };
    await page.evaluate(() => window.UpdateClient.checkNow({ manual: false }));
    await page.waitForTimeout(300);
    const oldCapsuleHidden = await page.evaluate(() => document.getElementById('update-capsule').classList.contains('hidden'));
    assert.equal(oldCapsuleHidden, true, 'remote 1.7.0 must NOT show update capsule on newer local 1.8.0');
    const urlBeforeOldClick = page.url();
    await page.evaluate(() => document.getElementById('update-capsule').click());
    await page.waitForTimeout(400);
    assert.equal(page.url(), urlBeforeOldClick, 'must never navigate to older _v on downgrade remote');
    await page.keyboard.press('Escape').catch(() => {});
    results.push('older remote version never shows capsule or downgrades');

    // 6) Desktop bridge simulation in fresh context (NaiwaDesktop injected via addInitScript)
    modeA = { status: 500, body: null }; modeB = { status: 500, body: null };
    const dCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await dCtx.route('https://fonts.googleapis.com/**', r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
    await dCtx.addInitScript(() => {
      window.__desktopCalls = { quit: 0, download: 0 };
      const listeners = [];
      window.NaiwaDesktop = {
        platform: 'desktop',
        getInfo: async () => ({ platform: 'desktop', version: '1.7.0', isPackaged: true }),
        getUpdateState: async () => ({ state: 'idle', currentVersion: '1.7.0', autoDownload: true }),
        checkForUpdates: async () => ({ state: 'available', currentVersion: '1.7.0', latestVersion: '1.7.5', autoDownload: true, notes: ['修复若干问题'] }),
        downloadUpdate: async () => { window.__desktopCalls.download++; return { state: 'downloading', currentVersion: '1.7.0', percent: 12, autoDownload: true }; },
        quitAndInstall: async () => { window.__desktopCalls.quit++; return { started: true }; },
        setAutoDownload: async v => ({ state: 'available', currentVersion: '1.7.0', autoDownload: v }),
        onUpdateEvent: cb => { listeners.push(cb); window.__emitDesktop = s => listeners.forEach(f => f(s)); return () => {}; },
        saveTextFile: async () => ({ saved: true }),
        openExternal: async () => ({ opened: true }),
      };
    });
    const dp = await dCtx.newPage();
    dp.on('pageerror', e => pageErrors.push('desktop:' + String(e?.message || e)));
    await dp.goto(`${origin}/index.html`, { waitUntil: 'domcontentloaded' });
    await dp.waitForFunction(() => window.UpdateClient && window.NaiwaDesktop, null, { polling: 200, timeout: 20000 });
    await dp.evaluate(() => window.UpdateClient.checkNow({ manual: true }));
    assert.equal(await dp.evaluate(() => window.UpdateClient.getState().desktopState.state), 'available');
    await dp.evaluate(() => window.__emitDesktop({ state: 'downloaded', currentVersion: '1.7.0', latestVersion: '1.7.5', percent: 100, autoDownload: true }));
    await dp.evaluate(() => document.getElementById('btn-update-primary').click());
    assert.equal(await dp.evaluate(() => window.__desktopCalls.quit), 1);
    results.push('desktop bridge downloaded -> quitAndInstall button flow');

    assert.deepEqual(pageErrors, [], `Unexpected pageerrors: ${pageErrors.join(' | ')}`);
    console.log('UPDATE_WEB_SPEC_OK:', JSON.stringify(results));
  } finally {
    await browser.close();
    await new Promise(r => server.close(r));
  }
}

main().catch(err => { console.error('UPDATE_WEB_SPEC_FAIL:', err?.stack || err); process.exit(1); });

