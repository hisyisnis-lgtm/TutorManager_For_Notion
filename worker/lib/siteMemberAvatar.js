import { boundedRequest, RequestTooLarge } from './httpSecurity.js';
import { authorizeSiteMember, siteJson } from './siteAuth.js';
import { jpegWithoutMetadata, rasterImageInfo } from './siteImageValidation.js';
import { assertLiveIdentitySession, LIVE_IDENTITY_SESSION, SiteIdentityError } from './siteMemberIdentities.js';

export const SITE_MEMBER_AVATAR_PATH = '/api/site/me/avatar';
const METHODS = ['GET', 'PUT', 'DELETE'];
const fail = (status, code, error) => siteJson({ code, error }, { status });
const expired = () => fail(401, 'session_expired', '세션이 만료되었습니다. 다시 로그인해주세요.');
const invalidImage = () => fail(400, 'avatar_invalid', '사진을 읽을 수 없어요. 다른 사진을 선택해 주세요.');

export async function handleSiteMemberAvatarRoutes(request, env) {
  if (new URL(request.url).pathname !== SITE_MEMBER_AVATAR_PATH) return null;
  const { method } = request;
  if (!METHODS.includes(method)) return siteJson({ error: '지원하지 않는 요청 방식입니다.' }, {
    status: 405, headers: { Allow: METHODS.join(', ') },
  });

  const access = await authorizeSiteMember(request, env, { requireCsrf: method !== 'GET' });
  if (access instanceof Response) return access;
  const db = env.GAME_DB;
  const liveSession = () => [access.member.id, access.session.id, access.session.csrf_hash, Math.floor(Date.now() / 1000)];
  try {
    if (method === 'GET') {
      const row = await db.prepare(`SELECT (SELECT jpeg FROM site_member_avatars WHERE member_id=?1) AS jpeg
        WHERE ${LIVE_IDENTITY_SESSION}`).bind(...liveSession()).first();
      if (!row) return expired();
      if (!row.jpeg) return fail(404, 'avatar_not_found', '등록한 프로필 사진이 없어요.');
      return new Response(new Uint8Array(row.jpeg), { headers: {
        'Content-Type': 'image/jpeg', 'Content-Disposition': 'inline', 'Cache-Control': 'private, no-store',
        'Cross-Origin-Resource-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      } });
    }

    if (method === 'DELETE') {
      const deleted = await db.prepare(`DELETE FROM site_member_avatars WHERE member_id=?1 AND ${LIVE_IDENTITY_SESSION}
        RETURNING member_id`).bind(...liveSession()).first();
      if (!deleted) await assertLiveIdentitySession(db, access);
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
    const saved = await db.prepare(`INSERT INTO site_member_avatars(member_id,jpeg)
      SELECT ?1,?5 WHERE ${LIVE_IDENTITY_SESSION}
      ON CONFLICT(member_id) DO UPDATE SET jpeg=excluded.jpeg
      RETURNING member_id`).bind(...liveSession(), jpeg).first();
    return saved ? siteJson({ ok: true }) : expired();
  } catch (error) {
    if (error instanceof RequestTooLarge) return fail(413, 'avatar_too_large', '프로필 사진의 용량이 너무 커요.');
    if (error instanceof SiteIdentityError) return fail(error.status, error.code, error.message);
    return fail(503, 'avatar_unavailable', '프로필 사진을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.');
  }
}
