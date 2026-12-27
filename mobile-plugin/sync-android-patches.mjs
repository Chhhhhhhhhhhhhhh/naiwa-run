import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PERMISSIONS = [
  'android.permission.INTERNET',
  'android.permission.REQUEST_INSTALL_PACKAGES',
  'android.permission.VIBRATE',
  'android.permission.ACCESS_NETWORK_STATE',
];

const DEFAULT_STYLES_XML = [
  '<?xml version="1.0" encoding="utf-8"?>',
  '<resources>',
  '',
  '    <!-- Base application theme. -->',
  '    <style name="AppTheme" parent="Theme.AppCompat.DayNight.NoActionBar">',
  '        <!-- Customize your theme here. -->',
  '        <item name="colorPrimary">@color/colorPrimary</item>',
  '        <item name="colorPrimaryDark">@color/colorPrimaryDark</item>',
  '        <item name="colorAccent">@color/colorAccent</item>',
  '    </style>',
  '',
  '    <style name="AppTheme.NoActionBar" parent="Theme.AppCompat.DayNight.NoActionBar">',
  '        <item name="windowActionBar">false</item>',
  '        <item name="windowNoTitle">true</item>',
  '        <item name="android:background">@null</item>',
  '    </style>',
  '',
  '',
  '    <style name="AppTheme.NoActionBarLaunch" parent="Theme.SplashScreen">',
  '        <item name="android:background">@drawable/splash</item>',
  '    </style>',
  '</resources>',
  '',
].join('\n');

function patchStylesXml(rawXml) {
  const source = rawXml == null || String(rawXml).trim() === '' ? DEFAULT_STYLES_XML : String(rawXml);
  let xml = normalizeLf(source).replace(
    /Theme\.AppCompat\.DayNight\.NoActionBar/g,
    'Theme.AppCompat.NoActionBar',
  );
  const styleRe = /<style\b[^>]*\bname="(AppTheme(?:\.NoActionBar)?)"[^>]*>[\s\S]*?<\/style>/g;
  return xml.replace(styleRe, (block) => {
    const out = block.replace(
      /(<style\b[^>]*\bparent\s*=\s*")[^"]*(")/,
      '$1Theme.AppCompat.NoActionBar$2',
    );
    const closeIdx = out.lastIndexOf('</style>');
    if (closeIdx < 0) return out;
    const beforeClose = out.slice(0, closeIdx);
    const body = beforeClose.replace(/\s+$/, '');
    const closeIndentMatch = beforeClose.match(/\n([ \t]*)$/);
    const closeIndent = closeIndentMatch ? closeIndentMatch[1] : '    ';
    const itemIndentMatch = body.match(/\n([ \t]*)<item\b/);
    const itemIndent = itemIndentMatch ? itemIndentMatch[1] : closeIndent + '    ';
    const wantedAttrs = ['android:windowLightStatusBar', 'android:windowLightNavigationBar'];
    let insertions = '';
    for (const attr of wantedAttrs) {
      const attrRe = new RegExp('<item\\b[^>]*\\bname="' + escapeRegExp(attr) + '"');
      if (!attrRe.test(body)) {
        insertions += `${itemIndent}<item name="${attr}">false</item>\n`;
      }
    }
    if (!insertions) return out;
    return `${body}\n${insertions}${closeIndent}</style>${out.slice(closeIdx + '</style>'.length)}`;
  });
}

function writeIfChanged(filePath, content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
  if (fs.existsSync(filePath)) {
    const existing = fs.readFileSync(filePath);
    if (existing.equals(buf)) return false;
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, buf);
  return true;
}

function normalizeLf(text) {
  return text.replace(/\r\n/g, '\n');
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function escapeXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeGroovyDoubleQuoted(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

function findFilesNamed(rootDir, fileName) {
  const found = [];
  if (!fs.existsSync(rootDir)) return found;
  const stack = [rootDir];
  while (stack.length > 0) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile() && entry.name === fileName) found.push(full);
    }
  }
  return found.sort((a, b) => a.localeCompare(b));
}

function findMatchingBrace(text, openBraceIdx) {
  let depth = 0;
  for (let i = openBraceIdx; i < text.length; i++) {
    const ch = text[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

// Remove XML elements (self-closing or paired) whose full markup satisfies predicate.
// Removes surrounding blank indentation cleanly when element occupies its own line(s).
function stripXmlElements(xml, tagName, predicate) {
  const tokenRe = new RegExp(`<\\/?${tagName}\\b(?:[^>"']|"[^"]*"|'[^']*')*>`, 'g');
  let result = xml;
  // Loop until no more matching elements (handles nested if ever present safely).
  for (let pass = 0; pass < 20; pass++) {
    let changed = false;
    tokenRe.lastIndex = 0;
    let m;
    while ((m = tokenRe.exec(result)) !== null) {
      const token = m[0];
      const isClose = token.startsWith('</');
      const isSelfClose = token.endsWith('/>');
      if (isClose) continue;
      let endIdx = tokenRe.lastIndex;
      if (!isSelfClose) {
        // Find matching closing tag accounting for nesting of same tag.
        const openRe = new RegExp(`<\\/?${tagName}\\b(?:[^>"']|"[^"]*"|'[^']*')*>`, 'g');
        openRe.lastIndex = tokenRe.lastIndex;
        let depth = 1;
        let om;
        while (depth > 0 && (om = openRe.exec(result)) !== null) {
          if (om[0].startsWith('</')) depth -= 1;
          else if (!om[0].endsWith('/>')) depth += 1;
          if (depth === 0) endIdx = openRe.lastIndex;
        }
      }
      const block = result.slice(m.index, endIdx);
      if (!predicate(block)) {
        tokenRe.lastIndex = endIdx;
        continue;
      }
      // Expand to cover whole lines if nothing non-whitespace precedes/follows on those lines.
      let start = m.index;
      const lineStart = result.lastIndexOf('\n', start - 1) + 1;
      if (/^[ \t]*$/.test(result.slice(lineStart, start))) start = lineStart;
      let end = endIdx;
      const after = result.slice(end);
      const nlMatch = /^[ \t]*(?:\n|$)/.exec(after);
      if (nlMatch) end += nlMatch[0].length;

      result = result.slice(0, start) + result.slice(end);
      changed = true;
      break;
    }
    if (!changed) break;
  }
  return result;
}

function upsertStringXml(xml, name, value) {
  const tag = `<string name="${name}">${escapeXml(value)}</string>`;
  const re = new RegExp(`<string\\s+name="${escapeRegExp(name)}"[^>]*>[\\s\\S]*?</string>`);
  if (re.test(xml)) {
    return xml.replace(re, tag);
  }
  return xml.replace(/[ \t]*<\/resources>/, `    ${tag}\n</resources>`);
}

function pruneEmptyDirs(startDir, stopDirExclusive) {
  const stop = path.resolve(stopDirExclusive);
  let dir = path.resolve(startDir);
  while (dir !== stop && dir.startsWith(stop + path.sep)) {
    if (!fs.existsSync(dir)) {
      dir = path.dirname(dir);
      continue;
    }
    if (fs.readdirSync(dir).length !== 0) break;
    fs.rmdirSync(dir);
    dir = path.dirname(dir);
  }
}

function patchMainActivitySource(rawSource) {
  let src = normalizeLf(rawSource);
  const beginRe = /^[ \t]*\/\/ NAIWA_PLUGIN_REGISTER_BEGIN[^\n]*\n[\s\S]*?^[ \t]*\/\/ NAIWA_PLUGIN_REGISTER_END[^\n]*\n?/gm;
  src = src.replace(beginRe, '');

  if (/^[ \t]*package\s+[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\s*;/m.test(src)) {
    src = src.replace(/^[ \t]*package\s+[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\s*;/m, 'package com.naiwa.run;');
  } else {
    src = `package com.naiwa.run;\n\n${src.replace(/^\s+/, '')}`;
  }

  if (!/^import\s+android\.os\.Bundle\s*;/m.test(src)) {
    src = src.replace('package com.naiwa.run;\n', 'package com.naiwa.run;\n\nimport android.os.Bundle;\n');
  }

  const onCreateMatch = /\b(?:protected|public)\s+void\s+onCreate\s*\([^)]*\)\s*\{/.exec(src);
  if (onCreateMatch) {
    const openBraceIdx = onCreateMatch.index + onCreateMatch[0].lastIndexOf('{');
    const methodEnd = findMatchingBrace(src, openBraceIdx);
    const bodyStart = openBraceIdx + 1;
    const bodySlice = methodEnd > bodyStart ? src.slice(bodyStart, methodEnd) : '';
    const superRelIdx = bodySlice.indexOf('super.onCreate');

    if (superRelIdx !== -1) {
      const superIdx = bodyStart + superRelIdx;
      const lineStart = src.lastIndexOf('\n', superIdx - 1) + 1;
      const indentMatch = /^[ \t]*/.exec(src.slice(lineStart, superIdx));
      const indent = indentMatch && indentMatch[0] ? indentMatch[0] : '        ';
      const block =
        `${indent}// NAIWA_PLUGIN_REGISTER_BEGIN\n` +
        `${indent}registerPlugin(NaiwaNativePlugin.class);\n` +
        `${indent}// NAIWA_PLUGIN_REGISTER_END\n`;
      return src.slice(0, lineStart) + block + src.slice(lineStart);
    }

    // onCreate exists but has no super.onCreate call: insert at method start.
    const lineStart = src.lastIndexOf('\n', openBraceIdx) + 1;
    const methodIndent = /^[ \t]*/.exec(src.slice(lineStart, openBraceIdx))?.[0] || '    ';
    const inner = methodIndent + '    ';
    const superParamMatch = /\bonCreate\s*\(\s*Bundle\s+(\w+)/.exec(onCreateMatch[0]);
    const paramName = superParamMatch ? superParamMatch[1] : 'savedInstanceState';
    const block =
      `\n${inner}// NAIWA_PLUGIN_REGISTER_BEGIN\n` +
      `${inner}registerPlugin(NaiwaNativePlugin.class);\n` +
      `${inner}// NAIWA_PLUGIN_REGISTER_END\n` +
      `${inner}super.onCreate(${paramName});\n`;
    return src.slice(0, bodyStart) + block + src.slice(bodyStart);
  }

  const classMatch = /\bclass\s+MainActivity\b[^{]*\{/.exec(src);
  if (!classMatch) {
    throw new Error('MainActivity class declaration not found');
  }
  const openBraceIdx = classMatch.index + classMatch[0].lastIndexOf('{');
  const closeBraceIdx = findMatchingBrace(src, openBraceIdx);
  const onCreateMethod =
    '    @Override\n' +
    '    protected void onCreate(Bundle savedInstanceState) {\n' +
    '        // NAIWA_PLUGIN_REGISTER_BEGIN\n' +
    '        registerPlugin(NaiwaNativePlugin.class);\n' +
    '        // NAIWA_PLUGIN_REGISTER_END\n' +
    '        super.onCreate(savedInstanceState);\n' +
    '    }\n';

  if (closeBraceIdx === openBraceIdx + 1) {
    return src.slice(0, openBraceIdx) + '{\n' + onCreateMethod + '}' + src.slice(closeBraceIdx + 1);
  }
  const closeLineStart = src.lastIndexOf('\n', closeBraceIdx - 1) + 1;
  return src.slice(0, closeLineStart) + onCreateMethod + '\n' + src.slice(closeLineStart);
}

function buildGradlePatchBlock({ versionCode, versionName, testVersionCodeOffset }) {
  const vcFallback = Number.isFinite(Number(versionCode)) ? Math.trunc(Number(versionCode)) : 1;
  const offset = Number.isFinite(Number(testVersionCodeOffset)) ? Math.trunc(Number(testVersionCodeOffset)) : 0;
  const vnFallback = escapeGroovyDoubleQuoted(versionName);
  const lines = [
    '// NAIWA_PATCH_BEGIN',
    'def naiwaVerFile = new File(rootDir.parentFile, "version.json")',
    'def naiwaVerJson = [:]',
    'if (naiwaVerFile.exists()) {',
    '    try {',
    '        naiwaVerJson = new groovy.json.JsonSlurper().parse(naiwaVerFile, "UTF-8")',
    '    } catch (Exception ignored) {',
    '        naiwaVerJson = [:]',
    '    }',
    '}',
    `def naiwaVersionCode = (naiwaVerJson.versionCode != null ? (naiwaVerJson.versionCode as int) : ${vcFallback}) + (${offset})`,
    `def naiwaVersionName = (naiwaVerJson.version != null ? naiwaVerJson.version.toString() : "${vnFallback}")`,
    'def naiwaKeystoreEnv = System.getenv("NAIWA_KEYSTORE_FILE")',
    'android {',
    '    namespace "com.naiwa.run"',
    '    defaultConfig {',
    '        applicationId "com.naiwa.run"',
    '        versionCode naiwaVersionCode',
    '        versionName naiwaVersionName',
    '        targetSdkVersion rootProject.ext.targetSdkVersion',
    '    }',
    '    signingConfigs {',
    '        release {',
    '            storeFile file(naiwaKeystoreEnv ?: "unused.jks")',
    '            storePassword System.getenv("NAIWA_KEYSTORE_PASSWORD")',
    '            keyAlias System.getenv("NAIWA_KEY_ALIAS")',
    '            keyPassword System.getenv("NAIWA_KEY_PASSWORD")',
    '        }',
    '    }',
    '    buildTypes {',
    '        release {',
    '            minifyEnabled false',
    '            if (System.getenv("NAIWA_KEYSTORE_FILE")) {',
    '                signingConfig signingConfigs.release',
    '            }',
    '        }',
    '    }',
    '}',
    'if (project.tasks.findByName("naiwaVerifyReleaseSigning") == null) {',
    '    project.tasks.create("naiwaVerifyReleaseSigning") {',
    '        doLast {',
    '            if (!System.getenv("NAIWA_KEYSTORE_FILE")) {',
    '                throw new GradleException("Missing release signing env for NaiwaRun")',
    '            }',
    '        }',
    '    }',
    '}',
    'tasks.matching { it.name == "assembleRelease" }.configureEach {',
    '    dependsOn "naiwaVerifyReleaseSigning"',
    '}',
    '// NAIWA_PATCH_END',
  ];
  return lines.join('\n') + '\n';
}

function resolvePythonWithPillow() {
  const explicit = process.env.PYTHON_EXE && process.env.PYTHON_EXE.trim();
  if (explicit) {
    return explicit;
  }
  for (const candidate of ['python', 'python3']) {
    try {
      const check = spawnSync(candidate, ['-c', 'import PIL'], {
        encoding: 'utf8',
        timeout: 15000,
        windowsHide: true,
      });
      if (!check.error && check.status === 0) return candidate;
    } catch {
      // Try next candidate.
    }
  }
  return 'python';
}

/**
 * Apply idempotent Naiwa patches to an Android Capacitor project.
 * All transformations are pure/deterministic: applying twice yields byte-identical files.
 */
export function applyAndroidPatches(options = {}) {
  const opts = options || {};
  const androidDir = path.resolve(
    opts.androidDir ?? (opts.repoRoot ? path.join(opts.repoRoot, 'android') : path.resolve('android')),
  );
  const repoRoot = path.resolve(opts.repoRoot ?? path.resolve(androidDir, '..'));
  const versionFile = path.join(repoRoot, 'version.json');
  let versionJson = {};
  if (fs.existsSync(versionFile)) {
    versionJson = JSON.parse(fs.readFileSync(versionFile, 'utf8'));
  }
  const versionCode = opts.versionCode ?? versionJson.versionCode ?? 1;
  const versionName = opts.versionName ?? versionJson.version ?? '1.0.0';
  const testVersionCodeOffset = opts.testVersionCodeOffset ?? 0;
  const skipIcons = Boolean(opts.skipIcons);

  const javaMainRoot = path.join(androidDir, 'app/src/main/java');
  const targetPackageDir = path.join(javaMainRoot, 'com/naiwa/run');
  const targetPluginFile = path.join(targetPackageDir, 'NaiwaNativePlugin.java');
  const targetMainActivity = path.join(targetPackageDir, 'MainActivity.java');

  // 1. Copy native plugin Java verbatim.
  const pluginSource = path.join(__dirname, 'java/NaiwaNativePlugin.java');
  writeIfChanged(targetPluginFile, fs.readFileSync(pluginSource));

  // 2. Relocate MainActivity to com.naiwa.run and insert plugin registration before super.onCreate.
  const mainCandidates = findFilesNamed(javaMainRoot, 'MainActivity.java');
  if (mainCandidates.length === 0) {
    throw new Error(`MainActivity.java not found under ${javaMainRoot}`);
  }
  const resolvedTarget = path.resolve(targetMainActivity);
  mainCandidates.sort((a, b) => {
    const aTarget = path.resolve(a) === resolvedTarget ? 1 : 0;
    const bTarget = path.resolve(b) === resolvedTarget ? 1 : 0;
    if (aTarget !== bTarget) return aTarget - bTarget;
    return a.localeCompare(b);
  });
  const originalMainActivity = mainCandidates[0];
  const patchedMainSource = patchMainActivitySource(fs.readFileSync(originalMainActivity, 'utf8'));
  writeIfChanged(targetMainActivity, patchedMainSource);

  const removedMainActivities = [];
  for (const candidate of mainCandidates) {
    const resolved = path.resolve(candidate);
    if (resolved !== resolvedTarget && fs.existsSync(candidate)) {
      fs.unlinkSync(candidate);
      removedMainActivities.push(candidate);
      pruneEmptyDirs(path.dirname(candidate), javaMainRoot);
    }
  }

  // 3. Copy file_paths.xml.
  const filePathsTarget = path.join(androidDir, 'app/src/main/res/xml/file_paths.xml');
  writeIfChanged(filePathsTarget, fs.readFileSync(path.join(__dirname, 'file_paths.xml')));

  // 4. AndroidManifest.xml: permissions before <application and single FileProvider inside <application>.
  const manifestPath = path.join(androidDir, 'app/src/main/AndroidManifest.xml');
  let manifest = normalizeLf(fs.readFileSync(manifestPath, 'utf8'));
  manifest = manifest.replace(
    /^[ \t]*<!-- NAIWA_PROVIDER_BEGIN[^\n]*\n[\s\S]*?^[ \t]*<!-- NAIWA_PROVIDER_END -->[^\n]*\n?/gm,
    '',
  );
  const permNameSet = new Set(PERMISSIONS);
  manifest = stripXmlElements(manifest, 'uses-permission', (block) => {
    const nameMatch = /android:name\s*=\s*"([^"]+)"/.exec(block);
    return Boolean(nameMatch && permNameSet.has(nameMatch[1]));
  });
  manifest = stripXmlElements(
    manifest,
    'provider',
    (block) => block.includes('androidx.core.content.FileProvider') || block.includes('.fileprovider'),
  );

  const appMatch = /(^|\n)([ \t]*)<application\b/.exec(manifest);
  if (!appMatch) throw new Error('Manifest <application> tag not found');
  const appIndent = appMatch[2] || '    ';
  const appLineStart = appMatch.index + (appMatch[1] ? appMatch[1].length : 0);
  const permLines = PERMISSIONS.map((p) => `${appIndent}<uses-permission android:name="${p}" />`).join('\n') + '\n';
  manifest = manifest.slice(0, appLineStart) + permLines + manifest.slice(appLineStart);

  // Protect local save data from cloud/ADB backup (idempotent).
  manifest = manifest.replace(/android:allowBackup\s*=\s*"[^"]*"/g, 'android:allowBackup="false"');
  manifest = manifest.replace(/<application\b[^>]*>/, (openTag) => {
    if (/android:allowBackup\s*=/.test(openTag)) return openTag;
    return openTag.replace(/>$/, ' android:allowBackup="false">');
  });

  const closeAppIdx = manifest.lastIndexOf('</application>');
  if (closeAppIdx === -1) throw new Error('Manifest </application> closing tag not found');
  const closeLineStart = manifest.lastIndexOf('\n', closeAppIdx - 1) + 1;
  const childIndent = appIndent + '    ';
  const metaIndent = childIndent + '    ';
  const providerLines = [
    `${childIndent}<!-- NAIWA_PROVIDER_BEGIN -->`,
    `${childIndent}<provider`,
    `${metaIndent}android:name="androidx.core.content.FileProvider"`,
    `${metaIndent}android:authorities="\${applicationId}.fileprovider"`,
    `${metaIndent}android:exported="false"`,
    `${metaIndent}android:grantUriPermissions="true">`,
    `${metaIndent}<meta-data`,
    `${metaIndent}    android:name="android.support.FILE_PROVIDER_PATHS"`,
    `${metaIndent}    android:resource="@xml/file_paths" />`,
    `${childIndent}</provider>`,
    `${childIndent}<!-- NAIWA_PROVIDER_END -->`,
  ].join('\n') + '\n';
  manifest = manifest.slice(0, closeLineStart) + providerLines + manifest.slice(closeLineStart);
  writeIfChanged(manifestPath, manifest);

  // 5. app/build.gradle marked override block.
  const gradlePath = path.join(androidDir, 'app/build.gradle');
  let gradle = normalizeLf(fs.readFileSync(gradlePath, 'utf8'));
  gradle = gradle.replace(/^[ \t]*\/\/ NAIWA_PATCH_BEGIN[^\n]*\n[\s\S]*?^[ \t]*\/\/ NAIWA_PATCH_END[^\n]*\n?/gm, '');
  const gradleBase = gradle.replace(/\s*$/, '') + '\n\n';
  gradle = gradleBase + buildGradlePatchBlock({ versionCode, versionName, testVersionCodeOffset });
  writeIfChanged(gradlePath, gradle);

  // 5b. res/values/styles.xml: fixed dark AppCompat theme + light bar icons (not day-dependent).
  const stylesPath = path.join(androidDir, 'app/src/main/res/values/styles.xml');
  const rawStyles = fs.existsSync(stylesPath) ? fs.readFileSync(stylesPath, 'utf8') : DEFAULT_STYLES_XML;
  writeIfChanged(stylesPath, patchStylesXml(rawStyles));

  // 6. variables.gradle SDK levels & gradle.properties non-ASCII path allowance.
  const gradlePropertiesPath = path.join(androidDir, 'gradle.properties');
  if (fs.existsSync(gradlePropertiesPath)) {
    let gp = normalizeLf(fs.readFileSync(gradlePropertiesPath, 'utf8'));
    const keyLine = /^[ \t]*android\.overridePathCheck\s*=.*(?:\n|$)/gm;
    if (keyLine.test(gp)) {
      gp = gp.replace(keyLine, 'android.overridePathCheck=true\n');
    } else {
      gp = gp.replace(/\s*$/, '') + '\nandroid.overridePathCheck=true\n';
    }
    writeIfChanged(gradlePropertiesPath, gp);
  }

  const variablesPath = path.join(androidDir, 'variables.gradle');
  if (fs.existsSync(variablesPath)) {
    let variables = normalizeLf(fs.readFileSync(variablesPath, 'utf8'));
    const desiredVars = [
      ['minSdkVersion', '26'],
      ['compileSdkVersion', '37'],
      ['targetSdkVersion', '37'],
    ];
    for (const [key, val] of desiredVars) {
      const lineRe = new RegExp(`(^|\\n)([ \\t]*)${key}\\s*=\\s*[^\\n]+`, 'g');
      if (lineRe.test(variables)) {
        variables = variables.replace(lineRe, (_m, br, indent) => `${br}${indent}${key} = ${val}`);
      } else {
        const closeExt = variables.lastIndexOf('}');
        if (closeExt !== -1) {
          const closeLineStart = variables.lastIndexOf('\n', closeExt - 1) + 1;
          variables =
            variables.slice(0, closeLineStart) +
            `    ${key} = ${val}\n` +
            variables.slice(closeLineStart);
        } else {
          variables = `ext {\n    ${key} = ${val}\n}\n` + variables;
        }
      }
    }
    writeIfChanged(variablesPath, variables);
  }

  // 7. strings.xml app_name / title_activity_main / package_name.
  const stringsPath = path.join(androidDir, 'app/src/main/res/values/strings.xml');
  if (fs.existsSync(stringsPath)) {
    let stringsXml = normalizeLf(fs.readFileSync(stringsPath, 'utf8'));
    stringsXml = upsertStringXml(stringsXml, 'app_name', '奶娃快跑');
    stringsXml = upsertStringXml(stringsXml, 'title_activity_main', '奶娃快跑');
    stringsXml = upsertStringXml(stringsXml, 'package_name', 'com.naiwa.run');
    writeIfChanged(stringsPath, stringsXml);
  }

  // 8. proguard-rules.pro keep rules.
  const proguardPath = path.join(androidDir, 'app/proguard-rules.pro');
  if (fs.existsSync(proguardPath)) {
    let proguard = normalizeLf(fs.readFileSync(proguardPath, 'utf8'));
    proguard = proguard.replace(
      /^[ \t]*# NAIWA_PROGUARD_BEGIN[^\n]*\n[\s\S]*?^[ \t]*# NAIWA_PROGUARD_END[^\n]*\n?/gm,
      '',
    );
    const base = proguard.replace(/\s*$/, '') + '\n';
    proguard =
      base +
      '# NAIWA_PROGUARD_BEGIN\n' +
      '-keep class com.naiwa.run.** { *; }\n' +
      '# NAIWA_PROGUARD_END\n';
    writeIfChanged(proguardPath, proguard);
  }

  // 9. Launcher icons & splash screens (via Pillow script).
  let iconsResult = null;
  if (!skipIcons) {
    const sourceIcon = path.join(repoRoot, 'desktop', 'icon.png');
    const resDir = path.join(androidDir, 'app/src/main/res');
    const pyScript = path.join(__dirname, 'generate_icons.py');
    const pythonExe = resolvePythonWithPillow();
    const run = spawnSync(pythonExe, [pyScript, '--source', sourceIcon, '--res', resDir], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      timeout: 120000,
      windowsHide: true,
    });
    if (run.error || run.status !== 0) {
      throw new Error(
        `generate_icons.py failed (python=${pythonExe}, status=${run.status}): ` +
          (run.error?.message || run.stderr || run.stdout || 'unknown error'),
      );
    }
    iconsResult = {
      python: pythonExe,
      message: (run.stdout || '').trim(),
    };
  }

  return {
    ok: true,
    androidDir,
    repoRoot,
    versionCode,
    versionName,
    testVersionCodeOffset,
    skipIcons,
    files: {
      pluginJava: targetPluginFile,
      mainActivity: targetMainActivity,
      filePaths: filePathsTarget,
      manifest: manifestPath,
      buildGradle: gradlePath,
      variablesGradle: variablesPath,
      stringsXml: stringsPath,
      proguardRules: proguardPath,
      gradleProperties: gradlePropertiesPath,
    },
    removedMainActivities,
    icons: iconsResult,
  };
}
