// Loads, validates and saves config/sites.json.
// The file is re-read whenever its mtime changes, so edits over SSH take effect
// without a restart.
import { readFile, writeFile, rename, stat, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const LEVELS = new Set(['info', 'warn']);
const LIMITS = Object.freeze({
  name: 60,
  location: 60,
  ownerNote: 300,
  description: 160,
  note: 400,
  eta: 80,
  title: 120,
  body: 1200,
  announcements: 20,
  sites: 50,
});

export function isHttpsUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

function text(errors, path, value, max, { required = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) errors.push(`${path} is required`);
    return required ? '' : null;
  }
  if (typeof value !== 'string') {
    errors.push(`${path} must be text`);
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length > max) errors.push(`${path} must be at most ${max} characters`);
  return trimmed || (required ? '' : null);
}

function optionalUrl(errors, path, value) {
  if (value === undefined || value === null || value === '') return null;
  if (!isHttpsUrl(value)) {
    errors.push(`${path} must be a full https:// address`);
    return null;
  }
  return value;
}

function validateOwner(errors, owner) {
  if (!owner || typeof owner !== 'object') {
    errors.push('owner is required');
    return { name: 'Ankit', location: 'Nepal', atHome: true, note: null };
  }
  if (typeof owner.atHome !== 'boolean') errors.push('owner.atHome must be true or false');
  return {
    name: text(errors, 'owner.name', owner.name, LIMITS.name, { required: true }),
    location: text(errors, 'owner.location', owner.location, LIMITS.location) ?? 'Nepal',
    atHome: owner.atHome === true,
    note: text(errors, 'owner.note', owner.note, LIMITS.ownerNote),
  };
}

function validateSite(errors, site, index, seen) {
  const path = `sites[${index}]`;
  if (!site || typeof site !== 'object') {
    errors.push(`${path} must be an object`);
    return null;
  }
  if (typeof site.slug !== 'string' || !SLUG_RE.test(site.slug)) {
    errors.push(`${path}.slug must be lowercase letters, numbers or dashes`);
  } else if (seen.has(site.slug)) {
    errors.push(`${path}.slug "${site.slug}" is used twice`);
  } else {
    seen.add(site.slug);
  }
  if (!isHttpsUrl(site.url)) errors.push(`${path}.url must be a full https:// address`);
  return {
    slug: site.slug,
    name: text(errors, `${path}.name`, site.name, LIMITS.name, { required: true }),
    url: site.url,
    description: text(errors, `${path}.description`, site.description, LIMITS.description),
    movedTo: optionalUrl(errors, `${path}.movedTo`, site.movedTo),
    note: text(errors, `${path}.note`, site.note, LIMITS.note),
    eta: text(errors, `${path}.eta`, site.eta, LIMITS.eta),
  };
}

function validateAnnouncement(errors, item, index, slugs) {
  const path = `announcements[${index}]`;
  if (!item || typeof item !== 'object') {
    errors.push(`${path} must be an object`);
    return null;
  }
  const level = item.level ?? 'info';
  if (!LEVELS.has(level)) errors.push(`${path}.level must be "info" or "warn"`);
  let date = null;
  if (item.date) {
    if (typeof item.date !== 'string' || Number.isNaN(Date.parse(item.date))) {
      errors.push(`${path}.date must be a date like 2026-12-03`);
    } else {
      date = item.date;
    }
  }
  let sites = null;
  if (item.sites !== undefined && item.sites !== null) {
    if (!Array.isArray(item.sites) || item.sites.some((s) => !slugs.has(s))) {
      errors.push(`${path}.sites must list slugs from "sites"`);
    } else if (item.sites.length) {
      sites = [...item.sites];
    }
  }
  return {
    title: text(errors, `${path}.title`, item.title, LIMITS.title, { required: true }),
    body: text(errors, `${path}.body`, item.body, LIMITS.body),
    level,
    date,
    sites,
    link: optionalUrl(errors, `${path}.link`, item.link),
  };
}

/** Returns { ok, value, errors }. Never mutates the input. */
export function validateConfig(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, value: null, errors: ['config must be a JSON object'] };
  }
  const owner = validateOwner(errors, raw.owner);

  const rawSites = Array.isArray(raw.sites) ? raw.sites : [];
  if (!Array.isArray(raw.sites) || rawSites.length === 0) errors.push('sites must list at least one site');
  if (rawSites.length > LIMITS.sites) errors.push(`at most ${LIMITS.sites} sites`);
  const seen = new Set();
  const sites = rawSites.map((s, i) => validateSite(errors, s, i, seen)).filter(Boolean);

  const rawAnn = raw.announcements ?? [];
  if (!Array.isArray(rawAnn)) errors.push('announcements must be a list');
  const annList = Array.isArray(rawAnn) ? rawAnn : [];
  if (annList.length > LIMITS.announcements) errors.push(`at most ${LIMITS.announcements} announcements`);
  const announcements = annList.map((a, i) => validateAnnouncement(errors, a, i, seen)).filter(Boolean);

  if (errors.length) return { ok: false, value: null, errors };
  return { ok: true, value: Object.freeze({ owner, announcements, sites }), errors: [] };
}

export function createConfigStore(filePath) {
  let cached = null;
  let cachedMtime = 0;

  async function load() {
    let info;
    let raw;
    try {
      info = await stat(filePath);
      if (cached && info.mtimeMs === cachedMtime) return cached;
      raw = JSON.parse(await readFile(filePath, 'utf8'));
    } catch (err) {
      // Missing file, mid-save or half-typed JSON: keep serving the last good config.
      if (cached) {
        console.error(`[config] cannot read ${filePath}, keeping previous version:`, err.message);
        return cached;
      }
      throw err;
    }
    const result = validateConfig(raw);
    if (!result.ok) {
      if (cached) {
        // Keep serving the last good config rather than going blank.
        console.error(`[config] ${filePath} is invalid, keeping previous version:`, result.errors);
        cachedMtime = info.mtimeMs;
        return cached;
      }
      throw new Error(`Invalid config ${filePath}: ${result.errors.join('; ')}`);
    }
    cached = result.value;
    cachedMtime = info.mtimeMs;
    return cached;
  }

  async function save(raw) {
    const result = validateConfig(raw);
    if (!result.ok) return result;
    await mkdir(dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify(result.value, null, 2)}\n`, 'utf8');
    await rename(tmp, filePath);
    cached = null;
    await load();
    return result;
  }

  return { load, save };
}
