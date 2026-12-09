import { DEFAULT_PATTERN, hashPattern } from "./auth";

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

export const DEFAULT_SHEET_CONFIG: SheetConfig = {
  bannerText: "Check daily duties everyday",
  noticeLine1: "No text messages or personal calls allowed during work",
  noticeLine2: "Call the store if you are going to be late 780 249 8889",
};

export const DEFAULT_ROLES: RoleDefinition[] = [
  { code: "S", label: "Server" },
  { code: "TS", label: "Training Server" },
  { code: "Bar", label: "Bartender" },
  { code: "H+B", label: "Host + Busser" },
  { code: "B", label: "Busser" },
];

export const DEFAULT_TIME_PRESETS: TimePresets = {
  morning: [
    "11:00-4:00",
    "11:00-5:00",
    "11:15-4:00",
    "11:15-5:00",
    "11:30-4:00",
    "11:30-5:00",
    "12:00-4:00",
    "12:00-5:00",
    "12:30-5:00",
  ],
  evening: [
    "4:00-C",
    "5:00-C",
    "6:00-C",
    "4:00-9:30",
    "4:00-10:30",
    "5:00-8:00",
    "5:00-8:30",
    "5:00-10:30",
    "5:30-8:30",
    "6:00-9:00",
    "6:00-9:30",
  ],
};

const INITIAL_EMPLOYEES = [
  "Aivia",
  "An",
  "Ben",
  "Brian",
  "Daisy",
  "Dayou",
  "Denis",
  "Ethan",
  "Kaitlyn",
  "Kelly",
  "Leon",
  "Mei",
  "Sophia",
  "Subina",
  "Tanner",
  "Trina",
  "Yuta",
];

const INITIAL_CATEGORIES = [
  "Beer",
  "Sake & Soju",
  "Wine",
  "Spirits",
  "Mixers & Non-Alc",
  "Supplies",
];

export async function ensureSeeded(db: D1Database): Promise<void> {
  const marker = await db
    .prepare("SELECT value FROM app_settings WHERE key = 'seeded_v1'")
    .first<{ value: string }>();

  if (marker?.value === "1") return;

  const patternHash = await hashPattern(DEFAULT_PATTERN);

  const settingsEntries: Array<[string, string]> = [
    ["pattern_hash", patternHash],
    ["session_version", "1"],
    ["sheet_config", JSON.stringify(DEFAULT_SHEET_CONFIG)],
    ["roles", JSON.stringify(DEFAULT_ROLES)],
    ["time_presets", JSON.stringify(DEFAULT_TIME_PRESETS)],
    ["seeded_v1", "1"],
  ];

  const batch: D1PreparedStatement[] = [];

  for (const [key, value] of settingsEntries) {
    batch.push(
      db
        .prepare("INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)")
        .bind(key, value)
    );
  }

  INITIAL_EMPLOYEES.forEach((name, idx) => {
    batch.push(
      db
        .prepare("INSERT OR IGNORE INTO employees (name, active, sort_order) VALUES (?, 1, ?)")
        .bind(name, idx)
    );
  });

  INITIAL_CATEGORIES.forEach((name, idx) => {
    batch.push(
      db
        .prepare("INSERT OR IGNORE INTO inventory_categories (name, sort_order) VALUES (?, ?)")
        .bind(name, idx)
    );
  });

  await db.batch(batch);
}

export async function getSetting(db: D1Database, key: string): Promise<string | null> {
  const row = await db
    .prepare("SELECT value FROM app_settings WHERE key = ?")
    .bind(key)
    .first<{ value: string }>();
  return row?.value ?? null;
}

export async function setSetting(db: D1Database, key: string, value: string): Promise<void> {
  await db
    .prepare(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
    )
    .bind(key, value)
    .run();
}
