import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const srcText = readFileSync(new URL('../director-core.js', import.meta.url), 'utf8');
const Core = require('../director-core.js');

const EPS = 1e-9;
const near = (a, b, msg) => assert.ok(Math.abs(a - b) <= 1e-9, msg || `expected ${a} ≈ ${b}`);
const clone = (v) => structuredClone(v);

const BLESSING_IDS = [
  'spring_knees', 'greedy_mouth', 'near_miss_fan', 'roof_king',
  'magnet_soul', 'ward_charge', 'combo_clock', 'smash_party',
  'skill_battery', 'slow_coach', 'slide_pro', 'lucky_fountain',
];
const EVENT_IDS = ['parcel_storm', 'low_gravity', 'teacher_quiz', 'magnet_tide', 'neon_rush', 'bubble_lane'];
const FUSION_IDS = ['ev_galaxy_straw', 'ev_showstopper', 'ev_endless_cut'];

function makePlan(eventId, startTrackPos = 500, rngSeed = 12345) {
  return {
    eventId,
    startTrackPos,
    endTrackPos: startTrackPos + 360,
    rng: Core.hashSeed(rngSeed, eventId),
  };
}

function stepOnce(inst, overrides = {}) {
  return Core.stepEventInstance(inst, {
    distance: inst.startTrackPos,
    dt: 1 / 60,
    playing: true,
    openLaneIndex: 1,
    ...overrides,
  });
}

test('IIFE wrapper, zero DOM/random dependency, and exact 13.1 export surface', () => {
  assert.match(srcText.trimStart(), /^\(\(\)\s*=>\s*\{\s*['"]use strict['"]\s*;/);
  assert.ok(srcText.includes("if (typeof window !== 'undefined') window.DirectorCore = api;"));
  assert.ok(srcText.includes("if (typeof module !== 'undefined' && module.exports) module.exports = api;"));
  assert.ok(srcText.trimEnd().endsWith('})();'));
  assert.ok(!srcText.includes('Math.random'), 'must never call Math.random');
  assert.equal(typeof globalThis.window, 'undefined', 'Node require must not create window');

  const expectedKeys = [
    'EVENT_SPAN', 'OVERDRIVE_START', 'EVENT_DEFS', 'EVENT_BITS',
    'BLESSING_DEFS', 'FUSION_DEFS', 'SKILL_DEFS', 'DAILY_TASK_DEFS',
    'fnv1aHex', 'hashSeed', 'initSchedule', 'getBonusProtectedIntervals',
    'overlapsStaticForbidden', 'snapToAllowedWindow', 'shouldTelegraph', 'markTelegraphed',
    'isBlockedForActivation', 'canActivateAt', 'rescheduleAfterBlock', 'activateSchedule',
    'completeEvent', 'createEventInstance', 'stepEventInstance', 'getDefaultEventModifiers',
    'initSkillState', 'energyMaxFor', 'stepSkillState', 'addSkillEnergy',
    'canUseSkill', 'activateSkill', 'getSkillWorldScale', 'initDraftState',
    'openDraft', 'applyDraftChoice', 'getActiveFusions', 'computeBlessingModifiers',
    'localDateKey', 'ensureDailyState', 'recordDailyMetric',
  ];
  assert.equal(expectedKeys.length, 39);
  assert.deepEqual(Object.keys(Core).slice().sort(), expectedKeys.slice().sort());
});

test('constant definitions match spec 13.1 and 4.3/4.4/4.6 tables', () => {
  assert.equal(Core.EVENT_SPAN, 360);
  assert.equal(Core.OVERDRIVE_START, 3000);
  assert.deepEqual(Core.EVENT_BITS, {
    parcel_storm: 1, low_gravity: 2, teacher_quiz: 4, magnet_tide: 8, neon_rush: 16, bubble_lane: 32,
  });

  assert.equal(Core.EVENT_DEFS.length, 6);
  assert.deepEqual(Core.EVENT_DEFS.map((d) => d.id), EVENT_IDS);
  for (const d of Core.EVENT_DEFS) {
    assert.equal(d.spanMeters, 360);
    assert.equal(typeof d.name, 'string');
    assert.equal(typeof d.icon, 'string');
    assert.equal(typeof d.color, 'string');
    assert.equal(typeof d.summary, 'string');
    assert.equal(typeof d.voiceKey, 'string');
    assert.equal(typeof d.voiceText, 'string');
    assert.equal(d.fadeSec, d.id === 'low_gravity' ? 0.9 : d.id === 'neon_rush' ? 1.5 : 0.3);
    assert.equal(d.preOverdriveOnly, d.id === 'low_gravity' || d.id === 'neon_rush');
  }

  assert.equal(Core.BLESSING_DEFS.length, 12);
  assert.deepEqual(Core.BLESSING_DEFS.map((d) => d.id).slice().sort(), BLESSING_IDS.slice().sort());
  for (const d of Core.BLESSING_DEFS) {
    assert.equal(d.maxLevel, 2);
    assert.ok(['common', 'rare', 'epic'].includes(d.rarity));
    assert.equal(typeof d.name, 'string');
    assert.equal(typeof d.icon, 'string');
    assert.equal(typeof d.desc1, 'string');
    assert.equal(typeof d.desc2, 'string');
  }

  assert.deepEqual(Core.FUSION_DEFS.map((d) => d.id), FUSION_IDS);
  for (const f of Core.FUSION_DEFS) {
    assert.ok(Array.isArray(f.requires) && f.requires.length === 2);
    assert.equal(typeof f.name, 'string');
    assert.equal(typeof f.icon, 'string');
  }
  assert.deepEqual(Core.FUSION_DEFS.map((f) => f.requires), [
    ['spring_knees', 'magnet_soul'],
    ['near_miss_fan', 'smash_party'],
    ['skill_battery', 'combo_clock'],
  ]);

  assert.equal(Core.SKILL_DEFS.length, 3);
  assert.deepEqual(Core.SKILL_DEFS.map((s) => s.id), ['shockwave', 'timewarp', 'guardian']);
  for (const s of Core.SKILL_DEFS) {
    assert.equal(s.cooldownSec, 12);
    assert.equal(s.baseEnergyMax, 100);
  }

  assert.equal(Core.DAILY_TASK_DEFS.length, 10);
  const expectedDaily = [
    ['run_distance', 1000, 'max', 30, false],
    ['near_miss', 12, 'sum', 30, false],
    ['roof_land', 10, 'sum', 40, false],
    ['max_combo', 30, 'max', 40, false],
    ['parcel_smash', 30, 'sum', 40, true],
    ['skill_use', 4, 'sum', 40, true],
    ['quiz_correct', 8, 'sum', 50, true],
    ['draft_pick', 4, 'sum', 40, true],
    ['bing_slide', 6, 'sum', 40, false],
    ['elbow_smash', 25, 'sum', 40, false],
  ];
  for (let i = 0; i < 10; i++) {
    const d = Core.DAILY_TASK_DEFS[i];
    const [metric, target, aggregation, reward, directorOnly] = expectedDaily[i];
    assert.equal(d.metric, metric);
    assert.equal(d.target, target);
    assert.equal(d.aggregation, aggregation);
    assert.equal(d.reward, reward);
    assert.equal(d.directorOnly, directorOnly);
    assert.equal(typeof d.label, 'string');
    assert.equal(typeof d.unit, 'string');
  }
});

test('fnv1aHex and hashSeed deterministic uint32 hashing', () => {
  assert.equal(Core.fnv1aHex(''), '811c9dc5');
  assert.equal(Core.fnv1aHex('a'), 'e40c292c');
  assert.equal(Core.fnv1aHex('foobar'), 'bf9cf968');
  for (const s of ['abc', '2026-12-26', '奶娃快跑', 'seed:42']) {
    assert.match(Core.fnv1aHex(s), /^[0-9a-f]{8}$/);
    assert.equal(Core.fnv1aHex(s), Core.fnv1aHex(s));
  }
  for (const seed of [0, 1, -5, 4294967296, 'abc', '导演', '']) {
    for (const salt of [undefined, '', 'daily', 'draft']) {
      const h = salt === undefined ? Core.hashSeed(seed) : Core.hashSeed(seed, salt);
      assert.ok(Number.isInteger(h) && h > 0 && h <= 0xffffffff, `non-zero uint32 for ${seed}/${salt}: ${h}`);
      assert.equal(h, salt === undefined ? Core.hashSeed(seed) : Core.hashSeed(seed, salt));
    }
  }
  assert.notEqual(Core.hashSeed('a', 'x'), Core.hashSeed('a', 'y'));
});

test('schedule determinism over 50 cycles, non-overlap, preOverdriveOnly, and lastEventId rules', () => {
  const run50 = (seed) => {
    let s = Core.initSchedule(seed);
    assert.equal(s.lastEventId, null);
    assert.equal(s.telegraphedForStart, null);
    assert.equal(s.nextStart, Core.snapToAllowedWindow(450));
    assert.equal(s.nextStart % 10, 0);
    const plans = [];
    for (let i = 0; i < 50; i++) {
      const act = Core.activateSchedule(s);
      assert.notEqual(act.schedule, s);
      assert.equal(act.plan.startTrackPos, s.nextStart);
      assert.equal(act.plan.eventId, s.plannedEventId);
      assert.equal(act.plan.rng, s.rng);
      assert.equal(act.plan.endTrackPos - act.plan.startTrackPos, 360);
      assert.equal(act.schedule.nextStart, null);
      assert.equal(act.schedule.plannedEventId, null);
      plans.push(act.plan);
      const done = Core.completeEvent(act.schedule, act.plan.eventId, act.plan.endTrackPos);
      s = done.schedule;
      assert.notEqual(s.nextStart, null);
      assert.ok(s.plannedEventId);
      assert.equal(s.lastEventId, act.plan.eventId);
      assert.equal(s.telegraphedForStart, null);
    }
    return { plans, finalSchedule: s };
  };

  const a1 = run50('director-seed-1');
  const a2 = run50('director-seed-1');
  assert.deepEqual(a1, a2, '50-cycle schedule must be bit-identical for same seed');
  const b1 = run50('director-seed-2');
  assert.notDeepEqual(a1.plans, b1.plans, 'different seeds must produce different sequences');

  for (const seed of ['s1', 's2', 's3', 's4', 's5', 100, 200, 300]) {
    let s = Core.initSchedule(seed);
    let prevEventId = null;
    for (let i = 0; i < 50; i++) {
      const { plan, schedule: active } = Core.activateSchedule(s);
      assert.equal(plan.startTrackPos % 10, 0);
      assert.equal(Core.overlapsStaticForbidden(plan.startTrackPos, plan.endTrackPos), false,
        `window [${plan.startTrackPos}, ${plan.endTrackPos}) overlaps static forbidden`);

      // Direct interval cross-check with getBonusProtectedIntervals + [2820,3200)
      const intervals = Core.getBonusProtectedIntervals(plan.startTrackPos, plan.endTrackPos);
      for (const [a, b] of intervals) {
        assert.ok(!(plan.startTrackPos < b && a < plan.endTrackPos), `overlaps bonus [${a},${b})`);
      }
      assert.ok(!(plan.startTrackPos < 3200 && 2820 < plan.endTrackPos), 'overlaps [2820,3200)');

      if (plan.eventId === 'low_gravity' || plan.eventId === 'neon_rush') {
        assert.ok(plan.endTrackPos <= 2800, `${plan.eventId} endTrackPos ${plan.endTrackPos} must be <= 2800`);
      }
      if (i > 0) {
        assert.notEqual(plan.eventId, prevEventId, 'adjacent events must differ');
      }
      prevEventId = plan.eventId;
      assert.equal(Core.shouldTelegraph(active, plan.endTrackPos), false, 'no telegraph while active');

      s = Core.completeEvent(active, plan.eventId, plan.endTrackPos).schedule;
      assert.ok(s.nextStart >= plan.endTrackPos + 180, 'nextStart gap must be >= 180m after endTrackPos');
    }
  }
});

test('static protection intervals, half-open overlap, snapToAllowedWindow, and telegraph guards', () => {
  assert.equal(Core.snapToAllowedWindow(450), 450);
  const snapped = Core.snapToAllowedWindow(1000);
  assert.ok(snapped >= 1200, `snapToAllowedWindow(1000) = ${snapped} must be >= 1200`);
  assert.equal(snapped, 1200);
  assert.equal(snapped % 10, 0);
  assert.equal(Core.overlapsStaticForbidden(snapped, snapped + Core.EVENT_SPAN), false);

  for (const candidate of [-500, 0, 430, 960, 999, 1000, 1010, 1150, 1190, 1199, 2820, 2960, 3100, 4500]) {
    const s = Core.snapToAllowedWindow(candidate);
    assert.ok(Number.isInteger(s) && Math.abs(s % 10) === 0, `snap(${candidate})=${s} multiple of 10`);
    assert.ok(s >= candidate, `snap(${candidate})=${s} must be >= candidate`);
    assert.equal(Core.overlapsStaticForbidden(s, s + 360), false, `snapped ${s} must be allowed`);
  }

  const bonus = Core.getBonusProtectedIntervals(900, 4200);
  // b = 1000 -> [960, 1199], b = 2000 -> [1960, 2199], b = 3000 skipped, b = 4000 -> [3960, 4199]
  assert.ok(bonus.some(([a, b]) => a === 960 && b === 1199));
  assert.ok(bonus.some(([a, b]) => a === 1960 && b === 2199));
  assert.ok(bonus.some(([a, b]) => a === 3960 && b === 4199));
  assert.ok(!bonus.some(([a]) => a === 2960), 'b=3000 must be skipped');
  assert.deepEqual(Core.getBonusProtectedIntervals(0, 900), [[960, 1199]], 'b<1000 (b=0) skipped while b=1000 in [minPos-400,maxPos+400] kept');

  assert.equal(Core.overlapsStaticForbidden(600, 960), false, 'half-open end at 960 not intersecting');
  assert.equal(Core.overlapsStaticForbidden(600, 961), true);
  assert.equal(Core.overlapsStaticForbidden(1000, 1200), true, 'partial overlap still intersects');
  assert.equal(Core.overlapsStaticForbidden(2800, 2820), false, 'half-open before 2820');
  assert.equal(Core.overlapsStaticForbidden(3200, 3560), false, 'half-open at 3200 after [2820,3200)');
  assert.equal(Core.overlapsStaticForbidden(2810, 3205), true);

  let s = Core.initSchedule('tele');
  s = { ...s, nextStart: 500, telegraphedForStart: null };
  assert.equal(Core.shouldTelegraph({ ...s, nextStart: null }, 999999), false);
  assert.equal(Core.shouldTelegraph(s, 429), false);
  assert.equal(Core.shouldTelegraph(s, 430), true);
  assert.equal(Core.shouldTelegraph(s, 499), true);
  const marked = Core.markTelegraphed(s);
  assert.notEqual(marked, s);
  assert.equal(marked.telegraphedForStart, 500);
  assert.equal(s.telegraphedForStart, null, 'markTelegraphed must not mutate input');
  assert.equal(Core.shouldTelegraph(marked, 499), false, 'already telegraphed for this start');
});

test('isBlockedForActivation, canActivateAt, and rescheduleAfterBlock rules', () => {
  const baseCtx = { distance: 100, state: 'play', sprint: 0, chaseActive: false, suppressForDraft: false };
  assert.equal(Core.isBlockedForActivation(baseCtx), false);
  for (const over of [{ sprint: 0.1 }, { chaseActive: true }, { state: 'pause' }, { state: 'draft' }, { suppressForDraft: true }]) {
    assert.equal(Core.isBlockedForActivation({ ...baseCtx, ...over }), true, JSON.stringify(over));
  }

  const s = { ...Core.initSchedule('can-act'), nextStart: 500, telegraphedForStart: null };
  assert.equal(Core.canActivateAt({ ...s, nextStart: null }, { ...baseCtx, distance: 600 }), false);
  assert.equal(Core.canActivateAt(s, { ...baseCtx, distance: 499.9 }), false);
  assert.equal(Core.canActivateAt(s, { ...baseCtx, distance: 500 }), true);
  assert.equal(Core.canActivateAt(s, { ...baseCtx, distance: 510, suppressForDraft: true }), false);
  assert.equal(Core.canActivateAt(s, { ...baseCtx, distance: 510, sprint: 2 }), false);
  assert.equal(Core.canActivateAt(s, { ...baseCtx, distance: 510, state: 'pause' }), false);
  assert.equal(Core.canActivateAt({ ...s, nextStart: 1000 }, { ...baseCtx, distance: 1100 }), false);

  // null nextStart reschedule: unchanged content copy, rng untouched
  const activeSched = { ...s, nextStart: null, plannedEventId: null };
  const rNull = Core.rescheduleAfterBlock(activeSched, 9999);
  assert.notEqual(rNull, activeSched);
  assert.deepEqual(rNull, activeSched);

  // blocked push: moves to >= distance+60 on 10m grid without static overlap
  const s2 = { ...Core.initSchedule('resched-2'), nextStart: 500, telegraphedForStart: 500 };
  const snapBefore = clone(s2);
  const dist = 612.3; // distance > nextStart + 20
  let r = Core.rescheduleAfterBlock(s2, dist);
  assert.deepEqual(s2, snapBefore, 'reschedule must not mutate input');
  assert.ok(r.nextStart >= dist + 60, `${r.nextStart} >= ${dist + 60}`);
  assert.equal(r.nextStart % 10, 0);
  assert.equal(Core.overlapsStaticForbidden(r.nextStart, r.nextStart + 360), false);
  assert.equal(r.telegraphedForStart, null);
  assert.equal(r.lastEventId, s2.lastEventId);

  // repeated calls at same distance never consume rng further once nextStart unchanged
  const rAfterFirst = r.rng;
  for (let k = 0; k < 20; k++) {
    const again = Core.rescheduleAfterBlock(r, dist);
    assert.notEqual(again, r, 'returns new copy');
    assert.deepEqual(again, r, 'content unchanged including rng on repeat');
    r = again;
  }
  assert.equal(r.rng, rAfterFirst);

  // smaller distance whose raw < current nextStart also does not re-roll
  const rSmall = Core.rescheduleAfterBlock(r, r.nextStart - 200);
  assert.deepEqual(rSmall, r);
});

test('activateSchedule / completeEvent contracts and createEventInstance initialization', () => {
  const s = { ...Core.initSchedule('act-plan'), nextStart: 560, plannedEventId: 'parcel_storm', telegraphedForStart: 560 };
  const rngBefore = s.rng;
  const { plan, schedule: active } = Core.activateSchedule(s);
  assert.deepEqual(plan, { eventId: 'parcel_storm', startTrackPos: 560, endTrackPos: 920, rng: rngBefore });
  assert.equal(plan.rng, s.rng, 'plan.rng takes schedule.rng without extra consumption');
  assert.equal(active.nextStart, null);
  assert.equal(active.plannedEventId, null);
  assert.equal(active.lastEventId, 'parcel_storm');

  for (const def of Core.EVENT_DEFS) {
    const p = makePlan(def.id, 500, 777);
    const inst = Core.createEventInstance(p);
    assert.equal(inst.rng, p.rng);
    assert.equal(inst.bodyDone, false);
    assert.equal(inst.fadeRemaining, 0);
    assert.equal(inst.fadeDuration, def.fadeSec);
    assert.ok(inst.endTrackPos === 860 && inst.startTrackPos === 500);
    assert.equal(typeof inst.nextWaveTrackPos, 'number');
    if (def.id === 'parcel_storm') assert.equal(inst.nextWaveTrackPos, 512);
    if (def.id === 'low_gravity') assert.equal(inst.nextWaveTrackPos, 520);
    if (def.id === 'bubble_lane') assert.equal(inst.nextWaveTrackPos, 514);
    assert.equal(inst.quizClock, 1.5);
    assert.equal(inst.quizWindow, 0);
    assert.equal(inst.quizCount, 0);
    assert.equal(inst.quizConsecutiveSuccess, 0);
    assert.ok(Array.isArray(inst.quizBag));
    assert.equal(inst.neonNextPacket, 550);
    assert.equal(inst.neonPacketCount, 0);
    assert.doesNotThrow(() => JSON.stringify(inst), 'instance must be JSON-serializable');

    const base = Core.getDefaultEventModifiers();
    assert.deepEqual(base, {
      gravityFactor: 1, jumpVyFactor: 1, coyoteMult: 1, neonSpeedFactor: 1,
      spawnGapMult: 1, magnetRange: 0, outerBonusLaneX: null,
    });
    base.gravityFactor = 99;
    assert.equal(Core.getDefaultEventModifiers().gravityFactor, 1, 'returns fresh copy');
  }
});

test('30fps vs 144fps lattice wave parity for parcel, low_gravity highArc, and bubble (and no body spawns after end)', () => {
  const simulate = (eventId, fps, openLaneIndex, seedNum) => {
    const plan = makePlan(eventId, 500, seedNum);
    let inst = Core.createEventInstance(plan);
    const dt = 1 / fps;
    const speed = 24;
    let distance = plan.startTrackPos;
    const waves = [];
    const events = [];
    const totalFrames = Math.ceil((460 / speed) / dt); // travel 460m: 360m body + 100m fade
    for (let f = 0; f < totalFrames; f++) {
      distance += speed * dt;
      const snapshot = clone(inst);
      const res = Core.stepEventInstance(inst, { distance, dt, playing: true, openLaneIndex });
      assert.deepEqual(inst, snapshot, 'stepEventInstance must not mutate input instance');
      inst = res.instance;
      for (const a of res.actions) {
        assert.deepEqual(JSON.parse(JSON.stringify(a)), a, 'actions must be pure JSON');
        events.push(a.type);
        if (a.type === 'spawnParcelWave') waves.push(['wave', a.trackPos, a.parcelLanes.slice(), a.ironCandidateLanes.slice()]);
        else if (a.type === 'spawnHighArc') waves.push(['arc', a.trackPos, a.laneIndex, a.yBase]);
        else if (a.type === 'placeBubblePad') waves.push(['bubble', a.trackPos, a.laneIndex]);
        if (a.type === 'bodyCompleted') {
          assert.equal(inst.bodyDone, true);
        }
      }
    }
    return { waves, events, inst };
  };

  for (const [eventId, seedNum] of [['parcel_storm', 11], ['low_gravity', 22], ['bubble_lane', 33]]) {
    const r30 = simulate(eventId, 30, 2, seedNum);
    const r144 = simulate(eventId, 144, 2, seedNum);
    assert.ok(r30.waves.length > 15, `${eventId} should produce many lattice waves`);
    assert.deepEqual(r30.waves, r144.waves, `${eventId} wave positions/lanes must be identical at 30fps and 144fps`);
    assert.equal(r30.events.filter((t) => t === 'bodyCompleted').length, 1);
    assert.equal(r144.events.filter((t) => t === 'bodyCompleted').length, 1);
    assert.equal(r30.events.filter((t) => t === 'visualDone').length, 1, `${eventId} visualDone once at 30fps`);
    assert.equal(r144.events.filter((t) => t === 'visualDone').length, 1, `${eventId} visualDone once at 144fps`);

    // Verify every emitted lattice trackPos lies strictly inside [start, endTrackPos)
    for (const w of r30.waves) {
      assert.ok(w[1] >= 500 && w[1] < 860, `trackPos ${w[1]} inside body span`);
    }
  }
});

test('non-playing steps freeze all timers, cursors, quiz windows and emit no actions', () => {
  for (const eventId of EVENT_IDS) {
    const plan = makePlan(eventId, 500, 99);
    let inst = Core.createEventInstance(plan);
    // advance 2.0s of active play
    for (let i = 0; i < 40; i++) {
      inst = stepOnce(inst, { distance: 500 + i * 0.5, dt: 0.05, playing: true }).instance;
    }
    const lastPlayingMods = Core.stepEventInstance(inst, { distance: 519.5, dt: 0, playing: false, openLaneIndex: 1 }).modifiers;
    const snap = clone(inst);
    const out = Core.stepEventInstance(inst, {
      distance: 9999, // huge distance jump while not playing must not move cursor or complete body
      dt: 5,
      playing: false,
      openLaneIndex: 0,
      playerActions: { jumped: true, slid: true, laneMoved: true },
    });
    assert.deepEqual(inst, snap);
    assert.deepEqual(out.instance, snap, `${eventId} instance unchanged on playing:false`);
    assert.deepEqual(out.actions, [], `${eventId} no actions on playing:false`);
    assert.deepEqual(out.modifiers, lastPlayingMods, `${eventId} modifiers do not progress while not playing`);
    assert.deepEqual(Object.keys(out.modifiers).sort(), Object.keys(Core.getDefaultEventModifiers()).sort());
  }
});

test('browser IIFE in VM sets window.DirectorCore without global lexical leaks', () => {
  const vm = require('node:vm');
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  vm.runInContext(srcText, sandbox);
  assert.ok(sandbox.window.DirectorCore);
  assert.deepEqual(Object.keys(sandbox.window.DirectorCore).slice().sort(), Object.keys(Core).slice().sort());
  assert.equal(typeof sandbox.rand, 'undefined');
  assert.equal(typeof sandbox.pick, 'undefined');
  assert.equal(typeof sandbox.clamp, 'undefined');
  assert.equal(typeof sandbox.hash, 'undefined');
  assert.equal(typeof sandbox.api, 'undefined');
});

test('parcel_storm wave shape, lane disjointness, and step interval', () => {
  const plan = makePlan('parcel_storm', 500, 4242);
  let inst = Core.createEventInstance(plan);
  const trackPositions = [];
  let distance = 500;
  while (distance < plan.endTrackPos) {
    distance += 0.7;
    const res = stepOnce(inst, { distance, dt: 0.05, openLaneIndex: 0 });
    inst = res.instance;
    for (const a of res.actions) {
      if (a.type === 'spawnParcelWave') {
        assert.equal(a.parcelLanes.length, 2);
        assert.equal(new Set(a.parcelLanes).size, 2);
        assert.equal(a.ironCandidateLanes.length, 1);
        assert.ok(!a.parcelLanes.includes(a.ironCandidateLanes[0]), 'parcelLanes disjoint from ironCandidateLanes');
        for (const l of [...a.parcelLanes, ...a.ironCandidateLanes]) assert.ok([0, 1, 2].includes(l));
        trackPositions.push(a.trackPos);
      }
    }
  }
  assert.ok(trackPositions.length >= 30);
  assert.ok(trackPositions[0] >= 512 - EPS);
  for (let i = 1; i < trackPositions.length; i++) {
    const gap = trackPositions[i] - trackPositions[i - 1];
    assert.ok(gap >= 9 - EPS && gap <= 14 + EPS, `parcel wave gap ${gap} in [9,14]`);
  }
});

test('low_gravity blend 1.1s -> gravityFactor 0.58, highArc triplets, bodyCompleted once, fade 0.9s -> visualDone + baseline', () => {
  const plan = makePlan('low_gravity', 500, 888);
  let inst = Core.createEventInstance(plan);
  let modifiers = null;
  for (let i = 0; i < 11; i++) {
    const r = stepOnce(inst, { distance: 520, dt: 0.1 });
    inst = r.instance;
    modifiers = r.modifiers;
    if (i === 0) {
      // check highArc shape on early wave emission too
    }
  }
  near(modifiers.gravityFactor, 0.58, 'low_gravity gravityFactor at 1.1s is 0.58');
  near(modifiers.jumpVyFactor, 1.12, 'jumpVyFactor peak 1.12');
  near(modifiers.coyoteMult, 1.76, 'coyoteMult peak 1.76');

  // collect highArc grouping
  let inst2 = Core.createEventInstance(plan);
  const arcByTrack = new Map();
  let d = 500;
  while (d < plan.endTrackPos) {
    d += 1.2;
    const r = stepOnce(inst2, { distance: d, dt: 0.05 });
    inst2 = r.instance;
    for (const a of r.actions) {
      if (a.type === 'spawnHighArc') {
        assert.equal(a.yBase, 0.8);
        assert.ok([0, 1, 2].includes(a.laneIndex));
        if (!arcByTrack.has(a.trackPos)) arcByTrack.set(a.trackPos, []);
        arcByTrack.get(a.trackPos).push(a.laneIndex);
      }
    }
  }
  assert.ok(arcByTrack.size > 15);
  for (const lanes of arcByTrack.values()) {
    assert.deepEqual(lanes.slice().sort(), [0, 1, 2], 'each highArc wave covers lanes 0,1,2');
  }

  // cross endTrackPos once
  let cross = stepOnce(inst, { distance: plan.endTrackPos, dt: 0.05 });
  const bc = cross.actions.filter((a) => a.type === 'bodyCompleted');
  assert.equal(bc.length, 1);
  assert.deepEqual(bc[0], { type: 'bodyCompleted', eventId: 'low_gravity', startTrackPos: 500 });
  assert.equal(cross.instance.bodyDone, true);
  near(cross.instance.fadeRemaining, 0.9);
  inst = cross.instance;

  let visualDoneCount = 0;
  // 8 * 0.1 = 0.8s into fade: still fading, no visualDone, gravity between peak and baseline
  for (let i = 0; i < 8; i++) {
    const r = stepOnce(inst, { distance: plan.endTrackPos + 10 + i, dt: 0.1 });
    inst = r.instance;
    visualDoneCount += r.actions.filter((a) => a.type === 'visualDone').length;
    assert.equal(r.actions.filter((a) => a.type === 'bodyCompleted').length, 0, 'no duplicate bodyCompleted');
    assert.equal(r.actions.filter((a) => a.type === 'spawnHighArc').length, 0, 'no highArc during fade');
  }
  assert.equal(visualDoneCount, 0, 'visualDone not emitted before 0.9s fade elapsed');
  // next 0.1s -> total 0.9s fade done
  const doneStep = stepOnce(inst, { distance: plan.endTrackPos + 30, dt: 0.1 });
  inst = doneStep.instance;
  const vd = doneStep.actions.filter((a) => a.type === 'visualDone');
  assert.equal(vd.length, 1, 'visualDone emitted once at fade end');
  assert.deepEqual(vd[0], { type: 'visualDone', eventId: 'low_gravity' });
  assert.equal(doneStep.modifiers.gravityFactor, 1);
  assert.equal(doneStep.modifiers.jumpVyFactor, 1);
  assert.equal(doneStep.modifiers.coyoteMult, 1);
  for (let i = 0; i < 20; i++) {
    const r = stepOnce(inst, { distance: plan.endTrackPos + 50, dt: 0.1 });
    inst = r.instance;
    assert.equal(r.actions.length, 0, 'no further actions after visualDone');
    assert.equal(r.modifiers.gravityFactor, 1);
  }
});

test('teacher_quiz timing 1.5 / 2.4 / 1.8, max 5 prompts, never 3 same kind, rewards & fail rules', () => {
  // Exact frame-index timing check with dt = 0.05 (step 30 prompt, step 78 timeout, step 114 next prompt)
  const plan = makePlan('teacher_quiz', 500, 1357);
  let inst = Core.createEventInstance(plan);
  const promptFrames = [];
  const resultEvents = [];
  const promptKinds = [];
  for (let f = 1; f <= 150; f++) {
    const r = stepOnce(inst, { distance: 550, dt: 0.05, playerActions: {} });
    inst = r.instance;
    for (const a of r.actions) {
      if (a.type === 'quizPrompt') {
        promptFrames.push(f);
        promptKinds.push(a.kind);
        assert.ok(['jump', 'slide', 'lane'].includes(a.kind));
      }
      if (a.type === 'quizResult') {
        resultEvents.push({ f, action: a, batch: r.actions });
      }
    }
  }
  assert.deepEqual(promptFrames.slice(0, 2), [30, 114], 'first prompt at 1.5s (step 30), next after 2.4s window + 1.8s gap (step 114)');
  assert.equal(resultEvents.length >= 1, true);
  assert.equal(resultEvents[0].f, 78, 'unanswered window times out at 2.4s (step 78)');
  assert.deepEqual(resultEvents[0].action, { type: 'quizResult', correct: false, kind: promptKinds[0] });
  assert.ok(!resultEvents[0].batch.some((a) => a.type === 'grantBottles' || a.type === 'grantEnergy' || a.type === 'grantCombo'),
    'timeout/wrong answer grants no bottles/energy/combo');

  // Max 5 questions + consecutive-correct rewards + 3-streak bonus + never-3-same across many seeds
  for (let seed = 1; seed <= 40; seed++) {
    const p = makePlan('teacher_quiz', 500, seed * 97);
    let qi = Core.createEventInstance(p);
    const kinds = [];
    let streakBonusCount = 0;
    for (let f = 0; f < 900; f++) {
      const pa = {};
      // answer matching action 1 frame after prompt appears (window active on previous instance)
      if (qi.quizWindow > 0) {
        if (qi.quizKind === 'jump') pa.jumped = true;
        if (qi.quizKind === 'slide') pa.slid = true;
        if (qi.quizKind === 'lane') pa.laneMoved = true;
      }
      const r = stepOnce(qi, { distance: 550, dt: 0.05, playerActions: pa });
      qi = r.instance;
      const hasCorrect = r.actions.some((a) => a.type === 'quizResult' && a.correct === true);
      for (const a of r.actions) {
        if (a.type === 'quizPrompt') kinds.push(a.kind);
        if (a.type === 'spawnBonusBottles') {
          assert.equal(a.count, 8);
          assert.equal(a.trackPos, 550 + 36);
          streakBonusCount++;
        }
      }
      if (hasCorrect) {
        assert.ok(r.actions.some((a) => a.type === 'grantEnergy' && a.amount === 12), 'correct grants grantEnergy 12');
        assert.ok(r.actions.some((a) => a.type === 'grantBottles' && a.amount === 2), 'correct grants grantBottles 2');
        assert.ok(r.actions.some((a) => a.type === 'grantCombo' && a.amount === 2), 'correct grants grantCombo 2');
      }
    }
    assert.equal(kinds.length, 5, `seed ${seed} must ask exactly 5 questions over 45s`);
    assert.equal(qi.quizCount, 5);
    assert.equal(streakBonusCount, 1, 'exactly one 3-consecutive-correct bonus over 5 straight wins');
    for (let i = 2; i < kinds.length; i++) {
      assert.ok(!(kinds[i] === kinds[i - 1] && kinds[i] === kinds[i - 2]), `never 3 same kind in a row: ${kinds}`);
    }
  }

  // Wrong action does not count as correct; streak resets on failure
  {
    let qi = Core.createEventInstance(makePlan('teacher_quiz', 500, 55));
    // reach first prompt
    while (qi.quizWindow <= 0) qi = stepOnce(qi, { distance: 550, dt: 0.05 }).instance;
    const kind = qi.quizKind;
    const wrongPa = kind === 'jump' ? { slid: true, laneMoved: true } : { jumped: true };
    const r = stepOnce(qi, { distance: 550, dt: 0.05, playerActions: wrongPa });
    assert.ok(!r.actions.some((a) => a.type === 'quizResult'), 'non-matching action does not finish question');
    // run until timeout
    let cur = r.instance;
    let failBatch = null;
    for (let i = 0; i < 100 && !failBatch; i++) {
      const step = stepOnce(cur, { distance: 550, dt: 0.05, playerActions: {} });
      cur = step.instance;
      if (step.actions.some((a) => a.type === 'quizResult' && a.correct === false)) failBatch = step.actions;
    }
    assert.ok(failBatch, 'question eventually times out');
    assert.ok(!failBatch.some((a) => a.type === 'grantBottles'));
    assert.equal(cur.quizConsecutiveSuccess, 0);
  }

  // Body end clears unanswered window without failure judgment and freezes new prompts in fade
  {
    let qi = Core.createEventInstance(makePlan('teacher_quiz', 500, 77));
    while (qi.quizWindow <= 0) qi = stepOnce(qi, { distance: 550, dt: 0.05 }).instance;
    const endStep = stepOnce(qi, { distance: 860, dt: 0.05 });
    assert.equal(endStep.actions.filter((a) => a.type === 'bodyCompleted').length, 1);
    assert.equal(endStep.actions.filter((a) => a.type === 'quizResult').length, 0, 'unfinished question at endTrackPos not judged wrong');
    assert.equal(endStep.instance.quizWindow, 0);
    let cur = endStep.instance;
    for (let i = 0; i < 60; i++) {
      const s = stepOnce(cur, { distance: 870 + i, dt: 0.05 });
      cur = s.instance;
      assert.equal(s.actions.filter((a) => a.type === 'quizPrompt' || a.type === 'quizResult').length, 0);
    }
  }
});

test('magnet_tide first-step polarity 1 & outerBonusLaneX 2.4, 2.6s alternation, fade resets immediately', () => {
  const plan = makePlan('magnet_tide', 500, 2468);
  let inst = Core.createEventInstance(plan);

  const first = stepOnce(inst, { distance: 510, dt: 0.1 });
  inst = first.instance;
  const pc0 = first.actions.filter((a) => a.type === 'polarityChanged');
  assert.equal(pc0.length, 1);
  assert.deepEqual(pc0[0], { type: 'polarityChanged', polarity: 1, outerLaneX: 2.4 });
  const rib0 = first.actions.filter((a) => a.type === 'spawnTideRibbon');
  assert.equal(rib0.length, 1);
  assert.deepEqual(rib0[0], {
    type: 'spawnTideRibbon', trackPos: 510 + 36, fromLaneIndex: 1, toLaneIndex: 2, count: 8, spanMeters: 24,
  });
  assert.equal(first.modifiers.magnetRange, 6);
  assert.equal(first.modifiers.outerBonusLaneX, 2.4);

  const polarities = [1];
  const steps = [1];
  for (let sIdx = 2; sIdx <= 200; sIdx++) { // up to 20s total dt
    const r = stepOnce(inst, { distance: 510, dt: 0.1 });
    inst = r.instance;
    assert.equal(r.modifiers.magnetRange, 6);
    for (const a of r.actions) {
      if (a.type === 'polarityChanged') {
        polarities.push(a.polarity);
        steps.push(sIdx);
        assert.equal(a.outerLaneX, a.polarity === 1 ? 2.4 : -2.4);
        assert.equal(r.modifiers.outerBonusLaneX, a.outerLaneX);
        const rib = r.actions.find((x) => x.type === 'spawnTideRibbon');
        assert.ok(rib, 'polarity flip also emits tide ribbon');
        assert.equal(rib.toLaneIndex, a.polarity === 1 ? 2 : 0);
      }
    }
  }
  assert.deepEqual(polarities, [1, -1, 1, -1, 1, -1, 1, -1]);
  assert.deepEqual(steps, [1, 26, 52, 78, 104, 130, 156, 182]);

  // Enter fade -> immediate baseline outerBonusLaneX/magnetRange
  const cross = stepOnce(inst, { distance: plan.endTrackPos, dt: 0.05 });
  assert.equal(cross.actions.filter((a) => a.type === 'bodyCompleted').length, 1);
  assert.equal(cross.modifiers.outerBonusLaneX, null);
  assert.equal(cross.modifiers.magnetRange, 0);
  let cur = cross.instance;
  for (let i = 0; i < 60; i++) {
    const r = stepOnce(cur, { distance: plan.endTrackPos + 10, dt: 0.1 });
    cur = r.instance;
    assert.equal(r.actions.filter((a) => a.type === 'polarityChanged' || a.type === 'spawnTideRibbon').length, 0);
    assert.equal(r.modifiers.outerBonusLaneX, null);
    assert.equal(r.modifiers.magnetRange, 0);
  }
});

test('neon_rush 6 red-packet cap at 5 bottles + 8 energy, neon modifiers & 1.5s fade', () => {
  const plan = makePlan('neon_rush', 500, 9753);
  let inst = Core.createEventInstance(plan);
  let bottles = 0;
  let energies = 0;
  let bottleCount = 0;
  let visualDoneCount = 0;
  let finalMods = null;
  let distance = plan.startTrackPos;
  let sawFadeSpawnGapBaseline = false;
  while (distance < plan.endTrackPos + 80) {
    distance += 1.1;
    const r = stepOnce(inst, { distance, dt: 0.05 });
    inst = r.instance;
    finalMods = r.modifiers;
    for (const a of r.actions) {
      if (a.type === 'visualDone') visualDoneCount++;
      if (a.type === 'grantBottles') {
        assert.equal(a.amount, 5, 'each neon packet grants 5 bottles');
        bottles += a.amount;
        bottleCount++;
      }
      if (a.type === 'grantEnergy') {
        assert.equal(a.amount, 8);
        energies += a.amount;
      }
    }
    if (inst.bodyDone) {
      assert.equal(r.modifiers.spawnGapMult, 1, 'spawnGapMult returns to baseline in fade');
      sawFadeSpawnGapBaseline = true;
    } else {
      assert.equal(r.modifiers.spawnGapMult, 1.2, 'spawnGapMult 1.2 during neon body');
    }
  }
  assert.equal(bottleCount, 6);
  assert.equal(bottles, 30);
  assert.equal(energies, 48);
  assert.ok(sawFadeSpawnGapBaseline);
  assert.equal(visualDoneCount, 1);
  assert.equal(inst.fadeRemaining, 0);
  assert.equal(finalMods.neonSpeedFactor, 1);
  assert.equal(finalMods.spawnGapMult, 1);

  // Peak neonSpeedFactor during body
  let bodyInst = Core.createEventInstance(plan);
  let mods = null;
  for (let i = 0; i < 12; i++) {
    const r = stepOnce(bodyInst, { distance: 505, dt: 0.1 });
    bodyInst = r.instance;
    mods = r.modifiers;
  }
  near(mods.neonSpeedFactor, 1.12, 'neonSpeedFactor peaks at 1.12');
  assert.equal(mods.spawnGapMult, 1.2);

  // Huge single-frame jump still caps at 6 packets and never duplicates
  let big = Core.createEventInstance(plan);
  const rBig = stepOnce(big, { distance: plan.endTrackPos, dt: 0.05 });
  assert.equal(rBig.actions.filter((a) => a.type === 'grantBottles').length, 6);
  assert.equal(rBig.actions.filter((a) => a.type === 'bodyCompleted').length, 1);
  assert.equal(rBig.modifiers.spawnGapMult, 1);
  near(rBig.modifiers.neonSpeedFactor, 1.12, 'fade starts at neonBlend=1 -> neonSpeedFactor 1.12');
  let fadeInst = rBig.instance;
  for (let i = 0; i < 40; i++) fadeInst = stepOnce(fadeInst, { distance: plan.endTrackPos + i, dt: 0.05 }).instance;
  const afterFade = stepOnce(fadeInst, { distance: plan.endTrackPos + 50, dt: 0.05 });
  assert.equal(afterFade.modifiers.neonSpeedFactor, 1);
});

test('bubble_lane never places on openLaneIndex and spacing 14-20m', () => {
  for (const openLaneIndex of [0, 1, 2]) {
    const plan = makePlan('bubble_lane', 500, 300 + openLaneIndex);
    let inst = Core.createEventInstance(plan);
    const tps = [];
    let d = 500;
    while (d < plan.endTrackPos) {
      d += 0.9;
      const r = stepOnce(inst, { distance: d, dt: 0.05, openLaneIndex });
      inst = r.instance;
      for (const a of r.actions) {
        if (a.type === 'placeBubblePad') {
          assert.notEqual(a.laneIndex, openLaneIndex);
          assert.ok([0, 1, 2].includes(a.laneIndex));
          assert.equal(typeof a.trackPos, 'number');
          tps.push(a.trackPos);
        }
      }
    }
    assert.ok(tps.length >= 20);
    assert.ok(tps[0] >= 514 - EPS);
    for (let i = 1; i < tps.length; i++) {
      const gap = tps[i] - tps[i - 1];
      assert.ok(gap >= 14 - EPS && gap <= 20 + EPS, `bubble spacing ${gap} in [14,20]`);
    }
  }
});

test('skill energy, cooldown, activation refund, canUseSkill ctx, and timewarp worldScale', () => {
  assert.deepEqual(Core.initSkillState('timewarp'), { skillId: 'timewarp', energy: 0, cooldown: 0, activeTimer: 0 });
  assert.deepEqual(Core.initSkillState(), { skillId: 'shockwave', energy: 0, cooldown: 0, activeTimer: 0 });
  assert.deepEqual(Core.initSkillState('not_a_skill'), { skillId: 'shockwave', energy: 0, cooldown: 0, activeTimer: 0 });

  assert.equal(Core.energyMaxFor({}), 100);
  assert.equal(Core.energyMaxFor({ skill_battery: 1 }), 85);
  assert.equal(Core.energyMaxFor({ skill_battery: 2 }), 70);

  const s0 = { skillId: 'shockwave', energy: 50, cooldown: 4, activeTimer: 3 };
  const s0Copy = clone(s0);
  const s1 = Core.stepSkillState(s0, 1, {});
  assert.deepEqual(s0, s0Copy, 'stepSkillState does not mutate input');
  near(s1.energy, 51.2);
  near(s1.cooldown, 3);
  near(s1.activeTimer, 2);

  const s2 = Core.stepSkillState({ ...s0, cooldown: 0.2, activeTimer: 0.1 }, 0.5, {});
  assert.equal(s2.cooldown, 0);
  assert.equal(s2.activeTimer, 0);
  const capped = Core.stepSkillState({ ...s0, energy: 99.9 }, 1, {});
  assert.equal(capped.energy, 100);
  const cappedLv2 = Core.addSkillEnergy({ ...s0, energy: 65 }, 20, { skill_battery: 2 });
  assert.equal(cappedLv2.energy, 70);
  const floored = Core.addSkillEnergy(s0, -999, {});
  assert.equal(floored.energy, 0);
  assert.equal(Core.addSkillEnergy({ ...s0, energy: 30 }, 0, {}).energy, 30);

  const full = { skillId: 'shockwave', energy: 100, cooldown: 0, activeTimer: 0 };
  const okCtx = { state: 'play', sprint: 0, jetDescent: 0, modalOpen: false };
  assert.equal(Core.canUseSkill(full, {}, okCtx).ok, true);
  assert.equal(Core.canUseSkill({ ...full, energy: 99.99 }, {}, okCtx).ok, false);
  assert.equal(Core.canUseSkill({ ...full, cooldown: 0.01 }, {}, okCtx).ok, false);
  assert.equal(Core.canUseSkill(full, {}, { ...okCtx, sprint: 0.2 }).ok, false);
  assert.equal(Core.canUseSkill(full, {}, { ...okCtx, jetDescent: 0.1 }).ok, false);
  assert.equal(Core.canUseSkill(full, {}, { ...okCtx, modalOpen: true }).ok, false);
  assert.equal(Core.canUseSkill(full, {}, { ...okCtx, state: 'pause' }).ok, false);
  assert.equal(Core.canUseSkill({ ...full, energy: 85 }, { skill_battery: 1 }, okCtx).ok, true);

  // activateSkill failure cases return { ok: false }
  assert.deepEqual(Core.activateSkill({ ...full, energy: 99 }, {}), { ok: false });
  assert.deepEqual(Core.activateSkill({ ...full, cooldown: 1 }, {}), { ok: false });
  assert.deepEqual(Core.activateSkill({ ...full, energy: 69 }, { skill_battery: 2 }), { ok: false });

  // Success Lv0
  const res0 = Core.activateSkill(full, {});
  assert.equal(res0.ok, true);
  assert.deepEqual(res0.effect, { kind: 'shockwave' });
  assert.deepEqual(res0.skillState, { skillId: 'shockwave', energy: 0, cooldown: 12, activeTimer: 0 });
  assert.equal(full.energy, 100, 'input skillState untouched');

  // Success Lv2 skill_battery refunds 20, capped at 70 max energy rule
  const resLv2 = Core.activateSkill({ skillId: 'guardian', energy: 70, cooldown: 0, activeTimer: 0 }, { skill_battery: 2 });
  assert.equal(resLv2.ok, true);
  assert.equal(resLv2.skillState.energy, 20);
  assert.equal(resLv2.skillState.cooldown, 12);
  assert.deepEqual(resLv2.effect, { kind: 'guardian' });

  // timewarp activeTimer 5 and worldScale 0.48 -> 1
  assert.equal(Core.getSkillWorldScale(Core.initSkillState('timewarp')), 1);
  const tw = Core.activateSkill({ skillId: 'timewarp', energy: 100, cooldown: 0, activeTimer: 0 }, {});
  assert.equal(tw.ok, true);
  assert.equal(tw.skillState.activeTimer, 5);
  assert.equal(Core.getSkillWorldScale(tw.skillState), 0.48);
  assert.equal(Core.getSkillWorldScale({ skillId: 'shockwave', energy: 0, cooldown: 0, activeTimer: 5 }), 1);
  const twMid = Core.stepSkillState(tw.skillState, 4.9, {});
  assert.equal(Core.getSkillWorldScale(twMid), 0.48);
  const twEnd = Core.stepSkillState(twMid, 0.2, {});
  assert.equal(twEnd.activeTimer, 0);
  assert.equal(Core.getSkillWorldScale(twEnd), 1);
});

test('draft state, openDraft uniqueness/max-level/epic pity/fusion slot 0, and applyDraftChoice', () => {
  const init = Core.initDraftState('draft-seed');
  assert.deepEqual(Object.keys(init).sort(), ['draftsTaken', 'fusions', 'lastOptions', 'levels', 'missedEpicDrafts', 'rng'].sort());
  assert.equal(init.rng > 0, true);
  assert.deepEqual(init.levels, {});
  assert.deepEqual(init.fusions, []);
  assert.equal(init.missedEpicDrafts, 0);
  assert.equal(init.draftsTaken, 0);
  assert.equal(init.lastOptions, null);

  // Basic 3-card open
  const initSnap = clone(init);
  const { options, openedState } = Core.openDraft(init);
  assert.deepEqual(init, initSnap, 'openDraft does not mutate input');
  assert.equal(options.length, 3);
  assert.equal(new Set(options.map((o) => o.id)).size, 3, 'no duplicate ids');
  assert.equal(openedState.draftsTaken, 0, 'openDraft does NOT increment draftsTaken');
  assert.equal(init.draftsTaken, 0);
  assert.deepEqual(openedState.lastOptions, options);
  assert.ok(openedState.rng !== init.rng, 'openDraft advances rng');
  if (options.some((o) => o.rarity === 'epic')) assert.equal(openedState.missedEpicDrafts, 0);
  else assert.equal(openedState.missedEpicDrafts, 1);

  // Non-fusion card shape sanity
  for (const o of options) {
    if (o.kind === 'fusion') assert.ok(o.id.startsWith('ev_'));
    else {
      assert.equal(o.kind, 'blessing');
      assert.ok(BLESSING_IDS.includes(o.id));
      assert.ok(['common', 'rare', 'epic'].includes(o.rarity));
    }
  }

  // Max level exclusion: set most blessings to Lv2, only 2 left available -> only those 2 appear (and never 3 unique)
  const partialLevels = {};
  for (const id of BLESSING_IDS) partialLevels[id] = 2;
  partialLevels.greedy_mouth = 1;
  partialLevels.slide_pro = 1;
  for (let k = 0; k < 20; k++) {
    const st = { ...init, levels: { ...partialLevels }, fusions: FUSION_IDS.slice() };
    const r = Core.openDraft(st);
    assert.ok(r.options.length >= 1 && r.options.length <= 2);
    for (const o of r.options) {
      assert.equal(o.kind, 'blessing');
      assert.ok(o.id === 'greedy_mouth' || o.id === 'slide_pro', `maxed blessing ${o.id} excluded`);
    }
  }
  // Even when prereqs met by Lv2 blessings trigger a slot-0 fusion card, blessing slots never contain maxed blessings
  for (let k = 0; k < 20; k++) {
    const st = { ...init, levels: { ...partialLevels }, fusions: [] };
    const r = Core.openDraft(st);
    assert.equal(r.options[0].kind, 'fusion');
    for (const o of r.options.slice(1)) {
      assert.equal(o.kind, 'blessing');
      assert.ok(o.id === 'greedy_mouth' || o.id === 'slide_pro');
    }
  }

  // Epic pity: missedEpicDrafts = 3 guarantees an epic (with epics not maxed) and resets counter
  for (let s = 0; s < 30; s++) {
    const st = { ...init, rng: Core.hashSeed(s + 1, 'pity'), missedEpicDrafts: 3 };
    const r = Core.openDraft(st);
    assert.ok(r.options.some((o) => o.rarity === 'epic'), `pity draft ${s} contains epic`);
    assert.equal(r.openedState.missedEpicDrafts, 0);
    assert.equal(st.missedEpicDrafts, 3, 'input missedEpicDrafts not mutated');
  }
  // Minimal caller-constructed draftState without rng also works deterministically
  const minPityA = Core.openDraft({ levels: {}, fusions: [], missedEpicDrafts: 3, draftsTaken: 0 });
  const minPityB = Core.openDraft({ levels: {}, fusions: [], missedEpicDrafts: 3, draftsTaken: 0 });
  assert.deepEqual(minPityA, minPityB);
  assert.ok(minPityA.options.length === 3 && minPityA.options.some((o) => o.rarity === 'epic'));
  assert.ok(Number.isInteger(minPityA.openedState.rng) && minPityA.openedState.rng > 0);

  // Fusion in slot 0 when prereqs met and not active
  const lvFusion = { spring_knees: 1, magnet_soul: 1 };
  const stF = { ...init, levels: { ...lvFusion }, fusions: [] };
  const rF = Core.openDraft(stF);
  assert.equal(rF.options[0].kind, 'fusion');
  assert.equal(rF.options[0].id, 'ev_galaxy_straw');
  assert.equal(rF.options.length, 3);
  assert.deepEqual(Object.keys(rF.options[0]).sort(), [
    'canFuse', 'currentLevel', 'desc', 'icon', 'id', 'kind', 'name', 'nextLevel', 'rarity',
  ].sort());
  assert.equal(rF.options[0].rarity, 'fusion');
  assert.equal(rF.options[0].currentLevel, 0);
  assert.equal(rF.options[0].nextLevel, 1);
  assert.equal(rF.options[0].canFuse, false);
  assert.equal(typeof rF.options[0].desc, 'string');
  assert.equal(rF.options[1].kind, 'blessing');
  assert.equal(rF.options[2].kind, 'blessing');
  assert.notEqual(rF.options[1].id, rF.options[2].id);

  // If not chosen, fusion still offered next draft; if chosen via applyDraftChoice, added to fusions
  const chosenFusion = Core.applyDraftChoice(rF.openedState, 0);
  assert.ok(chosenFusion.fusions.includes('ev_galaxy_straw'));
  assert.deepEqual(chosenFusion.levels, lvFusion, 'fusion pick does not alter blessing levels');
  assert.equal(chosenFusion.draftsTaken, 1);
  assert.equal(chosenFusion.lastOptions, null);
  assert.ok(!chosenFusion.fusions.includes('ev_showstopper'));
  assert.equal(rF.openedState.fusions.length, 0, 'applyDraftChoice does not mutate openedState');
  assert.deepEqual(rF.openedState.lastOptions.length, 3);

  const nextDraftAfterSkip = Core.openDraft({ ...init, levels: { ...lvFusion }, fusions: [] }).options;
  assert.equal(nextDraftAfterSkip[0].id, 'ev_galaxy_straw', 'fusion not lost when skipped');
  const afterChosenOpen = Core.openDraft(chosenFusion);
  assert.ok(!afterChosenOpen.options.some((o) => o.id === 'ev_galaxy_straw'), 'already chosen fusion not re-offered');

  // First in FUSION_DEFS order when multiple available
  const lvMulti = { spring_knees: 1, magnet_soul: 1, skill_battery: 1, combo_clock: 1, near_miss_fan: 1, smash_party: 1 };
  const multiOpen = Core.openDraft({ ...init, levels: lvMulti, fusions: ['ev_endless_cut'] });
  assert.equal(multiOpen.options[0].id, 'ev_galaxy_straw', 'slot 0 picks first FUSION_DEFS-order unactivated fusion');

  // applyDraftChoice blessing upgrade + immutability
  const lv1 = { ...init, levels: { greedy_mouth: 1 } };
  const opB = Core.openDraft(lv1);
  const bIdx = opB.options.findIndex((o) => o.kind === 'blessing');
  assert.ok(bIdx >= 0);
  const bId = opB.options[bIdx].id;
  const lvBefore = (lv1.levels[bId] || 0);
  const afterB = Core.applyDraftChoice(opB.openedState, bIdx);
  assert.equal(afterB.levels[bId], lvBefore + 1);
  assert.equal(afterB.draftsTaken, opB.openedState.draftsTaken + 1);
  assert.equal(afterB.lastOptions, null);
  assert.notEqual(afterB.levels, opB.openedState.levels, 'levels cloned');
  assert.deepEqual(lv1.levels, { greedy_mouth: 1 });

  // RangeError on all invalid indices
  for (const bad of [null, undefined, -1, 3, 99, 1.5, NaN, '0', {}]) {
    assert.throws(() => Core.applyDraftChoice(opB.openedState, bad), RangeError, `index ${String(bad)} throws RangeError`);
  }
  assert.throws(() => Core.applyDraftChoice({ ...opB.openedState, lastOptions: null }, 0), RangeError);
  assert.throws(() => Core.applyDraftChoice(null, 0), RangeError);
});

test('getActiveFusions and computeBlessingModifiers exact numbers', () => {
  assert.deepEqual(Core.getActiveFusions({}), []);
  assert.deepEqual(Core.getActiveFusions({ spring_knees: 1 }), []);
  assert.deepEqual(Core.getActiveFusions({ spring_knees: 1, magnet_soul: 1 }), ['ev_galaxy_straw']);
  assert.deepEqual(Core.getActiveFusions({ near_miss_fan: 1, smash_party: 1 }), ['ev_showstopper']);
  assert.deepEqual(Core.getActiveFusions({ skill_battery: 1, combo_clock: 2 }), ['ev_endless_cut']);
  const allPre = {
    spring_knees: 2, magnet_soul: 2, near_miss_fan: 2, smash_party: 2, skill_battery: 2, combo_clock: 2,
  };
  assert.deepEqual(Core.getActiveFusions(allPre), FUSION_IDS);

  const expectedModKeys = [
    'maxAirJumps', 'doubleJumpRise', 'doubleJumpPulseRange', 'greedyLevel',
    'nearMissScoreMult', 'nearMissExtraEnergy', 'roofScoreMult', 'roofExtraEnergy',
    'roofComboWindowBonus', 'magnetRange', 'smashScoreMult', 'smashEveryN',
    'smashMaxPerSide', 'smashRange', 'skillRefund', 'chaseDurationReduction',
    'stumbleDurationMult', 'comboWindow', 'slideDuration', 'bingSlideBonus',
    'wardMax', 'wardInterval', 'galaxyPulseRange', 'showstopperBonusEnergy',
    'comboLockDuration', 'luckyInterval', 'luckyCount',
  ];
  const base = Core.computeBlessingModifiers({});
  assert.equal(expectedModKeys.length, 27);
  assert.deepEqual(Object.keys(base).sort(), expectedModKeys.slice().sort());
  assert.equal(base.maxAirJumps, 0);
  assert.equal(base.doubleJumpRise, 1.05);
  assert.equal(base.doubleJumpPulseRange, 0);
  assert.equal(base.comboWindow, 2.6);
  assert.equal(base.slideDuration, 0.75);
  assert.equal(base.smashEveryN, Infinity);
  assert.equal(base.smashScoreMult, 1);
  assert.equal(base.wardMax, 0);
  assert.equal(base.magnetRange, 0);
  assert.equal(base.skillRefund, 0);
  assert.equal(base.galaxyPulseRange, 0);
  assert.equal(base.comboLockDuration, 0);
  assert.equal(base.showstopperBonusEnergy, 0);

  // spring_knees & double-jump rise formula consistency
  const s1 = Core.computeBlessingModifiers({ spring_knees: 1 });
  assert.equal(s1.maxAirJumps, 1);
  assert.equal(s1.doubleJumpRise, 1.05);
  assert.equal(s1.doubleJumpPulseRange, 0);
  const s2 = Core.computeBlessingModifiers({ spring_knees: 2 });
  assert.equal(s2.maxAirJumps, 1);
  assert.equal(s2.doubleJumpRise, 1.35);
  assert.equal(s2.doubleJumpPulseRange, 12);
  for (const [lv, rise] of [[1, 1.05], [2, 1.35]]) {
    const m = Core.computeBlessingModifiers({ spring_knees: lv });
    for (const gravFactor of [1, 0.58]) {
      const effG = 26 * gravFactor;
      const vy = Math.sqrt(2 * effG * m.doubleJumpRise);
      near((vy * vy) / (2 * effG), rise, `riseHeight formula for Lv${lv}`);
    }
  }

  assert.equal(Core.computeBlessingModifiers({ combo_clock: 1 }).comboWindow, 3.3);
  assert.equal(Core.computeBlessingModifiers({ combo_clock: 2 }).comboWindow, 4);
  near(Core.computeBlessingModifiers({ combo_clock: 2, roof_king: 2 }).comboWindow, 4.4);
  assert.equal(Core.computeBlessingModifiers({ roof_king: 2 }).roofComboWindowBonus, 0.4);

  assert.equal(Core.computeBlessingModifiers({ slide_pro: 1 }).slideDuration, 0.95);
  assert.equal(Core.computeBlessingModifiers({ slide_pro: 2 }).slideDuration, 1.1);
  assert.equal(Core.computeBlessingModifiers({ slide_pro: 1 }).bingSlideBonus, 25);
  assert.equal(Core.computeBlessingModifiers({ slide_pro: 2 }).bingSlideBonus, 50);

  const sm1 = Core.computeBlessingModifiers({ smash_party: 1 });
  assert.equal(sm1.smashEveryN, 2);
  assert.equal(sm1.smashMaxPerSide, 1);
  assert.equal(sm1.smashRange, 8);
  assert.equal(sm1.smashScoreMult, 2);
  const sm2 = Core.computeBlessingModifiers({ smash_party: 2 });
  assert.equal(sm2.smashEveryN, 1);
  assert.equal(sm2.smashMaxPerSide, 2);
  assert.equal(sm2.smashRange, 10);

  assert.equal(Core.computeBlessingModifiers({ skill_battery: 1 }).skillRefund, 0);
  assert.equal(Core.computeBlessingModifiers({ skill_battery: 2 }).skillRefund, 20);

  const w1 = Core.computeBlessingModifiers({ ward_charge: 1 });
  assert.equal(w1.wardMax, 1);
  assert.equal(w1.wardInterval, 750);
  const w2 = Core.computeBlessingModifiers({ ward_charge: 2 });
  assert.equal(w2.wardMax, 2);
  assert.equal(w2.wardInterval, 550);

  assert.equal(Core.computeBlessingModifiers({ greedy_mouth: 1 }).greedyLevel, 1);
  assert.equal(Core.computeBlessingModifiers({ greedy_mouth: 2 }).greedyLevel, 2);
  assert.equal(Core.computeBlessingModifiers({ near_miss_fan: 1 }).nearMissScoreMult, 1.5);
  assert.equal(Core.computeBlessingModifiers({ near_miss_fan: 1 }).nearMissExtraEnergy, 4);
  assert.equal(Core.computeBlessingModifiers({ near_miss_fan: 2 }).nearMissScoreMult, 2);
  assert.equal(Core.computeBlessingModifiers({ near_miss_fan: 2 }).nearMissExtraEnergy, 8);
  assert.equal(Core.computeBlessingModifiers({ roof_king: 1 }).roofScoreMult, 1.5);
  assert.equal(Core.computeBlessingModifiers({ roof_king: 1 }).roofExtraEnergy, 6);
  assert.equal(Core.computeBlessingModifiers({ roof_king: 2 }).roofScoreMult, 2);
  assert.equal(Core.computeBlessingModifiers({ roof_king: 2 }).roofExtraEnergy, 12);
  assert.equal(Core.computeBlessingModifiers({ magnet_soul: 1 }).magnetRange, 7);
  assert.equal(Core.computeBlessingModifiers({ magnet_soul: 2 }).magnetRange, 12);

  const slow1 = Core.computeBlessingModifiers({ slow_coach: 1 });
  assert.equal(slow1.chaseDurationReduction, 0.8);
  assert.equal(slow1.stumbleDurationMult, 0.85);
  const slow2 = Core.computeBlessingModifiers({ slow_coach: 2 });
  assert.equal(slow2.chaseDurationReduction, 1.6);
  assert.equal(slow2.stumbleDurationMult, 0.75);

  const lk1 = Core.computeBlessingModifiers({ lucky_fountain: 1 });
  assert.equal(lk1.luckyInterval, 26);
  assert.equal(lk1.luckyCount, 7);
  const lk2 = Core.computeBlessingModifiers({ lucky_fountain: 2 });
  assert.equal(lk2.luckyInterval, 18);
  assert.equal(lk2.luckyCount, 10);

  const fused = Core.computeBlessingModifiers({}, FUSION_IDS);
  assert.equal(fused.galaxyPulseRange, 22);
  assert.equal(fused.showstopperBonusEnergy, 12);
  assert.equal(fused.comboLockDuration, 5);
});

test('daily tasks: localDateKey, determinism, max-1 directorOnly, idempotent rewards, classic mode rules', () => {
  assert.equal(Core.localDateKey(new Date(2026, 11, 26, 15, 30, 0)), '2026-12-26');
  assert.equal(Core.localDateKey(new Date(2026, 0, 5, 0, 0, 0)), '2026-01-05');

  for (let i = 0; i < 200; i++) {
    const dateKey = `2026-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`;
    const d1 = Core.ensureDailyState(null, dateKey);
    const d2 = Core.ensureDailyState(null, dateKey);
    assert.deepEqual(d1, d2, 'daily generation deterministic for same dateKey');
    assert.equal(d1.date, dateKey);
    assert.equal(d1.tasks.length, 3);
    assert.equal(new Set(d1.tasks.map((t) => t.metric)).size, 3, '3 distinct task metrics');
    assert.ok(d1.tasks.filter((t) => t.directorOnly).length <= 1, 'at most 1 directorOnly task');
    for (const t of d1.tasks) {
      assert.deepEqual(Object.keys(t).sort(), [
        'aggregation', 'completed', 'directorOnly', 'id', 'label', 'metric',
        'progress', 'reward', 'rewarded', 'target', 'unit',
      ].sort());
      assert.equal(t.progress, 0);
      assert.equal(t.completed, false);
      assert.equal(t.rewarded, false);
      const def = Core.DAILY_TASK_DEFS.find((x) => x.metric === t.metric);
      assert.ok(def);
      assert.equal(t.reward, def.reward);
      assert.equal(t.target, def.target);
    }
  }

  // Same-date restore fills metadata and keeps progress; cross-day/corrupt regenerates
  const key = '2026-12-26';
  const fresh = Core.ensureDailyState(null, key);
  const edited = {
    date: key,
    tasks: fresh.tasks.map((t, idx) => idx === 0 ? { id: t.id, progress: 5, completed: false, rewarded: false } : { ...t, progress: 2 }),
  };
  const restored = Core.ensureDailyState(edited, key);
  assert.equal(restored.date, key);
  assert.equal(restored.tasks[0].id, fresh.tasks[0].id);
  assert.equal(restored.tasks[0].progress, 5);
  assert.equal(restored.tasks[0].label, fresh.tasks[0].label);
  assert.equal(restored.tasks[0].target, fresh.tasks[0].target);
  assert.equal(restored.tasks[0].unit, fresh.tasks[0].unit);
  assert.equal(restored.tasks[0].reward, fresh.tasks[0].reward);

  assert.deepEqual(Core.ensureDailyState(edited, '2026-12-27'), Core.ensureDailyState(null, '2026-12-27'), 'cross-day regenerates');
  assert.deepEqual(Core.ensureDailyState({ date: key, tasks: 'broken' }, key), Core.ensureDailyState(null, key));
  assert.deepEqual(Core.ensureDailyState({ date: key, tasks: [fresh.tasks[0]] }, key), Core.ensureDailyState(null, key));

  // Metric recording: max vs sum, cap at target, idempotent reward, classic mode not advancing directorOnly
  const defOf = (m) => Core.DAILY_TASK_DEFS.find((d) => d.metric === m);
  const mkTask = (m) => {
    const d = defOf(m);
    return { ...d, progress: 0, completed: false, rewarded: false };
  };
  const state = {
    date: key,
    tasks: [mkTask('run_distance'), mkTask('near_miss'), mkTask('skill_use')],
  };
  const stateSnap = clone(state);

  // directorOnly in classic mode not advanced
  const cl = Core.recordDailyMetric(state, 'skill_use', 4, 'classic');
  assert.deepEqual(cl.newlyCompleted, []);
  assert.equal(cl.state.tasks[2].progress, 0);
  assert.equal(cl.state.tasks[2].completed, false);

  // directorOnly in director mode advances & rewards once
  const dA = Core.recordDailyMetric(state, 'skill_use', 2, 'director');
  assert.equal(dA.state.tasks[2].progress, 2);
  assert.equal(dA.state.tasks[2].completed, false);
  assert.deepEqual(dA.newlyCompleted, []);
  const dB = Core.recordDailyMetric(dA.state, 'skill_use', 2, 'director');
  assert.equal(dB.state.tasks[2].progress, 4);
  assert.equal(dB.state.tasks[2].completed, true);
  assert.equal(dB.state.tasks[2].rewarded, true);
  assert.deepEqual(dB.newlyCompleted, [{ id: dB.state.tasks[2].id, reward: 40 }]);
  const dC = Core.recordDailyMetric(dB.state, 'skill_use', 10, 'director');
  assert.deepEqual(dC.newlyCompleted, []);
  assert.equal(dC.state.tasks[2].progress, 4, 'completed task progress no longer changes');
  assert.deepEqual(dC.state, dB.state);

  // max aggregation
  const m1 = Core.recordDailyMetric(state, 'run_distance', 600, 'classic');
  assert.equal(m1.state.tasks[0].progress, 600);
  const m2 = Core.recordDailyMetric(m1.state, 'run_distance', 400, 'classic');
  assert.equal(m2.state.tasks[0].progress, 600, 'max aggregation keeps highest');
  const m3 = Core.recordDailyMetric(m2.state, 'run_distance', 1500, 'classic');
  assert.equal(m3.state.tasks[0].progress, 1000, 'capped at target');
  assert.deepEqual(m3.newlyCompleted, [{ id: m3.state.tasks[0].id, reward: 30 }]);

  // sum aggregation caps at target
  const n1 = Core.recordDailyMetric(state, 'near_miss', 5, 'classic');
  const n2 = Core.recordDailyMetric(n1.state, 'near_miss', 5, 'director');
  assert.equal(n2.state.tasks[1].progress, 10);
  const n3 = Core.recordDailyMetric(n2.state, 'near_miss', 7, 'director');
  assert.equal(n3.state.tasks[1].progress, 12, 'sum capped at target');
  assert.deepEqual(n3.newlyCompleted, [{ id: n3.state.tasks[1].id, reward: 30 }]);

  assert.deepEqual(state, stateSnap, 'recordDailyMetric does not mutate input dailyState');
});
