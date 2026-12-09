import { Hono } from "hono";
import {
  buildSessionCookie,
  checkLockout,
  clearAuthFailure,
  createSessionToken,
  getClientIp,
  hashPattern,
  normalizePattern,
  readCookie,
  recordAuthFailure,
  SESSION_COOKIE_NAME,
  verifyPattern,
  verifySessionToken,
  verifyTurnstileToken,
} from "../auth";
import { getSetting, setSetting } from "../seed";

const authRoutes = new Hono<{ Bindings: Env }>();

authRoutes.get("/status", async (c) => {
  const cookie = readCookie(c.req.header("Cookie"), SESSION_COOKIE_NAME);
  const version = (await getSetting(c.env.DB, "session_version")) ?? "1";
  const secret = c.env.SESSION_SECRET;
  const authenticated = secret ? await verifySessionToken(cookie, secret, version) : false;

  return c.json({
    authenticated,
    turnstileSiteKey: c.env.TURNSTILE_SITE_KEY || "",
    turnstileRequired: Boolean(c.env.TURNSTILE_SECRET_KEY),
  });
});

authRoutes.post("/login", async (c) => {
  const ip = getClientIp(c.req.raw);
  const lockout = await checkLockout(c.env.DB, ip);
  if (lockout.locked) {
    return c.json(
      {
        error: `Too many attempts. Try again in ${lockout.retryAfterSeconds}s.`,
        retryAfterSeconds: lockout.retryAfterSeconds,
      },
      429
    );
  }

  let body: { pattern?: unknown; turnstileToken?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid request body" }, 400);
  }

  const turnstileOk = await verifyTurnstileToken(
    body.turnstileToken,
    c.env.TURNSTILE_SECRET_KEY,
    ip
  );
  if (!turnstileOk) {
    return c.json({ error: "Bot verification failed. Please retry." }, 403);
  }

  const normalized = normalizePattern(body.pattern);
  if (!normalized) {
    return c.json({ error: "Draw a pattern connecting at least 4 dots." }, 400);
  }

  const storedHash = await getSetting(c.env.DB, "pattern_hash");
  const ok = storedHash ? await verifyPattern(normalized, storedHash) : false;

  if (!ok) {
    const result = await recordAuthFailure(c.env.DB, ip);
    console.log(JSON.stringify({ event: "auth_failed", ip }));
    return c.json(
      {
        error:
          result.retryAfterSeconds > 0
            ? `Incorrect pattern. Locked for ${result.retryAfterSeconds}s.`
            : "Incorrect pattern.",
        retryAfterSeconds: result.retryAfterSeconds,
      },
      401
    );
  }

  await clearAuthFailure(c.env.DB, ip);
  const version = (await getSetting(c.env.DB, "session_version")) ?? "1";
  const token = await createSessionToken(c.env.SESSION_SECRET, version);

  c.header("Set-Cookie", buildSessionCookie(token, c.req.url, false));
  console.log(JSON.stringify({ event: "auth_success", ip }));
  return c.json({ ok: true });
});

authRoutes.post("/logout", (c) => {
  c.header("Set-Cookie", buildSessionCookie("", c.req.url, true));
  return c.json({ ok: true });
});

authRoutes.post("/change-pattern", async (c) => {
  const cookie = readCookie(c.req.header("Cookie"), SESSION_COOKIE_NAME);
  const version = (await getSetting(c.env.DB, "session_version")) ?? "1";
  const authenticated = await verifySessionToken(cookie, c.env.SESSION_SECRET, version);
  if (!authenticated) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  let body: { currentPattern?: unknown; newPattern?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid request body" }, 400);
  }

  const currentNorm = normalizePattern(body.currentPattern);
  const newNorm = normalizePattern(body.newPattern);
  if (!currentNorm || !newNorm) {
    return c.json({ error: "Patterns must connect at least 4 dots." }, 400);
  }

  const storedHash = await getSetting(c.env.DB, "pattern_hash");
  const ok = storedHash ? await verifyPattern(currentNorm, storedHash) : false;
  if (!ok) {
    return c.json({ error: "Current pattern is incorrect." }, 403);
  }

  const newHash = await hashPattern(newNorm);
  const nextVersion = String(Number(version) + 1);
  await setSetting(c.env.DB, "pattern_hash", newHash);
  await setSetting(c.env.DB, "session_version", nextVersion);

  const newToken = await createSessionToken(c.env.SESSION_SECRET, nextVersion);
  c.header("Set-Cookie", buildSessionCookie(newToken, c.req.url, false));
  return c.json({ ok: true });
});

export { authRoutes };
