(function () {
  'use strict';

  var RELEASES_PAGE = 'https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases';
  var DOWNLOAD_PREFIX = 'https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/download/';
  var TAG_RELEASE_PREFIX = 'https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/tag/';
  var RAW_UPDATE_URL = 'https://raw.githubusercontent.com/Chhhhhhhhhhhhhhh/naiwa-run/release-meta/update.json';
  var LOCAL_UPDATE_URL = './data/update.json';
  var RAW_RELEASES_URL = 'https://raw.githubusercontent.com/Chhhhhhhhhhhhhhh/naiwa-run/release-meta/releases.json';
  var LOCAL_RELEASES_URL = './data/releases.json';
  var CACHE_KEY = 'naiwa-site-manifest-cache';

  var FETCH_TIMEOUT_MS = 6000;
  var HOUR_MS = 60 * 60 * 1000;
  var ANTI_DOWNGRADE_MS = 24 * HOUR_MS;
  var STALE_FALLBACK_MAX_MS = 7 * 24 * HOUR_MS;
  var CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000;
  var RELEASES_REFRESH_MS = 90 * 1000;
  var BUILTIN_FALLBACK_VERSION = '1.7.0';

  var currentHashes = { windows: null, android: null };

  function byId(id) {
    return document.getElementById(id);
  }

  function setText(el, text) {
    if (el) el.textContent = String(text);
  }

  function makeEl(tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (typeof text === 'string') el.textContent = text;
    return el;
  }

  function truncateCodePoints(str, maxChars) {
    var chars = Array.from(String(str || ''));
    if (chars.length <= maxChars) return chars.join('');
    return chars.slice(0, Math.max(0, maxChars - 1)).join('') + '…';
  }

  function formatDate(iso) {
    if (typeof iso !== 'string') return '';
    var m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? m[1] + '-' + m[2] + '-' + m[3] : '';
  }

  function formatMb(size) {
    return (size / 1048576).toFixed(1) + ' MB';
  }

  function semverParts(version) {
    return String(version || '').split('.').map(function (n) { return parseInt(n, 10) || 0; });
  }

  function compareVersions(a, b) {
    var pa = semverParts(a);
    var pb = semverParts(b);
    for (var i = 0; i < 3; i++) {
      if (pa[i] !== pb[i]) return pa[i] - pb[i];
    }
    return 0;
  }

  // Strict schema, versionCode formula and exact GitHub Release URL/sha256/size binding.
  function validateManifest(m) {
    if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
    if (m.schema !== 1) return null;
    if (typeof m.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(m.version)) return null;
    var parts = m.version.split('.').map(Number);
    var major = parts[0];
    var minor = parts[1];
    var patch = parts[2];
    if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) return null;
    if (m.tag !== 'v' + m.version) return null;
    var expectedCode = major * 1e6 + minor * 1e3 + patch;
    if (m.versionCode !== expectedCode) return null;

    if (!m.windows || typeof m.windows !== 'object') return null;
    if (!m.android || typeof m.android !== 'object') return null;
    if (m.windows.fileName !== 'NaiwaRun-Setup.exe') return null;
    if (m.android.fileName !== 'NaiwaRun.apk') return null;

    var expectedWinUrl = 'https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/download/' + m.tag + '/NaiwaRun-Setup.exe';
    var expectedApkUrl = 'https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/download/' + m.tag + '/NaiwaRun.apk';
    if (m.windows.url !== expectedWinUrl || m.windows.url !== DOWNLOAD_PREFIX + m.tag + '/NaiwaRun-Setup.exe') return null;
    if (m.android.url !== expectedApkUrl || m.android.url !== DOWNLOAD_PREFIX + m.tag + '/NaiwaRun.apk') return null;

    if (typeof m.windows.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(m.windows.sha256)) return null;
    if (typeof m.android.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(m.android.sha256)) return null;
    if (!Number.isSafeInteger(m.windows.size) || !(m.windows.size > 1_000_000)) return null;
    if (!Number.isSafeInteger(m.android.size) || !(m.android.size > 1_000_000)) return null;

    if (m.releaseUrl !== undefined && m.releaseUrl !== null) {
      if (typeof m.releaseUrl !== 'string' || m.releaseUrl.indexOf(TAG_RELEASE_PREFIX) !== 0) return null;
    }
    if (m.web && m.web.url !== undefined) {
      if (m.web.url !== 'https://chhhhhhhhhhhhhhh.github.io/naiwa-run/') return null;
    }
    return m;
  }

  function fetchJsonTimeout(url, timeoutMs) {
    var controller = new AbortController();
    var timer = setTimeout(function () {
      try { controller.abort(); } catch (e) { /* noop */ }
    }, timeoutMs || FETCH_TIMEOUT_MS);

    return fetch(url, {
      method: 'GET',
      cache: 'no-cache',
      credentials: 'omit',
      signal: controller.signal,
    }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }).then(function (data) {
      clearTimeout(timer);
      return data;
    }, function (err) {
      clearTimeout(timer);
      throw err;
    });
  }

  function readValidCache(nowMs) {
    var raw = null;
    try {
      raw = window.localStorage.getItem(CACHE_KEY);
    } catch (e) {
      return null;
    }
    if (!raw || typeof raw !== 'string') return null;
    var parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      return null;
    }
    if (!parsed || typeof parsed !== 'object') return null;
    var fetchedAt = Number(parsed.fetchedAt);
    if (!Number.isFinite(fetchedAt) || fetchedAt <= 0) return null;
    if (nowMs - fetchedAt < -CLOCK_SKEW_TOLERANCE_MS) return null;
    var manifest = validateManifest(parsed.manifest);
    if (!manifest || manifest.sample === true) return null;
    var ageMs = Math.max(0, nowMs - fetchedAt);
    if (ageMs >= STALE_FALLBACK_MAX_MS) return null;
    return { manifest: manifest, fetchedAt: fetchedAt, ageMs: ageMs };
  }

  function writeManifestCache(manifest, nowMs) {
    try {
      window.localStorage.setItem(CACHE_KEY, JSON.stringify({ manifest: manifest, fetchedAt: nowMs }));
    } catch (e) {
      /* Private mode or full storage: site still works without cache. */
    }
  }

  function pickBestManifest(items) {
    var best = null;
    for (var i = 0; i < items.length; i++) {
      var entry = items[i];
      if (!entry || !entry.manifest) continue;
      if (!best) {
        best = entry;
        continue;
      }
      var cmp = compareVersions(entry.manifest.version, best.manifest.version);
      if (cmp > 0 || (cmp === 0 && entry.origin === 'raw' && best.origin !== 'raw')) {
        best = entry;
      }
    }
    return best;
  }

  function selectManifestDecision(onlineEntries, sampleEntries, cache, nowMs) {
    var bestOnline = pickBestManifest(onlineEntries);
    if (bestOnline) {
      // Within 24h of fetching a verified newer manifest, do not downgrade due to Pages mirror lag.
      if (cache && cache.ageMs < ANTI_DOWNGRADE_MS && compareVersions(cache.manifest.version, bestOnline.manifest.version) > 0) {
        return { kind: 'cache', manifest: cache.manifest, ageMs: cache.ageMs };
      }
      writeManifestCache(bestOnline.manifest, nowMs);
      return { kind: 'live', manifest: bestOnline.manifest, ageMs: 0 };
    }

    // Stale fallback: verified cache younger than 7 days based on fetchedAt ageMs (never publishedAt).
    if (cache && cache.ageMs < STALE_FALLBACK_MAX_MS) {
      return { kind: 'cache', manifest: cache.manifest, ageMs: cache.ageMs };
    }

    var bestSample = pickBestManifest(sampleEntries);
    if (bestSample) {
      return { kind: 'sample', manifest: bestSample.manifest, ageMs: 0 };
    }

    return { kind: 'offline', manifest: null, ageMs: 0 };
  }

  function setSourcePill(modeLabel, state) {
    var pill = byId('source-pill');
    if (pill) {
      pill.setAttribute('data-state', state);
      pill.classList.remove('is-live', 'is-cache', 'is-page');
      pill.classList.add(state === 'live' ? 'is-live' : state === 'cache' ? 'is-cache' : 'is-page');
    }
    setText(byId('source-pill-text'), modeLabel);
    setText(byId('header-source-label'), modeLabel);
    var headerPill = byId('live-version-pill');
    if (headerPill) {
      headerPill.setAttribute('data-state', state);
      headerPill.classList.toggle('is-live', state === 'live');
      headerPill.classList.toggle('is-cache', state === 'cache');
    }
  }

  function resetDownloadLinksToReleasesPage() {
    var links = document.querySelectorAll('a[data-dl="windows"], a[data-dl="android"]');
    for (var i = 0; i < links.length; i++) {
      links[i].setAttribute('href', RELEASES_PAGE);
    }
  }

  function resetShaDisplay(noteText) {
    currentHashes.windows = null;
    currentHashes.android = null;
    var rows = document.querySelectorAll('[data-sha-row]');
    for (var i = 0; i < rows.length; i++) rows[i].hidden = true;
    var notes = document.querySelectorAll('[data-sha-note]');
    for (var j = 0; j < notes.length; j++) {
      notes[j].hidden = false;
      if (noteText) notes[j].textContent = noteText;
    }
  }

  function applyShaDisplay(m) {
    currentHashes.windows = m.windows.sha256;
    currentHashes.android = m.android.sha256;
    var platforms = ['windows', 'android'];
    for (var p = 0; p < platforms.length; p++) {
      var plat = platforms[p];
      var hash = currentHashes[plat];
      var rows = document.querySelectorAll('[data-sha-row="' + plat + '"]');
      for (var i = 0; i < rows.length; i++) rows[i].hidden = false;
      var prefixes = document.querySelectorAll('[data-sha-prefix="' + plat + '"]');
      for (var j = 0; j < prefixes.length; j++) prefixes[j].textContent = hash.slice(0, 16) + '…';
      var notes = document.querySelectorAll('[data-sha-note="' + plat + '"]');
      for (var k = 0; k < notes.length; k++) notes[k].hidden = true;
    }
  }

  function applyVersionAndDate(m, versionSuffixNote) {
    var vLabel = 'v' + m.version;
    setText(byId('header-version-text'), vLabel);
    var targets = document.querySelectorAll('[data-ver-target]');
    for (var i = 0; i < targets.length; i++) targets[i].textContent = vLabel;
    var webVer = (m.web && typeof m.web.version === 'string' && /^\d+\.\d+\.\d+$/.test(m.web.version)) ? m.web.version : m.version;
    var webTargets = document.querySelectorAll('[data-web-version]');
    for (var w = 0; w < webTargets.length; w++) webTargets[w].textContent = 'v' + webVer + (versionSuffixNote || '');

    var dateStr = formatDate(m.publishedAt);
    if (dateStr) {
      var timeEl = byId('release-date');
      setText(timeEl, dateStr);
      if (timeEl) timeEl.setAttribute('datetime', m.publishedAt.slice(0, 10));
      var dates = document.querySelectorAll('[data-date-target]');
      for (var d = 0; d < dates.length; d++) dates[d].textContent = dateStr;
    }
  }

  function applyRealManifest(m, state, ageMs) {
    applyVersionAndDate(m, '');
    applyShaDisplay(m);

    var winLinks = document.querySelectorAll('a[data-dl="windows"]');
    for (var i = 0; i < winLinks.length; i++) winLinks[i].setAttribute('href', m.windows.url);
    var androidLinks = document.querySelectorAll('a[data-dl="android"]');
    for (var j = 0; j < androidLinks.length; j++) androidLinks[j].setAttribute('href', m.android.url);

    setText(byId('win-meta-hero'), 'Windows 10/11 64位 · ' + formatMb(m.windows.size));
    setText(byId('android-meta-hero'), 'Android 8.0+ · ' + formatMb(m.android.size));
    var winSizes = document.querySelectorAll('[data-size-target="windows"]');
    for (var w = 0; w < winSizes.length; w++) winSizes[w].textContent = formatMb(m.windows.size);
    var androidSizes = document.querySelectorAll('[data-size-target="android"]');
    for (var a = 0; a < androidSizes.length; a++) androidSizes[a].textContent = formatMb(m.android.size);

    if (state === 'live') {
      setSourcePill('实时', 'live');
      setText(byId('release-status-line'), '已连接实时更新通道 · 安装包按钮与校验哈希已同步正式 Release');
    } else {
      setSourcePill('离线缓存', 'cache');
      var hours = Math.floor((ageMs || 0) / HOUR_MS);
      var ageLabel = hours < 1 ? '不到 1 小时前' : hours + ' 小时前';
      setText(byId('release-status-line'), '离线缓存 · 显示' + ageLabel + '验证过的版本信息，链接仍指向正式 Release');
    }
  }

  function applySampleFallback(sample) {
    resetDownloadLinksToReleasesPage();
    resetShaDisplay('安装包哈希将在实时更新清单生效后显示；也可在 GitHub 发布页核对校验文件。');

    var fallbackVersion = sample && sample.version ? sample.version : BUILTIN_FALLBACK_VERSION;
    var builtIn = {
      version: fallbackVersion,
      publishedAt: sample && sample.publishedAt ? sample.publishedAt : '2026-12-26',
      web: { version: fallbackVersion },
    };
    applyVersionAndDate(builtIn, '（内置）');

    setSourcePill('发布页', 'page');
    setText(byId('release-status-line'), '当前展示内置版本信息 · 点击下载按钮前往 GitHub 发布页获取最新正式安装包');
  }

  function applyOfflineFallback() {
    resetDownloadLinksToReleasesPage();
    resetShaDisplay('离线状态下暂不显示安装包哈希，请到发布页核对 SHA-256。');
    applyVersionAndDate({
      version: BUILTIN_FALLBACK_VERSION,
      publishedAt: '2026-12-26',
      web: { version: BUILTIN_FALLBACK_VERSION },
    }, '（内置）');
    setSourcePill('发布页', 'page');
    setText(byId('release-status-line'), '离线 · 点按钮前往发布页下载');
  }

  function loadManifest() {
    var bucket = Math.floor(Date.now() / 60000);
    var rawUrl = RAW_UPDATE_URL + '?_=' + bucket;
    var localUrl = LOCAL_UPDATE_URL + '?_=' + bucket;

    var rawPromise = fetchJsonTimeout(rawUrl, FETCH_TIMEOUT_MS).then(function (data) {
      var valid = validateManifest(data);
      if (!valid) return { ok: false };
      return { ok: true, entry: { manifest: valid, origin: 'raw' } };
    }, function () {
      return { ok: false };
    });

    var localPromise = fetchJsonTimeout(localUrl, FETCH_TIMEOUT_MS).then(function (data) {
      var valid = validateManifest(data);
      if (!valid) return { ok: false };
      return { ok: true, entry: { manifest: valid, origin: 'local' } };
    }, function () {
      return { ok: false };
    });

    return Promise.all([rawPromise, localPromise]).then(function (results) {
      var onlineReal = [];
      var onlineSample = [];
      for (var i = 0; i < results.length; i++) {
        var r = results[i];
        if (r.ok && r.entry) {
          if (r.entry.manifest.sample === true) onlineSample.push(r.entry);
          else onlineReal.push(r.entry);
        }
      }

      var nowMs = Date.now();
      var cache = readValidCache(nowMs);
      var decision = selectManifestDecision(onlineReal, onlineSample, cache, nowMs);

      if (decision.kind === 'live' || decision.kind === 'cache') {
        applyRealManifest(decision.manifest, decision.kind, decision.ageMs);
      } else if (decision.kind === 'sample') {
        applySampleFallback(decision.manifest);
      } else {
        // Offline / total network failure (or no valid manifest anywhere): calm fallback, no popups.
        applyOfflineFallback();
      }
    }).catch(function () {
      applyOfflineFallback();
    });
  }

  // Release log helpers: strip Markdown markers, never inject markup.
  function cleanLine(raw) {
    var line = String(raw || '');
    line = line.replace(/<[^>]+>/g, ' ');
    line = line.replace(/!\[([^\]]*)\]\([^)]*\)/g, '');
    line = line.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
    line = line.replace(/`/g, '').replace(/\*/g, '');
    line = line.replace(/\s+/g, ' ').trim();
    line = line.replace(/^(?:#{1,6}|[-•+>]+|\d+[.、)])\s*/g, '').trim();
    line = line.replace(/^(?:#{1,6}|[-•+>]+)\s*/g, '').trim();
    return line;
  }

  function extractHighlightLines(item) {
    var source = '';
    if (Array.isArray(item.notes) && item.notes.length) {
      source = item.notes.join('\n');
    } else if (typeof item.body === 'string') {
      source = item.body;
    } else if (typeof item.notesHtmlSafeText === 'string') {
      source = item.notesHtmlSafeText.split(/[;；]/).join('\n');
    }

    var rawLines = source.split(/\r?\n/);
    var out = [];
    for (var i = 0; i < rawLines.length && out.length < 4; i++) {
      var cleaned = cleanLine(rawLines[i]);
      if (cleaned.length < 4) continue;
      if (/^[-=_~]{3,}$/.test(cleaned)) continue;
      if (/^(?:本次更新|更新内容|新玩法亮点|玩法亮点|主要更新|更新亮点|重要\s*bug\s*修复|bug\s*修复|亮点|新增内容)\s*[:：]?$/i.test(cleaned)) continue;
      if (/^https?:\/\/\S+$/.test(cleaned)) continue;
      if (/^NaiwaRun-[A-Za-z0-9]/.test(cleaned)) continue;
      cleaned = truncateCodePoints(cleaned, 140);
      if (out.indexOf(cleaned) === -1) out.push(cleaned);
    }
    if (!out.length) out.push('前往 GitHub Release 查看该版本的完整更新说明与附件列表。');
    return out;
  }

  function safeReleaseUrl(item, tag) {
    var candidate = typeof item.htmlUrl === 'string' ? item.htmlUrl : (typeof item.url === 'string' ? item.url : '');
    if (candidate) {
      try {
        var u = new URL(candidate);
        if (u.protocol === 'https:' && u.hostname === 'github.com' && u.pathname.indexOf('/Chhhhhhhhhhhhhhh/naiwa-run/releases') === 0) {
          return u.href;
        }
      } catch (e) { /* fall through */ }
    }
    return TAG_RELEASE_PREFIX + encodeURIComponent(tag);
  }

  function normalizeReleaseItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (raw.draft === true || raw.draft === 'true' || raw.isDraft === true) return null;
    if (raw.prerelease === true || raw.isPrerelease === true) return null;
    var tag = String(raw.tag || raw.tag_name || raw.tagName || '').trim();
    if (!tag || !/^[A-Za-z0-9._-]{1,40}$/.test(tag)) return null;
    var publishedAt = String(raw.publishedAt || raw.published_at || '');
    var ts = Date.parse(publishedAt);
    var timeVal = Number.isFinite(ts) ? ts : 0;
    var title = cleanLine(raw.name || tag);
    if (!title) title = tag;
    title = truncateCodePoints(title, 120);
    return {
      tag: tag,
      name: title,
      publishedAt: publishedAt,
      timeVal: timeVal,
      lines: extractHighlightLines(raw),
      url: safeReleaseUrl(raw, tag),
    };
  }

  function buildReleaseArticle(item) {
    var article = makeEl('article', 'release-card');
    article.setAttribute('data-reveal', 'release');

    var head = makeEl('div', 'release-head');
    head.append(makeEl('span', 'release-tag', item.tag));
    var time = makeEl('time', 'release-date', formatDate(item.publishedAt) || '发布日期待定');
    if (formatDate(item.publishedAt)) time.setAttribute('datetime', item.publishedAt.slice(0, 10));
    head.append(time);
    article.append(head);

    article.append(makeEl('h3', 'release-title', item.name));

    var ul = makeEl('ul', 'release-notes');
    for (var i = 0; i < item.lines.length; i++) {
      ul.append(makeEl('li', '', item.lines[i]));
    }
    article.append(ul);

    var link = makeEl('a', 'release-link', '查看完整发布说明 ↗');
    link.setAttribute('href', item.url);
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
    article.append(link);

    return article;
  }

  function loadReleases() {
    var bucket = Math.floor(Date.now() / 60000);
    var rawUrl = RAW_RELEASES_URL + '?_=' + bucket;
    var localUrl = LOCAL_RELEASES_URL + '?_=' + bucket;

    var fetchOne = function (url) {
      return fetchJsonTimeout(url, FETCH_TIMEOUT_MS).then(function (data) {
        if (data && Array.isArray(data.releases)) return data.releases;
        if (Array.isArray(data)) return data;
        return null;
      }, function () {
        return null;
      });
    };

    return Promise.all([fetchOne(rawUrl), fetchOne(localUrl)]).then(function (lists) {
      var byTag = new Map();
      for (var l = 0; l < lists.length; l++) {
        var arr = lists[l];
        if (!arr) continue;
        for (var i = 0; i < arr.length; i++) {
          var norm = normalizeReleaseItem(arr[i]);
          if (!norm) continue;
          if (!byTag.has(norm.tag)) byTag.set(norm.tag, norm);
        }
      }

      var listEl = byId('release-list');
      var statusEl = byId('release-feed-status');
      if (!byTag.size) {
        // Keep static initial <article> items already inside #release-list (never blank).
        if (statusEl && listEl && listEl.children.length > 0) {
          statusEl.textContent = '当前为内置发布记录 · 网络恢复后自动同步最新日志';
        }
        return;
      }

      var merged = Array.from(byTag.values());
      merged.sort(function (a, b) {
        if (b.timeVal !== a.timeVal) return b.timeVal - a.timeVal;
        return compareVersions(b.tag.replace(/^v/, ''), a.tag.replace(/^v/, ''));
      });
      // 官网保持简洁：更新记录只展示最近 3 条，完整历史留在 GitHub Releases。
      var top = merged.slice(0, 3);

      if (listEl) {
        var nodes = [];
        for (var k = 0; k < top.length; k++) nodes.push(buildReleaseArticle(top[k]));
        listEl.replaceChildren.apply(listEl, nodes);
        try { window.dispatchEvent(new CustomEvent('naiwa-site-releases-updated')); } catch (e) {}
      }
      if (statusEl) statusEl.textContent = '已同步实时发布日志 · 标签页可见时每 90 秒刷新';
    }).catch(function () {
      /* Never blank or break static log. */
    });
  }

  function setupUaHighlight() {
    var ua = (navigator && navigator.userAgent) ? navigator.userAgent : '';
    var isAndroid = /Android/i.test(ua);
    var isWindows = !isAndroid && /Windows/i.test(ua);

    var winCard = byId('card-windows');
    var androidCard = byId('card-android');
    if (winCard) winCard.classList.toggle('is-recommended', isWindows);
    if (androidCard) androidCard.classList.toggle('is-recommended', isAndroid);

    var heroWin = document.querySelector('.hero-dl[data-dl="windows"]');
    var heroAndroid = document.querySelector('.hero-dl[data-dl="android"]');
    if (heroWin) heroWin.classList.toggle('is-recommended', isWindows);
    if (heroAndroid) heroAndroid.classList.toggle('is-recommended', isAndroid);

    var hint = byId('ua-hint');
    if (isAndroid) {
      setText(hint, '已识别安卓设备：已为你高亮 Android 安装包，也可扫码或切换网页版');
    } else if (isWindows) {
      setText(hint, '已识别 Windows 电脑：已为你高亮 Windows 电脑版安装包');
    } else {
      setText(hint, '支持 Windows 10/11 x64 与 Android 8.0+，iPhone 与平板可直接网页开玩');
    }
  }

  function setupShotTabs() {
    var tabs = Array.prototype.slice.call(document.querySelectorAll('.shot-tab'));
    var img = byId('hero-shot-img');
    var caption = byId('hero-shot-caption');
    var takeLabel = byId('shot-take-label');
    var panel = byId('shot-panel');
    if (!tabs.length || !img) return;

    function activate(index) {
      var target = tabs[index];
      if (!target) return;
      for (var i = 0; i < tabs.length; i++) {
        var active = i === index;
        tabs[i].classList.toggle('is-active', active);
        tabs[i].setAttribute('aria-selected', active ? 'true' : 'false');
        tabs[i].tabIndex = active ? 0 : -1;
      }
      var src = target.getAttribute('data-shot-src') || './assets/shots/director-hero.webp';
      img.setAttribute('src', src);
      if (target.getAttribute('data-shot-alt')) img.setAttribute('alt', target.getAttribute('data-shot-alt'));
      if (panel && target.id) panel.setAttribute('aria-labelledby', target.id);
      setText(caption, target.getAttribute('data-shot-caption') || '');
      setText(takeLabel, 'TAKE ' + (target.getAttribute('data-take') || '01'));
    }

    tabs.forEach(function (tab, idx) {
      tab.addEventListener('click', function () {
        activate(idx);
      });
    });

    var tablist = byId('shot-tabs');
    if (tablist) {
      tablist.addEventListener('keydown', function (e) {
        var current = tabs.indexOf(document.activeElement);
        if (current === -1) current = tabs.findIndex(function (t) { return t.getAttribute('aria-selected') === 'true'; });
        if (current < 0) current = 0;
        var next = -1;
        if (e.key === 'ArrowRight') next = (current + 1) % tabs.length;
        else if (e.key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = tabs.length - 1;
        if (next !== -1) {
          e.preventDefault();
          activate(next);
          tabs[next].focus();
        }
      });
    }
  }

  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.top = '0';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.focus();
    ta.select();
    try { ta.setSelectionRange(0, text.length); } catch (e) { /* noop */ }
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  }

  function copyToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      return navigator.clipboard.writeText(text).then(function () {
        return true;
      }, function () {
        return legacyCopy(text);
      });
    }
    return Promise.resolve(legacyCopy(text));
  }

  function flashButtonLabel(btn, tempLabel) {
    if (!btn) return;
    var defaultLabel = btn.getAttribute('data-default-label') || btn.getAttribute('data-label-orig') || btn.textContent;
    btn.setAttribute('data-label-orig', defaultLabel);
    if (btn._copyTimer) clearTimeout(btn._copyTimer);
    btn.textContent = tempLabel;
    btn.classList.add('is-copied');
    btn._copyTimer = setTimeout(function () {
      btn.textContent = defaultLabel;
      btn.classList.remove('is-copied');
    }, 1800);
  }

  function setupCopyButtons() {
    var btns = document.querySelectorAll('[data-sha-copy]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].addEventListener('click', function (e) {
        var btn = e.currentTarget;
        var platform = btn.getAttribute('data-sha-copy');
        var hash = platform ? currentHashes[platform] : null;
        if (!hash) {
          flashButtonLabel(btn, '实时同步后可复制');
          return;
        }
        copyToClipboard(hash).then(function (ok) {
          flashButtonLabel(btn, ok ? '已复制 ✓' : '复制失败，请重试');
        });
      });
    }
  }

  function setupMobileNav() {
    var toggle = byId('nav-toggle');
    var nav = byId('mobile-nav');
    if (!toggle || !nav) return;

    function setOpen(open) {
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.setAttribute('aria-label', open ? '关闭导航菜单' : '打开导航菜单');
      nav.hidden = !open;
      toggle.classList.toggle('is-open', open);
      document.body.classList.toggle('nav-open', open);
    }

    toggle.addEventListener('click', function () {
      setOpen(toggle.getAttribute('aria-expanded') !== 'true');
    });

    nav.addEventListener('click', function (e) {
      var target = e.target;
      if (target && target.closest && target.closest('a')) setOpen(false);
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
        setOpen(false);
        toggle.focus();
      }
    });

    if (window.matchMedia) {
      var mq = window.matchMedia('(min-width: 960px)');
      var onChange = function (ev) {
        if (ev.matches) setOpen(false);
      };
      if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange);
      else if (typeof mq.addListener === 'function') mq.addListener(onChange);
    }
  }

  function setupFont() {
    var fontLink = byId('font-zcool');
    if (!fontLink) return;
    fontLink.media = 'all';
    fontLink.addEventListener('load', function () {
      fontLink.media = 'all';
    });
  }

  function setupSmoothScrollGuard() {
    if (!window.matchMedia) return;
    var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    // CSS handles smooth scroll via prefers-reduced-motion; expose class for CSS hooks.
    document.documentElement.classList.toggle('reduced-motion', !!reduceMotion.matches);
    var onChange = function (e) {
      document.documentElement.classList.toggle('reduced-motion', !!e.matches);
    };
    if (typeof reduceMotion.addEventListener === 'function') reduceMotion.addEventListener('change', onChange);
  }

  function init() {
    setupFont();
    setupMobileNav();
    setupUaHighlight();
    setupShotTabs();
    setupCopyButtons();
    setupSmoothScrollGuard();

    // Always try loading local bundled release list first for instant refresh, then raw merge happens together.
    loadManifest();
    loadReleases();
    setInterval(function () {
      if (!document.hidden) loadReleases();
    }, RELEASES_REFRESH_MS);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
