-- Aggregate counts start when this migration is installed; no visitor identifiers are stored.
ALTER TABLE site_content ADD COLUMN view_count INTEGER NOT NULL DEFAULT 0 CHECK(view_count BETWEEN 0 AND 9007199254740991);
ALTER TABLE site_content ADD COLUMN outbound_click_count INTEGER NOT NULL DEFAULT 0 CHECK(outbound_click_count BETWEEN 0 AND 9007199254740991);
