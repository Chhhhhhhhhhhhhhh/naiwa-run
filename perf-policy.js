/* 奶娃快跑 · 画质档位预设、像素预算与自动画质纯策略（无 DOM/存储/时钟/随机数依赖） */
(() => {
  'use strict';

  const PRESETS = Object.freeze(['auto', 'lite', 'standard', 'high']);
  const LABELS = Object.freeze({
    auto: '🔄 自动',
    lite: '⚡ 流畅',
    standard: '✨ 标准',
    high: '💎 高画质',
  });
  const SHORT_LABELS = Object.freeze({
    auto: '自动',
    lite: '流畅',
    standard: '标准',
    high: '高画质',
  });

  const PRESET_CONFIG = Object.freeze({
    lite: Object.freeze({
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
    }),
    standard: Object.freeze({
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
    }),
    high: Object.freeze({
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
    }),
  });

  const TIER_ORDER = Object.freeze(['lite', 'standard', 'high']);

  function isTier(value) {
    return value === 'lite' || value === 'standard' || value === 'high';
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function finiteNumber(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }

  /**
   * 档位参数查询：'auto'、未知字符串或原型键（如 'toString'）一律回退到 standard 配置。
   * @param {string} preset
   */
  function getTierConfig(preset) {
    return isTier(preset) ? PRESET_CONFIG[preset] : PRESET_CONFIG.standard;
  }

  /**
   * 用户手动档位优先；'auto' 或非法值时采用自动档位判定结果。
   */
  function resolveEffectivePreset(userPreset, autoTier) {
    if (isTier(userPreset)) return userPreset;
    if (isTier(autoTier)) return autoTier;
    return 'standard';
  }

  /**
   * 从本地存储恢复画质偏好：优先新版 storedPreset，其次迁移旧版 bloom 开关（'1'→high，'0'→lite），默认 'auto'。
   */
  function resolveInitialPreset(storedPreset, legacyBloom) {
    if (PRESETS.includes(storedPreset)) return storedPreset;
    if (legacyBloom === '1') return 'high';
    if (legacyBloom === '0') return 'lite';
    return 'auto';
  }

  /**
   * 计算渲染像素比与内部渲染分辨率（同时受 DPR、档位像素比上限与像素总量预算约束，不设 base 0.75 下限）。
   */
  function computePixelRatio(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const cfg = getTierConfig(o.preset);
    const coarse = Boolean(o.coarse);
    const rawW = Number(o.width);
    const rawH = Number(o.height);
    const w = Number.isFinite(rawW) ? Math.max(1, rawW || 1) : 1;
    const h = Number.isFinite(rawH) ? Math.max(1, rawH || 1) : 1;
    const dprV = clamp(Number(o.dpr) || 1, 0.5, 4);
    const ds = clamp(Number(o.dynScale) || 1, cfg.minDynScale, 1);

    const maxMP = (coarse ? cfg.maxMPMobile : cfg.maxMPDesktop) * 1000000;
    const mpCap = Math.sqrt(maxMP / (w * h));
    const prBase = Math.min(dprV, coarse ? cfg.pixelCapMobile : cfg.pixelCapDesktop, mpCap);
    // 0.5 下限：4K 标准/流畅档按 MP 预算本应低至 ~0.51，旧 0.6 下限会反超预算 35~43% 并让自动降分辨率失效
    const pixelRatio = Math.max(0.5, prBase * ds);

    return {
      pixelRatio,
      internalWidth: Math.floor(w * pixelRatio),
      internalHeight: Math.floor(h * pixelRatio),
      basePixelRatio: prBase,
      tierConfig: cfg,
    };
  }

  /**
   * 首局自动画质起始档位与自动恢复上限。
   */
  function chooseInitialAutoTier(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const rendererName = o.rendererName;
    const software = typeof rendererName === 'string'
      && /swiftshader|llvmpipe|software|softpipe|basic render/i.test(rendererName);
    if (software) return { startTier: 'lite', maxTier: 'lite' };

    // 中低端集成/移动 GPU 即使内存和核心数不少，像素填充率也扛不住标准档；起始就用流畅档，
    // 等实测帧率稳定达标后再由自动控制器逐步升档，避免开局前几十秒明显卡顿。
    const weakGpu = typeof rendererName === 'string'
      && /intel.*(?:hd|uhd) graphics|mali-[gt]?[34]\d\d|mali-g5[0-2]|adreno[^0-9]*[345]\d\d|powervr/i.test(rendererName);
    if (weakGpu) return { startTier: 'lite', maxTier: 'standard' };

    const lowMemory = o.deviceMemory > 0 && o.deviceMemory <= 4;
    const lowCores = o.hardwareConcurrency > 0 && o.hardwareConcurrency <= 4;
    if (lowMemory || lowCores) return { startTier: 'lite', maxTier: 'standard' };

    return { startTier: 'standard', maxTier: 'high' };
  }

  function createAutoState(init) {
    const i = init && typeof init === 'object' ? init : {};
    return {
      tier: isTier(i.startTier) ? i.startTier : 'standard',
      maxTier: isTier(i.maxTier) ? i.maxTier : 'high',
      scale: clamp(Number(i.scale) || 1, 0.75, 1),
      cooldownMs: 2500,
      badWindows: 0,
      goodMs: 0,
      baselineMs: 0,
    };
  }

  /**
   * 自动画质控制器单步推进（纯函数：不修改 state / sample，返回新的 state 与变更标记）。
   *
   * 基线语义（调用方在 targetFps / 手动 preset 变化或切回前台时通过 sample.forceBaselineReset 或
   * resetAutoWindows(state, { forceBaselineReset: true }) / withBaselineReset(state) 触发重估）：
   * - 首个有效样本（或 state.baselineMs <= 0）以实测 medianMs 作为基线，因此 30fps 省电锁帧（33.3ms）
   *   与 60Hz 屏幕下设置 120fps 目标（16.7ms）都会以设备真实节律为基准，不会被误判为掉帧；
   * - 之后基线只向下缓慢适配更快的实测帧间隔（medianMs < baselineMs * 0.97 时 15% 收敛），
   *   绝不向上漂移，防止设备变慢后把“慢”重新定义成“正常”；
   * - 可选 sample.budgetMs 提供绝对帧时长预算（如 60fps 目标 16.8ms / 30fps 锁帧 33.4ms）：
   *   基线不得慢于预算，且首个窗口就显著超预算（median > budget × 1.35）时立刻降分辨率/降档，
   *   避免开局即卡的低端机把慢速误当成基线而长期不降档；
   * - forceBaselineReset=true 的样本只重设基线/冷却/计数，不在该样本做档位或缩放变更。
   */
  function stepAutoControl(state, sample) {
    const s = state && typeof state === 'object' ? state : createAutoState();
    const m = sample && typeof sample === 'object' ? sample : {};

    const medianMs = Number(m.medianMs);
    const windowMs = Number(m.windowMs);
    const rawBudget = Number(m.budgetMs);
    // 绝对帧时长预算（可选）：不传时完全保持旧版“纯相对基线”语义；传入后基线不得慢于预算值，
    // 让首帧就卡（如 45ms/帧）的低端设备也能立刻降档，而不是把慢速误当成自己的正常基线。
    const budgetMs = Number.isFinite(rawBudget) && rawBudget > 0 ? rawBudget : 0;
    if (!Number.isFinite(medianMs) || !(medianMs > 0)
      || !Number.isFinite(windowMs) || !(windowMs > 0)) {
      return { state: { ...s }, changed: false, changedKind: 'none' };
    }

    const prevBadWindowsRaw = Number(s.badWindows);
    const prevGoodMsRaw = Number(s.goodMs);
    const prevCooldownRaw = Number(s.cooldownMs);
    const prevBaselineRaw = Number(s.baselineMs);
    const prevBadWindows = Number.isFinite(prevBadWindowsRaw) && prevBadWindowsRaw > 0 ? prevBadWindowsRaw : 0;
    const prevGoodMs = Number.isFinite(prevGoodMsRaw) && prevGoodMsRaw > 0 ? prevGoodMsRaw : 0;
    const prevCooldown = Number.isFinite(prevCooldownRaw) && prevCooldownRaw > 0 ? prevCooldownRaw : 0;

    let tier = isTier(s.tier) ? s.tier : 'standard';
    const maxTier = isTier(s.maxTier) ? s.maxTier : 'high';
    let scale = finiteNumber(s.scale, 1);

    if (m.forceBaselineReset) {
      return {
        state: {
          tier,
          maxTier,
          scale,
          cooldownMs: 2500,
          badWindows: 0,
          goodMs: 0,
          baselineMs: budgetMs > 0 ? Math.min(medianMs, budgetMs) : medianMs,
        },
        changed: false,
        changedKind: 'none',
      };
    }

    let baselineMs = Number.isFinite(prevBaselineRaw) && prevBaselineRaw > 0 ? prevBaselineRaw : medianMs;
    if (medianMs < baselineMs * 0.97) {
      baselineMs = baselineMs * 0.85 + medianMs * 0.15;
    }
    if (budgetMs > 0) baselineMs = Math.min(baselineMs, budgetMs);

    // 直接以实测基线 refMs 对比：30fps 锁帧（33.3ms）与 60Hz 屏幕跑 120fps 目标（16.7ms）均按真实基线判定。
    const refMs = baselineMs;
    const rawAvg = Number(m.avgMs);
    const avgMs = Number.isFinite(rawAvg) ? rawAvg : medianMs;

    const isBad = medianMs > refMs * 1.24 && avgMs > refMs * 1.18 && medianMs < 220;
    // 明确超过绝对帧预算（如 60fps 目标下持续 >22.7ms）时无需等两轮窗口与长冷却，立刻降分辨率/降档
    const severe = budgetMs > 0 && medianMs > budgetMs * 1.35 && avgMs > budgetMs * 1.2;
    let cooldownMs = Math.max(0, prevCooldown - windowMs);
    let badWindows = prevBadWindows;
    if (severe) {
      badWindows = Math.max(badWindows, 2);
      cooldownMs = 0;
    }
    let goodMs = prevGoodMs;
    let changed = false;
    let changedKind = 'none';

    if (isBad) {
      badWindows = severe ? 2 : prevBadWindows + 1;
      goodMs = 0;
      if (badWindows >= 2 && cooldownMs <= 0) {
        const cfg = getTierConfig(tier);
        if (scale > cfg.minDynScale + 0.01) {
          scale = Math.max(cfg.minDynScale, Number((scale - (severe ? 0.12 : 0.08)).toFixed(3)));
          changed = true;
          changedKind = 'scale';
        } else if (tier !== 'lite') {
          const idx = TIER_ORDER.indexOf(tier);
          tier = TIER_ORDER[Math.max(0, idx - 1)];
          scale = 1;
          changed = true;
          changedKind = 'tier';
        }
        if (changed) {
          cooldownMs = severe ? 1800 : 3200;
          badWindows = 0;
          goodMs = 0;
        }
      }
    } else {
      badWindows = 0;
      goodMs = prevGoodMs + windowMs;
      if (cooldownMs <= 0 && goodMs >= 7000 && medianMs < refMs * 1.1 && avgMs < refMs * 1.15) {
        const tierIndex = TIER_ORDER.indexOf(tier);
        const maxIndex = TIER_ORDER.indexOf(maxTier);
        if (scale < 0.995) {
          scale = Math.min(1, Number((scale + 0.06).toFixed(3)));
          changed = true;
          changedKind = 'scale';
        } else if (tierIndex < maxIndex) {
          tier = TIER_ORDER[Math.min(maxIndex, tierIndex + 1)];
          scale = 1;
          changed = true;
          changedKind = 'tier';
        }
        if (changed) {
          cooldownMs = 4500;
          goodMs = 0;
        }
      }
    }

    return {
      state: {
        tier,
        maxTier,
        scale,
        cooldownMs,
        badWindows,
        goodMs,
        baselineMs,
      },
      changed,
      changedKind,
    };
  }

  /**
   * 切后台 / 可见性恢复 / 手动切档后清空窗口统计（浅拷贝，不修改原 state）。
   * 若 forceBaselineReset=true，将 baselineMs 置 0，使下一次有效 stepAutoControl 以新 medianMs 重建基线。
   */
  function resetAutoWindows(state, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const s = state && typeof state === 'object' ? state : createAutoState();
    const next = { ...s, badWindows: 0, goodMs: 0 };
    if (opts.forceBaselineReset) next.baselineMs = 0;
    return next;
  }

  /**
   * 请求下一次有效样本重新估计基线，同时保证至少 2000ms 冷却，绝不直接改动 tier / scale。
   */
  function withBaselineReset(state) {
    const s = state && typeof state === 'object' ? state : createAutoState();
    const cd = Number(s.cooldownMs);
    return {
      ...s,
      baselineMs: 0,
      cooldownMs: Math.max(Number.isFinite(cd) ? cd : 0, 2000),
      badWindows: 0,
      goodMs: 0,
    };
  }

  const NaiwaPerfPolicy = {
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
  };

  if (typeof window !== 'undefined') window.NaiwaPerfPolicy = NaiwaPerfPolicy;
  if (typeof module !== 'undefined' && module.exports) module.exports = NaiwaPerfPolicy;
})();
