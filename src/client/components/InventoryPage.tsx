import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  CalendarPlus,
  Check,
  ClipboardList,
  Download,
  FolderOpen,
  Minus,
  Package,
  Plus,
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
import { StockExportModal } from "./StockExportModal";

function formatQty(qty: number): string {
  return String(Math.round(qty * 100) / 100);
}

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

interface InventoryPageProps {
  syncTick?: number;
  onGoToDrinks: () => void;
}

export function InventoryPage({ syncTick = 0, onGoToDrinks }: InventoryPageProps) {
  const initialSessionsCache = useMemo(
    () => getCached<StockSession[]>("stock-sessions"),
    []
  );
  const [sessions, setSessions] = useState<StockSession[]>(() => initialSessionsCache ?? []);
  // null = Google-Drive-style grid of all stock dates; number = inside a specific stock date
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
  const [categories, setCategories] = useState<DrinkCategory[]>([]);
  const [items, setItems] = useState<StockCountItem[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(!initialSessionsCache);
  const [loadingItems, setLoadingItems] = useState(false);

  const [selectedCat, setSelectedCat] = useState<number | "all">("all");
  const [search, setSearch] = useState("");
  const [lowOnly, setLowOnly] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const [exportModalMode, setExportModalMode] = useState<"all" | "order" | null>(null);
  const [editingInput, setEditingInput] = useState<{ drinkId: number; value: string } | null>(null);

  // New Count Day modal
  const [newDayModal, setNewDayModal] = useState(false);
  const [newDate, setNewDate] = useState(() => formatIsoDate(new Date()));
  const [newTime, setNewTime] = useState(() => formatCurrentTimeInput(new Date()));
  const [newNote, setNewNote] = useState("");
  const [creatingDay, setCreatingDay] = useState(false);
  const [createError, setCreateError] = useState("");

  // Background debounced save tracking — immune to rapid clicks & live-sync jump-backs
  const dirtyRef = useRef<Map<number, { quantity: number; version: number }>>(new Map());
  const versionCounterRef = useRef(0);
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeSessionRef = useRef<number | null>(null);
  activeSessionRef.current = activeSessionId;

  const flushPending = useCallback(async (sessionIdOverride?: number | null) => {
    const sid = sessionIdOverride ?? activeSessionRef.current;
    if (!sid || dirtyRef.current.size === 0) return;

    if (flushTimerRef.current) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }

    const snapshot = Array.from(dirtyRef.current.entries()).map(([drink_id, info]) => ({
      drink_id,
      quantity: info.quantity,
      version: info.version,
    }));

    setSaveState("saving");
    try {
      await api.saveStockCounts(
        sid,
        snapshot.map(({ drink_id, quantity }) => ({ drink_id, quantity }))
      );
      for (const s of snapshot) {
        const cur = dirtyRef.current.get(s.drink_id);
        if (cur && cur.version === s.version) {
          dirtyRef.current.delete(s.drink_id);
        }
      }
      if (dirtyRef.current.size > 0) {
        flushTimerRef.current = setTimeout(() => {
          flushPending(sid);
        }, 300);
      } else {
        setSaveState("saved");
        setTimeout(() => {
          setSaveState((prev) => (prev === "saved" ? "idle" : prev));
        }, 1800);
      }
    } catch {
      setSaveState("idle");
      flushTimerRef.current = setTimeout(() => {
        flushPending(sid);
      }, 2000);
    }
  }, []);

  const scheduleFlush = useCallback(() => {
    if (flushTimerRef.current) clearTimeout(flushTimerRef.current);
    setSaveState("saving");
    flushTimerRef.current = setTimeout(() => {
      flushPending();
    }, 450);
  }, [flushPending]);

  useEffect(() => {
    return () => {
      if (flushTimerRef.current) clearTimeout(flushTimerRef.current);
      if (dirtyRef.current.size > 0 && activeSessionRef.current) {
        const sid = activeSessionRef.current;
        const counts = Array.from(dirtyRef.current.entries()).map(([drink_id, info]) => ({
          drink_id,
          quantity: info.quantity,
        }));
        api.saveStockCounts(sid, counts).catch(() => {});
      }
    };
  }, []);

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
      // If active session was deleted from another device, return to folder grid
      setActiveSessionId((prev) => {
        if (prev !== null && !res.sessions.some((s) => s.id === prev)) return null;
        return prev;
      });
    } finally {
      if (!silent) setLoadingSessions(false);
    }
  }, []);

  const loadSessionDetail = useCallback(async (sessionId: number, silent = false) => {
    const cacheKey = `stock-session:${sessionId}`;
    if (!silent) {
      const cached = getCached<{ categories: DrinkCategory[]; items: StockCountItem[] }>(cacheKey);
      if (cached) {
        setCategories(cached.categories);
        setItems(cached.items);
        setLoadingItems(false);
      } else {
        setLoadingItems(true);
      }
    }
    try {
      const res = await api.getStockSessionDetail(sessionId);
      setCategories(res.categories);
      const merged = res.items.map((srvItem) => {
        const localDirty = dirtyRef.current.get(srvItem.drink_id);
        if (localDirty) {
          return { ...srvItem, quantity: localDirty.quantity };
        }
        return srvItem;
      });
      setItems(merged);
      setCached(cacheKey, { categories: res.categories, items: merged });
    } finally {
      if (!silent) setLoadingItems(false);
    }
  }, []);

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

  const openSession = (sessionId: number) => {
    setSelectedCat("all");
    setSearch("");
    setLowOnly(false);
    setActiveSessionId(sessionId);
  };

  const goBackToGrid = async () => {
    await flushPending(activeSessionId);
    dirtyRef.current.clear();
    setActiveSessionId(null);
    loadSessions(true);
  };

  useBackLayer(activeSessionId !== null, () => {
    goBackToGrid();
  });
  useBackLayer(newDayModal, () => setNewDayModal(false));
  useBackLayer(Boolean(exportModalMode), () => setExportModalMode(null));

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? null,
    [sessions, activeSessionId]
  );

  // Compute (#1), (#2) suffix when multiple sessions share the same date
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
    const cleanQty = Math.max(0, Math.round(nextQty * 100) / 100);
    const nextVer = ++versionCounterRef.current;
    dirtyRef.current.set(drinkId, { quantity: cleanQty, version: nextVer });
    setItems((prev) => {
      const updated = prev.map((item) =>
        item.drink_id === drinkId ? { ...item, quantity: cleanQty } : item
      );
      if (activeSessionRef.current !== null) {
        setCached(`stock-session:${activeSessionRef.current}`, {
          categories,
          items: updated,
        });
      }
      return updated;
    });
    scheduleFlush();
  };

  const adjustItem = (drinkId: number, delta: number) => {
    const current = items.find((i) => i.drink_id === drinkId);
    if (!current) return;
    const nextQty = Math.max(0, Math.round((current.quantity + delta) * 100) / 100);
    if (nextQty === current.quantity) return;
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
      await flushPending(activeSessionId);
      dirtyRef.current.clear();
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
    if (
      !window.confirm(
        `Delete the stock count for ${formatSessionDateLabel(session.count_date)}?`
      )
    ) {
      return;
    }
    if (activeSessionId === session.id) {
      dirtyRef.current.clear();
      setActiveSessionId(null);
    }
    await api.deleteStockSession(session.id);
    await loadSessions(true);
  };

  const lowStockItems = useMemo(
    () => items.filter((i) => i.low_stock_threshold > 0 && i.quantity < i.low_stock_threshold),
    [items]
  );

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (selectedCat !== "all" && item.category_id !== selectedCat) return false;
      if (lowOnly && !(item.low_stock_threshold > 0 && item.quantity < item.low_stock_threshold)) {
        return false;
      }
      if (q && !item.name.toLowerCase().includes(q) && !item.sku.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [items, selectedCat, lowOnly, search]);

  const groupedItems = useMemo(() => {
    const map = new Map<string, { name: string; color: string; items: StockCountItem[] }>();
    for (const item of filteredItems) {
      const key = `${item.category_sort_order}:${item.category_name}`;
      let group = map.get(key);
      if (!group) {
        group = {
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

  // -------------------------------------------------------------------------
  // VIEW 1: Google-Drive-style Folder Grid of Stock Count Dates (most recent first)
  // -------------------------------------------------------------------------
  if (activeSessionId === null || !activeSession) {
    return (
      <div className="space-y-4">
        <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold flex items-center gap-2">
              <Package className="w-5 h-5 text-amber-500" />
              Stock Counts
            </h2>
          </div>

          <button
            type="button"
            onClick={() => {
              const now = new Date();
              setCreateError("");
              setNewDate(formatIsoDate(now));
              setNewTime(formatCurrentTimeInput(now));
              setNewNote("");
              setNewDayModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950 shadow-sm transition-colors"
          >
            <CalendarPlus className="w-4 h-4" />
            New Count Day
          </button>
        </div>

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
                onClick={() => {
                  const now = new Date();
                  setCreateError("");
                  setNewDate(formatIsoDate(now));
                  setNewTime(formatCurrentTimeInput(now));
                  setNewDayModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950"
              >
                <CalendarPlus className="w-4 h-4" />
                Start First Count Day
              </button>
              <button
                type="button"
                onClick={onGoToDrinks}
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

              return (
                <div
                  key={session.id}
                  className="group relative rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 hover:border-amber-500/70 transition-shadow duration-150 shadow-xs hover:shadow-md overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => openSession(session.id)}
                    className="w-full h-full p-3.5 sm:p-4 text-left flex flex-col justify-between gap-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-500"
                  >
                    {/* Top row: Calendar-folder badge (+ year underneath) + weekday & time */}
                    <div className="flex items-start gap-2.5 pr-5">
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
                                {timeStr ? "• Latest" : "Latest"}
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

                    {/* Optional Note (emphasized) */}
                    {session.note && (
                      <div className="text-sm font-bold text-zinc-800 dark:text-zinc-200 truncate">
                        {session.note}
                      </div>
                    )}

                    {/* Footer stats (low stock warning only) */}
                    {low > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-zinc-100 dark:border-zinc-800/80">
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-red-500/15 text-red-600 dark:text-red-400">
                          {low} low
                        </span>
                      </div>
                    )}
                  </button>

                  {/* Delete button in top-right corner */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteSession(session);
                    }}
                    className="absolute top-2.5 right-2.5 p-1.5 rounded-lg text-zinc-400 hover:text-red-500 hover:bg-red-500/10 opacity-70 sm:opacity-0 group-hover:opacity-100 transition-all"
                    title="Delete stock day"
                    aria-label={`Delete ${formatSessionDateLabel(session.count_date)}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* New Count Day Modal */}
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
  // VIEW 2: Inside a Stock Count Day
  // -------------------------------------------------------------------------
  const activeDupNum = duplicateIndexById.get(activeSession.id);
  const activeTimeStr = formatSessionTime(activeSession.count_time, activeSession.created_at);

  return (
    <div className="space-y-4">
      {/* Top Bar inside a Stock Day */}
      <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-3 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Back button + Date Heading */}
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
                    • {activeTimeStr}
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

          {/* Right Actions */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {items.length > 0 && (
              <button
                type="button"
                onClick={async () => {
                  await flushPending();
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
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Search + Low Filter + Order Sheet */}
        {items.length > 0 && (
          <>
            <div className="flex flex-wrap gap-2">
              <div className="relative flex-1 min-w-[160px]">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search drink or SKU..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>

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
                onClick={async () => {
                  await flushPending();
                  setExportModalMode("order");
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-red-500/15 text-red-600 dark:text-red-400 hover:bg-red-500/25 disabled:opacity-35 disabled:pointer-events-none transition-colors"
              >
                <ClipboardList className="w-3.5 h-3.5" />
                Order Sheet
              </button>
            </div>

            {/* Scrollable Category Filter Pills */}
            {categories.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 -mx-1 px-1">
                <button
                  type="button"
                  onClick={() => setSelectedCat("all")}
                  className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    selectedCat === "all"
                      ? "bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950"
                      : "bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
                  }`}
                >
                  All ({items.length})
                </button>
                {categories.map((cat) => {
                  const count = items.filter((i) => i.category_id === cat.id).length;
                  if (count === 0) return null;
                  const active = selectedCat === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setSelectedCat(cat.id)}
                      className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                        active
                          ? "text-white shadow-sm"
                          : "bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
                      }`}
                      style={active ? { backgroundColor: cat.color } : undefined}
                    >
                      {!active && (
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: cat.color }}
                        />
                      )}
                      {cat.name}
                    </button>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>

      {/* Drinks List inside this Stock Day */}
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
            onClick={onGoToDrinks}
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
        <div className="space-y-5">
          {groupedItems.map((group) => (
            <section key={group.name} className="space-y-2">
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
                <span className="text-xs text-zinc-500">({group.items.length})</span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                {group.items.map((item) => {
                  const isLow =
                    item.low_stock_threshold > 0 && item.quantity < item.low_stock_threshold;

                  return (
                    <div
                      key={item.drink_id}
                      className={`rounded-2xl bg-white dark:bg-zinc-900 border px-3 py-2.5 sm:p-3.5 flex items-center justify-between gap-2.5 transition-colors ${
                        isLow
                          ? "border-red-500/50 bg-red-500/[0.03]"
                          : "border-zinc-200 dark:border-zinc-800"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        {item.image_data && (
                          <img
                            src={item.image_data}
                            alt={item.name}
                            className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl object-cover shrink-0 border border-zinc-200 dark:border-zinc-800 bg-zinc-900"
                          />
                        )}

                        <div className="min-w-0 flex-1">
                          <div className="flex items-start gap-1.5">
                            <span className="font-semibold text-sm sm:text-base leading-snug break-words">
                              {item.name}
                            </span>
                            {isLow && (
                              <span className="shrink-0 mt-0.5 text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-red-500/15 text-red-600 dark:text-red-400">
                                Low
                              </span>
                            )}
                          </div>
                          {(item.sku || item.low_stock_threshold > 0) && (
                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                              {item.sku && (
                                <span className="font-mono text-[11px]">SKU {item.sku}</span>
                              )}
                              {item.low_stock_threshold > 0 && (
                                <span>Min: {item.low_stock_threshold}</span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => adjustItem(item.drink_id, -0.5)}
                          disabled={item.quantity === 0}
                          className="w-11 h-11 rounded-xl bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 disabled:opacity-35 flex items-center justify-center active:scale-95 transition-transform"
                          aria-label={`Decrease ${item.name} by 0.5`}
                        >
                          <Minus className="w-5 h-5" />
                        </button>

                        <input
                          type="text"
                          inputMode="decimal"
                          value={
                            editingInput?.drinkId === item.drink_id
                              ? editingInput.value
                              : formatQty(item.quantity)
                          }
                          onFocus={(e) => {
                            setEditingInput({
                              drinkId: item.drink_id,
                              value: formatQty(item.quantity),
                            });
                            e.currentTarget.select();
                          }}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (!/^\d*\.?\d{0,2}$/.test(raw)) return;
                            setEditingInput({ drinkId: item.drink_id, value: raw });
                            const parsed = raw === "" || raw === "." ? 0 : parseFloat(raw);
                            if (Number.isFinite(parsed)) {
                              setItemQuantity(item.drink_id, parsed);
                            }
                          }}
                          onBlur={() => setEditingInput(null)}
                          aria-label={`${item.name} count`}
                          className={`w-14 sm:w-16 h-11 text-center font-bold text-base sm:text-lg rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 focus:outline-none focus:ring-2 focus:ring-amber-500 ${
                            isLow ? "text-red-500" : ""
                          }`}
                        />

                        <button
                          type="button"
                          onClick={() => adjustItem(item.drink_id, 0.5)}
                          className="w-11 h-11 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-600 dark:text-amber-400 flex items-center justify-center active:scale-95 transition-transform"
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

      {/* Floating save status pill — never shifts page layout or scroll position */}
      {saveState !== "idle" && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed bottom-20 md:bottom-5 right-4 z-30 px-3 py-1.5 rounded-full text-xs font-semibold shadow-lg backdrop-blur-md border bg-white/90 dark:bg-zinc-900/90 border-zinc-200 dark:border-zinc-700 flex items-center gap-1.5"
        >
          {saveState === "saving" ? (
            <>
              <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
              <span className="text-zinc-700 dark:text-zinc-200">Saving...</span>
            </>
          ) : (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-500" />
              <span className="text-emerald-600 dark:text-emerald-400">Saved</span>
            </>
          )}
        </div>
      )}

      {/* Export PNG / Order Sheet Modal */}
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
        className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-5 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-bold">New Stock Count Day</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800"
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
