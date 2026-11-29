-- Stateful teacher-only bearer sessions. Existing stateless teacher tokens must
-- sign in again. Website, student and game sessions are unaffected.
CREATE TABLE IF NOT EXISTS teacher_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  credential_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS teacher_sessions_expiry ON teacher_sessions(expires_at);
