# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

BitGlow is Jesse's studio site in Salem, OR (dark theme; mono/terminal styling only as small accents). The homepage presents his projects (Bit Party, Caneeli Designs, Dreamward) and points to the web design services, which have their own page. It consists of a static frontend and a PHP API backend, deployed on Hostinger.

## Architecture

**Frontend** (`/` root): Static HTML/CSS/JS — no build step.
- `index.html` + `home.css`: the studio homepage (projects, a short web design section, about, contact). Each project panel uses that project's own colors; the BitGlow chrome stays orange-on-dark. An inline script sends old links like `/#plans` to `/web-design/#plans`.
- The Dreamward panel on the homepage uses `assets/dreamward/`. Its screens (`logbook`, `night-capture`, `report`, plus `logbook-night` and `report-night`, which fade in over the day ones and must match them; 645×1328 `.webp`) are rendered from the app's own code with sample dreams, without a phone status bar because the page draws one. To swap a picture, crop off the status bar and keep the name and shape. Dreamward isn't released: no download link until Jesse says so, and no Monroe Institute names or trademarks.
- `web-design/index.html`: the web design services page (packages, work, care plans, FAQ, booking). Pricing here (build packages, care plans) must match the client contracts.
- `bit-party/index.html` + `bit-party.css` + `bit-party.js`: the Bit Party page in Bit Party's palette, with the waitlist form (posts to `/api/waitlist.php`). Images, the pixel wordmark and the TV/phone frames (`screens.css`) are in `assets/bit-party/`.
- `bit-party/update/`: the Bit Party firmware update page (ESP Web Tools). The page and its `.htaccess` (which widens the CSP so the install button's script can load from unpkg.com) come from `flasher/` in the Bit Party repo; change them there, don't hand-edit them here.
- `bit-party/how-to-update/`: the step-by-step update guide for owners, with its own `guide.css`. Its pictures are real screenshots in `assets/bit-party/update-guide/`, cropped so no tabs or bookmarks show. If the update page or its installer changes, check the guide still matches.
- **Bit Party firmware releases are published through the admin panel, not committed.** `tools/make_flasher.py` in the Bit Party repo builds `dist/bitparty_update_site.zip`; upload it in the panel's Bit Party tab. The panel writes `bit-party/update/manifest.json` and `bit-party/update/firmware/<version>/` on the server. Both are gitignored: never commit them. Hubs in people's homes read `https://bitglow.tech/bit-party/update/manifest.json`, so that URL and the manifest format must not change. The root `.htaccess` serves only the four `.bin` files of a release from `firmware/`.
- `script.js` handles the dot-grid background, scroll-in, the booking modal and contact form submission via `fetch`; `styles.css` holds the design system and is shared by every page.
- `bitparty/`: holds only an `.htaccess` that forwards bitparty.bitglow.tech (a Hostinger subdomain whose folder is `/public_html/bitparty`) and old `/bitparty/` links to `/bit-party/`, keeping the rest of the path. Don't put pages here.
- New or changed CSS/JS gets a `?v=YYYYMMDD` query on its `<link>`/`<script>`, because `.htaccess` lets browsers cache CSS and JS for a month.

**Admin Panel** (`manage-bitglow.html`, `admin.js`, `admin.css`): Protected admin interface with a sidebar (a top bar on phones) and hash-routed views: Today (everything waiting on Jesse plus upcoming calls), Calls, Messages, Leads (possible website clients: site problems with the page and date they were seen, contact log, follow-ups, CSV import), Clients (care plans, request deadlines, time logged), Availability, Bit Party (publish firmware releases and roll back) and the Bit Party waitlist (with a CSV download); each tab has its own color, set by `body[data-view]` in `admin.css`. The logo's cube carries the design: `drawBits()` in `admin.js` stacks each tab's numbers as cubes in its header, dark for what needs Jesse and lit for what's done. Doesn't load `styles.css`. Row buttons use `data-act` attributes handled by one click listener in `admin.js`. Not indexed by search engines. Authenticates via `/api/admin.php`.

**PHP API** (`/api/`) — Backend, deployed on Hostinger:
- `admin.php` — Admin panel endpoints (login, booking management)
- `clients.php` — Client & care plan tracker (clients, support requests with business-hour reply deadlines, time logged against plan allowances). Plan prices/allowances live in `CARE_PLANS` here; tables auto-create on first admin request
- `bitparty.php` — Bit Party firmware releases (check an uploaded zip, publish, make live, delete). Included by `admin.php`, which does the auth. Releases are recorded in the `bitparty_releases` table
- `leads.php` — Leads, their website problems and contact log. Included by `admin.php`, which does the auth. A lead marked "do not contact" is kept so the business can't be added again, and can't be edited or deleted. Lead contact details never go in the repo: load them with Import CSV
- `agent.php` — The morning lead agent's own endpoint, with its own key (`LEAD_AGENT_KEY_HASH` in `config.php`; off when that's missing) and daily limits. It can add leads, recheck findings, set the call list and draft emails, and nothing else. Its instructions are in `docs/LEAD_AGENT.md`
- `schedule.php` — Public scheduling/booking endpoints
- `waitlist.php` — Public Bit Party waitlist signup (email + kit/ready/not sure, honeypot, 20 per IP per 15 min). Rows land in the `waitlist` table
- `auth.php` — JWT authentication middleware
- `db.php` — SQLite database layer; creates its tables (including `waitlist` and `bitparty_releases`) on first use
- `config.php` — Server config with credentials (**gitignored — must be uploaded manually after each deploy**)
- `data/bitglow.db` — SQLite database (**gitignored**). `data/.htaccess` refuses all web requests to this folder, which also covers the api.bitglow.tech subdomain (it opens `/public_html/api` directly, where the root `.htaccess` rule may not apply). Keep it.

**PHP contact handler** (`/contact.php`): Standalone contact form endpoint.

## Deployment (Hostinger)

The site deploys from GitHub to Hostinger with hPanel's Git deploy, which pulls the **`main`** branch into `public_html`. Work on a branch, merge it into `main`, push, then click **Deploy** in hPanel → Advanced → Git. The deploy log lists `bitparty/default.php` as untracked; that's Hostinger's placeholder from creating the subdomain and is harmless. If a page still looks old after a deploy, flush the CDN cache (hPanel → Performance → CDN).

Important: `api/config.php` is gitignored and **will not be included in deploys**. After each deploy, verify it exists on the server or re-upload it via Hostinger File Manager.

Bit Party releases (`bit-party/update/manifest.json` and `firmware/`) are also gitignored and live only on the server. After a deploy, the admin panel's Bit Party tab warns if any went missing; uploading the same zip again puts them back.

`.htaccess` handles security headers, static asset caching, gzip compression, and blocks access to sensitive paths (`/api/data/`, `.env`, `.log` files).

## Environment Variables

**PHP** — `api/config.php` (not in repo, must exist on server):
Contains admin password hash, JWT secret, scheduling config, and database path. Optional: `LEAD_AGENT_KEY_HASH` (SHA-256 of the lead agent's key) and `OUTREACH_ADDRESS` (postal address for the footer of outreach emails).

## Manual Testing

No automated test suite exists. Run `php -S localhost:8000` in the repo root and open http://localhost:8000 (the PHP endpoints need a local `api/config.php` whose `DB_PATH` points somewhere writable). `python3 -m http.server` works for the static pages only.

## Documentation

Additional docs are in `/docs/`:
- Email setup, PHP deployment, SMTP config, business planning docs
