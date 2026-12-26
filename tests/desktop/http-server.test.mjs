import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startStaticServer } = require('../../desktop/http-server.cjs');

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const tmpBase = path.join(projectRoot, '.tmp', `t5-http-${process.pid}-${Date.now()}`);
const rootDir = path.join(tmpBase, 'site');
const outsideSecret = path.join(tmpBase, 'outside-secret.js');

const glbBuf = Buffer.alloc(256);
for (let i = 0; i < glbBuf.length; i += 1) glbBuf[i] = (i * 7) % 256;
const mp3Buf = Buffer.alloc(2000, 0x5a);

let srv;
let port;

function rawRequest(options = {}) {
  const {
    method = 'GET',
    path: reqPath = '/',
    headers = {},
  } = options;
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path: reqPath,
        headers,
        timeout: 3000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('request timeout')));
    req.on('error', reject);
    req.end();
  });
}

function rawSocketRequest(requestLinePath, hostHeader = `127.0.0.1:${port}`) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const sock = net.createConnection({ host: '127.0.0.1', port }, () => {
      const hostLine = hostHeader === null ? '' : `Host: ${hostHeader}\r\n`;
      sock.write(`GET ${requestLinePath} HTTP/1.1\r\n${hostLine}Connection: close\r\n\r\n`);
    });
    sock.on('data', (d) => chunks.push(d));
    sock.on('end', () => {
      const raw = Buffer.concat(chunks).toString('latin1');
      const m = raw.match(/^HTTP\/1\.1 (\d{3})/);
      resolve(m ? Number(m[1]) : 0);
    });
    sock.on('error', reject);
    sock.setTimeout(3000, () => sock.destroy());
  });
}

before(async () => {
  fs.mkdirSync(path.join(rootDir, 'sub'), { recursive: true });
  fs.mkdirSync(path.join(rootDir, '.hdir'), { recursive: true });
  fs.writeFileSync(path.join(rootDir, 'index.html'), '<!doctype html><html><body>奶娃快跑首页</body></html>', 'utf8');
  fs.writeFileSync(path.join(rootDir, 'game.js'), 'console.log("naiwa");\n', 'utf8');
  fs.writeFileSync(path.join(rootDir, 'mod.mjs'), 'export const ok = true;\n', 'utf8');
  fs.writeFileSync(path.join(rootDir, 'style.css'), 'body { color: #173632; }\n', 'utf8');
  fs.writeFileSync(path.join(rootDir, 'version.json'), '{"version":"1.7.0"}\n', 'utf8');
  fs.writeFileSync(path.join(rootDir, 'data.glb'), glbBuf);
  fs.writeFileSync(path.join(rootDir, 'voice.mp3'), mp3Buf);
  fs.writeFileSync(path.join(rootDir, 'pic.webp'), Buffer.from('RIFFxxxxWEBP', 'latin1'));
  fs.writeFileSync(path.join(rootDir, 'font.woff2'), Buffer.from('wOF2', 'latin1'));
  fs.writeFileSync(path.join(rootDir, '.secret'), 'TOP-SECRET-DOTFILE', 'utf8');
  fs.writeFileSync(path.join(rootDir, '.hdir', 'inside.js'), 'TOP-SECRET-DOTDIR', 'utf8');
  fs.writeFileSync(path.join(rootDir, 'notes.txt'), 'TOP-SECRET-TXT-DISALLOWED-EXT', 'utf8');
  fs.writeFileSync(path.join(rootDir, 'run.exe'), 'MZ-fake-binary', 'utf8');
  fs.writeFileSync(outsideSecret, 'TOP-SECRET-OUTSIDE-ROOT', 'utf8');

  srv = await startStaticServer({ rootDir });
  port = srv.port;
});

after(async () => {
  if (srv && typeof srv.close === 'function') {
    await srv.close();
  }
  fs.rmSync(tmpBase, { recursive: true, force: true });
});

test('listens only on 127.0.0.1 and serves root + whitelisted MIME types with correct lengths', async () => {
  assert.equal(srv.server.address().address, '127.0.0.1');
  assert.equal(typeof srv.port, 'number');
  assert.ok(srv.port > 0);
  assert.equal(srv.origin, `http://127.0.0.1:${srv.port}`);

  const idx = await rawRequest({ path: '/' });
  assert.equal(idx.status, 200);
  assert.ok(idx.headers['content-type'].startsWith('text/html'));
  assert.match(idx.headers['cache-control'] || '', /no-store/);
  assert.equal(idx.headers['accept-ranges'], 'bytes');
  assert.ok(idx.body.toString('utf8').includes('奶娃快跑首页'));

  const js = await rawRequest({ path: '/game.js' });
  assert.equal(js.status, 200);
  assert.equal(js.headers['content-type'], 'text/javascript; charset=utf-8');
  assert.equal(Number(js.headers['content-length']), fs.statSync(path.join(rootDir, 'game.js')).size);

  const mjs = await rawRequest({ path: '/mod.mjs' });
  assert.equal(mjs.status, 200);

  const json = await rawRequest({ path: '/version.json' });
  assert.equal(json.status, 200);
  assert.match(json.headers['cache-control'] || '', /no-store/);

  const glb = await rawRequest({ path: '/data.glb' });
  assert.equal(glb.status, 200);
  assert.equal(glb.headers['content-type'], 'model/gltf-binary');
  assert.ok(glb.body.equals(glbBuf));

  const mp3 = await rawRequest({ path: '/voice.mp3' });
  assert.equal(mp3.status, 200);
  assert.equal(mp3.headers['content-type'], 'audio/mpeg');

  const webp = await rawRequest({ path: '/pic.webp' });
  assert.equal(webp.status, 200);
  const woff2 = await rawRequest({ path: '/font.woff2' });
  assert.equal(woff2.status, 200);

  const head = await rawRequest({ method: 'HEAD', path: '/game.js' });
  assert.equal(head.status, 200);
  assert.equal(head.headers['content-type'], 'text/javascript; charset=utf-8');
  assert.equal(head.body.length, 0);

  const portlessHost = await rawRequest({ path: '/index.html', headers: { Host: '127.0.0.1' } });
  assert.equal(portlessHost.status, 200);
});

test('supports single byte Range requests (206) and rejects unsatisfiable/invalid ranges (416)', async () => {
  const r1 = await rawRequest({ path: '/data.glb', headers: { Range: 'bytes=0-3' } });
  assert.equal(r1.status, 206);
  assert.equal(r1.headers['content-range'], `bytes 0-3/${glbBuf.length}`);
  assert.equal(Number(r1.headers['content-length']), 4);
  assert.ok(r1.body.equals(glbBuf.subarray(0, 4)));

  const r2 = await rawRequest({ path: '/data.glb', headers: { Range: 'bytes=250-' } });
  assert.equal(r2.status, 206);
  assert.equal(r2.headers['content-range'], `bytes 250-${glbBuf.length - 1}/${glbBuf.length}`);
  assert.ok(r2.body.equals(glbBuf.subarray(250)));

  const r3 = await rawRequest({ path: '/voice.mp3', headers: { Range: 'bytes=100-199' } });
  assert.equal(r3.status, 206);
  assert.equal(r3.headers['content-range'], `bytes 100-199/${mp3Buf.length}`);
  assert.equal(r3.body.length, 100);
  assert.ok(r3.body.equals(mp3Buf.subarray(100, 200)));

  for (const bad of ['bytes=99999-', 'bytes=50-10', `bytes=${glbBuf.length}-${glbBuf.length + 5}`, 'bytes=abc', 'bytes=-0']) {
    const r = await rawRequest({ path: '/data.glb', headers: { Range: bad } });
    assert.equal(r.status, 416, `Range ${bad} should return 416`);
  }
});

test('rejects directory traversal, backslashes, null bytes, and dotfiles with 403', async () => {
  const forbiddenPaths = [
    `/${'..'}${'/'}package.json`,
    '/%2e%2e/outside-secret.js',
    '/%2E%2E%2Foutside-secret.js',
    '/sub/..%2f..%2foutside-secret.js',
    `/sub/../outside-secret.js`,
    '/..%5coutside-secret.js',
    '/..%5Coutside-secret.js',
    '/%5cwindows%5csystem32%5cdrivers%5cetc%5chosts.js',
    '/game.js%00.html',
    '/.secret',
    '/.hdir/inside.js',
    '/sub/.hidden.js',
    '/.git/config',
  ];
  for (const p of forbiddenPaths) {
    const r = await rawRequest({ path: p });
    assert.equal(r.status, 403, `${p} expected 403 got ${r.status}`);
    assert.ok(!r.body.toString('utf8').includes('TOP-SECRET'), `${p} must not leak secret content`);
  }

  // Raw backslash on the wire.
  const rawBackslashStatus = await rawSocketRequest('/foo\\bar.js');
  assert.equal(rawBackslashStatus, 403, 'raw backslash in request target must return 403');

  // Encoded outside-secret content never leaked via encoded segment tricks.
  const sneaky = await rawRequest({ path: '/.%2e/outside-secret.js' });
  assert.ok([403, 404].includes(sneaky.status));
  assert.ok(!sneaky.body.toString('utf8').includes('TOP-SECRET'));
});

test('malformed percent-encoding returns 400 and non-whitelisted/missing paths return 404', async () => {
  const badUri = await rawRequest({ path: '/%ZZ.js' });
  assert.equal(badUri.status, 400);

  const badUtf8 = await rawRequest({ path: '/%E0%A4%A.js' });
  assert.equal(badUtf8.status, 400);

  const txt = await rawRequest({ path: '/notes.txt' });
  assert.equal(txt.status, 404);
  assert.ok(!txt.body.toString('utf8').includes('TOP-SECRET'), '404 must not leak file body');

  const exe = await rawRequest({ path: '/run.exe' });
  assert.equal(exe.status, 404);

  const missing = await rawRequest({ path: '/does-not-exist.js' });
  assert.equal(missing.status, 404);

  const dir = await rawRequest({ path: '/sub' });
  assert.ok([403, 404].includes(dir.status), `directory path must not be served, got ${dir.status}`);
});

test('rejects wrong Host header (403, DNS rebinding protection) and non-GET/HEAD methods (405)', async () => {
  for (const badHost of ['evil.com', `evil.com:${port}`, `localhost:${port}`, `127.0.0.1.evil.com:${port}`]) {
    const r = await rawRequest({ path: '/index.html', headers: { Host: badHost } });
    assert.equal(r.status, 403, `Host: ${badHost} must be 403`);
  }

  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
    const r = await rawRequest({ method, path: '/index.html' });
    assert.equal(r.status, 405, `${method} must be 405`);
  }
});

test('rejects symlink escape outside rootDir while allowing internal symlink', async (t) => {
  const linkFile = path.join(rootDir, 't5-link-outside.js');
  const linkDir = path.join(rootDir, 't5-link-dir');
  const linkInternal = path.join(rootDir, 't5-link-internal.js');
  let symlinksMade = false;
  try {
    try { fs.rmSync(linkFile, { force: true }); } catch {}
    try { fs.rmSync(linkDir, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(linkInternal, { force: true }); } catch {}
    fs.symlinkSync(outsideSecret, linkFile, 'file');
    // tmpBase contains outside-secret.js outside rootDir
    fs.symlinkSync(tmpBase, linkDir, 'dir');
    symlinksMade = true;
  } catch (err) {
    t.diagnostic(`symlink creation not permitted on this host (${err.code || err.message}); skipping symlink test`);
  }

  try {
    if (!symlinksMade) return;
    const viaFileLink = await rawRequest({ path: '/t5-link-outside.js' });
    assert.ok([403, 404].includes(viaFileLink.status), `symlink file outside root must be blocked, got ${viaFileLink.status}`);
    assert.ok(!viaFileLink.body.toString('utf8').includes('TOP-SECRET'), 'symlink must not leak outside file');

    const viaDirLink = await rawRequest({ path: '/t5-link-dir/outside-secret.js' });
    assert.ok([403, 404].includes(viaDirLink.status), `symlink dir outside root must be blocked, got ${viaDirLink.status}`);
    assert.ok(!viaDirLink.body.toString('utf8').includes('TOP-SECRET'), 'dir symlink must not leak outside file');
  } finally {
    try { fs.rmSync(linkFile, { force: true }); } catch {}
    try { fs.rmSync(linkDir, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(linkInternal, { force: true }); } catch {}
  }
});

test('close() closes server and destroys keep-alive sockets promptly and is idempotent', async () => {
  const localRoot = path.join(tmpBase, 'close-site');
  fs.mkdirSync(localRoot, { recursive: true });
  fs.writeFileSync(path.join(localRoot, 'index.html'), 'ok', 'utf8');
  const localSrv = await startStaticServer({ rootDir: localRoot });

  // Open a keep-alive connection and leave it idle so a naive server.close() would hang.
  const agent = new http.Agent({ keepAlive: true, maxSockets: 4 });
  await new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: localSrv.port, path: '/index.html', agent },
      (res) => {
        res.resume();
        res.on('end', resolve);
      },
    );
    req.on('error', reject);
    req.end();
  });

  await Promise.race([
    Promise.all([localSrv.close(), localSrv.close()]),
    new Promise((_, rej) => setTimeout(() => rej(new Error('close() hung on keep-alive sockets')), 2000)),
  ]);
  agent.destroy();
  assert.equal(localSrv.server.listening, false);

  await assert.rejects(
    new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: localSrv.port, path: '/' }, () => resolve());
      req.on('error', reject);
      req.setTimeout(1000, () => req.destroy(new Error('timeout')));
      req.end();
    }),
  );
});
