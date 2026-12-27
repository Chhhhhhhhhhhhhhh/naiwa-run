/* 奶娃快跑 · 导演狂欢桥接层（DirectorCore 纯逻辑 ↔ 3D 场景 / DOM / 音频 / 成就） */
(() => {
  'use strict';

  const C = window.DirectorCore;
  const TS = window.TrackSafety;
  if (!C) { console.warn('DirectorCore 未加载'); return; }

  const LANE_X = [-2.4, 0, 2.4];
  const SETTINGS_KEY = 'naiwa-settings-v1';
  const DAILY_KEY = 'naiwa-daily-v1';
  const BEST_BY_MODE_KEY = 'naiwa-best-by-mode-v1';
  const MODE_KEY = 'naiwa-play-mode';
  const SKILL_KEY = 'naiwa-skill-choice';
  const GHOST_KEY = { director: 'naiwa-ghost-director-v1', classic: 'naiwa-ghost-classic-v1' };
  const EVENT_BY_ID = {};
  for (const d of C.EVENT_DEFS) EVENT_BY_ID[d.id] = d;
  const SKILL_BY_ID = {};
  for (const s of C.SKILL_DEFS) SKILL_BY_ID[s.id] = s;
  const BLESSING_BY_ID = {};
  for (const b of C.BLESSING_DEFS) BLESSING_BY_ID[b.id] = b;
  const FUSION_BY_ID = {};
  for (const f of C.FUSION_DEFS) FUSION_BY_ID[f.id] = f;

  function storeGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function storeSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function storeJson(k, fallback) { try { const r = localStorage.getItem(k); return r ? JSON.parse(r) : fallback; } catch (e) { return fallback; } }

  let host = null;
  let el = {};
  let modeBtns = [];
  let skillChips = [];

  /* ---------------- 设置 ---------------- */
  function defaultSettings() {
    let reduce = false;
    try { reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
    return { autoUpdate: true, ghost: true, reduceMotion: reduce, highContrastWarning: false, haptics: true, autoQuality: true };
  }
  let settings = defaultSettings();
  function loadSettings() {
    const saved = storeJson(SETTINGS_KEY, null);
    settings = Object.assign(defaultSettings(), saved && typeof saved === 'object' ? saved : {});
    return settings;
  }
  function saveSettings() { storeSet(SETTINGS_KEY, JSON.stringify(settings)); }
  function applySettings() {
    document.body.classList.toggle('reduce-motion', !!settings.reduceMotion);
    document.body.classList.toggle('high-contrast-warn', !!settings.highContrastWarning);
    syncSettingsUI();
  }
  function syncSettingsUI() {
    const map = [['chk-setting-ghost', 'ghost'], ['chk-setting-motion', 'reduceMotion'], ['chk-setting-contrast', 'highContrastWarning'], ['chk-setting-haptics', 'haptics'], ['chk-setting-autoquality', 'autoQuality']];
    for (const [id, key] of map) { const n = el[id]; if (n) n.checked = !!settings[key]; }
  }

  /* ---------------- 运行态 ---------------- */
  let currentMode = 'director';
  let active = false;
  let runSeed = 1;
  let schedule = null;
  let eventInst = null;
  let eventDef = null;
  let eventMods = C.getDefaultEventModifiers();
  let draftState = C.initDraftState(1);
  let openedDraft = null;
  let draftOpen = false;
  let draftQueue = 0;
  let nextDraftMilestone = 800;
  let draftCooldown = 0;
  let skillState = C.initSkillState('shockwave');
  let blessingMods = C.computeBlessingModifiers({}, []);
  let wardCharges = 0;
  let wardProgress = 0;
  let comboLockTimer = 0;
  let galaxyMagnetTimer = 0;
  let showstopperTimer = 0;
  let luckyTimer = 0;
  let smashCounter = 0;
  let runPlayTime = 0;
  let sampleAccum = 0;
  let ghostSamples = [];
  let ghost = null;
  let ghostPassed = false;
  let ghostWasBehind = false;
  let lastDistMetric = 0;
  let lastComboMetric = 0;
  let timeWarpAudioOn = false;
  let pendingActions = { jumped: false, slid: false, laneMoved: false };
  let eventsSeen = [];
  let skillUses = 0;
  let daily = null;
  let dailyOpen = false;
  let settingsOpen = false;
  let quizFlashUntil = 0;
  let quizFlashClass = '';
  let draftCardEls = [];
  let draftFocus = 0;
  let ghostVisual = null;
  let ghostLabel = null;
  let quizTeacher = null;
  let uiCache = {};
  let lastSkillUiKey = '';
  let lastStripKey = '';
  let lastBannerKey = '';
  let lastDailyBadgeKey = '';
  let dailySaveTimer = null, dailySaveDirty = false, dailyFlushBound = false;
  let dailySuppressSave = false;
  let reportedDistMetric = 0, reportedComboMetric = 0, lastComboReportAt = 0, lastQuizCacheKey = '__init__';

  /* ---------------- 工具 ---------------- */
  function levels() { return draftState.levels || {}; }
  function fusions() { return draftState.fusions || []; }
  function isBlockingModal() { return dailyOpen || settingsOpen || !!window.UpdateClient?.getState?.().panelOpen; }
  function resolveMode() {
    if (host && host.isChallenge()) return 'classic';
    try {
      const q = new URLSearchParams(location.search);
      const m = q.get('mode');
      if (m === 'classic' || m === 'director') return m;
      const saved = localStorage.getItem(MODE_KEY);
      if (saved === 'classic' || saved === 'director') return saved;
    } catch (e) {}
    return 'director';
  }
  function selectedSkillId() {
    const s = storeGet(SKILL_KEY);
    return SKILL_BY_ID[s] ? s : 'shockwave';
  }
  function safeCall(fn, ...args) { try { if (typeof fn === 'function') return fn(...args); } catch (e) { console.warn('DirectorSys:', e); } }
  function setText(node, text) { if (node && node.textContent !== text) node.textContent = text; }

  /* ---------------- 生命周期 ---------------- */
  function reset(mode, seed) {
    currentMode = mode === 'classic' ? 'classic' : 'director';
    try { ensureDaily(); } catch (e) {}
    active = currentMode === 'director';
    runSeed = (seed >>> 0) || 1;
    eventInst = null; eventDef = null; eventMods = C.getDefaultEventModifiers();
    schedule = active ? C.initSchedule(C.hashSeed(runSeed, 'events')) : null;
    draftState = C.initDraftState(C.hashSeed(runSeed, 'draft'));
    openedDraft = null; closeDraftUI();
    skillState = C.initSkillState(active ? selectedSkillId() : 'shockwave');
    blessingMods = C.computeBlessingModifiers({}, []);
    wardCharges = 0; wardProgress = 0; comboLockTimer = 0; galaxyMagnetTimer = 0; showstopperTimer = 0;
    draftQueue = 0; nextDraftMilestone = 800; draftCooldown = 0;
    luckyTimer = 0; smashCounter = 0; runPlayTime = 0; sampleAccum = 0; ghostSamples = [];
    ghostPassed = false; ghostWasBehind = false; lastDistMetric = 0; lastComboMetric = 0;
    resetDailyMetricReporters();
    pendingActions = { jumped: false, slid: false, laneMoved: false };
    eventsSeen = []; skillUses = 0; quizFlashUntil = 0; quizFlashClass = '';
    timeWarpAudioOn = false; safeCall(host && host.audio && host.audio.setTimeWarp, false);
    if (host && host.G) host.G.directorWorldScale = 1;
    // 影子：按模式读取；挑战与调试局不读不写
    ghost = null;
    if (!host.isChallenge() && !host.isDebug()) {
      const raw = storeJson(GHOST_KEY[currentMode], null);
      if (raw && Array.isArray(raw.samples) && raw.samples.length >= 4 && raw.samples.length % 4 === 0 && raw.samples.length <= 12000) {
        let ok = true; let prevT = -1;
        for (let i = 0; i < raw.samples.length; i += 4) {
          const t = raw.samples[i];
          if (![0, 1, 2, 3].every(j => Number.isFinite(raw.samples[i + j])) || t < prevT) { ok = false; break; }
          prevT = t;
        }
        if (ok) ghost = { samples: raw.samples.slice(), bestDistance: Number(raw.bestDistance) || 0 };
      }
    }
    pushSample();
    // UI 清理
    hideTeacher();
    setQuizUI(null);
    uiCache = {}; lastSkillUiKey = ''; lastStripKey = ''; lastBannerKey = '';
    refreshSkillUI(true);
    refreshBlessingStrip(true);
    refreshWardUI();
    refreshGhostHud();
    refreshBanner(true);
    refreshQuizUI(true);
    refreshDailyBadge();
    refreshModeUI();
  }

  function pushSample() {
    if (ghostSamples.length >= 12000) return;
    const G = host.G;
    ghostSamples.push(Math.round(runPlayTime * 1000), Math.round(G.px * 100), Math.round(G.py * 100), Math.round(G.distance * 100));
  }

  /* ---------------- 主循环：游玩逻辑 ---------------- */
  function updatePlay(dt) {
    const G = host.G;
    if (G.state !== 'play' || draftOpen) return;
    runPlayTime += dt;
    G.runPlayTime = runPlayTime;
    if (ghostSamples.length < 12000) {
      sampleAccum += dt;
      while (sampleAccum >= 0.25 && ghostSamples.length < 12000) { sampleAccum -= 0.25; pushSample(); }
    }
    if (comboLockTimer > 0) {
      comboLockTimer = Math.max(0, comboLockTimer - dt);
      if (comboLockTimer === 0) G.comboTimer = comboWindow();
    }
    if (galaxyMagnetTimer > 0) galaxyMagnetTimer = Math.max(0, galaxyMagnetTimer - dt);
    if (showstopperTimer > 0) showstopperTimer = Math.max(0, showstopperTimer - dt);
    if (!active) {
      G.directorWorldScale = 1;
      return;
    }
    // 主动技能计时（被动能量回复）
    skillState = C.stepSkillState(skillState, dt, levels());
    G.directorWorldScale = C.getSkillWorldScale(skillState);
    const twNow = skillState.skillId === 'timewarp' && skillState.activeTimer > 0;
    if (twNow !== timeWarpAudioOn) {
      timeWarpAudioOn = twNow;
      safeCall(host.audio && host.audio.setTimeWarp, twNow);
    }
    // 护奶金光按里程充能
    if (blessingMods.wardMax > 0) {
      const deltaDist = Math.max(0, G.distance - (G._wardLastDist || 0));
      G._wardLastDist = G.distance;
      if (wardCharges < blessingMods.wardMax) {
        wardProgress += deltaDist;
        while (wardProgress >= blessingMods.wardInterval && wardCharges < blessingMods.wardMax) {
          wardProgress -= blessingMods.wardInterval;
          wardCharges++;
          host.popup('🍼 护奶金光充能 +1 层！', '#ffe066');
        }
      }
    }
    // 奶瓶锦鲤
    if (blessingMods.luckyCount > 0 && blessingMods.luckyInterval > 0) {
      luckyTimer += dt;
      if (luckyTimer >= blessingMods.luckyInterval) {
        if (trySpawnLuckyRow(blessingMods.luckyCount)) luckyTimer = 0;
        else if (luckyTimer > blessingMods.luckyInterval + 3) luckyTimer = blessingMods.luckyInterval - 0.2;
      }
    }
    // 每日指标：run_distance 与 max_combo 均为 max 聚合（见 director-core.js），批量上报与逐米上报结果完全一致。
    // 每 20m / 10 连击或跨越目标值或 350ms 汇总一次，消除每秒 17–39 次的任务数组拷贝与同步写盘调用。
    const distNow = Math.floor(G.distance);
    if (distNow > lastDistMetric) {
      lastDistMetric = distNow;
      const crossDistTarget = daily && Array.isArray(daily.tasks) && daily.tasks.some(t => !t.completed && t.metric === 'run_distance' && reportedDistMetric < (Number(t.target) || 0) && lastDistMetric >= (Number(t.target) || 0));
      if (lastDistMetric - reportedDistMetric >= 20 || crossDistTarget) flushDistanceComboMetrics(false);
    }
    if (G.combo > lastComboMetric) {
      lastComboMetric = G.combo;
      const crossComboTarget = daily && Array.isArray(daily.tasks) && daily.tasks.some(t => !t.completed && t.metric === 'max_combo' && reportedComboMetric < (Number(t.target) || 0) && lastComboMetric >= (Number(t.target) || 0));
      const nowMs = performance.now();
      if (lastComboMetric - reportedComboMetric >= 10 || crossComboTarget || nowMs - lastComboReportAt >= 350) flushDistanceComboMetrics(true, nowMs);
    }
    // 祝福三选一排队与弹出
    if (draftCooldown > 0) draftCooldown = Math.max(0, draftCooldown - dt);
    if (!G.debugNoDraft) {
      while (G.distance >= nextDraftMilestone) { draftQueue = Math.min(3, draftQueue + 1); nextDraftMilestone += 800; }
      if (!draftOpen && draftQueue > 0 && draftCooldown <= 0 && canOpenDraftNow()) {
        openDraft();
        if (G.state !== 'play') return;
      }
    }
    // 街道异变调度与步进
    if (eventInst) {
      const step = C.stepEventInstance(eventInst, {
        distance: G.distance,
        dt,
        playing: G.state === 'play',
        openLaneIndex: openLaneIndex(),
        playerActions: pendingActions,
      });
      eventInst = step.instance;
      eventMods = step.modifiers;
      pendingActions = { jumped: false, slid: false, laneMoved: false };
      applyActions(step.actions);
    } else if (schedule && schedule.nextStart !== null) {
      const suppress = draftQueue > 0 || draftCooldown > 0 || draftOpen || isBlockingModal();
      const ctx = { distance: G.distance, state: G.state, sprint: G.sprint, chaseActive: G.chaseActive, suppressForDraft: suppress };
      if (C.shouldTelegraph(schedule, G.distance)) {
        schedule = C.markTelegraphed(schedule);
        refreshBanner(true);
      }
      if (C.canActivateAt(schedule, ctx)) {
        const act = C.activateSchedule(schedule);
        schedule = act.schedule;
        eventInst = C.createEventInstance(act.plan);
        eventDef = EVENT_BY_ID[act.plan.eventId];
        onEventStart(eventDef);
      } else if (C.isBlockedForActivation(ctx) && G.distance > schedule.nextStart + 20) {
        schedule = C.rescheduleAfterBlock(schedule, G.distance);
      }
    }
  }

  function openLaneIndex() {
    const i = LANE_X.indexOf(host.G.openLane);
    return i >= 0 ? i : 1;
  }
  function canOpenDraftNow() {
    const G = host.G;
    if (G.state !== 'play') return false;
    if (isBlockingModal()) return false;
    if (eventInst || (schedule && schedule.nextStart === null)) return false;
    if (G.chaseActive) return false;
    if (G.sprint > 0 || G.jetDescent > 0) return false;
    if (host.inBonusBand(G.distance)) return false;
    if (G.distance >= 2940 && G.distance <= 3060) return false;
    return true;
  }

  /* ---------------- 事件 ---------------- */
  function onEventStart(def) {
    host.audio.say(def.voiceKey, 0);
    host.popup(`${def.icon} ${def.name}！`, def.color || '#ffd93f');
    host.achRecord('director', { kind: 'eventStart', eventId: def.id });
    if (def.id === 'low_gravity') host.audio.chime(660, 0.3, 0.12);
    refreshBanner(true);
    lastBannerKey = '';
  }

  function applyActions(actions) {
    for (const a of actions) {
      if (!a || !a.type) continue;
      switch (a.type) {
        case 'spawnParcelWave': spawnParcelWave(a); break;
        case 'spawnHighArc': spawnHighArc(a); break;
        case 'placeBubblePad': placeBubblePad(a); break;
        case 'spawnTideRibbon': spawnTideRibbon(a); break;
        case 'spawnBonusBottles': spawnBonusBottles(a); break;
        case 'polarityChanged': onPolarityChanged(a); break;
        case 'quizPrompt': onQuizPrompt(a); break;
        case 'quizResult': onQuizResult(a); break;
        case 'grantBottles':
          if (a.amount >= 5) host.popup(`🧧 冲刺红包 +${a.amount}🍼`, '#ffd93f');
          host.grantRunBottles(a.amount, { countAsPickup: false });
          break;
        case 'grantEnergy': addEnergy(a.amount); break;
        case 'grantCombo': host.addCombo(a.amount); break;
        case 'bodyCompleted': onBodyCompleted(a); break;
        case 'visualDone': onVisualDone(a); break;
        default: break;
      }
    }
  }

  function reservedRectsFor(horizon) {
    const G = host.G;
    const rects = [];
    const speed = host.runningSpeed(G.distance);
    // 当前安全道：整段 horizon 留空
    rects.push({ minX: G.openLane - 1.45, maxX: G.openLane + 1.45, minTrackPos: G.distance - 2, maxTrackPos: G.distance + horizon });
    for (const r of G.directorReservedLanes || []) {
      if (r.untilPos < G.distance) continue;
      rects.push({ minX: r.x - 1.45, maxX: r.x + 1.45, minTrackPos: G.distance - 2, maxTrackPos: Math.min(G.distance + horizon, Math.max(r.untilPos, G.distance + 2)) });
    }
    // 基础低障 / 画饼动作保护区
    const maxLook = Math.max(34, speed * 1.45);
    for (const o of G.objects) {
      if (o.kind !== 'obs' || o.resolved || o.destroyed) continue;
      if (TRUCK_TYPES_SAFE(o.type)) continue;
      const top = host.STREET_TOP[o.type];
      if (o.type === 'bing' || (top != null && top <= 0.85)) {
        rects.push({ minX: o.wx - 1.45, maxX: o.wx + 1.45, minTrackPos: o.trackPos - 14, maxTrackPos: o.trackPos + maxLook });
      }
    }
    return rects;
  }
  function TRUCK_TYPES_SAFE(type) { return host.isTruck(type); }
  function existingSolidRectsFor() {
    const G = host.G;
    const rects = [];
    for (const o of G.objects) {
      if (o.resolved || o.destroyed) continue;
      if (o.kind === 'obs' || o.kind === 'pad') {
        if (o.type === 'parcel' || o.type === 'bubblepad') continue;
        if (o.chalkPending) { rects.push({ minX: o.wx - 1.0, maxX: o.wx + 1.0, minTrackPos: o.trackPos - 1.4, maxTrackPos: o.trackPos + 1.4 }); continue; }
        if (host.isTruck(o.type)) {
          const back = host.truckEnd(o);
          const front = o.trackPos - 4.2;
          rects.push({ minX: o.wx - 1.25, maxX: o.wx + 1.25, minTrackPos: front, maxTrackPos: back });
        } else {
          rects.push({ minX: o.wx - 0.8, maxX: o.wx + 0.8, minTrackPos: o.trackPos - 1.2, maxTrackPos: o.trackPos + 1.2 });
        }
      }
    }
    return rects;
  }

  function spawnParcelWave(a) {
    const G = host.G;
    const trackPos = a.trackPos;
    const parcelLanes = Array.isArray(a.parcelLanes) ? a.parcelLanes.slice() : [];
    let ironLanes = Array.isArray(a.ironCandidateLanes) ? a.ironCandidateLanes.slice() : [];
    if (ironLanes.length) {
      const candidates = ironLanes.map(i => ({ type: 'ironbox', wx: LANE_X[i], trackPos, laneIndex: i }));
      const accepted = TS.filterSolidPlan({
        candidates,
        fromPx: G.px,
        distance: G.distance,
        speed: Math.max(6, G.speed * eventMods.neonSpeedFactor * G.directorWorldScale),
        horizon: 85,
        protectedRects: reservedRectsFor(85),
        existingSolidRects: existingSolidRectsFor(),
      });
      const acceptedSet = new Set(accepted);
      for (const c of candidates) {
        if (acceptedSet.has(c)) host.addObs('ironbox', c.wx, trackPos);
        else parcelLanes.push(c.laneIndex);
      }
    }
    for (const i of parcelLanes) {
      if (i < 0 || i > 2) continue;
      host.addObs('parcel', LANE_X[i], trackPos);
    }
  }

  function spawnHighArc(a) {
    const laneX = LANE_X[a.laneIndex];
    const offsets = [-6, -3, 0, 3, 6];
    const heights = [0.8, 2.0, 2.7, 2.0, 0.8];
    for (let i = 0; i < offsets.length; i++) {
      host.spawnSafeCoin(laneX, a.trackPos + offsets[i], (a.yBase || 0.8) + heights[i]);
    }
  }

  function placeBubblePad(a) {
    const G = host.G;
    if (a.laneIndex < 0 || a.laneIndex > 2) return;
    const laneX = LANE_X[a.laneIndex];
    const pos = a.trackPos;
    for (const o of G.objects) {
      if (o.resolved || o.destroyed) continue;
      if (o.kind === 'pad' && Math.abs(o.trackPos - pos) < 4) return;
      if (Math.abs(o.wx - laneX) > 1.35) continue;
      if (o.kind === 'obs' && o.type === 'bing' && o.trackPos > pos - 3 && o.trackPos < pos + 32) return;
      if (host.isTruck(o.type)) {
        const back = host.truckEnd(o);
        if (back > pos - 4 && o.trackPos - 5 < pos + 32) return;
      }
    }
    host.addBubblePad(laneX, pos);
  }

  function spawnTideRibbon(a) {
    const fromX = LANE_X[a.fromLaneIndex];
    const toX = LANE_X[a.toLaneIndex];
    const count = Math.max(2, a.count | 0);
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1);
      host.spawnSafeCoin(fromX + (toX - fromX) * t, a.trackPos + t * a.spanMeters, 0.6);
    }
  }

  function spawnBonusBottles(a) {
    const count = Math.max(1, a.count | 0);
    for (let i = 0; i < count; i++) {
      const lane = i % 3 === 2 ? 2 : i % 3 === 1 ? 0 : 1;
      host.spawnSafeCoin(LANE_X[lane], a.trackPos + i * 3.0, 0.6);
    }
  }

  let lastPolarity = 0;
  function onPolarityChanged(a) {
    if (lastPolarity === 0) lastPolarity = a.polarity;
    lastPolarity = a.polarity;
    // 极性视觉仅由核心 modifiers 驱动；此处只做轻提示
    void a;
  }

  function onQuizPrompt(a) {
    quizFlashUntil = 0;
    host.audio.quizPrompt();
    safeCall(host.audio && host.audio.say, 'ev_quiz', 0.6);
    showTeacher();
    refreshQuizUI(true);
  }
  function onQuizResult(a) {
    host.achRecord('director', { kind: 'quizResult', correct: !!a.correct });
    if (a.correct) {
      host.popup('✅ 答对啦！+2🍼 +12⚡', '#6ef2a5');
      host.audio.quizGood();
      dailyMetric('quiz_correct', 1);
      quizFlashClass = 'is-good';
    } else {
      host.popup('哈哈，下次一定！', '#ffcf3f');
      host.audio.quizBad();
      quizFlashClass = 'is-miss';
    }
    quizFlashUntil = performance.now() + 650;
    refreshQuizUI(true);
  }

  function onBodyCompleted(a) {
    if (schedule) {
      const comp = C.completeEvent(schedule, a.eventId, eventInst ? eventInst.endTrackPos : a.startTrackPos + C.EVENT_SPAN);
      schedule = comp.schedule;
    }
    if (!eventsSeen.includes(a.eventId)) eventsSeen.push(a.eventId);
    host.achRecord('director', { kind: 'eventComplete', eventId: a.eventId, startTrackPos: a.startTrackPos });
    const def = EVENT_BY_ID[a.eventId];
    if (def) host.popup(`${def.icon} ${def.name} 完成！`, '#ffd93f');
    hideTeacher();
    refreshBanner(true);
  }

  function onVisualDone() {
    eventInst = null;
    eventDef = null;
    eventMods = C.getDefaultEventModifiers();
    lastPolarity = 0;
    hideTeacher();
    refreshBanner(true);
    refreshQuizUI(true);
  }

  /* ---------------- 技能 ---------------- */
  function addEnergy(amount) {
    if (!active) return;
    skillState = C.addSkillEnergy(skillState, amount, levels());
  }

  function doShockwave() {
    const G = host.G;
    const targets = [];
    for (const o of G.objects) {
      if (o.kind !== 'obs' || o.resolved || o.destroyed || o.chalkPending) continue;
      if (host.isTruck(o.type)) continue;
      if (o.trackPos > G.distance && o.trackPos <= G.distance + 70) targets.push(o);
    }
    targets.sort((x, y) => x.trackPos - y.trackPos);
    const list = targets.slice(0, 60);
    let hardCleared = 0;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (o.type !== 'parcel') hardCleared++;
      if (i < 12) {
        host.throwObstacle(o, { free: true });
      } else {
        o.resolved = true; o.destroyed = true;
        host.burst(o.wx, 0.9, G.distance - o.trackPos, 0xffdf66, 4, 5.5, 1, 0.22, 0.4, 8);
        host.releaseObject(o);
      }
    }
    if (hardCleared > 0) host.grantRunBottles(Math.min(20, hardCleared), { countAsPickup: false });
    G.bonusScore += 20 * list.length;
    G.score = Math.floor(G.distance) + G.bonusScore;
    host.addCombo(Math.min(12, list.length));
    G.shake = Math.max(G.shake, 0.5);
    G.fovPunch = Math.max(G.fovPunch, 5.5);
    G.speedPulse = Math.max(G.speedPulse, 0.8);
    G.chromaPulse = Math.max(G.chromaPulse, 0.8);
    host.ring(G.px, G.py + 0.5, -2, 0x5ec8f2, 5.5, 0.45);
    host.ring(G.px, G.py + 0.5, -12, 0xffcf3f, 7.5, 0.55);
    host.burst(G.px, G.py + 1.1, -3, 0x5ec8f2, 26, 12, 1, 0.32, 0.65, 6);
    host.audio.shockwave();
    if (G.chaseActive) {
      G.chaseActive = false; G.grace = 0; G.chaseFromStumble = false;
      G.invuln = Math.max(G.invuln || 0, 2.5);
      host.popup('显眼包清场！老师都看呆了', '#5ec8f2');
    } else {
      host.popup('显眼包清场！', '#5ec8f2');
    }
  }

  function tryActivateSkill() {
    if (!active || !host) return false;
    const G = host.G;
    if (G.state !== 'play' || isBlockingModal() || draftOpen) return false;
    const ctx = { state: G.state, sprint: G.sprint, jetDescent: G.jetDescent, modalOpen: false };
    const can = C.canUseSkill(skillState, levels(), ctx);
    if (!can.ok) {
      if (can.reason === 'energy') host.popup('⚡ 能量还没攒满！', '#8fe8ff');
      return false;
    }
    const res = C.activateSkill(skillState, levels());
    if (!res.ok) return false;
    skillState = res.skillState;
    G.directorWorldScale = C.getSkillWorldScale(skillState);
    const kind = res.effect.kind;
    if (kind === 'shockwave') {
      doShockwave();
      safeCall(host.audio.say, 'skill_shock', 0.4);
    } else if (kind === 'timewarp') {
      timeWarpAudioOn = true;
      safeCall(host.audio.setTimeWarp, true);
      safeCall(host.audio.say, 'skill_time', 0.4);
      host.popup('⏱️ 班主任慢放 5 秒！', '#5ec8f2');
      host.ring(G.px, G.py + 0.4, 0, 0x5ec8f2, 4.2, 0.4);
    } else if (kind === 'guardian') {
      G.shield = Math.min(5, (G.shield || 0) + 2);
      G.magnet = Math.max(G.magnet || 0, 6);
      G.magnetMax = Math.max(G.magnetMax || 8, G.magnet);
      host.audio.guardian();
      safeCall(host.audio.say, 'skill_guard', 0.4);
      host.popup('🛡️ 奶霸护体 +2 盾！', '#ffe066');
      host.ring(G.px, G.py + 0.4, 0, 0xffe066, 3.8, 0.4);
    }
    skillUses++;
    host.achRecord('director', { kind: 'skillUse' });
    dailyMetric('skill_use', 1);
    if (fusions().includes('ev_endless_cut')) {
      comboLockTimer = 5;
      G.comboTimer = comboWindow();
    }
    refreshSkillUI(true);
    return true;
  }

  function tryDoubleJump() {
    if (!active) return false;
    const G = host.G;
    if (G.state !== 'play' || G.sprint > 0 || G.jetDescent > 0) return false;
    const maxJumps = blessingMods.maxAirJumps || 0;
    if (maxJumps <= 0 || (G.airJumpsUsed || 0) >= maxJumps) return false;
    G.airJumpsUsed = (G.airJumpsUsed || 0) + 1;
    const effG = GRAVITY_SAFE() * DirectorSys.gravityFactor();
    G.vy = Math.sqrt(2 * effG * blessingMods.doubleJumpRise);
    G.py = Math.max(G.py, 0.01);
    G.grounded = false; G.jumping = true; G.jumpFrom = G.py; G.airTime = 0;
    G.coyote = 0; G.jumpBuffer = 0; G.sliding = 0; G.pendingSlide = false;
    host.bodyMotion('Jump', 0.35);
    host.audio.jump();
    host.popup('二段跳！', '#8fe8ff');
    host.ring(G.px, G.py + 0.1, 0, 0x8fe8ff, 1.9, 0.28);
    host.achRecord('jump');
    onAction('jump', { isDoubleJump: true });
    if (blessingMods.doubleJumpPulseRange > 0) pulseMagnet(blessingMods.doubleJumpPulseRange, false);
    if (blessingMods.galaxyPulseRange > 0) { galaxyMagnetTimer = 2.5; pulseMagnet(blessingMods.galaxyPulseRange, true); host.popup('🌌 银河吸管发动！', '#c9a7ff'); }
    return true;
  }
  function GRAVITY_SAFE() { return host.gravity(); }

  function pulseMagnet(range, high) {
    const G = host.G;
    for (const o of G.objects) {
      if (o.resolved || o.pull || (o.kind !== 'coin' && o.kind !== 'powder')) continue;
      const z = o.trackPos - G.distance;
      if (z <= 0 || z > range) continue;
      if (!high && Math.abs(G.py - (o.baseY || 0)) > 5.5) continue;
      if (high && Math.abs(G.py - (o.baseY || 0)) > 9) continue;
      o.pull = true; o.pullT = 0;
      o.pullX0 = o.wx; o.pullY0 = (o.baseY || 0) + (o.kind === 'powder' ? 0.75 : 0.6); o.pullZ0 = -z;
    }
  }

  function trySpawnLuckyRow(count) {
    const G = host.G;
    const start = G.distance + 32;
    const lanes = [G.lane, 1, 0, 2];
    for (const li of lanes) {
      const laneX = LANE_X[li];
      let clean = true;
      for (const o of G.objects) {
        if (o.resolved || o.destroyed) continue;
        if (Math.abs(o.wx - laneX) > 1.4) continue;
        if (o.kind === 'coin' || o.type === 'parcel' || o.kind === 'pad') continue;
        if (o.trackPos > start - 3 && o.trackPos < start + count * 2.6 + 6) { clean = false; break; }
        if (host.isTruck(o.type) && host.truckEnd(o) > start - 3 && o.trackPos - 4 < start + count * 2.6 + 6) { clean = false; break; }
      }
      if (!clean) continue;
      for (let i = 0; i < count; i++) host.addCoin(laneX, start + i * 2.6, 0.6);
      return true;
    }
    return false;
  }

  /* ---------------- 祝福抽卡 ---------------- */
  function openDraft() {
    const G = host.G;
    const res = C.openDraft(draftState);
    const options = res && Array.isArray(res.options) ? res.options : [];
    if (!options.length) {
      // 祝福与组合进化全部毕业（池空）：绝不开 0 张卡的 draft 永久死锁，改为保底奶瓶奖励并清空积压队列
      openedDraft = null;
      draftOpen = false;
      draftQueue = 0;
      draftCooldown = Math.max(draftCooldown, 10);
      if (G.state === 'draft') G.state = 'play';
      closeDraftUI();
      host.setNeedsRender();
      safeCall(host.audio.duckBGM, false);
      try { if (typeof host.grantRunBottles === 'function') host.grantRunBottles(10, { countAsPickup: false }); } catch (e) {}
      safeCall(host.popup, '🎉 祝福已全部毕业！里程碑保底 +10🍼', '#ffcf3f');
      return;
    }
    openedDraft = res.openedState;
    draftOpen = true;
    draftFocus = 0;
    G.state = 'draft';
    G.jumpBuffer = 0; G.pendingSlide = false; G.sliding = 0;
    host.clearActiveTouch();
    host.setNeedsRender();
    renderDraftCards(options);
    el.draftOverlay.classList.remove('hidden');
    safeCall(host.audio.draftOpen);
    safeCall(host.audio.duckBGM, true);
    const first = draftCardEls[0];
    if (first) { try { first.focus({ preventScroll: true }); } catch (e) {} }
  }

  function closeDraftUI() {
    draftOpen = false;
    if (el.draftOverlay) el.draftOverlay.classList.add('hidden');
    if (el.draftCards) el.draftCards.replaceChildren();
    draftCardEls = [];
  }

  function rarityLabel(r) { return r === 'epic' ? '史诗' : r === 'rare' ? '稀有' : r === 'fusion' ? '✨ 组合进化' : '普通'; }

  function renderDraftCards(options) {
    const wrap = el.draftCards;
    wrap.replaceChildren();
    draftCardEls = [];
    options.forEach((card, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `draft-card rarity-${card.rarity || 'common'}`;
      btn.dataset.index = String(i);
      const rarity = document.createElement('span'); rarity.className = 'draft-card-rarity'; rarity.textContent = rarityLabel(card.rarity);
      const icon = document.createElement('span'); icon.className = 'draft-card-icon'; icon.textContent = card.icon || '🎁';
      const name = document.createElement('strong'); name.className = 'draft-card-name'; name.textContent = card.name;
      const lv = document.createElement('span'); lv.className = 'draft-card-lv';
      lv.textContent = card.kind === 'fusion' ? '羁绊觉醒' : `Lv.${card.currentLevel} → Lv.${card.nextLevel}`;
      const desc = document.createElement('span'); desc.className = 'draft-card-desc'; desc.textContent = card.desc || '';
      const key = document.createElement('span'); key.className = 'draft-card-key'; key.textContent = String(i + 1);
      btn.append(rarity, icon, name, lv, desc);
      if (card.canFuse) { const hint = document.createElement('span'); hint.className = 'draft-card-fuse-hint'; hint.textContent = '✨ 可触发羁绊进化'; btn.append(hint); }
      btn.append(key);
      btn.addEventListener('click', () => selectDraft(i));
      wrap.appendChild(btn);
      draftCardEls.push(btn);
    });
    const fbar = el.draftFusions;
    if (fbar) {
      fbar.replaceChildren();
      for (const fid of fusions()) {
        const f = FUSION_BY_ID[fid]; if (!f) continue;
        const s = document.createElement('span'); s.textContent = `${f.icon} ${f.name} 已激活`; fbar.appendChild(s);
      }
    }
  }

  function selectDraft(index) {
    if (!draftOpen || !openedDraft) return;
    const options = openedDraft.lastOptions || [];
    if (index < 0 || index >= options.length) return;
    const card = options[index];
    draftState = C.applyDraftChoice(openedDraft, index);
    openedDraft = null;
    closeDraftUI();
    draftQueue = Math.max(0, draftQueue - 1);
    draftCooldown = 6;
    blessingMods = C.computeBlessingModifiers(draftState.levels, draftState.fusions);
    const G = host.G;
    if (card.kind === 'fusion') {
      host.achRecord('director', { kind: 'evolution', activeCount: fusions().length });
      host.audio.evolve();
      safeCall(host.audio.say, 'dir_evolve', 0.5);
      host.popup(`✨ ${card.icon} ${card.name} 觉醒！`, '#ffd93f');
      host.burst(G.px, G.py + 1.2, -1, 0xffd93f, 28, 10, 1, 0.34, 0.8, 4);
      host.ring(G.px, G.py + 0.3, 0, 0xffd93f, 4.5, 0.5);
      host.achRecord('director', { kind: 'draftPick' });
    } else {
      if (card.id === 'ward_charge') { wardCharges = Math.min(blessingMods.wardMax, wardCharges + 1); wardProgress = 0; }
      host.achRecord('director', { kind: 'draftPick' });
      host.audio.cardPick();
      host.popup(`获得 ${card.icon} ${card.name} Lv.${levels()[card.id] || 1}`, '#ffd93f');
    }
    dailyMetric('draft_pick', 1);
    G.state = 'play';
    G.invuln = Math.max(G.invuln || 0, 1.4);
    host.clearNearColliders(6, 1.5);
    host.resetLastTime();
    host.setNeedsRender();
    safeCall(host.audio.duckBGM, false);
    refreshSkillUI(true);
    refreshBlessingStrip(true);
    refreshWardUI();
  }

  /* ---------------- 每日导演单 ---------------- */
  function ensureDaily() {
    const key = C.localDateKey(new Date());
    const saved = storeJson(DAILY_KEY, null);
    daily = C.ensureDailyState(saved, key);
    if (!saved || saved.date !== daily.date) storeSet(DAILY_KEY, JSON.stringify(daily));
    return daily;
  }
  function saveDaily() {
    if (dailySuppressSave || !daily) return false;
    const ok = storeSet(DAILY_KEY, JSON.stringify(daily));
    dailySaveDirty = !ok;
    return ok;
  }
  function scheduleSaveDaily() {
    if (dailySuppressSave) return;
    dailySaveDirty = true;
    if (dailySaveTimer) return;
    dailySaveTimer = setTimeout(() => {
      dailySaveTimer = null;
      if (!dailySaveDirty) return;
      if (typeof requestIdleCallback === 'function') {
        requestIdleCallback(() => { if (dailySaveDirty) saveDaily(); }, { timeout: 500 });
      } else {
        saveDaily();
      }
    }, 1200);
  }
  function flushDailySave() {
    if (dailySuppressSave) return;
    if (dailySaveTimer) { clearTimeout(dailySaveTimer); dailySaveTimer = null; }
    if (dailySaveDirty || daily) {
      if (dailySaveDirty) saveDaily();
    }
  }
  // 导入/撤销前调用：阻断旧内存定时器、idle 回调与 pagehide/visibilitychange 把刚写入的新档覆盖回滚
  function prepareDailyForExternalReplace() {
    dailySuppressSave = true;
    dailySaveDirty = false;
    lastDistMetric = reportedDistMetric;
    lastComboMetric = reportedComboMetric;
    if (dailySaveTimer) { clearTimeout(dailySaveTimer); dailySaveTimer = null; }
  }
  function flushDistanceComboMetrics(comboOnly = false, nowMs = performance.now()) {
    if (dailySuppressSave || !daily) return;
    if (!comboOnly && lastDistMetric > reportedDistMetric) {
      const v = lastDistMetric; reportedDistMetric = v;
      dailyMetric('run_distance', v);
    }
    if (lastComboMetric > reportedComboMetric) {
      const v = lastComboMetric; reportedComboMetric = v;
      lastComboReportAt = nowMs;
      dailyMetric('max_combo', v);
    }
  }
  function resetDailyMetricReporters() {
    reportedDistMetric = 0; reportedComboMetric = 0; lastComboReportAt = performance.now();
  }
  function bindDailyFlush() {
    if (dailyFlushBound || typeof window === 'undefined') return;
    dailyFlushBound = true;
    window.addEventListener('pagehide', () => { if (dailySuppressSave) return; flushDistanceComboMetrics(); flushDailySave(); });
    document.addEventListener('visibilitychange', () => { if (!dailySuppressSave && document.hidden) { flushDistanceComboMetrics(); flushDailySave(); } });
  }
  function dailyMetric(metric, value, allowDebugInTest = false) {
    if (dailySuppressSave) return;
    // 真实对局中调试/空降(?start=)模式不发导演单奖励（避免钱包 0 入账却永久消耗完成次数）
    if (!allowDebugInTest && host && typeof host.isDebug === 'function' && host.isDebug()) return;
    // 挂机跨午夜自动切到当日新任务
    if (daily && daily.date !== C.localDateKey(new Date())) { ensureDaily(); resetDailyMetricReporters(); }
    if (!daily) return;
    const res = C.recordDailyMetric(daily, metric, value, currentMode);
    daily = res.state;
    if (res.newlyCompleted.length) {
      saveDaily(); // 仅真正达成奖励时立即落盘（低频事件）
      for (const c of res.newlyCompleted) {
        host.grantRunBottles(c.reward, { countAsPickup: false });
        host.popup(`📋 导演单达成 +${c.reward}🍼`, '#ffcf3f');
        safeCall(host.audio.achievement, 'rare', { withVoice: false });
      }
      refreshDailyBadge();
      if (dailyOpen) refreshDailyList();
    } else {
      // 未达成时只标脏并空闲合并写盘；角标数字仅由“已完成任务数”决定，进度增长不改角标，故不重刷 DOM
      scheduleSaveDaily();
    }
  }
  function refreshDailyBadge() {
    if (!el.dailyCount) return;
    if (!daily) ensureDaily();
    const done = daily.tasks.filter(t => t.completed).length;
    const key = `${done}/${daily.tasks.length}`;
    if (key === lastDailyBadgeKey) return;
    lastDailyBadgeKey = key;
    el.dailyCount.textContent = key;
    el.btnDaily?.classList.toggle('has-dot', done > 0);
  }
  function refreshDailyList() {
    if (!el.dailyList) return;
    if (!daily) ensureDaily();
    el.dailyList.replaceChildren();
    for (const t of daily.tasks) {
      const card = document.createElement('div');
      card.className = 'daily-task-card' + (t.completed ? ' is-done' : '');
      const top = document.createElement('div'); top.className = 'daily-task-top';
      const label = document.createElement('span'); label.textContent = `${t.completed ? '✅ ' : ''}${t.label}`;
      if (t.directorOnly) { const tag = document.createElement('small'); tag.className = 'daily-tag-only'; tag.textContent = '导演限定'; label.appendChild(tag); }
      const reward = document.createElement('span'); reward.className = 'daily-task-reward'; reward.textContent = t.completed ? '已领奖' : `+${t.reward}🍼`;
      top.append(label, reward);
      const bar = document.createElement('div'); bar.className = 'daily-task-bar';
      const fill = document.createElement('b'); fill.style.width = `${Math.min(100, Math.round((t.progress / Math.max(1, t.target)) * 100))}%`;
      bar.appendChild(fill);
      const meta = document.createElement('div'); meta.className = 'daily-task-meta';
      const prog = document.createElement('span'); prog.textContent = `${t.aggregation === 'max' ? '最高' : '累计'} ${Math.floor(t.progress)} / ${t.target} ${t.unit || ''}`;
      const kind = document.createElement('span'); kind.textContent = t.completed ? '奖励已自动入账' : '达成瞬间自动发奖';
      meta.append(prog, kind);
      card.append(top, bar, meta);
      el.dailyList.appendChild(card);
    }
  }
  function openDaily() {
    dailyOpen = true;
    ensureDaily();
    refreshDailyList();
    el.dailyModal?.classList.remove('hidden');
    safeCall(host.audio.click);
    el.btnDailyClose?.focus({ preventScroll: true });
  }
  function closeDaily() { dailyOpen = false; el.dailyModal?.classList.add('hidden'); }

  /* ---------------- 设置 / 存档迁移 ---------------- */
  function openSettings() {
    settingsOpen = true;
    syncSettingsUI();
    refreshUndoBtn();
    setSaveStatus('', false);
    el.settingsModal?.classList.remove('hidden');
    safeCall(host.audio.click);
    try { el.btnSettingsClose?.focus({ preventScroll: true }); } catch (e) {}
  }
  function closeSettings() { settingsOpen = false; el.settingsModal?.classList.add('hidden'); }
  function setSaveStatus(text, isError) {
    if (!el.saveStatus) return;
    el.saveStatus.textContent = text || '';
    el.saveStatus.classList.toggle('is-error', !!isError);
  }
  function refreshUndoBtn() {
    if (!el.btnSaveUndo) return;
    const can = !!(window.NaiwaSaveSys && window.NaiwaSaveSys.canUndoImport && window.NaiwaSaveSys.canUndoImport());
    el.btnSaveUndo.disabled = !can;
  }
  async function copyText(text) {
    try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return true; } } catch (e) {}
    try {
      const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.focus(); ta.select(); const ok = document.execCommand('copy'); ta.remove(); return ok;
    } catch (e) { return false; }
  }
  function importFlow(text) {
    if (!window.NaiwaSaveSys) { setSaveStatus('存档系统未就绪', true); return; }
    const check = window.NaiwaSaveSys.validateImportText(String(text || '').trim());
    if (!check.ok) { setSaveStatus(`存档码校验失败：${check.reason || '格式不正确'}（当前存档未改动）`, true); return; }
    const sum = check.summary || {};
    const msg = `将覆盖当前奶瓶商店、成就与纪录（导入含 ${sum.keysCount ?? '?'} 项数据，奶瓶余额 ${sum.bottles ?? '?'}）。\n覆盖前会自动备份，可点“撤销上次导入”恢复。\n\n确认导入吗？`;
    if (typeof window.confirm === 'function' && !window.confirm(msg)) { setSaveStatus('已取消导入，当前存档未改动', false); return; }
    suppressAllModuleWritesForImport();
    const res = window.NaiwaSaveSys.importText(String(text || '').trim());
    if (!res.ok) { dailySuppressSave = false; restoreModuleWritesAfterFailedImport(); setSaveStatus(`导入失败：${res.reason || '未知错误'}`, true); return; }
    setSaveStatus('✅ 存档恢复成功，正在重新加载…', false);
    setTimeout(() => { try { location.reload(); } catch (e) {} }, 350);
  }
  function suppressAllModuleWritesForImport() {
    prepareDailyForExternalReplace();
    safeCall(typeof ShopSys !== 'undefined' && ShopSys && ShopSys.prepareForExternalReplace);
    safeCall(typeof AchievementSys !== 'undefined' && AchievementSys && AchievementSys.prepareForExternalReplace);
  }
  function restoreModuleWritesAfterFailedImport() {
    // 导入失败未重载页：解除所有模块的写盘抑制并标脏回写当前内存（save-system 内部已回滚 localStorage）
    dailySuppressSave = false;
    scheduleSaveDaily();
    try { window.ShopSys && (window.ShopSys.setSaveSuppressed ? window.ShopSys.setSaveSuppressed(false) : null); } catch (e) {}
    try { window.AchievementSys && (window.AchievementSys.setSaveSuppressed ? window.AchievementSys.setSaveSuppressed(false) : null); } catch (e) {}
  }
  function flushDailySaveForExport() { flushDailySave(); }
  function refreshModeUI() {
    const mode = resolveMode();
    const challenge = !!(host && host.isChallenge());
    for (const b of modeBtns) {
      const on = b.dataset.mode === mode;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.disabled = challenge;
    }
    const classic = mode === 'classic';
    el.skillPicker?.classList.toggle('is-classic', classic);
    const chosen = selectedSkillId();
    for (const b of skillChips) {
      const on = b.dataset.skill === chosen;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.disabled = classic || challenge;
    }
    if (el.btnDaily) el.btnDaily.title = classic ? '今日导演单：经典模式也能完成通用任务' : '今日导演单：三个每日小目标';
    if (el.challengeTag) el.challengeTag.classList.toggle('hidden', !challenge);
  }

  /* ---------------- 3D 视觉：影子 / 查岗老师 ---------------- */
  function makeSpriteLabel(text, bg, fg) {
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 72;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = bg; ctx.beginPath();
    const r = 24; ctx.roundRect ? ctx.roundRect(6, 8, 244, 56, r) : ctx.rect(6, 8, 244, 56); ctx.fill();
    ctx.strokeStyle = fg; ctx.lineWidth = 5; ctx.stroke();
    ctx.fillStyle = '#fff6dc'; ctx.font = '900 34px "Microsoft YaHei", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, 128, 38);
    const tex = new THREE.CanvasTexture(cv);
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false });
    const sp = new THREE.Sprite(mat); sp.scale.set(1.6, 0.45, 1); return sp;
  }

  function createGhostVisual() {
    if (ghostVisual) return;
    const g = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: 0x5ec8f2, transparent: true, opacity: 0.42, depthWrite: false });
    const mat2 = new THREE.MeshBasicMaterial({ color: 0xbdf3ff, transparent: true, opacity: 0.62, depthWrite: false });
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.46, 16, 12), mat); body.scale.set(0.95, 1.25, 0.9); body.position.y = 0.78;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.33, 14, 10), mat2); head.position.y = 1.5;
    const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.26, 8), mat2); tuft.position.y = 1.88;
    const belt = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.045, 6, 18), mat2); belt.rotation.x = Math.PI / 2; belt.position.y = 0.94;
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.72, 24), mat); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.05;
    const label = makeSpriteLabel('最佳影子', 'rgba(11,44,58,0.88)', '#5ec8f2'); label.position.y = 2.38; label.scale.set(1.5, 0.42, 1);
    g.add(body, head, tuft, belt, ring, label);
    g.visible = false;
    host.scene.add(g);
    ghostVisual = g;
  }

  function showTeacher() {
    if (!quizTeacher) {
      try {
        quizTeacher = host.models.doubaoFallback();
        quizTeacher.scale.setScalar(1.75);
        quizTeacher.position.set(-3.95, 0, -7.6);
        quizTeacher.visible = false;
        host.scene.add(quizTeacher);
      } catch (e) { quizTeacher = null; return; }
    }
    quizTeacher.visible = true;
  }
  function hideTeacher() { if (quizTeacher) quizTeacher.visible = false; }

  function sampleGhostAt(samples, targetMs) {
    const n = samples.length / 4;
    if (n <= 0) return null;
    if (targetMs <= samples[0]) return { x: samples[1] / 100, y: samples[2] / 100, dist: samples[3] / 100 };
    const last = (n - 1) * 4;
    if (targetMs >= samples[last]) return { x: samples[last + 1] / 100, y: samples[last + 2] / 100, dist: samples[last + 3] / 100 };
    let lo = 0, hi = n - 1;
    while (lo < hi - 1) { const mid = (lo + hi) >> 1; if (samples[mid * 4] <= targetMs) lo = mid; else hi = mid; }
    const i0 = lo * 4, i1 = hi * 4;
    const t0 = samples[i0], t1 = samples[i1];
    const a = (targetMs - t0) / ((t1 - t0) || 1);
    return {
      x: (samples[i0 + 1] + (samples[i1 + 1] - samples[i0 + 1]) * a) / 100,
      y: (samples[i0 + 2] + (samples[i1 + 2] - samples[i0 + 2]) * a) / 100,
      dist: (samples[i0 + 3] + (samples[i1 + 3] - samples[i0 + 3]) * a) / 100,
    };
  }

  function refreshGhostHud() {
    const node = el.ghostHud, text = el.ghostHudText;
    if (!node) return;
    const G = host.G;
    const show = !!ghost && !!settings.ghost && G.state === 'play' && !host.isChallenge();
    node.classList.toggle('hidden', !show);
    if (!show) return;
    const pose = sampleGhostAt(ghost.samples, Math.round(runPlayTime * 1000));
    if (!pose) return;
    const diff = G.distance - pose.dist;
    const ahead = diff >= 0;
    node.classList.toggle('is-ahead', ahead && diff > 0);
    setText(text, ahead ? `影子 +${Math.max(0, Math.round(diff))}m` : `影子 -${Math.max(0, Math.round(-diff))}m`);
  }

  /* ---------------- 视觉更新（每帧） ---------------- */
  function updateVisuals(dt) {
    const G = host.G;
    // 影子模型 + HUD + 首次超越
    if (ghostVisual) {
      const showGhost = !!ghost && !!settings.ghost && G.state === 'play' && !host.isChallenge();
      let pose = null;
      if (showGhost) pose = sampleGhostAt(ghost.samples, Math.round(runPlayTime * 1000));
      if (pose && Math.abs(pose.dist - G.distance) <= 65) {
        ghostVisual.visible = true;
        ghostVisual.position.set(pose.x, pose.y + 0.04 + Math.sin(G.t * 5) * 0.04, G.distance - pose.dist);
      } else ghostVisual.visible = false;
      if (pose && G.state === 'play') {
        const diff = G.distance - pose.dist;
        if (diff < 0.5) ghostWasBehind = true; // 落后或持平都算“曾落后”，随后首次领先 >2m 触发
        if (!ghostPassed && ghostWasBehind && diff > 2 && pose.dist >= 80) {
          ghostPassed = true;
          host.popup('🏆 超越最佳影子！', '#ffd93f');
          host.burst(G.px, G.py + 1.2, 0, 0xffd93f, 24, 10, 1, 0.32, 0.75, 5);
          host.ring(G.px, G.py + 0.2, 0, 0xffd93f, 4.0, 0.45);
          addEnergy(15);
          host.achRecord('director', { kind: 'ghostPass' });
          host.audio.ghostPass();
          safeCall(host.audio.say, 'ghost_pass', 0.5);
          host.haptic(20);
        }
      }
    }
    refreshGhostHud();

    // 查岗老师立牌
    if (quizTeacher) {
      const show = !!eventInst && eventInst.eventId === 'teacher_quiz' && !eventInst.bodyDone;
      quizTeacher.visible = show;
      if (show) {
        quizTeacher.position.x = -3.95 + Math.sin(G.t * 1.6) * 0.06;
        quizTeacher.position.y = Math.abs(Math.sin(G.t * 3.2)) * 0.05;
        quizTeacher.rotation.y = 0.55;
        const arms = quizTeacher.userData && quizTeacher.userData.arms;
        if (arms && arms[1]) { arms[1].rotation.x = -1.75 + Math.sin(G.t * 9) * 0.45; arms[1].rotation.z = 0.2; }
        if (arms && arms[0]) { arms[0].rotation.x = 0; }
      }
    }

    refreshBanner(false);
    refreshQuizUI(false);
    refreshSkillUI(false);
    refreshBlessingStrip(false);
    refreshWardUI();

    // 磁潮 / 泡泡垫脉动（轻量）
    if (eventInst && eventInst.eventId === 'magnet_tide' && !eventInst.bodyDone) {
      document.body.classList.toggle('director-tide-right', eventInst.polarity === 1);
      document.body.classList.toggle('director-tide-left', eventInst.polarity === -1);
    } else {
      if (document.body.classList.contains('director-tide-right') || document.body.classList.contains('director-tide-left')) {
        document.body.classList.remove('director-tide-right', 'director-tide-left');
      }
    }
    document.body.classList.toggle('director-lowgrav', !!eventInst && eventInst.eventId === 'low_gravity' && !eventInst.bodyDone);
    document.body.classList.toggle('director-neon', !!eventInst && eventInst.eventId === 'neon_rush');
    void dt;
  }

  function refreshBanner(force) {
    const banner = el.eventBanner;
    if (!banner) return;
    const G = host.G;
    let key = 'hide', title = '', desc = '', icon = '', progress = 100, telegraph = false;
    if (eventInst && !eventInst.bodyDone) {
      const def = EVENT_BY_ID[eventInst.eventId];
      const span = Math.max(1, eventInst.endTrackPos - eventInst.startTrackPos);
      progress = Math.max(0, Math.min(100, ((G.distance - eventInst.startTrackPos) / span) * 100));
      key = 'active:' + eventInst.eventId + ':' + Math.floor(progress / 2);
      title = `${def.icon} ${def.name}`;
      icon = def.icon;
      let d = def.summary;
      if (eventInst.eventId === 'teacher_quiz') d = '看黑板做动作：答对有奖，超时也不扣血';
      else if (eventInst.eventId === 'magnet_tide') d = `磁极在${eventInst.polarity === 1 ? '右' : '左'}外道 · 该道奶瓶 ×2！`;
      else if (eventInst.eventId === 'neon_rush') d = '冲刺加速中，每 50m 发一次红包！';
      desc = d;
    } else if (schedule && schedule.nextStart !== null && schedule.telegraphedForStart === schedule.nextStart && G.distance >= schedule.nextStart - 70 && G.distance < schedule.nextStart) {
      const def = EVENT_BY_ID[schedule.plannedEventId];
      if (def) {
        key = 'tele:' + schedule.nextStart;
        icon = def.icon;
        title = `前方 ${Math.max(1, Math.round(schedule.nextStart - G.distance))} 米 · ${def.name}`;
        desc = '街道异变即将来袭，做好准备！';
        telegraph = true;
        progress = 100;
      }
    }
    const show = key !== 'hide' && G.state === 'play';
    if (!force && uiCache.bannerKey === key) return;
    uiCache.bannerKey = key;
    banner.classList.toggle('hidden', !show);
    banner.classList.toggle('is-telegraph', telegraph);
    if (show) {
      setText(el.eventBannerTitle, title);
      setText(el.eventBannerDesc, desc);
      setText(el.eventBannerIcon, icon);
      if (el.eventBannerFill) el.eventBannerFill.style.width = `${progress.toFixed(1)}%`;
    }
  }

  function setQuizUI(state) {
    const card = el.quizCard;
    if (!card) return;
    const pctText = state ? `${(Math.max(0, Math.min(1, Number(state.pct) || 0)) * 100).toFixed(1)}` : '';
    const uiKey = state ? `${state.kind || ''}|${state.cls || ''}|${state.flash ? 1 : 0}|${pctText}` : '__none__';
    if (uiKey === lastQuizCacheKey) return;
    lastQuizCacheKey = uiKey;
    if (!state) { card.classList.add('hidden'); card.dataset.kind = ''; return; }
    card.classList.remove('hidden');
    card.dataset.kind = state.kind || '';
    card.classList.toggle('is-good', state.cls === 'is-good');
    card.classList.toggle('is-miss', state.cls === 'is-miss');
    const titles = { jump: '⬆️ 跳起来！', slide: '⬇️ 滑下去！', lane: '↔️ 换个道！' };
    const subs = { jump: '按跳跃（二段跳不算哦）', slide: '按滑铲 / 空中下滑', lane: '左右换道一次' };
    setText(el.quizTitle, state.flash ? (state.cls === 'is-good' ? '✅ 答对啦！' : '下次一定！') : (titles[state.kind] || ''));
    setText(el.quizSub, state.flash ? '' : (subs[state.kind] || ''));
    if (el.quizFill) el.quizFill.style.width = `${Math.max(0, Math.min(100, state.pct * 100)).toFixed(1)}%`;
  }

  function refreshQuizUI(force) {
    const G = host.G;
    const activeInst = eventInst && eventInst.eventId === 'teacher_quiz' && !eventInst.bodyDone;
    const win = activeInst ? eventInst.quizWindow : 0;
    if (win > 0 && eventInst.quizKind) {
      setQuizUI({ kind: eventInst.quizKind, pct: win / 2.4, cls: '' });
      return;
    }
    const now = performance.now();
    if (now < quizFlashUntil) {
      setQuizUI({ kind: '', pct: 0, cls: quizFlashClass, flash: true });
      return;
    }
    if (force || uiCache.quizShown) { setQuizUI(null); uiCache.quizShown = false; }
    void G;
  }

  function refreshSkillUI(force) {
    const fab = el.btnSkill;
    if (!fab) return;
    const G = host.G;
    const show = active && G.state === 'play' && !draftOpen;
    const emax = C.energyMaxFor(levels());
    const energy = skillState.energy || 0;
    const pct = Math.max(0, Math.min(1, energy / emax));
    const ready = energy >= emax && skillState.cooldown <= 0;
    const key = `${show ? 1 : 0}|${skillState.skillId}|${Math.round(pct * 100)}|${Math.round(skillState.cooldown * 10)}|${ready ? 1 : 0}`;
    if (!force && key === lastSkillUiKey) return;
    lastSkillUiKey = key;
    fab.classList.toggle('hidden', !show);
    if (!show) return;
    fab.classList.toggle('is-ready', ready);
    if (el.skillIcon) el.skillIcon.textContent = (SKILL_BY_ID[skillState.skillId] || SKILL_BY_ID.shockwave).icon;
    if (el.skillCircle) el.skillCircle.style.strokeDashoffset = String(169.65 * (1 - pct));
    if (el.skillPct) el.skillPct.textContent = skillState.cooldown > 0 ? `${Math.ceil(skillState.cooldown)}s` : (ready ? '放!' : `${Math.floor(pct * 100)}%`);
    fab.setAttribute('aria-label', `释放主动技能 ${(SKILL_BY_ID[skillState.skillId] || {}).name || ''} (快捷键 E)`);
  }

  function refreshBlessingStrip(force) {
    const strip = el.blessingStrip;
    if (!strip) return;
    const lv = levels();
    const ids = Object.keys(lv).filter(k => lv[k] > 0 && BLESSING_BY_ID[k]);
    const fs = fusions();
    const key = ids.map(k => k + lv[k]).join(',') + '|' + fs.join(',') + '|' + (host.G.state === 'play' && active ? 1 : 0);
    if (!force && key === lastStripKey) return;
    lastStripKey = key;
    const show = active && ids.length + fs.length > 0 && host.G.state === 'play';
    strip.classList.toggle('hidden', !show);
    if (!show) return;
    strip.replaceChildren();
    const items = [];
    for (const fid of fs) { const f = FUSION_BY_ID[fid]; if (f) items.push({ icon: f.icon, text: f.name, cls: 'is-fusion' }); }
    for (const id of ids) {
      const b = BLESSING_BY_ID[id];
      items.push({ icon: b.icon, text: `${b.name} Lv${lv[id]}`, cls: b.rarity === 'epic' ? 'is-epic' : '' });
    }
    const shown = items.slice(0, 6);
    for (const it of shown) {
      const chip = document.createElement('span'); chip.className = 'blessing-chip-mini ' + (it.cls || '');
      chip.textContent = `${it.icon} ${it.text}`;
      strip.appendChild(chip);
    }
    if (items.length > 6) { const more = document.createElement('span'); more.className = 'blessing-chip-mini'; more.textContent = `+${items.length - 6}`; strip.appendChild(more); }
  }

  function refreshWardUI() {
    const node = el.wardHud;
    if (!node) return;
    const show = active && wardCharges > 0;
    node.classList.toggle('hidden', !show);
    if (show) setText(node, `🛡 护奶金光 ×${wardCharges}`);
  }

  /* ---------------- 玩家动作事件 ---------------- */
  function onAction(type, payload = {}) {
    if (!host) return;
    const G = host.G;
    if (type === 'coin') { addEnergy(0.35 * (blessingMods.greedyLevel >= 2 ? 1.5 : 1)); return; }
    if (type === 'powder') { addEnergy(4); return; }
    if (type === 'jump') { if (!payload.isDoubleJump) pendingActions.jumped = true; return; }
    if (type === 'slide') { pendingActions.slid = true; return; }
    if (type === 'laneMove') { pendingActions.laneMoved = true; return; }
    if (type === 'nearMiss') {
      if (active) {
        addEnergy(10 + (blessingMods.nearMissExtraEnergy || 0));
        if (blessingMods.showstopperBonusEnergy > 0) { addEnergy(blessingMods.showstopperBonusEnergy); showstopperTimer = 3; }
      }
      dailyMetric('near_miss', 1);
      return;
    }
    if (type === 'roofLand') {
      if (active) addEnergy(8 + (blessingMods.roofExtraEnergy || 0));
      dailyMetric('roof_land', 1);
      return;
    }
    if (type === 'bingSlide') { dailyMetric('bing_slide', 1); return; }
    if (type === 'elbow') { dailyMetric('elbow_smash', 1); onElbowScored(payload.obstacle, payload.opts); return; }
    void G;
  }

  function onElbowScored(obstacle, opts) {
    if (!active || !obstacle) return;
    const G = host.G;
    const isNormal = !opts || (!opts.free && !opts.noSplash);
    const mult = blessingMods.smashScoreMult || 1;
    if (isNormal && mult > 1) {
      const extra = 3 * G.comboMult * (mult - 1) + (shopThrowBonus() * (mult - 1));
      if (extra > 0) { G.bonusScore += Math.round(extra); G.score = Math.floor(G.distance) + G.bonusScore; }
    }
    if (!isNormal || host.isTruck(obstacle.type)) return;
    smashCounter++;
    const everyN = blessingMods.smashEveryN || Infinity;
    const showstopperBoost = showstopperTimer > 0;
    if (!showstopperBoost && !(smashCounter % everyN === 0)) return;
    if (showstopperBoost) showstopperTimer = 0;
    const maxPerSide = Math.max(1, blessingMods.smashMaxPerSide || 1);
    const range = blessingMods.smashRange || 8;
    let splashed = 0;
    for (const side of [-1, 1]) {
      const targetX = obstacle.wx + side * 2.4;
      if (Math.abs(targetX) > 2.5) continue;
      const list = G.objects.filter(o => o && !o.resolved && !o.destroyed && !o.chalkPending && o.kind === 'obs' && !host.isTruck(o.type) && Math.abs(o.wx - targetX) < 0.7 && o.trackPos - G.distance > -2 && o.trackPos - G.distance < range && o !== obstacle)
        .sort((a, b) => Math.abs(a.trackPos - G.distance) - Math.abs(b.trackPos - G.distance)).slice(0, maxPerSide);
      for (const t of list) { host.throwObstacle(t, { free: true, noSplash: true }); G.bonusScore += 4 * G.comboMult * mult; splashed++; }
    }
    if (splashed > 0) { G.score = Math.floor(G.distance) + G.bonusScore; host.popup(`💥 肘击派对溅射 ×${splashed}！`, '#ffcf3f'); }
  }
  function shopThrowBonus() { try { return (host.shopMods && host.shopMods().shieldThrowBonus) || 0; } catch (e) { return 0; } }

  function onParcelSmash(o) {
    if (!active) return;
    const G = host.G;
    G._parcelCount = (G._parcelCount || 0) + 1;
    if (G._parcelCount <= 60) host.grantRunBottles(1, { countAsPickup: true });
    G.bonusScore += 15;
    G.score = Math.floor(G.distance) + G.bonusScore;
    addEnergy(4);
    host.addCombo(1);
    host.achRecord('director', { kind: 'parcelSmash' });
    dailyMetric('parcel_smash', 1);
    const z = G.distance - o.trackPos;
    host.burst(o.wx, 0.55, z, 0xd9a468, 10, 5.5, 0, 0.26, 0.5, 10);
    host.burst(o.wx, 0.6, z, 0xff8b2b, 6, 4.8, 3, 0.2, 0.45, 10);
    safeCall(host.audio.parcelPop);
    host.haptic(8);
  }

  function triggerBouncePad(o) {
    if (!active) return false;
    const G = host.G;
    if (G.state !== 'play') return false;
    if (Math.abs(o.wx - G.px) > 1.05 || G.py >= 0.7) return false;
    const effG = host.gravity() * DirectorSys.gravityFactor();
    G.vy = Math.sqrt(2 * effG * 2.6);
    G.py = Math.max(G.py, 0.05);
    G.grounded = false; G.jumping = true; G.surface = null; G.support = 0;
    G.pendingSlide = false; G.sliding = 0; G.jumpBuffer = 0; G.coyote = 0;
    G.jumpFrom = G.py; G.airTime = 0;
    G.airJumpsUsed = 0;
    host.bodyMotion('Jump', 0.35);
    host.audio.boing();
    host.popup('🫧 踩泡泡弹射！', '#5ec8f2');
    host.ring(o.wx, 0.1, G.distance - o.trackPos, 0x5ec8f2, 2.2, 0.35);
    host.burst(o.wx, 0.4, G.distance - o.trackPos, 0x8fe8ff, 12, 6.5, 2, 0.24, 0.5, 5);
    host.haptic(14);
    return true;
  }

  function tryWardSave() {
    if (!active || !host) return false;
    const G = host.G;
    if (G.state !== 'play' || (G.invuln || 0) > 0 || wardCharges <= 0) return false;
    wardCharges--;
    G.invuln = 2.8; G.grace = 0; G.chaseActive = false; G.chaseFromStumble = false; G.chalkTeacherT = 0; G.jumpBuffer = 0;
    host.clearNearColliders(8, 2.4);
    host.burst(G.px, G.py + 1.0, 0, 0xffe066, 26, 9, 1, 0.3, 0.7, 5);
    host.ring(G.px, G.py + 0.3, 0, 0xffe066, 4.2, 0.45);
    host.popup('🍼 护奶金光挡下撞击！', '#ffe066');
    safeCall(host.audio.guardian);
    host.haptic([16, 24, 16]);
    refreshWardUI();
    return true;
  }

  /* ---------------- 结算 ---------------- */
  function finalizeRun() {
    if (!host) return;
    flushDistanceComboMetrics();
    flushDailySave();
    const G = host.G;
    if (G.ghostSavedForRun) return;
    G.ghostSavedForRun = true;
    if (host.isChallenge() || host.isDebug()) return;
    const samples = ghostSamples.length / 4;
    if (samples < 20) return;
    const bestByMode = storeJson(BEST_BY_MODE_KEY, null) || { director: 0, classic: 0 };
    const floorDist = Math.floor(G.distance);
    if (floorDist <= (Number(bestByMode[currentMode]) || 0)) return;
    bestByMode[currentMode] = floorDist;
    storeSet(BEST_BY_MODE_KEY, JSON.stringify(bestByMode));
    const lastDistCm = ghostSamples[ghostSamples.length - 1];
    const payload = { v: 1, mode: currentMode, bestDistance: Math.round((lastDistCm / 100) * 100) / 100, updatedAt: Date.now(), samples: ghostSamples.slice() };
    storeSet(GHOST_KEY[currentMode], JSON.stringify(payload));
    G._ghostJustSaved = true;
  }

  function fillRecap() {
    const box = el.overRecap;
    if (!box) return;
    const show = active;
    box.classList.toggle('hidden', !show);
    if (!show) return;
    box.replaceChildren();
    const title = document.createElement('div');
    title.textContent = `🎬 本局导演回顾${ghostPassed ? ' · 🏆 超越最佳影子！' : ''}`;
    title.style.color = '#ffcf3f'; title.style.fontWeight = '900'; title.style.marginBottom = '3px';
    box.appendChild(title);
    const line1 = document.createElement('div');
    const evText = eventsSeen.length ? eventsSeen.map(id => { const d = EVENT_BY_ID[id]; return d ? `${d.icon}${d.name}` : id; }).join(' · ') : '还没经历异变，下局跑远点！';
    line1.textContent = `事件：${evText}`;
    box.appendChild(line1);
    const lv = levels();
    const ids = Object.keys(lv).filter(k => lv[k] > 0 && BLESSING_BY_ID[k]);
    if (ids.length || fusions().length) {
      const line2 = document.createElement('div');
      const parts = [];
      for (const fid of fusions()) { const f = FUSION_BY_ID[fid]; if (f) parts.push(`${f.icon}${f.name}`); }
      for (const id of ids) { const b = BLESSING_BY_ID[id]; parts.push(`${b.icon}${b.name}Lv${lv[id]}`); }
      line2.textContent = `构筑：${parts.join(' · ')}`;
      box.appendChild(line2);
    }
    const line3 = document.createElement('div');
    line3.textContent = `主动技释放 ${skillUses} 次 · 今日导演单 ${daily ? daily.tasks.filter(t => t.completed).length : 0}/${daily ? daily.tasks.length : 3}`;
    box.appendChild(line3);
  }

  function getSummary() {
    const lv = levels();
    return {
      mode: currentMode,
      events: eventsSeen.slice(),
      blessings: Object.keys(lv).filter(k => lv[k] > 0 && BLESSING_BY_ID[k]).map(id => ({ id, name: BLESSING_BY_ID[id].name, icon: BLESSING_BY_ID[id].icon, level: lv[id] })),
      fusions: fusions().slice(),
      skillUses,
      passedGhost: ghostPassed,
    };
  }

  /* ---------------- 键盘 / 弹窗 ---------------- */
  function handleKeyDown(e) {
    const k = e.key;
    if (draftOpen) {
      if (k === '1' || k === '2' || k === '3') { e.preventDefault(); selectDraft(Number(k) - 1); return true; }
      if (k === 'ArrowLeft' || k === 'ArrowRight') {
        e.preventDefault();
        if (!draftCardEls.length) return true;
        draftFocus = (draftFocus + (k === 'ArrowRight' ? 1 : draftCardEls.length - 1)) % draftCardEls.length;
        draftCardEls[draftFocus]?.focus({ preventScroll: true });
        return true;
      }
      if (k === 'Enter' || k === ' ') {
        e.preventDefault();
        const idx = draftCardEls.indexOf(document.activeElement);
        selectDraft(idx >= 0 ? idx : draftFocus);
        return true;
      }
      if (k === 'Tab') {
        e.preventDefault();
        if (draftCardEls.length) {
          const idx = draftCardEls.indexOf(document.activeElement);
          draftFocus = (idx + (e.shiftKey ? -1 : 1) + draftCardEls.length) % draftCardEls.length;
          draftCardEls[draftFocus]?.focus({ preventScroll: true });
        }
        return true;
      }
      e.preventDefault();
      return true;
    }
    if (dailyOpen || settingsOpen) {
      if (k === 'Escape') { e.preventDefault(); if (settingsOpen) closeSettings(); else closeDaily(); return true; }
      const t = e.target;
      if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || t.tagName === 'BUTTON' || t.tagName === 'SELECT' || t.tagName === 'A')) return false;
      return true;
    }
    return false;
  }

  /* ---------------- 绑定 UI ---------------- */
  function bindUI() {
    el = {
      modeSwitch: document.getElementById('mode-switch'),
      skillPicker: document.getElementById('skill-picker'),
      btnDaily: document.getElementById('btn-daily'),
      dailyCount: document.getElementById('daily-menu-count'),
      btnSettingsMenu: document.getElementById('btn-settings-menu'),
      btnSettingsPause: document.getElementById('btn-settings-pause'),
      dailyModal: document.getElementById('daily-modal'),
      dailyList: document.getElementById('daily-task-list'),
      btnDailyClose: document.getElementById('btn-daily-close'),
      settingsModal: document.getElementById('settings-modal'),
      btnSettingsClose: document.getElementById('btn-settings-close'),
      chkSettingGhost: document.getElementById('chk-setting-ghost'),
      chkSettingMotion: document.getElementById('chk-setting-motion'),
      chkSettingContrast: document.getElementById('chk-setting-contrast'),
      chkSettingHaptics: document.getElementById('chk-setting-haptics'),
      chkSettingAutoquality: document.getElementById('chk-setting-autoquality'),
      btnSaveCopy: document.getElementById('btn-save-copy'),
      btnSaveExport: document.getElementById('btn-save-export'),
      btnSaveImportCode: document.getElementById('btn-save-import-code'),
      btnSaveImportFile: document.getElementById('btn-save-import-file'),
      btnSaveUndo: document.getElementById('btn-save-undo'),
      saveFileInput: document.getElementById('save-file-input'),
      saveImportInput: document.getElementById('save-import-input'),
      saveStatus: document.getElementById('save-migrate-status'),
      challengeTag: document.getElementById('challenge-menu-tag'),
      draftOverlay: document.getElementById('draft-overlay'),
      draftCards: document.getElementById('draft-cards'),
      draftFusions: document.getElementById('draft-fusions-bar'),
      eventBanner: document.getElementById('event-banner'),
      eventBannerTitle: document.getElementById('event-banner-title'),
      eventBannerDesc: document.getElementById('event-banner-desc'),
      eventBannerIcon: document.getElementById('event-banner-icon'),
      eventBannerFill: document.getElementById('event-banner-fill'),
      quizCard: document.getElementById('quiz-card'),
      quizTitle: document.getElementById('quiz-title'),
      quizSub: document.getElementById('quiz-sub'),
      quizFill: document.getElementById('quiz-fill'),
      btnSkill: document.getElementById('btn-skill'),
      skillIcon: document.getElementById('skill-fab-icon'),
      skillCircle: document.getElementById('skill-fab-circle'),
      skillPct: document.getElementById('skill-fab-pct'),
      blessingStrip: document.getElementById('blessing-strip'),
      ghostHud: document.getElementById('ghost-hud'),
      ghostHudText: document.getElementById('ghost-hud-text'),
      wardHud: document.getElementById('ward-hud'),
      overRecap: document.getElementById('over-director-recap'),
    };
    modeBtns = Array.from(document.querySelectorAll('#mode-switch .mode-btn'));
    skillChips = Array.from(document.querySelectorAll('#skill-picker .skill-chip'));
    for (const b of modeBtns) b.addEventListener('click', () => {
      if (host.isChallenge()) { host.popup('挑战链接固定为经典规则', '#ffcf3f'); return; }
      storeSet(MODE_KEY, b.dataset.mode === 'classic' ? 'classic' : 'director');
      safeCall(host.audio.click);
      refreshModeUI();
    });
    for (const b of skillChips) b.addEventListener('click', () => {
      if (resolveMode() === 'classic') { host.popup('经典模式没有主动技能，切回导演狂欢就能用啦', '#ffcf3f'); return; }
      storeSet(SKILL_KEY, SKILL_BY_ID[b.dataset.skill] ? b.dataset.skill : 'shockwave');
      safeCall(host.audio.click);
      refreshModeUI();
      refreshSkillUI(true);
    });
    el.btnDaily?.addEventListener('click', openDaily);
    el.btnDailyClose?.addEventListener('click', closeDaily);
    el.dailyModal?.addEventListener('click', e => { if (e.target === el.dailyModal) closeDaily(); });
    el.btnSettingsMenu?.addEventListener('click', openSettings);
    el.btnSettingsPause?.addEventListener('click', openSettings);
    el.btnSettingsClose?.addEventListener('click', closeSettings);
    el.settingsModal?.addEventListener('click', e => { if (e.target === el.settingsModal) closeSettings(); });
    el.btnSkill?.addEventListener('click', e => { try { e.currentTarget.blur(); } catch (err) {} tryActivateSkill(); });
    const settingBind = [['chk-setting-ghost', 'ghost'], ['chk-setting-motion', 'reduceMotion'], ['chk-setting-contrast', 'highContrastWarning'], ['chk-setting-haptics', 'haptics'], ['chk-setting-autoquality', 'autoQuality']];
    for (const [id, key] of settingBind) {
      const n = document.getElementById(id);
      n?.addEventListener('change', () => { settings[key] = !!n.checked; saveSettings(); applySettings(); });
    }
    el.btnSaveCopy?.addEventListener('click', async () => {
      if (!window.NaiwaSaveSys) return;
      safeCall(typeof ShopSys !== 'undefined' && ShopSys && ShopSys.flushSave); safeCall(typeof AchievementSys !== 'undefined' && AchievementSys && AchievementSys.flushSave); safeCall(flushDailySaveForExport);
      const code = window.NaiwaSaveSys.exportCode();
      const ok = await copyText(code);
      setSaveStatus(ok ? `✅ 已复制存档码（${code.length} 字符），去另一台设备粘贴恢复即可` : '复制失败，请改用“下载存档文件”', !ok);
    });
    el.btnSaveExport?.addEventListener('click', async () => {
      if (!window.NaiwaSaveSys || !window.NaiwaPlatform) return;
      safeCall(typeof ShopSys !== 'undefined' && ShopSys && ShopSys.flushSave); safeCall(typeof AchievementSys !== 'undefined' && AchievementSys && AchievementSys.flushSave); safeCall(flushDailySaveForExport);
      const code = window.NaiwaSaveSys.exportCode();
      try {
        const res = await window.NaiwaPlatform.saveTextFile(`naiwa-save-${C.localDateKey(new Date())}.txt`, code);
        if (res && res.saved) setSaveStatus(`✅ 已保存：${res.location || res.filePath || '下载目录'}`, false);
        else setSaveStatus('已取消保存', false);
      } catch (e) { setSaveStatus('保存文件失败，可改用“复制存档码”', true); }
    });
    el.btnSaveImportCode?.addEventListener('click', () => importFlow(el.saveImportInput ? el.saveImportInput.value : ''));
    el.btnSaveImportFile?.addEventListener('click', () => el.saveFileInput?.click());
    el.saveFileInput?.addEventListener('change', async () => {
      const f = el.saveFileInput.files && el.saveFileInput.files[0];
      if (!f) return;
      try {
        if (f.size > 1100000) { setSaveStatus('存档文件过大，已拒绝', true); return; }
        const text = await f.text();
        if (el.saveImportInput) el.saveImportInput.value = text.trim();
        importFlow(text);
      } catch (e) { setSaveStatus('读取存档文件失败', true); }
      el.saveFileInput.value = '';
    });
    el.btnSaveUndo?.addEventListener('click', () => {
      if (!window.NaiwaSaveSys || !window.NaiwaSaveSys.canUndoImport()) return;
      if (typeof window.confirm === 'function' && !window.confirm('将恢复上次导入前的存档快照，并重新加载页面。确认撤销吗？')) return;
      suppressAllModuleWritesForImport();
      const res = window.NaiwaSaveSys.undoLastImport();
      if (res && res.ok) { setSaveStatus('↩ 已撤销上次导入，正在重新加载…', false); setTimeout(() => { try { location.reload(); } catch (e) {} }, 300); }
      else { dailySuppressSave = false; restoreModuleWritesAfterFailedImport(); setSaveStatus(`撤销失败：${(res && res.reason) || '未知原因'}`, true); }
    });
  }

  /* ---------------- 对外接口 ---------------- */
  const DirectorSys = {
    attach(h) {
      host = h;
      loadSettings();
      ensureDaily();
      bindUI();
      bindDailyFlush();
      resetDailyMetricReporters();
      createGhostVisual();
      applySettings();
      refreshModeUI();
      refreshDailyBadge();
      refreshSkillUI(true);
      refreshBanner(true);
    },
    reset,
    updatePlay,
    updateVisuals,
    finalizeRun,
    fillRecap,
    getSummary,
    handleKeyDown,
    isActive: () => active,
    isDraftOpen: () => draftOpen,
    isModalOpen: () => dailyOpen || settingsOpen,
    isEventOrFadeActive: () => !!eventInst || !!(schedule && schedule.nextStart === null),
    getModifiers() {
      const gm = active ? eventMods : C.getDefaultEventModifiers();
      const bm = active ? blessingMods : C.computeBlessingModifiers({}, []);
      return {
        gravityFactor: gm.gravityFactor,
        jumpVyFactor: gm.jumpVyFactor,
        coyoteTime: 0.085 * gm.coyoteMult,
        slideDuration: bm.slideDuration,
        comboWindow: bm.comboWindow,
        worldScale: active ? C.getSkillWorldScale(skillState) : 1,
        spawnGapMult: gm.spawnGapMult,
        speedFactor: gm.neonSpeedFactor,
        magnetRange: Math.max(gm.magnetRange || 0, bm.magnetRange || 0, (galaxyMagnetTimer > 0 ? bm.galaxyPulseRange || 0 : 0)),
        outerBonusLaneX: gm.outerBonusLaneX,
        nearMissScoreMult: bm.nearMissScoreMult,
        greedyLevel: bm.greedyLevel,
      };
    },
    getCoinContext() {
      if (!active) return { greedyLevel: 0, outerBonusLaneX: null };
      return { greedyLevel: blessingMods.greedyLevel || 0, outerBonusLaneX: eventMods.outerBonusLaneX };
    },
    onAction,
    onParcelSmash,
    onElbowScored,
    tryActivateSkill,
    tryDoubleJump,
    triggerBouncePad,
    tryWardSave,
    comboWindow: () => (active ? blessingMods.comboWindow : 2.6),
    slideDuration: () => (active ? blessingMods.slideDuration : 0.75),
    coyoteTime: () => 0.085 * (active ? eventMods.coyoteMult : 1),
    gravityFactor: () => (active ? eventMods.gravityFactor : 1),
    jumpVyFactor: () => (active ? eventMods.jumpVyFactor : 1),
    speedFactor: () => (active ? eventMods.neonSpeedFactor : 1),
    spawnGapMult: () => (active ? eventMods.spawnGapMult : 1),
    worldScale: () => (active ? C.getSkillWorldScale(skillState) : 1),
    effectiveMagnetRange: () => {
      if (!active) return 0;
      return Math.max(eventMods.magnetRange || 0, blessingMods.magnetRange || 0, (galaxyMagnetTimer > 0 ? blessingMods.galaxyPulseRange || 0 : 0));
    },
    getSmashMods: () => ({ mult: active ? (blessingMods.smashScoreMult || 1) : 1, everyN: active ? blessingMods.smashEveryN : Infinity, maxPerSide: blessingMods.smashMaxPerSide || 0, range: blessingMods.smashRange || 0 }),
    chaseDurationReduction: () => (active ? (blessingMods.chaseDurationReduction || 0) : 0),
    stumbleDurationMult: () => (active ? (blessingMods.stumbleDurationMult || 1) : 1),
    bingSlideBonus: () => (active ? (blessingMods.bingSlideBonus || 0) : 0),
    settings: () => settings,
    hapticsEnabled: () => !!settings.haptics,
    particleScale: () => (settings.reduceMotion ? 0.3 : 1),
    shakeScale: () => (settings.reduceMotion ? 0.25 : 1),
    autoQualityEnabled: () => !!settings.autoQuality,
    // 仅测试钩子调用（非公开玩法接口）
    _testForceEvent(eventId) {
      if (!EVENT_BY_ID[eventId] || !host || host.G.state !== 'play') return false;
      host.G.debugRun = true;
      const start = host.G.distance;
      const plan = { eventId, startTrackPos: start, endTrackPos: start + C.EVENT_SPAN, rng: (Math.floor(Math.random() * 0xffffffff) || 1) >>> 0 };
      schedule = { ...(schedule || {}), nextStart: null, plannedEventId: null, lastEventId: eventId, telegraphedForStart: start, rng: plan.rng };
      eventInst = C.createEventInstance(plan);
      eventDef = EVENT_BY_ID[eventId];
      eventMods = C.getDefaultEventModifiers();
      lastPolarity = 0;
      host.achRecord('director', { kind: 'eventStart', eventId });
      refreshBanner(true);
      return true;
    },
    _testForceDraft() {
      if (!host || host.G.state !== 'play') return null;
      host.G.debugRun = true;
      draftQueue = Math.max(1, draftQueue);
      draftCooldown = 0;
      openDraft();
      return openedDraft ? (openedDraft.lastOptions || []).map(c => c.id) : null;
    },
    _testDailyMetric(metric, value) { ensureDaily(); dailyMetric(metric, value, true); return daily; },
    _testSetEnergy(v) {
      skillState = { ...skillState, energy: Number(v) || 0, cooldown: 0 };
      if (host && host.G) host.G.directorWorldScale = C.getSkillWorldScale(skillState);
      refreshSkillUI(true);
    },
    _testGrantBlessing(id, lv = 1) {
      const def = BLESSING_BY_ID[id];
      if (!def) return;
      draftState = { ...draftState, levels: { ...(draftState.levels || {}), [id]: Math.max(1, Math.min(def.maxLevel, lv | 0)) } };
      blessingMods = C.computeBlessingModifiers(draftState.levels, draftState.fusions);
      if (id === 'ward_charge') wardCharges = Math.min(blessingMods.wardMax, Math.max(wardCharges, 1));
      refreshBlessingStrip(true); refreshWardUI(); refreshSkillUI(true);
    },
    _testGrantFusion(id) {
      if (!FUSION_BY_ID[id] || fusions().includes(id)) return;
      draftState = { ...draftState, fusions: [...fusions(), id] };
      blessingMods = C.computeBlessingModifiers(draftState.levels, draftState.fusions);
      refreshBlessingStrip(true); refreshSkillUI(true);
    },
    // 供 game.js 结算 & 调试读取
    _debugState: () => ({
      mode: currentMode, active, runPlayTime, eventId: eventInst ? eventInst.eventId : null,
      eventMods: { ...eventMods }, blessingMods: { ...blessingMods }, levels: { ...levels() }, fusions: fusions().slice(),
      skillState: { ...skillState }, wardCharges, wardProgress, draftQueue, draftOpen,
      ghost: ghost ? { bestDistance: ghost.bestDistance, samples: ghost.samples.length / 4 } : null,
      ghostPassed, eventsSeen: eventsSeen.slice(), daily, scheduleNextStart: schedule ? schedule.nextStart : null,
      schedulePlanned: schedule ? schedule.plannedEventId : null, eventInst: eventInst ? { ...eventInst } : null,
      settings: { ...settings },
    }),
  };

  window.DirectorSys = DirectorSys;
  if (typeof module !== 'undefined' && module.exports) module.exports = DirectorSys;
})();
