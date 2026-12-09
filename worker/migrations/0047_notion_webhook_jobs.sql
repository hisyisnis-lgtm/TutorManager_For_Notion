CREATE TABLE notion_webhook_jobs (
  event_id TEXT NOT NULL,
  job TEXT NOT NULL CHECK (job IN ('class-title', 'student-titles', 'session-shortage-check', 'conflict-check')),
  page_id TEXT,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'dispatching', 'running', 'done')),
  due_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  generation INTEGER NOT NULL DEFAULT 0,
  run_id TEXT,
  alert_count INTEGER CHECK (alert_count BETWEEN 0 AND 100000),
  alert_state TEXT NOT NULL DEFAULT 'pending' CHECK (alert_state IN ('pending', 'sending', 'delivered', 'unknown')),
  PRIMARY KEY (event_id, job)
);

CREATE INDEX idx_notion_webhook_jobs_due ON notion_webhook_jobs(due_at, event_id, job)
  WHERE state <> 'done';

CREATE INDEX idx_notion_webhook_jobs_attention ON notion_webhook_jobs(event_id, job)
  WHERE alert_state = 'unknown' OR (state <> 'done' AND attempts >= 8);
