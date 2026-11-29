-- Apply as one D1 migration transaction. Extend only the two child tables.
-- Signup OTPs may belong to an anonymous email signup or a pending social
-- signup. Application SQL rechecks that exact session and pending status.
-- Existing signin/link proofs, quotas, identities and member/session parents stay intact.

CREATE TABLE site_phone_challenges_signup_next (
  id TEXT PRIMARY KEY,
  phone_e164 TEXT NOT NULL,
  phone_hash TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK(purpose IN ('signin','link','signup')),
  member_id TEXT REFERENCES site_members(id),
  session_id TEXT NOT NULL REFERENCES site_sessions(id),
  csrf_hash TEXT NOT NULL,
  proof_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
  delivery_state TEXT NOT NULL DEFAULT 'pending' CHECK(delivery_state IN ('pending','accepted','failed','unknown','superseded')),
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  consumption_id TEXT UNIQUE,
  created_at TEXT NOT NULL,
  CHECK((purpose='signin' AND member_id IS NULL) OR (purpose='link' AND member_id IS NOT NULL) OR purpose='signup')
);
INSERT INTO site_phone_challenges_signup_next SELECT * FROM site_phone_challenges;
DROP TABLE site_phone_challenges;
ALTER TABLE site_phone_challenges_signup_next RENAME TO site_phone_challenges;
CREATE INDEX idx_site_phone_challenge_expiry ON site_phone_challenges(expires_at);
CREATE TABLE site_phone_proofs_signup_next (
  token_hash TEXT PRIMARY KEY,
  phone_e164 TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK(purpose IN ('signin','link','signup')),
  member_id TEXT REFERENCES site_members(id),
  session_id TEXT NOT NULL REFERENCES site_sessions(id),
  csrf_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  consumption_id TEXT UNIQUE,
  created_at TEXT NOT NULL,
  CHECK((purpose='signin' AND member_id IS NULL) OR (purpose='link' AND member_id IS NOT NULL) OR purpose='signup')
);
INSERT INTO site_phone_proofs_signup_next SELECT * FROM site_phone_proofs;
DROP TABLE site_phone_proofs;
ALTER TABLE site_phone_proofs_signup_next RENAME TO site_phone_proofs;
CREATE INDEX idx_site_phone_proof_expiry ON site_phone_proofs(expires_at);
