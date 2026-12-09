import type {
  AppSettings,
  AuthStatus,
  Employee,
  InventoryCategory,
  InventoryItem,
  InventoryLog,
  Shift,
  ShiftSection,
  TimeOffEntry,
} from "./types";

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

  // Inventory
  getInventory: () =>
    request<{
      categories: InventoryCategory[];
      items: InventoryItem[];
      recentLogs: InventoryLog[];
    }>("/api/inventory"),
  createCategory: (name: string) =>
    request<{ category: InventoryCategory }>("/api/inventory/categories", {
      method: "POST",
      body: JSON.stringify({ name }),
    }),
  updateCategory: (id: number, name: string) =>
    request<{ category: InventoryCategory }>(`/api/inventory/categories/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ name }),
    }),
  deleteCategory: (id: number) =>
    request<{ ok: boolean }>(`/api/inventory/categories/${id}`, { method: "DELETE" }),
  createItem: (payload: {
    category_id: number;
    name: string;
    unit: string;
    quantity: number;
    par_level: number;
  }) =>
    request<{ item: InventoryItem }>("/api/inventory/items", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateItem: (
    id: number,
    payload: Partial<{
      category_id: number;
      name: string;
      unit: string;
      quantity: number;
      par_level: number;
    }>
  ) =>
    request<{ item: InventoryItem }>(`/api/inventory/items/${id}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  adjustItem: (id: number, delta: number) =>
    request<{ item: InventoryItem }>(`/api/inventory/items/${id}/adjust`, {
      method: "POST",
      body: JSON.stringify({ delta }),
    }),
  bulkCount: (counts: Array<{ id: number; quantity: number }>) =>
    request<{ ok: boolean; updated: number }>("/api/inventory/bulk-count", {
      method: "POST",
      body: JSON.stringify({ counts }),
    }),
  deleteItem: (id: number) =>
    request<{ ok: boolean }>(`/api/inventory/items/${id}`, { method: "DELETE" }),

  // Settings
  getSettings: () => request<AppSettings>("/api/settings"),
  saveSettings: (payload: Partial<AppSettings>) =>
    request<{ ok: boolean }>("/api/settings", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
};
