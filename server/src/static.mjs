// Serves the page. The files stay in memory: they are few and small.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { brotliCompressSync } from 'node:zlib';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

export const PAGE_HEADERS = {
  'content-security-policy':
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; " +
    "media-src 'self' blob: mediastream:; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  // Rooms and the owner's panel are nobody else's business. A robots.txt would only announce the addresses.
  'x-robots-tag': 'noindex, nofollow, noarchive',
  // The room link is the invite: it cannot leak to other sites.
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(self), microphone=(), geolocation=(), display-capture=()',
};

export function loadStatic(dir) {
  const files = new Map();
  const walk = (d, prefix) => {
    for (const name of readdirSync(d)) {
      const full = join(d, name);
      if (statSync(full).isDirectory()) walk(full, `${prefix}${name}/`);
      else if (TYPES[extname(name)]) {
        const body = readFileSync(full);
        const text = !/\.(png|ico|woff2)$/.test(name);
        files.set(prefix + name, {
          body,
          br: text && body.length > 600 ? brotliCompressSync(body) : null,
          type: TYPES[extname(name)],
          etag: `"${createHash('sha256').update(body).digest('base64url').slice(0, 20)}"`,
        });
      }
    }
  };
  walk(dir, '/');
  return files;
}

export function sendStatic(req, res, file) {
  const headers = { ...PAGE_HEADERS, 'content-type': file.type, etag: file.etag, 'cache-control': 'no-cache', vary: 'accept-encoding' };
  if (req.headers['if-none-match'] === file.etag) {
    res.writeHead(304, headers).end();
    return;
  }
  const br = file.br && /\bbr\b/.test(req.headers['accept-encoding'] ?? '');
  if (br) headers['content-encoding'] = 'br';
  const body = br ? file.br : file.body;
  res.writeHead(200, { ...headers, 'content-length': body.length });
  res.end(req.method === 'HEAD' ? undefined : body);
}
