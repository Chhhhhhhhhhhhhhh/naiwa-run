(() => {
  const fontLink = document.getElementById('font-zcool');
  const enableFont = () => { if (fontLink) fontLink.media = 'all'; };
  // 站酷字体来自境外 Google Fonts，推迟到空闲阶段加载，避免阻塞首屏与 5 个核心 GLB 的并行下载（字体就绪后 3D 招牌原地重绘）
  if (typeof requestIdleCallback === 'function') requestIdleCallback(enableFont, { timeout: 1600 });
  else setTimeout(enableFont, 1200);

  // 脚本一执行立即并行预取全部 5 个 GLB 的 ArrayBuffer，不等 game.js 顶层执行与首帧长任务结束。
  // game.js 通过 GLTFLoader.parse(buffer) 直接消费，失败项自动退回 GLTFLoader.load 重试。
  const GLB_URLS = [
    'assets/naiwa-runner.glb',
    'assets/doubao-teacher.glb',
    'assets/street-kit.glb',
    'assets/obstacle-kit.glb',
    'assets/thanos-obstacle.glb',
  ];
  const glbFetchMap = Object.create(null);
  const glbFetchMeta = Object.create(null);
  for (const url of GLB_URLS) {
    const t0 = performance.now();
    glbFetchMeta[url] = { startMs: t0, endMs: 0, ok: false };
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const abortTimer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, 15000) : 0;
    // 用 no-cache 走 ETag 条件校验：既保留 304 省流量，又避免坏缓存/旧 404 被 force-cache 永久复用
    glbFetchMap[url] = fetch(url, {
      credentials: 'same-origin',
      cache: 'no-cache',
      signal: ctrl ? ctrl.signal : undefined,
    })
      .then(r => {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.arrayBuffer();
      })
      .then(buf => {
        if (abortTimer) clearTimeout(abortTimer);
        glbFetchMeta[url].endMs = performance.now();
        glbFetchMeta[url].ok = true;
        return buf;
      })
      .catch(err => {
        if (abortTimer) clearTimeout(abortTimer);
        glbFetchMeta[url].endMs = performance.now();
        glbFetchMeta[url].error = String((err && err.message) || err);
        delete glbFetchMap[url]; // 失败项交由 game.js 自动绕过缓存重试
        return null;
      });
  }
  window.__naiwaGlbFetch = glbFetchMap;
  window.__naiwaGlbFetchMeta = glbFetchMeta;

  const button = document.getElementById('btn-start');
  const label = document.getElementById('start-label');
  const loadingStage = document.getElementById('loading-stage');
  const loadingPercent = document.getElementById('loading-percent');
  const loadingFill = document.getElementById('loading-fill');
  const loadingTrack = document.querySelector('.loading-track');
  const loadingPanel = document.querySelector('.loading-panel');
  const bootBackdrop = document.getElementById('boot-backdrop');
  let ready = false, handedOff = false, retrying = false, lastPct = -1;

  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  if (label) label.textContent = '加载中…';

  function startFromKeyboard(event) {
    if (!ready || retrying || handedOff) return;
    if (typeof AchievementSys !== 'undefined' && AchievementSys.isModalOpen()) return;
    if (typeof ShopSys !== 'undefined' && ShopSys.isModalOpen()) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (event.target instanceof HTMLButtonElement || event.target instanceof HTMLInputElement) return;
    event.preventDefault();
  }
  window.addEventListener('keydown', startFromKeyboard);

  function handoff() {
    if (handedOff) return;
    handedOff = true;
    // 只移除 boot.js 的兜底监听；不再把按钮置为可点——真正 bootReady 前按钮始终保持 disabled，消灭假就绪窗口。
    window.removeEventListener('keydown', startFromKeyboard);
    if (!ready && !retrying) {
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
    }
  }

  function ensureCompatButton() {
    let wrap = document.getElementById('compat-action-row');
    if (wrap) return wrap;
    wrap = document.createElement('div');
    wrap.id = 'compat-action-row';
    wrap.className = 'compat-action-row hidden';
    wrap.style.marginTop = '8px';
    wrap.style.textAlign = 'center';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'btn-compat-gl';
    btn.className = 'mini-btn';
    btn.textContent = '🛠️ 兼容模式启动（软渲染）';
    btn.title = '显卡驱动/WebGL 异常时使用软渲染重新启动';
    btn.addEventListener('click', () => {
      try {
        if (window.NaiwaDesktop) {
          window.location.href = '/__naiwa-relaunch-software-gl';
          return;
        }
      } catch (e) {}
      location.reload();
    });
    wrap.appendChild(btn);
    if (loadingPanel && loadingPanel.parentNode) loadingPanel.parentNode.insertBefore(wrap, loadingPanel.nextSibling);
    return wrap;
  }

  function showRetry(message) {
    if (retrying) return;
    retrying = true;
    ready = false;
    handedOff = true;
    window.removeEventListener('keydown', startFromKeyboard);
    button.disabled = false;
    button.removeAttribute('aria-busy');
    if (label) label.textContent = '重试启动';
    if (loadingStage) loadingStage.textContent = message || '游戏启动遇到问题';
    if (loadingPanel) loadingPanel.classList.remove('ready');
    ensureCompatButton().classList.remove('hidden');
    const retry = () => location.reload();
    button.addEventListener('click', retry, { once: true });
    window.addEventListener('keydown', function onRetryKey(e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (e.target instanceof HTMLButtonElement || e.target instanceof HTMLInputElement) return;
      e.preventDefault();
      retry();
    }, { once: true });
  }

  window.NaiwaBootUI = {
    setProgress(pct, text) {
      if (ready || retrying) return;
      const p = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
      if (text && loadingStage && loadingStage.textContent !== text) loadingStage.textContent = text;
      if (p !== lastPct) {
        lastPct = p;
        if (loadingPercent) loadingPercent.textContent = p + '%';
        if (loadingFill) loadingFill.style.width = p + '%';
        if (loadingTrack) loadingTrack.setAttribute('aria-valuenow', String(p));
      }
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      const nextLabel = '加载中 ' + p + '%';
      if (label && label.textContent !== nextLabel) label.textContent = nextLabel;
    },
    setReady({ partial = false } = {}) {
      if (retrying || ready) return;
      ready = true;
      handoff();
      button.disabled = false;
      button.removeAttribute('aria-busy');
      if (label) label.textContent = '开跑';
      if (bootBackdrop) bootBackdrop.classList.add('done');
      if (loadingPanel) loadingPanel.classList.toggle('ready', !partial);
      if (loadingPercent && lastPct !== 100) { lastPct = 100; loadingPercent.textContent = '100%'; if (loadingFill) loadingFill.style.width = '100%'; if (loadingTrack) loadingTrack.setAttribute('aria-valuenow', '100'); }

      try { window.dispatchEvent(new CustomEvent('naiwa-boot-ready', { detail: { version: window.NAIWA_VERSION || '' } })); } catch (e) {}
    },
    setPartial(partial) {
      if (!ready || retrying) return;
      if (loadingPanel) loadingPanel.classList.toggle('ready', !partial);
      if (loadingStage) loadingStage.textContent = partial ? '可以开跑，部分素材使用备用造型' : '赛道准备好了';
    },
    showRetry,
    isReady: () => ready,
  };

  window.addEventListener('naiwa-boot-failed', e => {
    const msg = e && e.detail && e.detail.message;
    showRetry(msg ? ('图形初始化失败：' + msg) : '图形初始化失败，建议重试或使用兼容模式');
  });

  const preloadGame = document.querySelector('link[rel="preload"][href^="game.js"]');
  const game = document.createElement('script');
  game.src = preloadGame?.getAttribute('href') || 'game.js?v=1.8.3';
  game.onload = () => {
    if (!document.documentElement.classList.contains('game-mounted')) {
      showRetry();
      return;
    }
    handoff();
  };
  game.onerror = () => showRetry('核心脚本加载失败，请检查网络后重试');

  // 先让菜单完成一次绘制，再加载执行 game.js（GLB 下载已在上方并行开始，零额外等待）
  requestAnimationFrame(() => requestAnimationFrame(() => document.body.append(game)));
})();
