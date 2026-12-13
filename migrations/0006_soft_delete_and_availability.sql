-- Drinks are archived instead of deleted, so past stock counts keep their rows.
ALTER TABLE drink_catalog ADD COLUMN active INTEGER NOT NULL DEFAULT 1;

-- Weekly recurring unavailability (e.g. "never Mondays", "no mornings on Tuesday").
-- section: 'all' = whole day, or 'morning' / 'evening'.
CREATE TABLE IF NOT EXISTS availability_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL,
  day_index INTEGER NOT NULL CHECK(day_index BETWEEN 0 AND 6),
  section TEXT NOT NULL CHECK(section IN ('all', 'morning', 'evening')),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(employee_id, day_index, section),
  FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_availability_employee ON availability_rules(employee_id);

-- Tables from the first version of stock tracking, unused since 0002.
DROP TABLE IF EXISTS inventory_logs;
DROP TABLE IF EXISTS inventory_items;
DROP TABLE IF EXISTS inventory_categories;
