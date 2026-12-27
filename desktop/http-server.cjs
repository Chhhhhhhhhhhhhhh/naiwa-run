'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const EXT_WHITELIST = new Set(Object.keys(MIME_TYPES));

function sendEmpty(res, status, extraHeaders = {}) {
  if (res.writableEnded) return;
  res.writeHead(status, {
    'Content-Length': '0',
    ...extraHeaders,
  });
  res.end();
}

function isValidLoopbackHost(hostHeader) {
  const host = String(hostHeader || '');
  return /^127\.0\.0\.1(?::\d+)?$/.test(host);
}

function parseSingleRange(rangeHeader, size) {
  const raw = String(rangeHeader || '').trim();
  const m = /^bytes=(\d*)-(\d*)$/.exec(raw);
  if (!m) return null;
  if (m[1] === '' && m[2] === '') return null;
  if (size <= 0) return null;

  let start;
  let end;
  if (m[1] === '') {
    const suffixLength = Number(m[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return null;
    start = Math.max(0, size - suffixLength);
    end = size - 1;
  } else {
    start = Number(m[1]);
    if (!Number.isSafeInteger(start) || start < 0 || start >= size) return null;
    if (m[2] === '') {
      end = size - 1;
    } else {
      end = Number(m[2]);
      if (!Number.isSafeInteger(end) || end < start) return null;
      end = Math.min(end, size - 1);
    }
  }
  return { start, end };
}

async function startStaticServer({ rootDir, port: preferredListenPort } = {}) {
  if (!rootDir || typeof rootDir !== 'string') {
    throw new Error('startStaticServer requires rootDir');
  }

  const root = path.resolve(rootDir);
  const rootPrefix = root.endsWith(path.sep) ? root : root + path.sep;
  let realRoot = root;
  try {
    realRoot = await fs.promises.realpath(root);
  } catch {
    realRoot = root;
  }
  const realRootPrefix = realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep;
  const sockets = new Set();
  let closePromise = null;

  async function handleRequest(req, res) {
    if (!isValidLoopbackHost(req.headers.host)) {
      sendEmpty(res, 403);
      return;
    }

    const method = String(req.method || '').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      sendEmpty(res, 405, { Allow: 'GET, HEAD' });
      return;
    }

    const rawUrl = String(req.url || '/');
    const qIdx = rawUrl.search(/[?#]/);
    const rawPath = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;

    if (rawPath.includes('\\') || rawPath.includes('\0') || /%00/i.test(rawPath)) {
      sendEmpty(res, 403);
      return;
    }

    let decodedPath;
    try {
      decodedPath = decodeURIComponent(rawPath);
    } catch {
      sendEmpty(res, 400);
      return;
    }

    if (decodedPath.includes('\0') || decodedPath.includes('\\')) {
      sendEmpty(res, 403);
      return;
    }

    const segments = decodedPath.split('/');
    for (const seg of segments) {
      if (seg === '..' || seg.startsWith('.')) {
        sendEmpty(res, 403);
        return;
      }
    }

    const relativePath = decodedPath === '/' || decodedPath === '' ? 'index.html' : decodedPath.replace(/^\/+/, '');
    const resolved = path.resolve(root, relativePath);
    if (!resolved.startsWith(rootPrefix)) {
      sendEmpty(res, 403);
      return;
    }

    const ext = path.extname(resolved).toLowerCase();
    if (!EXT_WHITELIST.has(ext)) {
      sendEmpty(res, 404);
      return;
    }

    let realTarget;
    try {
      realTarget = await fs.promises.realpath(resolved);
    } catch {
      sendEmpty(res, 404);
      return;
    }
    // Both realRoot and realTarget come from realpath (consistent casing / long names on Windows).
    if (realTarget !== realRoot && !realTarget.startsWith(realRootPrefix)) {
      sendEmpty(res, 403);
      return;
    }

    let stat;
    try {
      stat = await fs.promises.stat(realTarget);
    } catch {
      sendEmpty(res, 404);
      return;
    }
    if (!stat.isFile()) {
      sendEmpty(res, 404);
      return;
    }

    const size = stat.size;
    const baseHeaders = {
      'Content-Type': MIME_TYPES[ext],
      'Accept-Ranges': 'bytes',
    };
    if (ext === '.html' || ext === '.json') {
      baseHeaders['Cache-Control'] = 'no-store';
    }

    let status = 200;
    let start = 0;
    let end = size > 0 ? size - 1 : 0;

    if (req.headers.range !== undefined) {
      const range = parseSingleRange(req.headers.range, size);
      if (!range) {
        sendEmpty(res, 416, { ...baseHeaders, 'Content-Range': `bytes */${size}` });
        return;
      }
      status = 206;
      start = range.start;
      end = range.end;
      baseHeaders['Content-Range'] = `bytes ${start}-${end}/${size}`;
      baseHeaders['Content-Length'] = end - start + 1;
    } else {
      baseHeaders['Content-Length'] = size;
    }

    res.writeHead(status, baseHeaders);
    if (method === 'HEAD') {
      res.end();
      return;
    }

    const stream = fs.createReadStream(realTarget, status === 206 ? { start, end } : undefined);
    res.on('close', () => {
      stream.destroy();
    });
    stream.on('error', () => {
      res.destroy();
    });
    stream.pipe(res);
  }

  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch(() => {
      try {
        if (!res.headersSent) sendEmpty(res, 500);
        else res.destroy();
      } catch {
        res.destroy();
      }
    });
  });

  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  function close() {
    if (closePromise) return closePromise;
    closePromise = new Promise((resolve) => {
      try {
        for (const socket of sockets) socket.destroy();
        sockets.clear();
        if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
        server.close(() => resolve());
      } catch {
        resolve();
      }
    });
    return closePromise;
  }

  return new Promise((resolve, reject) => {
    const onStartupError = (err) => reject(err);
    server.once('error', onStartupError);
    const preferredPort = Number.isInteger(preferredListenPort) && preferredListenPort >= 1024 && preferredListenPort <= 65535 ? preferredListenPort : 0;
    server.listen(preferredPort, '127.0.0.1', () => {
      server.removeListener('error', onStartupError);
      // Never let an unexpected post-listen server error crash the main process.
      server.on('error', () => {});
      const address = server.address();
      const actualPort = address && typeof address === 'object' ? address.port : 0;
      resolve({
        origin: `http://127.0.0.1:${actualPort}`,
        port: actualPort,
        server,
        close,
      });
    });
  });
}

module.exports = { startStaticServer };
