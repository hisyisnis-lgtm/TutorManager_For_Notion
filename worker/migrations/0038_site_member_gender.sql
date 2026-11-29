-- Explicit, optional signup profile data. Existing members remain unset.
ALTER TABLE site_members ADD COLUMN gender TEXT
  CHECK (gender IS NULL OR gender IN ('male', 'female'));
