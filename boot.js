(() => {
  const fontLink = document.getElementById('font-zcool');
  if (fontLink) fontLink.media = 'all';
  const button = document.getElementById('btn-start');
  const label = document.getElementById('start-label');
  let startRequested = false;

  function requestStart() {
    if (startRequested) return;
    startRequested = true;
    button.disabled = true;
    label.textContent = '赛道准备中';
    if (typeof AudioSys !== 'undefined') {
      AudioSys.init();
      AudioSys.duckBGM(true);
    }
  }

  function startFromKeyboard(event) {
    if (typeof AchievementSys !== 'undefined' && AchievementSys.isModalOpen()) return;
    if (typeof ShopSys !== 'undefined' && ShopSys.isModalOpen()) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (event.target instanceof HTMLButtonElement || event.target instanceof HTMLInputElement) return;
    event.preventDefault();
    requestStart();
  }

  button.addEventListener('click', requestStart);
  window.addEventListener('keydown', startFromKeyboard);
  const preloadGame = document.querySelector('link[rel="preload"][href^="game.js"]');
  const game = document.createElement('script');
  game.src = preloadGame?.getAttribute('href') || 'game.js?v=1.7.0';
  function handoff() {
    button.removeEventListener('click', requestStart);
    window.removeEventListener('keydown', startFromKeyboard);
    button.disabled = false;
  }
  function showRetry() {
    button.removeEventListener('click', requestStart);
    window.removeEventListener('keydown', startFromKeyboard);
    button.disabled = false;
    label.textContent = '重试启动';
    document.getElementById('loading-stage').textContent = '游戏启动遇到问题';
    const retry = () => location.reload();
    button.addEventListener('click', retry, { once: true });
    window.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (e.target instanceof HTMLButtonElement || e.target instanceof HTMLInputElement) return;
      e.preventDefault();
      retry();
    }, { once: true });
  }
  game.onload = () => {
    if (!document.documentElement.classList.contains('game-mounted')) {
      showRetry();
      return;
    }
    handoff();
    if (startRequested) button.click();
  };
  game.onerror = showRetry;

  // 先让菜单完成一次绘制，再创建 WebGL 场景。
  requestAnimationFrame(() => requestAnimationFrame(() => document.body.append(game)));
})();
