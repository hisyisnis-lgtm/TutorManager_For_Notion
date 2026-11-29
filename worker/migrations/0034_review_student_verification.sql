ALTER TABLE reviews ADD COLUMN student_verified INTEGER NOT NULL DEFAULT 0 CHECK (student_verified IN (0, 1));

CREATE TRIGGER review_student_verification_audit
AFTER UPDATE OF student_verified ON reviews
WHEN NEW.version > OLD.version AND NEW.student_verified != OLD.student_verified
  AND NEW.last_action IN ('verify_student', 'unverify_student')
BEGIN
  INSERT INTO review_moderation_log (review_id, version, content_version, action, reason, actor, created_at)
  VALUES (NEW.id, NEW.version, COALESCE(OLD.published_version, OLD.pending_version),
    NEW.last_action, NEW.last_reason, NEW.last_actor, NEW.updated_at);
END;
