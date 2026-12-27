'use strict';

// 桌面端 localStorage origin 迁移纯工具：修复旧版每次启动使用随机端口导致重启后 origin 改变丢档的问题
const fs = require('node:fs');
const path = require('node:path');

const MIGRATION_MARKER_KEY = 'naiwa-origin-migration-port';

function discoverHistoricalPorts(userDataDir, currentPort) {
  const dir = path.join(userDataDir, 'Local Storage', 'leveldb');
  const counts = new Map();
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  for (const name of names) {
    if (!/\.(log|ldb|sst)$/i.test(name)) continue;
    let buf;
    try {
      const st = fs.statSync(path.join(dir, name));
      if (!st.isFile() || st.size > 64 * 1024 * 1024) continue;
      buf = fs.readFileSync(path.join(dir, name));
    } catch { continue; }
    const ascii = buf.toString('latin1');
    const re = /127\.0\.0\.1:(\d{2,5})/g;
    let m;
    while ((m = re.exec(ascii)) !== null) {
      const p = Number(m[1]);
      if (!Number.isInteger(p) || p < 1024 || p > 65535 || p === currentPort) continue;
      counts.set(p, (counts.get(p) || 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([p]) => p);
}

// 合并快照：优先级靠前的快照优先保留其非空键，其余快照只补缺，绝不覆盖当前 origin 已有值
function mergeLocalStorageSnapshots(snapshots) {
  const out = {};
  for (const snap of snapshots) {
    const data = snap && snap.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) continue;
    for (const [k, v] of Object.entries(data)) {
      if (typeof k !== 'string' || k.indexOf('naiwa') !== 0) continue;
      if (k === MIGRATION_MARKER_KEY || k.startsWith('naiwa-backup') || k.includes('import-undo')) continue;
      if (typeof v !== 'string') continue;
      if (!(k in out)) out[k] = v;
    }
  }
  return out;
}

function buildReadScript() {
  return `(() => {
    const out = {};
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.indexOf('naiwa') === 0) out[k] = localStorage.getItem(k);
      }
    } catch (e) {}
    return out;
  })()`;
}

function buildMigrationStatusScript() {
  return `(() => {
    try {
      return { marker: localStorage.getItem(${JSON.stringify(MIGRATION_MARKER_KEY)}), hasShop: localStorage.getItem('naiwa-shop-v1') !== null };
    } catch (e) { return { marker: null, hasShop: false }; }
  })()`;
}

function buildWriteMergedScript(entries, currentPort) {
  return `(() => {
    const entries = JSON.parse(${JSON.stringify(JSON.stringify(entries || {}))});
    let written = 0;
    try {
      for (const k of Object.keys(entries)) {
        const v = entries[k];
        if (typeof v !== 'string') continue;
        const cur = localStorage.getItem(k);
        if (cur === null || cur === '') { localStorage.setItem(k, v); written++; }
      }
      localStorage.setItem(${JSON.stringify(MIGRATION_MARKER_KEY)}, ${JSON.stringify(String(currentPort))});
    } catch (e) {}
    return written;
  })()`;
}

module.exports = {
  MIGRATION_MARKER_KEY,
  discoverHistoricalPorts,
  mergeLocalStorageSnapshots,
  buildReadScript,
  buildMigrationStatusScript,
  buildWriteMergedScript,
};
