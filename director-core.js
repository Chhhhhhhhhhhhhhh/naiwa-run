(() => {
  'use strict';

  const EVENT_SPAN = 360;
  const OVERDRIVE_START = 3000;
  const EPS = 1e-9;

  const EVENT_DEFS = [
    {
      id: 'parcel_storm',
      name: '快递爆仓',
      icon: '📦',
      spanMeters: 360,
      preOverdriveOnly: false,
      color: '#f59e0b',
      summary: '纸箱随便撞，小心到付铁箱！',
      voiceKey: 'ev_parcel',
      voiceText: '快递爆仓，纸箱随便撞！',
      fadeSec: 0.3,
    },
    {
      id: 'low_gravity',
      name: '晚风低重力',
      icon: '🪐',
      spanMeters: 360,
      preOverdriveOnly: true,
      color: '#8b5cf6',
      summary: '重力请假中，高高跃起摘奶瓶！',
      voiceKey: 'ev_lowgrav',
      voiceText: '晚风低重力，起飞！',
      fadeSec: 0.9,
    },
    {
      id: 'teacher_quiz',
      name: '老师动作查岗',
      icon: '🙋',
      spanMeters: 360,
      preOverdriveOnly: false,
      color: '#38bdf8',
      summary: '跟着黑板指令做动作，答对有奖！',
      voiceKey: 'ev_quiz',
      voiceText: '豆包老师突击查岗！',
      fadeSec: 0.3,
    },
    {
      id: 'magnet_tide',
      name: '奶瓶磁场潮汐',
      icon: '🧲',
      spanMeters: 360,
      preOverdriveOnly: false,
      color: '#ec4899',
      summary: '磁极左右交替，外道奶瓶翻倍！',
      voiceKey: 'ev_magnet',
      voiceText: '磁场潮汐，去外道吸奶！',
      fadeSec: 0.3,
    },
    {
      id: 'neon_rush',
      name: '放学霓虹冲刺',
      icon: '🌃',
      spanMeters: 360,
      preOverdriveOnly: true,
      color: '#a855f7',
      summary: '霓虹加速冲刺，红包沿路狂发！',
      voiceKey: 'ev_neon',
      voiceText: '放学霓虹冲刺！',
      fadeSec: 1.5,
    },
    {
      id: 'bubble_lane',
      name: '泡泡弹射带',
      icon: '🫧',
      spanMeters: 360,
      preOverdriveOnly: false,
      color: '#2dd4bf',
      summary: '踩泡泡弹上天，安全道留给不踩的你！',
      voiceKey: 'ev_bubble',
      voiceText: '踩泡泡，弹上天！',
      fadeSec: 0.3,
    },
  ];

  const EVENT_BITS = {
    parcel_storm: 1,
    low_gravity: 2,
    teacher_quiz: 4,
    magnet_tide: 8,
    neon_rush: 16,
    bubble_lane: 32,
  };

  const BLESSING_DEFS = [
    { id: 'spring_knees', name: '弹簧膝盖', icon: '🦵', rarity: 'rare', maxLevel: 2, desc1: '解锁 1 次二段跳（空中固定增高 1.05m）', desc2: '二段跳增高提升至 1.35m，每次二段跳触发 12m 瞬时吸瓶脉冲' },
    { id: 'greedy_mouth', name: '奶瘾犯了', icon: '🍼', rarity: 'common', maxLevel: 2, desc1: '普通奶瓶收益乘区额外 +50%', desc2: '普通奶瓶收益乘区额外合计 +100%，吃瓶充能 +50%' },
    { id: 'near_miss_fan', name: '刀尖舞者', icon: '🔪', rarity: 'common', maxLevel: 2, desc1: '擦身技巧加分 ×1.5，额外 +4 能量（合计 +14）', desc2: '擦身技巧加分 ×2，额外 +8 能量（合计 +18）' },
    { id: 'roof_king', name: '屋顶之王', icon: '👑', rarity: 'common', maxLevel: 2, desc1: '车顶落点技巧加分 ×1.5，额外 +6 能量', desc2: '车顶技巧加分 ×2，额外 +12 能量，连击窗口额外 +0.4s' },
    { id: 'magnet_soul', name: '磁场体质', icon: '🧲', rarity: 'rare', maxLevel: 2, desc1: '非火箭/非事件时拥有常驻 7m 弱磁吸', desc2: '常驻弱磁吸半径提升到 12m' },
    { id: 'ward_charge', name: '护奶金光', icon: '✨', rarity: 'epic', maxLevel: 2, desc1: '解锁护奶罩（上限 1 层，每 750m 充能 1 层，立即补 1 层）', desc2: '护奶罩上限提升至 2 层，充能间隔缩短为每 550m' },
    { id: 'combo_clock', name: '心流延时', icon: '⏳', rarity: 'common', maxLevel: 2, desc1: '连击超时时间由 2.6s 延长到 3.3s', desc2: '连击超时时间延长到 4.0s' },
    { id: 'smash_party', name: '肘击派对', icon: '💪', rarity: 'rare', maxLevel: 2, desc1: '普通肘飞得分 ×2，每第 2 次肘飞向左右各溅射 1 个 8m 内小障碍', desc2: '每次普通肘飞都触发溅射，两侧 10m 内各最多 2 个小障碍，溅射得分 ×2' },
    { id: 'skill_battery', name: '显眼包电池', icon: '🔋', rarity: 'common', maxLevel: 2, desc1: '主动技能量上限降到 85', desc2: '能量上限降到 70，释放主动技后立即返还 20 能量' },
    { id: 'slow_coach', name: '老师掉鞋', icon: '👟', rarity: 'common', maxLevel: 2, desc1: '老师追捕持续 -0.8s，受撞僵直 ×0.85', desc2: '老师追捕持续共 -1.6s，受撞僵直 ×0.75' },
    { id: 'slide_pro', name: '奶蛋宗师', icon: '🛝', rarity: 'common', maxLevel: 2, desc1: '滑铲时长提升到 0.95s，滑过画饼 +25 技巧分', desc2: '滑铲时长提升到 1.10s，滑过画饼 +50 技巧分' },
    { id: 'lucky_fountain', name: '奶瓶锦鲤', icon: '⛲', rarity: 'epic', maxLevel: 2, desc1: '每 26s 在前方干净车道生成一列 7 颗奶瓶', desc2: '每 18s 在前方干净车道生成一列 10 颗奶瓶' },
  ];

  const FUSION_DEFS = [
    { id: 'ev_galaxy_straw', name: '银河吸管', icon: '🌌', requires: ['spring_knees', 'magnet_soul'] },
    { id: 'ev_showstopper', name: '全场焦点', icon: '💥', requires: ['near_miss_fan', 'smash_party'] },
    { id: 'ev_endless_cut', name: '无限加更', icon: '♾️', requires: ['skill_battery', 'combo_clock'] },
  ];

  const FUSION_DESCS = {
    ev_galaxy_straw: '每次二段跳触发半径 22m 全高度奶瓶吸引（高差放宽到 9m），持续 2.5s 彩虹拖尾',
    ev_showstopper: '每次擦身立即 +12 额外能量，且擦身后 3s 内下一次撞飞小障碍必定满额双侧溅射',
    ev_endless_cut: '释放任意主动技立即开启统一 5s 连击锁定窗口（不锁能量、不返还能量）',
  };

  const SKILL_DEFS = [
    { id: 'shockwave', name: '显眼包冲击', icon: '🧨', cooldownSec: 12, baseEnergyMax: 100, summary: '前方 70m 清场冲击波，清掉障碍换奶瓶、连击与追捕解围' },
    { id: 'timewarp', name: '班主任慢放', icon: '⏱️', cooldownSec: 12, baseEnergyMax: 100, summary: '持续 5s 世界慢放至 0.48 倍速并附带 24m 强吸瓶' },
    { id: 'guardian', name: '奶霸护体', icon: '🛡️', cooldownSec: 12, baseEnergyMax: 100, summary: '奶霸护体护盾加持，硬撞开路' },
  ];

  const SKILL_IDS = ['shockwave', 'timewarp', 'guardian'];

  const DAILY_TASK_DEFS = [
    { id: 'run_distance', label: '单局跑过 1000 米', metric: 'run_distance', unit: '米', target: 1000, reward: 30, aggregation: 'max', directorOnly: false },
    { id: 'near_miss', label: '累计擦身而过 12 次', metric: 'near_miss', unit: '次', target: 12, reward: 30, aggregation: 'sum', directorOnly: false },
    { id: 'roof_land', label: '累计车顶落点 10 次', metric: 'roof_land', unit: '次', target: 10, reward: 40, aggregation: 'sum', directorOnly: false },
    { id: 'max_combo', label: '单局最高连击达到 30', metric: 'max_combo', unit: '连击', target: 30, reward: 40, aggregation: 'max', directorOnly: false },
    { id: 'parcel_smash', label: '累计撞碎快递纸箱 30 个', metric: 'parcel_smash', unit: '个', target: 30, reward: 40, aggregation: 'sum', directorOnly: true },
    { id: 'skill_use', label: '累计释放主动技能 4 次', metric: 'skill_use', unit: '次', target: 4, reward: 40, aggregation: 'sum', directorOnly: true },
    { id: 'quiz_correct', label: '累计查岗答对 8 题', metric: 'quiz_correct', unit: '题', target: 8, reward: 50, aggregation: 'sum', directorOnly: true },
    { id: 'draft_pick', label: '累计完成祝福三选一 4 次', metric: 'draft_pick', unit: '次', target: 4, reward: 40, aggregation: 'sum', directorOnly: true },
    { id: 'bing_slide', label: '累计滑铲穿过画饼 6 次', metric: 'bing_slide', unit: '次', target: 6, reward: 40, aggregation: 'sum', directorOnly: false },
    { id: 'elbow_smash', label: '累计肘飞障碍 25 个', metric: 'elbow_smash', unit: '个', target: 25, reward: 40, aggregation: 'sum', directorOnly: false },
  ];

  // ---------------------------------------------------------------------------
  // Hashing & deterministic PRNG (mulberry32 on uint32 cursors; never global RNG)
  // ---------------------------------------------------------------------------

  function fnv1a32(str) {
    const s = String(str);
    let h = 0x811c9dc5 >>> 0;
    for (let i = 0; i < s.length; i++) {
      let code = s.charCodeAt(i);
      if (code < 0x80) {
        h ^= code;
        h = Math.imul(h, 0x01000193) >>> 0;
      } else if (code < 0x800) {
        h ^= (code >>> 6) | 0xc0;
        h = Math.imul(h, 0x01000193) >>> 0;
        h ^= code & 0x3f | 0x80;
        h = Math.imul(h, 0x01000193) >>> 0;
      } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < s.length) {
        const low = s.charCodeAt(i + 1);
        if (low >= 0xdc00 && low <= 0xdfff) {
          const cp = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
          h ^= (cp >>> 18) | 0xf0;
          h = Math.imul(h, 0x01000193) >>> 0;
          h ^= ((cp >>> 12) & 0x3f) | 0x80;
          h = Math.imul(h, 0x01000193) >>> 0;
          h ^= ((cp >>> 6) & 0x3f) | 0x80;
          h = Math.imul(h, 0x01000193) >>> 0;
          h ^= (cp & 0x3f) | 0x80;
          h = Math.imul(h, 0x01000193) >>> 0;
          i++;
          continue;
        }
        h ^= code & 0xff;
        h = Math.imul(h, 0x01000193) >>> 0;
      } else {
        h ^= (code >>> 12) | 0xe0;
        h = Math.imul(h, 0x01000193) >>> 0;
        h ^= ((code >>> 6) & 0x3f) | 0x80;
        h = Math.imul(h, 0x01000193) >>> 0;
        h ^= (code & 0x3f) | 0x80;
        h = Math.imul(h, 0x01000193) >>> 0;
      }
    }
    return h >>> 0;
  }

  function fnv1aHex(str) {
    return (fnv1a32(str) >>> 0).toString(16).padStart(8, '0');
  }

  function hashSeed(seed, salt = '') {
    let h = fnv1a32(String(seed) + '\u0000' + String(salt)) >>> 0;
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b) >>> 0;
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35) >>> 0;
    h ^= h >>> 16;
    h = h >>> 0;
    return h === 0 ? 0x6d2b79f5 : h;
  }

  function mulberryStepState(rngState) {
    const s = ((rngState >>> 0) + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    return { value, rngState: s };
  }

  function createCursor(initialRng) {
    let state = initialRng >>> 0;
    return {
      next01() {
        const step = mulberryStepState(state);
        state = step.rngState;
        return step.value;
      },
      get() {
        return state >>> 0;
      },
    };
  }

  function fisherYatesInPlace(arr, cursor) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.min(i, Math.floor(cursor.next01() * (i + 1)));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function numLevel(levels, key) {
    const v = levels && Number(levels[key]);
    return Number.isFinite(v) && v > 0 ? v : 0;
  }

  // ---------------------------------------------------------------------------
  // 4.3 Schedule & static protection windows
  // ---------------------------------------------------------------------------

  function getBonusProtectedIntervals(minPos, maxPos) {
    const lo = Number(minPos) || 0;
    const hi = Number.isFinite(Number(maxPos)) ? Number(maxPos) : lo;
    const kMin = Math.max(1, Math.ceil((lo - 400) / 1000));
    const kMax = Math.floor((hi + 400) / 1000);
    const out = [];
    for (let k = kMin; k <= kMax; k++) {
      if (k === 3) continue; // b === 3000 skipped (overdrive transition zone protected separately)
      const b = k * 1000;
      if (b < 1000) continue;
      out.push([b - 40, b + 199]);
    }
    return out;
  }

  function overlapsStaticForbidden(start, end) {
    if (start < 3200 && 2820 < end) return true;
    const intervals = getBonusProtectedIntervals(start, end);
    for (let i = 0; i < intervals.length; i++) {
      const a = intervals[i][0];
      const b = intervals[i][1];
      if (start < b && a < end) return true;
    }
    return false;
  }

  function snapToAllowedWindow(startCandidate) {
    let S = Math.ceil(startCandidate / 10) * 10;
    let guard = 0;
    while (overlapsStaticForbidden(S, S + EVENT_SPAN) && guard++ < 300) {
      S += 10;
    }
    return S;
  }

  function pickEligibleEventId(rngState, startTrackPos, lastEventId) {
    const stage1 = (startTrackPos + EVENT_SPAN > 2800)
      ? EVENT_DEFS.filter((d) => !d.preOverdriveOnly)
      : EVENT_DEFS.slice();
    let pool = lastEventId ? stage1.filter((d) => d.id !== lastEventId) : stage1;
    if (pool.length === 0) pool = stage1;
    const step = mulberryStepState(rngState);
    const idx = Math.min(pool.length - 1, Math.floor(step.value * pool.length));
    return { id: pool[idx].id, rngState: step.rngState };
  }

  function initSchedule(seed) {
    const rng = hashSeed(seed, 'director-schedule');
    const nextStart = snapToAllowedWindow(450);
    const picked = pickEligibleEventId(rng, nextStart, null);
    return {
      rng: picked.rngState,
      nextStart,
      plannedEventId: picked.id,
      lastEventId: null,
      telegraphedForStart: null,
    };
  }

  function shouldTelegraph(schedule, distance) {
    if (!schedule || schedule.nextStart === null) return false;
    return schedule.telegraphedForStart !== schedule.nextStart && distance >= schedule.nextStart - 70;
  }

  function markTelegraphed(schedule) {
    return { ...schedule, telegraphedForStart: schedule.nextStart };
  }

  function isBlockedForActivation(ctx) {
    if (!ctx) return true;
    return ctx.state !== 'play' || ctx.sprint > 0 || Boolean(ctx.chaseActive) || ctx.suppressForDraft === true;
  }

  function canActivateAt(schedule, ctx) {
    if (!schedule || schedule.nextStart === null || !ctx) return false;
    return !isBlockedForActivation(ctx)
      && ctx.distance >= schedule.nextStart
      && !overlapsStaticForbidden(schedule.nextStart, schedule.nextStart + EVENT_SPAN);
  }

  function rescheduleAfterBlock(schedule, distance) {
    if (!schedule || schedule.nextStart === null) return { ...schedule };
    const raw = Math.max(schedule.nextStart, Math.ceil((distance + 60) / 10) * 10);
    const nextStart = snapToAllowedWindow(raw);
    if (nextStart === schedule.nextStart) return { ...schedule };
    const picked = pickEligibleEventId(schedule.rng, nextStart, schedule.lastEventId);
    return {
      ...schedule,
      rng: picked.rngState,
      nextStart,
      plannedEventId: picked.id,
      telegraphedForStart: null,
    };
  }

  function activateSchedule(schedule) {
    const plan = {
      eventId: schedule.plannedEventId,
      startTrackPos: schedule.nextStart,
      endTrackPos: schedule.nextStart + EVENT_SPAN,
      rng: schedule.rng,
    };
    const nextSchedule = {
      ...schedule,
      lastEventId: plan.eventId,
      telegraphedForStart: plan.startTrackPos,
      nextStart: null,
      plannedEventId: null,
    };
    return { plan, schedule: nextSchedule };
  }

  function completeEvent(activeSchedule, eventId, endTrackPos) {
    // Guard against double settlement: only complete an active schedule (nextStart === null).
    if (!activeSchedule || activeSchedule.nextStart !== null) {
      return { schedule: { ...activeSchedule } };
    }
    const cursor = createCursor(activeSchedule.rng);
    const gap = Math.round((180 + cursor.next01() * 110) / 10) * 10; // roundTo10(180..290)
    const rawNext = endTrackPos + gap;
    const nextStart = snapToAllowedWindow(rawNext);
    const picked = pickEligibleEventId(cursor.get(), nextStart, eventId);
    return {
      schedule: {
        ...activeSchedule,
        rng: picked.rngState,
        nextStart,
        plannedEventId: picked.id,
        lastEventId: eventId,
        telegraphedForStart: null,
      },
    };
  }

  // ---------------------------------------------------------------------------
  // 4.3 Event instances & stepEventInstance
  // ---------------------------------------------------------------------------

  function getDefaultEventModifiers() {
    return {
      gravityFactor: 1,
      jumpVyFactor: 1,
      coyoteMult: 1,
      neonSpeedFactor: 1,
      spawnGapMult: 1,
      magnetRange: 0,
      outerBonusLaneX: null,
    };
  }

  function createEventInstance(plan) {
    const def = EVENT_DEFS.find((d) => d.id === plan.eventId);
    const fadeSec = def ? def.fadeSec : 0.3;
    let firstOffset = 0;
    if (plan.eventId === 'parcel_storm') firstOffset = 12;
    else if (plan.eventId === 'low_gravity') firstOffset = 20;
    else if (plan.eventId === 'bubble_lane') firstOffset = 14;

    return {
      eventId: plan.eventId,
      startTrackPos: plan.startTrackPos,
      endTrackPos: plan.endTrackPos,
      rng: plan.rng >>> 0,
      nextWaveTrackPos: plan.startTrackPos + firstOffset,
      quizClock: 1.5,
      quizWindow: 0,
      quizKind: null,
      quizCount: 0,
      quizConsecutiveSuccess: 0,
      quizBag: [],
      polarity: 0,
      polarityTimer: 0,
      tideStarted: false,
      neonNextPacket: plan.startTrackPos + 50,
      neonPacketCount: 0,
      bodyDt: 0,
      bodyDone: false,
      fadeRemaining: 0,
      fadeDuration: fadeSec,
      visualDoneSent: false,
    };
  }

  function computeInstanceEventModifiers(inst) {
    const m = getDefaultEventModifiers();
    if (inst.eventId === 'low_gravity') {
      let blend = 0;
      if (!inst.bodyDone) {
        blend = Math.min(1, Math.max(0, inst.bodyDt) / 1.0);
      } else if (!inst.visualDoneSent) {
        blend = clamp(inst.fadeRemaining / inst.fadeDuration, 0, 1);
      }
      m.gravityFactor = 1 - 0.42 * blend;
      m.jumpVyFactor = 1 + 0.12 * blend;
      m.coyoteMult = 1 + 0.76 * blend;
    } else if (inst.eventId === 'magnet_tide') {
      if (!inst.bodyDone && (inst.polarity === 1 || inst.polarity === -1)) {
        m.magnetRange = 6;
        m.outerBonusLaneX = inst.polarity === 1 ? 2.4 : -2.4;
      }
    } else if (inst.eventId === 'neon_rush') {
      let blend = 0;
      if (!inst.bodyDone) {
        blend = Math.min(1, Math.max(0, inst.bodyDt) / 1.2);
      } else if (!inst.visualDoneSent) {
        blend = clamp(inst.fadeRemaining / inst.fadeDuration, 0, 1);
      }
      m.neonSpeedFactor = 1 + 0.12 * blend;
      m.spawnGapMult = inst.bodyDone ? 1 : 1.2;
    }
    return m;
  }

  function stepEventInstance(instance, input) {
    const next = {
      ...instance,
      quizBag: Array.isArray(instance.quizBag) ? instance.quizBag.slice() : [],
    };
    const actions = [];
    const playing = Boolean(input && input.playing);

    if (playing) {
      const cursor = createCursor(instance.rng);
      const dtRaw = Number(input.dt);
      const dt = Number.isFinite(dtRaw) && dtRaw > 0 ? dtRaw : 0;
      const distanceRaw = Number(input.distance);
      const distance = Number.isFinite(distanceRaw) ? distanceRaw : 0;
      const openLaneIndex = input.openLaneIndex;
      const endTrackPos = next.endTrackPos;

      if (!next.bodyDone) {
        next.bodyDt += dt;
        const limit = Math.min(distance + 140, endTrackPos);

        // 1) Lattice-driven body waves (cursor recurrence depends only on cursor & rng)
        if (next.eventId === 'parcel_storm') {
          while (next.nextWaveTrackPos < limit) {
            const wavePos = next.nextWaveTrackPos;
            const perm = fisherYatesInPlace([0, 1, 2], cursor);
            const stepLen = 9 + cursor.next01() * 5;
            if (wavePos >= distance + 8) {
              actions.push({
                type: 'spawnParcelWave',
                trackPos: wavePos,
                parcelLanes: [perm[0], perm[1]],
                ironCandidateLanes: [perm[2]],
              });
            }
            next.nextWaveTrackPos = wavePos + stepLen;
          }
        } else if (next.eventId === 'low_gravity') {
          while (next.nextWaveTrackPos < limit) {
            const wavePos = next.nextWaveTrackPos;
            if (wavePos >= distance + 8) {
              for (let laneIndex = 0; laneIndex < 3; laneIndex++) {
                actions.push({ type: 'spawnHighArc', trackPos: wavePos, laneIndex, yBase: 0.8 });
              }
            }
            next.nextWaveTrackPos = wavePos + 16;
          }
        } else if (next.eventId === 'bubble_lane') {
          const candidates = [0, 1, 2].filter((i) => i !== openLaneIndex);
          const pool = candidates.length > 0 ? candidates : [0, 1, 2];
          while (next.nextWaveTrackPos < limit) {
            const wavePos = next.nextWaveTrackPos;
            const laneIndex = pool[Math.min(pool.length - 1, Math.floor(cursor.next01() * pool.length))];
            const stepLen = 14 + cursor.next01() * 6;
            if (wavePos >= distance + 8) {
              actions.push({ type: 'placeBubblePad', trackPos: wavePos, laneIndex });
            }
            next.nextWaveTrackPos = wavePos + stepLen;
          }
        }

        // 2) neon_rush red packets on absolute mileage ticks
        if (next.eventId === 'neon_rush') {
          while (next.neonPacketCount < 6 && distance >= next.neonNextPacket) {
            actions.push({ type: 'grantBottles', amount: 5 });
            actions.push({ type: 'grantEnergy', amount: 8 });
            next.neonNextPacket += 50;
            next.neonPacketCount += 1;
          }
        }

        // 3) Body completion or time-driven body mechanics
        if (distance >= endTrackPos) {
          next.bodyDone = true;
          next.fadeRemaining = next.fadeDuration;
          if (next.eventId === 'teacher_quiz') {
            next.quizWindow = 0;
            next.quizKind = null;
          }
          actions.push({ type: 'bodyCompleted', eventId: next.eventId, startTrackPos: next.startTrackPos });
        } else if (next.eventId === 'magnet_tide') {
          const emitTidePair = () => {
            const p = next.polarity;
            const outerLaneX = p === 1 ? 2.4 : -2.4;
            const toLaneIndex = p === 1 ? 2 : 0;
            actions.push({ type: 'polarityChanged', polarity: p, outerLaneX });
            actions.push({
              type: 'spawnTideRibbon',
              trackPos: distance + 36,
              fromLaneIndex: 1,
              toLaneIndex,
              count: 8,
              spanMeters: 24,
            });
          };
          if (!next.tideStarted) {
            next.tideStarted = true;
            next.polarity = 1;
            next.polarityTimer = 0;
            emitTidePair();
          }
          next.polarityTimer += dt;
          while (next.polarityTimer >= 2.6 - EPS) {
            next.polarityTimer -= 2.6;
            if (next.polarityTimer < 0) next.polarityTimer = 0;
            next.polarity = next.polarity === 1 ? -1 : 1;
            emitTidePair();
          }
        } else if (next.eventId === 'teacher_quiz') {
          if (next.quizWindow > EPS) {
            const kind = next.quizKind;
            const pa = input.playerActions || {};
            const matched = (kind === 'jump' && pa.jumped === true)
              || (kind === 'slide' && pa.slid === true)
              || (kind === 'lane' && pa.laneMoved === true);
            if (matched) {
              next.quizWindow = 0;
              next.quizKind = null;
              next.quizClock = 1.8;
              next.quizConsecutiveSuccess = (next.quizConsecutiveSuccess || 0) + 1;
              actions.push({ type: 'quizResult', correct: true, kind });
              actions.push({ type: 'grantEnergy', amount: 12 });
              actions.push({ type: 'grantBottles', amount: 2 });
              actions.push({ type: 'grantCombo', amount: 2 });
              if (next.quizConsecutiveSuccess % 3 === 0) {
                actions.push({ type: 'spawnBonusBottles', count: 8, trackPos: distance + 36 });
              }
            } else {
              next.quizWindow -= dt;
              if (next.quizWindow <= EPS) {
                next.quizWindow = 0;
                next.quizKind = null;
                next.quizClock = 1.8;
                next.quizConsecutiveSuccess = 0;
                actions.push({ type: 'quizResult', correct: false, kind });
              }
            }
          } else if (next.quizCount < 5) {
            next.quizClock -= dt;
            if (next.quizClock <= EPS) {
              if (next.quizBag.length === 0) {
                next.quizBag = fisherYatesInPlace(['jump', 'slide', 'lane'], cursor);
              }
              const kind = next.quizBag.shift();
              next.quizKind = kind;
              next.quizWindow = 2.4;
              next.quizCount += 1;
              next.quizClock = 0;
              actions.push({ type: 'quizPrompt', kind });
            }
          }
        }
      } else {
        // Fade phase (already bodyDone at start of this playing step)
        if (!next.visualDoneSent) {
          next.fadeRemaining -= dt;
          if (next.fadeRemaining <= EPS) {
            next.fadeRemaining = 0;
            next.visualDoneSent = true;
            actions.push({ type: 'visualDone', eventId: next.eventId });
          }
        }
      }

      next.rng = cursor.get();
    }

    return {
      instance: next,
      modifiers: computeInstanceEventModifiers(next),
      actions,
    };
  }

  // ---------------------------------------------------------------------------
  // 4.2 Skills & energy
  // ---------------------------------------------------------------------------

  function initSkillState(skillId = 'shockwave') {
    const valid = SKILL_IDS.includes(skillId) ? skillId : 'shockwave';
    return { skillId: valid, energy: 0, cooldown: 0, activeTimer: 0 };
  }

  function energyMaxFor(levels = {}) {
    const lv = numLevel(levels, 'skill_battery');
    return lv >= 2 ? 70 : lv >= 1 ? 85 : 100;
  }

  function stepSkillState(skillState, dt, levels = {}) {
    const stepDt = Number.isFinite(Number(dt)) && Number(dt) > 0 ? Number(dt) : 0;
    const emax = energyMaxFor(levels);
    return {
      ...skillState,
      cooldown: Math.max(0, (skillState.cooldown || 0) - stepDt),
      activeTimer: Math.max(0, (skillState.activeTimer || 0) - stepDt),
      energy: clamp((skillState.energy || 0) + 1.2 * stepDt, 0, emax),
    };
  }

  function addSkillEnergy(skillState, amount, levels = {}) {
    const emax = energyMaxFor(levels);
    const delta = Number.isFinite(Number(amount)) ? Number(amount) : 0;
    return {
      ...skillState,
      energy: clamp((skillState.energy || 0) + delta, 0, emax),
    };
  }

  function canUseSkill(skillState, levels = {}, ctx = {}) {
    const emax = energyMaxFor(levels);
    const s = skillState || { cooldown: 0, energy: 0 };
    if (!ctx || ctx.state !== 'play') return { ok: false, reason: 'not_play' };
    if ((Number(ctx.sprint) || 0) > 0) return { ok: false, reason: 'sprint' };
    if ((Number(ctx.jetDescent) || 0) > 0) return { ok: false, reason: 'jet_descent' };
    if (ctx.modalOpen) return { ok: false, reason: 'modal_open' };
    if ((s.cooldown || 0) > 0) return { ok: false, reason: 'cooldown' };
    if ((s.energy || 0) < emax) return { ok: false, reason: 'energy' };
    return { ok: true, reason: null };
  }

  function activateSkill(skillState, levels = {}) {
    const emax = energyMaxFor(levels);
    if (!skillState || !(skillState.energy >= emax && skillState.cooldown <= 0)) {
      return { ok: false };
    }
    const refund = numLevel(levels, 'skill_battery') >= 2 ? 20 : 0;
    return {
      ok: true,
      skillState: {
        ...skillState,
        energy: refund,
        cooldown: 12,
        activeTimer: skillState.skillId === 'timewarp' ? 5 : 0,
      },
      effect: { kind: skillState.skillId },
    };
  }

  function getSkillWorldScale(skillState) {
    return skillState && skillState.skillId === 'timewarp' && skillState.activeTimer > 0 ? 0.48 : 1;
  }

  // ---------------------------------------------------------------------------
  // 4.4 Blessings, drafts, fusions, modifiers
  // ---------------------------------------------------------------------------

  function initDraftState(seed) {
    return {
      rng: hashSeed(seed, 'director-draft'),
      levels: {},
      fusions: [],
      missedEpicDrafts: 0,
      draftsTaken: 0,
      lastOptions: null,
    };
  }

  function getActiveFusions(levels) {
    const lv = levels || {};
    return FUSION_DEFS
      .filter((f) => f.requires.every((id) => numLevel(lv, id) >= 1))
      .map((f) => f.id);
  }

  function wouldSynergizeAtLv1(blessingId, levels, fusions) {
    if (numLevel(levels, blessingId) !== 0) return false;
    for (const f of FUSION_DEFS) {
      if (fusions.includes(f.id)) continue;
      if (!f.requires.includes(blessingId)) continue;
      const othersReady = f.requires.every((req) => req === blessingId || numLevel(levels, req) >= 1);
      if (othersReady) return true;
    }
    return false;
  }

  function makeBlessingCard(def, levels, fusions) {
    const lv = numLevel(levels, def.id);
    return {
      kind: 'blessing',
      id: def.id,
      name: def.name,
      icon: def.icon,
      rarity: def.rarity,
      currentLevel: lv,
      nextLevel: Math.min(def.maxLevel, lv + 1),
      desc: lv === 0 ? def.desc1 : def.desc2,
      canFuse: wouldSynergizeAtLv1(def.id, levels, fusions),
    };
  }

  function makeFusionCard(def) {
    return {
      kind: 'fusion',
      id: def.id,
      name: def.name,
      icon: def.icon,
      rarity: 'fusion',
      currentLevel: 0,
      nextLevel: 1,
      desc: FUSION_DESCS[def.id] || '',
      canFuse: false,
    };
  }

  function openDraft(draftState) {
    const state = draftState || initDraftState(0);
    const levels = state.levels || {};
    const fusions = state.fusions || [];
    const cursor = createCursor(state.rng >>> 0);

    let pool = BLESSING_DEFS.filter((d) => numLevel(levels, d.id) < d.maxLevel);

    // Slot 0 special fusion card if an unactivated fusion's prerequisites are met
    let slot0 = null;
    for (const f of FUSION_DEFS) {
      const ready = f.requires.every((id) => numLevel(levels, id) >= 1);
      if (ready && !fusions.includes(f.id)) {
        slot0 = makeFusionCard(f);
        break;
      }
    }
    const slotsNeeded = slot0 ? 2 : 3;
    const drawn = [];
    const rarityWeights = { common: 62, rare: 30, epic: 8 };

    const pickWeightedCard = (candidates) => {
      if (candidates.length === 0) return null;
      const weights = candidates.map((c) => (wouldSynergizeAtLv1(c.id, levels, fusions) ? 1.6 : 1));
      const totalW = weights.reduce((a, b) => a + b, 0);
      let roll = cursor.next01() * totalW;
      for (let i = 0; i < candidates.length; i++) {
        roll -= weights[i];
        if (roll <= 0) return candidates[i];
      }
      return candidates[candidates.length - 1];
    };

    for (let slot = 0; slot < slotsNeeded; slot++) {
      if (pool.length === 0) break;
      const presentRarities = ['common', 'rare', 'epic'].filter((r) => pool.some((c) => c.rarity === r));
      const totalRw = presentRarities.reduce((sum, r) => sum + rarityWeights[r], 0);
      let rRoll = cursor.next01() * totalRw;
      let chosenRarity = presentRarities[presentRarities.length - 1];
      for (const r of presentRarities) {
        rRoll -= rarityWeights[r];
        if (rRoll <= 0) {
          chosenRarity = r;
          break;
        }
      }
      const rarityPool = pool.filter((c) => c.rarity === chosenRarity);
      const chosen = pickWeightedCard(rarityPool.length > 0 ? rarityPool : pool);
      if (chosen) {
        drawn.push(makeBlessingCard(chosen, levels, fusions));
        pool = pool.filter((c) => c.id !== chosen.id);
      }
    }

    // 4th-draft epic pity: force last non-fusion slot to an epic if available
    const missed = Number.isFinite(Number(state.missedEpicDrafts)) ? Number(state.missedEpicDrafts) : 0;
    if (missed >= 3 && drawn.length > 0 && !drawn.some((o) => o.rarity === 'epic')) {
      const epics = pool.filter((c) => c.rarity === 'epic');
      if (epics.length > 0) {
        const epicIdx = Math.min(epics.length - 1, Math.floor(cursor.next01() * epics.length));
        drawn[drawn.length - 1] = makeBlessingCard(epics[epicIdx], levels, fusions);
      }
    }

    const options = slot0 ? [slot0, ...drawn] : drawn;
    const hasEpic = options.some((o) => o.rarity === 'epic');
    const openedState = {
      ...state,
      rng: cursor.get(),
      levels: { ...levels },
      fusions: fusions.slice(),
      missedEpicDrafts: hasEpic ? 0 : (state.missedEpicDrafts || 0) + 1,
      lastOptions: options.map((o) => ({ ...o })),
    };
    return { options, openedState };
  }

  function applyDraftChoice(openedState, selectedIndex) {
    const opts = openedState && openedState.lastOptions;
    if (!Array.isArray(opts) || !Number.isInteger(selectedIndex) || selectedIndex < 0 || selectedIndex >= opts.length) {
      throw new RangeError(`Invalid draft selection index: ${String(selectedIndex)}`);
    }
    const card = opts[selectedIndex];
    if (!card || typeof card.id !== 'string') {
      throw new RangeError('Invalid draft option entry');
    }
    const levels = { ...((openedState && openedState.levels) || {}) };
    const fusions = ((openedState && openedState.fusions) || []).slice();

    if (card.kind === 'fusion') {
      if (!fusions.includes(card.id)) fusions.push(card.id);
    } else {
      const def = BLESSING_DEFS.find((d) => d.id === card.id);
      if (!def) throw new RangeError(`Unknown blessing id: ${card.id}`);
      levels[card.id] = Math.min(def.maxLevel, numLevel(levels, card.id) + 1);
    }

    return {
      ...openedState,
      levels,
      fusions,
      draftsTaken: (openedState.draftsTaken || 0) + 1,
      lastOptions: null,
    };
  }

  function computeBlessingModifiers(levels = {}, fusions = [], extra = {}) {
    void extra; // reserved extension bag; modifiers strictly derive from levels & fusions per 13.1
    const spring = numLevel(levels, 'spring_knees');
    const greedy = numLevel(levels, 'greedy_mouth');
    const near = numLevel(levels, 'near_miss_fan');
    const roof = numLevel(levels, 'roof_king');
    const magSoul = numLevel(levels, 'magnet_soul');
    const ward = numLevel(levels, 'ward_charge');
    const combo = numLevel(levels, 'combo_clock');
    const smash = numLevel(levels, 'smash_party');
    const batt = numLevel(levels, 'skill_battery');
    const slow = numLevel(levels, 'slow_coach');
    const slide = numLevel(levels, 'slide_pro');
    const lucky = numLevel(levels, 'lucky_fountain');
    const activeFusions = Array.isArray(fusions) ? fusions : [];

    return {
      maxAirJumps: spring >= 1 ? 1 : 0,
      doubleJumpRise: spring >= 2 ? 1.35 : 1.05,
      doubleJumpPulseRange: spring >= 2 ? 12 : 0,
      greedyLevel: greedy,
      nearMissScoreMult: near >= 2 ? 2 : near >= 1 ? 1.5 : 1,
      nearMissExtraEnergy: near >= 2 ? 8 : near >= 1 ? 4 : 0,
      roofScoreMult: roof >= 2 ? 2 : roof >= 1 ? 1.5 : 1,
      roofExtraEnergy: roof >= 2 ? 12 : roof >= 1 ? 6 : 0,
      roofComboWindowBonus: roof >= 2 ? 0.4 : 0,
      magnetRange: magSoul >= 2 ? 12 : magSoul >= 1 ? 7 : 0,
      smashScoreMult: smash >= 1 ? 2 : 1,
      smashEveryN: smash >= 2 ? 1 : smash >= 1 ? 2 : Infinity,
      smashMaxPerSide: smash >= 2 ? 2 : smash >= 1 ? 1 : 0,
      smashRange: smash >= 2 ? 10 : smash >= 1 ? 8 : 0,
      skillRefund: batt >= 2 ? 20 : 0,
      chaseDurationReduction: slow >= 2 ? 1.6 : slow >= 1 ? 0.8 : 0,
      stumbleDurationMult: slow >= 2 ? 0.75 : slow >= 1 ? 0.85 : 1,
      comboWindow: 2.6 + 0.7 * combo + (roof >= 2 ? 0.4 : 0),
      slideDuration: slide >= 2 ? 1.1 : slide >= 1 ? 0.95 : 0.75,
      bingSlideBonus: slide >= 2 ? 50 : slide >= 1 ? 25 : 0,
      wardMax: ward >= 2 ? 2 : ward >= 1 ? 1 : 0,
      wardInterval: ward >= 2 ? 550 : 750,
      galaxyPulseRange: activeFusions.includes('ev_galaxy_straw') ? 22 : 0,
      showstopperBonusEnergy: activeFusions.includes('ev_showstopper') ? 12 : 0,
      comboLockDuration: activeFusions.includes('ev_endless_cut') ? 5 : 0,
      luckyInterval: lucky >= 2 ? 18 : lucky >= 1 ? 26 : 0,
      luckyCount: lucky >= 2 ? 10 : lucky >= 1 ? 7 : 0,
    };
  }

  // ---------------------------------------------------------------------------
  // 4.6 Daily director tasks
  // ---------------------------------------------------------------------------

  function localDateKey(date = new Date()) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function materializeDailyTask(def, savedTask) {
    const s = savedTask || {};
    const rawProgress = Number(s.progress);
    const progress = Number.isFinite(rawProgress) ? clamp(rawProgress, 0, def.target) : 0;
    const completed = typeof s.completed === 'boolean' ? s.completed : progress >= def.target;
    const rewarded = typeof s.rewarded === 'boolean' ? s.rewarded : completed;
    return {
      id: def.id,
      label: def.label,
      metric: def.metric,
      unit: def.unit,
      target: def.target,
      reward: def.reward,
      aggregation: def.aggregation,
      directorOnly: def.directorOnly,
      progress,
      completed,
      rewarded,
    };
  }

  function ensureDailyState(savedStateOrNull, dateKey = localDateKey()) {
    if (
      savedStateOrNull
      && savedStateOrNull.date === dateKey
      && Array.isArray(savedStateOrNull.tasks)
      && savedStateOrNull.tasks.length === 3
    ) {
      const savedTasks = savedStateOrNull.tasks;
      const ids = new Set();
      let valid = true;
      for (const st of savedTasks) {
        if (!st || typeof st !== 'object' || typeof st.id !== 'string') {
          valid = false;
          break;
        }
        const def = DAILY_TASK_DEFS.find((d) => d.id === st.id);
        if (!def || ids.has(def.id)) {
          valid = false;
          break;
        }
        ids.add(def.id);
      }
      if (valid) {
        return {
          date: dateKey,
          tasks: savedTasks.map((st) => materializeDailyTask(DAILY_TASK_DEFS.find((d) => d.id === st.id), st)),
        };
      }
    }

    // Deterministic fresh draw for this dateKey: Fisher-Yates over 10 defs, max 1 directorOnly.
    const cursor = createCursor(hashSeed(dateKey, 'daily-tasks'));
    const pool = DAILY_TASK_DEFS.slice();
    fisherYatesInPlace(pool, cursor);
    const chosen = [];
    for (const def of pool) {
      if (chosen.length >= 3) break;
      if (def.directorOnly && chosen.some((c) => c.directorOnly)) continue;
      chosen.push(def);
    }
    return {
      date: dateKey,
      tasks: chosen.map((def) => materializeDailyTask(def, null)),
    };
  }

  function recordDailyMetric(dailyState, metric, value, mode) {
    const tasks = Array.isArray(dailyState && dailyState.tasks) ? dailyState.tasks : [];
    const nextTasks = tasks.map((t) => ({ ...t }));
    const newlyCompleted = [];
    const numericValue = Number(value);

    if (Number.isFinite(numericValue)) {
      for (const t of nextTasks) {
        if (t.metric !== metric && t.id !== metric) continue;
        if (t.directorOnly && mode !== 'director') continue;
        if (t.completed) continue;
        const target = Number(t.target) || 0;
        const prev = Number.isFinite(Number(t.progress)) ? Number(t.progress) : 0;
        const raw = t.aggregation === 'max' ? Math.max(prev, numericValue) : prev + numericValue;
        t.progress = clamp(raw, 0, target);
        if (t.progress >= target) {
          t.completed = true;
          t.rewarded = true;
          newlyCompleted.push({ id: t.id, reward: t.reward });
        }
      }
    }

    return {
      state: { ...dailyState, tasks: nextTasks },
      newlyCompleted,
    };
  }

  const api = {
    EVENT_SPAN,
    OVERDRIVE_START,
    EVENT_DEFS,
    EVENT_BITS,
    BLESSING_DEFS,
    FUSION_DEFS,
    SKILL_DEFS,
    DAILY_TASK_DEFS,
    fnv1aHex,
    hashSeed,
    initSchedule,
    getBonusProtectedIntervals,
    overlapsStaticForbidden,
    snapToAllowedWindow,
    shouldTelegraph,
    markTelegraphed,
    isBlockedForActivation,
    canActivateAt,
    rescheduleAfterBlock,
    activateSchedule,
    completeEvent,
    createEventInstance,
    stepEventInstance,
    getDefaultEventModifiers,
    initSkillState,
    energyMaxFor,
    stepSkillState,
    addSkillEnergy,
    canUseSkill,
    activateSkill,
    getSkillWorldScale,
    initDraftState,
    openDraft,
    applyDraftChoice,
    getActiveFusions,
    computeBlessingModifiers,
    localDateKey,
    ensureDailyState,
    recordDailyMetric,
  };

  if (typeof window !== 'undefined') window.DirectorCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
