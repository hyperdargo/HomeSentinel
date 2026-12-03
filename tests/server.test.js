import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { classify, probe, nextRecord, createMonitor } from '../server/checker.js';
import { computeVerdict, announcementsFor } from '../server/verdict.js';
import { validateConfig, isHttpsUrl } from '../server/config.js';
import { createAdminAuth } from '../server/http.js';

const HOST = 'homesentinel.ankitgupta.com.np';
const sites = [
  { slug: 'alluva', url: 'https://alluva.example/', movedTo: null },
  { slug: 'gyms', url: 'https://gyms.example/', movedTo: null },
  { slug: 'immich', url: 'https://immich.example/', movedTo: null },
];
const rec = (o) => Object.fromEntries(Object.entries(o).map(([k, status]) => [k, { status }]));

test('classify: cloudflare origin errors and redirects to the status page are down', () => {
  assert.equal(classify({ status: 200 }, HOST), 'up');
  assert.equal(classify({ status: 401 }, HOST), 'up');
  assert.equal(classify({ status: 302, location: '/login' }, HOST), 'up');
  assert.equal(classify({ status: 530 }, HOST), 'down');
  assert.equal(classify({ status: 502 }, HOST), 'down');
  assert.equal(classify({ status: 302, location: `https://${HOST}/alluva?from=/` }, HOST), 'down');
  assert.equal(classify({ status: 0 }, HOST), 'down');
});

test('probe: timeouts and network errors are down, and the probe header is sent', async () => {
  let seenHeaders;
  const ok = await probe('https://a.example/', {
    statusHost: HOST,
    fetchImpl: async (_url, init) => {
      seenHeaders = init.headers;
      return { status: 200, headers: new Headers(), body: null };
    },
  });
  assert.equal(ok.status, 'up');
  assert.equal(seenHeaders['x-homesentinel-probe'], '1');

  const timeout = await probe('https://a.example/', {
    fetchImpl: async () => {
      throw Object.assign(new Error('t'), { name: 'TimeoutError' });
    },
  });
  assert.deepEqual([timeout.status, timeout.error], ['down', 'timeout']);
});

test('nextRecord keeps downSince across checks and remembers lastUpAt', () => {
  const up = nextRecord(undefined, { status: 'up', httpStatus: 200 }, 1000);
  assert.deepEqual([up.lastUpAt, up.downSince], [1000, null]);
  const down1 = nextRecord(up, { status: 'down', httpStatus: 530 }, 2000);
  assert.deepEqual([down1.lastUpAt, down1.downSince], [1000, 2000]);
  const down2 = nextRecord(down1, { status: 'down', httpStatus: 530 }, 3000);
  assert.equal(down2.downSince, 2000);
  const back = nextRecord(down2, { status: 'up', httpStatus: 200 }, 4000);
  assert.deepEqual([back.lastUpAt, back.downSince], [4000, null]);
});

test('verdict: one site down while others answer is maintenance', () => {
  const v = computeVerdict({ slug: 'alluva', sites, records: rec({ alluva: 'down', gyms: 'up', immich: 'down' }) });
  assert.equal(v.kind, 'maintenance');
});

test('verdict: everything down is offline', () => {
  const v = computeVerdict({ slug: 'alluva', sites, records: rec({ alluva: 'down', gyms: 'down', immich: 'down' }) });
  assert.equal(v.kind, 'offline');
});

test('verdict: target up, moved, unknown and checking', () => {
  assert.equal(computeVerdict({ slug: 'alluva', sites, records: rec({ alluva: 'up' }) }).kind, 'up');
  assert.equal(computeVerdict({ slug: 'alluva', sites, records: {} }).kind, 'checking');
  const moved = sites.map((s) => (s.slug === 'gyms' ? { ...s, movedTo: 'https://new.example/' } : s));
  assert.equal(computeVerdict({ slug: 'gyms', sites: moved, records: rec({ gyms: 'down' }) }).kind, 'moved');
  const unknown = computeVerdict({ slug: 'nope', sites, records: rec({ alluva: 'up', gyms: 'up', immich: 'up' }) });
  assert.deepEqual([unknown.kind, unknown.overviewKind], ['unknown-site', 'all-up']);
});

test('verdict: a moved site does not count as "the home server is up"', () => {
  const moved = sites.map((s) => (s.slug === 'gyms' ? { ...s, movedTo: 'https://new.example/' } : s));
  const v = computeVerdict({ slug: 'alluva', sites: moved, records: rec({ alluva: 'down', gyms: 'up', immich: 'down' }) });
  assert.equal(v.kind, 'offline');
});

test('verdict: overview states', () => {
  const all = (status) => rec({ alluva: status, gyms: status, immich: status });
  assert.equal(computeVerdict({ slug: null, sites, records: all('up') }).kind, 'all-up');
  assert.equal(computeVerdict({ slug: null, sites, records: all('down') }).kind, 'offline');
  assert.equal(computeVerdict({ slug: null, sites, records: rec({ alluva: 'up', gyms: 'down', immich: 'up' }) }).kind, 'partial');
});

test('announcements: global ones everywhere, scoped ones only on their site', () => {
  const list = [{ title: 'all', sites: null }, { title: 'only alluva', sites: ['alluva'] }];
  assert.deepEqual(announcementsFor('alluva', list).map((a) => a.title), ['all', 'only alluva']);
  assert.deepEqual(announcementsFor('gyms', list).map((a) => a.title), ['all']);
  assert.deepEqual(announcementsFor(null, list).map((a) => a.title), ['all']);
});

test('config: the shipped sites.json is valid', async () => {
  const raw = JSON.parse(await readFile(new URL('../config/sites.json', import.meta.url), 'utf8'));
  const result = validateConfig(raw);
  assert.deepEqual(result.errors, []);
  assert.equal(result.value.sites.length, 8);
});

test('config: rejects bad urls, duplicate slugs and non-boolean atHome', () => {
  const result = validateConfig({
    owner: { name: 'A', atHome: 'yes' },
    sites: [
      { slug: 'a', name: 'A', url: 'http://insecure.example/' },
      { slug: 'a', name: 'B', url: 'https://b.example/', movedTo: 'javascript:alert(1)' },
    ],
    announcements: [{ title: 'x', level: 'loud', sites: ['zzz'] }],
  });
  assert.equal(result.ok, false);
  const text = result.errors.join('\n');
  for (const part of ['atHome', 'sites[0].url', 'used twice', 'movedTo', 'level', 'sites must list']) {
    assert.match(text, new RegExp(part.replace(/[[\]]/g, '\\$&')));
  }
});

test('isHttpsUrl refuses credentials and other schemes', () => {
  assert.equal(isHttpsUrl('https://ok.example/path'), true);
  assert.equal(isHttpsUrl('https://user:pw@x.example/'), false);
  assert.equal(isHttpsUrl('data:text/html,hi'), false);
});

test('admin auth: off without a long token, rate-limits wrong guesses', () => {
  assert.equal(createAdminAuth('short').check({ headers: {} }, 'ip').status, 503);
  const token = 'x'.repeat(32);
  const auth = createAdminAuth(token, { maxFailures: 3 });
  const req = (t) => ({ headers: { authorization: `Bearer ${t}` } });
  assert.equal(auth.check(req(token), 'ip').ok, true);
  for (let i = 0; i < 3; i += 1) assert.equal(auth.check(req('wrong'), 'ip').status, 401);
  assert.equal(auth.check(req(token), 'ip').status, 429);
  assert.equal(auth.check(req(token), 'other-ip').ok, true);
});

test('classify: an app-level 500 means the server is up; gateway errors mean down', () => {
  assert.equal(classify({ status: 500 }, HOST), 'up');
  assert.equal(classify({ status: 504 }, HOST), 'down');
});

test('config store keeps serving the last good config when the file breaks', async () => {
  const { mkdtemp, writeFile: write, utimes } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createConfigStore } = await import('../server/config.js');
  const dir = await mkdtemp(join(tmpdir(), 'sd-'));
  const file = join(dir, 'sites.json');
  await write(file, await readFile(new URL('../config/sites.json', import.meta.url), 'utf8'));
  const store = createConfigStore(file);
  const good = await store.load();
  await write(file, '{ half typed');
  await utimes(file, new Date(), new Date(Date.now() + 5000));
  assert.equal(await store.load(), good);
});

test('verdict: overview with every site moved is not stuck on checking', () => {
  const moved = sites.map((s) => ({ ...s, movedTo: 'https://new.example/' }));
  assert.equal(computeVerdict({ slug: null, sites: moved, records: {} }).kind, 'all-up');
});

test('monitor: a forced refresh during a run queues one more run', async () => {
  let calls = 0;
  let release;
  const gate = new Promise((r) => {
    release = r;
  });
  const monitor = createMonitor({
    getSites: async () => sites.slice(0, 1),
    statusHost: HOST,
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) await gate;
      return { status: 200, headers: new Headers(), body: null };
    },
  });
  const first = monitor.refresh({ force: true });
  monitor.refresh({ force: true });
  release();
  await first;
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls, 2);
});

test('monitor: concurrent refreshes share one run and minGap throttles', async () => {
  let calls = 0;
  let clock = 0;
  const monitor = createMonitor({
    getSites: async () => sites,
    statusHost: HOST,
    minGapMs: 10_000,
    now: () => clock,
    fetchImpl: async () => {
      calls += 1;
      return { status: 200, headers: new Headers(), body: null };
    },
  });
  await Promise.all([monitor.refresh({ force: true }), monitor.refresh(), monitor.refresh()]);
  assert.equal(calls, 3); // one run, three sites
  clock = 5_000;
  await monitor.refresh();
  assert.equal(calls, 3);
  clock = 20_000;
  await monitor.refresh();
  assert.equal(calls, 6);
  assert.equal(monitor.snapshot().records.alluva.status, 'up');
});
