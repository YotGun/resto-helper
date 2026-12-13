import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  CalendarPlus,
  Check,
  ChevronsDown,
  ClipboardList,
  CloudOff,
  Download,
  FolderOpen,
  Minus,
  Package,
  Plus,
  Rows3,
  Search,
  Trash2,
  Wine,
  X,
} from "lucide-react";
import { api, ApiError } from "../api";
import type { DrinkCategory, StockCountItem, StockSession } from "../types";
import {
  formatCurrentTimeInput,
  formatIsoDate,
  formatSessionTime,
  parseIsoDate,
} from "../lib/dates";
import { getCached, setCached } from "../lib/cache";
import { useBackLayer } from "../lib/backNav";
import {
  discardPendingCounts,
  flushStockQueue,
  getPendingCounts,
  pendingSessionIds,
  queueStockCount,
  subscribeStockQueue,
  type StockSyncStatus,
} from "../lib/stockQueue";
import { formatQty, isLowStock } from "../lib/stock";
import { toast } from "../lib/toast";
import { confirmDialog } from "../lib/confirm";
import { StockExportModal } from "./StockExportModal";
import { DrinksPage } from "./DrinksPage";

const COMPACT_KEY = "tansen-stock-compact";

function formatSessionDateLabel(iso: string): string {
  const dt = parseIsoDate(iso);
  return dt.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function getDateBadgeParts(iso: string): { month: string; day: number; weekday: string } {
  const dt = parseIsoDate(iso);
  return {
    month: dt.toLocaleDateString("en-US", { month: "short" }).toUpperCase(),
    day: dt.getDate(),
    weekday: dt.toLocaleDateString("en-US", { weekday: "long" }),
  };
}

function haptic() {
  try {
    navigator.vibrate?.(5);
  } catch {
    // Not supported (iOS)
  }
}

/** Keeps the screen on while a count is open, so the phone doesn't lock between shelves */
function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;
    const request = async () => {
      try {
        const next = await navigator.wakeLock.request("screen");
        if (cancelled) next.release().catch(() => {});
        else lock = next;
      } catch {
        // Denied (e.g. battery saver): counting still works
      }
    };
    request();
    // The lock is dropped whenever the page is hidden; take it again on return
    const onVisible = () => {
      if (document.visibilityState === "visible") request();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      lock?.release().catch(() => {});
    };
  }, [active]);
}

interface InventoryPageProps {
  syncTick?: number;
}

export function InventoryPage({ syncTick = 0 }: InventoryPageProps) {
  const initialSessionsCache = useMemo(
    () => getCached<StockSession[]>("stock-sessions"),
    []
  );
  const [sessions, setSessions] = useState<StockSession[]>(() => initialSessionsCache ?? []);
  // null = grid of all stock dates; number = inside a specific stock date
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
  const [categories, setCategories] = useState<DrinkCategory[]>([]);
  const [items, setItems] = useState<StockCountItem[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(!initialSessionsCache);
  const [loadingItems, setLoadingItems] = useState(false);
  const [managingDrinks, setManagingDrinks] = useState(false);

  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [lowOnly, setLowOnly] = useState(false);
  const [compact, setCompact] = useState(() => localStorage.getItem(COMPACT_KEY) === "1");
  const [currentCatKey, setCurrentCatKey] = useState<string | null>(null);
  const [flashDrinkId, setFlashDrinkId] = useState<number | null>(null);
  const [exportModalMode, setExportModalMode] = useState<"all" | "order" | null>(null);
  const [editingInput, setEditingInput] = useState<{ drinkId: number; value: string } | null>(null);

  // Save status from the on-device queue
  const [syncStatus, setSyncStatus] = useState<StockSyncStatus>("idle");
  const [pendingBySession, setPendingBySession] = useState<Map<number, number>>(new Map());

  // New Count Day modal
  const [newDayModal, setNewDayModal] = useState(false);
  const [newDate, setNewDate] = useState(() => formatIsoDate(new Date()));
  const [newTime, setNewTime] = useState(() => formatCurrentTimeInput(new Date()));
  const [newNote, setNewNote] = useState("");
  const [creatingDay, setCreatingDay] = useState(false);
  const [createError, setCreateError] = useState("");

  const activeSessionRef = useRef<number | null>(null);
  activeSessionRef.current = activeSessionId;
  const stickyRef = useRef<HTMLDivElement | null>(null);
  const restoredScrollRef = useRef<number | null>(null);

  useWakeLock(activeSessionId !== null);

  useEffect(() => {
    localStorage.setItem(COMPACT_KEY, compact ? "1" : "0");
  }, [compact]);

  useEffect(
    () =>
      subscribeStockQueue((s) => {
        setSyncStatus(s.status);
        setPendingBySession(s.pending);
      }),
    []
  );

  const loadSessions = useCallback(async (silent = false) => {
    if (!silent) {
      const cached = getCached<StockSession[]>("stock-sessions");
      if (cached) {
        setSessions(cached);
        setLoadingSessions(false);
      } else {
        setLoadingSessions(true);
      }
    }
    try {
      const res = await api.getStockSessions();
      setSessions(res.sessions);
      setCached("stock-sessions", res.sessions);
      // Drop unsaved counts for days deleted on another device (the server would reject them)
      const live = new Set(res.sessions.map((s) => s.id));
      for (const sid of pendingSessionIds()) if (!live.has(sid)) discardPendingCounts(sid);
      // If the open day was deleted on another device, go back to the grid
      setActiveSessionId((prev) => {
        if (prev !== null && !res.sessions.some((s) => s.id === prev)) return null;
        return prev;
      });
    } catch (err) {
      if (!silent) toast.error(err, "Couldn't load stock days.");
    } finally {
      if (!silent) setLoadingSessions(false);
    }
  }, []);

  /** Lays unsaved on-device counts over whatever the server or cache says */
  const withPending = useCallback((sessionId: number, list: StockCountItem[]) => {
    const pending = getPendingCounts(sessionId);
    if (pending.size === 0) return list;
    return list.map((item) => {
      const p = pending.get(item.drink_id);
      return p ? { ...item, quantity: p.quantity, counted: 1 } : item;
    });
  }, []);

  const loadSessionDetail = useCallback(
    async (sessionId: number, silent = false) => {
      const cacheKey = `stock-session:${sessionId}`;
      if (!silent) {
        const cached = getCached<{ categories: DrinkCategory[]; items: StockCountItem[] }>(cacheKey);
        if (cached) {
          setCategories(cached.categories);
          setItems(withPending(sessionId, cached.items));
          setLoadingItems(false);
        } else {
          setLoadingItems(true);
        }
      }
      try {
        const res = await api.getStockSessionDetail(sessionId);
        if (activeSessionRef.current !== sessionId) return;
        setCategories(res.categories);
        setItems(withPending(sessionId, res.items));
        setCached(cacheKey, { categories: res.categories, items: res.items });
      } catch (err) {
        if (!silent && !getCached(cacheKey)) toast.error(err, "Couldn't load this count.");
      } finally {
        if (!silent) setLoadingItems(false);
      }
    },
    [withPending]
  );

  useEffect(() => {
    loadSessions(false);
  }, [loadSessions]);

  useEffect(() => {
    if (activeSessionId !== null) {
      loadSessionDetail(activeSessionId, false);
    } else {
      setItems([]);
    }
  }, [activeSessionId, loadSessionDetail]);

  useEffect(() => {
    if (syncTick > 0) {
      loadSessions(true);
      if (activeSessionRef.current !== null) {
        loadSessionDetail(activeSessionRef.current, true);
      }
    }
  }, [syncTick, loadSessions, loadSessionDetail]);

  const saveScrollPosition = () => {
    if (activeSessionRef.current !== null) {
      sessionStorage.setItem(`stock-scroll:${activeSessionRef.current}`, String(window.scrollY));
    }
  };

  const openSession = (sessionId: number) => {
    setSearch("");
    setSearchOpen(false);
    setLowOnly(false);
    setCurrentCatKey(null);
    restoredScrollRef.current = null;
    setActiveSessionId(sessionId);
  };

  const goBackToGrid = () => {
    saveScrollPosition();
    // Unsaved counts stay queued on the device and keep retrying in the background
    void flushStockQueue();
    setActiveSessionId(null);
    loadSessions(true);
    window.scrollTo({ top: 0 });
  };

  useBackLayer(activeSessionId !== null, goBackToGrid);
  useBackLayer(newDayModal, () => setNewDayModal(false));
  useBackLayer(Boolean(exportModalMode), () => setExportModalMode(null));
  useBackLayer(managingDrinks, () => setManagingDrinks(false));

  // Leaving the tab mid-count: remember where we were
  useEffect(() => () => saveScrollPosition(), []);

  // Return to the same spot when reopening a day
  useEffect(() => {
    if (activeSessionId === null || loadingItems || items.length === 0) return;
    if (restoredScrollRef.current === activeSessionId) return;
    restoredScrollRef.current = activeSessionId;
    const saved = Number(sessionStorage.getItem(`stock-scroll:${activeSessionId}`));
    if (saved > 0) requestAnimationFrame(() => window.scrollTo({ top: saved }));
  }, [activeSessionId, loadingItems, items.length]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? null,
    [sessions, activeSessionId]
  );

  // (#1), (#2) suffix when several counts share a date
  const duplicateIndexById = useMemo(() => {
    const totals = new Map<string, number>();
    for (const s of sessions) {
      totals.set(s.count_date, (totals.get(s.count_date) ?? 0) + 1);
    }
    const chronological = [...sessions].sort(
      (a, b) => a.count_date.localeCompare(b.count_date) || a.id - b.id
    );
    const seen = new Map<string, number>();
    const map = new Map<number, number | null>();
    for (const s of chronological) {
      const idx = (seen.get(s.count_date) ?? 0) + 1;
      seen.set(s.count_date, idx);
      map.set(s.id, (totals.get(s.count_date) ?? 0) > 1 ? idx : null);
    }
    return map;
  }, [sessions]);

  const setItemQuantity = (drinkId: number, nextQty: number) => {
    const sid = activeSessionRef.current;
    if (sid === null) return;
    const cleanQty = Math.max(0, Math.round(nextQty * 100) / 100);
    queueStockCount(sid, drinkId, cleanQty);
    setItems((prev) =>
      prev.map((item) =>
        item.drink_id === drinkId ? { ...item, quantity: cleanQty, counted: 1 } : item
      )
    );
  };

  const adjustItem = (drinkId: number, delta: number) => {
    const current = items.find((i) => i.drink_id === drinkId);
    if (!current) return;
    const nextQty = Math.max(0, Math.round((current.quantity + delta) * 100) / 100);
    // Tapping − at 0 still marks the drink as counted (empty)
    if (nextQty === current.quantity && current.counted) return;
    haptic();
    setEditingInput((cur) => (cur?.drinkId === drinkId ? null : cur));
    setItemQuantity(drinkId, nextQty);
  };

  const handleCreateDay = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError("");
    if (!newDate) {
      setCreateError("Pick a date.");
      return;
    }
    setCreatingDay(true);
    try {
      void flushStockQueue();
      const res = await api.createStockSession(newDate, newNote, newTime);
      await loadSessions(true);
      openSession(res.session.id);
      setNewNote("");
      setNewDayModal(false);
    } catch (err) {
      setCreateError(err instanceof ApiError ? err.message : "Could not create stock day.");
    } finally {
      setCreatingDay(false);
    }
  };

  const handleDeleteSession = async (session: StockSession) => {
    const ok = await confirmDialog({
      title: `Delete the count for ${formatSessionDateLabel(session.count_date)}?`,
      message: "All counts in this day are deleted. This can't be undone.",
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    try {
      await api.deleteStockSession(session.id);
      discardPendingCounts(session.id);
      if (activeSessionId === session.id) setActiveSessionId(null);
      await loadSessions(true);
    } catch (err) {
      toast.error(err, "Couldn't delete this count.");
    }
  };

  const lowStockItems = useMemo(() => items.filter(isLowStock), [items]);
  const countedTotal = useMemo(() => items.filter((i) => i.counted).length, [items]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (lowOnly && !isLowStock(item)) return false;
      if (q && !item.name.toLowerCase().includes(q) && !item.sku.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [items, lowOnly, search]);

  const groupedItems = useMemo(() => {
    const map = new Map<
      string,
      { key: string; categoryId: number | null; name: string; color: string; items: StockCountItem[] }
    >();
    for (const item of filteredItems) {
      const key = `${item.category_sort_order}:${item.category_id ?? "none"}`;
      let group = map.get(key);
      if (!group) {
        group = {
          key,
          categoryId: item.category_id,
          name: item.category_name,
          color: item.category_color,
          items: [],
        };
        map.set(key, group);
      }
      group.items.push(item);
    }
    return Array.from(map.values());
  }, [filteredItems]);

  /** Scrolls so an element sits just below the sticky controls */
  const scrollBelowSticky = (el: HTMLElement) => {
    const stickyBottom = stickyRef.current?.getBoundingClientRect().bottom ?? 120;
    const top = el.getBoundingClientRect().top + window.scrollY - stickyBottom - 8;
    window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
  };

  const jumpToCategory = (key: string) => {
    const el = document.getElementById(`stock-cat-${key}`);
    if (el) {
      setCurrentCatKey(key);
      scrollBelowSticky(el);
    }
  };

  const jumpToNextUncounted = () => {
    const stickyBottom = stickyRef.current?.getBoundingClientRect().bottom ?? 0;
    const uncounted = filteredItems.filter((i) => !i.counted);
    if (uncounted.length === 0) return;
    // First uncounted drink below the current view, or wrap to the top
    const below = uncounted.find((i) => {
      const el = document.getElementById(`stock-drink-${i.drink_id}`);
      return el && el.getBoundingClientRect().top > stickyBottom + 60;
    });
    const target = below ?? uncounted[0];
    const el = document.getElementById(`stock-drink-${target.drink_id}`);
    if (!el) return;
    scrollBelowSticky(el);
    setFlashDrinkId(target.drink_id);
    setTimeout(() => setFlashDrinkId((cur) => (cur === target.drink_id ? null : cur)), 1500);
  };

  // Highlight the category pill for the section currently under the sticky bar
  useEffect(() => {
    if (activeSessionId === null || groupedItems.length === 0) return;
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const stickyBottom = stickyRef.current?.getBoundingClientRect().bottom ?? 0;
        let current: string | null = groupedItems[0]?.key ?? null;
        for (const g of groupedItems) {
          const el = document.getElementById(`stock-cat-${g.key}`);
          if (el && el.getBoundingClientRect().top <= stickyBottom + 16) current = g.key;
        }
        setCurrentCatKey(current);
      });
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
    };
  }, [activeSessionId, groupedItems]);

  const unsavedTotal = Array.from(pendingBySession.values()).reduce((n, v) => n + v, 0);

  // -------------------------------------------------------------------------
  // Drink list (opened from "Manage Drinks")
  // -------------------------------------------------------------------------
  if (managingDrinks) {
    return <DrinksPage syncTick={syncTick} onBack={() => setManagingDrinks(false)} />;
  }

  // -------------------------------------------------------------------------
  // VIEW 1: Grid of stock count days (most recent first)
  // -------------------------------------------------------------------------
  if (activeSessionId === null || !activeSession) {
    const openNewDay = () => {
      const now = new Date();
      setCreateError("");
      setNewDate(formatIsoDate(now));
      setNewTime(formatCurrentTimeInput(now));
      setNewNote("");
      setNewDayModal(true);
    };

    return (
      <div className="space-y-4">
        <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold flex items-center gap-2">
            <Package className="w-5 h-5 text-amber-500" />
            Stock Counts
          </h2>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setManagingDrinks(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors"
            >
              <Wine className="w-4 h-4" />
              Manage Drinks
            </button>
            <button
              type="button"
              onClick={openNewDay}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950 shadow-sm transition-colors"
            >
              <CalendarPlus className="w-4 h-4" />
              New Count Day
            </button>
          </div>
        </div>

        {unsavedTotal > 0 && syncStatus === "failed" && (
          <div className="rounded-xl px-4 py-3 bg-red-500/10 border border-red-500/30 text-red-700 dark:text-red-300 text-sm flex items-center gap-2">
            <CloudOff className="w-4 h-4 shrink-0" />
            {unsavedTotal} count{unsavedTotal === 1 ? "" : "s"} not saved yet. They&apos;re kept
            on this phone and will send when the connection is back.
          </div>
        )}

        {loadingSessions && sessions.length === 0 ? (
          <div className="h-32" />
        ) : sessions.length === 0 ? (
          <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-dashed border-zinc-300 dark:border-zinc-800 p-10 text-center space-y-3">
            <FolderOpen className="w-10 h-10 text-amber-500 mx-auto" />
            <div className="space-y-1">
              <h3 className="font-semibold text-base">No stock count days yet</h3>
              <p className="text-sm text-zinc-500 max-w-md mx-auto">
                Start your first stock day to count all drinks fresh from 0. Past days stay saved
                here in order.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={openNewDay}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950"
              >
                <CalendarPlus className="w-4 h-4" />
                Start First Count Day
              </button>
              <button
                type="button"
                onClick={() => setManagingDrinks(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-semibold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700"
              >
                <Wine className="w-4 h-4" />
                View Drink List
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
            {sessions.map((session, idx) => {
              const parts = getDateBadgeParts(session.count_date);
              const timeStr = formatSessionTime(session.count_time, session.created_at);
              const dupNum = duplicateIndexById.get(session.id);
              const low = session.low_count ?? 0;
              const unsaved = pendingBySession.get(session.id) ?? 0;

              return (
                <button
                  key={session.id}
                  type="button"
                  onClick={() => openSession(session.id)}
                  className="group rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 hover:border-amber-500/70 transition-shadow duration-150 shadow-xs hover:shadow-md p-3.5 sm:p-4 text-left flex flex-col justify-between gap-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-500"
                >
                  {/* Calendar badge (+ year underneath) + weekday & time */}
                  <div className="flex items-start gap-2.5">
                    <div className="flex flex-col items-center shrink-0">
                      <div className="w-12 h-12 rounded-xl bg-amber-500/15 border border-amber-500/30 flex flex-col items-center justify-center">
                        <span className="text-[10px] font-extrabold tracking-wider text-amber-600 dark:text-amber-400 leading-none">
                          {parts.month}
                        </span>
                        <span className="text-lg font-extrabold text-zinc-900 dark:text-zinc-100 leading-tight">
                          {parts.day}
                        </span>
                      </div>
                      <span className="text-[10px] font-semibold text-zinc-500 dark:text-zinc-400 mt-1 leading-none">
                        {session.count_date.slice(0, 4)}
                      </span>
                    </div>

                    <div className="min-w-0 flex-1 pt-0.5">
                      <div className="text-sm sm:text-base font-extrabold text-zinc-900 dark:text-zinc-100 group-hover:text-amber-500 transition-colors leading-tight">
                        {parts.weekday}
                      </div>
                      {(timeStr || (idx === 0 && !session.note)) && (
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs font-medium text-zinc-500 dark:text-zinc-400 mt-1">
                          {timeStr && (
                            <span className="whitespace-nowrap font-semibold text-zinc-700 dark:text-zinc-300">
                              {timeStr}
                            </span>
                          )}
                          {idx === 0 && !session.note ? (
                            <span className="whitespace-nowrap text-amber-600 dark:text-amber-400 font-semibold">
                              {timeStr ? "/ Latest" : "Latest"}
                            </span>
                          ) : null}
                        </div>
                      )}
                      {dupNum && (
                        <div className="mt-1">
                          <span className="inline-block text-xs font-extrabold px-1.5 py-0.5 rounded-md bg-amber-500/20 text-amber-600 dark:text-amber-400 leading-none">
                            #{dupNum}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  {session.note && (
                    <div className="text-sm font-bold text-zinc-800 dark:text-zinc-200 truncate">
                      {session.note}
                    </div>
                  )}

                  {(low > 0 || unsaved > 0) && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-zinc-100 dark:border-zinc-800/80">
                      {low > 0 && (
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-red-500/15 text-red-600 dark:text-red-400">
                          {low} low
                        </span>
                      )}
                      {unsaved > 0 && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-400">
                          <CloudOff className="w-3 h-3" />
                          {unsaved} unsaved
                        </span>
                      )}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {newDayModal && (
          <NewCountDayModal
            newDate={newDate}
            newTime={newTime}
            newNote={newNote}
            creatingDay={creatingDay}
            createError={createError}
            onDateChange={setNewDate}
            onTimeChange={setNewTime}
            onNoteChange={setNewNote}
            onClose={() => setNewDayModal(false)}
            onSubmit={handleCreateDay}
          />
        )}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // VIEW 2: Inside a stock count day
  // -------------------------------------------------------------------------
  const activeDupNum = duplicateIndexById.get(activeSession.id);
  const activeTimeStr = formatSessionTime(activeSession.count_time, activeSession.created_at);
  const activeUnsaved = pendingBySession.get(activeSession.id) ?? 0;
  const allCounted = items.length > 0 && countedTotal === items.length;

  return (
    <div className="space-y-3">
      {/* Day header */}
      <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-3 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={goBackToGrid}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              All Days
            </button>

            <div className="min-w-0">
              <div className="text-sm sm:text-base font-bold flex flex-wrap items-baseline gap-x-1.5">
                <span className="whitespace-nowrap">
                  {formatSessionDateLabel(activeSession.count_date)}
                </span>
                {activeTimeStr && (
                  <span className="whitespace-nowrap text-zinc-500 dark:text-zinc-400 font-semibold text-xs sm:text-sm">
                    / {activeTimeStr}
                  </span>
                )}
                {activeDupNum && (
                  <span className="whitespace-nowrap text-amber-600 dark:text-amber-400 text-xs sm:text-sm font-extrabold">
                    (#{activeDupNum})
                  </span>
                )}
              </div>
              {activeSession.note && (
                <div className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                  {activeSession.note}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {items.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  void flushStockQueue();
                  setExportModalMode("all");
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950 shadow-sm"
              >
                <Download className="w-3.5 h-3.5" />
                Export PNG
              </button>
            )}

            <button
              type="button"
              onClick={() => handleDeleteSession(activeSession)}
              className="p-2 rounded-xl text-zinc-400 hover:text-red-500 hover:bg-red-500/10 transition-colors"
              title="Delete this count day"
              aria-label="Delete this count day"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {items.length > 0 && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setLowOnly((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                lowOnly
                  ? "bg-red-500 text-white border-red-500"
                  : "bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300"
              }`}
            >
              <AlertCircle className="w-3.5 h-3.5" />
              Low ({lowStockItems.length})
            </button>

            <button
              type="button"
              disabled={lowStockItems.length === 0}
              onClick={() => {
                void flushStockQueue();
                setExportModalMode("order");
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-red-500/15 text-red-600 dark:text-red-400 hover:bg-red-500/25 disabled:opacity-35 disabled:pointer-events-none transition-colors"
            >
              <ClipboardList className="w-3.5 h-3.5" />
              Order Sheet
            </button>

            <button
              type="button"
              onClick={() => setCompact((v) => !v)}
              aria-pressed={compact}
              className={`ml-auto inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                compact
                  ? "bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 border-transparent"
                  : "bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300"
              }`}
            >
              <Rows3 className="w-3.5 h-3.5" />
              Compact
            </button>
          </div>
        )}
      </div>

      {/* Sticky controls: progress, save state, search and category jump */}
      {items.length > 0 && (
        <div
          ref={stickyRef}
          className="sticky top-[calc(3.5rem+1px+env(safe-area-inset-top))] z-20 -mx-3 sm:mx-0 px-3 sm:px-3 py-2 space-y-2 bg-zinc-50/95 dark:bg-zinc-950/95 backdrop-blur-md sm:rounded-2xl border-b sm:border border-zinc-200 dark:border-zinc-800"
        >
          <div className="flex items-center gap-2">
            <div className="flex-1 min-w-0">
              <div className="flex items-baseline gap-1.5 text-sm">
                <span className={`font-bold tabular-nums ${allCounted ? "text-emerald-600 dark:text-emerald-400" : ""}`}>
                  {countedTotal} / {items.length}
                </span>
                <span className="text-xs text-zinc-500 dark:text-zinc-400">counted</span>
              </div>
              <div className="mt-1 h-1 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-[width] ${allCounted ? "bg-emerald-500" : "bg-amber-500"}`}
                  style={{ width: `${(countedTotal / items.length) * 100}%` }}
                />
              </div>
            </div>

            <SaveStatusPill status={syncStatus} unsaved={activeUnsaved} />

            {!allCounted && (
              <button
                type="button"
                onClick={jumpToNextUncounted}
                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-2 rounded-xl text-xs font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-400 hover:bg-amber-500/25"
              >
                <ChevronsDown className="w-3.5 h-3.5" />
                Next
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {searchOpen ? (
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search drink or SKU..."
                  autoFocus
                  className="w-full pl-9 pr-9 py-2 rounded-xl text-sm bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
                <button
                  type="button"
                  onClick={() => {
                    setSearch("");
                    setSearchOpen(false);
                  }}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                  aria-label="Close search"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setSearchOpen(true)}
                  className="shrink-0 p-2 rounded-lg bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300"
                  aria-label="Search drinks"
                >
                  <Search className="w-4 h-4" />
                </button>
                <div className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                  {groupedItems.map((group) => {
                    const active = currentCatKey === group.key;
                    const cat = categories.find((c) => c.id === group.categoryId);
                    const color = cat?.color ?? group.color;
                    return (
                      <button
                        key={group.key}
                        type="button"
                        onClick={() => jumpToCategory(group.key)}
                        className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                          active
                            ? "text-white shadow-sm"
                            : "bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
                        }`}
                        style={active ? { backgroundColor: color } : undefined}
                      >
                        {!active && (
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: color }}
                          />
                        )}
                        {group.name}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Drinks */}
      {loadingItems ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="h-20 rounded-2xl bg-zinc-200/60 dark:bg-zinc-900 animate-pulse"
            />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-dashed border-zinc-300 dark:border-zinc-800 p-10 text-center space-y-3">
          <Wine className="w-10 h-10 text-zinc-400 mx-auto" />
          <p className="text-sm text-zinc-500">No drinks in your Drink List yet.</p>
          <button
            type="button"
            onClick={() => setManagingDrinks(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950"
          >
            <Wine className="w-4 h-4" />
            Go to Drink List
          </button>
        </div>
      ) : groupedItems.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-dashed border-zinc-300 dark:border-zinc-800 p-8 text-center text-sm text-zinc-500">
          No drinks match your filter.
        </div>
      ) : (
        <div className={compact ? "space-y-3" : "space-y-5"}>
          {groupedItems.map((group) => (
            <section key={group.key} id={`stock-cat-${group.key}`} className="space-y-2">
              <div className="flex items-center gap-2 px-1">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: group.color }}
                />
                <h3
                  className="text-xs sm:text-sm font-extrabold uppercase tracking-wider"
                  style={{ color: group.color }}
                >
                  {group.name}
                </h3>
                <span className="text-xs text-zinc-500">
                  {group.items.filter((i) => i.counted).length} / {group.items.length}
                </span>
              </div>

              <div
                className={
                  compact
                    ? "rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 divide-y divide-zinc-100 dark:divide-zinc-800 md:grid md:grid-cols-2 md:divide-y-0 md:gap-px md:bg-zinc-100 md:dark:bg-zinc-800 overflow-hidden"
                    : "grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5"
                }
              >
                {group.items.map((item) => {
                  const isLow = isLowStock(item);
                  const uncounted = !item.counted;
                  const flashing = flashDrinkId === item.drink_id;

                  return (
                    <div
                      key={item.drink_id}
                      id={`stock-drink-${item.drink_id}`}
                      className={`flex items-center justify-between gap-2 transition-colors ${
                        compact
                          ? "px-3 py-1.5 bg-white dark:bg-zinc-900"
                          : `rounded-2xl bg-white dark:bg-zinc-900 border px-3 py-2.5 sm:p-3.5 ${
                              isLow
                                ? "border-red-500/50 bg-red-500/[0.03]"
                                : uncounted
                                  ? "border-dashed border-zinc-300 dark:border-zinc-700"
                                  : "border-zinc-200 dark:border-zinc-800"
                            }`
                      } ${flashing ? "ring-2 ring-amber-500 ring-inset" : ""}`}
                    >
                      <div className={`min-w-0 flex-1 ${uncounted ? "opacity-60" : ""}`}>
                        <div className="flex items-start gap-1.5">
                          <span
                            className={`font-semibold leading-snug break-words ${
                              compact ? "text-sm" : "text-sm sm:text-base"
                            }`}
                          >
                            {item.name}
                          </span>
                          {isLow && (
                            <span className="shrink-0 mt-0.5 text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-red-500/15 text-red-600 dark:text-red-400">
                              Low
                            </span>
                          )}
                        </div>
                        {(item.sku || item.low_stock_threshold > 0) && (
                          <div
                            className={`flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-zinc-500 dark:text-zinc-400 ${
                              compact ? "text-[11px]" : "text-xs mt-0.5"
                            }`}
                          >
                            {item.sku && <span className="font-mono text-[11px]">SKU {item.sku}</span>}
                            {item.low_stock_threshold > 0 && <span>Min: {item.low_stock_threshold}</span>}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => adjustItem(item.drink_id, -0.5)}
                          disabled={item.quantity === 0 && Boolean(item.counted)}
                          className={`${compact ? "w-10 h-10" : "w-11 h-11"} rounded-xl bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 disabled:opacity-35 flex items-center justify-center active:scale-95 transition-transform`}
                          aria-label={
                            item.quantity === 0 ? `Mark ${item.name} as 0` : `Decrease ${item.name} by 0.5`
                          }
                        >
                          <Minus className="w-5 h-5" />
                        </button>

                        <input
                          type="text"
                          inputMode="decimal"
                          value={
                            editingInput?.drinkId === item.drink_id
                              ? editingInput.value
                              : uncounted
                                ? ""
                                : formatQty(item.quantity)
                          }
                          placeholder="–"
                          onFocus={(e) => {
                            setEditingInput({
                              drinkId: item.drink_id,
                              value: uncounted ? "" : formatQty(item.quantity),
                            });
                            e.currentTarget.select();
                          }}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (!/^\d*\.?\d{0,2}$/.test(raw)) return;
                            setEditingInput({ drinkId: item.drink_id, value: raw });
                            if (raw === "") return;
                            const parsed = raw === "." ? 0 : parseFloat(raw);
                            if (Number.isFinite(parsed)) {
                              setItemQuantity(item.drink_id, parsed);
                            }
                          }}
                          onBlur={() => setEditingInput(null)}
                          aria-label={`${item.name} count`}
                          className={`${compact ? "w-14 h-10" : "w-14 sm:w-16 h-11"} text-center font-bold text-base sm:text-lg rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-amber-500 ${
                            isLow ? "text-red-500" : ""
                          }`}
                        />

                        <button
                          type="button"
                          onClick={() => adjustItem(item.drink_id, 0.5)}
                          className={`${compact ? "w-10 h-10" : "w-11 h-11"} rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-600 dark:text-amber-400 flex items-center justify-center active:scale-95 transition-transform`}
                          aria-label={`Increase ${item.name} by 0.5`}
                        >
                          <Plus className="w-5 h-5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {exportModalMode && (
        <StockExportModal
          session={activeSession}
          items={items}
          initialLowOnly={exportModalMode === "order"}
          onClose={() => setExportModalMode(null)}
        />
      )}
    </div>
  );
}

function SaveStatusPill({ status, unsaved }: { status: StockSyncStatus; unsaved: number }) {
  if (unsaved > 0 && status === "failed") {
    return (
      <span
        aria-live="polite"
        className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-bold bg-red-500/15 text-red-600 dark:text-red-400"
        title="Kept on this phone. Sends automatically when the connection is back."
      >
        <CloudOff className="w-3.5 h-3.5" />
        Offline, {unsaved} unsaved
      </span>
    );
  }
  if (unsaved > 0 || status === "saving") {
    return (
      <span aria-live="polite" className="shrink-0 inline-flex items-center gap-1.5 px-2 py-1 rounded-full text-[11px] font-semibold text-zinc-600 dark:text-zinc-300">
        <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
        Saving...
      </span>
    );
  }
  return (
    <span aria-live="polite" className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
      <Check className="w-3.5 h-3.5" />
      Saved
    </span>
  );
}

function NewCountDayModal({
  newDate,
  newTime,
  newNote,
  creatingDay,
  createError,
  onDateChange,
  onTimeChange,
  onNoteChange,
  onClose,
  onSubmit,
}: {
  newDate: string;
  newTime: string;
  newNote: string;
  creatingDay: boolean;
  createError: string;
  onDateChange: (val: string) => void;
  onTimeChange: (val: string) => void;
  onNoteChange: (val: string) => void;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={onSubmit}
        className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold">New Stock Count Day</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="text-xs text-zinc-500">
          Starts a fresh count with every drink in your Drink List set to 0.
        </p>

        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-zinc-500 mb-1">
                Date
              </label>
              <input
                type="date"
                value={newDate}
                onChange={(e) => onDateChange(e.target.value)}
                required
                className="w-full px-3 py-2.5 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-zinc-500 mb-1">
                Time
              </label>
              <input
                type="time"
                value={newTime}
                onChange={(e) => onTimeChange(e.target.value)}
                required
                className="w-full px-3 py-2.5 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-zinc-500 mb-1">
              Note (Optional)
            </label>
            <input
              type="text"
              value={newNote}
              onChange={(e) => onNoteChange(e.target.value)}
              placeholder="e.g. Weekly Bar Count"
              className="w-full px-3.5 py-2.5 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
          </div>
        </div>

        {createError && (
          <div className="px-3 py-2 rounded-xl bg-red-500/15 text-red-600 dark:text-red-400 text-xs font-medium">
            {createError}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl text-sm font-medium bg-zinc-100 dark:bg-zinc-800"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={creatingDay}
            className="px-5 py-2.5 rounded-xl text-sm font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950 disabled:opacity-50"
          >
            {creatingDay ? "Creating..." : "Start Count"}
          </button>
        </div>
      </form>
    </div>
  );
}
