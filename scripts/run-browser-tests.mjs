import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export function runBrowserSuites({ repoRoot = process.cwd(), suites } = {}) {
  const root = path.resolve(repoRoot);
  const list = suites || [
    'tests/browser/director.spec.mjs',
    'tests/browser/update-web.spec.mjs',
    'tests/browser/touch-gesture.spec.mjs',
    'tests/browser/stability-regression.spec.mjs',
    'tests/browser/asset-self-heal.spec.mjs',
    'tests/browser/perf-optimizations.spec.mjs',
  ].filter(rel => fs.existsSync(path.join(root, rel)));

  if (!list.length) throw new Error('没有找到任何浏览器测试套件（tests/browser/*.spec.mjs）');

  const failed = [];
  for (const rel of list) {
    console.log(`\n=== Running browser suite: ${rel} ===`);
    const env = {
      ...process.env,
      PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH || (fs.existsSync('E:\\playwright-browsers') ? 'E:\\playwright-browsers' : undefined),
    };
    const r = spawnSync(process.execPath, [path.join(root, rel)], {
      cwd: root,
      stdio: 'inherit',
      env,
      timeout: 20 * 60 * 1000,
    });
    if (r.status !== 0) failed.push(rel);
  }
  if (failed.length) {
    console.error('失败的浏览器测试套件:', failed.join(', '));
    process.exitCode = 1;
    throw new Error(`Browser suites failed: ${failed.join(', ')}`);
  }
  console.log(`All ${list.length} browser suites passed.`);
  return true;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  try { runBrowserSuites(); } catch { process.exit(1); }
}
