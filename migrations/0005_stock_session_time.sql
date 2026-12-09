-- Store optional time (HH:MM) for stock count sessions
ALTER TABLE stock_sessions ADD COLUMN count_time TEXT NOT NULL DEFAULT '';
