import { z } from 'zod';
import { base64url } from './auth.js';
import { checkSiteOrigin, siteOrigin, siteJson, siteAuthHash, siteAuthCheckHash, enforceSiteAuthRate } from './siteAuth.js';
import { normalizeSitePhone, issueSitePhoneChallenge } from './sitePhoneAuth.js';
import { SITE_LEDGER_DATABASES, siteNotionOnce } from './siteNotionSync.js';
import { normalizeStudentAppId, StudentAppAccessError } from './studentAppAccess.js';
import { readStudentAppProvision } from './studentAppProvision.js';
import { StudentTokenSchema } from './schemas.js';
import { legacyGuestEvidenceAllowed, revokeStudentLegacyProof, revokeStudentTransferBrowser, withStudentTransferSuppression } from './studentSessionTransfer.js';

const BASE = '/api/site/student-app';
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const now = () => Math.floor(Date.now() / 1000);
const opaque = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
const fail = (status, code, error) => siteJson({ error, code }, { status });
const expired = () => fail(401, 'student_session_required', '휴대폰 인증 후 학생앱을 이용해주세요.');
const denied = () => fail(403, 'student_app_not_provided', '학생앱 이용 연결을 확인하지 못했어요. 선생님에게 문의해주세요.');
const unavailable = () => fail(503, 'student_app_unavailable', '학생앱 연결을 확인하지 못했습니다. 잠시 후 다시 시도해주세요.');
const digest = (env, domain, value) => {
  if (!env.GAME_DB || typeof env.SITE_SESSION_SECRET !== 'string' || env.SITE_SESSION_SECRET.length < 32) throw new Error('Student auth is unavailable');
  return siteAuthHash(env.SITE_SESSION_SECRET, domain, value);
};
const matches = (env, domain, value, hash) => siteAuthCheckHash(env.SITE_SESSION_SECRET, domain, value, hash);
const LIVE = `EXISTS(SELECT 1 FROM student_app_guest_sessions s WHERE s.id=?2 AND s.csrf_hash=?3 AND s.revoked_at IS NULL AND s.expires_at>?4)`;
const GRANT = `EXISTS(SELECT 1 FROM student_app_access a WHERE a.student_id=?1 AND a.allowed=1 AND a.revision=?2)
  AND NOT EXISTS(SELECT 1 FROM student_app_homework_sync n WHERE n.student_id=?1
    AND (n.state IS NOT 'synced' OR n.verified_allowed IS NOT 1 OR n.result_revision IS NOT ?2))`;

function names(env) {
  const local = env.SITE_ENVIRONMENT === 'development' && new URL(siteOrigin(env)).protocol === 'http:';
  return { session: local ? 'hanul_student_dev' : '__Host-hanul_student', mode: local ? 'hanul_student_mode_dev' : '__Host-hanul_student_mode', secure: !local };
}
function readCookie(request, name) {
  const values = (request.headers.get('Cookie') || '').split(';').map(value => value.trim()).filter(value => value.startsWith(`${name}=`));
  return values.length === 1 ? values[0].slice(name.length + 1) : values.length ? 'invalid' : null;
}
function cookie(env, name, value, maxAge) {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax${names(env).secure ? '; Secure' : ''}; Max-Age=${maxAge}`;
}
export function studentAppAuthSelection(request, env, { selecting = false } = {}) {
  const explicit = request.headers.get('X-Student-App-Auth'), saved = readCookie(request, names(env).mode);
  if (explicit && !['member', 'student-otp'].includes(explicit) || saved && !['member', 'student-otp'].includes(saved)) {
    return fail(400, 'auth_choice_required', '학생앱 접속 방법을 다시 선택해주세요.');
  }
  if (!selecting && explicit && saved && explicit !== saved) return fail(403, 'student_app_auth_changed', '학생앱 접속 방법이 변경되었습니다. 다시 확인해주세요.');
  return explicit || saved || 'member';
}
export function withStudentAppAuthMode(response, env, authKind) {
  const headers = new Headers(response.headers);
  headers.append('Set-Cookie', cookie(env, names(env).mode, authKind, 180 * 86400));
  return new Response(response.body, { status: response.status, headers });
}
async function csrfValue(env, token) { return digest(env, 'student-guest-csrf', token); }
async function readSession(request, env, requireCsrf = false) {
  const token = readCookie(request, names(env).session);
  if (!TOKEN.test(token || '')) return expired();
  const row = await env.GAME_DB.prepare('SELECT * FROM student_app_guest_sessions WHERE token_hash=?1 AND revoked_at IS NULL AND expires_at>?2')
    .bind(await digest(env, 'student-guest-session', token), now()).first();
  if (!row) return expired();
  if (requireCsrf) {
    const supplied = request.headers.get('X-CSRF-Token');
    if (!TOKEN.test(supplied || '') || !await matches(env, 'student-guest-csrf-store', supplied, row.csrf_hash)) {
      return fail(403, 'csrf_denied', '요청을 확인할 수 없습니다. 화면을 새로고침해주세요.');
    }
  }
  return { session: row, token };
}
async function sessionValue(env, facts = {}) {
  const token = opaque(), csrf = await csrfValue(env, token), authenticated = !!facts.studentId;
  const current = now(), expires = Math.min(current + (authenticated ? 180 * 86400 : 3600), facts.expiresAt ?? Infinity);
  if (!Number.isSafeInteger(expires) || expires <= current) throw new Error('Student session has expired');
  const seconds = expires - current;
  const id = crypto.randomUUID();
  return { id, browserId: facts.browserId || id, token, csrf, tokenHash: await digest(env, 'student-guest-session', token),
    csrfHash: await digest(env, 'student-guest-csrf-store', csrf), expires,
    created: new Date().toISOString(), cookie: cookie(env, names(env).session, token, seconds), ...facts };
}
function insertSession(db, session) {
  return db.prepare(`INSERT INTO student_app_guest_sessions(id,token_hash,csrf_hash,student_id,phone_e164,phone_hash,reservation_hash,access_revision,expires_at,created_at,browser_id)
    VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)`).bind(session.id, session.tokenHash, session.csrfHash, session.studentId || null,
    session.phone || null, session.phoneHash || null, session.reservationHash || null, session.revision || null, session.expires, session.created, session.browserId);
}
async function parseBody(request, schema) {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type') || '')) return fail(400, 'invalid_input', '입력값을 확인해주세요.');
  if (!request.body) return fail(400, 'invalid_input', '입력값을 확인해주세요.');
  const reader = request.body.getReader(), decoder = new TextDecoder(); let text = '', size = 0;
  try {
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.byteLength;
      if (size > 8192) { await reader.cancel(); return fail(413, 'invalid_input', '입력 내용이 너무 큽니다.'); }
      text += decoder.decode(part.value, { stream: true });
    }
    text += decoder.decode();
  } finally { reader.releaseLock(); }
  let raw;
  try { raw = JSON.parse(text); } catch { return fail(400, 'invalid_input', '입력값을 확인해주세요.'); }
  const result = schema.safeParse(raw);
  return result.success ? result.data : fail(400, 'invalid_input', '입력값을 확인해주세요.');
}
async function verifiedStudentPage(env, page, phone) {
  if (page.object !== 'page' || page.archived || page.in_trash
    || normalizeStudentAppId(page.parent?.database_id) !== normalizeStudentAppId(SITE_LEDGER_DATABASES.student)
    || normalizeSitePhone(page.properties?.['전화번호']?.phone_number) !== phone) return null;
  const studentId = normalizeStudentAppId(page.id);
  const token = (page.properties?.['예약 코드']?.rich_text || []).map(part => part.plain_text ?? part.text?.content ?? '').join('');
  if (!StudentTokenSchema.safeParse(token).success) return null;
  const provision = await readStudentAppProvision(env, studentId, { page });
  if (!provision.access.allowed || !provision.sync.ready || !provision.sync.homeworkEnabled) return null;
  return { studentId, token, revision: provision.access.revision };
}
async function phoneStudent(env, phone) {
  let cursor; const seen = new Set(), matches = [];
  for (let pages = 0; pages < 20; pages++) {
    const result = await siteNotionOnce(env, 'POST', `/databases/${SITE_LEDGER_DATABASES.student}/query`, { page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) });
    if (!Array.isArray(result?.results) || typeof result.has_more !== 'boolean') return null;
    for (const page of result.results) {
      const id = normalizeStudentAppId(page.id);
      if (seen.has(id)) return null;
      seen.add(id);
      if (normalizeSitePhone(page.properties?.['전화번호']?.phone_number) === phone) matches.push(page);
    }
    if (matches.length > 1) return null;
    if (!result.has_more) return matches.length === 1 ? verifiedStudentPage(env, matches[0], phone) : null;
    if (typeof result.next_cursor !== 'string' || !result.next_cursor || result.next_cursor === cursor) return null;
    cursor = result.next_cursor;
  }
  return null;
}
async function currentGuestIdentity(env, context) {
  const row = await env.GAME_DB.prepare(`SELECT * FROM student_app_guest_sessions WHERE id=?1 AND csrf_hash=?2
    AND revoked_at IS NULL AND expires_at>?3`).bind(context.sessionId, context.sessionCsrfHash, now()).first();
  if (!row?.student_id || row.student_id !== context.studentId || row.access_revision !== context.revision) return expired();
  const stale = async response => { if (row.auth_source === 'legacy-session') await revokeStudentLegacyProof(env, row.legacy_proof_hash); return response; };
  if (!await legacyGuestEvidenceAllowed(env, row)) return expired();
  const page = await siteNotionOnce(env, 'GET', `/pages/${row.student_id}`);
  if (normalizeSitePhone(page?.properties?.['전화번호']?.phone_number) !== row.phone_e164) return stale(expired());
  const student = await verifiedStudentPage(env, page, row.phone_e164);
  if (!student || student.studentId !== context.studentId) return stale(denied());
  if (student.revision !== context.revision || !await matches(env, 'student-guest-reservation', student.token, row.reservation_hash)
    || !await matches(env, 'phone-number', row.phone_e164, row.phone_hash)) return stale(expired());
  const evidence = row.auth_source === 'legacy-session' ? `AND auth_source='legacy-session' AND legacy_proof_hash=?5
    AND EXISTS(SELECT 1 FROM student_legacy_proofs p WHERE p.proof_hash=?5 AND p.identity_verified=1 AND p.revoked_at IS NULL AND p.legacy_expires_at>=student_app_guest_sessions.expires_at
      AND p.legacy_expires_at>?4 AND p.student_id=student_app_guest_sessions.student_id AND p.phone_hash=student_app_guest_sessions.phone_hash
      AND p.reservation_hash=student_app_guest_sessions.reservation_hash AND p.access_revision=student_app_guest_sessions.access_revision)` : '';
  const live = await env.GAME_DB.prepare(`SELECT 1 ok FROM student_app_guest_sessions WHERE id=?3 AND revoked_at IS NULL AND expires_at>?4 AND ${GRANT} ${evidence}`)
    .bind(context.studentId, context.revision, context.sessionId, now(), ...(row.auth_source === 'legacy-session' ? [row.legacy_proof_hash] : [])).first();
  return live ? student : stale(denied());
}
// A context belongs to one authorized HTTP request. Parallel business reads in
// that request may share an in-flight check, never a completed permission result.
const pendingGuestChecks = new WeakMap();
export async function revalidateStudentGuestAccess(env, context) {
  const identityKey = JSON.stringify([context.sessionId, context.studentId, context.revision,
    context.sessionCsrfHash, context.authSource, context.sessionPhoneHash,
    context.sessionReservationHash, context.legacyProofHash, context.sessionExpiresAt]);
  let pending = pendingGuestChecks.get(context);
  if (!pending || pending.env !== env || pending.identityKey !== identityKey) {
    pending = { env, identityKey, promise: currentGuestIdentity(env, context).then(async identity => {
      if (!(identity instanceof Response)) return null;
      // Read one bounded error body once, then give every caller an independent
      // response. Response.clone() tees the body and makes cancel() await an
      // abandoned original branch when the outer access gate rejects a result.
      return { body: await identity.text(), status: identity.status, statusText: identity.statusText, headers: new Headers(identity.headers) };
    }) };
    pendingGuestChecks.set(context, pending);
  }
  try {
    const identity = await pending.promise;
    return identity ? new Response(identity.body, { status: identity.status, statusText: identity.statusText, headers: identity.headers }) : null;
  } finally {
    if (pendingGuestChecks.get(context) === pending) pendingGuestChecks.delete(context);
  }
}
export async function authorizeStudentGuest(request, env, { requireCsrf = false } = {}) {
  const access = await readSession(request, env, requireCsrf);
  if (access instanceof Response) return access;
  const row = access.session;
  if (!row.student_id) return expired();
  const context = { authKind: 'student-otp', authSource: row.auth_source || 'student-otp', studentId: row.student_id, revision: row.access_revision,
    sessionId: row.id, sessionCsrfHash: row.csrf_hash, studentScope: `student-otp:${row.id}:${row.student_id}:${row.access_revision}`,
    // Server-only snapshots for the avatar's final, atomic write guard.
    sessionPhoneHash: row.phone_hash, sessionReservationHash: row.reservation_hash,
    legacyProofHash: row.legacy_proof_hash ?? null, sessionExpiresAt: row.expires_at };
  const student = await currentGuestIdentity(env, context);
  if (student instanceof Response) return student;
  return { ...context, token: student.token };
}
export async function studentGuestSessionResponse(request, env) {
  let access = await readSession(request, env);
  let sessionCookie;
  let context = !(access instanceof Response) && access.session.student_id ? await authorizeStudentGuest(request, env) : null;
  if (context instanceof Response && ![401, 403].includes(context.status)) return context;
  if (context instanceof Response) access = context;
  if (access instanceof Response) {
    const limited = await enforceSiteAuthRate(env, [[`guest-session:${request.headers.get('CF-Connecting-IP') || 'unknown'}`, 120, 3600]]);
    if (limited) return limited;
    await revokeStudentGuestBrowser(request, env, { revokeProofs: false });
    const session = await sessionValue(env);
    await insertSession(env.GAME_DB, session).run();
    access = { session: { id: session.id }, token: session.token }; sessionCookie = session.cookie; context = null;
  }
  const response = siteJson({ authKind: 'student-otp', authenticated: !!context, studentScope: context?.studentScope || null,
    csrfToken: await csrfValue(env, access.token) }, { headers: sessionCookie ? { 'Set-Cookie': sessionCookie } : {} });
  return response;
}
export async function revokeStudentGuestBrowser(request, env, options) {
  const token = readCookie(request, names(env).session);
  if (!TOKEN.test(token || '')) return;
  const row = await env.GAME_DB.prepare('SELECT browser_id FROM student_app_guest_sessions WHERE token_hash=?1')
    .bind(await digest(env, 'student-guest-session', token)).first();
  if (row) {
    // Close the browser lineage first, before an await can authorize/redeem it.
    await env.GAME_DB.prepare('UPDATE student_app_guest_sessions SET revoked_at=?1 WHERE browser_id=?2 AND revoked_at IS NULL').bind(now(), row.browser_id).run();
    await revokeStudentTransferBrowser(env, row.browser_id, options);
  }
}
async function verifyOtp(request, env, access) {
  const data = await parseBody(request, z.object({ challengeId: z.string().uuid(), code: z.string().regex(/^\d{6}$/) }).strict());
  if (data instanceof Response) return data;
  const limited = await enforceSiteAuthRate(env, [[`student-phone-verify:${request.headers.get('CF-Connecting-IP') || 'unknown'}`, 60, 300]]);
  if (limited) return limited;
  const base = [null, access.session.id, access.session.csrf_hash, now()];
  const challenge = await env.GAME_DB.prepare(`UPDATE student_app_guest_challenges SET attempts=attempts+1 WHERE id=?5
    AND session_id=?2 AND csrf_hash=?3 AND consumed_at IS NULL AND expires_at>?4 AND attempts<5 AND delivery_state='accepted' AND ${LIVE} RETURNING *`)
    .bind(...base, data.challengeId).first();
  if (!challenge || !await matches(env, `student-app-phone-code:${challenge.id}`, data.code, challenge.proof_hash)) {
    return fail(400, 'phone_verification_failed', '인증번호가 틀렸거나 만료되었습니다. 다시 요청해주세요.');
  }
  const operation = crypto.randomUUID(); base[3] = now();
  const claimed = await env.GAME_DB.prepare(`UPDATE student_app_guest_challenges SET consumed_at=?4,consumption_id=?6
    WHERE id=?5 AND session_id=?2 AND csrf_hash=?3 AND consumed_at IS NULL AND expires_at>?4 AND attempts<=5 AND delivery_state='accepted' AND ${LIVE} RETURNING id`)
    .bind(...base, challenge.id, operation).first();
  if (!claimed) return expired();
  const student = await phoneStudent(env, challenge.phone_e164);
  if (!student) return denied();
  const session = await sessionValue(env, { studentId: student.studentId, browserId: access.session.browser_id, phone: challenge.phone_e164, phoneHash: challenge.phone_hash,
    reservationHash: await digest(env, 'student-guest-reservation', student.token), revision: student.revision });
  await env.GAME_DB.batch([
    env.GAME_DB.prepare(`INSERT INTO student_app_guest_sessions(id,token_hash,csrf_hash,student_id,phone_e164,phone_hash,reservation_hash,access_revision,expires_at,created_at,browser_id)
      SELECT ?5,?6,?7,?1,?8,?9,?10,?2,?11,?12,?15 WHERE ${GRANT}
      AND EXISTS(SELECT 1 FROM student_app_guest_sessions s WHERE s.id=?3 AND s.revoked_at IS NULL AND s.expires_at>?4)
      AND EXISTS(SELECT 1 FROM student_app_guest_challenges c WHERE c.id=?13 AND c.consumption_id=?14)`)
      .bind(student.studentId, student.revision, access.session.id, now(), session.id, session.tokenHash, session.csrfHash,
        session.phone, session.phoneHash, session.reservationHash, session.expires, session.created, challenge.id, operation, session.browserId),
    env.GAME_DB.prepare(`UPDATE student_app_guest_sessions SET revoked_at=?1 WHERE browser_id=?2 AND id!=?3
      AND EXISTS(SELECT 1 FROM student_app_guest_sessions WHERE id=?3)`).bind(now(), session.browserId, session.id),
  ]);
  const context = { authKind: 'student-otp', studentId: student.studentId, revision: student.revision, sessionId: session.id, sessionCsrfHash: session.csrfHash };
  const denial = await revalidateStudentGuestAccess(env, context);
  if (denial) { await env.GAME_DB.prepare('UPDATE student_app_guest_sessions SET revoked_at=?1 WHERE id=?2').bind(now(), session.id).run(); return denial; }
  return withStudentTransferSuppression(siteJson({ ok: true }, { headers: { 'Set-Cookie': session.cookie } }), env, false);
}
export async function handleStudentGuestAuthRoutes(request, env, { sendPhoneSms } = {}) {
  const url = new URL(request.url), path = url.pathname;
  if (![`${BASE}/auth/request-otp`, `${BASE}/auth/verify-otp`, `${BASE}/logout`].includes(path)) return null;
  if (url.search) return fail(400, 'invalid_input', '인증 정보는 요청 본문으로 전달해주세요.');
  if (request.method !== 'POST') return fail(405, 'method_not_allowed', '지원하지 않는 요청입니다.');
  const origin = checkSiteOrigin(request, env); if (origin) return origin;
  try {
    const access = await readSession(request, env, true); if (access instanceof Response) return access;
    if (path.endsWith('/logout')) {
      await revokeStudentGuestBrowser(request, env);
      return withStudentTransferSuppression(withStudentAppAuthMode(siteJson({ ok: true }, { headers: { 'Set-Cookie': cookie(env, names(env).session, '', 0) } }), env, 'student-otp'), env);
    }
    if (path.endsWith('/verify-otp')) return await verifyOtp(request, env, access);
    const body = await parseBody(request, z.object({ phone: z.string().max(24).refine(value => !!normalizeSitePhone(value)) }).strict());
    if (body instanceof Response) return body;
    const result = await issueSitePhoneChallenge(env, { phone: normalizeSitePhone(body.phone), purpose: 'student-otp', access,
      table: 'student_app_guest_challenges', sessionGuard: LIVE,
      hash: (domain, value) => digest(env, domain, value), enforceRate: keys => enforceSiteAuthRate(env, keys),
      ip: request.headers.get('CF-Connecting-IP') || 'unknown', sendPhoneSms });
    return result instanceof Response ? result : siteJson({ ok: true, ...result });
  } catch (error) {
    if (error instanceof StudentAppAccessError) return denied();
    return unavailable();
  }
}
export async function cleanupStudentGuestAuthState(env) {
  const exists = await env.GAME_DB.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name='student_app_guest_sessions'").first();
  if (!exists) return;
  if (await env.GAME_DB.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name='student_session_transfers'").first()) {
    await env.GAME_DB.prepare('DELETE FROM student_session_transfers WHERE expires_at<=?1').bind(now()).run();
  }
  await env.GAME_DB.batch([
    env.GAME_DB.prepare('DELETE FROM student_app_guest_challenges WHERE expires_at<=?1').bind(now()),
    env.GAME_DB.prepare(`DELETE FROM student_app_guest_sessions WHERE expires_at<=?1
      AND NOT EXISTS(SELECT 1 FROM student_app_guest_challenges c WHERE c.session_id=student_app_guest_sessions.id)`).bind(now()),
  ]);
  if (await env.GAME_DB.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name='student_legacy_proofs'").first()) {
    await env.GAME_DB.prepare(`DELETE FROM student_legacy_proofs WHERE legacy_expires_at<=?1
      AND NOT EXISTS(SELECT 1 FROM student_app_guest_sessions s WHERE s.legacy_proof_hash=student_legacy_proofs.proof_hash)
      AND NOT EXISTS(SELECT 1 FROM student_session_transfers t WHERE t.proof_hash=student_legacy_proofs.proof_hash)`).bind(now()).run();
  }
}
export { readSession as readStudentGuestSession, sessionValue as createStudentGuestSession };
