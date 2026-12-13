// Service worker: lets the installed app open without a connection.
// - Pages: network first, falling back to the cached app shell when offline.
// - /assets/* (file names include a content hash): cache first, kept forever.
// - Other static files (icons, fonts, manifest): served from cache, refreshed in the background.
// - /api/*, WebSockets and /version.json are never cached, so data and update checks are always live.

const CACHE = "tansen-shell-v3";
const SHELL = ["/", "/theme-init.js", "/manifest.webmanifest", "/icon.svg", "/icon-192.png"];

async function precacheShell() {
  const cache = await caches.open(CACHE);
  await cache.addAll(SHELL);
  // Also cache the JS/CSS the current page references, so the first offline open works
  try {
    const html = await (await fetch("/", { cache: "no-store" })).text();
    const assets = Array.from(html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g), (m) => m[1]);
    await cache.addAll(assets);
  } catch {
    // Assets will be cached as they're requested instead
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(precacheShell().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })()
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (url.pathname === "/version.json") return;

  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(req);
          if (res.ok) {
            const cache = await caches.open(CACHE);
            cache.put("/", res.clone());
          }
          return res;
        } catch {
          return (await caches.match("/")) || Response.error();
        }
      })()
    );
    return;
  }

  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(
      (async () => {
        const cached = await caches.match(req);
        if (cached) return cached;
        const res = await fetch(req);
        if (res.ok) (await caches.open(CACHE)).put(req, res.clone());
        return res;
      })()
    );
    return;
  }

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(req);
      const network = fetch(req)
        .then((res) => {
          if (res.ok) cache.put(req, res.clone());
          return res;
        })
        .catch(() => cached || Response.error());
      return cached || network;
    })()
  );
});
