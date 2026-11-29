-- Keep the index row before writing the object to R2, even if the review write fails.
-- Positive expires_at values are staging deadlines, -1 means referenced, and 0 means detached.
CREATE TABLE review_photos (
  id TEXT PRIMARY KEY,
  review_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_review_photos_expiry ON review_photos(expires_at, id);
CREATE INDEX idx_review_photos_review ON review_photos(review_id);

CREATE TRIGGER review_photos_on_insert
AFTER INSERT ON reviews
WHEN NEW.latest_content IS NOT NULL OR NEW.published_content IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'review_photo_unavailable')
  WHERE EXISTS (
    SELECT value FROM json_each(CASE WHEN json_valid(NEW.latest_content) THEN NEW.latest_content END, '$.photoIds') WHERE type='text'
    UNION
    SELECT value FROM json_each(CASE WHEN json_valid(NEW.published_content) THEN NEW.published_content END, '$.photoIds') WHERE type='text'
    EXCEPT
    SELECT id FROM review_photos WHERE review_id=NEW.id AND expires_at>unixepoch()
  );
  UPDATE review_photos SET expires_at=-1
  WHERE review_id=NEW.id AND id IN (
    SELECT value FROM json_each(CASE WHEN json_valid(NEW.latest_content) THEN NEW.latest_content END, '$.photoIds') WHERE type='text'
    UNION ALL
    SELECT value FROM json_each(CASE WHEN json_valid(NEW.published_content) THEN NEW.published_content END, '$.photoIds') WHERE type='text'
  );
END;

CREATE TRIGGER review_photos_on_update
AFTER UPDATE OF latest_content, published_content ON reviews
WHEN NEW.latest_content IS NOT OLD.latest_content OR NEW.published_content IS NOT OLD.published_content
BEGIN
  -- Expired and detached rows can no longer become referenced while cleanup is in progress.
  SELECT RAISE(ABORT, 'review_photo_unavailable')
  WHERE EXISTS (
    SELECT value FROM json_each(CASE WHEN json_valid(NEW.latest_content) THEN NEW.latest_content END, '$.photoIds') WHERE type='text'
    UNION
    SELECT value FROM json_each(CASE WHEN json_valid(NEW.published_content) THEN NEW.published_content END, '$.photoIds') WHERE type='text'
    EXCEPT
    SELECT id FROM review_photos WHERE review_id=NEW.id AND (expires_at=-1 OR expires_at>unixepoch())
  );
  UPDATE review_photos SET expires_at=-1
  WHERE review_id=NEW.id AND expires_at!=-1 AND id IN (
    SELECT value FROM json_each(CASE WHEN json_valid(NEW.latest_content) THEN NEW.latest_content END, '$.photoIds') WHERE type='text'
    UNION ALL
    SELECT value FROM json_each(CASE WHEN json_valid(NEW.published_content) THEN NEW.published_content END, '$.photoIds') WHERE type='text'
  );
  UPDATE review_photos SET expires_at=0
  WHERE review_id=NEW.id AND expires_at=-1 AND id NOT IN (
    SELECT value FROM json_each(CASE WHEN json_valid(NEW.latest_content) THEN NEW.latest_content END, '$.photoIds') WHERE type='text'
    UNION ALL
    SELECT value FROM json_each(CASE WHEN json_valid(NEW.published_content) THEN NEW.published_content END, '$.photoIds') WHERE type='text'
  );
END;

CREATE TRIGGER review_photos_on_delete
AFTER DELETE ON reviews
BEGIN
  UPDATE review_photos SET expires_at=0 WHERE review_id=OLD.id AND expires_at=-1;
END;
