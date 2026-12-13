/**
 * Unsaved stock counts, kept on the device until the server confirms them.
 *
 * Counts are written here first (localStorage, so they survive closing the app), then sent
 * in the background. An entry is only removed once a save that included its latest value
 * succeeds. Failed saves are retried with backoff, when the connection comes back, and when
 * the app returns to the foreground. When the app is hidden, a last attempt is made with
 * `keepalive` so the request can finish after the page goes away.
 */

import { api } from "../api";

type Entry = { quantity: number; version: number };
type Stored = Record<string, { q: number; v: number }>;

const PREFIX = "tansen-stock-pending:";

export type StockSyncStatus = "idle" | "saving" | "saved" | "failed";

interface QueueState {
  status: StockSyncStatus;
  /** Unsaved counts per session id */
  pending: Map<number, number>;
}

let versionSeq = 0;
let status: StockSyncStatus = "idle";
let savedTimer: ReturnType<typeof setTimeout> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let retryDelay = 2000;
let inFlight: Promise<boolean> | null = null;
let started = false;
const listeners = new Set<(s: QueueState) => void>();

function key(sessionId: number) {
  return `${PREFIX}${sessionId}`;
}

function read(sessionId: number): Stored {
  try {
    const raw = localStorage.getItem(key(sessionId));
    return raw ? (JSON.parse(raw) as Stored) : {};
  } catch {
    return {};
  }
}

function write(sessionId: number, data: Stored) {
  try {
    if (Object.keys(data).length === 0) localStorage.removeItem(key(sessionId));
    else localStorage.setItem(key(sessionId), JSON.stringify(data));
  } catch {
    // Storage full or blocked: the in-flight save still carries the value
  }
}

export function pendingSessionIds(): number[] {
  const ids: number[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(PREFIX)) {
        const id = Number(k.slice(PREFIX.length));
        if (Number.isInteger(id)) ids.push(id);
      }
    }
  } catch {
    // Ignore
  }
  return ids;
}

function snapshotState(): QueueState {
  const pending = new Map<number, number>();
  for (const id of pendingSessionIds()) {
    const n = Object.keys(read(id)).length;
    if (n > 0) pending.set(id, n);
  }
  return { status, pending };
}

function notify() {
  const s = snapshotState();
  for (const l of listeners) l(s);
}

function setStatus(next: StockSyncStatus) {
  status = next;
  if (savedTimer) {
    clearTimeout(savedTimer);
    savedTimer = null;
  }
  if (next === "saved") {
    savedTimer = setTimeout(() => {
      if (status === "saved") {
        status = "idle";
        notify();
      }
    }, 1800);
  }
  notify();
}

export function subscribeStockQueue(fn: (s: QueueState) => void): () => void {
  listeners.add(fn);
  fn(snapshotState());
  return () => {
    listeners.delete(fn);
  };
}

/** Unsaved counts for one session, to lay over what the server returns */
export function getPendingCounts(sessionId: number): Map<number, Entry> {
  const data = read(sessionId);
  const map = new Map<number, Entry>();
  for (const [drinkId, e] of Object.entries(data)) {
    map.set(Number(drinkId), { quantity: e.q, version: e.v });
  }
  return map;
}

/** Records a count and schedules a save shortly after (taps in a row are sent together) */
export function queueStockCount(sessionId: number, drinkId: number, quantity: number): void {
  const data = read(sessionId);
  data[String(drinkId)] = { q: quantity, v: Date.now() * 1000 + (versionSeq++ % 1000) };
  write(sessionId, data);
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  retryDelay = 2000;
  if (status !== "failed") setStatus("saving");
  else notify();
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void flushStockQueue();
  }, 450);
}

/** Drops unsaved counts for a session that no longer exists */
export function discardPendingCounts(sessionId: number): void {
  write(sessionId, {});
  notify();
}

async function flushSession(sessionId: number, keepalive: boolean): Promise<boolean> {
  const data = read(sessionId);
  const entries = Object.entries(data);
  if (entries.length === 0) return true;
  const counts = entries.map(([drinkId, e]) => ({ drink_id: Number(drinkId), quantity: e.q }));
  try {
    await api.saveStockCounts(sessionId, counts, { keepalive });
  } catch {
    return false;
  }
  // Only clear entries that weren't changed again while the request was in flight
  const latest = read(sessionId);
  for (const [drinkId, e] of entries) {
    if (latest[drinkId]?.v === e.v) delete latest[drinkId];
  }
  write(sessionId, latest);
  return true;
}

/** Sends every unsaved count. Resolves true when nothing is left unsaved. */
export function flushStockQueue(opts: { keepalive?: boolean } = {}): Promise<boolean> {
  if (inFlight && !opts.keepalive) return inFlight;
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  const run = (async () => {
    const ids = pendingSessionIds();
    if (ids.length === 0) {
      if (status === "saving" || status === "failed") setStatus("saved");
      return true;
    }
    if (!opts.keepalive) setStatus("saving");
    let ok = true;
    for (const id of ids) {
      ok = (await flushSession(id, Boolean(opts.keepalive))) && ok;
    }
    if (opts.keepalive) return ok;

    const remaining = pendingSessionIds().length > 0;
    if (!ok) {
      setStatus("failed");
      scheduleRetry();
      return false;
    }
    if (remaining) {
      // Changed while saving: send the newer values
      setTimeout(() => void flushStockQueue(), 300);
      return false;
    }
    retryDelay = 2000;
    setStatus("saved");
    return true;
  })();
  if (!opts.keepalive) {
    inFlight = run.finally(() => {
      inFlight = null;
    });
    return inFlight;
  }
  return run;
}

function scheduleRetry() {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void flushStockQueue();
  }, retryDelay);
  retryDelay = Math.min(retryDelay * 2, 30_000);
}

/** Call once at startup: retries leftovers and saves when the app is hidden or closed */
export function startStockQueue(): void {
  if (started || typeof window === "undefined") return;
  started = true;

  window.addEventListener("online", () => {
    retryDelay = 2000;
    void flushStockQueue();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      if (pendingSessionIds().length > 0) void flushStockQueue({ keepalive: true });
    } else {
      retryDelay = 2000;
      void flushStockQueue();
    }
  });
  window.addEventListener("pagehide", () => {
    if (pendingSessionIds().length > 0) void flushStockQueue({ keepalive: true });
  });
  // Another tab on this device saved or added counts
  window.addEventListener("storage", (e) => {
    if (e.key?.startsWith(PREFIX)) notify();
  });

  if (pendingSessionIds().length > 0) void flushStockQueue();
}
