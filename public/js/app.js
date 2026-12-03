// Page controller: polls /api/status, renders, and sends people back when their site returns.
import { describe, pageTitle } from './copy.js';
import { slugFromPath, safeReturnUrl } from './paths.js';
import { formatClock } from './format.js';
import { createTunnel } from './tunnel.js';
import {
  $,
  renderHero,
  renderActions,
  renderChain,
  renderEta,
  renderNotices,
  renderSites,
  renderReadout,
  observeReveals,
} from './dom.js';

const LOADED_AT = Date.now();
const POLL_MS = 15_000;
const RETURN_DELAY_S = 5;
const TONE_RGB = { ok: [147, 216, 154], warn: [255, 181, 71], wait: [255, 181, 71], bad: [255, 132, 102], moved: [156, 195, 255] };

const params = new URLSearchParams(location.search);
const slug = slugFromPath(location.pathname);
const from = params.get('from');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const state = {
  payload: null,
  model: null,
  nextPollAt: 0,
  pollTimer: 0,
  returning: null, // { url, endsAt, timer }
  returnCancelled: false,
  clockSkew: 0,
  openedAt: null, // server time when this page first loaded
};

const tunnel = createTunnel($('tunnel'), { reducedMotion });
const now = () => Date.now() + state.clockSkew;

async function fetchStatus(fresh = false) {
  const query = new URLSearchParams();
  if (slug) query.set('site', slug);
  if (fresh) query.set('fresh', '1');
  const res = await fetch(`/api/status?${query}`, { cache: 'no-store', headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`Status service answered ${res.status}`);
  return res.json();
}

function primaryAction(model) {
  const site = model.site;
  if (!site) return null;
  if (model.kind === 'moved') return { label: `Go to ${new URL(site.movedTo).host}`, href: site.movedTo };
  if (model.kind === 'up') return { label: `Go to ${site.name}`, href: safeReturnUrl(site.url, from) ?? site.url };
  return null;
}

function render() {
  const { payload, model } = state;
  renderHero(model);
  renderActions(primaryAction(model));
  renderChain(model);
  renderEta(model);
  renderNotices(payload.announcements);
  renderSites(payload.sites, model.site?.slug ?? null, now());
  renderReadout(payload, model, now());
  document.title = pageTitle(model);
  tunnel.setTone(TONE_RGB[model.tone] ?? TONE_RGB.wait);
  updateWarpCopy(model);
}

function updateWarpCopy(model) {
  const title = $('warp-title');
  const sub = $('warp-sub');
  if (model.kind === 'up' || model.kind === 'all-up') {
    title.textContent = 'Signal restored.';
    sub.textContent = model.kind === 'up' ? 'Taking you back now.' : 'Everything on the home server is answering.';
  } else if (model.kind === 'moved') {
    title.textContent = 'New address, same site.';
    sub.textContent = 'Use the button at the top to go there.';
  } else {
    title.textContent = 'You can leave this tab open.';
    sub.textContent = slug
      ? 'It checks again every 15 seconds and takes you back as soon as the site answers.'
      : 'It checks again every 15 seconds.';
  }
}

// ── Auto-return ──────────────────────────────────────────────
// Only for visitors the redirect Worker sent here (they carry ?from=),
// so people browsing the status page directly are never yanked away.
function maybeStartReturn() {
  const { model } = state;
  if (model.kind !== 'up' || from === null || state.returnCancelled || state.returning) return;
  // The Worker only sent this visitor here because the site just failed. An "up" result
  // from before this page opened is stale; trusting it would bounce them straight back
  // into the error (a redirect loop). Wait for a check that ran after we arrived.
  if (!(model.site.checkedAt > state.openedAt)) return;
  const url = safeReturnUrl(model.site.url, from);
  if (!url) return;
  state.returning = { url, endsAt: Date.now() + RETURN_DELAY_S * 1000, timer: 0 };
  tickReturn();
}

function tickReturn() {
  const r = state.returning;
  if (!r) return;
  const left = Math.ceil((r.endsAt - Date.now()) / 1000);
  const note = $('return-note');
  note.hidden = false;
  if (left > 0) {
    note.replaceChildren(document.createTextNode(`Taking you back in ${left} s.`));
    const stay = document.createElement('button');
    stay.type = 'button';
    stay.textContent = 'Stay here';
    stay.addEventListener('click', cancelReturn);
    note.append(stay);
    r.timer = setTimeout(tickReturn, 250);
    return;
  }
  note.textContent = 'Going back…';
  tunnel.warp(() => location.assign(r.url));
}

function cancelReturn() {
  if (!state.returning) return;
  clearTimeout(state.returning.timer);
  state.returning = null;
  state.returnCancelled = true;
  $('return-note').textContent = "Okay, staying here. Use the button above when you're ready.";
}

// ── Polling ─────────────────────────────────────────────────
async function poll({ fresh = false } = {}) {
  clearTimeout(state.pollTimer);
  try {
    const payload = await fetchStatus(fresh);
    state.clockSkew = payload.serverTime - Date.now();
    state.openedAt ??= LOADED_AT + state.clockSkew; // page start, in server time
    state.payload = payload;
    state.model = describe(payload, slug);
    render();
    maybeStartReturn();
    if (!state.returning && state.model.kind !== 'up') {
      $('return-note').hidden = !state.returnCancelled;
    }
  } catch {
    const note = $('return-note');
    note.hidden = false;
    note.textContent = "Couldn't reach the status service just now (are you offline?). Trying again shortly.";
  }
  state.nextPollAt = Date.now() + POLL_MS;
  if (!document.hidden) state.pollTimer = setTimeout(poll, POLL_MS);
}

function tick() {
  $('clock').textContent = formatClock(now());
  const left = Math.max(0, Math.ceil((state.nextPollAt - Date.now()) / 1000));
  $('countdown').textContent = state.nextPollAt ? String(left) : '--';
  if (state.payload) renderReadout(state.payload, state.model, now());
}

function wireRecheck() {
  const button = $('recheck');
  button.addEventListener('click', async () => {
    button.disabled = true;
    button.textContent = 'Checking…';
    await poll({ fresh: true });
    button.textContent = 'Check now';
    setTimeout(() => {
      button.disabled = false;
    }, 3000);
  });
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearTimeout(state.pollTimer);
  else poll();
});

wireRecheck();
observeReveals();
tick();
setInterval(tick, 1000);
// Redirected visitors ask for a fresh check (rate-limited on the server).
poll({ fresh: from !== null });
