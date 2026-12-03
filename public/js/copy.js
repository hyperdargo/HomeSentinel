// Turns the /api/status payload into words and states for the page.
// Pure (no DOM), so it is unit-tested in Node.
// Rich text is an array of strings and { em } parts; the DOM layer renders
// them with textContent, never innerHTML.
import { hostOf } from './format.js';

const TONES = {
  checking: 'wait',
  up: 'ok',
  'all-up': 'ok',
  moved: 'moved',
  maintenance: 'warn',
  partial: 'warn',
  offline: 'bad',
};

const HOP_LABEL = {
  ok: 'reachable',
  fail: 'not answering',
  unknown: 'out of view',
  wait: 'checking…',
  moved: 'moved',
};

function hero(kind, { site, upCount, total, missing }) {
  const name = site?.name;
  const prefix = missing ? `There's no site called “${missing}”. ` : '';
  switch (kind) {
    case 'up':
      return { eyebrow: 'Back online', headline: [{ em: name }, ' is back up.'], lede: "It's answering again. Sorry about the wait." };
    case 'moved':
      return {
        eyebrow: 'Moved',
        headline: [{ em: name }, ' has a new address.'],
        lede: `${name} now lives at ${hostOf(site.movedTo)}. The old address won't come back, so please update your bookmark.`,
      };
    case 'maintenance':
      return {
        eyebrow: 'Down for maintenance',
        headline: [{ em: name }, ' is down for maintenance.'],
        lede: `The other sites on my home server are working, so the server and the internet are fine. ${name} itself is being updated or fixed.`,
      };
    case 'offline':
      return {
        eyebrow: 'Home server offline',
        headline: ['My home server is ', { em: 'offline' }, '.'],
        lede: name
          ? `None of my sites are answering, so this isn't just ${name}. That usually means the power is out at home or the internet connection dropped.`
          : `${prefix}None of my ${total} sites are answering. That usually means the power is out at home or the internet connection dropped.`,
      };
    case 'all-up':
      return {
        eyebrow: 'All systems up',
        headline: ['Everything is ', { em: 'running' }, '.'],
        lede: `${prefix}All ${total} sites on my home server are answering right now.`,
      };
    case 'partial':
      return {
        eyebrow: `${upCount} of ${total} up`,
        headline: ['Some sites are ', { em: 'down' }, '.'],
        lede: `${prefix}The home server is online, but ${total - upCount} of its sites aren't answering. They're most likely being updated.`,
      };
    default:
      return {
        eyebrow: 'Checking',
        headline: name ? ['Checking on ', { em: name }, '…'] : ['Checking the home server…'],
        lede: "Asking every site on the home server whether it's answering. This takes a few seconds.",
      };
  }
}

function eta(kind, { site, owner }) {
  const away = !owner.atHome;
  const notes = [site?.note, owner.note].filter(Boolean).join('\n\n') || null;
  switch (kind) {
    case 'up':
    case 'all-up':
      return { big: ["It's ", { em: 'back' }, '.'], body: 'Nothing to wait for.', note: null };
    case 'moved':
      return { big: ['No wait. ', { em: 'It moved' }, '.'], body: 'Use the new address from now on.', note: notes };
    case 'maintenance':
    case 'partial':
      return {
        big: site?.eta ? [{ em: site.eta }] : ['Usually ', { em: 'a few hours' }, '.'],
        body: away
          ? "I'm away from home right now, so if it needs hands-on work it can take a day or two."
          : "I'm home, so I'm probably working on it right now.",
        note: notes,
      };
    case 'offline':
      return away
        ? {
            big: ['About ', { em: '1–2 days' }, '.'],
            body: "I'm away from home right now. If the power or internet doesn't come back by itself, someone has to be at the house to restart things, so it can take a day or two.",
            note: notes,
          }
        : {
            big: ['Within ', { em: 'a few hours' }, '.'],
            body: "I'm home right now, so I can get it running as soon as the power or internet is back. Usually that's a couple of hours, at most a day.",
            note: notes,
          };
    default:
      return { big: ['…'], body: '', note: null };
  }
}

const HOP_STATES = {
  checking: ['wait', 'wait', 'wait'],
  up: ['ok', 'ok', 'ok'],
  'all-up': ['ok', 'ok', 'ok'],
  moved: ['ok', 'ok', 'moved'],
  maintenance: ['ok', 'ok', 'fail'],
  partial: ['ok', 'ok', 'fail'],
  offline: ['fail', 'unknown', 'unknown'],
};

function linkBetween(from, to) {
  if (to === 'fail' && from === 'ok') return 'broken';
  if (from === 'fail' || to === 'fail') return to === 'fail' ? 'broken' : 'dim';
  if (to === 'wait') return 'wait';
  if (to === 'moved' || to === 'unknown' || from === 'unknown') return 'dim';
  return 'live';
}

function chain(kind, { site, upCount, total, owner }) {
  const [net, server, target] = HOP_STATES[kind] ?? HOP_STATES.checking;
  const last = site
    ? { name: site.name, where: hostOf(site.url), state: target }
    : { name: 'The sites', where: `${total} on this server`, state: target };
  const hops = [
    { name: 'You', where: 'your browser', state: 'ok' },
    { name: 'Cloudflare', where: 'network edge', state: 'ok' },
    { name: 'This page', where: 'Oracle Cloud', state: 'ok' },
    { name: 'Home internet', where: `ISP in ${owner.location}`, state: net },
    { name: 'Home server', where: 'in my house', state: server },
    last,
  ];
  return hops.map((hop, i) => ({
    ...hop,
    label:
      i === hops.length - 1 && !site && kind === 'partial'
        ? `${upCount} of ${total} answering`
        : i === hops.length - 1 && kind === 'moved'
          ? `moved to ${hostOf(site.movedTo)}`
          : HOP_LABEL[hop.state],
    link: i === 0 ? null : linkBetween(hops[i - 1].state, hop.state),
  }));
}

function chainCaption(kind, { site, total, upCount }) {
  switch (kind) {
    case 'offline':
      return "Your request reached Cloudflare and this page without trouble. The break is between the internet and my house: nothing on the home server answers, so it's the power or the home connection, not one particular site.";
    case 'maintenance':
      return `Everything up to my home server works. Other sites on the same machine answer, so only ${site.name} is down.`;
    case 'partial':
      return `The home server is reachable, but ${total - upCount} of its sites aren't answering yet.`;
    case 'moved':
      return `${site.name} doesn't run on the home server any more.`;
    case 'up':
    case 'all-up':
      return 'Every hop answers.';
    default:
      return 'Testing each hop from outside my home…';
  }
}

/** payload: the /api/status response. requested: slug from the URL (may be unknown). */
export function describe(payload, requested) {
  const { verdict, owner, sites } = payload;
  const missing = verdict.kind === 'unknown-site' ? requested : null;
  const site = missing ? null : (sites.find((s) => s.slug === requested) ?? null);
  // An unknown slug gets the overview verdict (computed alongside it on the server).
  const kind = missing ? (verdict.overviewKind ?? 'checking') : verdict.kind;
  const ctx = { site, owner, upCount: verdict.upCount, total: verdict.total, missing };

  return {
    kind,
    tone: TONES[kind] ?? 'wait',
    site,
    ...hero(kind, ctx),
    eta: eta(kind, ctx),
    chain: chain(kind, ctx),
    chainCaption: chainCaption(kind, ctx),
  };
}

export function pageTitle(model) {
  const name = model.site?.name;
  const map = {
    up: `${name} is back`,
    moved: `${name} has moved`,
    maintenance: `${name} is under maintenance`,
    offline: 'Home server offline',
    'all-up': 'All sites up',
    partial: 'Some sites down',
  };
  return `${map[model.kind] ?? 'Checking'} · status`;
}
