-- Public calendar data only; never alter account, lesson, or payment records.
CREATE TABLE IF NOT EXISTS calendar_holiday_cache (
  year INTEGER PRIMARY KEY CHECK (year BETWEEN 2000 AND 9999),
  holidays_json TEXT,
  checked_at INTEGER,
  retry_at INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0
);
