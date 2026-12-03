// Probes every site from this (Oracle Cloud) server and keeps a small history:
// when each site was last seen up and since when it has been down.
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

export const PROBE_HEADER = 'x-homesentinel-probe';

// Same list as deploy/cloudflare-worker.js: gateway errors mean the origin is unreachable.
// A plain 500 means the app answered (with an error), so the server itself is up.
export const DOWN_STATUSES = new Set([502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 530]);

/**
 * Decide whether a response means the site is reachable.
 * Cloudflare answers 52x/530 when the origin (home server / tunnel) is gone,
 * and the redirect Worker answers 302 -> homesentinel when it catches that.
 */
export function classify({ status, location }, statusHost) {
  if (!Number.isInteger(status) || status <= 0) return 'down';
  if (DOWN_STATUSES.has(status)) return 'down';
  if (status >= 300 && status < 400 && location && statusHost) {
    try {
      if (new URL(location, 'https://placeholder.invalid').hostname === statusHost) return 'down';
    } catch {
      /* malformed Location: treat as a normal redirect */
    }
  }
  return 'up';
}

export async function probe(url, { timeoutMs = 8000, statusHost, fetchImpl = fetch, now = Date.now } = {}) {
  const started = now();
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'user-agent': 'homesentinel-probe/1.0',
        accept: 'text/html',
        [PROBE_HEADER]: '1',
      },
    });
    // We only need the status line; drop the body so sockets are freed.
    res.body?.cancel?.().catch(() => {});
    const location = res.headers?.get?.('location') ?? null;
    return {
      status: classify({ status: res.status, location }, statusHost),
      httpStatus: res.status,
      latencyMs: now() - started,
      error: null,
    };
  } catch (err) {
    const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return {
      status: 'down',
      httpStatus: null,
      latencyMs: now() - started,
      error: timedOut ? 'timeout' : 'unreachable',
    };
  }
}

/** Pure: fold a fresh probe into the previous record for that site. */
export function nextRecord(prev, result, checkedAt) {
  const wasDown = prev?.status === 'down';
  const isDown = result.status === 'down';
  return {
    status: result.status,
    httpStatus: result.httpStatus,
    latencyMs: result.latencyMs,
    error: result.error,
    checkedAt,
    lastUpAt: isDown ? (prev?.lastUpAt ?? null) : checkedAt,
    downSince: isDown ? (wasDown && prev?.downSince ? prev.downSince : checkedAt) : null,
  };
}

export function createMonitor({
  getSites,
  statusHost,
  intervalMs = 30_000,
  minGapMs = 10_000,
  statePath,
  fetchImpl = fetch,
  now = Date.now,
}) {
  let records = {};
  let lastRunAt = 0;
  let inflight = null;
  let timer = null;

  async function restore() {
    if (!statePath) return;
    try {
      const saved = JSON.parse(await readFile(statePath, 'utf8'));
      if (saved && typeof saved === 'object') {
        // Only history survives a restart; status is re-probed immediately.
        records = Object.fromEntries(
          Object.entries(saved).map(([slug, r]) => [
            slug,
            { status: r.status === 'down' ? 'down' : 'unknown', lastUpAt: r.lastUpAt ?? null, downSince: r.downSince ?? null },
          ]),
        );
      }
    } catch {
      /* first run or unreadable file: start fresh */
    }
  }

  async function persist() {
    if (!statePath) return;
    try {
      await mkdir(dirname(statePath), { recursive: true });
      const tmp = `${statePath}.tmp`;
      await writeFile(tmp, JSON.stringify(records), 'utf8');
      await rename(tmp, statePath);
    } catch (err) {
      console.error('[monitor] could not save state:', err.message);
    }
  }

  async function run() {
    const sites = await getSites();
    const checkedAt = now();
    const results = await Promise.all(
      sites.map(async (site) => [site.slug, await probe(site.url, { statusHost, fetchImpl, now })]),
    );
    records = Object.fromEntries(
      results.map(([slug, result]) => [slug, nextRecord(records[slug], result, checkedAt)]),
    );
    lastRunAt = checkedAt;
    await persist();
    return records;
  }

  let rerun = false;

  /**
   * Runs a check unless one ran very recently; concurrent callers share one run.
   * A forced refresh during a run (e.g. after a config save) queues one more run,
   * so the new site list is never ignored.
   */
  function refresh({ force = false } = {}) {
    if (inflight) {
      if (force) rerun = true;
      return inflight;
    }
    if (!force && now() - lastRunAt < minGapMs) return Promise.resolve(records);
    inflight = run()
      .catch((err) => {
        console.error('[monitor] check failed:', err.message);
        return records;
      })
      .finally(() => {
        inflight = null;
        if (rerun) {
          rerun = false;
          refresh({ force: true });
        }
      });
    return inflight;
  }

  function schedule() {
    timer = setTimeout(async () => {
      await refresh({ force: true });
      schedule();
    }, intervalMs);
    timer.unref?.();
  }

  return {
    async start() {
      await restore();
      await refresh({ force: true });
      schedule();
    },
    stop() {
      clearTimeout(timer);
    },
    refresh,
    snapshot: () => ({ records, lastRunAt, intervalMs }),
  };
}
