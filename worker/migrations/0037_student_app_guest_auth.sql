-- Student phone verification is independent from website membership/identities.
-- Additive only: existing members, verified links, grants and auth tables remain.
CREATE TABLE student_app_guest_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  csrf_hash TEXT NOT NULL,
  browser_id TEXT NOT NULL,
  student_id TEXT,
  phone_e164 TEXT,
  phone_hash TEXT,
  reservation_hash TEXT,
  access_revision INTEGER,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  created_at TEXT NOT NULL,
  CHECK ((student_id IS NULL AND phone_e164 IS NULL AND phone_hash IS NULL AND reservation_hash IS NULL AND access_revision IS NULL)
    OR (student_id IS NOT NULL AND phone_e164 IS NOT NULL AND phone_hash IS NOT NULL AND reservation_hash IS NOT NULL AND access_revision IS NOT NULL AND access_revision>=1))
);
CREATE INDEX idx_student_guest_session_expiry ON student_app_guest_sessions(expires_at);
CREATE INDEX idx_student_guest_browser ON student_app_guest_sessions(browser_id);
CREATE TABLE student_app_guest_challenges (
  id TEXT PRIMARY KEY,
  phone_e164 TEXT NOT NULL,
  phone_hash TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK(purpose='student-otp'),
  member_id TEXT CHECK(member_id IS NULL),
  session_id TEXT NOT NULL REFERENCES student_app_guest_sessions(id),
  csrf_hash TEXT NOT NULL,
  proof_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
  delivery_state TEXT NOT NULL DEFAULT 'pending' CHECK(delivery_state IN ('pending','accepted','failed','unknown','superseded')),
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  consumption_id TEXT UNIQUE,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_student_guest_challenge_expiry ON student_app_guest_challenges(expires_at);
