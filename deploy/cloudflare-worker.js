// Cloudflare Worker: sends visitors to the status page when a home-server site is down.
//
// Route it on each site, e.g.  alluva.ankitgupta.com.np/*  (or  *.ankitgupta.com.np/*).
// It never runs for the status page itself.
//
// Behaviour:
//  • Origin answers normally  -> the response passes through untouched.
//  • Origin is gone (Cloudflare 52x / 530 / 502-504, or fetch throws):
//      - a page navigation   -> 302 to https://homesentinel.ankitgupta.com.np/<site>?from=<path>
//      - anything else (API, images, app traffic) -> the original error, so apps fail normally.
//  • Requests carrying x-homesentinel-probe (the status checker) always get the raw response.

const STATUS_HOST = 'homesentinel.ankitgupta.com.np';
const DOWN_STATUSES = new Set([502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 530]);

function isPageNavigation(request) {
  if (request.method !== 'GET') return false;
  const mode = request.headers.get('sec-fetch-mode');
  if (mode) return mode === 'navigate';
  return (request.headers.get('accept') ?? '').includes('text/html');
}

function statusPageUrl(url) {
  const slug = url.hostname.split('.')[0];
  const target = new URL(`https://${STATUS_HOST}/${encodeURIComponent(slug)}`);
  // `from` lets the status page send the visitor back to the exact page they wanted.
  target.searchParams.set('from', (url.pathname + url.search).slice(0, 1500));
  return target.toString();
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.hostname === STATUS_HOST || request.headers.has('x-homesentinel-probe')) {
      return fetch(request);
    }

    let response = null;
    try {
      response = await fetch(request);
    } catch {
      response = null;
    }

    if (response && !DOWN_STATUSES.has(response.status)) return response;
    if (!isPageNavigation(request)) {
      return response ?? new Response('Service temporarily unavailable', { status: 503 });
    }

    return new Response(null, {
      status: 302,
      headers: {
        location: statusPageUrl(url),
        'cache-control': 'no-store',
      },
    });
  },
};
