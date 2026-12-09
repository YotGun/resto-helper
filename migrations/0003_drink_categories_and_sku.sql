-- Reintroduce drink categories (with color accents) and SKU numbers on drink_catalog

CREATE TABLE IF NOT EXISTS drink_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  color TEXT NOT NULL DEFAULT '#f59e0b',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

ALTER TABLE drink_catalog ADD COLUMN category_id INTEGER REFERENCES drink_categories(id) ON DELETE SET NULL;
ALTER TABLE drink_catalog ADD COLUMN sku TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_drink_catalog_cat ON drink_catalog(category_id, sort_order);
