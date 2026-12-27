/* 奶娃快跑 · 跨平台能力桥接（Web / Electron 桌面 / Capacitor Android） */
(() => {
  'use strict';

  function versionCodeFrom(v) {
    const parts = String(v || '1.8.1').replace(/^v/, '').split('.').map(n => parseInt(n, 10) || 0);
    return (parts[0] || 0) * 1000000 + (parts[1] || 0) * 1000 + (parts[2] || 0);
  }

  function isAllowedExternal(url) {
    try {
      const u = new URL(String(url || ''));
      if (u.protocol !== 'https:') return false;
      if (u.hostname === 'github.com') {
        return u.pathname === '/Chhhhhhhhhhhhhhh/naiwa-run' || u.pathname.startsWith('/Chhhhhhhhhhhhhhh/naiwa-run/');
      }
      if (u.hostname === 'waitaoxiao985.github.io') return u.pathname.startsWith('/naiwa-run-official');
      if (u.hostname === 'chhhhhhhhhhhhhhh.github.io') return u.pathname.startsWith('/naiwa-run');
      return false;
    } catch (e) { return false; }
  }

  const NaiwaPlatform = {
    kind() {
      try {
        if (typeof window !== 'undefined' && window.NaiwaDesktop) return 'desktop';
        const Cap = typeof window !== 'undefined' ? window.Capacitor : null;
        if (Cap && typeof Cap.isNativePlatform === 'function' && Cap.isNativePlatform() &&
            typeof Cap.getPlatform === 'function' && Cap.getPlatform() === 'android') return 'android';
      } catch (e) {}
      return 'web';
    },

    async getAppInfo() {
      const kind = this.kind();
      const fallbackV = (typeof window !== 'undefined' && window.NAIWA_VERSION) || '1.8.1';
      if (kind === 'desktop' && window.NaiwaDesktop?.getInfo) {
        const info = await window.NaiwaDesktop.getInfo();
        return { platform: 'desktop', versionName: info.version || fallbackV, versionCode: versionCodeFrom(info.version || fallbackV) };
      }
      if (kind === 'android') {
        const native = window.Capacitor?.Plugins?.NaiwaNative;
        if (native?.getAppInfo) {
          const info = await native.getAppInfo();
          return { platform: 'android', versionName: info.versionName || fallbackV, versionCode: Number(info.versionCode) || versionCodeFrom(info.versionName || fallbackV) };
        }
      }
      const vc = (typeof window !== 'undefined' && Number(window.NAIWA_VERSION_CODE)) || versionCodeFrom(fallbackV);
      return { platform: kind, versionName: fallbackV, versionCode: vc };
    },

    async openExternal(url) {
      if (!isAllowedExternal(url)) return { opened: false };
      const kind = this.kind();
      if (kind === 'desktop' && window.NaiwaDesktop?.openExternal) {
        return await window.NaiwaDesktop.openExternal(url);
      }
      if (kind === 'android') {
        const native = window.Capacitor?.Plugins?.NaiwaNative;
        if (native?.openInBrowser) {
          await native.openInBrowser({ url });
          return { opened: true };
        }
      }
      if (typeof window !== 'undefined' && typeof window.open === 'function') {
        window.open(url, '_blank', 'noopener');
        return { opened: true };
      }
      return { opened: false };
    },

    async saveTextFile(filename, text) {
      const safeName = String(filename || 'naiwa-save.txt').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80) || 'naiwa-save.txt';
      const kind = this.kind();
      if (kind === 'desktop' && window.NaiwaDesktop?.saveTextFile) {
        return await window.NaiwaDesktop.saveTextFile({ defaultName: safeName, text: String(text || '') });
      }
      if (kind === 'android') {
        const native = window.Capacitor?.Plugins?.NaiwaNative;
        if (native?.saveExportText) {
          const r = await native.saveExportText({ filename: safeName, text: String(text || '') });
          return { saved: true, location: r?.location || (r?.shared ? '系统分享' : '本地文件') };
        }
      }
      if (typeof document !== 'undefined' && typeof Blob !== 'undefined') {
        const blob = new Blob([String(text || '')], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = safeName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 3000);
        return { saved: true, location: '浏览器下载' };
      }
      return { saved: false };
    },

    hapticsEnabled() {
      try {
        const raw = localStorage.getItem('naiwa-settings-v1');
        if (raw) { const o = JSON.parse(raw); if (o && typeof o.haptics === 'boolean') return o.haptics; }
      } catch (e) {}
      return true;
    },

    vibrate(durationMs = 18) {
      if (!this.hapticsEnabled()) return;
      const dur = Math.max(1, Math.min(80, Math.round(Number(durationMs) || 18)));
      const kind = this.kind();
      if (kind === 'android' && window.Capacitor?.Plugins?.NaiwaNative?.vibrate) {
        window.Capacitor.Plugins.NaiwaNative.vibrate({ durationMs: dur }).catch(() => {});
        return;
      }
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try { navigator.vibrate(dur); } catch (e) {}
      }
    },
  };

  if (typeof window !== 'undefined') window.NaiwaPlatform = NaiwaPlatform;
  if (typeof module !== 'undefined' && module.exports) module.exports = NaiwaPlatform;
})();
