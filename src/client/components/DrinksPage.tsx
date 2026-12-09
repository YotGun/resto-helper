import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ImagePlus,
  Pencil,
  Plus,
  Search,
  Trash2,
  Wine,
  X,
} from "lucide-react";
import { api, ApiError } from "../api";
import type { DrinkCatalogItem } from "../types";
import { compressDrinkImage } from "../lib/imageUtils";

interface DrinkModalState {
  mode: "create" | "edit";
  id?: number;
  name: string;
  low_stock_threshold: string;
  image_data: string;
}

export function DrinksPage({ syncTick = 0 }: { syncTick?: number }) {
  const [drinks, setDrinks] = useState<DrinkCatalogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState<DrinkModalState | null>(null);
  const [modalError, setModalError] = useState("");
  const [saving, setSaving] = useState(false);
  const [processingImg, setProcessingImg] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadDrinks = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await api.getDrinks();
      setDrinks(res.drinks);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDrinks(false);
  }, [loadDrinks]);

  useEffect(() => {
    if (syncTick > 0) loadDrinks(true);
  }, [syncTick, loadDrinks]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return drinks;
    return drinks.filter((d) => d.name.toLowerCase().includes(q));
  }, [drinks, search]);

  const openAdd = () => {
    setModalError("");
    setModal({
      mode: "create",
      name: "",
      low_stock_threshold: "0",
      image_data: "",
    });
  };

  const openEdit = (drink: DrinkCatalogItem) => {
    setModalError("");
    setModal({
      mode: "edit",
      id: drink.id,
      name: drink.name,
      low_stock_threshold: String(drink.low_stock_threshold),
      image_data: drink.image_data,
    });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setModalError("");
    setProcessingImg(true);
    try {
      const dataUrl = await compressDrinkImage(file, 256);
      setModal((m) => (m ? { ...m, image_data: dataUrl } : null));
    } catch {
      setModalError("Could not load that image. Try another photo.");
    } finally {
      setProcessingImg(false);
    }
  };

  const handleSave = async () => {
    if (!modal) return;
    setModalError("");
    if (!modal.name.trim()) {
      setModalError("Drink name is required.");
      return;
    }

    setSaving(true);
    try {
      const payload = {
        name: modal.name.trim(),
        low_stock_threshold: Math.max(0, Math.round(Number(modal.low_stock_threshold) || 0)),
        image_data: modal.image_data,
      };
      if (modal.mode === "create") {
        const res = await api.createDrink(payload);
        setDrinks((prev) => [...prev, res.drink]);
      } else if (modal.id) {
        const res = await api.updateDrink(modal.id, payload);
        setDrinks((prev) => prev.map((d) => (d.id === res.drink.id ? res.drink : d)));
      }
      setModal(null);
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : "Failed to save drink.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (drink: DrinkCatalogItem) => {
    if (
      !window.confirm(
        `Remove "${drink.name}" from the drink list? This also removes it from stock count sheets.`
      )
    ) {
      return;
    }
    setSaving(true);
    try {
      await api.deleteDrink(drink.id);
      setDrinks((prev) => prev.filter((d) => d.id !== drink.id));
      setModal(null);
    } finally {
      setSaving(false);
    }
  };

  const handleMove = async (index: number, direction: -1 | 1) => {
    if (search.trim()) return;
    const target = index + direction;
    if (target < 0 || target >= drinks.length) return;
    const next = [...drinks];
    [next[index], next[target]] = [next[target], next[index]];
    setDrinks(next);
    await api.reorderDrinks(next.map((d) => d.id));
  };

  return (
    <div className="space-y-4 max-w-4xl mx-auto">
      {/* Header */}
      <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold flex items-center gap-2">
              <Wine className="w-5 h-5 text-amber-500" />
              Drink List ({drinks.length})
            </h2>
            <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400">
              Master catalog of drinks & items. Weekly stock count days automatically pull from this
              list.
            </p>
          </div>

          <button
            type="button"
            onClick={openAdd}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950 shadow-sm"
          >
            <Plus className="w-4 h-4" />
            Add Drink
          </button>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search drink list..."
            className="w-full pl-9 pr-3 py-2 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 focus:outline-none focus:ring-2 focus:ring-amber-500"
          />
        </div>
      </div>

      {/* Catalog Grid */}
      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="h-20 rounded-2xl bg-zinc-200/60 dark:bg-zinc-900 animate-pulse"
            />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-dashed border-zinc-300 dark:border-zinc-800 p-10 text-center space-y-3">
          <Wine className="w-10 h-10 text-zinc-400 mx-auto" />
          <div className="space-y-1">
            <h3 className="font-semibold">
              {drinks.length === 0 ? "Your drink list is empty" : "No matching drinks"}
            </h3>
            <p className="text-sm text-zinc-500">
              {drinks.length === 0
                ? "Add all your alcoholic drinks (or anything else you count weekly) along with optional photos and low-stock warning levels."
                : "Try clearing your search."}
            </p>
          </div>
          {drinks.length === 0 && (
            <button
              type="button"
              onClick={openAdd}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950"
            >
              <Plus className="w-4 h-4" />
              Add First Drink
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {filtered.map((drink, idx) => (
            <div
              key={drink.id}
              className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-3 flex items-center justify-between gap-3"
            >
              <button
                type="button"
                onClick={() => openEdit(drink)}
                className="flex items-center gap-3 min-w-0 flex-1 text-left group"
              >
                {drink.image_data ? (
                  <img
                    src={drink.image_data}
                    alt={drink.name}
                    className="w-14 h-14 rounded-xl object-cover shrink-0 border border-zinc-200 dark:border-zinc-800 bg-zinc-900"
                  />
                ) : (
                  <div className="w-14 h-14 rounded-xl bg-zinc-100 dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-800 flex items-center justify-center text-zinc-400 shrink-0">
                    <Wine className="w-6 h-6" />
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-sm sm:text-base truncate group-hover:text-amber-500 transition-colors">
                    {drink.name}
                  </div>
                  <div className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                    {drink.low_stock_threshold > 0
                      ? `Low stock warning: under ${drink.low_stock_threshold}`
                      : "No low stock warning"}
                  </div>
                </div>
              </button>

              <div className="flex items-center gap-0.5 shrink-0">
                {!search.trim() && idx > 0 && (
                  <button
                    type="button"
                    onClick={() => handleMove(idx, -1)}
                    className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    title="Move up"
                  >
                    <ArrowUp className="w-4 h-4" />
                  </button>
                )}
                {!search.trim() && idx < drinks.length - 1 && (
                  <button
                    type="button"
                    onClick={() => handleMove(idx, 1)}
                    className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    title="Move down"
                  >
                    <ArrowDown className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openEdit(drink)}
                  className="p-2 rounded-lg text-zinc-400 hover:text-amber-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  title="Edit drink"
                >
                  <Pencil className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add / Edit Drink Modal */}
      {modal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setModal(null)}
        >
          <div
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold">
                {modal.mode === "create" ? "Add Drink to List" : "Edit Drink"}
              </h3>
              <button
                type="button"
                onClick={() => setModal(null)}
                className="p-2 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Image uploader */}
            <div className="flex items-center gap-4">
              <div className="relative">
                {modal.image_data ? (
                  <img
                    src={modal.image_data}
                    alt="Preview"
                    className="w-20 h-20 rounded-2xl object-cover border border-zinc-200 dark:border-zinc-700 bg-zinc-900"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-20 h-20 rounded-2xl border-2 border-dashed border-zinc-300 dark:border-zinc-700 hover:border-amber-500 flex flex-col items-center justify-center gap-1 text-zinc-400 hover:text-amber-500 transition-colors"
                  >
                    <ImagePlus className="w-6 h-6" />
                    <span className="text-[10px] font-medium">Photo</span>
                  </button>
                )}
              </div>

              <div className="flex-1 space-y-1.5">
                <div className="text-xs font-semibold text-zinc-700 dark:text-zinc-200">
                  Drink Photo (Optional)
                </div>
                <p className="text-xs text-zinc-500">
                  Helps staff recognize bottles quickly when counting.
                </p>
                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    disabled={processingImg}
                    onClick={() => fileInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700"
                  >
                    {processingImg
                      ? "Processing..."
                      : modal.image_data
                        ? "Change Photo"
                        : "Upload Photo"}
                  </button>
                  {modal.image_data && (
                    <button
                      type="button"
                      onClick={() => setModal((m) => (m ? { ...m, image_data: "" } : null))}
                      className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-red-500 hover:bg-red-500/10"
                    >
                      Remove
                    </button>
                  )}
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-zinc-500 mb-1">
                  Name
                </label>
                <input
                  type="text"
                  value={modal.name}
                  onChange={(e) => setModal((m) => (m ? { ...m, name: e.target.value } : null))}
                  placeholder="e.g. Asahi Super Dry, House Sake, Jameson"
                  autoFocus
                  className="w-full px-3.5 py-2.5 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-zinc-500 mb-1">
                  Low Stock Warning Count
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={modal.low_stock_threshold}
                  onChange={(e) =>
                    setModal((m) => (m ? { ...m, low_stock_threshold: e.target.value } : null))
                  }
                  placeholder="0 = no warning"
                  className="w-full px-3.5 py-2.5 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
                <p className="text-[11px] text-zinc-500 mt-1">
                  Flags as low stock when a count day has fewer than this number (set 0 to disable).
                </p>
              </div>
            </div>

            {modalError && (
              <div className="px-3 py-2 rounded-xl bg-red-500/15 text-red-600 dark:text-red-400 text-xs font-medium">
                {modalError}
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              {modal.mode === "edit" && modal.id ? (
                <button
                  type="button"
                  onClick={() => {
                    const target = drinks.find((d) => d.id === modal.id);
                    if (target) handleDelete(target);
                  }}
                  disabled={saving}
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
                  onClick={() => setModal(null)}
                  className="px-4 py-2.5 rounded-xl text-sm font-medium bg-zinc-100 dark:bg-zinc-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={saving || processingImg}
                  className="px-5 py-2.5 rounded-xl text-sm font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950 disabled:opacity-50"
                >
                  {saving ? "Saving..." : "Save"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
