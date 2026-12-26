import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

function findBuildToolsDir(sdkHome) {
  const btRoot = path.join(sdkHome, 'build-tools');
  const dirs = fs.readdirSync(btRoot).filter(n => n.startsWith('37')).sort();
  if (!dirs.length) throw new Error('未安装 build-tools 37.x');
  return path.join(btRoot, dirs[dirs.length - 1]);
}

export function normalizeFingerprint(fp) {
  return String(fp || '').replace(/[^0-9a-fA-F]/g, '').toLowerCase();
}

export function parseBadging(text, expected) {
  const pkgMatch = String(text).match(/package: name='([^']+)' versionCode='([^']+)'(?: versionMajor='[^']*')? versionSdk='[^']*'/) || String(text).match(/package: name='([^']+)' versionCode='([^']+)'[^']*versionName='([^']+)'/);
  const vnMatch = String(text).match(/versionName='([^']+)'/);
  const vcMatch = String(text).match(/versionCode='([^']+)'/);
  const nameMatch = String(text).match(/name='([^']+)' versionCode=/);
  if (pkgMatch) {
    if (pkgMatch[1] !== expected.packageName) throw new Error(`APK 包名不符: ${pkgMatch[1]}`);
  } else if (nameMatch) {
    if (nameMatch[1] !== expected.packageName) throw new Error(`APK 包名不符: ${nameMatch[1]}`);
  }
  if (!vcMatch || Number(vcMatch[1]) !== expected.versionCode) throw new Error(`APK versionCode 不符: ${vcMatch?.[1]} != ${expected.versionCode}`);
  if (!vnMatch || vnMatch[1] !== expected.versionName) throw new Error(`APK versionName 不符: ${vnMatch?.[1]} != ${expected.versionName}`);
  const labelMatch = String(text).match(/application-label(?:-zh-CN)?:'([^']+)'/);
  if (labelMatch && labelMatch[1] !== '奶娃快跑') throw new Error(`APK 应用名不符: ${labelMatch[1]}`);
}

export function verifyAndroidArtifact({ apkPath, expectedSha256Cert }) {
  const sdkHome = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (!sdkHome) throw new Error('未设置 ANDROID_HOME');
  const btDir = findBuildToolsDir(sdkHome);
  const apksigner = path.join(btDir, process.platform === 'win32' ? 'apksigner.bat' : 'apksigner');
  const aapt2 = path.join(btDir, process.platform === 'win32' ? 'aapt2.exe' : 'aapt2');

  const runBin = (bin, args) => {
    const r = process.platform === 'win32' && bin.endsWith('.bat')
      ? spawnSync('cmd.exe', ['/d', '/c', bin, ...args], { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 })
      : spawnSync(bin, args, { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
    if (r.status !== 0) throw new Error(`${path.basename(bin)} 失败(${r.status}): ${r.stderr || r.stdout}`);
    return r.stdout || '';
  };

  const verifyOut = runBin(apksigner, ['verify', '--verbose', '--print-certs', apkPath]);
  const certMatches = [...verifyOut.matchAll(/SHA-256 digest:\s*([0-9a-fA-F:]+)/g)].map(m => normalizeFingerprint(m[1]));
  if (!certMatches.length) throw new Error('未从 apksigner 输出中读取到证书 SHA-256');
  const normalizedExpected = normalizeFingerprint(expectedSha256Cert);
  if (normalizedExpected && !certMatches.includes(normalizedExpected)) {
    throw new Error(`APK 签名证书指纹与发布密钥不符! got=${certMatches[0]} expected=${normalizedExpected}`);
  }

  const manifest = JSON.parse(fs.readFileSync(path.resolve('version.json'), 'utf8'));
  const badging = runBin(aapt2, ['dump', 'badging', apkPath]);
  parseBadging(badging, { packageName: 'com.naiwa.run', versionCode: manifest.versionCode, versionName: manifest.version });

  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(apkPath)).digest('hex');
  const info = { versionName: manifest.version, versionCode: manifest.versionCode, certSha256: certMatches[0], apkSha256: sha256, size: fs.statSync(apkPath).size };
  fs.writeFileSync(path.resolve('artifacts', 'package-info.json'), JSON.stringify(info, null, 2) + '\n');
  fs.writeFileSync(path.resolve('artifacts', 'signing-cert.txt'), verifyOut, 'utf8');
  console.log('APK verified OK:', JSON.stringify(info));
  return info;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const apk = process.argv[2] || path.resolve('artifacts', 'NaiwaRun.apk');
  try {
    verifyAndroidArtifact({ apkPath: apk, expectedSha256Cert: process.env.EXPECTED_CERT_SHA256 || '' });
  } catch (e) { console.error(e.message); process.exit(1); }
}
