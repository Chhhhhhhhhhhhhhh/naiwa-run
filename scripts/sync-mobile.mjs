import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const MOBILE_ROOT_FILES = [
  'index.html', 'style.css', 'boot.js', 'game.js', 'models.js', 'home-stage.js',
  'audio.js', 'achievements.js', 'shop.js', 'director-core.js', 'track-safety.js',
  'save-system.js', 'version.js', 'platform.js', 'director.js', 'update-client.js',
  'version.json',
];

export function copyWebAssetsToMobileDist(repoRoot) {
  const srcRoot = path.resolve(repoRoot);
  const destDir = path.join(srcRoot, 'mobile-dist');
  fs.mkdirSync(destDir, { recursive: true });
  for (const name of MOBILE_ROOT_FILES) {
    const src = path.join(srcRoot, name);
    if (!fs.existsSync(src)) throw new Error(`缺少移动端运行文件: ${name}`);
    fs.copyFileSync(src, path.join(destDir, name));
  }
  for (const dir of ['vendor', 'assets']) {
    const src = path.join(srcRoot, dir);
    if (!fs.existsSync(src)) throw new Error(`缺少移动端资源目录: ${dir}`);
    fs.cpSync(src, path.join(destDir, dir), { recursive: true, force: true });
  }
  return destDir;
}

export async function runMobileSync({ repoRoot = process.cwd(), skipCapSync = false } = {}) {
  const root = path.resolve(repoRoot);
  copyWebAssetsToMobileDist(root);
  const capBinDir = path.join(root, 'node_modules', '@capacitor', 'cli', 'bin');
  const capCli = ['capacitor', 'cap.js', 'cap'].map(n => path.join(capBinDir, n)).find(p => fs.existsSync(p));
  if (!capCli) throw new Error('未找到 Capacitor CLI 入口文件 (bin/capacitor)');
  const androidDir = path.join(root, 'android');
  if (!fs.existsSync(androidDir)) {
    if (!fs.existsSync(capCli)) throw new Error('未安装 @capacitor/cli');
    const add = spawnSync(process.execPath, [capCli, 'add', 'android'], { cwd: root, stdio: 'inherit', windowsHide: true });
    if (add.status !== 0) throw new Error('cap add android 失败');
  }
  if (!skipCapSync) {
    const sync = spawnSync(process.execPath, [capCli, 'sync', 'android'], { cwd: root, stdio: 'inherit', windowsHide: true });
    if (sync.status !== 0) throw new Error(`cap sync android 失败 (exit ${sync.status})`);
  }
  const patchMod = await import(pathToFileURL(path.join(root, 'mobile-plugin', 'sync-android-patches.mjs')).href);
  const versionInfo = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
  const offset = Number(process.env.NAIWA_TEST_VERSION_CODE_OFFSET || 0) || 0;
  await patchMod.applyAndroidPatches({
    repoRoot: root,
    androidDir,
    versionCode: versionInfo.versionCode,
    versionName: versionInfo.version,
    testVersionCodeOffset: offset,
  });
  return { androidDir, mobileDist: path.join(root, 'mobile-dist') };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const skipCapSync = process.argv.includes('--skip-cap-sync');
  runMobileSync({ skipCapSync }).then(r => console.log('Mobile sync OK:', r.androidDir)).catch(err => {
    console.error(err.message || err);
    process.exit(1);
  });
}
