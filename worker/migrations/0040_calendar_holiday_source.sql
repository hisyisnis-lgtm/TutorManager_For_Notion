-- Existing rows were fetched by KASI. Keep their provenance until a successful
-- holidays-kr refresh replaces the complete year; never relabel on read.
ALTER TABLE calendar_holiday_cache ADD COLUMN source TEXT NOT NULL DEFAULT 'kasi';
