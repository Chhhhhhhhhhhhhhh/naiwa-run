import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function hashTree(rootDir) {
  const out = {};
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const rel = path.relative(rootDir, full).split(path.sep).join('/');
        out[rel] = sha256File(full);
      }
    }
  }
  walk(rootDir);
  return out;
}

function countOccurrences(text, needle) {
  let count = 0;
  let idx = 0;
  while ((idx = text.indexOf(needle, idx)) !== -1) {
    count += 1;
    idx += needle.length;
  }
  return count;
}

function writeText(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
}

function createFakeTemplate(fakeRepo) {
  const androidDir = path.join(fakeRepo, 'android');
  writeText(path.join(fakeRepo, 'version.json'), JSON.stringify({ version: '9.9.9', versionCode: 909090 }, null, 2) + '\n');

  writeText(
    path.join(androidDir, 'app/src/main/AndroidManifest.xml'),
    [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<manifest xmlns:android="http://schemas.android.com/apk/res/android">',
      '',
      '    <application',
      '        android:allowBackup="true"',
      '        android:label="@string/app_name"',
      '        android:theme="@style/AppTheme">',
      '',
      '        <activity',
      '            android:name=".MainActivity"',
      '            android:exported="true">',
      '        </activity>',
      '',
      '        <provider',
      '            android:name="androidx.core.content.FileProvider"',
      '            android:authorities="${applicationId}.fileprovider"',
      '            android:exported="false"',
      '            android:grantUriPermissions="true">',
      '            <meta-data',
      '                android:name="android.support.FILE_PROVIDER_PATHS"',
      '                android:resource="@xml/file_paths"></meta-data>',
      '        </provider>',
      '    </application>',
      '',
      '    <uses-permission android:name="android.permission.INTERNET" />',
      '</manifest>',
      '',
    ].join('\n'),
  );

  writeText(
    path.join(androidDir, 'app/build.gradle'),
    [
      "apply plugin: 'com.android.application'",
      '',
      'android {',
      '    namespace = "com.getcapacitor.myapp"',
      '    compileSdk = rootProject.ext.compileSdkVersion',
      '    defaultConfig {',
      '        applicationId "com.getcapacitor.app"',
      '        minSdkVersion rootProject.ext.minSdkVersion',
      '        versionCode 1',
      '        versionName "1.0"',
      '    }',
      '    buildTypes {',
      '        release {',
      '            minifyEnabled true',
      "            proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'",
      '        }',
      '    }',
      '}',
      '',
      'dependencies {',
      '    implementation project(":capacitor-android")',
      '}',
      '',
    ].join('\n'),
  );

  writeText(
    path.join(androidDir, 'app/src/main/java/com/getcapacitor/myapp/MainActivity.java'),
    [
      'package com.getcapacitor.myapp;',
      '',
      'import android.os.Bundle;',
      'import com.getcapacitor.BridgeActivity;',
      '',
      'public class MainActivity extends BridgeActivity {',
      '    @Override',
      '    protected void onCreate(Bundle b) {',
      '        super.onCreate(b);',
      '    }',
      '}',
      '',
    ].join('\n'),
  );

  writeText(
    path.join(androidDir, 'variables.gradle'),
    [
      'ext {',
      '    minSdkVersion = 26',
      '    compileSdkVersion = 36',
      '    targetSdkVersion = 36',
      '}',
      '',
    ].join('\n'),
  );

  writeText(
    path.join(androidDir, 'app/src/main/res/values/strings.xml'),
    [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<resources>',
      '    <string name="app_name">奶娃快跑旧名</string>',
      '    <string name="title_activity_main">奶娃快跑旧名</string>',
      '    <string name="package_name">com.getcapacitor.app</string>',
      '    <string name="custom_url_scheme">com.getcapacitor.app</string>',
      '</resources>',
      '',
    ].join('\n'),
  );

  writeText(
    path.join(androidDir, 'app/proguard-rules.pro'),
    '# Add project specific ProGuard rules here.\n',
  );

  writeText(
    path.join(androidDir, 'gradle.properties'),
    'org.gradle.jvmargs=-Xmx1536m\nandroid.useAndroidX=true\n',
  );

  return androidDir;
}

function assertPatchedTree(androidDir, expectedOffset = null) {
  const mainJavaDir = path.join(androidDir, 'app/src/main/java');
  const pluginPath = path.join(mainJavaDir, 'com/naiwa/run/NaiwaNativePlugin.java');
  const mainActivityPath = path.join(mainJavaDir, 'com/naiwa/run/MainActivity.java');

  assert.ok(fs.existsSync(pluginPath), 'copied plugin Java must exist at com/naiwa/run');
  assert.ok(fs.existsSync(mainActivityPath), 'MainActivity.java must be moved to com/naiwa/run');
  assert.ok(
    !fs.existsSync(path.join(mainJavaDir, 'com/getcapacitor/myapp/MainActivity.java')),
    'old MainActivity.java must be removed',
  );
  assert.ok(
    !fs.existsSync(path.join(mainJavaDir, 'com/getcapacitor')),
    'empty old package directories must be pruned',
  );

  const javaSrc = fs.readFileSync(pluginPath, 'utf8');
  assert.ok(javaSrc.includes('package com.naiwa.run;'), 'plugin package must be com.naiwa.run');
  assert.ok(javaSrc.includes('@CapacitorPlugin(name = "NaiwaNative")'), 'plugin annotation name NaiwaNative');
  assert.ok(!javaSrc.includes('updateProgress'), 'legacy updateProgress event must not appear in plugin');
  assert.ok(javaSrc.includes('"updateState"'), 'updateState event name must be used');

  const methodNames = [];
  const methodRe = /@PluginMethod\s*(?:\([^)]*\))?\s*public\s+\w+\s+(\w+)\s*\(/g;
  let m;
  while ((m = methodRe.exec(javaSrc)) !== null) methodNames.push(m[1]);
  assert.equal(countOccurrences(javaSrc, '@PluginMethod'), 7, 'must have exactly 7 @PluginMethod annotations');
  assert.deepStrictEqual(methodNames, [
    'getAppInfo',
    'vibrate',
    'downloadAndInstall',
    'cancelDownload',
    'retryInstall',
    'saveExportText',
    'openInBrowser',
  ]);

  for (const token of [
    'handleOnResume',
    'public void load(',
    'super.load()',
    'MessageDigest.isEqual',
    'canRequestPackageInstalls',
    'FileProvider.getUriForFile',
  ]) {
    assert.ok(javaSrc.includes(token), `plugin Java must contain ${token}`);
  }

  // file_paths.xml
  const expectedPathsXml = fs.readFileSync(path.join(repoRoot, 'mobile-plugin/file_paths.xml'), 'utf8');
  const actualPathsXml = fs.readFileSync(path.join(androidDir, 'app/src/main/res/xml/file_paths.xml'), 'utf8');
  assert.equal(actualPathsXml, expectedPathsXml, 'file_paths.xml must be copied verbatim');
  assert.ok(actualPathsXml.includes('<files-path name="updates" path="updates/" />'));
  assert.ok(actualPathsXml.includes('<cache-path name="exports" path="exports/" />'));

  // Manifest
  const manifest = fs.readFileSync(path.join(androidDir, 'app/src/main/AndroidManifest.xml'), 'utf8');
  const appOpenIdx = manifest.indexOf('<application');
  const appCloseIdx = manifest.indexOf('</application>');
  assert.ok(appOpenIdx !== -1 && appCloseIdx > appOpenIdx, 'manifest must contain <application>...</application>');
  for (const perm of [
    'android.permission.INTERNET',
    'android.permission.REQUEST_INSTALL_PACKAGES',
    'android.permission.VIBRATE',
  ]) {
    assert.equal(countOccurrences(manifest, perm), 1, `${perm} must appear exactly once`);
    assert.ok(manifest.indexOf(perm) < appOpenIdx, `${perm} must be before <application`);
  }
  assert.equal(countOccurrences(manifest, 'androidx.core.content.FileProvider'), 1, 'FileProvider class once');
  assert.equal(countOccurrences(manifest, '<provider'), 1, 'single <provider> declaration');
  assert.equal(countOccurrences(manifest, '<!-- NAIWA_PROVIDER_BEGIN -->'), 1, 'provider begin marker once');
  assert.equal(countOccurrences(manifest, '<!-- NAIWA_PROVIDER_END -->'), 1, 'provider end marker once');
  const provBegin = manifest.indexOf('<!-- NAIWA_PROVIDER_BEGIN -->');
  const provEnd = manifest.indexOf('<!-- NAIWA_PROVIDER_END -->');
  assert.ok(provBegin > appOpenIdx && provEnd < appCloseIdx, 'provider block must be inside <application>');
  const providerBlock = manifest.slice(provBegin, provEnd);
  for (const token of [
    'androidx.core.content.FileProvider',
    '${applicationId}.fileprovider',
    'android:exported="false"',
    'android:grantUriPermissions="true"',
    'android.support.FILE_PROVIDER_PATHS',
    '@xml/file_paths',
  ]) {
    assert.ok(providerBlock.includes(token), `provider block must include ${token}`);
  }

  // MainActivity
  const activitySrc = fs.readFileSync(mainActivityPath, 'utf8');
  assert.ok(activitySrc.includes('package com.naiwa.run;'), 'MainActivity package com.naiwa.run');
  assert.equal(countOccurrences(activitySrc, 'NAIWA_PLUGIN_REGISTER_BEGIN'), 1, 'register marker once');
  assert.equal(countOccurrences(activitySrc, 'registerPlugin(NaiwaNativePlugin.class)'), 1, 'registerPlugin call once');
  const regIdx = activitySrc.indexOf('registerPlugin(NaiwaNativePlugin.class)');
  const superIdx = activitySrc.indexOf('super.onCreate');
  assert.ok(superIdx !== -1, 'MainActivity must call super.onCreate');
  assert.ok(regIdx !== -1 && regIdx < superIdx, 'registerPlugin must be before super.onCreate');
  const onCreateIdx = activitySrc.indexOf('onCreate(');
  assert.ok(onCreateIdx !== -1 && onCreateIdx < regIdx, 'registerPlugin must be inside onCreate');

  // build.gradle
  const gradle = fs.readFileSync(path.join(androidDir, 'app/build.gradle'), 'utf8');
  assert.equal(countOccurrences(gradle, '// NAIWA_PATCH_BEGIN'), 1, 'gradle patch begin once');
  assert.equal(countOccurrences(gradle, '// NAIWA_PATCH_END'), 1, 'gradle patch end once');
  for (const token of [
    'rootDir.parentFile',
    'version.json',
    'JsonSlurper',
    'NAIWA_KEYSTORE_FILE',
    'NAIWA_KEYSTORE_PASSWORD',
    'NAIWA_KEY_ALIAS',
    'NAIWA_KEY_PASSWORD',
    'minifyEnabled false',
    'Missing release signing env for NaiwaRun',
    'naiwaVerifyReleaseSigning',
    'assembleRelease',
    'com.naiwa.run',
  ]) {
    assert.ok(gradle.includes(token), `build.gradle patch must include ${token}`);
  }
  const blockMatch = gradle.match(/\/\/ NAIWA_PATCH_BEGIN[\s\S]*?\/\/ NAIWA_PATCH_END/);
  assert.ok(blockMatch, 'marked gradle block must exist');
  assert.ok(blockMatch[0].includes('909090'), 'fallback versionCode literal present');
  assert.ok(blockMatch[0].includes('9.9.9'), 'fallback versionName literal present');
  if (expectedOffset !== null) {
    assert.ok(
      new RegExp(`\\+\\s*\\(${expectedOffset}\\)`).test(blockMatch[0]),
      `testVersionCodeOffset literal ${expectedOffset} present in versionCode expression`,
    );
  }
  const stripped = blockMatch[0]
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/\/\/[^\n]*/g, '');
  let braceDepth = 0;
  for (const ch of stripped) {
    if (ch === '{') braceDepth += 1;
    if (ch === '}') braceDepth -= 1;
    assert.ok(braceDepth >= 0, 'unbalanced closing brace in gradle patch');
  }
  assert.equal(braceDepth, 0, 'braces must be balanced in gradle patch');

  // variables.gradle
  const vars = fs.readFileSync(path.join(androidDir, 'variables.gradle'), 'utf8');
  for (const [key, val] of [
    ['minSdkVersion', '26'],
    ['compileSdkVersion', '37'],
    ['targetSdkVersion', '37'],
  ]) {
    const re = new RegExp(`${key}\\s*=\\s*${val}(?![\\d.])`, 'g');
    assert.equal((vars.match(re) || []).length, 1, `variables.gradle ${key} must equal ${val} once`);
  }

  // strings.xml
  const stringsXml = fs.readFileSync(path.join(androidDir, 'app/src/main/res/values/strings.xml'), 'utf8');
  assert.ok(/<string\s+name="app_name">奶娃快跑<\/string>/.test(stringsXml), 'app_name must be 奶娃快跑');
  assert.ok(/<string\s+name="title_activity_main">奶娃快跑<\/string>/.test(stringsXml), 'title_activity_main must be 奶娃快跑');
  assert.ok(/<string\s+name="package_name">com\.naiwa\.run<\/string>/.test(stringsXml), 'package_name must be com.naiwa.run');

  // proguard
  const proguard = fs.readFileSync(path.join(androidDir, 'app/proguard-rules.pro'), 'utf8');
  assert.equal(countOccurrences(proguard, '-keep class com.naiwa.run.** { *; }'), 1, 'proguard keep once');
  assert.equal(countOccurrences(proguard, 'NAIWA_PROGUARD_BEGIN'), 1, 'proguard marker once');

  // gradle.properties
  const gradleProps = fs.readFileSync(path.join(androidDir, 'gradle.properties'), 'utf8');
  assert.equal(countOccurrences(gradleProps, 'android.overridePathCheck=true'), 1, 'overridePathCheck once');
}

async function main() {
  const patchModulePath = path.join(repoRoot, 'mobile-plugin/sync-android-patches.mjs');
  assert.ok(fs.existsSync(patchModulePath), 'mobile-plugin/sync-android-patches.mjs must exist');
  assert.ok(fs.existsSync(path.join(repoRoot, 'mobile-plugin/java/NaiwaNativePlugin.java')), 'plugin Java source must exist');
  // v1.8.2 原生更新稳定性硬契约：两份 Java 必须逐字节一致且包含防后台安装拦截/防多实例并发写/416自愈/权限页失败可见等修复
  const pluginJava = fs.readFileSync(path.join(repoRoot, 'mobile-plugin/java/NaiwaNativePlugin.java'), 'utf8');
  const androidJavaPath = path.join(repoRoot, 'android/app/src/main/java/com/naiwa/run/NaiwaNativePlugin.java');
  if (fs.existsSync(androidJavaPath)) {
    assert.equal(sha256File(path.join(repoRoot, 'mobile-plugin/java/NaiwaNativePlugin.java')), sha256File(androidJavaPath), 'mobile-plugin Java and android Java must stay byte-identical');
  }
  for (const needle of [
    'GLOBAL_PART_FILE_LOCK',
    'executor.shutdownNow()',
    'RangeNotSatisfiedException',
    'isValidContentRangeStart(cr, existing)',
    'start == expectedStart',
    'installDeferredUntilForeground',
    'if (!activityForeground)',
    'private boolean launchUnknownSourcesSettings()',
    'if (code == 416)',
  ]) {
    assert.ok(pluginJava.includes(needle), `plugin Java missing v1.8.2 safeguard: ${needle}`);
  }
  assert.ok(fs.existsSync(path.join(repoRoot, 'mobile-plugin/file_paths.xml')), 'file_paths.xml must exist');

  const mod = await import(pathToFileURL(patchModulePath).href);
  assert.equal(typeof mod.applyAndroidPatches, 'function', 'must export applyAndroidPatches function');
  const { applyAndroidPatches } = mod;

  // Scenario 1: MainActivity with existing onCreate(Bundle b)
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'naiwa-t6-contract-'));
  try {
    const fakeAndroid = createFakeTemplate(tmpRoot);
    const opts = {
      repoRoot: tmpRoot,
      androidDir: fakeAndroid,
      testVersionCodeOffset: 7,
      skipIcons: true,
    };

    const summary1 = applyAndroidPatches(opts);
    assert.ok(summary1 && typeof summary1 === 'object', 'applyAndroidPatches must return a summary object');
    assertPatchedTree(fakeAndroid, 7);
    const hashes1 = hashTree(fakeAndroid);

    applyAndroidPatches(opts);
    assertPatchedTree(fakeAndroid, 7);
    const hashes2 = hashTree(fakeAndroid);

    assert.deepStrictEqual(Object.keys(hashes2).sort(), Object.keys(hashes1).sort(), 'same file set after run 2');
    for (const rel of Object.keys(hashes1)) {
      assert.equal(hashes2[rel], hashes1[rel], `byte-identical file after run 2: ${rel}`);
    }

    // Scenario 2: minimal template MainActivity without onCreate override
    const tmpRoot2 = fs.mkdtempSync(path.join(os.tmpdir(), 'naiwa-t6-contract-no-oncreate-'));
    try {
      const fakeAndroid2 = createFakeTemplate(tmpRoot2);
      writeText(
        path.join(fakeAndroid2, 'app/src/main/java/com/getcapacitor/myapp/MainActivity.java'),
        [
          'package com.getcapacitor.myapp;',
          '',
          'import com.getcapacitor.BridgeActivity;',
          '',
          'public class MainActivity extends BridgeActivity {}',
          '',
        ].join('\n'),
      );
      applyAndroidPatches({ repoRoot: tmpRoot2, androidDir: fakeAndroid2, skipIcons: true });
      assertPatchedTree(fakeAndroid2);
      const h2a = hashTree(fakeAndroid2);
      applyAndroidPatches({ repoRoot: tmpRoot2, androidDir: fakeAndroid2, skipIcons: true });
      const h2b = hashTree(fakeAndroid2);
      assert.deepStrictEqual(h2b, h2a, 'no-onCreate template scenario must also be byte-identical');
    } finally {
      fs.rmSync(tmpRoot2, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  console.log('test-contract OK: plugin contract, idempotent patches, manifest, MainActivity, build.gradle verified.');
}

main().catch((err) => {
  console.error('test-contract FAILED:', err && err.stack ? err.stack : err);
  process.exit(1);
});
