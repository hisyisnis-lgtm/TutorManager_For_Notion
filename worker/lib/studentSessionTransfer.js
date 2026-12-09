import { z } from 'zod';
import { base64url, verifyTypedToken } from './auth.js';
import { checkSiteOrigin, siteOrigin, siteJson, siteAuthHash, siteAuthCheckHash, enforceSiteAuthRate } from './siteAuth.js';
import { normalizeSitePhone } from './sitePhoneAuth.js';
import { StudentTokenSchema } from './schemas.js';
import { normalizeStudentAppId } from './studentAppAccess.js';
import { normalizePhone } from './string.js';
import { readStudentAppProvision } from './studentAppProvision.js';
import { siteNotionOnce, SITE_LEDGER_DATABASES } from './siteNotionSync.js';

export const STUDENT_TRANSFER_AUTHORIZE_PATH = '/personal/auth/handoff/authorize';
const BASE = '/api/site/student-app/auth/handoff/';
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const now = () => Math.floor(Date.now() / 1000);
const digest = (env, domain, value) => siteAuthHash(env.SITE_SESSION_SECRET, domain, value);
const fail = (status, code, error) => siteJson({ error, code }, { status });
const invalid = () => fail(401, 'handoff_invalid', '이전 로그인을 확인하지 못했어요. 휴대폰 인증으로 계속해주세요.');
const denied = () => fail(403, 'student_app_not_provided', '학생앱 이용 연결을 확인하지 못했어요. 선생님에게 문의해주세요.');
const unavailable = () => fail(503, 'student_app_unavailable', '로그인 이전을 확인하지 못했어요. 잠시 후 다시 시도해주세요.');
const conflict = () => fail(409, 'handoff_session_conflict', '현재 로그인한 계정을 먼저 확인해주세요.');
const grant = `EXISTS(SELECT 1 FROM student_app_access a WHERE a.student_id=?1 AND a.allowed=1 AND a.revision=?2)
  AND NOT EXISTS(SELECT 1 FROM student_app_homework_sync n WHERE n.student_id=?1
    AND (n.state IS NOT 'synced' OR n.verified_allowed IS NOT 1 OR n.result_revision IS NOT ?2))`;
// Only the exact signed bearer can attest to a preexisting row. Do not revive
// revoked rows, replace their identity, or extend the original expiration.
const verifyProofOnConflict = `ON CONFLICT(proof_hash) DO UPDATE SET identity_verified=1
  WHERE student_legacy_proofs.identity_verified=0 AND student_legacy_proofs.revoked_at IS NULL
    AND student_legacy_proofs.student_id=excluded.student_id AND student_legacy_proofs.phone_hash=excluded.phone_hash
    AND student_legacy_proofs.reservation_hash=excluded.reservation_hash AND student_legacy_proofs.access_revision=excluded.access_revision
    AND student_legacy_proofs.legacy_expires_at=excluded.legacy_expires_at`;
const liveIntent = `revoked_at IS NULL AND consumed_at IS NULL AND expires_at>?2
  AND EXISTS(SELECT 1 FROM student_app_guest_sessions s WHERE s.id=student_session_transfers.session_id
    AND s.csrf_hash=student_session_transfers.csrf_hash AND s.browser_id=student_session_transfers.browser_id
    AND s.student_id IS NULL AND s.revoked_at IS NULL AND s.expires_at>?2)`;
const cookieName = env => env.SITE_ENVIRONMENT === 'development' && siteOrigin(env).startsWith('http:')
  ? 'hanul_student_transfer_stop_dev' : '__Host-hanul_student_transfer_stop';
function cookieValue(request, name) {
  const found = (request.headers.get('Cookie') || '').split(';').map(value => value.trim()).filter(value => value.startsWith(`${name}=`));
  return found.length === 1 ? found[0].slice(name.length + 1) : found.length ? 'invalid' : null;
}
export function withStudentTransferSuppression(response, env, blocked = true) {
  const headers = new Headers(response.headers), name = cookieName(env);
  headers.append('Set-Cookie', `${name}=${blocked ? '1' : ''}; Path=/; HttpOnly; SameSite=Lax${name.startsWith('__Host-') ? '; Secure' : ''}; Max-Age=${blocked ? 180 * 86400 : 0}`);
  return new Response(response.body, { status: response.status, headers });
}
function suppressed(request, env) { return cookieValue(request, cookieName(env)) !== null; }
export function studentTransferOldOrigin(env) {
  if (env.SITE_ENVIRONMENT !== 'development' || !env.SITE_STUDENT_TRANSFER_LEGACY_ORIGIN) return 'https://tiantian-chinese.pages.dev';
  const url = new URL(env.SITE_STUDENT_TRANSFER_LEGACY_ORIGIN);
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password
    || url.pathname !== '/' || url.search || url.hash) throw new Error('Invalid student transfer origin');
  return url.origin;
}
export const studentTransferReturnPath = value => typeof value === 'string'
  && /^\/personal\/(?:$|(?:homework|notice)\/(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$|(?:consent|panda)$)/i.test(value) ? value : null;
export async function studentLegacyProofHash(env, raw) { return siteAuthHash(env.JWT_SECRET, 'student-transfer-proof', raw); }
async function installed(env) {
  return !!await env.GAME_DB.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name='student_legacy_proofs'").first();
}
export async function legacyStudentProofAllowed(env, raw) {
  const row = await env.GAME_DB.prepare('SELECT revoked_at FROM student_legacy_proofs WHERE proof_hash=?1').bind(await studentLegacyProofHash(env, raw)).first();
  return !row || row.revoked_at === null;
}

// Keep the same persisted proof format as transfers. The legacy student Worker
// also runs stand-alone without website sessions configured.
export async function studentProofFacts(env, studentId, phone, token, revision) {
  const normalized = normalizePhone(phone);
  const secret = env.SITE_SESSION_SECRET || env.JWT_SECRET;
  return {
    studentId: normalizeStudentAppId(studentId),
    phoneHash: await siteAuthHash(secret, 'phone-number', normalized ? `+82${normalized.slice(1)}` : ''),
    reservationHash: await siteAuthHash(secret, 'student-guest-reservation', token),
    revision,
  };
}

export function studentCredentialIdentity(facts) {
  return { studentId: facts.studentId, phoneHash: facts.phoneHash, revision: facts.revision };
}

export function studentCredentialIdentityMatches(identity, facts) {
  return identity?.studentId === facts.studentId && identity.phoneHash === facts.phoneHash
    && identity.revision === facts.revision;
}

async function getStudentProof(env, proofHash) {
  return env.GAME_DB.prepare('SELECT * FROM student_legacy_proofs WHERE proof_hash=?1').bind(proofHash).first();
}

async function validateStudentProof(env, raw, claim, facts) {
  const proofHash = await studentLegacyProofHash(env, raw);
  const previous = await getStudentProof(env, proofHash);
  if (!studentCredentialIdentityMatches(claim.studentIdentity, facts)
    || previous && (!sameProof(previous, facts) || previous.legacy_expires_at !== claim.exp)) {
    if (previous) await revokeStudentLegacyProof(env, proofHash);
    return null;
  }
  return { proofHash, previous };
}

export async function registerStudentBearerProof(env, raw, claim, facts) {
  const accepted = await validateStudentProof(env, raw, claim, facts);
  if (!accepted) return false;
  if (accepted.previous?.identity_verified === 1) return true;

  // A concurrent sign-out, transfer, or first use never changes a saved
  // identity, extends its original expiration, or clears revocation.
  await env.GAME_DB.prepare(`INSERT INTO student_legacy_proofs
    (proof_hash,student_id,phone_hash,reservation_hash,access_revision,legacy_expires_at,created_at,identity_verified)
    SELECT ?3,?1,?4,?5,?2,?6,?7,1 WHERE EXISTS(SELECT 1 FROM student_app_access
      WHERE student_id=?1 AND allowed=1 AND revision=?2)
    ${verifyProofOnConflict}`)
    .bind(facts.studentId, facts.revision, accepted.proofHash, facts.phoneHash, facts.reservationHash,
      claim.exp, new Date().toISOString()).run();
  const current = await getStudentProof(env, accepted.proofHash);
  return current?.identity_verified === 1 && sameProof(current, facts) && current.legacy_expires_at === claim.exp;
}
export async function revokeStudentTransferBrowser(env, browserId, { revokeProofs = true } = {}) {
  if (!await installed(env)) return;
  const statements = [];
  if (revokeProofs) statements.push(env.GAME_DB.prepare(`UPDATE student_legacy_proofs SET revoked_at=?1 WHERE proof_hash IN
    (SELECT legacy_proof_hash FROM student_app_guest_sessions WHERE browser_id=?2 UNION SELECT proof_hash FROM student_session_transfers WHERE browser_id=?2)`)
    .bind(now(), browserId));
  statements.push(env.GAME_DB.prepare('UPDATE student_session_transfers SET revoked_at=?1 WHERE browser_id=?2 AND revoked_at IS NULL').bind(now(), browserId));
  await env.GAME_DB.batch(statements);
}
export async function revokeStudentLegacyProof(env, hash) {
  if (hash) await env.GAME_DB.prepare('UPDATE student_legacy_proofs SET revoked_at=?1 WHERE proof_hash=?2 AND revoked_at IS NULL').bind(now(), hash).run();
}
export async function legacyGuestEvidenceAllowed(env, row) {
  if (row.auth_source !== 'legacy-session') return true;
  if (!row.legacy_proof_hash) return false;
  const proof = await env.GAME_DB.prepare('SELECT * FROM student_legacy_proofs WHERE proof_hash=?1').bind(row.legacy_proof_hash).first();
  // Only the original signed bearer may recover an unconfirmed proof.
  if (proof?.identity_verified !== 1) return false;
  const accepted = proof.revoked_at === null && proof.legacy_expires_at > now() && row.expires_at <= proof.legacy_expires_at
    && proof.student_id === row.student_id && proof.phone_hash === row.phone_hash && proof.reservation_hash === row.reservation_hash && proof.access_revision === row.access_revision;
  if (!accepted && proof.revoked_at === null) await revokeStudentLegacyProof(env, proof.proof_hash);
  return accepted;
}
async function input(request, schema) {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type') || '') || !request.body) return fail(400, 'invalid_input', '이전 요청을 확인해주세요.');
  const reader = request.body.getReader(); let size = 0, text = ''; const decoder = new TextDecoder();
  try {
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      size += part.value.byteLength;
      if (size > 8192) { await reader.cancel(); return fail(413, 'invalid_input', '요청 내용이 너무 큽니다.'); }
      text += decoder.decode(part.value, { stream: true });
    }
    text += decoder.decode();
  } finally { reader.releaseLock(); }
  let body; try { body = JSON.parse(text); } catch { return fail(400, 'invalid_input', '이전 요청을 확인해주세요.'); }
  const parsed = schema.safeParse(body); return parsed.success ? parsed.data : fail(400, 'invalid_input', '이전 요청을 확인해주세요.');
}
async function snapshot(env, page, token) {
  if (!page || page.object !== 'page' || page.archived || page.in_trash || normalizeStudentAppId(page.parent?.database_id) !== normalizeStudentAppId(SITE_LEDGER_DATABASES.student)) return null;
  const current = (page.properties?.['예약 코드']?.rich_text || []).map(part => part.plain_text ?? part.text?.content ?? '').join('');
  const phone = normalizeSitePhone(page.properties?.['전화번호']?.phone_number);
  if (!StudentTokenSchema.safeParse(current).success || current !== token || !phone) return null;
  const studentId = normalizeStudentAppId(page.id), provision = await readStudentAppProvision(env, studentId, { page });
  if (!provision.access.allowed || !provision.sync.ready || !provision.sync.homeworkEnabled) return null;
  const facts = await studentProofFacts(env, studentId, phone, token, provision.access.revision);
  return { ...facts, phone };
}
async function legacySnapshot(env, token) {
  const result = await siteNotionOnce(env, 'POST', `/databases/${SITE_LEDGER_DATABASES.student}/query`, { filter: { property: '예약 코드', rich_text: { equals: token } }, page_size: 2 });
  if (!Array.isArray(result?.results) || result.has_more !== false || result.results.length !== 1) return null;
  return snapshot(env, result.results[0], token);
}
const sameProof = (row, facts) => row && row.revoked_at === null && row.student_id === facts.studentId && row.phone_hash === facts.phoneHash
  && row.reservation_hash === facts.reservationHash && row.access_revision === facts.revision;
async function currentProof(env, proof) {
  if (proof?.identity_verified !== 1 || proof.revoked_at !== null || proof.legacy_expires_at <= now()) return null;
  const page = await siteNotionOnce(env, 'GET', `/pages/${proof.student_id}`);
  const token = (page?.properties?.['예약 코드']?.rich_text || []).map(part => part.plain_text ?? part.text?.content ?? '').join('');
  const facts = await snapshot(env, page, token);
  if (!facts || !sameProof(proof, facts)) { await revokeStudentLegacyProof(env, proof.proof_hash); return null; }
  return facts;
}
async function memberConflict(request, readContext) {
  if (typeof readContext !== 'function') return unavailable();
  const context = await readContext(request);
  // Unlinked/incomplete membership is not an active student actor. Preserve
  // its website cookie while importing an independent student credential.
  return context instanceof Response ? context.status >= 500 ? context : null : conflict();
}
export async function handleStudentTransferCanonical(request, env, { readSession, createSession, revalidate, memberContext } = {}) {
  const url = new URL(request.url), action = url.pathname.slice(BASE.length);
  if (!url.pathname.startsWith(BASE) || !['start', 'complete'].includes(action)) return null;
  try {
    if (request.method !== 'POST') return fail(405, 'method_not_allowed', '지원하지 않는 요청입니다.');
    if (url.search) return fail(400, 'invalid_input', '이전 정보는 요청 본문으로 전달해주세요.');
    const origin = checkSiteOrigin(request, env); if (origin) return origin;
    if (suppressed(request, env)) return fail(409, 'handoff_suppressed', '직접 선택한 로그인 방법으로 계속해주세요.');
    const access = await readSession(request, env, true); if (access instanceof Response) return access;
    if (access.session.student_id) return conflict();
    const member = await memberConflict(request, memberContext); if (member) return member;
    const limited = await enforceSiteAuthRate(env, [[`student-transfer:${request.headers.get('CF-Connecting-IP') || 'unknown'}`, 30, 300]]); if (limited) return limited;
    if (action === 'start') {
      const body = await input(request, z.object({ challenge: z.string().regex(TOKEN), returnPath: z.string().refine(value => !!studentTransferReturnPath(value)) }).strict());
      if (body instanceof Response) return body;
      const id = crypto.randomUUID(), expires = now() + 120;
      await env.GAME_DB.batch([
        env.GAME_DB.prepare('UPDATE student_session_transfers SET revoked_at=?1 WHERE browser_id=?2 AND consumed_at IS NULL AND revoked_at IS NULL').bind(now(), access.session.browser_id),
        env.GAME_DB.prepare(`INSERT INTO student_session_transfers(id,session_id,browser_id,csrf_hash,pkce_challenge,return_path,expires_at,created_at)
          SELECT ?1,?2,?3,?4,?5,?6,?7,?8 FROM student_app_guest_sessions s WHERE s.id=?2 AND s.csrf_hash=?4 AND s.student_id IS NULL AND s.revoked_at IS NULL AND s.expires_at>?9`)
          .bind(id, access.session.id, access.session.browser_id, access.session.csrf_hash, body.challenge, body.returnPath, expires, new Date().toISOString(), now()),
      ]);
      return await env.GAME_DB.prepare('SELECT id FROM student_session_transfers WHERE id=?1').bind(id).first()
        ? siteJson({ ok: true, requestId: id, expiresIn: 120, returnPath: body.returnPath }) : invalid();
    }
    const body = await input(request, z.object({ requestId: z.string().uuid(), ticket: z.string().regex(TOKEN), verifier: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/) }).strict());
    if (body instanceof Response) return body;
    const row = await env.GAME_DB.prepare(`SELECT * FROM student_session_transfers WHERE id=?1 AND ${liveIntent}`).bind(body.requestId, now()).first();
    if (!row || row.session_id !== access.session.id || row.csrf_hash !== access.session.csrf_hash || row.browser_id !== access.session.browser_id
      || !row.ticket_hash || row.authorized_expires_at <= now()
      || !await siteAuthCheckHash(env.SITE_SESSION_SECRET, 'student-transfer-ticket', body.ticket, row.ticket_hash)
      || base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body.verifier)))) !== row.pkce_challenge) return invalid();
    const proof = await env.GAME_DB.prepare('SELECT * FROM student_legacy_proofs WHERE proof_hash=?1').bind(row.proof_hash).first();
    if (proof?.identity_verified !== 1) return invalid();
    const facts = await currentProof(env, proof); if (!facts) return denied();
    if (proof.legacy_expires_at <= now() || row.authorized_expires_at <= now()) return invalid();
    const session = await createSession(env, { ...facts, browserId: access.session.browser_id, expiresAt: proof.legacy_expires_at,
      authSource: 'legacy-session', legacyProofHash: row.proof_hash });
    const current = now();
    await env.GAME_DB.batch([
      env.GAME_DB.prepare(`INSERT INTO student_app_guest_sessions(id,token_hash,csrf_hash,browser_id,student_id,phone_e164,phone_hash,reservation_hash,access_revision,expires_at,created_at,auth_source,legacy_proof_hash)
        SELECT ?5,?6,?7,?8,?1,?9,?10,?11,?2,?12,?13,'legacy-session',?14 WHERE ${grant}
        AND EXISTS(SELECT 1 FROM student_legacy_proofs p WHERE p.proof_hash=?14 AND p.identity_verified=1 AND p.revoked_at IS NULL AND p.legacy_expires_at>=?12 AND p.legacy_expires_at>?4
          AND p.student_id=?1 AND p.phone_hash=?10 AND p.reservation_hash=?11 AND p.access_revision=?2)
        AND EXISTS(SELECT 1 FROM student_session_transfers t JOIN student_app_guest_sessions s ON s.id=t.session_id
          WHERE t.id=?3 AND t.session_id=?15 AND t.csrf_hash=?16 AND t.ticket_hash=?17 AND t.proof_hash=?14 AND t.browser_id=?8
          AND t.revoked_at IS NULL AND t.consumed_at IS NULL AND t.expires_at>?4 AND t.authorized_expires_at>?4
          AND s.revoked_at IS NULL AND s.student_id IS NULL AND s.csrf_hash=?16 AND s.expires_at>?4)`)
        .bind(facts.studentId, facts.revision, row.id, current, session.id, session.tokenHash, session.csrfHash, session.browserId,
          facts.phone, facts.phoneHash, facts.reservationHash, session.expires, session.created, row.proof_hash, access.session.id, access.session.csrf_hash, row.ticket_hash),
      env.GAME_DB.prepare('UPDATE student_session_transfers SET consumed_at=?1 WHERE id=?2 AND EXISTS(SELECT 1 FROM student_app_guest_sessions WHERE id=?3)').bind(current, row.id, session.id),
      env.GAME_DB.prepare('UPDATE student_app_guest_sessions SET revoked_at=?1 WHERE browser_id=?2 AND id!=?3 AND EXISTS(SELECT 1 FROM student_app_guest_sessions WHERE id=?3)').bind(current, session.browserId, session.id),
    ]);
    const context = { authKind: 'student-otp', studentId: facts.studentId, revision: facts.revision, sessionId: session.id, sessionCsrfHash: session.csrfHash };
    const denial = await revalidate(env, context);
    if (denial) { await env.GAME_DB.prepare('UPDATE student_app_guest_sessions SET revoked_at=?1 WHERE id=?2').bind(now(), session.id).run(); return denial; }
    return siteJson({ ok: true, returnPath: row.return_path }, { headers: { 'Set-Cookie': session.cookie } });
  } catch { return unavailable(); }
}
export async function handleStudentTransferAuthorize(request, env) {
  const url = new URL(request.url);
  if (url.pathname !== STUDENT_TRANSFER_AUTHORIZE_PATH) return null;
  let origin;
  try { origin = studentTransferOldOrigin(env); } catch { return unavailable(); }
  const allowed = request.headers.get('Origin') === origin;
  const cors = response => {
    const headers = new Headers(response.headers); headers.set('Vary', 'Origin');
    if (allowed) { headers.set('Access-Control-Allow-Origin', origin); headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization'); headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS'); }
    return new Response(response.body, { status: response.status, headers });
  };
  if (!allowed) return cors(fail(403, 'origin_denied', '허용되지 않은 요청입니다.'));
  if (request.method === 'OPTIONS') return cors(new Response(null, { status: 204 }));
  try {
    if (request.method !== 'POST') return cors(fail(405, 'method_not_allowed', '지원하지 않는 요청입니다.'));
    if (url.search) return cors(fail(400, 'invalid_input', '이전 정보는 요청 본문으로 전달해주세요.'));
    const body = await input(request, z.object({ requestId: z.string().uuid() }).strict()); if (body instanceof Response) return cors(body);
    const raw = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, ''), claim = await verifyTypedToken(env.JWT_SECRET, raw, 'student');
    const token = claim?.sub?.slice('personal:'.length);
    if (!claim?.studentIdentity || !StudentTokenSchema.safeParse(token).success || !await legacyStudentProofAllowed(env, raw)) return cors(invalid());
    const limited = await enforceSiteAuthRate(env, [[`student-transfer-authorize:${request.headers.get('CF-Connecting-IP') || 'unknown'}`, 20, 300]]); if (limited) return cors(limited);
    const intent = await env.GAME_DB.prepare(`SELECT * FROM student_session_transfers WHERE id=?1 AND ${liveIntent} AND proof_hash IS NULL`).bind(body.requestId, now()).first();
    if (!intent) return cors(invalid());
    const facts = await legacySnapshot(env, token); if (!facts) return cors(denied());
    const proof = await validateStudentProof(env, raw, claim, facts);
    if (!proof) return cors(denied());
    const { proofHash } = proof;
    const ticket = base64url(crypto.getRandomValues(new Uint8Array(32))), ticketHash = await digest(env, 'student-transfer-ticket', ticket);
    const expires = Math.min(now() + 60, claim.exp, intent.expires_at), at = now();
    if (expires <= at) return cors(invalid());
    await env.GAME_DB.batch([
      env.GAME_DB.prepare(`INSERT INTO student_legacy_proofs(proof_hash,student_id,phone_hash,reservation_hash,access_revision,legacy_expires_at,created_at,identity_verified)
        SELECT ?3,?1,?4,?5,?2,?6,?7,1 WHERE ${grant}
        AND EXISTS(SELECT 1 FROM student_session_transfers t JOIN student_app_guest_sessions s ON s.id=t.session_id WHERE t.id=?8
          AND t.revoked_at IS NULL AND t.consumed_at IS NULL AND t.proof_hash IS NULL AND t.expires_at>?9 AND s.revoked_at IS NULL AND s.expires_at>?9 AND s.student_id IS NULL)
        ${verifyProofOnConflict}`)
        .bind(facts.studentId, facts.revision, proofHash, facts.phoneHash, facts.reservationHash, claim.exp, new Date().toISOString(), intent.id, at),
      env.GAME_DB.prepare(`UPDATE student_session_transfers SET proof_hash=?3,ticket_hash=?4,authorized_expires_at=?5
        WHERE id=?6 AND proof_hash IS NULL AND revoked_at IS NULL AND consumed_at IS NULL AND expires_at>?7 AND ${grant}
        AND EXISTS(SELECT 1 FROM student_app_guest_sessions s WHERE s.id=session_id AND s.csrf_hash=student_session_transfers.csrf_hash AND s.revoked_at IS NULL AND s.expires_at>?7 AND s.student_id IS NULL)
        AND EXISTS(SELECT 1 FROM student_legacy_proofs p WHERE p.proof_hash=?3 AND p.identity_verified=1 AND p.revoked_at IS NULL AND p.student_id=?1 AND p.access_revision=?2
          AND p.phone_hash=?8 AND p.reservation_hash=?9 AND p.legacy_expires_at=?10 AND p.legacy_expires_at>?7)`)
        .bind(facts.studentId, facts.revision, proofHash, ticketHash, expires, intent.id, at, facts.phoneHash, facts.reservationHash, claim.exp),
    ]);
    const accepted = await env.GAME_DB.prepare('SELECT id FROM student_session_transfers WHERE id=?1 AND ticket_hash=?2 AND revoked_at IS NULL').bind(intent.id, ticketHash).first();
    return cors(accepted ? siteJson({ ok: true, requestId: intent.id, ticket, expiresIn: expires - at, returnPath: intent.return_path }) : invalid());
  } catch { return cors(unavailable()); }
}
