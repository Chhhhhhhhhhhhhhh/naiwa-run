import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import vm from 'node:vm';
import { performance } from 'node:perf_hooks';

const require = createRequire(import.meta.url);
const trackSafetyPath = require.resolve('../track-safety.js');
const TrackSafety = require('../track-safety.js');
const { rectsOverlap, hasGroundPath, filterSolidPlan } = TrackSafety;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

// Independent reference overlap formula (does not call TrackSafety.rectsOverlap).
function overlapRef(a, b) {
  return a.minX < b.maxX && b.minX < a.maxX && a.minTrackPos < b.maxTrackPos && b.minTrackPos < a.maxTrackPos;
}

function bodyRect(c) {
  return { minX: c.wx - 1.28, maxX: c.wx + 1.28, minTrackPos: c.trackPos - 1.5, maxTrackPos: c.trackPos + 1.5 };
}

function expandedFootprintRect(c) {
  return { minX: c.wx - 1.8, maxX: c.wx + 1.8, minTrackPos: c.trackPos - 7, maxTrackPos: c.trackPos + 7 };
}

function openLaneRect(openLane, distance, horizon = 85) {
  return {
    minX: openLane - 1.45,
    maxX: openLane + 1.45,
    minTrackPos: distance - 2,
    maxTrackPos: distance + horizon,
  };
}

test('benchmark: 1000 typical single-candidate filterSolidPlan and hasGroundPath calls < 3000ms', { timeout: 120000 }, (t) => {
  // Run first (clean heap, no multi-MB fuzz garbage collecting mid-measurement); warm JIT before timing.
  const distance = 1000;
  const horizon = 85;
  const protectedRects = [{ minX: -1.45, maxX: 1.45, minTrackPos: distance + 110, maxTrackPos: distance + 150 }];
  const existingSolidRects = [{ minX: -1.1, maxX: 1.1, minTrackPos: distance + 170, maxTrackPos: distance + 185 }];
  const laneX = [-2.4, 0, 2.4];
  const speeds = [13, 21, 27, 34.5];

  for (let i = 0; i < 300; i++) {
    filterSolidPlan({
      candidates: [{ wx: (i % 3 - 1) * 2.4, trackPos: distance + 30 + (i % 20) }],
      fromPx: 0,
      distance,
      speed: 21,
      horizon,
      protectedRects,
      existingSolidRects,
      laneX,
    });
    hasGroundPath({ solids: [{ wx: 0, trackPos: distance + 40 }], fromPx: 0, distance, speed: 21, horizon, laneX });
  }

  const filterBatches = [];
  const bfsBatches = [];
  for (let batch = 0; batch < 3; batch++) {
    let acceptedCount = 0;
    const t0 = performance.now();
    for (let i = 0; i < 1000; i++) {
      const candidate = { wx: ((i % 3) - 1) * 2.4, trackPos: distance + 25 + (i % 35) };
      const res = filterSolidPlan({
        candidates: [candidate],
        fromPx: laneX[i % 3],
        distance,
        speed: speeds[i % speeds.length],
        horizon,
        protectedRects,
        existingSolidRects,
        laneX,
      });
      acceptedCount += res.length;
    }
    filterBatches.push(performance.now() - t0);
    assert.equal(acceptedCount, 1000, 'all typical single candidates pass geometry & BFS');

    const t1 = performance.now();
    let trueCount = 0;
    for (let i = 0; i < 1000; i++) {
      const solids = [{ wx: ((i % 3) - 1) * 2.4, trackPos: distance + 25 + (i % 35) }];
      if (hasGroundPath({ solids, fromPx: laneX[i % 3], distance, speed: speeds[i % speeds.length], horizon, laneX })) trueCount++;
    }
    bfsBatches.push(performance.now() - t1);
    assert.equal(trueCount, 1000);
  }

  const minFilter = Math.min(...filterBatches);
  const minBfs = Math.min(...bfsBatches);
  t.diagnostic(
    `1000 filterSolidPlan ms [batches]: ${filterBatches.map((x) => x.toFixed(1)).join(', ')} (min ${minFilter.toFixed(1)}); ` +
    `1000 hasGroundPath ms: ${bfsBatches.map((x) => x.toFixed(1)).join(', ')} (min ${minBfs.toFixed(1)})`,
  );
  assert.ok(minFilter < 3000, `1000 filterSolidPlan calls took min ${minFilter.toFixed(1)}ms (budget 3000ms)`);
  assert.ok(minBfs < 3000, `1000 hasGroundPath calls took min ${minBfs.toFixed(1)}ms (budget 3000ms)`);
});

test('exports: CommonJS module.exports, window.TrackSafety, and zero top-level leaks in VM', () => {
  assert.equal(typeof rectsOverlap, 'function');
  assert.equal(typeof hasGroundPath, 'function');
  assert.equal(typeof filterSolidPlan, 'function');
  assert.deepEqual(Object.keys(TrackSafety).sort(), ['filterSolidPlan', 'hasGroundPath', 'rectsOverlap']);
  assert.equal(globalThis.TrackSafety, undefined);

  const code = fs.readFileSync(trackSafetyPath, 'utf8');

  const browserSandbox = { window: {} };
  vm.runInNewContext(code, browserSandbox, { filename: 'track-safety.js' });
  assert.ok(browserSandbox.window.TrackSafety, 'window.TrackSafety attached in browser-like sandbox');
  assert.equal(typeof browserSandbox.window.TrackSafety.hasGroundPath, 'function');
  assert.equal(typeof browserSandbox.window.TrackSafety.filterSolidPlan, 'function');
  assert.equal(typeof browserSandbox.window.TrackSafety.rectsOverlap, 'function');
  for (const leaked of ['TrackSafety', 'rectsOverlap', 'hasGroundPath', 'filterSolidPlan', 'dt', 'steps']) {
    assert.equal(leaked in browserSandbox, false, `top-level global leaked: ${leaked}`);
  }
  assert.deepEqual(Object.keys(browserSandbox), ['window']);

  const dualSandbox = { window: {}, module: { exports: {} } };
  vm.runInNewContext(code, dualSandbox, { filename: 'track-safety.js' });
  assert.ok(dualSandbox.module.exports);
  assert.equal(dualSandbox.window.TrackSafety, dualSandbox.module.exports);
});

test('rectsOverlap: half-open boundaries, touching edges false, overlap true, symmetric', () => {
  const base = { minX: 0, maxX: 2, minTrackPos: 10, maxTrackPos: 14 };
  assert.equal(rectsOverlap(base, { minX: 1, maxX: 3, minTrackPos: 11, maxTrackPos: 15 }), true);
  assert.equal(rectsOverlap(base, { minX: -1, maxX: 1, minTrackPos: 9, maxTrackPos: 11 }), true);
  assert.equal(rectsOverlap(base, base), true);
  assert.equal(rectsOverlap(base, { minX: -5, maxX: 5, minTrackPos: 0, maxTrackPos: 30 }), true); // containment

  // Touching edges / faces: half-open intervals do not intersect.
  const touchingCases = [
    { minX: 2, maxX: 4, minTrackPos: 10, maxTrackPos: 14 }, // right edge == left edge
    { minX: -2, maxX: 0, minTrackPos: 10, maxTrackPos: 14 }, // left edge == right edge
    { minX: 0, maxX: 2, minTrackPos: 14, maxTrackPos: 20 }, // track touch maxTrackPos
    { minX: 0, maxX: 2, minTrackPos: 5, maxTrackPos: 10 }, // track touch minTrackPos
    { minX: 2, maxX: 4, minTrackPos: 14, maxTrackPos: 20 }, // corner touch
  ];
  for (const other of touchingCases) {
    assert.equal(rectsOverlap(base, other), false, JSON.stringify(other));
    assert.equal(rectsOverlap(other, base), false, `symmetric ${JSON.stringify(other)}`);
  }
  assert.equal(rectsOverlap(base, { minX: 2 - 1e-9, maxX: 4, minTrackPos: 10, maxTrackPos: 14 }), true);
});

test('hasGroundPath: full-width static wall returns false from every start lane', () => {
  const distance = 100;
  const laneWalls = [
    [-2.0, 0, 2.0],
    [-1.3, 0, 1.3],
  ];
  for (const wxList of laneWalls) {
    const solids = wxList.map((wx) => ({ type: 'ironbox', wx, trackPos: distance + 30 }));
    for (const fromPx of [-2.4, 0, 2.4]) {
      assert.equal(hasGroundPath({ solids, fromPx, distance, speed: 20 }), false, `wall ${wxList} fromPx=${fromPx}`);
    }
  }
  // Also a wall at +25m within collision horizon.
  const wall25 = [-2, 0, 2].map((wx) => ({ wx, trackPos: distance + 25 }));
  assert.equal(hasGroundPath({ solids: wall25, fromPx: 0, distance, speed: 20 }), false);
});

test('hasGroundPath: 2-lane block leaving an open lane returns true (incl. lane change from center)', () => {
  const distance = 100;
  // Brief case: wx -1.3, 0 leaves right lane open with start at 2.4.
  assert.equal(
    hasGroundPath({
      solids: [{ wx: -1.3, trackPos: distance + 30 }, { wx: 0, trackPos: distance + 30 }],
      fromPx: 2.4,
      distance,
      speed: 20,
    }),
    true,
  );
  // Right lane open from center start: BFS actively changes lane to escape.
  assert.equal(
    hasGroundPath({
      solids: [{ wx: -2.4, trackPos: distance + 30 }, { wx: 0, trackPos: distance + 30 }],
      fromPx: 0,
      distance,
      speed: 20,
    }),
    true,
  );
  // Left lane open from left start.
  assert.equal(
    hasGroundPath({
      solids: [{ wx: 0, trackPos: distance + 30 }, { wx: 2.0, trackPos: distance + 30 }],
      fromPx: -2.4,
      distance,
      speed: 20,
    }),
    true,
  );
  assert.equal(hasGroundPath({ solids: [], fromPx: 0, distance, speed: 20 }), true);
});

test('hasGroundPath: t=0 start collision check and exact half-open boundaries', () => {
  const distance = 100;
  // Immediate collision at start position even when other lanes look open.
  assert.equal(hasGroundPath({ solids: [{ wx: 0.2, trackPos: distance + 1.49 }], fromPx: 0, distance, speed: 20 }), false);
  assert.equal(hasGroundPath({ solids: [{ wx: -0.2, trackPos: distance - 1.49 }], fromPx: 0, distance, speed: 20 }), false);
  // Lateral boundary |wx - fromPx| === 1.28 is NOT a collision (< 1.28 strict).
  assert.equal(
    hasGroundPath({ solids: [{ wx: 1.28, trackPos: distance }], fromPx: 0, distance, speed: 20, horizon: 0 }),
    true,
  );
  assert.equal(
    hasGroundPath({ solids: [{ wx: 1.279, trackPos: distance }], fromPx: 0, distance, speed: 20, horizon: 0 }),
    false,
  );
  // Longitudinal boundary |trackPos - distance| === 1.5 is NOT a collision.
  assert.equal(
    hasGroundPath({ solids: [{ wx: 0, trackPos: distance + 1.5 }], fromPx: 0, distance, speed: 20, horizon: 0 }),
    true,
  );
  assert.equal(
    hasGroundPath({ solids: [{ wx: 0, trackPos: distance + 1.499 }], fromPx: 0, distance, speed: 20, horizon: 0 }),
    false,
  );
});

test('hasGroundPath: moveSpeed oncoming solids change true (static) to false (moving)', () => {
  const distance = 100;
  // Wall at +110m is beyond the 85m horizon at speed 20 (max simulated distance 85m -> max pDist = 185 < 210).
  const staticWall = [-2.0, 0, 2.0].map((wx) => ({ wx, trackPos: distance + 110 }));
  assert.equal(hasGroundPath({ solids: staticWall, fromPx: 0, distance, speed: 20, horizon: 85 }), true);
  const zeroMoveWall = staticWall.map((s) => ({ ...s, moveSpeed: 0 }));
  assert.equal(hasGroundPath({ solids: zeroMoveWall, fromPx: 0, distance, speed: 20, horizon: 85 }), true);

  // Same geometry with oncoming moveSpeed=15: closing speed = 20 + 15 = 35 m/s.
  // Relative gap = 110 - 35*t; at k=63 (t=3.15s) gap = -0.25 (|gap| < 1.5) and lateral intervals cover [-2.4, 2.4].
  const oncomingWall = staticWall.map((s) => ({ ...s, moveSpeed: 15 }));
  assert.equal(hasGroundPath({ solids: oncomingWall, fromPx: 0, distance, speed: 20, horizon: 85 }), false);

  // Sign convention: moveSpeed < 0 moves forward away from player (trackPos - moveSpeed*t grows).
  const horizonEdgeStatic = [-2.0, 0, 2.0].map((wx) => ({ wx, trackPos: distance + 85 }));
  assert.equal(hasGroundPath({ solids: horizonEdgeStatic, fromPx: 0, distance, speed: 20, horizon: 85 }), false);
  const recedingEdge = horizonEdgeStatic.map((s) => ({ ...s, moveSpeed: -10 }));
  assert.equal(hasGroundPath({ solids: recedingEdge, fromPx: 0, distance, speed: 20, horizon: 85 }), true);
});

test('hasGroundPath: moveSpeed timing intercepts all lanes before lateral escape (non-t0)', () => {
  // trackPos = distance + 3, wx = 0, moveSpeed = 20 at speed = 20:
  // t=0 gap = 3 (not < 1.5). At k=1 (t=0.05) box z = 102, player pDist = 101 (gap 1 < 1.5) and all 3 targets
  // land at px in {-1.0153, 0, 1.0153} all within |wx - px| < 1.28 -> layer 1 empty.
  const moving = { wx: 0, trackPos: 103, moveSpeed: 20 };
  assert.equal(hasGroundPath({ solids: [moving], fromPx: 0, distance: 100, speed: 20 }), false);
  // Same box without moveSpeed arrives later, giving time to move beyond 1.28m laterally -> survives.
  const staticSame = { wx: 0, trackPos: 103 };
  assert.equal(hasGroundPath({ solids: [staticSame], fromPx: 0, distance: 100, speed: 20 }), true);
});

test('hasGroundPath: exact steps formula covers full horizon at low speed 8m/s and respects horizon cap', () => {
  const distance = 100;
  // At speed 8: steps = ceil(85 / (8 * 0.05)) = 213 -> simulated distance = 213 * 0.4 = 85.2m >= 85m.
  const wallAt80 = [-2, 0, 2].map((wx) => ({ wx, trackPos: distance + 80 }));
  assert.equal(hasGroundPath({ solids: wallAt80, fromPx: 0, distance, speed: 8, horizon: 85 }), false);
  // A 6s naive cap (120 steps -> 48m) would miss the wall at 80m; also horizon=30 stops before 80m.
  assert.equal(hasGroundPath({ solids: wallAt80, fromPx: 0, distance, speed: 8, horizon: 30 }), true);
});

test('hasGroundPath: >300 bucket layer truncation and extreme laneX fallback are deterministic', () => {
  const distance = 100;
  // Wide laneX [-40, 0, 40] spreads transient reachable px over >300 distinct (lane, round(px*8)) buckets.
  const wideOpts = { solids: [], fromPx: 0, distance, speed: 20, laneX: [-40, 0, 40] };
  assert.equal(hasGroundPath(wideOpts), true);
  assert.equal(hasGroundPath(wideOpts), true);
  // With obstacles pruning branches around wide buckets, repeated calls remain deterministic.
  const prunedOpts = {
    solids: [{ wx: -20, trackPos: distance + 30 }, { wx: 20, trackPos: distance + 32 }, { wx: 0, trackPos: distance + 50 }],
    fromPx: 0,
    distance,
    speed: 20,
    laneX: [-40, 0, 40],
  };
  const r1 = hasGroundPath(prunedOpts);
  assert.equal(typeof r1, 'boolean');
  assert.equal(hasGroundPath(prunedOpts), r1);

  // Extremely wide laneX exceeds stamp-table memory budget -> string-key fallback path executes.
  const hugeLaneX = [-300000, 0, 300000];
  assert.equal(hasGroundPath({ solids: [{ wx: 0, trackPos: 130 }], fromPx: 0, distance, speed: 20, laneX: hugeLaneX }), true);
});

test('hasGroundPath: monotonicity property on 5000 seeded random solid sets', { timeout: 300000 }, () => {
  const rand = mulberry32(0x5EED2026);
  const distance = 1000;
  let falseBase = 0;
  let trueBase = 0;

  for (let i = 0; i < 5000; i++) {
    const fromPx = -2.4 + rand() * 4.8;
    const speeds = [6, 8, 13, 21, 27, 34.5];
    const speed = speeds[Math.floor(rand() * speeds.length)];
    const horizon = rand() < 0.8 ? 85 : 40 + rand() * 45;
    const solids = [];
    const mode = i % 3;
    if (mode === 0) {
      // Wall-heavy generator so many sets genuinely block all paths (non-vacuous false cases).
      const walls = 1 + Math.floor(rand() * 3);
      for (let w = 0; w < walls; w++) {
        const basePos = distance + 8 + rand() * (horizon - 8);
        const offsets = rand() < 0.5 ? [-2.0, 0, 2.0] : [-1.3, 0, 1.3, -3.2];
        for (const off of offsets) {
          if (rand() < 0.85) {
            const item = { wx: off + (rand() - 0.5) * 0.4, trackPos: basePos + (rand() - 0.5) * 3 };
            if (rand() < 0.25) item.moveSpeed = rand() * 20;
            solids.push(item);
          }
        }
      }
    } else if (mode === 1) {
      const n = Math.floor(rand() * 14);
      for (let s = 0; s < n; s++) {
        const item = { wx: -3 + rand() * 6, trackPos: distance - 2 + rand() * 97 };
        if (rand() < 0.15) item.moveSpeed = -10 + rand() * 30;
        solids.push(item);
      }
    } else {
      const n = Math.floor(rand() * 10);
      for (let s = 0; s < n; s++) {
        const lanePick = [-2.4, 0, 2.4][Math.floor(rand() * 3)];
        const item = { wx: lanePick + (rand() - 0.5) * 1.2, trackPos: distance + 4 + rand() * (horizon - 4) };
        if (rand() < 0.4) item.moveSpeed = -8 + rand() * 28;
        solids.push(item);
      }
    }

    const snapshot = JSON.stringify(solids);
    const baseOpts = { solids, fromPx, distance, speed, horizon };
    const baseResult = hasGroundPath(baseOpts);
    assert.equal(JSON.stringify(solids), snapshot, 'hasGroundPath must not mutate solids');
    assert.equal(hasGroundPath(baseOpts), baseResult, 'deterministic repeated call');

    if (!baseResult) {
      falseBase++;
      const extra = {
        wx: -3 + rand() * 6,
        trackPos: distance - 2 + rand() * (horizon + 12),
      };
      if (rand() < 0.2) extra.moveSpeed = -5 + rand() * 25;
      const withExtra = hasGroundPath({ ...baseOpts, solids: [...solids, extra] });
      assert.equal(withExtra, false, `monotonicity violated at case ${i}: adding extra opened a blocked path`);
    } else {
      trueBase++;
    }
  }
  assert.ok(falseBase >= 300, `expected substantial false base cases, got ${falseBase}`);
  assert.ok(trueBase >= 100, `expected some true base cases, got ${trueBase}`);
});

test('filterSolidPlan: protectedRects body overlap & half-open touching boundary', () => {
  const distance = 100;
  const protectedRects = [{ minX: -1.28, maxX: 1.28, minTrackPos: 140, maxTrackPos: 180 }];
  const inside = { type: 'ironbox', wx: 0, trackPos: 150 };
  const bodyOverlapLeft = { type: 'ironbox', wx: -2.0, trackPos: 150 }; // body [-3.28, -0.72] overlaps [-1.28, 1.28]
  const touchRight = { type: 'ironbox', wx: 2.56, trackPos: 150 }; // body minX = 1.28 == protected maxX -> no overlap
  const overlapRight = { type: 'ironbox', wx: 2.55, trackPos: 150 }; // body minX = 1.27 < 1.28 -> overlaps
  const candidates = [inside, touchRight, bodyOverlapLeft, overlapRight];

  const accepted = filterSolidPlan({
    candidates,
    fromPx: 0,
    distance,
    speed: 20,
    protectedRects,
  });
  assert.deepEqual(accepted, [touchRight]);
  assert.equal(accepted[0], touchRight);
});

test('filterSolidPlan: current openLane full-window rect excludes all ironboxes in that lane (all 3 lanes -> [])', () => {
  const distance = 100;
  const horizon = 85;
  const openLane = -2.4;
  const corridor = openLaneRect(openLane, distance, horizon);
  const candidates = [];
  for (let p = distance; p <= distance + horizon; p += 10) {
    for (const wx of [-2.4, -2.0, -1.3, 0, 2.4]) {
      candidates.push({ type: 'ironbox', wx, trackPos: p });
    }
  }
  const accepted = filterSolidPlan({
    candidates,
    fromPx: 0,
    distance,
    speed: 20,
    horizon,
    protectedRects: [corridor],
  });
  for (const c of accepted) {
    assert.equal(overlapRef(bodyRect(c), corridor), false, `accepted ironbox intrudes openLane corridor: ${JSON.stringify(c)}`);
  }
  const openLaneAccepted = accepted.filter((c) => Math.abs(c.wx - openLane) < 1.28);
  assert.equal(openLaneAccepted.length, 0, 'openLane itself must have zero accepted ironboxes');
  assert.ok(accepted.length > 0, 'non-corridor lanes can still receive ironboxes');

  // All 3 lanes protected across the full window -> empty array, no throw.
  const allProtected = [-2.4, 0, 2.4].map((x) => openLaneRect(x, distance, horizon));
  const allCandidates = [];
  for (const wx of [-2.4, 0, 2.4]) {
    for (let p = distance; p < distance + horizon; p += 9) allCandidates.push({ wx, trackPos: p });
  }
  assert.deepEqual(
    filterSolidPlan({ candidates: allCandidates, fromPx: 0, distance, speed: 21, horizon, protectedRects: allProtected }),
    [],
  );
});

test('filterSolidPlan: existingSolidRects footprint convention and exact 1.8m / 7m margins', () => {
  const distance = 100;
  // Candidate at wx=2.4, trackPos=150 -> body [1.12,3.68]x[148.5,151.5], expanded [0.6,4.2]x[143,157].
  const baseC = { type: 'ironbox', wx: 2.4, trackPos: 150 };

  // Longitudinal boundary: expanded maxTrackPos = 157 == existing.minTrackPos -> touching (false), not overlapping.
  const touchFront = { minX: 1.3, maxX: 3.5, minTrackPos: 157, maxTrackPos: 168 };
  assert.deepEqual(
    filterSolidPlan({ candidates: [baseC], fromPx: 0, distance, speed: 20, existingSolidRects: [touchFront] }),
    [baseC],
  );
  const overlapFront = { minX: 1.3, maxX: 3.5, minTrackPos: 156.99, maxTrackPos: 168 };
  assert.deepEqual(
    filterSolidPlan({ candidates: [baseC], fromPx: 0, distance, speed: 20, existingSolidRects: [overlapFront] }),
    [],
  );

  // Lateral boundary: expanded maxX = 4.2 == existing.minX -> touching (false).
  const touchLateral = { minX: 4.2, maxX: 6, minTrackPos: 145, maxTrackPos: 155 };
  assert.deepEqual(
    filterSolidPlan({ candidates: [baseC], fromPx: 0, distance, speed: 20, existingSolidRects: [touchLateral] }),
    [baseC],
  );
  const overlapLateral = { minX: 4.19, maxX: 6, minTrackPos: 145, maxTrackPos: 155 };
  assert.deepEqual(
    filterSolidPlan({ candidates: [baseC], fromPx: 0, distance, speed: 20, existingSolidRects: [overlapLateral] }),
    [],
  );

  // Real object footprint convention check: truck body wx=2.4±1.1, front/back track bounds [130, 145].
  const truckFootprint = { minX: 2.4 - 1.1, maxX: 2.4 + 1.1, minTrackPos: 130, maxTrackPos: 145 };
  const insideTruck = { wx: 2.4, trackPos: 138 }; // directly overlapping footprint -> expanded overlaps
  const tooCloseFront = { wx: 2.4, trackPos: 150 }; // gap 5m from footprint edge -> expanded [143,157] overlaps [130,145]
  const clearBehind = { wx: 2.4, trackPos: 123 }; // expanded [116,130] touches footprint at 130 -> allowed
  assert.deepEqual(
    filterSolidPlan({ candidates: [insideTruck, tooCloseFront, clearBehind], fromPx: 0, distance, speed: 20, existingSolidRects: [truckFootprint] }),
    [clearBehind],
  );
});

test('filterSolidPlan: spacing <3.6 lateral AND <12m longitudinal rejects; exact boundaries pass', () => {
  const distance = 100;
  // Same lane <12m apart -> second rejected.
  const a1 = { wx: -2.4, trackPos: 110 };
  const a2SameLane = { wx: -2.4, trackPos: 118 };
  assert.deepEqual(filterSolidPlan({ candidates: [a1, a2SameLane], fromPx: 2.4, distance, speed: 20 }), [a1]);

  // Adjacent offset <3.6m lateral (1.9m) and <12m longitudinal -> rejected (prevents staggered double walls).
  const a2NearLateral = { wx: -0.5, trackPos: 118 };
  assert.deepEqual(filterSolidPlan({ candidates: [a1, a2NearLateral], fromPx: 2.4, distance, speed: 20 }), [a1]);

  // |Δwx| = 4.8 >= 3.6 (outer lanes) at same trackPos: passes rule 3 and leaves center lane open -> both accepted.
  const outerL = { wx: -2.4, trackPos: 110 };
  const outerR = { wx: 2.4, trackPos: 110 };
  assert.deepEqual(filterSolidPlan({ candidates: [outerL, outerR], fromPx: 0, distance, speed: 20 }), [outerL, outerR]);

  // |ΔtrackPos| === 12 exact boundary -> passes rule 3 (< 12 strict) and left lane clear from right start -> both accepted.
  const sameLane12 = { wx: -2.4, trackPos: 122 };
  assert.deepEqual(filterSolidPlan({ candidates: [a1, sameLane12], fromPx: 2.4, distance, speed: 20 }), [a1, sameLane12]);

  // |Δwx| === 3.6 exact IEEE-754 boundary at same trackPos -> passes rule 3; center px=0 clears both by >=1.6 -> both accepted.
  const latBoundaryL = { wx: -2, trackPos: 160 };
  const latBoundaryR = { wx: 1.6, trackPos: 160 }; // 1.6 - (-2) === 3.6 exactly in float64
  assert.equal(Math.abs(latBoundaryR.wx - latBoundaryL.wx), 3.6);
  assert.deepEqual(filterSolidPlan({ candidates: [latBoundaryL, latBoundaryR], fromPx: 0, distance, speed: 20 }), [latBoundaryL, latBoundaryR]);
});

test('filterSolidPlan: rule 4 BFS rejects ground-unsolvable candidates while rules 1-3 pass', () => {
  // Empty protectedRects/existingSolidRects and 1 candidate -> rules 1, 2, 3 all trivially pass.
  // (a) Near-start candidate colliding at t=0 is rejected by hasGroundPath rule 4.
  const startHit = { wx: 0.5, trackPos: 100.2 };
  const startSafe = { wx: 1.3, trackPos: 100.2 };
  assert.deepEqual(filterSolidPlan({ candidates: [startHit], fromPx: 0, distance: 100, speed: 20 }), []);
  assert.deepEqual(filterSolidPlan({ candidates: [startSafe], fromPx: 0, distance: 100, speed: 20 }), [startSafe]);

  // (b) Non-t0 dynamic candidate: static passes BFS and filterSolidPlan; with moveSpeed BFS blocks all lanes at k=1.
  const cStatic = { type: 'ironbox', wx: 0, trackPos: 103 };
  const cMove = { type: 'ironbox', wx: 0, trackPos: 103, moveSpeed: 20 };
  assert.deepEqual(filterSolidPlan({ candidates: [cStatic], fromPx: 0, distance: 100, speed: 20 }), [cStatic]);
  assert.deepEqual(filterSolidPlan({ candidates: [cMove], fromPx: 0, distance: 100, speed: 20 }), []);
});

test('filterSolidPlan: preserves input order and original object references; pure & frozen-input safe', () => {
  const distance = 100;
  const candidates = [
    { type: 'ironbox', wx: 2.4, trackPos: 125, tag: 'first', meta: { a: 1 } },
    { type: 'ironbox', wx: 0, trackPos: 140, tag: 'second', meta: { b: 2 } },
    { type: 'ironbox', wx: -2.4, trackPos: 155, tag: 'third', meta: { c: 3 } },
    { type: 'ironbox', wx: 2.4, trackPos: 130, tag: 'too-close-to-first', meta: { d: 4 } },
  ];
  const expectedPicks = [candidates[0], candidates[1], candidates[2]];
  deepFreeze(candidates);
  const protectedRects = deepFreeze([{ minX: 100, maxX: 101, minTrackPos: 1, maxTrackPos: 2 }]);
  const existingSolidRects = deepFreeze([{ minX: 200, maxX: 201, minTrackPos: 1, maxTrackPos: 2 }]);
  const laneX = deepFreeze([-2.4, 0, 2.4]);

  const snapshot = JSON.stringify(candidates);
  const accepted = filterSolidPlan({
    candidates,
    fromPx: 0,
    distance,
    speed: 20,
    protectedRects,
    existingSolidRects,
    laneX,
  });
  assert.notEqual(accepted, candidates, 'returns a fresh array');
  assert.deepEqual(accepted, expectedPicks);
  assert.equal(accepted[0], candidates[0]);
  assert.equal(accepted[1], candidates[1]);
  assert.equal(accepted[2], candidates[2]);
  assert.equal(JSON.stringify(candidates), snapshot, 'candidate objects unmodified');
  assert.deepEqual(candidates[0].meta, { a: 1 });
  assert.equal(accepted.every((c) => c.tag !== 'too-close-to-first'), true);
  // Duplicate input reference still returns original references and respects pairwise rule on accepted.
  const dupA = { wx: -2.4, trackPos: 130 };
  const dupB = { wx: 2.4, trackPos: 130 };
  const dupResult = filterSolidPlan({ candidates: [dupA, dupB, dupB], fromPx: 0, distance, speed: 20 });
  for (const item of dupResult) assert.ok(item === dupA || item === dupB);

  // Deep-freeze hasGroundPath inputs too.
  const solidsFrozen = deepFreeze([{ wx: -1.3, trackPos: 130 }, { wx: 0, trackPos: 130, moveSpeed: 0 }]);
  assert.equal(hasGroundPath({ solids: solidsFrozen, fromPx: 2.4, distance, speed: 20, laneX }), true);
});

test('filterSolidPlan: 10,000 seeded random waves fuzz corridor/existing/spacing/reference/path invariants', { timeout: 300000 }, () => {
  const rand = mulberry32(0xC0FFEE10);
  const speeds = [13, 21, 27, 34.5];
  let totalCandidates = 0;
  let acceptedTotal = 0;
  let rejectedTotal = 0;
  let pathCheckedTrue = 0;

  for (let iter = 0; iter < 10000; iter++) {
    const speed = speeds[iter % speeds.length];
    const distance = 500 + rand() * 4000;
    const horizon = 85;
    const fromPx = [-2.4, -1.2, 0, 1.2, 2.4][Math.floor(rand() * 5)];
    const openLane = [-2.4, 0, 2.4][Math.floor(rand() * 3)];
    const laneX = [-2.4, 0, 2.4];

    const protectedRects = [openLaneRect(openLane, distance, horizon)];
    // Occasionally add historical reserved-lane windows or base-obstacle action corridors.
    const extraProtected = Math.floor(rand() * 3);
    for (let p = 0; p < extraProtected; p++) {
      const rx = [-2.4, 0, 2.4][Math.floor(rand() * 3)];
      const start = distance + (rand() - 0.2) * 60;
      const len = 18 + rand() * 40;
      protectedRects.push({ minX: rx - 1.45, maxX: rx + 1.45, minTrackPos: start, maxTrackPos: start + len });
    }

    // Existing solid footprints (wx ± halfWidth and front/back trackPos bounds).
    const existingSolidRects = [];
    const nExisting = Math.floor(rand() * 4);
    for (let e = 0; e < nExisting; e++) {
      const ewx = [-2.4, 0, 2.4][Math.floor(rand() * 3)] + (rand() - 0.5) * 0.4;
      const halfW = 1.0 + rand() * 0.6;
      const front = distance + rand() * 120;
      const back = front + 3 + rand() * 10;
      existingSolidRects.push({ minX: ewx - halfW, maxX: ewx + halfW, minTrackPos: Math.min(front, back), maxTrackPos: Math.max(front, back) });
    }

    const waveSize = 2 + Math.floor(rand() * 5); // 2..6 candidates per wave -> ~40,000 candidates total
    const candidates = [];
    for (let c = 0; c < waveSize; c++) {
      const onLane = rand() < 0.7;
      const wx = onLane ? [-2.4, 0, 2.4][Math.floor(rand() * 3)] + (rand() - 0.5) * 0.3 : -3 + rand() * 6;
      const trackPos = distance - 3 + rand() * (horizon + 25);
      candidates.push({ type: 'ironbox', wx, trackPos, id: iter * 10 + c });
    }
    totalCandidates += candidates.length;
    const snapshot = JSON.stringify(candidates);

    const accepted = filterSolidPlan({
      candidates,
      fromPx,
      distance,
      speed,
      horizon,
      protectedRects,
      existingSolidRects,
      laneX,
    });

    assert.ok(Array.isArray(accepted));
    acceptedTotal += accepted.length;
    rejectedTotal += candidates.length - accepted.length;

    // Order & original-reference subset via strictly increasing original indices.
    let lastIdx = -1;
    for (const item of accepted) {
      const idx = candidates.indexOf(item);
      assert.ok(idx > lastIdx, 'accepted items must be original references in input order');
      assert.equal(candidates[idx], item);
      lastIdx = idx;

      const body = bodyRect(item);
      for (const pr of protectedRects) {
        assert.equal(overlapRef(body, pr), false, 'accepted body overlaps protectedRect');
      }
      assert.equal(overlapRef(body, protectedRects[0]), false, 'accepted body overlaps openLane rect');

      const expanded = expandedFootprintRect(item);
      for (const er of existingSolidRects) {
        assert.equal(overlapRef(expanded, er), false, 'accepted expanded rect overlaps existing footprint');
      }
    }

    // Pairwise rule 3 among accepted.
    for (let i = 0; i < accepted.length; i++) {
      for (let j = i + 1; j < accepted.length; j++) {
        const close = Math.abs(accepted[i].wx - accepted[j].wx) < 3.6 && Math.abs(accepted[i].trackPos - accepted[j].trackPos) < 12;
        assert.equal(close, false, 'two accepted candidates violate spacing');
      }
    }

    // Final accepted ironbox set must be ground-path solvable from player position.
    assert.equal(hasGroundPath({ solids: accepted, fromPx, distance, speed, horizon, laneX }), true, `accepted set failed hasGroundPath at iter ${iter}`);
    pathCheckedTrue++;

    if (iter % 250 === 0) {
      assert.equal(JSON.stringify(candidates), snapshot, 'candidates mutated by filterSolidPlan');
      assert.equal(JSON.stringify(candidates), JSON.stringify(candidates.map((c) => ({ type: c.type, wx: c.wx, trackPos: c.trackPos, id: c.id }))), 'candidate shape unchanged');
    }
  }

  assert.equal(totalCandidates >= 10000, true);
  assert.equal(pathCheckedTrue, 10000);
  assert.ok(acceptedTotal > 2000, `expected non-trivial acceptances, got ${acceptedTotal}`);
  assert.ok(rejectedTotal > 2000, `expected non-trivial rejections, got ${rejectedTotal}`);
});
