import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeReturnUrl, slugFromPath } from '../public/js/paths.js';
import { describe, pageTitle } from '../public/js/copy.js';
import { formatDuration } from '../public/js/format.js';

test('safeReturnUrl only ever returns the site origin', () => {
  const site = 'https://alluva.example/';
  assert.equal(safeReturnUrl(site, '/movie/12?x=1'), 'https://alluva.example/movie/12?x=1');
  assert.equal(safeReturnUrl(site, '//evil.example/'), site);
  assert.equal(safeReturnUrl(site, '/\\evil.example'), site);
  assert.equal(safeReturnUrl(site, 'https://evil.example/'), site);
  assert.equal(safeReturnUrl(site, null), site);
  assert.equal(safeReturnUrl('https://immich.example/photos', '/'), 'https://immich.example/photos');
  assert.equal(safeReturnUrl('javascript:alert(1)', '/'), null);
});

test('slugFromPath', () => {
  assert.equal(slugFromPath('/alluva'), 'alluva');
  assert.equal(slugFromPath('/alluva/'), 'alluva');
  assert.equal(slugFromPath('/'), null);
  assert.equal(slugFromPath('/a/b'), null);
  assert.equal(slugFromPath('/Alluva'), null);
});

const payload = (verdict, extra = {}) => ({
  verdict,
  owner: { name: 'Ankit', location: 'Nepal', atHome: true, note: null, ...extra.owner },
  sites: [
    { slug: 'alluva', name: 'Alluva', url: 'https://alluva.example/', movedTo: extra.movedTo ?? null, note: null, eta: null },
    { slug: 'gyms', name: 'DTGym', url: 'https://gyms.example/', movedTo: null, note: null, eta: null },
  ],
  announcements: [],
});

test('describe: offline breaks the chain at home internet', () => {
  const model = describe(payload({ kind: 'offline', upCount: 0, total: 2 }), 'alluva');
  assert.equal(model.tone, 'bad');
  assert.deepEqual(model.chain.map((h) => h.state), ['ok', 'ok', 'ok', 'fail', 'unknown', 'unknown']);
  assert.equal(model.chain[3].link, 'broken');
  assert.match(model.eta.body, /home right now/);
});

test('describe: away from home changes the estimate to days', () => {
  const model = describe(payload({ kind: 'offline', upCount: 0, total: 2 }, { owner: { atHome: false } }), 'alluva');
  assert.deepEqual(model.eta.big, ['About ', { em: '1–2 days' }, '.']);
});

test('describe: maintenance breaks only the last hop', () => {
  const model = describe(payload({ kind: 'maintenance', upCount: 1, total: 2 }), 'alluva');
  assert.deepEqual(model.chain.map((h) => h.link), [null, 'live', 'live', 'live', 'live', 'broken']);
  assert.equal(pageTitle(model), 'Alluva is under maintenance · status');
});

test('describe: moved names the new host', () => {
  const model = describe(payload({ kind: 'moved', upCount: 1, total: 1 }, { movedTo: 'https://new.example/' }), 'alluva');
  assert.match(model.lede, /new\.example/);
  assert.equal(model.chain.at(-1).label, 'moved to new.example');
});

test('describe: unknown slug falls back to the overview', () => {
  const model = describe(payload({ kind: 'unknown-site', overviewKind: 'all-up', upCount: 2, total: 2 }), 'nope');
  assert.equal(model.kind, 'all-up');
  assert.match(model.lede, /no site called “nope”/);
});

test('formatDuration', () => {
  assert.equal(formatDuration(30_000), 'under a minute');
  assert.equal(formatDuration(13 * 60_000), '13 min');
  assert.equal(formatDuration(2 * 3_600_000 + 13 * 60_000), '2 h 13 min');
  assert.equal(formatDuration(26 * 3_600_000), '1 day 2 h');
});
