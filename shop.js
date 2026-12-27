/* 「奶娃快跑」首页奶瓶商店系统：分为「🛒 购买专区」与「⚡ 升级专区」，支持开局道具携带消耗、属性强化与 3D 装扮实时穿戴 */
const ShopSys = (() => {
  const STORAGE_KEY = 'naiwa-shop-v1';
  const STORAGE_VERSION = 1;

  const safeStorage = {
    get(key) {
      try { return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null; }
      catch (e) { return null; }
    },
    set(key, val) {
      try { if (typeof localStorage !== 'undefined') localStorage.setItem(key, val); return true; }
      catch (e) { return false; }
    },
    remove(key) {
      try { if (typeof localStorage !== 'undefined') localStorage.removeItem(key); }
      catch (e) {}
    },
  };

  /* 两大主专区：购买与升级分开 */
  const SECTIONS = [
    { id: 'buy', label: '购买', icon: '🛒' },
    { id: 'upgrade', label: '升级', icon: '⚡' },
  ];

  const BUY_GROUPS = [
    { kind: 'boost', title: '🚀 开局道具' },
    { kind: 'skin', title: '🕶️ 3D 装扮' },
  ];

  const KIND_META = {
    boost: { label: '开局道具', tag: '道具' },
    skin: { label: '3D 装扮', tag: '装扮' },
    upgrade: { label: '属性强化', tag: '强化' },
  };

  const ITEMS = [
    /* ---------- 购买专区：开局消耗道具 (boost) ---------- */
    {
      id: 'start_shield',
      section: 'buy',
      kind: 'boost',
      icon: '🛡️',
      name: '开局相信光盾',
      price: 15,
      effectText: '开局 +1 光盾',
    },
    {
      id: 'start_rocket',
      section: 'buy',
      kind: 'boost',
      icon: '🚀',
      name: '早八冲刺火箭',
      price: 35,
      effectText: '开局火箭冲刺',
    },
    {
      id: 'double_milk',
      section: 'buy',
      kind: 'boost',
      icon: '🍼',
      name: '双倍奶瓶体验卡',
      price: 25,
      effectText: '本局奶瓶收益 ×2',
    },

    /* ---------- 购买专区：3D 潮酷装扮 (skin) ---------- */
    {
      id: 'skin_glasses',
      section: 'buy',
      kind: 'skin',
      icon: '🕶️',
      name: '街溜子墨镜',
      price: 800,
      effectText: '3D 墨镜 · 开局磁吸4.5s',
    },
    {
      id: 'skin_crown',
      section: 'buy',
      kind: 'skin',
      icon: '👑',
      name: '遥遥领先小皇冠',
      price: 2000,
      effectText: '3D 皇冠 · 连击上限×5',
    },
    {
      id: 'skin_pass',
      section: 'buy',
      kind: 'skin',
      icon: '📘',
      name: '免交作业金牌',
      price: 1500,
      effectText: '3D 金牌 · 每局免死一次',
    },

    /* ---------- 升级专区：属性等级强化 (upgrade, Lv.0 -> Lv.5) ---------- */
    {
      id: 'magnet_lv',
      section: 'upgrade',
      kind: 'upgrade',
      icon: '🐑',
      name: '磁吸小羊扩音器',
      prices: [20, 35, 50, 70, 95],
      maxLevel: 5,
      effectText: '每级：磁吸 +1.5s / 范围 +2.2m',
      formatLevel(lv) {
        const dur = (8 + lv * 1.5).toFixed(1);
        const range = (20 + lv * 2.2).toFixed(1);
        return `${dur}s · ${range}m`;
      },
    },
    {
      id: 'rocket_lv',
      section: 'upgrade',
      kind: 'upgrade',
      icon: '🔥',
      name: '奥利给推进器',
      prices: [25, 40, 60, 85, 115],
      maxLevel: 5,
      effectText: '每级：飞行 +1.0s',
      formatLevel(lv) {
        const dur = (7 + lv * 1.0).toFixed(1);
        return `${dur}s`;
      },
    },
    {
      id: 'shield_lv',
      section: 'upgrade',
      kind: 'upgrade',
      icon: '✨',
      name: '光之信念镀膜',
      prices: [30, 50, 75, 105, 140],
      maxLevel: 5,
      effectText: '每级：肘飞障碍 +10米',
      formatLevel(lv) {
        return `+${lv * 10}米`;
      },
    },
  ];

  const ITEM_BY_ID = Object.create(null);
  for (const item of ITEMS) ITEM_BY_ID[item.id] = item;

  function seedInitialBottles() {
    try {
      if (typeof AchievementSys !== 'undefined' && typeof AchievementSys.getState === 'function') {
        const st = AchievementSys.getState();
        const c = Math.max(0, Math.floor(Number(st?.stats?.totalCoins) || 0));
        if (c > 0) return c;
      }
    } catch (e) {}
    return 0;
  }

  function defaultData(seedBottles = 0) {
    return {
      version: STORAGE_VERSION,
      bottles: seedBottles,
      totalEarned: seedBottles,
      totalSpent: 0,
      lastRunBottles: 0,
      counts: Object.create(null),
      armedBoosts: Object.create(null),
      levels: Object.create(null),
      unlockedSkins: Object.create(null),
      equippedSkins: Object.create(null),
    };
  }

  function loadData() {
    const raw = safeStorage.get(STORAGE_KEY);
    if (!raw) {
      const seeded = defaultData(seedInitialBottles());
      saveData(seeded);
      return seeded;
    }
    try {
      const parsed = JSON.parse(raw);
      const d = defaultData(0);
      d.bottles = Math.max(0, Math.floor(Number(parsed?.bottles) || 0));
      d.totalEarned = Math.max(d.bottles, Math.floor(Number(parsed?.totalEarned) || 0));
      d.totalSpent = Math.max(0, Math.floor(Number(parsed?.totalSpent) || 0));
      d.lastRunBottles = Math.max(0, Math.floor(Number(parsed?.lastRunBottles) || 0));
      if (parsed && typeof parsed.counts === 'object' && parsed.counts) {
        for (const [k, v] of Object.entries(parsed.counts)) {
          if (ITEM_BY_ID[k] && ITEM_BY_ID[k].kind === 'boost') {
            d.counts[k] = Math.max(0, Math.floor(Number(v) || 0));
          }
        }
      }
      if (parsed && typeof parsed.armedBoosts === 'object' && parsed.armedBoosts) {
        for (const [k, v] of Object.entries(parsed.armedBoosts)) {
          if (ITEM_BY_ID[k] && ITEM_BY_ID[k].kind === 'boost' && (d.counts[k] || 0) > 0 && v) {
            d.armedBoosts[k] = true;
          }
        }
      } else {
        // 兼容旧数据：若持有库存且未设置 armedBoosts，默认开启携带
        for (const [k, cnt] of Object.entries(d.counts)) {
          if (cnt > 0) d.armedBoosts[k] = true;
        }
      }
      if (parsed && typeof parsed.levels === 'object' && parsed.levels) {
        for (const [k, v] of Object.entries(parsed.levels)) {
          const item = ITEM_BY_ID[k];
          if (item && item.kind === 'upgrade') {
            d.levels[k] = Math.max(0, Math.min(item.maxLevel || 5, Math.floor(Number(v) || 0)));
          }
        }
      }
      if (parsed && typeof parsed.unlockedSkins === 'object' && parsed.unlockedSkins) {
        for (const [k, v] of Object.entries(parsed.unlockedSkins)) {
          if (ITEM_BY_ID[k] && v) d.unlockedSkins[k] = true;
        }
      }
      if (parsed && typeof parsed.equippedSkins === 'object' && parsed.equippedSkins) {
        for (const [k, v] of Object.entries(parsed.equippedSkins)) {
          if (ITEM_BY_ID[k] && d.unlockedSkins[k] && v) d.equippedSkins[k] = true;
        }
      }
      return d;
    } catch (e) {
      return defaultData(0);
    }
  }

  let saveTimer = null;
  let saveDirty = false;
  let saveSuppress = false;

  function saveData(target = data) {
    if (saveSuppress) return false;
    const ok = safeStorage.set(STORAGE_KEY, JSON.stringify({
      version: STORAGE_VERSION,
      bottles: target.bottles,
      totalEarned: target.totalEarned,
      totalSpent: target.totalSpent,
      lastRunBottles: target.lastRunBottles,
      counts: target.counts,
      armedBoosts: target.armedBoosts,
      levels: target.levels,
      unlockedSkins: target.unlockedSkins,
      equippedSkins: target.equippedSkins,
    }));
    if (ok) {
      saveDirty = false;
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      return true;
    }
    // 写盘失败（存储配额满/权限拒绝）：必须保留 dirty 并安排退避重试，否则之后 flush/pagehide 不再补写导致购买丢档
    saveDirty = true;
    if (!saveTimer) saveTimer = setTimeout(() => { saveTimer = null; if (!saveSuppress && saveDirty) saveData(); }, 2000);
    return false;
  }

  // 与成就系统一致的合并空闲写盘：奶瓶雨/磁吸连续拾取不再每颗同步 localStorage 阻塞主线程
  function scheduleSave() {
    if (saveSuppress) return;
    saveDirty = true;
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      if (!saveDirty) return;
      if (typeof requestIdleCallback === 'function') {
        requestIdleCallback(() => { if (saveDirty) saveData(); }, { timeout: 400 });
      } else {
        saveData();
      }
    }, 150);
  }

  function flushSave() {
    if (saveSuppress) return;
    if (saveDirty || saveTimer) saveData();
  }

  // 外部导入/撤销即将覆盖 localStorage：停掉本地延迟写盘与卸载回写，防旧内存把刚导入的数据覆盖回滚
  function prepareForExternalReplace() {
    saveSuppress = true;
    saveDirty = false;
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  }
  function setSaveSuppressed(flag) {
    saveSuppress = !!flag;
    if (!saveSuppress && saveDirty) scheduleSave();
  }

  let data = loadData();
  let currentRunEarned = 0;
  let activeSection = 'buy';
  let modalOpen = false;
  let returnFocusEl = null;
  let resetArmed = false;
  let resetConfirmTimer = null;
  let noticeTimer = null;
  let previewSkins = null;
  let previewLabel = '';
  const listeners = [];
  const modalListeners = [];
  const focusListeners = [];
  let fitController = null;

  function onChange(fn) {
    if (typeof fn === 'function') listeners.push(fn);
  }

  function onModalChange(fn) {
    if (typeof fn === 'function') modalListeners.push(fn);
  }

  function onSkinFocus(fn) {
    if (typeof fn === 'function') focusListeners.push(fn);
  }

  function setFitController(ctrl) {
    fitController = ctrl || null;
  }

  function notifyChange() {
    for (const fn of listeners) {
      try { fn(getState()); } catch (e) {}
    }
  }

  function notifyModal(open) {
    for (const fn of modalListeners) {
      try { fn(open); } catch (e) {}
    }
  }

  function notifySkinFocus(skinKey) {
    for (const fn of focusListeners) {
      try { fn(skinKey); } catch (e) {}
    }
  }

  function getItemPrice(item) {
    if (item.kind === 'upgrade') {
      const lv = data.levels[item.id] || 0;
      if (lv >= item.maxLevel) return 0;
      return item.prices[lv] || item.prices[item.prices.length - 1];
    }
    return item.price || 0;
  }

  // 缓存上次计算的 3 个升级等级：道具升级/导入重置时数值变化自动失效，循环内调用零对象分配
  let modCacheLv = [-1, -1, -1];
  let modCacheObj = null;
  function getModifiers() {
    const magnetLv = data.levels.magnet_lv || 0;
    const rocketLv = data.levels.rocket_lv || 0;
    const shieldLv = data.levels.shield_lv || 0;
    if (modCacheObj && modCacheLv[0] === magnetLv && modCacheLv[1] === rocketLv && modCacheLv[2] === shieldLv) {
      return modCacheObj;
    }
    modCacheLv = [magnetLv, rocketLv, shieldLv];
    modCacheObj = {
      magnetLv,
      rocketLv,
      shieldLv,
      magnetDuration: 8 + magnetLv * 1.5,
      magnetRange: 20 + magnetLv * 2.2,
      sprintDuration: 7 + rocketLv * 1.0,
      shieldThrowBonus: shieldLv * 10,
    };
    return modCacheObj;
  }

  function getEquippedSkins() {
    return {
      glasses: !!data.equippedSkins.skin_glasses,
      crown: !!data.equippedSkins.skin_crown,
      pass: !!data.equippedSkins.skin_pass,
    };
  }

  function getEffectiveSkins() {
    const base = getEquippedSkins();
    return previewSkins ? Object.assign(base, previewSkins) : base;
  }

  function syncPreviewBanner() {
    if (typeof document === 'undefined') return;
    const banner = document.getElementById('shop-preview-banner');
    const lbl = document.getElementById('shop-preview-label');
    if (!banner) return;
    const has = Boolean(previewSkins);
    banner.classList.toggle('hidden', !has);
    if (has && lbl) lbl.textContent = `试穿：${previewLabel || '3D 装扮'}`;
  }

  function clearPreview() {
    if (!previewSkins) return;
    previewSkins = null;
    previewLabel = '';
    syncPreviewBanner();
    notifyChange();
    if (modalOpen) renderContent();
  }

  function toggleSkinPreview(itemId) {
    const item = ITEM_BY_ID[itemId];
    if (!item || item.kind !== 'skin') return;
    const key = item.id.replace('skin_', '');
    if (typeof AudioSys !== 'undefined') {
      AudioSys.init();
      AudioSys.click();
    }
    if (previewSkins && previewSkins[key]) {
      clearPreview();
      setNotice('已还原穿搭', 'info');
      return;
    }
    previewSkins = { [key]: true };
    previewLabel = item.name;
    syncPreviewBanner();
    notifyChange();
    notifySkinFocus(key);
    renderContent();
    setNotice(`试穿：${item.name}`, 'ok');
  }

  function getArmedBoosts() {
    return {
      startShield: (data.counts.start_shield || 0) > 0 && !!data.armedBoosts.start_shield,
      startRocket: (data.counts.start_rocket || 0) > 0 && !!data.armedBoosts.start_rocket,
      doubleMilk: (data.counts.double_milk || 0) > 0 && !!data.armedBoosts.double_milk,
    };
  }

  function startRun() {
    currentRunEarned = 0;
    data.lastRunBottles = 0;
    saveData();
    syncEntryBadges();
  }

  /* 正式进入跑酷（play 状态）时调用：扣除 1 个已勾选出战携带的消耗道具并返回本局生效配置 */
  function consumeRunLoadout() {
    const loadout = {
      startShield: false,
      startRocket: false,
      doubleMilk: false,
      consumedNames: [],
    };
    const boostMap = [
      ['start_shield', 'startShield', '🛡️ 开局光盾'],
      ['start_rocket', 'startRocket', '🚀 早八火箭'],
      ['double_milk', 'doubleMilk', '🍼 双倍奶瓶'],
    ];
    let changed = false;
    for (const [id, key, label] of boostMap) {
      const cnt = data.counts[id] || 0;
      if (cnt > 0 && data.armedBoosts[id]) {
        loadout[key] = true;
        loadout.consumedNames.push(label);
        data.counts[id] = cnt - 1;
        if (data.counts[id] <= 0) {
          delete data.counts[id];
          delete data.armedBoosts[id];
        }
        changed = true;
      }
    }
    if (changed) {
      saveData();
      syncEntryBadges();
      notifyChange();
    }
    return loadout;
  }

  function addBottles(amount, { fromRun = true } = {}) {
    const n = Math.floor(Number(amount) || 0);
    if (n <= 0) return data.bottles;
    data.bottles += n;
    data.totalEarned += n;
    if (fromRun) {
      currentRunEarned += n;
      data.lastRunBottles = currentRunEarned;
    }
    scheduleSave();
    syncEntryBadges();
    if (modalOpen) {
      renderHeaderStats();
      renderContent();
    }
    return data.bottles;
  }

  function finishRun(runCoins) {
    const finalCoins = Math.max(0, Math.floor(Number(runCoins) || 0));
    if (finalCoins > currentRunEarned) {
      const diff = finalCoins - currentRunEarned;
      data.bottles += diff;
      data.totalEarned += diff;
      currentRunEarned = finalCoins;
    }
    data.lastRunBottles = currentRunEarned;
    saveData();
    syncEntryBadges();
  }

  function hideNotice() {
    if (noticeTimer) {
      clearTimeout(noticeTimer);
      noticeTimer = null;
    }
    if (typeof document === 'undefined') return;
    const banner = document.getElementById('shop-notice');
    if (!banner) return;
    banner.classList.add('hidden');
    banner.classList.remove('pop');
    banner.textContent = '';
  }

  function setNotice(text, tone = 'info') {
    if (typeof document === 'undefined') return;
    const banner = document.getElementById('shop-notice');
    if (!banner) return;
    banner.textContent = text;
    banner.dataset.tone = tone;
    banner.classList.remove('hidden', 'pop');
    void banner.offsetWidth;
    banner.classList.add('pop');
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(hideNotice, 2400);
  }

  function pulseWallet() {
    if (typeof document === 'undefined') return;
    const pill = document.getElementById('shop-wallet-pill');
    if (!pill) return;
    pill.classList.remove('shake', 'bounce');
    void pill.offsetWidth;
    pill.classList.add('bounce');
  }

  function shakeWallet() {
    if (typeof document === 'undefined') return;
    const pill = document.getElementById('shop-wallet-pill');
    if (!pill) return;
    pill.classList.remove('shake', 'bounce');
    void pill.offsetWidth;
    pill.classList.add('shake');
  }

  function toggleBoostArm(itemId) {
    const item = ITEM_BY_ID[itemId];
    if (!item || item.kind !== 'boost') return false;
    const count = data.counts[item.id] || 0;
    if (count <= 0) return false;
    if (typeof AudioSys !== 'undefined') {
      AudioSys.init();
      AudioSys.click();
    }
    if (data.armedBoosts[item.id]) {
      delete data.armedBoosts[item.id];
      setNotice('已取消出战', 'info');
    } else {
      data.armedBoosts[item.id] = true;
      setNotice('已设出战', 'ok');
    }
    saveData();
    syncEntryBadges();
    renderHeaderStats();
    renderContent();
    const persisted = (typeof targetLastPersistOk === 'boolean') ? targetLastPersistOk : true;
    void persisted;
    notifyChange();
    return true;
  }

  function buyOrAct(itemId) {
    const item = ITEM_BY_ID[itemId];
    if (!item) return false;
    if (typeof AudioSys !== 'undefined') AudioSys.init();

    // 已解锁装扮：切换穿戴状态
    if (item.kind === 'skin' && data.unlockedSkins[item.id]) {
      const skinKey = item.id.replace('skin_', '');
      const nextState = !data.equippedSkins[item.id];
      if (nextState) data.equippedSkins[item.id] = true;
      else delete data.equippedSkins[item.id];
      if (previewSkins && previewSkins[skinKey]) {
        delete previewSkins[skinKey];
        if (Object.keys(previewSkins).length === 0) {
          previewSkins = null;
          previewLabel = '';
        }
        syncPreviewBanner();
      }
      saveData();
      if (typeof AudioSys !== 'undefined') AudioSys.click();
      setNotice(nextState ? '已穿戴' : '已卸下', nextState ? 'ok' : 'info');
      renderHeaderStats();
      renderContent();
      syncEntryBadges();
      notifyChange();
      if (nextState) notifySkinFocus(skinKey);
      return true;
    }

    // 已满级强化
    if (item.kind === 'upgrade') {
      const lv = data.levels[item.id] || 0;
      if (lv >= item.maxLevel) {
        if (typeof AudioSys !== 'undefined') AudioSys.click();
        setNotice('已满级', 'info');
        return false;
      }
    }

    const price = getItemPrice(item);
    if (data.bottles < price) {
      const lack = price - data.bottles;
      if (typeof AudioSys !== 'undefined') {
        AudioSys.tone(220, 0.14, 'sawtooth', 0.14, 145);
      }
      shakeWallet();
      setNotice(`奶瓶不足（差 ${lack}🍼）`, 'warn');
      return false;
    }

    data.bottles -= price;
    data.totalSpent += price;

    if (item.kind === 'boost') {
      data.counts[item.id] = (data.counts[item.id] || 0) + 1;
      data.armedBoosts[item.id] = true;
      if (typeof AudioSys !== 'undefined') AudioSys.coin();
      setNotice('已购入 ×1', 'ok');
    } else if (item.kind === 'upgrade') {
      const nextLv = (data.levels[item.id] || 0) + 1;
      data.levels[item.id] = nextLv;
      if (typeof AudioSys !== 'undefined') AudioSys.power();
      setNotice(`升级至 Lv.${nextLv}`, 'ok');
    } else if (item.kind === 'skin') {
      const skinKey = item.id.replace('skin_', '');
      data.unlockedSkins[item.id] = true;
      data.equippedSkins[item.id] = true;
      if (previewSkins && previewSkins[skinKey]) {
        previewSkins = null;
        previewLabel = '';
        syncPreviewBanner();
      }
      if (typeof AudioSys !== 'undefined') AudioSys.power();
      setNotice('已穿戴', 'ok');
      notifySkinFocus(skinKey);
    }

    const persisted = saveData();
    pulseWallet();
    syncEntryBadges();
    renderHeaderStats();
    renderContent();
    if (!persisted) setNotice('⚠️ 浏览器存储已满，本次购买暂存于内存，请尽快清理存储后再退出', 'warn');
    notifyChange();
    return true;
  }

  const badgeDom = {};
  function setNodeText(node, text) {
    if (node && node.textContent !== text) node.textContent = text;
  }
  function syncEntryBadges() {
    if (typeof document === 'undefined') return;
    if (!badgeDom.init) {
      badgeDom.init = true;
      badgeDom.menu = document.getElementById('menu');
      badgeDom.shopMenu = document.getElementById('shop-menu-bottles');
      badgeDom.homeBottles = document.getElementById('bottles-menu');
      badgeDom.overTotal = document.getElementById('final-total-coins');
      badgeDom.shopSub = document.getElementById('shop-menu-sub');
    }
    // 跑图时菜单/结算入口隐藏，只写值发生变化的可见 DOM，避免磁吸每秒 60–160 次无意义文本节点替换
    const menuVisible = !badgeDom.menu || !badgeDom.menu.classList.contains('hidden');
    if (menuVisible) {
      setNodeText(badgeDom.shopMenu, `🍼 ${data.bottles}`);
      setNodeText(badgeDom.homeBottles, String(data.bottles));
    }

    setNodeText(badgeDom.overTotal, String(data.bottles));

    const shopSub = badgeDom.shopSub;
    if (shopSub && menuVisible) {
      const armed = getArmedBoosts();
      const armedCount = (armed.startShield ? 1 : 0) + (armed.startRocket ? 1 : 0) + (armed.doubleMilk ? 1 : 0);
      const skinCount = Object.keys(data.equippedSkins).filter(k => data.equippedSkins[k]).length;
      let nextText = '';
      if (armedCount > 0) {
        nextText = `待出战 ${armedCount}`;
      } else if (skinCount > 0) {
        nextText = `装扮 ${skinCount}`;
      } else {
        const ownedCount = getOwnedTotalCount();
        nextText = ownedCount > 0 ? `已拥 ${ownedCount}` : '道具 · 升级';
      }
      setNodeText(shopSub, nextText);
    }
  }

  function getOwnedTotalCount() {
    let total = 0;
    for (const v of Object.values(data.counts)) total += (v || 0);
    for (const v of Object.values(data.levels)) total += (v || 0);
    for (const v of Object.values(data.unlockedSkins)) if (v) total += 1;
    return total;
  }

  function renderHeaderStats() {
    if (typeof document === 'undefined') return;
    const balanceEl = document.getElementById('shop-balance-num');
    if (balanceEl) balanceEl.textContent = String(data.bottles);

    const summaryEl = document.getElementById('shop-summary-stats');
    if (!summaryEl) return;
    const armed = getArmedBoosts();
    const armedCount = (armed.startShield ? 1 : 0) + (armed.startRocket ? 1 : 0) + (armed.doubleMilk ? 1 : 0);
    const skinItems = ITEMS.filter(i => i.kind === 'skin');
    const unlockedSkins = skinItems.filter(i => !!data.unlockedSkins[i.id]).length;
    const upgradeItems = ITEMS.filter(i => i.kind === 'upgrade');
    const totalLv = upgradeItems.reduce((sum, i) => sum + (data.levels[i.id] || 0), 0);
    const maxLv = upgradeItems.reduce((sum, i) => sum + (i.maxLevel || 5), 0);
    const chips = [
      { label: '装扮', val: `${unlockedSkins}/${skinItems.length}` },
      { label: '强化', val: `${totalLv}/${maxLv}` },
      { label: '待出战', val: String(armedCount) },
      { label: '累计', val: `${data.totalEarned}🍼` },
    ];
    summaryEl.innerHTML = chips.map(c => (
      `<div class="ach-stat-chip"><small>${c.label}</small><b>${c.val}</b></div>`
    )).join('');
  }

  function renderSectionTabs() {
    if (typeof document === 'undefined') return;
    const tabsEl = document.getElementById('shop-tabs');
    if (!tabsEl) return;
    const buyCount = ITEMS.filter(i => i.section === 'buy').length;
    const upgCount = ITEMS.filter(i => i.section === 'upgrade').length;
    tabsEl.innerHTML = SECTIONS.map(sec => {
      const active = sec.id === activeSection;
      const count = sec.id === 'buy' ? buyCount : upgCount;
      return `<button type="button" role="tab" aria-selected="${active}" class="shop-main-tab ${active ? 'active' : ''}" data-shop-sec="${sec.id}">
        <span class="shop-main-tab-ic">${sec.icon}</span>
        <span class="shop-main-tab-txt">
          <strong>${sec.label} <small>(${count})</small></strong>
        </span>
      </button>`;
    }).join('');
    tabsEl.querySelectorAll('[data-shop-sec]').forEach(btn => {
      btn.addEventListener('click', () => {
        const nextSec = btn.getAttribute('data-shop-sec') || 'buy';
        if (nextSec === activeSection) return;
        activeSection = nextSec;
        if (typeof AudioSys !== 'undefined') AudioSys.click();
        renderSectionTabs();
        renderContent();
        hideNotice();
      });
    });
  }

  function renderItemCard(item) {
    const meta = KIND_META[item.kind] || KIND_META.boost;
    const price = getItemPrice(item);
    const canAfford = data.bottles >= price;

    let statusHtml = '';
    let actionsHtml = '';
    let cardClass = 'shop-card';

    if (item.kind === 'boost') {
      const count = data.counts[item.id] || 0;
      const armed = count > 0 && !!data.armedBoosts[item.id];
      if (count > 0) cardClass += ' owned';
      if (armed) cardClass += ' equipped';
      statusHtml = `
        <span class="shop-stock-pill ${count > 0 ? 'has-stock' : ''}">持有 ×${count}</span>
        ${count > 0 ? `<span class="shop-arm-badge ${armed ? 'on' : ''}">${armed ? '出战 ✓' : '未带'}</span>` : ''}
      `;
      if (count > 0) {
        actionsHtml = `
          <div class="shop-btn-row">
            <button type="button" class="shop-buy-btn is-equip ${armed ? 'active' : ''}" data-shop-arm="${item.id}">
              ${armed ? '出战 ✓' : '未带'}
            </button>
            <button type="button" class="shop-buy-btn shop-buy-more ${canAfford ? '' : 'lacking'}" data-shop-buy="${item.id}" title="再买 1 个">
              <span>+1</span><strong class="shop-price">🍼${price}</strong>
            </button>
          </div>`;
      } else {
        actionsHtml = `<button type="button" class="shop-buy-btn ${canAfford ? '' : 'lacking'}" data-shop-buy="${item.id}">
          <span>购买</span><strong class="shop-price">🍼${price}</strong>
        </button>`;
      }
    } else if (item.kind === 'upgrade') {
      const lv = data.levels[item.id] || 0;
      const max = item.maxLevel || 5;
      const pct = Math.round((lv / max) * 100);
      if (lv > 0) cardClass += ' owned';
      if (lv >= max) cardClass += ' maxed';
      const curDesc = item.formatLevel ? item.formatLevel(lv) : `Lv.${lv}`;
      const nextDesc = (lv < max && item.formatLevel) ? item.formatLevel(lv + 1) : '';
      const statLine = nextDesc ? `${curDesc} → ${nextDesc}` : `${curDesc} · MAX`;
      statusHtml = `
        <div class="shop-upg-meta">
          <div class="shop-lv-row">
            <div class="shop-lv-track"><span style="width:${pct}%"></span></div>
            <span class="shop-lv-num">Lv.${lv}/${max}</span>
          </div>
          <div class="shop-lv-compare">
            <span class="nxt">${statLine}</span>
          </div>
        </div>`;
      if (lv >= max) {
        actionsHtml = `<button type="button" class="shop-buy-btn is-maxed" disabled>已满级</button>`;
      } else {
        actionsHtml = `<button type="button" class="shop-buy-btn ${canAfford ? '' : 'lacking'}" data-shop-buy="${item.id}">
          <span>升级</span><strong class="shop-price">🍼${price}</strong>
        </button>`;
      }
    } else if (item.kind === 'skin') {
      const skinKey = item.id.replace('skin_', '');
      const unlocked = !!data.unlockedSkins[item.id];
      const equipped = !!data.equippedSkins[item.id];
      const previewing = !!(previewSkins && previewSkins[skinKey]);
      if (unlocked) cardClass += ' owned';
      if (equipped) cardClass += ' equipped';
      statusHtml = `<span class="shop-stock-pill ${unlocked || previewing ? 'has-stock' : ''}">${
        equipped ? '已穿戴' : previewing ? '试穿中' : unlocked ? '已拥有' : '未解锁'
      }</span>`;
      if (unlocked) {
        actionsHtml = `<button type="button" class="shop-buy-btn is-equip ${equipped ? 'active' : ''}" data-shop-buy="${item.id}">
          ${equipped ? '卸下' : '穿戴'}
        </button>`;
      } else {
        actionsHtml = `<div class="shop-btn-row">
          <button type="button" class="shop-try-btn ${previewing ? 'active' : ''}" data-shop-preview="${item.id}" title="3D 试穿">
            ${previewing ? '试穿中' : '试穿'}
          </button>
          <button type="button" class="shop-buy-btn ${canAfford ? '' : 'lacking'}" data-shop-buy="${item.id}">
            <span>购买</span><strong class="shop-price">🍼 ${price}</strong>
          </button>
        </div>`;
      }
    }

    return `<div class="${cardClass}" data-kind="${item.kind}">
      <div class="shop-card-top">
        <div class="shop-card-icon">${item.icon}</div>
        <div class="shop-card-body">
          <div class="shop-card-head">
            <h3>${item.name}</h3>
            <span class="shop-kind-pill" data-kind="${item.kind}">${meta.tag}</span>
          </div>
          <p class="shop-card-effect">${item.effectText}</p>
        </div>
      </div>
      <div class="shop-card-foot">
        <div class="shop-card-status">${statusHtml}</div>
        ${actionsHtml}
      </div>
    </div>`;
  }

  function renderContent() {
    if (typeof document === 'undefined') return;
    const container = document.getElementById('shop-grid');
    if (!container) return;

    if (activeSection === 'buy') {
      container.className = 'shop-sections-wrap';
      container.innerHTML = BUY_GROUPS.map(group => {
        const list = ITEMS.filter(i => i.section === 'buy' && i.kind === group.kind);
        return `<section class="shop-sub-block">
          <div class="shop-sub-head">
            <h3>${group.title}</h3>
          </div>
          <div class="shop-grid">
            ${list.map(renderItemCard).join('')}
          </div>
        </section>`;
      }).join('');
    } else {
      const list = ITEMS.filter(i => i.section === 'upgrade');
      container.className = 'shop-sections-wrap';
      container.innerHTML = `<section class="shop-sub-block">
        <div class="shop-sub-head">
          <h3>⚡ 属性强化</h3>
        </div>
        <div class="shop-grid">
          ${list.map(renderItemCard).join('')}
        </div>
      </section>`;
    }

    container.querySelectorAll('[data-shop-buy]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-shop-buy');
        if (id) buyOrAct(id);
      });
    });

    container.querySelectorAll('[data-shop-arm]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-shop-arm');
        if (id) toggleBoostArm(id);
      });
    });

    container.querySelectorAll('[data-shop-preview]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-shop-preview');
        if (id) toggleSkinPreview(id);
      });
    });
  }

  function disarmReset() {
    resetArmed = false;
    if (resetConfirmTimer) {
      clearTimeout(resetConfirmTimer);
      resetConfirmTimer = null;
    }
    if (typeof document !== 'undefined') {
      const btn = document.getElementById('btn-shop-reset');
      if (btn) {
        btn.textContent = '重置数据';
        btn.classList.remove('armed');
      }
    }
  }

  function resetAll() {
    data = defaultData(0);
    currentRunEarned = 0;
    previewSkins = null;
    previewLabel = '';
    syncPreviewBanner();
    saveData();
    disarmReset();
    syncEntryBadges();
    notifyChange();
    if (modalOpen) {
      renderHeaderStats();
      renderSectionTabs();
      renderContent();
      setNotice('已重置', 'info');
    }
  }

  function openModal(triggerEl = null) {
    if (typeof document === 'undefined') return;
    const modal = document.getElementById('shop-modal');
    if (!modal) return;
    returnFocusEl = triggerEl || document.activeElement;
    modalOpen = true;
    modal.classList.remove('mobile-preview');
    syncPreviewBanner();
    disarmReset();
    renderHeaderStats();
    renderSectionTabs();
    renderContent();
    hideNotice();
    modal.classList.remove('hidden');
    notifyModal(true);
    if (typeof AudioSys !== 'undefined') AudioSys.click();
    const closeBtn = document.getElementById('btn-shop-close');
    if (closeBtn) closeBtn.focus({ preventScroll: true });
  }

  function closeModal() {
    if (typeof document === 'undefined') return;
    disarmReset();
    hideNotice();
    const modal = document.getElementById('shop-modal');
    if (modal) {
      modal.classList.remove('mobile-preview');
      modal.classList.add('hidden');
    }
    modalOpen = false;
    if (previewSkins) {
      previewSkins = null;
      previewLabel = '';
      syncPreviewBanner();
      notifyChange();
    }
    notifyModal(false);
    if (returnFocusEl && typeof returnFocusEl.focus === 'function') {
      try { returnFocusEl.focus({ preventScroll: true }); } catch (e) {}
    }
    returnFocusEl = null;
  }

  function isModalOpen() {
    return modalOpen;
  }

  function handleEscape() {
    if (isModalOpen()) {
      const modal = document.getElementById('shop-modal');
      if (modal && modal.classList.contains('mobile-preview')) {
        modal.classList.remove('mobile-preview');
        return true;
      }
      closeModal();
      return true;
    }
    return false;
  }

  function getState() {
    return {
      bottles: data.bottles,
      totalEarned: data.totalEarned,
      totalSpent: data.totalSpent,
      lastRunBottles: data.lastRunBottles,
      counts: Object.assign({}, data.counts),
      armedBoosts: Object.assign({}, data.armedBoosts),
      levels: Object.assign({}, data.levels),
      unlockedSkins: Object.assign({}, data.unlockedSkins),
      equippedSkins: Object.assign({}, data.equippedSkins),
      modifiers: getModifiers(),
      skins: getEquippedSkins(),
      armed: getArmedBoosts(),
    };
  }

  function bindUI() {
    if (typeof document === 'undefined') return;
    const openBtn = document.getElementById('btn-shop-menu');
    if (openBtn) openBtn.addEventListener('click', () => openModal(openBtn));

    const closeBtn = document.getElementById('btn-shop-close');
    if (closeBtn) closeBtn.addEventListener('click', closeModal);

    const modal = document.getElementById('shop-modal');
    if (modal) {
      modal.addEventListener('click', e => {
        if (e.target === modal) closeModal();
      });
    }

    const resetBtn = document.getElementById('btn-shop-reset');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        if (!resetArmed) {
          resetArmed = true;
          resetBtn.textContent = '再次点击确认重置';
          resetBtn.classList.add('armed');
          setNotice('再次点击确认重置', 'warn');
          if (typeof AudioSys !== 'undefined') AudioSys.click();
          resetConfirmTimer = setTimeout(disarmReset, 3500);
          return;
        }
        resetAll();
        if (typeof AudioSys !== 'undefined') AudioSys.click();
      });
    }

    const stagePane = document.getElementById('shop-stage-pane');
    if (stagePane) {
      let dragging = false, lastX = 0, lastY = 0;
      stagePane.addEventListener('pointerdown', e => {
        if (e.target instanceof HTMLButtonElement) return;
        dragging = true;
        lastX = e.clientX;
        lastY = e.clientY;
        stagePane.classList.add('dragging');
        if (stagePane.setPointerCapture) {
          try { stagePane.setPointerCapture(e.pointerId); } catch (err) {}
        }
      });
      stagePane.addEventListener('pointermove', e => {
        if (!dragging) return;
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        lastX = e.clientX;
        lastY = e.clientY;
        if (fitController && typeof fitController.drag === 'function') {
          fitController.drag(dx, dy);
        }
      });
      const endDrag = () => {
        dragging = false;
        stagePane.classList.remove('dragging');
      };
      stagePane.addEventListener('pointerup', endDrag);
      stagePane.addEventListener('pointercancel', endDrag);

      stagePane.querySelectorAll('[data-fit-view]').forEach(btn => {
        btn.addEventListener('click', () => {
          const v = btn.getAttribute('data-fit-view');
          if (typeof AudioSys !== 'undefined') AudioSys.click();
          if (fitController && typeof fitController.view === 'function') fitController.view(v);
        });
      });
    }

    const clearPreviewBtn = document.getElementById('btn-shop-preview-clear');
    if (clearPreviewBtn) {
      clearPreviewBtn.addEventListener('click', () => {
        if (typeof AudioSys !== 'undefined') AudioSys.click();
        clearPreview();
        setNotice('已还原穿搭', 'info');
      });
    }

    const mobileStageToggle = document.getElementById('btn-shop-stage-toggle');
    const mobileStageBack = document.getElementById('btn-shop-stage-back');
    if (mobileStageToggle && modal) {
      mobileStageToggle.addEventListener('click', () => {
        if (typeof AudioSys !== 'undefined') AudioSys.click();
        modal.classList.add('mobile-preview');
      });
    }
    if (mobileStageBack && modal) {
      mobileStageBack.addEventListener('click', () => {
        if (typeof AudioSys !== 'undefined') AudioSys.click();
        modal.classList.remove('mobile-preview');
      });
    }

    syncEntryBadges();
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', bindUI, { once: true });
    } else {
      bindUI();
    }
    document.addEventListener('visibilitychange', () => { if (document.hidden) flushSave(); });
    window.addEventListener('pagehide', flushSave);
    // 多开标签页外部写入同步：本页无未落盘改动时立即重载内存，避免旧内存快照随后整键覆盖另一标签页的新购买/导入
    window.addEventListener('storage', e => {
      if (!e || e.key !== STORAGE_KEY || saveSuppress || saveDirty || saveTimer) return;
      data = loadData();
      currentRunEarned = 0;
      renderHeaderStats();
      syncEntryBadges();
      if (modalOpen) renderContent();
    });
  }

  return {
    ITEMS,
    SECTIONS,
    onChange,
    onModalChange,
    onSkinFocus,
    setFitController,
    startRun,
    consumeRunLoadout,
    addBottles,
    finishRun,
    buyOrAct,
    toggleBoostArm,
    getModifiers,
    getEquippedSkins,
    getEffectiveSkins,
    getArmedBoosts,
    openModal,
    closeModal,
    isModalOpen,
    handleEscape,
    resetAll,
    syncEntryBadges,
    getBottles: () => data.bottles,
    getState,
    flushSave,
    prepareForExternalReplace,
    setSaveSuppressed,
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ShopSys;
}
