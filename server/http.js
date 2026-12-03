// Small HTTP helpers: security headers, JSON responses, body reading,
// static files from an allowlist, admin auth.
import { createHash, timingSafeEqual } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, extname, relative, sep } from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

export const SECURITY_HEADERS = Object.freeze({
  'content-security-policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com",
    "img-src 'self' data:",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
  'cross-origin-opener-policy': 'same-origin',
});

export function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(body);
}

export function sendJson(res, status, data) {
  send(res, status, JSON.stringify(data), {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
}

export function readJsonBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    req.on('data', (chunk) => {
      if (tooLarge) return; // keep draining so the 413 can still be delivered
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        chunks.length = 0;
        reject(Object.assign(new Error('Body too large'), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) return;
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Body is not valid JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

/** Loads every file under `root` once; only these exact paths are ever served. */
export async function loadStatic(root) {
  const files = new Map();
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (TYPES[extname(entry.name)]) {
        const urlPath = `/${relative(root, full).split(sep).join('/')}`;
        const body = await readFile(full);
        const etag = `"${createHash('sha1').update(body).digest('base64url')}"`;
        files.set(urlPath, { body, etag, type: TYPES[extname(entry.name)] });
      }
    }
  }
  await walk(root);
  return files;
}

const sha = (value) => createHash('sha256').update(value).digest();

export function createAdminAuth(token, { maxFailures = 10, windowMs = 15 * 60_000, now = Date.now } = {}) {
  const enabled = typeof token === 'string' && token.length >= 24;
  const expected = enabled ? sha(token) : null;
  const failures = new Map();

  function prune() {
    if (failures.size < 1000) return;
    const t = now();
    for (const [ip, entry] of failures) if (t - entry.first > windowMs) failures.delete(ip);
  }

  function blocked(ip) {
    prune();
    const entry = failures.get(ip);
    if (!entry) return false;
    if (now() - entry.first > windowMs) {
      failures.delete(ip);
      return false;
    }
    return entry.count >= maxFailures;
  }

  function check(req, ip) {
    if (!enabled) return { ok: false, status: 503, error: 'Admin is turned off. Set ADMIN_TOKEN (24+ characters) on the server.' };
    if (blocked(ip)) return { ok: false, status: 429, error: 'Too many wrong tokens. Try again in 15 minutes.' };
    const header = req.headers.authorization ?? '';
    const given = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (given && timingSafeEqual(sha(given), expected)) {
      failures.delete(ip);
      return { ok: true };
    }
    const entry = failures.get(ip);
    failures.set(ip, entry ? { ...entry, count: entry.count + 1 } : { first: now(), count: 1 });
    return { ok: false, status: 401, error: 'Wrong admin token.' };
  }

  return { enabled, check };
}
