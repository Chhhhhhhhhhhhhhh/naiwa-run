/* 奶娃快跑 · 铁箱可解性与地面安全走廊（时间分层可达性 BFS + 四层硬约束过滤） */
(() => {
  'use strict';

  const DT = 0.05;
  const LATERAL_ALPHA = 1 - Math.exp(-11 * DT);
  const MAX_STEPS = 300;
  const MAX_LAYER_KEYS = 300;
  const HIT_HALF_Z = 1.5;
  const HIT_HALF_X = 1.28;
  const BODY_HALF_X = 1.28;
  const BODY_HALF_Z = 1.5;
  const EXIST_MARGIN_X = 1.8;
  const EXIST_MARGIN_Z = 7;
  const PLAN_SPACING_X = 3.6;
  const PLAN_SPACING_Z = 12;
  const MAX_STAMP_CELLS = 4000000;
  const DEFAULT_LANE_X = Object.freeze([-2.4, 0, 2.4]);

  /**
   * 半开区间矩形相交判断：贴边相接（max === min）不算相交。
   * @param {{minX:number,maxX:number,minTrackPos:number,maxTrackPos:number}} a
   * @param {{minX:number,maxX:number,minTrackPos:number,maxTrackPos:number}} b
   * @returns {boolean}
   */
  function rectsOverlap(a, b) {
    return a.minX < b.maxX && b.minX < a.maxX && a.minTrackPos < b.maxTrackPos && b.minTrackPos < a.maxTrackPos;
  }

  /**
   * 地面可达性时间分层 BFS（纯函数，不修改入参）。
   * - 先检查 t=0 玩家起点 fromPx 在 distance 处是否已与实心障碍碰撞，碰撞则直接返回 false。
   * - dt = 0.05s，步数 steps = min(300, ceil(horizon / (max(speed, 6) * 0.05)))。
   * - 第 k 层（k = 1..steps）时刻 t = k*dt、玩家纵向里程 pDist = distance + speed*t；
   *   对每个可达状态 px 与目标车道索引 j 计算 nextPx = px + (laneX[j]-px)*(1-exp(-11*dt)) 并夹取到 [min(laneX), max(laneX)]。
   * - 碰撞判定（精确严格小于）：|(o.trackPos - (o.moveSpeed||0)*t) - pDist| < 1.5 且 |o.wx - nextPx| < 1.28 则丢弃该候选状态。
   * - 存活状态按 `${j}:${Math.round(nextPx*8)}` 去重并保留首个出现的 nextPx（Map/数组插入序保持首次出现顺序）。
   * - 单层去重桶数超过 300 时，按字符串键 `${j}:${bucket}` 字典序（UTF-16 码元序）排序后取前 300 个键，且下一层按该排序后的顺序迭代，
   *   因而键集合与迭代顺序都完全确定、与运行时无关。
   * - 任一层为空立即返回 false；跑满 steps 后层非空返回 true。
   * 性能说明（不改变任何数值运算顺序与判定结果）：
   * - 内层去重使用整数槽位 (j*span + (bucket-minBucket)) 配合 Int32Array 步序号标记替代字符串 Map，键等价类与首见顺序与字符串键完全一致；
   * - 纵向位置不依赖 nextPx，每步先筛出纵向处于碰撞窗内的实心障碍 wx 列表，避免在每个 (px, j) 上重复计算全部障碍的纵向距离；
   * - 对极端超宽 laneX 导致桶跨度超过内存预算的情况回退到字符串 Set/Map 路径，语义保持一致。
   *
   * @param {{solids?:Array<{wx:number,trackPos:number,moveSpeed?:number}>,fromPx:number,distance:number,speed:number,horizon?:number,laneX?:number[]}} opts
   * @returns {boolean}
   */
  function hasGroundPath({
    solids = [],
    fromPx = 0,
    distance = 0,
    speed = 0,
    horizon = 85,
    laneX = DEFAULT_LANE_X,
  } = {}) {
    const nSolids = solids ? solids.length : 0;
    const tpArr = new Float64Array(nSolids);
    const msArr = new Float64Array(nSolids);
    const wxArr = new Float64Array(nSolids);

    // t = 0：障碍纵向位置为 o.trackPos，玩家位置为 fromPx / distance。
    for (let i = 0; i < nSolids; i++) {
      const o = solids[i];
      const wx = o.wx;
      const tp = o.trackPos;
      if (Math.abs(tp - distance) < HIT_HALF_Z && Math.abs(wx - fromPx) < HIT_HALF_X) return false;
      tpArr[i] = tp;
      msArr[i] = o.moveSpeed || 0;
      wxArr[i] = o.wx;
    }

    const steps = Math.min(MAX_STEPS, Math.ceil(horizon / (Math.max(speed, 6) * DT)));
    if (steps < 1) return true;

    const nLanes = laneX.length;
    if (nLanes === 0) return false;

    let minX = Infinity;
    let maxX = -Infinity;
    for (let j = 0; j < nLanes; j++) {
      const x = laneX[j];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
    }

    const alpha = LATERAL_ALPHA;
    const actWx = new Float64Array(nSolids);
    // 层 0 单一初始状态 { px: fromPx, laneIdx: 距 fromPx 最近的 laneX 索引 }。
    // 因初始层只有 1 个元素，laneIdx 不会与其他状态合并桶，且下一层枚举全部目标车道 j，故层内只需保存 px。
    let layer = [fromPx];
    let nextArr = [];

    const minBucket = Math.floor(minX * 8) - 2;
    const maxBucket = Math.ceil(maxX * 8) + 2;
    const span = maxBucket - minBucket + 1;
    const useStampTable = Number.isFinite(span) && span > 0 && nLanes * span <= MAX_STAMP_CELLS;

    if (useStampTable) {
      const seenStamp = new Int32Array(nLanes * span);
      let nextIds = [];

      for (let k = 1; k <= steps; k++) {
        const t = k * DT;
        const pDist = distance + speed * t;
        let ac = 0;
        for (let i = 0; i < nSolids; i++) {
          if (Math.abs((tpArr[i] - msArr[i] * t) - pDist) < HIT_HALF_Z) actWx[ac++] = wxArr[i];
        }

        nextArr.length = 0;
        nextIds.length = 0;
        const len0 = layer.length;

        if (ac === 0) {
          for (let p = 0; p < len0; p++) {
            const px0 = layer[p];
            for (let j = 0; j < nLanes; j++) {
              let px = px0 + (laneX[j] - px0) * alpha;
              if (px < minX) px = minX;
              else if (px > maxX) px = maxX;
              const sIdx = j * span + (Math.round(px * 8) - minBucket);
              if (seenStamp[sIdx] !== k) {
                seenStamp[sIdx] = k;
                nextArr.push(px);
                nextIds.push(sIdx);
              }
            }
          }
        } else {
          for (let p = 0; p < len0; p++) {
            const px0 = layer[p];
            for (let j = 0; j < nLanes; j++) {
              let px = px0 + (laneX[j] - px0) * alpha;
              if (px < minX) px = minX;
              else if (px > maxX) px = maxX;
              let hit = false;
              for (let a = 0; a < ac; a++) {
                if (Math.abs(actWx[a] - px) < HIT_HALF_X) {
                  hit = true;
                  break;
                }
              }
              if (hit) continue;
              const sIdx = j * span + (Math.round(px * 8) - minBucket);
              if (seenStamp[sIdx] !== k) {
                seenStamp[sIdx] = k;
                nextArr.push(px);
                nextIds.push(sIdx);
              }
            }
          }
        }

        if (nextArr.length === 0) return false;

        if (nextArr.length > MAX_LAYER_KEYS) {
          const items = new Array(nextArr.length);
          for (let i = 0; i < nextArr.length; i++) {
            const sIdx = nextIds[i];
            const j = Math.floor(sIdx / span);
            const bucket = sIdx - j * span + minBucket;
            items[i] = { key: `${j}:${bucket}`, px: nextArr[i] };
          }
          items.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
          const kept = new Array(MAX_LAYER_KEYS);
          for (let i = 0; i < MAX_LAYER_KEYS; i++) kept[i] = items[i].px;
          nextArr = kept;
        }

        const tmp = layer;
        layer = nextArr;
        nextArr = tmp;
      }
      return layer.length > 0;
    }

    // 极端超宽 laneX 回退路径：直接使用 `${j}:${bucket}` 字符串键 Set/Map，语义完全等价。
    let seenSet = new Set();
    let nextKeys = [];
    for (let k = 1; k <= steps; k++) {
      const t = k * DT;
      const pDist = distance + speed * t;
      let ac = 0;
      for (let i = 0; i < nSolids; i++) {
        if (Math.abs((tpArr[i] - msArr[i] * t) - pDist) < HIT_HALF_Z) actWx[ac++] = wxArr[i];
      }
      seenSet.clear();
      nextArr.length = 0;
      nextKeys.length = 0;

      for (let p = 0; p < layer.length; p++) {
        const px0 = layer[p];
        for (let j = 0; j < nLanes; j++) {
          let px = px0 + (laneX[j] - px0) * alpha;
          if (px < minX) px = minX;
          else if (px > maxX) px = maxX;
          let hit = false;
          for (let a = 0; a < ac; a++) {
            if (Math.abs(actWx[a] - px) < HIT_HALF_X) {
              hit = true;
              break;
            }
          }
          if (hit) continue;
          const key = `${j}:${Math.round(px * 8)}`;
          if (!seenSet.has(key)) {
            seenSet.add(key);
            nextArr.push(px);
            nextKeys.push(key);
          }
        }
      }
      if (nextArr.length === 0) return false;
      if (nextArr.length > MAX_LAYER_KEYS) {
        const order = nextKeys.map((key, i) => ({ key, px: nextArr[i] }));
        order.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
        nextArr = new Array(MAX_LAYER_KEYS);
        for (let i = 0; i < MAX_LAYER_KEYS; i++) nextArr[i] = order[i].px;
      }
      const tmp = layer;
      layer = nextArr;
      nextArr = tmp;
    }
    return layer.length > 0;
  }

  /**
   * 铁箱候选四层硬约束逐个过滤（纯函数，不修改 candidates 或任何入参）。
   * 返回新数组，元素为 candidates 中原始对象引用（=== 相等）的子集，严格保持输入顺序。
   *
   * 对输入顺序中的每个候选 c：
   * 1. protectedRects 保护区：候选箱体矩形 body = { minX: c.wx-1.28, maxX: c.wx+1.28, minTrackPos: c.trackPos-1.5, maxTrackPos: c.trackPos+1.5 }
   *    不得与任何 protectedRects[i] 半开重叠（贴边 max === min 允许通过）。调用方（director.js）必须在 protectedRects 中包含
   *    当前 openLane 全窗口保护区 { minX: openLane-1.45, maxX: openLane+1.45, minTrackPos: distance-2, maxTrackPos: distance+horizon }
   *    以及历史保留车道对应区段与基础跳/滑动作保护区；本函数只按传入的 protectedRects 几何排除，hasGroundPath 本身不认识“保留走廊”。
   * 2. existingSolidRects 现有实体包络：
   *    候选扩展包络 expanded = { minX: c.wx-1.8, maxX: c.wx+1.8, minTrackPos: c.trackPos-7, maxTrackPos: c.trackPos+7 }
   *    不得与任何 existingSolidRects[i] 半开重叠。
   *    【重要约定】existingSolidRects 的每一项必须是现有非软障碍/货车自身的物体包络矩形 { minX, maxX, minTrackPos, maxTrackPos }
   *    （横向 wx ± halfWidth，纵向物体前后边界 trackPos 上下界，货车需含全长与斜坡），而不是已经预加了 1.8m / 7m 余量的矩形——
   *    因为 1.8m（横向）与 7m（纵向，相对候选中心 trackPos 的扩展边界到物体边界）余量已由 expanded 在此处统一展开；若传入预扩矩形会重复计入余量。
   * 3. 与已接受铁箱间距：对任意已 accepted 的 a，若 |c.wx - a.wx| < 3.6 且 |c.trackPos - a.trackPos| < 12 则拒绝
   *    （同道或相邻道横向间距 <3.6m 时纵向中心间距必须 >=12m；恰好 |Δwx|===3.6 或 |ΔtrackPos|===12 视为满足）。
   * 4. 动态地面轨迹 BFS：仅当 hasGroundPath({ solids: [...accepted, c], fromPx, distance, speed, horizon, laneX }) 为 true 才 push 进 accepted。
   *
   * @param {{candidates?:Array<{wx:number,trackPos:number}>,fromPx:number,distance:number,speed:number,horizon?:number,protectedRects?:Array<object>,existingSolidRects?:Array<object>,laneX?:number[]}} opts
   * @returns {Array<object>} accepted（原对象引用子集，顺序不变）
   */
  function filterSolidPlan({
    candidates = [],
    fromPx = 0,
    distance = 0,
    speed = 0,
    horizon = 85,
    protectedRects = [],
    existingSolidRects = [],
    laneX = DEFAULT_LANE_X,
  } = {}) {
    const accepted = [];
    if (!candidates) return accepted;

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      const body = {
        minX: c.wx - BODY_HALF_X,
        maxX: c.wx + BODY_HALF_X,
        minTrackPos: c.trackPos - BODY_HALF_Z,
        maxTrackPos: c.trackPos + BODY_HALF_Z,
      };
      let blocked = false;
      for (let p = 0; p < protectedRects.length; p++) {
        if (rectsOverlap(body, protectedRects[p])) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      const expanded = {
        minX: c.wx - EXIST_MARGIN_X,
        maxX: c.wx + EXIST_MARGIN_X,
        minTrackPos: c.trackPos - EXIST_MARGIN_Z,
        maxTrackPos: c.trackPos + EXIST_MARGIN_Z,
      };
      for (let e = 0; e < existingSolidRects.length; e++) {
        if (rectsOverlap(expanded, existingSolidRects[e])) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      for (let a = 0; a < accepted.length; a++) {
        const prev = accepted[a];
        if (Math.abs(c.wx - prev.wx) < PLAN_SPACING_X && Math.abs(c.trackPos - prev.trackPos) < PLAN_SPACING_Z) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      const solids = new Array(accepted.length + 1);
      for (let a = 0; a < accepted.length; a++) solids[a] = accepted[a];
      solids[accepted.length] = c;
      if (hasGroundPath({ solids, fromPx, distance, speed, horizon, laneX })) accepted.push(c);
    }

    return accepted;
  }

  const TrackSafety = { hasGroundPath, filterSolidPlan, rectsOverlap };

  if (typeof window !== 'undefined') window.TrackSafety = TrackSafety;
  if (typeof module !== 'undefined' && module.exports) module.exports = TrackSafety;
})();
