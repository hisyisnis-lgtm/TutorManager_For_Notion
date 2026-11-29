import { siteJson } from './siteAuth.js';
import { normalizeStudentAppId } from './studentAppAccess.js';
import { avatarImageResponse, studentAvatarGrantSql, studentAvatarPhotoSql } from './studentAvatarStorage.js';
import { NotionPageIdSchema } from './schemas.js';
import { verifySiteNotionPage, SITE_LEDGER_DATABASES } from './siteNotionSync.js';

const PREFIX = '/api/site/admin/student-app/avatar/';
const fail = (status, code, error) => siteJson({ code, error }, { status });
const missing = () => fail(404, 'avatar_not_found', '등록한 프로필 사진이 없어요.');

/** Teacher-only read of the same account photo used by the website/student app. */
export async function handleTeacherStudentAvatarRoutes(request, env, { authorizeTeacher } = {}) {
  const { pathname } = new URL(request.url);
  if (!pathname.startsWith(PREFIX)) return null;
  if (typeof authorizeTeacher !== 'function') return fail(503, 'avatar_unavailable', '프로필 사진을 확인하지 못했어요.');
  const denial = await authorizeTeacher(request, env, {});
  if (denial) return denial;
  if (request.method !== 'GET') return siteJson({ error: '지원하지 않는 요청입니다.' }, { status: 405, headers: { Allow: 'GET' } });
  const id = pathname.slice(PREFIX.length);
  if (!NotionPageIdSchema.safeParse(id).success) return missing();
  try {
    const page = await verifySiteNotionPage(env, id, SITE_LEDGER_DATABASES.student);
    const studentId = normalizeStudentAppId(id);
    if (normalizeStudentAppId(page.id) !== studentId) throw new Error('invalid_student');
    // Recheck the teacher credential after the upstream await. Photo, link,
    // member eligibility and current grant are read in one D1 statement.
    const expired = await authorizeTeacher(request, env, {});
    if (expired) return expired;
    const row = await env.GAME_DB.prepare(`SELECT ${studentAvatarPhotoSql('?1')} AS jpeg
      WHERE ${studentAvatarGrantSql('?1')}`)
      .bind(studentId).first();
    if (!row?.jpeg) return missing();
    return avatarImageResponse(row.jpeg);
  } catch {
    return fail(503, 'avatar_unavailable', '프로필 사진을 확인하지 못했어요. 잠시 후 다시 시도해 주세요.');
  }
}
