import type {
  SessionRole,
  AppSettings,
  AuthStatus,
  AvailabilityRule,
  DrinkCatalogItem,
  DrinkCategory,
  Employee,
  Shift,
  ShiftSection,
  StockCountItem,
  StockSession,
  TimeOffEntry,
} from "./types";

export type ShiftSnapshot = Pick<
  Shift,
  "day_index" | "section" | "slot_order" | "employee_id" | "custom_label" | "role_code" | "time_str"
>;

export interface ShiftConflict {
  id: number;
  week_start: string;
  day_index: number;
  section: ShiftSection;
  time_str: string;
  date: string;
}

// Unique per-tab client ID so live-sync ignores self-echoes while other devices update immediately
export const CLIENT_ID =
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

let onUnauthorizedCallback: (() => void) | null = null;

export function setUnauthorizedHandler(cb: () => void) {
  onUnauthorizedCallback = cb;
}

export class ApiError extends Error {
  status: number;
  retryAfterSeconds?: number;
  constructor(message: string, status: number, retryAfterSeconds?: number) {
    super(message);
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      "X-Client-Id": CLIENT_ID,
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    retryAfterSeconds?: number;
  };

  if (!res.ok) {
    if (res.status === 401 && !path.startsWith("/api/auth/")) {
      onUnauthorizedCallback?.();
    }
    throw new ApiError(
      data.error || `Request failed (${res.status})`,
      res.status,
      data.retryAfterSeconds
    );
  }
  return data as T;
}

export const api = {
  // Auth
  getAuthStatus: () => request<AuthStatus>("/api/auth/status"),
  login: (pattern: number[]) =>
    request<{ ok: boolean; role?: SessionRole }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ pattern }),
    }),
  verifyPattern: (pattern: number[]) =>
    request<{ ok: boolean }>("/api/auth/verify-pattern", {
      method: "POST",
      body: JSON.stringify({ pattern }),
    }),
  logout: () => request<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),
  changePattern: (currentPattern: number[], newPattern: number[]) =>
    request<{ ok: boolean }>("/api/auth/change-pattern", {
      method: "POST",
      body: JSON.stringify({ currentPattern, newPattern }),
    }),

  // Employees
  getEmployees: () => request<{ employees: Employee[] }>("/api/employees"),
  createEmployee: (name: string) =>
    request<{ employee: Employee }>("/api/employees", {
      method: "POST",
      body: JSON.stringify({ name }),
    }),
  updateEmployee: (id: number, patch: { name: string }) =>
    request<{ employee: Employee }>(`/api/employees/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  deleteEmployee: (id: number) =>
    request<{ ok: boolean }>(`/api/employees/${id}`, { method: "DELETE" }),

  // Time Off
  getTimeOff: (start?: string, end?: string) => {
    const q = start && end ? `?start=${start}&end=${end}` : "";
    return request<{ timeOff: TimeOffEntry[] }>(`/api/time-off${q}`);
  },
  addTimeOff: (employee_id: number, dates: string[], note = "") =>
    request<{
      ok: boolean;
      count: number;
      entries: Array<{ id: number; employee_id: number; date: string; note: string }>;
      conflicts: ShiftConflict[];
    }>("/api/time-off", {
      method: "POST",
      body: JSON.stringify({ employee_id, dates, note }),
    }),
  removeTimeOffDates: (employee_id: number, dates: string[]) =>
    request<{ ok: boolean }>("/api/time-off/remove", {
      method: "POST",
      body: JSON.stringify({ employee_id, dates }),
    }),
  deleteTimeOff: (id: number) =>
    request<{ ok: boolean }>(`/api/time-off/${id}`, { method: "DELETE" }),
  getAvailability: () => request<{ rules: AvailabilityRule[] }>("/api/time-off/availability"),
  saveAvailability: (
    employeeId: number,
    rules: Array<Pick<AvailabilityRule, "day_index" | "section" | "note">>
  ) =>
    request<{ ok: boolean }>(`/api/time-off/availability/${employeeId}`, {
      method: "PUT",
      body: JSON.stringify({ rules }),
    }),

  // Schedules
  getSchedule: (weekStart: string) =>
    request<{
      weekStart: string;
      weekEnd: string;
      shifts: Shift[];
      timeOff: TimeOffEntry[];
      availability: AvailabilityRule[];
    }>(`/api/schedules/${weekStart}`),
  createShift: (
    weekStart: string,
    payload: {
      day_index: number;
      section: ShiftSection;
      employee_id: number | null;
      custom_label: string;
      role_code: string;
      time_str: string;
    }
  ) =>
    request<{ shift: Shift }>(`/api/schedules/${weekStart}/shifts`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateShift: (
    id: number,
    payload: Partial<{
      day_index: number;
      section: ShiftSection;
      employee_id: number | null;
      custom_label: string;
      role_code: string;
      time_str: string;
    }>
  ) =>
    request<{ shift: Shift }>(`/api/schedules/shifts/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteShift: (id: number) =>
    request<{ ok: boolean }>(`/api/schedules/shifts/${id}`, { method: "DELETE" }),
  reorderShifts: (weekStart: string, day_index: number, section: ShiftSection, orderedIds: number[]) =>
    request<{ ok: boolean }>(`/api/schedules/${weekStart}/reorder`, {
      method: "POST",
      body: JSON.stringify({ day_index, section, orderedIds }),
    }),
  copyWeekFrom: (targetWeekStart: string, sourceWeekStart: string) =>
    request<{
      ok: boolean;
      copied: number;
      skipped: Array<{ employeeName: string; date: string; timeStr: string }>;
    }>(`/api/schedules/${targetWeekStart}/copy-from`, {
      method: "POST",
      body: JSON.stringify({ sourceWeekStart }),
    }),
  clearWeek: (weekStart: string) =>
    request<{ ok: boolean }>(`/api/schedules/${weekStart}`, { method: "DELETE" }),
  /** Puts shifts back without touching the rest of the week (Undo) */
  restoreShifts: (weekStart: string, shifts: ShiftSnapshot[]) =>
    request<{ ok: boolean }>(`/api/schedules/${weekStart}/shifts/restore`, {
      method: "POST",
      body: JSON.stringify({ shifts }),
    }),
  /** Replaces the whole week (Undo for Copy week) */
  replaceWeek: (weekStart: string, shifts: ShiftSnapshot[]) =>
    request<{ ok: boolean }>(`/api/schedules/${weekStart}/shifts`, {
      method: "PUT",
      body: JSON.stringify({ shifts }),
    }),

  // Drink Categories & Catalog
  getDrinks: () =>
    request<{ categories: DrinkCategory[]; drinks: DrinkCatalogItem[] }>("/api/inventory/drinks"),
  createDrinkCategory: (name: string, color?: string) =>
    request<{ category: DrinkCategory }>("/api/inventory/categories", {
      method: "POST",
      body: JSON.stringify({ name, color }),
    }),
  updateDrinkCategory: (id: number, patch: { name?: string; color?: string }) =>
    request<{ category: DrinkCategory }>(`/api/inventory/categories/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  reorderDrinkCategories: (orderedIds: number[]) =>
    request<{ ok: boolean }>("/api/inventory/categories/reorder", {
      method: "POST",
      body: JSON.stringify({ orderedIds }),
    }),
  deleteDrinkCategory: (id: number) =>
    request<{ ok: boolean }>(`/api/inventory/categories/${id}`, { method: "DELETE" }),
  createDrink: (payload: {
    category_id: number | null;
    name: string;
    sku: string;
    low_stock_threshold: number;
  }) =>
    request<{ drink: DrinkCatalogItem }>("/api/inventory/drinks", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateDrink: (
    id: number,
    payload: Partial<{
      category_id: number | null;
      name: string;
      sku: string;
      low_stock_threshold: number;
    }>
  ) =>
    request<{ drink: DrinkCatalogItem }>(`/api/inventory/drinks/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteDrink: (id: number) =>
    request<{ ok: boolean }>(`/api/inventory/drinks/${id}`, { method: "DELETE" }),
  reorderDrinks: (orderedIds: number[]) =>
    request<{ ok: boolean }>("/api/inventory/drinks/reorder", {
      method: "POST",
      body: JSON.stringify({ orderedIds }),
    }),

  // Dated Stock Count Sessions
  getStockSessions: () => request<{ sessions: StockSession[] }>("/api/inventory/sessions"),
  createStockSession: (count_date: string, note = "", count_time = "") =>
    request<{ session: StockSession; alreadyExists?: boolean }>("/api/inventory/sessions", {
      method: "POST",
      body: JSON.stringify({ count_date, count_time, note }),
    }),
  deleteStockSession: (id: number) =>
    request<{ ok: boolean }>(`/api/inventory/sessions/${id}`, { method: "DELETE" }),
  getStockSessionDetail: (id: number) =>
    request<{ session: StockSession; categories: DrinkCategory[]; items: StockCountItem[] }>(
      `/api/inventory/sessions/${id}`
    ),
  saveStockCounts: (
    sessionId: number,
    counts: Array<{ drink_id: number; quantity: number }>,
    opts: { keepalive?: boolean } = {}
  ) =>
    request<{ ok: boolean; saved: number }>(`/api/inventory/sessions/${sessionId}/counts`, {
      method: "PUT",
      body: JSON.stringify({ counts }),
      // keepalive lets the save finish after the app is closed or backgrounded
      keepalive: opts.keepalive,
    }),

  // Settings
  getSettings: () => request<AppSettings>("/api/settings"),
  saveSettings: (payload: Partial<AppSettings>) =>
    request<{ ok: boolean }>("/api/settings", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
};
