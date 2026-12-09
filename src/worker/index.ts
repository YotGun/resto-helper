import { Hono } from "hono";
import { readCookie, SESSION_COOKIE_NAME, verifySessionToken } from "./auth";
import { ensureSeeded, getSetting } from "./seed";
import { authRoutes } from "./routes/auth";
import { employeesRoutes } from "./routes/employees";
import { timeOffRoutes } from "./routes/timeoff";
import { schedulesRoutes } from "./routes/schedules";
import { inventoryRoutes } from "./routes/inventory";
import { settingsRoutes } from "./routes/settings";

const app = new Hono<{ Bindings: Env }>();

// Security & no-index headers on all API responses
app.use("*", async (c, next) => {
  await next();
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
  const ok = secret ? await verifySessionToken(cookie, secret, version) : false;
  if (!ok) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  await next();
});

app.route("/api/employees", employeesRoutes);
app.route("/api/time-off", timeOffRoutes);
app.route("/api/schedules", schedulesRoutes);
app.route("/api/inventory", inventoryRoutes);
app.route("/api/settings", settingsRoutes);

app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));

// Fallback to static assets (SPA) with security headers
app.all("*", async (c) => {
  const assetResponse = await c.env.ASSETS.fetch(c.req.raw);
  const headers = new Headers(assetResponse.headers);
  headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "no-referrer");
  return new Response(assetResponse.body, {
    status: assetResponse.status,
    statusText: assetResponse.statusText,
    headers,
  });
});

export default {
  fetch: app.fetch,
} satisfies ExportedHandler<Env>;
