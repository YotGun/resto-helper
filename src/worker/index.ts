import { Hono } from "hono";
import { readCookie, SESSION_COOKIE_NAME, verifySessionToken } from "./auth";
import { ensureSeeded, getSetting } from "./seed";
import { SyncHub, type SyncScope } from "./syncHub";
import { authRoutes } from "./routes/auth";
import { employeesRoutes } from "./routes/employees";
import { timeOffRoutes } from "./routes/timeoff";
import { schedulesRoutes } from "./routes/schedules";
import { inventoryRoutes } from "./routes/inventory";
import { settingsRoutes } from "./routes/settings";

export { SyncHub };

const app = new Hono<{ Bindings: Env }>();

function scopeFromPath(path: string): SyncScope | null {
  if (path.startsWith("/api/schedules")) return "schedule";
  if (path.startsWith("/api/time-off")) return "timeoff";
  if (path.startsWith("/api/inventory")) return "inventory";
  if (path.startsWith("/api/employees")) return "employees";
  if (path.startsWith("/api/settings")) return "settings";
  return null;
}

/**
 * Staff sessions get Booked Off and Stock (including the drinks list) only. They can read the
 * employee list and settings because those pages and the app shell need them, but never write them.
 */
function staffMayAccess(method: string, path: string): boolean {
  if (path === "/api/sync") return true;
  if (path.startsWith("/api/time-off") || path.startsWith("/api/inventory")) return true;
  if (method === "GET" && (path === "/api/employees" || path === "/api/settings")) return true;
  return false;
}

// Security & no-index headers on all API responses (skip 101 WebSocket upgrades)
app.use("*", async (c, next) => {
  await next();
  if (c.res.status === 101) return;
  c.header("X-Robots-Tag", "noindex, nofollow, noarchive");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "no-referrer");
});

// Ensure D1 has initial seed data before handling API requests
app.use("/api/*", async (c, next) => {
  await ensureSeeded(c.env.DB);
  await next();
});

// Auth routes (status/login/logout public, change-pattern checks session internally)
app.route("/api/auth", authRoutes);

// Protect all other /api/* endpoints
app.use("/api/*", async (c, next) => {
  if (c.req.path.startsWith("/api/auth/")) {
    return next();
  }
  const cookie = readCookie(c.req.header("Cookie"), SESSION_COOKIE_NAME);
  const version = (await getSetting(c.env.DB, "session_version")) ?? "1";
  const secret = c.env.SESSION_SECRET;
  if (!secret) {
    return c.json(
      { error: "Server is missing SESSION_SECRET. Set it with `wrangler secret put SESSION_SECRET`." },
      500
    );
  }
  const role = await verifySessionToken(cookie, secret, version);
  if (!role) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  if (role === "staff" && !staffMayAccess(c.req.method, c.req.path)) {
    return c.json({ error: "Not available with this pattern." }, 403);
  }
  await next();

  // Broadcast live sync event to all connected devices after successful mutations
  if (
    ["POST", "PUT", "PATCH", "DELETE"].includes(c.req.method) &&
    c.res.status >= 200 &&
    c.res.status < 300
  ) {
    const scope = scopeFromPath(c.req.path);
    if (scope && c.env.SYNC_HUB) {
      const senderId = c.req.header("X-Client-Id") || undefined;
      const stub = c.env.SYNC_HUB.getByName("tansen-main");
      c.executionCtx.waitUntil(
        stub.broadcast({ type: "sync", scope, senderId, ts: Date.now() }).catch(() => {})
      );
    }
  }
});

// Real-time WebSocket endpoint for live cross-device sync
app.get("/api/sync", (c) => {
  const stub = c.env.SYNC_HUB.getByName("tansen-main");
  return stub.fetch(c.req.raw);
});

app.route("/api/employees", employeesRoutes);
app.route("/api/time-off", timeOffRoutes);
app.route("/api/schedules", schedulesRoutes);
app.route("/api/inventory", inventoryRoutes);
app.route("/api/settings", settingsRoutes);

app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));

// Pages may only load the app's own scripts, styles, fonts and images
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self' wss: ws:",
  "worker-src 'self'",
  "manifest-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
].join("; ");

// Fallback to static assets (SPA) with security headers
app.all("*", async (c) => {
  const assetResponse = await c.env.ASSETS.fetch(c.req.raw);
  const headers = new Headers(assetResponse.headers);
  headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "no-referrer");
  if ((headers.get("Content-Type") ?? "").includes("text/html")) {
    headers.set("Content-Security-Policy", CONTENT_SECURITY_POLICY);
  }
  return new Response(assetResponse.body, {
    status: assetResponse.status,
    statusText: assetResponse.statusText,
    headers,
  });
});

export default {
  fetch: app.fetch,
} satisfies ExportedHandler<Env>;
