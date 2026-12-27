import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const rootDir = path.resolve(import.meta.dirname, '..');
const {
  MIGRATION_MARKER_KEY,
  discoverHistoricalPorts,
  mergeLocalStorageSnapshots,
  buildReadScript,
  buildWriteMergedScript,
} = require('../desktop/storage-migration.cjs');
const { startStaticServer } = require('../desktop/http-server.cjs');

function createFakeLocalStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  const state = { failWrites: false, writes: 0 };
  return {
    state,
    map,
    getItem(k) { return map.has(String(k)) ? map.get(String(k)) : null; },
    setItem(k, v) {
      if (state.failWrites) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      state.writes += 1;
      map.set(String(k), String(v));
    },
    removeItem(k) { map.delete(String(k)); },
    clear() { map.clear(); },
    get length() { return map.size; },
    key(i) { return Array.from(map.keys())[i] ?? null; },
  };
}

function loadModuleInVm(relFile, localStorage) {
  const code = fs.readFileSync(path.join(rootDir, relFile), 'utf8');
  const timers = new Map();
  let nextTimerId = 1;
  const winListeners = {};
  const sandbox = {
    console,
    localStorage,
    module: { exports: {} },
    exports: {},
    performance: { now: () => Date.now() },
    Date,
    Math,
    JSON,
    Object,
    Array,
    Number,
    String,
    Boolean,
    Error,
    Set,
    Map,
    Promise,
    setTimeout: (fn, ms) => { const id = nextTimerId++; timers.set(id, { fn, ms }); return id; },
    clearTimeout: (id) => { timers.delete(id); },
    requestIdleCallback: (fn) => { const id = nextTimerId++; timers.set(id, { fn, ms: 0 }); return id; },
    cancelIdleCallback: (id) => { timers.delete(id); },
    navigator: {},
    window: {
      addEventListener(type, fn) { (winListeners[type] || (winListeners[type] = [])).push(fn); },
      removeEventListener() {},
      dispatchEvent() {},
    },
  };
  sandbox.window.localStorage = localStorage;
  vm.runInNewContext(code, sandbox, { filename: relFile });
  const api = sandbox.module.exports;
  return {
    api,
    sandbox,
    winListeners,
    runTimers(maxRounds = 20) {
      let rounds = 0;
      while (timers.size && rounds < maxRounds) {
        rounds += 1;
        const batch = Array.from(timers.entries());
        timers.clear();
        for (const [, t] of batch) t.fn();
      }
    },
  };
}

test('storage-migration: discoverHistoricalPorts scans leveldb logs, excludes current port and ranks by frequency', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'naiwa-mig-test-'));
  try {
    const ldbDir = path.join(tmp, 'Local Storage', 'leveldb');
    fs.mkdirSync(ldbDir, { recursive: true });
    fs.writeFileSync(path.join(ldbDir, '000001.log'), Buffer.from('xx_http://127.0.0.1:51823/_naiwa-shop-v1_yy_127.0.0.1:51823_zz_127.0.0.1:37911_127.0.0.1:51000_127.0.0.1:80_127.0.0.1:99999', 'latin1'));
    fs.writeFileSync(path.join(ldbDir, '000002.ldb'), Buffer.from('aa127.0.0.1:51000bb127.0.0.1:51000cc127.0.0.1:37911', 'latin1'));
    fs.writeFileSync(path.join(ldbDir, 'notes.txt'), 'http://127.0.0.1:59999', 'utf8');
    const ports = discoverHistoricalPorts(tmp, 37911);
    assert.deepEqual(ports, [51000, 51823], 'excludes current port (37911), invalid ports (80/99999) and non-leveldb files, sorted by hit count');
    assert.deepEqual(discoverHistoricalPorts(path.join(tmp, 'nonexistent'), 37911), []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('storage-migration: mergeLocalStorageSnapshots fills gaps without overwriting and filters unsafe keys', () => {
  const merged = mergeLocalStorageSnapshots([
    { port: 51823, data: { 'naiwa-shop-v1': '{"bottles":10}', 'naiwa-best': '2000', 'other-app': 'x', 'naiwa-origin-migration-port': '51823', 'naiwa-backup-1': 'b', 'naiwa-import-undo': 'u', 'naiwa-bad': 123 } },
    { port: 51000, data: { 'naiwa-shop-v1': '{"bottles":999}', 'naiwa-director-daily-v1': '{"date":"x"}' } },
    null,
  ]);
  assert.deepEqual(merged, {
    'naiwa-shop-v1': '{"bottles":10}',
    'naiwa-best': '2000',
    'naiwa-director-daily-v1': '{"date":"x"}',
  });

  const ls = createFakeLocalStorage({ 'naiwa-shop-v1': '{"bottles":777}' });
  const script = buildWriteMergedScript({ 'naiwa-shop-v1': '{"bottles":10}', 'naiwa-best': '1234' }, 37911);
  const written = vm.runInNewContext(script, { localStorage: ls });
  assert.equal(written, 1, 'only missing key is written');
  assert.equal(ls.getItem('naiwa-shop-v1'), '{"bottles":777}', 'existing current-origin value never overwritten');
  assert.equal(ls.getItem('naiwa-best'), '1234');
  assert.equal(ls.getItem(MIGRATION_MARKER_KEY), '37911', 'migration marker recorded');

  const readBack = vm.runInNewContext(buildReadScript(), { localStorage: ls });
  assert.equal(readBack['naiwa-best'], '1234');
  assert.equal(readBack['other'], undefined);
});

test('desktop http-server: binds fixed preferred port and rejects EADDRINUSE on conflict', async () => {
  const probe = await startStaticServer({ rootDir });
  const freePort = probe.port;
  await probe.close();

  const s1 = await startStaticServer({ rootDir, port: freePort });
  assert.equal(s1.port, freePort);
  assert.equal(s1.origin, `http://127.0.0.1:${freePort}`);
  await assert.rejects(startStaticServer({ rootDir, port: freePort }), (err) => err && err.code === 'EADDRINUSE');
  await s1.close();
});

test('shop save: write failure keeps dirty flag and retries persist later (no silent purchase loss)', () => {
  const ls = createFakeLocalStorage();
  const { api } = loadModuleInVm('shop.js', ls);
  const initialSaved = JSON.parse(ls.getItem('naiwa-shop-v1') || '{"bottles":0}').bottles;
  api.addBottles(120, { fromRun: false });

  // 存储配额满：模拟延迟落盘定时器与 pagehide flush 全部失败
  ls.state.failWrites = true;
  api.addBottles(30, { fromRun: false });
  api.flushSave();
  assert.equal(JSON.parse(ls.getItem('naiwa-shop-v1')).bottles, initialSaved, 'storage full: in-memory additions not persisted to disk yet');
  assert.equal(api.getBottles(), initialSaved + 150, 'in-memory wallet updated');

  // 存储恢复后，即便只触发一次 flushSave（旧逻辑 dirty 已被清掉会永久漏写），数据也必须落盘
  ls.state.failWrites = false;
  api.flushSave();
  const saved = JSON.parse(ls.getItem('naiwa-shop-v1'));
  assert.equal(saved.bottles, initialSaved + 150, 'dirty preserved across failed write so recovery flushes wallet to disk');
});

test('shop save: prepareForExternalReplace prevents stale in-memory overwrite after external import', () => {
  const ls = createFakeLocalStorage();
  const { api, runTimers } = loadModuleInVm('shop.js', ls);
  api.addBottles(50, { fromRun: false });
  runTimers();
  assert.equal(JSON.parse(ls.getItem('naiwa-shop-v1')).bottles, 50);

  // 模拟导入流程：先抑制本地写盘，再由导入器写入新档
  api.prepareForExternalReplace();
  const imported = Object.assign({}, JSON.parse(ls.getItem('naiwa-shop-v1')), { bottles: 8888 });
  ls.setItem('naiwa-shop-v1', JSON.stringify(imported));

  // 导入重载前任何异步定时器、pagehide flush 或残留回调都不得覆盖新档
  api.flushSave();
  runTimers();
  assert.equal(JSON.parse(ls.getItem('naiwa-shop-v1')).bottles, 8888, 'stale memory never overwrites imported save');

  // 若导入失败回滚后需留在原页继续玩，解除抑制后恢复保存（以当前内存权威状态写回）
  api.setSaveSuppressed(false);
  api.addBottles(12, { fromRun: false });
  api.flushSave();
  assert.equal(JSON.parse(ls.getItem('naiwa-shop-v1')).bottles, 62, 'saving resumes cleanly after un-suppress');
});

test('achievements save: write failure keeps dirty and external replace is never clobbered', () => {
  const ls = createFakeLocalStorage();
  const { api, runTimers } = loadModuleInVm('achievements.js', ls);
  api.record('runStart', { distance: 0 });
  api.record('elbow', { type: 'parcel', isTruck: false });

  ls.state.failWrites = true;
  runTimers();
  api.flushSave();
  const key = 'naiwa-achievements-v2';
  assert.equal(ls.getItem(key), null);

  ls.state.failWrites = false;
  api.flushSave();
  const persisted = JSON.parse(ls.getItem(key));
  assert.ok(persisted && persisted.stats && Object.values(persisted.stats).some(v => Number(v) > 0), 'achievement stats persisted after storage recovers');

  api.prepareForExternalReplace();
  const external = JSON.stringify({ version: 2, unlocked: {}, stats: { totalRuns: 4242 } });
  ls.setItem(key, external);
  api.record('elbow', { type: 'parcel', isTruck: false });
  runTimers();
  api.flushSave();
  assert.equal(ls.getItem(key), external, 'achievements module never overwrites externally imported save');
});
