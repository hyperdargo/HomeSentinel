// homesentinel: fallback/status page for the home-server sites.
// Zero dependencies; needs Node 20+.
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createConfigStore } from './config.js';
import { createMonitor } from './checker.js';
import { computeVerdict, announcementsFor } from './verdict.js';
import { send, sendJson, readJsonBody, loadStatic, createAdminAuth } from './http.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = Number(process.env.PORT ?? 8099);
const HOST = process.env.HOST ?? '127.0.0.1';
const STATUS_HOST = process.env.STATUS_HOST ?? 'homesentinel.ankitgupta.com.np';
const CONFIG_PATH = process.env.CONFIG_PATH ?? join(ROOT, 'config', 'sites.json');
const STATE_PATH = process.env.STATE_PATH ?? join(ROOT, 'data', 'state.json');
const intervalSetting = Number(process.env.CHECK_INTERVAL_MS ?? 30_000);
// Guard against typos like "30s" (NaN) turning into a probe storm.
const CHECK_INTERVAL_MS = Number.isFinite(intervalSetting) ? Math.max(10_000, intervalSetting) : 30_000;

const config = createConfigStore(CONFIG_PATH);
const monitor = createMonitor({
  getSites: async () => (await config.load()).sites,
  statusHost: STATUS_HOST,
  intervalMs: CHECK_INTERVAL_MS,
  statePath: STATE_PATH,
});
const admin = createAdminAuth(process.env.ADMIN_TOKEN);
const files = await loadStatic(join(ROOT, 'public'));

const SLUG_PATH = /^\/([a-z0-9][a-z0-9-]{0,39})\/?$/;

// The service binds to localhost behind cloudflared/nginx, so the CF header is trustworthy.
const clientIp = (req) => req.headers['cf-connecting-ip'] ?? req.socket.remoteAddress ?? 'unknown';

async function statusPayload(slug, fresh) {
  if (fresh) await monitor.refresh();
  const cfg = await config.load();
  const { records, lastRunAt, intervalMs } = monitor.snapshot();
  const verdict = computeVerdict({ slug, sites: cfg.sites, records });
  return {
    verdict,
    owner: cfg.owner,
    announcements: announcementsFor(verdict.kind === 'unknown-site' ? null : slug, cfg.announcements),
    sites: cfg.sites.map((site) => ({ ...site, ...(records[site.slug] ?? { status: 'unknown' }) })),
    checkedAt: lastRunAt || null,
    intervalMs,
    serverTime: Date.now(),
  };
}

async function handleApi(req, res, url) {
  if (url.pathname === '/api/health') return sendJson(res, 200, { ok: true });

  if (url.pathname === '/api/status' && req.method === 'GET') {
    const raw = url.searchParams.get('site');
    const slug = raw && /^[a-z0-9][a-z0-9-]{0,39}$/.test(raw) ? raw : null;
    return sendJson(res, 200, await statusPayload(slug, url.searchParams.get('fresh') === '1'));
  }

  if (url.pathname === '/api/admin/config') {
    const auth = admin.check(req, clientIp(req));
    if (!auth.ok) return sendJson(res, auth.status, { error: auth.error });
    if (req.method === 'GET') return sendJson(res, 200, { config: await config.load() });
    if (req.method === 'PUT') {
      const body = await readJsonBody(req);
      const result = await config.save(body);
      if (!result.ok) return sendJson(res, 422, { error: 'Config has problems', details: result.errors });
      monitor.refresh({ force: true });
      return sendJson(res, 200, { config: result.value });
    }
    return sendJson(res, 405, { error: 'Method not allowed' });
  }

  return sendJson(res, 404, { error: 'Not found' });
}

// Files are read once at startup: restart the service after deploying new files.
function serveFile(req, res, file, cache) {
  const headers = { 'content-type': file.type, 'cache-control': cache, etag: file.etag };
  if (req.headers['if-none-match'] === file.etag) return send(res, 304, undefined, headers);
  send(res, 200, req.method === 'HEAD' ? undefined : file.body, headers);
}

async function handle(req, res) {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname.startsWith('/api/')) return handleApi(req, res, url);
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');

  const asset = files.get(url.pathname);
  if (asset && url.pathname !== '/index.html' && url.pathname !== '/admin.html') {
    return serveFile(req, res, asset, 'no-cache');
  }
  if (url.pathname === '/admin') return serveFile(req, res, files.get('/admin.html'), 'no-store');
  if (url.pathname === '/' || SLUG_PATH.test(url.pathname)) {
    return serveFile(req, res, files.get('/index.html'), 'no-store');
  }
  return send(res, 404, files.get('/index.html').body, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
}

const server = createServer((req, res) => {
  handle(req, res).catch((err) => {
    const status = err.status ?? 500;
    if (status === 500) console.error('[http]', err);
    if (!res.headersSent) sendJson(res, status, { error: status === 500 ? 'Something went wrong' : err.message });
    else res.end();
  });
});

await config.load(); // fail fast on a broken config
await monitor.start();
server.listen(PORT, HOST, () => {
  console.log(`[homesentinel] listening on http://${HOST}:${PORT} (admin ${admin.enabled ? 'on' : 'off'})`);
});

const shutdown = () => {
  monitor.stop();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
