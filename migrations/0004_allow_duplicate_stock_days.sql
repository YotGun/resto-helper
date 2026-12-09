-- Allow multiple stock count sessions on the same date (remove UNIQUE on count_date)
-- and store fractional counts cleanly (e.g. 0.5 increments).

PRAGMA foreign_keys = OFF;

CREATE TABLE stock_sessions_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  count_date TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO stock_sessions_new (id, count_date, note, created_at)
SELECT id, count_date, note, created_at FROM stock_sessions;

DROP TABLE stock_sessions;
ALTER TABLE stock_sessions_new RENAME TO stock_sessions;

CREATE INDEX IF NOT EXISTS idx_stock_sessions_date ON stock_sessions(count_date DESC, id DESC);

PRAGMA foreign_keys = ON;
