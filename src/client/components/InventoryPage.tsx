import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  ClipboardCheck,
  Copy,
  History,
  Minus,
  Package,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { api, ApiError } from "../api";
import type { InventoryCategory, InventoryItem, InventoryLog } from "../types";
import { formatRelativeTime } from "../lib/dates";

const UNIT_SUGGESTIONS = ["bottles", "cans", "cases", "kegs", "packs", "boxes", "units"];

interface ItemModalState {
  mode: "create" | "edit";
  id?: number;
  category_id: number;
  name: string;
  unit: string;
  quantity: string;
  par_level: string;
}

export function InventoryPage({ syncTick = 0 }: { syncTick?: number }) {
  const [categories, setCategories] = useState<InventoryCategory[]>([]);
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [recentLogs, setRecentLogs] = useState<InventoryLog[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedCat, setSelectedCat] = useState<number | "all">("all");
  const [lowOnly, setLowOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [countMode, setCountMode] = useState(false);
  const [draftCounts, setDraftCounts] = useState<Record<number, string>>({});
  const [savingBulk, setSavingBulk] = useState(false);
  const [copiedOrder, setCopiedOrder] = useState(false);
  const [showLogs, setShowLogs] = useState(false);

  const [itemModal, setItemModal] = useState<ItemModalState | null>(null);
  const [modalError, setModalError] = useState("");
  const [savingItem, setSavingItem] = useState(false);

  const [addingCat, setAddingCat] = useState(false);
  const [newCatName, setNewCatName] = useState("");
  const [catError, setCatError] = useState("");

  const loadInventory = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await api.getInventory();
      setCategories(res.categories);
      setItems(res.items);
      setRecentLogs(res.recentLogs);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInventory(false);
  }, [loadInventory]);

  useEffect(() => {
    if (syncTick > 0) loadInventory(true);
  }, [syncTick, loadInventory]);

  const catNameById = useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories]
  );

  const lowStockItems = useMemo(
    () => items.filter((i) => i.par_level > 0 && i.quantity < i.par_level),
    [items]
  );

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (selectedCat !== "all" && item.category_id !== selectedCat) return false;
      if (lowOnly && !(item.par_level > 0 && item.quantity < item.par_level)) return false;
      if (q && !item.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [items, selectedCat, lowOnly, search]);

  const handleAdjust = async (item: InventoryItem, delta: number) => {
    const nextQty = Math.max(0, item.quantity + delta);
    if (nextQty === item.quantity) return;
    // Optimistic update
    setItems((prev) =>
      prev.map((i) =>
        i.id === item.id ? { ...i, quantity: nextQty, updated_at: new Date().toISOString() } : i
      )
    );
    try {
      const res = await api.adjustItem(item.id, delta);
      setItems((prev) => prev.map((i) => (i.id === item.id ? res.item : i)));
    } catch {
      await loadInventory();
    }
  };

  const enterCountMode = () => {
    const init: Record<number, string> = {};
    for (const item of items) {
      init[item.id] = String(item.quantity);
    }
    setDraftCounts(init);
    setCountMode(true);
  };

  const handleSaveCountMode = async () => {
    const counts: Array<{ id: number; quantity: number }> = [];
    for (const item of items) {
      const raw = draftCounts[item.id];
      const parsed = Math.max(0, Math.round(Number(raw)));
      if (Number.isFinite(parsed) && parsed !== item.quantity) {
        counts.push({ id: item.id, quantity: parsed });
      }
    }
    if (counts.length === 0) {
      setCountMode(false);
      return;
    }
    setSavingBulk(true);
    try {
      await api.bulkCount(counts);
      await loadInventory();
      setCountMode(false);
    } finally {
      setSavingBulk(false);
    }
  };

  const handleCopyRestockList = async () => {
    if (lowStockItems.length === 0) return;
    const lines = [
      `Restock List (${new Date().toLocaleDateString()}):`,
      ...lowStockItems.map((i) => {
        const need = Math.max(1, i.par_level - i.quantity);
        return `• ${i.name}: have ${i.quantity}, par ${i.par_level} ${i.unit} (order ${need})`;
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

  const openAddItem = () => {
    const defaultCat =
      selectedCat !== "all" ? selectedCat : categories[0]?.id ?? 0;
    setModalError("");
    setItemModal({
      mode: "create",
      category_id: defaultCat,
      name: "",
      unit: "bottles",
      quantity: "0",
      par_level: "0",
    });
  };

  const openEditItem = (item: InventoryItem) => {
    setModalError("");
    setItemModal({
      mode: "edit",
      id: item.id,
      category_id: item.category_id,
      name: item.name,
      unit: item.unit,
      quantity: String(item.quantity),
      par_level: String(item.par_level),
    });
  };

  const handleSaveItem = async () => {
    if (!itemModal) return;
    setModalError("");
    if (!itemModal.name.trim()) {
      setModalError("Item name is required.");
      return;
    }
    if (!itemModal.category_id) {
      setModalError("Select a category.");
      return;
    }

    setSavingItem(true);
    try {
      const payload = {
        category_id: itemModal.category_id,
        name: itemModal.name.trim(),
        unit: itemModal.unit.trim() || "bottles",
        quantity: Math.max(0, Math.round(Number(itemModal.quantity) || 0)),
        par_level: Math.max(0, Math.round(Number(itemModal.par_level) || 0)),
      };
      if (itemModal.mode === "create") {
        const res = await api.createItem(payload);
        setItems((prev) => [...prev, res.item]);
      } else if (itemModal.id) {
        const res = await api.updateItem(itemModal.id, payload);
        setItems((prev) => prev.map((i) => (i.id === res.item.id ? res.item : i)));
      }
      setItemModal(null);
      loadInventory();
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : "Failed to save item.");
    } finally {
      setSavingItem(false);
    }
  };

  const handleDeleteItem = async (id: number) => {
    if (!window.confirm("Delete this inventory item?")) return;
    setSavingItem(true);
    try {
      await api.deleteItem(id);
      setItems((prev) => prev.filter((i) => i.id !== id));
      setItemModal(null);
    } finally {
      setSavingItem(false);
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setCatError("");
    if (!newCatName.trim()) return;
    try {
      const res = await api.createCategory(newCatName.trim());
      setCategories((prev) => [...prev, res.category]);
      setSelectedCat(res.category.id);
      setNewCatName("");
      setAddingCat(false);
    } catch (err) {
      setCatError(err instanceof ApiError ? err.message : "Failed to add category.");
    }
  };

  const handleDeleteCategory = async (cat: InventoryCategory) => {
    const count = items.filter((i) => i.category_id === cat.id).length;
    const msg =
      count > 0
        ? `Delete "${cat.name}" and its ${count} item(s)?`
        : `Delete category "${cat.name}"?`;
    if (!window.confirm(msg)) return;
    await api.deleteCategory(cat.id);
    setSelectedCat("all");
    await loadInventory();
  };

  return (
    <div className="space-y-4">
      {/* Header card */}
      <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold flex items-center gap-2">
              <Package className="w-5 h-5 text-amber-500" />
              Drink & Stock Inventory
            </h2>
            <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400">
              {items.length} tracked item{items.length === 1 ? "" : "s"}
              {lowStockItems.length > 0 && (
                <span className="ml-2 text-red-500 font-semibold">
                  • {lowStockItems.length} low stock
                </span>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {countMode ? (
              <>
                <button
                  type="button"
                  onClick={() => setCountMode(false)}
                  className="px-3 py-2 rounded-xl text-xs font-medium bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveCountMode}
                  disabled={savingBulk}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-500 hover:bg-emerald-400 text-zinc-950 shadow-sm"
                >
                  <Check className="w-4 h-4" />
                  {savingBulk ? "Saving..." : "Save All Counts"}
                </button>
              </>
            ) : (
              <>
                {lowStockItems.length > 0 && (
                  <button
                    type="button"
                    onClick={handleCopyRestockList}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-red-500/15 text-red-600 dark:text-red-400 hover:bg-red-500/25 transition-colors"
                  >
                    {copiedOrder ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        Copied Order List
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copy Restock ({lowStockItems.length})
                      </>
                    )}
                  </button>
                )}

                {items.length > 0 && (
                  <button
                    type="button"
                    onClick={enterCountMode}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors"
                  >
                    <ClipboardCheck className="w-3.5 h-3.5" />
                    Count Mode
                  </button>
                )}

                <button
                  type="button"
                  onClick={openAddItem}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950 shadow-sm"
                >
                  <Plus className="w-4 h-4" />
                  Add Item
                </button>
              </>
            )}
          </div>
        </div>

        {/* Search + Low stock filter */}
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search drinks or items..."
              className="w-full pl-9 pr-3 py-2 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
          </div>
          <div className="flex items-center gap-2">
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
              Low Stock ({lowStockItems.length})
            </button>

            <button
              type="button"
              onClick={() => setShowLogs((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border transition-colors ${
                showLogs
                  ? "bg-amber-500/15 border-amber-500/40 text-amber-600 dark:text-amber-400"
                  : "bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400"
              }`}
            >
              <History className="w-3.5 h-3.5" />
              Log
            </button>
          </div>
        </div>

        {/* Category pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedCat("all")}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              selectedCat === "all"
                ? "bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950"
                : "bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700"
            }`}
          >
            All ({items.length})
          </button>

          {categories.map((cat) => {
            const count = items.filter((i) => i.category_id === cat.id).length;
            const active = selectedCat === cat.id;
            return (
              <div key={cat.id} className="inline-flex items-center">
                <button
                  type="button"
                  onClick={() => setSelectedCat(cat.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    active
                      ? "bg-amber-500 text-zinc-950"
                      : "bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700"
                  }`}
                >
                  {cat.name} ({count})
                </button>
              </div>
            );
          })}

          {addingCat ? (
            <form onSubmit={handleCreateCategory} className="inline-flex items-center gap-1">
              <input
                type="text"
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                placeholder="Category name"
                autoFocus
                className="px-2.5 py-1 rounded-lg text-xs bg-zinc-50 dark:bg-zinc-950 border border-amber-500 focus:outline-none w-32"
              />
              <button
                type="submit"
                className="px-2 py-1 rounded-lg text-xs font-bold bg-amber-500 text-zinc-950"
              >
                Add
              </button>
              <button
                type="button"
                onClick={() => {
                  setAddingCat(false);
                  setCatError("");
                }}
                className="p-1 text-zinc-400 hover:text-zinc-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setAddingCat(true)}
              className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-dashed border-zinc-300 dark:border-zinc-700 text-zinc-500 hover:text-amber-500 hover:border-amber-500/60"
            >
              + Category
            </button>
          )}
        </div>

        {catError && <p className="text-xs text-red-500">{catError}</p>}

        {/* Category delete link when a single category is selected */}
        {selectedCat !== "all" && !countMode && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => {
                const cat = categories.find((c) => c.id === selectedCat);
                if (cat) handleDeleteCategory(cat);
              }}
              className="text-[11px] text-zinc-400 hover:text-red-500 transition-colors"
            >
              Delete &ldquo;{catNameById.get(selectedCat)}&rdquo; category
            </button>
          </div>
        )}
      </div>

      {/* Recent stock log drawer */}
      {showLogs && (
        <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-4 space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Recent Count Changes</h3>
            <button
              type="button"
              onClick={() => setShowLogs(false)}
              className="text-xs text-zinc-500"
            >
              Hide
            </button>
          </div>
          {recentLogs.length === 0 ? (
            <p className="text-xs text-zinc-500">No count changes recorded yet.</p>
          ) : (
            <div className="divide-y divide-zinc-200 dark:divide-zinc-800 max-h-56 overflow-y-auto">
              {recentLogs.map((log) => {
                const diff = log.new_qty - log.previous_qty;
                return (
                  <div
                    key={log.id}
                    className="py-1.5 flex items-center justify-between text-xs gap-2"
                  >
                    <span className="font-medium truncate">{log.item_name}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-zinc-500">
                        {log.previous_qty} → <strong className="text-zinc-900 dark:text-zinc-100">{log.new_qty}</strong>
                      </span>
                      <span
                        className={`font-semibold ${
                          diff > 0 ? "text-emerald-500" : "text-red-500"
                        }`}
                      >
                        {diff > 0 ? `+${diff}` : diff}
                      </span>
                      <span className="text-zinc-400 w-14 text-right">
                        {formatRelativeTime(log.created_at)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Items List */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="h-24 rounded-2xl bg-zinc-200/60 dark:bg-zinc-900 animate-pulse"
            />
          ))}
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-dashed border-zinc-300 dark:border-zinc-800 p-10 text-center space-y-3">
          <Package className="w-10 h-10 text-zinc-400 mx-auto" />
          <div className="space-y-1">
            <h3 className="font-semibold">
              {items.length === 0
                ? "No stock items yet"
                : "No items match your filter"}
            </h3>
            <p className="text-sm text-zinc-500">
              {items.length === 0
                ? "Add your beers, sake, wine, spirits, or supplies to start tracking counts."
                : "Try clearing your search or switching categories."}
            </p>
          </div>
          {items.length === 0 && (
            <button
              type="button"
              onClick={openAddItem}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950"
            >
              <Plus className="w-4 h-4" />
              Add First Item
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {filteredItems.map((item) => {
            const isLow = item.par_level > 0 && item.quantity < item.par_level;
            const catName = catNameById.get(item.category_id) ?? "";

            return (
              <div
                key={item.id}
                className={`rounded-2xl bg-white dark:bg-zinc-900 border p-3.5 sm:p-4 flex items-center justify-between gap-3 transition-colors ${
                  isLow
                    ? "border-red-500/50 bg-red-500/[0.03]"
                    : "border-zinc-200 dark:border-zinc-800"
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openEditItem(item)}
                      className="font-semibold text-sm sm:text-base truncate hover:text-amber-500 transition-colors text-left"
                    >
                      {item.name}
                    </button>
                    {isLow && (
                      <span className="shrink-0 text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-red-500/15 text-red-600 dark:text-red-400">
                        Low
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                    <span>{catName}</span>
                    {item.par_level > 0 && (
                      <span>• Par: {item.par_level} {item.unit}</span>
                    )}
                    <span>• {formatRelativeTime(item.updated_at)}</span>
                  </div>
                </div>

                {/* Controls: Count Mode input vs Instant +/- Steppers */}
                {countMode ? (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setDraftCounts((d) => ({
                          ...d,
                          [item.id]: String(Math.max(0, (Number(d[item.id]) || 0) - 1)),
                        }))
                      }
                      className="w-10 h-10 rounded-xl bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center active:scale-95"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      value={draftCounts[item.id] ?? String(item.quantity)}
                      onChange={(e) =>
                        setDraftCounts((d) => ({ ...d, [item.id]: e.target.value }))
                      }
                      className="w-16 h-10 text-center font-bold text-base rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-amber-500/60 focus:outline-none focus:ring-2 focus:ring-amber-500"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setDraftCounts((d) => ({
                          ...d,
                          [item.id]: String((Number(d[item.id]) || 0) + 1),
                        }))
                      }
                      className="w-10 h-10 rounded-xl bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center active:scale-95"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleAdjust(item, -1)}
                      disabled={item.quantity === 0}
                      className="w-11 h-11 rounded-xl bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 disabled:opacity-35 flex items-center justify-center active:scale-95 transition-all"
                      aria-label={`Decrease ${item.name}`}
                    >
                      <Minus className="w-5 h-5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => openEditItem(item)}
                      className="min-w-[56px] px-2 py-1 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800 text-center transition-colors"
                      title="Tap to edit"
                    >
                      <div
                        className={`text-lg font-bold leading-none ${
                          isLow ? "text-red-500" : ""
                        }`}
                      >
                        {item.quantity}
                      </div>
                      <div className="text-[10px] text-zinc-500 truncate max-w-[60px]">
                        {item.unit}
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleAdjust(item, 1)}
                      className="w-11 h-11 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-600 dark:text-amber-400 flex items-center justify-center active:scale-95 transition-all"
                      aria-label={`Increase ${item.name}`}
                    >
                      <Plus className="w-5 h-5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => openEditItem(item)}
                      className="hidden sm:flex p-2 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                      title="Edit item"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Item Modal */}
      {itemModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setItemModal(null)}
        >
          <div
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold">
                {itemModal.mode === "create" ? "Add Stock Item" : "Edit Stock Item"}
              </h3>
              <button
                type="button"
                onClick={() => setItemModal(null)}
                className="p-2 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-zinc-500 mb-1">
                  Item Name
                </label>
                <input
                  type="text"
                  value={itemModal.name}
                  onChange={(e) =>
                    setItemModal((m) => (m ? { ...m, name: e.target.value } : null))
                  }
                  placeholder="e.g. Asahi Super Dry, House Sake"
                  autoFocus
                  className="w-full px-3.5 py-2.5 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-zinc-500 mb-1">
                  Category
                </label>
                <select
                  value={itemModal.category_id}
                  onChange={(e) =>
                    setItemModal((m) =>
                      m ? { ...m, category_id: Number(e.target.value) } : null
                    )
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
                >
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wide text-zinc-500 mb-1">
                    Current Count
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    value={itemModal.quantity}
                    onChange={(e) =>
                      setItemModal((m) => (m ? { ...m, quantity: e.target.value } : null))
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl text-sm font-semibold bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wide text-zinc-500 mb-1">
                    Par Level (Low Alert)
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    value={itemModal.par_level}
                    onChange={(e) =>
                      setItemModal((m) => (m ? { ...m, par_level: e.target.value } : null))
                    }
                    placeholder="0 = no alert"
                    className="w-full px-3.5 py-2.5 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-zinc-500 mb-1">
                  Unit
                </label>
                <input
                  type="text"
                  value={itemModal.unit}
                  onChange={(e) =>
                    setItemModal((m) => (m ? { ...m, unit: e.target.value } : null))
                  }
                  placeholder="bottles"
                  className="w-full px-3.5 py-2 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500 mb-1.5"
                />
                <div className="flex flex-wrap gap-1">
                  {UNIT_SUGGESTIONS.map((u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => setItemModal((m) => (m ? { ...m, unit: u } : null))}
                      className={`px-2 py-0.5 rounded-md text-xs ${
                        itemModal.unit === u
                          ? "bg-amber-500 text-zinc-950 font-semibold"
                          : "bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400"
                      }`}
                    >
                      {u}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {modalError && (
              <div className="px-3 py-2 rounded-xl bg-red-500/15 text-red-600 dark:text-red-400 text-xs font-medium">
                {modalError}
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              {itemModal.mode === "edit" && itemModal.id ? (
                <button
                  type="button"
                  onClick={() => handleDeleteItem(itemModal.id!)}
                  disabled={savingItem}
                  className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-sm font-semibold text-red-600 dark:text-red-400 bg-red-500/10 hover:bg-red-500/20"
                >
                  <Trash2 className="w-4 h-4" />
                  Delete
                </button>
              ) : (
                <div />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setItemModal(null)}
                  className="px-4 py-2.5 rounded-xl text-sm font-medium bg-zinc-100 dark:bg-zinc-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveItem}
                  disabled={savingItem}
                  className="px-5 py-2.5 rounded-xl text-sm font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950 disabled:opacity-50"
                >
                  {savingItem ? "Saving..." : "Save"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
