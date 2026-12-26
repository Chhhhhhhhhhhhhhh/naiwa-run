'use strict';

// Pure updater state machine. No electron imports here: all side effects are injected.
const UPDATE_EVENT_CHANNEL = 'naiwa:update:event';
const FRIENDLY_INDEX_MESSAGE = '线上自动更新索引暂不可用或网络不佳，可前往官网下载最新安装包';
const INITIAL_CHECK_DELAY_MS = 6000;
const PERIODIC_CHECK_INTERVAL_MS = 15 * 60 * 1000;

const SCHEDULER_EVENTS = [
  'checking-for-update',
  'update-available',
  'update-not-available',
  'download-progress',
  'update-downloaded',
  'error',
];

function omitUndefined(obj) {
  const out = {};
  for (const key of Object.keys(obj)) {
    if (obj[key] !== undefined) out[key] = obj[key];
  }
  return out;
}

function clearProgress() {
  return { percent: undefined, bytesPerSecond: undefined, transferred: undefined, total: undefined };
}

function finiteNumberOrUndefined(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function normalizeNotes(releaseNotes) {
  if (typeof releaseNotes === 'string') {
    return releaseNotes ? releaseNotes.slice(0, 20000) : undefined;
  }
  if (Array.isArray(releaseNotes)) {
    const parts = [];
    for (const item of releaseNotes) {
      if (item && typeof item.note === 'string' && item.note.trim()) {
        parts.push(item.note.slice(0, 4000));
      }
    }
    return parts.length ? parts.join('\n').slice(0, 20000) : undefined;
  }
  return undefined;
}

function friendlyErrorMessage(err) {
  let raw = '';
  try {
    raw = String((err && (err.message || err.description)) || err || '');
  } catch {
    raw = '';
  }
  if (/404|latest\.yml|cannot\s+find/i.test(raw)) {
    return FRIENDLY_INDEX_MESSAGE;
  }
  const detail = raw ? `（${raw.slice(0, 180)}）` : '';
  return `暂时连不上更新服务器或网络不佳，游戏可继续离线玩${detail}`;
}

function createUpdaterController(options = {}) {
  const {
    autoUpdater,
    currentVersion,
    isPackaged = false,
    sendToRenderer,
    loadSettings,
    saveSettings,
  } = options;

  if (!autoUpdater) {
    throw new Error('createUpdaterController requires an autoUpdater instance');
  }

  let initialAutoDownload = true;
  try {
    const settings = typeof loadSettings === 'function' ? loadSettings() : null;
    initialAutoDownload = (settings && settings.autoUpdate) ?? true;
  } catch {
    initialAutoDownload = true;
  }
  initialAutoDownload = Boolean(initialAutoDownload);

  autoUpdater.autoDownload = initialAutoDownload;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = {
    info() {},
    warn() {},
    error() {},
    debug() {},
  };

  let snapshot = {
    state: 'idle',
    currentVersion: String(currentVersion || ''),
    autoDownload: initialAutoDownload,
  };

  let schedulerStarted = false;
  let listeners = {};
  let initialTimer = null;
  let intervalTimer = null;
  let inFlightCheck = null;
  let downloadInFlight = null;
  let installStarted = false;

  function getSnapshot() {
    return { ...snapshot };
  }

  function shouldSkipAutoCheck() {
    return snapshot.state === 'downloading' || snapshot.state === 'downloaded';
  }

  function commit(patch) {
    snapshot = omitUndefined({ ...snapshot, ...patch });
    const copy = { ...snapshot };
    if (typeof sendToRenderer === 'function') {
      try {
        sendToRenderer(UPDATE_EVENT_CHANNEL, copy);
      } catch {
        // Renderer may be gone; updater state must never throw because of it.
      }
    }
    return getSnapshot();
  }

  function toError(err) {
    const message = friendlyErrorMessage(err);
    if (snapshot.state === 'error' && snapshot.message === message) {
      return;
    }
    commit({ ...clearProgress(), state: 'error', message });
  }

  const handlers = {
    onCheckingForUpdate() {
      if (snapshot.state === 'checking') {
        snapshot = { ...snapshot, lastCheckedAt: Date.now() };
        return;
      }
      commit({ ...clearProgress(), state: 'checking', message: undefined, lastCheckedAt: Date.now() });
    },
    onUpdateAvailable(info) {
      const data = info && typeof info === 'object' ? info : {};
      commit({
        ...clearProgress(),
        state: 'available',
        latestVersion: data.version != null ? String(data.version) : snapshot.latestVersion,
        notes: normalizeNotes(data.releaseNotes),
        message: undefined,
        autoDownload: typeof autoUpdater.autoDownload === 'boolean' ? autoUpdater.autoDownload : snapshot.autoDownload,
      });
    },
    onUpdateNotAvailable() {
      if (shouldSkipAutoCheck()) return;
      commit({ state: 'not-available', message: undefined });
    },
    onDownloadProgress(info) {
      const data = info && typeof info === 'object' ? info : {};
      let rawPercent;
      if (typeof data.percent === 'number' && Number.isFinite(data.percent)) {
        rawPercent = data.percent;
      } else if (finiteNumberOrUndefined(data.total) > 0 && finiteNumberOrUndefined(data.transferred) !== undefined) {
        rawPercent = (data.transferred / data.total) * 100;
      } else {
        rawPercent = 0;
      }
      const percent = Math.max(0, Math.min(100, Math.round(rawPercent)));
      commit({
        state: 'downloading',
        percent,
        bytesPerSecond: finiteNumberOrUndefined(data.bytesPerSecond),
        transferred: finiteNumberOrUndefined(data.transferred),
        total: finiteNumberOrUndefined(data.total),
        message: undefined,
      });
    },
    onUpdateDownloaded(info) {
      const data = info && typeof info === 'object' ? info : {};
      commit({
        state: 'downloaded',
        percent: 100,
        latestVersion: data.version != null ? String(data.version) : snapshot.latestVersion,
        message: undefined,
      });
    },
    onError(err) {
      toError(err);
    },
  };

  function checkNow() {
    if (inFlightCheck) return inFlightCheck;

    if (snapshot.state === 'checking') {
      snapshot = { ...snapshot, lastCheckedAt: Date.now() };
    } else {
      commit({ ...clearProgress(), state: 'checking', message: undefined, lastCheckedAt: Date.now() });
    }

    let rawPromise;
    try {
      rawPromise = Promise.resolve(autoUpdater.checkForUpdates());
    } catch (err) {
      toError(err);
      return Promise.resolve(getSnapshot());
    }

    const clearLock = () => {
      inFlightCheck = null;
    };
    const p = rawPromise
      .then(
        () => {
          // Event handlers drive transitions. update-available / progress / downloaded
          // all fire before checkForUpdates() resolves, so only fall back to
          // not-available when nothing transitioned us out of 'checking'.
          if (snapshot.state === 'checking') {
            commit({ state: 'not-available', message: undefined });
          }
          return getSnapshot();
        },
        (err) => {
          toError(err);
          return getSnapshot();
        },
      )
      .catch(() => getSnapshot());

    inFlightCheck = p.then(
      (snap) => {
        clearLock();
        return snap;
      },
      () => {
        clearLock();
        return getSnapshot();
      },
    );
    return inFlightCheck;
  }

  function downloadUpdate() {
    if (downloadInFlight) return downloadInFlight;
    if (snapshot.state !== 'available') return Promise.resolve(getSnapshot());

    let rawPromise;
    try {
      rawPromise = Promise.resolve(autoUpdater.downloadUpdate());
    } catch (err) {
      toError(err);
      return Promise.resolve(getSnapshot());
    }

    const p = rawPromise
      .then(
        () => getSnapshot(),
        (err) => {
          toError(err);
          return getSnapshot();
        },
      )
      .catch(() => getSnapshot());

    downloadInFlight = p.then(
      (snap) => {
        downloadInFlight = null;
        return snap;
      },
      () => {
        downloadInFlight = null;
        return getSnapshot();
      },
    );
    return downloadInFlight;
  }

  function setAutoDownload(enabled) {
    const auto = Boolean(enabled);
    autoUpdater.autoDownload = auto;
    try {
      if (typeof saveSettings === 'function') saveSettings({ autoUpdate: auto });
    } catch {
      // Settings persistence is best-effort; never break the update toggle.
    }
    return commit({ autoDownload: auto });
  }

  function quitAndInstall() {
    if (snapshot.state !== 'downloaded' || installStarted) {
      return { started: false };
    }
    installStarted = true;
    try {
      autoUpdater.quitAndInstall(false, true);
      return { started: true };
    } catch {
      return { started: false };
    }
  }

  function startScheduler() {
    if (schedulerStarted) return;
    schedulerStarted = true;

    listeners = {
      'checking-for-update': handlers.onCheckingForUpdate,
      'update-available': handlers.onUpdateAvailable,
      'update-not-available': handlers.onUpdateNotAvailable,
      'download-progress': handlers.onDownloadProgress,
      'update-downloaded': handlers.onUpdateDownloaded,
      'error': handlers.onError,
    };

    for (const eventName of SCHEDULER_EVENTS) {
      if (typeof autoUpdater.on === 'function') {
        autoUpdater.on(eventName, listeners[eventName]);
      }
    }

    if (isPackaged || process.env.NAIWA_FORCE_UPDATE === '1') {
      initialTimer = setTimeout(() => {
        if (shouldSkipAutoCheck()) return;
        checkNow().catch(() => {});
      }, INITIAL_CHECK_DELAY_MS);
      initialTimer?.unref?.();

      intervalTimer = setInterval(() => {
        if (shouldSkipAutoCheck()) return;
        checkNow().catch(() => {});
      }, PERIODIC_CHECK_INTERVAL_MS);
      intervalTimer?.unref?.();
    }
  }

  function stopScheduler() {
    if (initialTimer !== null) {
      clearTimeout(initialTimer);
      initialTimer = null;
    }
    if (intervalTimer !== null) {
      clearInterval(intervalTimer);
      intervalTimer = null;
    }

    for (const eventName of Object.keys(listeners)) {
      try {
        if (typeof autoUpdater.removeListener === 'function') {
          autoUpdater.removeListener(eventName, listeners[eventName]);
        } else if (typeof autoUpdater.off === 'function') {
          autoUpdater.off(eventName, listeners[eventName]);
        }
      } catch {
        // Ignore teardown errors on destroyed emitters.
      }
    }
    listeners = {};
    schedulerStarted = false;
  }

  function checkIfStale(minIntervalMs = 5 * 60 * 1000) {
    if (shouldSkipAutoCheck()) {
      return getSnapshot();
    }
    if (!(isPackaged || process.env.NAIWA_FORCE_UPDATE === '1')) {
      return getSnapshot();
    }
    const interval = Number(minIntervalMs);
    const last = snapshot.lastCheckedAt;
    if (typeof last === 'number' && Number.isFinite(interval) && Date.now() - last <= interval) {
      return getSnapshot();
    }
    return checkNow();
  }

  return {
    getSnapshot,
    checkNow,
    downloadUpdate,
    setAutoDownload,
    quitAndInstall,
    startScheduler,
    stopScheduler,
    checkIfStale,
  };
}

module.exports = { createUpdaterController };
