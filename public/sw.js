// Minimal pass-through Service Worker for PWA installability
// Keeps all API/WebSocket and app traffic live (no stale cache surprises)
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  // Never intercept API calls, WebSockets, or cross-origin requests
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) {
    return;
  }
  event.respondWith(fetch(event.request));
});
