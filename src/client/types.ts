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

export interface DrinkCategory {
  id: number;
  name: string;
  color: string;
  sort_order: number;
}

export interface DrinkCatalogItem {
  id: number;
  category_id: number | null;
  category_name: string;
  category_color: string;
  category_sort_order: number;
  name: string;
  sku: string;
  low_stock_threshold: number;
  image_data: string;
  sort_order: number;
}

export interface StockSession {
  id: number;
  count_date: string; // YYYY-MM-DD
  count_time?: string; // HH:MM
  note: string;
  created_at: string;
  counted_items?: number;
  low_count?: number;
}

export interface StockCountItem {
  drink_id: number;
  category_id: number | null;
  category_name: string;
  category_color: string;
  category_sort_order: number;
  name: string;
  sku: string;
  low_stock_threshold: number;
  image_data: string;
  sort_order: number;
  quantity: number;
  updated_at: string;
}
