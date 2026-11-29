import { eligibleWebsiteMember } from './studentAppAccess.js';

// An explicit NULL in the student store wins over the historical member photo.
export const studentAvatarPhotoSql = student => `CASE
  WHEN EXISTS(SELECT 1 FROM student_app_avatars photo WHERE photo.student_id=${student})
    THEN (SELECT jpeg FROM student_app_avatars photo WHERE photo.student_id=${student})
  ELSE (SELECT photo.jpeg FROM site_member_avatars photo
    JOIN (${eligibleWebsiteMember(student)}) member ON member.member_id=photo.member_id) END`;

export const studentAvatarGrantSql = (student, revision) => `EXISTS(SELECT 1 FROM student_app_access a
  WHERE a.student_id=${student} AND a.allowed=1 AND typeof(a.revision)='integer' AND a.revision>=1
    ${revision ? `AND a.revision=${revision}` : ''}
    AND NOT EXISTS(SELECT 1 FROM student_app_homework_sync n WHERE n.student_id=a.student_id
      AND (n.state IS NOT 'synced' OR n.verified_allowed IS NOT 1 OR n.result_revision IS NOT a.revision)))`;

export function avatarImageResponse(jpeg) {
  const bytes = new Uint8Array(jpeg);
  if (!bytes.length || bytes.length > 128 * 1024) throw new Error('invalid_avatar');
  return new Response(bytes, { headers: {
    'Content-Type': 'image/jpeg', 'Content-Disposition': 'inline', 'Cache-Control': 'private, no-store',
    'Cross-Origin-Resource-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
  } });
}
