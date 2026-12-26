import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { createUpdaterController } = require('../../desktop/updater-core.cjs');

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FRIENDLY_INDEX_MSG = '线上自动更新索引暂不可用或网络不佳，可前往官网下载最新安装包';

class FakeAutoUpdater extends EventEmitter {
  constructor() {
    super();
    this.autoDownload = false;
    this.autoInstallOnAppQuit = false;
    this.logger = null;
    this.calls = { checkForUpdates: 0, downloadUpdate: 0, quitAndInstall: [] };
    this.checkImpl = async () => null;
    this.downloadImpl = async () => [];
  }
  async checkForUpdates() {
    this.calls.checkForUpdates += 1;
    return this.checkImpl();
  }
  async downloadUpdate() {
    this.calls.downloadUpdate += 1;
    return this.downloadImpl();
  }
  quitAndInstall(isSilent, isForceRunAfter) {
    this.calls.quitAndInstall.push([isSilent, isForceRunAfter]);
  }
}

function makeController(overrides = {}) {
  const autoUpdater = overrides.autoUpdater || new FakeAutoUpdater();
  const sent = [];
  const saved = [];
  const controller = createUpdaterController({
    autoUpdater,
    currentVersion: '1.7.0',
    isPackaged: false,
    sendToRenderer: (channel, payload) => sent.push({ channel, payload }),
    loadSettings: () => ({}),
    saveSettings: (s) => saved.push(s),
    ...overrides,
  });
  return { autoUpdater, controller, sent, saved };
}

function states(sent) {
  return sent.map((e) => e.payload.state);
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('constructor reads autoUpdate setting (default true), sets autoInstallOnAppQuit and quiet logger', () => {
  const a = new FakeAutoUpdater();
  const { controller, sent } = makeController({ autoUpdater: a, loadSettings: () => ({ autoUpdate: false }) });
  assert.equal(a.autoDownload, false);
  assert.equal(a.autoInstallOnAppQuit, true);
  assert.ok(a.logger && typeof a.logger.info === 'function' && typeof a.logger.error === 'function');
  assert.deepEqual(controller.getSnapshot(), {
    state: 'idle',
    currentVersion: '1.7.0',
    autoDownload: false,
  });
  assert.equal(sent.length, 0, 'no event emitted just for construction');

  const b = new FakeAutoUpdater();
  const def = makeController({ autoUpdater: b, loadSettings: () => ({}) });
  assert.equal(b.autoDownload, true);
  assert.equal(def.controller.getSnapshot().autoDownload, true);

  const c = new FakeAutoUpdater();
  const noLoader = makeController({ autoUpdater: c, loadSettings: undefined });
  assert.equal(c.autoDownload, true);
  assert.equal(noLoader.controller.getSnapshot().autoDownload, true);
});

test('happy path: checking -> available -> downloading -> downloaded, rounding and safe notes', async () => {
  const { autoUpdater, controller, sent } = makeController();
  autoUpdater.checkImpl = async () => {
    await Promise.resolve(); // realistic microtask: checkForUpdates() returns promise before events
    autoUpdater.emit('checking-for-update');
    autoUpdater.emit('update-available', {
      version: '1.8.0',
      releaseNotes: [{ note: '导演模式' }, { note: '性能优化' }],
    });
    return { updateInfo: { version: '1.8.0' } };
  };
  controller.startScheduler();
  const pending = controller.checkNow();
  assert.equal(controller.getSnapshot().state, 'checking', 'sets checking synchronously');
  await pending;

  let snap = controller.getSnapshot();
  assert.equal(snap.state, 'available', 'update-available during checkForUpdates must not be overwritten to not-available');
  assert.equal(snap.latestVersion, '1.8.0');
  assert.equal(snap.currentVersion, '1.7.0');
  assert.equal(snap.autoDownload, true);
  assert.equal(typeof snap.lastCheckedAt, 'number');
  assert.equal(typeof snap.notes, 'string');
  assert.ok(snap.notes.includes('导演模式') && snap.notes.includes('性能优化'));
  assert.equal(autoUpdater.calls.downloadUpdate, 0, 'autoDownload=true relies on electron-updater, never manual downloadUpdate');

  const snapAtAvailable = controller.getSnapshot();
  autoUpdater.emit('download-progress', { percent: 42.6, bytesPerSecond: 2048, transferred: 426, total: 1000 });
  snap = controller.getSnapshot();
  assert.equal(snap.state, 'downloading');
  assert.equal(snap.percent, 43, 'percent rounded to integer');
  assert.equal(snap.bytesPerSecond, 2048);
  assert.equal(snap.transferred, 426);
  assert.equal(snap.total, 1000);
  assert.equal(snapAtAvailable.state, 'available', 'earlier snapshot is not mutated by later transitions');

  autoUpdater.emit('download-progress', { transferred: 1, total: 4 });
  assert.equal(controller.getSnapshot().percent, 25, 'computes percent from transferred/total when percent missing');

  autoUpdater.emit('update-downloaded', { version: '1.8.0', releaseNotes: null });
  snap = controller.getSnapshot();
  assert.equal(snap.state, 'downloaded');
  assert.equal(snap.percent, 100);
  assert.equal(snap.latestVersion, '1.8.0');

  assert.deepEqual(states(sent), ['checking', 'available', 'downloading', 'downloading', 'downloaded']);
  for (const item of sent) assert.equal(item.channel, 'naiwa:update:event');

  // Emitted snapshots and getSnapshot results are independent copies.
  const firstEmitted = sent[0].payload;
  firstEmitted.state = 'corrupted-by-test';
  assert.notEqual(controller.getSnapshot().state, 'corrupted-by-test');
  const a1 = controller.getSnapshot();
  const a2 = controller.getSnapshot();
  assert.notEqual(a1, a2);
  controller.stopScheduler();
});

test('update-available notes handles plain string and weird values safely', async () => {
  const { autoUpdater, controller } = makeController();
  controller.startScheduler();
  autoUpdater.emit('update-available', { version: '2.0.0', releaseNotes: '纯文本说明' });
  assert.equal(controller.getSnapshot().notes, '纯文本说明');
  autoUpdater.emit('update-available', { version: '2.0.1', releaseNotes: [{ note: 123 }, null, { note: '有效' }] });
  assert.equal(controller.getSnapshot().notes, '有效');
  autoUpdater.emit('update-available', { version: '2.0.2', releaseNotes: { html: '<b>x</b>' } });
  assert.notEqual(typeof controller.getSnapshot().notes, 'object');
  controller.stopScheduler();
});

test('concurrent checkNow dedupes in-flight check and emits not-available once', async () => {
  const { autoUpdater, controller, sent } = makeController();
  const d = deferred();
  controller.startScheduler();
  autoUpdater.checkImpl = async () => {
    await d.promise;
    autoUpdater.emit('update-not-available', { version: '1.7.0' });
    return { updateInfo: { version: '1.7.0' } };
  };
  const p1 = controller.checkNow();
  const p2 = controller.checkNow();
  assert.equal(autoUpdater.calls.checkForUpdates, 1, 'second checkNow while in-flight does not call checkForUpdates again');
  d.resolve();
  const [s1, s2] = await Promise.all([p1, p2]);
  assert.equal(s1.state, 'not-available');
  assert.equal(s2.state, 'not-available');
  assert.deepEqual(states(sent), ['checking', 'not-available']);

  // After completion, a fresh check is allowed again.
  autoUpdater.checkImpl = async () => null;
  await controller.checkNow();
  assert.equal(autoUpdater.calls.checkForUpdates, 2);
  controller.stopScheduler();
});

test('errors map 404/latest.yml/Cannot find to friendly Chinese and checkNow recovers (never rejects)', async () => {
  const { autoUpdater, controller, sent } = makeController();
  controller.startScheduler();

  autoUpdater.checkImpl = async () => {
    throw new Error('HttpError: 404 Not Found "https://github.com/.../latest.yml"');
  };
  const s1 = await controller.checkNow();
  assert.equal(s1.state, 'error');
  assert.equal(s1.message, FRIENDLY_INDEX_MSG);

  autoUpdater.checkImpl = async () => {
    autoUpdater.emit('error', new Error('Cannot find latest.yml on server'));
    throw new Error('Cannot find latest.yml on server');
  };
  const s2 = await controller.checkNow();
  assert.equal(s2.state, 'error');
  assert.equal(s2.message, FRIENDLY_INDEX_MSG);

  // Recovery on subsequent checkNow — must not stay stuck on error/lock.
  autoUpdater.checkImpl = async () => {
    autoUpdater.emit('update-available', { version: '1.7.1', releaseNotes: '补丁' });
    return {};
  };
  const s3 = await controller.checkNow();
  assert.equal(s3.state, 'available');
  assert.equal(s3.latestVersion, '1.7.1');
  assert.equal(s3.message, undefined);

  // Generic error event also enters error with a Chinese string message.
  autoUpdater.emit('error', new Error('socket hang up'));
  const snapErr = controller.getSnapshot();
  assert.equal(snapErr.state, 'error');
  assert.equal(typeof snapErr.message, 'string');
  assert.ok(snapErr.message.length > 0);

  // Synchronous throw from checkForUpdates must not reject or wedge inFlight lock.
  autoUpdater.checkForUpdates = () => {
    autoUpdater.calls.checkForUpdates += 1;
    throw new Error('sync boom');
  };
  const s4 = await controller.checkNow();
  assert.equal(s4.state, 'error');
  autoUpdater.checkForUpdates = async () => {
    autoUpdater.calls.checkForUpdates += 1;
    autoUpdater.emit('update-not-available', { version: '1.7.0' });
  };
  const s5 = await controller.checkNow();
  assert.equal(s5.state, 'not-available');
  assert.ok(sent.length > 0);
  controller.stopScheduler();
});

test('setAutoDownload persists and downloadUpdate gates on state and dedupes', async () => {
  const { autoUpdater, controller, saved } = makeController({ loadSettings: () => ({ autoUpdate: true }) });
  controller.startScheduler();

  assert.equal(controller.getSnapshot().autoDownload, true);
  const sOff = controller.setAutoDownload(false);
  assert.equal(sOff.autoDownload, false);
  assert.equal(autoUpdater.autoDownload, false);
  assert.deepEqual(saved, [{ autoUpdate: false }]);

  // Not yet available -> downloadUpdate ignored.
  await controller.downloadUpdate();
  assert.equal(autoUpdater.calls.downloadUpdate, 0);

  autoUpdater.emit('update-available', { version: '1.9.0' });
  assert.equal(autoUpdater.calls.downloadUpdate, 0, 'autoDownload=false must not auto-call downloadUpdate');

  let releaseDownload;
  autoUpdater.downloadImpl = () => new Promise((res) => { releaseDownload = () => res([]); });
  const pDown1 = controller.downloadUpdate();
  const pDown2 = controller.downloadUpdate();
  assert.equal(autoUpdater.calls.downloadUpdate, 1, 'concurrent downloadUpdate calls only invoke underlying once');
  releaseDownload();
  await Promise.all([pDown1, pDown2]);

  // Already downloading -> ignored.
  autoUpdater.emit('download-progress', { percent: 10, bytesPerSecond: 100, transferred: 10, total: 100 });
  assert.equal(controller.getSnapshot().state, 'downloading');
  await controller.downloadUpdate();
  assert.equal(autoUpdater.calls.downloadUpdate, 1);

  // Rejected downloadUpdate returns error snapshot instead of rejecting.
  autoUpdater.emit('update-available', { version: '1.9.1' });
  autoUpdater.downloadImpl = async () => { throw new Error('download 404 latest.yml'); };
  const sErr = await controller.downloadUpdate();
  assert.equal(sErr.state, 'error');
  assert.equal(sErr.message, FRIENDLY_INDEX_MSG);

  const sOn = controller.setAutoDownload(true);
  assert.equal(sOn.autoDownload, true);
  assert.equal(autoUpdater.autoDownload, true);
  assert.deepEqual(saved, [{ autoUpdate: false }, { autoUpdate: true }]);
  controller.stopScheduler();
});

test('quitAndInstall only once when downloaded with (false, true)', () => {
  const { autoUpdater, controller } = makeController();
  controller.startScheduler();

  assert.deepEqual(controller.quitAndInstall(), { started: false });
  assert.equal(autoUpdater.calls.quitAndInstall.length, 0);

  autoUpdater.emit('update-available', { version: '1.8.0' });
  assert.deepEqual(controller.quitAndInstall(), { started: false });
  assert.equal(autoUpdater.calls.quitAndInstall.length, 0);

  autoUpdater.emit('update-downloaded', { version: '1.8.0' });
  assert.deepEqual(controller.quitAndInstall(), { started: true });
  assert.deepEqual(controller.quitAndInstall(), { started: false });
  assert.deepEqual(controller.quitAndInstall(), { started: false });
  assert.deepEqual(autoUpdater.calls.quitAndInstall, [[false, true]]);
  controller.stopScheduler();
});

test('scheduler attaches exact 6 listeners, removes them all, and runs timers only when packaged or forced', async () => {
  const realSetTimeout = globalThis.setTimeout;
  const realSetInterval = globalThis.setInterval;
  const realClearTimeout = globalThis.clearTimeout;
  const realClearInterval = globalThis.clearInterval;
  const timeouts = [];
  const intervals = [];
  const clearedT = [];
  const clearedI = [];
  globalThis.setTimeout = (fn, ms) => {
    const h = { fn, ms, unrefCalled: false, unref() { this.unrefCalled = true; } };
    timeouts.push(h);
    return h;
  };
  globalThis.setInterval = (fn, ms) => {
    const h = { fn, ms, unrefCalled: false, unref() { this.unrefCalled = true; } };
    intervals.push(h);
    return h;
  };
  globalThis.clearTimeout = (h) => { clearedT.push(h); };
  globalThis.clearInterval = (h) => { clearedI.push(h); };

  const prevForce = process.env.NAIWA_FORCE_UPDATE;
  try {
    delete process.env.NAIWA_FORCE_UPDATE;
    const { autoUpdater, controller } = makeController({ isPackaged: false });
    controller.startScheduler();
    assert.equal(timeouts.length, 0, 'no timers when unpackaged and not forced');
    assert.equal(intervals.length, 0);
    const evs = ['checking-for-update', 'update-available', 'update-not-available', 'download-progress', 'update-downloaded', 'error'];
    for (const ev of evs) assert.equal(autoUpdater.listenerCount(ev), 1, `1 listener for ${ev}`);

    controller.startScheduler();
    for (const ev of evs) assert.equal(autoUpdater.listenerCount(ev), 1, `startScheduler twice keeps 1 listener for ${ev}`);

    controller.stopScheduler();
    for (const ev of evs) assert.equal(autoUpdater.listenerCount(ev), 0, `listener removed for ${ev}`);

    // Unpackaged checkIfStale is gated off.
    await controller.checkIfStale(0);
    assert.equal(autoUpdater.calls.checkForUpdates, 0);

    // Forced via NAIWA_FORCE_UPDATE=1 even when isPackaged=false.
    process.env.NAIWA_FORCE_UPDATE = '1';
    controller.startScheduler();
    assert.equal(timeouts.length, 1);
    assert.equal(timeouts[0].ms, 6000);
    assert.equal(timeouts[0].unrefCalled, true);
    assert.equal(intervals.length, 1);
    assert.equal(intervals[0].ms, 15 * 60 * 1000);
    assert.equal(intervals[0].unrefCalled, true);

    // Fire the 6s timer callback -> runs an automatic check.
    timeouts[0].fn();
    await new Promise((r) => realSetTimeout(r, 5));
    assert.equal(autoUpdater.calls.checkForUpdates >= 1, true, '6s initial timer triggers check');

    controller.stopScheduler();
    assert.equal(clearedT.includes(timeouts[0]), true, 'clearTimeout called with timer handle');
    assert.equal(clearedI.includes(intervals[0]), true, 'clearInterval called with interval handle');
    for (const ev of evs) assert.equal(autoUpdater.listenerCount(ev), 0);

    // Packaged isPackaged=true also schedules timers.
    const pkg = makeController({ isPackaged: true });
    pkg.controller.startScheduler();
    assert.equal(timeouts.length, 2);
    assert.equal(intervals.length, 2);
    pkg.controller.stopScheduler();
    assert.equal(clearedT.includes(timeouts[1]), true);
    assert.equal(clearedI.includes(intervals[1]), true);
  } finally {
    globalThis.setTimeout = realSetTimeout;
    globalThis.setInterval = realSetInterval;
    globalThis.clearTimeout = realClearTimeout;
    globalThis.clearInterval = realClearInterval;
    if (prevForce === undefined) delete process.env.NAIWA_FORCE_UPDATE;
    else process.env.NAIWA_FORCE_UPDATE = prevForce;
  }
});

test('checkIfStale respects minInterval and packaging gate', async () => {
  const prevForce = process.env.NAIWA_FORCE_UPDATE;
  delete process.env.NAIWA_FORCE_UPDATE;
  try {
    const dev = makeController({ isPackaged: false });
    await dev.controller.checkIfStale(1000);
    assert.equal(dev.autoUpdater.calls.checkForUpdates, 0, 'never checks in unpackaged dev when not forced');

    const prod = makeController({ isPackaged: true });
    prod.autoUpdater.checkImpl = async () => {
      prod.autoUpdater.emit('update-not-available', { version: '1.7.0' });
      return {};
    };
    await prod.controller.checkIfStale(60_000);
    assert.equal(prod.autoUpdater.calls.checkForUpdates, 1, 'never checked -> stale -> checks');
    assert.equal(typeof prod.controller.getSnapshot().lastCheckedAt, 'number');
    await prod.controller.checkIfStale(60_000);
    assert.equal(prod.autoUpdater.calls.checkForUpdates, 1, 'recently checked -> fresh -> skips');
    await prod.controller.checkIfStale(-1);
    assert.equal(prod.autoUpdater.calls.checkForUpdates, 2, 'elapsed > negative minInterval -> checks');
  } finally {
    if (prevForce === undefined) delete process.env.NAIWA_FORCE_UPDATE;
    else process.env.NAIWA_FORCE_UPDATE = prevForce;
  }
});

test('preload exposes exact 10 NaiwaDesktop members and wires IPC channels correctly', async () => {
  const preloadPath = path.join(projectRoot, 'desktop', 'preload.cjs');
  const code = fs.readFileSync(preloadPath, 'utf8');

  let exposedName = null;
  let exposedApi = null;
  const invokes = [];
  const listeners = new Map();
  const removed = [];
  const fakeIpcRenderer = {
    invoke(channel, ...args) {
      invokes.push({ channel, args });
      return Promise.resolve({ ok: true, channel });
    },
    on(channel, fn) {
      if (!listeners.has(channel)) listeners.set(channel, []);
      listeners.get(channel).push(fn);
    },
    removeListener(channel, fn) {
      removed.push({ channel, fn });
      const arr = listeners.get(channel) || [];
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
  };
  const sandbox = {
    require(id) {
      assert.equal(id, 'electron');
      return {
        contextBridge: {
          exposeInMainWorld(name, api) {
            exposedName = name;
            exposedApi = api;
          },
        },
        ipcRenderer: fakeIpcRenderer,
      };
    },
    module: { exports: {} },
    exports: {},
  };
  vm.runInNewContext(code, sandbox, { filename: preloadPath });

  assert.equal(exposedName, 'NaiwaDesktop');
  const expectedKeys = [
    'platform',
    'getInfo',
    'getUpdateState',
    'checkForUpdates',
    'downloadUpdate',
    'quitAndInstall',
    'setAutoDownload',
    'onUpdateEvent',
    'saveTextFile',
    'openExternal',
  ];
  assert.equal(Object.keys(exposedApi).length, 10);
  assert.deepEqual([...Object.keys(exposedApi)].sort(), [...expectedKeys].sort());
  assert.equal(exposedApi.platform, 'desktop');

  await exposedApi.getInfo();
  await exposedApi.getUpdateState();
  await exposedApi.checkForUpdates();
  await exposedApi.downloadUpdate();
  await exposedApi.quitAndInstall();
  await exposedApi.setAutoDownload(false);
  await exposedApi.saveTextFile({ defaultName: 'save.txt', text: 'abc' });
  await exposedApi.openExternal('https://github.com/Chhhhhhhhhhhhhhh/naiwa-run');

  assert.deepEqual(invokes, [
    { channel: 'naiwa:info', args: [] },
    { channel: 'naiwa:update:get-state', args: [] },
    { channel: 'naiwa:update:check', args: [] },
    { channel: 'naiwa:update:download', args: [] },
    { channel: 'naiwa:update:quit-and-install', args: [] },
    { channel: 'naiwa:update:set-auto-download', args: [false] },
    { channel: 'naiwa:save-text-file', args: [{ defaultName: 'save.txt', text: 'abc' }] },
    { channel: 'naiwa:open-external', args: ['https://github.com/Chhhhhhhhhhhhhhh/naiwa-run'] },
  ]);

  const received = [];
  const unsubscribe = exposedApi.onUpdateEvent((snap) => received.push(snap));
  assert.equal(typeof unsubscribe, 'function');
  const registered = listeners.get('naiwa:update:event') || [];
  assert.equal(registered.length, 1);
  const wrapped = registered[0];
  wrapped({ sender: 'main-process' }, { state: 'available', currentVersion: '1.7.0' });
  assert.deepEqual(received, [{ state: 'available', currentVersion: '1.7.0' }], 'callback receives snapshot only, not IpcRendererEvent');
  unsubscribe();
  assert.equal(removed.length, 1);
  assert.equal(removed[0].channel, 'naiwa:update:event');
  assert.equal(removed[0].fn, wrapped, 'removes exact wrapped listener reference');
  assert.equal((listeners.get('naiwa:update:event') || []).length, 0);
});

function makeMainVmApp({ lockGranted = true, env = {} } = {}) {
  const appEvents = new Map();
  const winEvents = new Map();
  const wcEvents = new Map();
  const handlers = {};
  const ipcAutoUpdater = new FakeAutoUpdater();
  const state = {
    menuNull: false,
    quitCalled: 0,
    exitCodes: [],
    whenReadyCalled: 0,
    windows: [],
    loadedUrls: [],
    openedExternal: [],
    showSaveCalls: [],
    saveDialogResult: { canceled: false, filePath: '' },
    closeCount: 0,
    serverCloseCount: 0,
    serverRootDir: null,
  };

  class FakeWebContents extends EventEmitter {
    constructor() {
      super();
      this.url = 'http://127.0.0.1:54321/index.html';
      this.sent = [];
      this.windowOpenHandler = null;
    }
    setWindowOpenHandler(fn) { this.windowOpenHandler = fn; }
    getURL() { return this.url; }
    async executeJavaScript() { return true; }
    send(channel, payload) { this.sent.push({ channel, payload }); }
    sendInputEvent() {}
    openDevTools() {}
    async capturePage() { return { toPNG: () => Buffer.from('fake-png') }; }
  }

  class FakeBrowserWindow {
    constructor(opts) {
      this.opts = opts;
      this.webContents = new FakeWebContents();
      this.destroyed = false;
      state.windows.push(this);
    }
    on(ev, fn) { winEvents.set(`${state.windows.indexOf(this)}:${ev}`, fn); (this._listeners ||= {})[ev] = fn; }
    isDestroyed() { return this.destroyed; }
    isMinimized() { return false; }
    restore() {}
    show() {}
    focus() {}
    async loadURL(url) { this.webContents.url = url; state.loadedUrls.push(url); }
  }

  const fakeApp = {
    isPackaged: false,
    requestSingleInstanceLock: () => lockGranted,
    quit: () => { state.quitCalled += 1; },
    exit: (code) => { state.exitCodes.push(code); },
    whenReady: () => { state.whenReadyCalled += 1; return lockGranted ? Promise.resolve() : new Promise(() => {}); },
    getVersion: () => '1.7.0',
    getAppPath: () => path.join(projectRoot, 'app.asar'),
    getPath: () => path.join(projectRoot, '.tmp', `t5-main-${process.pid}-${Date.now()}-userdata`),
    on: (ev, fn) => { appEvents.set(ev, fn); },
  };

  const fakeServer = {
    origin: 'http://127.0.0.1:54321',
    port: 54321,
    server: {},
    close: async () => { state.serverCloseCount += 1; },
  };

  const customRequire = (id) => {
    if (id === 'electron') {
      return {
        app: fakeApp,
        BrowserWindow: FakeBrowserWindow,
        Menu: { setApplicationMenu: (m) => { if (m === null) state.menuNull = true; } },
        ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } },
        dialog: {
          showSaveDialog: async (_win, opts) => {
            state.showSaveCalls.push(opts);
            return state.saveDialogResult;
          },
        },
        shell: { openExternal: async (u) => { state.openedExternal.push(u); } },
      };
    }
    if (id === './http-server.cjs') {
      return { startStaticServer: async ({ rootDir }) => { state.serverRootDir = rootDir; return fakeServer; } };
    }
    if (id === './updater-core.cjs') {
      return require('../../desktop/updater-core.cjs');
    }
    if (id === 'electron-updater') {
      return { autoUpdater: ipcAutoUpdater };
    }
    return require(id);
  };

  const mainCode = fs.readFileSync(path.join(projectRoot, 'desktop', 'main.cjs'), 'utf8');
  const cleanEnv = { ...process.env, NAIWA_SMOKE_OUT: '', NAIWA_DEVTOOLS: '', NAIWA_FORCE_UPDATE: '', ...env };
  const fakeProcess = { env: cleanEnv, platform: process.platform };
  const moduleObj = { exports: {} };
  const mainDir = path.join(projectRoot, 'desktop');
  const wrapped = vm.runInNewContext(
    `(function (require, module, exports, __dirname, __filename, process) {\n${mainCode}\n})`,
    { console, Buffer, setTimeout, clearTimeout, setInterval, clearInterval, URL },
    { filename: path.join(mainDir, 'main.cjs') },
  );
  wrapped(customRequire, moduleObj, moduleObj.exports, mainDir, path.join(mainDir, 'main.cjs'), fakeProcess);

  const flush = async () => {
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
  };

  return { moduleObj, state, handlers, appEvents, winEvents, ipcAutoUpdater, flush, fakeServer };
}

test('main.cjs enforces single-instance lock, builds hardened BrowserWindow, and guards external URLs', async () => {
  // Lock not acquired -> quits without opening windows.
  const second = makeMainVmApp({ lockGranted: false });
  await second.flush();
  assert.equal(second.state.quitCalled, 1, 'second instance calls app.quit()');
  assert.equal(second.state.windows.length, 0, 'second instance opens no BrowserWindow');
  assert.equal(second.state.whenReadyCalled, 0, 'second instance does not run bootstrap');

  const app = makeMainVmApp({ lockGranted: true });
  await app.flush();

  assert.equal(app.moduleObj.exports.isAllowedExternalUrl('https://github.com/Chhhhhhhhhhhhhhh/naiwa-run'), true);
  assert.equal(app.moduleObj.exports.isAllowedExternalUrl('https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/tag/v1.7.0'), true);
  assert.equal(app.moduleObj.exports.isAllowedExternalUrl('https://github.com/Chhhhhhhhhhhhhhh/naiwa-run-evil'), false);
  assert.equal(app.moduleObj.exports.isAllowedExternalUrl('http://github.com/Chhhhhhhhhhhhhhh/naiwa-run'), false);
  assert.equal(app.moduleObj.exports.isAllowedExternalUrl('https://github.com/other/repo'), false);
  assert.equal(app.moduleObj.exports.isAllowedExternalUrl('https://waitaoxiao985.github.io/naiwa-run-official/'), true);
  assert.equal(app.moduleObj.exports.isAllowedExternalUrl('https://waitaoxiao985.github.io/naiwa-run-official/faq.html'), true);
  assert.equal(app.moduleObj.exports.isAllowedExternalUrl('https://waitaoxiao985.github.io/evil'), false);
  assert.equal(app.moduleObj.exports.isAllowedExternalUrl('https://evil.com/Chhhhhhhhhhhhhhh/naiwa-run'), false);
  assert.equal(app.moduleObj.exports.isAllowedExternalUrl('not-a-url'), false);

  assert.equal(app.state.menuNull, true);
  assert.equal(app.state.windows.length, 1);
  const win = app.state.windows[0];
  const o = win.opts;
  assert.equal(o.width, 1280);
  assert.equal(o.height, 800);
  assert.equal(o.minWidth, 360);
  assert.equal(o.minHeight, 600);
  assert.equal(o.backgroundColor, '#173632');
  assert.equal(o.autoHideMenuBar, true);
  assert.equal(path.basename(o.icon), 'icon.png');
  assert.equal(o.webPreferences.contextIsolation, true);
  assert.equal(o.webPreferences.nodeIntegration, false);
  assert.equal(o.webPreferences.sandbox, true);
  assert.equal(o.webPreferences.webSecurity, true);
  assert.equal(o.webPreferences.allowRunningInsecureContent, false);
  assert.equal(path.basename(o.webPreferences.preload), 'preload.cjs');
  assert.deepEqual(app.state.loadedUrls, ['http://127.0.0.1:54321/index.html']);
  assert.equal(app.state.serverRootDir, path.resolve(projectRoot));

  // will-navigate and setWindowOpenHandler
  let prevented = false;
  win.webContents.emit('will-navigate', { preventDefault: () => { prevented = true; } }, 'http://127.0.0.1:54321/index.html');
  assert.equal(prevented, false, 'local server navigation allowed');

  prevented = false;
  win.webContents.emit('will-navigate', { preventDefault: () => { prevented = true; } }, 'https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases');
  assert.equal(prevented, true, 'external navigation prevented');

  const denyRes = win.webContents.windowOpenHandler({ url: 'https://waitaoxiao985.github.io/naiwa-run-official/' });
  assert.equal(denyRes.action, 'deny');
  assert.equal(Object.keys(denyRes).length, 1);
  const denyBad = win.webContents.windowOpenHandler({ url: 'https://evil.com/phish' });
  assert.equal(denyBad.action, 'deny');
  assert.equal(Object.keys(denyBad).length, 1);
  await app.flush();
  assert.ok(app.state.openedExternal.includes('https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases'));
  assert.ok(app.state.openedExternal.includes('https://waitaoxiao985.github.io/naiwa-run-official/'));
  assert.ok(!app.state.openedExternal.includes('https://evil.com/phish'), 'non-whitelisted URL never passed to shell.openExternal');

  // IPC sender guard on every channel.
  const trusted = { sender: win.webContents };
  win.webContents.getURL = () => 'http://127.0.0.1:54321/index.html';
  for (const ch of ['naiwa:info', 'naiwa:update:get-state', 'naiwa:update:check', 'naiwa:update:download', 'naiwa:update:quit-and-install', 'naiwa:update:set-auto-download', 'naiwa:save-text-file', 'naiwa:open-external']) {
    assert.equal(typeof app.handlers[ch], 'function', `handler registered for ${ch}`);
  }
  for (const [channel, handler] of Object.entries(app.handlers)) {
    await assert.rejects(async () => handler({ sender: { getURL: () => 'http://127.0.0.1:54321/index.html' } }, {}), `foreign sender rejected on ${channel}`);
  }
  // Even mainWindow.webContents fails when its URL origin is not the local server origin.
  const realGetURL = win.webContents.getURL.bind(win.webContents);
  win.webContents.getURL = () => 'https://evil.com/';
  for (const [channel, handler] of Object.entries(app.handlers)) {
    await assert.rejects(async () => handler(trusted, {}), `wrong origin rejected on ${channel}`);
  }
  win.webContents.getURL = realGetURL;

  const info = await app.handlers['naiwa:info'](trusted);
  assert.equal(info.platform, 'desktop');
  assert.equal(info.version, '1.7.0');
  assert.equal(info.isPackaged, false);

  // 2MB limit and filename sanitize + utf8 write.
  const tmpDir = path.join(projectRoot, '.tmp', `t5-main-save-${process.pid}-${Date.now()}`);
  fs.mkdirSync(tmpDir, { recursive: true });
  try {
    app.state.saveDialogResult = { canceled: false, filePath: path.join(tmpDir, 'saved-output.txt') };
    const tooBig = await app.handlers['naiwa:save-text-file'](trusted, { defaultName: 'a.txt', text: 'x'.repeat(2 * 1024 * 1024 + 1) });
    assert.equal(tooBig.saved, false);
    assert.equal(app.state.showSaveCalls.length, 0, 'oversized text does not even open dialog');

    const okSave = await app.handlers['naiwa:save-text-file'](trusted, { defaultName: '../../我的 存档?.naiwa', text: '奶娃存档内容' });
    assert.equal(okSave.saved, true);
    assert.equal(okSave.filePath, app.state.saveDialogResult.filePath);
    assert.equal(fs.readFileSync(okSave.filePath, 'utf8'), '奶娃存档内容');
    const dlgOpts = app.state.showSaveCalls[0];
    assert.ok(!path.isAbsolute(dlgOpts.defaultPath), 'defaultPath is a bare filename, not a path');
    const exts = Array.from(dlgOpts.filters).flatMap((f) => Array.from(f.extensions));
    assert.ok(exts.includes('txt') && exts.includes('naiwa'));

    const extOk = await app.handlers['naiwa:open-external'](trusted, 'https://github.com/Chhhhhhhhhhhhhhh/naiwa-run');
    assert.equal(extOk.opened, true);
    const extBad = await app.handlers['naiwa:open-external'](trusted, 'https://evil.com/');
    assert.equal(extBad.opened, false);

    const sOff = await app.handlers['naiwa:update:set-auto-download'](trusted, false);
    assert.equal(sOff.autoDownload, false);
    assert.equal(app.ipcAutoUpdater.autoDownload, false);

    // before-quit and window-all-closed lifecycle cleanup.
    const beforeQuit = app.appEvents.get('before-quit');
    assert.equal(typeof beforeQuit, 'function');
    beforeQuit();
    await app.flush();
    assert.equal(app.state.serverCloseCount >= 1, true, 'server.close() called on before-quit');
    assert.equal(app.winEvents.get('0:before-quit'), undefined);

    const winAllClosed = app.appEvents.get('window-all-closed');
    if (process.platform !== 'darwin') {
      const qBefore = app.state.quitCalled;
      winAllClosed();
      assert.equal(app.state.quitCalled, qBefore + 1, 'window-all-closed quits on non-darwin');
    }
  } finally {
    app.ipcAutoUpdater.removeAllListeners();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    const userDataRoot = path.join(projectRoot, '.tmp');
    for (const entry of fs.readdirSync(userDataRoot)) {
      if (entry.startsWith('t5-main-')) fs.rmSync(path.join(userDataRoot, entry), { recursive: true, force: true });
    }
  }
});
