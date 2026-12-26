import test from 'node:test';
import assert from 'node:assert/strict';
import { buildUpdateManifest, formatSha256Sums, extractNotesFromBody } from '../scripts/make-update-manifest.mjs';
import { upsertPackagesBlock, buildPackagesMarkdownBlock, computeSha512Base64 } from '../scripts/publish-release-pipeline.mjs';
import { normalizeReleases, stripMarkdownToText } from '../scripts/publish-release-meta.mjs';

const shaA = 'a'.repeat(64);
const shaB = 'b'.repeat(64);

test('buildUpdateManifest binds URLs to tag, computes versionCode and sizes', () => {
  const m = buildUpdateManifest({
    tag: 'v1.7.0',
    releaseBody: '- 新增导演狂欢模式\n- 修复存档性能\n',
    windowsInfo: { sha256: shaA.toUpperCase(), size: 98765432 },
    androidInfo: { sha256: shaB, size: 23456789 },
    publishedAt: '2026-12-26T12:00:00.000Z',
  });
  assert.equal(m.version, '1.7.0');
  assert.equal(m.versionCode, 1007000);
  assert.equal(m.windows.sha256, shaA);
  assert.equal(m.windows.url, 'https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/download/v1.7.0/NaiwaRun-Setup.exe');
  assert.equal(m.android.url, 'https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/download/v1.7.0/NaiwaRun.apk');
  assert.ok(m.notes.length >= 2);
  assert.throws(() => buildUpdateManifest({
    tag: 'bad-tag',
    windowsInfo: { sha256: shaA, size: 1 },
    androidInfo: { sha256: shaB, size: 1 },
  }));
  assert.match(formatSha256Sums(shaA, shaB), new RegExp(`^${shaA}  NaiwaRun-Setup.exe`));
});

test('upsertPackagesBlock is idempotent and preserves original notes', () => {
  const m = buildUpdateManifest({
    tag: 'v1.7.0',
    notes: ['亮点'],
    windowsInfo: { sha256: shaA, size: 5000000 },
    androidInfo: { sha256: shaB, size: 5000000 },
  });
  const block = buildPackagesMarkdownBlock(m);
  const once = upsertPackagesBlock('# 原始说明\n\n保留这行', block);
  const twice = upsertPackagesBlock(once, block);
  assert.equal(once, twice);
  assert.match(twice, /保留这行/);
  assert.match(twice, /NaiwaRun-Setup\.exe/);
  assert.equal(computeSha512Base64(Buffer.from('abc')).length, 88);
});

test('release-meta normalization never leaks drafts or prereleases', () => {
  const list = normalizeReleases([
    { tag_name: 'v2.0.0', draft: true, body: 'secret draft' },
    { tag_name: 'v1.9.0-rc1', prerelease: true },
    { tag_name: 'v1.7.0', name: '导演版', body: '## 亮点\n**超棒** [链接](https://example.com)', published_at: '2026-12-26T00:00:00Z', html_url: 'https://github.com/x/y/releases/tag/v1.7.0', assets: [{ name: 'NaiwaRun.apk', size: 123, browser_download_url: 'https://example.com/a' }] },
  ]);
  assert.equal(list.length, 1);
  assert.equal(list[0].tag, 'v1.7.0');
  assert.equal(list[0].body.includes('secret'), false);
  assert.ok(!stripMarkdownToText('## A **B**').includes('**'));
  assert.ok(extractNotesFromBody('# 标题\n- 第一条\n- 第二条').includes('第一条'));
});
