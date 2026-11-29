-- Import existing student credentials without creating website identities.
CREATE TABLE student_legacy_proofs (
  proof_hash TEXT PRIMARY KEY,
  student_id TEXT NOT NULL,
  phone_hash TEXT NOT NULL,
  reservation_hash TEXT NOT NULL,
  access_revision INTEGER NOT NULL CHECK(access_revision>=1),
  legacy_expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  created_at TEXT NOT NULL
);
ALTER TABLE student_app_guest_sessions ADD COLUMN auth_source TEXT NOT NULL DEFAULT 'student-otp'
  CHECK(auth_source IN ('student-otp','legacy-session'));
ALTER TABLE student_app_guest_sessions ADD COLUMN legacy_proof_hash TEXT REFERENCES student_legacy_proofs(proof_hash)
  CHECK((auth_source='legacy-session' AND legacy_proof_hash IS NOT NULL)
    OR (auth_source='student-otp' AND legacy_proof_hash IS NULL));
CREATE TABLE student_session_transfers (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES student_app_guest_sessions(id),
  browser_id TEXT NOT NULL,
  csrf_hash TEXT NOT NULL,
  pkce_challenge TEXT NOT NULL,
  return_path TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  proof_hash TEXT REFERENCES student_legacy_proofs(proof_hash),
  ticket_hash TEXT UNIQUE,
  authorized_expires_at INTEGER,
  consumed_at INTEGER,
  revoked_at INTEGER,
  created_at TEXT NOT NULL,
  CHECK((proof_hash IS NULL AND ticket_hash IS NULL AND authorized_expires_at IS NULL)
    OR (proof_hash IS NOT NULL AND ticket_hash IS NOT NULL AND authorized_expires_at IS NOT NULL))
);
CREATE INDEX idx_student_transfer_browser ON student_session_transfers(browser_id);
CREATE INDEX idx_student_transfer_expiry ON student_session_transfers(expires_at);
