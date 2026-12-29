/* 奶娃快跑 · 首屏 GLB 极速预取（放在 <head> 最前，早于任何大脚本解析就开始并行下载）
 * game.js 通过 GLTFLoader.parse(buffer) 直接消费 window.__naiwaGlbFetch；
 * 失败项自动从映射中删除并交由 game.js 绕过缓存重试，不阻塞首屏。 */
(() => {
  'use strict';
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
})();
