ALTER TABLE site_pg_webhook_inbox ADD COLUMN retry_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE site_pg_webhook_inbox ADD COLUMN retry_after INTEGER NOT NULL DEFAULT 0;
ALTER TABLE site_pg_webhook_inbox ADD COLUMN last_error_code TEXT;
ALTER TABLE site_pg_webhook_inbox ADD COLUMN dead_lettered_at INTEGER;
ALTER TABLE site_shop_webhook_inbox ADD COLUMN dead_lettered_at INTEGER;
ALTER TABLE site_shop_webhook_inbox ADD COLUMN signal_status TEXT;
ALTER TABLE site_shop_webhook_inbox ADD COLUMN signal_cancel_id TEXT;

-- The existing state constraint also applies when the previous Worker is active.
CREATE INDEX IF NOT EXISTS idx_site_pg_webhook_runnable ON site_pg_webhook_inbox(updated_at,id,retry_after)
  WHERE state='pending' AND dead_lettered_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_site_shop_webhook_runnable ON site_shop_webhook_inbox(updated_at,id,retry_after)
  WHERE state='pending' AND dead_lettered_at IS NULL;
