import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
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
import { formatIsoDate, parseIsoDate } from "../lib/dates";
import { StockExportModal } from "./StockExportModal";

function formatSessionDateLabel(iso: string): string {
  const dt = parseIsoDate(iso);
  return dt.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

interface InventoryPageProps {
  syncTick?: number;
  onGoToDrinks: () => void;
}

export function InventoryPage({ syncTick = 0, onGoToDrinks }: InventoryPageProps) {
  const [sessions, setSessions] = useState<StockSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
  const [categories, setCategories] = useState<DrinkCategory[]>([]);
  const [items, setItems] = useState<StockCountItem[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [loadingItems, setLoadingItems] = useState(false);

  const [selectedCat, setSelectedCat] = useState<number | "all">("all");
  const [search, setSearch] = useState("");
  const [lowOnly, setLowOnly] = useState(false);
  const [copiedOrder, setCopiedOrder] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const [exportModalOpen, setExportModalOpen] = useState(false);

  // New Count Day modal
  const [newDayModal, setNewDayModal] = useState(false);
  const [newDate, setNewDate] = useState(() => formatIsoDate(new Date()));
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
    if (!silent) setLoadingSessions(true);
    try {
      const res = await api.getStockSessions();
      setSessions(res.sessions);
      setActiveSessionId((prev) => {
        if (prev && res.sessions.some((s) => s.id === prev)) return prev;
        return res.sessions[0]?.id ?? null;
      });
    } finally {
      if (!silent) setLoadingSessions(false);
    }
  }, []);

  const loadSessionDetail = useCallback(async (sessionId: number, silent = false) => {
    if (!silent) setLoadingItems(true);
    try {
      const res = await api.getStockSessionDetail(sessionId);
      setCategories(res.categories);
      setItems(
        res.items.map((srvItem) => {
          const localDirty = dirtyRef.current.get(srvItem.drink_id);
          if (localDirty) {
            return { ...srvItem, quantity: localDirty.quantity };
          }
          return srvItem;
        })
      );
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

  const switchSession = async (nextId: number) => {
    if (nextId === activeSessionId) return;
    await flushPending(activeSessionId);
    dirtyRef.current.clear();
    setActiveSessionId(nextId);
  };

  const activeIndex = useMemo(
    () => sessions.findIndex((s) => s.id === activeSessionId),
    [sessions, activeSessionId]
  );
  const activeSession = activeIndex >= 0 ? sessions[activeIndex] : null;
  const olderSession =
    activeIndex >= 0 && activeIndex < sessions.length - 1 ? sessions[activeIndex + 1] : null;
  const newerSession = activeIndex > 0 ? sessions[activeIndex - 1] : null;

  const setItemQuantity = (drinkId: number, nextQty: number) => {
    const cleanQty = Math.max(0, Math.round(nextQty));
    const nextVer = ++versionCounterRef.current;
    dirtyRef.current.set(drinkId, { quantity: cleanQty, version: nextVer });
    setItems((prev) =>
      prev.map((item) => (item.drink_id === drinkId ? { ...item, quantity: cleanQty } : item))
    );
    scheduleFlush();
  };

  const adjustItem = (drinkId: number, delta: number) => {
    const current = items.find((i) => i.drink_id === drinkId);
    if (!current) return;
    const nextQty = Math.max(0, current.quantity + delta);
    if (nextQty === current.quantity) return;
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
      const res = await api.createStockSession(newDate, newNote);
      await loadSessions(true);
      setActiveSessionId(res.session.id);
      setNewNote("");
      setNewDayModal(false);
    } catch (err) {
      setCreateError(err instanceof ApiError ? err.message : "Could not create stock day.");
    } finally {
      setCreatingDay(false);
    }
  };

  const handleDeleteSession = async () => {
    if (!activeSession) return;
    if (
      !window.confirm(
        `Delete the stock count for ${formatSessionDateLabel(activeSession.count_date)}?`
      )
    ) {
      return;
    }
    dirtyRef.current.clear();
    await api.deleteStockSession(activeSession.id);
    setActiveSessionId(null);
    await loadSessions(false);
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

  const handleCopyRestockList = async () => {
    if (lowStockItems.length === 0 || !activeSession) return;
    const lines = [
      `Tansen Restock (${formatSessionDateLabel(activeSession.count_date)}):`,
      ...lowStockItems.map((i) => {
        const skuPart = i.sku ? ` [SKU ${i.sku}]` : "";
        return `• ${i.name}${skuPart}: have ${i.quantity} (min ${i.low_stock_threshold})`;
      }),
    ];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopiedOrder(true);
      setTimeout(() => setCopiedOrder(false), 2000);
    } catch {
      window.prompt("Copy restock list:", lines.join("\n"));
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Bar — Mobile-First */}
      <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-3 sm:p-4 space-y-3">
        {/* Row 1: Date Selector + Save Status */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 flex-1 min-w-[220px]">
            {sessions.length > 0 && activeSession ? (
              <>
                <button
                  type="button"
                  disabled={!olderSession}
                  onClick={() => olderSession && switchSession(olderSession.id)}
                  className="p-2 rounded-xl bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 disabled:opacity-35 transition-colors shrink-0"
                  aria-label="Older stock day"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>

                <select
                  value={activeSession.id}
                  onChange={(e) => switchSession(Number(e.target.value))}
                  aria-label="Select stock count day"
                  className="flex-1 sm:flex-initial min-w-0 px-3 py-2 rounded-xl text-sm font-bold bg-zinc-100 dark:bg-zinc-800 border border-transparent focus:outline-none focus:ring-2 focus:ring-amber-500"
                >
                  {sessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {formatSessionDateLabel(s.count_date)}
                      {s.note ? ` — ${s.note}` : ""}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  disabled={!newerSession}
                  onClick={() => newerSession && switchSession(newerSession.id)}
                  className="p-2 rounded-xl bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 disabled:opacity-35 transition-colors shrink-0"
                  aria-label="Newer stock day"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              </>
            ) : (
              <div className="flex items-center gap-2">
                <Package className="w-5 h-5 text-amber-500" />
                <h2 className="text-base sm:text-lg font-bold">Weekly Stock Count</h2>
              </div>
            )}
          </div>

          {/* Primary Actions */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {saveState === "saving" && (
              <span className="text-xs font-medium text-amber-500 px-1.5">Saving...</span>
            )}
            {saveState === "saved" && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-500 px-1.5">
                <Check className="w-3.5 h-3.5" />
                Saved
              </span>
            )}

            {activeSession && items.length > 0 && (
              <button
                type="button"
                onClick={async () => {
                  await flushPending();
                  setExportModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950 shadow-sm"
              >
                <Download className="w-3.5 h-3.5" />
                Export PNG
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setCreateError("");
                setNewDate(formatIsoDate(new Date()));
                setNewNote("");
                setNewDayModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700"
            >
              <CalendarPlus className="w-3.5 h-3.5" />
              New Day
            </button>

            {activeSession && (
              <button
                type="button"
                onClick={handleDeleteSession}
                className="p-2 rounded-xl text-zinc-400 hover:text-red-500 hover:bg-red-500/10 transition-colors"
                title="Delete this count day"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Row 2: Search + Low Stock + Copy Restock */}
        {activeSession && items.length > 0 && (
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

              {lowStockItems.length > 0 && (
                <button
                  type="button"
                  onClick={handleCopyRestockList}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-red-500/15 text-red-600 dark:text-red-400 hover:bg-red-500/25 transition-colors"
                >
                  {copiedOrder ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy Order
                    </>
                  )}
                </button>
              )}
            </div>

            {/* Row 3: Horizontal Scrollable Category Filter Pills (one-thumb phone jump) */}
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

      {/* Main Content */}
      {loadingSessions || loadingItems ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="h-20 rounded-2xl bg-zinc-200/60 dark:bg-zinc-900 animate-pulse"
            />
          ))}
        </div>
      ) : !activeSession ? (
        <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-dashed border-zinc-300 dark:border-zinc-800 p-10 text-center space-y-3">
          <CalendarPlus className="w-10 h-10 text-amber-500 mx-auto" />
          <div className="space-y-1">
            <h3 className="font-semibold text-base">No stock count days yet</h3>
            <p className="text-sm text-zinc-500 max-w-md mx-auto">
              Start a new count day to count all your drinks fresh from 0. You can look back at past
              count days or export a PNG anytime.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setCreateError("");
                setNewDate(formatIsoDate(new Date()));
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
              {/* Category Header */}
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

              {/* Mobile-optimized Drink Count Cards */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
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
                      {/* Optional Photo + Full Readable Name + SKU underneath */}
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

                      {/* Large Thumb-Friendly Lag-Free Steppers */}
                      <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => adjustItem(item.drink_id, -1)}
                          disabled={item.quantity === 0}
                          className="w-11 h-11 rounded-xl bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 disabled:opacity-35 flex items-center justify-center active:scale-95 transition-transform"
                          aria-label={`Decrease ${item.name}`}
                        >
                          <Minus className="w-5 h-5" />
                        </button>

                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          value={item.quantity}
                          onFocus={(e) => e.currentTarget.select()}
                          onChange={(e) => {
                            const val = e.target.value === "" ? 0 : parseInt(e.target.value, 10);
                            if (!Number.isNaN(val)) setItemQuantity(item.drink_id, val);
                          }}
                          aria-label={`${item.name} count`}
                          className={`w-14 sm:w-16 h-11 text-center font-bold text-base sm:text-lg rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 focus:outline-none focus:ring-2 focus:ring-amber-500 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none ${
                            isLow ? "text-red-500" : ""
                          }`}
                        />

                        <button
                          type="button"
                          onClick={() => adjustItem(item.drink_id, 1)}
                          className="w-11 h-11 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-600 dark:text-amber-400 flex items-center justify-center active:scale-95 transition-transform"
                          aria-label={`Increase ${item.name}`}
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

      {/* Export PNG Modal */}
      {exportModalOpen && activeSession && (
        <StockExportModal
          session={activeSession}
          items={items}
          initialLowOnly={lowOnly}
          onClose={() => setExportModalOpen(false)}
        />
      )}

      {/* New Count Day Modal */}
      {newDayModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setNewDayModal(false)}
        >
          <form
            onSubmit={handleCreateDay}
            className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold">New Stock Count Day</h3>
              <button
                type="button"
                onClick={() => setNewDayModal(false)}
                className="p-2 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-zinc-500">
              Starts a fresh count with every drink in your Drink List set to 0.
            </p>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-zinc-500 mb-1">
                  Date
                </label>
                <input
                  type="date"
                  value={newDate}
                  onChange={(e) => setNewDate(e.target.value)}
                  required
                  className="w-full px-3.5 py-2.5 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-zinc-500 mb-1">
                  Note (Optional)
                </label>
                <input
                  type="text"
                  value={newNote}
                  onChange={(e) => setNewNote(e.target.value)}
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
                onClick={() => setNewDayModal(false)}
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
      )}
    </div>
  );
}
