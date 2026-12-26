/* 奶娃快跑 · 多端实时更新客户端（Web / Electron / Capacitor Android） */
(() => {
  'use strict';

  const OWNER = 'Chhhhhhhhhhhhhhh';
  const REPO = 'naiwa-run';
  const WIN_NAME = 'NaiwaRun-Setup.exe';
  const APK_NAME = 'NaiwaRun.apk';
  const SITE_URL = 'https://waitaoxiao985.github.io/naiwa-run-official/';
  const CACHE_KEY = 'naiwa-last-manifest';
  const DAY_MS = 86400000;

  function parseParts(v) {
    const s = String(v || '').trim().replace(/^v/, '').split('-')[0];
    const arr = s.split('.').map(x => {
      const n = Number.parseInt(x, 10);
      return Number.isFinite(n) && n >= 0 ? n : 0;
    });
    return [arr[0] || 0, arr[1] || 0, arr[2] || 0];
  }

  function compareSemver(a, b) {
    const pa = parseParts(a), pb = parseParts(b);
    for (let i = 0; i < 3; i++) {
      if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
    }
    return 0;
  }

  function versionCodeFromSemver(v) {
    const [a, b, c] = parseParts(v);
    return a * 1000000 + b * 1000 + c;
  }

  function isSha256(s) { return typeof s === 'string' && /^[0-9a-f]{64}$/.test(s); }

  function validateManifest(obj) {
    try {
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
      if (obj.schema !== 1 || typeof obj.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(obj.version)) return false;
      if (obj.tag !== `v${obj.version}`) return false;
      if (obj.versionCode !== versionCodeFromSemver(obj.version)) return false;
      const base = `https://github.com/${OWNER}/${REPO}/releases/download/${obj.tag}`;
      const w = obj.windows, a = obj.android;
      if (!w || typeof w !== 'object' || !a || typeof a !== 'object') return false;
      if (w.fileName !== WIN_NAME || a.fileName !== APK_NAME) return false;
      if (w.url !== `${base}/${WIN_NAME}` || a.url !== `${base}/${APK_NAME}`) return false;
      if (!isSha256(w.sha256) || !isSha256(a.sha256)) return false;
      if (!Number.isSafeInteger(w.size) || w.size <= 1000000) return false;
      if (!Number.isSafeInteger(a.size) || a.size <= 1000000) return false;
      return true;
    } catch (e) { return false; }
  }

  function selectBestManifest({ candidates = [], cacheRaw = null, nowMs = Date.now() } = {}) {
    const live = (Array.isArray(candidates) ? candidates : []).filter(validateManifest);
    let bestLive = null;
    for (const m of live) if (!bestLive || compareSemver(m.version, bestLive.version) > 0) bestLive = m;

    let cached = null;
    try {
      if (cacheRaw) {
        const parsed = JSON.parse(cacheRaw);
        if (parsed && typeof parsed === 'object' && Number.isFinite(parsed.fetchedAt) && validateManifest(parsed.manifest)) {
          const diff = nowMs - parsed.fetchedAt;
          if (diff >= -5 * 60 * 1000) cached = { manifest: parsed.manifest, fetchedAt: parsed.fetchedAt, ageMs: Math.max(0, diff) };
        }
      }
    } catch (e) { cached = null; }

    if (bestLive) {
      if (cached && cached.ageMs < DAY_MS && compareSemver(cached.manifest.version, bestLive.version) > 0) {
        return { manifest: cached.manifest, stale: false, source: 'cache' };
      }
      return { manifest: bestLive, stale: false, source: 'live' };
    }
    if (cached && cached.ageMs < 7 * DAY_MS) {
      return { manifest: cached.manifest, stale: true, source: 'cache' };
    }
    return null;
  }

  function buildManifestUrls(nowMs = Date.now()) {
    const bucket = Math.floor(nowMs / 60000);
    return [
      `https://raw.githubusercontent.com/${OWNER}/${REPO}/release-meta/update.json?_=${bucket}`,
      `https://waitaoxiao985.github.io/naiwa-run-official/data/update.json?_=${bucket}`,
    ];
  }

  function buildUpdateNavigationUrl(remoteVersion, currentUrl) {
    const raw = String(currentUrl || 'https://chhhhhhhhhhhhhhh.github.io/naiwa-run/');
    const isAbsolute = /^https?:\/\//i.test(raw);
    const u = new URL(raw, 'https://placeholder.local/');
    u.searchParams.delete('_v');
    u.searchParams.set('_v', String(remoteVersion));
    return isAbsolute ? u.href : `${u.pathname}${u.search}${u.hash}`;
  }

  function decideWebUpdate({ localVersion, remoteVersion, gameState, reloadedFor, currentUrl }) {
    if (!remoteVersion || compareSemver(remoteVersion, localVersion) <= 0) return { action: 'none' };
    const url = buildUpdateNavigationUrl(remoteVersion, currentUrl);
    if (gameState !== 'menu') return { action: 'defer', url };
    if (reloadedFor === remoteVersion) return { action: 'prompt', url };
    return { action: 'reload', url };
  }

  /* ---------------- 运行时（仅浏览器环境初始化） ---------------- */
  let initialized = false;
  let runtime = null;

  function safeStorageGet(kind, key) {
    try { return kind === 'session' ? sessionStorage.getItem(key) : localStorage.getItem(key); } catch (e) { return null; }
  }
  function safeStorageSet(kind, key, val) {
    try { if (kind === 'session') sessionStorage.setItem(key, val); else localStorage.setItem(key, val); } catch (e) {}
  }

  function getGameState() {
    try { return window.NaiwaGameBridge?.getState?.() || window.DirectorSys?.getDebugState?.() || 'menu'; } catch (e) { return 'menu'; }
  }

  function createRuntime() {
    const doc = document;
    const el = id => doc.getElementById(id);
    const plat = window.NaiwaPlatform?.kind ? window.NaiwaPlatform.kind() : (window.NaiwaDesktop ? 'desktop' : 'web');
    const appInfo = { versionName: window.NAIWA_VERSION || '1.7.0', versionCode: window.NAIWA_VERSION_CODE || versionCodeFromSemver(window.NAIWA_VERSION || '1.7.0') };

    const state = {
      platform: plat,
      checking: false,
      currentVersion: appInfo.versionName,
      remoteVersion: null,
      lastResult: null,
      desktopState: null,
      androidStage: 'idle',
      progress: 0,
      message: '',
      autoDownload: true,
      lastCheckedAt: 0,
      panelOpen: false,
    };

    let nativeUnlisten = null;
    let androidInfo = { versionName: appInfo.versionName, versionCode: appInfo.versionCode };
    let desktopUnsub = null;
    let autoTimer = null;
    let menuPollTimer = null;

    function initAsyncInfo() {
      if (window.NaiwaPlatform?.getAppInfo) {
        window.NaiwaPlatform.getAppInfo().then(info => {
          if (info) {
            androidInfo = info;
            state.currentVersion = info.versionName || state.currentVersion;
            render();
          }
        }).catch(() => {});
      }
    }

    function setText(node, text) { if (node && node.textContent !== String(text)) node.textContent = String(text); }

    function notesListFromManifest(m) {
      return m && Array.isArray(m.notes) ? m.notes.map(x => String(x)) : [];
    }

    function render() {
      const pillText = el('update-version-label');
      setText(pillText, `v${state.currentVersion}`);
      const pillWrap = el('btn-version-update');
      if (pillWrap) pillWrap.title = `当前版本 v${state.currentVersion}（点击检查更新）`;

      const capsule = el('update-capsule');
      const capsuleText = el('update-capsule-text');
      const primary = el('btn-update-primary');
      const secondary = el('btn-update-secondary');
      const cancelBtn = el('btn-update-cancel');
      const progressWrap = el('update-progress-wrap');
      const progressBar = el('update-progress-bar');
      const progressText = el('update-progress-text');
      const statusText = el('update-status-text');
      const notesUl = el('update-notes-list');
      const modal = el('update-modal');
      const autoRow = el('update-auto-row');
      const chkAuto = el('chk-auto-update');
      if (autoRow) autoRow.classList.toggle('hidden', plat !== 'desktop');
      if (chkAuto) chkAuto.checked = !!state.autoDownload;

      let showCapsule = false;
      let capsuleLabel = '';
      if (state.panelOpen) showCapsule = false;
      else if (plat === 'desktop') {
        const ds = state.desktopState?.state;
        if (ds === 'downloaded') { showCapsule = true; capsuleLabel = `✨ v${state.desktopState.latestVersion || state.remoteVersion} 已下载 · 重启安装`; }
        else if (ds === 'downloading') { showCapsule = true; capsuleLabel = `⬇ 下载更新 ${state.progress || 0}%`; }
        else if (ds === 'available') { showCapsule = true; capsuleLabel = `✨ 发现新版本 v${state.desktopState?.latestVersion || ''}`; }
      } else if (state.remoteVersion) {
        if (state.platform === 'web') {
          const decision = decideWebUpdate({
            localVersion: state.currentVersion,
            remoteVersion: state.remoteVersion,
            gameState: getGameState(),
            reloadedFor: safeStorageGet('session', 'naiwa-reloaded-for'),
            currentUrl: location.href,
          });
          if (decision.action === 'defer') { showCapsule = true; capsuleLabel = `✨ v${state.remoteVersion} 已就绪 · 本局后更新`; }
          else if (decision.action === 'prompt') { showCapsule = true; capsuleLabel = `✨ v${state.remoteVersion} 已就绪 · 点此更新`; }
        } else if (plat === 'android') {
          showCapsule = true;
          capsuleLabel = state.androidStage === 'downloading' ? `⬇ 下载更新 ${state.progress}%` : `✨ 新版本 v${state.remoteVersion} 可用`;
        }
      }

      if (capsule) {
        capsule.classList.toggle('hidden', !showCapsule);
        capsule.classList.toggle('in-play', getGameState() === 'play');
      }
      setText(capsuleText, capsuleLabel);

      // Modal contents
      if (modal) modal.classList.toggle('hidden', !state.panelOpen);
      if (notesUl) {
        const notes = state.desktopState?.notes
          ? (Array.isArray(state.desktopState.notes) ? state.desktopState.notes.map(x => typeof x === 'string' ? x : x?.note).filter(Boolean) : String(state.desktopState.notes).split(/\n+/))
          : notesListFromManifest(state.lastResult?.manifest);
        if (notesUl.dataset.notesKey !== JSON.stringify(notes)) {
          notesUl.dataset.notesKey = JSON.stringify(notes);
          notesUl.replaceChildren();
          for (const n of notes.slice(0, 8)) {
            const li = doc.createElement('li');
            li.textContent = String(n || '').trim();
            if (li.textContent) notesUl.appendChild(li);
          }
        }
        notesUl.classList.toggle('hidden', notesUl.children.length === 0);
      }

      let status = state.message || '';
      let pBtn = '', pDisabled = false, showPrimary = true, showSecondary = false, showProgress = false, secText = '前往官网下载';

      if (plat === 'desktop') {
        const ds = state.desktopState?.state || (state.checking ? 'checking' : 'idle');
        if (state.checking && ds === 'idle') { status = '正在检查更新…'; showPrimary = false; }
        if (ds === 'idle') { status = status || '点击“检查更新”获取最新版本'; pBtn = '检查更新'; }
        else if (ds === 'checking') { status = '正在连接 GitHub 检查新版本…'; showPrimary = false; }
        else if (ds === 'available') {
          status = `发现新版本 v${state.desktopState?.latestVersion || ''}${state.autoDownload ? '，正在后台自动下载…' : ''}`;
          pBtn = state.autoDownload ? '后台下载中' : '立即下载更新';
          pDisabled = !!state.autoDownload;
          showSecondary = true;
        } else if (ds === 'downloading') {
          status = `正在后台下载安装包（${state.progress}%）…下载完成后可一键重启安装`;
          showPrimary = false; showProgress = true; showSecondary = true;
        } else if (ds === 'downloaded') {
          status = `新版本 v${state.desktopState?.latestVersion || ''} 已下载并通过校验，重启即可自动安装！`;
          pBtn = '立即重启并更新'; showSecondary = true;
        } else if (ds === 'not-available') {
          status = state.message || `当前已是最新版本（v${state.currentVersion}）`;
          pBtn = '重新检查'; showSecondary = true; secText = '访问官网';
        } else if (ds === 'error') {
          status = state.message || state.desktopState?.message || '暂时无法连接更新服务器，游戏可继续离线游玩';
          pBtn = '重试检查'; showSecondary = true;
        }
      } else if (plat === 'android') {
        const st = state.androidStage;
        if (state.checking) { status = '正在检查新版本…'; showPrimary = false; }
        else if (st === 'downloading') {
          status = `正在下载更新包（${state.progress}%）…请保持网络连接`;
          showPrimary = false; showProgress = true;
          if (cancelBtn) cancelBtn.classList.remove('hidden');
        } else if (st === 'verifying') {
          status = '正在校验安装包 SHA-256 与签名证书…';
          showPrimary = false;
        } else if (st === 'need-permission') {
          status = state.message || '请在系统设置中允许“奶娃快跑”安装未知应用，完成后返回将自动继续安装';
          pBtn = '我已授权，继续安装'; showSecondary = true;
        } else if (st === 'install-intent-sent') {
          status = state.message || '已调起系统安装器，请在弹窗中确认安装。若未弹出，可点击下方重试。';
          pBtn = '再次调起安装器'; showSecondary = true;
        } else if (state.remoteVersion && state.lastResult?.manifest) {
          status = `发现新版本 v${state.remoteVersion}（当前 v${state.currentVersion}）`;
          pBtn = '立即下载并安装'; showSecondary = true;
        } else {
          status = status || `当前已是最新版本（v${state.currentVersion}）`;
          pBtn = '重新检查更新'; showSecondary = true; secText = '访问官网';
        }
      } else {
        // Web
        if (state.checking) { status = '正在检查最新版本…'; showPrimary = false; }
        else if (state.remoteVersion) {
          status = `线上最新版本为 v${state.remoteVersion}（当前 v${state.currentVersion}），游戏会在主页安全时机自动更新`;
          pBtn = '立即刷新到最新版'; showSecondary = true; secText = '前往官网';
        } else {
          status = status || `当前已是最新版本（v${state.currentVersion}）`;
          pBtn = '重新检查'; showSecondary = true; secText = '前往官网';
        }
      }

      if (cancelBtn && !(plat === 'android' && state.androidStage === 'downloading')) cancelBtn.classList.add('hidden');
      setText(statusText, status);
      if (progressWrap) progressWrap.classList.toggle('hidden', !showProgress);
      if (progressBar) progressBar.style.width = `${Math.max(0, Math.min(100, Number(state.progress) || 0))}%`;
      if (progressText && state.androidStage === 'downloading' && state.androidReceived != null && state.androidTotal > 0) {
        setText(progressText, `${(state.androidReceived / 1048576).toFixed(1)} MB / ${(state.androidTotal / 1048576).toFixed(1)} MB`);
      } else setText(progressText, `${state.progress || 0}%`);

      if (primary) {
        primary.classList.toggle('hidden', !showPrimary);
        primary.disabled = pDisabled || state.checking;
        setText(primary, pBtn);
      }
      if (secondary) {
        secondary.classList.toggle('hidden', !showSecondary);
        setText(secondary, secText);
      }

      const versionRow = el('update-version-row');
      if (versionRow) {
        const rv = state.desktopState?.latestVersion || state.remoteVersion;
        setText(versionRow, rv ? `当前版本 v${state.currentVersion}  →  最新版本 v${rv}` : `当前版本 v${state.currentVersion}`);
      }
    }

    async function fetchManifestConcurrent() {
      const urls = buildManifestUrls(Date.now());
      const controllers = urls.map(() => new AbortController());
      const timers = controllers.map(c => setTimeout(() => { try { c.abort(); } catch (e) {} }, 6000));
      try {
        const settled = await Promise.allSettled(urls.map((u, i) =>
          fetch(u, { cache: 'no-cache', signal: controllers[i].signal }).then(r => {
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            return r.json();
          }).then(j => { validateManifest(j); return j; })
        ));
        const candidates = [];
        for (const s of settled) if (s.status === 'fulfilled' && validateManifest(s.value)) candidates.push(s.value);
        const picked = selectBestManifest({
          candidates,
          cacheRaw: safeStorageGet('local', CACHE_KEY),
          nowMs: Date.now(),
        });
        if (picked && picked.source === 'live') {
          safeStorageSet('local', CACHE_KEY, JSON.stringify({ manifest: picked.manifest, fetchedAt: Date.now() }));
        }
        state.lastResult = picked;
        return picked?.manifest || null;
      } finally {
        timers.forEach(t => clearTimeout(t));
      }
    }

    function applyDesktopSnapshot(snap) {
      if (!snap) return;
      state.desktopState = snap;
      state.checking = snap.state === 'checking';
      state.autoDownload = snap.autoDownload !== false;
      if (snap.percent != null) state.progress = Math.round(Number(snap.percent) || 0);
      if (snap.latestVersion) state.remoteVersion = snap.latestVersion;
      if (snap.state === 'error') state.message = snap.message || '';
      else if (state.desktopState?.message && snap.state !== 'error') state.message = snap.state === 'not-available' ? snap.message || '' : '';
      state.lastCheckedAt = Date.now();
      render();
    }

    function onAndroidEvent(ev) {
      if (!ev || typeof ev.state !== 'string') return;
      state.androidStage = ev.state === 'error' ? 'error' : ev.state;
      if (ev.state === 'downloading') {
        state.progress = Number(ev.percent) || 0;
        state.androidReceived = Number(ev.received) || 0;
        state.androidTotal = Number(ev.total) || 0;
      } else if (ev.state === 'verifying') {
        state.progress = 100;
      } else if (ev.state === 'error') {
        state.message = ev.message || '下载或校验失败，请重试';
      } else if (ev.state === 'cancelled') {
        state.message = '已取消本次下载';
        state.progress = 0;
      } else if (ev.state === 'need-permission' || ev.state === 'install-intent-sent') {
        state.message = ev.message || '';
      }
      render();
    }

    async function checkNow({ manual = true } = {}) {
      state.message = '';
      if (state.checking && !manual) return null;
      state.checking = true;
      state.lastCheckedAt = Date.now();
      render();
      try {
        if (plat === 'desktop' && window.NaiwaDesktop) {
          const snap = await window.NaiwaDesktop.checkForUpdates();
          state.checking = false;
          applyDesktopSnapshot(snap);
          // Also fetch notes in background for nicer modal display (non-blocking)
          fetchManifestConcurrent().then(() => render()).catch(() => {});
          if (manual) openPanel();
          return snap;
        }

        if (plat === 'android') {
          const native = window.Capacitor?.Plugins?.NaiwaNative;
          if (native?.getAppInfo) {
            try { androidInfo = await native.getAppInfo(); } catch (e) {}
          }
          const manifest = await fetchManifestConcurrent();
          state.checking = false;
          if (manifest && Number(manifest.versionCode) > Number(androidInfo.versionCode || 0)) {
            state.remoteVersion = manifest.version;
            if (state.androidStage !== 'downloading' && state.androidStage !== 'verifying') state.androidStage = 'ready';
            state.message = '';
            if (manual) openPanel();
          } else if (manifest) {
            state.remoteVersion = null;
            state.androidStage = 'idle';
            state.message = `当前已是最新版本（v${androidInfo.versionName || state.currentVersion}）`;
            if (manual) openPanel();
          } else {
            state.message = manual ? '网络不佳或更新源暂时不可达，可稍后再试或前往官网下载' : '';
            state.androidStage = manual ? 'idle' : state.androidStage;
            if (manual) openPanel();
          }
          render();
          return manifest;
        }

        // Web
        const manifest = await fetchManifestConcurrent();
        state.checking = false;
        if (manifest) {
          state.remoteVersion = manifest.web?.version || manifest.version;
          applyWebDecision();
        } else if (manual) {
          state.message = '暂时无法连接更新服务器，请稍后再试';
        }
        if (manual) openPanel();
        else render();
        return manifest;
      } catch (err) {
        state.checking = false;
        state.message = manual ? `检查更新失败：${err?.message || '网络异常'}` : '';
        if (manual) openPanel(); else render();
        return null;
      }
    }

    function applyWebDecision() {
      if (!state.remoteVersion) return;
      const reloadedFor = safeStorageGet('session', 'naiwa-reloaded-for');
      const decision = decideWebUpdate({
        localVersion: state.currentVersion,
        remoteVersion: state.remoteVersion,
        gameState: getGameState(),
        reloadedFor,
        currentUrl: location.href,
      });
      if (decision.action === 'reload') {
        safeStorageSet('session', 'naiwa-reloaded-for', state.remoteVersion);
        if (!runtime?.suppressNavigation) {
          location.assign(decision.url);
          return;
        }
      }
      render();
    }

    function openPanel() { state.panelOpen = true; render(); const btn = el('btn-update-primary'); if (btn) { try { btn.focus({ preventScroll: true }); } catch (e) {} } }
    function closePanel() { state.panelOpen = false; render(); }

    async function onPrimary() {
      if (state.checking) return;
      if (plat === 'desktop' && window.NaiwaDesktop) {
        const ds = state.desktopState?.state;
        if (ds === 'downloaded') { await window.NaiwaDesktop.quitAndInstall(); return; }
        if (ds === 'available') { await window.NaiwaDesktop.downloadUpdate(); return; }
        await checkNow({ manual: true });
        return;
      }
      if (plat === 'android') {
        const native = window.Capacitor?.Plugins?.NaiwaNative;
        if (!native) return;
        if (state.androidStage === 'need-permission' || state.androidStage === 'install-intent-sent') {
          try { await native.retryInstall(); } catch (e) { state.message = e?.message || '调起安装失败'; render(); }
          return;
        }
        const manifest = state.lastResult?.manifest;
        if (state.androidStage === 'ready' && manifest && native.downloadAndInstall) {
          state.androidStage = 'downloading'; state.progress = 0; state.message = '';
          render();
          try {
            await native.downloadAndInstall({
              url: manifest.android.url,
              sha256: manifest.android.sha256,
              size: manifest.android.size,
              versionCode: manifest.android.versionCode,
            });
          } catch (e) {
            state.androidStage = 'ready';
            state.message = e?.message || String(e || '启动下载失败');
            render();
          }
          return;
        }
        await checkNow({ manual: true });
        return;
      }
      // Web primary
      if (state.remoteVersion) {
        const url = buildUpdateNavigationUrl(state.remoteVersion, location.href);
        if (!runtime?.suppressNavigation) location.assign(url);
      } else await checkNow({ manual: true });
    }

    function onSecondary() {
      if (plat === 'web') {
        const m = state.lastResult?.manifest;
        const url = m?.releaseUrl || 'https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases';
        try { window.open(url, '_blank', 'noopener'); } catch (e) {}
        return;
      }
      window.NaiwaPlatform?.openExternal?.(SITE_URL);
    }

    function bindEvents() {
      el('btn-version-update')?.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); openPanel(); checkNow({ manual: true }); });
      el('btn-settings-update')?.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); openPanel(); checkNow({ manual: true }); });
      el('btn-update-check')?.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); checkNow({ manual: true }); });
      el('update-capsule')?.addEventListener('click', () => {
        if (plat === 'desktop' && state.desktopState?.state === 'downloaded') { onPrimary(); return; }
        if (plat === 'web' && state.remoteVersion) { onPrimary(); return; }
        openPanel();
      });
      el('update-modal-close')?.addEventListener('click', closePanel);
      el('update-modal')?.addEventListener('click', e => { if (e.target === el('update-modal')) closePanel(); });
      el('btn-update-primary')?.addEventListener('click', onPrimary);
      el('btn-update-secondary')?.addEventListener('click', onSecondary);
      el('btn-update-cancel')?.addEventListener('click', async () => {
        if (plat === 'android') {
          try { await window.Capacitor?.Plugins?.NaiwaNative?.cancelDownload(); } catch (e) {}
        }
      });
      el('chk-auto-update')?.addEventListener('change', e => {
        if (window.NaiwaDesktop?.setAutoDownload) window.NaiwaDesktop.setAutoDownload(!!e.target.checked).then(applyDesktopSnapshot).catch(() => {});
      });
      doc.addEventListener('keydown', e => {
        if (state.panelOpen && e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          closePanel();
        }
      }, true);

      if (plat === 'desktop' && window.NaiwaDesktop) {
        if (window.NaiwaDesktop.onUpdateEvent) desktopUnsub = window.NaiwaDesktop.onUpdateEvent(applyDesktopSnapshot);
        window.NaiwaDesktop.getUpdateState?.().then(applyDesktopSnapshot).catch(() => {});
        window.NaiwaDesktop.getInfo?.().then(info => { if (info?.version) { state.currentVersion = info.version; render(); } }).catch(() => {});
      } else if (plat === 'android') {
        const native = window.Capacitor?.Plugins?.NaiwaNative;
        if (native?.addListener) {
          try { nativeUnlisten = native.addListener('updateState', onAndroidEvent); } catch (e) {}
        }
      }

      // Auto-check timers & lifecycle
      const initialDelay = plat === 'web' ? 10000 : 8000;
      setTimeout(() => {
        if (plat !== 'desktop') checkNow({ manual: false });
      }, initialDelay);
      autoTimer = setInterval(() => {
        if (!doc.hidden && plat !== 'desktop' && !state.panelOpen) checkNow({ manual: false });
      }, 20 * 60 * 1000);
      doc.addEventListener('visibilitychange', () => {
        if (!doc.hidden && plat !== 'desktop' && Date.now() - state.lastCheckedAt > 10 * 60 * 1000 && !state.panelOpen) {
          checkNow({ manual: false });
        }
      });
      menuPollTimer = setInterval(() => {
        if (plat === 'web' && state.remoteVersion && getGameState() === 'menu') {
          const decision = decideWebUpdate({
            localVersion: state.currentVersion,
            remoteVersion: state.remoteVersion,
            gameState: 'menu',
            reloadedFor: safeStorageGet('session', 'naiwa-reloaded-for'),
            currentUrl: location.href,
          });
          if (decision.action === 'reload' || decision.action === 'prompt') applyWebDecision();
        }
      }, 2500);
      void nativeUnlisten; void desktopUnsub; void autoTimer; void menuPollTimer;
    }

    function init() {
      initAsyncInfo();
      bindEvents();
      render();
      return state;
    }

    return {
      init, checkNow, openPanel, closePanel,
      getState: () => ({ ...state }),
      _setTestState(patch) { Object.assign(state, patch || {}); render(); },
      _applyDesktopSnapshot: applyDesktopSnapshot,
    };
  }

  const api = {
    compareSemver,
    versionCodeFromSemver,
    validateManifest,
    selectBestManifest,
    buildManifestUrls,
    buildUpdateNavigationUrl,
    decideWebUpdate,
    init() {
      if (typeof window === 'undefined' || typeof document === 'undefined') return null;
      if (!initialized) {
        runtime = createRuntime();
        window.UpdateClient = Object.assign(api, runtime);
        runtime.init();
        initialized = true;
      }
      return runtime.getState();
    },
    checkNow(opts) { if (!runtime) api.init(); return runtime.checkNow(opts); },
    openPanel() { if (!runtime) api.init(); runtime.openPanel(); },
    closePanel() { if (runtime) runtime.closePanel(); },
    getState() { if (!runtime && typeof window !== 'undefined') api.init(); return runtime ? runtime.getState() : null; },
  };

  if (typeof window !== 'undefined') {
    window.UpdateClient = api;
    if (typeof document !== 'undefined') {
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => api.init(), { once: true });
      else api.init();
    }
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
