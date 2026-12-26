import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { versionCodeFor, syncVersionFiles } from '../scripts/sync-version.mjs';

test('versionCodeFor follows major*1e6 + minor*1e3 + patch and validates semver', () => {
  assert.equal(versionCodeFor('1.7.0'), 1007000);
  assert.equal(versionCodeFor('v1.6.1'), 1006001);
  assert.equal(versionCodeFor('2.12.34'), 2012034);
  assert.throws(() => versionCodeFor('1.2'), /版本号/);
  assert.throws(() => versionCodeFor('1.1000.0'), /范围/);
});

test('syncVersionFiles writes package.json/version.json/version.js atomically and supports --check', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'naiwa-ver-'));
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'naiwa-run', version: '1.6.0', custom: { keep: true } }, null, 2) + '\n');
    const res = syncVersionFiles(dir, 'v1.7.0', { check: false });
    assert.equal(res.version, '1.7.0');
    assert.equal(res.versionCode, 1007000);
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    assert.equal(pkg.version, '1.7.0');
    assert.deepEqual(pkg.custom, { keep: true });
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'version.json'), 'utf8')), { version: '1.7.0', versionCode: 1007000 });
    const vjs = fs.readFileSync(path.join(dir, 'version.js'), 'utf8');
    assert.match(vjs, /window\.NAIWA_VERSION = "1\.7\.0"/);
    assert.match(vjs, /window\.NAIWA_VERSION_CODE = 1007000/);
    assert.doesNotThrow(() => syncVersionFiles(dir, '1.7.0', { check: true }));
    fs.writeFileSync(path.join(dir, 'version.json'), '{"version":"1.6.0","versionCode":1006000}');
    assert.throws(() => syncVersionFiles(dir, '1.7.0', { check: true }), /不一致/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
