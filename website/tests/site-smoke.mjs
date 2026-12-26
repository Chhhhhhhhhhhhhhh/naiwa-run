import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE_ORIGIN = 'https://waitaoxiao985.github.io/naiwa-run-official/';
const OG_IMAGE = 'https://waitaoxiao985.github.io/naiwa-run-official/assets/og-cover.webp';
const RELEASES_URL = 'https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases';

const REQUIRED_FILES = [
  'index.html',
  'style.css',
  'app.js',
  '404.html',
  'data/update.json',
  'data/releases.json',
  'data/site-meta.json',
  'assets/icon.svg',
  'assets/qr-site.svg',
  'assets/og-cover.webp',
  'assets/shots/director-hero.webp',
  'assets/shots/event-parcel.webp',
  'assets/shots/event-lowgrav.webp',
  'assets/shots/event-quiz.webp',
  'assets/shots/draft-cards.webp',
  'assets/shots/ghost-race.webp',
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
        assert.ok(
          resolved.startsWith(SITE_DIR + path.sep),
          `${page}: reference escapes website/: ${value}`
        );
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
      const id = getAttr(tag, 'id');
      if (rel === 'stylesheet' && id !== 'font-zcool' && !href.startsWith('https://')) {
        assert.ok(href.startsWith('./'), `${page}: local stylesheet must start with ./ (${href})`);
      }
    }
  }
});

test('index.html head metadata, canonical and OG tags are exact', () => {
  const html = readSite('index.html');
  assert.ok(/<html\b[^>]*lang="zh-CN"/.test(html), 'html lang must be zh-CN');
  assert.ok(
    html.includes('<title>奶娃快跑 · 导演狂欢版官网 | Windows / Android 下载</title>'),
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
  assert.equal(getAttr(css, 'href'), './style.css?v=1.7.0');

  const icon = links.find((t) => getAttr(t, 'rel') && getAttr(t, 'rel').includes('icon'));
  assert.ok(icon, 'icon link missing');
  assert.equal(getAttr(icon, 'href'), './assets/icon.svg');

  const font = links.find((t) => getAttr(t, 'id') === 'font-zcool');
  assert.ok(font, 'font-zcool link missing');
  assert.equal(getAttr(font, 'rel'), 'stylesheet');
  assert.equal(getAttr(font, 'media'), 'print');
  assert.ok(getAttr(font, 'href').startsWith('https://fonts.googleapis.com/'));

  const scripts = findTags(html, 'script');
  const appScript = scripts.find((t) => getAttr(t, 'src') === './app.js?v=1.7.0');
  assert.ok(appScript, 'script src="./app.js?v=1.7.0" missing');
  assert.ok(/\bdefer\b/.test(appScript), 'app.js script must have defer');

  assert.ok(!/\son[a-z]+\s*=/i.test(html), 'inline on* event attributes are forbidden');
});

test('required anchor ids, controls and details count', () => {
  const html = readSite('index.html');
  const ids = new Set();
  for (const m of html.matchAll(/\bid\s*=\s*"([^"]+)"/g)) ids.add(m[1]);

  for (const id of [
    'download',
    'features',
    'updates',
    'faq',
    'live-version-pill',
    'win-meta-hero',
    'android-meta-hero',
    'hero-shot-img',
    'release-list',
    'font-zcool',
    'nav-toggle',
  ]) {
    assert.ok(ids.has(id), `Missing id="${id}"`);
  }

  assert.ok(html.includes('href="https://chhhhhhhhhhhhhhh.github.io/naiwa-run/"'), 'online play URL missing');
  assert.ok(html.includes('src="./assets/qr-site.svg"'), 'QR image reference missing');
  const detailsCount = (html.match(/<details\b/gi) || []).length;
  assert.ok(detailsCount >= 7, `Expected at least 7 <details> blocks, got ${detailsCount}`);

  const navToggle = findTags(html, 'button').find((t) => getAttr(t, 'id') === 'nav-toggle');
  assert.equal(getAttr(navToggle, 'aria-expanded'), 'false');

  for (const marker of ['0m', '放学路口', '420m', '异变街口', '800m', '祝福站', '一路更新']) {
    assert.ok(html.includes(marker), `Milestone marker missing: ${marker}`);
  }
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
});

test('app.js uses safe DOM APIs, dual channels and strict URL binding', () => {
  const appJs = readSite('app.js');
  assert.ok(!appJs.includes('innerHTML'), 'app.js must not contain innerHTML');
  assert.ok(
    appJs.includes('https://raw.githubusercontent.com/Chhhhhhhhhhhhhhh/naiwa-run/release-meta/update.json'),
    'raw update.json URL missing'
  );
  assert.ok(appJs.includes('./data/update.json'), 'local update.json URL missing');
  assert.ok(
    appJs.includes('https://raw.githubusercontent.com/Chhhhhhhhhhhhhhh/naiwa-run/release-meta/releases.json'),
    'raw releases.json URL missing'
  );
  assert.ok(appJs.includes('./data/releases.json'), 'local releases.json URL missing');
  assert.ok(appJs.includes('naiwa-site-manifest-cache'), 'localStorage cache key missing');
  assert.ok(appJs.includes('AbortController'), 'AbortController timeout missing');
  assert.ok(appJs.includes('no-cache'), 'cache no-cache missing');
  assert.ok(
    appJs.includes('https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/download/'),
    'strict release download prefix missing'
  );
  assert.ok(appJs.includes('NaiwaRun-Setup.exe'), 'strict Windows filename check missing');
  assert.ok(appJs.includes('NaiwaRun.apk'), 'strict Android filename check missing');
  assert.ok(appJs.includes('1000000') || appJs.includes('1_000_000'), 'size > 1_000_000 check missing');
  assert.ok(appJs.includes('textContent') && appJs.includes('createElement'), 'safe DOM builders expected');
  assert.ok(appJs.includes('离线 · 点按钮前往发布页下载'), 'offline fallback status message missing');
});

test('data JSON files follow schema and use sample flag / real history correctly', () => {
  const update = JSON.parse(readSite('data/update.json'));
  assert.equal(update.schema, 1);
  assert.equal(update.sample, true);
  assert.equal(update.version, '1.7.0');
  assert.equal(update.versionCode, 1007000);
  assert.equal(update.tag, 'v1.7.0');
  assert.equal(update.windows.fileName, 'NaiwaRun-Setup.exe');
  assert.equal(update.android.fileName, 'NaiwaRun.apk');
  assert.equal(
    update.windows.url,
    'https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/download/v1.7.0/NaiwaRun-Setup.exe'
  );
  assert.equal(
    update.android.url,
    'https://github.com/Chhhhhhhhhhhhhhh/naiwa-run/releases/download/v1.7.0/NaiwaRun.apk'
  );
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
  assert.ok(!rel.releases.some((r) => r.tag === 'v1.7.0'), 'Do not fabricate v1.7.0 in initial release log');

  const qr = readSite('assets/qr-site.svg');
  assert.ok(qr.includes('<svg'), 'QR must be an SVG file');
  assert.ok(/#173632/i.test(qr), 'QR must use dark color #173632');
  assert.ok(/#FFF4D8/i.test(qr), 'QR must use light color #FFF4D8');
});
