// URL helpers. `from` comes from the query string, so it is untrusted:
// we only ever send people back to the site's own origin.

export function slugFromPath(pathname) {
  const match = /^\/([a-z0-9][a-z0-9-]{0,39})\/?$/.exec(pathname);
  return match ? match[1] : null;
}

export function safeReturnUrl(siteUrl, from) {
  let base;
  try {
    base = new URL(siteUrl);
  } catch {
    return null;
  }
  if (base.protocol !== 'https:') return null;
  const valid =
    typeof from === 'string' &&
    from.length <= 2000 &&
    from.startsWith('/') &&
    !from.startsWith('//') &&
    !from.includes('\\') &&
    from !== '/';
  if (!valid) return base.href;
  try {
    const target = new URL(from, base.origin);
    return target.origin === base.origin ? target.href : base.href;
  } catch {
    return base.href;
  }
}
