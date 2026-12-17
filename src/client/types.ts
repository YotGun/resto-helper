/** "full" unlocks everything; "staff" only Booked Off and Stock */
export type SessionRole = "full" | "staff";

export interface AuthStatus {
  authenticated: boolean;
  role?: SessionRole;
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

export type RoleGroup = "server" | "busser" | "other";

export interface RoleDefinition {
  code: string;
  label: string;
  /** Which Week Summary column (and coverage rule) this role counts toward */
  group?: RoleGroup;
}

/** Minimum staff per role group per section; 0 = no warning */
export interface CoverageRules {
  morning: { server: number; busser: number };
  evening: { server: number; busser: number };
}

export interface AvailabilityRule {
  id: number;
  employee_id: number;
  employee_name: string;
  day_index: number; // 0=Mon .. 6=Sun
  section: "all" | ShiftSection;
  note: string;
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
  coverage: CoverageRules;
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
  sort_order: number;
  quantity: number;
  /** 1 once the drink has been touched in this count (so 0 can mean "counted as empty") */
  counted: number;
  updated_at: string;
}
