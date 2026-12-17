// PBKDF2 hash of the starting unlock pattern, used only when a brand-new database is seeded.
// The pattern itself is not stored in the repo. Change it in Settings after the first deploy.
const DEFAULT_PATTERN_HASH =
  "pbkdf2$100000$bfc0ad0a05de412fe5a9a153cea8042f$8cfc4df8b81b6488a86115c19d79b4966fc3a44f917e32f8c854375e585a134e";
// PBKDF2 hash of the staff unlock pattern. Staff sessions can only use Booked Off and Stock
// (including the drinks list); the schedule and settings stay hidden and blocked by the API.
const STAFF_PATTERN_HASH =
  "pbkdf2$100000$22d55276e03c5ca2e1bb01ed1f4b3a20$71c8addfeef189207c839da6269d9ea48fd3f2a04fd6a5245b1ebcae94c8ce73";
const SESSION_COOKIE_NAME = "tansen_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
const PBKDF2_ITERATIONS = 100_000;

export { DEFAULT_PATTERN_HASH, STAFF_PATTERN_HASH, SESSION_COOKIE_NAME, SESSION_TTL_SECONDS };

/** "full" unlocks everything; "staff" only Booked Off and Stock */
export type SessionRole = "full" | "staff";

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function fromHex(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function normalizePattern(pattern: unknown): string | null {
  if (!Array.isArray(pattern) || pattern.length < 4 || pattern.length > 9) {
    return null;
  }
  const seen = new Set<number>();
  const clean: number[] = [];
  for (const item of pattern) {
    if (typeof item !== "number" || !Number.isInteger(item) || item < 1 || item > 9) {
      return null;
    }
    if (seen.has(item)) return null;
    seen.add(item);
    clean.push(item);
  }
  return clean.join(",");
}

export async function hashPattern(patternStr: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode(patternStr),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    keyMaterial,
    256
  );
  return `pbkdf2$${PBKDF2_ITERATIONS}$${toHex(salt)}$${toHex(new Uint8Array(derived))}`;
}

export async function verifyPattern(patternStr: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iterations = Number(parts[1]);
  if (!Number.isFinite(iterations) || iterations < 10_000) return false;
  const salt = fromHex(parts[2]);
  const expected = fromHex(parts[3]);
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode(patternStr),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations,
      hash: "SHA-256",
    },
    keyMaterial,
    expected.length * 8
  );
  return timingSafeEqualBytes(new Uint8Array(derived), expected);
}

async function hmacSign(secret: string, data: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(data));
  return toHex(new Uint8Array(sig));
}

export async function createSessionToken(
  secret: string,
  version: string,
  role: SessionRole = "full"
): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const nonceBytes = new Uint8Array(8);
  crypto.getRandomValues(nonceBytes);
  // Full sessions keep the original 4-part token so devices already unlocked stay signed in
  const payload =
    role === "staff"
      ? `${version}.${exp}.${toHex(nonceBytes)}.staff`
      : `${version}.${exp}.${toHex(nonceBytes)}`;
  const sig = await hmacSign(secret, payload);
  return `${payload}.${sig}`;
}

/** Returns the session's role, or null if the token is missing, expired or invalid. */
export async function verifySessionToken(
  token: string | undefined,
  secret: string,
  expectedVersion: string
): Promise<SessionRole | null> {
  if (!token) return null;
  const parts = token.split(".");
  let role: SessionRole;
  if (parts.length === 4) role = "full";
  else if (parts.length === 5 && parts[3] === "staff") role = "staff";
  else return null;
  const [version, expStr] = parts;
  if (version !== expectedVersion) return null;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return null;
  const sigHex = parts[parts.length - 1];
  const payload = parts.slice(0, -1).join(".");
  const expectedSigHex = await hmacSign(secret, payload);
  if (sigHex.length !== expectedSigHex.length || !/^[0-9a-f]+$/.test(sigHex)) return null;
  return timingSafeEqualBytes(fromHex(sigHex), fromHex(expectedSigHex)) ? role : null;
}

export function getClientIp(request: Request): string {
  return (
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ||
    "127.0.0.1"
  );
}

export function buildSessionCookie(token: string, requestUrl: string, clear = false): string {
  const isHttps = requestUrl.startsWith("https://");
  const parts = [
    `${SESSION_COOKIE_NAME}=${clear ? "" : token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${clear ? 0 : SESSION_TTL_SECONDS}`,
  ];
  if (isHttps) parts.push("Secure");
  return parts.join("; ");
}

export function readCookie(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const idx = pair.indexOf("=");
    if (idx === -1) continue;
    const k = pair.slice(0, idx).trim();
    if (k === name) return pair.slice(idx + 1).trim();
  }
  return undefined;
}

export async function checkLockout(
  db: D1Database,
  ip: string
): Promise<{ locked: boolean; retryAfterSeconds: number }> {
  const now = Math.floor(Date.now() / 1000);
  const rows = await db
    .prepare("SELECT ip, failed_attempts, locked_until, updated_at FROM auth_lockouts WHERE ip IN (?, '__global__')")
    .bind(ip)
    .all<{ ip: string; failed_attempts: number; locked_until: number; updated_at: number }>();

  let maxWait = 0;
  for (const row of rows.results ?? []) {
    if (row.locked_until > now) {
      maxWait = Math.max(maxWait, row.locked_until - now);
    }
  }
  return { locked: maxWait > 0, retryAfterSeconds: maxWait };
}

export async function recordAuthFailure(db: D1Database, ip: string): Promise<{ retryAfterSeconds: number }> {
  const now = Math.floor(Date.now() / 1000);
  const keys = [ip, "__global__"];
  let maxWait = 0;

  for (const key of keys) {
    const existing = await db
      .prepare("SELECT failed_attempts, locked_until, updated_at FROM auth_lockouts WHERE ip = ?")
      .bind(key)
      .first<{ failed_attempts: number; locked_until: number; updated_at: number }>();

    // Reset counter if last failure was > 30 minutes ago
    const stale = existing && now - existing.updated_at > 1800;
    const attempts = (existing && !stale ? existing.failed_attempts : 0) + 1;
    let lockDuration = 0;

    if (key === "__global__") {
      // High threshold so one bad actor can't keep every device locked out
      if (attempts >= 100) lockDuration = 300;
    } else {
      if (attempts >= 15) lockDuration = 3600;
      else if (attempts >= 10) lockDuration = 900;
      else if (attempts >= 5) lockDuration = 60;
    }

    const lockedUntil = lockDuration > 0 ? now + lockDuration : 0;
    maxWait = Math.max(maxWait, lockDuration);

    await db
      .prepare(
        `INSERT INTO auth_lockouts (ip, failed_attempts, locked_until, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(ip) DO UPDATE SET
           failed_attempts = excluded.failed_attempts,
           locked_until = excluded.locked_until,
           updated_at = excluded.updated_at`
      )
      .bind(key, attempts, lockedUntil, now)
      .run();
  }

  return { retryAfterSeconds: maxWait };
}

export async function clearAuthFailure(db: D1Database, ip: string): Promise<void> {
  await db.prepare("DELETE FROM auth_lockouts WHERE ip = ?").bind(ip).run();
}
