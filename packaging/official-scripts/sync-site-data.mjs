import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const REPO_API = 'https://api.github.com/repos/Chhhhhhhhhhhhhhh/naiwa-run';
const REQUIRED_ASSETS = ['update.json', 'latest.yml', 'NaiwaRun.apk', 'NaiwaRun-Setup.exe'];

function authHeaders(extra = {}) {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';
  return {
    'Accept': 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'naiwa-official-site-sync',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...extra,
  };
}

function stripMarkdown(md) {
  return String(md || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/[*`]/g, '')
    .replace(/\r?\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 6000);
}

async function fetchJson(url) {
  const r = await fetch(url, { headers: authHeaders(), signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`请求失败 ${r.status}: ${url}`);
  return r.json();
}

async function fetchAssetJson(asset) {
  const r = await fetch(asset.url, { headers: authHeaders({ Accept: 'application/octet-stream' }), signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`下载资产 update.json 失败 ${r.status}`);
  return r.json();
}

export function isValidManifest(m) {
  try {
    if (!m || m.schema !== 1 || typeof m.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(m.version)) return false;
    if (m.tag !== `v${m.version}`) return false;
    const [a, b, c] = m.version.split('.').map(Number);
    if (m.versionCode !== a * 1000000 + b * 1000 + c) return false;
    const base = `https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/download/${m.tag}`;
    return m.windows?.fileName === 'NaiwaRun-Setup.exe' &&
      m.android?.fileName === 'NaiwaRun.apk' &&
      m.windows.url === `${base}/NaiwaRun-Setup.exe` &&
      m.android.url === `${base}/NaiwaRun.apk` &&
      /^[0-9a-f]{64}$/.test(m.windows.sha256 || '') &&
      /^[0-9a-f]{64}$/.test(m.android.sha256 || '') &&
      Number.isSafeInteger(m.windows.size) && m.windows.size > 1000000 &&
      Number.isSafeInteger(m.android.size) && m.android.size > 1000000;
  } catch { return false; }
}

export async function syncSiteData({ siteDir = path.resolve('site') } = {}) {
  fs.mkdirSync(path.join(siteDir, 'data'), { recursive: true });
  const releases = await fetchJson(`${REPO_API}/releases?per_page=30`);
  const publicReleases = (Array.isArray(releases) ? releases : []).filter(r => !r.draft && !r.prerelease);

  const releaseDoc = {
    updatedAt: new Date().toISOString(),
    releases: publicReleases.slice(0, 15).map(r => ({
      tag: String(r.tag_name || ''),
      name: String(r.name || r.tag_name || ''),
      publishedAt: r.published_at || r.created_at || '',
      body: stripMarkdown(r.body || ''),
      htmlUrl: r.html_url || '',
      assets: (r.assets || []).filter(a => typeof a.name === 'string').map(a => ({
        name: a.name, size: Number(a.size) || 0, browser_download_url: a.browser_download_url,
      })),
    })),
  };
  fs.writeFileSync(path.join(siteDir, 'data', 'releases.json'), JSON.stringify(releaseDoc, null, 2) + '\n', 'utf8');

  const complete = publicReleases.find(r => {
    const names = new Set((r.assets || []).map(a => a.name));
    return REQUIRED_ASSETS.every(n => names.has(n));
  });

  const updatePath = path.join(siteDir, 'data', 'update.json');
  if (complete) {
    const asset = complete.assets.find(a => a.name === 'update.json');
    const manifest = await fetchAssetJson(asset);
    if (!isValidManifest(manifest)) throw new Error(`Release ${complete.tag_name} 的 update.json 校验未通过`);
    delete manifest.sample;
    fs.writeFileSync(updatePath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    return { version: manifest.version, tag: manifest.tag, releasesCount: releaseDoc.releases.length };
  }

  // 尚无包含安装包四件套的正式 Release：保留当前可用本地 update.json（不写入会 404 的新链接）
  let current = null;
  try { current = JSON.parse(fs.readFileSync(updatePath, 'utf8')); } catch {}
  if (!current || !current.version) {
    current = {
      schema: 1,
      version: '1.7.0',
      versionCode: 1007000,
      tag: 'v1.7.0',
      publishedAt: new Date().toISOString(),
      sample: true,
      notes: ['首个含安装包版本正在准备发布，可先体验在线网页版。'],
      releaseUrl: 'https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases',
      web: { version: '1.7.0', url: 'https://chhhhhhhhhhhhhhh.github.io/naiwa-run/' },
      windows: { fileName: 'NaiwaRun-Setup.exe', url: 'https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases', sha256: '0'.repeat(64), size: 1 },
      android: { fileName: 'NaiwaRun.apk', versionCode: 1007000, url: 'https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases', sha256: '0'.repeat(64), size: 1 },
    };
    fs.writeFileSync(updatePath, JSON.stringify(current, null, 2) + '\n', 'utf8');
  }
  return { version: null, fallbackVersion: current.version, releasesCount: releaseDoc.releases.length };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const i = process.argv.indexOf('--site');
  syncSiteData({ siteDir: i >= 0 ? process.argv[i + 1] : path.resolve('site') })
    .then(r => console.log('Site data synced:', JSON.stringify(r)))
    .catch(e => { console.error(e.message); process.exit(1); });
}
