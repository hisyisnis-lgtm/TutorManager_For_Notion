-- Student-owned photos also support students without website membership.
-- A NULL photo is an explicit deletion; do not resurrect an older member photo.
CREATE TABLE student_app_avatars (
  student_id TEXT PRIMARY KEY NOT NULL
    CHECK(length(student_id)=32 AND student_id NOT GLOB '*[^0-9a-f]*'),
  jpeg BLOB CHECK(jpeg IS NULL OR length(jpeg) BETWEEN 1 AND 131072)
) STRICT;

-- Withdrawing a uniquely linked website account removes its shared profile photo.
CREATE TRIGGER student_app_avatar_member_withdrawal
AFTER UPDATE OF status ON site_members
WHEN NEW.status='withdrawn'
BEGIN
  UPDATE student_app_avatars SET jpeg=NULL WHERE student_id IN (
    SELECT lower(replace(l.student_id,'-','')) FROM site_student_links l
    WHERE l.member_id=NEW.id AND l.verified_by='teacher' AND julianday(l.verified_at) IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM site_student_links other WHERE other.member_id!=l.member_id
        AND lower(replace(other.student_id,'-',''))=lower(replace(l.student_id,'-','')))
      AND NOT EXISTS(SELECT 1 FROM site_student_identity_claims c WHERE
        (c.student_id=lower(replace(l.student_id,'-','')) AND c.member_id!=l.member_id)
        OR (c.member_id=l.member_id AND c.student_id!=lower(replace(l.student_id,'-',''))))
  );
END;
