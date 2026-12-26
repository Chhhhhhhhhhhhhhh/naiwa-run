import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const exeName = `${pkg.build?.productName || '奶娃快跑'}.exe`;
const distDir = path.join(rootDir, 'dist-desktop');
const outDir = path.join(rootDir, '.tmp', 'desktop-smoke');
fs.mkdirSync(outDir, { recursive: true });

function runSmoke(exePath, label) {
  if (!fs.existsSync(exePath)) throw new Error(`[${label}] 找不到可执行文件: ${exePath}`);
  const smokeJson = path.join(outDir, `${label}.json`);
  if (fs.existsSync(smokeJson)) fs.rmSync(smokeJson);
  return new Promise((resolve, reject) => {
    const childEnv = { ...process.env, NAIWA_SMOKE_OUT: smokeJson };
    // 宿主若是 Electron 应用（如某些 Agent 宿主）会继承 ELECTRON_RUN_AS_NODE=1，必须清除，否则打包的 Electron 会以纯 Node 模式秒退
    delete childEnv.ELECTRON_RUN_AS_NODE;
    const child = spawn(exePath, [], {
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: false,
    });
    let log = '';
    child.stdout?.on('data', d => { log += d.toString(); });
    child.stderr?.on('data', d => { log += d.toString(); });
    const timer = setTimeout(() => {
      try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
      reject(new Error(`[${label}] 冒烟超时强杀。\n${log.slice(-2000)}`));
    }, 105000);
    child.on('exit', code => {
      clearTimeout(timer);
      let data = null;
      try { data = JSON.parse(fs.readFileSync(smokeJson, 'utf8')); } catch (e) {
        reject(new Error(`[${label}] 未生成有效 smoke JSON (exit ${code}): ${e.message}\n${log.slice(-2000)}`));
        return;
      }
      console.log(`[${label}] smoke result:`, JSON.stringify(data));
      if (code !== 0 || !data.ok) reject(new Error(`[${label}] 自检未通过: ${JSON.stringify(data)}`));
      else resolve(data);
    });
  });
}

async function main() {
  const unpackedExe = path.join(distDir, 'win-unpacked', exeName);
  await runSmoke(unpackedExe, 'win-unpacked');

  const setupExe = path.join(distDir, 'NaiwaRun-Setup.exe');
  if (!fs.existsSync(setupExe)) throw new Error(`找不到 NSIS 安装包: ${setupExe}`);
  const installDir = path.join(process.env.RUNNER_TEMP && /^[A-Za-z]:\\[^ ]+$/.test(process.env.RUNNER_TEMP) ? process.env.RUNNER_TEMP : 'E:\\naiwa-smoke-tmp', 'naiwa-install-test');
  const cleanDir = path.resolve(installDir);
  if (fs.existsSync(cleanDir)) fs.rmSync(cleanDir, { recursive: true, force: true });

  // NSIS silent install: /D must be the last argument and unquoted; use spawn (not cmd) with verbatim handling
  await new Promise((resolve, reject) => {
    const child = spawn(setupExe, ['/S', `/D=${cleanDir}`], { stdio: 'ignore', windowsHide: false });
    const timer = setTimeout(() => {
      try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
      reject(new Error('NSIS 静默安装超时'));
    }, 180000);
    child.on('exit', code => {
      clearTimeout(timer);
      if (code !== 0 && code !== null) reject(new Error(`NSIS 安装器返回非零退出码 ${code}`));
      else resolve();
    });
  });

  // NSIS forks a child and exits early sometimes — poll up to 60s for installed exe
  const installedExe = path.join(cleanDir, exeName);
  for (let i = 0; i < 60 && !fs.existsSync(installedExe); i++) {
    await new Promise(r => setTimeout(r, 1000));
  }
  if (!fs.existsSync(installedExe)) throw new Error(`静默安装后未找到 ${installedExe}`);

  try {
    await runSmoke(installedExe, 'installed-nsis');
  } finally {
    const uninstaller = path.join(cleanDir, 'Uninstall 奶娃快跑.exe');
    const altUninstall = fs.existsSync(uninstaller) ? uninstaller : fs.readdirSync(cleanDir).map(n => path.join(cleanDir, n)).find(p => /^uninstall.*\.exe$/i.test(path.basename(p)));
    if (altUninstall && fs.existsSync(altUninstall)) {
      spawnSync(altUninstall, ['/S'], { timeout: 120000, windowsHide: false });
      await new Promise(r => setTimeout(r, 4000));
    }
  }
  console.log('DESKTOP_PACKAGED_SMOKE_OK');
}

main().catch(err => { console.error(err.message || err); process.exit(1); });
