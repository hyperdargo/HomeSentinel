// DOM writers. All content goes in through textContent / attributes:
// config text is never parsed as HTML.
import { formatAgo, formatDateTime, formatDuration, formatDate, hostOf } from './format.js';

export const $ = (id) => document.getElementById(id);

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.filter(Boolean));
  return node;
}

/** Renders [ 'text', { em: 'text' } ] parts safely. */
export function setRich(node, parts) {
  node.replaceChildren(...parts.map((p) => (typeof p === 'string' ? document.createTextNode(p) : el('em', { text: p.em }))));
}

const richKey = (parts) => JSON.stringify(parts);

export function renderHero(model) {
  document.body.dataset.tone = model.tone;
  $('eyebrow').textContent = model.eyebrow;
  const headline = $('headline');
  const key = richKey(model.headline);
  if (headline.dataset.key !== key) {
    headline.dataset.key = key;
    setRich(headline, model.headline);
    headline.classList.remove('swap');
    void headline.offsetWidth; // restart the mask animation
    headline.classList.add('swap');
  }
  $('lede').textContent = model.lede;
}

function arrowIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M3 8h10M9 4l4 4-4 4');
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.6');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}

export function renderActions(primary) {
  const box = $('actions');
  if (!primary) {
    box.replaceChildren();
    return;
  }
  const current = box.querySelector('a');
  if (current && current.href === primary.href && current.dataset.label === primary.label) return;
  const link = el('a', { class: 'btn btn-primary', href: primary.href, 'data-label': primary.label }, [
    document.createTextNode(primary.label),
    el('span', { class: 'arrow', 'aria-hidden': 'true', text: '→' }),
  ]);
  box.replaceChildren(link);
}

export function renderChain(model) {
  const list = $('chain');
  list.style.setProperty('--count', String(model.chain.length));
  list.replaceChildren(
    ...model.chain.map((hop) =>
      el('li', { class: 'hop', 'data-state': hop.state, 'data-link': hop.link }, [
        el('span', { class: 'hop-dot', 'aria-hidden': 'true' }),
        el('span', { class: 'hop-name', text: hop.name }),
        el('span', { class: 'hop-where', text: hop.where }),
        el('span', { class: 'hop-state', text: hop.label }),
      ]),
    ),
  );
  $('chain-caption').textContent = model.chainCaption;
}

export function renderEta(model) {
  setRich($('eta-big'), model.eta.big);
  $('eta-body').textContent = model.eta.body;
  const note = $('eta-note');
  note.hidden = !model.eta.note;
  note.textContent = model.eta.note ?? '';
}

export function renderNotices(list) {
  const section = $('notices');
  section.hidden = list.length === 0;
  $('notice-list').replaceChildren(
    ...list.map((n) =>
      el('li', { class: 'notice', 'data-level': n.level }, [
        el('p', { class: 'notice-date', text: n.date ? formatDate(n.date) : '' }),
        el('p', { class: 'notice-title', text: n.title }),
        n.body ? el('p', { class: 'notice-body', text: n.body }) : null,
        n.link ? el('a', { class: 'notice-link', href: n.link, rel: 'noopener', text: hostOf(n.link) + ' →' }) : null,
      ]),
    ),
  );
}

function siteMetric(site, now) {
  if (site.movedTo) return `→ ${hostOf(site.movedTo)}`;
  if (site.status === 'up') return site.latencyMs != null ? `${site.latencyMs} ms` : 'up';
  if (site.status === 'down') return site.downSince ? `down ${formatDuration(now - site.downSince)}` : 'down';
  return '…';
}

const STATUS_TEXT = { up: 'up', down: 'down', moved: 'moved', unknown: 'checking' };

export function renderSites(sites, currentSlug, now) {
  $('sites').replaceChildren(
    ...sites.map((site) => {
      const status = site.movedTo ? 'moved' : site.status;
      const href = site.movedTo ?? site.url;
      const current = site.slug === currentSlug;
      return el('li', { class: `site${current ? ' is-current' : ''}`, 'data-status': status }, [
        el('span', { class: 'site-status', text: STATUS_TEXT[status] ?? status }),
        el('div', {}, [
          el('p', { class: 'site-name' }, [
            document.createTextNode(site.name),
            current ? el('span', { class: 'site-here', text: 'you came from here' }) : null,
          ]),
          site.description ? el('p', { class: 'site-desc', text: site.description }) : null,
          el('p', { class: 'site-host', text: hostOf(site.url) }),
        ]),
        el('div', { class: 'site-side' }, [
          el('span', { class: 'site-metric', text: siteMetric(site, now) }),
          el('a', { class: 'site-link', href, 'aria-label': `Open ${site.name}` }, [arrowIcon()]),
        ]),
      ]);
    }),
  );
}

function responseText(site) {
  if (!site) return '…';
  if (site.movedTo) return `moved → ${hostOf(site.movedTo)}`;
  if (site.status === 'up') return `HTTP ${site.httpStatus}${site.latencyMs != null ? ` · ${site.latencyMs} ms` : ''}`;
  if (site.status === 'unknown') return 'checking…';
  if (site.error === 'timeout') return 'timed out after 8 s';
  if (site.error) return 'no connection';
  if (site.httpStatus === 530 || site.httpStatus === 1033) return 'HTTP 530 · origin unreachable';
  return `HTTP ${site.httpStatus}`;
}

/** The small technical table in the hero. Re-run every second for live durations. */
export function renderReadout(payload, model, now) {
  const { sites, checkedAt } = payload;
  const live = sites.filter((s) => !s.movedTo);
  if (model.site) {
    const s = model.site;
    $('ro-site').textContent = hostOf(s.url);
    $('ro-http').textContent = responseText(s);
    $('ro-since').textContent = s.downSince ? formatDuration(now - s.downSince) : '—';
    $('ro-last').textContent = s.lastUpAt ? formatDateTime(s.lastUpAt) : s.status === 'up' ? 'now' : 'not on record';
  } else {
    const up = live.filter((s) => s.status === 'up').length;
    const downs = live.map((s) => s.downSince).filter(Boolean);
    const lastUps = live.map((s) => s.lastUpAt).filter(Boolean);
    $('ro-site').textContent = `all ${live.length} sites`;
    $('ro-http').textContent = `${up} of ${live.length} answering`;
    $('ro-since').textContent = up === live.length || !downs.length ? '—' : formatDuration(now - Math.min(...downs));
    $('ro-last').textContent = up > 0 ? 'now' : lastUps.length ? formatDateTime(Math.max(...lastUps)) : 'not on record';
  }
  $('ro-checked').textContent = formatAgo(checkedAt, now);
}

export function observeReveals() {
  const list = [...document.querySelectorAll('.reveal')];
  if (!('IntersectionObserver' in window)) {
    list.forEach((node) => node.classList.add('is-in'));
    return;
  }
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting && entry.boundingClientRect.bottom >= 0) continue;
        // Open this section and every one above it, so jumping past sections
        // (End key, links) never leaves them closed.
        const index = list.indexOf(entry.target);
        list.slice(0, index + 1).forEach((node) => {
          node.classList.add('is-in');
          io.unobserve(node);
        });
      }
    },
    { threshold: 0.12, rootMargin: '0px 0px -6% 0px' },
  );
  list.forEach((node) => io.observe(node));
}
