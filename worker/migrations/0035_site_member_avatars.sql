-- One private photo per website member. Withdrawal deletes it atomically.
CREATE TABLE site_member_avatars (
  member_id TEXT PRIMARY KEY NOT NULL REFERENCES site_members(id) ON DELETE CASCADE,
  jpeg BLOB NOT NULL CHECK(length(jpeg) BETWEEN 1 AND 131072)
) STRICT;

CREATE TRIGGER site_member_avatar_withdrawal
AFTER UPDATE OF status ON site_members
WHEN NEW.status='withdrawn'
BEGIN
  DELETE FROM site_member_avatars WHERE member_id=NEW.id;
END;
