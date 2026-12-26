import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { buildUpdateManifest, formatSha256Sums } from './make-update-manifest.mjs';
import { publishReleaseMeta } from './publish-release-meta.mjs';

const OWNER = 'Chhhhhhhhhhhhhhh';
const REPO = 'naiwa-run';
const FULL = `${OWNER}/${REPO}`;
const SITE_URL = 'https://waitaoxiao985.github.io/naiwa-run-official/';
const PLAY_URL = 'https://chhhhhhhhhhhhhhh.github.io/naiwa-run/';

function apiFetch(method, endpoint, token, body) {
  return fetch(`https://api.github.com${endpoint}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

async function uploadAssetViaRest(releaseId, filePath, token) {
  const fileName = path.basename(filePath);
  const assets = await (await apiFetch('GET', `/repos/${FULL}/releases/${releaseId}/assets?per_page=100`, token)).json();
  const existing = Array.isArray(assets) ? assets.find(a => a.name === fileName) : null;
  if (existing) {
    const del = await apiFetch('DELETE', `/repos/${FULL}/releases/assets/${existing.id}`, token);
    if (!del.ok && del.status !== 404) throw new Error(`删除旧资产 ${fileName} 失败 ${del.status}`);
  }
  const buf = fs.readFileSync(filePath);
  const uploadUrl = `https://uploads.github.com/repos/${FULL}/releases/${releaseId}/assets?name=${encodeURIComponent(fileName)}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(uploadUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' },
      body: buf,
    });
    if (r.ok) {
      const data = await r.json();
      return data;
    }
    if (r.status === 422) {
      const curAssets = await (await apiFetch('GET', `/repos/${FULL}/releases/${releaseId}/assets?per_page=100`, token)).json();
      const dup = (curAssets || []).find(a => a.name === fileName);
      if (dup) {
        await apiFetch('DELETE', `/repos/${FULL}/releases/assets/${dup.id}`, token);
        continue;
      }
    }
    const text = await r.text();
    if (attempt === 2) throw new Error(`上传资产 ${fileName} 失败(${r.status}): ${text.slice(0, 300)}`);
    await new Promise(res => setTimeout(res, 3000));
  }
  throw new Error(`上传资产 ${fileName} 重试耗尽`);
}

async function downloadAssetBuffer(assetId, token) {
  const r2 = await fetch(`https://api.github.com/repos/${FULL}/releases/assets/${assetId}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/octet-stream', 'X-GitHub-Api-Version': '2022-11-28' },
  });
  if (!r2.ok) throw new Error(`回读资产失败 ${assetId}: HTTP ${r2.status}`);
  return Buffer.from(await r2.arrayBuffer());
}

export function computeSha512Base64(buf) {
  return crypto.createHash('sha512').update(buf).digest('base64');
}

export function buildPackagesMarkdownBlock(manifest) {
  const tag = manifest.tag;
  const releasePage = `https://github.com/${FULL}/releases/tag/${tag}`;
  return [
    '<!-- NAIWA_PACKAGES_START -->',
    '---',
    '',
    '### 📦 安装包一键下载（已支持游戏内自动更新）',
    '',
    `- 💻 **Windows 10/11 64位安装包**：[下载 ${manifest.windows.fileName}](${manifest.windows.url})（约 ${(manifest.windows.size / 1048576).toFixed(1)} MB）`,
    `- 🤖 **Android 安装包**：[下载 ${manifest.android.fileName}](${manifest.android.url})（约 ${(manifest.android.size / 1048576).toFixed(1)} MB，Android 8.0+）`,
    `- 🌐 **在线网页版（免安装）**：[立即开跑](${PLAY_URL})`,
    `- 🏠 **游戏官网**：[${SITE_URL}](${SITE_URL})`,
    '',
    '> **Windows 首次运行**：安装包未购买商业代码签名证书，若出现蓝色 SmartScreen 提示，点击「更多信息」→「仍要运行」即可。安装后游戏会在后台自动检查并下载后续更新，一键重启安装。',
    '>',
    '> **Android 安装与升级**：首次安装请在系统提示中允许“安装未知应用”；后续新版本可直接在应用内下载校验并通过系统安装器覆盖升级（**请勿先卸载旧版**，卸载会清空本地存档）。安装前应用会自动核对 SHA-256、包名与签名证书指纹。',
    '',
    `SHA-256（Windows）：\`${manifest.windows.sha256}\`  `,
    `SHA-256（Android）：\`${manifest.android.sha256}\``,
    '',
    `Release 页面：${releasePage}`,
    '<!-- NAIWA_PACKAGES_END -->',
  ].join('\n');
}

export function upsertPackagesBlock(body, block) {
  const re = /<!-- NAIWA_PACKAGES_START -->[\s\S]*?<!-- NAIWA_PACKAGES_END -->/;
  const clean = String(body || '');
  if (re.test(clean)) return clean.replace(re, block);
  return clean.trimEnd() + '\n\n' + block + '\n';
}

export async function publishReleasePipeline({ tag, artifactsDir }) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error(`非法 tag: ${tag}`);
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  if (!token) throw new Error('缺少 GH_TOKEN');

  const winExe = path.join(artifactsDir, 'NaiwaRun-Setup.exe');
  const blockmap = path.join(artifactsDir, 'NaiwaRun-Setup.exe.blockmap');
  const latestYml = path.join(artifactsDir, 'latest.yml');
  const apkFile = path.join(artifactsDir, 'NaiwaRun.apk');
  for (const f of [winExe, blockmap, latestYml, apkFile]) {
    if (!fs.existsSync(f) || fs.statSync(f).size === 0) throw new Error(`缺少待发布产物: ${f}`);
  }

  // Step 1: ensure draft exists
  const ensure = spawnSync(process.execPath, [path.resolve('scripts/ensure-draft-release.mjs'), '--tag', tag], { encoding: 'utf8', env: { ...process.env, GH_TOKEN: token } });
  if (ensure.status !== 0) throw new Error(`ensure-draft 失败: ${ensure.stderr}`);
  const relList = await (await apiFetch('GET', `/repos/${FULL}/releases?per_page=50`, token)).json();
  const rel = Array.isArray(relList) ? relList.find(x => x.tag_name === tag) : null;
  if (!rel) throw new Error(`找不到 ${tag} 对应的草稿 Release`);
  if (!rel.draft) throw new Error(`Release ${tag} 已公开，拒绝覆盖`);

  // Step 2: build manifest & SHA256SUMS locally
  const winBuf = fs.readFileSync(winExe);
  const apkBuf = fs.readFileSync(apkFile);
  const sha256Hex = buf => crypto.createHash('sha256').update(buf).digest('hex');
  const manifest = buildUpdateManifest({
    tag,
    releaseBody: rel.body || '',
    windowsInfo: { sha256: sha256Hex(winBuf), size: winBuf.length },
    androidInfo: { sha256: sha256Hex(apkBuf), size: apkBuf.length },
  });
  const outDir = artifactsDir;
  fs.writeFileSync(path.join(outDir, 'update.json'), JSON.stringify(manifest, null, 2) + '\n');
  fs.writeFileSync(path.join(outDir, 'SHA256SUMS.txt'), formatSha256Sums(manifest.windows.sha256, manifest.android.sha256));

  // Step 3: upload 6 files to draft
  const files = ['NaiwaRun-Setup.exe', 'NaiwaRun-Setup.exe.blockmap', 'latest.yml', 'NaiwaRun.apk', 'update.json', 'SHA256SUMS.txt'];
  const uploadedIds = {};
  for (const name of files) {
    const data = await uploadAssetViaRest(rel.id, path.join(outDir, name), token);
    uploadedIds[name] = data.id;
  }

  // Verify remote asset list + sha512 in latest.yml + sha256 in remote update.json
  const relAssets = await (await apiFetch('GET', `/repos/${FULL}/releases/${rel.id}/assets?per_page=100`, token)).json();
  const names = new Set(relAssets.map(a => a.name));
  for (const f of files) if (!names.has(f)) throw new Error(`远端草稿缺少资产: ${f}`);
  const ymlText = (await downloadAssetBuffer(uploadedIds['latest.yml'], token)).toString('utf8');
  const expectedSha512 = computeSha512Base64(winBuf);
  if (!ymlText.includes(expectedSha512)) throw new Error('远端 latest.yml 的 sha512 与本地 EXE 不一致！');
  const remoteManifest = JSON.parse((await downloadAssetBuffer(uploadedIds['update.json'], token)).toString('utf8'));
  if (remoteManifest.windows.sha256 !== manifest.windows.sha256 || remoteManifest.android.sha256 !== manifest.android.sha256) {
    throw new Error('远端 update.json SHA-256 与本地不一致！');
  }

  // Step 4: atomic publish (draft=false, prerelease=false, make_latest="true")
  const pubRes = await apiFetch('PATCH', `/repos/${FULL}/releases/${rel.id}`, token, { draft: false, prerelease: false, make_latest: 'true' });
  if (!pubRes.ok) throw new Error(`原子公开 Release 失败: HTTP ${pubRes.status} ${(await pubRes.text()).slice(0, 300)}`);
  const published = await pubRes.json();
  if (published.draft) throw new Error('公开后 Release 仍为 draft');

  // Step 5: update release notes body with download block
  const body = upsertPackagesBlock(rel.body || '', buildPackagesMarkdownBlock(manifest));
  const editRes = await apiFetch('PATCH', `/repos/${FULL}/releases/${rel.id}`, token, { body });
  if (!editRes.ok) throw new Error(`更新 Release 正文失败: HTTP ${editRes.status}`);

  // Step 6: publish release-meta branch via Contents API
  publishReleaseMeta({ manifestPath: path.join(outDir, 'update.json') });

  // Step 7: GitHub step summary
  const summary = [
    '## 🎉 奶娃快跑安装包已原子发布',
    '',
    `版本：**${tag}**`,
    '',
    '| 文件 | 大小 | SHA-256 / 说明 |',
    '| --- | ---: | --- |',
    `| NaiwaRun-Setup.exe | ${(manifest.windows.size / 1048576).toFixed(2)} MB | \`${manifest.windows.sha256}\` |`,
    `| NaiwaRun.apk | ${(manifest.android.size / 1048576).toFixed(2)} MB | \`${manifest.android.sha256}\` |`,
    '',
    `- Release：${published.html_url}`,
    `- 官网：${SITE_URL}`,
    `- latest.yml：${manifest.windows.url.replace(/NaiwaRun-Setup\.exe$/, 'latest.yml')}`,
    `- release-meta raw：https://raw.githubusercontent.com/${FULL}/release-meta/update.json`,
    '',
  ].join('\n');
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary, 'utf8');
  console.log(summary);
  return { tag, htmlUrl: published.html_url };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const args = process.argv.slice(2);
  const tag = args[args.indexOf('--tag') + 1] || '';
  const dir = args.includes('--dir') ? path.resolve(args[args.indexOf('--dir') + 1]) : path.resolve('dist-all');
  publishReleasePipeline({ tag, artifactsDir: dir }).then(() => process.exit(0)).catch(e => { console.error(e.message || e); process.exit(1); });
}
