import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const SaveSys = require('../save-system.js');
const { createSaveSystem, fnv1aHex, stableStringify } = SaveSys;

class MapStorage {
  constructor(initial = {}, failWhen = null) {
    this.map = new Map(Object.entries(initial));
    this.failWhen = failWhen;
  }

  get length() {
    return this.map.size;
  }

  key(i) {
    const keys = Array.from(this.map.keys());
    return i >= 0 && i < keys.length ? keys[i] : null;
  }

  getItem(k) {
    k = String(k);
    return this.map.has(k) ? this.map.get(k) : null;
  }

  setItem(k, v) {
    k = String(k);
    v = String(v);
    if (this.failWhen && this.failWhen(k, v)) {
      const err = new Error('QuotaExceededError');
      err.name = 'QuotaExceededError';
      throw err;
    }
    this.map.set(k, v);
  }

  removeItem(k) {
    this.map.delete(String(k));
  }
}

function snapshot(storage) {
  const out = {};
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    out[k] = storage.getItem(k);
  }
  return out;
}

function assertChineseReason(res) {
  assert.equal(res.ok, false);
  assert.equal(typeof res.reason, 'string');
  assert.match(res.reason, /[一-龥]/);
}

function makeRawCodeFromJsonText(jsonText, fnvOverride) {
  const b64url = Buffer.from(jsonText, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  const checksum = fnvOverride || fnv1aHex(jsonText);
  return `NW2.${b64url}.${checksum}`;
}

function makeRawCode(env, rawEntriesJson) {
  const entriesObj = rawEntriesJson !== undefined ? JSON.parse(rawEntriesJson) : env.entries;
  const clean = {
    format: env.format,
    schema: env.schema,
    appVersion: env.appVersion,
    createdAt: env.createdAt,
    entries: entriesObj
  };
  const b64url = Buffer.from(JSON.stringify(clean), 'utf8').toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  const checksum = fnv1aHex(stableStringify(clean));
  return `NW2.${b64url}.${checksum}`;
}

const KNOWN_JSON_KEYS = [
  'naiwa-shop-v1',
  'naiwa-achievements-v2',
  'naiwa-settings-v1',
  'naiwa-daily-v1',
  'naiwa-best-by-mode-v1',
  'naiwa-ghost-director-v1',
  'naiwa-ghost-classic-v1',
  'naiwa-last-manifest'
];

test('exports singleton API + factories and implements FNV-1a / stableStringify', () => {
  const methods = [
    'bootstrapHealth', 'exportEnvelope', 'encodeEnvelope', 'decodeAndValidate',
    'exportCode', 'validateImportText', 'importText', 'undoLastImport',
    'canUndoImport', 'createBackupNow', 'consumeNotice'
  ];
  for (const m of methods) {
    assert.equal(typeof SaveSys[m], 'function', `singleton method ${m}`);
  }
  assert.equal(typeof createSaveSystem, 'function');
  assert.equal(typeof fnv1aHex, 'function');
  assert.equal(typeof stableStringify, 'function');
  assert.equal(globalThis.NaiwaSaveSys, undefined, 'Node require must not set browser global');

  // Standard FNV-1a 32-bit test vectors (independent known constants)
  assert.equal(fnv1aHex(''), '811c9dc5');
  assert.equal(fnv1aHex('a'), 'e40c292c');
  assert.equal(fnv1aHex('foobar'), 'bf9cf968');
  assert.equal(fnv1aHex('hello'), '4f9f2cab');
  assert.match(fnv1aHex('奶瓶🍼'), /^[0-9a-f]{8}$/);

  const input = { b: 1, a: { d: 2, c: [3, { f: 1, e: '中文' }] } };
  const frozenCopy = JSON.parse(JSON.stringify(input));
  assert.equal(stableStringify(input), '{"a":{"c":[3,{"e":"中文","f":1}],"d":2},"b":1}');
  assert.deepEqual(input, frozenCopy, 'stableStringify must not mutate input');

  const s1 = new MapStorage({ 'naiwa-best-distance': '111' });
  const s2 = new MapStorage({ 'naiwa-best-distance': '222' });
  const sys1 = createSaveSystem(s1);
  const sys2 = createSaveSystem(s2);
  assert.equal(sys1.importText(sys2.exportCode()).ok, true);
  assert.equal(s1.getItem('naiwa-best-distance'), '222');
});

test('browser IIFE branch exposes window.NaiwaSaveSys and auto-runs bootstrapHealth in try/catch', () => {
  const code = fs.readFileSync(new URL('../save-system.js', import.meta.url), 'utf8');
  const backing = new Map([['naiwa-shop-v1', '{corrupt']]);
  const fakeLS = {
    get length() { return backing.size; },
    key(i) { return Array.from(backing.keys())[i] ?? null; },
    getItem(k) { return backing.has(k) ? backing.get(k) : null; },
    setItem(k, v) { backing.set(String(k), String(v)); },
    removeItem(k) { backing.delete(String(k)); }
  };
  const windowObj = { localStorage: fakeLS };
  const sandbox = { window: windowObj, localStorage: fakeLS, TextEncoder, TextDecoder, Uint8Array, JSON, Math, Object, Array, Number, String, Date };
  vm.runInNewContext(code, sandbox);
  assert.ok(windowObj.NaiwaSaveSys, 'window.NaiwaSaveSys mounted');
  assert.equal(typeof windowObj.NaiwaSaveSys.createSaveSystem, 'function');
  // Auto bootstrapHealth quarantined the corrupt key before game scripts read it
  assert.equal(windowObj.NaiwaSaveSys.consumeNotice(), '部分异常缓存已隔离，游戏已正常恢复启动');
  assert.equal(fakeLS.getItem('naiwa-shop-v1'), null);
  assert.deepEqual(JSON.parse(fakeLS.getItem('naiwa-quarantine')), { 'naiwa-shop-v1': '{corrupt' });

  // Throwing localStorage methods on bootstrap must never break script load
  const throwingLS = {
    get length() { throw new Error('denied'); },
    key() { throw new Error('denied'); },
    getItem() { throw new Error('denied'); },
    setItem() { throw new Error('denied'); },
    removeItem() { throw new Error('denied'); }
  };
  const win2 = { localStorage: throwingLS };
  assert.doesNotThrow(() => {
    vm.runInNewContext(code, { window: win2, localStorage: throwingLS, TextEncoder, TextDecoder });
  });
  assert.ok(win2.NaiwaSaveSys);
});

function makeByteQuotaLS(initial = {}, quotaBytes = Infinity) {
  const m = new Map(Object.entries(initial));
  const sizeOf = () => {
    let total = 0;
    for (const [k, v] of m) total += k.length + v.length;
    return total;
  };
  return {
    get length() { return m.size; },
    key(i) { const ks = Array.from(m.keys()); return i >= 0 && i < ks.length ? ks[i] : null; },
    getItem(k) { k = String(k); return m.has(k) ? m.get(k) : null; },
    setItem(k, v) {
      k = String(k); v = String(v);
      const next = new Map(m);
      next.set(k, v);
      let total = 0;
      for (const [nk, nv] of next) total += nk.length + nv.length;
      if (total > quotaBytes) {
        const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e;
      }
      m.set(k, v);
    },
    removeItem(k) { m.delete(String(k)); },
    _dump() { const o = {}; for (const [k, v] of m) o[k] = v; return o; }
  };
}

test('review Critical: browser default singleton propagates QuotaExceededError on import (no fake mem success / data loss)', () => {
  const code = fs.readFileSync(new URL('../save-system.js', import.meta.url), 'utf8');
  const initial = {
    'naiwa-best-distance': '123',
    'naiwa-shop-v1': '{"bottles":7}',
    'naiwa-old-managed': 'old-managed-value',
    'naiwa-backup-latest': 'KEEP_LATEST',
    'other-key': 'keep'
  };

  // 1. Every setItem on localStorage throws QuotaExceededError while getItem/removeItem work normally
  const lsAlwaysFull = makeByteQuotaLS(initial, 0);
  const win1 = { localStorage: lsAlwaysFull };
  // Deliberately omit bare `localStorage` global in sandbox (browser btoa/atob provided like real browsers)
  vm.runInNewContext(code, { window: win1, TextEncoder, TextDecoder, btoa, atob });
  const singleton1 = win1.NaiwaSaveSys;
  assert.ok(singleton1);
  const validCode = singleton1.encodeEnvelope({
    format: 'naiwa-save', schema: 2, appVersion: '1.7.0', createdAt: 1,
    entries: { 'naiwa-best-distance': '999', 'naiwa-new-only': 'x' }
  });
  const before1 = lsAlwaysFull._dump();
  const res1 = singleton1.importText(validCode);
  assert.equal(res1.ok, false, 'must NOT report ok:true when real localStorage setItem throws');
  assert.deepEqual(lsAlwaysFull._dump(), before1, 'real localStorage keys/values must be 100% unchanged');
  assert.equal(lsAlwaysFull.getItem('naiwa-shop-v1'), '{"bottles":7}');
  assert.equal(lsAlwaysFull.getItem('naiwa-old-managed'), 'old-managed-value');

  // 2. Byte-quota exhaustion partway through main writes: first few writes succeed, Nth throws; singleton rolls back completely
  const initialBytes = (() => { let s = 0; for (const [k, v] of Object.entries(initial)) s += k.length + v.length; return s; })();
  const validCode2 = singleton1.encodeEnvelope({
    format: 'naiwa-save', schema: 2, appVersion: '1.7.0', createdAt: 2,
    entries: {
      'naiwa-best-distance': '888',
      'naiwa-shop-v1': '{"bottles":99}',
      'naiwa-chunk-1': 'a'.repeat(120),
      'naiwa-chunk-2': 'b'.repeat(120),
      'naiwa-chunk-3': 'c'.repeat(1200) // big chunk exceeds remaining quota
    }
  });
  // Set quota to allow undo + backup-prev snapshot writes plus a few imported keys, then exhaust
  const probeSys = createSaveSystem(new MapStorage(initial), { now: () => 2, getAppVersion: () => '1.7.0' });
  const preCodeLen = probeSys.exportCode().length;
  const quotaAfterSnapshots = initialBytes + preCodeLen * 3 + 450;
  const quotaLimitedLS = makeByteQuotaLS(initial, quotaAfterSnapshots);
  const win2 = { localStorage: quotaLimitedLS };
  vm.runInNewContext(code, { window: win2, TextEncoder, TextDecoder, btoa, atob });
  const singleton2 = win2.NaiwaSaveSys;
  const before2 = quotaLimitedLS._dump();
  const res2 = singleton2.importText(validCode2);
  assert.equal(res2.ok, false, 'Nth write quota failure must fail import');
  assert.equal(res2.reason, '写入失败已回滚');
  assert.deepEqual(quotaLimitedLS._dump(), before2, 'default singleton completely rolls back real localStorage after partial writes');

  // 3. removeItem error on cleanup also propagates and rolls back (fail once so rollback removal succeeds)
  let removeFailed = false;
  const baseLS = makeByteQuotaLS(initial);
  const origRemove = baseLS.removeItem.bind(baseLS);
  baseLS.removeItem = (k) => {
    if (!removeFailed && k === 'naiwa-old-managed') {
      removeFailed = true;
      throw new Error('removeItem denied');
    }
    return origRemove(k);
  };
  const win3 = { localStorage: baseLS };
  vm.runInNewContext(code, { window: win3, TextEncoder, TextDecoder, btoa, atob });
  const before3 = baseLS._dump();
  const res3 = win3.NaiwaSaveSys.importText(validCode2);
  assert.equal(removeFailed, true, 'cleanup attempted to remove extra managed key');
  assert.equal(res3.ok, false, 'removeItem failure must not silently return ok:true');
  assert.deepEqual(baseLS._dump(), before3, 'rolled back after removeItem failure');
});

test('review Critical/Important: SecurityError getter on localStorage -> load safe, NaiwaSaveSys usable on consistent memory adapter', () => {
  const code = fs.readFileSync(new URL('../save-system.js', import.meta.url), 'utf8');
  const winObj = {};
  const secErr = () => { const e = new Error('SecurityError'); e.name = 'SecurityError'; throw e; };
  Object.defineProperty(winObj, 'localStorage', { configurable: true, get: secErr });
  const sandbox = { window: winObj, TextEncoder, TextDecoder };
  // Even bare global `localStorage` is an accessor throwing SecurityError
  Object.defineProperty(sandbox, 'localStorage', { configurable: true, get: secErr });

  assert.doesNotThrow(() => vm.runInNewContext(code, sandbox), 'script load must not throw uncaught SecurityError');
  const sys = winObj.NaiwaSaveSys;
  assert.ok(sys, 'NaiwaSaveSys still mounted');
  const entries = { 'naiwa-best-distance': '42', 'naiwa-shop-v1': '{"bottles":6}' };
  const validCode = sys.encodeEnvelope({ format: 'naiwa-save', schema: 2, appVersion: '1.7.0', createdAt: 5, entries });
  const toHost = (v) => JSON.parse(JSON.stringify(v));
  assert.equal(sys.importText(validCode).ok, true, 'memory fallback accepts writes consistently');
  assert.deepEqual(toHost(sys.exportEnvelope().entries), entries, 'memory fallback reads back what was written');
  // No btoa/atob/Buffer in this sandbox -> also verifies pure-JS base64 alphabet fallback end-to-end
  const exportedHere = sys.exportCode();
  assert.equal(sys.decodeAndValidate(exportedHere).ok, true);
  assert.deepEqual(toHost(sys.decodeAndValidate(exportedHere).envelope.entries), entries);
  assert.equal(sys.createBackupNow(), true);
});

test('group 1: Chinese/emoji/nested JSON round-trip lossless and tamper leaves storage untouched', () => {
  const shopStr = JSON.stringify({ bottles: 128, owned: ['奶瓶帽🍼', '霓虹滑板🛹'], nested: { name: '奶娃快跑🚀', quote: '"引号"\\换行\n' } });
  const init = {
    'naiwa-shop-v1': shopStr,
    'naiwa-best-distance': '2026',
    'naiwa-custom-emoji': '✨🎮🏆中文éàü€𝄞',
    'naiwa-achievements-v2': JSON.stringify({ unlocked: ['初出茅庐', '奶瓶大亨🏆'] })
  };
  const excluded = {
    'naiwa-backup-latest': 'NW2.old-backup',
    'naiwa-import-undo': 'NW2.old-undo',
    'naiwa-quarantine': '{"x":"1"}'
  };
  const storage = new MapStorage({ ...init, ...excluded, 'other-app-key': 'keep' });
  let flushed = 0;
  const sys = createSaveSystem(storage, {
    flush: () => { flushed++; },
    getAppVersion: () => '1.7.0',
    now: () => 1766716800000
  });

  const env = sys.exportEnvelope();
  assert.ok(flushed >= 1, 'exportEnvelope calls hooks.flush');
  assert.equal(env.format, 'naiwa-save');
  assert.equal(env.schema, 2);
  assert.equal(env.appVersion, '1.7.0');
  assert.equal(env.createdAt, 1766716800000);
  assert.deepEqual(env.entries, init);

  const code = sys.exportCode();
  assert.equal(typeof code, 'string');
  const parts = code.split('.');
  assert.equal(parts.length, 3);
  assert.equal(parts[0], 'NW2');
  assert.match(parts[1], /^[A-Za-z0-9_-]+$/);
  assert.match(parts[2], /^[0-9a-f]{8}$/);

  const beforeDecode = snapshot(storage);
  const dec = sys.decodeAndValidate(code);
  assert.deepEqual(snapshot(storage), beforeDecode, 'decodeAndValidate must be pure');
  assert.equal(dec.ok, true);
  assert.deepEqual(dec.envelope, {
    format: 'naiwa-save',
    schema: 2,
    appVersion: '1.7.0',
    createdAt: 1766716800000,
    entries: init
  });
  assert.equal(Object.getPrototypeOf(dec.envelope), Object.prototype);
  assert.equal(Object.getPrototypeOf(dec.envelope.entries), Object.prototype);

  // Cross-instance round-trip into a completely fresh storage
  const target = new MapStorage();
  const sys2 = createSaveSystem(target);
  const valRes = sys2.validateImportText(code);
  assert.equal(valRes.ok, true);
  assert.equal(valRes.summary.bottles, 128);
  assert.equal(valRes.summary.best, 2026);
  assert.deepEqual(sys2.importText(code), { ok: true });
  for (const [k, v] of Object.entries(init)) {
    assert.equal(target.getItem(k), v, `lossless value for ${k}`);
  }

  // Tamper cases: never throw, ok:false, Chinese reason, zero storage mutation
  const mid = parts[1];
  const flipChar = (ch) => (ch === 'A' ? 'B' : 'A');
  const tamperedPayload = parts[1].slice(0, 10) + flipChar(mid[10]) + parts[1].slice(11);
  const tamperedChecksum = `${parts[2].slice(0, 7)}${parts[2][7] === '0' ? '1' : '0'}`;
  const badCodes = [
    code.slice(0, -1) + (code.endsWith('A') ? 'B' : 'A'),
    `NW2.${tamperedPayload}.${parts[2]}`,
    `NW2.${parts[1]}.${tamperedChecksum}`,
    `NW1.${parts[1]}.${parts[2]}`,
    `javascript:alert(1)`,
    `nw2.${parts[1]}.${parts[2]}`,
    `NW2.${parts[1].slice(1)}.${parts[2]}`, // truncated payload
    `NW2.${parts[1]}=${'x'}`, // illegal chars / no dots
    `NW2.${parts[1]}.${parts[2].toUpperCase()}`, // uppercase checksum rejected
    `NW2.${parts[1]}.${parts[2].slice(0, 7)}`, // short checksum
    `NW2.${parts[1]}.${parts[2]}.extra`,
    `NW2..${parts[2]}`,
    `NW2.AB.${parts[2]}`, // non-canonical base64url trailing bits
    '',
    null,
    undefined,
    12345,
    {},
    []
  ];
  for (const bad of badCodes) {
    const storageSnap = snapshot(storage);
    const d = sys.decodeAndValidate(bad);
    assertChineseReason(d);
    const v = sys.validateImportText(bad);
    assertChineseReason(v);
    const imp = sys.importText(bad);
    assertChineseReason(imp);
    assert.deepEqual(snapshot(storage), storageSnap, `storage untouched for bad input ${String(bad).slice(0, 30)}`);
  }
});

test('group 2: envelope shape, key rules, size limits, key counts, known JSON values rejected', () => {
  const sys = createSaveSystem(new MapStorage());
  const base = {
    format: 'naiwa-save',
    schema: 2,
    appVersion: '1.7.0',
    createdAt: 1766716800000,
    entries: { 'naiwa-best-distance': '500' }
  };

  // Positive controls: 200 keys accepted, exactly 768KiB decoded bytes accepted
  const ok200 = {};
  for (let i = 0; i < 200; i++) ok200[`naiwa-k${i}`] = 'v';
  assert.equal(sys.decodeAndValidate(sys.encodeEnvelope({ ...base, entries: ok200 })).ok, true);

  const fixedEnv = (entries) => ({ format: 'naiwa-save', schema: 2, appVersion: '1.7.0', createdAt: 1, entries });
  // Solve pad length so UTF-8 byte length is exactly 768*1024
  const skeleton = JSON.stringify(fixedEnv({ 'naiwa-pad': '' }));
  const baseLen = Buffer.byteLength(skeleton, 'utf8');
  const targetBytes = 768 * 1024;
  const exactEntries = { 'naiwa-pad': 'x'.repeat(targetBytes - baseLen) };
  assert.equal(Buffer.byteLength(JSON.stringify(fixedEnv(exactEntries)), 'utf8'), targetBytes);
  assert.equal(sys.decodeAndValidate(makeRawCode(fixedEnv(exactEntries))).ok, true, 'exactly 768KiB accepted');
  const overEntries = { 'naiwa-pad': 'x'.repeat(targetBytes - baseLen + 1) };
  const rOver = sys.decodeAndValidate(makeRawCode(fixedEnv(overEntries)));
  assertChineseReason(rOver);
  assert.match(rOver.reason, /768/);

  // Code string length > 1_100_000 rejected without throwing
  const hugeStr = 'NW2.' + 'A'.repeat(1_100_001) + '.12345678';
  assertChineseReason(sys.decodeAndValidate(hugeStr));

  // >200 keys rejected
  const ok201 = {};
  for (let i = 0; i < 201; i++) ok201[`naiwa-k${i}`] = 'v';
  const r201 = sys.decodeAndValidate(sys.encodeEnvelope({ ...base, entries: ok201 }));
  assertChineseReason(r201);
  assert.match(r201.reason, /200/);

  // Bad envelope metadata fields
  const badMeta = [
    { ...base, format: 'naiwa-save-v1' },
    { ...base, schema: 1 },
    { ...base, schema: '2' },
    { ...base, appVersion: 10700 },
    { ...base, createdAt: '1766716800000' }
  ];
  for (const m of badMeta) {
    assertChineseReason(sys.decodeAndValidate(makeRawCode(m)));
  }
  // Non-object / array / null top-level JSON and non-finite createdAt via raw JSON
  for (const rawJson of ['null', '[]', '[1]', '123', '"abc"', '{"format":"naiwa-save","schema":2,"appVersion":"1.7.0","createdAt":NaN,"entries":{}}']) {
    assertChineseReason(sys.decodeAndValidate(makeRawCodeFromJsonText(rawJson)));
  }

  // Bad key names and forbidden substrings (crafted via raw JSON so __proto__ is an own key)
  const badKeys = [
    '__proto__',
    'naiwa-__proto__',
    'naiwa-constructor',
    'naiwa-prototype',
    'naiwa-my-prototype-key',
    'other-key',
    'naiwa-',
    'naiwa-has space',
    'naiwa-has.dot',
    'naiwa-' + 'a'.repeat(61),
    'naiwa-backup-latest',
    'naiwa-backup-prev',
    'naiwa-import-undo',
    'naiwa-quarantine'
  ];
  for (const k of badKeys) {
    const rawEntries = k === '__proto__' ? '{"__proto__":"x"}' : JSON.stringify({ [k]: 'x' });
    const code = makeRawCode(base, rawEntries);
    const r = sys.decodeAndValidate(code);
    assertChineseReason(r, `key should be rejected: ${k}`);
    assert.match(r.reason, /键名/, `rejected by key rule (not checksum) for ${k}: ${r.reason}`);
  }
  // Verify raw JSON own __proto__ really exists (guards test correctness)
  const protoObj = JSON.parse('{"__proto__":"x"}');
  assert.ok(Object.prototype.hasOwnProperty.call(protoObj, '__proto__'));

  // Boundary length: 60 chars after naiwa- is valid
  assert.equal(sys.decodeAndValidate(sys.encodeEnvelope({ ...base, entries: { ['naiwa-' + 'a'.repeat(60)]: 'ok' } })).ok, true);

  // Non-string entry values
  for (const badVal of [123, null, true, { a: 1 }, ['x']]) {
    const code = makeRawCode(base, JSON.stringify({ 'naiwa-best-distance': badVal }));
    assertChineseReason(sys.decodeAndValidate(code));
  }

  // Known JSON keys must parse to non-null non-array objects
  for (const kk of KNOWN_JSON_KEYS) {
    for (const badJsonVal of ['123', '"123"', '"str"', 'null', 'true', '[1,2]', '{broken', '']) {
      const code = makeRawCode({ ...base, entries: { [kk]: badJsonVal } });
      const r = sys.decodeAndValidate(code);
      assertChineseReason(r, `${kk}=${badJsonVal} must be rejected`);
      assert.match(r.reason, /核心数据|JSON/, `rejected by known-JSON rule for ${kk}=${badJsonVal}: ${r.reason}`);
    }
    // Positive: valid object JSON accepted
    assert.equal(sys.decodeAndValidate(sys.encodeEnvelope({ ...base, entries: { [kk]: '{"ok":true}' } })).ok, true);
  }

  // Checksum mismatch (even if JSON valid) rejected; extra fields ignored in canonical checksum
  const rawJsonExtra = JSON.stringify({ ...base, extraField: 'ignored', entries: base.entries });
  assertChineseReason(sys.decodeAndValidate(makeRawCodeFromJsonText(rawJsonExtra, '00000000')));

  // Excluded keys never exported and never nested into backups (no 套娃)
  const storage = new MapStorage({
    'naiwa-best-distance': '88',
    'naiwa-backup-latest': 'old-latest',
    'naiwa-backup-prev': 'old-prev',
    'naiwa-backup-extra': 'old-backup-other',
    'naiwa-import-undo': 'old-undo',
    'naiwa-quarantine': '{}',
    'naiwa-quarantine-1': '{"a":1}',
    'other-key': 'foreign'
  });
  const sysExp = createSaveSystem(storage);
  assert.deepEqual(sysExp.exportEnvelope().entries, { 'naiwa-best-distance': '88' });
  assert.deepEqual(sysExp.decodeAndValidate(sysExp.exportCode()).envelope.entries, { 'naiwa-best-distance': '88' });
});

test('group 3: import deletes extra managed keys, preserves backups/non-managed, undo restores exact snapshot', () => {
  const storage = new MapStorage({
    'naiwa-best-distance': '100',
    'naiwa-shop-v1': '{"bottles":5}',
    'naiwa-old-only': 'old-value',
    'naiwa-backup-latest': 'EXISTING_LATEST',
    'naiwa-backup-prev': 'EXISTING_PREV',
    'naiwa-quarantine': '{"q":"1"}',
    'other-key': 'foreign-value'
  });
  const sys = createSaveSystem(storage, { now: () => 1700000000000, getAppVersion: () => '1.7.0' });

  assert.equal(sys.canUndoImport(), false);
  assert.equal(typeof sys.canUndoImport(), 'boolean');
  assertChineseReason(sys.undoLastImport());
  assert.equal(sys.canUndoImport(), false);

  const importedEntries = {
    'naiwa-best-distance': '999',
    'naiwa-shop-v1': '{"bottles":42,"tag":"新"}',
    'naiwa-new-key': '新增🎉'
  };
  const code = sys.encodeEnvelope({
    format: 'naiwa-save', schema: 2, appVersion: '1.7.0', createdAt: 1700000000001, entries: importedEntries
  });

  const beforeValidate = snapshot(storage);
  const v = sys.validateImportText(code);
  assert.equal(v.ok, true);
  assert.deepEqual(v.summary, { keysCount: 3, bottles: 42, best: 999 });
  assert.deepEqual(snapshot(storage), beforeValidate, 'validateImportText never mutates storage');

  // Summary defaults when shop/best absent or non-numeric best
  const v2 = sys.validateImportText(sys.encodeEnvelope({
    format: 'naiwa-save', schema: 2, appVersion: '1.7.0', createdAt: 1, entries: { 'naiwa-best-distance': 'abc' }
  }));
  assert.deepEqual(v2.summary, { keysCount: 1, bottles: 0, best: 0 });

  assert.deepEqual(sys.importText(code), { ok: true });
  const preImportManaged = {
    'naiwa-best-distance': '100',
    'naiwa-shop-v1': '{"bottles":5}',
    'naiwa-old-only': 'old-value'
  };
  assert.equal(storage.getItem('naiwa-best-distance'), '999');
  assert.equal(storage.getItem('naiwa-shop-v1'), '{"bottles":42,"tag":"新"}');
  assert.equal(storage.getItem('naiwa-new-key'), '新增🎉');
  assert.equal(storage.getItem('naiwa-old-only'), null, 'extra managed key deleted');
  assert.equal(storage.getItem('naiwa-backup-latest'), 'EXISTING_LATEST', 'backup-latest preserved');
  assert.equal(storage.getItem('naiwa-quarantine'), '{"q":"1"}');
  assert.equal(storage.getItem('other-key'), 'foreign-value');

  assert.equal(sys.canUndoImport(), true);
  const undoCode = storage.getItem('naiwa-import-undo');
  assert.ok(undoCode.startsWith('NW2.'));
  assert.deepEqual(sys.decodeAndValidate(undoCode).envelope.entries, preImportManaged);

  // Ruling: importText also writes the identical pre-import snapshot code into naiwa-backup-prev
  const prevCode = storage.getItem('naiwa-backup-prev');
  assert.equal(prevCode, undoCode, 'backup-prev stores the exact same pre-import snapshot code as undo');
  assert.notEqual(prevCode, 'EXISTING_PREV');
  const prevDec = sys.decodeAndValidate(prevCode);
  assert.equal(prevDec.ok, true, 'backup-prev code decodes via decodeAndValidate');
  assert.deepEqual(prevDec.envelope.entries, preImportManaged);

  assert.deepEqual(sys.undoLastImport(), { ok: true });
  assert.equal(storage.getItem('naiwa-best-distance'), '100');
  assert.equal(storage.getItem('naiwa-shop-v1'), '{"bottles":5}');
  assert.equal(storage.getItem('naiwa-old-only'), 'old-value', 'pre-import extra key restored');
  assert.equal(storage.getItem('naiwa-new-key'), null, 'imported new key removed on undo');
  assert.equal(storage.getItem('naiwa-backup-latest'), 'EXISTING_LATEST');
  // Ruling: even after undo snapshot is consumed, backup-prev retains the pre-import snapshot
  assert.equal(storage.getItem('naiwa-backup-prev'), undoCode, 'backup-prev survives undo consumption');
  assert.deepEqual(sys.decodeAndValidate(storage.getItem('naiwa-backup-prev')).envelope.entries, preImportManaged);
  assert.equal(storage.getItem('naiwa-quarantine'), '{"q":"1"}');
  assert.equal(storage.getItem('other-key'), 'foreign-value');
  assert.equal(sys.canUndoImport(), false, 'undo key cleared after undo');
  assert.equal(storage.getItem('naiwa-import-undo'), null);
});

test('group 4: quota failure at undo write or Nth setItem rolls back completely', () => {
  const initial = {
    'naiwa-best-distance': '100',
    'naiwa-a': 'A0',
    'naiwa-b': 'B0',
    'naiwa-keep-extra': 'keep-me',
    'naiwa-backup-latest': 'BACKUP_LATEST',
    'naiwa-backup-prev': 'OLD_PREV'
  };
  const targetCode = sysCode({
    'naiwa-best-distance': '999',
    'naiwa-a': 'A1',
    'naiwa-c': 'C1'
  });

  function sysCode(entries) {
    return SaveSys.encodeEnvelope({
      format: 'naiwa-save', schema: 2, appVersion: '1.7.0', createdAt: 12345, entries
    });
  }

  // A. Undo snapshot write itself fails -> nothing touched
  const storageA = new MapStorage(initial, (k) => k === 'naiwa-import-undo');
  const sysA = createSaveSystem(storageA);
  const resA = sysA.importText(targetCode);
  assert.equal(resA.ok, false);
  assert.equal(typeof resA.reason, 'string');
  assert.deepEqual(snapshot(storageA), initial);

  // A2. naiwa-backup-prev write fails right after undo write -> both restored to prior values, nothing else touched
  const storageA2 = new MapStorage(initial, (k) => k === 'naiwa-backup-prev');
  const resA2 = createSaveSystem(storageA2).importText(targetCode);
  assert.equal(resA2.ok, false);
  assert.deepEqual(snapshot(storageA2), initial);

  // B. Nth setItem during main write fails (prior undo absent) -> exact rollback + undo removed
  for (const failKey of ['naiwa-c', 'naiwa-a']) {
    let failedOnce = false;
    const storageB = new MapStorage(initial, (k) => {
      if (!failedOnce && k === failKey) { failedOnce = true; return true; }
      return false;
    });
    const sysB = createSaveSystem(storageB);
    const resB = sysB.importText(targetCode);
    assert.equal(resB.ok, false);
    assert.equal(resB.reason, '写入失败已回滚');
    assert.deepEqual(snapshot(storageB), initial, `exact rollback when failing on ${failKey}`);
    assert.equal(storageB.getItem('naiwa-import-undo'), null);
  }

  // C. Prior undo value existed and main write fails -> prior undo value restored verbatim
  const priorUndo = sysCode({ 'naiwa-best-distance': '77' });
  const storageC = new MapStorage({ ...initial, 'naiwa-import-undo': priorUndo }, (k) => k === 'naiwa-b');
  // Note: naiwa-b is in pre-snapshot, not target; also fail once on imported write then allow rollback
  let failedOnce = false;
  storageC.failWhen = (k) => {
    if (!failedOnce && k === 'naiwa-c') { failedOnce = true; return true; }
    return false;
  };
  const sysC = createSaveSystem(storageC);
  const resC = sysC.importText(targetCode);
  assert.equal(resC.ok, false);
  assert.equal(resC.reason, '写入失败已回滚');
  assert.deepEqual(snapshot(storageC), { ...initial, 'naiwa-import-undo': priorUndo });

  // D. undoLastImport transactional rollback on quota failure: current state kept and undo preserved
  const storageD = new MapStorage({
    'naiwa-best-distance': '100',
    'naiwa-backup-latest': 'BL',
    'naiwa-import-undo': sysCode({ 'naiwa-best-distance': '50', 'naiwa-old': 'X' })
  });
  let undoFailed = false;
  storageD.failWhen = (k) => {
    if (!undoFailed && k === 'naiwa-old') { undoFailed = true; return true; }
    return false;
  };
  const sysD = createSaveSystem(storageD);
  const undoBefore = storageD.getItem('naiwa-import-undo');
  const resD = sysD.undoLastImport();
  assert.equal(resD.ok, false);
  assert.equal(storageD.getItem('naiwa-best-distance'), '100');
  assert.equal(storageD.getItem('naiwa-old'), null);
  assert.equal(storageD.getItem('naiwa-import-undo'), undoBefore);
});

test('group 4 Minor: rollback deletes extras before restoring preEntries, and reports partial rollback restriction on failure', () => {
  // 1. Order test: rollback removes extra current keys BEFORE writing back preEntries (frees quota first)
  const ops = [];
  const m = new Map(Object.entries({
    'naiwa-a': 'A0',
    'naiwa-b': 'B0',
    'naiwa-old': 'OLD'
  }));
  let failDone = false;
  const customStore = {
    get length() { return m.size; },
    key(i) { return Array.from(m.keys())[i] ?? null; },
    getItem(k) { return m.has(k) ? m.get(k) : null; },
    setItem(k, v) {
      ops.push('set:' + k);
      if (!failDone && k === 'naiwa-new') { failDone = true; throw new Error('QuotaExceededError'); }
      m.set(k, v);
    },
    removeItem(k) {
      ops.push('del:' + k);
      m.delete(k);
    }
  };
  const sys = createSaveSystem(customStore);
  const target = sys.encodeEnvelope({
    format: 'naiwa-save', schema: 2, appVersion: '1.7.0', createdAt: 1,
    entries: { 'naiwa-a': 'A1', 'naiwa-temp': 'TMP', 'naiwa-new': 'N1' }
  });
  const res = sys.importText(target);
  assert.equal(res.ok, false);
  assert.equal(res.reason, '写入失败已回滚');
  assert.deepEqual(snapshot(customStore), { 'naiwa-a': 'A0', 'naiwa-b': 'B0', 'naiwa-old': 'OLD' });
  const failIdx = ops.lastIndexOf('set:naiwa-new');
  assert.ok(failIdx >= 0);
  const rbOps = ops.slice(failIdx + 1);
  assert.ok(rbOps.includes('del:naiwa-temp'), 'rollback deletes imported extra key');
  assert.ok(rbOps.indexOf('del:naiwa-temp') < rbOps.indexOf('set:naiwa-a'), 'deletes extras BEFORE restoring preEntries');

  // 2. Persistent write-back failure during rollback -> ok:false and reason notes 部分回滚受限
  const persistFail = new MapStorage({ 'naiwa-a': 'A0', 'naiwa-b': 'B0' }, (k) => k === 'naiwa-a');
  const sysP = createSaveSystem(persistFail);
  const targetP = sysP.encodeEnvelope({
    format: 'naiwa-save', schema: 2, appVersion: '1.7.0', createdAt: 1,
    entries: { 'naiwa-a': 'A1' }
  });
  const resP = sysP.importText(targetP);
  assert.equal(resP.ok, false);
  assert.match(resP.reason, /部分回滚受限/, `reason must note partial rollback restriction: ${resP.reason}`);

  // 3. undoLastImport partial rollback also reports 部分回滚受限
  const snapUndo = sysP.encodeEnvelope({
    format: 'naiwa-save', schema: 2, appVersion: '1.7.0', createdAt: 1,
    entries: { 'naiwa-a': 'OLD_A' }
  });
  const undoFailStore = new MapStorage({ 'naiwa-a': 'CUR_A', 'naiwa-import-undo': snapUndo }, (k) => k === 'naiwa-a');
  const resU = createSaveSystem(undoFailStore).undoLastImport();
  assert.equal(resU.ok, false);
  assert.match(resU.reason, /部分回滚受限/);
});

test('group 5: backup rotation, health restore from latest/prev, quarantine without backup, idempotent bootstrap', () => {
  // Backup rotation
  const bStore = new MapStorage({ 'naiwa-best-distance': '10' });
  const sysB = createSaveSystem(bStore);
  assert.equal(sysB.createBackupNow(), true);
  const firstLatest = bStore.getItem('naiwa-backup-latest');
  assert.equal(typeof firstLatest, 'string');
  assert.equal(sysB.decodeAndValidate(firstLatest).ok, true);
  assert.equal(bStore.getItem('naiwa-backup-prev'), null, 'no prev before any prior latest');

  bStore.setItem('naiwa-best-distance', '20');
  assert.equal(sysB.createBackupNow(), true);
  const secondLatest = bStore.getItem('naiwa-backup-latest');
  assert.equal(bStore.getItem('naiwa-backup-prev'), firstLatest, 'old latest rotated to prev');
  assert.equal(sysB.decodeAndValidate(secondLatest).envelope.entries['naiwa-best-distance'], '20');
  assert.notEqual(secondLatest, bStore.getItem('naiwa-backup-prev'));

  // createBackupNow quota failure returns false
  const bFail = new MapStorage({ 'naiwa-best-distance': '1' }, (k) => k === 'naiwa-backup-latest');
  assert.equal(createSaveSystem(bFail).createBackupNow(), false);

  // Healthy storage: no-op health check and null notice
  const healthy = new MapStorage({ 'naiwa-shop-v1': '{"bottles":3}', 'naiwa-achievements-v2': '{"unlocked":[]}' });
  const sysHealthy = createSaveSystem(healthy);
  const healthySnap = snapshot(healthy);
  assert.deepEqual(sysHealthy.bootstrapHealth(), { restored: false, quarantined: [] });
  assert.equal(sysHealthy.consumeNotice(), null);
  assert.deepEqual(snapshot(healthy), healthySnap);

  // Health restore from valid latest when core JSON keys are broken/null/array
  const backupLatestCode = sysB.encodeEnvelope({
    format: 'naiwa-save', schema: 2, appVersion: '1.7.0', createdAt: 111,
    entries: {
      'naiwa-shop-v1': '{"bottles":77}',
      'naiwa-achievements-v2': '{"unlocked":["a"]}',
      'naiwa-best-distance': '555'
    }
  });
  const backupPrevCode = sysB.encodeEnvelope({
    format: 'naiwa-save', schema: 2, appVersion: '1.7.0', createdAt: 110,
    entries: { 'naiwa-shop-v1': '{"bottles":11}' }
  });
  const hStore = new MapStorage({
    'naiwa-shop-v1': '{corrupt json',
    'naiwa-achievements-v2': 'null',
    'naiwa-settings-v1': '[1,2]', // array -> corrupt, not in backup -> removed
    'naiwa-best-distance': '999',
    'naiwa-quarantine': 'UNTOUCHED_Q',
    'naiwa-backup-latest': backupLatestCode,
    'naiwa-backup-prev': backupPrevCode,
    'other-key': 'keep'
  });
  const sysH = createSaveSystem(hStore);
  const hr = sysH.bootstrapHealth();
  assert.deepEqual(hr, { restored: true, quarantined: [] });
  assert.equal(hStore.getItem('naiwa-shop-v1'), '{"bottles":77}');
  assert.equal(hStore.getItem('naiwa-achievements-v2'), '{"unlocked":["a"]}');
  assert.equal(hStore.getItem('naiwa-best-distance'), '555');
  assert.equal(hStore.getItem('naiwa-settings-v1'), null, 'corrupt key not in backup removed');
  assert.equal(hStore.getItem('naiwa-quarantine'), 'UNTOUCHED_Q');
  assert.equal(hStore.getItem('other-key'), 'keep');
  assert.equal(hStore.getItem('naiwa-backup-latest'), backupLatestCode);
  assert.equal(sysH.consumeNotice(), '检测到本地存档异常，已自动恢复最近的健康备份（奶瓶与成就已保护）');
  assert.equal(sysH.consumeNotice(), null);

  // Session-idempotent bootstrapHealth: second call returns cached result and does not re-run or reset notice
  hStore.setItem('naiwa-shop-v1', '{corrupt-again');
  assert.deepEqual(sysH.bootstrapHealth(), { restored: true, quarantined: [] });
  assert.equal(hStore.getItem('naiwa-shop-v1'), '{corrupt-again', 'second bootstrapHealth did not re-apply');
  assert.equal(sysH.consumeNotice(), null);

  // Fallback to prev when latest is invalid
  const pStore = new MapStorage({
    'naiwa-shop-v1': '123', // primitive -> corrupt
    'naiwa-backup-latest': 'NW2.bad.code',
    'naiwa-backup-prev': backupPrevCode
  });
  const sysP = createSaveSystem(pStore);
  assert.deepEqual(sysP.bootstrapHealth(), { restored: true, quarantined: [] });
  assert.equal(pStore.getItem('naiwa-shop-v1'), '{"bottles":11}');

  // No valid backup -> quarantine corrupt keys only, leave healthy keys intact, notice once
  const qStore = new MapStorage({
    'naiwa-shop-v1': 'BAD_SHOP',
    'naiwa-settings-v1': '"just-a-string"', // primitive string -> corrupt object-JSON key
    'naiwa-daily-v1': '{"day":1}', // healthy
    'naiwa-best-distance': '321',
    'naiwa-backup-latest': 'NW2.invalid-backup.00000000',
    'other-key': 'keep'
  });
  const sysQ = createSaveSystem(qStore);
  const qr = sysQ.bootstrapHealth();
  assert.equal(qr.restored, false);
  assert.deepEqual([...qr.quarantined].sort(), ['naiwa-settings-v1', 'naiwa-shop-v1']);
  assert.equal(qStore.getItem('naiwa-shop-v1'), null);
  assert.equal(qStore.getItem('naiwa-settings-v1'), null);
  assert.deepEqual(JSON.parse(qStore.getItem('naiwa-quarantine')), {
    'naiwa-shop-v1': 'BAD_SHOP',
    'naiwa-settings-v1': '"just-a-string"'
  });
  assert.equal(qStore.getItem('naiwa-daily-v1'), '{"day":1}');
  assert.equal(qStore.getItem('naiwa-best-distance'), '321');
  assert.equal(qStore.getItem('other-key'), 'keep');
  assert.equal(sysQ.consumeNotice(), '部分异常缓存已隔离，游戏已正常恢复启动');
  assert.equal(sysQ.consumeNotice(), null);

  // Idempotent quarantine result on second call
  assert.deepEqual(sysQ.bootstrapHealth(), qr);
  assert.equal(sysQ.consumeNotice(), null);
});
