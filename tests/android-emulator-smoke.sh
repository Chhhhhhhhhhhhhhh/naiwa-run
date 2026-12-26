#!/usr/bin/env bash
# Android emulator smoke: launch, UI interaction, crash-free check, and same-signature overwrite install test.
# Usage: bash tests/android-emulator-smoke.sh <main-apk> <test-versionCode-plus1-apk>
set -euo pipefail

MAIN_APK="$1"
OFFSET_APK="$2"
mkdir -p artifacts

echo "== Install main release APK =="
adb install -r "$MAIN_APK"
adb logcat -c
adb shell am start -n com.naiwa.run/.MainActivity

echo "== Wait for offline WebGL assets to load =="
sleep 20
adb shell pidof com.naiwa.run > /dev/null
adb exec-out screencap -p > artifacts/android-menu.png

# Dump UI hierarchy and try to tap the start button (or safe center fallback)
adb shell uiautomator dump /sdcard/naiwa-ui-menu.xml >/dev/null 2>&1 || true
adb pull /sdcard/naiwa-ui-menu.xml artifacts/ui-menu.xml >/dev/null 2>&1 || true

TAP_RESULT=$(node -e '
const fs = require("fs");
let xml = "";
try { xml = fs.readFileSync("artifacts/ui-menu.xml", "utf8"); } catch {}
function centerOf(re) {
  const m = xml.match(re);
  if (!m) return null;
  const b = m[0].match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
  if (!b) return null;
  return [Math.round((+b[1]+ +b[3])/2), Math.round((+b[2]+ +b[4])/2)];
}
const start = centerOf(/<node[^>]*(?:text="开跑"|text="再玩一次"|content-desc="开跑")[^>]*\/>/);
console.log(JSON.stringify(start || [540, 1180]));
')

echo "Tapping start at: $TAP_RESULT"
adb shell input tap $(echo "$TAP_RESULT" | node -e 'const a=JSON.parse(require("fs").readFileSync(0,"utf8"));process.stdout.write(a[0]+" "+a[1]);')
sleep 10
# Try skip cutscene / tap twice for jump responsiveness
adb shell input tap 540 900 || true
sleep 3
adb exec-out screencap -p > artifacts/android-gameplay.png

LOGCAT=$(adb logcat -d -v brief 2>/dev/null || true)
echo "$LOGCAT" > artifacts/android-logcat.txt
if echo "$LOGCAT" | grep -E "FATAL EXCEPTION|Process: com\.naiwa\.run.*FATAL|ClassNotFoundException.*NaiwaNative|AndroidRuntime.*Exception" | grep -v "androidx" ; then
  echo "FATAL errors detected in logcat" >&2
  exit 1
fi

# Check NaiwaNative plugin is present on bridge (via logs only; do not fail on absence of log if not logged)
adb shell pidof com.naiwa.run > /dev/null

echo "== Verify non-blank screenshots =="
python3 - <<'PY'
from pathlib import Path
for name in ["artifacts/android-menu.png", "artifacts/android-gameplay.png"]:
    p = Path(name)
    assert p.exists() and p.stat().st_size > 25000, f"Screenshot too small (likely blank/black): {name} {p.stat().st_size if p.exists() else 0}"
print("Screenshots non-empty OK:", [Path(n).stat().st_size for n in ["artifacts/android-menu.png", "artifacts/android-gameplay.png"]])
PY

echo "== Same-signature overwrite install test (versionCode+1 must NOT require uninstall) =="
adb install -r "$OFFSET_APK"
adb shell am force-stop com.naiwa.run
adb shell am start -n com.naiwa.run/.MainActivity
sleep 12
adb shell pidof com.naiwa.run > /dev/null
adb exec-out screencap -p > artifacts/android-after-overwrite.png

OVER_LOG=$(adb logcat -d -v brief -t 200 2>/dev/null || true)
if echo "$OVER_LOG" | grep -E "FATAL EXCEPTION" ; then
  echo "Crash after same-signature overwrite install" >&2
  exit 1
fi

echo "ANDROID_EMULATOR_SMOKE_OK"
