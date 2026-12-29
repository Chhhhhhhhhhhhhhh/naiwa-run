/* 奶娃快跑 · three.js 3D 主逻辑（地铁跑酷式 · 大众化热梗） */
const stage = document.getElementById('stage');
let handheld = window.matchMedia('(pointer: coarse)').matches;
const coarseMediaQuery = typeof window.matchMedia === 'function' ? window.matchMedia('(pointer: coarse)') : null;
const renderer = (() => {
  try {
    return new THREE.WebGLRenderer({ antialias: !handheld, powerPreference: 'high-performance' });
  } catch (err) {
    try { window.dispatchEvent(new CustomEvent('naiwa-boot-failed', { detail: { message: String(err && err.message || err) } })); } catch (e) {}
    throw err;
  }
})();
renderer.shadowMap.enabled = false;
renderer.info.autoReset = false;
// 生产默认关闭同步 shader info log 查询（three r128 默认 true 会在每次 linkProgram 后立即 getProgramInfoLog 串行阻塞主线程）；
// 排查着色器问题时可用 ?shaderdebug=1 临时打开严格校验
renderer.debug.checkShaderErrors = /[?&]shaderdebug=1/.test(location.search);
renderer.domElement.id = 'game';
stage.insertBefore(renderer.domElement, stage.firstChild);
Models.initStudioEnv(renderer);
const postFX = Models.postProcessor(renderer);
let needsRender = true, rafId = 0, loopStarted = false, loopSleeping = false, idleTimer = 0;
let lastMenuRenderAt = 0, menuDtAccum = 0;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xede2d1, 50, 126);
scene.add(Models.sceneryBatchRoot);
const camera = new THREE.PerspectiveCamera(62, 1, 0.1, 600);
scene.add(camera);
const speedLines = Models.speedLines();
camera.add(speedLines.mesh);

const rand = (a, b) => a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];
// 赛道生成专用可复现随机数（Mulberry32）：同一种子生成完全一致的障碍/货车/奶瓶路线，支持好友同图挑战
function nextSeedRand() {
  let t = (G.rngState = (G.rngState + 0x6D2B79F5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const sRand = (a, b) => a + nextSeedRand() * (b - a);
const sChance = p => nextSeedRand() < p;
const sPick = arr => arr[Math.floor(nextSeedRand() * arr.length)];
// 老师扔粉笔专用独立随机流：追捕行为随玩家飞行甩开老师而变，绝不能消耗赛道主 rngState（否则飞火箭会改变后续赛道布局）
function nextChalkRand() {
  let t = (G.chalkRngState = ((G.chalkRngState || 1) + 0x6D2B79F5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const cRand = (a, b) => a + nextChalkRand() * (b - a);
const cChance = p => nextChalkRand() < p;
// 纯位置整数哈希：同种子挑战局的道具类型只由赛道坐标决定，零副作用、不受飞行/拾取/冷却动态状态影响
function challengePosUnit(key, salt) {
  let h = (Math.imul((key ^ salt) >>> 0, 0x27d4eb2d) ^ (key >>> 7)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}
// 位置哈希纯函数：装饰街景专用，不消耗赛道 rngState，菜单停留时长/帧率不影响同种子玩法路线
function posRand01(salt, posInt) {
  let h = (0x811c9dc5 ^ (G.runSeedBase || 0)) >>> 0;
  const s = String(salt);
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  h = Math.imul(h ^ (posInt | 0), 0x85ebca6b) >>> 0;
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35) >>> 0; h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function resolveGameMode() {
  if (challengeState.active) return 'classic';
  try {
    const q = new URLSearchParams(location.search);
    const m = q.get('mode');
    if (m === 'classic' || m === 'director') return m;
    const saved = localStorage.getItem('naiwa-play-mode');
    if (saved === 'classic' || saved === 'director') return saved;
  } catch (e) {}
  return 'director';
}
function assignOpenLane(nextX) {
  const prev = G.openLane;
  G.openLane = nextX;
  if (prev === nextX) return;
  const until = G.distance + Math.max(32, runningSpeed(G.distance) * 1.35);
  G.directorReservedLanes.push({ x: prev, untilPos: until });
  if (Math.abs(prev - nextX) > 3) G.directorReservedLanes.push({ x: 0, untilPos: G.distance + Math.max(38, runningSpeed(G.distance) * 1.45) });
}
const CHALLENGE_PARAMS = (() => {
  try {
    const q = new URLSearchParams(location.search);
    const rawSeed = q.get('seed');
    const rawTarget = q.get('target');
    const seed = rawSeed && /^\d{1,10}$/.test(rawSeed) ? (Number(rawSeed) >>> 0) : null;
    const target = rawTarget && Number.isFinite(Number(rawTarget)) ? Math.max(0, Math.floor(Number(rawTarget))) : 0;
    return { seed, target };
  } catch (e) { return { seed: null, target: 0 }; }
})();
const challengeState = {
  active: CHALLENGE_PARAMS.seed !== null,
  seed: CHALLENGE_PARAMS.seed,
  target: CHALLENGE_PARAMS.target || 0,
};
let lastInputTouch = false;
const haptic = pattern => {
  if (typeof DirectorSys !== 'undefined' && !DirectorSys.hapticsEnabled()) return;
  if (!(handheld || lastInputTouch)) return;
  try {
    if (window.NaiwaPlatform && typeof window.NaiwaPlatform.vibrate === 'function') {
      const r = window.NaiwaPlatform.vibrate(pattern);
      if (r && typeof r.catch === 'function') r.catch(() => {});
      return;
    }
  } catch (e) {}
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try { navigator.vibrate(pattern); } catch (e) {}
  }
};
let activeTouch = null;
lastInputTouch = window.matchMedia('(pointer: coarse)').matches;

const LANE_X = [-2.4, 0, 2.4];
const GRAVITY = 26, JUMP_V = 8.4;
const JUMP_BUFFER_TIME = 0.12, COYOTE_TIME = 0.085;
const DISTRICT_LENGTH = 220;
const DISTRICTS = [
  { name: '奶娃大学城', buildings: [['CampusLibrary', '图书馆', 0xc48a70],
    ['AcademicHall', '早八教学楼', 0xd7c7ab], ['Dormitory', '青春宿舍', 0xd39c79]],
    colors: { sky: 0x77abb6, horizon: 0xf5dabb, distance: 0xd9ceb5,
      farHill: 0xc1cbba, nearHill: 0xa2b6a0, grass: 0xe3e5dc, sun: 0xffe1ba } },
  { name: '奶昔商业街', buildings: [['TeaCorner', '奶茶研究所', 0xd4a07a],
    ['MilkMarket', '666超市', 0xaac1ad], ['TeaCorner', '快乐星球', 0xd4a07a]],
    colors: { sky: 0x8d9fb8, horizon: 0xf4c7a7, distance: 0xe0c7b1,
      farHill: 0xc5b3b0, nearHill: 0xabaa9c, grass: 0xece1d2, sun: 0xffd3a7 } },
  { name: '躺平公园', buildings: [['ParkPavilion', '摸鱼亭', 0x648379],
    ['ParkPavilion', '慢生活馆', 0x648379]],
    colors: { sky: 0x7aafb8, horizon: 0xe8e5ca, distance: 0xc7d4bf,
      farHill: 0xadc7bd, nearHill: 0x8ba99b, grass: 0xe9f1d6, sun: 0xffead2 } },
];
const districtAt = pos => DISTRICTS[Math.floor(Math.max(0, pos) / DISTRICT_LENGTH) % DISTRICTS.length];
const PAUSE_TITLES = ['暂停', '摸鱼中…', '战术暂停', '中场休息', '先喘口气'];
const OVER_TITLES = ['芭比Q了！', '饿~', '破防了！', '奶娃倒下了'];
const VERDICTS = {
  low: ['还没喝够奶呢！', '这就饿了？再来！', '开局即下班，先躺平。'],
  mid: ['有点东西，但不多。', '已读乱回式跑法。', '卷王看了直摇头。'],
  high: ['可以，这很卷王。', '背手负鼠：很累但还得跑。', '这跑法，我要验牌！'],
  pro: ['这操作，666！', '导师看了都沉默。'],
  god: ['遥遥领先！建议直接保研。', '雪山救狐狸级操作！'],
};
const TRUCK_COLORS = [0xf6c536, 0xffd147, 0xebb52d];
const TRUCK = Models.truckGeometry;
const TRUCK_TYPES = {
  truck: { half: TRUCK.shortHalf, ramp: false, long: false },
  ramptruck: { half: TRUCK.shortHalf, ramp: true, long: false },
  longtruck: { half: TRUCK.longHalf, ramp: false, long: true },
  longramptruck: { half: TRUCK.longHalf, ramp: true, long: true },
  oncoming: { half: TRUCK.shortHalf, ramp: false, long: false, oncoming: true },
};
const OVERDRIVE_START = 3000;
const OVERDRIVE_GRACE = 8;
const CHASE_DURATION_OVERDRIVE = OVERDRIVE_GRACE;
const OVERDRIVE_COLORS = {
  sky: 0x5c2b4f, horizon: 0xff9a62, distance: 0xe3a88b,
  farHill: 0x9c656c, nearHill: 0x7b4c58, grass: 0xc29e7d, sun: 0xffb478,
};
const DEBUG_START_DIST = (() => {
  try {
    const raw = new URLSearchParams(location.search).get('start');
    const n = raw ? Math.floor(Number(raw)) : 0;
    return Number.isFinite(n) && n > 0 ? Math.min(20000, n) : 0;
  } catch (e) { return 0; }
})();
const FOOT_REACH = 0.23;
const FLOOR_EPSILON = 0.025;
const MAX_PHYSICS_STEP = 1 / 120;
const FIRST_ROAD_SECTION = 26;
const JUMP_TIME = 2 * JUMP_V / GRAVITY;
const OPENING_TRUCK_LAYOUT = { route: [['longramptruck', 0], ['longtruck', 0], ['longramptruck', 0]] };
const TRUCK_LAYOUTS = [
  { route: [['ramptruck', 0], ['longtruck', 0]] },
  { route: [['longramptruck', 0], ['truck', 1]] },
  { route: [['longramptruck', 0], ['longtruck', 1], ['ramptruck', 1]] },
  { route: [['ramptruck', 0], ['longramptruck', 0], ['truck', 1]] },
  { route: [['longramptruck', 0], ['longramptruck', 1], ['longtruck', 0]] },
  { route: [['longramptruck', 0]], parallel: 'truck' },
  { route: [['ramptruck', 0]], parallel: 'longramptruck' },
];
const STREET_ROWS = [
  ['low', 'wall'], ['bing', 'low'], ['wall', 'bing'], ['low', 'meme'],
  ['truck', 'low'], ['wall', 'power'],
];
// 3000m 狂暴模式专属：去掉轻松凑数排，以高墙 + 货车 + 滑铲/低障的高压组合为主
const HARD_STREET_ROWS = [
  ['wall', 'truck'], ['truck', 'wall'], ['wall', 'wall'],
  ['truck', 'bing'], ['bing', 'truck'], ['wall', 'bing'],
  ['truck', 'low'], ['wall', 'low'],
];
const HARD_TRUCK_LAYOUTS = [
  { route: [['longramptruck', 0], ['truck', 1], ['longtruck', 0]] },
  { route: [['ramptruck', 0], ['truck', 1], ['longramptruck', 0]] },
  { route: [['longramptruck', 0], ['longtruck', 1]], parallel: 'truck' },
  { route: [['ramptruck', 0], ['longtruck', 0]], parallel: 'longtruck' },
];
const STREET_TOP = { alarm: 0.7, gang: 0.7, chalk: 0.72, bing: 2.3, thanos: 2.25, emo: 2.28, phone: 2.3, parcel: 0.65, ironbox: 0.8 };
const AIR_FLIP_DUR = 0.62; // 一次跳跃的滞空时间，正好转满一圈
const SLIDE_DURATION = 0.75;
const SPRINT_DURATION = 7.0;
const JETPACK_ALTITUDE = 10.2; // 高于人行天桥顶棚（8.95m）与两侧建筑屋顶，畅飞无阻
const JETPACK_SPEED_MULT = 1.55;
const CHASE_DURATION = 5;
const CHASE_TRAIL_METRES = 12;
const CAPTURE_LENGTH = 1.4;
const CAPTURE_REACH = 0.38;
const CAPTURE_CONTACT = 0.82;
// 被抓过场：0–1.4 抓捕，1.4–2.7 老师近景，2.7–3.8 奶娃被拎起，3.8 起老师拎着奶娃往回走。
const CAPTURE_TOTAL = 5.2;
const CAPTURE_LIFT = 2.7;
const CAPTURE_WALK = 3.8;
const CAPTURE_GAP_X = 0.5, CAPTURE_GAP_Z = 0.92; // 老师站位，留出空隙避免手臂穿模
const captureElapsed = () => CAPTURE_TOTAL - G.deadTimer;
function streetLodDistance() { return (handheld ? 30 : 40) * (tierCfg ? tierCfg.lodScale : 1); }
const chaseTrail = [{ distance: 0, x: 0, y: 0 }];

const safeStoreGet = key => { try { return localStorage.getItem(key); } catch (e) { return null; } };
const safeStoreSet = (key, val) => { try { localStorage.setItem(key, val); } catch (e) {} };
const PerfPolicy = (typeof window !== 'undefined' && window.NaiwaPerfPolicy) || null;
const GFX_PRESETS = ['auto', 'lite', 'standard', 'high'];
const TIER_CN = { lite: '流畅', standard: '标准', high: '高画质' };
const TIER_SHORT = (PerfPolicy && PerfPolicy.SHORT_LABELS) || { lite: '⚡ 流畅', standard: '✨ 标准', high: '💎 高画质' };
const FALLBACK_TIER_CFG = {
  lite: { postFX: false, msaaSamples: 0, lodScale: 0.8, weather: false, characterRim: false, pixelCapDesktop: 1.0, pixelCapMobile: 1.25, maxMPDesktop: 2.08, maxMPMobile: 1.15, minDynScale: 0.75 },
  standard: { postFX: false, msaaSamples: 0, lodScale: 1, weather: true, characterRim: true, pixelCapDesktop: 1.25, pixelCapMobile: 1.45, maxMPDesktop: 2.2, maxMPMobile: 1.55, minDynScale: 0.78 },
  high: { postFX: true, msaaSamples: 2, lodScale: 1.15, weather: true, characterRim: true, pixelCapDesktop: 2.0, pixelCapMobile: 1.85, maxMPDesktop: 3.4, maxMPMobile: 2.2, minDynScale: 0.8 },
};
function detectRendererName() {
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return String((ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) || '');
  } catch (e) { return ''; }
}
function detectIsWebView() {
  try {
    const ua = navigator.userAgent || '';
    if (/Android/i.test(ua) && /(; wv\)|Version\/[\d.]+.*Chrome\/)/i.test(ua)) return true;
    return Boolean(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  } catch (e) { return false; }
}
let userPreset = PerfPolicy
  ? PerfPolicy.resolveInitialPreset(safeStoreGet('naiwa-gfx-preset'), safeStoreGet('naiwa-gfx-bloom'))
  : (safeStoreGet('naiwa-gfx-preset') || (safeStoreGet('naiwa-gfx-bloom') === '0' ? 'lite' : 'auto'));
if (!GFX_PRESETS.includes(userPreset)) userPreset = 'auto';
const autoInitTier = PerfPolicy
  ? PerfPolicy.chooseInitialAutoTier({
      coarse: handheld, isWebView: detectIsWebView(),
      deviceMemory: navigator.deviceMemory, hardwareConcurrency: navigator.hardwareConcurrency,
      rendererName: detectRendererName(),
    })
  : { startTier: handheld ? 'lite' : 'standard', maxTier: handheld ? 'standard' : 'high' };
let autoState = PerfPolicy ? PerfPolicy.createAutoState(autoInitTier) : { tier: autoInitTier.startTier, scale: 1, maxTier: autoInitTier.maxTier };
let effectiveTier = 'standard', tierCfg = FALLBACK_TIER_CFG.standard, bloomEnabled = false;
let dynPixelScale = 1;
let targetFpsMode = (() => {
  const v = safeStoreGet('naiwa-fps-cap');
  return (v === '30' || v === 'refresh' || v === '60') ? v : '60';
})();
let fpsIntervalMs = targetFpsMode === '30' ? 1000 / 30 : (targetFpsMode === 'refresh' ? 0 : 1000 / 60);
let capNextDue = 0; // 相位网格限帧下一个目标渲染时刻（ms，performance.now() 时间轴）
let perfHudEnabled = new URLSearchParams(location.search).get('perf') === '1' || safeStoreGet('naiwa-perf-hud') === '1';
const perfHudEl = document.getElementById('perf-hud');
let autoWinSamples = [], autoWinMs = 0, autoBaselineDirty = true;
let lastFpsMeasured = 60, lastP95Measured = 16.7, lastFrameDrawCalls = 0, perfHudTimer = 0, lastPerfHudText = '';
let weatherReadyFlag = false;

function computeQualityTier() {
  effectiveTier = PerfPolicy ? PerfPolicy.resolveEffectivePreset(userPreset, autoState.tier) : (userPreset === 'auto' ? 'standard' : userPreset);
  tierCfg = PerfPolicy ? PerfPolicy.getTierConfig(effectiveTier) : (FALLBACK_TIER_CFG[effectiveTier] || FALLBACK_TIER_CFG.standard);
  bloomEnabled = Boolean(tierCfg.postFX);
}
computeQualityTier();
function applyWeatherVisibility() {
  if (!weatherReadyFlag || !ambientWeather || !ambientWeather.mesh) return;
  ambientWeather.mesh.visible = tierCfg.weather !== false;
}

function resetAutoBaseline() {
  autoWinSamples.length = 0; autoWinMs = 0; autoBaselineDirty = true;
  if (PerfPolicy && autoState) autoState = PerfPolicy.withBaselineReset(autoState);
}

function syncGfxToggleUI() {
  const effLabel = TIER_SHORT[effectiveTier] || '✨ 标准';
  const cn = TIER_CN[effectiveTier] || '标准';
  const btn = document.getElementById('btn-gfx-toggle');
  if (btn) {
    btn.textContent = userPreset === 'auto' ? effLabel + '·自动' : effLabel;
    btn.classList.toggle('is-lite', !bloomEnabled);
  }
  const note = document.getElementById('gfx-effective-note');
  if (note) {
    const txt = userPreset === 'auto' ? ('自动（当前：' + cn + '）') : ('已锁定：' + cn);
    if (note.textContent !== txt) note.textContent = txt;
  }
  const effSmall = document.getElementById('gfx-effective-label');
  if (effSmall) {
    const txt = '当前生效：' + cn + (userPreset === 'auto' ? '（自动）' : '');
    if (effSmall.textContent !== txt) effSmall.textContent = txt;
  }
  const selGfx = document.getElementById('select-gfx-preset');
  if (selGfx && selGfx.value !== userPreset) selGfx.value = userPreset;
  const selFps = document.getElementById('select-fps-cap');
  if (selFps && selFps.value !== targetFpsMode) selFps.value = targetFpsMode;
}

function applyQualityPreset(preset, { persist = true, doResize = true } = {}) {
  userPreset = GFX_PRESETS.includes(preset) ? preset : 'auto';
  if (userPreset !== 'auto') {
    dynPixelScale = 1;
    autoWinSamples.length = 0; autoWinMs = 0;
  }
  computeQualityTier();
  if (bloomEnabled) postFX.setMSAASamples?.(tierCfg.msaaSamples ?? 2);
  else postFX.release?.();
  applyWeatherVisibility();
  document.body.classList.toggle('gfx-no-blur', !bloomEnabled);
  if (persist) {
    safeStoreSet('naiwa-gfx-preset', userPreset);
    safeStoreSet('naiwa-gfx-bloom', bloomEnabled ? '1' : '0');
  }
  syncGfxToggleUI();
  if (doResize) resize();
  markNeedsRender();
}

syncGfxToggleUI();
applyQualityPreset(userPreset, { persist: false, doResize: false });

if (perfHudEl) perfHudEl.classList.toggle('hidden', !perfHudEnabled);
const chkPerfHud = document.getElementById('chk-setting-perf-hud');
if (chkPerfHud) {
  chkPerfHud.checked = perfHudEnabled;
  chkPerfHud.addEventListener('change', () => {
    perfHudEnabled = !!chkPerfHud.checked;
    safeStoreSet('naiwa-perf-hud', perfHudEnabled ? '1' : '0');
    if (perfHudEl) perfHudEl.classList.toggle('hidden', !perfHudEnabled);
  });
}
document.getElementById('select-gfx-preset')?.addEventListener('change', e => {
  applyQualityPreset(e.target.value);
  if (typeof AudioSys !== 'undefined') AudioSys.click();
});
document.getElementById('select-fps-cap')?.addEventListener('change', e => {
  const v = e.target.value;
  targetFpsMode = (v === '30' || v === 'refresh') ? v : '60';
  fpsIntervalMs = targetFpsMode === '30' ? 1000 / 30 : (targetFpsMode === 'refresh' ? 0 : 1000 / 60);
  capNextDue = 0;
  safeStoreSet('naiwa-fps-cap', targetFpsMode);
  resetAutoBaseline();
  lastTime = performance.now();
  markNeedsRender();
});
if (coarseMediaQuery && typeof coarseMediaQuery.addEventListener === 'function') {
  coarseMediaQuery.addEventListener('change', e => {
    handheld = !!e.matches;
    markNeedsRender();
    resize();
  });
}
const gfxToggleBtnEl = document.getElementById('btn-gfx-toggle');
if (gfxToggleBtnEl) {
  gfxToggleBtnEl.addEventListener('click', () => {
    const next = GFX_PRESETS[(GFX_PRESETS.indexOf(userPreset) + 1) % GFX_PRESETS.length];
    applyQualityPreset(next);
    if (typeof AudioSys !== 'undefined') AudioSys.click();
  });
}
const achRecord = (ev, payload) => {
  if (DEBUG_START_DIST > 0 || G.debugRun) return; // ?start= 调试空降/测试钩子模式不写入成就/商店/最佳纪录
  if (typeof AchievementSys !== 'undefined') AchievementSys.record(ev, payload);
  if (typeof ShopSys !== 'undefined') {
    if (ev === 'runStart') ShopSys.startRun();
    else if (ev === 'coin' || ev === 'powder' || ev === 'meme') ShopSys.addBottles(payload?.amount || 1);
    else if (ev === 'runEnd') ShopSys.finishRun(payload?.coins ?? G.coins);
  }
};
// 局内奶瓶与商店钱包统一入口（与单颗拾取 achRecord('coin') 严格区分，杜绝重复或漏加）
function grantRunBottles(n, options = {}) {
  const amount = Math.floor(Number(n) || 0);
  if (amount <= 0) return;
  const walletOnly = options.walletOnly != null ? !!options.walletOnly : (G.state !== 'play');
  if (G.debugRun) { if (!walletOnly) G.coins += amount; return; }
  if (walletOnly) {
    if (typeof ShopSys !== 'undefined' && ShopSys.addBottles) ShopSys.addBottles(amount, { fromRun: false });
    return;
  }
  G.coins += amount;
  if (options.countAsPickup === true) achRecord('coin', { amount, bonus: true });
  else if (typeof ShopSys !== 'undefined' && ShopSys.addBottles) ShopSys.addBottles(amount);
}

const G = {
  state: 'menu', t: 0, distance: 0, speed: 13, coins: 0, score: 0,
  lane: 1, px: 0, py: 0, vy: 0, sliding: 0, pendingSlide: false, rollTime: 0,
  shield: 0, sprint: 0, jetDescent: 0, jetFlightEnd: 0, nextPowderPos: 0, powderLane: 1, powderStreak: 0, jetSparkT: 0,
  magnet: 0, grace: 0,
  objects: [], buildings: [], nextSpawn: FIRST_ROAD_SECTION, nextConvoy: FIRST_ROAD_SECTION,
  nextShieldRun: FIRST_ROAD_SECTION, nextOncoming: OVERDRIVE_START + 35, nextRocketAllowed: 240,
  openLane: 0, lastStreetRow: null, roofHint: false,
  overdriveTriggered: false, overdriveHintUntil: 0, chaseDuration: CHASE_DURATION,
  truckDeck: [], lastTruckLayout: null,
  nextBuildingL: 1, nextBuildingR: -2, nextBackdrop: 4, lastBuildingL: null, lastBuildingR: null,
  nextLamp: 20, nextGantry: 60, lastGantry: -999, nextScenery: 8, nextCrosswalk: 42, crosswalkMissed: 0, nextLandmark: 30,
  particles: [], flyingObstacles: [], shake: 0, deadTimer: 0, phase: 0, airTime: 0, support: 0, surface: null,
  bendX: 0, bendY: 0, camRoll: 0, camSupportY: 0, fovPunch: 0, hitStop: 0, speedPulse: 0, shieldImpact: 0, chromaPulse: 0, duskBlend: 0,
  grounded: true, jumping: false, jumpFrom: 0, speedTier: 0, chaseTime: 0, chaseActive: false, chaseFromStumble: false,
  lastRoofTruck: null, lastAchScore: -1, lastHitType: null, runSettled: false,
  motion: '', motionUntil: 0, capture: null, roofHintUntil: 0,
  seed: 0, rngState: 1,
  jumpBuffer: 0, coyote: COYOTE_TIME, nearMissSlow: 0, nearMissCooldown: 0,
  combo: 0, comboTimer: 0, comboMult: 1, maxCombo: 0, maxComboMult: 1,
  nearMissCount: 0, elbowCount: 0,
  chalkShots: [], nextChalkPos: OVERDRIVE_START + 85, chalkHintUntil: 0,
  passUsed: false, passGlowUntil: 0, invuln: 0, chalkTeacherT: 0,
  bonusBandSpawned: -1, bandHintUntil: 0,
  mode: 'director', runPlayTime: 0, debugRun: DEBUG_START_DIST > 0, directorWorldScale: 1,
  wardCharges: 0, wardProgress: 0, _wardLastDist: 0, comboLockTimer: 0, airJumpsUsed: 0, runId: 0,
  ghostSavedForRun: false, galaxyMagnetTimer: 0, _parcelCount: 0, runSeedBase: 0, directorReservedLanes: [], debugFreezeSpawn: false, debugNoDraft: false,
  best: Math.max(0, +(safeStoreGet('naiwa-best-distance') || 0) || 0),
};

/* ---------- 场景搭建 ---------- */
const sky = Models.skyDome();
const farHill = Models.hills(234, 56, 0.7, scene.fog.color);
const nearHill = Models.hills(154, 26, 2.8, scene.fog.color);
scene.add(sky, farHill, nearHill);
const clouds = [
  [-63, 29, -142, 44, 10], [50, 36, -137, 41, 10], [6, 15, -184, 31, 5.5],
  [-33, 19, -112, 23, 6.3], [65, 24, -180, 47, 8], [108, 26, -63, 39, 11],
].map(([x, y, z, width, height]) => {
  const cloud = Models.cloud();
  cloud.position.set(x, y, z);
  cloud.scale.set(width, height, 1);
  cloud.material.opacity = 0.84;
  scene.add(cloud);
  return cloud;
});
const skyCloudCorridor = Models.skyCloudCorridor();
scene.add(skyCloudCorridor.root);
const hemi = new THREE.HemisphereLight(0xd9edf2, 0xaaa58c, 0.78); scene.add(hemi);
const dir = new THREE.DirectionalLight(0xffe1ba, 0.78);
// 保持太阳的照射方向，关闭实时阴影贴图以节省性能。
dir.target.position.z = -8;
dir.position.set(-25, 32, -15);
dir.castShadow = false;
scene.add(dir, dir.target);
const fill = new THREE.DirectionalLight(0xd7eaf1, 0.27);
fill.position.set(12, 10, 16);
scene.add(fill);

const lawnTex = Models.lawnTexture();
lawnTex.repeat.set(84, 84);
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(600, 600, 16, 90),
  Models.applyWorldBend(new THREE.MeshLambertMaterial({ map: lawnTex }), { antiTileGrass: true })
);
ground.rotation.x = -Math.PI / 2; ground.position.y = -0.06;
scene.add(ground);
const outskirtForest = Models.outskirtForest(handheld);
scene.add(outskirtForest.root);
const ambientWeather = Models.ambientWeather(handheld);
scene.add(ambientWeather.mesh);
weatherReadyFlag = true;
applyWeatherVisibility();
const particleSys = Models.particleSystem(handheld ? 150 : 240);
scene.add(particleSys.points);
const landingRings = Models.landingRings(6);
scene.add(landingRings.root);
const ribbonTrail = Models.ribbonTrail(14);
scene.add(ribbonTrail.mesh);
const trackTex = Models.trackTexture();
trackTex.repeat.set(1, 40);
const track = new THREE.Mesh(
  new THREE.PlaneGeometry(7.6, 400, 1, 90),
  Models.applyWorldBend(new THREE.MeshLambertMaterial({ map: trackTex }))
);
track.rotation.x = -Math.PI / 2; track.position.set(0, 0.02, -160);
scene.add(track);
const sidewalkTex = Models.sidewalkTexture();
sidewalkTex.repeat.set(1.5, 90);
const sidewalkMat = Models.applyWorldBend(new THREE.MeshLambertMaterial({ map: sidewalkTex }));
for (const sx of [-3.8, 3.8]) {
  const curb = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.16, 400, 1, 1, 90), Models.L(0xa79e8d));
  curb.position.set(sx, 0.08, -160); scene.add(curb);
  const side = Math.sign(sx);
  const sidewalk = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.12, 400, 1, 1, 90), sidewalkMat);
  sidewalk.position.set(side * 5.2, 0.03, -160); scene.add(sidewalk);
  const outerCurb = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.15, 400, 1, 1, 90), Models.L(0x8f8b76));
  outerCurb.position.set(side * 6.5, 0.05, -160); scene.add(outerCurb);
}
const skyColors = sky.material.uniforms;
const districtColors = {
  sky: skyColors.topColor.value, horizon: skyColors.horizonColor.value, distance: scene.fog.color,
  farHill: farHill.material.uniforms.ridgeColor.value, nearHill: nearHill.material.uniforms.ridgeColor.value,
  grass: ground.material.color, sun: dir.color,
};
const colorTargets = Object.entries(districtColors);
const blendColor = new THREE.Color();
let paintedDistrict = null, paintedBlend = -1, paintedOverdrive = -1, paintedDusk = -1, lastLampFxOn = false;
const overdriveColor = new THREE.Color();
function updateDistrictArt() {
  const here = districtAt(G.distance);
  const progress = G.distance % DISTRICT_LENGTH;
  const blend = THREE.MathUtils.smoothstep(progress, DISTRICT_LENGTH - 34, DISTRICT_LENGTH);
  const overBlend = THREE.MathUtils.smoothstep(G.distance, OVERDRIVE_START - 15, OVERDRIVE_START + 35);
  const duskBlend = THREE.MathUtils.smoothstep(G.distance, OVERDRIVE_START - 35, OVERDRIVE_START + 15);
  if (duskBlend !== paintedDusk) {
    paintedDusk = duskBlend;
    G.duskBlend = duskBlend;
    Models.setDuskGlow(duskBlend);
    const fxOn = duskBlend > 0.01;
    if (fxOn !== lastLampFxOn) {
      lastLampFxOn = fxOn;
      for (const entry of G.buildings) {
        if (!entry || !entry.mesh) continue;
        entry.mesh.traverse(n => { if (n.userData && n.userData.lampDuskFx) n.visible = !entry.far && fxOn; });
      }
    }
  }
  if (here === paintedDistrict && blend === paintedBlend && overBlend === paintedOverdrive) return;
  paintedDistrict = here;
  paintedBlend = blend;
  paintedOverdrive = overBlend;
  const next = districtAt(G.distance + DISTRICT_LENGTH);
  for (const [name, target] of colorTargets) {
    target.setHex(here.colors[name]).lerp(blendColor.setHex(next.colors[name]), blend);
    if (overBlend > 0 && OVERDRIVE_COLORS[name] !== undefined) {
      target.lerp(overdriveColor.setHex(OVERDRIVE_COLORS[name]), overBlend * 0.72);
    }
  }
}
updateDistrictArt();
const postMatrix = new THREE.Matrix4();
function addStreetPosts() {
  const { geometry, material } = Models.post();
  const posts = new THREE.InstancedMesh(geometry, material, 46);
  posts.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  posts.frustumCulled = false;
  for (let i = 0; i < 46; i++) {
    posts.setMatrixAt(i, postMatrix.makeTranslation(i % 2 ? 4.25 : -4.25, 0.096, -Math.floor(i / 2) * 6));
  }
  posts.instanceMatrix.needsUpdate = true;
  posts.position.z = G.distance % 6;
  scene.add(posts);
  return posts;
}
let posts = addStreetPosts();
let streetKitReady = false;

const player = Models.naiwa(); scene.add(player);
const chaser = new THREE.Group();
const chaserBackup = Models.doubaoFallback();
chaser.add(chaserBackup);
chaser.visible = false;
scene.add(chaser);
const actorShadows = Models.characterShadows();
for (const shadow of actorShadows) scene.add(shadow);

const homeStage = typeof HomeStage !== 'undefined' ? HomeStage.create({ Models }) : null;
let actorScene = scene;
function attachActorsTo(target) {
  if (!target || actorScene === target) return;
  actorScene = target;
  target.add(player, chaser, ...actorShadows);
}
if (homeStage) attachActorsTo(homeStage.scene);

/* ---------- 角色及骨骼动作 ---------- */
let runnerRig = null, chaserRig = null, rigCosmetics = null;
const FALLBACK_SHOP_MODS = Object.freeze({ magnetDuration: 8, magnetRange: 20, sprintDuration: SPRINT_DURATION, shieldThrowBonus: 0 });
function shopMods() {
  if (typeof ShopSys !== 'undefined' && typeof ShopSys.getModifiers === 'function') {
    return ShopSys.getModifiers();
  }
  return FALLBACK_SHOP_MODS;
}
function shopSkins() {
  if (typeof ShopSys !== 'undefined') {
    if (typeof ShopSys.getEffectiveSkins === 'function') return ShopSys.getEffectiveSkins();
    if (typeof ShopSys.getEquippedSkins === 'function') return ShopSys.getEquippedSkins();
  }
  return { glasses: false, crown: false, pass: false };
}
function syncPlayerCosmetics() {
  const skins = shopSkins();
  if (player.userData.fallbackCosmetics) player.userData.fallbackCosmetics.setSkins(skins);
  if (rigCosmetics) rigCosmetics.setSkins(skins);
  markNeedsRender();
}
syncPlayerCosmetics();
if (typeof ShopSys !== 'undefined') {
  if (typeof ShopSys.onChange === 'function') ShopSys.onChange(syncPlayerCosmetics);
  if (typeof ShopSys.onModalChange === 'function') {
    ShopSys.onModalChange(open => {
      if (homeStage && typeof homeStage.setFittingMode === 'function') {
        homeStage.setFittingMode(open);
        markNeedsRender();
      }
      document.body.classList.toggle('shop-modal-open', Boolean(open));
      syncPlayerCosmetics();
    });
  }
  if (typeof ShopSys.onSkinFocus === 'function') {
    ShopSys.onSkinFocus(skinKey => {
      if (homeStage && typeof homeStage.focusSkin === 'function') homeStage.focusSkin(skinKey);
    });
  }
  if (typeof ShopSys.setFitController === 'function') {
    ShopSys.setFitController({
      drag: (dx, dy) => homeStage && typeof homeStage.dragFitting === 'function' && homeStage.dragFitting(dx, dy),
      view: v => homeStage && typeof homeStage.setFittingView === 'function' && homeStage.setFittingView(v),
    });
  }
}
const runnerRim = {
  color: { value: new THREE.Color(0xffe8a8) },
  strength: { value: 0.40 },
  power: { value: 2.6 },
};
const chaserRim = {
  color: { value: new THREE.Color(0xffdfa8) },
  strength: { value: 0.34 },
  power: { value: 2.65 },
};
const rimTmpColor = new THREE.Color();
const rimWhite = new THREE.Color(0xffffff);
function updateCharacterRims(dt, inHome = false) {
  const damp = 1 - Math.exp(-7 * dt);
  let rStr = 0.38, rPow = 2.65;
  if (inHome) {
    rimTmpColor.setHex(0xffe8a3);
    rStr = 0.42; rPow = 2.55;
  } else if (G.sprint > 0) {
    rimTmpColor.setHex(0xffa447);
    rStr = 0.78; rPow = 2.1;
  } else if (G.shield > 0) {
    rimTmpColor.setHex(0xffe97d).lerp(blendColor.setHex(0x75f0ff), 0.35 + 0.25 * Math.sin(G.t * 4.5));
    rStr = 0.62 + G.shieldImpact * 0.35; rPow = 2.2;
  } else if (G.magnet > 0) {
    rimTmpColor.setHex(0x6ce3ff);
    rStr = 0.60; rPow = 2.25;
  } else if (G.overdriveTriggered) {
    rimTmpColor.setHex(0xff7d5c);
    rStr = 0.56; rPow = 2.3;
  } else {
    rimTmpColor.copy(dir.color).lerp(rimWhite, 0.32);
    rStr = 0.38; rPow = 2.65;
  }
  if (tierCfg.characterRim === false) rStr = 0;
  runnerRim.color.value.lerp(rimTmpColor, damp);
  runnerRim.strength.value += (rStr - runnerRim.strength.value) * damp;
  runnerRim.power.value += (rPow - runnerRim.power.value) * damp;

  const angryTeacher = !inHome && (G.chaseFromStumble || G.overdriveTriggered || Boolean(G.capture));
  if (inHome) rimTmpColor.setHex(0xffe8a3);
  else if (angryTeacher) rimTmpColor.setHex(0xff5e4b);
  else rimTmpColor.copy(dir.color).lerp(rimWhite, 0.25);
  const cStr = inHome ? 0.38 : angryTeacher ? 0.62 : 0.34;
  const cPow = angryTeacher ? 2.2 : 2.65;
  chaserRim.color.value.lerp(rimTmpColor, damp);
  chaserRim.strength.value += ((tierCfg.characterRim === false ? 0 : cStr) - chaserRim.strength.value) * damp;
  chaserRim.power.value += (cPow - chaserRim.power.value) * damp;
}
function updateWorldBend(dt) {
  const skyBlend = THREE.MathUtils.smoothstep(G.py, 3.0, JETPACK_ALTITUDE - 1.2);
  const meander = Math.sin(G.distance * 0.0085 + 0.55) * 0.65 + Math.sin(G.distance * 0.0037 + 1.4) * 0.35;
  let bendScale = 1;
  if (G.state === 'intro') {
    bendScale = THREE.MathUtils.lerp(0.42, 1.0, THREE.MathUtils.smoothstep(intro.t, INTRO_RUN_FROM, INTRO_LENGTH));
  } else if (G.state === 'dying' || G.state === 'over') {
    bendScale = 0.32;
  } else if (G.state === 'menu') {
    bendScale = 0.55;
  }
  const targetX = meander * 0.00145 * bendScale;
  const targetY = -(0.00112 + skyBlend * 0.00058) * bendScale;
  const k = 1 - Math.exp(-3.8 * dt);
  G.bendX += (targetX - G.bendX) * k;
  G.bendY += (targetY - G.bendY) * k;
  Models.setWorldBend(G.bendX, G.bendY);
}
function riggedCharacter(gltf, height, rimUniforms) {
  const model = gltf.scene;
  // 量化角色 GLB 的顶点在归一化空间，GPU 蒙皮用调整后的 IBM 还原到原始坐标系；
  // 包围盒必须取离线写入的原始局部空间 bounds，不能用归一化几何的 Box3（否则角色被放大 1.5 倍）。
  const saved = gltf && gltf.scene && gltf.scene.userData && gltf.scene.userData.naiwaBounds;
  const bounds = saved && Array.isArray(saved.min) && Array.isArray(saved.max) && saved.min.length === 3 && saved.max.length === 3
    ? new THREE.Box3(
        new THREE.Vector3(saved.min[0], saved.min[1], saved.min[2]),
        new THREE.Vector3(saved.max[0], saved.max[1], saved.max[2]))
    : new THREE.Box3().setFromObject(model);
  const scale = height / (bounds.max.y - bounds.min.y);
  model.scale.setScalar(scale);
  model.position.y = -bounds.min.y * scale;
  model.traverse(node => {
    if (!node.isSkinnedMesh) return;
    node.frustumCulled = false; // 绑定姿势的包围球无法覆盖所有动作
    const source = node.material;
    const { map } = source;
    if (map) map.encoding = THREE.LinearEncoding;
    // 漫反射跟随街景光照，带贴图的底光保留五官和衣服细节，叠加菲涅尔边缘光增强立体轮廓。
    const mat = new THREE.MeshLambertMaterial({
      map, color: 0x919191, emissiveMap: map, emissive: 0x3f3f3f,
      side: source.side, skinning: true,
    });
    node.material = rimUniforms ? Models.applyCharacterShader(mat, rimUniforms) : Models.applyWorldBend(mat);
    source.dispose();
  });
  const mixer = new THREE.AnimationMixer(model);
  const actions = new Map(gltf.animations.map(clip => [clip.name, mixer.clipAction(clip)]));
  for (const [name, action] of actions) {
    if (name === 'Idle' || name === 'Run') continue;
    action.setLoop(THREE.LoopOnce, 1);
    action.clampWhenFinished = true;
  }
  let current = null;
  return {
    model,
    animate(name, dt, speed = 1) {
      const action = actions.get(name) ?? actions.get('Idle');
      if (!action) return;
      if (current !== action) {
        action.reset().setEffectiveWeight(1).play();
        if (current) action.crossFadeFrom(current, name === 'Idle' || name === 'Run' ? 0.12 : 0.075, false);
        current = action;
      }
      action.timeScale = speed;
      mixer.update(dt);
    },
  };
}

const bootBackdrop = document.getElementById('boot-backdrop');
const loadingPanel = document.querySelector('.loading-panel');
const loadingStage = document.getElementById('loading-stage');
const loadingPercent = document.getElementById('loading-percent');
const loadingFill = document.getElementById('loading-fill');
const loadingTrack = document.querySelector('.loading-track');
const startButton = document.getElementById('btn-start');
const startLabel = document.getElementById('start-label');
const home = document.getElementById('menu');
let bootReady = false, startRequested = false, prewarmGpuDone = false;

function showLoading(message, progress) {
  if (window.NaiwaBootUI) {
    window.NaiwaBootUI.setProgress(progress, message);
    return;
  }
  if (loadingStage.textContent !== message) loadingStage.textContent = message;
  loadingPercent.textContent = progress + '%';
  loadingFill.style.width = progress + '%';
  loadingTrack.setAttribute('aria-valuenow', progress);
}

function loadGameArt() {
  const assets = [
    ['assets/naiwa-runner.glb', '奶娃正在热身', gltf => {
      runnerRig = riggedCharacter(gltf, 1.9, runnerRim);
      const skin = runnerRig.model;
      skin.rotation.y = Math.PI; // GLB 面朝 +Z，游戏向 -Z 前进
      skin.position.y -= player.userData.spin.position.y;
      skin.visible = false;
      player.userData.spin.add(skin);
      if (typeof Models.naiwaCosmetics === 'function') {
        rigCosmetics = Models.naiwaCosmetics(true);
        const headBone = skin.getObjectByName('Head');
        const chestBone = skin.getObjectByName('Chest');
        if (headBone) headBone.add(rigCosmetics.headMount);
        if (chestBone) chestBone.add(rigCosmetics.chestMount);
      }
      syncPlayerCosmetics();
    }],
    ['assets/doubao-teacher.glb', '豆包老师准备出场', gltf => {
      chaserRig = riggedCharacter(gltf, 2.15, chaserRim);
      chaserBackup.visible = false;
      chaser.add(chaserRig.model);
    }],
    ['assets/street-kit.glb', '正在铺设街景', gltf => {
      Models.installStreetKit(gltf.scene);
      streetKitReady = true;
      for (const entry of G.buildings) {
        if (!entry.fallbackFactory) continue;
        const oldMesh = entry.mesh;
        const wasVisible = oldMesh.visible;
        const replacement = entry.fallbackFactory();
        replacement.position.copy(oldMesh.position);
        replacement.rotation.copy(oldMesh.rotation);
        replacement.scale.copy(oldMesh.scale);
        replacement.visible = wasVisible;
        if (entry.key) replacement.userData.poolKey = entry.key;
        Models.setStreetDetail(replacement, entry.far);
        // 抓捕过场会隐藏近景物体：替换时同步 hiddenMeshes 引用，避免旧隐藏状态丢失或残留已释放节点
        const hidden = G.capture && Array.isArray(G.capture.hiddenMeshes) ? G.capture.hiddenMeshes : null;
        if (hidden) {
          const hi = hidden.indexOf(oldMesh);
          if (hi >= 0) hidden[hi] = replacement;
        }
        disposeObject(oldMesh);
        scene.add(replacement);
        entry.mesh = replacement;
        entry.fallbackFactory = null;
      }
      disposeObject(posts);
      posts.dispose();
      posts = addStreetPosts();
      postOffset = NaN;
      updatePosts();
      if (G.state === 'menu') { for (let k = 0; k < 14; k++) ensureWorld(); }
    }],
    ['assets/obstacle-kit.glb', '正在布置障碍物', gltf => {
      Models.installObstacleKit(gltf.scene);
      // 障碍物与货车车身（TruckLong/TruckShort/TruckRamp）都来自 obstacle-kit.glb，一并刷新对象池
      refreshObstaclePool(['alarm', 'gang', 'bing', 'emo', 'phone', ...Object.keys(TRUCK_TYPES)]);
    }],
    ['assets/thanos-obstacle.glb', '灭霸准备出场', gltf => {
      Models.installThanos(gltf.scene);
      refreshObstaclePool(['thanos']);
    }],
  ];
  // 模型加载自愈：预取/解析失败先用绕过缓存的地址重试（专治坏缓存与瞬时网络抖动），
  // 启动后仍未恢复的素材继续后台退避重试，成功后直接热替换备用造型，无需玩家刷新页面。
  const GLB_BOOT_BUDGET_MS = 20000;
  const GLB_ATTEMPT_TIMEOUT_MS = 15000;
  const GLB_RETRY_BOOT_DELAYS = [350, 1100];
  const GLB_RETRY_BG_DELAYS = [3500, 9000, 20000, 45000];
  const stages = assets.map(([url, label, install]) => ({
    url, label, install,
    progress: 0, bootDone: false, installed: false, failed: false, failureCounted: false,
    attempts: 0, bootRetry: 0, bgRetry: 0, inFlight: false, lastAttemptAt: 0, lastError: null,
    bootTimer: 0, bgTimer: 0, deadlineTimer: 0,
    bootDeadline: performance.now() + GLB_BOOT_BUDGET_MS,
  }));
  let pending = stages.length, failures = 0, bootReadyFired = false;
  window.__naiwaArtStatus = () => stages.map(stage => ({
    url: stage.url,
    installed: stage.installed,
    failed: stage.failed,
    attempts: stage.attempts,
    error: stage.lastError ? String(stage.lastError.message || stage.lastError) : null,
  }));
  const updateProgress = () => {
    const next = stages.find(stage => !stage.bootDone);
    const progress = stages.reduce((sum, stage) => sum + stage.progress, 0) / stages.length;
    showLoading(next?.label ?? '正在预热赛道', Math.round(progress * 45));
  };
  updateProgress();

  const syncPartialUI = () => {
    if (!bootReadyFired) return;
    const partial = failures > 0;
    if (window.NaiwaBootUI && typeof window.NaiwaBootUI.setPartial === 'function') {
      window.NaiwaBootUI.setPartial(partial);
    } else {
      loadingPanel.classList.toggle('ready', !partial);
      if (loadingStage) loadingStage.textContent = partial ? '可以开跑，部分素材使用备用造型' : '赛道准备好了';
    }
  };

  const markFailed = (stage, error) => {
    stage.failed = true;
    stage.lastError = error;
    if (!stage.failureCounted) {
      stage.failureCounted = true;
      failures++;
      console.warn('资源加载失败，已启用备用模型', stage.url, error);
    }
    markNeedsRender();
  };

  const markInstalled = (stage, gltf) => {
    stage.install(gltf);
    stage.installed = true;
    stage.failed = false;
    if (stage.failureCounted) {
      stage.failureCounted = false;
      failures = Math.max(0, failures - 1);
      console.info('模型素材已恢复并替换备用造型', stage.url);
      syncPartialUI();
      if (bootReadyFired && failures === 0) toastNotice('高清模型素材已自动恢复', 2200);
    }
    markNeedsRender();
  };

  const finishBootStage = stage => {
    if (stage.bootDone) return;
    stage.bootDone = true;
    clearTimeout(stage.bootTimer);
    clearTimeout(stage.deadlineTimer);
    stage.progress = 1;
    pending--;
    updateProgress();
    if (pending === 0) finishBoot();
  };

  const withTimeout = (promise, ms, message) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message || '加载超时')), Math.max(1, ms));
    Promise.resolve(promise).then(
      value => { clearTimeout(timer); resolve(value); },
      err => { clearTimeout(timer); reject(err); }
    );
  });

  const fetchBuffer = (stage, bust, timeoutMs) => {
    const sep = stage.url.includes('?') ? '&' : '?';
    const url = bust ? `${stage.url}${sep}retry=${stage.attempts}&t=${Date.now()}` : stage.url;
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const request = fetch(url, {
      credentials: 'same-origin',
      cache: bust ? 'reload' : 'no-cache',
      signal: ctrl ? ctrl.signal : undefined,
    }).then(res => {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.arrayBuffer();
    }).then(buf => {
      if (!buf || buf.byteLength < 20) throw new Error('资源为空');
      return buf;
    });
    return withTimeout(request, timeoutMs, '加载超时').catch(err => {
      if (ctrl) { try { ctrl.abort(); } catch (e) {} }
      throw err;
    });
  };

  const prefetchOrFetch = (stage, timeoutMs) => {
    const pre = window.__naiwaGlbFetch && window.__naiwaGlbFetch[stage.url];
    if (!pre || typeof pre.then !== 'function') return fetchBuffer(stage, true, timeoutMs);
    return withTimeout(pre, timeoutMs, '预取超时').then(buf => {
      if (!buf || buf.byteLength < 20) throw new Error('预取为空');
      return buf;
    });
  };

  const parseBuffer = buf => new Promise((resolve, reject) => {
    try {
      new THREE.GLTFLoader().parse(buf, 'assets/', resolve, reject);
    } catch (err) { reject(err); }
  });

  function scheduleBackgroundRetry(stage) {
    if (stage.installed || stage.bgTimer || !stage.bootDone) return;
    const delay = GLB_RETRY_BG_DELAYS[stage.bgRetry];
    if (delay == null) return;
    stage.bgRetry++;
    stage.bgTimer = setTimeout(() => {
      stage.bgTimer = 0;
      if (stage.installed) return;
      if (stage.inFlight) {
        stage.bgRetry = Math.max(0, stage.bgRetry - 1);
        scheduleBackgroundRetry(stage);
        return;
      }
      handleAttempt(stage, 'bg');
    }, delay);
  }

  function onAttemptFailed(stage, error, phase) {
    if (stage.installed) return;
    stage.inFlight = false;
    stage.lastError = error;
    if (phase === 'boot' && !stage.bootDone) {
      const delay = GLB_RETRY_BOOT_DELAYS[stage.bootRetry];
      if (delay != null && stage.bootDeadline - performance.now() > delay + 500) {
        stage.bootRetry++;
        clearTimeout(stage.bootTimer);
        stage.bootTimer = setTimeout(() => {
          if (stage.installed || stage.bootDone) return;
          handleAttempt(stage, 'boot');
        }, delay);
        return;
      }
      markFailed(stage, error);
      finishBootStage(stage);
      return;
    }
    markFailed(stage, error);
    if (stage.bootDone && bootReadyFired) scheduleBackgroundRetry(stage);
  }

  function handleAttempt(stage, phase) {
    if (stage.installed || stage.inFlight) return;
    if (phase === 'boot' && stage.bootDone) return;
    stage.inFlight = true;
    stage.attempts++;
    stage.lastAttemptAt = performance.now();
    const attemptNo = stage.attempts;
    if (phase === 'boot') {
      stage.progress = Math.max(stage.progress, attemptNo === 1 ? 0.3 : 0.55);
      updateProgress();
    }
    const timeoutMs = phase === 'boot'
      ? Math.max(600, Math.min(GLB_ATTEMPT_TIMEOUT_MS, stage.bootDeadline - performance.now()))
      : GLB_ATTEMPT_TIMEOUT_MS;
    const bufPromise = attemptNo === 1
      ? prefetchOrFetch(stage, timeoutMs)
      : fetchBuffer(stage, true, timeoutMs);
    bufPromise
      .then(buf => {
        if (phase === 'boot' && !stage.bootDone) {
          stage.progress = Math.max(stage.progress, 0.75);
          updateProgress();
        }
        return withTimeout(parseBuffer(buf), GLB_ATTEMPT_TIMEOUT_MS, '解析超时');
      })
      .then(gltf => {
        stage.inFlight = false;
        if (stage.installed) return;
        try {
          markInstalled(stage, gltf);
        } catch (err) {
          onAttemptFailed(stage, err, phase);
          return;
        }
        finishBootStage(stage);
      })
      .catch(err => onAttemptFailed(stage, err, phase));
  }

  function finishBoot() {
    prewarmPools(frac => showLoading('正在预热赛道与光影', 45 + Math.round(frac * 54)), () => {
      requestAnimationFrame(() => {
        bootReady = true;
        showLoading(failures ? '可以开跑，部分素材使用备用造型' : '赛道准备好了', 100);
        if (window.NaiwaBootUI) {
          window.NaiwaBootUI.setReady({ partial: failures > 0 });
        } else {
          bootBackdrop.classList.add('done');
          loadingPanel.classList.toggle('ready', failures === 0);
          startButton.disabled = false;
          startButton.removeAttribute('aria-busy');
          startLabel.textContent = '开跑';
          window.dispatchEvent(new CustomEvent('naiwa-boot-ready'));
        }
        bootReadyFired = true;
        markNeedsRender();
        if (startRequested) startGame();
        for (const stage of stages) {
          if (stage.failed && !stage.installed) scheduleBackgroundRetry(stage);
        }
      });
    });
  }

  const retryFailedNow = () => {
    if (!bootReadyFired) return;
    const now = performance.now();
    for (const stage of stages) {
      if (!stage.bootDone || stage.installed || stage.inFlight || !stage.failed) continue;
      // 事件触发同样节流；退避次数用尽后至少间隔 30 秒再试，避免切前后台/网络抖动时反复发请求
      const minGap = stage.bgRetry >= GLB_RETRY_BG_DELAYS.length ? 30000 : 3000;
      if (now - (stage.lastAttemptAt || 0) < minGap) continue;
      if (stage.bgTimer) { clearTimeout(stage.bgTimer); stage.bgTimer = 0; }
      handleAttempt(stage, 'bg');
    }
  };
  window.addEventListener('online', retryFailedNow);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) retryFailedNow(); });

  for (const stage of stages) {
    stage.deadlineTimer = setTimeout(() => {
      if (stage.installed || stage.bootDone) return;
      clearTimeout(stage.bootTimer);
      markFailed(stage, stage.lastError || new Error('加载超时'));
      finishBootStage(stage);
    }, GLB_BOOT_BUDGET_MS);
    handleAttempt(stage, 'boot');
  }
}

function animateChaser(action, dt, speed = 1) {
  if (chaserRig) {
    chaserRig.animate(action, dt, speed);
    return;
  }
  for (const [i, arm] of chaserBackup.userData.arms.entries()) {
    const swing = Math.sin(G.phase + i * Math.PI);
    arm.rotation.x = action === 'Grab' ? -1.38 : action === 'Run' ? swing * 0.55 : 0;
  }
}

function updateCaptureChaser(dt) {
  const { from, side } = G.capture;
  const elapsed = captureElapsed();
  if (elapsed >= CAPTURE_WALK) return updateCaptureWalk(dt, elapsed);
  const approach = THREE.MathUtils.smoothstep(elapsed, 0, 0.66);
  const x = THREE.MathUtils.lerp(from.x, G.px - side * CAPTURE_GAP_X, approach);
  const z = THREE.MathUtils.lerp(from.z, CAPTURE_GAP_Z, approach);
  const floor = G.support;
  const y = THREE.MathUtils.lerp(from.y, floor, approach);
  chaser.position.set(x, Math.max(y, floor), z);
  chaser.rotation.set(0, Math.atan2(G.px - x, -z), 0);
  chaser.visible = true;
  animateChaser(elapsed >= CAPTURE_REACH ? 'Grab' : 'Run', dt, 1.18);
  return G.surface;
}
function updateCaptureWalk(dt, elapsed) {
  const { side } = G.capture;
  const x = G.px - side * CAPTURE_GAP_X;
  const startZ = CAPTURE_GAP_Z;
  const turn = THREE.MathUtils.smoothstep(elapsed, CAPTURE_WALK, CAPTURE_WALK + 0.35);
  const walkT = Math.max(0, elapsed - (CAPTURE_WALK + 0.2));
  const z = startZ + 1.35 * walkT * THREE.MathUtils.smoothstep(walkT, 0, 0.4);
  const floor = G.support;
  const lastY = G.capture.walkY ?? chaser.position.y;
  G.capture.walkY = lastY + (floor - lastY) * Math.min(1, dt * 10);
  chaser.position.set(x, G.capture.walkY, z);
  const faceAtGrab = Math.atan2(side * CAPTURE_GAP_X, -startZ);
  chaser.rotation.set(0, THREE.MathUtils.lerp(faceAtGrab, 0, turn), 0);
  chaser.visible = true;
  animateChaser(walkT > 0.05 ? 'Run' : 'Grab', dt, 0.55);
  return G.surface;
}

function startChase(fromStumble = false) {
  G.chaseActive = true;
  G.chaseTime = 0;
  G.chaseFromStumble = fromStumble;
  G.chaseDuration = fromStumble && G.distance >= OVERDRIVE_START ? CHASE_DURATION_OVERDRIVE : CHASE_DURATION;
  if (fromStumble && typeof DirectorSys !== 'undefined') {
    const red = DirectorSys.chaseDurationReduction();
    if (red > 0) G.chaseDuration = Math.max(2.5, G.chaseDuration - red);
  }
}
function trackRunner() {
  if (G.distance <= chaseTrail[chaseTrail.length - 1].distance) return;
  chaseTrail.push({ distance: G.distance, x: G.px, y: G.py });
  while (chaseTrail.length > 2 && chaseTrail[1].distance < G.distance - CHASE_TRAIL_METRES) {
    chaseTrail.shift();
  }
}
function chasePosition(distance) {
  const next = chaseTrail.findIndex(point => point.distance >= distance);
  if (next <= 0) {
    const point = next === 0 ? chaseTrail[0] : chaseTrail[chaseTrail.length - 1];
    return { x: point.x, y: point.y, heading: 0 };
  }
  const a = chaseTrail[next - 1], b = chaseTrail[next];
  const span = b.distance - a.distance;
  const progress = (distance - a.distance) / span;
  return {
    x: THREE.MathUtils.lerp(a.x, b.x, progress),
    y: THREE.MathUtils.lerp(a.y, b.y, progress),
    heading: Math.atan((b.x - a.x) / span),
  };
}
function updateChaser(dt) {
  if (G.capture) return updateCaptureChaser(dt);
  if (G.state === 'menu') {
    chaser.visible = true;
    const portrait = camera.aspect < 0.95;
    chaser.position.set(portrait ? 0.98 : 3.36, 0, portrait ? 0.04 : -0.72);
    chaser.rotation.set(0, -0.34, 0);
    animateChaser(G.t % 10 >= 5.0 && G.t % 10 < 6.5 ? 'Greeting' : 'Idle', dt);
    return;
  }
  if (G.state === 'intro') {
    chaser.visible = true;
    chaser.position.copy(intro.dPos);
    chaser.rotation.set(0, intro.dRot, 0);
    animateChaser(intro.dAction, dt, intro.dSpeed);
    return;
  }
  if (G.chalkTeacherT > 0 && G.state === 'play') {
    G.chalkTeacherT = Math.max(0, G.chalkTeacherT - dt);
    const t = G.chalkTeacherT;
    const enter = t > 1.05 ? (1.35 - t) / 0.3 : t < 0.3 ? t / 0.3 : 1;
    const sideOff = G.px >= 0 ? -1.65 : 1.65;
    chaser.visible = true;
    chaser.position.set(G.px * 0.45 + sideOff * (1.15 - 0.15 * enter), 0, 6.3 - 2.1 * enter);
    chaser.rotation.set(0, Math.PI, 0);
    animateChaser('Grab', dt, 1.25);
    return;
  }
  if (G.state === 'play') trackRunner();
  chaser.visible = false;
  if (!G.chaseActive || (G.state !== 'play' && G.state !== 'dying')) return;
  G.chaseTime += dt;
  const t = G.chaseTime;
  const dur = G.chaseDuration || CHASE_DURATION;
  if (t >= dur) {
    G.chaseActive = false;
    if (G.chaseFromStumble && G.state === 'play') {
      G.chaseFromStumble = false;
      achRecord('stumbleEscaped');
    }
    return;
  }
  const entering = Math.min(1, t / 1.2);
  const exit = Math.max(0, (t - (dur - 0.8)) / 0.8);
  const gap = 8 - entering * 4.4 + exit * 4.4;
  const distance = G.distance - gap;
  // 在奶娃换道的位置换道，也沿着他的斜坡和跳跃路线追过去。
  const { x, y, heading } = chasePosition(distance);
  const surface = getTruckSurface(distance, x);
  const turn = THREE.MathUtils.clamp(heading, -0.65, 0.65);
  chaser.position.set(x, Math.max(y, surface?.height ?? 0), gap);
  chaser.rotation.set(0, Math.PI - turn, -turn * 0.16);
  chaser.visible = true;
  animateChaser(y - (surface?.height ?? 0) > 0.17 ? 'Jump' : 'Run', dt, Math.min(1.7, G.speed / 13));
  return surface;
}

/* ---------- 对象池 ---------- */
const pool = {};
let chalkGeos = null;
function createChalkMesh() {
  if (!chalkGeos) {
    chalkGeos = {
      box: new THREE.BoxGeometry(1.05, 0.42, 0.75),
      stripe: new THREE.BoxGeometry(1.08, 0.1, 0.78),
      stick: new THREE.CylinderGeometry(0.075, 0.075, 0.62, 10),
      ring: new THREE.RingGeometry(1.12, 1.44, 32),
      disc: new THREE.CircleGeometry(1.12, 28),
      matBox: applySharedToon(0xe23b2e),
      matStripe: applySharedToon(0xfff3d1),
      matStick: applySharedToon(0xffffff),
      matDisc: Models.applyWorldBend(new THREE.MeshBasicMaterial({
        color: 0xff2e1f, transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthWrite: false,
      })),
    };
  }
  const g = new THREE.Group();
  const box = new THREE.Mesh(chalkGeos.box, chalkGeos.matBox);
  box.position.y = 0.21;
  const stripe = new THREE.Mesh(chalkGeos.stripe, chalkGeos.matStripe);
  stripe.position.y = 0.24;
  g.add(box, stripe);
  for (let i = -1; i <= 1; i++) {
    const st = new THREE.Mesh(chalkGeos.stick, chalkGeos.matStick);
    st.rotation.z = Math.PI / 2;
    st.position.set(0, 0.5, i * 0.2);
    g.add(st);
  }
  const ringMat = applySharedBasicRing();
  const ring = new THREE.Mesh(chalkGeos.ring, ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.07;
  g.add(ring);
  const disc = new THREE.Mesh(chalkGeos.disc, chalkGeos.matDisc);
  disc.rotation.x = -Math.PI / 2;
  disc.position.y = 0.055;
  g.add(disc);
  Models.uref(g, 'groundRing', ring);
  Models.uref(g, 'groundDisc', disc);
  g.userData.poolKey = '';
  return g;
}
function applySharedToon(color) {
  return Models.applyWorldBend(new THREE.MeshToonMaterial({ color }));
}
function applySharedBasicRing() {
  return Models.applyWorldBend(new THREE.MeshBasicMaterial({
    color: 0xff3b2f, transparent: true, opacity: 0.78, side: THREE.DoubleSide, depthWrite: false,
  }));
}
function acquire(kind, type) {
  const key = kind + ':' + type;
  (pool[key] = pool[key] || []);
  let m = pool[key].pop();
  if (!m) {
    const T = TRUCK_TYPES[type];
    m = kind === 'obs'
      ? (type === 'chalk' ? createChalkMesh() : (T ? (T.oncoming ? Models.oncomingTruck(pick(TRUCK_COLORS)) : Models.truck(T.ramp, pick(TRUCK_COLORS), T.long)) : Models.obstacle(type)))
      : kind === 'meme' ? Models.memeBall()
      : kind === 'powder' ? makePickupProxy('powder')
      : kind === 'pad' ? Models.bouncePad()
      : kind === 'coin' ? makePickupProxy('coin') : Models.power(type);
  }
  m.rotation.set(0, 0, 0);
  m.scale.set(1, 1, 1);
  if (type === 'chalk' && m.userData.groundRing) {
    m.userData.groundRing.visible = true;
    m.userData.groundRing.material.opacity = 0.78;
    if (m.userData.groundDisc) m.userData.groundDisc.visible = true;
  }
  if (kind === 'obs' && TRUCK_TYPES[type]) {
    m.userData.sign.visible = true;
    if (m.userData.rampSign) m.userData.rampSign.visible = true;
    if (m.userData.jumpMarker) m.userData.jumpMarker.visible = false;
  }
  m.visible = true;
  scene.add(m);
  return m;
}
function poolCapForKind(kind, type) {
  return kind === 'coin' ? 320 : kind === 'powder' ? 96 : kind === 'power' ? 12 : kind === 'pad' ? 10 : (TRUCK_TYPES[type] ? 8 : 22);
}
function release(o) {
  if (!o || !o.mesh) return;
  scene.remove(o.mesh);
  o.mesh.visible = false;
  // 模型素材晚到后，仍在场上的旧备用造型不再回收到池里，避免后续继续复用几何体造型
  if (o.mesh.userData && o.mesh.userData.kitStale) {
    disposeObject(o.mesh);
    return;
  }
  const key = o.kind + ':' + o.type;
  // 池设安全上限：防止多轮长跑/超量道具后池无限膨胀；超出部分安全释放（共享几何/材质已由 disposeObject 保护）
  const cap = poolCapForKind(o.kind, o.type);
  const list = pool[key] || (pool[key] = []);
  if (list.length < cap) list.push(o.mesh);
  else disposeObject(o.mesh);
}
// 障碍物/灭霸 GLB 在启动后才重试成功时，清掉此前用备用造型预热的对象池；
// 场上正在使用的旧造型打上 kitStale 标记，回收时直接释放，新生成的障碍物改用高清 GLB 模型。
function refreshObstaclePool(types) {
  const typeSet = new Set(types);
  for (const type of typeSet) {
    const key = 'obs:' + type;
    const list = pool[key];
    if (!list || !list.length) continue;
    for (const mesh of list) disposeObject(mesh);
    // 原地清空：若正处于启动预热阶段，schedule() 捕获的同一数组引用仍有效，后续任务会直接生成新 GLB 造型
    list.length = 0;
  }
  const markStale = o => {
    if (o && o.kind === 'obs' && typeSet.has(o.type) && o.mesh && o.mesh.userData) o.mesh.userData.kitStale = true;
  };
  if (Array.isArray(G.objects)) for (const o of G.objects) markStale(o);
  if (Array.isArray(G.flyingObstacles)) for (const flight of G.flyingObstacles) markStale(flight && flight.obstacle);
}

// 奶瓶 / 空中奶粉：逻辑仍读写轻量 Group 代理（position/rotation/visible 100% 不变），渲染合并为共享 InstancedMesh。
// 每帧最多 3+2 = 5 次 Draw 替代原先约 135–190 次奶瓶描边奶瓶盖子网格 Draw，且外观（含描边与旋转浮动）完全一致。
function makePickupProxy(kind) {
  const g = new THREE.Group();
  g.userData.instancedKind = kind;
  return g;
}
const pickupBatches = { built: false, coin: null, powder: null };
function ensurePickupBatches() {
  if (pickupBatches.built) return;
  pickupBatches.built = true;
  const mk = (spec, capacity) => {
    const meshes = spec.parts.map(part => {
      const im = new THREE.InstancedMesh(part.geometry, part.material, capacity);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false;
      im.count = 0;
      im.visible = false;
      scene.add(im);
      return im;
    });
    return { spec, capacity, meshes };
  };
  if (Models.coinRenderSpec && Models.powderRenderSpec) {
    pickupBatches.coin = mk(Models.coinRenderSpec(), 420);
    pickupBatches.powder = mk(Models.powderRenderSpec(), 96);
  }
}
function syncInstancedPickups() {
  if (!pickupBatches.built) ensurePickupBatches();
  const bc = pickupBatches.coin, bp = pickupBatches.powder;
  if (!bc || !bp) return;
  let nc = 0, np = 0;
  // 直接按欧拉角计算列主序矩阵写进 Float32Array，跳过每个奶瓶的 Matrix4.compose + 多部件 Matrix4.toArray 对象链
  // （纯视觉矩阵与 o.mesh.updateMatrix() 等价；欧拉 X/Z 非零的异常情况走标准矩阵回退，逻辑层 position/rotation 完全不变）
  const writeInstance = (batch, idx, m) => {
    const meshes = batch.meshes;
    if (m.rotation.x !== 0 || m.rotation.z !== 0) {
      m.updateMatrix();
      for (let p = 0; p < meshes.length; p++) meshes[p].setMatrixAt(idx, m.matrix);
      return;
    }
    const cs = Math.cos(m.rotation.y), sn = Math.sin(m.rotation.y);
    const sx = m.scale.x, sy = m.scale.y, sz = m.scale.z;
    const px = m.position.x, py = m.position.y, pz = m.position.z;
    const e0 = cs * sx, e2 = -sn * sx, e5 = sy, e8 = sn * sz, e10 = cs * sz;
    for (let p = 0; p < meshes.length; p++) {
      const a = meshes[p].instanceMatrix.array, off = idx * 16;
      a[off] = e0; a[off + 1] = 0; a[off + 2] = e2; a[off + 3] = 0;
      a[off + 4] = 0; a[off + 5] = e5; a[off + 6] = 0; a[off + 7] = 0;
      a[off + 8] = e8; a[off + 9] = 0; a[off + 10] = e10; a[off + 11] = 0;
      a[off + 12] = px; a[off + 13] = py; a[off + 14] = pz; a[off + 15] = 1;
    }
  };
  for (const o of G.objects) {
    if (o.kind !== 'coin' && o.kind !== 'powder') continue;
    const m = o.mesh;
    if (!m || !m.visible || o.destroyed || o.resolved) continue;
    const mz = m.position.z;
    if (mz > 10 || mz < -128) continue;
    if (o.kind === 'coin') {
      if (nc >= bc.capacity) continue;
      writeInstance(bc, nc, m);
      nc++;
    } else {
      if (np >= bp.capacity) continue;
      writeInstance(bp, np, m);
      np++;
    }
  }
  for (const b of [bc, bp]) {
    const n = b === bc ? nc : np;
    for (const im of b.meshes) {
      im.count = n;
      im.visible = n > 0;
      im.instanceMatrix.needsUpdate = true;
    }
  }
}
// 每帧在 updateWorldMeshes 末尾同步一次实例矩阵（无论 o.mesh 是否在池中，位置旋转均来自原有逻辑）
const origUpdateWorldMeshes = updateWorldMeshes;
updateWorldMeshes = function updateWorldMeshesInstanced(dt) {
  origUpdateWorldMeshes(dt);
  syncInstancedPickups();
};

// 开局前真预热：分批构造模型 + 把模型挂进主 scene 渲染到 64x64 离屏 RT，一次性完成 Shader 编译、贴图采样、VBO 上传。
// 不占用原子 2s 大 job，每帧按 5.5ms 时间预算切分，消除开跑后首次见到街景/黄昏灯效/导演道具的编译卡顿。
const PREWARM_OBSTACLES = ['alarm', 'gang', 'bing', 'thanos', 'emo', 'phone', 'parcel', 'ironbox'];
function prewarmPools(progress, ready) {
  const jobs = [];
  const schedule = (key, count, make) => {
    const list = pool[key] || (pool[key] = []);
    for (let i = list.length; i < count; i++) jobs.push(() => {
      const mesh = make();
      mesh.visible = false;
      list.push(mesh);
    });
  };
  schedule('coin:coin', 96, () => makePickupProxy('coin'));
  schedule('powder:powder', 28, () => makePickupProxy('powder'));
  for (const type of ['shield', 'sprint', 'magnet']) schedule('power:' + type, 3, () => Models.power(type));
  schedule('pad:bubblepad', 4, () => Models.bouncePad());
  for (const type of PREWARM_OBSTACLES) schedule('obs:' + type, 3, () => Models.obstacle(type));
  schedule('obs:chalk', 3, createChalkMesh);
  for (const type of Object.keys(TRUCK_TYPES)) {
    const T = TRUCK_TYPES[type];
    schedule('obs:' + type, 2, () => T.oncoming ? Models.oncomingTruck(pick(TRUCK_COLORS)) : Models.truck(T.ramp, pick(TRUCK_COLORS), T.long));
  }
  schedule('meme:jntm', 1, Models.memeBall);

  let phase = 'create';
  let nextJob = 0;
  const warmBatches = [];
  let batchIdx = 0, totalBatches = 0;
  const warmRT = new THREE.WebGLRenderTarget(64, 64, { depthBuffer: true });
  const camPos = new THREE.Vector3(), camDir = new THREE.Vector3(), tmpPos = new THREE.Vector3();
  const tmpRight = new THREE.Vector3(), identityM4 = new THREE.Matrix4();
  let guardFrames = 0;
  // 每个预热环境只含与目标场景一致的灯光数量/雾参数（保证 program cache key 与真实渲染完全一致），
  // 每批仅放 ≤2 个材质样本 -> 单帧最多 link 1~2 个 Shader，杜绝一帧内同时初始化几十个材质导致 2~3 秒主线程冻结
  const warmEnvMain = { envScene: makeWarmEnvScene(scene), camera, key: 'main' };
  const warmEnvHome = homeStage ? { envScene: makeWarmEnvScene(homeStage.scene), camera: homeStage.camera, key: 'home' } : null;
  const tempInstancedSamples = [];
  let postWarmIdx = 0; // 0=player 蒙皮, 1=chaser 蒙皮, 2=后处理与收尾

  function makeWarmEnvScene(srcScene) {
    const s = new THREE.Scene();
    s.fog = srcScene.fog || null;
    if ('environment' in s) s.environment = srcScene.environment || null;
    srcScene.traverse(n => {
      if (n.isLight) {
        const l = n.clone();
        l.visible = true;
        l.castShadow = false;
        s.add(l);
      }
    });
    return s;
  }

  function kindOfNode(n) {
    if (n.isSkinnedMesh) return 'skin';
    if (n.isInstancedMesh) return 'inst';
    if (n.isSprite) return 'sprite';
    if (n.isPoints) return 'points';
    if (n.isLine) return 'line';
    return n.isMesh ? 'mesh' : null;
  }
  function makeSampleForKind(kind, geo, mat) {
    let m;
    if (kind === 'inst') {
      m = new THREE.InstancedMesh(geo, mat, 1);
      m.setMatrixAt(0, identityM4);
      m.instanceMatrix.needsUpdate = true;
      m.count = 1;
      tempInstancedSamples.push(m);
    } else if (kind === 'sprite') m = new THREE.Sprite(mat);
    else if (kind === 'points') m = new THREE.Points(geo, mat);
    else if (kind === 'line') m = new THREE.Line(geo, mat);
    else m = new THREE.Mesh(geo, mat);
    m.frustumCulled = false;
    return m;
  }

  function collectMaterialsFrom(rootNode, envInfo, seenSet, listOut) {
    if (!rootNode) return;
    rootNode.traverse(n => {
      const kind = kindOfNode(n);
      if (!kind || kind === 'skin') return;
      const mats = Array.isArray(n.material) ? n.material : (n.material ? [n.material] : []);
      for (const mat of mats) {
        if (!mat) continue;
        const key = envInfo.key + ':' + mat.uuid + ':' + kind;
        if (seenSet.has(key)) continue;
        seenSet.add(key);
        listOut.push({ sample: makeSampleForKind(kind, n.geometry, mat), envInfo });
      }
    });
  }

  function buildGpuBatches() {
    ensurePickupBatches();
    const seen = new Set();
    const items = [];
    // 1) 池内预创建对象（覆盖全部障碍、货车、道具、闪屏材质）
    for (const list of Object.values(pool)) {
      for (const m of list) collectMaterialsFrom(m, warmEnvMain, seen, items);
    }
    // 2) 奶瓶/奶粉 InstancedMesh 真实几何材质（USE_INSTANCING 变体）与实物非实例化变体
    if (pickupBatches.coin) for (const im of pickupBatches.coin.meshes) {
      const key = warmEnvMain.key + ':' + im.material.uuid + ':inst';
      if (!seen.has(key)) { seen.add(key); items.push({ sample: makeSampleForKind('inst', im.geometry, im.material), envInfo: warmEnvMain }); }
    }
    if (pickupBatches.powder) for (const im of pickupBatches.powder.meshes) {
      const key = warmEnvMain.key + ':' + im.material.uuid + ':inst';
      if (!seen.has(key)) { seen.add(key); items.push({ sample: makeSampleForKind('inst', im.geometry, im.material), envInfo: warmEnvMain }); }
    }
    const cSample = Models.coin(), pSample = Models.milkPowder();
    collectMaterialsFrom(cSample, warmEnvMain, seen, items);
    collectMaterialsFrom(pSample, warmEnvMain, seen, items);
    collectMaterialsFrom(Models.lamp(), warmEnvMain, seen, items);
    collectMaterialsFrom(Models.lamp(), warmEnvMain, seen, items); // lamp 原型缓存去重，路灯 dusk fx 已含
    // 3) 主场景当前可见装饰（地面、天空、远山、posts、树林、已铺设街景）材质
    collectMaterialsFrom(scene, warmEnvMain, seen, items);
    // 4) 首页 homeStage 材质（在其自身灯光/雾与相机下预热）
    if (warmEnvHome) collectMaterialsFrom(homeStage.scene, warmEnvHome, seen, items);

    for (let i = 0; i < items.length; i += 2) {
      // 同一场景内的相邻两个材质合并为一个 ≤2 样本小批
      const pair = items.slice(i, i + 2);
      warmBatches.push(pair);
    }
    totalBatches = warmBatches.length + 3; // 后附 player 蒙皮批 + chaser 蒙皮批 + 后处理/收尾批
  }

  function warmActorInIsolation(actorNodes, cam, envScene) {
    const saved = [];
    const wPos = new THREE.Vector3(), wDir = new THREE.Vector3();
    cam.updateMatrixWorld();
    cam.getWorldPosition(wPos); cam.getWorldDirection(wDir);
    const anchorPt = wPos.clone().addScaledVector(wDir, 7);
    for (let i = 0; i < actorNodes.length; i++) {
      const a = actorNodes[i];
      if (!a) continue;
      saved.push({ a, parent: a.parent, pos: a.position.clone(), vis: a.visible, scale: a.scale.clone() });
      envScene.add(a);
      a.visible = true;
      a.position.copy(anchorPt).add(new THREE.Vector3((i - 0.5) * 1.8, -1.4, 0));
      a.updateMatrixWorld(true);
    }
    const hiddenRigs = [];
    for (const { a } of saved) {
      a.traverse(n => { if (!n.visible) { hiddenRigs.push(n); n.visible = true; } });
    }
    try {
      renderer.setRenderTarget(warmRT);
      renderer.render(envScene, cam);
    } catch (e) { console.warn('角色预热跳过', e); }
    finally {
      renderer.setRenderTarget(null);
      for (const n of hiddenRigs) n.visible = false;
      for (const s of saved) {
        envScene.remove(s.a);
        if (s.parent) s.parent.add(s.a);
        s.a.position.copy(s.pos);
        s.a.scale.copy(s.scale);
        s.a.visible = s.vis;
      }
    }
  }

  function runOneGpuStep() {
    if (batchIdx < warmBatches.length) {
      const batch = warmBatches[batchIdx++];
      const envInfo = batch[0].envInfo;
      const wScene = envInfo.envScene;
      const cam = envInfo.camera;
      try {
        cam.updateMatrixWorld();
        cam.getWorldPosition(camPos); cam.getWorldDirection(camDir);
        tmpRight.crossVectors(camDir, cam.up).normalize();
        tmpPos.copy(camPos).addScaledVector(camDir, 8);
        for (let i = 0; i < batch.length; i++) {
          const s = batch[i].sample;
          s.position.copy(tmpPos).addScaledVector(tmpRight, (i - (batch.length - 1) * 0.5) * 1.5);
          wScene.add(s);
          s.updateMatrixWorld(true);
        }
        renderer.setRenderTarget(warmRT);
        renderer.render(wScene, cam);
      } catch (e) { console.warn('GPU 材质预热跳过', e); }
      finally {
        renderer.setRenderTarget(null);
        for (const it of batch) if (it.sample.parent === wScene) wScene.remove(it.sample);
      }
      return;
    }
    if (postWarmIdx === 0) {
      postWarmIdx++;
      const envS = makeWarmEnvScene(scene);
      warmActorInIsolation([player], camera, envS);
      return;
    }
    if (postWarmIdx === 1) {
      postWarmIdx++;
      const envS = makeWarmEnvScene(scene);
      warmActorInIsolation([chaser, chaserBackup].filter(Boolean), camera, envS);
      return;
    }
    // 最后一个步骤：所有场景材质均已编译，后处理高画质在这里只编译自身全屏后处理 Shader；
    // 非 Bloom 档随后立刻 postFX.release() 释放 RenderTarget 显存（已编译 program 仍保留在渲染器缓存中）
    try {
      postFX.render(scene, camera, { bloom: 0.3, danger: 0.2, overdrive: 0.2, chroma: 0.2, time: 1 });
      if (!bloomEnabled) postFX.release?.();
    } catch (e) { console.warn('后处理预热跳过', e); }
    for (const im of tempInstancedSamples) im.dispose();
    tempInstancedSamples.length = 0;
    warmBatches.length = 0;
    warmRT.dispose();
    prewarmGpuDone = true;
    progress(1);
    phase = 'done';
    ready();
  }

  function prewarmFrame() {
    if (phase === 'done') return;
    if (++guardFrames > 900) {
      // 极端异常兜底：绝不卡死在加载页
      try { warmRT.dispose(); } catch (e) {}
      for (const im of tempInstancedSamples) { try { im.dispose(); } catch (e) {} }
      prewarmGpuDone = true;
      phase = 'done';
      progress(1);
      ready();
      return;
    }
    const start = performance.now();
    if (phase === 'create') {
      while (nextJob < jobs.length && performance.now() - start < 4.5) {
        const job = jobs[nextJob++];
        try { job(); } catch (e) { console.warn('预热资源跳过异常项', e); }
      }
      progress(jobs.length ? (nextJob / jobs.length) * 0.30 : 0.30);
      if (nextJob >= jobs.length) {
        buildGpuBatches();
        phase = 'gpu';
      }
    } else if (phase === 'gpu') {
      // 自适应时间预算：至少 1 批、最多 6 批；快机上把多个小批压进同一帧（≤4.5ms），
      // 慢机上单批超预算即停，仍保持「一帧最多 link 少量 Shader」的防冻结语义。
      let steps = 0;
      do {
        runOneGpuStep();
        steps++;
      } while (phase === 'gpu' && steps < 6 && performance.now() - start < 4.5);
      if (phase === 'gpu') progress(0.30 + 0.70 * Math.min(1, batchIdx / totalBatches));
    }
    if (phase !== 'done') requestAnimationFrame(prewarmFrame);
  }
  // 预热前把 bend 置零保证样本点在相机正前方视锥内
  Models.setWorldBend(0, 0, camera);
  requestAnimationFrame(prewarmFrame);
}

/* ---------- 赛道生成 ---------- */
function addObs(type, laneX, pos) {
  const obstacle = { kind: 'obs', type, wx: laneX, trackPos: pos, resolved: false,
    seed: Math.random() * 10, mesh: acquire('obs', type) };
  G.objects.push(obstacle);
  return obstacle;
}
function addCoin(laneX, pos, y, truck = null) {
  G.objects.push({ kind: 'coin', type: 'coin', wx: laneX, trackPos: pos, baseY: y, truck, resolved: false,
    seed: Math.random() * 10, mesh: acquire('coin', 'coin') });
}
function addMilkPowder(laneX, pos) {
  G.objects.push({ kind: 'powder', type: 'powder', wx: laneX, trackPos: pos, baseY: JETPACK_ALTITUDE, resolved: false,
    seed: Math.random() * 10, mesh: acquire('powder', 'powder') });
}
function spawnAerialPowder() {
  // 火箭高空飞行期间沿三车道稀疏蜿蜒排布高价值金装奶粉罐（每罐 +5 奶瓶）
  while (G.sprint > 0 && G.nextPowderPos <= G.jetFlightEnd && G.nextPowderPos < G.distance + 135) {
    addMilkPowder(LANE_X[G.powderLane], G.nextPowderPos);
    G.powderStreak++;
    if (challengeState.active) {
      // 同种子挑战局：高空奶粉分布用位置哈希推导，绝不消耗主赛道 rngState（飞不飞都不偏移地面布局）
      const h1 = Math.sin(G.nextPowderPos * 12.9898 + 78.233) * 43758.5453;
      const u1 = h1 - Math.floor(h1);
      const h2 = Math.sin(G.nextPowderPos * 39.3468 + 11.135) * 24634.6345;
      const u2 = h2 - Math.floor(h2);
      if (G.powderStreak >= 2 + (u1 < 0.45 ? 1 : 0)) {
        const dirs = G.powderLane === 0 ? [1] : G.powderLane === 2 ? [-1] : [-1, 1];
        G.powderLane += dirs[Math.floor(u2 * dirs.length) % dirs.length];
        G.powderStreak = 0;
      }
      G.nextPowderPos += 17.5 + u2 * 5;
    } else {
      if (G.powderStreak >= 2 + (sChance(0.45) ? 1 : 0)) {
        const dirs = G.powderLane === 0 ? [1] : G.powderLane === 2 ? [-1] : [-1, 1];
        G.powderLane += sPick(dirs);
        G.powderStreak = 0;
      }
      G.nextPowderPos += sRand(17.5, 22.5);
    }
  }
}
const COIN_SPACING = 4.8;
function addCoinRow(laneX, pos, n = 4, y = 0, truck = null) {
  for (let i = 0; i < n; i++) addCoin(laneX, pos + i * COIN_SPACING, y, truck);
}
function addLaneChangeCoins(fromX, toX, pos) {
  if (fromX === toX) return;
  addCoin(fromX, pos - COIN_SPACING, 0);
  addCoin((fromX + toX) / 2, pos - COIN_SPACING / 2, 0);
  addCoin(toX, pos, 0);
}
function addLowObstacleCoins(laneX, center) {
  const distance = Math.min(12.2, runningSpeed(center) * JUMP_TIME);
  const count = Math.max(2, Math.round(distance / COIN_SPACING));
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    const arc = 4 * t * (1 - t) * JUMP_V * JUMP_V / (2 * GRAVITY);
    addCoin(laneX, center + (t - 0.5) * distance, arc);
  }
}
function pickPowerType(pos) {
  const over = pos >= OVERDRIVE_START;
  // 火箭属于高收益道具（概率上调 +10%：常规 25%，3000m 狂暴后 19%、冷却 560–780m）
  const rocketChance = over ? 0.19 : 0.25;
  if (challengeState.active) {
    const key = Math.round(pos * 100) | 0;
    if (challengePosUnit(key, 0x51f15eed) < rocketChance) return 'sprint';
    return challengePosUnit(key, 0x2c1b3c6d) < (over ? 0.36 : 0.52) ? 'shield' : 'magnet';
  }
  if (pos >= G.nextRocketAllowed && G.sprint <= 0 && sChance(rocketChance)) {
    G.nextRocketAllowed = pos + (over ? sRand(560, 780) : sRand(360, 520));
    return 'sprint';
  }
  return sChance(over ? 0.36 : 0.52) ? 'shield' : 'magnet';
}
function addPower(laneX, pos, type = pickPowerType(pos)) {
  G.objects.push({ kind: 'power', type, wx: laneX, trackPos: pos, resolved: false, seed: Math.random() * 10, mesh: acquire('power', type) });
}
/* 梗道具：篮球（鸡你太美） */
function addMeme(laneX, pos) {
  G.objects.push({ kind: 'meme', type: 'jntm', wx: laneX, trackPos: pos, resolved: false, baseY: 0, seed: Math.random() * 10, mesh: acquire('meme', 'jntm') });
}
/* 查询脚下的几何表面，不依赖玩家当前高度。 */
function getTruckSurface(distance, x) {
  let surface = null;
  for (const o of G.objects) {
    const T = TRUCK_TYPES[o.type];
    if (!T) continue;
    const offset = distance - o.trackPos;
    const frontBound = T.oncoming ? -(T.half + TRUCK.cabLength) : -T.half;
    const backBound = T.oncoming ? T.half : (T.half + TRUCK.cabLength);
    const ramp = !T.oncoming && offset < -T.half;
    if (offset > backBound || (ramp ? (!T.ramp || offset < -T.half - TRUCK.rampLength) : offset < frontBound)) continue;
    const width = ramp ? TRUCK.rampWidth : TRUCK.roofWidth;
    if (Math.abs(o.wx - x) > width / 2 + FOOT_REACH) continue;
    const height = ramp ? rampHeight(o.trackPos - T.half, distance) : TRUCK.roofHeight;
    if (!surface || height > surface.height) surface = { truck: o, height, ramp };
  }
  return surface;
}
function runningSpeed(distance) {
  // 3000m 前保持平缓封顶 27 m/s；3000m 起进入狂暴模式突破封顶，稳步升至 34.5 m/s
  const lateDistance = Math.max(0, distance - 500);
  const base = Math.min(13 + distance * 0.014 + lateDistance * 0.005, 27);
  if (distance <= OVERDRIVE_START) return base;
  return Math.min(34.5, base + 1.8 + (distance - OVERDRIVE_START) * 0.0022);
}
function placeTruck(type, laneX, entrance) {
  const { half, ramp } = TRUCK_TYPES[type];
  return addObs(type, laneX, entrance + half + (ramp ? TRUCK.rampLength : 0));
}
function truckEnd(truck) {
  const T = TRUCK_TYPES[truck.type];
  return truck.trackPos + (T.oncoming ? T.half : T.half + TRUCK.cabLength);
}
function roofCoins(truck, arrival = null, departure = Infinity) {
  const { half, ramp } = TRUCK_TYPES[truck.type];
  // 只有带斜坡、玩家可直接跑上去的货车才生成车顶奶瓶；无斜坡货车不生成
  if (!ramp) return;
  const deckStart = truck.trackPos - half;
  const deckEnd = truck.trackPos + half;
  if (ramp && arrival === null) {
    for (const progress of [0.25, 0.65]) {
      const pos = deckStart - TRUCK.rampLength * (1 - progress);
      addCoin(truck.wx, pos, rampHeight(deckStart, pos), truck);
    }
  }
  const first = Math.max(deckStart + 0.8, (arrival ?? deckStart) + 0.8);
  const last = Math.min(deckEnd - 0.48, departure - 1.05);
  for (let pos = first; pos <= last; pos += COIN_SPACING) {
    addCoin(truck.wx, pos, TRUCK.roofHeight, truck);
  }
}
function extendConvoy(from, type, laneX, opening) {
  const end = truckEnd(from);
  const takeoff = end - (opening ? 2.65 : sRand(2.55, 3.15));
  const speed = runningSpeed(takeoff);
  const arrival = takeoff + speed * JUMP_TIME;
  const { ramp, long } = TRUCK_TYPES[type];
  // 以预计落点反推下一辆车的位置，给短车的落点也留出前后余量。
  const landingOffset = opening ? (ramp ? -0.95 : 4.95)
    : ramp ? -sRand(0.75, 1.35) : long ? sRand(2.8, 3.8) : sRand(2.15, 2.65);
  const entrance = Math.max(end + 3.2, arrival - landingOffset - (ramp ? TRUCK.rampLength : 0));
  const truck = placeTruck(type, laneX, entrance);
  const direction = -Math.sign(laneX - from.wx) * Math.PI / 5;
  Models.markTruckJump(from.mesh, from.trackPos - takeoff, direction);
  return { truck, takeoff, arrival };
}
function nextTruckLayout(overdrive = false) {
  if (overdrive && sChance(0.55)) {
    const hardChoices = HARD_TRUCK_LAYOUTS.filter(l => l !== G.lastTruckLayout);
    const chosen = sPick(hardChoices.length ? hardChoices : HARD_TRUCK_LAYOUTS);
    G.lastTruckLayout = chosen;
    return chosen;
  }
  if (G.truckDeck.length === 0) G.truckDeck = TRUCK_LAYOUTS.slice();
  const choices = G.truckDeck.length > 1
    ? G.truckDeck.filter(layout => layout !== G.lastTruckLayout)
    : G.truckDeck;
  const layout = sPick(choices);
  G.truckDeck.splice(G.truckDeck.indexOf(layout), 1);
  G.lastTruckLayout = layout;
  return layout;
}
function spawnConvoy(pos) {
  const opening = pos === FIRST_ROAD_SECTION;
  const overdrive = pos >= OVERDRIVE_START;
  const { route, parallel } = opening ? OPENING_TRUCK_LAYOUT : nextTruckLayout(overdrive);
  const adjacentTrucks = opening || route.some(([, lane]) => lane === 1);
  const previousLane = G.openLane;
  assignOpenLane(sPick(LANE_X.filter(x => Math.abs(x - G.openLane) <= LANE_X[2] && (!adjacentTrucks || x !== 0))));
  addLaneChangeCoins(previousLane, G.openLane, pos);
  const lanes = LANE_X.filter(x => x !== G.openLane);
  if (opening ? lanes[0] !== 0 : sChance(0.5)) lanes.reverse();
  const [entryType, entryLane] = route[0];
  let truck = placeTruck(entryType, lanes[entryLane], pos);
  let arrival = null;
  for (const [type, lane] of route.slice(1)) {
    const link = extendConvoy(truck, type, lanes[lane], opening);
    roofCoins(truck, arrival, link.takeoff);
    truck = link.truck;
    arrival = link.arrival;
  }
  roofCoins(truck, arrival);
  let end = truckEnd(truck);
  if (parallel) {
    const staggered = placeTruck(parallel, lanes[1], pos + sRand(1.8, 5.7));
    if (TRUCK_TYPES[parallel].ramp) roofCoins(staggered);
    end = Math.max(end, truckEnd(staggered));
  }
  const coinStart = previousLane === G.openLane ? pos : pos + COIN_SPACING;
  addCoinRow(G.openLane, coinStart, Math.max(1, Math.floor((end - coinStart) / COIN_SPACING) + 1));
  G.nextConvoy = end + (overdrive ? sRand(28, 48) : sRand(44, 78));
  return end;
}
function spawnShieldRun(pos) {
  const lane = G.openLane === 0 ? sPick([LANE_X[0], LANE_X[2]]) : 0;
  addPower(lane, pos, 'shield');
  const truck = placeTruck('truck', lane, pos + 10);
  addCoinRow(G.openLane, pos + 1.2, 4);
  const end = truckEnd(truck);
  // 3000m 后护盾保底路线间隔拉长（从 115–165m 延至 280–400m），显著提高生存含金量
  G.nextShieldRun = end + (pos >= OVERDRIVE_START ? sRand(280, 400) : sRand(115, 165));
  return end;
}
function spawnOncomingWave(pos) {
  // 3000m 狂暴模式专属：来车预警清空路段（必留至少 1 条完全安全通道，绝不与静态障碍穿模）
  const previousLane = G.openLane;
  assignOpenLane(sPick(LANE_X.filter(x => Math.abs(x - G.openLane) <= LANE_X[2])));
  addLaneChangeCoins(previousLane, G.openLane, pos);
  const sides = LANE_X.filter(x => x !== G.openLane);
  if (sChance(0.5)) sides.reverse();

  const doubleCar = pos >= OVERDRIVE_START + 1400 || sChance(0.65);
  const stepMult = 1 + Math.floor(Math.max(0, pos - OVERDRIVE_START) / 100) * 0.02;
  const first = addObs('oncoming', sides[0], pos + 40);
  first.oncoming = true;
  first.moveSpeed = sRand(10.5, 13.5) * 1.1 * stepMult;

  let end = pos + 44;
  if (doubleCar) {
    const second = addObs('oncoming', sides[1], pos + 56);
    second.oncoming = true;
    second.moveSpeed = sRand(10.5, 13.5) * 1.1 * stepMult;
    end = pos + 58;
  }
  const coinStart = previousLane === G.openLane ? pos : pos + COIN_SPACING;
  addCoinRow(G.openLane, coinStart, Math.max(3, Math.floor((end - 6 - coinStart) / COIN_SPACING) + 1));
  G.nextOncoming = end + sRand(95, 155);
  return end;
}
// 奶瓶雨奖励关：每逢整 1000 米（跳过 3000 米狂暴转场本身）开启一段 135m 无高压纯奶瓶狂欢走廊
const BONUS_BAND_SPAN = 135;
const BONUS_BAND_PAD = 24;
function bonusBandBase(pos) {
  if (pos < 1000) return 0;
  const base = Math.floor(pos / 1000) * 1000;
  return base === OVERDRIVE_START ? 0 : base;
}
function inBonusBand(pos) {
  const base = bonusBandBase(pos);
  return base > 0 && pos >= base + BONUS_BAND_PAD && pos < base + BONUS_BAND_PAD + BONUS_BAND_SPAN;
}
function purgeBonusBandObstacles() {
  if (!G.objects.length || G.distance > 200000) return;
  let write = 0;
  const removedTrucks = [];
  for (const o of G.objects) {
    let drop = false;
    if (o.kind === 'obs' && !o.destroyed) {
      const T = TRUCK_TYPES[o.type];
      const nearP = o.trackPos - (T ? (T.half + (T.ramp ? TRUCK.rampLength : 0)) : 1.5);
      const farP = T ? truckEnd(o) : o.trackPos + 1.5;
      // 覆盖货车整车/斜坡跨度，跨界压进奖励走廊的一律清掉
      const b1 = bonusBandBase(nearP), b2 = bonusBandBase(farP);
      for (const bBase of [b1, b2]) {
        if (bBase > 0) {
          const s0 = bBase + BONUS_BAND_PAD, s1 = s0 + BONUS_BAND_SPAN;
          if (farP >= s0 && nearP <= s1) { drop = true; break; }
        }
      }
      if (drop && T) removedTrucks.push(o);
    } else if (o.kind === 'coin' && o.truck) {
      for (const tr of removedTrucks) {
        if (o.truck === tr) { drop = true; break; }
      }
    }
    if (drop) { o.resolved = true; release(o); continue; }
    G.objects[write++] = o;
  }
  G.objects.length = write;
}
function spawnPattern(pos) {
  const bBase = bonusBandBase(pos);
  if (bBase > 0 && pos >= bBase && pos < bBase + BONUS_BAND_PAD) {
    return bBase + BONUS_BAND_PAD; // 奖励走廊前的缓冲带不刷障碍，防止车队尾巴伸进奶瓶雨
  }
  if (bBase > 0 && pos >= bBase + BONUS_BAND_PAD && pos < bBase + BONUS_BAND_PAD + BONUS_BAND_SPAN) {
    // 奖励走廊内部不刷障碍/车队/来车，只刷密集波浪奶瓶 + 入口磁吸小羊
    G.nextConvoy = Math.max(G.nextConvoy, bBase + BONUS_BAND_PAD + BONUS_BAND_SPAN + 45);
    G.nextShieldRun = Math.max(G.nextShieldRun, bBase + BONUS_BAND_PAD + BONUS_BAND_SPAN + 50);
    if (bBase >= OVERDRIVE_START) G.nextOncoming = Math.max(G.nextOncoming, bBase + BONUS_BAND_PAD + BONUS_BAND_SPAN + 55);
    if (G.bonusBandSpawned !== bBase) {
      G.bonusBandSpawned = bBase;
      addPower(G.openLane, pos + 3, 'magnet');
    }
    for (let i = 0; i < 7; i++) {
      const p = pos + i * 1.85;
      const wave = Math.round(1 + 1.02 * Math.sin((p - bBase) * 0.095));
      const wLane = Math.max(0, Math.min(2, wave));
      const otherLane = (wLane + (i % 2 === 0 ? 1 : 2)) % 3;
      addCoin(LANE_X[wLane], p, 0);
      addCoin(LANE_X[otherLane], p + 0.7, i % 3 === 0 ? 1.1 : 0);
    }
    return pos + 12.4;
  }
  const overdrive = pos >= OVERDRIVE_START;
  if (overdrive && pos >= G.nextOncoming) return spawnOncomingWave(pos);
  if (pos >= G.nextConvoy) return spawnConvoy(pos);
  if (pos >= G.nextShieldRun) return spawnShieldRun(pos);

  // 让奶瓶始终跟着可通行的车道，每组过去后留出下一次换道的距离。
  const previousLane = G.openLane;
  assignOpenLane(sPick(LANE_X.filter(x => Math.abs(x - G.openLane) <= LANE_X[2])));
  addLaneChangeCoins(previousLane, G.openLane, pos);
  const sides = LANE_X.filter(x => x !== G.openLane);
  if (sChance(0.5)) sides.reverse();
  const rowPool = overdrive ? HARD_STREET_ROWS : STREET_ROWS;
  const row = sPick(rowPool.filter(pattern => pattern !== G.lastStreetRow));
  G.lastStreetRow = row;
  let end = pos + 6.4;
  for (const [i, slot] of row.entries()) {
    const lane = sides[i];
    // 3000m 后偶发 12% 概率在边路补刷道具（比常规稀缺），保证长跑仍有翻盘博弈
    if (overdrive && i === 1 && slot !== 'truck' && sChance(0.12)) {
      addPower(lane, pos);
      continue;
    }
    if (slot === 'truck') {
      const truck = placeTruck(sPick(['truck', 'ramptruck', 'longtruck', 'longramptruck']), lane, pos);
      if (TRUCK_TYPES[truck.type].ramp) roofCoins(truck);
      end = Math.max(end, truckEnd(truck));
    } else if (slot === 'meme') addMeme(lane, pos + 1.2);
    else if (slot === 'power') addPower(lane, pos);
    else {
      const variants = slot === 'low' ? ['alarm', 'gang'] : ['thanos', 'emo', 'phone'];
      const obstaclePos = pos + 2.4;
      addObs(slot === 'bing' ? slot : sPick(variants), lane, obstaclePos);
      if (slot === 'low') addLowObstacleCoins(lane, obstaclePos);
    }
  }
  // 3000m 狂暴模式核心：主通道以 62%→75% 概率放置「必跳(闹钟/栏杆)」或「必滑(画饼)」形成全三车道组合阵，100% 有解
  const fullBlockChance = overdrive ? Math.min(0.75, 0.62 + (pos - OVERDRIVE_START) * 0.00004) : 0;
  let openBlocked = null;
  if (overdrive && sChance(fullBlockChance)) {
    openBlocked = sChance(0.52) ? 'low' : 'bing';
    const openObsPos = previousLane !== G.openLane ? pos + 3.4 : pos + 2.6;
    if (openBlocked === 'low') {
      addObs(sPick(['alarm', 'gang']), G.openLane, openObsPos);
      addLowObstacleCoins(G.openLane, openObsPos);
      end = Math.max(end, pos + 9.2); // 留足落地缓冲，杜绝跳进下一排死局
    } else {
      addObs('bing', G.openLane, openObsPos);
      addCoinRow(G.openLane, pos + 0.6, 2);
      end = Math.max(end, pos + 7.4);
    }
  }
  if (!openBlocked) {
    const coinStart = previousLane === G.openLane ? pos : pos + COIN_SPACING;
    addCoinRow(G.openLane, coinStart, Math.max(2, Math.floor((end - coinStart) / COIN_SPACING) + 1));
  }
  return end;
}
const sceneryPools = Object.create(null);
const sceneryProxyPools = Object.create(null);
const SCENERY_POOL_MAX = 24;
function retireScenery(entry) {
  const { mesh } = entry;
  scene.remove(mesh);
  mesh.visible = false;
  if (mesh.userData && mesh.userData.sceneryInstanced) {
    Models.releaseSceneryProxy(mesh);
    const bkey = mesh.userData.batchKey;
    const bpool = sceneryProxyPools[bkey] || (sceneryProxyPools[bkey] = []);
    if (bpool.length < SCENERY_POOL_MAX) bpool.push(mesh);
    return;
  }
  const key = mesh.userData.poolKey;
  if (!key) { disposeObject(mesh); return; }
  const pool = sceneryPools[key] || (sceneryPools[key] = []);
  if (pool.length < SCENERY_POOL_MAX) pool.push(mesh);
  else disposeObject(mesh);
}
function addScenery(factory, x, pos, rotation = 0, y = 0.1, scale = 1, key = null) {
  if (streetKitReady && key) {
    const bpool = sceneryProxyPools[key] || (sceneryProxyPools[key] = []);
    let proxy = bpool.pop();
    if (proxy) Models.activateSceneryProxy(proxy);
    else proxy = Models.acquireSceneryProxy(key, factory);
    if (proxy) {
      proxy.visible = true;
      proxy.position.set(x, y, G.distance - pos);
      proxy.rotation.set(0, rotation, 0);
      if (Array.isArray(scale)) proxy.scale.set(scale[0], scale[1], scale[2]);
      else proxy.scale.setScalar(scale);
      const far = proxy.position.z < -streetLodDistance();
      Models.setStreetDetail(proxy, far);
      G.buildings.push({ trackPos: pos, mesh: proxy, far, key, fallbackFactory: null });
      return;
    }
  }
  const batch = !streetKitReady && factory !== Models.crosswalk;
  const poolable = Boolean(key) && !batch;
  const pool = poolable ? (sceneryPools[key] || (sceneryPools[key] = [])) : null;
  let mesh = pool?.pop();
  if (mesh) {
    mesh.visible = true;
  } else {
    mesh = factory();
    if (poolable) mesh.userData.poolKey = key;
  }
  if (batch && !mesh.userData.sceneryBatched) {
    Models.batchScenery(mesh);
    mesh.userData.sceneryBatched = true;
  }
  mesh.position.set(x, y, G.distance - pos);
  mesh.rotation.set(0, rotation, 0);
  if (Array.isArray(scale)) mesh.scale.set(scale[0], scale[1], scale[2]);
  else mesh.scale.setScalar(scale);
  const far = mesh.position.z < -streetLodDistance();
  Models.setStreetDetail(mesh, far);
  scene.add(mesh);
  G.buildings.push({ trackPos: pos, mesh, far, key,
    fallbackFactory: streetKitReady || factory === Models.crosswalk ? null : factory });
}
function besidePond(pos, side) {
  const center = side < 0 ? 30 : 122;
  return Math.abs(pos % DISTRICT_LENGTH - center) < 12;
}
// 结合 street-kit.glb 实测包围盒：width 为转正 ±90° 后沿马路方向的宽度，setback 让门前台阶紧贴外路沿（x≈±6.59）
const BUILDING_SPEC = {
  CampusLibrary: { width: 7.0, setback: 10.20, scaleY: [0.96, 1.09] },
  AcademicHall:  { width: 6.6, setback: 10.25, scaleY: [0.95, 1.09] },
  Dormitory:     { width: 6.3, setback: 9.85,  scaleY: [0.96, 1.10] },
  TeaCorner:     { width: 6.1, setback: 10.10, scaleY: [0.96, 1.09] },
  MilkMarket:    { width: 6.8, setback: 10.20, scaleY: [0.96, 1.08] },
  ParkPavilion:  { width: 5.9, setback: 12.40, scaleY: [0.95, 1.05] },
};
function spawnBuildingSide(side, cursor) {
  const district = districtAt(cursor), zone = DISTRICTS.indexOf(district);
  const districtBase = Math.floor(Math.max(0, cursor) / DISTRICT_LENGTH) * DISTRICT_LENGTH;
  const districtEnd = districtBase + DISTRICT_LENGTH;
  const facing = side < 0 ? Math.PI / 2 : -Math.PI / 2;

  // 躺平公园保持开阔绿地与稀疏亭台，正面同样朝向马路
  if (zone === 2) {
    const center = cursor + 3;
    if (cursor + 6.5 <= districtEnd && !besidePond(center, side) && !besidePond(center, -side) && Math.random() < 0.34) {
      const [name, sign, color] = pick(district.buildings);
      const spec = BUILDING_SPEC[name];
      const setback = spec.setback + rand(-0.6, 1.2);
      addScenery(() => Models.building(name, sign, color, 5.3, 3.1), side * setback,
        center, facing, 0, [1, rand(spec.scaleY[0], spec.scaleY[1]), 1],
        `building|${name}|${sign}|${color}`);
    }
    const step = rand(12.5, 16.5);
    return cursor + step > districtEnd ? Math.max(6.5, districtEnd - cursor) : step;
  }

  // 大学城与商业街：地标预留段（早八钟楼 / 奶昔补给站）严格避让防穿模
  const hasLandmark = (zone === 0 && side < 0) || (zone === 1 && side > 0);
  const resStart = districtBase + 25.0, resEnd = districtBase + 35.0;
  const lastKey = side < 0 ? 'lastBuildingL' : 'lastBuildingR';
  const opening = cursor < 10;
  const candidates = district.buildings.filter(b => b[0] !== G[lastKey]);
  const [name, sign, color] = opening
    ? district.buildings[side < 0 ? 0 : (cursor < 0 ? 1 : 2)]
    : pick(candidates.length ? candidates : district.buildings);
  const spec = BUILDING_SPEC[name];

  if (hasLandmark && cursor + spec.width > resStart && cursor < resEnd) {
    const preGap = resStart - cursor;
    if (preGap >= 1.1) {
      addScenery(() => Models.alleyFiller(zone), side * 8.15, cursor + preGap / 2,
        facing, 0, [Math.min(1.05, Math.max(0.55, preGap / 2.2)), 1, 1], `alley|${zone}`);
    }
    return Math.max(2, resEnd - cursor);
  }

  const center = cursor + spec.width / 2;
  const setback = spec.setback + rand(-0.14, 0.14);
  const sy = opening ? 1 : rand(spec.scaleY[0], spec.scaleY[1]);
  const height = zone === 0 ? 7.3 : 4.9;
  addScenery(() => Models.building(name, sign, color, 5.5, height), side * setback,
    center, facing, 0, [1, sy, 1], `building|${name}|${sign}|${color}`);
  G[lastKey] = name;

  const gap = rand(1.15, 1.85);
  const nextEdge = cursor + spec.width + gap;
  if (nextEdge < districtEnd && (!hasLandmark || nextEdge <= resStart || cursor >= resEnd)) {
    addScenery(() => Models.alleyFiller(zone), side * 8.15, cursor + spec.width + gap / 2,
      facing, 0, [Math.min(1.0, gap / 2.05), 1, 1], `alley|${zone}`);
  }
  return spec.width + gap;
}
function spawnBackdrop(pos) {
  const district = districtAt(pos), zone = DISTRICTS.indexOf(district);
  if (zone === 2) {
    const nextDistrict = (Math.floor(Math.max(0, pos) / DISTRICT_LENGTH) + 1) * DISTRICT_LENGTH;
    return Math.max(12, nextDistrict - pos);
  }
  const block = pos % DISTRICT_LENGTH;
  const pool = zone === 0
    ? [['AcademicHall', 0xd7c7ab], ['Dormitory', 0xd39c79], ['CampusLibrary', 0xc48a70]]
    : [['MilkMarket', 0xaac1ad], ['TeaCorner', 0xd4a07a], ['AcademicHall', 0xd7c7ab]];
  for (const side of [-1, 1]) {
    // 避开早八钟楼正后方视野，让钟楼塔尖轮廓清晰衬在天空前
    if (zone === 0 && side < 0 && block > 21 && block < 41) continue;
    const [name, color] = pick(pool);
    const facing = side < 0 ? Math.PI / 2 : -Math.PI / 2;
    addScenery(() => Models.backdropBuilding(name, color), side * rand(18.8, 22.4),
      pos + rand(-1.4, 1.4), facing, 0, [1.22, rand(1.32, 1.78), 1.15], `backdrop|${name}`);
  }
  return rand(11.0, 13.5);
}
function spawnLandmarks(pos) {
  const zone = DISTRICTS.indexOf(districtAt(pos));
  if (zone === 0) {
    addScenery(() => Models.landmark('CampusClock', '早八钟楼'), -9.55, pos, Math.PI / 2, 0, 1, 'landmark|clock');
  } else if (zone === 1) {
    addScenery(() => Models.landmark('MilkCourt', '奶昔补给站'), 9.45, pos, -Math.PI / 2, 0, 1, 'landmark|milk');
  } else {
    const second = pos % DISTRICT_LENGTH > 100;
    addScenery(() => Models.landmark('ParkPond'), second ? 11.8 : -11.55, pos,
      second ? Math.PI : 0, 0, 1, 'landmark|pond');
    addScenery(() => Models.landmark('ParkWalk'), second ? -11.8 : 11.8, pos - 1.5,
      second ? Math.PI : 0, 0, 1, 'landmark|walk');
    return second ? DISTRICT_LENGTH - 92 : 92;
  }
  return DISTRICT_LENGTH;
}
function nearGantry(pos) {
  const hit = center => pos >= center - 11.4 && pos <= center + 2.4;
  return hit(G.lastGantry) || hit(G.nextGantry);
}
function spawnScenery(pos) {
  const zone = DISTRICTS.indexOf(districtAt(pos));
  const index = Math.floor(pos / 14);
  const blockMain = nearGantry(pos);
  const blockBack = nearGantry(pos + 3.8);
  for (const side of [-1, 1]) {
    const facing = side < 0 ? Math.PI / 2 : -Math.PI / 2;
    const addTree = blossom => {
      if (blockMain) return;
      addScenery(() => Models.tree(blossom), side * rand(5.8, 6.05), pos,
        rand(-0.38, 0.38), 0.12, rand(0.86, 1.08), `tree|${blossom ? 'blossom' : 'plane'}`);
    };
    // 公交站穿插出现，其余位置按区域使用不同组合（避开人行天桥左右楼梯占位）
    if (!blockMain && zone !== 2 && index > 0 && index % 13 === (side < 0 ? 3 : 9)) {
      addScenery(Models.busStop, side * 5.4, pos, facing, 0.1, 1, 'busStop');
      continue;
    }
    if (zone === 2) {
      const shore = besidePond(pos, side);
      if (!shore) {
        addTree(index % 3 === 0);
        addScenery(Models.parkTree, side * rand(10.8, 15.6), pos + rand(-1, 2), 0, 0,
          rand(1.08, 1.34), 'tree|poplar');
      }
      if (!blockBack && index % 3 === 0) addScenery(Models.flowerBed, side * 4.91, pos + 3.8, facing, 0.1, 1, 'flowerBed');
      if (!blockBack && (shore || index % 4 === 1)) addScenery(Models.bench, side * 5.8, pos + 4, facing, 0.1, 1, 'bench');
      if (!shore && index % 4 === (side < 0 ? 0 : 2)) {
        addScenery(Models.garden, side * 8.7, pos + 5.5, facing, 0, rand(0.88, 1.15), 'garden');
        addScenery(Models.parkTree, side * 19.6, pos + 8.4, 0.8, 0, rand(1.18, 1.45), 'tree|poplar');
      }
      if (!shore && index % 6 === (side < 0 ? 1 : 4)) {
        addScenery(Models.fountain, side * 9.05, pos + 5.4, 0, 0, 0.92, 'fountain');
      }
    } else if (zone === 0) {
      if (index % 2 === 0) addTree(index % 6 === (side < 0 ? 0 : 2));
      else if (!blockMain) addScenery(Models.flowerBed, side * 5.05, pos, facing, 0.1, 1, 'flowerBed');
      if (!blockBack && (index % 5 === 0 || index % 5 === 2)) addScenery(Models.bench, side * 5.8, pos + 3.8, facing, 0.1, 1, 'bench');
    } else {
      if (!blockMain && index % 7 === (side < 0 ? 2 : 4)) addScenery(Models.stall, side * 6.0, pos, facing, 0.1, 1, 'stall');
      else if (index % 3 === 0) addTree(false);
      else if (!blockMain) addScenery(Models.flowerBed, side * 5.03, pos, facing, 0.1, 1, 'flowerBed');
    }
  }
}
function disposeObject(root) {
  if (!root) return;
  scene.remove(root);
  root.traverse(n => {
    // three r128 的 Sprite geometry 是全局共享单例，任何 Sprite 都不能 dispose geometry
    if (!n.isSprite && n.geometry && !n.userData.sharedAsset) n.geometry.dispose();
    const materials = n.material ? (Array.isArray(n.material) ? n.material : [n.material]) : [];
    for (const m of materials) {
      if (!m || (m.userData && m.userData.sharedMaterial)) continue;
      if (m.map && !(m.userData && m.userData.sharedMap) && !(n.userData && n.userData.sharedMap)) m.map.dispose();
      m.dispose();
    }
  });
}
const sceneryStreams = [
  ['nextBuildingL', pos => spawnBuildingSide(-1, pos)],
  ['nextBuildingR', pos => spawnBuildingSide(1, pos)],
  ['nextBackdrop', spawnBackdrop],
  ['nextScenery', pos => { spawnScenery(pos); return 14; }],
  ['nextLandmark', spawnLandmarks],
  ['nextCrosswalk', pos => {
    // 位置哈希决定斑马线与间距：纯装饰，不消耗赛道 rngState，也不受菜单停留帧数影响
    if (posRand01('crosswalk-show', Math.round(pos)) < 0.68) {
      addScenery(Models.crosswalk, 0, pos, 0, 0.028, 1, 'crosswalk');
    }
    return 38 + posRand01('crosswalk-gap', Math.round(pos)) * 20;
  }],
  ['nextLamp', pos => {
    const side = (Math.floor(pos / 16) % 2) ? 1 : -1;
    if (!nearGantry(pos)) addScenery(Models.lamp, side * 4.9, pos, side < 0 ? 0 : Math.PI, 0.1, 1, 'lamp');
    return 16;
  }],
  ['nextGantry', pos => {
    const district = districtAt(pos);
    const market = district === DISTRICTS[1];
    G.lastGantry = pos;
    addScenery(() => Models.gantry(district.name, market), 0, pos, 0, 0, 1, `gantry|${district.name}`);
    // 降低天桥出现频率（约每 165–245m 出现一座，位置哈希确定且不碰赛道 rngState）
    return 165 + posRand01('gantry-gap', Math.round(pos)) * 80;
  }],
];

function ensureWorld() {
  const menu = G.state === 'menu';
  const sceneryEnd = G.distance + (menu ? 82 : 112);
  // 优先补齐近处，每帧最多生成三组场景。开始页与开跑共用同一段街景。
  for (let i = 0; i < 3; i++) {
    let nearest = sceneryStreams[0];
    for (const stream of sceneryStreams) {
      if (G[stream[0]] < G[nearest[0]]) nearest = stream;
    }
    const [key, spawn] = nearest;
    if (G[key] >= sceneryEnd) break;
    G[key] += spawn(G[key]);
  }
  if (menu) return;

  if (!G.debugFreezeSpawn && G.nextSpawn < G.distance + 150) {
    const fromPos = G.nextSpawn;
    const end = spawnPattern(G.nextSpawn);
    const bBase = bonusBandBase(fromPos);
    const inBandSpawn = bBase > 0 && fromPos >= bBase && fromPos < bBase + BONUS_BAND_PAD + BONUS_BAND_SPAN;
    // 奶瓶雨走廊内连续铺满不留空档；平时 3000m 前封顶 11.5m，狂暴后收紧至 9.6 → 8.4m
    const gap = inBandSpawn
      ? 0.1
      : (end >= OVERDRIVE_START
        ? Math.max(8.4, 9.6 - Math.min(1.2, (end - OVERDRIVE_START) * 0.0005))
        : Math.min(11.5, Math.max(6.4, 5.2 + runningSpeed(end) * 0.22)));
    const gapMult = (typeof DirectorSys !== 'undefined' && !inBandSpawn) ? DirectorSys.spawnGapMult() : 1;
    G.nextSpawn = end + gap * gapMult;
  }
  spawnAerialPowder();
  purgeBonusBandObstacles();
  // 原地压缩数组，避免每帧 filter 生成新数组增加 GC 停顿。
  let write = 0;
  for (const o of G.objects) {
    const T = TRUCK_TYPES[o.type];
    const lastVisible = T
      ? truckEnd(o) + TRUCK.cabOverhang + camera.position.z + 2
      : o.trackPos + 8;
    if (G.distance < lastVisible) G.objects[write++] = o;
    else release(o);
  }
  G.objects.length = write;
  write = 0;
  for (const b of G.buildings) {
    if (b.trackPos - G.distance > -10 - (b.mesh.userData.sceneryTail ?? 0)) G.buildings[write++] = b;
    else retireScenery(b);
  }
  G.buildings.length = write;
}

/* ---------- 特效 ---------- */
const popupsEl = document.getElementById('popups');
function popup(text, color = '#fff6e3') {
  const el = document.createElement('div');
  el.className = 'popup';
  el.textContent = text;
  el.style.color = color;
  el.style.left = (50 + rand(-8, 8)) + '%';
  popupsEl.appendChild(el);
  setTimeout(() => el.remove(), 1100);
}
function burst(x, y, z, color, n = 10, spd = 8, shape = 2, size = 0.24, lifeMax = 0.65, gravity = 18, roadScroll = 0) {
  if (typeof DirectorSys !== 'undefined') n = Math.max(1, Math.round(n * DirectorSys.particleScale()));
  particleSys.burst(x, y, z, color, n, spd, shape, size, lifeMax, gravity, roadScroll);
}

const FLIGHT_SECONDS = 0.92;
const FLASH_SECONDS = 0.30;
let flashTexture;
function makeSkyFlash() {
  if (!flashTexture) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext('2d');
    const glow = ctx.createRadialGradient(64, 64, 3, 64, 64, 64);
    glow.addColorStop(0, 'rgba(255, 246, 186, 0.95)');
    glow.addColorStop(0.43, 'rgba(255, 220, 103, 0.37)');
    glow.addColorStop(1, 'rgba(255, 220, 103, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 128, 128);
    ctx.beginPath();
    ctx.moveTo(64, 5);
    ctx.quadraticCurveTo(69, 60, 123, 64);
    ctx.quadraticCurveTo(69, 68, 64, 123);
    ctx.quadraticCurveTo(59, 68, 5, 64);
    ctx.quadraticCurveTo(59, 60, 64, 5);
    ctx.closePath();
    ctx.strokeStyle = '#ffcf54';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = '#fffef5';
    ctx.fill();
    flashTexture = new THREE.CanvasTexture(canvas);
  }
  return new THREE.Sprite(Models.applyWorldBend(new THREE.SpriteMaterial({ map: flashTexture, depthWrite: false, fog: false })));
}

function hasImpactPower() { return G.sprint > 0 || G.jetDescent > 0 || G.shield > 0 || G.invuln > 0; }

function throwObstacle(obstacle, opts = null) {
  const free = !!(opts && opts.free);
  if (!free && G.sprint <= 0 && G.jetDescent <= 0 && G.shield > 0) G.shield--;
  obstacle.resolved = true;
  if (!free) achRecord('elbow', { type: obstacle.type, isTruck: Boolean(TRUCK_TYPES[obstacle.type]) });
  const { mesh, type, wx, trackPos } = obstacle;
  const center = (STREET_TOP[type] ?? TRUCK.roofHeight) / 2;
  const firstZ = G.distance - trackPos;
  const pivot = new THREE.Group();
  pivot.position.set(wx, center, firstZ);
  mesh.position.set(0, -center, 0);
  const labels = [];
  mesh.traverse(node => {
    if ((!node.isSprite && !node.userData?.contactShadow) || !node.visible) return;
    node.visible = false;
    labels.push(node);
  });
  if (mesh.userData.jumpMarker?.visible) {
    mesh.userData.jumpMarker.visible = false;
    labels.push(mesh.userData.jumpMarker);
  }
  pivot.add(mesh);
  const flash = makeSkyFlash();
  flash.visible = false;
  scene.add(pivot, flash);
  G.objects = G.objects.filter(o => {
    if (o === obstacle) return false;
    if (o.truck !== obstacle || o.pull) return true;
    o.resolved = true;
    release(o);
    return false;
  });
  const side = wx === 0 ? pick([-1, 1]) : Math.sign(wx);
  G.flyingObstacles.push({ obstacle, pivot, flash, labels, center, firstZ, side, age: 0 });
  G.shake = Math.max(G.shake, 0.34);
  G.hitStop = Math.max(G.hitStop, 0.042);
  G.fovPunch = Math.max(G.fovPunch, 4.6);
  G.speedPulse = Math.max(G.speedPulse, 0.58);
  G.chromaPulse = Math.max(G.chromaPulse, 0.85);
  G.shieldImpact = 1.0;
  landingRings.spawn(G.px, G.py, -0.45, 0xffe478, 2.6, 0.36);
  burst(G.px, G.py + 0.85, -0.2, 0xffdf66, 12, 9.5, 1, 0.34, 0.58, 12);
  burst(G.px, G.py + 0.75, -0.2, 0xff9a3c, 10, 8.5, 3, 0.26, 0.52, 16);
  AudioSys.smash();
  const throwBonus = shopMods().shieldThrowBonus || 0;
  if (throwBonus > 0) {
    G.bonusScore = (G.bonusScore || 0) + throwBonus;
    popup(`肘开！+${throwBonus}米`, '#ffe788');
  } else {
    popup('肘开！', '#ffe788');
  }
  G.elbowCount = (G.elbowCount || 0) + 1;
  addCombo(2);
  G.bonusScore += G.comboMult * 3;
  G.score = Math.floor(G.distance) + G.bonusScore;
  haptic(15);
  if (typeof DirectorSys !== 'undefined') DirectorSys.onAction('elbow', { obstacle, opts });
}

function releaseFlight(flight) {
  const { obstacle, labels } = flight;
  flight.pivot.remove(obstacle.mesh);
  obstacle.mesh.position.set(0, 0, 0);
  for (const label of labels) label.visible = true;
  release(obstacle);
  scene.remove(flight.pivot, flight.flash);
  flight.flash.material.dispose();
}

function updateFlyingObstacles(dt) {
  for (let i = G.flyingObstacles.length - 1; i >= 0; i--) {
    const flight = G.flyingObstacles[i];
    const { pivot, flash, obstacle, center, firstZ, side } = flight;
    flight.age += dt;
    if (flight.age >= FLIGHT_SECONDS + FLASH_SECONDS) {
      releaseFlight(flight);
      G.flyingObstacles.splice(i, 1);
      continue;
    }
    const u = Math.min(1, flight.age / FLIGHT_SECONDS);
    const climb = 1 - (1 - u) ** 1.6;
    pivot.position.set(obstacle.wx + side * (1.4 * u + 1.0 * u * u),
      center + 8.4 * climb, firstZ - 7 * u - 10 * u * u);
    pivot.rotation.set(5.6 * u * u, side * 1.45 * Math.PI * 2 * u, side * 0.65 * u);
    pivot.scale.setScalar(1 - 0.84 * u * u);
    if (u === 1) {
      if (!flash.visible) AudioSys.chime(1568, 0.13, 0.1);
      const sparkle = (flight.age - FLIGHT_SECONDS) / FLASH_SECONDS;
      pivot.visible = false;
      flash.visible = true;
      flash.position.copy(pivot.position);
      flash.scale.setScalar(1.2 + 2.8 * Math.min(1, sparkle * 4));
      flash.material.opacity = (1 - Math.max(0, (sparkle - 0.22) / 0.78)) ** 1.35;
    }
  }
}

/* ---------- 新玩法系统：连击 / 擦身 / 老师粉笔头 / 奶瓶雨 / 皮肤特权 ---------- */
const COMBO_WINDOW = 2.6;
function comboMaxMult() { return shopSkins().crown ? 5 : 4; }
function comboMultFor(n) { return Math.min(comboMaxMult(), 1 + Math.floor(n / 8)); }
function addCombo(points) {
  if (G.state !== 'play' || points <= 0) return;
  const prevMult = G.comboMult;
  const prevMilestone = Math.floor(G.combo / 25);
  G.combo += points;
  G.comboTimer = (typeof DirectorSys !== 'undefined') ? DirectorSys.comboWindow() : COMBO_WINDOW;
  if (G.combo > G.maxCombo) G.maxCombo = G.combo;
  G.comboMult = comboMultFor(G.combo);
  if (G.comboMult > G.maxComboMult) G.maxComboMult = G.comboMult;
  if (G.comboMult > prevMult) {
    const col = G.comboMult >= 5 ? '#ffe66e' : G.comboMult === 4 ? '#ff9fcf' : G.comboMult === 3 ? '#d7b4ff' : '#8ef0c6';
    popup(`🔥 连击 ×${G.comboMult}！`, col);
    AudioSys.chime(587 * (1 + (G.comboMult - 2) * 0.22), 0.2, 0.16);
    AudioSys.chime(880 * (1 + (G.comboMult - 2) * 0.2), 0.22, 0.12, 0.07);
    G.chromaPulse = Math.max(G.chromaPulse, 0.35);
    G.speedPulse = Math.max(G.speedPulse, 0.26);
    haptic(18);
  }
  if (Math.floor(G.combo / 25) > prevMilestone) {
    G.coins += 3;
    achRecord('coin', { amount: 3, fromMagnet: false });
    popup('连击奖励 +3🍼', '#8ef0c6');
  }
}
function breakCombo() {
  G.combo = 0;
  G.comboTimer = 0;
  G.comboMult = 1;
}
function triggerNearMiss() {
  if (G.state !== 'play' || G.nearMissCooldown > 0 || G.sprint > 0 || G.invuln > 0) return;
  G.nearMissCooldown = 0.68;
  G.nearMissSlow = 0.085;
  G.nearMissCount = (G.nearMissCount || 0) + 1;
  addCombo(2);
  const nearMult = (typeof DirectorSys !== 'undefined') ? (DirectorSys.getModifiers().nearMissScoreMult || 1) : 1;
  const pts = Math.round(6 * G.comboMult * nearMult);
  G.bonusScore += pts;
  G.score = Math.floor(G.distance) + G.bonusScore;
  popup(`好险！擦身 +${pts}`, '#8ef0ff');
  AudioSys.noise(0.13, 0.1, 1900, 0, 1.4);
  AudioSys.chime(1318, 0.1, 0.09, 0.04);
  landingRings.spawn(G.px, G.py, 0, 0x8ef0ff, 1.9, 0.26);
  haptic(12);
  if (typeof DirectorSys !== 'undefined') DirectorSys.onAction('nearMiss');
}
function checkNearMisses() {
  if (G.state !== 'play' || G.sprint > 0) return;
  for (const o of G.objects) {
    if (o.kind !== 'obs' || o.resolved || o.destroyed || o.chalkPending || o._nmChecked || o.type === 'parcel') continue;
    const z = o.trackPos - G.distance;
    if (z > -1.42) continue;
    o._nmChecked = true;
    if (z < -7) continue;
    const dx = Math.abs(o.wx - G.px);
    if (TRUCK_TYPES[o.type]) {
      // 贴着货车侧面擦肩掠过（不在车顶高度上）
      if (dx > 1.18 && dx < 2.05 && G.py < TRUCK.roofHeight - 0.3) triggerNearMiss();
      continue;
    }
    const top = STREET_TOP[o.type] || 1;
    const lateralGraze = dx > 1.1 && dx < 1.95;
    const skimOver = top < 1.0 && dx < 0.95 && (G.py - top) > -0.02 && (G.py - top) < 0.55;
    if (lateralGraze || skimOver) triggerNearMiss();
  }
}
function spawnChalkThrow() {
  const lanes = [0, 1, 2];
  // Fisher-Yates 用独立粉笔随机流洗牌（不消耗赛道主 rngState），保证车道不重复
  for (let i = lanes.length - 1; i > 0; i--) {
    const j = Math.floor(nextChalkRand() * (i + 1));
    const tmp = lanes[i]; lanes[i] = lanes[j]; lanes[j] = tmp;
  }
  const count = (G.distance >= OVERDRIVE_START + 1500 && cChance(0.38)) ? 2 : 1;
  const basePos = G.distance + 46;
  for (let i = 0; i < count; i++) {
    const laneX = LANE_X[lanes[i]];
    const o = addObs('chalk', laneX, basePos + i * 3.5);
    o.chalkPending = true;
    o.chalkT = 0;
    o.chalkDur = 1.12;
    o.chalkStartX = G.px * 0.5 + (G.px >= 0 ? -1.6 : 1.6);
  }
  G.chalkTeacherT = 1.35;
  G.nextChalkPos = G.distance + cRand(78, 112);
  G.chalkHintUntil = G.t + 3.8;
  AudioSys.tone(1568, 0.14, 'triangle', 0.1, 1046);
  AudioSys.noise(0.18, 0.06, 2600, 0.08);
  popup('⚠️ 老师扔粉笔！跳过或躲开红圈', '#ffb36b');
  haptic(10);
}
function updateChalkFlights(simDt) {
  for (const o of G.objects) {
    if (o.type !== 'chalk') continue;
    const ring = o.mesh.userData.groundRing;
    const disc = o.mesh.userData.groundDisc;
    if (o.chalkPending) {
      o.chalkT += simDt;
      const k = Math.min(1, o.chalkT / o.chalkDur);
      const targetZ = G.distance - o.trackPos;
      const x = THREE.MathUtils.lerp(o.chalkStartX, o.wx, k);
      const y = THREE.MathUtils.lerp(2.5, 0, k) + Math.sin(Math.PI * k) * 3.2;
      const z = THREE.MathUtils.lerp(4.2, targetZ, k);
      o.mesh.position.set(x, y, z);
      o.mesh.rotation.z = (1 - k) * k * 12;
      if (ring) {
        ring.position.y = 0.07 - y;
        ring.material.opacity = 0.35 + 0.45 * Math.abs(Math.sin(G.t * 14));
      }
      if (disc) disc.position.y = 0.055 - y;
      if (k >= 1) {
        o.chalkPending = false;
        o.mesh.rotation.set(0, 0, 0);
        o.mesh.position.set(o.wx, 0, targetZ);
        if (ring) { ring.position.y = 0.07; ring.material.opacity = 0.82; }
        if (disc) disc.position.y = 0.055;
        burst(o.wx, 0.3, targetZ, 0xffffff, 10, 5, 2, 0.2, 0.4, 10);
        landingRings.spawn(o.wx, 0, targetZ, 0xffffff, 1.5, 0.25);
        AudioSys.noise(0.1, 0.09, 950);
        haptic(10);
      }
    } else if (ring) {
      const distAhead = o.trackPos - G.distance; // 正数表示在玩家前方
      const onScreen = distAhead > -4 && distAhead < 62;
      ring.material.opacity = onScreen ? 0.65 + 0.25 * Math.sin(G.t * 10) : 0;
      if (disc) disc.visible = onScreen;
      if (!onScreen) ring.visible = false;
    }
  }
}
function applySkinPerks() {
  const skins = shopSkins();
  if (skins.glasses) {
    G.magnet = Math.max(G.magnet || 0, 4.5);
    G.magnetMax = Math.max(G.magnetMax || 8, 8);
    const runAt = G.runId;
    setTimeout(() => { if (G.state === 'play' && G.runId === runAt) popup('🕶️ 墨镜加持：开局磁吸！', '#8fe8ff'); }, 900);
  }
  if (skins.crown) {
    const runAt = G.runId;
    setTimeout(() => { if (G.state === 'play' && G.runId === runAt) popup('👑 皇冠加持：连击上限 ×5！', '#ffe066'); }, 1850);
  }
}
function tryPassSave() {
  if (!shopSkins().pass || G.passUsed) return false;
  G.passUsed = true;
  G.invuln = 2.8; // 金牌保护期（独立计时，不触发老师追捕！）
  G.grace = 0;
  G.chaseActive = false;
  G.chaseFromStumble = false;
  G.chalkTeacherT = 0;
  G.jumpBuffer = 0;
  G.chromaPulse = 1; G.shieldImpact = 1; G.shake = 0.28;
  for (const o of G.objects.slice()) {
    if (o.kind === 'obs' && !o.resolved && !TRUCK_TYPES[o.type] && Math.abs(o.trackPos - G.distance) < 8 && Math.abs(o.wx - G.px) < 2.4) {
      throwObstacle(o, { free: true });
    }
  }
  burst(G.px, G.py + 1, 0, 0xffe478, 36, 11, 1, 0.4, 0.8, 4);
  landingRings.spawn(G.px, G.py, 0, 0xffe478, 4.2, 0.5);
  popup('📘 免交金牌！作业免谈！', '#ffe066');
  AudioSys.say('遥遥领先!', 1.5);
  AudioSys.achievement('secret', { withVoice: false });
  haptic([30, 40, 30]);
  return true;
}

/* ---------- 玩家动作 ---------- */
function moveLane(dir) {
  const next = Math.max(0, Math.min(2, G.lane + dir));
  if (next === G.lane) return;
  G.lane = next;
  if (G.sliding > 0) G.sliding = 0; // 左右滑可取消奶蛋出击，更丝滑
  bodyMotion(dir < 0 ? 'DodgeLeft' : 'DodgeRight', 0.32);
  G.speedPulse = Math.max(G.speedPulse, 0.24);
  AudioSys.dash(); AudioSys.fastSay('闪身步!'); popup('闪身步!', '#8fe8ff');
  achRecord('laneMove');
  if (typeof DirectorSys !== 'undefined') DirectorSys.onAction('laneMove');
}
function doJump() {
  if (G.sprint > 0) return;
  if (!G.grounded) {
    if (G.coyote > 0 && !G.jumping) {
      G.coyote = 0; // 土狼时间起跳
    } else {
      if (typeof DirectorSys !== 'undefined' && DirectorSys.tryDoubleJump()) return;
      // 跳跃缓冲：滞空时提前按跳，落地瞬间自动起跳（最长保留 0.12s）
      G.jumpBuffer = JUMP_BUFFER_TIME;
      return;
    }
  }
  G.jumpBuffer = 0;
  G.coyote = 0;
  if (G.sliding > 0) G.sliding = 0; // 跳跃可取消奶蛋出击
  const jumpFactor = (typeof DirectorSys !== 'undefined') ? DirectorSys.jumpVyFactor() : 1;
  G.vy = JUMP_V * jumpFactor; G.airTime = 0; G.jumpFrom = G.py;
  G.grounded = false; G.jumping = true;
  AudioSys.jump(); AudioSys.fastSay('中国人能飞'); popup('中国人能飞!', '#ffd93f');
  achRecord('jump');
  if (typeof DirectorSys !== 'undefined') DirectorSys.onAction('jump', { isDoubleJump: false });
}
function doSlide() {
  if (G.sprint > 0 || G.sliding > 0 || G.pendingSlide) return;
  G.jumpBuffer = 0; // 主动滑铲取消待起跳的缓冲
  const airSlam = !G.grounded;
  if (G.grounded) G.sliding = (typeof DirectorSys !== 'undefined') ? DirectorSys.slideDuration() : SLIDE_DURATION;
  else { G.vy = -24; G.pendingSlide = true; }
  G.rollTime = 0;
  AudioSys.slide(); AudioSys.fastSay('奶蛋出击!'); popup('奶蛋出击!', '#ffd93f');
  achRecord('slide', { airSlam });
  if (typeof DirectorSys !== 'undefined') DirectorSys.onAction('slide');
}

/* ---------- 碰撞与结算 ---------- */
function bodyMotion(name, duration) {
  G.motion = name;
  G.motionUntil = G.t + duration;
}

function crash() {
  if (G.state !== 'play') return;
  if (typeof DirectorSys !== 'undefined' && DirectorSys.tryWardSave()) return;
  if (tryPassSave()) { breakCombo(); return; }
  breakCombo();
  G.jumpBuffer = 0;
  activeTouch = null;
  G.state = 'dying';
  G.chaseFromStumble = false;
  G.deadTimer = CAPTURE_TOTAL;
  G.shake = 0.44;
  // 只有奶娃原本已稳稳站在平顶货车车顶时才保留脚下那辆车，其余情况统一落在开阔路面，彻底杜绝镜头穿进货车与障碍物
  const supportTruck = (G.grounded && G.surface && !G.surface.ramp && G.py >= TRUCK.roofHeight - 0.25)
    ? G.surface.truck : null;
  const supportSurface = supportTruck ? { truck: supportTruck, height: TRUCK.roofHeight, ramp: false } : null;
  setPlayerSurface(supportSurface);

  for (const flight of G.flyingObstacles) releaseFlight(flight);
  G.flyingObstacles.length = 0;

  const hiddenMeshes = [];
  const hideMesh = m => {
    if (m && m.visible) {
      m.visible = false;
      hiddenMeshes.push(m);
    }
  };
  for (const o of G.objects) {
    if (o === supportTruck) {
      if (o.mesh.userData.jumpMarker) hideMesh(o.mesh.userData.jumpMarker);
      o.mesh.traverse(node => { if (node.isSprite) hideMesh(node); });
      continue;
    }
    const half = TRUCK_TYPES[o.type]?.half ?? 2;
    if (Math.abs(o.trackPos - G.distance) <= 26 + half) {
      hideMesh(o.mesh);
    }
  }
  // 隐藏抓捕点紧邻的树冠、公交站、摊位、路灯与天桥，保留主街建筑立面作为背景，防止侧景镜头被近景物体遮挡
  for (const entry of G.buildings) {
    const z = G.distance - entry.trackPos;
    if (z < -16 || z > 18) continue;
    const k = entry.key || '';
    if (k.startsWith('building|') || k.startsWith('backdrop|') || k.startsWith('alley|') ||
        k.startsWith('landmark|') || k === 'crosswalk') continue;
    hideMesh(entry.mesh);
  }

  G.capture = {
    from: chaser.visible ? chaser.position.clone()
      : new THREE.Vector3(G.px, G.support, 3.9),
    side: G.px > 0 ? -1 : 1, height: G.py, touched: false,
    supportSurface, hiddenMeshes, next: 0, walkY: null,
  };
  G.capture.from.z = THREE.MathUtils.clamp(G.capture.from.z, 1.35, 5.8);
  setCoach('');
  AudioSys.eh();
  AudioSys.setBgmTempo(1);
  popupsEl.replaceChildren();
  AudioSys.noise(0.3, 0.15, 200); AudioSys.duckBGM(true);
  burst(G.px, G.py + 1, 0, 0xff5c5c, 24, 10);
  burst(G.px, G.py + 1, 0, 0xffd93f, 12, 8);
}
function showGameOver() {
  G.state = 'over';
  AudioSys.setBgmTempo(1);
  hideCutsceneOverlay();
  setCoach('');
  stage.dataset.comboMult = '1';
  const isRecord = DEBUG_START_DIST === 0 && G.score > G.best;
  if (isRecord) { G.best = G.score; safeStoreSet('naiwa-best-distance', String(G.best)); }
  if (typeof DirectorSys !== 'undefined') DirectorSys.finalizeRun();
  if (!G.runSettled) {
    G.runSettled = true;
    achRecord('runEnd', { distance: G.score, coins: G.coins, caught: true, hitType: G.lastHitType, isRecord });
  }
  document.getElementById('final-score').textContent = G.score;
  document.getElementById('final-coins').textContent = G.coins;
  document.getElementById('final-best').textContent = G.best;
  document.getElementById('new-record').classList.toggle('hidden', !isRecord);
  const s = G.score;
  const tier = s < 150 ? 'low' : s < 400 ? 'mid' : s < 900 ? 'high' : s < 1600 ? 'pro' : 'god';
  document.querySelector('#gameover .over-title').textContent = pick(OVER_TITLES);
  document.getElementById('verdict').textContent = pick(VERDICTS[tier]);
  const foot = document.getElementById('over-foot');
  if (foot) foot.textContent = '';
  const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  setTxt('final-combo', G.maxCombo || 0);
  setTxt('final-nearmiss', G.nearMissCount || 0);
  setTxt('final-elbows', G.elbowCount || 0);
  try { setTxt('final-total-coins', (typeof ShopSys !== 'undefined' && ShopSys.getBottles) ? ShopSys.getBottles() : G.coins); } catch (e) {}
  if (typeof DirectorSys !== 'undefined') DirectorSys.fillRecap();
  const restartBtn = document.getElementById('btn-restart');
  if (restartBtn) restartBtn.textContent = challengeState.active ? '重跑此路线' : '再来一局';
  const chRes = document.getElementById('challenge-result');
  if (chRes) {
    chRes.classList.toggle('hidden', !challengeState.active);
    chRes.classList.remove('win', 'lose');
    if (challengeState.active) {
      if (challengeState.target > 0) {
        const diff = G.score - challengeState.target;
        chRes.textContent = diff >= 0
          ? `🏆 挑战成功！超越好友纪录 +${diff} 米！`
          : `💪 挑战惜败！还差 ${-diff} 米，再冲一把！`;
        chRes.classList.add(diff >= 0 ? 'win' : 'lose');
      } else {
        chRes.textContent = `🏁 种子 #${G.seed} 路线已跑完！点「发路线挑战」喊好友来 PK`;
      }
    }
  }
  document.getElementById('gameover').classList.remove('hidden');
  document.getElementById('hud').classList.add('hidden');
  document.getElementById('pause').classList.add('hidden');
  home.classList.add('hidden');
  document.getElementById('btn-restart').focus({ preventScroll: true });
  if (isRecord) AudioSys.say('遥遥领先!', 0);
  markNeedsRender();
}
function collectCoin(o, at, fromMagnet = false) {
  const prev = G.coins;
  const baseGain = (G.doubleMilk ? 2 : 1) * (G.distance >= OVERDRIVE_START ? 2 : 1);
  const coinCtx = (typeof DirectorSys !== 'undefined') ? DirectorSys.getCoinContext() : { greedyLevel: 0, outerBonusLaneX: null };
  const outerBonus = (coinCtx.outerBonusLaneX != null && o.kind === 'coin' && Math.abs(o.wx - coinCtx.outerBonusLaneX) < 0.6) ? baseGain : 0;
  const gain = Math.round(baseGain * (1 + 0.5 * (coinCtx.greedyLevel || 0))) + outerBonus;
  o.resolved = true; G.coins += gain;
  addCombo(1);
  AudioSys.coin();
  const p = at || { x: o.wx, y: (o.baseY || 0) + 0.6, z: -(o.trackPos - G.distance) };
  burst(p.x, p.y, p.z, 0xfffdf2, 5, 5.2, 2, 0.22, 0.48, 16);
  burst(p.x, p.y, p.z, 0xffdf59, 4, 6.2, 1, 0.30, 0.52, 8);
  if (Math.floor(prev / 10) < Math.floor(G.coins / 10)) { AudioSys.say('666!', 1.5); popup(`666! ${G.coins} 奶币`, '#ffd93f'); }
  achRecord('coin', { amount: gain, fromMagnet });
  if (typeof DirectorSys !== 'undefined') DirectorSys.onAction('coin');
}
function collectPowder(o, at, fromMagnet = false) {
  const prev = G.coins;
  const gain = (G.doubleMilk ? 10 : 5) * (G.distance >= OVERDRIVE_START ? 2 : 1);
  o.resolved = true; G.coins += gain;
  addCombo(2);
  AudioSys.coin();
  AudioSys.chime(2093, 0.14, 0.14, 0.08);
  const p = at || { x: o.wx, y: (o.baseY || JETPACK_ALTITUDE) + 0.75, z: -(o.trackPos - G.distance) };
  burst(p.x, p.y, p.z, 0xffe066, 10, 7.8, 1, 0.36, 0.62, 7);
  burst(p.x, p.y, p.z, 0x5ed4ff, 6, 6.2, 1, 0.30, 0.54, 7);
  popup(`金装奶粉 +${gain} 🍼`, '#ffe066');
  if (Math.floor(prev / 10) < Math.floor(G.coins / 10)) AudioSys.say('666!', 1.5);
  achRecord('powder', { amount: gain, fromMagnet });
  if (typeof DirectorSys !== 'undefined') DirectorSys.onAction('powder');
}
function collectMeme(o) {
  const gain = (G.doubleMilk ? 10 : 5) * (G.distance >= OVERDRIVE_START ? 2 : 1);
  o.resolved = true; G.coins += gain;
  AudioSys.coin();
  popup(`鸡你太美! +${gain} 奶币`, '#ffd93f');
  burst(o.wx, 1.0, -(o.trackPos - G.distance), 0xff9a2e, 10, 8, 1, 0.34, 0.6, 12);
  burst(o.wx, 1.0, -(o.trackPos - G.distance), 0xffe478, 6, 6.5, 2, 0.24, 0.55, 16);
  achRecord('meme', { amount: gain });
}

function triggerRocketFlight(fromLoadout = false) {
  const escaped = G.chaseFromStumble && G.chaseActive;
  const dur = shopMods().sprintDuration;
  G.sprint = dur;
  G.sprintMax = dur;
  G.jetDescent = 0;
  G.sliding = 0; G.pendingSlide = false; G.jumping = false; G.grounded = false; G.surface = null; G.vy = 0;
  G.lastRoofTruck = null;
  G.chaseActive = false; // 升空甩开地面的豆包老师
  G.chaseFromStumble = false;
  const cruiseSpeed = runningSpeed(G.distance) * JETPACK_SPEED_MULT;
  G.nextPowderPos = Math.max(G.nextPowderPos, G.distance + 18);
  G.jetFlightEnd = G.distance + cruiseSpeed * (dur - 0.85);
  if (challengeState.active) {
    const h = Math.sin(G.jetFlightEnd * 7.123 + 3.71) * 15731.743;
    G.nextRocketAllowed = Math.max(G.nextRocketAllowed, G.jetFlightEnd + 280 + (h - Math.floor(h)) * 140);
  } else {
    G.nextRocketAllowed = Math.max(G.nextRocketAllowed, G.jetFlightEnd + sRand(280, 420));
  }
  G.powderLane = G.lane;
  G.powderStreak = 0;
  G.fovPunch = Math.max(G.fovPunch, 3.8);
  G.speedPulse = Math.max(G.speedPulse, 0.78);
  G.chromaPulse = Math.max(G.chromaPulse, 0.65);
  landingRings.spawn(G.px, G.py, 0, 0xffaa44, 2.5, 0.38);
  burst(G.px, G.py + 0.4, 0.4, 0xfff1dc, 10, 5.5, 0, 0.46, 0.58, -1.5, 0.8);
  burst(G.px, G.py + 0.5, 0.4, 0xff8c3a, 10, 7.5, 3, 0.30, 0.52, 6, 0.4);
  spawnAerialPowder();
  if (!fromLoadout) {
    popup('奥利给! 起飞!', '#ffb03f');
    AudioSys.say('奥利给!', 1);
  }
  achRecord('power', { type: 'sprint', tripleBuff: G.shield > 0 && G.sprint > 0 && G.magnet > 0 });
  if (escaped) achRecord('stumbleEscaped');
}

function applyPower(o) {
  o.resolved = true; AudioSys.power();
  addCombo(1);
  haptic(10);
  const ringCol = o.type === 'shield' ? 0xffe478 : o.type === 'sprint' ? 0xff9244 : 0x69e2ff;
  landingRings.spawn(o.wx, o.baseY || 0, 0, ringCol, 2.2, 0.35);
  burst(o.wx, 0.85, 0, ringCol, 12, 7.8, 1, 0.34, 0.58, 9);
  if (o.type === 'shield') {
    G.shield = (G.shield || 0) + 1;
    popup(`相信光盾 x${G.shield}!`, '#8fe8ff'); AudioSys.say('相信光!', 1);
    achRecord('power', { type: 'shield', stack: G.shield, tripleBuff: G.shield > 0 && G.sprint > 0 && G.magnet > 0 });
  } else if (o.type === 'sprint') {
    triggerRocketFlight(false);
  } else {
    const magDur = shopMods().magnetDuration;
    G.magnet = magDur;
    G.magnetMax = magDur;
    popup('库里库里~', '#8fe8ff'); AudioSys.say('磁吸奶瓶,吸!', 1);
    achRecord('power', { type: 'magnet', tripleBuff: G.shield > 0 && G.sprint > 0 && G.magnet > 0 });
  }
}
function hitObstacle(o) {
  if (G.invuln > 0) {
    if (!TRUCK_TYPES[o.type]) throwObstacle(o);
    return true;
  }
  if (typeof DirectorSys !== 'undefined' && DirectorSys.tryWardSave()) return true;
  // 小障碍碎掉，货车仍然留在赛道上。
  if (!TRUCK_TYPES[o.type]) { o.resolved = true; o.destroyed = true; }
  breakCombo();
  G.jumpBuffer = 0;
  haptic([22, 30, 25]);
  G.lastHitType = o.type;
  if (G.grace > 0) { crash(); return true; }
  const over = G.distance >= OVERDRIVE_START;
  G.grace = over ? OVERDRIVE_GRACE : 5; G.shake = 0.7;
  bodyMotion('Stumble', 0.48 * ((typeof DirectorSys !== 'undefined') ? DirectorSys.stumbleDurationMult() : 1));
  startChase(true);
  burst(G.px, G.py + 1, 0, 0xffb03f, 16, 10.5, 3, 0.28, 0.58, 18);
  burst(G.px, G.py + 1.25, 0, 0xff5c5c, 10, 8.2, 1, 0.30, 0.52, 14);
  burst(G.px, G.py + 0.6, 0, 0xefe4d0, 8, 5.2, 0, 0.42, 0.52, 2, 0.7);
  AudioSys.smash(); AudioSys.say('豆包老师来了!', 0);
  popup(over ? '🔥 狂暴警报！8 秒内别再撞！' : '快跑！5 秒内别再撞！', over ? '#ff6b4a' : '#ff9fcf');
  achRecord('stumble', { type: o.type });
  return false;
}
function checkCollisions() {
  const magnetHeight = (G.galaxyMagnetTimer || 0) > 0 ? 9 : 5.5;
  for (const o of G.objects) {
    if (o.resolved || TRUCK_TYPES[o.type] || o.chalkPending) continue;
    const isCollectible = o.kind === 'coin' || o.kind === 'powder';
    if (isCollectible && o.pull) continue;
    const z = o.trackPos - G.distance;
    // 磁铁：仅在 z 处于可能吸附窗口内才查询磁吸范围，消除每秒数千次无效 shopMods 临时对象（判定顺序与边界完全不变）
    if (isCollectible && z > 0 && z < 96) {
      const dirMag = (typeof DirectorSys !== 'undefined') ? DirectorSys.effectiveMagnetRange() : 0;
      const magRange = Math.max(shopMods().magnetRange, dirMag);
      const magnetActive = G.magnet > 0 || dirMag > 0;
      if (magnetActive && z < magRange && Math.abs(G.py - (o.baseY || 0)) < magnetHeight) {
        o.pull = true; o.pullT = 0;
        o.pullX0 = o.wx; o.pullY0 = (o.baseY || 0) + (o.kind === 'powder' ? 0.75 : 0.6); o.pullZ0 = -z;
        continue;
      }
    }
    if (z > 1.35 || z < -1.35) continue;
    if (Math.abs(o.wx - G.px) > (o.kind === 'powder' ? 1.25 : 1.1)) continue;
    if (o.kind === 'coin') { if (Math.abs(G.py - (o.baseY || 0)) < 0.9) collectCoin(o); }
    else if (o.kind === 'powder') { if (Math.abs(G.py - (o.baseY || JETPACK_ALTITUDE)) < 1.55) collectPowder(o); }
    else if (o.kind === 'power') { if (Math.abs(G.py - (o.baseY || 0)) < 1.2) applyPower(o); }
    else if (o.kind === 'meme') { if (Math.abs(G.py - (o.baseY || 0)) < 1.3) collectMeme(o); }
    else if (o.kind === 'pad') {
      if (Math.abs(o.wx - G.px) <= 1.05 && G.py < 0.7 && typeof DirectorSys !== 'undefined' && DirectorSys.triggerBouncePad(o)) {
        o.resolved = true;
        o.mesh.visible = false;
      }
      continue;
    }
    else {
      const top = STREET_TOP[o.type] ?? TRUCK.roofHeight;
      if (G.py >= top - FLOOR_EPSILON) continue;
      if (o.type === 'parcel') {
        o.resolved = true; o.destroyed = true;
        o.mesh.visible = false;
        if (typeof DirectorSys !== 'undefined') DirectorSys.onParcelSmash(o);
        continue;
      }
      if (o.type === 'bing' && (G.sliding > 0 || G.pendingSlide)) {
        o.resolved = true; achRecord('bingSlide');
        if (typeof DirectorSys !== 'undefined') { const b = DirectorSys.bingSlideBonus(); if (b > 0) { G.bonusScore += b; G.score = Math.floor(G.distance) + G.bonusScore; popup(`画饼穿洞 +${b}`, '#ffe066'); } DirectorSys.onAction('bingSlide'); }
      }
      else if (hasImpactPower()) throwObstacle(o);
      else hitObstacle(o);
      if (G.state !== 'play') break;
    }
  }
}

/* ---------- 玩家与货车的运动 ---------- */
function rampHeight(deckStart, distance) {
  const progress = 1 + (distance - deckStart) / TRUCK.rampLength;
  return TRUCK.roofHeight * THREE.MathUtils.clamp(progress, 0, 1);
}

// 同时检查前进方向和左右换道，取脚经过这块表面的时间段。
function surfaceContactRange(lastDistance, lastX, near, far, laneX, halfWidth) {
  const travel = G.distance - lastDistance;
  const side = G.px - lastX;
  let enter = Math.max(0, (near - lastDistance) / travel);
  let leave = Math.min(1, (far - lastDistance) / travel);
  if (side !== 0) {
    const left = (laneX - halfWidth - lastX) / side;
    const right = (laneX + halfWidth - lastX) / side;
    enter = Math.max(enter, Math.min(left, right));
    leave = Math.min(leave, Math.max(left, right));
  } else if (Math.abs(lastX - laneX) > halfWidth) return null;
  return enter <= leave ? { enter, leave } : null;
}

function entersFromAbove(surface, lastDistance, lastX, dt, nextVY) {
  const truck = surface.truck;
  const spec = TRUCK_TYPES[truck.type];
  const deckStart = truck.trackPos - spec.half;
  const gNow = GRAVITY * ((typeof DirectorSys !== 'undefined') ? DirectorSys.gravityFactor() : 1);
  const feetAt = progress => {
    const t = dt * progress;
    return G.py + G.vy * t - 0.5 * gNow * t * t;
  };
  if (spec.ramp && lastDistance <= deckStart) {
    const slope = surfaceContactRange(lastDistance, lastX, deckStart - TRUCK.rampLength, deckStart,
      truck.wx, TRUCK.rampWidth / 2 + FOOT_REACH);
    if (slope) {
      const start = THREE.MathUtils.lerp(lastDistance, G.distance, slope.enter);
      const end = THREE.MathUtils.lerp(lastDistance, G.distance, slope.leave);
      if (feetAt(slope.enter) >= rampHeight(deckStart, start) - FLOOR_EPSILON &&
          feetAt(slope.leave) <= rampHeight(deckStart, end)) return true;
    }
  }
  if (nextVY > 0) return false;
  const deck = surfaceContactRange(lastDistance, lastX, deckStart, truckEnd(truck),
    truck.wx, TRUCK.roofWidth / 2 + FOOT_REACH);
  if (!deck) return false;
  const reach = G.jumping && G.jumpFrom >= TRUCK.roofHeight - FLOOR_EPSILON ? 0.16 : FLOOR_EPSILON;
  return feetAt(deck.enter) >= TRUCK.roofHeight - reach;
}

function setPlayerSurface(surface) {
  G.surface = surface;
  G.support = surface?.height ?? 0;
}

function landPlayer() {
  G.py = G.support;
  G.vy = 0;
  G.airTime = 0;
  G.grounded = true;
  G.airJumpsUsed = 0;
  if (G.state === 'play') {
    const truck = G.surface?.truck ?? null;
    if (truck) {
      if (truck !== G.lastRoofTruck) {
        G.lastRoofTruck = truck;
        addCombo(3);
        G.bonusScore += G.comboMult * 2;
        achRecord('roofLand', { truck });
        if (typeof DirectorSys !== 'undefined') DirectorSys.onAction('roofLand', { truck });
      }
    } else if (G.lastRoofTruck !== null) {
      G.lastRoofTruck = null;
      achRecord('roofReset');
    }
  }
  if (G.jumping || G.pendingSlide) {
    const slam = G.pendingSlide;
    const onTruck = Boolean(G.surface?.truck);
    const dustCol = slam ? 0xffe47a : onTruck ? 0xfff0c2 : 0xeae2d2;
    burst(G.px, G.py + 0.14, 0.1, dustCol, slam ? 12 : 7, slam ? 4.8 : 3.2, 0, slam ? 0.38 : 0.30, 0.44, 3.5, 0.85);
    landingRings.spawn(G.px, G.py, 0, slam ? 0xffe066 : onTruck ? 0xfff1b8 : 0xfff5e0, slam ? 2.15 : 1.55, slam ? 0.36 : 0.30);
    if (slam) G.shake = Math.max(G.shake, 0.22);
    if (G.jumping) bodyMotion('Land', 0.25);
  }
  G.jumping = false;
  if (G.pendingSlide) {
    G.pendingSlide = false;
    G.sliding = (typeof DirectorSys !== 'undefined') ? DirectorSys.slideDuration() : SLIDE_DURATION;
  }
  G.coyote = (typeof DirectorSys !== 'undefined') ? DirectorSys.coyoteTime() : COYOTE_TIME;
  if (G.jumpBuffer > 0 && G.state === 'play' && G.sprint <= 0) {
    G.jumpBuffer = 0;
    doJump();
  }
}

function handleTruckContact(truck, lastDistance, lastX) {
  if (G.grace > 0) {
    // 即将进入被抓过场：先回退到撞车前的安全坐标，避免奶娃陷在货车模型内部进入过场
    G.distance = lastDistance;
    G.px = lastX;
    setPlayerSurface(getTruckSurface(lastDistance, lastX));
    hitObstacle(truck);
    return;
  }
  if (hitObstacle(truck) || G.state !== 'play') return;
  {
    let lane = -1, nearest = Infinity;
    for (let i = 0; i < LANE_X.length; i++) {
      const distance = Math.abs(LANE_X[i] - lastX);
      const surface = getTruckSurface(G.distance, LANE_X[i]);
      if (distance < nearest && (!surface || surface.height <= FLOOR_EPSILON)) {
        lane = i; nearest = distance;
      }
    }
    if (lane >= 0) {
      // 侧撞时沿原车道退开，正撞时让开车头，避免留在车身里反复受击。
      const lastSurface = getTruckSurface(G.distance, lastX);
      G.lane = lane;
      G.px = lastSurface && lastSurface.height > G.py + FLOOR_EPSILON ? LANE_X[lane] : lastX;
      setPlayerSurface(getTruckSurface(G.distance, G.px));
      G.grounded = G.vy <= 0 && Math.abs(G.py - G.support) <= FLOOR_EPSILON;
      return;
    }
    G.distance = lastDistance;
    G.px = lastX;
    setPlayerSurface(getTruckSurface(lastDistance, lastX));
    crash();
    return;
  }
  G.distance = lastDistance;
  G.px = lastX;
  setPlayerSurface(getTruckSurface(lastDistance, lastX));
}

function advancePlayer(dt, speed) {
  const steps = Math.ceil(dt / MAX_PHYSICS_STEP);
  if (steps === 0) return;
  const step = dt / steps;
  const travel = speed * step;
  const steering = 1 - Math.exp(-11 * step);
  for (let i = 0; i < steps && G.state === 'play'; i++) {
    const lastDistance = G.distance, lastX = G.px;
    const previousSurface = G.surface;
    G.distance += travel;
    G.px += (LANE_X[G.lane] - G.px) * steering;
    // 在 120Hz 物理子步内同步推进迎面驶来的动态货车，高速对向交汇零穿模
    for (const o of G.objects) {
      if (o.oncoming && !o.resolved && o.trackPos - G.distance < 115) {
        o.trackPos -= o.moveSpeed * step * ((typeof DirectorSys !== 'undefined') ? DirectorSys.worldScale() : 1);
      }
    }

    // 火箭高空飞行模式：平滑拉升至高空巡航，跳过地面货车与重力，只保留左右换道吃空中奶粉
    if (G.sprint > 0) {
      const cruiseY = JETPACK_ALTITUDE + Math.sin(G.t * 4.5) * 0.16;
      G.py += (cruiseY - G.py) * (1 - Math.exp(-5.8 * step));
      G.vy = 0;
      G.grounded = false;
      G.jumping = false;
      G.surface = null;
      G.support = 0;
      if (G.state === 'play') checkCollisions();
      continue;
    }

    const effGrav = G.jetDescent > 0 ? GRAVITY * 0.65 : GRAVITY * ((typeof DirectorSys !== 'undefined') ? DirectorSys.gravityFactor() : 1);
    const rawVY = G.vy - effGrav * step;
    const nextVY = G.jetDescent > 0 ? Math.max(-15, rawVY) : rawVY;
    let nextY = G.py + ((G.vy + nextVY) * 0.5) * step;
    if (nextY > 7.2 && G.sprint <= 0) { nextY = 7.2; if (G.vy > 0) { G.vy = 0; } }
    // 撞飞的货车立即退出碰撞，随后用相同的移动步继续判定脚下。
    while (true) {
      const surface = getTruckSurface(G.distance, G.px);
      const height = surface?.height ?? 0;
      const continuingRamp = surface && (surface.ramp ||
        (previousSurface?.ramp && previousSurface.truck === surface.truck));
      const stepUp = FLOOR_EPSILON + (continuingRamp ? travel * TRUCK.roofHeight / TRUCK.rampLength : 0);
      const onRampToe = surface?.ramp && height <= 0.22;
      const walking = G.grounded && height >= G.py - FLOOR_EPSILON && (height <= G.py + stepUp || onRampToe);
      const landing = !walking && nextY <= height && (surface
        ? entersFromAbove(surface, lastDistance, lastX, step, nextVY)
        : nextVY <= 0);
      if (walking || landing) {
        setPlayerSurface(surface);
        landPlayer();
        break;
      }
      if (surface && nextY < height) {
        if (hasImpactPower()) {
          throwObstacle(surface.truck);
          continue;
        }
        handleTruckContact(surface.truck, lastDistance, lastX);
      } else {
        setPlayerSurface(surface);
        G.grounded = false;
        G.py = nextY;
        G.vy = (nextY >= 7.2 && nextVY > 0) ? 0 : nextVY;
        G.airTime += step;
      }
      break;
    }
    if (G.state === 'play') checkCollisions();
  }
}

/* ---------- 更新 ---------- */
function update(dt) {
  G.t += dt;
  if (G.fovPunch > 0) G.fovPunch = Math.max(0, G.fovPunch - dt * 16);
  if (G.speedPulse > 0) G.speedPulse = Math.max(0, G.speedPulse - dt * 2.4);
  if (G.shieldImpact > 0) G.shieldImpact = Math.max(0, G.shieldImpact - dt * 2.8);
  if (G.chromaPulse > 0) G.chromaPulse = Math.max(0, G.chromaPulse - dt * 2.6);
  if (G.state === 'intro') { G.phase += dt * 8 * 1.15; updateIntro(dt); return; }
  if (G.state === 'menu') {
    G.phase += dt * 8 * 1.15;
    if (streetKitReady) ensureWorld();
    updateWorldMeshes(dt);
    updatePlayerMesh(dt);
    updateEffects(dt);
    return;
  }
  if (G.state === 'dying') {
    G.phase += dt * 8 * 1.15;
    G.deadTimer = Math.max(0, G.deadTimer - dt);
    const elapsed = captureElapsed();
    setPlayerSurface(G.capture.supportSurface ?? null);
    G.py = THREE.MathUtils.lerp(G.capture.height, G.support, THREE.MathUtils.smoothstep(elapsed, 0, 0.46));
    if (elapsed >= CAPTURE_CONTACT && !G.capture.touched) G.capture.touched = true;
    runCaptureEvents(elapsed);
    updateWorldMeshes(dt);
    updatePlayerMesh(dt);
    updateEffects(dt);
    if (G.deadTimer <= 0) showGameOver();
    return;
  }

  if (G.state === 'play' && typeof DirectorSys !== 'undefined') DirectorSys.updatePlay(dt);
  let simDt = dt;
  if (G.hitStop > 0) {
    G.hitStop = Math.max(0, G.hitStop - dt);
    simDt = dt * 0.18;
  }
  // 擦身而过的极短暂微慢镜（0.09s 子弹时间）
  if (G.nearMissSlow > 0) {
    G.nearMissSlow = Math.max(0, G.nearMissSlow - dt);
    simDt *= 0.42;
  }
  if (G.nearMissCooldown > 0) G.nearMissCooldown = Math.max(0, G.nearMissCooldown - dt);
  G.jumpBuffer = Math.max(0, G.jumpBuffer - simDt);
  G.coyote = G.grounded ? ((typeof DirectorSys !== 'undefined') ? DirectorSys.coyoteTime() : COYOTE_TIME) : Math.max(0, G.coyote - simDt);
  G.phase += simDt * G.speed * 1.15;
  G.speed = runningSpeed(G.distance);
  const eff = G.sprint > 0
    ? G.speed * JETPACK_SPEED_MULT
    : Math.min(35.5, G.speed * ((typeof DirectorSys !== 'undefined') ? DirectorSys.speedFactor() : 1)) * ((typeof DirectorSys !== 'undefined') ? DirectorSys.worldScale() : 1);
  if (G.sliding > 0) G.sliding = Math.max(0, G.sliding - simDt);
  if (G.sliding > 0 || G.pendingSlide) G.rollTime += simDt;
  const wasSprinting = G.sprint > 0;
  if (G.sprint > 0) {
    G.sprint = Math.max(0, G.sprint - simDt);
    // 火箭蓬松云烟尾迹 + 炽热火星粒子
    G.jetSparkT -= simDt;
    if (G.jetSparkT <= 0) {
      G.jetSparkT = 0.032;
      particleSys.emit(
        G.px + rand(-0.16, 0.16), G.py + 0.46, 0.68,
        rand(-0.7, 0.7), rand(-0.3, 0.5), rand(1.2, 2.8),
        0xfff0d8, rand(0.36, 0.52), rand(0.42, 0.62), 0, -1.4, 1.6, 0.85, 0.88
      );
      particleSys.emit(
        G.px + rand(-0.14, 0.14), G.py + 0.48, 0.62,
        rand(-1.2, 1.2), rand(-0.6, 0.8), rand(2.0, 4.2),
        Math.random() < 0.5 ? 0xff7a3c : 0xffe066, rand(0.18, 0.28), rand(0.24, 0.42), 3, 2.5, 0.8, -0.4, 0.45
      );
    }
    if (G.sprint <= 0 && wasSprinting) {
      G.jetDescent = 1.8;
      G.vy = -4.2;
      popup('准备降落!', '#ffd93f');
    }
  }
  if (G.jetDescent > 0) {
    G.jetDescent = Math.max(0, G.jetDescent - simDt);
    if (G.grounded && G.jetDescent > 0.45) G.jetDescent = 0.45;
  }
  // 奔跑脚底扬尘 & 奶蛋出击翻滚尘迹
  if (G.grounded && G.sprint <= 0) {
    G.footDustT = (G.footDustT || 0) - simDt;
    if (G.footDustT <= 0) {
      const rolling = G.sliding > 0;
      G.footDustT = rolling ? 0.045 : Math.max(0.075, 0.135 - (G.speed - 13) * 0.0022);
      const onTruck = Boolean(G.surface?.truck);
      const footSide = rolling ? rand(-0.26, 0.26) : (((G.footStep = (G.footStep || 0) + 1) % 2) ? 0.22 : -0.22);
      const dustCol = rolling ? 0xffe9a8 : onTruck ? 0xfff0c8 : (DISTRICTS.indexOf(districtAt(G.distance)) === 2 ? 0xd9e3c8 : 0xdcd5c7);
      particleSys.emit(
        G.px + footSide, G.py + (rolling ? 0.14 : 0.10), 0.26,
        rand(-0.55, 0.55) + footSide * 0.6, rand(0.55, rolling ? 1.45 : 1.05), rand(0.4, 1.4),
        dustCol, rolling ? rand(0.28, 0.42) : rand(0.22, 0.34), rolling ? 0.36 : 0.32,
        0, 2.2, 2.0, 0.72, 0.95
      );
    }
  }
  if (G.magnet > 0) G.magnet -= simDt;
  if (G.grace > 0) G.grace = Math.max(0, G.grace - simDt);
  if (G.invuln > 0) G.invuln = Math.max(0, G.invuln - simDt);
  if (G.combo > 0) {
    if (G.comboLockTimer > 0) {
      G.comboTimer = Math.max(G.comboTimer, 0.05);
    } else {
      G.comboTimer -= simDt;
      if (G.comboTimer <= 0) breakCombo();
    }
  }
  if (shopSkins().pass) {
    G.passSparkT = (G.passSparkT || 0) - simDt;
    if (G.passSparkT <= 0) {
      G.passSparkT = 0.14;
      particleSys.emit(
        G.px + rand(-0.24, 0.24), G.py + 0.92, 0.48,
        rand(-0.6, 0.6), rand(0.4, 1.3), rand(0.2, 1.0),
        0xffe46e, rand(0.22, 0.32), 0.48, 1, 1.5, 0.6, -0.2, 0.75
      );
    }
  }
  advancePlayer(simDt, eff);
  if (G.state === 'play') checkNearMisses();
  G.score = Math.floor(G.distance) + (G.bonusScore || 0);
  if (G.state === 'play' && !G.overdriveTriggered && G.distance >= OVERDRIVE_START) {
    G.overdriveTriggered = true;
    G.overdriveHintUntil = G.t + 4.8;
    G.shake = Math.max(G.shake, 0.55);
    G.fovPunch = Math.max(G.fovPunch, 5.2);
    G.speedPulse = 1.0;
    G.chromaPulse = Math.max(G.chromaPulse, 0.92);
    AudioSys.overdriveAlert();
    AudioSys.setBgmTempo(1.18);
    AudioSys.say('豆包老师来了!', 0);
    popup('🔥 3000米！狂暴模式！奶瓶 ×2！', '#ff6b4a');
  }
  // 奶瓶雨奖励关入场彩带与欢呼
  if (G.state === 'play' && inBonusBand(G.distance)) {
    const bBase = bonusBandBase(G.distance);
    if (G.bonusBandSpawned === bBase && G.bandHintUntil <= 0) {
      G.bandHintUntil = G.t + 4.5;
      popup('🍼 奶瓶雨狂欢！放开了吃！', '#ffe066');
      AudioSys.achievement('rare', { withVoice: false });
      G.fovPunch = Math.max(G.fovPunch, 2.4);
      G.speedPulse = Math.max(G.speedPulse, 0.55);
      burst(G.px, G.py + 1.5, -2, 0xffdf59, 22, 8, 1, 0.3, 0.7, 6);
    }
  } else if (G.state === 'play' && !inBonusBand(G.distance) && G.bandHintUntil > 0 && G.t > G.bandHintUntil) {
    G.bandHintUntil = 0;
  }
  // 3000m 狂暴期豆包老师掷粉笔干扰（只在非追捕/非火箭/非奖励关时出手，安全可解）
  if (G.state === 'play' && G.distance >= OVERDRIVE_START) {
    if (!inBonusBand(G.distance) && G.sprint <= 0 && !G.chaseActive && G.grace <= 0 && G.invuln <= 0) {
      if (G.distance >= G.nextChalkPos) {
        let flying = 0;
        for (const o of G.objects) if (o.chalkPending) flying++;
        if (flying === 0) spawnChalkThrow();
        else G.nextChalkPos = G.distance + 24;
      }
    } else {
      G.nextChalkPos = Math.max(G.nextChalkPos, G.distance + 26);
    }
  }
  if (G.state === 'play' && G.score !== G.lastAchScore) {
    G.lastAchScore = G.score;
    achRecord('tick', {
      distance: G.distance,
      muted: AudioSys.effectiveVolume() <= 0,
      tripleBuff: G.shield > 0 && G.sprint > 0 && G.magnet > 0,
    });
  }
  // 每快 3.5m/s 弹一次「提速」，配合更平滑的后期速度曲线
  const tier = Math.floor((G.speed - 13) / 3.5);
  if (tier > G.speedTier) {
    G.speedTier = tier;
    if (tier > 0) popup(`提速 x${(G.speed / 13).toFixed(1)}!`, '#ffd93f');
  }
  ensureWorld();
  if (G.state === 'play' && !G.roofHint && G.grounded && G.surface && !G.surface.ramp &&
      G.surface.truck.mesh.userData.jumpMarker?.visible) {
    G.roofHint = true;
    G.roofHintUntil = G.t + 3.6;
  }
  if (G.state === 'play') updateCoach();
  updateWorldMeshes(simDt);
  updateChalkFlights(simDt);
  updatePlayerMesh(simDt);
  updateEffects(dt);
  updateHUD();
}

let postOffset = NaN;
function updatePosts() {
  const offset = G.distance % 6;
  if (offset === postOffset) return;
  postOffset = offset;
  posts.position.z = offset;
}
function updateWorldMeshes(dt) {
  updateDistrictArt();
  Models.setWorldTime(G.t, G.distance);
  trackTex.offset.y = G.distance * 40 / 400;
  sidewalkTex.offset.y = G.distance * 90 / 400;
  lawnTex.offset.y = G.distance * 84 / 600;
  updatePosts();
  outskirtForest.update(G.distance);
  for (const o of G.objects) {
    // 磁铁吸附飞行中的奶瓶 / 空中奶粉：划弧线飞向奶娃（被抓过场期间冻结，避免幽灵入账）
    if ((o.kind === 'coin' || o.kind === 'powder') && o.pull && !o.resolved) {
      if (G.state !== 'play') continue;
      o.pullT = Math.min(1, o.pullT + dt * 2.8);
      const t = o.pullT, e = t * t * (3 - 2 * t);
      const tx = G.px, ty = G.py + 0.7, tz = 0;
      const arc = Math.sin(Math.PI * t) * (o.kind === 'powder' ? 1.2 : 2.4);
      o.mesh.position.set(
        o.pullX0 + (tx - o.pullX0) * e,
        o.pullY0 + (ty - o.pullY0) * e + arc,
        o.pullZ0 + (tz - o.pullZ0) * e
      );
      o.mesh.rotation.y = G.t * 10 + o.seed;
      if (Math.random() < dt * 15) {
        particleSys.emit(
          o.mesh.position.x, o.mesh.position.y, o.mesh.position.z,
          rand(-0.5, 0.5), rand(-0.3, 0.7), rand(-0.4, 0.4),
          o.kind === 'powder' ? 0xffe066 : 0x7ae8ff, 0.22, 0.28, 1, 2, 1.2, -0.3, 0.35
        );
      }
      if (t >= 1) {
        const at = { x: o.mesh.position.x, y: o.mesh.position.y, z: o.mesh.position.z };
        if (o.kind === 'powder') collectPowder(o, at, true);
        else collectCoin(o, at, true);
        o.pull = false;
      }
      continue;
    }
    const z = G.distance - o.trackPos;
    const baseY = o.baseY ?? 0;
    const bob = Math.sin(G.t * 3 + (o.truck?.seed ?? o.seed));
    const beacon = o.mesh.userData.beacon;
    let y = beacon ? baseY + 0.9 + bob * 0.12
      : o.kind === 'powder' ? baseY + 0.75 + bob * 0.14
      : o.kind === 'coin' ? baseY + 0.6 + bob * 0.1 : 0;

    // 障碍物活人感微动画：早八闹钟狂震 / 灭霸呼吸+手套闪光 / EMO 摇摆 / 低头族飘心 / 来车颠簸扬尘
    if (o.kind === 'obs' && !o.destroyed) {
      if (o.type === 'alarm') {
        const near = z > -38 && z < 3;
        o.mesh.rotation.z = near ? Math.sin(G.t * 36 + o.seed) * 0.095 : 0;
        if (near) y += Math.abs(Math.sin(G.t * 18 + o.seed)) * 0.055;
      } else if (o.type === 'thanos') {
        const breath = Math.sin(G.t * 3.1 + o.seed);
        o.mesh.scale.set(1 + breath * 0.018, 1 + breath * 0.036, 1 + breath * 0.018);
        o.mesh.rotation.y = THREE.MathUtils.clamp((G.px - o.wx) * 0.075, -0.26, 0.26);
        const glow = o.mesh.userData.gauntletGlow;
        if (glow) {
          const pulse = 0.72 + 0.28 * Math.sin(G.t * 6.5 + o.seed);
          glow.scale.setScalar(0.62 + pulse * 0.34);
          glow.material.opacity = 0.55 + pulse * 0.4;
        }
      } else if (o.type === 'emo') {
        o.mesh.rotation.z = Math.sin(G.t * 2.3 + o.seed) * 0.045;
      } else if (o.type === 'phone') {
        o.mesh.rotation.z = Math.sin(G.t * 3.4 + o.seed) * 0.032;
        const heart = o.mesh.userData.phoneHeart;
        if (heart) {
          const u = ((G.t * 0.85 + o.seed) % 1 + 1) % 1;
          heart.position.set(0.36 + Math.sin(u * Math.PI * 2) * 0.12, 1.32 + u * 0.88, 0.28);
          heart.scale.setScalar(0.26 + Math.sin(u * Math.PI) * 0.16);
          heart.material.opacity = Math.sin(u * Math.PI) * 0.92;
        }
      } else if (o.type === 'bing') {
        o.mesh.rotation.z = Math.sin(G.t * 2.5 + o.seed) * 0.022;
      } else if (o.oncoming) {
        y += Math.abs(Math.sin(G.t * 22 + o.seed)) * 0.042;
        if (G.state === 'play' && z > -65 && z < 4 && Math.random() < dt * 18) {
          particleSys.emit(
            o.wx + rand(-0.85, 0.85), 0.18, z - TRUCK.shortHalf - 0.3,
            rand(-0.8, 0.8), rand(0.5, 1.4), rand(-1.5, 0.5),
            0xd4cab8, rand(0.28, 0.44), 0.42, 0, 1.8, 1.8, 0.75, 0.8
          );
        }
      }
      const jm = o.mesh.userData.jumpMarker;
      if (jm && jm.visible) {
        const p = 0.5 + 0.5 * Math.sin(G.t * 8.5 + o.seed);
        jm.scale.setScalar(1 + p * 0.14);
        jm.position.y = TRUCK.roofHeight + 0.02 + p * 0.06;
      }
    }

    o.mesh.position.set(o.wx, y, z);
    if (beacon) beacon.position.y = baseY + 0.045 - y;
    if (o.kind === 'coin') o.mesh.rotation.y = G.t * 4 + o.seed;
    if (o.kind === 'powder') o.mesh.rotation.y = G.t * 2.6 + o.seed;
    if (o.kind === 'power') o.mesh.rotation.y = Math.sin(G.t * 2 + o.seed) * 0.4;
    if (o.kind === 'meme') o.mesh.rotation.y = G.t * 2 + o.seed;
    if (o.kind === 'obs' && o.type === 'clap' && o.mesh.userData.hands) {
      const c = Math.abs(Math.sin(G.t * 6 + o.seed)) * 0.12;
      o.mesh.userData.hL.position.x = -0.12 + c;
      o.mesh.userData.hR.position.x = 0.12 - c;
    }
    if (o.oncoming && o.mesh.userData.headlightMat) {
      o.mesh.userData.headlightMat.opacity = 0.22 + Math.abs(Math.sin(G.t * 14 + o.seed)) * 0.16;
      if (o.mesh.userData.strobeMat) {
        o.mesh.userData.strobeMat.color.setHex(Math.floor(G.t * 10 + o.seed) % 2 ? 0xff3b2f : 0xffd54f);
      }
    }
    // 金币/道具吃到即隐藏；障碍只有被撞碎才隐藏，正常通过会从身边飞过
    if (o.kind !== 'obs' && o.resolved) o.mesh.visible = false;
    if (o.kind === 'obs' && o.destroyed) o.mesh.visible = false;
  }
  for (const entry of G.buildings) {
    const { mesh, trackPos } = entry;
    const z = G.distance - trackPos;
    mesh.position.z = z;
    const far = z < -streetLodDistance();
    if (far !== entry.far) {
      entry.far = far;
      Models.setStreetDetail(mesh, far);
    }
  }
  Models.syncSceneryBatches();
  for (const cloud of clouds) {
    cloud.position.x += dt * 0.48;
    if (cloud.position.x > 184) cloud.position.x = -184;
  }
  const targetSkyCloud = (G.state === 'play' && (G.sprint > 0 || G.jetDescent > 0 || G.py > 4.0))
    ? THREE.MathUtils.smoothstep(G.py, 2.2, 5.6) : 0;
  G.skyCloudBlend = (G.skyCloudBlend || 0) + (targetSkyCloud - (G.skyCloudBlend || 0)) * Math.min(1, dt * 7);
  skyCloudCorridor.update(G.skyCloudBlend, G.distance);
}

function updatePlayerMesh(dt) {
  const ud = player.userData;
  const menu = G.state === 'menu';
  const fallen = G.state === 'dying' || G.state === 'over';
  const airborne = !menu && !fallen && !G.grounded;
  const egg = !fallen && (G.sliding > 0 || G.pendingSlide);
  const tilt = (LANE_X[G.lane] - G.px) / 2.4;
  const swing = Math.sin(G.phase);

  const motion = G.motionUntil > G.t ? G.motion : '';
  player.visible = menu || fallen || motion === 'Stumble' || G.grace <= 0 || Math.floor(G.t * 12) % 2 === 0;
  player.position.set(G.px, G.py, 0);
  const flying = !menu && !fallen && G.sprint > 0;
  player.rotation.set(0, 0, -tilt * (egg ? 0.15 : flying ? 0.36 : 0.25));
  ud.spin.rotation.x = flying ? -0.34 : 0;
  ud.egg.visible = egg;
  ud.torso.visible = !runnerRig && !egg;
  for (const leg of ud.legs) leg.visible = ud.torso.visible;

  if (menu) {
    const portrait = camera.aspect < 0.95;
    player.position.set(portrait ? -0.96 : 1.75, 0, 0.63);
    player.rotation.set(0, Math.PI + 0.23, 0);
  } else if (G.state === 'intro') {
    player.position.copy(intro.nPos);
    player.rotation.set(0, intro.nRot, 0);
  } else if (fallen) {
    const elapsed = captureElapsed();
    const side = G.capture?.side ?? 1;
    const turn = THREE.MathUtils.smoothstep(elapsed, 0.20, 0.75);
    const lift = THREE.MathUtils.smoothstep(elapsed, CAPTURE_LIFT, CAPTURE_LIFT + 0.3);
    const dangle = Math.sin(G.t * 8.5) * lift;
    player.rotation.set(0, -side * 1.82 * turn, turn * 0.1 + dangle * 0.09);
    player.position.y += lift * (0.32 + Math.abs(dangle) * 0.04);
    if (elapsed >= CAPTURE_WALK) {
      // 被老师拎在身侧带走，面朝镜头晃荡。
      const k = THREE.MathUtils.smoothstep(elapsed, CAPTURE_WALK, CAPTURE_WALK + 0.35);
      const step = Math.abs(Math.sin(G.t * 7)) * 0.05;
      player.position.lerp(iA.set(chaser.position.x + side * 0.62,
        chaser.position.y + 0.32 + step, chaser.position.z - 0.05), k);
      player.rotation.y = THREE.MathUtils.lerp(-side * 1.82, -side * Math.PI, k);
    }
  } else if (egg) {
    ud.egg.rotation.x = -G.rollTime * 13;
    player.position.y += 0.025;
  } else if (airborne && G.jumping && !flying) {
    ud.spin.rotation.x = -Math.min(1, G.airTime / AIR_FLIP_DUR) * Math.PI * 2;
  }

  if (runnerRig) {
    runnerRig.model.visible = !egg;
    if (!egg) {
      const action = menu ? (G.t % 10 >= 2.5 && G.t % 10 < 4 ? 'Greeting' : 'Idle')
        : G.state === 'intro' ? intro.nAction
        : fallen ? 'Caught' : airborne && motion !== 'Stumble' ? 'Jump' : motion || 'Run';
      const speed = G.state === 'intro' ? intro.nSpeed
        : action === 'Run' ? Math.min(2.1, G.speed / 13 * (G.sprint > 0 ? 1.3 : 1)) : 1;
      runnerRig.animate(action, dt, speed);
    }
  } else if (!egg) {
    // 角色文件抵达之前亦可开跑。
    ud.legs[0].rotation.x = menu ? 0 : fallen ? 0.4 : airborne ? 0.9 : swing * 0.8;
    ud.legs[1].rotation.x = menu ? 0 : fallen ? 0.4 : airborne ? -0.5 : -swing * 0.8;
    ud.arms[0].rotation.x = airborne ? -2.2 : -swing * (menu ? 0.12 : 0.7);
    ud.arms[1].rotation.x = airborne ? -2.2 : swing * (menu ? 0.12 : 0.7);
    if (!menu && !fallen && !airborne) player.position.y += Math.abs(swing) * 0.07;
  }

  ud.aura.visible = G.sprint > 0;
  if (ud.aura.visible) {
    const flames = ud.auraFlames || ud.aura.children;
    flames.forEach((f, i) => f.scale.set(
      0.85 + Math.abs(Math.sin(G.t * 24 + i)) * 0.35,
      0.75 + Math.abs(Math.sin(G.t * 28 + i * 1.4)) * 0.65,
      0.85 + Math.abs(Math.sin(G.t * 24 + i)) * 0.35
    ));
  }
  const shielded = G.shield > 0 || G.invuln > 0;
  if (shielded && !ud.shieldDome) {
    const dome = Models.shieldDome();
    player.add(dome.root);
    ud.shieldDome = dome;
    ud.shieldMesh = dome.root;
  }
  if (ud.shieldMesh) {
    ud.shieldMesh.visible = shielded;
    if (shielded && ud.shieldDome) ud.shieldDome.update(G.t, G.shield, G.shieldImpact);
  }
}

const RAMP_ANGLE = Math.atan2(TRUCK.roofHeight, TRUCK.rampLength);
function updateContactShadow(shadow, actor, surface, width, depth) {
  shadow.visible = actor.visible;
  if (!shadow.visible) return;

  const floor = surface?.height ?? 0;
  const lift = Math.max(0, actor.position.y - floor);
  const spread = 1 + Math.min(lift, 2.3) * 0.25;
  shadow.position.set(actor.position.x, floor + 0.04, actor.position.z);
  shadow.rotation.x = -Math.PI / 2 + (surface?.ramp ? RAMP_ANGLE : 0);
  shadow.scale.set(width * spread, depth * spread, 1);
  // 关闭实时阴影后，桌面与手机统一使用低成本脚底接触阴影。
  shadow.material.opacity = 0.90 / (1 + lift * 1.7);
}

function updateActorShadows(chaserSurface) {
  const [runnerShadow, chaserShadow] = actorShadows;
  updateContactShadow(runnerShadow, player, G.surface, 1.57, 1.22);
  updateContactShadow(chaserShadow, chaser, chaserSurface, 1.27, 1.20);
}

function updateEffects(dt) {
  updateWorldBend(dt);
  updateCharacterRims(dt, false);
  updateFlyingObstacles(dt);
  const scrollDz = G.state === 'play'
    ? G.speed * (G.sprint > 0 ? JETPACK_SPEED_MULT : 1) * (G.hitStop > 0 ? dt * 0.18 : dt)
    : G.state === 'intro' ? 13 * sstep(intro.t, INTRO_RUN_FROM, INTRO_LENGTH) * dt : 0;
  // 直接用缓存的逻辑视口高度，绝不读 DOM clientHeight（避免 HUD 写 DOM 后触发每帧强制同步重排）
  particleSys.update(dt, lastAppliedH || window.innerHeight || 720, scrollDz);
  landingRings.update(dt, scrollDz);
  const weatherMode = G.overdriveTriggered ? 3 : DISTRICTS.indexOf(districtAt(G.distance));
  if (tierCfg.weather !== false) ambientWeather.update(dt, scrollDz, weatherMode, G.t, Math.max(0, G.py - 1.5));

  // 3D 动态丝带拖尾（闪身步 / 奶蛋出击 / 火箭高飞 / 狂暴高速）
  const laneDelta = Math.abs(LANE_X[G.lane] - G.px);
  const trailActive = G.state === 'play' && (G.sprint > 0 || G.sliding > 0 || laneDelta > 0.16 || G.speedPulse > 0.12);
  const trailCol = G.sprint > 0 ? 0xffa43c
    : G.sliding > 0 ? 0xffe478
    : laneDelta > 0.16 ? 0x7ceeff
    : G.overdriveTriggered ? 0xff7f5c : 0xffe8a3;
  const trailW = G.sprint > 0 ? 0.52 : G.sliding > 0 ? 0.44 : 0.34;
  const trailY = G.py + (G.sliding > 0 ? 0.46 : G.sprint > 0 ? 0.72 : 0.92);
  const trailStr = G.sprint > 0 ? 0.92 : G.sliding > 0 ? 0.82 : Math.min(0.88, 0.55 + laneDelta * 0.35 + G.speedPulse * 0.4);
  ribbonTrail.update(dt, scrollDz, trailActive, G.px, trailY, 0.32, trailW, trailCol, trailStr);

  if (G.shake > 0) G.shake = Math.max(0, G.shake - dt * 1.9);
  if (G.state === 'intro') {
    speedLines.update(G.t, 0, 0xfff5dc, camera.aspect);
    camera.fov = intro.fov;
    camera.updateProjectionMatrix();
    camera.position.copy(intro.camPos);
    camera.lookAt(intro.camLook);
    return;
  }
  const fovEff = G.speed * (G.sprint > 0 ? JETPACK_SPEED_MULT : 1);
  const narrow = camera.aspect < 0.95;
  const fovT = G.state === 'menu' ? (narrow ? 55 : 49)
    : G.capture ? (narrow ? 59 : 55)
    : Math.min(89, 62 + Math.max(0, fovEff - 13) * 0.5 + G.fovPunch);
  camera.fov += (fovT - camera.fov) * Math.min(1, dt * (G.fovPunch > 0.2 ? 14 : 5.5));
  camera.updateProjectionMatrix();

  // 3D 空间速度线：高速跑酷 / 火箭升空 / 狂暴模式 / 闪身与肘飞冲击时呈现
  if (G.state === 'play') {
    let spInt = THREE.MathUtils.smoothstep(fovEff, 18.5, 34) * 0.42;
    if (G.sprint > 0) spInt = Math.max(spInt, 0.78);
    if (G.overdriveTriggered) spInt = Math.max(spInt, 0.34 + THREE.MathUtils.smoothstep(fovEff, 27, 36) * 0.36);
    spInt = Math.min(1, spInt + G.speedPulse * 0.48);
    const spCol = G.sprint > 0 ? 0xffe48f : G.overdriveTriggered ? 0xff9466 : 0xfff5dc;
    speedLines.update(G.t, spInt, spCol, camera.aspect);
  } else {
    speedLines.update(G.t, 0, 0xfff5dc, camera.aspect);
  }

  if (G.state === 'menu') {
    camera.position.set(narrow ? 0 : -0.52, narrow ? 3.57 : 2.88, narrow ? 8.1 : 6.8);
    camera.lookAt(narrow ? 0 : -0.22, narrow ? 2.02 : 1.55, -7.7);
    return;
  }
  // 平方创伤阻尼震屏：更有重量与弹性，不生硬抖动
  const tr = G.shake * G.shake * ((typeof DirectorSys !== 'undefined') ? DirectorSys.shakeScale() : 1);
  const shx = tr > 0 ? (Math.sin(G.t * 47) * 0.65 + Math.cos(G.t * 73) * 0.35) * tr * 0.55 : 0;
  const shy = tr > 0 ? (Math.cos(G.t * 53) * 0.65 + Math.sin(G.t * 81) * 0.35) * tr * 0.40 : 0;
  const shRoll = tr > 0 ? Math.sin(G.t * 61) * tr * 0.042 : 0;

  // 竖屏（手机）时把镜头拉远一点，避免奶娃糊满屏幕
  const portrait = camera.aspect < 0.85 ? 2.2 : 0;
  // 同车道追逐时从稍高的侧后方拍摄，也看得到前面的奶娃和障碍。
  const chaseDur = G.chaseDuration || CHASE_DURATION;
  const chaseFrame = G.chaseActive
    ? Math.max(0, Math.min(1, G.chaseTime / 0.65, (chaseDur - G.chaseTime) / 0.7)) : 0;

  // 跳跃高度弹性阻尼：常规起跳镜头仅跟升 42%，凸显腾空高度；车顶连跳期间保持车顶基准不下沉
  const jetMode = G.sprint > 0 || G.jetDescent > 0;
  const floorTarget = jetMode ? G.py
    : G.grounded ? G.support
    : G.jumping ? Math.max(G.support, Math.min(G.jumpFrom, G.py))
    : Math.max(G.support, G.py);
  G.camSupportY += (floorTarget - G.camSupportY) * (1 - Math.exp(-(jetMode ? 8.5 : 8.0) * dt));
  const jumpLift = jetMode ? 0 : Math.max(0, G.py - G.camSupportY);
  const camBaseY = G.camSupportY + jumpLift * 0.42;
  const lookBaseY = G.camSupportY + jumpLift * 0.58;

  // 火箭高空飞行时保持舒适的拉远与俯瞰角度，同时看到空中奶粉与下方城市街景
  const camLift = Math.min(G.py, 4.5);
  const skyBlend = THREE.MathUtils.smoothstep(G.py, 3.0, JETPACK_ALTITUDE - 1.2);
  camera.position.set(G.px * 0.55 + chaseFrame + shx,
    3.4 + camBaseY - skyBlend * 0.55 + portrait * 0.35 + chaseFrame * 0.55 + shy,
    7.2 + portrait + camLift * 0.50 + skyBlend * 0.95 + chaseFrame * 0.85);
  let targetX = G.px * 0.7 + chaseFrame * 0.1;
  let targetY = 1.5 + lookBaseY - skyBlend * 0.75 - chaseFrame * 0.58;
  let targetZ = -9 + chaseFrame * 2.5;
  if (G.capture) {
    const cut = THREE.MathUtils.smoothstep(Math.min(CAPTURE_LENGTH, captureElapsed()), 0.05, 0.70);
    const { side } = G.capture;
    const camX = THREE.MathUtils.clamp(G.px + side * (narrow ? 3.45 : 3.05), -3.15, 3.15);
    camera.position.set(
      THREE.MathUtils.lerp(camera.position.x, camX, cut),
      THREE.MathUtils.lerp(camera.position.y, G.py + 2.38, cut),
      THREE.MathUtils.lerp(camera.position.z, narrow ? 3.35 : 2.2, cut)
    );
    targetX = THREE.MathUtils.lerp(targetX, G.px - side * 0.18, cut);
    targetY = THREE.MathUtils.lerp(targetY, G.py + 1.08, cut);
    targetZ = THREE.MathUtils.lerp(targetZ, narrow ? 0.22 : 0.42, cut);
    if (captureElapsed() >= CAPTURE_LENGTH) {
      const look = captureShot(captureElapsed(), narrow, camera.position);
      camera.position.x += shx; camera.position.y += shy;
      camera.updateProjectionMatrix();
      targetX = look.x; targetY = look.y; targetZ = look.z;
    }
  }
  camera.lookAt(targetX, targetY, targetZ);

  // 换道微倾（Camera Roll）+ 震屏微旋
  const targetRoll = (G.state === 'play' && !G.capture)
    ? -((LANE_X[G.lane] - G.px) / 2.4) * (G.sprint > 0 ? 0.062 : 0.042)
    : 0;
  G.camRoll += (targetRoll - G.camRoll) * (1 - Math.exp(-10 * dt));
  const totalRoll = G.camRoll + (G.capture ? 0 : shRoll);
  if (Math.abs(totalRoll) > 0.0001) camera.rotateZ(totalRoll);
}
// 被抓过场 1.4 秒之后的三个镜头；始终保持机位在安全车道宽度内（|x| <= 3.15m），返回注视点，相机位置写入 pos。
const captureLook = new THREE.Vector3();
function captureShot(elapsed, narrow, pos) {
  const { side } = G.capture;
  const far = narrow ? 1.55 : 1;
  const h = G.support;
  if (elapsed < CAPTURE_LIFT) {
    // 豆包老师近景：从马路开阔侧斜前方拍老师正面，既不被奶娃挡脸也不出街沿
    const k = THREE.MathUtils.smoothstep(elapsed, CAPTURE_LENGTH, CAPTURE_LIFT);
    const tx = G.px - side * CAPTURE_GAP_X;
    const cx = THREE.MathUtils.clamp(G.px + side * (1.15 - 0.18 * k) * far, -3.1, 3.1);
    pos.set(cx, h + 1.86, -0.88 * far + 0.15 * k);
    camera.fov = 42;
    return captureLook.set(tx + side * 0.12, h + 1.52, CAPTURE_GAP_Z - 0.12);
  }
  if (elapsed < CAPTURE_WALK) {
    // 奶娃近景：被拎起来求饶，老师在身后
    const k = THREE.MathUtils.smoothstep(elapsed, CAPTURE_LIFT, CAPTURE_WALK);
    const cx = THREE.MathUtils.clamp(G.px + side * (2.65 - 0.30 * k) * far, -3.15, 3.15);
    pos.set(cx, h + 1.56, 0.52 * far);
    camera.fov = 42;
    return captureLook.set(G.px - side * 0.1, h + 1.38, 0.3);
  }
  // 拉远：镜头在两人身后的赛道上方后退抬高，老师拎着奶娃朝镜头走来
  const k = easeIO(THREE.MathUtils.smoothstep(elapsed, CAPTURE_WALK, CAPTURE_TOTAL));
  const tx = chaser.position.x, tz = chaser.position.z;
  const cx = THREE.MathUtils.clamp(tx + side * THREE.MathUtils.lerp(1.0, 1.75, k), -3.15, 3.15);
  pos.set(cx,
    h + THREE.MathUtils.lerp(1.85, 4.4, k),
    tz + THREE.MathUtils.lerp(3.3, 8.4, k) * far);
  camera.fov = THREE.MathUtils.lerp(46, 52, k);
  return captureLook.set(tx + side * 0.2, h + THREE.MathUtils.lerp(1.3, 0.88, k), tz - THREE.MathUtils.lerp(0, 2.8, k));
}

/* ---------- HUD ---------- */
const coach = document.getElementById('coach');
function setCoach(text) {
  if (coach.textContent !== text) coach.textContent = text;
  coach.classList.toggle('hidden', !text);
}
function updateCoach() {
  if (inBonusBand(G.distance)) {
    setCoach(G.magnet > 0 ? '🍼 奶瓶雨狂欢中！磁吸已开，放心一路狂吸！' : '🍼 奶瓶雨奖励关！左右连吃，一个都别漏！');
  } else if (G.chalkHintUntil > G.t) {
    setCoach(lastInputTouch ? '⚠️ 老师扔粉笔了！上滑跳过粉笔堆，或左右躲开红圈' : '⚠️ 老师扔粉笔了！↑ 跳过粉笔堆，或 ← → 躲开红圈');
  } else if (G.overdriveHintUntil > G.t) {
    setCoach('🔥 3000米狂暴模式：极速飙升 · 三道连障 · 来车预警 · 奶瓶收益 ×2！');
  } else if (G.sprint > 0) {
    const gain = (G.doubleMilk ? 10 : 5) * (G.distance >= OVERDRIVE_START ? 2 : 1);
    setCoach(lastInputTouch ? `🚀 火箭高空飞行！左右滑动收集空中奶粉（+${gain} 奶币）` : `🚀 火箭高空飞行！按 ← → 收集空中奶粉（+${gain} 奶币）`);
  } else if (G.roofHintUntil > G.t) {
    setCoach(lastInputTouch ? '看到车顶箭头时，上滑跳到下一辆车' : '看到车顶箭头时，按 ↑ 跳到下一辆车');
  } else if (G.distance < 22) {
    setCoach('沿地面奶瓶绕行，也可以从中间斜坡上车');
  } else setCoach('');
}

const elScore = document.getElementById('score');
const elCoins = document.getElementById('coins');
const elPowerbars = document.getElementById('powerbars');
const elOverdriveBadge = document.getElementById('overdrive-badge');
let puKey = '';
const puEls = Object.create(null);
let shownScore = 0, shownCoins = 0, shownOverdrive = false;
let shownComboVis = null, shownComboCount = -1, shownComboMult = -1, shownChallengeTxt = '', lastComboFillPct = -1;
const elComboBadge = document.getElementById('combo-badge');
const elComboMult = document.getElementById('combo-mult');
const elComboCount = document.getElementById('combo-count');
const elComboFill = document.getElementById('combo-fill');
const elChallengeHud = document.getElementById('challenge-hud');
const elChallengeText = document.getElementById('challenge-text');
const PU_META = {
  shield: { icon: '🛡️', name: '相信光盾', color: '#ffe066', dur: 1 },
  sprint: { icon: '🚀', name: '奥利给', color: '#ff7a3c', dur: SPRINT_DURATION },
  magnet: { icon: '🐑', name: '磁吸小羊', color: '#5ec8f2', dur: 8 },
  doubleMilk: { icon: '🍼', name: '双倍奶瓶', color: '#8ef0c6', dur: 1 },
};
function updateHUD() {
  if (G.score !== shownScore) elScore.textContent = shownScore = G.score;
  if (G.coins !== shownCoins) elCoins.textContent = shownCoins = G.coins;
  // 连击 HUD
  const comboVis = G.combo >= 2 && G.state === 'play';
  if (elComboBadge) {
    if (comboVis !== shownComboVis) {
      shownComboVis = comboVis;
      elComboBadge.classList.toggle('hidden', !comboVis);
    }
    if (comboVis) {
      if (G.combo !== shownComboCount) { shownComboCount = G.combo; elComboCount.textContent = `${G.combo} 连击`; }
      if (G.comboMult !== shownComboMult) {
        shownComboMult = G.comboMult;
        elComboMult.textContent = `×${G.comboMult}`;
        elComboBadge.dataset.mult = String(G.comboMult);
        stage.dataset.comboMult = String(G.comboMult);
      }
      if (elComboFill) {
        const cp = Math.max(0, Math.min(100, Math.round((G.comboTimer / COMBO_WINDOW) * 100)));
        if (cp !== lastComboFillPct) { lastComboFillPct = cp; elComboFill.style.width = cp + '%'; }
      }
    } else if (stage.dataset.comboMult !== '1') {
      stage.dataset.comboMult = '1';
    }
  }
  // 同种子挑战实时比分差
  if (elChallengeHud && elChallengeText) {
    const vis = challengeState.active && G.state === 'play';
    elChallengeHud.classList.toggle('hidden', !vis);
    if (vis) {
      const diff = G.score - (challengeState.target || 0);
      const txt = `🏁 #${G.seed}` + (challengeState.target > 0
        ? (diff >= 0 ? ` · 领先好友 +${diff}米` : ` · 距目标差${-diff}米`)
        : ' · 挑战路线');
      if (txt !== shownChallengeTxt) { shownChallengeTxt = txt; elChallengeText.textContent = txt; }
      elChallengeHud.classList.toggle('is-leading', challengeState.target > 0 && diff >= 0);
    }
  }
  const over = Boolean(G.overdriveTriggered);
  if (elOverdriveBadge && over !== shownOverdrive) {
    shownOverdrive = over;
    elOverdriveBadge.classList.toggle('hidden', !over);
  }
  const active = [];
  if (G.shield > 0) active.push('shield');
  if (G.sprint > 0) active.push('sprint');
  if (G.magnet > 0) active.push('magnet');
  if (G.doubleMilk) active.push('doubleMilk');
  const key = active.join(',');
  if (key !== puKey) {
    puKey = key;
    elPowerbars.innerHTML = active.map(k => {
      const m = PU_META[k];
      return `<div class="pu-row" id="pu-${k}">
        <span class="pu-ic">${m.icon}</span><span class="pu-name">${m.name}</span>
        <span class="pu-track"><span class="pu-fill" style="background:${m.color}"></span></span>
        <span class="pu-time"></span></div>`;
    }).join('');
    for (const k of active) {
      puEls[k] = {
        fill: elPowerbars.querySelector(`#pu-${k} .pu-fill`),
        time: elPowerbars.querySelector(`#pu-${k} .pu-time`),
        lastPct: -1, lastTimeTxt: '',
      };
    }
  }
  for (const k of active) {
    const m = PU_META[k], el = puEls[k];
    if (!el) continue;
    const isStatic = k === 'shield' || k === 'doubleMilk';
    const maxDur = k === 'sprint' ? (G.sprintMax || m.dur)
      : k === 'magnet' ? (G.magnetMax || m.dur) : m.dur;
    const remain = isStatic ? 1 : G[k];
    const frac = isStatic ? 1 : Math.max(0, G[k] / maxDur);
    // 只在变化时写 DOM：宽度按 0.1% 精度、倒计时文本按显示精度（0.1s）比对，避免每帧 layout/文本节点替换
    const pctKey = Math.max(0, Math.min(1000, Math.round(frac * 1000)));
    if (el.fill && pctKey !== el.lastPct) { el.lastPct = pctKey; el.fill.style.width = (pctKey / 10) + '%'; }
    const timeTxt = k === 'shield' ? `${G.shield}次`
      : k === 'doubleMilk' ? '×2'
      : `${remain.toFixed(1)}s`;
    if (el.time && timeTxt !== el.lastTimeTxt) { el.lastTimeTxt = timeTxt; el.time.textContent = timeTxt; }
  }
}

/* ---------- 流程 ---------- */
// 开局/重开/回菜单时彻底关闭所有覆盖弹窗（调官方关闭接口同步内部开关标记，避免弹窗盖在对局上裸跑）
function closeBlockingOverlaysForRunStart() {
  try { if (typeof DirectorSys !== 'undefined' && DirectorSys.isModalOpen && DirectorSys.isModalOpen()) { document.getElementById('btn-settings-close')?.click(); document.getElementById('btn-daily-close')?.click(); } } catch (e) {}
  try { if (typeof ShopSys !== 'undefined' && ShopSys.isModalOpen && ShopSys.isModalOpen()) ShopSys.closeModal(); } catch (e) {}
  try { if (typeof AchievementSys !== 'undefined' && AchievementSys.isModalOpen && AchievementSys.isModalOpen()) AchievementSys.closeModal(); } catch (e) {}
  try { if (window.UpdateClient && typeof window.UpdateClient.getState === 'function' && window.UpdateClient.getState()?.panelOpen && window.UpdateClient.closePanel) window.UpdateClient.closePanel(); } catch (e) {}
  try { if (typeof posterModalOpen !== 'undefined' && posterModalOpen && typeof closePosterModal === 'function') closePosterModal(); } catch (e) {}
  document.querySelectorAll('#settings-modal, #daily-modal, #shop-modal, #ach-modal, #update-modal, #poster-modal').forEach(m => { if (m) m.classList.add('hidden'); });
}

function resetGame(keepScenery = false) {
  closeBlockingOverlaysForRunStart();
  const startDist = DEBUG_START_DIST;
  const preserveScenery = keepScenery && startDist === 0;
  for (const mesh of G.capture?.hiddenMeshes ?? []) mesh.visible = true;
  for (const o of G.objects) release(o);
  for (const flight of G.flyingObstacles) releaseFlight(flight);
  if (!preserveScenery) {
    for (const b of G.buildings) retireScenery(b);
    Object.assign(G, {
      buildings: [], nextBuildingL: startDist + 1, nextBuildingR: startDist - 2, nextBackdrop: startDist + 4,
      lastBuildingL: null, lastBuildingR: null,
      nextLamp: startDist + 20, nextGantry: startDist + 60, lastGantry: startDist - 999,
      nextScenery: startDist + 8, nextCrosswalk: startDist + 42, crosswalkMissed: 0,
      nextLandmark: Math.floor(startDist / DISTRICT_LENGTH) * DISTRICT_LENGTH + 30 + (startDist % DISTRICT_LENGTH > 30 ? DISTRICT_LENGTH : 0),
    });
  }
  particleSys.clear();
  landingRings.clear();
  ribbonTrail.clear();
  const overStart = startDist >= OVERDRIVE_START;
  Object.assign(G, {
    distance: startDist, bonusScore: 0, speed: runningSpeed(startDist), coins: 0, score: startDist,
    lane: 1, px: 0, py: 0, vy: 0,
    sliding: 0, pendingSlide: false, rollTime: 0, shield: 0, sprint: 0, sprintMax: SPRINT_DURATION, jetDescent: 0,
    jetFlightEnd: 0, nextPowderPos: 0, powderLane: 1, powderStreak: 0, jetSparkT: 0, passSparkT: 0,
    footDustT: 0, footStep: 0,
    magnet: 0, magnetMax: 8, doubleMilk: false, grace: 0,
    objects: [], nextSpawn: startDist + FIRST_ROAD_SECTION, nextConvoy: startDist + FIRST_ROAD_SECTION,
    nextShieldRun: startDist + (overStart ? 240 : FIRST_ROAD_SECTION),
    nextOncoming: Math.max(OVERDRIVE_START + 35, startDist + 45),
    nextRocketAllowed: Math.max(240, startDist + 180), openLane: 0, lastStreetRow: null, roofHint: false,
    truckDeck: [], lastTruckLayout: null,
    particles: [], flyingObstacles: [], shake: 0, deadTimer: 0, airTime: 0, support: 0, surface: null,
    bendX: 0, bendY: 0, camRoll: 0, camSupportY: 0, fovPunch: 0, hitStop: 0, speedPulse: 0, shieldImpact: 0, chromaPulse: 0,
    duskBlend: THREE.MathUtils.smoothstep(startDist, OVERDRIVE_START - 35, OVERDRIVE_START + 15),
    grounded: true, jumping: false, jumpFrom: 0, speedTier: Math.max(0, Math.floor((runningSpeed(startDist) - 13) / 3.5)),
    chaseTime: 0, chaseActive: false, chaseFromStumble: false, chaseDuration: CHASE_DURATION,
    overdriveTriggered: overStart, overdriveHintUntil: 0,
    lastRoofTruck: null, lastAchScore: -1, lastHitType: null, runSettled: false,
    motion: '', motionUntil: 0, capture: null, roofHintUntil: 0,
  });
  AudioSys.setBgmTempo(overStart ? 1.18 : 1);
  chaseTrail.length = 0;
  chaseTrail.push({ distance: startDist, x: 0, y: 0 });
  puKey = ''; elPowerbars.innerHTML = '';
  shownOverdrive = !overStart;
  if (elOverdriveBadge) elOverdriveBadge.classList.toggle('hidden', !overStart);
  popupsEl.replaceChildren();
  setCoach('');
  if (player.userData.shieldMesh) player.userData.shieldMesh.visible = false;
  G.skyCloudBlend = 0;
  skyCloudCorridor.update(0, 0);
  syncPlayerCosmetics();
  const runSeed = (challengeState.active && challengeState.seed !== null)
    ? (challengeState.seed >>> 0)
    : (((Math.random() * 0xffffffff) >>> 0) || 1);
  Object.assign(G, {
    seed: runSeed, rngState: runSeed, chalkRngState: (runSeed ^ 0x9E3779B9) >>> 0,
    jumpBuffer: 0, coyote: COYOTE_TIME, nearMissSlow: 0, nearMissCooldown: 0,
    combo: 0, comboTimer: 0, comboMult: 1, maxCombo: 0, maxComboMult: 1,
    nearMissCount: 0, elbowCount: 0, invuln: 0, chalkTeacherT: 0, passUsed: false, passGlowUntil: 0,
    chalkShots: [], chalkHintUntil: 0, bonusBandSpawned: -1, bandHintUntil: 0,
    nextChalkPos: Math.max(OVERDRIVE_START + 85, startDist + 85),
  });
  activeTouch = null;
  stage.dataset.comboMult = '1';
  Object.assign(G, {
    mode: resolveGameMode(), runPlayTime: 0, debugRun: DEBUG_START_DIST > 0, directorWorldScale: 1,
    wardCharges: 0, wardProgress: 0, _wardLastDist: 0, comboLockTimer: 0, airJumpsUsed: 0,
    ghostSavedForRun: false, galaxyMagnetTimer: 0, _parcelCount: 0, runSeedBase: runSeed, directorReservedLanes: [],
  });
  G.runId = (G.runId || 0) + 1;
  if (typeof DirectorSys !== 'undefined') DirectorSys.reset(G.mode, runSeed);
}
function applyRunLoadout() {
  // 同种子挑战局不消耗也不应用本地商店消耗品，保证好友同 seed 初始条件完全一致
  if (challengeState.active) return;
  if (typeof ShopSys === 'undefined' || typeof ShopSys.consumeRunLoadout !== 'function') return;
  const loadout = ShopSys.consumeRunLoadout();
  if (!loadout) return;
  if (loadout.doubleMilk) {
    G.doubleMilk = true;
  }
  if (loadout.startShield) {
    G.shield = (G.shield || 0) + 1;
    achRecord('power', { type: 'shield', stack: G.shield, tripleBuff: G.shield > 0 && G.sprint > 0 && G.magnet > 0 });
  }
  if (loadout.startRocket) {
    triggerRocketFlight(true);
  }
  if (loadout.consumedNames && loadout.consumedNames.length > 0) {
    setTimeout(() => {
      if (G.state === 'play') popup(`出战生效: ${loadout.consumedNames.join(' ')}`, '#8ef0c6');
    }, 320);
  }
}
function startGame() {
  if (G.state !== 'menu' && G.state !== 'over') return;
  if (!bootReady) {
    if (startRequested) return;
    startRequested = true;
    startButton.disabled = true;
    startButton.setAttribute('aria-busy', 'true');
    startLabel.textContent = '赛道准备中';
    AudioSys.init();
    AudioSys.duckBGM(true);
    return;
  }
  startRequested = false;
  if (G.state === 'menu' && !challengeState.active) { startIntro(); return; }
  enterPlayDirect(G.state === 'menu');
}
function enterPlayDirect(fromHome) {
  AudioSys.init(); AudioSys.click(); AudioSys.duckBGM(false);
  bootBackdrop.hidden = true;
  attachActorsTo(scene);
  resetGame(fromHome);
  G.state = 'play';
  achRecord('runStart', { distance: G.distance });
  chaser.position.set(0, 0, 8);
  startChase(false);
  applyRunLoadout();
  applySkinPerks();
  if (fromHome) {
    home.classList.add('leaving');
    setTimeout(() => { if (G.state !== 'menu') home.classList.add('hidden'); }, 220);
  }
  document.getElementById('gameover').classList.add('hidden');
  document.getElementById('pause').classList.add('hidden');
  document.getElementById('hud').classList.remove('hidden');
  ensureWorld();
  updateCoach();
  AudioSys.say('奶娃快跑,冲鸭!', 0); popup('冲鸭!', '#ffd93f');
  updateHUD();
  markNeedsRender();
}
/* ---------- 开场动画：放学被豆包老师抓作业，奶娃转身开跑 ---------- */
const INTRO_LENGTH = 6.6;
const INTRO_RUN_FROM = 5.0;      // 世界开始滚动、奶娃加速
const INTRO_CHASE_GAP = 3.6;     // 与 updateChaser 进场完成时的距离一致
const introEl = document.getElementById('intro');
const introCard = introEl.querySelector('.intro-card');
const introLine = introEl.querySelector('.intro-line');
const introSpeaker = introEl.querySelector('.intro-speaker');
const introText = introEl.querySelector('.intro-text');
const introSfx = introEl.querySelector('.intro-sfx');
const introFlash = introEl.querySelector('.intro-flash');
const introSkip = document.getElementById('btn-intro-skip');
const intro = {
  t: 0, next: 0, portrait: false,
  n0: new THREE.Vector3(), d0: new THREE.Vector3(),
  nPos: new THREE.Vector3(), dPos: new THREE.Vector3(), nRot: 0, dRot: 0,
  nAction: 'Idle', nSpeed: 1, dAction: 'Idle', dSpeed: 1,
  camPos: new THREE.Vector3(), camLook: new THREE.Vector3(), fov: 49,
};
const iA = new THREE.Vector3(), iB = new THREE.Vector3(), iC = new THREE.Vector3(), iD = new THREE.Vector3();
function retrigger(el, cls) { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }
function introSay(who, text) {
  if (!text) { introLine.classList.remove('on'); return; }
  introLine.dataset.who = who;
  introSpeaker.textContent = who === 'teacher' ? '豆包老师' : '奶娃';
  introText.textContent = text;
  retrigger(introLine, 'on');
}
function introPop(text, kind = '') {
  introSfx.textContent = text;
  introSfx.className = 'intro-sfx ' + kind;
  retrigger(introSfx, 'on');
}
function introCut() { retrigger(introFlash, 'on'); }
const INTRO_EVENTS = [
  [0.0, () => { introEl.classList.add('bars-in'); introCard.classList.add('on'); }],
  [0.35, () => { introSay('naiwa', '下课啦～豆包老师拜拜！'); AudioSys.chime(988, 0.18, 0.14); AudioSys.chime(1319, 0.3, 0.12, 0.14); }],
  [1.45, () => introCard.classList.remove('on')],
  [1.7, () => { introCut(); introSay('teacher', '站——住！今天的作业呢？'); AudioSys.tone(392, 0.16, 'square', 0.1, 330); }],
  [2.55, () => { introPop('交 作 业 ！', 'small alarm'); AudioSys.tone(660, 0.12, 'square', 0.1, 880); }],
  [3.1, () => { introCut(); introSay('naiwa', '作、作业？！'); introPop('?!'); retrigger(introEl, 'shake'); AudioSys.eh(); }],
  [3.75, () => introSay('naiwa', shopSkins().pass ? '我有免交作业金牌，溜了溜了——！' : '溜了溜了——！')],
  [4.45, () => { introSay('', ''); introPop('豆包老师追来了！', 'small'); AudioSys.say('豆包老师来了!', 0); AudioSys.dash(); }],
  [5.55, () => { introPop('预备——', 'small'); AudioSys.duckBGM(false); }],
  [6.0, () => { introEl.classList.add('bars-out'); }],
];
const easeIO = x => x * x * x * (x * (x * 6 - 15) + 10);
function sstep(t, a, b) { return THREE.MathUtils.smoothstep(t, a, b); }
function introPlayCamera(pos, look) {
  // 与 updateEffects 中追逐镜头（px=0, py=0, chaseFrame=1）完全一致，保证交接无跳变。
  const portrait = camera.aspect < 0.85 ? 2.2 : 0;
  pos.set(1, 3.4 + portrait * 0.35 + 0.55, 7.2 + portrait + 0.85);
  look.set(0.1, 1.5 - 0.58, -9 + 2.5);
}
function introMenuCamera(pos, look) {
  const narrow = camera.aspect < 0.95;
  pos.set(narrow ? 0 : -0.52, narrow ? 3.57 : 2.88, narrow ? 8.1 : 6.8);
  look.set(narrow ? 0 : -0.22, narrow ? 2.02 : 1.55, -7.7);
}
function introShot(t, pos, look) {
  const { n0, d0, portrait } = intro;
  const far = portrait ? 1.35 : 1;
  if (t < 1.7) {
    // 镜头从首页机位推向两人
    const k = easeIO(sstep(t, 0, 1.7));
    introMenuCamera(iA, iB);
    iC.addVectors(n0, d0).multiplyScalar(0.5);
    pos.lerpVectors(iA, iD.set(iC.x - 0.35, 1.85, iC.z + 4.3 * far), k);
    look.lerpVectors(iB, iD.set(iC.x, 1.2, iC.z), k);
    intro.fov = THREE.MathUtils.lerp(portrait ? 55 : 49, 44, k);
  } else if (t < 3.1) {
    // 豆包老师近景，缓推
    const k = sstep(t, 1.7, 3.1);
    pos.set(d0.x - (0.85 - 0.25 * k) * far, 1.82, d0.z + (2.95 - 0.7 * k) * far);
    look.set(d0.x - 0.1, 1.6, d0.z);
    intro.fov = 40;
  } else if (t < 4.4) {
    // 奶娃近景：吓一跳
    const k = sstep(t, 3.1, 4.4);
    const jolt = t < 3.45 ? (3.45 - t) * 0.25 : 0;
    pos.set(n0.x + (0.75 - 0.2 * k) * far + rand(-1, 1) * jolt, 1.5 + rand(-1, 1) * jolt, n0.z + (3.5 - 0.5 * k) * far);
    look.set(n0.x, 1.3, n0.z);
    intro.fov = 40;
  } else {
    // 镜头甩到奶娃身后，落在跑酷机位
    const k = easeIO(sstep(t, 4.4, INTRO_LENGTH));
    iA.set(n0.x + 0.55 * far, 1.5, n0.z + 3.0 * far);
    iB.set(n0.x, 1.3, n0.z);
    introPlayCamera(iC, iD);
    // 中途抬高，避免从豆包老师身体中穿过
    pos.lerpVectors(iA, iC, k);
    pos.y += Math.sin(k * Math.PI) * 1.1;
    look.lerpVectors(iB, iD, k);
    intro.fov = THREE.MathUtils.lerp(40, 62, k);
  }
}
function introPose(t) {
  const { n0, d0 } = intro;
  // 奶娃：挥手 → 吓一跳 → 转身跑进中间车道
  intro.nPos.lerpVectors(n0, iA.set(0, 0, 0), easeIO(sstep(t, 4.4, 5.5)));
  intro.nRot = THREE.MathUtils.lerp(Math.PI + 0.23, Math.PI * 2, easeIO(sstep(t, 4.4, 4.95)));
  intro.nAction = t < 0.3 ? 'Idle' : t < 1.75 ? 'Greeting' : t < 3.1 ? 'Idle'
    : t < 3.7 ? 'Stumble' : t < 4.4 ? 'Idle' : 'Run';
  intro.nSpeed = intro.nAction === 'Run' ? THREE.MathUtils.lerp(0.85, 1, sstep(t, INTRO_RUN_FROM, INTRO_LENGTH)) : 1;
  // 豆包老师：招手 → 伸手要作业 → 追到奶娃身后
  const dk = easeIO(sstep(t, 4.55, 5.75));
  intro.dPos.lerpVectors(d0, iB.set(0, 0, INTRO_CHASE_GAP), dk);
  const heading = Math.atan2(-d0.x, INTRO_CHASE_GAP - d0.z);
  intro.dRot = t < 4.55 ? -0.34
    : t < 5.45 ? THREE.MathUtils.lerp(-0.34, heading, sstep(t, 4.55, 4.85))
    : THREE.MathUtils.lerp(heading, -Math.PI, sstep(t, 5.45, 5.95));
  intro.dAction = t < 1.7 ? 'Idle' : t < 2.5 ? 'Greeting' : t < 3.3 ? 'Grab' : t < 4.55 ? 'Idle' : 'Run';
  intro.dSpeed = intro.dAction === 'Run' ? 1.15 : 1;
}
function startIntro() {
  AudioSys.init(); AudioSys.click(); AudioSys.duckBGM(true);
  bootBackdrop.hidden = true;
  attachActorsTo(scene);
  player.userData.aura.visible = false;
  player.userData.spin.rotation.x = 0;
  resetGame(true);
  G.state = 'intro';
  intro.t = 0; intro.next = 0;
  intro.portrait = camera.aspect < 0.95;
  intro.n0.set(intro.portrait ? -0.96 : 1.75, 0, 0.63);
  intro.d0.set(intro.portrait ? 0.98 : 3.36, 0, intro.portrait ? 0.04 : -0.72);
  introPose(0);
  home.classList.add('leaving');
  setTimeout(() => { if (G.state !== 'menu') home.classList.add('hidden'); }, 220);
  document.getElementById('gameover').classList.add('hidden');
  document.getElementById('pause').classList.add('hidden');
  introEl.className = '';
  introLine.classList.remove('on');
  introCard.classList.remove('on');
  introSfx.className = 'intro-sfx';
  if (homeStage) introCut();
  introSkip.focus({ preventScroll: true });
  ensureWorld();
  updateWorldMeshes(0);
  markNeedsRender();
}
function updateIntro(dt) {
  intro.t = Math.min(INTRO_LENGTH, intro.t + dt);
  const t = intro.t;
  while (intro.next < INTRO_EVENTS.length && INTRO_EVENTS[intro.next][0] <= t) INTRO_EVENTS[intro.next++][1]();
  introPose(t);
  introShot(t, intro.camPos, intro.camLook);
  // 最后 1.6 秒世界从静止平滑加速到开局速度
  const v = 13 * sstep(t, INTRO_RUN_FROM, INTRO_LENGTH);
  G.speed = 13;
  G.distance += v * dt;
  ensureWorld();
  updateWorldMeshes(dt);
  updatePlayerMesh(dt);
  updateEffects(dt);
  if (t >= INTRO_LENGTH) finishIntro(false);
}
function finishIntro(skipped) {
  if (G.state !== 'intro') return;
  while (intro.next < INTRO_EVENTS.length) intro.next++;
  if (skipped) {
    introCut();
    AudioSys.duckBGM(false);
    AudioSys.stopVoice();
  }
  intro.t = INTRO_LENGTH;
  introPose(INTRO_LENGTH);
  G.state = 'play';
  G.px = 0; G.lane = 1;
  achRecord('runStart', { distance: G.distance });
  if (skipped) achRecord('skipCutscene');
  chaser.position.set(0, 0, INTRO_CHASE_GAP);
  startChase(false);
  G.chaseTime = 1.2; // 豆包老师已完成进场，直接贴身追赶
  applyRunLoadout();
  applySkinPerks();
  introEl.classList.add('bars-out');
  introLine.classList.remove('on');
  setTimeout(() => { if (G.state !== 'intro') introEl.classList.add('hidden'); }, skipped ? 340 : 560);
  const hud = document.getElementById('hud');
  hud.classList.remove('hidden');
  retrigger(hud, 'hud-in');
  updateCoach();
  AudioSys.say('奶娃快跑,冲鸭!', 0); popup('冲鸭!', '#ffd93f');
  updateHUD();
  markNeedsRender();
}
/* ---------- 被抓过场：与开场共用 #intro 遮罩 ---------- */
const CAPTURE_EVENTS = [
  [0.15, () => {
    introEl.className = '';
    introLine.classList.remove('on');
    introCard.classList.remove('on');
    introSfx.className = 'intro-sfx';
    void introEl.offsetWidth;
    introEl.classList.add('bars-in');
  }],
  [CAPTURE_CONTACT, () => {
    introPop('抓 到 了 ！', 'alarm'); retrigger(introEl, 'shake');
    AudioSys.tone(196, 0.3, 'square', 0.12, 98); AudioSys.noise(0.18, 0.12, 500);
  }],
  [CAPTURE_LENGTH, () => {
    introCut(); introSay('teacher', '抓到你了！作业呢？');
    AudioSys.tone(392, 0.16, 'square', 0.1, 330);
  }],
  [CAPTURE_LIFT, () => {
    introCut(); introSay('naiwa', '我、我明天一定交…');
    AudioSys.tone(523, 0.5, 'sine', 0.1, 392, 0, 6);
  }],
  [CAPTURE_WALK, () => {
    introCut(); introSay('', ''); introPop('补 作 业 去 ！', 'small');
    AudioSys.tone(330, 0.22, 'triangle', 0.1, 262); AudioSys.tone(262, 0.4, 'triangle', 0.1, 196, 0.22);
  }],
  [CAPTURE_TOTAL - 0.5, () => introEl.classList.add('bars-out')],
];
function runCaptureEvents(elapsed) {
  const c = G.capture;
  while (c.next < CAPTURE_EVENTS.length && CAPTURE_EVENTS[c.next][0] <= elapsed) CAPTURE_EVENTS[c.next++][1]();
}
function hideCutsceneOverlay() {
  introEl.classList.add('hidden');
  introLine.classList.remove('on');
  introSfx.className = 'intro-sfx';
}
function skipCapture() {
  if (G.state !== 'dying') return;
  achRecord('skipCutscene');
  G.deadTimer = 0;
  showGameOver();
}
introSkip.addEventListener('click', () => {
  if (G.state === 'intro') finishIntro(true);
  else skipCapture();
});

function togglePause(auto = false) {
  activeTouch = null;
  if (G.state === 'play') {
    if (posterModalOpen) closePosterModal();
    G.state = 'pause';
    if (!auto) achRecord('pause');
    randomizePause();
    setCoach('');
    document.getElementById('pause').classList.remove('hidden');
    document.getElementById('btn-resume').focus({ preventScroll: true });
    AudioSys.stopVoice();
    AudioSys.duckBGM(true);
  } else if (G.state === 'pause') {
    // 从暂停恢复前同步关闭设置/每日等导演弹窗内部标记，杜绝面板还盖着却在底下恢复裸跑
    try { if (typeof DirectorSys !== 'undefined' && DirectorSys.isModalOpen && DirectorSys.isModalOpen()) { document.getElementById('btn-settings-close')?.click(); document.getElementById('btn-daily-close')?.click(); } } catch (e) {}
    if (typeof AchievementSys !== 'undefined' && AchievementSys.isModalOpen()) AchievementSys.closeModal();
    if (typeof ShopSys !== 'undefined' && ShopSys.isModalOpen()) ShopSys.closeModal();
    if (window.UpdateClient && typeof window.UpdateClient.getState === 'function' && window.UpdateClient.getState()?.panelOpen) { try { window.UpdateClient.closePanel(); } catch (e) {} }
    G.state = 'play';
    document.getElementById('pause').classList.add('hidden');
    updateCoach();
    AudioSys.resume();
    AudioSys.duckBGM(false);
  }
  markNeedsRender();
}
function toggleMute() {
  AudioSys.toggleMute();
}
function randomizeMenu() {
  const tip = document.getElementById('menu-tip');
  if (tip) tip.textContent = '';
}
function randomizePause() {
  const title = document.getElementById('pause-title');
  if (title) title.textContent = pick(PAUSE_TITLES);
  const quip = document.getElementById('pause-quip');
  if (quip) quip.textContent = '';
}
function showMenu() {
  if (typeof DirectorSys !== 'undefined') DirectorSys.finalizeRun();
  achRecord('runAbort');
  if (typeof AchievementSys !== 'undefined' && AchievementSys.isModalOpen()) AchievementSys.closeModal();
  if (typeof ShopSys !== 'undefined') {
    if (ShopSys.isModalOpen()) ShopSys.closeModal();
    ShopSys.syncEntryBadges();
  }
  resetGame();
  G.state = 'menu';
  AudioSys.setBgmTempo(1);
  if (homeStage) {
    attachActorsTo(homeStage.scene);
    homeStage.reset();
  }
  AudioSys.duckBGM(false);
  home.classList.remove('hidden', 'leaving');
  document.getElementById('gameover').classList.add('hidden');
  document.getElementById('pause').classList.add('hidden');
  document.getElementById('hud').classList.add('hidden');
  document.getElementById('best-menu').textContent = G.best;
  if (typeof closePosterModal === 'function') closePosterModal();
  syncChallengeMenuTag();
  randomizeMenu();
  startButton.focus({ preventScroll: true });
  markNeedsRender();
}
function pauseToMenu() {
  if (G.state === 'pause') showMenu();
}

/* ---------- 输入 ---------- */
window.addEventListener('keydown', e => {
  lastInputTouch = false;
  const k = e.key;
  if (typeof DirectorSys !== 'undefined' && DirectorSys.handleKeyDown(e)) return;
  if (k === 'm' || k === 'M') { if (!e.repeat) toggleMute(); return; }
  if (posterModalOpen) {
    if (k === 'Escape' && !e.repeat) { e.preventDefault(); closePosterModal(); }
    return;
  }
  if (typeof AchievementSys !== 'undefined' && AchievementSys.isModalOpen()) {
    if (k === 'Escape' && !e.repeat) { e.preventDefault(); AchievementSys.handleEscape(); }
    return;
  }
  if (typeof ShopSys !== 'undefined' && ShopSys.isModalOpen()) {
    if (k === 'Escape' && !e.repeat) { e.preventDefault(); ShopSys.handleEscape(); }
    return;
  }
  if (typeof DirectorSys !== 'undefined' && DirectorSys.isModalOpen && DirectorSys.isModalOpen()) {
    if (k === 'Escape' && !e.repeat) { e.preventDefault(); }
    return;
  }
  if (window.UpdateClient && typeof window.UpdateClient.getState === 'function' && window.UpdateClient.getState()?.panelOpen) return;
  const tagName = e.target && e.target.tagName;
  if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT' || (e.target && e.target.isContentEditable)) return;
  const confirm = k === 'Enter' || k === ' ';
  if (confirm && G.state !== 'play' && e.target instanceof HTMLButtonElement) return;
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' '].includes(k)) e.preventDefault();
  if (G.state === 'intro') {
    if ((confirm || k === 'Escape') && !e.repeat) { e.preventDefault(); finishIntro(true); }
    return;
  }
  if (G.state === 'dying') {
    // 刚被抓的 0.6 秒内不响应，避免玩家连按跳跃时误跳过。
    if ((confirm || k === 'Escape') && !e.repeat && captureElapsed() > 0.6) { e.preventDefault(); skipCapture(); }
    return;
  }
  if (G.state === 'menu' || G.state === 'over') { if (confirm && !e.repeat) startGame(); return; }
  if (k === 'p' || k === 'P' || k === 'Escape' || (confirm && G.state === 'pause')) {
    if (!e.repeat) togglePause();
    return;
  }
  if (G.state !== 'play') return;
  if (k === 'e' || k === 'E' || k === 'q' || k === 'Q') { if (!e.repeat && typeof DirectorSys !== 'undefined') DirectorSys.tryActivateSkill(); return; }
  if (e.repeat && ['ArrowLeft', 'ArrowRight', 'a', 'A', 'd', 'D'].includes(k)) return;
  if (k === 'ArrowLeft' || k === 'a' || k === 'A') moveLane(-1);
  else if (k === 'ArrowRight' || k === 'd' || k === 'D') moveLane(1);
  else if (k === 'ArrowUp' || k === 'w' || k === 'W' || k === ' ') doJump();
  else if (k === 'ArrowDown' || k === 's' || k === 'S') doSlide();
});
const cv = renderer.domElement;
cv.addEventListener('contextmenu', e => e.preventDefault());
const touchThreshold = () => Math.max(28, Math.min(48, Math.min(window.innerWidth || 390, window.innerHeight || 844) * 0.08));
function recoverTouchAnchor(t) {
  if (!t) return false;
  // 找回/交接的已有触点默认锁定（swiped:true）：必须抬手重新落指才执行动作，防止交接瞬间误变道
  activeTouch = { id: t.identifier, ax: t.clientX, ay: t.clientY, time: performance.now() - 320, swiped: true };
  return true;
}
cv.addEventListener('touchstart', e => {
  e.preventDefault();
  lastInputTouch = true;
  if (activeTouch) return; // 忽略第二根手指，避免换手时锚点乱跳
  const t = e.changedTouches[0];
  if (!t) return;
  activeTouch = { id: t.identifier, ax: t.clientX, ay: t.clientY, time: performance.now(), swiped: false };
}, { passive: false });
cv.addEventListener('touchmove', e => {
  e.preventDefault();
  // 暂停恢复/祝福弹窗关闭后玩家原手指未抬起时，自动找回剩余触点继续操控，不再无视 touchmove
  if (!activeTouch && !recoverTouchAnchor(e.touches && e.touches[0])) return;
  for (const t of e.changedTouches) {
    if (t.identifier !== activeTouch.id) continue;
    // 一根手指从按下到抬起最多只触发一次动作：滑出即锁定，绝不重置锚点让后半段/惯性回甩再触发一次
    if (activeTouch.swiped) continue;
    if (G.state !== 'play') continue;
    const dx = t.clientX - activeTouch.ax, dy = t.clientY - activeTouch.ay;
    const th = touchThreshold();
    if (Math.abs(dx) < th && Math.abs(dy) < th) continue;
    if (Math.abs(dx) >= Math.abs(dy) * 0.85) {
      if (Math.abs(dx) < th) continue;
      moveLane(dx > 0 ? 1 : -1);
    } else {
      if (Math.abs(dy) < th) continue;
      if (dy < 0) doJump(); else doSlide();
    }
    activeTouch.swiped = true;
    break;
  }
}, { passive: false });
cv.addEventListener('touchend', e => {
  e.preventDefault();
  lastInputTouch = true;
  if (!activeTouch) {
    if (e.touches && e.touches.length) recoverTouchAnchor(e.touches[0]);
    return;
  }
  let ended = false;
  for (const t of e.changedTouches) if (t.identifier === activeTouch.id) ended = true;
  if (!ended) return;
  const dur = performance.now() - activeTouch.time;
  const tapped = !activeTouch.swiped && dur < 260;
  // 主控手指抬起时若还有手指在屏幕上，自动接管剩余手指为新锚点，不丢横滑连段
  if (e.touches && e.touches.length) recoverTouchAnchor(e.touches[0]);
  else activeTouch = null;
  if (tapped && G.state === 'play') doJump();
}, { passive: false });
cv.addEventListener('touchcancel', e => {
  e.preventDefault();
  if (!activeTouch) return;
  let ended = false;
  for (const t of e.changedTouches) if (t.identifier === activeTouch.id) ended = true;
  if (!ended) return;
  if (e.touches && e.touches.length) recoverTouchAnchor(e.touches[0]);
  else activeTouch = null;
}, { passive: false });

function flushAllSaves() {
  try { window.ShopSys?.flushSave?.(); window.AchievementSys?.flushSave?.(); } catch (e) {}
}
window.addEventListener('blur', () => {
  windowFocused = false;
  if (G.state === 'play') togglePause(true);
  else AudioSys.duckBGM(true);
  resetAutoBaseline();
});
window.addEventListener('focus', () => {
  windowFocused = true;
  lastTime = performance.now();
  resetAutoBaseline();
  if (!document.hidden && G.state !== 'pause') {
    AudioSys.resume();
    AudioSys.duckBGM(G.state === 'intro' || G.state === 'dying');
  }
  markNeedsRender();
});
document.addEventListener('visibilitychange', () => {
  lastTime = performance.now();
  resetAutoBaseline();
  if (document.hidden) {
    if (G.state === 'play') togglePause(true);
    AudioSys.suspend();
    flushAllSaves();
  } else {
    windowFocused = true;
    if (G.state !== 'pause') {
      AudioSys.resume();
      AudioSys.duckBGM(G.state === 'intro' || G.state === 'dying');
    }
  }
  markNeedsRender();
});

// Android Capacitor 原生前台/后台事件（由 NaiwaNativePlugin handleOnPause/Resume 派发）
window.addEventListener('naiwa-app-state', e => {
  const activeState = Boolean(e && e.detail && e.detail.isActive);
  lastTime = performance.now();
  resetAutoBaseline();
  if (!activeState) {
    nativeBgSuspended = true;
    if (G.state === 'play') togglePause(true);
    AudioSys.suspend();
    flushAllSaves();
  } else {
    nativeBgSuspended = false;
    windowFocused = true;
    if (G.state !== 'pause') {
      AudioSys.resume();
      AudioSys.duckBGM(G.state === 'intro' || G.state === 'dying');
    }
  }
  markNeedsRender();
});

// Android 硬件返回键契约（NaiwaNativePlugin）：返回 'handled' 留在应用内，返回 'background' 原生 moveTaskToBack(true)
window.__naiwaNativeBack = function __naiwaNativeBack() {
  try {
    const sendEsc = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
    if (window.UpdateClient && typeof window.UpdateClient.getState === 'function' && window.UpdateClient.getState()?.panelOpen) {
      if (typeof window.UpdateClient.closePanel === 'function') window.UpdateClient.closePanel();
      else sendEsc();
      return 'handled';
    }
    if (typeof AchievementSys !== 'undefined' && AchievementSys.isModalOpen && AchievementSys.isModalOpen()) {
      if (typeof AchievementSys.handleEscape === 'function') AchievementSys.handleEscape();
      else AchievementSys.closeModal();
      return 'handled';
    }
    if (typeof ShopSys !== 'undefined' && ShopSys.isModalOpen && ShopSys.isModalOpen()) {
      if (typeof ShopSys.handleEscape === 'function') ShopSys.handleEscape();
      else ShopSys.closeModal();
      return 'handled';
    }
    if (typeof DirectorSys !== 'undefined' && DirectorSys.isModalOpen && DirectorSys.isModalOpen()) {
      sendEsc();
      return 'handled';
    }
    if (typeof posterModalOpen !== 'undefined' && posterModalOpen) { closePosterModal(); return 'handled'; }
    if (G.state === 'play') { togglePause(true); return 'handled'; }
    if (G.state === 'pause') { togglePause(false); return 'handled'; }
    if (G.state === 'over') { showMenu(); return 'handled'; }
    if (G.state === 'intro') {
      const introEl = document.getElementById('intro');
      if (introEl) introEl.classList.add('hidden');
      showMenu();
      return 'handled';
    }
    // 祝福三选一 / 被抓过场：不退出对局也不杀 WebView，保持当前状态交给玩家继续
    if (G.state === 'draft' || G.state === 'dying') return 'handled';
    // menu 态：让原生把 Activity 退到后台而不销毁 WebView（保留资源与 shader 缓存）
    return 'background';
  } catch (err) {
    return 'handled'; // 异常时兜底留在前台，绝不误杀游戏
  }
};
document.getElementById('btn-start').addEventListener('click', startGame);
document.getElementById('btn-restart').addEventListener('click', startGame);
document.getElementById('btn-menu').addEventListener('click', showMenu);
document.getElementById('btn-pause-menu').addEventListener('click', pauseToMenu);
document.getElementById('btn-resume').addEventListener('click', () => togglePause(false));
document.getElementById('btn-pause').addEventListener('click', () => togglePause(false));
document.getElementById('best-menu').textContent = G.best;
randomizeMenu();

/* ---------- 同种子挑战分享 & 战绩海报 ---------- */
let posterModalOpen = false;
let posterDataUrl = '', posterBlob = null, posterImgCache = null, lastPosterScoreKey = '';
const appNoticeEl = (() => {
  let el = document.getElementById('app-notice');
  if (!el) {
    el = document.createElement('div');
    el.id = 'app-notice';
    el.className = 'app-notice hidden';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  return el;
})();
let appNoticeTimer = null;
function toastNotice(text, duration = 2600) {
  appNoticeEl.textContent = text;
  appNoticeEl.classList.remove('hidden', 'show');
  void appNoticeEl.offsetWidth;
  appNoticeEl.classList.add('show');
  if (appNoticeTimer) clearTimeout(appNoticeTimer);
  appNoticeTimer = setTimeout(() => {
    appNoticeEl.classList.remove('show');
    appNoticeEl.classList.add('hidden');
  }, duration);
}
function baseGameUrl() {
  const isLocal = location.hostname === '127.0.0.1' || location.hostname === 'localhost' || location.hostname === '0.0.0.0';
  if ((location.protocol === 'http:' || location.protocol === 'https:') && !isLocal) {
    return `${location.origin}${location.pathname}`;
  }
  return 'https://chhhhhhhhhhhhhhh.github.io/naiwa-run/';
}
function buildChallengeUrl(seed, target) {
  return `${baseGameUrl()}?seed=${seed >>> 0}${target > 0 ? `&target=${target}` : ''}`;
}
function syncChallengeMenuTag() {
  const tag = document.getElementById('challenge-menu-tag');
  if (!tag) return;
  tag.classList.toggle('hidden', !challengeState.active);
  if (challengeState.active) {
    tag.textContent = `🏁 路线挑战 #${challengeState.seed}` +
      (challengeState.target > 0 ? ` · 目标 ${challengeState.target} 米` : '') +
      '（点此退出挑战）';
  }
}
syncChallengeMenuTag();
document.getElementById('challenge-menu-tag')?.addEventListener('click', () => {
  challengeState.active = false;
  challengeState.seed = null;
  challengeState.target = 0;
  syncChallengeMenuTag();
  AudioSys.click();
  toastNotice('已退出路线挑战，恢复普通随机赛道');
});

async function copyTextToClipboard(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:-9999px;opacity:0;';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (e) { return false; }
}
function getTeacherRoast(score) {
  if (score < 150) return '刚放学就被我逮住？作业翻倍！';
  if (score < 400) return '跑得还行，但作业还得补！';
  if (score < 900) return '有点东西，明天作业再加一页。';
  if (score < 1600) return '好家伙，体测怎么不见你这么猛？';
  return '行吧……这速度我是真追不上了。';
}
function buildShareText() {
  return `我在《奶娃快跑》跑了 ${G.score} 米（最高连击 ${G.maxCombo || 0}）！豆包老师点评：「${getTeacherRoast(G.score)}」`;
}
function loadPosterArt() {
  if (posterImgCache && posterImgCache.complete && posterImgCache.naturalWidth) return Promise.resolve(posterImgCache);
  return new Promise(resolve => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => { posterImgCache = img; resolve(img); };
    img.onerror = () => resolve(null);
    img.src = 'assets/home-poster.webp';
  });
}
function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
async function renderPoster() {
  if (document.fonts && document.fonts.ready) {
    try { await document.fonts.ready; } catch (e) {}
  }
  const art = await loadPosterArt();
  const W = 720, H = 1080;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  const fontFamily = '"ZCOOL KuaiLe", "PingFang SC", "Microsoft YaHei", sans-serif';

  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#174740'); bg.addColorStop(0.55, '#102f2d'); bg.addColorStop(1, '#0a2022');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W / 2, 560, 20, W / 2, 560, 420);
  glow.addColorStop(0, 'rgba(255, 213, 79, .22)'); glow.addColorStop(1, 'rgba(255, 213, 79, 0)');
  ctx.fillStyle = glow; ctx.fillRect(0, 120, W, 800);

  // 彩纸装饰
  const confCols = ['#ffcf3f', '#ff7bac', '#5ec8f2', '#8ef0c6'];
  for (let i = 0; i < 36; i++) {
    ctx.fillStyle = confCols[i % confCols.length] + '44';
    ctx.save();
    ctx.translate((i * 97 + 40) % W, (i * 151 + 60) % H);
    ctx.rotate(i * 0.7);
    ctx.fillRect(-5, -3, 10, 6);
    ctx.restore();
  }
  roundRectPath(ctx, 24, 24, W - 48, H - 48, 34);
  ctx.lineWidth = 4; ctx.strokeStyle = '#ffd97888'; ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffe082';
  ctx.font = `bold 56px ${fontFamily}`;
  ctx.fillText('🍼 奶娃快跑', W / 2, 108);
  ctx.fillStyle = '#cfe6dc';
  ctx.font = `24px ${fontFamily}`;
  ctx.fillText('逃离豆包老师 · 热梗跑酷成绩单', W / 2, 150);

  // 官方主视觉插画卡片
  const ax = 60, ay = 180, aw = W - 120, ah = 300;
  ctx.save();
  roundRectPath(ctx, ax, ay, aw, ah, 24);
  ctx.clip();
  if (art) {
    const scale = Math.max(aw / art.naturalWidth, ah / art.naturalHeight);
    const dw = art.naturalWidth * scale, dh = art.naturalHeight * scale;
    ctx.drawImage(art, ax + (aw - dw) / 2, ay + (ah - dh) / 2, dw, dh);
  } else {
    ctx.fillStyle = '#1d5a50'; ctx.fillRect(ax, ay, aw, ah);
  }
  ctx.restore();

  ctx.fillStyle = '#d7ebe1';
  ctx.font = `26px ${fontFamily}`;
  ctx.fillText('本局得分', W / 2, 556);
  ctx.save();
  ctx.font = `bold 112px ${fontFamily}`;
  ctx.lineWidth = 10; ctx.strokeStyle = '#2b1d12';
  ctx.strokeText(`${G.score} 米`, W / 2, 678);
  ctx.fillStyle = '#ffcf3f';
  ctx.fillText(`${G.score} 米`, W / 2, 678);
  ctx.restore();

  ctx.fillStyle = '#ff9fc2';
  ctx.font = `28px ${fontFamily}`;
  ctx.fillText(`「${document.getElementById('verdict')?.textContent || getTeacherRoast(G.score)}」`, W / 2, 732);

  const stats = [
    `🍼 本局奶瓶 ${G.coins}`,
    `🔥 最高连击 ${G.maxCombo || 0}`,
    `🏆 最佳 ${G.best}米`,
  ];
  const sw = 196, sh = 62, gap = 14;
  const startX = (W - (sw * 3 + gap * 2)) / 2;
  for (let i = 0; i < 3; i++) {
    const sx = startX + i * (sw + gap);
    roundRectPath(ctx, sx, 774, sw, sh, 14);
    ctx.fillStyle = 'rgba(255, 246, 227, .1)'; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(255, 217, 120, .35)'; ctx.stroke();
    ctx.fillStyle = '#fff3d6';
    ctx.font = `20px ${fontFamily}`;
    ctx.fillText(stats[i], sx + sw / 2, 813);
  }

  // 老师评语气泡
  roundRectPath(ctx, 56, 870, W - 112, 92, 20);
  ctx.fillStyle = 'rgba(255, 240, 200, .12)'; ctx.fill();
  ctx.fillStyle = '#ffe8b3';
  ctx.font = `23px ${fontFamily}`;
  ctx.fillText(`豆包老师：「${getTeacherRoast(G.score)}」`, W / 2, 926);

  ctx.fillStyle = '#8ef0c6';
  ctx.font = `bold 23px ${fontFamily}`;
  ctx.fillText('⚔️ 不服来战！扫/点下方链接挑战我的同一条赛道', W / 2, 1006);
  ctx.fillStyle = '#d7ebe1';
  ctx.font = `18px sans-serif`;
  ctx.fillText(`${baseGameUrl()}?seed=${G.seed}&target=${G.score}`, W / 2, 1038, W - 110);

  posterDataUrl = canvas.toDataURL('image/png');
  posterBlob = null;
  try {
    posterBlob = await new Promise(res => canvas.toBlob(res, 'image/png'));
  } catch (e) {}
  lastPosterScoreKey = `${G.score}:${G.coins}:${G.seed}:${G.maxCombo}`;
  return posterDataUrl;
}
function openPosterModal() {
  const modal = document.getElementById('poster-modal');
  const imgEl = document.getElementById('poster-img');
  if (!modal || !imgEl) return;
  posterModalOpen = true;
  modal.classList.remove('hidden');
  imgEl.style.opacity = '0.35';
  const key = `${G.score}:${G.coins}:${G.seed}:${G.maxCombo}`;
  const ready = lastPosterScoreKey === key && posterDataUrl
    ? Promise.resolve(posterDataUrl)
    : renderPoster();
  ready.then(url => {
    if (!posterModalOpen) return;
    imgEl.src = url;
    imgEl.style.opacity = '1';
  });
  const nativeBtn = document.getElementById('btn-poster-native');
  if (nativeBtn) nativeBtn.classList.toggle('hidden', typeof navigator.share !== 'function');
  document.getElementById('btn-poster-close')?.focus({ preventScroll: true });
  AudioSys.click();
}
function closePosterModal() {
  if (!posterModalOpen) return;
  posterModalOpen = false;
  document.getElementById('poster-modal')?.classList.add('hidden');
}
document.getElementById('btn-share-poster')?.addEventListener('click', openPosterModal);
document.getElementById('btn-poster-close')?.addEventListener('click', closePosterModal);
document.getElementById('poster-modal')?.addEventListener('click', e => {
  if (e.target === e.currentTarget) closePosterModal();
});
document.getElementById('btn-poster-download')?.addEventListener('click', () => {
  if (!posterDataUrl) return;
  const a = document.createElement('a');
  a.href = posterDataUrl;
  a.download = `奶娃快跑战绩-${G.score}米.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  toastNotice('已开始保存海报，可在相册或下载中查看');
  AudioSys.click();
});
document.getElementById('btn-poster-copy')?.addEventListener('click', async () => {
  const text = `${buildShareText()}\n不服来战，同一条赛道PK我：${buildChallengeUrl(G.seed, G.score)}`;
  const ok = await copyTextToClipboard(text);
  toastNotice(ok ? '战绩文案 + 挑战链接已复制！去粘贴给好友吧' : '复制失败，可手动截图或长按图片保存');
  AudioSys.click();
});
document.getElementById('btn-poster-native')?.addEventListener('click', async () => {
  const text = `${buildShareText()}，不服来战同一赛道！`;
  const url = buildChallengeUrl(G.seed, G.score);
  try {
    const files = posterBlob ? [new File([posterBlob], 'naiwa-score.png', { type: 'image/png' })] : [];
    if (files.length && navigator.canShare && navigator.canShare({ files })) {
      await navigator.share({ title: '奶娃快跑 · 不服来战', text, url, files });
    } else {
      await navigator.share({ title: '奶娃快跑 · 不服来战', text, url });
    }
  } catch (e) {
    if (e && e.name !== 'AbortError') {
      const ok = await copyTextToClipboard(`${text}\n${url}`);
      if (ok) toastNotice('当前浏览器不支持直接分享，已为你复制文案和链接');
    }
  }
});
document.getElementById('btn-challenge-seed')?.addEventListener('click', async () => {
  const url = buildChallengeUrl(G.seed, G.score);
  const text = `我在《奶娃快跑》跑了 ${G.score} 米，这条赛道有本事来破我纪录！👉 ${url}`;
  const ok = await copyTextToClipboard(text);
  toastNotice(ok ? '挑战链接已复制！发给好友 PK 同一条路线 ⚔️' : `复制失败，链接：${url}`, ok ? 3000 : 5500);
  AudioSys.click();
});

/* ---------- resize & loop ---------- */
let lastAppliedW = 0, lastAppliedH = 0, lastAppliedPR = 0;
function resize() {
  const w = window.innerWidth || 900, h = window.innerHeight || 640;
  let pixelRatio;
  if (PerfPolicy) {
    pixelRatio = PerfPolicy.computePixelRatio({
      width: w, height: h, dpr: window.devicePixelRatio || 1,
      coarse: handheld, preset: effectiveTier,
      dynScale: userPreset === 'auto' ? (autoState.scale ?? 1) : 1,
    }).pixelRatio;
  } else {
    const cap = tierCfg ? (handheld ? tierCfg.pixelCapMobile : tierCfg.pixelCapDesktop) : 1.5;
    const maxMP = tierCfg ? (handheld ? tierCfg.maxMPMobile : tierCfg.maxMPDesktop) : 2.2;
    const basePR = Math.min(window.devicePixelRatio || 1, cap, Math.sqrt(maxMP / (w * h)));
    pixelRatio = Math.max(0.5, basePR * dynPixelScale);
  }
  const prChanged = Math.abs(pixelRatio - lastAppliedPR) > 1e-4;
  if (prChanged) { renderer.setPixelRatio(pixelRatio); lastAppliedPR = pixelRatio; }
  if (prChanged || w !== lastAppliedW || h !== lastAppliedH || renderer.domElement.width === 0) renderer.setSize(w, h);
  lastAppliedW = w; lastAppliedH = h;
  postFX.resize(w, h, renderer.getPixelRatio());
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  if (homeStage) homeStage.resize(w, h);
  markNeedsRender();
}
window.addEventListener('resize', resize);
if (window.visualViewport && typeof window.visualViewport.addEventListener === 'function') {
  window.visualViewport.addEventListener('resize', resize);
}
window.addEventListener('orientationchange', () => setTimeout(resize, 120));
resize();

let contextLost = false, windowFocused = true, nativeBgSuspended = false, visualUiAccum = 0, perfHudClock = 0;
const perfWinDeltas = [];
const fxVignetteEl = document.getElementById('fx-vignette');
let lastVigKey = 'off';
renderer.domElement.addEventListener('webglcontextlost', e => {
  e.preventDefault();
  contextLost = true;
  if (G.state === 'play') togglePause(true);
  AudioSys.suspend();
  try { toastNotice('图形上下文丢失，正在恢复…', 5000); } catch (err) {}
});
renderer.domElement.addEventListener('webglcontextrestored', () => {
  contextLost = false;
  try { Models.refreshStudioEnv(renderer, [scene, homeStage ? homeStage.scene : null]); } catch (err) {}
  postFX.release?.();
  lastAppliedW = 0; lastAppliedPR = 0;
  resize();
  lastTime = performance.now();
  resetAutoBaseline();
  markNeedsRender();
  try { toastNotice('图形显示已恢复', 2000); } catch (err) {}
});


function updateVignetteDom() {
  if (!fxVignetteEl) return;
  if (bloomEnabled || G.state !== 'play' || contextLost) {
    if (lastVigKey !== 'off') { fxVignetteEl.style.opacity = '0'; lastVigKey = 'off'; }
    return;
  }
  const dangerAmt = G.grace > 0 ? Math.min(1, 0.55 + 0.45 * Math.min(1, G.grace / 2)) : 0;
  const overAmt = G.duskBlend || 0;
  let edge = 'rgba(236, 38, 30, .55)', op = 0, kind = '0';
  if (dangerAmt > 0.01) {
    kind = 'danger';
    op = Math.min(0.85, 0.15 + dangerAmt * 0.65);
    edge = 'rgba(236, 38, 30, .58)';
  } else if (overAmt > 0.04) {
    kind = 'over';
    op = overAmt * 0.48;
    edge = 'rgba(210, 52, 140, .52)';
  }
  const key = kind + ':' + op.toFixed(2);
  if (key !== lastVigKey) {
    lastVigKey = key;
    fxVignetteEl.style.setProperty('--fx-edge', edge);
    fxVignetteEl.style.opacity = op.toFixed(2);
  }
}

function updatePerfHud(rawDeltaMs) {
  if (!perfHudEnabled || !perfHudEl) return;
  if (rawDeltaMs > 0 && rawDeltaMs < 2000) perfWinDeltas.push(rawDeltaMs);
  perfHudClock += rawDeltaMs;
  if (perfHudClock < 250) return;
  perfHudClock = 0;
  const n = perfWinDeltas.length;
  if (n > 0) {
    let sum = 0;
    for (const v of perfWinDeltas) sum += v;
    const avg = sum / n;
    lastFpsMeasured = Math.round(1000 / Math.max(0.5, avg));
    const sorted = perfWinDeltas.slice().sort((a, b) => a - b);
    lastP95Measured = Number(sorted[Math.min(n - 1, Math.floor(n * 0.95))].toFixed(1));
    perfWinDeltas.length = 0;
  }
  const pr = renderer.getPixelRatio();
  const cw = renderer.domElement.width, ch = renderer.domElement.height;
  const tierTxt = TIER_CN[effectiveTier] || effectiveTier;
  const modeTxt = userPreset === 'auto' ? ('自动(' + tierTxt + ')') : tierTxt;
  const fpsLabel = targetFpsMode === 'refresh' ? '高刷' : targetFpsMode;
  const txt = 'FPS ' + lastFpsMeasured + '  P95 ' + lastP95Measured + 'ms\nDraw ' + lastFrameDrawCalls + '  ' + cw + '×' + ch + ' (' + pr.toFixed(2) + 'x)\n' + modeTxt + ' · ' + fpsLabel;
  if (txt !== lastPerfHudText) { lastPerfHudText = txt; perfHudEl.textContent = txt; }
}

let lastTime = performance.now();
let bodyInRun = false;
let artLoadScheduled = false;
function menuHomeCovered() {
  if (!homeStage) return false;
  try {
    if (typeof DirectorSys !== 'undefined' && DirectorSys.isModalOpen && DirectorSys.isModalOpen()) return true;
    if (typeof AchievementSys !== 'undefined' && AchievementSys.isModalOpen && AchievementSys.isModalOpen()) return true;
    if (typeof ShopSys !== 'undefined' && ShopSys.isModalOpen && ShopSys.isModalOpen()) {
      // 桌面端右侧 / 手机试穿预览仍能看到 3D 舞台，其余商店列表态遮挡时同样停绘
      const fitting = typeof homeStage.isFitting === 'function' && homeStage.isFitting();
      const shopModal = document.getElementById('shop-modal');
      const previewVisible = fitting && (window.innerWidth >= 900 || Boolean(shopModal && shopModal.classList.contains('mobile-preview')));
      return !previewVisible;
    }
    if (typeof posterModalOpen !== 'undefined' && posterModalOpen) return true;
    if (window.UpdateClient && typeof window.UpdateClient.getState === 'function') {
      const st = window.UpdateClient.getState();
      if (st && st.panelOpen) return true;
    }
  } catch (e) {}
  return false;
}
function shouldSleepLoop() {
  if (!prewarmGpuDone || contextLost) return false;
  if (G.state === 'pause' || G.state === 'over' || G.state === 'draft') return true;
  if (G.state === 'menu' && homeStage && menuHomeCovered()) return true;
  return false;
}
function menuFrameIntervalMs() {
  const fitting = homeStage && typeof homeStage.isFitting === 'function' && homeStage.isFitting();
  const base = fpsIntervalMs > 0 ? fpsIntervalMs : 1000 / 60;
  if (fitting) return Math.max(1000 / 60, base);
  return Math.max(handheld ? 1000 / 30 : 1000 / 60, base);
}
function scheduleIdleTick() {
  if (idleTimer) return;
  idleTimer = setTimeout(idleTick, 100);
}
function idleTick() {
  idleTimer = 0;
  if (!loopSleeping) return;
  if (document.hidden) { scheduleIdleTick(); return; }
  try { pollGamepad(); } catch (e) {}
  if (needsRender || !shouldSleepLoop()) { wakeLoop(); return; }
  scheduleIdleTick();
}
function wakeLoop() {
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = 0; }
  if (!loopStarted || !loopSleeping) return;
  loopSleeping = false;
  needsRender = true;
  lastMenuRenderAt = 0;
  menuDtAccum = 0;
  lastTime = performance.now();
  capNextDue = 0;
  if (!rafId) rafId = requestAnimationFrame(loop);
}
function markNeedsRender() {
  needsRender = true;
  wakeLoop();
}
window.addEventListener('pointerdown', wakeLoop, { capture: true, passive: true });
window.addEventListener('keydown', wakeLoop, { capture: true, passive: true });
window.addEventListener('touchstart', wakeLoop, { capture: true, passive: true });
window.addEventListener('focus', wakeLoop);
function loop(now) {
  loopStarted = true;
  rafId = requestAnimationFrame(loop);
  // 切后台/失焦窗口/上下文丢失：直接挂起所有逻辑与渲染，恢复时重置帧间隔与自动画质基线
  if (document.hidden || contextLost || !windowFocused || nativeBgSuspended) { lastTime = now; capNextDue = 0; return; }
  const rawDeltaMs = now - lastTime;
  // 相位网格限帧（省电30 / 标准60）：对齐理想 fps 网格时刻并在非 60 整数倍刷新率（75/90/100Hz）下自动交替跳 1/2 帧，
  // 平均帧率真正贴近 60（旧阈值法在 90Hz 屏幕会掉到 45 FPS、75Hz 掉到 37.5 FPS）；
  // 跳过时不更新 lastTime，下次渲染 dt 累计完整物理时长，跑速与 Q5 完全一致；落后一整帧时对齐到 now+interval 防连发追赶
  if (fpsIntervalMs > 0) {
    if (capNextDue === 0 || now - capNextDue > 120) capNextDue = now;
    if (now < capNextDue - 1.8) return;
    capNextDue += fpsIntervalMs;
    if (capNextDue <= now) capNextDue = now + fpsIntervalMs;
  } else {
    capNextDue = 0;
  }
  const dt = Math.max(0, Math.min(0.05, rawDeltaMs / 1000));
  lastTime = now;
  const inRunNow = G.state === 'play';
  if (inRunNow !== bodyInRun) {
    bodyInRun = inRunNow;
    document.body.classList.toggle('in-run', bodyInRun);
    resetAutoBaseline();
  }

  // 自动画质控制器：仅 auto 预设且开启自动画质时在局内按窗口 median/p90 评估，先调内部分辨率再调档位（完全静默）
  const autoQualityOn = userPreset === 'auto' ? (typeof DirectorSys !== 'undefined' ? DirectorSys.autoQualityEnabled() : true) : false;
  if (PerfPolicy && autoQualityOn && inRunNow && rawDeltaMs > 0 && rawDeltaMs < 2000) {
    autoWinSamples.push(rawDeltaMs);
    autoWinMs += rawDeltaMs;
    if (autoWinMs >= 1200 && autoWinSamples.length >= 8) {
      const sorted = autoWinSamples.slice().sort((a, b) => a - b);
      const medianMs = sorted[Math.floor(sorted.length / 2)];
      const p90Ms = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))];
      const avgMs = autoWinMs / sorted.length;
      const targetFps = targetFpsMode === '30' ? 30 : 60;
      // 绝对帧预算：60fps 目标以 16.8ms 为上限（兼容 60Hz 垂直同步抖动），30fps 省电档以 33.4ms 为上限。
      // 防止首帧就慢的设备把慢速当成自己的正常基线，导致自动画质永不降档。
      const budgetMs = targetFpsMode === '30' ? 33.4 : 16.8;
      const res = PerfPolicy.stepAutoControl(autoState, {
        medianMs, avgMs, p90Ms, windowMs: autoWinMs, targetFps, budgetMs,
        forceBaselineReset: autoBaselineDirty,
      });
      autoBaselineDirty = false;
      autoState = res.state;
      autoWinSamples.length = 0; autoWinMs = 0;
      if (res.changed) {
        const prevTier = effectiveTier;
        dynPixelScale = autoState.scale;
        computeQualityTier();
        if (effectiveTier !== prevTier) applyQualityPreset('auto', { persist: false, doResize: true });
        else resize();
      }
    }
  } else {
    autoWinSamples.length = 0; autoWinMs = 0;
    if (!inRunNow) autoBaselineDirty = true;
  }

  renderer.info.reset();
  if (G.state === 'menu' && homeStage) {
    if (!prewarmGpuDone) {
      // 预热完成前不在主画布整屏绘制（#boot-backdrop 覆盖，玩家看到的是进度页），杜绝首帧一次性编译整场景
      if (streetKitReady) ensureWorld();
      speedLines.mesh.visible = false;
      renderer.info.reset();
      needsRender = true;
      menuDtAccum = 0;
    } else if (menuHomeCovered()) {
      // 设置/成就/每日/商店列表/更新面板盖住舞台时不更新不渲染，关闭后由 pointer/keydown 立即唤醒
      needsRender = false;
      menuDtAccum = 0;
    } else {
      const due = needsRender || !lastMenuRenderAt || (now - lastMenuRenderAt >= menuFrameIntervalMs() - 1.5);
      if (due) {
        const menuDt = Math.min(0.1, menuDtAccum + dt);
        menuDtAccum = 0;
        lastMenuRenderAt = now;
        G.t += menuDt;
        if (streetKitReady) ensureWorld();
        Models.setWorldBend(0, 0, homeStage.camera);
        Models.setDuskGlow(0);
        updateCharacterRims(menuDt, true);
        speedLines.mesh.visible = false;
        homeStage.update(menuDt, { player, chaser, runnerRig, chaserRig, chaserBackup, actorShadows });
        if (bloomEnabled) {
          postFX.render(homeStage.scene, homeStage.camera, {
            bloom: homeStage.isFitting() ? 0.28 : 0.32,
            danger: 0, overdrive: 0, chroma: 0, time: G.t,
          });
        } else {
          renderer.render(homeStage.scene, homeStage.camera);
        }
        lastFrameDrawCalls = renderer.info.render.calls;
        needsRender = false;
      } else {
        menuDtAccum += dt;
      }
    }
  } else {
    if (G.state !== 'pause' && G.state !== 'over' && G.state !== 'draft') {
      update(dt);
      const chaserSurface = updateChaser(dt);
      updateActorShadows(chaserSurface);
      needsRender = true;
    }
    if (needsRender && prewarmGpuDone) {
      Models.setWorldBend(G.bendX, G.bendY, camera);
      Models.setDuskGlow(G.duskBlend || 0);
      renderer.info.reset();
      if (bloomEnabled) {
        const overAmt = G.duskBlend || 0;
        const bloomStr = 0.32 + overAmt * 0.22 + (G.sprint > 0 ? 0.14 : 0) + G.shieldImpact * 0.18;
        const dangerAmt = (G.state === 'play' && G.grace > 0) ? Math.min(1, 0.55 + 0.45 * Math.min(1, G.grace / 2)) : 0;
        const chromaAmt = G.state === 'play'
          ? Math.min(1, G.chromaPulse * 0.75 + (G.sprint > 0 ? 0.22 : 0) + overAmt * 0.12)
          : 0;
        postFX.render(scene, camera, {
          bloom: bloomStr, danger: dangerAmt, overdrive: overAmt, chroma: chromaAmt, time: G.t,
        });
      } else {
        renderer.render(scene, camera);
      }
      lastFrameDrawCalls = renderer.info.render.calls;
      needsRender = false;
    }
  }
  updateVignetteDom();
  if (typeof DirectorSys !== 'undefined') {
    if (inRunNow || (G.state === 'menu' && !menuHomeCovered())) DirectorSys.updateVisuals(dt);
    else {
      visualUiAccum += dt;
      if (visualUiAccum >= 0.2) { DirectorSys.updateVisuals(visualUiAccum); visualUiAccum = 0; }
    }
  }
  pollGamepad();
  updatePerfHud(rawDeltaMs);
  if (!needsRender && shouldSleepLoop()) {
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    loopSleeping = true;
    scheduleIdleTick();
  }
}

/* ---------- 导演模式宿主桥接 / 手柄 / 调试桥 ---------- */
function spawnSafeCoin(laneX, pos, y) {
  for (const o of G.objects) {
    if (o.resolved || o.destroyed) continue;
    if (Math.abs(o.trackPos - pos) > 1.7) continue;
    if (Math.abs(o.wx - laneX) > 1.3) continue;
    if (o.kind === 'coin' || o.kind === 'powder' || o.kind === 'power' || o.kind === 'meme' || o.kind === 'pad') continue;
    if (o.kind === 'obs' && (o.type === 'parcel' || o.type === 'bubblepad')) continue;
    if (TRUCK_TYPES[o.type]) { const back = truckEnd(o); if (pos > o.trackPos - 5.5 && pos < back + 2) return false; continue; }
    return false;
  }
  addCoin(laneX, pos, y);
  return true;
}
function addBubblePad(laneX, pos) {
  const pad = { kind: 'pad', type: 'bubblepad', wx: laneX, trackPos: pos, resolved: false, seed: Math.random() * 10, mesh: acquire('pad', 'bubblepad') };
  G.objects.push(pad);
  return pad;
}
function releaseObject(o) {
  const i = G.objects.indexOf(o);
  if (i >= 0) G.objects.splice(i, 1);
  release(o);
}
function clearNearColliders(radius = 6, halfW = 1.5) {
  for (let i = G.objects.length - 1; i >= 0; i--) {
    const o = G.objects[i];
    if (!o || o.resolved || TRUCK_TYPES[o.type]) continue;
    if (o.kind !== 'obs' && o.kind !== 'pad') continue;
    if (Math.abs(o.trackPos - G.distance) < radius && Math.abs(o.wx - G.px) < halfW) {
      o.resolved = true; o.destroyed = true;
      G.objects.splice(i, 1);
      release(o);
    }
  }
}
let gpLatchL = false, gpLatchR = false, gpPrevBtn = {};
let hasGamepad = false, lastGamepadProbeMs = 0;
window.addEventListener('gamepadconnected', () => { hasGamepad = true; });
window.addEventListener('gamepaddisconnected', () => { hasGamepad = false; lastGamepadProbeMs = 0; });
function pollGamepad() {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return;
  const nowMs = performance.now();
  if (!hasGamepad) {
    if (nowMs - lastGamepadProbeMs < 1000) return;
    lastGamepadProbeMs = nowMs;
  }
  let gp = null;
  try { const pads = navigator.getGamepads(); for (const p of pads) { if (p && p.connected) { gp = p; break; } } } catch (e) { return; }
  if (!gp) { hasGamepad = false; return; }
  hasGamepad = true;
  const ax = (gp.axes && gp.axes.length) ? gp.axes[0] : 0;
  const B = i => !!(gp.buttons && gp.buttons[i] && gp.buttons[i].pressed);
  const dL = B(14), dR = B(15);
  const anyOverlayModal = (typeof DirectorSys !== 'undefined' && (DirectorSys.isModalOpen() || DirectorSys.isDraftOpen()))
    || (typeof AchievementSys !== 'undefined' && AchievementSys.isModalOpen && AchievementSys.isModalOpen())
    || (typeof ShopSys !== 'undefined' && ShopSys.isModalOpen && ShopSys.isModalOpen())
    || (typeof posterModalOpen !== 'undefined' && posterModalOpen)
    || !!(window.UpdateClient && typeof window.UpdateClient.getState === 'function' && window.UpdateClient.getState()?.panelOpen);
  const canAct = G.state === 'play' && !anyOverlayModal;
  const lDown = ax < -0.5 || dL, rDown = ax > 0.5 || dR;
  if (lDown) { if (!gpLatchL) { gpLatchL = true; if (canAct) moveLane(-1); } } else if (ax > -0.25 && !dL) gpLatchL = false;
  if (rDown) { if (!gpLatchR) { gpLatchR = true; if (canAct) moveLane(1); } } else if (ax < 0.25 && !dR) gpLatchR = false;
  const edge = (i, fn) => { const now = B(i); if (now && !gpPrevBtn[i] && canAct) fn(); gpPrevBtn[i] = now; };
  edge(0, doJump);
  edge(1, doSlide);
  edge(2, () => DirectorSys.tryActivateSkill());
  edge(5, () => DirectorSys.tryActivateSkill());
  const startNow = B(9);
  if (startNow && !gpPrevBtn[9]) { if (!anyOverlayModal && (G.state === 'play' || G.state === 'pause')) togglePause(); }
  gpPrevBtn[9] = startNow;
}

if (typeof DirectorSys !== 'undefined') {
  DirectorSys.attach({
    G, scene, models: Models, audio: AudioSys, STREET_TOP, LANE_X,
    popup, burst, haptic, addObs, addCoin, addCombo, grantRunBottles, achRecord, throwObstacle, releaseObject,
    spawnSafeCoin, addBubblePad, clearNearColliders, bodyMotion, runningSpeed, truckEnd, shopMods, inBonusBand,
    ring: (x, y, z, color, radius, life) => landingRings.spawn(x, y, z, color, radius, life),
    clearActiveTouch: () => { activeTouch = null; },
    resetLastTime: () => { lastTime = performance.now(); },
    setNeedsRender: () => { markNeedsRender(); },
    gravity: () => GRAVITY,
    isTruck: type => Boolean(TRUCK_TYPES[type]),
    isChallenge: () => challengeState.active,
    isDebug: () => DEBUG_START_DIST > 0 || G.debugRun,
  });
}
window.NaiwaGameBridge = {
  getState: () => G.state,
  getVersion: () => (typeof window !== 'undefined' && window.NAIWA_VERSION) || '1.9.2',
  isBlockingModalOpen: () => (typeof DirectorSys !== 'undefined') && (DirectorSys.isDraftOpen() || DirectorSys.isModalOpen()),
  flushSave: flushAllSaves,
};
// 测试专用钩子：仅 http + 127.0.0.1/localhost + ?test=1 + 非桌面桥 + 非 Capacitor 原生环境才挂载
const NAIWA_TEST_ENV = (() => {
  try {
    if (location.protocol !== 'http:') return false;
    if (location.hostname !== '127.0.0.1' && location.hostname !== 'localhost') return false;
    if (new URLSearchParams(location.search).get('test') !== '1') return false;
    if (window.NaiwaDesktop) return false;
    if (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) return false;
    return true;
  } catch (e) { return false; }
})();
if (NAIWA_TEST_ENV) {
  window.__NAIWA_TEST__ = {
    isBootReady: () => bootReady,
    getArtStatus() {
      return {
        runnerRig: Boolean(runnerRig),
        chaserRig: Boolean(chaserRig),
        chaserBackupVisible: Boolean(chaserBackup.visible),
        streetKitReady,
        models: typeof Models.assetStatus === 'function' ? Models.assetStatus() : null,
        assets: typeof window.__naiwaArtStatus === 'function' ? window.__naiwaArtStatus() : [],
        obstaclePool: {
          alarm: (pool['obs:alarm'] || []).length,
          thanos: (pool['obs:thanos'] || []).length,
          truck: (pool['obs:truck'] || []).length,
          oncoming: (pool['obs:oncoming'] || []).length,
        },
        loadingStage: loadingStage ? loadingStage.textContent : '',
        partialVisible: Boolean(loadingPanel && !loadingPanel.classList.contains('ready')),
      };
    },
    setQualityPreset(p) { applyQualityPreset(p); },
    setFpsCap(mode) {
      targetFpsMode = (mode === '30' || mode === 'refresh') ? mode : '60';
      fpsIntervalMs = targetFpsMode === '30' ? 1000 / 30 : (targetFpsMode === 'refresh' ? 0 : 1000 / 60);
      capNextDue = 0;
      lastTime = performance.now();
      resetAutoBaseline();
    },
    getQualityInfo() {
      return {
        userPreset, effectiveTier, bloomEnabled, pixelRatio: renderer.getPixelRatio(),
        internalWidth: renderer.domElement.width, internalHeight: renderer.domElement.height,
        fpsMode: targetFpsMode, autoTier: autoState.tier, autoScale: autoState.scale,
        postRTAllocated: Boolean(postFX && tierCfg && tierCfg.postFX && bloomEnabled),
        geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures,
      };
    },
    getPerfStats() {
      return {
        lastDrawCalls: lastFrameDrawCalls, fps: lastFpsMeasured, p95: lastP95Measured,
        geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures,
        programs: renderer.info.programs ? renderer.info.programs.length : 0,
        poolTotal: Object.values(pool).reduce((s, l) => s + l.length, 0),
        objects: G.objects.length, buildings: G.buildings.length,
      };
    },
    startDirectPlay() { if (!bootReady) return false; enterPlayDirect(true); return true; },
    snapshot() {
      const dir = DirectorSys._debugState();
      const counts = {};
      for (const o of G.objects) { const k = o.kind + ':' + o.type; counts[k] = (counts[k] || 0) + 1; }
      return {
        state: G.state, distance: G.distance, speed: G.speed, coins: G.coins, score: G.score, best: G.best,
        lane: G.lane, px: G.px, py: G.py, vy: G.vy, grounded: G.grounded, jumping: G.jumping,
        sliding: G.sliding, pendingSlide: G.pendingSlide, shield: G.shield, magnet: G.magnet, sprint: G.sprint,
        jetDescent: G.jetDescent, invuln: G.invuln, grace: G.grace, chaseActive: G.chaseActive, combo: G.combo,
        comboMult: G.comboMult, comboTimer: G.comboTimer, maxCombo: G.maxCombo, bonusScore: G.bonusScore,
        mode: G.mode, runPlayTime: G.runPlayTime, seed: G.seed, debugRun: G.debugRun, directorWorldScale: G.directorWorldScale,
        airJumpsUsed: G.airJumpsUsed, wardCharges: G.wardCharges, comboLockTimer: G.comboLockTimer,
        openLane: G.openLane, nextSpawn: G.nextSpawn, objectCounts: counts, director: dir,
        wallet: (typeof ShopSys !== 'undefined' && ShopSys.getBottles) ? ShopSys.getBottles() : null,
        stats: (typeof AchievementSys !== 'undefined' && AchievementSys.getState) ? AchievementSys.getState().stats : null,
        unlockedCount: (typeof AchievementSys !== 'undefined' && AchievementSys.getState) ? Object.keys(AchievementSys.getState().unlocked).length : null,
      };
    },
    setDebug(v = true) { G.debugRun = !!v; },
    freezeSpawn(v = true) { G.debugFreezeSpawn = !!v; if (v) { for (let i = G.objects.length - 1; i >= 0; i--) { const o = G.objects[i]; if (o && !TRUCK_TYPES[o.type]) { release(o); G.objects.splice(i, 1); } } } },
    noDraft(v = true) { G.debugNoDraft = !!v; },
    getPoolSafety() {
      let poolTotal = 0, poolCapSum = 0, overCapKeys = [], sceneryOverCap = 0;
      for (const [k, arr] of Object.entries(pool)) {
        poolTotal += arr.length;
        const idx = k.indexOf(':');
        const kind = idx >= 0 ? k.slice(0, idx) : k, type = idx >= 0 ? k.slice(idx + 1) : '';
        const cap = poolCapForKind(kind, type);
        poolCapSum += cap;
        if (arr.length > cap) overCapKeys.push([k, arr.length, cap]);
      }
      for (const arr of Object.values(sceneryPools)) if (arr.length > SCENERY_POOL_MAX) sceneryOverCap++;
      return { poolTotal, poolCapSum, overCapKeys, sceneryOverCap };
    },
    setInvuln(sec = 999) { G.invuln = Number(sec) || 0; },
    jumpToDistance(d) {
      G.debugRun = true;
      for (let i = G.objects.length - 1; i >= 0; i--) { const o = G.objects[i]; if (o && !TRUCK_TYPES[o.type]) { release(o); G.objects.splice(i, 1); } }
      G.distance = Math.max(0, Number(d) || 0);
      G.score = Math.floor(G.distance) + G.bonusScore;
      G.lane = 1; G.px = 0;
      G.py = 0; G.vy = 0; G.grounded = true; G.jumping = false; G.sliding = 0; G.pendingSlide = false;
      G.surface = null; G.support = 0; G.airJumpsUsed = 0; G.jumpBuffer = 0; G.coyote = COYOTE_TIME;
      G.nextSpawn = G.distance + 16;
      G.nextConvoy = G.distance + 90;
      G.nextShieldRun = G.distance + 600;
      G.nextOncoming = Math.max(OVERDRIVE_START + 35, G.distance + 120);
      G.nextChalkPos = G.distance + 180;
      ensureWorld();
      return G.distance;
    },
    forceEvent(eventId) { return DirectorSys._testForceEvent(eventId); },
    forceDraft() {
      G.debugRun = true;
      if (G.state !== 'play') return null;
      return DirectorSys._testForceDraft();
    },
    setSkillEnergy(v) { DirectorSys._testSetEnergy(v); return DirectorSys._debugState().skillState; },
    dailyMetric(metric, value) { return DirectorSys._testDailyMetric(metric, value); },
    grantBlessing(id, lv = 1) { DirectorSys._testGrantBlessing(id, lv); return DirectorSys._debugState().blessingMods; },
    grantFusion(id) { DirectorSys._testGrantFusion(id); return DirectorSys._debugState().blessingMods; },
    spawnParcelAt(laneIdx, offset = 6) { return addObs('parcel', LANE_X[laneIdx], G.distance + offset); },
    spawnIronAt(laneIdx, offset = 6) { return addObs('ironbox', LANE_X[laneIdx], G.distance + offset); },
    spawnPadAt(laneIdx, offset = 6) { return addBubblePad(LANE_X[laneIdx], G.distance + offset); },
    spawnObsAt(type, laneIdx, offset = 6) { return addObs(type, LANE_X[laneIdx], G.distance + offset); },
    spawnCoinAt(laneIdx, offset = 3, y = 0.6) { addCoin(LANE_X[laneIdx], G.distance + offset, y); },
    finishRunNow() { if (G.state === 'play' || G.state === 'draft') { G.state = 'play'; G.runSettled = false; showGameOver(); return true; } return false; },
    activateSkill() { return DirectorSys.tryActivateSkill(); },
    pressKey(key) { window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); },
    getSnapshot: () => DirectorSys._debugState(),
  };
}

// GLB 网络缓冲早在 boot.js t≈0 并行预取；脚本执行完立刻启动解析与真预热，不等额外 rAF/setTimeout
if (!artLoadScheduled) { artLoadScheduled = true; loadGameArt(); }
requestAnimationFrame(loop);
document.documentElement.classList.add('game-mounted');
