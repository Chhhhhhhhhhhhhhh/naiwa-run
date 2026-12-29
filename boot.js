(() => {
  // 5 个 GLB 的并行预取已由 <head> 最前面的 preload-glb.js 提前启动（早于本脚本与全部大脚本解析）；
  // 这里只负责首屏 UI 交接与按需加载 game.js，不再占用关键路径。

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
  game.src = preloadGame?.getAttribute('href') || 'game.js?v=1.9.0';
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
