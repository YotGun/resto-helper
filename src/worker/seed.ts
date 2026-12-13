import { DEFAULT_PATTERN_HASH } from "./auth";

export type RoleGroup = "server" | "busser" | "other";

export interface RoleDefinition {
  code: string;
  label: string;
  /** Which Week Summary column (and coverage rule) this role counts toward */
  group?: RoleGroup;
}

/** Minimum staff per group per section; 0 turns the warning off */
export interface CoverageRules {
  morning: { server: number; busser: number };
  evening: { server: number; busser: number };
}

export const DEFAULT_COVERAGE: CoverageRules = {
  morning: { server: 0, busser: 0 },
  evening: { server: 0, busser: 0 },
};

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
  { code: "S", label: "Server", group: "server" },
  { code: "TS", label: "Training Server", group: "server" },
  { code: "Bar", label: "Bartender", group: "other" },
  { code: "H+B", label: "Host + Busser", group: "other" },
  { code: "B", label: "Busser", group: "busser" },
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

const INITIAL_DRINK_CATALOG: Array<{
  category: string;
  color: string;
  drinks: Array<{ name: string; sku: string }>;
}> = [
  {
    category: "SPIRITS",
    color: "#dc2626",
    drinks: [
      { name: "Absolute Vodka", sku: "110056" },
      { name: "Bombay Sapphire London Dry Gin", sku: "883273" },
      { name: "Bourbon Whisky", sku: "734590" },
      { name: "Captain Morgan White Rum", sku: "745027" },
      { name: "Grey Goose Vodka", sku: "858999" },
      { name: "Hennessy VSOP", sku: "43703" },
      { name: "Sato Shochu Tenno Kokuin", sku: "103216" },
      { name: "Tequila", sku: "771315" },
    ],
  },
  {
    category: "WINES",
    color: "#d97706",
    drinks: [
      { name: "Bouchard Aine Pinot Noir", sku: "852043" },
      { name: "Yamanashi De Grace", sku: "824457" },
      { name: "Diabolica", sku: "862636" },
      { name: "Kris Pinot Grigio", sku: "716302" },
    ],
  },
  {
    category: "WHISKYS",
    color: "#16a34a",
    drinks: [
      { name: "Junemyo", sku: "818159" },
      { name: "Mars Shinshu Iwai Tradition", sku: "814180" },
      { name: "Nikka Coffee Grain", sku: "764425" },
      { name: "Nikka Miyagikyo", sku: "785116" },
      { name: "Nikka Yoichi", sku: "785115" },
      { name: "Suntory Hibiki", sku: "774524" },
      { name: "Suntory Toki", sku: "780196" },
    ],
  },
  {
    category: "BEERS",
    color: "#0284c7",
    drinks: [
      { name: "Asahi Draft - Keg", sku: "" },
      { name: "Asahi Can 500mL", sku: "" },
      { name: "Asahi Super Dry 0%", sku: "" },
      { name: "Sapporo Draft - Keg", sku: "" },
      { name: "Sapporo Can 500mL", sku: "" },
      { name: "Sapporo Super Dry 0%", sku: "" },
      { name: "Hitachino Nest White Ale", sku: "740188" },
      { name: "Yuzu Lager", sku: "831210" },
    ],
  },
  {
    category: "LIQUEURS",
    color: "#2563eb",
    drinks: [
      { name: "Angostura Bitters (Orange)", sku: "901233" },
      { name: "Baileys Original Irish Cream", sku: "5959" },
      { name: "Kahlua Coffee Flavour Liqueur", sku: "817021" },
      { name: "Malibu Coconut Rum", sku: "477836" },
      { name: "McGuinness Blue Curacao", sku: "631200" },
      { name: "Sourpuss", sku: "518670" },
      { name: "St. Germain Elderflower", sku: "879777" },
      { name: "Triple Sec", sku: "5215" },
      { name: "Peach Schnapps Liqueur", sku: "" },
    ],
  },
  {
    category: "SAKES",
    color: "#9333ea",
    drinks: [
      { name: "Aizuhomare Premium Dry (Hot Sake)", sku: "785079" },
      { name: "Dassai 45 Premium Junmai Daiginjo", sku: "124453" },
      { name: "Gakki Masamune Junjo", sku: "891505" },
      { name: "Kawatsuru Sanuki Cloudy", sku: "861360" },
      { name: "Kitakata Terroir Junmai Daiginjo", sku: "" },
      { name: "Lucky Cat", sku: "866335" },
      { name: "Super Dry 14+", sku: "" },
    ],
  },
  {
    category: "DESSERT SAKES",
    color: "#db2777",
    drinks: [
      { name: "Homare Lychee Nigori", sku: "873766" },
      { name: "Homare Peach Nigori", sku: "104306" },
      { name: "Homare Strawberry Nigori", sku: "873574" },
      { name: "Homare Yuzu", sku: "871319" },
      { name: "Takasago Plum Ume", sku: "865864" },
    ],
  },
];

// Once seeding is confirmed, this isolate skips the check on later requests
let seededInThisIsolate = false;

export async function ensureSeeded(db: D1Database): Promise<void> {
  if (seededInThisIsolate) return;
  const markers = await db
    .prepare("SELECT key, value FROM app_settings WHERE key IN ('seeded_v1', 'seeded_drinks_v2')")
    .all<{ key: string; value: string }>();

  const markerMap = new Map((markers.results ?? []).map((r) => [r.key, r.value]));

  if (markerMap.get("seeded_v1") !== "1") {
    const settingsEntries: Array<[string, string]> = [
      ["pattern_hash", DEFAULT_PATTERN_HASH],
      ["session_version", "1"],
      ["sheet_config", JSON.stringify(DEFAULT_SHEET_CONFIG)],
      ["roles", JSON.stringify(DEFAULT_ROLES)],
      ["time_presets", JSON.stringify(DEFAULT_TIME_PRESETS)],
      ["seeded_v1", "1"],
    ];

    const batch: D1PreparedStatement[] = [];
    for (const [key, value] of settingsEntries) {
      batch.push(
        db.prepare("INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)").bind(key, value)
      );
    }
    INITIAL_EMPLOYEES.forEach((name, idx) => {
      batch.push(
        db
          .prepare("INSERT OR IGNORE INTO employees (name, active, sort_order) VALUES (?, 1, ?)")
          .bind(name, idx)
      );
    });
    await db.batch(batch);
  }

  if (markerMap.get("seeded_drinks_v2") !== "1") {
    // 1. Seed drink_categories
    const catBatch = INITIAL_DRINK_CATALOG.map((group, idx) =>
      db
        .prepare("INSERT OR IGNORE INTO drink_categories (name, color, sort_order) VALUES (?, ?, ?)")
        .bind(group.category, group.color, idx)
    );
    await db.batch(catBatch);

    const catRows = await db
      .prepare("SELECT id, name FROM drink_categories")
      .all<{ id: number; name: string }>();
    const catIdByName = new Map(
      (catRows.results ?? []).map((r) => [r.name.toUpperCase(), r.id])
    );

    // 2. Seed all 48 drinks with their category & SKU
    const drinkBatch: D1PreparedStatement[] = [];
    for (const group of INITIAL_DRINK_CATALOG) {
      const catId = catIdByName.get(group.category.toUpperCase()) ?? null;
      group.drinks.forEach((drink, idx) => {
        drinkBatch.push(
          db
            .prepare(
              `INSERT INTO drink_catalog (name, category_id, sku, low_stock_threshold, sort_order)
               VALUES (?, ?, ?, 0, ?)
               ON CONFLICT(name) DO UPDATE SET
                 category_id = COALESCE(drink_catalog.category_id, excluded.category_id),
                 sku = CASE WHEN drink_catalog.sku = '' THEN excluded.sku ELSE drink_catalog.sku END`
            )
            .bind(drink.name, catId, drink.sku, idx)
        );
      });
    }
    drinkBatch.push(
      db
        .prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('seeded_drinks_v2', '1')")
    );
    await db.batch(drinkBatch);
  }

  seededInThisIsolate = true;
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
