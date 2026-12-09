-- Drink Catalog (master list with optional image & low-stock threshold, no stock quantities)
CREATE TABLE IF NOT EXISTS drink_catalog (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  low_stock_threshold INTEGER NOT NULL DEFAULT 0,
  image_data TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Dated stock count sessions (each day starts fresh at 0)
CREATE TABLE IF NOT EXISTS stock_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  count_date TEXT NOT NULL UNIQUE, -- YYYY-MM-DD
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_stock_sessions_date ON stock_sessions(count_date DESC);

-- Counts recorded inside a specific stock session
CREATE TABLE IF NOT EXISTS stock_counts (
  session_id INTEGER NOT NULL,
  drink_id INTEGER NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (session_id, drink_id),
  FOREIGN KEY (session_id) REFERENCES stock_sessions(id) ON DELETE CASCADE,
  FOREIGN KEY (drink_id) REFERENCES drink_catalog(id) ON DELETE CASCADE
);
