import { z } from 'zod';
import { hashSitePassword, siteJson } from './siteAuth.js';
import { siteAdminAuditStatement } from './siteAdminContent.js';

const PATH = '/api/site/review-checkout';
const RETURN_PATH = '/api/site/payments/nicepay/review-return';
const ADMIN_PATH = '/api/site/admin/review-account';
const REVIEW_EMAIL = 'nicepay-review@tiantianchinese.com';
const REVIEW_NAME = 'NICEPAY 심사';
const LIVE_SERVER_CLIENT = /^R2_[a-fA-F0-9]{32}$/;
const slug = z.string().min(1).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const memberId = z.string().uuid();
const provisionSchema = z.object({}).strict();
const fail = (status, error, code) => siteJson({ error, code }, { status });
const preparing = () => fail(503, '심사 결제창을 준비하고 있어요. 잠시 후 다시 확인해주세요.', 'review_checkout_preparing');

function configured(env) {
  return env.SITE_NICEPAY_REVIEW_ENABLED === 'true'
    && memberId.safeParse(env.SITE_NICEPAY_REVIEW_MEMBER_ID).success
    && slug.safeParse(env.SITE_NICEPAY_REVIEW_PRODUCT_SLUG).success
    && env.SITE_NICEPAY_MODE === 'live'
    && typeof env.SITE_NICEPAY_CLIENT_ID === 'string' && LIVE_SERVER_CLIENT.test(env.SITE_NICEPAY_CLIENT_ID);
}

async function readInput(request, schema = provisionSchema) {
  if ((request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase() !== 'application/json') {
    return fail(415, '입력 형식을 확인해주세요.', 'review_input_invalid');
  }
  if (Number(request.headers.get('Content-Length') || 0) > 1024) return fail(413, '입력 내용이 너무 큽니다.', 'review_input_too_large');
  const reader = request.body?.getReader();
  if (!reader) return fail(400, '상품을 다시 선택해주세요.', 'review_input_invalid');
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 1024) {
        await reader.cancel();
        return fail(413, '입력 내용이 너무 큽니다.', 'review_input_too_large');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let data;
  try { data = JSON.parse(new TextDecoder().decode(bytes)); }
  catch { return fail(400, '상품을 다시 선택해주세요.', 'review_input_invalid'); }
  const input = schema.safeParse(data);
  return input.success ? input.data : fail(400, '상품을 다시 선택해주세요.', 'review_input_invalid');
}

async function reviewAccountState(env) {
  const row = await env.GAME_DB.prepare(`SELECT id,email,status,provider,name,nickname,phone,terms_accepted_at,privacy_accepted_at,marketing_accepted
    FROM site_members WHERE id=?1`)
    .bind(env.SITE_NICEPAY_REVIEW_MEMBER_ID).first();
  const identity = await env.GAME_DB.prepare("SELECT member_id,provider_subject FROM site_member_identities WHERE provider='email' AND lower(trim(provider_subject))=?1")
    .bind(REVIEW_EMAIL).first();
  const occupied = await env.GAME_DB.prepare('SELECT id FROM site_members WHERE lower(trim(email))=?1 LIMIT 1').bind(REVIEW_EMAIL).first();
  const extraIdentity = row && await env.GAME_DB.prepare("SELECT 1 linked FROM site_member_identities WHERE member_id=?1 AND provider!='email' LIMIT 1")
    .bind(row.id).first();
  const student = row && await env.GAME_DB.prepare(`SELECT 1 linked FROM site_student_links WHERE member_id=?1
    UNION ALL SELECT 1 linked FROM site_student_enrollments WHERE member_id=?1
    UNION ALL SELECT 1 linked FROM site_student_identity_claims WHERE member_id=?1 LIMIT 1`).bind(row.id).first();
  const order = row && await env.GAME_DB.prepare('SELECT 1 linked FROM site_shop_orders WHERE member_id=?1 LIMIT 1').bind(row.id).first();
  return { memberId: env.SITE_NICEPAY_REVIEW_MEMBER_ID, email: REVIEW_EMAIL,
    exists: !!(row || identity || occupied), status: row?.status ?? null,
    ready: row?.email === REVIEW_EMAIL && row.provider === 'email' && row.status === 'active' && row.name === REVIEW_NAME
      && row.nickname === '' && row.phone === '' && row.terms_accepted_at === null && row.privacy_accepted_at === null
      && row.marketing_accepted === 0 && identity?.member_id === row.id && identity.provider_subject === REVIEW_EMAIL
      && !extraIdentity && !student && !order,
    reviewOnly: true };
}

async function provisionReviewAccount(request, env, authorizeTeacher) {
  const input = await readInput(request, provisionSchema);
  if (input instanceof Response) return input;
  if (typeof env.SITE_PASSWORD_SECRET !== 'string' || env.SITE_PASSWORD_SECRET.length < 32) return preparing();
  const previous = await reviewAccountState(env);
  const conflict = () => fail(409, '심사 계정 또는 로그인 ID가 이미 있어요. 기존 계정은 변경하지 않았습니다.', 'review_account_exists');
  if (previous.exists) return conflict();
  const random = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const password = `R9_${random}`;
  const credential = await hashSitePassword(password, env.SITE_PASSWORD_SECRET);
  const denied = await authorizeTeacher(request, env, {});
  if (denied) return denied;
  const at = new Date().toISOString(), id = env.SITE_NICEPAY_REVIEW_MEMBER_ID;
  const results = await env.GAME_DB.batch([
    env.GAME_DB.prepare(`INSERT INTO site_members(id,status,email,name,nickname,phone,member_code,customer_key,provider,
      password_hash,password_salt,password_iterations,terms_accepted_at,privacy_accepted_at,marketing_accepted,created_at,updated_at)
      SELECT ?1,'active',?2,?3,'','',?4,?5,'email',?6,?7,?8,NULL,NULL,0,?9,?9
      WHERE NOT EXISTS(SELECT 1 FROM site_members WHERE id=?1 OR lower(trim(email))=?2)
        AND NOT EXISTS(SELECT 1 FROM site_member_identities WHERE provider='email' AND lower(trim(provider_subject))=?2)`)
      .bind(id, REVIEW_EMAIL, REVIEW_NAME, `review-${crypto.randomUUID()}`, `review-${crypto.randomUUID()}`,
        credential.hash, credential.salt, credential.iterations, at),
    env.GAME_DB.prepare(`INSERT INTO site_member_identities(provider,provider_subject,member_id,email,created_at)
      SELECT 'email',?2,?1,?2,?5 FROM site_members WHERE id=?1 AND email=?2 AND password_hash=?3 AND password_salt=?4 AND changes()=1`)
      .bind(id, REVIEW_EMAIL, credential.hash, credential.salt, at),
    siteAdminAuditStatement(env.GAME_DB, 'review.account.create', `review-account:${id}`, 'success', { conditional: true, at }),
  ]);
  if (results[0]?.meta?.changes !== 1 || results[1]?.meta?.changes !== 1) return conflict();
  return siteJson({ memberId: id, email: REVIEW_EMAIL, password, created: true, reviewOnly: true }, { status: 201 });
}

export async function handleSiteNicepayReviewRoutes(request, env, ctx, { authorizeTeacher } = {}) {
  const url = new URL(request.url);
  if (url.pathname !== PATH && url.pathname !== RETURN_PATH && url.pathname !== ADMIN_PATH) return null;
  try {
    if (url.pathname === ADMIN_PATH) {
      if (!['GET', 'POST'].includes(request.method)) return fail(405, '지원하지 않는 요청 방식입니다.', 'method_not_allowed');
      if (typeof authorizeTeacher !== 'function') return fail(403, '관리자 권한이 필요합니다.', 'admin_required');
      const denied = await authorizeTeacher(request, env, {});
      if (denied) return denied;
      if (!configured(env) || !env.GAME_DB) return preparing();
      if (url.search) return fail(400, '입력 내용을 확인해주세요.', 'review_input_invalid');
      return request.method === 'GET' ? siteJson(await reviewAccountState(env))
        : await provisionReviewAccount(request, env, authorizeTeacher);
    }
    return fail(410, '상품 상세에서 구매를 진행해주세요.', 'normal_checkout_required');
  } catch { return preparing(); }
}
