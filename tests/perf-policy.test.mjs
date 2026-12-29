import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const perfPolicyPath = require.resolve('../perf-policy.js');
const PerfPolicy = require('../perf-policy.js');
const {
  PRESETS,
  LABELS,
  SHORT_LABELS,
  PRESET_CONFIG,
  TIER_ORDER,
  getTierConfig,
  resolveEffectivePreset,
  resolveInitialPreset,
  computePixelRatio,
  chooseInitialAutoTier,
  createAutoState,
  stepAutoControl,
  resetAutoWindows,
  withBaselineReset,
} = PerfPolicy;

const EXPECTED_EXPORT_KEYS = [
  'LABELS',
  'PRESETS',
  'PRESET_CONFIG',
  'SHORT_LABELS',
  'TIER_ORDER',
  'chooseInitialAutoTier',
  'computePixelRatio',
  'createAutoState',
  'getTierConfig',
  'resetAutoWindows',
  'resolveEffectivePreset',
  'resolveInitialPreset',
  'stepAutoControl',
  'withBaselineReset',
];

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

function approx(actual, expected, eps = 1e-9, message) {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    message || `expected ${actual} to be within ${eps} of ${expected}`,
  );
}

test('exports: CommonJS module.exports, frozen data constants, exact keys, zero global leak in Node', () => {
  assert.deepEqual(Object.keys(PerfPolicy).sort(), EXPECTED_EXPORT_KEYS);
  assert.equal(globalThis.NaiwaPerfPolicy, undefined);

  assert.ok(Object.isFrozen(PRESETS));
  assert.deepEqual(PRESETS, ['auto', 'lite', 'standard', 'high']);

  assert.ok(Object.isFrozen(LABELS));
  assert.deepEqual(LABELS, { auto: '🔄 自动', lite: '⚡ 流畅', standard: '✨ 标准', high: '💎 高画质' });

  assert.ok(Object.isFrozen(SHORT_LABELS));
  assert.deepEqual(SHORT_LABELS, { auto: '自动', lite: '流畅', standard: '标准', high: '高画质' });

  assert.ok(Object.isFrozen(PRESET_CONFIG));
  assert.deepEqual(Object.keys(PRESET_CONFIG), ['lite', 'standard', 'high']);
  assert.ok(Object.isFrozen(PRESET_CONFIG.lite));
  assert.ok(Object.isFrozen(PRESET_CONFIG.standard));
  assert.ok(Object.isFrozen(PRESET_CONFIG.high));

  assert.deepEqual(PRESET_CONFIG.lite, {
    postFX: false,
    bloom: false,
    msaaSamples: 0,
    bloomScale: 0.25,
    lodScale: 0.8,
    particleScale: 0.65,
    weather: false,
    characterRim: false,
    pixelCapDesktop: 1.0,
    pixelCapMobile: 1.25,
    maxMPDesktop: 2.08,
    maxMPMobile: 1.15,
    minDynScale: 0.75,
  });
  assert.deepEqual(PRESET_CONFIG.standard, {
    postFX: false,
    bloom: false,
    msaaSamples: 0,
    bloomScale: 0.25,
    lodScale: 1.0,
    particleScale: 0.85,
    weather: true,
    characterRim: true,
    pixelCapDesktop: 1.25,
    pixelCapMobile: 1.45,
    maxMPDesktop: 2.2,
    maxMPMobile: 1.55,
    minDynScale: 0.78,
  });
  assert.deepEqual(PRESET_CONFIG.high, {
    postFX: true,
    bloom: true,
    msaaSamples: 2,
    bloomScale: 0.25,
    lodScale: 1.15,
    particleScale: 1.0,
    weather: true,
    characterRim: true,
    pixelCapDesktop: 2.0,
    pixelCapMobile: 1.85,
    maxMPDesktop: 3.4,
    maxMPMobile: 2.2,
    minDynScale: 0.8,
  });

  assert.ok(Object.isFrozen(TIER_ORDER));
  assert.deepEqual(TIER_ORDER, ['lite', 'standard', 'high']);
});

test('exports: UMD VM browser window, CommonJS-only, dual, and bare sandboxes have zero leaks', () => {
  const code = fs.readFileSync(perfPolicyPath, 'utf8');

  // Browser-like sandbox: window exists, module does not.
  const browserSandbox = { window: {} };
  vm.runInNewContext(code, browserSandbox, { filename: 'perf-policy.js' });
  assert.ok(browserSandbox.window.NaiwaPerfPolicy, 'window.NaiwaPerfPolicy attached');
  assert.deepEqual(Object.keys(browserSandbox.window.NaiwaPerfPolicy).sort(), EXPECTED_EXPORT_KEYS);
  assert.deepEqual(Object.keys(browserSandbox), ['window']);
  for (const leaked of [
    'NaiwaPerfPolicy', 'PRESETS', 'PRESET_CONFIG', 'TIER_ORDER', 'LABELS', 'SHORT_LABELS',
    'getTierConfig', 'resolveEffectivePreset', 'resolveInitialPreset', 'computePixelRatio',
    'chooseInitialAutoTier', 'createAutoState', 'stepAutoControl', 'resetAutoWindows',
    'withBaselineReset', 'clamp', 'isTier', 'module', 'exports',
  ]) {
    assert.equal(leaked in browserSandbox, false, `top-level global leaked: ${leaked}`);
  }

  // Bare sandbox: neither window nor module defined — must not throw or leak anything.
  const bareSandbox = {};
  vm.runInNewContext(code, bareSandbox, { filename: 'perf-policy.js' });
  assert.deepEqual(Object.keys(bareSandbox), []);

  // CommonJS-only sandbox: module.exports replaced with API object, no window needed.
  const cjsSandbox = { module: { exports: {} } };
  vm.runInNewContext(code, cjsSandbox, { filename: 'perf-policy.js' });
  assert.ok(cjsSandbox.module.exports);
  assert.deepEqual(Object.keys(cjsSandbox.module.exports).sort(), EXPECTED_EXPORT_KEYS);
  assert.deepEqual(Object.keys(cjsSandbox), ['module']);

  // Sandbox with module object lacking exports must also be safe.
  const partialModuleSandbox = { module: {}, window: {} };
  vm.runInNewContext(code, partialModuleSandbox, { filename: 'perf-policy.js' });
  assert.ok(partialModuleSandbox.window.NaiwaPerfPolicy);
  assert.deepEqual(Object.keys(partialModuleSandbox).sort(), ['module', 'window']);

  // Dual sandbox: both exports point to the exact same object.
  const dualSandbox = { window: {}, module: { exports: {} } };
  vm.runInNewContext(code, dualSandbox, { filename: 'perf-policy.js' });
  assert.ok(dualSandbox.module.exports);
  assert.equal(dualSandbox.window.NaiwaPerfPolicy, dualSandbox.module.exports);
  assert.deepEqual(Object.keys(dualSandbox).sort(), ['module', 'window']);
});

test('purity: module source contains no random, wall-clock or localStorage access and is deterministic', () => {
  const code = fs.readFileSync(perfPolicyPath, 'utf8');
  assert.equal(/Math\.random/.test(code), false, 'Math.random must not appear in perf-policy.js');
  assert.equal(/Date\.now/.test(code), false, 'Date.now must not appear in perf-policy.js');
  assert.equal(/localStorage/.test(code), false, 'localStorage must not appear in perf-policy.js');
  assert.equal(/performance\.now/.test(code), false, 'performance.now must not appear in perf-policy.js');

  const sample = { medianMs: 48, avgMs: 51, p90Ms: 60, windowMs: 1000, targetFps: 60 };
  const runSeq = () => {
    let s = createAutoState({ startTier: 'high', maxTier: 'high' });
    const out = [];
    for (let i = 0; i < 40; i++) {
      const r = stepAutoControl(s, { ...sample, medianMs: sample.medianMs + (i % 3) });
      s = r.state;
      out.push(r);
    }
    return out;
  };
  assert.deepEqual(runSeq(), runSeq());
});

test('getTierConfig: exact preset configs, auto/unknown/prototype keys fall back to standard', () => {
  assert.equal(getTierConfig('lite'), PRESET_CONFIG.lite);
  assert.equal(getTierConfig('standard'), PRESET_CONFIG.standard);
  assert.equal(getTierConfig('high'), PRESET_CONFIG.high);
  for (const bad of ['auto', 'unknown', '', '__proto__', 'toString', 'constructor', 'valueOf', null, undefined, 0, {}, ['lite']]) {
    assert.equal(getTierConfig(bad), PRESET_CONFIG.standard, `fallback for ${String(bad)}`);
  }
});

test('resolveEffectivePreset: manual override wins, autoTier used for auto/invalid, standard fallback', () => {
  assert.equal(resolveEffectivePreset('lite', 'high'), 'lite');
  assert.equal(resolveEffectivePreset('standard', 'lite'), 'standard');
  assert.equal(resolveEffectivePreset('high', 'lite'), 'high');
  assert.equal(resolveEffectivePreset('auto', 'lite'), 'lite');
  assert.equal(resolveEffectivePreset('auto', 'high'), 'high');
  assert.equal(resolveEffectivePreset('bogus', 'standard'), 'standard');
  assert.equal(resolveEffectivePreset('auto', 'bogus'), 'standard');
  assert.equal(resolveEffectivePreset(undefined, undefined), 'standard');
  assert.equal(resolveEffectivePreset(null, 'auto'), 'standard');
});

test('resolveInitialPreset: stored preset priority, legacy bloom migration, default auto', () => {
  for (const stored of PRESETS) {
    assert.equal(resolveInitialPreset(stored, '1'), stored);
    assert.equal(resolveInitialPreset(stored, '0'), stored);
    assert.equal(resolveInitialPreset(stored, null), stored);
  }
  assert.equal(resolveInitialPreset(null, '1'), 'high');
  assert.equal(resolveInitialPreset(undefined, '1'), 'high');
  assert.equal(resolveInitialPreset('', '1'), 'high');
  assert.equal(resolveInitialPreset('invalid', '1'), 'high');
  assert.equal(resolveInitialPreset(null, '0'), 'lite');
  assert.equal(resolveInitialPreset('high-ish', '0'), 'lite');
  assert.equal(resolveInitialPreset(null, null), 'auto');
  assert.equal(resolveInitialPreset(undefined, undefined), 'auto');
  assert.equal(resolveInitialPreset(null, ''), 'auto');
  assert.equal(resolveInitialPreset(null, 1), 'auto', 'legacyBloom must match string "1" strictly');
  assert.equal(resolveInitialPreset(1, '1'), 'high', 'numeric stored value is not a valid string preset');
});

test('computePixelRatio: 1080p DPR1 desktop gives 1.0 across high/standard/lite (lite MP headroom)', () => {
  assert.ok(Math.sqrt((2.08 * 1000000) / (1920 * 1080)) > 1, 'lite MP budget gives mpCap > 1 at 1080p');
  for (const preset of ['high', 'standard', 'lite']) {
    const r = computePixelRatio({ width: 1920, height: 1080, dpr: 1, coarse: false, preset });
    assert.equal(r.pixelRatio, 1.0, `${preset} pixelRatio`);
    assert.equal(r.basePixelRatio, 1.0, `${preset} basePixelRatio`);
    assert.equal(r.internalWidth, 1920);
    assert.equal(r.internalHeight, 1080);
    assert.equal(r.tierConfig, PRESET_CONFIG[preset]);
  }
  // 'auto' acts as standard config.
  const autoRes = computePixelRatio({ width: 1920, height: 1080, dpr: 1, coarse: false, preset: 'auto' });
  assert.equal(autoRes.pixelRatio, 1.0);
  assert.equal(autoRes.tierConfig, PRESET_CONFIG.standard);
});

test('computePixelRatio: 1440p high exceeds old 0.75 floor, 4K high honors 3.4MP budget without 0.75 base floor', () => {
  const r1440 = computePixelRatio({ width: 2560, height: 1440, dpr: 1, coarse: false, preset: 'high' });
  const expected1440 = Math.sqrt((3.4 * 1000000) / (2560 * 1440));
  approx(r1440.pixelRatio, expected1440);
  approx(r1440.pixelRatio, 0.9603, 1e-3);
  assert.ok(r1440.pixelRatio > 0.75, '1440p high pixelRatio well above old 0.75');
  assert.equal(r1440.internalWidth, Math.floor(2560 * expected1440));
  assert.equal(r1440.internalHeight, Math.floor(1440 * expected1440));

  const r4k = computePixelRatio({ width: 3840, height: 2160, dpr: 1, coarse: false, preset: 'high' });
  const expected4k = Math.sqrt((3.4 * 1000000) / (3840 * 2160));
  approx(r4k.pixelRatio, expected4k);
  assert.ok(r4k.pixelRatio > 0.6 && r4k.pixelRatio < 0.75, 'base pixel ratio not floored at 0.75');
  const pixels4k = r4k.internalWidth * r4k.internalHeight;
  assert.ok(pixels4k <= 3400000, `4K internal pixels ${pixels4k} must not exceed 3.4M budget`);
  assert.ok(pixels4k >= 3300000, `4K internal pixels ${pixels4k} should closely fill 3.4M budget`);

  // Even with dynamic scale applied on 4K high, internal pixels stay within budget.
  const r4kDyn = computePixelRatio({ width: 3840, height: 2160, dpr: 1, coarse: false, preset: 'high', dynScale: 0.8 });
  assert.ok(r4kDyn.internalWidth * r4kDyn.internalHeight <= 3400000);
  // 4K 标准/流畅档也须尊重各自 MP 预算，且自动动态缩放能真正降分辨率（0.5 下限而非 0.6）
  for (const [preset, limit] of [['standard', 2200000], ['lite', 2080000]]) {
    const r = computePixelRatio({ width: 3840, height: 2160, dpr: 1, coarse: false, preset });
    assert.ok(r.internalWidth * r.internalHeight <= limit, `4K ${preset} must honor ${limit} MP budget`);
    const rDyn = computePixelRatio({ width: 3840, height: 2160, dpr: 1, coarse: false, preset, dynScale: 0.8 });
    assert.ok(rDyn.pixelRatio < r.pixelRatio, `4K ${preset} dynScale must actually reduce resolution`);
  }
});

test('computePixelRatio: Windows 150% scaling (DPR 1.5) at 1080p improves above 1.0 on high & standard', () => {
  const r1 = computePixelRatio({ width: 1920, height: 1080, dpr: 1, coarse: false, preset: 'high' });
  const r15High = computePixelRatio({ width: 1920, height: 1080, dpr: 1.5, coarse: false, preset: 'high' });
  const r15Std = computePixelRatio({ width: 1920, height: 1080, dpr: 1.5, coarse: false, preset: 'standard' });
  const r15Lite = computePixelRatio({ width: 1920, height: 1080, dpr: 1.5, coarse: false, preset: 'lite' });

  approx(r15High.pixelRatio, Math.sqrt(3400000 / (1920 * 1080)));
  approx(r15Std.pixelRatio, Math.sqrt(2200000 / (1920 * 1080)));
  assert.ok(r15High.pixelRatio > 1.0, 'high > 1.0 at 150% scaling');
  assert.ok(r15Std.pixelRatio > 1.0, 'standard > 1.0 at 150% scaling');
  assert.ok(r15High.pixelRatio > r1.pixelRatio, 'DPR 1.5 high sharper than DPR 1 high');
  assert.equal(r15Lite.pixelRatio, 1.0, 'lite pixelCapDesktop keeps 1.0');
});

test('computePixelRatio: phone DPR3 coarse caps and mobile MP budgets', () => {
  const high = computePixelRatio({ width: 360, height: 800, dpr: 3, coarse: true, preset: 'high' });
  assert.equal(high.pixelRatio, 1.85);
  assert.equal(high.basePixelRatio, 1.85);
  assert.equal(high.internalWidth, Math.floor(360 * 1.85));
  assert.equal(high.internalHeight, Math.floor(800 * 1.85));
  assert.equal(high.internalWidth, 666);
  assert.equal(high.internalHeight, 1480);

  const std = computePixelRatio({ width: 360, height: 800, dpr: 3, coarse: true, preset: 'standard' });
  assert.equal(std.pixelRatio, 1.45);
  const lite = computePixelRatio({ width: 360, height: 800, dpr: 3, coarse: true, preset: 'lite' });
  assert.equal(lite.pixelRatio, 1.25);

  // Larger CSS viewport on mobile also obeys maxMPMobile before pixelCapMobile.
  const wideMobile = computePixelRatio({ width: 1280, height: 720, dpr: 3, coarse: true, preset: 'high' });
  const expectedMpCap = Math.sqrt(2200000 / (1280 * 720));
  approx(wideMobile.pixelRatio, expectedMpCap);
  assert.ok(wideMobile.pixelRatio < 1.85);
  assert.ok(wideMobile.internalWidth * wideMobile.internalHeight <= 2200000);
});

test('computePixelRatio: dynScale clamps to tier minDynScale and never exceeds prBase', () => {
  for (const preset of ['lite', 'standard', 'high']) {
    const cfg = getTierConfig(preset);
    const base = computePixelRatio({ width: 1920, height: 1080, dpr: 1, coarse: false, preset, dynScale: 1 });
    for (const dynScale of [0.1, 0.5, 0.75, 0.9, 1, 2, NaN]) {
      const r = computePixelRatio({ width: 1920, height: 1080, dpr: 1, coarse: false, preset, dynScale });
      const rawDs = Number.isNaN(dynScale) || dynScale === 0 ? 1 : dynScale;
      const expectedDs = Math.min(1, Math.max(cfg.minDynScale, rawDs));
      assert.ok(r.pixelRatio <= base.basePixelRatio + 1e-12, `${preset} dynScale ${dynScale} never exceeds prBase`);
      approx(r.pixelRatio, Math.max(0.5, base.basePixelRatio * expectedDs));
      approx(r.basePixelRatio, base.basePixelRatio);
    }
  }
  // Explicit lite floor checks from contract.
  const liteBase = computePixelRatio({ width: 1920, height: 1080, dpr: 1, coarse: false, preset: 'lite' }).basePixelRatio;
  const liteFloor = computePixelRatio({ width: 1920, height: 1080, dpr: 1, coarse: false, preset: 'lite', dynScale: 0.75 });
  assert.ok(liteFloor.pixelRatio >= liteBase * 0.75 - 1e-12);
  assert.ok(liteFloor.pixelRatio <= liteBase);
});

test('computePixelRatio: non-finite / boundary inputs stay finite and safe', () => {
  const cases = [
    undefined,
    {},
    { width: NaN, height: Infinity, dpr: NaN, dynScale: NaN, preset: 'nope' },
    { width: -Infinity, height: -50, dpr: -Infinity, dynScale: -Infinity, preset: 'lite', coarse: true },
    { width: Infinity, height: 1080, dpr: Infinity, dynScale: Infinity, preset: 'high' },
    { width: 0, height: 0, dpr: -5, dynScale: 0, preset: 'high' },
  ];
  for (const input of cases) {
    const r = computePixelRatio(input);
    assert.ok(Number.isFinite(r.pixelRatio) && r.pixelRatio >= 0.5, `finite pixelRatio for ${JSON.stringify(input)}`);
    assert.ok(Number.isFinite(r.basePixelRatio) && r.basePixelRatio >= 0, 'finite basePixelRatio');
    assert.ok(Number.isInteger(r.internalWidth) && r.internalWidth >= 0, 'finite integer internalWidth');
    assert.ok(Number.isInteger(r.internalHeight) && r.internalHeight >= 0, 'finite integer internalHeight');
    assert.ok(r.tierConfig === PRESET_CONFIG.lite || r.tierConfig === PRESET_CONFIG.standard || r.tierConfig === PRESET_CONFIG.high);
  }
  // Exact spec formula checks for 0 and negative dpr/dynScale fallback semantics.
  const negDpr = computePixelRatio({ width: 1, height: 1, dpr: -5, dynScale: 1, preset: 'high' });
  assert.equal(negDpr.basePixelRatio, 0.5);
  assert.equal(negDpr.pixelRatio, 0.5, '0.5 final pixelRatio floor applies');
});

test('chooseInitialAutoTier: software renderer, low-end memory/cores, and default rules', () => {
  const softwareNames = [
    'Google SwiftShader',
    'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)',
    'llvmpipe (LLVM 15.0.7, 256 bits)',
    'Mesa Software Rasterizer',
    'softpipe',
    'Microsoft Basic Render Driver',
  ];
  for (const rendererName of softwareNames) {
    assert.deepEqual(
      chooseInitialAutoTier({ coarse: false, isWebView: false, deviceMemory: 16, hardwareConcurrency: 16, rendererName }),
      { startTier: 'lite', maxTier: 'lite' },
      rendererName,
    );
    assert.deepEqual(
      chooseInitialAutoTier({ deviceMemory: 2, hardwareConcurrency: 2, rendererName }),
      { startTier: 'lite', maxTier: 'lite' },
      'software cap takes precedence over low-end maxTier standard',
    );
  }

  for (const dev of [
    { deviceMemory: 4, hardwareConcurrency: 8 },
    { deviceMemory: 2, hardwareConcurrency: 16 },
    { deviceMemory: 1, hardwareConcurrency: 8 },
    { deviceMemory: 8, hardwareConcurrency: 4 },
    { deviceMemory: 8, hardwareConcurrency: 2 },
    { deviceMemory: 8, hardwareConcurrency: 1 },
  ]) {
    assert.deepEqual(chooseInitialAutoTier(dev), { startTier: 'lite', maxTier: 'standard' });
  }

  for (const normal of [
    { deviceMemory: 8, hardwareConcurrency: 8, rendererName: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11)' },
    { deviceMemory: 6, hardwareConcurrency: 6 },
    { deviceMemory: 0, hardwareConcurrency: 0 },
    { deviceMemory: undefined, hardwareConcurrency: undefined },
    { deviceMemory: NaN, hardwareConcurrency: NaN },
    { deviceMemory: -2, hardwareConcurrency: -1 },
    { coarse: true, isWebView: true, deviceMemory: 8, hardwareConcurrency: 8 },
    { deviceMemory: 8, hardwareConcurrency: 8, rendererName: 12345 },
  ]) {
    assert.deepEqual(chooseInitialAutoTier(normal), { startTier: 'standard', maxTier: 'high' });
  }
  assert.deepEqual(chooseInitialAutoTier(), { startTier: 'standard', maxTier: 'high' });
  assert.deepEqual(chooseInitialAutoTier({ deviceMemory: 4, rendererName: 'SwiftShader' }), { startTier: 'lite', maxTier: 'lite' });
});

test('createAutoState: defaults, validation, scale clamping', () => {
  assert.deepEqual(createAutoState(), {
    tier: 'standard',
    maxTier: 'high',
    scale: 1,
    cooldownMs: 2500,
    badWindows: 0,
    goodMs: 0,
    baselineMs: 0,
  });
  assert.deepEqual(createAutoState({ startTier: 'lite', maxTier: 'standard', scale: 0.85 }), {
    tier: 'lite',
    maxTier: 'standard',
    scale: 0.85,
    cooldownMs: 2500,
    badWindows: 0,
    goodMs: 0,
    baselineMs: 0,
  });
  assert.equal(createAutoState({ scale: 0.1 }).scale, 0.75);
  assert.equal(createAutoState({ scale: 9 }).scale, 1);
  assert.equal(createAutoState({ scale: 0 }).scale, 1, 'init.scale || 1 maps 0 to default 1');
  assert.equal(createAutoState({ scale: NaN }).scale, 1);
  assert.equal(createAutoState({ scale: Infinity }).scale, 1);
  const weird = createAutoState({ startTier: 'ultra', maxTier: 42 });
  assert.equal(weird.tier, 'standard');
  assert.equal(weird.maxTier, 'high');
});

test('auto controller: 30fps target lock over 20 simulated seconds never falsely degrades', () => {
  for (const windowMs of [500, 1000, 2000]) {
    let s = createAutoState({ startTier: 'high', maxTier: 'high' });
    const steps = Math.ceil(20000 / windowMs);
    for (let i = 0; i < steps; i++) {
      const jitter = Math.sin(i * 1.37) * 0.12;
      const r = stepAutoControl(s, {
        medianMs: 33.333 + jitter,
        avgMs: 33.5 + jitter,
        p90Ms: 34.1,
        windowMs,
        targetFps: 30,
      });
      assert.equal(r.changed, false, `no change at step ${i} window ${windowMs}`);
      assert.equal(r.changedKind, 'none');
      s = r.state;
      assert.equal(s.tier, 'high');
      assert.equal(s.scale, 1);
      assert.ok(s.baselineMs > 32 && s.baselineMs < 35, `baseline stays around 33.3ms (${s.baselineMs})`);
    }
  }
});

test('auto controller: 120fps target on a 60Hz screen (16.7ms) is not misjudged as slow over 20s', () => {
  let s = createAutoState({ startTier: 'high', maxTier: 'high' });
  for (let i = 0; i < 40; i++) {
    const r = stepAutoControl(s, {
      medianMs: 16.7 + (i % 2) * 0.05,
      avgMs: 16.75,
      p90Ms: 16.9,
      windowMs: 500,
      targetFps: 120,
    });
    assert.equal(r.changed, false);
    s = r.state;
  }
  assert.equal(s.tier, 'high');
  assert.equal(s.scale, 1);
  approx(s.baselineMs, 16.7, 0.02);
});

test('auto controller: sustained 50ms frames downgrade scale first then tier, with >=3s between changes', () => {
  let s = createAutoState({ startTier: 'high', maxTier: 'high' });
  // Establish a healthy 60Hz baseline (~16.67ms) first.
  for (let i = 0; i < 3; i++) {
    const r = stepAutoControl(s, { medianMs: 16.67, avgMs: 16.8, p90Ms: 17.2, windowMs: 1000, targetFps: 60 });
    assert.equal(r.changed, false);
    s = r.state;
  }
  approx(s.baselineMs, 16.67);

  const changes = [];
  let elapsed = 0;
  let prev = s;
  for (let i = 0; i < 60; i++) {
    elapsed += 1000;
    const r = stepAutoControl(prev, { medianMs: 50, avgMs: 53, p90Ms: 62, windowMs: 1000, targetFps: 60 });
    s = r.state;
    assert.ok(s.scale >= getTierConfig(s.tier).minDynScale - 1e-12, 'scale never drops below tier minDynScale');
    assert.ok(s.baselineMs <= 16.67 + 1e-9, 'baseline never drifts upward when device gets slower');
    if (r.changed) {
      changes.push({ t: elapsed, kind: r.changedKind, tier: s.tier, scale: s.scale });
      assert.ok(prev.tier !== 'lite' || r.changedKind === 'scale', 'tier never drops below lite');
    }
    prev = s;
  }

  assert.ok(changes.length >= 4);
  assert.deepEqual(changes[0], { t: 2000, kind: 'scale', tier: 'high', scale: 0.92 }, 'first action reduces scale on high');
  assert.deepEqual(changes[1], { t: 6000, kind: 'scale', tier: 'high', scale: 0.84 });
  assert.deepEqual(changes[2], { t: 10000, kind: 'scale', tier: 'high', scale: 0.8 }, 'reaches high minDynScale 0.8 before tier drop');
  assert.deepEqual(changes[3], { t: 14000, kind: 'tier', tier: 'standard', scale: 1 }, 'then drops tier and resets scale to 1');

  // General invariants: no two changes within 3s, scale changes precede each tier drop at floor, never below lite/minScale.
  let lastScaleBeforeTierDrop = null;
  for (let i = 0; i < changes.length; i++) {
    if (i > 0) assert.ok(changes[i].t - changes[i - 1].t >= 3000, `changes ${i - 1} and ${i} separated by >=3s`);
    if (changes[i].kind === 'tier') {
      assert.ok(lastScaleBeforeTierDrop !== null, 'scale reduction attempted before tier drop');
      assert.ok(
        lastScaleBeforeTierDrop <= getTierConfig(changes[i].tier === 'standard' ? 'high' : 'standard').minDynScale + 0.02,
        'tier dropped only after scale reached near tier floor',
      );
      assert.equal(changes[i].scale, 1);
      lastScaleBeforeTierDrop = null;
    } else {
      lastScaleBeforeTierDrop = changes[i].scale;
    }
  }

  assert.equal(s.tier, 'lite', 'eventually settles at lite under sustained 50ms load');
  assert.ok(s.scale >= PRESET_CONFIG.lite.minDynScale);
  // Once at lite floor and bad continues, it stops emitting change events rather than thrashing.
  for (let i = 0; i < 10; i++) {
    const r = stepAutoControl(s, { medianMs: 50, avgMs: 53, windowMs: 1000, targetFps: 60 });
    assert.equal(r.changed, false);
    assert.equal(r.changedKind, 'none');
    assert.equal(r.state.tier, 'lite');
    assert.ok(r.state.scale >= PRESET_CONFIG.lite.minDynScale);
    s = r.state;
  }
});

test('auto controller: pathological stalls (medianMs >= 220ms) are ignored as bad frames', () => {
  let s = { ...createAutoState({ startTier: 'high', maxTier: 'high' }), baselineMs: 16.67, cooldownMs: 0 };
  for (let i = 0; i < 10; i++) {
    const r = stepAutoControl(s, { medianMs: 300, avgMs: 340, windowMs: 1000, targetFps: 60 });
    assert.equal(r.changed, false);
    assert.equal(r.state.badWindows, 0);
    assert.equal(r.state.tier, 'high');
    assert.equal(r.state.scale, 1);
    s = r.state;
  }
});

test('auto controller: forceBaselineReset updates baseline/cooldown/counters without tier/scale change', () => {
  const s0 = {
    ...createAutoState({ startTier: 'high', maxTier: 'high' }),
    scale: 0.88,
    baselineMs: 16.67,
    cooldownMs: 100,
    badWindows: 1,
    goodMs: 500,
  };
  const frozen = deepFreeze({ ...s0 });
  const r = stepAutoControl(frozen, {
    medianMs: 45, avgMs: 47, windowMs: 1000, targetFps: 60, forceBaselineReset: true,
  });
  assert.equal(r.changed, false);
  assert.equal(r.changedKind, 'none');
  assert.deepEqual(r.state, {
    tier: 'high',
    maxTier: 'high',
    scale: 0.88,
    cooldownMs: 2500,
    badWindows: 0,
    goodMs: 0,
    baselineMs: 45,
  });

  // After baseline reset to 45ms, a steady 45ms cadence is now normal: never marked bad (may recover scale upward).
  let s = r.state;
  for (let i = 0; i < 12; i++) {
    const next = stepAutoControl(s, { medianMs: 45, avgMs: 46, windowMs: 1000, targetFps: 60 });
    assert.equal(next.changedKind === 'tier', false, 'no tier downgrade after baseline reset to current cadence');
    assert.equal(next.state.badWindows, 0, '45ms frames not counted as bad against 45ms baseline');
    assert.ok(next.state.scale >= 0.88, 'scale never decreases against new 45ms baseline');
    s = next.state;
  }
});

test('auto controller: recovery raises scale then tier, respects cooldown/goodMs and caps at maxTier', () => {
  const initial = {
    ...createAutoState({ startTier: 'lite', maxTier: 'standard' }),
    scale: 0.8,
    cooldownMs: 0,
    goodMs: 0,
    badWindows: 0,
    baselineMs: 20,
  };
  let s = initial;
  const changes = [];
  let elapsed = 0;
  for (let i = 0; i < 60; i++) {
    elapsed += 1000;
    const r = stepAutoControl(s, { medianMs: 19.5, avgMs: 19.8, p90Ms: 20.1, windowMs: 1000, targetFps: 60 });
    s = r.state;
    assert.ok(TIER_ORDER.indexOf(s.tier) <= TIER_ORDER.indexOf('standard'), 'tier never exceeds maxTier standard');
    assert.ok(s.scale <= 1 && s.scale >= 0.75);
    if (r.changed) {
      changes.push({ t: elapsed, kind: r.changedKind, tier: s.tier, scale: s.scale, cooldownMs: s.cooldownMs, goodMs: s.goodMs });
    }
  }

  assert.deepEqual(changes.map((c) => ({ t: c.t, kind: c.kind, tier: c.tier, scale: c.scale })), [
    { t: 7000, kind: 'scale', tier: 'lite', scale: 0.86 },
    { t: 14000, kind: 'scale', tier: 'lite', scale: 0.92 },
    { t: 21000, kind: 'scale', tier: 'lite', scale: 0.98 },
    { t: 28000, kind: 'scale', tier: 'lite', scale: 1 },
    { t: 35000, kind: 'tier', tier: 'standard', scale: 1 },
  ]);
  for (let i = 1; i < changes.length; i++) {
    assert.ok(changes[i].t - changes[i - 1].t >= 7000, 'recovery waits for 7s goodMs accumulation after each change');
  }
  assert.equal(s.tier, 'standard', 'capped at maxTier standard, never climbs to high');
  assert.equal(s.scale, 1);

  // Recovery can climb high when maxTier allows it.
  let s2 = { ...createAutoState({ startTier: 'standard', maxTier: 'high' }), cooldownMs: 0, baselineMs: 20 };
  for (let i = 0; i < 8; i++) {
    s2 = stepAutoControl(s2, { medianMs: 19.5, avgMs: 19.8, windowMs: 1000, targetFps: 60 }).state;
  }
  assert.equal(s2.tier, 'high');
  assert.equal(s2.scale, 1);
});

test('auto controller: recovery blocked when avgMs or medianMs still exceeds thresholds', () => {
  // avgMs >= refMs * 1.15 blocks recovery even when medianMs < refMs * 1.1.
  let sAvg = { ...createAutoState({ startTier: 'lite', maxTier: 'high' }), scale: 0.85, cooldownMs: 0, baselineMs: 20 };
  for (let i = 0; i < 20; i++) {
    const r = stepAutoControl(sAvg, { medianMs: 20.5, avgMs: 24, windowMs: 1000, targetFps: 60 });
    assert.equal(r.changed, false);
    sAvg = r.state;
  }
  assert.equal(sAvg.scale, 0.85);

  // medianMs >= refMs * 1.1 blocks recovery.
  let sMed = { ...createAutoState({ startTier: 'lite', maxTier: 'high' }), scale: 0.85, cooldownMs: 0, baselineMs: 20 };
  for (let i = 0; i < 20; i++) {
    const r = stepAutoControl(sMed, { medianMs: 22.5, avgMs: 20, windowMs: 1000, targetFps: 60 });
    assert.equal(r.changed, false);
    sMed = r.state;
  }
  assert.equal(sMed.scale, 0.85);
});

test('baseline: adapts downward toward faster observed medians and never drifts up', () => {
  let s = { ...createAutoState({ startTier: 'standard', maxTier: 'high' }), baselineMs: 16.67, cooldownMs: 0 };
  const r1 = stepAutoControl(s, { medianMs: 8.33, avgMs: 8.4, windowMs: 500, targetFps: 120 });
  approx(r1.state.baselineMs, 16.67 * 0.85 + 8.33 * 0.15);
  s = r1.state;
  for (let i = 0; i < 100; i++) {
    s = stepAutoControl(s, { medianMs: 8.33, avgMs: 8.4, windowMs: 500, targetFps: 120 }).state;
  }
  // Decay stops inside hysteresis band once medianMs >= baselineMs * 0.97 (baseline <= medianMs / 0.97 ≈ 8.588).
  assert.ok(s.baselineMs >= 8.33 && s.baselineMs < 8.6, `baseline converged near 8.33ms (${s.baselineMs})`);
});

test('resetAutoWindows & withBaselineReset: clean shallow copies and clean re-baselining via next step', () => {
  const base = {
    ...createAutoState({ startTier: 'high', maxTier: 'standard' }),
    scale: 0.92,
    baselineMs: 16.67,
    cooldownMs: 500,
    badWindows: 3,
    goodMs: 1200,
  };
  const frozen = deepFreeze({ ...base });

  const r1 = resetAutoWindows(frozen);
  assert.notEqual(r1, frozen);
  assert.deepEqual(r1, { ...base, badWindows: 0, goodMs: 0 });

  const r2 = resetAutoWindows(frozen, { forceBaselineReset: true });
  assert.deepEqual(r2, { ...base, baselineMs: 0, badWindows: 0, goodMs: 0 });
  // Next stepAutoControl sees baselineMs: 0 -> re-baselines to observed median without degrading.
  const afterR2 = stepAutoControl(r2, { medianMs: 33.33, avgMs: 33.5, windowMs: 1000, targetFps: 30 });
  assert.equal(afterR2.changed, false);
  approx(afterR2.state.baselineMs, 33.33);
  assert.equal(afterR2.state.tier, 'high');
  assert.equal(afterR2.state.scale, 0.92);

  const w1 = withBaselineReset(frozen);
  assert.deepEqual(w1, {
    ...base,
    baselineMs: 0,
    cooldownMs: 2000,
    badWindows: 0,
    goodMs: 0,
  });
  const highCooldown = { ...frozen, cooldownMs: 5500 };
  assert.equal(withBaselineReset(highCooldown).cooldownMs, 5500);

  // Old baseline 16.67 would have flagged 30ms as bad (30 > 16.67*1.24), but baselineMs=0 forces re-baseline.
  const afterW1 = stepAutoControl(w1, { medianMs: 30, avgMs: 31, windowMs: 1000, targetFps: 60 });
  assert.equal(afterW1.changed, false);
  assert.equal(afterW1.state.badWindows, 0);
  approx(afterW1.state.baselineMs, 30);
  assert.equal(afterW1.state.tier, 'high');
  assert.equal(afterW1.state.scale, 0.92);
});

test('immutability: input state and sample objects are never mutated and returned state is a new object', () => {
  const baseState = deepFreeze({
    ...createAutoState({ startTier: 'high', maxTier: 'high' }),
    scale: 0.85,
    baselineMs: 16.67,
    cooldownMs: 0,
    goodMs: 8000,
    nestedMeta: { tag: [1, 2, 3] },
  });
  const snapshot = JSON.parse(JSON.stringify(baseState));

  const samples = [
    { medianMs: 16.67, avgMs: 16.8, windowMs: 1000, targetFps: 60 },
    { medianMs: 60, avgMs: 62, windowMs: 1000, targetFps: 60 },
    { medianMs: 50, avgMs: 52, windowMs: 1000, targetFps: 60, forceBaselineReset: true },
    { medianMs: NaN, avgMs: NaN, windowMs: NaN, targetFps: 60 },
  ];
  for (const sample of samples) {
    deepFreeze(sample);
    const r = stepAutoControl(baseState, sample);
    assert.notEqual(r.state, baseState);
    assert.deepEqual(baseState, snapshot, 'input state unchanged');
  }

  // At tier-drop branch (scale already at floor) input remains untouched too.
  const floorState = deepFreeze({
    ...createAutoState({ startTier: 'high', maxTier: 'high' }),
    scale: 0.8,
    baselineMs: 16.67,
    cooldownMs: 0,
    badWindows: 1,
  });
  const floorSnapshot = JSON.parse(JSON.stringify(floorState));
  const dropRes = stepAutoControl(floorState, deepFreeze({ medianMs: 55, avgMs: 58, windowMs: 1000, targetFps: 60 }));
  assert.equal(dropRes.changedKind, 'tier');
  assert.notEqual(dropRes.state, floorState);
  assert.deepEqual(floorState, floorSnapshot);

  // Nested references are not mutated either.
  assert.equal(dropRes.state.maxTier, 'high');

  const opts = deepFreeze({ width: 1920, height: 1080, dpr: 1.5, coarse: false, preset: 'high', dynScale: 0.9 });
  computePixelRatio(opts);
  const initOpts = deepFreeze({ coarse: true, isWebView: true, deviceMemory: 4, hardwareConcurrency: 4, rendererName: 'llvmpipe' });
  chooseInitialAutoTier(initOpts);
  const autoInit = deepFreeze({ startTier: 'lite', maxTier: 'standard', scale: 0.9 });
  createAutoState(autoInit);
  assert.deepEqual(opts, { width: 1920, height: 1080, dpr: 1.5, coarse: false, preset: 'high', dynScale: 0.9 });
  assert.deepEqual(autoInit, { startTier: 'lite', maxTier: 'standard', scale: 0.9 });
});

test('robustness: non-finite/invalid samples return unchanged values with changed=false and changedKind=none', () => {
  const state = {
    ...createAutoState({ startTier: 'high', maxTier: 'high' }),
    scale: 0.9,
    baselineMs: 16.67,
    cooldownMs: 1500,
  };
  const badSamples = [
    undefined,
    null,
    {},
    { medianMs: 0, avgMs: 10, windowMs: 1000 },
    { medianMs: -16, avgMs: -10, windowMs: 1000 },
    { medianMs: NaN, avgMs: 20, windowMs: 1000 },
    { medianMs: Infinity, avgMs: 20, windowMs: 1000 },
    { medianMs: 20, avgMs: 20, windowMs: 0 },
    { medianMs: 20, avgMs: 20, windowMs: -100 },
    { medianMs: 20, avgMs: 20, windowMs: NaN },
    { medianMs: 20, avgMs: 20, windowMs: Infinity },
  ];
  for (const sample of badSamples) {
    const r = stepAutoControl(state, sample);
    assert.equal(r.changed, false);
    assert.equal(r.changedKind, 'none');
    assert.notEqual(r.state, state);
    assert.deepEqual(r.state, state);
  }
  // Missing state object also handled safely without throwing.
  const fromNothing = stepAutoControl(undefined, { medianMs: 16.7, avgMs: 16.8, windowMs: 1000 });
  assert.equal(fromNothing.changed, false);
  assert.equal(typeof fromNothing.state.baselineMs, 'number');
});

test('budgetMs: slow first window cannot become baseline, severe over-budget downgrades immediately', () => {
  // 首帧就 45ms/帧（约 22fps）时，旧版相对基线会把 45ms 当正常而永不降档；
  // 传入绝对预算 16.8ms 后，基线被钳制到预算，并在首个窗口立即降分辨率。
  const first = stepAutoControl(createAutoState({ startTier: 'standard', maxTier: 'high' }), {
    medianMs: 45, avgMs: 48, p90Ms: 55, windowMs: 1200, targetFps: 60, budgetMs: 16.8,
  });
  assert.equal(first.changed, true);
  assert.equal(first.changedKind, 'scale');
  assert.ok(first.state.scale < 1, 'scale dropped on first slow window');
  assert.ok(first.state.baselineMs <= 16.8 + 1e-9, 'baseline capped by absolute budget');

  // 30fps 省电锁帧下 33.3ms 属正常，不应被 16.8ms 预算误判为掉帧
  const s30 = createAutoState({ startTier: 'standard', maxTier: 'high' });
  const r30 = stepAutoControl(s30, {
    medianMs: 33.3, avgMs: 33.5, p90Ms: 34, windowMs: 1200, targetFps: 30, budgetMs: 33.4,
  });
  assert.equal(r30.changed, false, '33.3ms frames are normal under 30fps budget');
  assert.ok(r30.state.baselineMs <= 33.4 + 1e-9);

  // 分辨率已到底时，严重超时直接降档且冷却明显缩短
  const floorState = {
    ...createAutoState({ startTier: 'standard', maxTier: 'high' }),
    scale: 0.78, baselineMs: 16.8, cooldownMs: 0,
  };
  const dropped = stepAutoControl(floorState, {
    medianMs: 50, avgMs: 52, p90Ms: 60, windowMs: 1200, targetFps: 60, budgetMs: 16.8,
  });
  assert.equal(dropped.changedKind, 'tier');
  assert.equal(dropped.state.tier, 'lite');
  assert.ok(dropped.state.cooldownMs <= 1800);
});

test('chooseInitialAutoTier: weak integrated/mobile GPU starts at lite even with plenty of RAM/cores', () => {
  for (const rendererName of [
    'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0)',
    'ANGLE (Intel, Intel(R) HD Graphics 4000 Direct3D11)',
    'ANGLE (ARM, Mali-G52, OpenGL ES 3.2)',
    'ANGLE (Qualcomm, Adreno (TM) 512, OpenGL ES 3.2)',
  ]) {
    assert.deepEqual(
      chooseInitialAutoTier({ deviceMemory: 8, hardwareConcurrency: 8, rendererName }),
      { startTier: 'lite', maxTier: 'standard' },
      rendererName,
    );
  }
});
