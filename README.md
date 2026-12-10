# Tansen — Schedule & Stock

A mobile-first, installable Progressive Web App (PWA) for restaurant staff scheduling and weekly drink inventory tracking, hosted on **Cloudflare Workers**, **Cloudflare D1**, and **Durable Objects**.

## Features

- **Weekly Employee Scheduler**
  - Interactive Monday–Sunday grid defaulting to next week, with pinch-to-zoom, scrollwheel zoom, and drag panning.
  - 3-part clickable shift cells (**Name**, **Role**, **Time**) with focused 1-tap pickers, start-time aligned time presets, custom time/label support, `Trial` shifts, and inline up/down reordering.
  - Automatic visual warnings for booked-off conflicts (red), same-section overlapping doubles (orange), and morning + evening double shifts (`2x`).
  - Clone previous week's schedule in one tap.
  - High-resolution **Export JPG** rendered on HTML5 Canvas with bundled Century Gothic fonts to match the restaurant's printable schedule sheet.
- **Booked-Off Calendar**
  - Monthly calendar to mark single-day or date-range time-off requests per employee.
  - Automatically blocks scheduling booked-off staff (UI + API validation).
- **Drink Stock & Order Sheets**
  - Google-Drive-style folder grid of dated & timestamped stock count sessions (newest first, supports multiple counts on the same day, each starting fresh from `0`).
  - `0.5`-increment bottle counting with debounced background saving and low-stock highlights.
  - Zoomable **Export PNG** (full inventory) and **Order Sheet PNG** (low-stock items only) rendered at standardized print dimensions.
- **Drink Catalog**
  - Master list of drinks organized by color-coded categories with SKUs, optional compressed photos, and low-stock thresholds.
- **Real-Time Multi-Device Sync & Native-App Feel**
  - Live WebSocket sync across devices powered by a SQLite-backed Cloudflare Durable Object (`SyncHub`).
  - Stale-while-revalidate client caching for instant tab switching.
  - 3×3 Pattern Lock authentication with PBKDF2-SHA256 hashing, 30-day `HttpOnly` HMAC-SHA256 sessions, and D1-backed rate limiting.
  - Dark mode default with light mode toggle, installable PWA icons & service worker, and History API back-button navigation on Android & iOS.

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 6, Tailwind CSS v4, Lucide Icons
- **Backend:** Cloudflare Workers + Hono (`@cloudflare/vite-plugin`)
- **Database:** Cloudflare D1 (SQLite)
- **Real-Time Sync:** Cloudflare Durable Objects (WebSocket Hibernation API)

## Local Development

```bash
# Install dependencies
npm install

# Apply D1 migrations locally
npm run db:migrate:local

# Start local dev server (Workers + Vite HMR)
npm run dev

# Expose on local network for testing on phones
npm run dev -- --host 0.0.0.0 --port 5173
```

Create a `.dev.vars` file (gitignored) for local Worker secrets:

```env
SESSION_SECRET=your-random-dev-secret
```

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start Vite + Cloudflare Workers local dev server |
| `npm run typecheck` | Run TypeScript type checking (`tsc -b --noEmit`) |
| `npm run build` | Build client & Worker production bundles into `dist/` |
| `npm run db:migrate:local` | Apply D1 SQL migrations to local database |
| `npm run db:migrate:remote` | Apply D1 SQL migrations to production database |
| `npm run deploy` | Build and deploy via Wrangler |

## Deployment

Pushing to `main` automatically builds and deploys via **Cloudflare Workers Builds** (`npm run build` + `npx wrangler deploy`).

When adding a new SQL migration in `migrations/`, apply it to the remote D1 database before or alongside deployment:

```bash
npm run db:migrate:remote
```

## Project Structure

```text
├── migrations/          # D1 SQLite schema migrations
├── public/              # PWA manifest, icons, service worker, bundled fonts
├── src/
│   ├── client/          # React SPA (components, canvas exporters, cache, backNav)
│   └── worker/          # Hono API routes, auth, D1 seeding, SyncHub Durable Object
├── index.html
├── vite.config.ts
└── wrangler.jsonc
```
