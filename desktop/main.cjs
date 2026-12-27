'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { app, BrowserWindow, Menu, ipcMain, dialog, shell } = require('electron');

// 兼容模式（用户显式点击「兼容模式启动」重启时携带 --software-webgl）：强制 SwiftShader 软渲染，绕过显卡驱动 WebGL 失败死循环
const initialArgv = (typeof process !== 'undefined' && Array.isArray(process.argv)) ? process.argv : [];
if (initialArgv.includes('--software-webgl') && app.commandLine && typeof app.commandLine.appendSwitch === 'function') {
  app.commandLine.appendSwitch('use-gl', 'angle');
  app.commandLine.appendSwitch('use-angle', 'swiftshader');
  app.commandLine.appendSwitch('enable-unsafe-swiftshader');
}
const { startStaticServer } = require('./http-server.cjs');
const { createUpdaterController } = require('./updater-core.cjs');
const {
  discoverHistoricalPorts, mergeLocalStorageSnapshots,
  buildReadScript, buildMigrationStatusScript, buildWriteMergedScript,
} = require('./storage-migration.cjs');

const SAVE_TEXT_MAX_BYTES = 2 * 1024 * 1024;
const FOCUS_STALE_INTERVAL_MS = 5 * 60 * 1000;
const SMOKE_READY_TIMEOUT_MS = 60 * 1000;
const SMOKE_PLAY_TIMEOUT_MS = 30 * 1000;
const SMOKE_HARD_TIMEOUT_MS = 85 * 1000;

let mainWindow = null;
let serverHandle = null;
let serverOrigin = '';
let updaterController = null;
let settingsPath = null;
let ipcRegistered = false;
let mainLoadFailed = false;

function isAllowedExternalUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    if (u.protocol !== 'https:') return false;
    if (u.hostname === 'github.com') {
      return u.pathname === '/Chhhhhhhhhhhhhhh/naiwa-run' || u.pathname.startsWith('/Chhhhhhhhhhhhhhh/naiwa-run/');
    }
    if (u.hostname === 'waitaoxiao985.github.io') {
      return u.pathname.startsWith('/naiwa-run-official');
    }
    return false;
  } catch {
    return false;
  }
}

async function tryOpenExternal(rawUrl) {
  if (!isAllowedExternalUrl(rawUrl)) return { opened: false };
  try {
    await shell.openExternal(String(rawUrl));
    return { opened: true };
  } catch {
    return { opened: false };
  }
}

function sanitizeSaveFileName(name) {
  const fallback = 'naiwa-save.txt';
  const raw = name == null || name === '' ? fallback : String(name);
  const cleaned = raw.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120).replace(/^\.+/, '');
  return cleaned || fallback;
}

function loadSettings() {
  try {
    if (!settingsPath) return { autoUpdate: true };
    const parsed = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    return {
      autoUpdate: parsed && typeof parsed === 'object' && 'autoUpdate' in parsed ? Boolean(parsed.autoUpdate) : true,
    };
  } catch {
    return { autoUpdate: true };
  }
}

function saveSettings(patch) {
  try {
    if (!settingsPath) return;
    const current = loadSettings();
    const next = {
      ...current,
      autoUpdate: patch && 'autoUpdate' in patch ? Boolean(patch.autoUpdate) : current.autoUpdate,
    };
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(settingsPath, JSON.stringify(next, null, 2), 'utf8');
  } catch {
    // Settings persistence is best-effort.
  }
}

function focusMainWindow() {
  try {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  } catch {
    // Ignore window focus errors during teardown.
  }
}

function isTrustedIpcSender(event) {
  try {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    if (!event || !event.sender || event.sender !== mainWindow.webContents) return false;
    const url = new URL(event.sender.getURL());
    return Boolean(serverOrigin) && url.origin === serverOrigin;
  } catch {
    return false;
  }
}

function assertTrustedSender(event) {
  if (!isTrustedIpcSender(event)) {
    throw new Error('Forbidden: untrusted IPC sender');
  }
}

function flushRendererState() {
  try {
    if (!mainWindow || mainWindow.isDestroyed()) return Promise.resolve();
    const code = `(() => {
      try { if (typeof ShopSys !== 'undefined' && ShopSys.flushSave) ShopSys.flushSave(); } catch (e) {}
      try {
        if (typeof AchievementSys !== 'undefined' && AchievementSys.flushSave) {
          AchievementSys.flushSave();
        } else if (typeof AchievementSys !== 'undefined' && AchievementSys.saveNow) {
          AchievementSys.saveNow();
        }
      } catch (e) {}
      try { window.dispatchEvent(new Event('pagehide')); } catch (e) {}
      return true;
    })()`;
    return Promise.resolve(mainWindow.webContents.executeJavaScript(code, true)).catch(() => {});
  } catch {
    return Promise.resolve();
  }
}

function withTimeout(promise, ms, fallbackValue) {
  let timer = null;
  return Promise.race([
    Promise.resolve(promise).catch(() => fallbackValue),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(fallbackValue), ms);
    }),
  ]).then(
    (value) => {
      if (timer !== null) clearTimeout(timer);
      return value;
    },
    (err) => {
      if (timer !== null) clearTimeout(timer);
      throw err;
    },
  );
}

function flushWithTimeout(ms = 1500) {
  return withTimeout(flushRendererState(), ms, undefined).catch(() => {});
}

async function relaunchSoftwareGLMode() {
  try {
    await flushWithTimeout(800);
    const rawArgv = (typeof process !== 'undefined' && Array.isArray(process.argv)) ? process.argv : [];
    const cleanArgs = rawArgv.slice(1).filter(a => a !== '--software-webgl');
    app.relaunch({ args: [...cleanArgs, '--software-webgl'] });
    setTimeout(() => { try { app.quit(); } catch {} }, 80);
  } catch {}
}

function registerIpcHandlers(controller) {
  if (ipcRegistered) return;
  ipcRegistered = true;

  ipcMain.handle('naiwa:info', (event) => {
    assertTrustedSender(event);
    return {
      platform: 'desktop',
      version: app.getVersion(),
      isPackaged: app.isPackaged,
    };
  });

  ipcMain.handle('naiwa:update:get-state', (event) => {
    assertTrustedSender(event);
    return controller.getSnapshot();
  });

  ipcMain.handle('naiwa:update:check', (event) => {
    assertTrustedSender(event);
    return controller.checkNow();
  });

  ipcMain.handle('naiwa:update:download', (event) => {
    assertTrustedSender(event);
    return controller.downloadUpdate();
  });

  ipcMain.handle('naiwa:update:quit-and-install', async (event) => {
    assertTrustedSender(event);
    await Promise.race([
      flushRendererState(),
      new Promise((resolve) => setTimeout(resolve, 1500)),
    ]).catch(() => {});
    return controller.quitAndInstall();
  });

  ipcMain.handle('naiwa:update:set-auto-download', (event, enabled) => {
    assertTrustedSender(event);
    return controller.setAutoDownload(Boolean(enabled));
  });

  ipcMain.handle('naiwa:save-text-file', async (event, payload) => {
    assertTrustedSender(event);
    try {
      const data = payload && typeof payload === 'object' ? payload : {};
      const text = data.text;
      if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > SAVE_TEXT_MAX_BYTES) {
        return { saved: false };
      }
      const defaultName = sanitizeSaveFileName(data.defaultName);
      const result = await dialog.showSaveDialog(mainWindow, {
        title: '导出文件',
        defaultPath: defaultName,
        filters: [
          { name: '奶娃存档 / 文本文件', extensions: ['txt', 'naiwa'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      });
      if (!result || result.canceled || !result.filePath) return { saved: false };
      await fs.promises.writeFile(result.filePath, text, 'utf8');
      return { saved: true, filePath: result.filePath, location: result.filePath };
    } catch (err) {
      return { saved: false, message: String((err && err.message) || err || 'save failed') };
    }
  });

  ipcMain.handle('naiwa:open-external', (event, url) => {
    assertTrustedSender(event);
    return tryOpenExternal(url);
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isIgnorableFontConsole(text) {
  const lower = String(text || '').toLowerCase();
  if (lower.includes('fonts.googleapis.com') || lower.includes('fonts.gstatic.com')) return true;
  const isFontAsset = lower.includes('font') || lower.includes('.woff2');
  const isNetworkOrCsp = lower.includes('net::err') || lower.includes('failed to load') || lower.includes('refused to load') || lower.includes('content security policy');
  return isFontAsset && isNetworkOrCsp;
}

function isNonFatalResourceFetchError(text) {
  const lower = String(text || '').toLowerCase();
  return lower.includes('failed to load resource: net::err_') || lower.includes('failed to fetch') || lower.includes('networkerror when attempting to fetch');
}

function createSmokeHarness(win) {
  const outPath = String(process.env.NAIWA_SMOKE_OUT || '').trim();
  const pngPath = outPath.replace(/\.json$/i, '') + '.png';
  const errors = [];
  const harness = {
    win,
    outPath,
    pngPath,
    errors,
    finished: false,
    hardTimer: null,
  };

  const pushError = (type, message, fatal = true) => {
    errors.push({ type, message: String(message || ''), fatal: Boolean(fatal) });
  };

  win.webContents.on('console-message', (...args) => {
    const a = args[1];
    let level;
    let message;
    let sourceId;
    if (a && typeof a === 'object') {
      level = a.level;
      message = a.message;
      sourceId = a.sourceId;
    } else {
      level = a;
      message = args[2];
      sourceId = args[4];
    }
    const isError = level === 'error' || (typeof level === 'number' && level >= 3);
    if (!isError) return;
    const msg = String(message == null ? '' : message);
    if (isIgnorableFontConsole(msg) || isIgnorableFontConsole(sourceId)) return;
    const nonFatalNet = isNonFatalResourceFetchError(msg) || isNonFatalResourceFetchError(sourceId);
    pushError('console-error', msg, !nonFatalNet);
  });

  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (isMainFrame === false) return;
    if (errorCode === -3) return; // ERR_ABORTED from normal navigation replacement
    pushError('did-fail-load', `${errorCode} ${errorDescription || ''} ${validatedURL || ''}`.trim(), true);
  });

  win.webContents.on('render-process-gone', (_event, details) => {
    pushError('render-process-gone', String((details && details.reason) || 'render process gone'), true);
  });

  win.webContents.on('preload-error', (_event, preloadPath, error) => {
    pushError('preload-error', `${preloadPath || ''}: ${(error && error.message) || error || ''}`, true);
  });

  harness.pushError = pushError;
  harness.queryState = async () => {
    const fallback = { state: null, hudVisible: false, hasThree: false };
    try {
      const res = await withTimeout(
        win.webContents.executeJavaScript(
          `(() => {
            const hud = document.getElementById('hud');
            const hudVisible = !!(hud && !hud.classList.contains('hidden'));
            const hasThree = typeof THREE !== 'undefined';
            let overlaysHidden = true;
            try { overlaysHidden = !document.querySelector('.overlay:not(.hidden)'); } catch (e) {}
            let bridgeState = null;
            try {
              if (window.NaiwaGameBridge && typeof window.NaiwaGameBridge.getState === 'function') {
                bridgeState = window.NaiwaGameBridge.getState();
              }
            } catch (e) { bridgeState = null; }
            const state = (typeof bridgeState === 'string' && bridgeState)
              ? bridgeState
              : (hudVisible && overlaysHidden ? 'play' : (bridgeState || null));
            return { state, hudVisible, hasThree };
          })()`,
          true,
        ),
        3000,
        fallback,
      );
      if (!res || typeof res !== 'object') return fallback;
      return {
        state: res.state != null ? res.state : null,
        hudVisible: Boolean(res.hudVisible),
        hasThree: Boolean(res.hasThree),
      };
    } catch {
      return fallback;
    }
  };

  harness.finish = async (forceOk, stateArg) => {
    if (harness.finished) return;
    harness.finished = true;
    if (harness.hardTimer) clearTimeout(harness.hardTimer);

    let result = {
      ok: false,
      url: `${serverOrigin}/index.html`,
      state: typeof stateArg === 'string' ? stateArg : null,
      errors: harness.errors.slice(),
    };

    try {
      const snap = await harness.queryState();
      const stateFromArg = typeof stateArg === 'string' ? stateArg : (stateArg && typeof stateArg.state === 'string' ? stateArg.state : null);
      const finalState = snap && typeof snap.state === 'string' ? snap.state : stateFromArg;
      const url = (() => {
        try { return win.webContents.getURL() || `${serverOrigin}/index.html`; } catch { return `${serverOrigin}/index.html`; }
      })();
      const hasFatal = harness.errors.some((e) => e && e.fatal !== false);
      const hudVisible = Boolean(snap && snap.hudVisible);
      const hasThree = Boolean(snap && snap.hasThree);
      const ok = Boolean(forceOk) && finalState === 'play' && hudVisible && hasThree && !hasFatal;
      result = { ok, url, state: finalState, errors: harness.errors.slice() };

      try {
        if (!win.isDestroyed()) {
          const image = await withTimeout(
            Promise.resolve().then(() => win.webContents.capturePage()).catch(() => null),
            5000,
            null,
          );
          if (image && typeof image.toPNG === 'function') {
            await fs.promises.mkdir(path.dirname(pngPath), { recursive: true });
            fs.writeFileSync(pngPath, image.toPNG());
          } else {
            result.errors.push({ type: 'screenshot-timeout', message: 'capturePage failed or timed out after 5s', fatal: false });
          }
        }
      } catch (shotErr) {
        result.errors.push({ type: 'screenshot-error', message: String((shotErr && shotErr.message) || shotErr), fatal: false });
      }

      try {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, JSON.stringify(result, null, 2), 'utf8');
      } catch {
        try { fs.writeFileSync(outPath, JSON.stringify({ ok: false, url, state: finalState, errors: result.errors })); } catch {}
      }
    } catch (fatalErr) {
      result.ok = false;
      result.errors.push({ type: 'pageerror', message: String((fatalErr && fatalErr.message) || fatalErr), fatal: true });
      try {
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, JSON.stringify(result, null, 2), 'utf8');
      } catch {}
    } finally {
      try {
        if (serverHandle) await withTimeout(serverHandle.close(), 2000, undefined);
      } catch {}
      app.exit(result.ok ? 0 : 1);
    }
  };

  harness.hardTimer = setTimeout(() => {
    pushError('timeout', `NAIWA_SMOKE_OUT exceeded ${SMOKE_HARD_TIMEOUT_MS}ms hard limit`, true);
    harness.finish(false, 'timeout').catch(() => app.exit(1));
  }, SMOKE_HARD_TIMEOUT_MS);

  harness.run = async () => {
    try {
      try { if (win && !win.isDestroyed()) { win.show(); win.moveTop(); } } catch {}
      const readyDeadline = Date.now() + SMOKE_READY_TIMEOUT_MS;
      let ready = false;
      while (Date.now() < readyDeadline) {
        try {
          const poll = await win.webContents.executeJavaScript(
            `(() => {
              if (!window.__naiwaSmokeHooked) {
                window.__naiwaSmokeHooked = true;
                window.__naiwaSmokeErrors = [];
                window.addEventListener('error', (e) => {
                  try { window.__naiwaSmokeErrors.push(String((e && e.message) || (e && e.error) || 'pageerror')); } catch (_) {}
                });
                window.addEventListener('unhandledrejection', (e) => {
                  try { window.__naiwaSmokeErrors.push(String((e && e.reason && e.reason.message) || (e && e.reason) || 'unhandledrejection')); } catch (_) {}
                });
              }
              const drained = window.__naiwaSmokeErrors || [];
              window.__naiwaSmokeErrors = [];
              const btn = document.getElementById('btn-start');
              const readyNow = !!(btn && !btn.disabled);
              return { ready: readyNow, drained };
            })()`,
            true,
          );
          if (poll && Array.isArray(poll.drained)) {
            for (const msg of poll.drained) {
              const text = String(msg || '');
              if (isIgnorableFontConsole(text)) continue;
              pushError('pageerror', text, !isNonFatalResourceFetchError(text));
            }
          }
          if (poll && poll.ready) {
            ready = true;
            break;
          }
        } catch {
          // Execution context might still be initializing; keep polling until deadline.
        }
        await sleep(500);
      }

      if (!ready) {
        pushError('timeout', '#btn-start did not become enabled within 60s', true);
      }

      try {
        await win.webContents.executeJavaScript(
          `(() => { const b = document.getElementById('btn-start'); if (b) b.click(); return true; })()`,
          true,
        );
      } catch {}

      const playDeadline = Date.now() + SMOKE_PLAY_TIMEOUT_MS;
      let stateInfo = await harness.queryState();
      let state = stateInfo && stateInfo.state;
      while (state !== 'play' && Date.now() < playDeadline) {
        try {
          await win.webContents.executeJavaScript(
            `(() => {
              const visible = (el) => {
                if (!el) return false;
                try {
                  const st = window.getComputedStyle(el);
                  if (st.display === 'none' || st.visibility === 'hidden') return false;
                } catch (e) {}
                return el.getClientRects().length > 0;
              };
              const nodes = Array.from(document.querySelectorAll('button, [role="button"], a'));
              for (const el of nodes) {
                const text = (el.textContent || '').trim();
                if (text.includes('跳过') && visible(el)) {
                  try { el.click(); } catch (e) {}
                }
              }
              for (const type of ['keydown', 'keyup']) {
                try {
                  document.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
                } catch (e) {}
              }
              return true;
            })()`,
            true,
          );
        } catch {}

        try {
          win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
          win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
        } catch {}

        await sleep(1000);
        stateInfo = await harness.queryState();
        state = stateInfo && stateInfo.state;
      }

      // Drain any final page errors before deciding.
      try {
        const tail = await win.webContents.executeJavaScript(`(() => { const d = window.__naiwaSmokeErrors || []; window.__naiwaSmokeErrors = []; return d; })()`, true);
        if (Array.isArray(tail)) {
          for (const msg of tail) {
            const text = String(msg || '');
            if (!isIgnorableFontConsole(text)) pushError('pageerror', text, !isNonFatalResourceFetchError(text));
          }
        }
      } catch {}
      stateInfo = await harness.queryState();
      state = stateInfo && stateInfo.state;
      await harness.finish(true, state);
    } catch (err) {
      pushError('pageerror', String((err && err.message) || err || 'smoke failure'), true);
      const fallbackInfo = await harness.queryState();
      await harness.finish(false, fallbackInfo && fallbackInfo.state);
    }
  };

  return harness;
}

function openLoopbackOriginServer(port) {
  return new Promise((resolve) => {
    const srv = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('<!doctype html><html><head><meta charset="utf-8"><title>m</title></head><body>m</body></html>');
    });
    const onErr = () => resolve(null);
    srv.once('error', onErr);
    try {
      srv.listen(port, '127.0.0.1', () => {
        srv.removeListener('error', onErr);
        srv.on('error', () => {});
        resolve({
          close: () => {
            try {
              if (typeof srv.closeAllConnections === 'function') srv.closeAllConnections();
              srv.close(() => {});
            } catch {}
          },
        });
      });
    } catch { resolve(null); }
  });
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => { const t = setTimeout(() => reject(new Error('timeout')), ms); if (t && t.unref) t.unref(); }),
  ]);
}

// 从旧随机端口 origin 找回历史 localStorage 到当前固定端口 origin（只补缺不覆盖，全程复用同一个窗口）
async function migrateLegacyPortStorage(win, currentOrigin, currentPort) {
  if (!win || win.isDestroyed()) return;
  try {
    await win.loadURL(`${currentOrigin}/version.json`);
    const status = await win.webContents.executeJavaScript(buildMigrationStatusScript());
    if (status && status.marker === String(currentPort) && status.hasShop) return;
    const ports = discoverHistoricalPorts(app.getPath('userData'), currentPort);
    const snaps = [];
    if (ports.length) {
      for (const p of ports.slice(0, 10)) {
        if (win.isDestroyed()) break;
        const srv = await openLoopbackOriginServer(p);
        if (!srv) continue;
        try {
          await withTimeout(win.loadURL(`http://127.0.0.1:${p}/__naiwa_migrate`), 3500);
          const dump = await withTimeout(win.webContents.executeJavaScript(buildReadScript()), 2000);
          if (dump && typeof dump === 'object' && !Array.isArray(dump)) snaps.push({ data: dump });
        } catch {} finally { srv.close(); }
      }
      if (win.isDestroyed()) return;
      await win.loadURL(`${currentOrigin}/version.json`);
    }
    const merged = mergeLocalStorageSnapshots(snaps);
    await win.webContents.executeJavaScript(buildWriteMergedScript(merged, currentPort));
  } catch (err) {
    console.warn('[naiwa] legacy localStorage migration skipped:', (err && err.message) || err);
  }
}

function buildLoadFailureHtml(origin) {
  const safeOrigin = JSON.stringify(String(origin || ''));
  return `<!doctype html><html><head><meta charset="utf-8"><title>奶娃快跑 - 本地加载重试</title><style>
body{margin:0;background:#173632;color:#f8f1dc;font-family:"Microsoft YaHei",sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh}
.box{max-width:480px;padding:32px;background:#20473d;border:2px solid #ffcf3f;border-radius:14px;text-align:center}
h2{margin:0 0 12px;color:#ffcf3f}p{line-height:1.6;font-size:14px;color:#cde9df}
button{font-size:16px;font-weight:700;padding:10px 22px;margin:12px 6px 0;border-radius:8px;border:none;cursor:pointer}
.y{background:#ffcf3f;color:#173632}.g{background:#cde9df;color:#173632}
</style></head><body><div class="box"><h2>本地游戏服务暂未响应</h2><p>本地静态页面加载失败。可点击下方「重试加载」，或退出后重新启动游戏。</p>
<button class="y" id="retry">重试加载</button><button class="g" id="quit">退出</button></div>
<script>document.getElementById('retry').onclick=()=>{location.href=${safeOrigin}+'/index.html'};document.getElementById('quit').onclick=()=>{window.close()};</script>
</body></html>`;
}

async function bootstrap() {
  Menu.setApplicationMenu(null);

  const rootDir = app.isPackaged ? app.getAppPath() : path.resolve(__dirname, '..');
  // 固定并持久化本地 HTTP 端口，保证每次启动页面 origin（http://127.0.0.1:port）恒定，localStorage 不再因端口漂移丢档
  const userDataDir = app.getPath('userData');
  const portFile = path.join(userDataDir, 'naiwa-server-port.json');
  const DEFAULT_HTTP_PORT = 37911;
  let savedPort = 0;
  try {
    const saved = JSON.parse(fs.readFileSync(portFile, 'utf8'));
    if (saved && Number.isInteger(saved.port) && saved.port >= 1024 && saved.port <= 65535) savedPort = saved.port;
  } catch {}
  const candidates = [];
  if (savedPort) candidates.push(savedPort);
  if (!candidates.includes(DEFAULT_HTTP_PORT)) candidates.push(DEFAULT_HTTP_PORT);
  serverHandle = null;
  for (const p of candidates) {
    try { serverHandle = await startStaticServer({ rootDir, port: p }); break; }
    catch (err) { if (!err || err.code !== 'EADDRINUSE') throw err; }
  }
  if (!serverHandle) serverHandle = await startStaticServer({ rootDir });
  serverOrigin = serverHandle.origin;
  try {
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.writeFileSync(portFile, JSON.stringify({ port: serverHandle.port }) + '\n');
  } catch {}

  settingsPath = path.join(app.getPath('userData'), 'naiwa-desktop-settings.json');

  const autoUpdater = require('electron-updater').autoUpdater;
  if (process.env.NAIWA_FORCE_UPDATE === '1') {
    autoUpdater.forceDevUpdateConfig = true;
  }
  updaterController = createUpdaterController({
    autoUpdater,
    currentVersion: app.getVersion(),
    isPackaged: app.isPackaged,
    sendToRenderer: (channel, snapshot) => {
      try {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(channel, snapshot);
        }
      } catch {
        // Window might be closed while updater events arrive.
      }
    },
    loadSettings,
    saveSettings,
  });
  updaterController.startScheduler();
  registerIpcHandlers(updaterController);

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 360,
    minHeight: 600,
    backgroundColor: '#173632',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      // 游戏窗口即使被其他窗口遮挡也要继续跑加载预热与主循环（Chromium 默认会节流 rAF 导致卡在 0%）
      backgroundThrottling: false,
    },
  });

  // 加载期 backgroundThrottling:false 保证预热不被遮挡卡死；bootReady 真就绪（按钮解锁）后恢复后台节流，避免遮挡空转耗电
  let throttlePolls = 0;
  const restoreThrottleTimer = setInterval(() => {
    try {
      throttlePolls++;
      if (throttlePolls > 55 || !mainWindow || mainWindow.isDestroyed() || !mainWindow.webContents || typeof mainWindow.webContents.executeJavaScript !== 'function') {
        clearInterval(restoreThrottleTimer);
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.setBackgroundThrottling(true);
        return;
      }
      Promise.resolve(mainWindow.webContents.executeJavaScript(
        "(() => { const b = document.getElementById('btn-start'); return !!(b && !b.disabled && window.NaiwaGameBridge); })()", true,
      )).then(ready => {
        if (!ready || !mainWindow || mainWindow.isDestroyed()) return;
        clearInterval(restoreThrottleTimer);
        mainWindow.webContents.setBackgroundThrottling(true);
      }).catch(() => {});
    } catch {}
  }, 1500);
  if (restoreThrottleTimer && typeof restoreThrottleTimer.unref === 'function') restoreThrottleTimer.unref();
  try { mainWindow.on('closed', () => clearInterval(restoreThrottleTimer)); } catch {}

  mainWindow.webContents.on('will-navigate', (event, navigationUrl) => {
    let targetUrl = null, targetOrigin = null;
    try {
      targetUrl = new URL(String(navigationUrl || ''));
      targetOrigin = targetUrl.origin;
    } catch {
      targetOrigin = null;
    }
    // 软渲染兼容模式重启：本地渲染端跳转内部保留路径触发原生 relaunch（无需新增 preload 暴露面）
    if (targetUrl && targetOrigin && targetOrigin === serverOrigin && targetUrl.pathname === '/__naiwa-relaunch-software-gl') {
      event.preventDefault();
      void relaunchSoftwareGLMode();
      return;
    }
    if (targetOrigin && targetOrigin === serverOrigin) return;
    event.preventDefault();
    void tryOpenExternal(navigationUrl);
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void tryOpenExternal(url);
    return { action: 'deny' };
  });

  if (process.env.NAIWA_DEVTOOLS === '1') {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    mainWindow.webContents.on('before-input-event', (event, input) => {
      const key = String((input && input.key) || '').toLowerCase();
      if (key === 'f12' || (input.control && input.shift && key === 'i')) {
        event.preventDefault();
      }
    });
  }

  mainWindow.on('focus', () => {
    try {
      updaterController?.checkIfStale(FOCUS_STALE_INTERVAL_MS);
    } catch {
      // Never disrupt window focus events.
    }
  });

  const smoke = process.env.NAIWA_SMOKE_OUT ? createSmokeHarness(mainWindow) : null;

  if (!smoke) {
    await migrateLegacyPortStorage(mainWindow, serverOrigin, serverHandle.port);
  }

  let loaded = false;
  let lastLoadErr = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await mainWindow.loadURL(`${serverOrigin}/index.html`);
      loaded = true;
      mainLoadFailed = false;
      break;
    } catch (err) {
      lastLoadErr = err;
      if (smoke) {
        smoke.pushError('did-fail-load', String((err && err.message) || err), true);
        break;
      }
      try {
        if (!serverHandle || !serverHandle.server || !serverHandle.server.listening) {
          serverHandle = await startStaticServer({ rootDir, port: serverHandle && serverHandle.port });
          serverOrigin = serverHandle.origin;
        }
      } catch {}
      if (attempt < 3) await new Promise(r => { const t = setTimeout(r, 400 * (attempt + 1)); if (t && t.unref) t.unref(); });
    }
  }
  if (!loaded && !smoke) {
    mainLoadFailed = true;
    console.error('[naiwa] failed to load local index.html after retries:', lastLoadErr);
    try {
      await mainWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(buildLoadFailureHtml(serverOrigin)));
    } catch {}
  }

  if (smoke) {
    void smoke.run();
  }
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    focusMainWindow();
    if (mainLoadFailed && mainWindow && !mainWindow.isDestroyed()) {
      mainLoadFailed = false;
      mainWindow.loadURL(`${serverOrigin}/index.html`).catch(() => { mainLoadFailed = true; });
    }
  });

  app.whenReady().then(bootstrap).catch((err) => {
    console.error('[naiwa] desktop bootstrap failed:', err);
    if (process.env.NAIWA_SMOKE_OUT) {
      try {
        const outPath = process.env.NAIWA_SMOKE_OUT;
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, JSON.stringify({
          ok: false,
          url: '',
          state: null,
          errors: [{ type: 'pageerror', message: String((err && err.message) || err), fatal: true }],
        }, null, 2), 'utf8');
      } catch {}
    }
    app.exit(1);
  });

  let isFlushingBeforeQuit = false;
  let beforeQuitFlushPromise = null;
  app.on('before-quit', (event) => {
    try { updaterController?.stopScheduler(); } catch {}
    try {
      if (serverHandle) {
        Promise.resolve(serverHandle.close()).catch(() => {});
      }
    } catch {}
    if (isFlushingBeforeQuit) return; // Flush already completed: allow real quit through.

    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (!beforeQuitFlushPromise) {
      beforeQuitFlushPromise = flushWithTimeout(1500)
        .catch(() => {})
        .then(() => {
          isFlushingBeforeQuit = true;
          try { app.quit(); } catch {}
        });
    }
  });

  app.on('will-quit', () => {
    try {
      if (serverHandle) Promise.resolve(serverHandle.close()).catch(() => {});
    } catch {}
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}

module.exports = { isAllowedExternalUrl };
