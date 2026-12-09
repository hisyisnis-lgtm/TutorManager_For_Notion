-- Existing rows record the matched student data but do not attest to signed identity.
ALTER TABLE student_legacy_proofs ADD COLUMN identity_verified INTEGER NOT NULL DEFAULT 0
  CHECK(identity_verified IN (0,1));
