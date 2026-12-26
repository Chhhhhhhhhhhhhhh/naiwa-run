import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const REPO_OWNER = 'Chhhhhhhhhhhhhhh';
export const REPO_NAME = 'naiwa-run';
export const WIN_FILE = 'NaiwaRun-Setup.exe';
export const APK_FILE = 'NaiwaRun.apk';
export const VERSION_CODE_RE = /^\d+\.\d+\.\d+$/;

export function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

export function semverParts(v) {
  const s = String(v || '').trim().replace(/^v/, '');
  if (!VERSION_CODE_RE.test(s)) throw new Error(`非法版本号: ${v}`);
  return s.split('.').map(Number);
}

export function versionCodeOf(v) {
  const [a, b, c] = semverParts(v);
  return a * 1000000 + b * 1000 + c;
}

export function extractNotesFromBody(body) {
  const lines = String(body || '').split(/\r?\n/);
  const out = [];
  for (const raw of lines) {
    const line = raw.replace(/<!--.*?-->/g, '').trim();
    if (!line || line.startsWith('<!--') || line.startsWith('#') || line.startsWith('![')) continue;
    if (line.startsWith('NaiwaRun-') || line.startsWith('http')) continue;
    const cleaned = line.replace(/^(?:[-*•]+|\d+[.、)])\s*/, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*`]/g, '').trim();
    if (cleaned.length >= 2 && !out.includes(cleaned)) out.push(cleaned.slice(0, 120));
    if (out.length >= 8) break;
  }
  return out.length ? out : ['导演狂欢版全新上线：街道异变、三选一祝福与主动梗技能。'];
}

export function buildUpdateManifest({ tag, notes, releaseBody, windowsInfo, androidInfo, publishedAt }) {
  const version = semverParts(tag).join('.');
  const realTag = `v${version}`;
  const base = `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/download/${realTag}`;
  const winSha = String(windowsInfo.sha256 || '').toLowerCase();
  const apkSha = String(androidInfo.sha256 || '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(winSha) || !/^[0-9a-f]{64}$/.test(apkSha)) throw new Error('SHA-256 格式非法');
  const cleanNotes = Array.isArray(notes) && notes.length ? notes.slice(0, 8).map(n => String(n).slice(0, 160)) : extractNotesFromBody(releaseBody);
  return {
    schema: 1,
    version,
    versionCode: versionCodeOf(version),
    tag: realTag,
    publishedAt: publishedAt || new Date().toISOString(),
    minSupportedVersion: '1.0.0',
    notes: cleanNotes,
    releaseUrl: `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/tag/${realTag}`,
    web: { version, url: `https://${REPO_OWNER.toLowerCase()}.github.io/${REPO_NAME}/` },
    windows: {
      fileName: WIN_FILE,
      url: `${base}/${WIN_FILE}`,
      sha256: winSha,
      size: windowsInfo.size,
    },
    android: {
      fileName: APK_FILE,
      versionCode: versionCodeOf(version),
      url: `${base}/${APK_FILE}`,
      sha256: apkSha,
      size: androidInfo.size,
    },
  };
}

export function formatSha256Sums(winSha, apkSha) {
  return `${winSha.toLowerCase()}  ${WIN_FILE}\n${apkSha.toLowerCase()}  ${APK_FILE}\n`;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const args = process.argv.slice(2);
  const tagIdx = args.indexOf('--tag');
  const tag = tagIdx >= 0 ? args[tagIdx + 1] : '';
  const dirIdx = args.indexOf('--dir');
  const dir = dirIdx >= 0 ? path.resolve(args[dirIdx + 1]) : process.cwd();
  if (!tag) { console.error('Usage: node scripts/make-update-manifest.mjs --tag vX.Y.Z [--dir artifactsDir]'); process.exit(1); }
  const winPath = path.join(dir, WIN_FILE);
  const apkPath = path.join(dir, APK_FILE);
  for (const p of [winPath, apkPath]) if (!fs.existsSync(p)) { console.error(`缺少产物: ${p}`); process.exit(1); }
  const winSha = sha256File(winPath);
  const apkSha = sha256File(apkPath);
  let releaseBody = '';
  try {
    const r = nodeSpawnSync('gh', ['release', 'view', tag, '--repo', `${REPO_OWNER}/${REPO_NAME}`, '--json', 'body'], { encoding: 'utf8', windowsHide: true });
    if (r.status === 0) releaseBody = JSON.parse(r.stdout).body || '';
  } catch {}
  const manifest = buildUpdateManifest({
    tag,
    releaseBody,
    windowsInfo: { sha256: winSha, size: fs.statSync(winPath).size },
    androidInfo: { sha256: apkSha, size: fs.statSync(apkPath).size },
  });
  fs.writeFileSync(path.join(dir, 'update.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'SHA256SUMS.txt'), formatSha256Sums(winSha, apkSha), 'utf8');
  console.log(`Generated update.json & SHA256SUMS.txt for ${manifest.tag}`);
}

import { spawnSync as nodeSpawnSync } from 'node:child_process';
