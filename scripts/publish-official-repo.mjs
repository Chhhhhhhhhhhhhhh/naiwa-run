import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { syncSiteData } from '../packaging/official-scripts/sync-site-data.mjs';

const OWNER = 'waitaoxiao985';
const REPO = 'naiwa-run-official';
const FULL = `${OWNER}/${REPO}`;

function run(cmd, args, { cwd, allowFail = false, input, env } = {}) {
  const r = spawnSync(cmd, args, { cwd, input, env: env || process.env, encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
  if (r.status !== 0 && !allowFail) {
    throw new Error(`${cmd} ${args.join(' ')} 失败(${r.status}): ${(r.stderr || r.stdout || '').slice(0, 800)}`);
  }
  return { status: r.status ?? 1, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim() };
}

function copyDirManual(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const s = path.join(srcDir, ent.name);
    const d = path.join(destDir, ent.name);
    if (ent.isDirectory()) copyDirManual(s, d);
    else if (ent.isFile()) fs.copyFileSync(s, d);
  }
}

function ghToken() {
  if (process.env.GH_TOKEN || process.env.GITHUB_TOKEN) return process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  return run('gh', ['auth', 'token']).stdout;
}

export async function publishOfficialRepo({ repoRoot = process.cwd(), workDir, push = true, waitPages = false } = {}) {
  const root = path.resolve(repoRoot);
  const token = ghToken();
  const exists = run('gh', ['api', `repos/${FULL}`], { allowFail: true }).status === 0;
  if (!exists) {
    run('gh', ['repo', 'create', FULL, '--public', '--description', '奶娃快跑官方网站 · Windows / Android 下载与自动更新']);
  }

  // Configure Pages build_type=workflow & Actions write permissions via REST (idempotent)
  const pagesGet = run('gh', ['api', `repos/${FULL}/pages`], { allowFail: true });
  if (pagesGet.status !== 0) {
    run('gh', ['api', '-X', 'POST', `repos/${FULL}/pages`, '--input', '-'], { input: JSON.stringify({ build_type: 'workflow' }) });
  } else {
    run('gh', ['api', '-X', 'PUT', `repos/${FULL}/pages`, '--input', '-'], { input: JSON.stringify({ build_type: 'workflow' }) });
  }
  run('gh', ['api', '-X', 'PUT', `repos/${FULL}/actions/permissions/workflow`, '--input', '-'], {
    input: JSON.stringify({ default_workflow_permissions: 'write', can_approve_pull_request_reviews: false }),
  });

  const dir = path.resolve(workDir || path.join(root, '.tmp', 'official-site-repo'));
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'site'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.github', 'workflows'), { recursive: true });

  copyDirManual(path.join(root, 'website'), path.join(dir, 'site'));
  // Exclude website local test artifacts from deployed site
  const siteTests = path.join(dir, 'site', 'tests');
  if (fs.existsSync(siteTests)) fs.rmSync(siteTests, { recursive: true, force: true });

  fs.copyFileSync(path.join(root, 'packaging', 'workflows', 'site-pages.yml'), path.join(dir, '.github', 'workflows', 'pages.yml'));
  fs.copyFileSync(path.join(root, 'packaging', 'official-scripts', 'sync-site-data.mjs'), path.join(dir, 'scripts', 'sync-site-data.mjs'));
  fs.writeFileSync(path.join(dir, 'README.md'), `# 奶娃快跑官方网站\n\nhttps://${OWNER}.github.io/${REPO}/\n\n由 GitHub Pages 自动部署；游戏源码与安装包位于 [Chhhhhhhhhhhhhhh/naiwa-run](https://github.com/Chhhhhhhhhhhhhhh/naiwa-run)。\n`, 'utf8');
  fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules/\n', 'utf8');

  // Initial static mirror data (token-authenticated so it works immediately)
  try {
    if (!process.env.GH_TOKEN && !process.env.GITHUB_TOKEN) process.env.GH_TOKEN = token;
    await syncSiteData({ siteDir: path.join(dir, 'site') });
  } catch (e) {
    console.warn('Initial sync-site-data warning:', e.message);
  }

  run('git', ['init', '-b', 'main'], { cwd: dir });
  run('git', ['config', 'user.name', 'waitaoxiao985'], { cwd: dir });
  run('git', ['config', 'user.email', '257253333+waitaoxiao985@users.noreply.github.com'], { cwd: dir });
  run('git', ['add', '-A'], { cwd: dir });
  run('git', ['commit', '-m', `site: deploy official website (${new Date().toISOString()})`], { cwd: dir });

  if (push) {
    const remoteUrl = `https://github.com/${FULL}.git`;
    const authHeader = Buffer.from(`x-access-token:${token}`).toString('base64');
    const pushRes = run('git', ['-c', `http.extraheader=AUTHORIZATION: basic ${authHeader}`, 'push', '--force', remoteUrl, 'main:main'], { cwd: dir });
    if (pushRes.status !== 0) throw new Error(`推送官网仓库失败: ${pushRes.stderr}`);

    for (let attempt = 0; attempt < 8; attempt++) {
      const wRun = run('gh', ['workflow', 'run', 'pages.yml', '--repo', FULL, '--ref', 'main'], { allowFail: true });
      if (wRun.status === 0) break;
      await new Promise(r => setTimeout(r, 3000));
      if (attempt === 7) throw new Error(`触发官网 pages.yml 失败: ${wRun.stderr}`);
    }
    // Wait for run to appear and complete
    let runId = null;
    for (let i = 0; i < 20 && !runId; i++) {
      await new Promise(r => setTimeout(r, 3000));
      const list = run('gh', ['run', 'list', '--repo', FULL, '--workflow', 'pages.yml', '--branch', 'main', '--limit', '1', '--json', 'databaseId,createdAt'], { allowFail: true });
      if (list.status === 0) {
        try { runId = JSON.parse(list.stdout)?.[0]?.databaseId || null; } catch {}
      }
    }
    if (runId) {
      console.log(`Official Pages workflow run: ${runId}`);
      const w = run('gh', ['run', 'watch', String(runId), '--repo', FULL, '--exit-status', '--interval', '10'], { timeout: 600000 });
      if (w.status !== 0) throw new Error(`官网 Pages workflow 失败:\n${w.stderr}\n${w.stdout.slice(-1500)}`);
    }
  }
  return { url: `https://${OWNER}.github.io/${REPO}/`, dir };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  publishOfficialRepo({ repoRoot: process.cwd(), waitPages: true })
    .then(r => console.log('Official site published:', r.url))
    .catch(e => { console.error(e.message || e); process.exit(1); });
}
