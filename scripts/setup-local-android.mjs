import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const repoRoot = process.cwd();
const tmpDir = path.join(repoRoot, '.tmp');
fs.mkdirSync(tmpDir, { recursive: true });

const TOOLS_DIR = 'E:\\naiwa-toolchains';
const JDK_DIR = path.join(TOOLS_DIR, 'jdk-21');
const DL_DIR = path.join(TOOLS_DIR, 'downloads');
const SDK_DIR = 'E:\\Android\\Sdk';

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { stdio: 'pipe', encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, windowsHide: true, ...opts });
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr && res.status !== 0) process.stderr.write(res.stderr);
  if (res.status !== 0) throw new Error(`命令失败(${res.status}): ${cmd} ${args.join(' ')}`);
}

function runCapture(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, windowsHide: true, ...opts });
  if (res.status !== 0) throw new Error(`命令失败(${res.status}): ${cmd} ${args.join(' ')}\n${res.stderr || res.stdout || ''}`);
  return res.stdout || '';
}

function curlDownload(url, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  run('curl.exe', ['-L', '--fail', '--retry', '3', '--retry-delay', '3', '-o', dest, url]);
  if (!fs.existsSync(dest) || fs.statSync(dest).size < 1024 * 1024) throw new Error(`下载文件异常过小: ${dest}`);
}

function safeRemoveDir(target, allowedParent) {
  const resolved = path.resolve(target);
  const parent = path.resolve(allowedParent);
  if (!resolved.startsWith(parent + path.sep)) throw new Error(`拒绝删除非预期路径: ${resolved}`);
  if (fs.existsSync(resolved)) fs.rmSync(resolved, { recursive: true, force: true });
}

// 1. Temurin JDK 21 portable
const javaExe = path.join(JDK_DIR, 'bin', 'java.exe');
const keytoolExe = path.join(JDK_DIR, 'bin', 'keytool.exe');
if (!fs.existsSync(javaExe) || !fs.existsSync(keytoolExe)) {
  console.log('[setup-android] Downloading Temurin JDK 21...');
  const zipPath = path.join(DL_DIR, 'temurin-jdk21.zip');
  const extractDir = path.join(TOOLS_DIR, 'jdk21-extract');
  curlDownload('https://api.adoptium.net/v3/binary/latest/21/ga/windows/x64/jdk/hotspot/normal/eclipse', zipPath);
  safeRemoveDir(extractDir, TOOLS_DIR);
  fs.mkdirSync(extractDir, { recursive: true });
  run('tar.exe', ['-xf', zipPath, '-C', extractDir]);
  const inner = fs.readdirSync(extractDir).map(n => path.join(extractDir, n)).find(p => fs.existsSync(path.join(p, 'bin', 'java.exe')));
  if (!inner) throw new Error('解压 JDK 后未找到 bin/java.exe');
  safeRemoveDir(JDK_DIR, TOOLS_DIR);
  fs.renameSync(inner, JDK_DIR);
}
console.log('[setup-android] JDK 21:', runCapture(javaExe, ['-version']).trim() || runCapture(javaExe, ['-version']));

const env = {
  ...process.env,
  JAVA_HOME: JDK_DIR,
  ANDROID_HOME: SDK_DIR,
  ANDROID_SDK_ROOT: SDK_DIR,
  Path: `${path.join(JDK_DIR, 'bin')};${path.join(SDK_DIR, 'platform-tools')};${process.env.Path || process.env.PATH}`
};

function sdkmanager(args) {
  const bat = path.join(SDK_DIR, 'cmdline-tools', 'latest', 'bin', 'sdkmanager.bat');
  const res = spawnSync('cmd.exe', ['/d', '/c', bat, ...args], { env, input: 'y\n'.repeat(500), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  if (res.error) throw new Error(`sdkmanager 启动异常: ${res.error.message}`);
  if (res.stdout) process.stdout.write(res.stdout.slice(-8000));
  if (res.stderr) process.stderr.write(res.stderr.slice(-4000));
  if (res.status !== 0) throw new Error(`sdkmanager 失败(${res.status}): ${args.join(' ')}`);
  return res.stdout || '';
}

const sdkmanagerBat = path.join(SDK_DIR, 'cmdline-tools', 'latest', 'bin', 'sdkmanager.bat');
if (!fs.existsSync(sdkmanagerBat)) {
  console.log('[setup-android] Resolving Android command-line tools URL...');
  let html = '';
  try {
    html = runCapture('curl.exe', ['-sSL', '--retry', '2', 'https://developer.android.com/studio'], { encoding: 'utf8' });
  } catch (e) { console.warn('读取 Android Studio 页面失败，使用回退版本号:', e.message); }
  const m = html.match(/commandlinetools-win-(\d+)_latest\.zip/);
  const fileName = m ? m[0] : 'commandlinetools-win-13114758_latest.zip';
  const zipUrl = `https://dl.google.com/android/repository/${fileName}`;
  const zipPath = path.join(DL_DIR, fileName);
  console.log('[setup-android] Downloading', zipUrl);
  curlDownload(zipUrl, zipPath);
  const extractDir = path.join(DL_DIR, 'cmdline-extract');
  safeRemoveDir(extractDir, DL_DIR);
  fs.mkdirSync(extractDir, { recursive: true });
  run('tar.exe', ['-xf', zipPath, '-C', extractDir]);
  const inner = path.join(extractDir, 'cmdline-tools');
  if (!fs.existsSync(path.join(inner, 'bin', 'sdkmanager.bat'))) throw new Error('cmdline-tools 解压结构异常');
  fs.mkdirSync(path.join(SDK_DIR, 'cmdline-tools'), { recursive: true });
  safeRemoveDir(path.join(SDK_DIR, 'cmdline-tools', 'latest'), path.join(SDK_DIR, 'cmdline-tools'));
  fs.renameSync(inner, path.join(SDK_DIR, 'cmdline-tools', 'latest'));
}

console.log('[setup-android] Accepting licenses & querying build-tools 37...');
sdkmanager(['--licenses']);
const listOut = sdkmanager(['--list']);
const btVersions = [...new Set([...listOut.matchAll(/build-tools;(37\.\d+\.\d+)(?!\S)/g)].map(m => m[1]))];
btVersions.sort((a, b) => {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2];
});
const bestBt = btVersions[btVersions.length - 1] || '37.0.0';
const platIds = [...new Set([...listOut.matchAll(/(platforms;android-37\.\d+)(?![\d.\w])/g)].map(m => m[1]).filter(id => !/beta|rc/i.test(id)))];
if (!platIds.includes('platforms;android-37.0')) platIds.push('platforms;android-37.0');
console.log('[setup-android] Installing platform-tools, ' + platIds.join(', ') + ', build-tools;' + bestBt);
sdkmanager(['platform-tools', ...platIds, `build-tools;${bestBt}`]);

const installedPlatDir = [...platIds].reverse().map(id => path.join(SDK_DIR, 'platforms', id.replace('platforms;', ''))).find(p => fs.existsSync(path.join(p, 'android.jar')));
for (const required of [javaExe, sdkmanagerBat]) {
  if (!fs.existsSync(required)) throw new Error(`安装后缺少必要文件: ${required}`);
}
if (!installedPlatDir) throw new Error('安装后未找到任何 android-37.* 平台的 android.jar');
fs.writeFileSync(path.join(tmpDir, 'android-env.json'), JSON.stringify({
  javaHome: JDK_DIR,
  androidHome: SDK_DIR,
  buildTools: bestBt,
  platformDir: installedPlatDir,
  installedAt: new Date().toISOString(),
}, null, 2));
fs.writeFileSync(path.join(tmpDir, 'android-sdk-ready'), 'ok\n');
console.log('[setup-android] READY', JSON.stringify({ JDK_DIR, SDK_DIR, bestBt, platformDir: installedPlatDir }));
