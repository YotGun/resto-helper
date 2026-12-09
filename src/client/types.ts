export interface AuthStatus {
  authenticated: boolean;
  turnstileSiteKey: string;
  turnstileRequired: boolean;
}

export interface Employee {
  id: number;
  name: string;
  active: number;
  sort_order: number;
}

export interface TimeOffEntry {
  id: number;
  employee_id: number;
  employee_name: string;
  date: string; // YYYY-MM-DD
  note: string;
}

export type ShiftSection = "morning" | "evening";

export interface Shift {
  id: number;
  week_start: string;
  day_index: number; // 0=Mon .. 6=Sun
  section: ShiftSection;
  slot_order: number;
  employee_id: number | null;
  employee_name: string | null;
  custom_label: string;
  role_code: string;
  time_str: string;
}

export interface RoleDefinition {
  code: string;
  label: string;
}

export interface SheetConfig {
  bannerText: string;
  noticeLine1: string;
  noticeLine2: string;
}

export interface TimePresets {
  morning: string[];
  evening: string[];
}

export interface AppSettings {
  sheetConfig: SheetConfig;
  roles: RoleDefinition[];
  timePresets: TimePresets;
}

export interface InventoryCategory {
  id: number;
  name: string;
  sort_order: number;
}

export interface InventoryItem {
  id: number;
  category_id: number;
  name: string;
  unit: string;
  quantity: number;
  par_level: number;
  sort_order: number;
  updated_at: string;
}

export interface InventoryLog {
  id: number;
  item_id: number;
  item_name: string;
  previous_qty: number;
  new_qty: number;
  created_at: string;
}
