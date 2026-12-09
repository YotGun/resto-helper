import type {
  AppSettings,
  AuthStatus,
  DrinkCatalogItem,
  DrinkCategory,
  Employee,
  Shift,
  ShiftSection,
  StockCountItem,
  StockSession,
  TimeOffEntry,
} from "./types";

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
  login: (pattern: number[], turnstileToken?: string) =>
    request<{ ok: boolean }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ pattern, turnstileToken }),
    }),
  logout: () => request<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),
  changePattern: (currentPattern: number[], newPattern: number[]) =>
    request<{ ok: boolean }>("/api/auth/change-pattern", {
      method: "POST",
      body: JSON.stringify({ currentPattern, newPattern }),
    }),

  // Employees
  getEmployees: (includeInactive = false) =>
    request<{ employees: Employee[] }>(
      `/api/employees${includeInactive ? "?includeInactive=1" : ""}`
    ),
  createEmployee: (name: string) =>
    request<{ employee: Employee }>("/api/employees", {
      method: "POST",
      body: JSON.stringify({ name }),
    }),
  updateEmployee: (id: number, patch: { name?: string; active?: boolean }) =>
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
    request<{ ok: boolean; count: number }>("/api/time-off", {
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

  // Schedules
  getSchedule: (weekStart: string) =>
    request<{
      weekStart: string;
      weekEnd: string;
      shifts: Shift[];
      timeOff: TimeOffEntry[];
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
  deleteDrinkCategory: (id: number) =>
    request<{ ok: boolean }>(`/api/inventory/categories/${id}`, { method: "DELETE" }),
  createDrink: (payload: {
    category_id: number | null;
    name: string;
    sku: string;
    low_stock_threshold: number;
    image_data?: string;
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
      image_data: string;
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
  saveStockCounts: (sessionId: number, counts: Array<{ drink_id: number; quantity: number }>) =>
    request<{ ok: boolean; saved: number }>(`/api/inventory/sessions/${sessionId}/counts`, {
      method: "PUT",
      body: JSON.stringify({ counts }),
    }),

  // Settings
  getSettings: () => request<AppSettings>("/api/settings"),
  saveSettings: (payload: Partial<AppSettings>) =>
    request<{ ok: boolean }>("/api/settings", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
};
