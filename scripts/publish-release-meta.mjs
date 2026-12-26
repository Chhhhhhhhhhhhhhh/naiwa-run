import fs from 'node:fs';
import { gh } from './ensure-draft-release.mjs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const REPO = 'Chhhhhhhhhhhhhhh/naiwa-run';
const BRANCH = 'release-meta';

export function stripMarkdownToText(markdown) {
  return String(markdown || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/[*`]/g, '')
    .replace(/\r?\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 6000);
}

export function normalizeReleases(rawList) {
  const list = Array.isArray(rawList) ? rawList : [];
  return list
    .filter(r => r && !r.draft && !r.prerelease)
    .map(r => ({
      tag: String(r.tag_name || ''),
      name: String(r.name || r.tag_name || ''),
      publishedAt: r.published_at || r.created_at || '',
      body: stripMarkdownToText(r.body || ''),
      htmlUrl: r.html_url || '',
      assets: (Array.isArray(r.assets) ? r.assets : [])
        .filter(a => a && typeof a.name === 'string')
        .map(a => ({ name: a.name, size: Number(a.size) || 0, browser_download_url: a.browser_download_url })),
    }))
    .slice(0, 15);
}

function apiJson(method, endpoint, bodyObj) {
  const args = ['api', '-X', method, endpoint];
  if (bodyObj !== undefined) {
    args.push('--input', '-');
    const r = gh(args, { input: JSON.stringify(bodyObj) });
    return r.stdout ? JSON.parse(r.stdout) : {};
  }
  const r = gh(args);
  return r.stdout ? JSON.parse(r.stdout) : {};
}

function ensureBranch() {
  const ref = gh(['api', `repos/${REPO}/git/ref/heads/${BRANCH}`], { allowFail: true });
  if (ref.status === 0) return;
  const blob = apiJson('POST', `repos/${REPO}/git/blobs`, {
    content: Buffer.from('奶娃快跑静态更新元数据分支（由 CI 自动维护）\n', 'utf8').toString('base64'),
    encoding: 'base64',
  });
  const tree = apiJson('POST', `repos/${REPO}/git/trees`, {
    tree: [{ path: 'README.md', mode: '100644', type: 'blob', sha: blob.sha }],
  });
  const commit = apiJson('POST', `repos/${REPO}/git/commits`, { message: 'chore: init release-meta branch', tree: tree.sha, parents: [] });
  apiJson('POST', `repos/${REPO}/git/refs`, { ref: `refs/heads/${BRANCH}`, sha: commit.sha });
}

function putContent(pathInRepo, contentText, message) {
  const ep = `repos/${REPO}/contents/${pathInRepo}`;
  let existingSha = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const cur = gh(['api', `${ep}?ref=${BRANCH}`], { allowFail: true });
    if (cur.status === 0) {
      try { existingSha = JSON.parse(cur.stdout).sha || null; } catch { existingSha = null; }
    } else {
      existingSha = null;
    }
    const payload = {
      message,
      content: Buffer.from(contentText, 'utf8').toString('base64'),
      branch: BRANCH,
      committer: { name: 'github-actions[bot]', email: '41898282+github-actions[bot]@users.noreply.github.com' },
    };
    if (existingSha) payload.sha = existingSha;
    const r = gh(['api', '-X', 'PUT', ep, '--input', '-'], { input: JSON.stringify(payload), allowFail: true });
    if (r.status === 0) return true;
    if (attempt === 2) throw new Error(`写入 ${pathInRepo} 到 ${BRANCH} 失败: ${r.stderr.slice(0, 400)}`);
  }
  return false;
}

export function publishReleaseMeta({ manifestPath }) {
  const manifestText = fs.readFileSync(manifestPath, 'utf8');
  JSON.parse(manifestText);
  ensureBranch();
  putContent('update.json', manifestText, `chore: update update.json to ${JSON.parse(manifestText).tag}`);
  const rawReleases = apiJson('GET', `repos/${REPO}/releases?per_page=20`);
  const releasesDoc = JSON.stringify({ updatedAt: new Date().toISOString(), releases: normalizeReleases(rawReleases) }, null, 2) + '\n';
  putContent('releases.json', releasesDoc, 'chore: refresh releases.json');
  return { branch: BRANCH };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const i = process.argv.indexOf('--manifest');
  try {
    const r = publishReleaseMeta({ manifestPath: i >= 0 ? process.argv[i + 1] : path.resolve('update.json') });
    console.log('Published release-meta:', JSON.stringify(r));
  } catch (e) { console.error(e.message); process.exit(1); }
}
