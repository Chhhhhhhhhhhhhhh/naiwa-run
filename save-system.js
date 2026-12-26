(() => {
  'use strict';

  const MANAGED_KEY_RE = /^naiwa-[A-Za-z0-9_-]{1,60}$/;
  // Superset of backup-latest/backup-prev/import-undo/quarantine exclusion, also guarding backup-* and save-tmp
  const EXCLUDED_KEY_RE = /^naiwa-(?:backup-|import-undo(?:-|$)|quarantine(?:-|$)|save-tmp(?:-|$))/;
  const FORBIDDEN_SUBSTRINGS = ['__proto__', 'constructor', 'prototype'];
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
  const HEALTH_CORE_KEYS = [
    'naiwa-shop-v1',
    'naiwa-achievements-v2',
    'naiwa-settings-v1',
    'naiwa-daily-v1',
    'naiwa-best-by-mode-v1',
    'naiwa-ghost-director-v1',
    'naiwa-ghost-classic-v1'
  ];
  const MAX_CODE_LEN = 1100000;
  const MAX_PAYLOAD_BYTES = 768 * 1024;
  const MAX_KEYS = 200;
  const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

  function fail(reason) {
    return { ok: false, reason };
  }

  function isManagedKey(k) {
    if (typeof k !== 'string' || !MANAGED_KEY_RE.test(k)) return false;
    for (const sub of FORBIDDEN_SUBSTRINGS) {
      if (k.indexOf(sub) !== -1) return false;
    }
    return true;
  }

  function isExcludedKey(k) {
    return typeof k === 'string' && EXCLUDED_KEY_RE.test(k);
  }

  function isManagedNonExcluded(k) {
    return isManagedKey(k) && !isExcludedKey(k);
  }

  function isPlainObject(v) {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
    const proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
  }

  function defineVal(obj, key, value) {
    Object.defineProperty(obj, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true
    });
  }

  // ---------- UTF-8 & Base64url helpers (browser + Node, no unescape) ----------

  function utf8Encode(str) {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(str);
    }
    const out = [];
    for (let i = 0; i < str.length; i++) {
      let cp = str.charCodeAt(i);
      if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < str.length) {
        const lo = str.charCodeAt(i + 1);
        if (lo >= 0xdc00 && lo <= 0xdfff) {
          cp = 0x10000 + ((cp - 0xd800) << 10) + (lo - 0xdc00);
          i++;
        } else {
          cp = 0xfffd;
        }
      } else if (cp >= 0xdc00 && cp <= 0xdfff) {
        cp = 0xfffd;
      }
      if (cp < 0x80) {
        out.push(cp);
      } else if (cp < 0x800) {
        out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
      } else if (cp < 0x10000) {
        out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
      } else {
        out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
      }
    }
    return Uint8Array.from(out);
  }

  function bytesEqual(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  function utf8DecodeStrictManual(bytes) {
    let out = '';
    let i = 0;
    const n = bytes.length;
    while (i < n) {
      const b0 = bytes[i];
      if (b0 < 0x80) {
        out += String.fromCharCode(b0);
        i++;
        continue;
      }
      let need = 0;
      let cp = 0;
      let min = 0;
      if (b0 >= 0xc2 && b0 <= 0xdf) {
        need = 1; cp = b0 & 0x1f; min = 0x80;
      } else if (b0 >= 0xe0 && b0 <= 0xef) {
        need = 2; cp = b0 & 0x0f; min = 0x800;
      } else if (b0 >= 0xf0 && b0 <= 0xf4) {
        need = 3; cp = b0 & 0x07; min = 0x10000;
      } else {
        throw new Error('invalid utf8 lead byte');
      }
      if (i + need >= n) throw new Error('truncated utf8');
      for (let j = 1; j <= need; j++) {
        const bj = bytes[i + j];
        if ((bj & 0xc0) !== 0x80) throw new Error('invalid utf8 continuation');
        cp = (cp << 6) | (bj & 0x3f);
      }
      if (cp < min || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
        throw new Error('invalid utf8 codepoint');
      }
      if (cp > 0xffff) {
        cp -= 0x10000;
        out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
      } else {
        out += String.fromCharCode(cp);
      }
      i += need + 1;
    }
    return out;
  }

  function utf8DecodeStrict(bytes) {
    if (typeof TextDecoder !== 'undefined') {
      try {
        const s = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        if (bytesEqual(utf8Encode(s), bytes)) return s;
      } catch (_) {
        // fall through to strict fallback which also rejects invalid sequences
      }
    }
    if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
      const s = Buffer.from(bytes).toString('utf8');
      if (bytesEqual(utf8Encode(s), bytes)) return s;
    }
    return utf8DecodeStrictManual(bytes);
  }

  const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

  function bytesToBase64Manual(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const b0 = bytes[i];
      const has1 = i + 1 < bytes.length;
      const has2 = i + 2 < bytes.length;
      const b1 = has1 ? bytes[i + 1] : 0;
      const b2 = has2 ? bytes[i + 2] : 0;
      const n = (b0 << 16) | (b1 << 8) | b2;
      out += B64_ALPHABET[(n >> 18) & 63] + B64_ALPHABET[(n >> 12) & 63] +
        (has1 ? B64_ALPHABET[(n >> 6) & 63] : '=') + (has2 ? B64_ALPHABET[n & 63] : '=');
    }
    return out;
  }

  function base64ToBytesManual(b64) {
    const clean = b64.replace(/=+$/g, '');
    const out = [];
    let buffer = 0;
    let bits = 0;
    for (let i = 0; i < clean.length; i++) {
      const val = B64_ALPHABET.indexOf(clean[i]);
      if (val < 0) throw new Error('invalid base64 char');
      buffer = (buffer << 6) | val;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        out.push((buffer >> bits) & 0xff);
      }
    }
    return Uint8Array.from(out);
  }

  function bytesToBase64Url(bytes) {
    let b64;
    if (typeof btoa === 'function') {
      let bin = '';
      const CHUNK = 0x4000;
      for (let i = 0; i < bytes.length; i += CHUNK) {
        const sub = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
        bin += String.fromCharCode.apply(null, sub);
      }
      b64 = btoa(bin);
    } else if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
      b64 = Buffer.from(bytes).toString('base64');
    } else {
      b64 = bytesToBase64Manual(bytes);
    }
    return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function base64UrlToBytes(str) {
    if (typeof str !== 'string' || !/^[A-Za-z0-9_-]+$/.test(str) || str.length % 4 === 1) {
      throw new Error('invalid base64url');
    }
    let b64 = str.replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4 !== 0) b64 += '=';
    let bytes;
    if (typeof atob === 'function') {
      const bin = atob(b64);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } else if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
      const buf = Buffer.from(b64, 'base64');
      bytes = new Uint8Array(buf.length);
      for (let i = 0; i < buf.length; i++) bytes[i] = buf[i];
    } else {
      bytes = base64ToBytesManual(b64);
    }
    if (bytesToBase64Url(bytes) !== str) throw new Error('non-canonical base64url');
    return bytes;
  }

  // ---------- Hashing & canonical serialization ----------

  function fnv1aHex(str) {
    const s = typeof str === 'string' ? str : String(str);
    const bytes = utf8Encode(s);
    let h = 0x811c9dc5;
    for (let i = 0; i < bytes.length; i++) {
      h ^= bytes[i];
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  function stableStringify(value) {
    if (value === null) return 'null';
    const t = typeof value;
    if (t === 'number' || t === 'boolean' || t === 'string') return JSON.stringify(value);
    if (Array.isArray(value)) {
      const items = [];
      for (let i = 0; i < value.length; i++) {
        const item = value[i];
        items.push(item === undefined || typeof item === 'function' ? 'null' : stableStringify(item));
      }
      return '[' + items.join(',') + ']';
    }
    if (t === 'object') {
      const keys = Object.keys(value).sort();
      const parts = [];
      for (const k of keys) {
        const v = value[k];
        if (v === undefined || typeof v === 'function') continue;
        parts.push(JSON.stringify(k) + ':' + stableStringify(v));
      }
      return '{' + parts.join(',') + '}';
    }
    return 'null';
  }

  function cleanEnvFrom(envelope) {
    const e = envelope && typeof envelope === 'object' ? envelope : {};
    const rawEntries = e.entries && typeof e.entries === 'object' && !Array.isArray(e.entries) ? e.entries : {};
    const entries = {};
    for (const k of Object.keys(rawEntries)) {
      defineVal(entries, k, rawEntries[k]);
    }
    return {
      format: e.format,
      schema: e.schema,
      appVersion: e.appVersion,
      createdAt: e.createdAt,
      entries
    };
  }

  // ---------- Pure codec (never touches storage) ----------

  function encodeEnvelope(envelope) {
    const envClean = cleanEnvFrom(envelope);
    const checksum = fnv1aHex(stableStringify(envClean));
    const bytes = utf8Encode(JSON.stringify(envClean));
    return 'NW2.' + bytesToBase64Url(bytes) + '.' + checksum;
  }

  function decodeAndValidate(code) {
    try {
      if (typeof code !== 'string') return fail('存档码必须是字符串');
      if (code.length > MAX_CODE_LEN) return fail('存档码长度超出允许上限');
      const parts = code.split('.');
      if (parts.length !== 3 || parts[0] !== 'NW2') return fail('存档码前缀或段数不正确');
      const payload = parts[1];
      const checksum = parts[2];
      if (!/^[A-Za-z0-9_-]+$/.test(payload)) return fail('存档载荷包含非法字符');
      if (!/^[0-9a-f]{8}$/.test(checksum)) return fail('存档校验位格式不正确');

      const bytes = base64UrlToBytes(payload);
      if (bytes.length > MAX_PAYLOAD_BYTES) return fail('存档解码后字节数超过 768KB 上限');

      const text = utf8DecodeStrict(bytes);
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch (_) {
        return fail('存档内容不是合法的 JSON');
      }
      if (!isPlainObject(parsed)) return fail('存档根节点必须是普通对象');
      if (parsed.format !== 'naiwa-save') return fail('存档格式标识不是 naiwa-save');
      if (parsed.schema !== 2) return fail('存档 schema 版本不受支持');
      if (typeof parsed.appVersion !== 'string') return fail('存档 appVersion 字段必须是字符串');
      if (typeof parsed.createdAt !== 'number' || !Number.isFinite(parsed.createdAt)) {
        return fail('存档 createdAt 字段必须是有限数值');
      }
      if (!isPlainObject(parsed.entries)) return fail('存档 entries 必须是普通对象');

      const entries = parsed.entries;
      const keys = Object.keys(entries);
      if (keys.length > MAX_KEYS) return fail('存档键数量超过 200 个上限');
      const cleanEntries = {};
      for (const k of keys) {
        if (!isManagedNonExcluded(k)) return fail('存档包含非法键名或受保护键名');
        const v = entries[k];
        if (typeof v !== 'string') return fail('存档条目的值必须全部为字符串');
        defineVal(cleanEntries, k, v);
      }

      for (const kk of KNOWN_JSON_KEYS) {
        if (hasOwn(cleanEntries, kk)) {
          let obj;
          try {
            obj = JSON.parse(cleanEntries[kk]);
          } catch (_) {
            return fail('已知核心数据键的内容不是合法 JSON');
          }
          if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
            return fail('已知核心数据键的内容必须是 JSON 对象');
          }
        }
      }

      const envClean = {
        format: parsed.format,
        schema: parsed.schema,
        appVersion: parsed.appVersion,
        createdAt: parsed.createdAt,
        entries: cleanEntries
      };
      if (fnv1aHex(stableStringify(envClean)) !== checksum) {
        return fail('存档校验和不匹配，数据可能已被篡改');
      }
      return { ok: true, envelope: envClean };
    } catch (_) {
      return fail('存档解析出现异常，已安全拒绝');
    }
  }

  // ---------- Storage adapters ----------

  function createMemoryStorage() {
    const map = new Map();
    return {
      get length() { return map.size; },
      key(i) {
        const keys = Array.from(map.keys());
        return i >= 0 && i < keys.length ? keys[i] : null;
      },
      getItem(k) {
        k = String(k);
        return map.has(k) ? map.get(k) : null;
      },
      setItem(k, v) {
        map.set(String(k), String(v));
      },
      removeItem(k) {
        map.delete(String(k));
      }
    };
  }

  function createSafeBrowserStorage(win) {
    let ls = null;
    try {
      ls = win && win.localStorage ? win.localStorage : null;
    } catch (_) {
      ls = null;
    }
    if (!ls) {
      // Only when localStorage itself is unavailable (e.g. SecurityError getter):
      // switch the whole adapter consistently to in-memory storage.
      return createMemoryStorage();
    }
    // Direct passthrough: QuotaExceededError / other localStorage errors must propagate
    // to callers so transactional import/rollback can react truthfully.
    return {
      get length() { return ls.length; },
      key(i) { return ls.key(i); },
      getItem(k) { return ls.getItem(k); },
      setItem(k, v) { ls.setItem(k, v); },
      removeItem(k) { ls.removeItem(k); }
    };
  }

  // ---------- Per-instance API ----------

  function createSaveSystem(storage, hooks = {}) {
    const store = storage || createMemoryStorage();
    const h = hooks && typeof hooks === 'object' ? hooks : {};
    let healthResult = null;
    let notice = null;

    function safeFlush() {
      try {
        if (typeof h.flush === 'function') h.flush();
      } catch (_) {}
    }

    function safeGet(key) {
      try {
        const v = store.getItem(key);
        return v === undefined ? null : v;
      } catch (_) {
        return null;
      }
    }

    function listManagedKeys() {
      const out = [];
      try {
        const len = Number(store.length) || 0;
        for (let i = 0; i < len; i++) {
          let k = null;
          try { k = store.key(i); } catch (_) { continue; }
          if (isManagedNonExcluded(k) && out.indexOf(k) === -1) {
            const v = safeGet(k);
            if (v !== null && v !== undefined) out.push(k);
          }
        }
      } catch (_) {}
      return out;
    }

    function buildEnvelope() {
      const entries = {};
      for (const k of listManagedKeys()) {
        const v = safeGet(k);
        if (typeof v === 'string') defineVal(entries, k, v);
      }
      let appVersion;
      try {
        appVersion = (typeof h.getAppVersion === 'function' ? h.getAppVersion() : null) || undefined;
      } catch (_) {
        appVersion = undefined;
      }
      if (!appVersion) {
        try {
          appVersion = (typeof globalThis !== 'undefined' && globalThis.NAIWA_VERSION) || '1.7.0';
        } catch (_) {
          appVersion = '1.7.0';
        }
      }
      let createdAt;
      try {
        createdAt = typeof h.now === 'function' ? h.now() : undefined;
      } catch (_) {
        createdAt = undefined;
      }
      if (createdAt === undefined || createdAt === null) createdAt = Date.now();
      return {
        format: 'naiwa-save',
        schema: 2,
        appVersion,
        createdAt,
        entries
      };
    }

    function exportEnvelope() {
      safeFlush();
      return buildEnvelope();
    }

    function exportCode() {
      return encodeEnvelope(exportEnvelope());
    }

    function validateImportText(text) {
      const dec = decodeAndValidate(text);
      if (!dec.ok) return fail(dec.reason);
      const entries = dec.envelope.entries;
      let bottles = 0;
      if (hasOwn(entries, 'naiwa-shop-v1')) {
        try {
          const shop = JSON.parse(entries['naiwa-shop-v1']);
          if (shop && typeof shop.bottles === 'number' && Number.isFinite(shop.bottles)) {
            bottles = shop.bottles;
          }
        } catch (_) {
          bottles = 0;
        }
      }
      const best = Number(entries['naiwa-best-distance']) || 0;
      return {
        ok: true,
        envelope: dec.envelope,
        summary: {
          keysCount: Object.keys(entries).length,
          bottles,
          best
        }
      };
    }

    function applyEntries(targetEntries) {
      const targetKeys = Object.keys(targetEntries);
      for (const k of targetKeys) {
        store.setItem(k, targetEntries[k]);
      }
      const currentKeys = listManagedKeys();
      for (const k of currentKeys) {
        if (!hasOwn(targetEntries, k)) {
          store.removeItem(k);
        }
      }
    }

    function restoreSnapshotKey(key, priorValue) {
      try {
        if (priorValue === null || priorValue === undefined) store.removeItem(key);
        else store.setItem(key, priorValue);
        return true;
      } catch (_) {
        return false;
      }
    }

    function rollbackTo(preEntries, priorUndo, priorPrev, restoreSnapshots) {
      let complete = true;
      // 1. Delete current managed keys absent from preEntries first to free quota
      for (const k of listManagedKeys()) {
        if (!hasOwn(preEntries, k)) {
          try { store.removeItem(k); } catch (_) { complete = false; }
        }
      }
      // 2. Write back every pre-snapshot entry
      for (const k of Object.keys(preEntries)) {
        try { store.setItem(k, preEntries[k]); } catch (_) { complete = false; }
      }
      // 3. Restore internal snapshot keys to their prior values (no leftovers)
      if (restoreSnapshots) {
        if (!restoreSnapshotKey('naiwa-import-undo', priorUndo)) complete = false;
        if (!restoreSnapshotKey('naiwa-backup-prev', priorPrev)) complete = false;
      }
      return complete;
    }

    function rollbackFailureReason(complete) {
      return complete
        ? '写入失败已回滚'
        : '写入失败且部分回滚受限，请通过备份恢复存档';
    }

    function importText(text) {
      const dec = decodeAndValidate(text);
      if (!dec.ok) return fail(dec.reason);

      safeFlush();
      const preEnv = buildEnvelope();
      const preEntries = preEnv.entries;
      const preCode = encodeEnvelope(preEnv);
      const priorUndo = safeGet('naiwa-import-undo');
      const priorPrev = safeGet('naiwa-backup-prev');

      try {
        store.setItem('naiwa-import-undo', preCode);
      } catch (_) {
        return fail('写入撤销快照失败，导入已取消');
      }
      try {
        store.setItem('naiwa-backup-prev', preCode);
      } catch (_) {
        // Undo write already succeeded; restore it to its prior value so nothing else changes
        restoreSnapshotKey('naiwa-import-undo', priorUndo);
        return fail('写入导入前备份失败，导入已取消');
      }

      try {
        applyEntries(dec.envelope.entries);
      } catch (_) {
        const complete = rollbackTo(preEntries, priorUndo, priorPrev, true);
        return fail(rollbackFailureReason(complete));
      }
      return { ok: true };
    }

    function undoLastImport() {
      const raw = safeGet('naiwa-import-undo');
      if (typeof raw !== 'string' || !raw) return fail('当前没有可撤销的导入快照');
      const dec = decodeAndValidate(raw);
      if (!dec.ok) return fail(dec.reason || '撤销快照校验失败');

      safeFlush();
      const preEnv = buildEnvelope();
      const preEntries = preEnv.entries;
      try {
        applyEntries(dec.envelope.entries);
        store.removeItem('naiwa-import-undo');
      } catch (_) {
        const complete = rollbackTo(preEntries, null, null, false);
        return fail(rollbackFailureReason(complete));
      }
      return { ok: true };
    }

    function canUndoImport() {
      return !!safeGet('naiwa-import-undo');
    }

    function createBackupNow() {
      try {
        const oldLatest = store.getItem('naiwa-backup-latest');
        if (oldLatest !== null && oldLatest !== undefined) {
          store.setItem('naiwa-backup-prev', oldLatest);
        }
        store.setItem('naiwa-backup-latest', exportCode());
        return true;
      } catch (_) {
        return false;
      }
    }

    function readBackupEnvelope(key) {
      try {
        const raw = store.getItem(key);
        if (typeof raw !== 'string' || !raw) return null;
        const dec = decodeAndValidate(raw);
        return dec.ok ? dec.envelope : null;
      } catch (_) {
        return null;
      }
    }

    function bootstrapHealth() {
      if (healthResult) {
        return { restored: healthResult.restored, quarantined: healthResult.quarantined.slice() };
      }
      try {
        const corruptKeys = [];
        const corruptMap = {};
        for (const k of HEALTH_CORE_KEYS) {
          const raw = safeGet(k);
          if (raw === null || raw === undefined) continue;
          let bad = false;
          try {
            const val = typeof raw === 'string' ? JSON.parse(raw) : null;
            if (val === null || typeof val !== 'object' || Array.isArray(val)) bad = true;
          } catch (_) {
            bad = true;
          }
          if (bad) {
            corruptKeys.push(k);
            corruptMap[k] = raw;
          }
        }

        if (corruptKeys.length === 0) {
          healthResult = { restored: false, quarantined: [] };
          return { restored: false, quarantined: [] };
        }

        const backup = readBackupEnvelope('naiwa-backup-latest') || readBackupEnvelope('naiwa-backup-prev');
        if (backup && backup.entries) {
          for (const k of Object.keys(backup.entries)) {
            try { store.setItem(k, backup.entries[k]); } catch (_) {}
          }
          for (const k of corruptKeys) {
            if (!hasOwn(backup.entries, k)) {
              try { store.removeItem(k); } catch (_) {}
            }
          }
          notice = '检测到本地存档异常，已自动恢复最近的健康备份（奶瓶与成就已保护）';
          healthResult = { restored: true, quarantined: [] };
          return { restored: true, quarantined: [] };
        }

        try {
          store.setItem('naiwa-quarantine', JSON.stringify(corruptMap));
        } catch (_) {}
        for (const k of corruptKeys) {
          try { store.removeItem(k); } catch (_) {}
        }
        notice = '部分异常缓存已隔离，游戏已正常恢复启动';
        healthResult = { restored: false, quarantined: corruptKeys.slice() };
        return { restored: false, quarantined: corruptKeys.slice() };
      } catch (_) {
        healthResult = { restored: false, quarantined: [] };
        return { restored: false, quarantined: [] };
      }
    }

    function consumeNotice() {
      const n = notice;
      notice = null;
      return n;
    }

    return {
      bootstrapHealth,
      exportEnvelope,
      encodeEnvelope,
      decodeAndValidate,
      exportCode,
      validateImportText,
      importText,
      undoLastImport,
      canUndoImport,
      createBackupNow,
      consumeNotice
    };
  }

  // ---------- Default singleton & environment mounting ----------

  const defaultStorage = typeof window !== 'undefined'
    ? createSafeBrowserStorage(window)
    : createMemoryStorage();
  const singleton = createSaveSystem(defaultStorage);
  const api = {
    bootstrapHealth: singleton.bootstrapHealth,
    exportEnvelope: singleton.exportEnvelope,
    encodeEnvelope: singleton.encodeEnvelope,
    decodeAndValidate: singleton.decodeAndValidate,
    exportCode: singleton.exportCode,
    validateImportText: singleton.validateImportText,
    importText: singleton.importText,
    undoLastImport: singleton.undoLastImport,
    canUndoImport: singleton.canUndoImport,
    createBackupNow: singleton.createBackupNow,
    consumeNotice: singleton.consumeNotice,
    createSaveSystem,
    fnv1aHex,
    stableStringify
  };

  if (typeof window !== 'undefined') {
    window.NaiwaSaveSys = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }

  if (typeof window !== 'undefined') {
    try {
      api.bootstrapHealth();
    } catch (_) {}
  }
})();
