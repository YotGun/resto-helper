import { Hono, type Context } from "hono";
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
  STAFF_PATTERN_HASH,
  type SessionRole,
  verifyPattern,
  verifySessionToken,
} from "../auth";
import { getSetting, setSetting } from "../seed";

const authRoutes = new Hono<{ Bindings: Env }>();

const MISSING_SECRET = "Server is missing SESSION_SECRET. Set it with `wrangler secret put SESSION_SECRET`.";

export async function getSessionRole(c: Context<{ Bindings: Env }>): Promise<SessionRole | null> {
  const secret = c.env.SESSION_SECRET;
  if (!secret) return null;
  const cookie = readCookie(c.req.header("Cookie"), SESSION_COOKIE_NAME);
  const version = (await getSetting(c.env.DB, "session_version")) ?? "1";
  return verifySessionToken(cookie, secret, version);
}

/** Only full sessions may view or change the unlock pattern. */
async function isFullSession(c: Context<{ Bindings: Env }>): Promise<boolean> {
  return (await getSessionRole(c)) === "full";
}

/**
 * Checks a drawn pattern against the stored hash, applying the same lockout rules as login.
 * With allowStaff, the staff pattern is also accepted and gives a staff role.
 */
async function checkPatternWithLockout(
  c: Context<{ Bindings: Env }>,
  pattern: unknown,
  allowStaff = false
): Promise<{ ok: true; role: SessionRole } | { ok: false; status: 400 | 401 | 429; error: string; retryAfterSeconds?: number }> {
  const ip = getClientIp(c.req.raw);
  const lockout = await checkLockout(c.env.DB, ip);
  if (lockout.locked) {
    return {
      ok: false,
      status: 429,
      error: `Too many attempts. Try again in ${lockout.retryAfterSeconds}s.`,
      retryAfterSeconds: lockout.retryAfterSeconds,
    };
  }

  const normalized = normalizePattern(pattern);
  if (!normalized) {
    return { ok: false, status: 400, error: "Draw a pattern connecting at least 4 dots." };
  }

  const storedHash = await getSetting(c.env.DB, "pattern_hash");
  let role: SessionRole | null = null;
  if (storedHash && (await verifyPattern(normalized, storedHash))) {
    role = "full";
  } else if (allowStaff && (await verifyPattern(normalized, STAFF_PATTERN_HASH))) {
    role = "staff";
  }
  if (!role) {
    const result = await recordAuthFailure(c.env.DB, ip);
    console.log(JSON.stringify({ event: "auth_failed", ip }));
    return {
      ok: false,
      status: 401,
      error:
        result.retryAfterSeconds > 0
          ? `Incorrect pattern. Locked for ${result.retryAfterSeconds}s.`
          : "Incorrect pattern.",
      retryAfterSeconds: result.retryAfterSeconds,
    };
  }

  await clearAuthFailure(c.env.DB, ip);
  return { ok: true, role };
}

authRoutes.get("/status", async (c) => {
  const role = await getSessionRole(c);
  return c.json(role ? { authenticated: true, role } : { authenticated: false });
});

authRoutes.post("/login", async (c) => {
  if (!c.env.SESSION_SECRET) return c.json({ error: MISSING_SECRET }, 500);

  let body: { pattern?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid request body" }, 400);
  }

  const check = await checkPatternWithLockout(c, body.pattern, true);
  if (!check.ok) {
    return c.json({ error: check.error, retryAfterSeconds: check.retryAfterSeconds }, check.status);
  }

  const version = (await getSetting(c.env.DB, "session_version")) ?? "1";
  const token = await createSessionToken(c.env.SESSION_SECRET, version, check.role);

  c.header("Set-Cookie", buildSessionCookie(token, c.req.url, false));
  console.log(JSON.stringify({ event: "auth_success", ip: getClientIp(c.req.raw), role: check.role }));
  return c.json({ ok: true, role: check.role });
});

authRoutes.post("/logout", (c) => {
  c.header("Set-Cookie", buildSessionCookie("", c.req.url, true));
  return c.json({ ok: true });
});

/** Step 1 of changing the pattern: confirm the current one before asking for a new one. */
authRoutes.post("/verify-pattern", async (c) => {
  if (!(await isFullSession(c))) return c.json({ error: "Unauthorized" }, 401);

  let body: { pattern?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid request body" }, 400);
  }

  const check = await checkPatternWithLockout(c, body.pattern);
  if (!check.ok) {
    const error = check.status === 401 ? check.error.replace("Incorrect pattern", "Current pattern is incorrect") : check.error;
    // 403 rather than 401 so the client doesn't treat it as a signed-out session
    return c.json(
      { error, retryAfterSeconds: check.retryAfterSeconds },
      check.status === 401 ? 403 : check.status
    );
  }
  return c.json({ ok: true });
});

authRoutes.post("/change-pattern", async (c) => {
  if (!c.env.SESSION_SECRET) return c.json({ error: MISSING_SECRET }, 500);
  if (!(await isFullSession(c))) return c.json({ error: "Unauthorized" }, 401);

  let body: { currentPattern?: unknown; newPattern?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid request body" }, 400);
  }

  const newNorm = normalizePattern(body.newPattern);
  if (!newNorm) {
    return c.json({ error: "Patterns must connect at least 4 dots." }, 400);
  }
  if (await verifyPattern(newNorm, STAFF_PATTERN_HASH)) {
    return c.json({ error: "That pattern is reserved for staff access. Choose a different one." }, 400);
  }

  const check = await checkPatternWithLockout(c, body.currentPattern);
  if (!check.ok) {
    return c.json(
      {
        error: check.status === 401 ? "Current pattern is incorrect." : check.error,
        retryAfterSeconds: check.retryAfterSeconds,
      },
      check.status === 401 ? 403 : check.status
    );
  }

  const version = (await getSetting(c.env.DB, "session_version")) ?? "1";
  const newHash = await hashPattern(newNorm);
  const nextVersion = String(Number(version) + 1);
  await setSetting(c.env.DB, "pattern_hash", newHash);
  await setSetting(c.env.DB, "session_version", nextVersion);

  const newToken = await createSessionToken(c.env.SESSION_SECRET, nextVersion);
  c.header("Set-Cookie", buildSessionCookie(newToken, c.req.url, false));
  return c.json({ ok: true });
});

export { authRoutes };
