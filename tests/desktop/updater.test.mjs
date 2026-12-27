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

function makeMainVmApp({ lockGranted = true, env = {}, fakeTimers = false, executeJavaScript = null, capturePage = null, isPackaged = false } = {}) {
  const appEvents = new Map();
  const winEvents = new Map();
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
    timers: [],
    executedScripts: [],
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
    executeJavaScript(code, userGesture) {
      state.executedScripts.push(String(code));
      if (typeof executeJavaScript === 'function') {
        try { return Promise.resolve(executeJavaScript(code, this)); }
        catch (err) { return Promise.reject(err); }
      }
      return Promise.resolve(true);
    }
    send(channel, payload) { this.sent.push({ channel, payload }); }
    sendInputEvent() {}
    openDevTools() {}
    capturePage() {
      if (typeof capturePage === 'function') {
        try { return Promise.resolve(capturePage()); }
        catch (err) { return Promise.reject(err); }
      }
      return Promise.resolve({ toPNG: () => Buffer.from('fake-png') });
    }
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
    isPackaged,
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
    if (id === './storage-migration.cjs') {
      return require('../../desktop/storage-migration.cjs');
    }
    if (id === 'electron-updater') {
      return { autoUpdater: ipcAutoUpdater };
    }
    return require(id);
  };

  const vmSetTimeout = fakeTimers
    ? (fn, ms) => { const h = { fn, ms: Number(ms), kind: 'timeout', fired: false, cleared: false, unref() {} }; state.timers.push(h); return h; }
    : setTimeout;
  const vmSetInterval = fakeTimers
    ? (fn, ms) => { const h = { fn, ms: Number(ms), kind: 'interval', fired: false, cleared: false, unref() {} }; state.timers.push(h); return h; }
    : setInterval;
  const vmClearTimer = fakeTimers ? (h) => { if (h) h.cleared = true; } : clearTimeout;
  const vmClearInterval = fakeTimers ? (h) => { if (h) h.cleared = true; } : clearInterval;

  const mainCode = fs.readFileSync(path.join(projectRoot, 'desktop', 'main.cjs'), 'utf8');
  const cleanEnv = { ...process.env, NAIWA_SMOKE_OUT: '', NAIWA_DEVTOOLS: '', NAIWA_FORCE_UPDATE: '', ...env };
  const fakeProcess = { env: cleanEnv, platform: process.platform };
  const moduleObj = { exports: {} };
  const mainDir = path.join(projectRoot, 'desktop');
  const wrapped = vm.runInNewContext(
    `(function (require, module, exports, __dirname, __filename, process) {\n${mainCode}\n})`,
    {
      console,
      Buffer,
      setTimeout: vmSetTimeout,
      clearTimeout: vmClearTimer,
      setInterval: vmSetInterval,
      clearInterval: vmClearInterval,
      URL,
    },
    { filename: path.join(mainDir, 'main.cjs') },
  );
  wrapped(customRequire, moduleObj, moduleObj.exports, mainDir, path.join(mainDir, 'main.cjs'), fakeProcess);

  const flush = async () => {
    for (let i = 0; i < 25; i += 1) await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 10)); // real macrotask so real fs.promises I/O callbacks run
    for (let i = 0; i < 40; i += 1) await Promise.resolve();
  };

  const fireTimers = (predicate) => {
    const matched = state.timers.filter((t) => !t.cleared && !t.fired && predicate(t));
    for (const t of matched) {
      if (t.kind === 'timeout') t.fired = true;
      t.fn();
    }
    return matched.length;
  };

  return { moduleObj, state, handlers, appEvents, winEvents, ipcAutoUpdater, flush, fireTimers, fakeServer };
}

function cleanupMainTmpDirs() {
  const userDataRoot = path.join(projectRoot, '.tmp');
  for (const entry of fs.readdirSync(userDataRoot)) {
    if (entry.startsWith('t5-main-') || entry.startsWith('t5-smoke-')) {
      fs.rmSync(path.join(userDataRoot, entry), { recursive: true, force: true });
    }
  }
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
  assert.equal(app.state.loadedUrls[app.state.loadedUrls.length - 1], 'http://127.0.0.1:54321/index.html');
  assert.ok(app.state.loadedUrls.every(u => u.startsWith('http://127.0.0.1:')), 'all startup loads stay on local loopback origin');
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
    cleanupMainTmpDirs();
  }
});

test('auto checks (timer / checkIfStale) and update-not-available never interrupt downloading or downloaded', async () => {
  const realSetTimeout = globalThis.setTimeout;
  const realSetInterval = globalThis.setInterval;
  const realClearTimeout = globalThis.clearTimeout;
  const realClearInterval = globalThis.clearInterval;
  const timeouts = [];
  const intervals = [];
  globalThis.setTimeout = (fn, ms) => { const h = { fn, ms, unref() {} }; timeouts.push(h); return h; };
  globalThis.setInterval = (fn, ms) => { const h = { fn, ms, unref() {} }; intervals.push(h); return h; };
  globalThis.clearTimeout = () => {};
  globalThis.clearInterval = () => {};

  try {
    for (const initialAuto of [true, false]) {
      const { autoUpdater, controller } = makeController({
        isPackaged: true,
        loadSettings: () => ({ autoUpdate: initialAuto }),
      });
      controller.startScheduler();
      assert.equal(autoUpdater.autoDownload, initialAuto);

      autoUpdater.emit('update-available', { version: '2.0.0' });
      if (!initialAuto) {
        await controller.downloadUpdate();
      }
      autoUpdater.emit('download-progress', { percent: 40, bytesPerSecond: 100, transferred: 40, total: 100 });
      assert.equal(controller.getSnapshot().state, 'downloading');

      const checksAtDownloading = autoUpdater.calls.checkForUpdates;
      await controller.checkIfStale(0);
      timeouts.forEach((t) => t.fn());
      intervals.forEach((i) => i.fn());
      await new Promise((r) => realSetTimeout(r, 5));
      assert.equal(autoUpdater.calls.checkForUpdates, checksAtDownloading, 'no auto check while downloading');
      assert.equal(controller.getSnapshot().state, 'downloading', 'timer/stale checks do not break downloading');

      autoUpdater.emit('update-not-available', { version: '1.7.0' });
      assert.equal(controller.getSnapshot().state, 'downloading', 'update-not-available must not regress downloading');

      autoUpdater.emit('update-downloaded', { version: '2.0.0' });
      assert.equal(controller.getSnapshot().state, 'downloaded');
      assert.equal(controller.getSnapshot().latestVersion, '2.0.0');

      const checksAtDownloaded = autoUpdater.calls.checkForUpdates;
      await controller.checkIfStale(0);
      timeouts.forEach((t) => t.fn());
      intervals.forEach((i) => i.fn());
      await new Promise((r) => realSetTimeout(r, 5));
      assert.equal(autoUpdater.calls.checkForUpdates, checksAtDownloaded, 'no auto check once downloaded');

      autoUpdater.emit('update-not-available', { version: '2.0.0' });
      const after = controller.getSnapshot();
      assert.equal(after.state, 'downloaded', 'main update button entry must remain in downloaded state');
      assert.equal(after.latestVersion, '2.0.0');
      assert.equal(after.autoDownload, initialAuto);
      controller.stopScheduler();
      timeouts.length = 0;
      intervals.length = 0;
    }
  } finally {
    globalThis.setTimeout = realSetTimeout;
    globalThis.setInterval = realSetInterval;
    globalThis.clearTimeout = realClearTimeout;
    globalThis.clearInterval = realClearInterval;
  }
});

test('flush script uses bare lexical ShopSys/AchievementSys (not window.ShopSys) plus pagehide fallback', async () => {
  const app = makeMainVmApp({ fakeTimers: true });
  await app.flush();
  try {
    const beforeQuit = app.appEvents.get('before-quit');
    beforeQuit({ preventDefault() {} });
    await app.flush();
    const flushScript = app.state.executedScripts.find((s) => s.includes('ShopSys'));
    assert.ok(flushScript, 'flush script was executed via executeJavaScript');
    assert.ok(!flushScript.includes('window.ShopSys'), 'must not read window.ShopSys (top-level const is not on window)');
    assert.ok(flushScript.includes("typeof ShopSys !== 'undefined'") && flushScript.includes('ShopSys.flushSave'), 'checks bare ShopSys.flushSave');
    assert.ok(flushScript.includes("typeof AchievementSys !== 'undefined'") && flushScript.includes('AchievementSys.flushSave'), 'prefers AchievementSys.flushSave');

    // Behavioral execution with global lexical bindings (window.ShopSys intentionally undefined).
    const counters = { shop: 0, achFlush: 0 };
    const fakeWin = {
      dispatchEvent() { counters.pagehide = (counters.pagehide || 0) + 1; return true; },
    };
    const FakeEvent = class FakeEvent { constructor(type) { this.type = type; } };
    vm.runInNewContext(flushScript, {
      window: fakeWin,
      ShopSys: { flushSave: () => { counters.shop += 1; } },
      AchievementSys: { flushSave: () => { counters.achFlush += 1; } },
      Event: FakeEvent,
    });
    assert.equal(counters.shop, 1, 'ShopSys.flushSave invoked via bare identifier');
    assert.equal(counters.achFlush, 1, 'AchievementSys.flushSave preferred when present');
    assert.ok(counters.pagehide >= 1, 'pagehide fallback dispatched for dirty systems');

    // Missing globals / missing flushSave must never throw (typeof guard works).
    let pagehideOnly = 0;
    vm.runInNewContext(flushScript, {
      window: { dispatchEvent() { pagehideOnly += 1; return true; } },
      AchievementSys: {},
      Event: FakeEvent,
    });
    assert.ok(pagehideOnly >= 1, 'typeof guard skips missing ShopSys and still dispatches pagehide');
  } finally {
    app.ipcAutoUpdater.removeAllListeners();
    cleanupMainTmpDirs();
  }
});

test('quit-and-install IPC awaits flushRendererState before quitAndInstall (with 1.5s race cap)', async () => {
  // 1) Normal flush: quitAndInstall must NOT run before flush resolves.
  {
    const d = deferred();
    const app = makeMainVmApp({
      fakeTimers: true,
      executeJavaScript: (code) => (code.includes('ShopSys') ? d.promise : Promise.resolve(true)),
    });
    await app.flush();
    try {
      app.ipcAutoUpdater.emit('update-available', { version: '1.8.0' });
      app.ipcAutoUpdater.emit('update-downloaded', { version: '1.8.0' });
      const trusted = { sender: app.state.windows[0].webContents };
      const pending = app.handlers['naiwa:update:quit-and-install'](trusted);
      assert.ok(pending && typeof pending.then === 'function', 'returns a Promise');
      assert.equal(app.ipcAutoUpdater.calls.quitAndInstall.length, 0, 'must not call quitAndInstall before flush completes');
      d.resolve(true);
      const res = await pending;
      assert.equal(res.started, true);
      assert.deepEqual(app.ipcAutoUpdater.calls.quitAndInstall, [[false, true]]);
    } finally {
      app.ipcAutoUpdater.removeAllListeners();
      cleanupMainTmpDirs();
    }
  }

  // 2) Hanging flush: 1.5s timeout race still triggers quitAndInstall.
  {
    const app = makeMainVmApp({
      fakeTimers: true,
      executeJavaScript: (code) => (code.includes('ShopSys') ? new Promise(() => {}) : Promise.resolve(true)),
    });
    await app.flush();
    try {
      app.ipcAutoUpdater.emit('update-available', { version: '1.8.0' });
      app.ipcAutoUpdater.emit('update-downloaded', { version: '1.8.0' });
      const trusted = { sender: app.state.windows[0].webContents };
      const pending = app.handlers['naiwa:update:quit-and-install'](trusted);
      await app.flush();
      assert.equal(app.ipcAutoUpdater.calls.quitAndInstall.length, 0);
      assert.ok(app.fireTimers((t) => t.ms === 1500) >= 1, '1.5s race timer scheduled');
      const res = await pending;
      assert.equal(res.started, true);
      assert.equal(app.ipcAutoUpdater.calls.quitAndInstall.length, 1);
    } finally {
      app.ipcAutoUpdater.removeAllListeners();
      cleanupMainTmpDirs();
    }
  }
});

test('before-quit prevents first quit, awaits flush (max 1.5s), then re-quits without preventDefault loop', async () => {
  const d = deferred();
  const app = makeMainVmApp({
    fakeTimers: true,
    executeJavaScript: (code) => (code.includes('ShopSys') ? d.promise : Promise.resolve(true)),
  });
  await app.flush();
  try {
    const beforeQuit = app.appEvents.get('before-quit');
    const ev1 = { prevented: false, preventDefault() { this.prevented = true; } };
    beforeQuit(ev1);
    assert.equal(ev1.prevented, true, 'first before-quit is prevented to allow async save flush');
    assert.equal(app.state.quitCalled, 0, 'does not quit before flush completes');

    const evDuring = { prevented: false, preventDefault() { this.prevented = true; } };
    beforeQuit(evDuring);
    assert.equal(evDuring.prevented, true, 'concurrent before-quit while flushing is also blocked');
    assert.equal(app.state.quitCalled, 0);

    d.resolve(true);
    await app.flush();
    assert.equal(app.state.quitCalled, 1, 'calls app.quit() again once flush finished');

    const evPassThrough = { prevented: false, preventDefault() { this.prevented = true; } };
    beforeQuit(evPassThrough);
    await app.flush();
    assert.equal(evPassThrough.prevented, false, 'subsequent before-quit is not prevented (no infinite loop)');
    assert.equal(app.state.quitCalled, 1, 'pass-through before-quit does not call app.quit() again');
  } finally {
    app.ipcAutoUpdater.removeAllListeners();
    cleanupMainTmpDirs();
  }

  // Timeout branch also releases quit within 1.5s.
  const hangApp = makeMainVmApp({
    fakeTimers: true,
    executeJavaScript: (code) => (code.includes('ShopSys') ? new Promise(() => {}) : Promise.resolve(true)),
  });
  await hangApp.flush();
  try {
    const beforeQuit = hangApp.appEvents.get('before-quit');
    const ev = { prevented: false, preventDefault() { this.prevented = true; } };
    beforeQuit(ev);
    assert.equal(ev.prevented, true);
    assert.equal(hangApp.state.quitCalled, 0);
    hangApp.fireTimers((t) => t.ms === 1500);
    await hangApp.flush();
    assert.equal(hangApp.state.quitCalled, 1, 'hanging flush still quits after 1.5s timeout');
  } finally {
    hangApp.ipcAutoUpdater.removeAllListeners();
    cleanupMainTmpDirs();
  }
});

test('main sets autoUpdater.forceDevUpdateConfig=true when NAIWA_FORCE_UPDATE=1', async () => {
  const forced = makeMainVmApp({ env: { NAIWA_FORCE_UPDATE: '1' } });
  await forced.flush();
  try {
    assert.equal(forced.ipcAutoUpdater.forceDevUpdateConfig, true);
  } finally {
    forced.ipcAutoUpdater.removeAllListeners();
    cleanupMainTmpDirs();
  }
  const normal = makeMainVmApp();
  await normal.flush();
  try {
    assert.ok(!normal.ipcAutoUpdater.forceDevUpdateConfig, 'not set by default');
  } finally {
    normal.ipcAutoUpdater.removeAllListeners();
    cleanupMainTmpDirs();
  }
});

function fakeDomWindowForSmoke({ bridgeState, hasBridge = true, hudHidden = false, threeDefined = true, overlayOpen = false }) {
  const hudEl = {
    id: 'hud',
    classList: { contains: (cls) => (cls === 'hidden' ? hudHidden : false) },
  };
  const btnEl = { id: 'btn-start', disabled: false, click() {} };
  const windowObj = {
    addEventListener() {},
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
  };
  if (threeDefined) windowObj.THREE = { REVISION: '128' };
  if (hasBridge) windowObj.NaiwaGameBridge = { getState: () => bridgeState };
  const documentObj = {
    addEventListener() {},
    dispatchEvent() { return true; },
    getElementById: (id) => (id === 'hud' ? hudEl : id === 'btn-start' ? btnEl : null),
    querySelector: (sel) => (sel.includes('.overlay') ? (overlayOpen ? { id: 'menu' } : null) : null),
    querySelectorAll: () => [],
  };
  return {
    window: windowObj,
    THREE: windowObj.THREE,
    NaiwaGameBridge: windowObj.NaiwaGameBridge,
    document: documentObj,
  };
}

test('smoke ready poll checks only #btn-start enabled; query evaluates state/hudVisible/hasThree with DOM fallback', async () => {
  const smokeDir = path.join(projectRoot, '.tmp', `t5-smoke-poll-${process.pid}-${Date.now()}`);
  fs.mkdirSync(smokeDir, { recursive: true });
  const smokeJson = path.join(smokeDir, 'out.json');
  // Park run() on never-resolving first executeJavaScript so we can capture both scripts via direct run.
  const captured = [];
  const app = makeMainVmApp({
    fakeTimers: true,
    env: { NAIWA_SMOKE_OUT: smokeJson },
    executeJavaScript: (code) => {
      captured.push(code);
      return Promise.resolve({ ready: true, drained: [] });
    },
  });
  await app.flush();
  try {
    // Allow run() to reach click + querySnapshot.
    app.fireTimers(() => false);
    await app.flush();

    const readyScript = app.state.executedScripts.find((s) => s.includes('btn-start') && s.includes('disabled') && !s.includes('click()'));
    assert.ok(readyScript, 'ready-poll script captured');

    // Ready poll passes when #btn-start enabled even without window.NaiwaGameBridge.
    const ctxEnabled = fakeDomWindowForSmoke({ hasBridge: false, bridgeState: null });
    const rEnabled = vm.runInNewContext(readyScript, ctxEnabled);
    assert.equal(rEnabled.ready, true, 'ready poll must NOT require window.NaiwaGameBridge');

    const ctxDisabled = fakeDomWindowForSmoke({ hasBridge: false, bridgeState: null });
    ctxDisabled.document.getElementById('btn-start').disabled = true;
    assert.equal(vm.runInNewContext(readyScript, ctxDisabled).ready, false, 'disabled button not ready');

    // Query script evaluates state + hudVisible + hasThree.
    const queryScript = app.state.executedScripts.find((s) => s.includes("getElementById('hud')") || s.includes('getElementById("hud")'));
    assert.ok(queryScript, 'querySnapshot script contains hud lookup');

    const qGood = vm.runInNewContext(queryScript, fakeDomWindowForSmoke({ bridgeState: 'play', hudHidden: false, threeDefined: true }));
    assert.equal(qGood.state, 'play');
    assert.equal(qGood.hudVisible, true);
    assert.equal(qGood.hasThree, true);

    const qNoThree = vm.runInNewContext(queryScript, fakeDomWindowForSmoke({ bridgeState: 'play', hudHidden: false, threeDefined: false }));
    assert.equal(qNoThree.hasThree, false, 'typeof THREE check reflected in hasThree');

    const qHudHidden = vm.runInNewContext(queryScript, fakeDomWindowForSmoke({ bridgeState: 'play', hudHidden: true, threeDefined: true }));
    assert.equal(qHudHidden.hudVisible, false, 'hud.hidden class -> hudVisible false');

    const qDomFallback = vm.runInNewContext(queryScript, fakeDomWindowForSmoke({ hasBridge: false, hudHidden: false, threeDefined: true, overlayOpen: false }));
    assert.equal(qDomFallback.state, 'play', 'DOM fallback (#hud visible & no visible .overlay) yields play when bridge missing');

    const qDomMenu = vm.runInNewContext(queryScript, fakeDomWindowForSmoke({ hasBridge: false, hudHidden: true, threeDefined: true, overlayOpen: true }));
    assert.notEqual(qDomMenu.state, 'play', 'menu overlay visible + hud hidden is not play');
  } finally {
    app.ipcAutoUpdater.removeAllListeners();
    fs.rmSync(smokeDir, { recursive: true, force: true });
    cleanupMainTmpDirs();
  }
});

test('smoke end-to-end: ok requires state play + #hud visible + THREE, capturePage 5s timeout still reaches app.exit', async () => {
  async function runCase({ hudHidden = false, threeDefined = true, hangCapture = false }) {
    const smokeDir = path.join(projectRoot, '.tmp', `t5-smoke-e2e-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
    fs.mkdirSync(smokeDir, { recursive: true });
    const smokeJson = path.join(smokeDir, 'result.json');
    let queryResult = { state: 'play', hudVisible: !hudHidden, hasThree: threeDefined };
    const app = makeMainVmApp({
      fakeTimers: true,
      env: { NAIWA_SMOKE_OUT: smokeJson },
      executeJavaScript: (code) => {
        if (code.includes("getElementById('hud')") || code.includes('getElementById("hud")')) return Promise.resolve(queryResult);
        if (code.includes('__naiwaSmokeHooked')) return Promise.resolve({ ready: true, drained: [] });
        if (code.includes('__naiwaSmokeErrors')) return Promise.resolve([]);
        return Promise.resolve(true);
      },
      capturePage: hangCapture ? () => new Promise(() => {}) : () => ({ toPNG: () => Buffer.from('PNG-BYTES') }),
    });
    try {
      await app.flush();
      // Also step non-hard timers in case any 500ms/1000ms sleep occurred.
      for (let i = 0; i < 5 && app.state.exitCodes.length === 0; i += 1) {
        app.fireTimers((t) => t.ms !== 85000 && t.ms !== 5000);
        await app.flush();
      }
      if (hangCapture) {
        assert.equal(app.state.exitCodes.length, 0, 'before 5s capture timeout, finish still waiting on screenshot');
        app.fireTimers((t) => t.ms === 5000);
        await app.flush();
      } else if (app.state.exitCodes.length === 0) {
        app.fireTimers((t) => t.ms === 5000);
        await app.flush();
      }

      assert.ok(app.state.exitCodes.length >= 1, 'app.exit must be called');
      const exitCode = app.state.exitCodes[app.state.exitCodes.length - 1];
      const data = JSON.parse(fs.readFileSync(smokeJson, 'utf8'));
      const pngPath = smokeJson.replace(/\.json$/i, '') + '.png';
      assert.equal(typeof data.state, 'string', 'JSON state remains a string value');
      if (!hangCapture && hudHidden === false && threeDefined === true) {
        assert.equal(data.ok, true, `expected ok:true, got ${JSON.stringify(data)}`);
        assert.equal(exitCode, 0);
        assert.ok(fs.existsSync(pngPath) && fs.statSync(pngPath).size > 0, 'screenshot written');
      } else if (hangCapture) {
        assert.equal(exitCode, 0, 'screenshot timeout is non-fatal when game reached play cleanly');
        assert.equal(data.ok, true);
      } else {
        assert.equal(data.ok, false, `expected ok:false for hudHidden=${hudHidden} threeDefined=${threeDefined}`);
        assert.equal(exitCode, 1);
      }
      assert.ok(app.state.serverCloseCount >= 1, 'server closed before exit');
    } finally {
      app.ipcAutoUpdater.removeAllListeners();
      fs.rmSync(smokeDir, { recursive: true, force: true });
      cleanupMainTmpDirs();
    }
  }

  await runCase({});
  await runCase({ hudHidden: true });
  await runCase({ threeDefined: false });
  await runCase({ hangCapture: true });
});
