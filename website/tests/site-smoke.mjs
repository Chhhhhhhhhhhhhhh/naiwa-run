import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE_ORIGIN = 'https://waitaoxiao985.github.io/naiwa-run-official/';
const OG_IMAGE = 'https://waitaoxiao985.github.io/naiwa-run-official/assets/og-cover.webp';
const RELEASES_URL = 'https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases';
const ONLINE_PLAY_URL = 'https://chhhhhhhhhhhhhhh.github.io/naiwa-run/';

const REQUIRED_FILES = [
  'index.html',
  'style.css',
  'app.js',
  'motion.js',
  '404.html',
  'vendor/gsap.min.js',
  'vendor/ScrollTrigger.min.js',
  'vendor/lenis.min.js',
  'vendor/GSAP-LICENSE.txt',
  'vendor/LENIS-LICENSE.txt',
  'data/update.json',
  'data/releases.json',
  'data/site-meta.json',
  'assets/icon.svg',
  'assets/og-cover.webp',
  'assets/fonts/zcool-kuaile.woff2',
  'assets/fonts/OFL.txt',
  'assets/shots/director-hero.webp',
  'assets/shots/event-parcel.webp',
  'assets/shots/event-lowgrav.webp',
  'assets/shots/event-quiz.webp',
];

function readSite(rel) {
  return fs.readFileSync(path.join(SITE_DIR, rel), 'utf8');
}

function findTags(html, tagName) {
  return html.match(new RegExp(`<${tagName}\\b[^>]*>`, 'gi')) || [];
}

function getAttr(tag, attr) {
  const m = tag.match(new RegExp(`\\b${attr}\\s*=\\s*"([^"]*)"`, 'i'));
  return m ? m[1] : null;
}

test('required website files exist and are non-empty', () => {
  for (const rel of REQUIRED_FILES) {
    const abs = path.join(SITE_DIR, rel);
    assert.ok(fs.existsSync(abs), `Missing file: ${rel}`);
    assert.ok(fs.statSync(abs).isFile(), `Not a file: ${rel}`);
    assert.ok(fs.statSync(abs).size > 0, `Empty file: ${rel}`);
  }
});

test('all local ./ references exist on disk and no root-absolute / paths exist', () => {
  for (const page of ['index.html', '404.html']) {
    const html = readSite(page);
    const attrRe = /\b(href|src)\s*=\s*"([^"]+)"/gi;
    let m;
    while ((m = attrRe.exec(html)) !== null) {
      const [, kind, value] = m;
      assert.ok(!value.startsWith('/'), `${page}: forbidden root-absolute ${kind}="${value}"`);
      if (value.startsWith('./')) {
        const clean = value.split('?')[0].split('#')[0];
        const resolved = path.resolve(SITE_DIR, clean);
        assert.ok(resolved.startsWith(SITE_DIR + path.sep), `${page}: reference escapes website/: ${value}`);
        assert.ok(fs.existsSync(resolved), `${page}: missing local target ${value}`);
        assert.ok(fs.statSync(resolved).isFile(), `${page}: target is not a file ${value}`);
      }
    }
    for (const tag of findTags(html, 'script')) {
      const src = getAttr(tag, 'src');
      assert.ok(src && src.startsWith('./'), `${page}: script src must start with ./ (${src})`);
    }
    for (const tag of findTags(html, 'img')) {
      const src = getAttr(tag, 'src');
      assert.ok(src && src.startsWith('./'), `${page}: img src must start with ./ (${src})`);
    }
    for (const tag of findTags(html, 'link')) {
      const href = getAttr(tag, 'href');
      assert.ok(href && !href.startsWith('/'), `${page}: bad link href ${href}`);
      const rel = (getAttr(tag, 'rel') || '').toLowerCase();
      if (rel === 'stylesheet' && !href.startsWith('https://')) {
        assert.ok(href.startsWith('./'), `${page}: local stylesheet must start with ./ (${href})`);
      }
    }
  }
});

test('index.html head metadata, canonical and OG tags are exact', () => {
  const html = readSite('index.html');
  assert.ok(/<html\b[^>]*lang="zh-CN"/.test(html), 'html lang must be zh-CN');
  assert.ok(
    html.includes('<title>奶娃快跑 · 官方下载 | Windows / Android / 网页版</title>'),
    'exact document title missing'
  );

  const metas = findTags(html, 'meta');
  const metaByName = (name) => metas.find((t) => getAttr(t, 'name') === name);
  const metaByProp = (prop) => metas.find((t) => getAttr(t, 'property') === prop);

  assert.ok(metaByName('description'), 'meta description missing');
  assert.ok(getAttr(metaByName('description'), 'content').length >= 30, 'meta description too short');
  assert.equal(getAttr(metaByName('theme-color'), 'content'), '#173632');
  assert.ok(metaByProp('og:title') && getAttr(metaByProp('og:title'), 'content').length > 0);
  assert.ok(metaByProp('og:description') && getAttr(metaByProp('og:description'), 'content').length > 0);
  assert.ok(metaByProp('og:type') && getAttr(metaByProp('og:type'), 'content').length > 0);
  assert.equal(getAttr(metaByProp('og:url'), 'content'), SITE_ORIGIN);
  assert.equal(getAttr(metaByProp('og:image'), 'content'), OG_IMAGE);

  const links = findTags(html, 'link');
  const canonical = links.find((t) => getAttr(t, 'rel') === 'canonical');
  assert.ok(canonical, 'canonical link missing');
  assert.equal(getAttr(canonical, 'href'), SITE_ORIGIN);

  const css = links.find((t) => getAttr(t, 'href') && getAttr(t, 'href').startsWith('./style.css'));
  assert.ok(css, 'local style.css link missing');
  assert.match(getAttr(css, 'href'), /^\.\/style\.css\?v=[\w.-]+$/);

  const icon = links.find((t) => getAttr(t, 'rel') && getAttr(t, 'rel').includes('icon'));
  assert.ok(icon, 'icon link missing');
  assert.equal(getAttr(icon, 'href'), './assets/icon.svg');

  const fontPreload = links.find((t) => getAttr(t, 'rel') === 'preload' && getAttr(t, 'href') === './assets/fonts/zcool-kuaile.woff2');
  assert.ok(fontPreload, 'self-hosted font preload missing');
  assert.equal(getAttr(fontPreload, 'as'), 'font');
  assert.ok(!links.some((t) => (getAttr(t, 'href') || '').includes('fonts.googleapis.com')), 'Google Fonts link must be removed');

  const scripts = findTags(html, 'script');
  const appScript = scripts.find((t) => /^\.\/app\.js\?v=[\w.-]+$/.test(getAttr(t, 'src') || ''));
  assert.ok(appScript, 'versioned ./app.js script missing');
  assert.ok(/\bdefer\b/.test(appScript), 'app.js script must have defer');
  const motionScript = scripts.find((t) => /^\.\/motion\.js\?v=[\w.-]+$/.test(getAttr(t, 'src') || ''));
  assert.ok(motionScript, 'versioned ./motion.js script missing');
  assert.ok(/\bdefer\b/.test(motionScript), 'motion.js script must have defer');
  const srcs = scripts.map((t) => getAttr(t, 'src') || '');
  const order = ['gsap.min.js', 'ScrollTrigger.min.js', 'lenis.min.js', 'app.js', 'motion.js'].map((name) => srcs.findIndex((s) => s.includes(name)));
  assert.ok(order.every((i) => i >= 0), `missing vendor scripts: ${JSON.stringify(srcs)}`);
  assert.deepEqual(order.slice().sort((a, b) => a - b), order, 'motion scripts must load in gsap → ScrollTrigger → lenis → app → motion order');

  assert.ok(!/\son[a-z]+\s*=/i.test(html), 'inline on* event attributes are forbidden');
});

test('simplified single-page structure keeps only core sections', () => {
  const html = readSite('index.html');
  const css = readSite('style.css');
  const ids = new Set();
  for (const m of html.matchAll(/\bid\s*=\s*"([^"]+)"/g)) ids.add(m[1]);

  for (const id of [
    'download', 'shots', 'updates', 'faq',
    'live-version-pill', 'header-version-text', 'header-source-label',
    'source-pill', 'source-pill-text', 'release-status-line',
    'win-meta-hero', 'android-meta-hero', 'hero-shot-img',
    'release-list', 'release-feed-status', 'card-windows', 'card-android',
    'ua-hint', 'release-date',
  ]) {
    assert.ok(ids.has(id), `Missing id="${id}"`);
  }

  assert.ok(html.includes(`href="${ONLINE_PLAY_URL}"`), 'online play URL missing');
  for (const id of ['scroll-progress-bar', 'film-track', 'film-index', 'film-progress']) {
    assert.ok(ids.has(id), `Missing motion id="${id}"`);
  }
  assert.ok(html.includes('data-reveal'), 'scroll reveal attributes missing');
  assert.ok(html.includes('data-chapter-dot="shots"'), 'chapter rail missing');
  assert.equal((html.match(/<section\b/gi) || []).length, 6, 'site should stay a simple 6-section page');
  assert.equal((html.match(/<details\b/gi) || []).length, 3, 'FAQ should stay at 3 concise entries');
  assert.ok(!html.includes('qr-site.svg'), 'QR card should stay removed in simplified layout');
  assert.ok(!html.includes('mobile-nav') && !html.includes('nav-toggle'), 'mobile nav toggle should stay removed');
  assert.ok(!html.includes('shot-tabs') && !html.includes('shot-tab'), 'shot carousel tabs should stay removed');
  assert.ok(html.includes('data-sha-copy="windows"'), 'SHA copy buttons should remain available');

  const htmlKb = Buffer.byteLength(html, 'utf8') / 1024;
  const cssKb = Buffer.byteLength(css, 'utf8') / 1024;
  assert.ok(htmlKb < 32, `index.html should stay lean (<32KB), got ${htmlKb.toFixed(1)}KB`);
  assert.ok(cssKb < 26, `style.css should stay lean (<26KB), got ${cssKb.toFixed(1)}KB`);
  assert.ok(css.includes('url("./assets/fonts/zcool-kuaile.woff2")'), 'self-hosted @font-face missing');
  assert.ok(!/fonts\.(googleapis|gstatic)\.com/.test(css), 'style.css must not reference Google Fonts');
});

test('static download hrefs always point to GitHub releases page (never latest/download)', () => {
  const html = readSite('index.html');
  const appJs = readSite('app.js');
  assert.ok(!html.includes('latest/download'), 'HTML must not contain latest/download');
  assert.ok(!appJs.includes('latest/download'), 'app.js must not contain latest/download');

  const anchors = findTags(html, 'a');
  const winAnchors = anchors.filter((t) => getAttr(t, 'data-dl') === 'windows');
  const androidAnchors = anchors.filter((t) => getAttr(t, 'data-dl') === 'android');
  assert.ok(winAnchors.length >= 2, 'Expected hero + card Windows download anchors');
  assert.ok(androidAnchors.length >= 2, 'Expected hero + card Android download anchors');
  for (const a of [...winAnchors, ...androidAnchors]) {
    assert.equal(getAttr(a, 'href'), RELEASES_URL, `Static download href must be ${RELEASES_URL}`);
  }
  for (const plat of ['windows', 'android']) {
    assert.ok(html.includes(`data-sha-row="${plat}"`), `SHA row missing for ${plat}`);
    assert.ok(html.includes(`data-sha-prefix="${plat}"`), `SHA prefix target missing for ${plat}`);
    assert.ok(html.includes(`data-sha-copy="${plat}"`), `SHA copy button missing for ${plat}`);
    assert.ok(html.includes(`data-sha-note="${plat}"`), `SHA note missing for ${plat}`);
  }
  assert.ok(html.includes('data-web-version') && html.includes('data-ver-target'), 'version targets missing');
});

test('app.js uses safe DOM APIs, dual channels and strict URL binding', () => {
  const appJs = readSite('app.js');
  assert.ok(!appJs.includes('innerHTML'), 'app.js must not contain innerHTML');
  assert.ok(appJs.includes('https://raw.githubusercontent.com/Chhhhhhhhhhhhhhh/naiwa-run/release-meta/update.json'), 'raw update.json URL missing');
  assert.ok(appJs.includes('./data/update.json'), 'local update.json URL missing');
  assert.ok(appJs.includes('https://raw.githubusercontent.com/Chhhhhhhhhhhhhhh/naiwa-run/release-meta/releases.json'), 'raw releases.json URL missing');
  assert.ok(appJs.includes('./data/releases.json'), 'local releases.json URL missing');
  assert.ok(appJs.includes('naiwa-site-manifest-cache'), 'localStorage cache key missing');
  assert.ok(appJs.includes('AbortController'), 'AbortController timeout missing');
  assert.ok(appJs.includes('no-cache'), 'cache no-cache missing');
  assert.ok(appJs.includes('https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/download/'), 'strict release download prefix missing');
  assert.ok(appJs.includes('NaiwaRun-Setup.exe'), 'strict Windows filename check missing');
  assert.ok(appJs.includes('NaiwaRun.apk'), 'strict Android filename check missing');
  assert.ok(appJs.includes('1000000') || appJs.includes('1_000_000'), 'size > 1_000_000 check missing');
  assert.ok(appJs.includes('textContent') && appJs.includes('createElement'), 'safe DOM builders expected');
  assert.ok(appJs.includes('离线 · 点按钮前往发布页下载'), 'offline fallback status message missing');
  assert.ok(appJs.includes('naiwa-site-releases-updated'), 'app.js must notify motion layer after release list render');
});

test('cinematic scroll motion layer is vendored locally and accessible', () => {
  const html = readSite('index.html');
  const css = readSite('style.css');
  const motionJs = readSite('motion.js');
  assert.ok(motionJs.includes("matchMedia('(prefers-reduced-motion: reduce)')"), 'reduced-motion guard missing');
  assert.ok(motionJs.includes('gsap.registerPlugin(ScrollTrigger)'), 'ScrollTrigger registration missing');
  assert.ok(motionJs.includes('new window.Lenis'), 'Lenis smooth scroll init missing');
  assert.ok(motionJs.includes('containerAnimation: tween'), 'pinned horizontal film strip missing');
  assert.ok(motionJs.includes('splitChars'), 'kinetic headline split missing');
  assert.ok(motionJs.includes('naiwa-site-releases-updated'), 'dynamic release reveal listener missing');
  assert.ok(motionJs.includes('motion-ready') && motionJs.includes("classList.remove('motion-ready')"), 'motion fallback cleanup missing');
  assert.ok(css.includes('.motion-ready [data-reveal]:not(.is-revealed)'), 'reveal initial state guard missing');
  assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'), 'CSS reduced-motion fallback missing');
  assert.ok(html.includes('class="cine-grain"') && html.includes('class="chapter-rail"'), 'cinematic overlays missing');
  const gsap = readSite('vendor/gsap.min.js');
  const st = readSite('vendor/ScrollTrigger.min.js');
  const lenis = readSite('vendor/lenis.min.js');
  assert.ok(gsap.length > 50000 && st.length > 30000 && lenis.length > 15000, 'vendor bundles look truncated');
  assert.ok(readSite('vendor/LENIS-LICENSE.txt').includes('MIT License'), 'Lenis MIT license missing');
  assert.ok(readSite('vendor/GSAP-LICENSE.txt').includes('Standard License'), 'GSAP license note missing');
});

test('data JSON files follow schema and font license is bundled', () => {
  const update = JSON.parse(readSite('data/update.json'));
  assert.equal(update.schema, 1);
  assert.match(update.version, /^\d+\.\d+\.\d+$/);
  assert.equal(update.tag, 'v' + update.version);
  assert.equal(update.windows.fileName, 'NaiwaRun-Setup.exe');
  assert.equal(update.android.fileName, 'NaiwaRun.apk');
  assert.match(update.windows.sha256, /^[0-9a-f]{64}$/);
  assert.match(update.android.sha256, /^[0-9a-f]{64}$/);
  assert.ok(Number.isSafeInteger(update.windows.size) && update.windows.size > 1000000);
  assert.ok(Number.isSafeInteger(update.android.size) && update.android.size > 1000000);

  const rel = JSON.parse(readSite('data/releases.json'));
  assert.equal(typeof rel.updatedAt, 'string');
  assert.ok(Array.isArray(rel.releases) && rel.releases.length >= 4);
  for (const r of rel.releases) {
    assert.equal(typeof r.tag, 'string');
    assert.equal(typeof r.publishedAt, 'string');
    assert.ok(!r.draft, `Draft release must not be in initial data: ${r.tag}`);
  }

  const ofl = readSite('assets/fonts/OFL.txt');
  assert.ok(ofl.includes('SIL Open Font License'), 'OFL license text missing');
  const font = fs.readFileSync(path.join(SITE_DIR, 'assets/fonts/zcool-kuaile.woff2'));
  assert.ok(font.length > 20000, 'font subset suspiciously small');
  assert.equal(font.subarray(0, 4).toString('ascii'), 'wOF2', 'font must be WOFF2');
});
