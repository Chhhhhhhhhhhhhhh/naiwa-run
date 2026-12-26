import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import crypto from 'node:crypto';

const SOURCE_REPO = 'Chhhhhhhhhhhhhhh/naiwa-run';
const OFFICIAL_REPO = 'waitaoxiao985/naiwa-run-official';
const WORKFLOW = 'release-packages.yml';

function run(cmd, args, { allowFail = false, timeout } = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024, timeout });
  if (r.status !== 0 && !allowFail) {
    throw new Error(`${cmd} ${args.slice(0, 3).join(' ')} 失败(${r.status}): ${(r.stderr || r.stdout || '').slice(0, 600)}`);
  }
  return { status: r.status ?? 1, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim() };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function findRunForTag(tag) {
  for (let attempt = 0; attempt < 12; attempt++) {
    const list = run('gh', [
      'run', 'list', '--repo', SOURCE_REPO, '--workflow', WORKFLOW,
      '--branch', tag, '--event', 'push', '--limit', '10',
      '--json', 'databaseId,headBranch,event,status,createdAt,url',
    ], { allowFail: true });
    if (list.status === 0) {
      const arr = JSON.parse(list.stdout || '[]');
      const match = arr.find(x => x.headBranch === tag) || arr[0];
      if (match) return match;
    }
    const disp = run('gh', [
      'run', 'list', '--repo', SOURCE_REPO, '--workflow', WORKFLOW,
      '--event', 'workflow_dispatch', '--limit', '10',
      '--json', 'databaseId,displayTitle,status,createdAt,url',
    ], { allowFail: true });
    if (disp.status === 0) {
      const arr = JSON.parse(disp.stdout || '[]');
      const m = arr.find(x => String(x.displayTitle || '').includes(tag));
      if (m) return m;
    }
    if (attempt === 4) {
      console.log(`未在 ${attempt * 5}s 内发现 tag ${tag} 的自动构建 run，手动触发 workflow_dispatch 兜底...`);
      run('gh', ['workflow', 'run', WORKFLOW, '--repo', SOURCE_REPO, '-f', `tag=${tag}`]);
    }
    await sleep(5000);
  }
  throw new Error(`找不到 ${tag} 对应的 ${WORKFLOW} workflow run`);
}

export async function watchReleasePackages(tag) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error(`非法 tag: ${tag}`);
  const runInfo = await findRunForTag(tag);
  console.log(`Watching workflow run ${runInfo.databaseId} (${runInfo.url})`);
  run('gh', ['run', 'watch', String(runInfo.databaseId), '--repo', SOURCE_REPO, '--exit-status', '--interval', '20'], { timeout: 1000 * 60 * 90 });
  const view = JSON.parse(run('gh', ['run', 'view', String(runInfo.databaseId), '--repo', SOURCE_REPO, '--json', 'conclusion,status,url']).stdout);
  if (view.conclusion !== 'success') throw new Error(`构建 workflow 未成功: ${view.conclusion} (${view.url})`);

  // Confirm release is published non-draft with all 6 assets
  const rel = JSON.parse(run('gh', ['api', `repos/${SOURCE_REPO}/releases/tags/${tag}`]).stdout);
  if (rel.draft) throw new Error(`CI 成功后 Release ${tag} 仍是 draft！`);
  const assetNames = new Set((rel.assets || []).map(a => a.name));
  for (const required of ['NaiwaRun-Setup.exe', 'NaiwaRun-Setup.exe.blockmap', 'latest.yml', 'NaiwaRun.apk', 'update.json', 'SHA256SUMS.txt']) {
    if (!assetNames.has(required)) throw new Error(`正式 Release 缺少资产: ${required}`);
  }

  // Trigger official Pages workflow immediately so data/update.json refreshes (raw release-meta already live)
  run('gh', ['workflow', 'run', 'pages.yml', '--repo', OFFICIAL_REPO, '--ref', 'main'], { allowFail: true });
  return { runId: runInfo.databaseId, url: view.url, releaseUrl: rel.html_url, tag: rel.tag_name };
}

export function downloadAndVerifyReleaseFiles(tag, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const repo = SOURCE_REPO;
  const downloadAsset = name => {
    run('gh', ['release', 'download', tag, '--repo', repo, '--pattern', name, '--dir', outDir, '--clobber']);
    const fp = path.join(outDir, name);
    if (!fs.existsSync(fp)) throw new Error(`下载后未找到文件: ${fp}`);
    return fp;
  };
  const manifestPath = downloadAsset('update.json');
  downloadAsset('latest.yml');
  downloadAsset('SHA256SUMS.txt');
  downloadAsset('NaiwaRun-Setup.exe');
  downloadAsset('NaiwaRun.apk');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const verify = (fileName, entry) => {
    const bytes = fs.readFileSync(path.join(outDir, fileName));
    const sha = crypto.createHash('sha256').update(bytes).digest('hex');
    if (sha !== String(entry.sha256).toLowerCase()) throw new Error(`${fileName} SHA-256 不匹配: ${sha} != ${entry.sha256}`);
    if (bytes.length !== entry.size) throw new Error(`${fileName} 文件大小不匹配`);
    return sha;
  };
  const winSha = verify('NaiwaRun-Setup.exe', manifest.windows);
  const apkSha = verify('NaiwaRun.apk', manifest.android);
  return { outDir, manifest, winSha, apkSha };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const args = process.argv.slice(2);
  const ti = args.indexOf('--tag');
  const tag = ti >= 0 ? args[ti + 1] : '';
  watchReleasePackages(tag).then(r => {
    console.log('Release packages published:', JSON.stringify(r));
    if (args.includes('--download')) {
      const outDir = path.resolve('dist-artifacts', tag);
      const v = downloadAndVerifyReleaseFiles(tag, outDir);
      console.log('Downloaded & verified SHA-256:', JSON.stringify({ outDir: v.outDir, winSha: v.winSha, apkSha: v.apkSha }));
    }
  }).catch(e => { console.error(e.message || e); process.exit(1); });
}
