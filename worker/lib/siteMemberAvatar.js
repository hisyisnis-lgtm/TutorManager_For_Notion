import { boundedRequest, RequestTooLarge } from './httpSecurity.js';
import { authorizeSiteMember, siteJson } from './siteAuth.js';
import { jpegWithoutMetadata, rasterImageInfo } from './siteImageValidation.js';
import { LIVE_IDENTITY_SESSION } from './siteMemberIdentities.js';
import { eligibleWebsiteMember } from './studentAppAccess.js';

export const SITE_MEMBER_AVATAR_PATH = '/api/site/me/avatar';
export const SITE_STUDENT_AVATAR_PATH = '/api/site/student-app/avatar';
export const SITE_AVATAR_METHODS = ['GET', 'PUT', 'DELETE'];
const fail = (status, code, error) => siteJson({ code, error }, { status });
const expired = () => fail(401, 'session_expired', '세션이 만료되었습니다. 다시 로그인해주세요.');
const scopeChanged = () => fail(403, 'student_avatar_scope_changed', '학생앱 이용 상태나 계정 연결이 변경되었어요. 다시 확인해 주세요.');
const invalidImage = () => fail(400, 'avatar_invalid', '사진을 읽을 수 없어요. 다른 사진을 선택해 주세요.');

// Avatar mutations must see the same verified link and entitlement in the
// database statement itself, including after waiting for an upload body.
const liveStudentAvatar = `${LIVE_IDENTITY_SESSION}
  AND EXISTS(${eligibleWebsiteMember('?5', '?1')})
  AND EXISTS(SELECT 1 FROM site_student_links l WHERE l.member_id=?1 AND l.verified_at=?7)
  AND EXISTS(SELECT 1 FROM student_app_access a WHERE a.student_id=?5 AND a.allowed=1 AND a.revision=?6)
  AND NOT EXISTS(SELECT 1 FROM student_app_homework_sync n WHERE n.student_id=?5
    AND (n.state IS NOT 'synced' OR n.verified_allowed IS NOT 1 OR n.result_revision IS NOT ?6))`;

export async function handleSiteMemberAvatarRoutes(request, env, { studentContext } = {}) {
  if (new URL(request.url).pathname !== (studentContext ? SITE_STUDENT_AVATAR_PATH : SITE_MEMBER_AVATAR_PATH)) return null;
  const { method } = request;
  if (!SITE_AVATAR_METHODS.includes(method)) return siteJson({ error: '지원하지 않는 요청 방식입니다.' }, {
    status: 405, headers: { Allow: SITE_AVATAR_METHODS.join(', ') },
  });

  // The student-app router already authorized the cookie/CSRF and verified the link.
  const access = studentContext
    ? { member: { id: studentContext.memberId }, session: { id: studentContext.sessionId, csrf_hash: studentContext.sessionCsrfHash } }
    : await authorizeSiteMember(request, env, { requireCsrf: method !== 'GET' });
  if (access instanceof Response) return access;
  const db = env.GAME_DB;
  const guard = studentContext ? liveStudentAvatar : LIVE_IDENTITY_SESSION;
  const denied = studentContext ? scopeChanged : expired;
  const query = (sql, jpeg) => {
    const args = [access.member.id, access.session.id, access.session.csrf_hash, Math.floor(Date.now() / 1000)];
    if (studentContext) args.push(studentContext.studentId, studentContext.revision, studentContext.linkVerifiedAt);
    if (jpeg) args.push(jpeg);
    return db.prepare(sql).bind(...args).first();
  };
  try {
    if (method === 'GET') {
      const row = await query(`SELECT (SELECT jpeg FROM site_member_avatars WHERE member_id=?1) AS jpeg WHERE ${guard}`);
      if (!row) return denied();
      if (!row.jpeg) return fail(404, 'avatar_not_found', '등록한 프로필 사진이 없어요.');
      return new Response(new Uint8Array(row.jpeg), { headers: {
        'Content-Type': 'image/jpeg', 'Content-Disposition': 'inline', 'Cache-Control': 'private, no-store',
        'Cross-Origin-Resource-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      } });
    }

    if (method === 'DELETE') {
      const deleted = await query(`DELETE FROM site_member_avatars WHERE member_id=?1 AND ${guard} RETURNING member_id`);
      if (!deleted && !await query(`SELECT 1 AS live WHERE ${guard}`)) return denied();
      return siteJson({ ok: true });
    }

    if (!/^image\/jpeg$/i.test(request.headers.get('Content-Type') || '')) {
      return fail(415, 'avatar_type', 'JPEG 사진을 선택해 주세요.');
    }
    const bounded = await boundedRequest(request);
    const bytes = new Uint8Array(await bounded.arrayBuffer());
    if (rasterImageInfo(bytes, { maxDimension: 1024 })?.type !== 'image/jpeg') return invalidImage();
    const jpeg = jpegWithoutMetadata(bytes);
    if (!jpeg) return invalidImage();
    // Recheck this session in the same statement, after the upload has finished.
    const photoParameter = studentContext ? '?8' : '?5';
    const saved = await query(`INSERT INTO site_member_avatars(member_id,jpeg)
      SELECT ?1,${photoParameter} WHERE ${guard}
      ON CONFLICT(member_id) DO UPDATE SET jpeg=excluded.jpeg
      RETURNING member_id`, jpeg);
    return saved ? siteJson({ ok: true }) : denied();
  } catch (error) {
    if (error instanceof RequestTooLarge) return fail(413, 'avatar_too_large', '프로필 사진의 용량이 너무 커요.');
    return fail(503, 'avatar_unavailable', '프로필 사진을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.');
  }
}
