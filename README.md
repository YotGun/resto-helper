# Tansen: Schedule & Stock

A mobile-first, installable Progressive Web App (PWA) for restaurant staff scheduling and weekly drink inventory tracking, hosted on **Cloudflare Workers**, **Cloudflare D1**, and **Durable Objects**.

## Features

- **Weekly Employee Scheduler**
  - Monday-Sunday grid defaulting to next week, with pinch zoom, scroll-wheel zoom and drag panning. Phones get a one-day-at-a-time **Day** view (swipe between days); the full grid stays one tap away.
  - 3-part clickable shift cells (**Name**, **Role**, **Time**). The add-shift sheet shows each person's shifts and hours this week, an AM/PM tag for doubles, booked-off reasons and weekly unavailability. On a computer, type a name or press 1-9 to pick, Enter to accept, Esc to close.
  - Drag a shift to move it to an empty slot or swap it with another (desktop). Up/Down in the edit sheet on phones.
  - Warnings: booked off (red), twice in one section (orange), usually unavailable (yellow), morning + evening (`2x`), and "Short" when a section is below the minimum staff set in Settings.
  - Copy any earlier week. **Undo** after Remove Shift, Clear Week and Copy Week.
  - **Export JPG** rendered on canvas with bundled Century Gothic fonts; warns if booked-off conflicts remain.
- **Booked-Off Calendar**
  - Tap a date (or a range up to 90 days) to book someone off. Changes show instantly, with Undo.
  - Offers to remove shifts the person is already scheduled for on those days.
  - Weekly "usually unavailable" rules (e.g. no Monday mornings) that warn without blocking.
- **Drink Stock & Order Sheets**
  - Dated, timestamped count days (newest first, several per day allowed, each starting fresh).
  - `0.5`-step counting. Counts are kept on the phone until the server confirms them, so nothing is lost on a weak signal; a pill shows Saving / Saved / Offline.
  - "X / Y counted" progress, a Next-uncounted button, sticky search and category jump, compact rows, screen kept awake while counting.
  - **Export PNG** (full count) and **Order Sheet** (low items only).
  - **Manage Drinks** (inside Stock): drinks with SKUs and minimums, categories you can rename, recolour and reorder. Removed drinks are archived, so past counts keep them.
- **Staff**
  - Removing someone hides them everywhere but keeps their name on past schedules. Adding the same name again restores them.
- **App**
  - Live WebSocket sync across devices (`SyncHub` Durable Object), stale-while-revalidate caching, toasts and in-app confirm sheets.
  - 3x3 pattern lock with PBKDF2-SHA256, 30-day `HttpOnly` HMAC sessions and D1-backed lockouts.
  - Installable PWA that opens offline, remembers the last tab, and supports the Back button on Android and iOS.

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 6, Tailwind CSS v4, Lucide Icons
- **Backend:** Cloudflare Workers + Hono (`@cloudflare/vite-plugin`)
- **Database:** Cloudflare D1 (SQLite)
- **Real-Time Sync:** Cloudflare Durable Objects (WebSocket Hibernation API)

## Local Development

```bash
# Install dependencies
npm install

# Generate Worker types (worker-configuration.d.ts is gitignored)
npm run cf-typegen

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
| `npm run cf-typegen` | Generate `worker-configuration.d.ts` (needed before `typecheck`) |
| `npm run typecheck` | Run TypeScript type checking (`tsc -b --noEmit`) |
| `npm test` | Run unit tests (Vitest, `tests/`) |
| `npm run build` | Build client & Worker production bundles into `dist/` |
| `npm run db:migrate:local` | Apply D1 SQL migrations to local database |
| `npm run db:migrate:remote` | Apply D1 SQL migrations to production database |
| `npm run deploy` | Build and deploy via Wrangler |

## Deployment

Pushing to `main` automatically builds and deploys via **Cloudflare Workers Builds** (`npm run build` + `npx wrangler deploy`).

When adding a new SQL migration in `migrations/`, apply it to the remote D1 database **before** pushing the code that needs it:

```bash
npm run db:migrate:remote
```

D1 runs each migration in a transaction, where `PRAGMA foreign_keys = OFF` has no effect. When rebuilding a table that others reference, use `PRAGMA defer_foreign_keys = on` or copy the child rows out and back, or `ON DELETE CASCADE` will delete them.

## Unlock pattern

A new database is seeded with a default pattern whose PBKDF2 hash is in `src/worker/auth.ts`. Change it in **Settings > Unlock Pattern** after the first deploy. The hash keeps the pattern out of the repo as plain text, but a 3x3 pattern has few enough combinations that it could be guessed from the hash, so keep the repo private too.

## Project Structure

```text
├── migrations/          # D1 SQLite schema migrations
├── public/              # PWA manifest, icons, service worker, bundled fonts
├── tests/               # Vitest unit tests
├── src/
│   ├── client/          # React SPA (components, schedule/, lib/ helpers, canvas exporters)
│   └── worker/          # Hono API routes, auth, D1 seeding, SyncHub Durable Object
├── index.html
├── vite.config.ts
└── wrangler.jsonc
```
