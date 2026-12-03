// Pure logic that turns probe results into what the page should say.
//
// For a single site:
//   moved        -> the site has a new address (set in config)
//   up           -> it answers again, send people back
//   maintenance  -> it is down but other home-server sites answer
//   offline      -> nothing on the home server answers (power / internet)
//   checking     -> no probe result yet
// For the overview page (no site): all-up | partial | offline | checking

export function computeVerdict({ slug, sites, records }) {
  const statusOf = (s) => records?.[s.slug]?.status ?? 'unknown';
  const live = sites.filter((s) => !s.movedTo);
  const upCount = live.filter((s) => statusOf(s) === 'up').length;
  const knownCount = live.filter((s) => statusOf(s) !== 'unknown').length;
  const base = { upCount, total: live.length };

  if (!slug) {
    if (live.length === 0) return { kind: 'all-up', ...base }; // every site moved away
    if (knownCount === 0) return { kind: 'checking', ...base };
    if (upCount === live.length) return { kind: 'all-up', ...base };
    if (upCount === 0 && knownCount === live.length) return { kind: 'offline', ...base };
    if (upCount === 0) return { kind: 'checking', ...base };
    return { kind: 'partial', ...base };
  }

  const site = sites.find((s) => s.slug === slug);
  if (!site) {
    const overview = computeVerdict({ slug: null, sites, records });
    return { ...overview, kind: 'unknown-site', overviewKind: overview.kind, slug };
  }
  if (site.movedTo) return { kind: 'moved', slug, ...base };

  const own = statusOf(site);
  if (own === 'up') return { kind: 'up', slug, ...base };
  if (own === 'unknown') return { kind: 'checking', slug, ...base };

  const others = live.filter((s) => s.slug !== slug);
  if (others.some((s) => statusOf(s) === 'up')) return { kind: 'maintenance', slug, ...base };
  if (others.length && others.some((s) => statusOf(s) === 'unknown')) return { kind: 'checking', slug, ...base };
  return { kind: 'offline', slug, ...base };
}

/** Announcements shown on a page: global ones plus those scoped to this site. */
export function announcementsFor(slug, announcements) {
  return announcements.filter((a) => !a.sites || (slug && a.sites.includes(slug)));
}
