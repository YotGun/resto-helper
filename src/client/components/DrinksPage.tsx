import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Pencil,
  Plus,
  Search,
  Trash2,
  Wine,
  X,
} from "lucide-react";
import { api, ApiError } from "../api";
import type { DrinkCatalogItem, DrinkCategory } from "../types";
import { getCached, setCached } from "../lib/cache";
import { useBackLayer } from "../lib/backNav";
import { toast } from "../lib/toast";
import { confirmDialog } from "../lib/confirm";

const CATEGORY_COLORS = [
  "#dc2626", // Red
  "#d97706", // Amber
  "#16a34a", // Green
  "#0284c7", // Sky
  "#2563eb", // Blue
  "#9333ea", // Purple
  "#db2777", // Pink
  "#0d9488", // Teal
];

interface DrinkModalState {
  mode: "create" | "edit";
  id?: number;
  category_id: number | null;
  name: string;
  sku: string;
  low_stock_threshold: string;
}

interface CategoryEditState {
  id: number;
  name: string;
  color: string;
}

export function DrinksPage({ syncTick = 0, onBack }: { syncTick?: number; onBack: () => void }) {
  const initialDrinksCache = useMemo(
    () =>
      getCached<{ categories: DrinkCategory[]; drinks: DrinkCatalogItem[] }>("drinks-catalog"),
    []
  );
  const [categories, setCategories] = useState<DrinkCategory[]>(
    () => initialDrinksCache?.categories ?? []
  );
  const [drinks, setDrinks] = useState<DrinkCatalogItem[]>(
    () => initialDrinksCache?.drinks ?? []
  );
  const [loading, setLoading] = useState(!initialDrinksCache);
  const [selectedCat, setSelectedCat] = useState<number | "all">("all");
  const [search, setSearch] = useState("");

  const [modal, setModal] = useState<DrinkModalState | null>(null);
  const [modalError, setModalError] = useState("");
  const [saving, setSaving] = useState(false);
  const [catEdit, setCatEdit] = useState<CategoryEditState | null>(null);
  const [catEditError, setCatEditError] = useState("");

  useBackLayer(Boolean(modal), () => setModal(null));
  useBackLayer(Boolean(catEdit), () => setCatEdit(null));

  // Add category inline
  const [addingCat, setAddingCat] = useState(false);
  const [newCatName, setNewCatName] = useState("");
  const [newCatColor, setNewCatColor] = useState(CATEGORY_COLORS[0]);
  const [catError, setCatError] = useState("");

  const loadDrinks = useCallback(async (silent = false) => {
    if (!silent) {
      const cached = getCached<{ categories: DrinkCategory[]; drinks: DrinkCatalogItem[] }>(
        "drinks-catalog"
      );
      if (cached) {
        setCategories(cached.categories);
        setDrinks(cached.drinks);
        setLoading(false);
      } else {
        setLoading(true);
      }
    }
    try {
      const res = await api.getDrinks();
      setCategories(res.categories);
      setDrinks(res.drinks);
      setCached("drinks-catalog", { categories: res.categories, drinks: res.drinks });
    } catch (err) {
      if (!silent) toast.error(err, "Couldn't load the drink list.");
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
    return drinks.filter((d) => {
      if (selectedCat !== "all" && d.category_id !== selectedCat) return false;
      if (q && !d.name.toLowerCase().includes(q) && !d.sku.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [drinks, selectedCat, search]);

  const groupedDrinks = useMemo(() => {
    const map = new Map<
      string,
      { id: number | null; name: string; color: string; items: DrinkCatalogItem[] }
    >();
    for (const d of filtered) {
      const key = `${d.category_sort_order}:${d.category_id ?? "none"}`;
      let group = map.get(key);
      if (!group) {
        group = {
          id: d.category_id,
          name: d.category_name,
          color: d.category_color,
          items: [],
        };
        map.set(key, group);
      }
      group.items.push(d);
    }
    return Array.from(map.values());
  }, [filtered]);

  const openAdd = () => {
    const defaultCat =
      selectedCat !== "all" ? selectedCat : categories[0]?.id ?? null;
    setModalError("");
    setModal({
      mode: "create",
      category_id: defaultCat,
      name: "",
      sku: "",
      low_stock_threshold: "0",
    });
  };

  const openEdit = (drink: DrinkCatalogItem) => {
    setModalError("");
    setModal({
      mode: "edit",
      id: drink.id,
      category_id: drink.category_id,
      name: drink.name,
      sku: drink.sku,
      low_stock_threshold: String(drink.low_stock_threshold),
    });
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
        category_id: modal.category_id,
        name: modal.name.trim(),
        sku: modal.sku.trim(),
        low_stock_threshold: Math.max(
          0,
          Math.round((Number(modal.low_stock_threshold) || 0) * 100) / 100
        ),
      };
      if (modal.mode === "create") {
        await api.createDrink(payload);
      } else if (modal.id) {
        await api.updateDrink(modal.id, payload);
      }
      await loadDrinks(true);
      setModal(null);
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : "Failed to save drink.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (drink: DrinkCatalogItem) => {
    const ok = await confirmDialog({
      title: `Remove "${drink.name}"?`,
      message:
        "It won't appear in new counts. Past counts keep it. Adding a drink with the same name brings it back.",
      confirmLabel: "Remove",
      danger: true,
    });
    if (!ok) return;
    setSaving(true);
    try {
      await api.deleteDrink(drink.id);
      setDrinks((prev) => prev.filter((d) => d.id !== drink.id));
      setModal(null);
    } catch (err) {
      toast.error(err, "Couldn't remove this drink.");
    } finally {
      setSaving(false);
    }
  };

  const handleMoveInGroup = async (
    groupItems: DrinkCatalogItem[],
    index: number,
    direction: -1 | 1
  ) => {
    if (search.trim()) return;
    const target = index + direction;
    if (target < 0 || target >= groupItems.length) return;
    const reordered = [...groupItems];
    [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
    const orderedIds = reordered.map((d) => d.id);
    const orderMap = new Map(orderedIds.map((id, i) => [id, i]));
    setDrinks((prev) =>
      prev
        .map((d) => (orderMap.has(d.id) ? { ...d, sort_order: orderMap.get(d.id)! } : d))
        .sort(
          (a, b) =>
            a.category_sort_order - b.category_sort_order ||
            a.sort_order - b.sort_order ||
            a.name.localeCompare(b.name)
        )
    );
    try {
      await api.reorderDrinks(orderedIds);
    } catch (err) {
      toast.error(err, "Couldn't save the new order.");
      loadDrinks(true);
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setCatError("");
    if (!newCatName.trim()) return;
    try {
      const res = await api.createDrinkCategory(newCatName.trim().toUpperCase(), newCatColor);
      setCategories((prev) => [...prev, res.category]);
      setSelectedCat(res.category.id);
      setNewCatName("");
      setAddingCat(false);
    } catch (err) {
      setCatError(err instanceof ApiError ? err.message : "Failed to add category.");
    }
  };

  const handleDeleteCategory = async (cat: DrinkCategory) => {
    const ok = await confirmDialog({
      title: `Delete category "${cat.name}"?`,
      message: "Drinks inside it are kept under Uncategorized.",
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    try {
      await api.deleteDrinkCategory(cat.id);
      setSelectedCat("all");
      setCatEdit(null);
      await loadDrinks(true);
    } catch (err) {
      toast.error(err, "Couldn't delete this category.");
    }
  };

  const handleSaveCategory = async () => {
    if (!catEdit) return;
    setCatEditError("");
    const name = catEdit.name.trim().toUpperCase();
    if (!name) {
      setCatEditError("Name is required.");
      return;
    }
    try {
      await api.updateDrinkCategory(catEdit.id, { name, color: catEdit.color });
      setCatEdit(null);
      await loadDrinks(true);
    } catch (err) {
      setCatEditError(err instanceof ApiError ? err.message : "Couldn't save the category.");
    }
  };

  const handleMoveCategory = async (catId: number, direction: -1 | 1) => {
    const idx = categories.findIndex((c) => c.id === catId);
    const target = idx + direction;
    if (idx < 0 || target < 0 || target >= categories.length) return;
    const reordered = [...categories];
    [reordered[idx], reordered[target]] = [reordered[target], reordered[idx]];
    const withOrder = reordered.map((c, i) => ({ ...c, sort_order: i }));
    const orderMap = new Map(withOrder.map((c) => [c.id, c.sort_order]));
    setCategories(withOrder);
    setDrinks((prev) =>
      prev
        .map((d) =>
          d.category_id !== null && orderMap.has(d.category_id)
            ? { ...d, category_sort_order: orderMap.get(d.category_id)! }
            : d
        )
        .sort(
          (a, b) =>
            a.category_sort_order - b.category_sort_order ||
            a.sort_order - b.sort_order ||
            a.name.localeCompare(b.name)
        )
    );
    try {
      await api.reorderDrinkCategories(withOrder.map((c) => c.id));
    } catch (err) {
      toast.error(err, "Couldn't save the category order.");
      loadDrinks(true);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header & Category Filters */}
      <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              Stock
            </button>
            <h2 className="text-lg font-bold flex items-center gap-2">
              <Wine className="w-5 h-5 text-amber-500" />
              Drink List ({drinks.length})
            </h2>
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

        {/* Search by Name or SKU */}
        <div className="relative">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by drink name or SKU..."
            className="w-full pl-9 pr-3 py-2 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 focus:outline-none focus:ring-2 focus:ring-amber-500"
          />
        </div>

        {/* Scrollable Category Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
          <button
            type="button"
            onClick={() => setSelectedCat("all")}
            className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              selectedCat === "all"
                ? "bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950"
                : "bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
            }`}
          >
            All ({drinks.length})
          </button>

          {categories.map((cat) => {
            const count = drinks.filter((d) => d.category_id === cat.id).length;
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
                {cat.name} ({count})
              </button>
            );
          })}

          {!addingCat && (
            <button
              type="button"
              onClick={() => setAddingCat(true)}
              className="shrink-0 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-dashed border-zinc-300 dark:border-zinc-700 text-zinc-500 hover:text-amber-500 hover:border-amber-500/60"
            >
              + Category
            </button>
          )}
        </div>

        {addingCat && (
          <form
            onSubmit={handleCreateCategory}
            className="flex flex-wrap items-center gap-2 pt-1"
          >
            <input
              type="text"
              value={newCatName}
              onChange={(e) => setNewCatName(e.target.value)}
              placeholder="Category name (e.g. CIDERS)"
              autoFocus
              className="flex-1 min-w-[160px] px-3 py-1.5 rounded-lg text-xs bg-zinc-50 dark:bg-zinc-950 border border-amber-500 focus:outline-none"
            />
            <div className="flex items-center gap-1">
              {CATEGORY_COLORS.map((col) => (
                <button
                  key={col}
                  type="button"
                  onClick={() => setNewCatColor(col)}
                  className={`w-5 h-5 rounded-full transition-transform ${
                    newCatColor === col ? "scale-125 ring-2 ring-white dark:ring-zinc-200" : ""
                  }`}
                  style={{ backgroundColor: col }}
                  aria-label={`Color ${col}`}
                />
              ))}
            </div>
            <button
              type="submit"
              className="px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-500 text-zinc-950"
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
              <X className="w-4 h-4" />
            </button>
          </form>
        )}
        {catError && <p className="text-xs text-red-500">{catError}</p>}

        {selectedCat !== "all" &&
          (() => {
            const cat = categories.find((c) => c.id === selectedCat);
            if (!cat) return null;
            const idx = categories.indexOf(cat);
            return (
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => handleMoveCategory(cat.id, -1)}
                  disabled={idx === 0}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-zinc-100 dark:bg-zinc-800 disabled:opacity-35"
                  aria-label={`Move ${cat.name} earlier`}
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                  Earlier
                </button>
                <button
                  type="button"
                  onClick={() => handleMoveCategory(cat.id, 1)}
                  disabled={idx === categories.length - 1}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-zinc-100 dark:bg-zinc-800 disabled:opacity-35"
                  aria-label={`Move ${cat.name} later`}
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                  Later
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCatEditError("");
                    setCatEdit({ id: cat.id, name: cat.name, color: cat.color });
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-zinc-100 dark:bg-zinc-800 hover:text-amber-500"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Edit category
                </button>
              </div>
            );
          })()}
      </div>

      {/* Grouped Drink Sections */}
      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="h-20 rounded-2xl bg-zinc-200/60 dark:bg-zinc-900 animate-pulse"
            />
          ))}
        </div>
      ) : groupedDrinks.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-zinc-900 border border-dashed border-zinc-300 dark:border-zinc-800 p-10 text-center space-y-3">
          <Wine className="w-10 h-10 text-zinc-400 mx-auto" />
          <p className="text-sm text-zinc-500">
            {drinks.length === 0 ? "Your drink list is empty." : "No drinks match your filter."}
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {groupedDrinks.map((group) => (
            <section key={group.name} className="space-y-2.5">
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

              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
                {group.items.map((drink, idx) => (
                  <div
                    key={drink.id}
                    className="rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-3 flex items-center justify-between gap-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => openEdit(drink)}
                      className="min-w-0 flex-1 text-left group"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-sm leading-snug group-hover:text-amber-500 transition-colors">
                          {drink.name}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                          {drink.sku && (
                            <span className="font-mono text-[11px]">SKU {drink.sku}</span>
                          )}
                          {drink.low_stock_threshold > 0 && (
                            <span className="text-amber-600 dark:text-amber-400">
                              Min {drink.low_stock_threshold}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-0.5 shrink-0">
                      {!search.trim() && idx > 0 && (
                        <button
                          type="button"
                          onClick={() => handleMoveInGroup(group.items, idx, -1)}
                          className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                          title="Move up"
                        >
                          <ArrowUp className="w-4 h-4" />
                        </button>
                      )}
                      {!search.trim() && idx < group.items.length - 1 && (
                        <button
                          type="button"
                          onClick={() => handleMoveInGroup(group.items, idx, 1)}
                          className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                          title="Move down"
                        >
                          <ArrowDown className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openEdit(drink)}
                        className="p-1.5 rounded-lg text-zinc-400 hover:text-amber-500"
                        title="Edit drink"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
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
            className="w-full sm:max-w-md max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 shadow-2xl"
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

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-zinc-500 mb-1.5">
                  Category
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {categories.map((c) => {
                    const active = modal.category_id === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() =>
                          setModal((m) => (m ? { ...m, category_id: c.id } : null))
                        }
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                          active
                            ? "text-white border-transparent shadow-sm"
                            : "bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:border-zinc-300 dark:hover:border-zinc-700"
                        }`}
                        style={active ? { backgroundColor: c.color } : undefined}
                      >
                        {!active && (
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: c.color }}
                          />
                        )}
                        {c.name}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() =>
                      setModal((m) => (m ? { ...m, category_id: null } : null))
                    }
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                      modal.category_id === null
                        ? "bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 border-transparent shadow-sm"
                        : "bg-zinc-50 dark:bg-zinc-950 border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:border-zinc-300 dark:hover:border-zinc-700"
                    }`}
                  >
                    Uncategorized
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-zinc-500 mb-1">
                  Drink Name
                </label>
                <input
                  type="text"
                  value={modal.name}
                  onChange={(e) => setModal((m) => (m ? { ...m, name: e.target.value } : null))}
                  placeholder="e.g. Bombay Sapphire London Dry Gin"
                  // Only open the keyboard straight away when adding; editing is often just the minimum
                  autoFocus={modal.mode === "create"}
                  className="w-full px-3.5 py-2.5 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wide text-zinc-500 mb-1">
                    SKU (Optional)
                  </label>
                  <input
                    type="text"
                    value={modal.sku}
                    onChange={(e) => setModal((m) => (m ? { ...m, sku: e.target.value } : null))}
                    placeholder="e.g. 883273"
                    className="w-full px-3.5 py-2.5 rounded-xl text-sm font-mono bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wide text-zinc-500 mb-1">
                    Low Stock Warning
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.5"
                    min={0}
                    value={modal.low_stock_threshold}
                    onChange={(e) =>
                      setModal((m) => (m ? { ...m, low_stock_threshold: e.target.value } : null))
                    }
                    placeholder="0 = off"
                    className="w-full px-3.5 py-2.5 rounded-xl text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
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
                  Remove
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
                  disabled={saving}
                  className="px-5 py-2.5 rounded-xl text-sm font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950 disabled:opacity-50"
                >
                  {saving ? "Saving..." : "Save"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Edit Category Sheet */}
      {catEdit && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setCatEdit(null)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSaveCategory();
            }}
            className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold">Edit Category</h3>
              <button
                type="button"
                onClick={() => setCatEdit(null)}
                className="p-2 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-zinc-500 mb-1">
                Name
              </label>
              <input
                type="text"
                value={catEdit.name}
                onChange={(e) => setCatEdit((c) => (c ? { ...c, name: e.target.value } : null))}
                className="w-full px-3.5 py-2.5 rounded-xl text-sm uppercase bg-zinc-50 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-zinc-500 mb-1.5">
                Colour
              </label>
              <div className="flex flex-wrap items-center gap-2">
                {CATEGORY_COLORS.map((col) => (
                  <button
                    key={col}
                    type="button"
                    onClick={() => setCatEdit((c) => (c ? { ...c, color: col } : null))}
                    className={`w-8 h-8 rounded-full transition-transform ${
                      catEdit.color === col ? "scale-110 ring-2 ring-offset-2 ring-amber-500 ring-offset-white dark:ring-offset-zinc-900" : ""
                    }`}
                    style={{ backgroundColor: col }}
                    aria-label={`Colour ${col}`}
                  />
                ))}
              </div>
            </div>
            {catEditError && (
              <div className="px-3 py-2 rounded-xl bg-red-500/15 text-red-600 dark:text-red-400 text-xs font-medium">
                {catEditError}
              </div>
            )}
            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={() => {
                  const cat = categories.find((c) => c.id === catEdit.id);
                  if (cat) handleDeleteCategory(cat);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-sm font-semibold text-red-600 dark:text-red-400 bg-red-500/10 hover:bg-red-500/20"
              >
                <Trash2 className="w-4 h-4" />
                Delete
              </button>
              <button
                type="submit"
                className="px-5 py-2.5 rounded-xl text-sm font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950"
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
