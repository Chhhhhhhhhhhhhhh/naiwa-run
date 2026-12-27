import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const U = require('../update-client.js');

const sha = 'c'.repeat(64);

function makeManifest(overrides = {}) {
  const version = overrides.version || '1.7.0';
  const tag = overrides.tag || `v${version}`;
  const base = `https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/download/${tag}`;
  return {
    schema: 1,
    version,
    versionCode: U.versionCodeFromSemver(version),
    tag,
    publishedAt: overrides.publishedAt || '2026-11-01T00:00:00.000Z',
    notes: ['测试亮点'],
    windows: { fileName: 'NaiwaRun-Setup.exe', url: `${base}/NaiwaRun-Setup.exe`, sha256: sha, size: 90000000, ...(overrides.windows || {}) },
    android: { fileName: 'NaiwaRun.apk', versionCode: U.versionCodeFromSemver(version), url: `${base}/NaiwaRun.apk`, sha256: sha, size: 30000000, ...(overrides.android || {}) },
    ...(overrides.extra || {}),
  };
}

test('compareSemver handles numeric segments and optional v prefix', () => {
  assert.ok(U.compareSemver('1.10.0', '1.9.0') > 0);
  assert.ok(U.compareSemver('v1.7.1', '1.7.0') > 0);
  assert.equal(U.compareSemver('1.7.0', 'v1.7.0'), 0);
  assert.ok(U.compareSemver('1.6.9', '1.7.0') < 0);
});

test('validateManifest enforces tag/URL binding, sha256 and size integrity', () => {
  assert.equal(U.validateManifest(makeManifest()), true);
  assert.equal(U.validateManifest(makeManifest({ version: '1.7.1', tag: 'v1.7.0' })), false, 'tag not matching version must fail');
  assert.equal(U.validateManifest(makeManifest({ version: '1.7.1', windows: { url: 'https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/download/v1.7.0/NaiwaRun-Setup.exe' } })), false, 'URL pointing to another tag must fail');
  assert.equal(U.validateManifest(makeManifest({ windows: { url: 'https://evil.com/a.exe' } })), false);
  assert.equal(U.validateManifest(makeManifest({ windows: { url: 'http://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/download/v1.7.0/NaiwaRun-Setup.exe' } })), false);
  assert.equal(U.validateManifest(makeManifest({ windows: { sha256: 'xyz' } })), false);
  assert.equal(U.validateManifest(makeManifest({ android: { size: 100 } })), false);
});

test('selectBestManifest picks highest live version, uses fetchedAt (not publishedAt) for cache ages', () => {
  const nowMs = 1_800_000_000_000;
  const a = makeManifest({ version: '1.7.0' });
  const b = makeManifest({ version: '1.7.1' });
  assert.equal(U.selectBestManifest({ candidates: [a, b], cacheRaw: null, nowMs }).manifest.version, '1.7.1');

  // Cached 1.7.2 fetched 2h ago with publishedAt 30 days ago still prevents 24h CDN downgrade
  const newerCached = makeManifest({ version: '1.7.2', publishedAt: '2026-10-01T00:00:00.000Z' });
  const cacheRaw = JSON.stringify({ manifest: newerCached, fetchedAt: nowMs - 2 * 3600 * 1000 });
  const r1 = U.selectBestManifest({ candidates: [a, b], cacheRaw, nowMs });
  assert.equal(r1.manifest.version, '1.7.2');
  assert.equal(r1.source, 'cache');
  assert.equal(r1.stale, false);

  // Live catches up to 1.7.2 -> source live
  const r2 = U.selectBestManifest({ candidates: [a, b, newerCached], cacheRaw, nowMs });
  assert.equal(r2.source, 'live');

  // Offline fallback within 7 days => stale:true
  const r3 = U.selectBestManifest({ candidates: [], cacheRaw: JSON.stringify({ manifest: a, fetchedAt: nowMs - 3 * 86400 * 1000 }), nowMs });
  assert.equal(r3.manifest.version, '1.7.0');
  assert.equal(r3.stale, true);

  // Older than 7 days => null
  const r4 = U.selectBestManifest({ candidates: [], cacheRaw: JSON.stringify({ manifest: a, fetchedAt: nowMs - 8 * 86400 * 1000 }), nowMs });
  assert.equal(r4, null);

  // Future fetchedAt > 5min => reject cache
  const r5 = U.selectBestManifest({ candidates: [a], cacheRaw: JSON.stringify({ manifest: b, fetchedAt: nowMs + 60 * 60 * 1000 }), nowMs });
  assert.equal(r5.manifest.version, '1.7.0');
});

test('buildManifestUrls uses fixed static channels with minute bucket and no API domain', () => {
  const urls = U.buildManifestUrls(1_800_000_000_123);
  assert.equal(urls.length, 2);
  assert.ok(urls.some(u => u.startsWith('https://raw.githubusercontent.com/Chhhhhhhhhhhhhhh/naiwa-run/release-meta/update.json?_')));
  assert.ok(urls.some(u => u.startsWith('https://waitaoxiao985.github.io/naiwa-run-official/data/update.json?_')));
  assert.ok(urls.every(u => !u.includes('api.github.com')));
});

test('decideWebUpdate never auto-navigates mid-run or in menu (manual click only, never loops)', () => {
  const cur = 'http://127.0.0.1:8080/naiwa-run/?foo=1&_v=1.6.0';
  assert.deepEqual(U.decideWebUpdate({ localVersion: '1.7.0', remoteVersion: '1.7.0', gameState: 'menu', reloadedFor: null, currentUrl: cur }), { action: 'none' });
  const defer = U.decideWebUpdate({ localVersion: '1.7.0', remoteVersion: '1.8.0', gameState: 'play', reloadedFor: null, currentUrl: cur });
  assert.equal(defer.action, 'defer');
  const prompt = U.decideWebUpdate({ localVersion: '1.7.0', remoteVersion: '1.8.0', gameState: 'menu', reloadedFor: null, currentUrl: cur });
  assert.equal(prompt.action, 'prompt');
  const u = new URL(prompt.url);
  assert.equal(u.searchParams.get('_v'), '1.8.0');
  assert.equal(u.searchParams.get('foo'), '1');
  assert.equal([...u.searchParams.keys()].filter(k => k === '_v').length, 1);
  for (const gs of ['intro', 'pause', 'dying', 'over', 'draft']) {
    assert.equal(U.decideWebUpdate({ localVersion: '1.7.0', remoteVersion: '1.8.0', gameState: gs, reloadedFor: null, currentUrl: cur }).action, 'defer');
  }
});

test('buildUpdateNavigationUrl for web reload preserves query but cleans old _v', () => {
  const u = new URL(U.buildUpdateNavigationUrl('1.9.0', 'https://chhhhhhhhhhhhhhh.github.io/naiwa-run/?seed=42&_v=1.8.0'));
  assert.equal(u.searchParams.get('seed'), '42');
  assert.equal(u.searchParams.get('_v'), '1.9.0');
});
