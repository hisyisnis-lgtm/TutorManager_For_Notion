import { boundedRequest, RequestTooLarge } from './httpSecurity.js';
import { authorizeSiteMember, siteJson } from './siteAuth.js';
import { jpegWithoutMetadata, rasterImageInfo } from './siteImageValidation.js';
import { LIVE_IDENTITY_SESSION } from './siteMemberIdentities.js';
import { eligibleWebsiteMember } from './studentAppAccess.js';
import { revalidateStudentGuestAccess } from './siteStudentGuestAuth.js';
import { avatarImageResponse, studentAvatarGrantSql, studentAvatarPhotoSql } from './studentAvatarStorage.js';

export const SITE_MEMBER_AVATAR_PATH = '/api/site/me/avatar';
export const SITE_STUDENT_AVATAR_PATH = '/api/site/student-app/avatar';
export const SITE_AVATAR_METHODS = ['GET', 'PUT', 'DELETE'];
const fail = (status, code, error) => siteJson({ code, error }, { status });
const expired = () => fail(401, 'session_expired', '세션이 만료되었습니다. 다시 로그인해주세요.');
const scopeChanged = () => fail(403, 'student_avatar_scope_changed', '학생앱 이용 상태나 계정 연결이 변경되었어요. 다시 확인해 주세요.');
const missing = () => fail(404, 'avatar_not_found', '등록한 프로필 사진이 없어요.');
const invalidImage = () => fail(400, 'avatar_invalid', '사진을 읽을 수 없어요. 다른 사진을 선택해 주세요.');

const linkedStudentSql = `SELECT lower(replace(target.student_id,'-','')) AS student_id,target.verified_at
  FROM site_student_links target WHERE target.member_id=?1
    AND EXISTS(${eligibleWebsiteMember("lower(replace(target.student_id,'-',''))", '?1')})`;
const guestMemberSql = `SELECT member.member_id,link.verified_at FROM (${eligibleWebsiteMember('?1')}) member
  JOIN site_student_links link ON link.member_id=member.member_id`;

// Pin the approved session and linkage in the write statement, after reading
// the image body. A legacy proof retains its original lifetime and revocation.
const liveGuestAvatar = `EXISTS(SELECT 1 FROM student_app_guest_sessions s
  WHERE s.student_id=?1 AND s.id=?2 AND s.csrf_hash=?3 AND s.revoked_at IS NULL AND s.expires_at>?4
    AND s.access_revision=?5 AND s.auth_source=?6 AND s.phone_hash=?7 AND s.reservation_hash=?8
    AND s.legacy_proof_hash IS ?9 AND s.expires_at=?10
    AND (s.auth_source='student-otp' AND s.legacy_proof_hash IS NULL OR s.auth_source='legacy-session'
      AND EXISTS(SELECT 1 FROM student_legacy_proofs p WHERE p.proof_hash=s.legacy_proof_hash AND p.identity_verified=1 AND p.revoked_at IS NULL
        AND p.legacy_expires_at>=s.expires_at AND p.legacy_expires_at>?4 AND p.student_id=s.student_id
        AND p.phone_hash=s.phone_hash AND p.reservation_hash=s.reservation_hash AND p.access_revision=s.access_revision)))
  AND ${studentAvatarGrantSql('?1', '?5')}
  AND (SELECT member_id FROM (${guestMemberSql})) IS ?11
  AND (SELECT verified_at FROM (${guestMemberSql})) IS ?12`;

async function imageBody(request) {
  if (!/^image\/jpeg$/i.test(request.headers.get('Content-Type') || '')) {
    return fail(415, 'avatar_type', 'JPEG 사진을 선택해 주세요.');
  }
  const bounded = await boundedRequest(request);
  const bytes = new Uint8Array(await bounded.arrayBuffer());
  if (rasterImageInfo(bytes, { maxDimension: 1024 })?.type !== 'image/jpeg') return invalidImage();
  return jpegWithoutMetadata(bytes) || invalidImage();
}

async function guestAvatar(request, env, context) {
  const db = env.GAME_DB;
  const linked = await db.prepare(guestMemberSql).bind(context.studentId).first();
  const args = () => [context.studentId, context.sessionId, context.sessionCsrfHash, Math.floor(Date.now() / 1000),
    context.revision, context.authSource, context.sessionPhoneHash, context.sessionReservationHash,
    context.legacyProofHash ?? null, context.sessionExpiresAt, linked?.member_id ?? null, linked?.verified_at ?? null];
  if (request.method === 'GET') {
    const row = await db.prepare(`SELECT ${studentAvatarPhotoSql('?1')} AS jpeg WHERE ${liveGuestAvatar}`).bind(...args()).first();
    if (!row) return scopeChanged();
    return row.jpeg ? avatarImageResponse(row.jpeg) : missing();
  }
  const jpeg = request.method === 'PUT' ? await imageBody(request) : null;
  if (jpeg instanceof Response) return jpeg;
  const denied = await revalidateStudentGuestAccess(env, context);
  if (denied) return denied;
  const snapshot = args();
  const statements = [db.prepare(`INSERT INTO student_app_avatars(student_id,jpeg)
    SELECT ?1,?13 WHERE ${liveGuestAvatar}
    ON CONFLICT(student_id) DO UPDATE SET jpeg=excluded.jpeg RETURNING student_id`).bind(...snapshot, jpeg)];
  // Mirror only the verified member snapshot, in the same transaction, so a
  // later unlink retains the member's own profile rather than losing its photo.
  if (linked) statements.push(jpeg
    ? db.prepare(`INSERT INTO site_member_avatars(member_id,jpeg) SELECT ?11,?13 WHERE ${liveGuestAvatar}
        ON CONFLICT(member_id) DO UPDATE SET jpeg=excluded.jpeg`).bind(...snapshot, jpeg)
    : db.prepare(`DELETE FROM site_member_avatars WHERE member_id=?11 AND ${liveGuestAvatar}`).bind(...snapshot));
  const result = await db.batch(statements);
  return result[0]?.results?.length ? siteJson({ ok: true }) : scopeChanged();
}

export async function handleSiteMemberAvatarRoutes(request, env, { studentContext } = {}) {
  if (new URL(request.url).pathname !== (studentContext ? SITE_STUDENT_AVATAR_PATH : SITE_MEMBER_AVATAR_PATH)) return null;
  const { method } = request;
  if (!SITE_AVATAR_METHODS.includes(method)) return siteJson({ error: '지원하지 않는 요청 방식입니다.' }, {
    status: 405, headers: { Allow: SITE_AVATAR_METHODS.join(', ') },
  });
  try {
    // This path never creates a member or authorizes member-account APIs.
    if (studentContext?.authKind === 'student-otp') return await guestAvatar(request, env, studentContext);
    const access = studentContext
      ? { member: { id: studentContext.memberId }, session: { id: studentContext.sessionId, csrf_hash: studentContext.sessionCsrfHash } }
      : await authorizeSiteMember(request, env, { requireCsrf: method !== 'GET' });
    if (access instanceof Response) return access;
    const db = env.GAME_DB;
    const linked = studentContext ? { student_id: studentContext.studentId, verified_at: studentContext.linkVerifiedAt }
      : await db.prepare(linkedStudentSql).bind(access.member.id).first();
    const guard = `${LIVE_IDENTITY_SESSION} AND ${linked
      ? `EXISTS(${eligibleWebsiteMember('?5', '?1')})
        AND EXISTS(SELECT 1 FROM site_student_links l WHERE l.member_id=?1 AND l.verified_at=?7)
        AND ${studentContext ? studentAvatarGrantSql('?5', '?6') : '?6 IS NULL'}`
      : `?5 IS NULL AND ?6 IS NULL AND ?7 IS NULL AND NOT EXISTS(${linkedStudentSql})`}`;
    const denied = studentContext || linked ? scopeChanged : expired;
    const args = () => [access.member.id, access.session.id, access.session.csrf_hash, Math.floor(Date.now() / 1000),
      linked?.student_id ?? null, studentContext?.revision ?? null, linked?.verified_at ?? null];
    const query = (sql, jpeg) => db.prepare(sql).bind(...args(), ...(jpeg === undefined ? [] : [jpeg])).first();
    if (method === 'GET') {
      const row = await query(`SELECT ${linked ? studentAvatarPhotoSql('?5') : '(SELECT jpeg FROM site_member_avatars WHERE member_id=?1)'} AS jpeg WHERE ${guard}`);
      if (!row) return denied();
      return row.jpeg ? avatarImageResponse(row.jpeg) : missing();
    }
    const jpeg = method === 'PUT' ? await imageBody(request) : null;
    if (jpeg instanceof Response) return jpeg;
    if (linked) {
      const snapshot = args();
      const result = await db.batch([
        db.prepare(`INSERT INTO student_app_avatars(student_id,jpeg) SELECT ?5,?8 WHERE ${guard}
          ON CONFLICT(student_id) DO UPDATE SET jpeg=excluded.jpeg RETURNING student_id`).bind(...snapshot, jpeg),
        jpeg ? db.prepare(`INSERT INTO site_member_avatars(member_id,jpeg) SELECT ?1,?8 WHERE ${guard}
          ON CONFLICT(member_id) DO UPDATE SET jpeg=excluded.jpeg`).bind(...snapshot, jpeg)
          : db.prepare(`DELETE FROM site_member_avatars WHERE member_id=?1 AND ${guard}`).bind(...snapshot),
      ]);
      return result[0]?.results?.length ? siteJson({ ok: true }) : denied();
    }
    if (method === 'DELETE') {
      const deleted = await query(`DELETE FROM site_member_avatars WHERE member_id=?1 AND ${guard} RETURNING member_id`);
      if (!deleted && !await query(`SELECT 1 AS live WHERE ${guard}`)) return denied();
      return siteJson({ ok: true });
    }
    const saved = await query(`INSERT INTO site_member_avatars(member_id,jpeg) SELECT ?1,?8 WHERE ${guard}
      ON CONFLICT(member_id) DO UPDATE SET jpeg=excluded.jpeg RETURNING member_id`, jpeg);
    return saved ? siteJson({ ok: true }) : denied();
  } catch (error) {
    if (error instanceof RequestTooLarge) return fail(413, 'avatar_too_large', '프로필 사진의 용량이 너무 커요.');
    return fail(503, 'avatar_unavailable', '프로필 사진을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.');
  }
}
