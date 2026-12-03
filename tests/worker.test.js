import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../deploy/cloudflare-worker.js';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const origin = (status) => {
  globalThis.fetch = async () => new Response('origin', { status });
};
const page = (url, headers = {}) =>
  new Request(url, { headers: { 'sec-fetch-mode': 'navigate', accept: 'text/html', ...headers } });

test('healthy origin passes through untouched', async () => {
  origin(200);
  const res = await worker.fetch(page('https://alluva.ankitgupta.com.np/x'));
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'origin');
});

test('origin 530 on a page load redirects to the status page with the path', async () => {
  origin(530);
  const res = await worker.fetch(page('https://alluva.ankitgupta.com.np/movie/42?s=1'));
  assert.equal(res.status, 302);
  const loc = new URL(res.headers.get('location'));
  assert.equal(loc.host, 'homesentinel.ankitgupta.com.np');
  assert.equal(loc.pathname, '/alluva');
  assert.equal(loc.searchParams.get('from'), '/movie/42?s=1');
});

test('network failure on a page load also redirects', async () => {
  globalThis.fetch = async () => {
    throw new Error('boom');
  };
  const res = await worker.fetch(page('https://gyms.ankitgupta.com.np/'));
  assert.equal(res.status, 302);
});

test('API/app requests keep the real error instead of a redirect', async () => {
  origin(502);
  const res = await worker.fetch(
    new Request('https://immich.ankitgupta.com.np/api/assets', { headers: { 'sec-fetch-mode': 'cors', accept: 'application/json' } }),
  );
  assert.equal(res.status, 502);
});

test('the status checker probe and the status host are never redirected', async () => {
  origin(530);
  const probe = await worker.fetch(page('https://alluva.ankitgupta.com.np/', { 'x-homesentinel-probe': '1' }));
  assert.equal(probe.status, 530);
  const self = await worker.fetch(page('https://homesentinel.ankitgupta.com.np/alluva'));
  assert.equal(self.status, 530);
});

test('ordinary app errors like 404 and 500 are not treated as down', async () => {
  origin(404);
  assert.equal((await worker.fetch(page('https://alluva.ankitgupta.com.np/nope'))).status, 404);
  origin(500);
  assert.equal((await worker.fetch(page('https://alluva.ankitgupta.com.np/'))).status, 500);
});
