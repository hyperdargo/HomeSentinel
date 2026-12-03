# HomeSentinel

**Outage watcher for websites self-hosted at home.** HomeSentinel runs on a separate always-on machine, checks your home-hosted sites from outside the house, works out whether one website failed or the whole home server went offline, and explains it to visitors while they wait.

![Node 20+](https://img.shields.io/badge/node-%E2%89%A520-3c873a)
![Dependencies: 0](https://img.shields.io/badge/dependencies-0-blue)
![Tests: 32 passing](https://img.shields.io/badge/tests-32%20passing-brightgreen)
![License: MIT](https://img.shields.io/badge/license-MIT-yellow)

Self-hosting at home works well until the power goes out, the internet provider has an outage, or you're updating one app. Visitors then get a bare Cloudflare `530` error page and no idea what happened or when it will be back.

HomeSentinel replaces that error page with a status page made for that moment:

- **It diagnoses the outage.** If one site is down and the others answer, it's maintenance on that site. If nothing answers, the home server, its power or its internet is down.
- **It shows where the connection breaks:** visitor → Cloudflare → status page → home internet → home server → site.
- **It gives an honest wait estimate.** You switch between *home* (back within hours) and *away* (1–2 days) from your phone.
- **It sends people back automatically** to the exact page they were trying to open, as soon as the site answers again.
- **It handles moved sites.** Set `movedTo` and visitors see the new address instead of a dead end.

---

## Contents

- [How it decides](#how-it-decides)
- [Architecture](#architecture)
- [Features](#features)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Admin panel](#admin-panel)
- [Deploying](#deploying)
- [The redirect Worker](#the-redirect-worker)
- [HTTP API](#http-api)
- [Security](#security)
- [Project layout](#project-layout)
- [Testing](#testing)
- [Good to know](#good-to-know)
- [Roadmap](#roadmap)
- [License](#license)

---

## How it decides

Every 30 seconds the server requests each site and classifies the response:

| Response | Counts as |
|---|---|
| `2xx`, `3xx`, `4xx`, `500` | **up**: something on the home server answered |
| `502`–`504`, `520`–`526`, `530`, timeout, no connection | **down**: the origin couldn't be reached |
| Redirect to the status page itself | **down**: the Worker caught a failure |

Then it combines the results into one verdict for the site the visitor came from:

```mermaid
flowchart TD
    A[Visitor lands on /alluva] --> M{movedTo set?}
    M -- yes --> MOVED["<b>Moved</b><br/>show the new address"]
    M -- no --> B{Is alluva answering?}
    B -- yes --> UP["<b>Back up</b><br/>count down 5s, then send them back"]
    B -- no --> C{Does any other site<br/>on the home server answer?}
    C -- yes --> MAINT["<b>Maintenance</b><br/>only this site is down"]
    C -- no --> OFF["<b>Home server offline</b><br/>power or internet at home"]
    OFF --> H{Owner at home?}
    H -- yes --> E1[Estimate: within a few hours]
    H -- no --> E2[Estimate: about 1–2 days]
```

The overview page (`/`) shows **all up**, **some down** or **offline** across every site.

## Architecture

```mermaid
flowchart LR
    V((Visitor)) --> CF[Cloudflare]
    CF -- Worker route --> W{{Redirect Worker}}
    W -- origin OK --> HOME[(Home server<br/>alluva, immich, ...)]
    W -- 52x / 530 on a page load --> HS[HomeSentinel<br/>Oracle Cloud VM]
    HS -- probes every 30s --> CF
```

- **HomeSentinel server** (`server/`): a zero-dependency Node HTTP server. It probes every site, keeps history (down since, last seen up) on disk, serves the status page, the JSON API and the admin panel.
- **Status page** (`public/`): plain HTML, CSS and ES modules, with no framework or build step.
- **Redirect Worker** (`deploy/cloudflare-worker.js`): sits in front of your home sites. It only steps in when Cloudflare can't reach the origin, and only for page loads.

The status server must run **outside** your home (a cloud VM, a VPS, a friend's server), otherwise it goes down with everything else.

## Features

**For visitors**
- A specific page per site (`/alluva`, `/immich`, ...) that says why that site is down
- A live signal-chain diagram showing where the connection stops
- "Down for 2 h 13 min" and "last seen up" times, plus a live local clock
- Announcements, global or for one site
- Automatic return to the original page, with a "Stay here" option
- Rechecks every 15 seconds while the tab is open, and pauses while the tab is hidden
- Works on phones, keyboard-accessible, and respects reduced-motion settings

**For you**
- Switch *home* or *away* and post a note from `/admin` on your phone
- Per-site `note`, `eta` and `movedTo`
- Config hot-reloads; a broken file never takes the page down, because the last good version keeps being served
- Down-since history survives restarts
- No database and no dependencies

**Design.** A dark "lights out at home" theme with a lamp-coloured accent that follows the server state. It uses two motion effects: a **clip-path reveal** as sections scroll in, and a **hyperspace tunnel** in the footer that jumps to light speed when your site comes back, just before the visitor is sent there.

## Quick start

```sh
git clone https://github.com/hyperdargo/HomeSentinel.git
cd HomeSentinel
npm start
```

Open http://127.0.0.1:8099/ for the overview, or http://127.0.0.1:8099/alluva for one site. No `npm install` is needed.

To try the admin panel:

```sh
ADMIN_TOKEN=$(openssl rand -base64 32) npm start
# open http://127.0.0.1:8099/admin and paste the token
```

## Configuration

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8099` | Port to listen on |
| `HOST` | `127.0.0.1` | Bind address. Keep it on localhost behind nginx. |
| `STATUS_HOST` | `homesentinel.ankitgupta.com.np` | Public hostname of the status page. Used to spot the Worker's redirects. |
| `CHECK_INTERVAL_MS` | `30000` | How often to probe. The minimum is 10 s; bad values fall back to 30 s. |
| `ADMIN_TOKEN` | *(empty)* | 24+ characters turns on `/admin`. Leave it empty to turn admin off. |
| `CONFIG_PATH` | `config/sites.json` | Config file location |
| `STATE_PATH` | `data/state.json` | Where history is kept |

### `config/sites.json`

```jsonc
{
  "owner": {
    "name": "Ankit",
    "location": "Nepal",     // shown as "ISP in Nepal"
    "atHome": true,          // true: "within a few hours", false: "about 1–2 days"
    "note": null             // shown on every down page
  },
  "announcements": [
    {
      "title": "Gyms moves to a new address next week",
      "body": "Same app, new home. Your account carries over.",
      "level": "warn",       // "info" | "warn"
      "date": "2026-12-01",
      "sites": ["gyms"],     // leave out to show on every page
      "link": "https://example.com/details"
    }
  ],
  "sites": [
    {
      "slug": "alluva",                              // becomes /alluva
      "name": "Alluva",
      "url": "https://alluva.ankitgupta.com.np/",    // the URL that gets probed
      "description": "Movies, TV shows and anime in one place.",
      "movedTo": null,       // "https://new-address/" turns on the Moved page
      "note": null,          // e.g. "Upgrading the database."
      "eta": null            // e.g. "Back by Friday"
    }
  ]
}
```

Rules are enforced on load and on save:
- Slugs are lowercase letters, numbers and dashes, and must be unique.
- Every URL must be a full `https://` address with no embedded credentials.
- Text fields have length limits.

Saving through the admin panel writes atomically. Editing the file by hand over SSH also works: it reloads on the next request.

## Admin panel

Open `/admin`, paste the `ADMIN_TOKEN`, and you can:

- Switch **At home / Away**, which changes the estimate on every page
- Post a **note** for all down pages, for example *"Power cut in Kathmandu, back tonight"*
- Edit the **full config** as JSON: sites, announcements, `movedTo`, `note`, `eta`

Invalid input is rejected with a readable list of problems. The token is kept only in that browser tab (`sessionStorage`), and wrong guesses are rate-limited per IP.

## Deploying

The example below uses an Oracle Cloud Always Free Ubuntu VM. Any Linux box outside your home works.

```sh
# 1. Node.js and the app
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs
sudo useradd --system --home /opt/homesentinel --shell /usr/sbin/nologin homesentinel
sudo git clone https://github.com/hyperdargo/HomeSentinel.git /opt/homesentinel
sudo mkdir -p /opt/homesentinel/data && sudo chown -R homesentinel:homesentinel /opt/homesentinel

# 2. Settings
sudo cp /opt/homesentinel/deploy/homesentinel.env.example /etc/homesentinel.env
sudo chmod 600 /etc/homesentinel.env
sudo nano /etc/homesentinel.env          # set ADMIN_TOKEN (openssl rand -base64 32)

# 3. Service (hardened systemd unit)
sudo cp /opt/homesentinel/deploy/homesentinel.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now homesentinel
curl http://127.0.0.1:8099/api/health    # {"ok":true}
```

**4. nginx and an HTTPS certificate.** Point a proxied Cloudflare `A` record at the VM first (`homesentinel` → VM IP). Then:

```sh
# Trust CF-Connecting-IP only from Cloudflare's own IP ranges
{ for ip in $(curl -s https://www.cloudflare.com/ips-v4) $(curl -s https://www.cloudflare.com/ips-v6); do
    echo "set_real_ip_from $ip;"; done; echo "real_ip_header CF-Connecting-IP;"; } \
  | sudo tee /etc/nginx/snippets/cloudflare-realip.conf

sudo cp /opt/homesentinel/deploy/nginx-homesentinel.conf /etc/nginx/sites-available/homesentinel
sudo ln -s /etc/nginx/sites-available/homesentinel /etc/nginx/sites-enabled/homesentinel
sudo nginx -t && sudo systemctl reload nginx

# Let's Encrypt certificate; certbot adds HTTPS and the HTTP -> HTTPS redirect, and renews automatically
sudo certbot --nginx -d homesentinel.ankitgupta.com.np
```

Set Cloudflare **SSL/TLS mode** to **Full (strict)** for the domain.

**Updating:**

```sh
cd /opt/homesentinel && sudo git pull && sudo systemctl restart homesentinel
```

## The redirect Worker

[deploy/cloudflare-worker.js](deploy/cloudflare-worker.js) is what sends visitors to HomeSentinel when a home site is down.

| Situation | Worker does |
|---|---|
| Origin answers normally | Passes the response through untouched |
| Origin unreachable, **page load** | `302` to `https://<status-host>/<subdomain>?from=<path>` |
| Origin unreachable, **API, image or app request** | Returns the real error, so apps such as the Immich mobile app fail normally |
| Request carries `x-homesentinel-probe` | Raw response, so the checker sees the truth |
| Request to the status host itself | Never touched, so it can't loop |

**Setup**

1. Cloudflare dashboard → **Workers & Pages** → Create → Worker. Paste the file. If your status page lives elsewhere, change `STATUS_HOST`. Deploy.
2. Worker → **Settings → Domains & Routes** → add a route per site, for example `alluva.ankitgupta.com.np/*`. Don't add one for the status host.
3. Set **Request limit failure mode** to **Fail open**. On the free plan (100k requests a day), busy sites then keep working normally if the limit is reached.
4. Test it by stopping one app at home and opening its URL. You should land on its HomeSentinel page.

## HTTP API

| Method & path | Auth | Returns |
|---|---|---|
| `GET /api/health` | none | `{ "ok": true }` |
| `GET /api/status?site=<slug>` | none | Verdict, owner info, announcements and every site's status, HTTP code, latency, `downSince` and `lastUpAt` |
| `GET /api/status?site=<slug>&fresh=1` | none | Same, after a new check (at most one every 10 s) |
| `GET /api/admin/config` | `Bearer <ADMIN_TOKEN>` | The current config |
| `PUT /api/admin/config` | `Bearer <ADMIN_TOKEN>` | Validates and saves; `422` with `details` on errors |

Example verdict:

```json
{ "kind": "maintenance", "slug": "alluva", "upCount": 7, "total": 8 }
```

`kind` is one of `checking`, `up`, `maintenance`, `offline` or `moved` for a site page, and `all-up`, `partial`, `offline` or `checking` for the overview.

## Security

- **No open redirect.** The `from` parameter only ever sends people back to the same origin as the configured site. `//evil.com`, `/\evil.com` and absolute URLs are refused.
- **No HTML injection.** Config text is rendered with `textContent` only, and the CSP allows scripts from `self` only.
- **Admin token** is compared using SHA-256 and `timingSafeEqual`. Wrong guesses are rate-limited (10 per 15 min per IP), bodies are capped at 64 KB, and admin is off without a token of 24+ characters.
- **No SSRF.** The server only probes URLs from the config, never from requests.
- **Static files** come from an allowlist built at startup, so path traversal isn't possible.
- **Headers:** CSP, `X-Frame-Options: DENY`, `nosniff`, a strict referrer policy and a restrictive permissions policy.
- **systemd sandbox:** `ProtectSystem=strict`, `NoNewPrivileges`, and write access only to `config/` and `data/`.

The server trusts `CF-Connecting-IP` for rate limiting. nginx overwrites that header with the visitor IP it verified against Cloudflare's ranges, so it can't be spoofed by calling the VM directly. Keep the app on `127.0.0.1`.

## Project layout

```
HomeSentinel/
├── config/sites.json            # your sites, owner and announcements
├── server/
│   ├── index.js                 # HTTP server and routes
│   ├── checker.js               # probing, classification, history
│   ├── verdict.js               # pure decision logic
│   ├── config.js                # validation, hot reload, atomic save
│   └── http.js                  # headers, static files, admin auth
├── public/
│   ├── index.html               # status page
│   ├── admin.html               # admin panel
│   ├── css/                     # site.css, admin.css
│   └── js/
│       ├── app.js               # polling, auto-return
│       ├── copy.js              # all wording, as pure functions
│       ├── dom.js               # safe rendering
│       ├── tunnel.js            # hyperspace footer (canvas)
│       └── paths.js, format.js  # URL safety, time formatting
├── deploy/
│   ├── cloudflare-worker.js     # the redirect
│   ├── homesentinel.service     # systemd unit
│   ├── homesentinel.env.example
│   └── nginx-homesentinel.conf   # reverse proxy (certbot adds HTTPS)
└── tests/                       # node:test, no dependencies
```

## Testing

```sh
npm test
```

32 tests cover:
- response classification and probing (timeouts, gateway errors)
- down-since and last-seen-up history
- every verdict, including moved sites and unknown slugs
- config validation, hot reload, and recovery from a broken file
- admin auth and rate limiting
- open-redirect protection in `from`
- all page wording for each state
- the redirect Worker: page loads vs API traffic, probe bypass, no loops

## Good to know

- **Restart after updating files.** Static files are loaded into memory at startup, while config edits apply live.
- **Cloudflare Access breaks detection.** If a site sits behind Cloudflare Access, Cloudflare answers its login redirect even when the house is dark, so that site looks up. Leave Access off monitored sites.
- **Auto-return won't loop.** The page only trusts a check made *after* the visitor arrived, so a site that just died can't bounce people back into the error.
- **"Maintenance" needs at least one other live site.** With a single site configured, any outage reads as "home server offline".

## Roadmap

These are planned and **not built yet**:

- [ ] Real-time alerts (Telegram, Discord, email, ntfy) when a site goes down or comes back
- [ ] API endpoint checks with expected status and response content
- [ ] Domain watch: DNS record changes, registration and TLS certificate expiry
- [ ] Network checks: ping/TCP for servers that aren't websites
- [ ] Root-cause hints from more signals (DNS, TLS, latency trends)
- [ ] Uptime history graphs and downloadable incident reports
- [ ] An editor for sites and announcements in the admin panel, beyond raw JSON

## License

[MIT](LICENSE) © hyperdargo
