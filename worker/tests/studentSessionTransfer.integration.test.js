import { readFileSync } from 'node:fs';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { siteD1 } from './helpers/siteD1.js';
import { allowSyntheticStudentApps, syntheticStudentSession } from './helpers/studentAppFixture.js';
import { handleSiteStudentAppRoutes } from '../lib/siteStudentApp.js';
import { handleSiteAuthRoutes } from '../lib/siteAuth.js';
import { base64url, signTypedToken, verifyTypedToken } from '../lib/auth.js';
import { SITE_LEDGER_DATABASES } from '../lib/siteNotionSync.js';
import { legacyStudentProofAllowed, studentCredentialIdentity, studentLegacyProofHash, studentProofFacts, studentTransferOldOrigin,
  STUDENT_TRANSFER_AUTHORIZE_PATH } from '../lib/studentSessionTransfer.js';
import worker from '../src/index.js';

const ORIGIN = 'https://tiantianchinese.com', OLD = 'https://tiantian-chinese.pages.dev';
const STUDENT = '11111111111141118111111111111111', OTHER = '22222222222242228222222222222222', TOKEN = 'ABCDEF123456';
const IP = '198.51.100.161';
let local, env, pages, queryResult, notionHook, legacy;
function page() { return { object: 'page', id: STUDENT, parent: { database_id: SITE_LEDGER_DATABASES.student }, properties: {
  '전화번호': { phone_number: '01012345678' }, '예약 코드': { rich_text: [{ plain_text: TOKEN }] }, VIP: { type: 'checkbox', checkbox: true },
} }; }
function jar() {
  const values = new Map();
  return { values, csrf: '', get cookie() { return [...values].map(([key, value]) => `${key}=${value}`).join('; '); },
    accept(response) { for (const line of response.headers.getSetCookie()) { const [key, ...value] = line.split(';')[0].split('='); values.set(key, value.join('=')); } } };
}
function request(path, { session, body, method = body === undefined ? 'GET' : 'POST', origin = ORIGIN, mode = 'student-otp', csrf = true, headers = {} } = {}) {
  return new Request(`${ORIGIN}/api/site/student-app${path}`, { method, headers: { ...(origin ? { Origin: origin } : {}), 'CF-Connecting-IP': IP,
    ...(session ? { Cookie: session.cookie } : {}), ...(mode ? { 'X-Student-App-Auth': mode } : {}),
    ...(csrf && session?.csrf ? { 'X-CSRF-Token': session.csrf } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
async function send(path, options = {}) {
  const result = await handleSiteStudentAppRoutes(request(path, options), env, {}, {}); options.session?.accept(result); return result;
}
async function anonymous() {
  const session = jar(); await send('/context?select=1', { session });
  const response = await send('/session', { session }); expect(response.status).toBe(200); session.csrf = (await response.json()).csrfToken; return session;
}
async function start(session = null, returnPath = '/personal/') {
  session ||= await anonymous();
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const response = await send('/auth/handoff/start', { session, body: { challenge, returnPath } }); expect(response.status).toBe(200);
  return { session, verifier, challenge, ...(await response.json()) };
}
const authorize = (flow, { raw = legacy, origin = OLD, body = { requestId: flow.requestId }, method = 'POST', query = '' } = {}) => worker.fetch(new Request(`${OLD}${STUDENT_TRANSFER_AUTHORIZE_PATH}${query}`, {
  method, headers: { ...(origin ? { Origin: origin } : {}), 'CF-Connecting-IP': IP, Authorization: `Bearer ${raw}`, 'Content-Type': 'application/json' },
  ...(['GET','OPTIONS'].includes(method) ? {} : { body: JSON.stringify(body) }),
}), env, { waitUntil() {} });
async function authorized(flow = null) {
  flow ||= await start(); const response = await authorize(flow); expect(response.status).toBe(200); return { ...flow, ...(await response.json()) };
}
const complete = (flow, change = {}) => send('/auth/handoff/complete', { session: flow.session, body: {
  requestId: flow.requestId, ticket: flow.ticket, verifier: flow.verifier, ...change,
} });
async function imported() {
  const flow = await authorized(), response = await complete(flow); expect(response.status).toBe(200);
  const bootstrap = await send('/session', { session: flow.session }); flow.session.csrf = (await bootstrap.json()).csrfToken; return flow;
}
const authenticatedCount = () => local.sqlite.prepare('SELECT COUNT(*) n FROM student_app_guest_sessions WHERE student_id IS NOT NULL').get().n;
beforeEach(async () => {
  local = siteD1({ signupPhoneAuth: true }); allowSyntheticStudentApps(local, [STUDENT], { bearerProofs: false });
  for (const name of ['0037_student_app_guest_auth.sql', '0041_student_session_transfer.sql', '0045_student_legacy_proof_identity.sql']) {
    local.sqlite.exec(readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8'));
  }
  env = { GAME_DB: local.db, SITE_SESSION_SECRET: 'synthetic-transfer-site-session-secret-32', JWT_SECRET: 'synthetic-transfer-student-jwt-secret-32', NOTION_TOKEN: 'synthetic-notion' };
  pages = [page()]; queryResult = null; notionHook = null;
  legacy = await syntheticStudentSession(env, STUDENT, '01012345678', TOKEN, { ttl: 3600 });
  vi.stubGlobal('fetch', vi.fn(async (raw, options = {}) => {
    const url = new URL(raw); if (url.origin !== 'https://api.notion.com') throw new Error('Real network forbidden');
    if (notionHook) await notionHook(url, options);
    if (url.pathname === `/v1/databases/${SITE_LEDGER_DATABASES.student}/query`) return Response.json(queryResult || { results: pages, has_more: false, next_cursor: null });
    const found = pages.find(item => url.pathname === `/v1/pages/${item.id}`);
    if (found) return Response.json(found);
    throw new Error('Unexpected isolated Notion path');
  }));
});
afterEach(() => { local.close(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('a student bearer with signed identity is exchanged without a new OTP', () => {
  it('does not suppress migration during the initial unauthenticated member-context probe', async () => {
    const session = jar(), probe = await send('/context', { session, mode: null }); expect(probe.status).toBe(401);
    expect(probe.headers.get('Set-Cookie')).toBeNull(); expect(session.values.size).toBe(0);
    await send('/context?select=1', { session }); const bootstrap = await send('/session', { session }); session.csrf = (await bootstrap.json()).csrfToken;
    const flow = await authorized(await start(session)); expect((await complete(flow)).status).toBe(200);
  });
  it('binds the imported cookie to the original expiry and records legacy evidence without creating any member', async () => {
    const flow = await authorized(await start(null, '/personal/panda'));
    expect(flow).toMatchObject({ returnPath: '/personal/panda', expiresIn: 60 }); expect(flow.ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const response = await complete(flow); expect(response.status).toBe(200); expect(await response.json()).toEqual({ ok: true, returnPath: '/personal/panda' });
    expect(response.headers.get('Set-Cookie')).toMatch(/HttpOnly; SameSite=Lax; Secure/);
    const context = await (await send('/context', { session: flow.session })).json(); expect(context).toMatchObject({ allowed: true, authKind: 'student-otp', capabilities: { avatar: true } });
    expect(context).not.toHaveProperty('memberId');
    const row = local.sqlite.prepare('SELECT * FROM student_app_guest_sessions WHERE student_id IS NOT NULL').get(), claim = await verifyTypedToken(env.JWT_SECRET, legacy, 'student');
    expect(row.auth_source).toBe('legacy-session'); expect(row.legacy_proof_hash).toBeTruthy(); expect(row.expires_at).toBeLessThanOrEqual(claim.exp);
    const proof = local.sqlite.prepare('SELECT * FROM student_legacy_proofs').get();
    expect(proof).toMatchObject({ student_id: STUDENT, access_revision: 1, legacy_expires_at: claim.exp, revoked_at: null, identity_verified: 1 });
    for (const privateValue of [legacy, TOKEN, '01012345678', flow.ticket, flow.verifier]) expect(JSON.stringify(proof)).not.toContain(privateValue);
    for (const table of ['site_members', 'site_member_identities', 'site_student_links']) expect(local.sqlite.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n).toBe(0);
    expect(fetch.mock.calls.every(([url]) => new URL(url).origin === 'https://api.notion.com')).toBe(true);
  });
  it('rejects a bearer missing signed identity even if an older row contains the current student data', async () => {
    const unbound = await signTypedToken(env.JWT_SECRET, 'student', `personal:${TOKEN}`, 3600);
    const { exp } = await verifyTypedToken(env.JWT_SECRET, unbound, 'student');
    const facts = await studentProofFacts(env, STUDENT, '01012345678', TOKEN, 1);
    const hash = await studentLegacyProofHash(env, unbound);
    local.sqlite.prepare(`INSERT INTO student_legacy_proofs
      (proof_hash,student_id,phone_hash,reservation_hash,access_revision,legacy_expires_at,created_at)
      VALUES (?,?,?,?,?,?,?)`).run(hash, STUDENT, facts.phoneHash, facts.reservationHash, 1, exp, new Date().toISOString());
    const flow = await start();
    expect((await authorize(flow, { raw: unbound })).status).toBe(401);
    const direct = await worker.fetch(new Request(`${OLD}/booking/consent/${TOKEN}`, {
      headers: { Origin: OLD, Authorization: `Bearer ${unbound}` },
    }), env, { waitUntil() {} });
    expect(direct.status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
    expect(local.sqlite.prepare('SELECT identity_verified FROM student_legacy_proofs').get().identity_verified).toBe(0);
    expect(local.sqlite.prepare('SELECT ticket_hash FROM student_session_transfers').get().ticket_hash).toBeNull();
  });
  it('replaces an unconfirmed imported cookie with an anonymous session and accepts the same signed bearer through a new handoff', async () => {
    const original = await imported();
    local.sqlite.exec('UPDATE student_legacy_proofs SET identity_verified=0');
    const evidence = local.sqlite.prepare('SELECT * FROM student_legacy_proofs').get();
    const unconfirmed = await send('/context', { session: original.session });
    expect((await unconfirmed.json()).allowed).toBe(false);
    const response = await send('/session', { session: original.session });
    const anonymous = await response.json();
    expect(anonymous.authenticated).toBe(false);
    expect(response.headers.get('Set-Cookie')).toContain('HttpOnly');
    expect(local.sqlite.prepare('SELECT * FROM student_legacy_proofs').get()).toEqual(evidence);
    original.session.csrf = anonymous.csrfToken;
    expect((await complete(await authorized(await start(original.session)))).status).toBe(200);
    expect(local.sqlite.prepare('SELECT * FROM student_legacy_proofs').get()).toEqual({ ...evidence, identity_verified: 1 });
  });
  it('does not finish a pending transfer backed by an older unconfirmed proof', async () => {
    const flow = await authorized();
    local.sqlite.exec('UPDATE student_legacy_proofs SET identity_verified=0');
    const response = await complete(flow);
    expect(response.status).toBe(401);
    expect(response.headers.get('Set-Cookie')).toBeNull();
    expect(authenticatedCount()).toBe(0);
    expect(local.sqlite.prepare('SELECT consumed_at FROM student_session_transfers').get().consumed_at).toBeNull();
  });
  it('transfers a newly bound bearer without extending the proof and revokes that bearer on guest logout', async () => {
    const studentIdentity = studentCredentialIdentity(await studentProofFacts(env, STUDENT, '01012345678', TOKEN, 1));
    const raw = await signTypedToken(env.JWT_SECRET, 'student', `personal:${TOKEN}`, 3600, { studentIdentity, sid: crypto.randomUUID() });
    const direct = () => worker.fetch(new Request(`${OLD}/booking/consent/${TOKEN}`, {
      headers: { Origin: OLD, Authorization: `Bearer ${raw}` },
    }), env, { waitUntil() {} });
    expect((await direct()).status).toBe(200);
    const before = local.sqlite.prepare('SELECT * FROM student_legacy_proofs').get();
    const flow = await start();
    const response = await authorize(flow, { raw });
    expect(response.status).toBe(200);
    expect((await complete({ ...flow, ...(await response.json()) })).status).toBe(200);
    expect(local.sqlite.prepare('SELECT * FROM student_legacy_proofs').get()).toEqual(before);
    const bootstrap = await send('/session', { session: flow.session }); flow.session.csrf = (await bootstrap.json()).csrfToken;
    expect((await send('/logout', { session: flow.session, body: {} })).status).toBe(200);
    expect((await direct()).status).toBe(401);
    expect(await legacyStudentProofAllowed(env, raw)).toBe(false);
  });
  it('consumes a ticket once even with simultaneous completion', async () => {
    const flow = await authorized(); const results = await Promise.all([complete(flow), complete(flow)]);
    expect(results.filter(result => result.status === 200)).toHaveLength(1); expect(authenticatedCount()).toBe(1);
    expect(local.sqlite.prepare('SELECT consumed_at FROM student_session_transfers').get().consumed_at).not.toBeNull();
    expect((await complete(flow)).status).not.toBe(200);
  });
  it.each(['teacher', 'game', 'expired', 'unsigned', 'bad-sub'])('rejects %s instead of promoting it to a student', async kind => {
    const flow = await start();
    const raw = kind === 'teacher' ? await signTypedToken(env.JWT_SECRET, 'teacher', 'teacher', 1000, { role: 'teacher' })
      : kind === 'game' ? await signTypedToken(env.JWT_SECRET, 'game', 'fixture-game', 1000)
        : kind === 'expired' ? await signTypedToken(env.JWT_SECRET, 'student', `personal:${TOKEN}`, -1)
          : kind === 'bad-sub' ? await signTypedToken(env.JWT_SECRET, 'student', 'personal:wrong', 1000) : 'unsigned';
    expect((await authorize(flow, { raw })).status).toBe(401); expect(authenticatedCount()).toBe(0); expect(fetch).not.toHaveBeenCalled();
  });
  it.each([undefined, null, '', 'https://evil.invalid/', '//evil.invalid', '/personal/?token=private', '/personal/ABCDEF123456', '/personal/#private'])('does not accept return target %j', async returnPath => {
    const session = await anonymous(); expect((await send('/auth/handoff/start', { session, body: { challenge: 'A'.repeat(43), returnPath } })).status).toBe(400);
  });
  it.each(['/personal/', '/personal/consent', '/personal/panda', `/personal/homework/${OTHER}`, `/personal/notice/${OTHER}`])('allows only the fixed student destination %s', async returnPath => {
    const flow = await start(null, returnPath); expect(flow.returnPath).toBe(returnPath);
  });
  it('requires ticket and verifier, not just a known requestId', async () => {
    const flow = await authorized();
    for (const change of [{ ticket: undefined }, { verifier: undefined }]) expect((await complete(flow, change)).status).toBe(400);
    for (const change of [{ ticket: 'A'.repeat(43) }, { verifier: 'B'.repeat(43) }, { requestId: crypto.randomUUID() }]) expect((await complete(flow, change)).status).toBe(401);
    expect(authenticatedCount()).toBe(0); expect((await complete(flow)).status).toBe(200);
  });
  it('cannot exchange a ticket in a second browser even with its own valid CSRF', async () => {
    const flow = await authorized(), other = await anonymous();
    const response = await send('/auth/handoff/complete', { session: other, body: { requestId: flow.requestId, ticket: flow.ticket, verifier: flow.verifier } });
    expect(response.status).toBe(401); expect(authenticatedCount()).toBe(0); expect((await complete(flow)).status).toBe(200);
  });
});

describe('origin, current entitlement and lifecycle checks', () => {
  it.each([undefined, ORIGIN, 'https://evil.invalid', 'https://preview.tiantian-chinese.pages.dev'])('does not accept authorize origin %j', async origin => {
    const flow = await start(), result = await authorize(flow, { origin: origin ?? null }); expect(result.status).toBe(403); expect(result.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });
  it('allows fixed-old CORS only and keeps canonical APIs unavailable from the old origin', async () => {
    const flow = await start(), result = await authorize(flow, { method: 'OPTIONS' }); expect(result.status).toBe(204); expect(result.headers.get('Access-Control-Allow-Origin')).toBe(OLD);
    expect((await send('/auth/handoff/start', { session: flow.session, origin: OLD, body: { challenge: flow.challenge, returnPath: '/personal/' } })).status).toBe(403);
    for (const origin of ['http://evil.invalid', 'https://localhost:5217', 'http://localhost:5217/path']) expect(() => studentTransferOldOrigin({ SITE_ENVIRONMENT: 'development', SITE_STUDENT_TRANSFER_LEGACY_ORIGIN: origin })).toThrow();
    expect(studentTransferOldOrigin({ SITE_ENVIRONMENT: 'development', SITE_STUDENT_TRANSFER_LEGACY_ORIGIN: 'http://localhost:5217' })).toBe('http://localhost:5217');
    expect(studentTransferOldOrigin({ SITE_STUDENT_TRANSFER_LEGACY_ORIGIN: 'http://localhost:5217' })).toBe(OLD);
  });
  it('requires canonical origin, CSRF, JSON and query-free requests', async () => {
    const session = await anonymous(), body = { challenge: 'A'.repeat(43), returnPath: '/personal/' };
    for (const options of [{ csrf: false }, { origin: null }, { headers: { 'Content-Type': 'text/plain' } }]) expect([400, 403]).toContain((await send('/auth/handoff/start', { session, body, ...options })).status);
    expect((await send('/auth/handoff/start?token=private', { session, body })).status).toBe(400);
    const flow = await start(session); expect((await authorize(flow, { query: '?token=private' })).status).toBe(400);
  });
  it.each(['duplicate-code', 'pagination-unknown', 'phone-invalid', 'grant-off', 'vip-off', 'sync-null'])('rejects %s at legacy authorization', async change => {
    const flow = await start();
    if (change === 'duplicate-code') pages.push({ ...page(), id: OTHER });
    if (change === 'pagination-unknown') queryResult = { results: pages };
    if (change === 'phone-invalid') pages[0].properties.전화번호.phone_number = '01112345678';
    if (change === 'grant-off') local.sqlite.exec("UPDATE student_app_access SET allowed=0,revision=2,revoked_at='fixture',revoked_by='teacher'");
    if (change === 'vip-off') pages[0].properties.VIP.checkbox = false;
    if (change === 'sync-null') local.sqlite.prepare("INSERT INTO student_app_homework_sync(student_id,operation_id,requested_allowed,expected_revision,state,updated_at) VALUES(?,'fixture',1,1,'synced','fixture')").run(STUDENT);
    expect((await authorize(flow)).status).toBe(403); expect(authenticatedCount()).toBe(0);
  });
  it.each(['phone', 'token', 'revision', 'proof-revoked', 'expired-ticket'])('rejects changed %s before completion', async change => {
    const flow = await authorized();
    if (change === 'phone') pages[0].properties.전화번호.phone_number = '01087654321';
    if (change === 'token') pages[0].properties['예약 코드'].rich_text[0].plain_text = 'IJKLMNOP5678';
    if (change === 'revision') local.sqlite.exec('UPDATE student_app_access SET revision=2');
    if (change === 'proof-revoked') local.sqlite.exec('UPDATE student_legacy_proofs SET revoked_at=1');
    if (change === 'expired-ticket') local.sqlite.exec('UPDATE student_session_transfers SET authorized_expires_at=0');
    expect([401, 403]).toContain((await complete(flow)).status); expect(authenticatedCount()).toBe(0);
  });
  it('uses a CAS for NULL sync evidence appearing immediately before the session insert', async () => {
    const flow = await authorized(), batch = local.db.batch.bind(local.db);
    env.GAME_DB = { ...local.db, batch: async statements => {
      if (statements.length === 3) local.sqlite.prepare("INSERT INTO student_app_homework_sync(student_id,operation_id,requested_allowed,expected_revision,state,updated_at) VALUES(?,'fixture',1,1,'synced','fixture')").run(STUDENT);
      return batch(statements);
    } };
    expect((await complete(flow)).status).toBe(401); expect(authenticatedCount()).toBe(0);
  });
  it('blocks the same original proof after guest logout, including new tickets from another browser', async () => {
    const flow = await imported(); expect(await legacyStudentProofAllowed(env, legacy)).toBe(true);
    const loggedOut = await send('/logout', { session: flow.session, body: {} }); expect(loggedOut.status).toBe(200);
    expect(await legacyStudentProofAllowed(env, legacy)).toBe(false);
    const newFlow = await start(); expect((await authorize(newFlow)).status).toBe(401);
    const oldData = await worker.fetch(new Request(`${OLD}/personal/student/${TOKEN}/panda`, { headers: { Origin: OLD, Authorization: `Bearer ${legacy}` } }), env, { waitUntil() {} });
    expect(oldData.status).toBe(401);
  });
  it('keeps explicit logout suppression after selecting student OTP mode and creating fresh preauth', async () => {
    const session = await anonymous(); await send('/logout', { session, body: {} });
    await send('/context?select=1', { session }); const response = await send('/session', { session }); session.csrf = (await response.json()).csrfToken;
    const blocked = await send('/auth/handoff/start', { session, body: { challenge: 'A'.repeat(43), returnPath: '/personal/' } });
    expect(blocked.status).toBe(409); expect((await blocked.json()).code).toBe('handoff_suppressed');
  });
  it('keeps explicit member suppression after a later guest-mode selection', async () => {
    const session = await anonymous(); await send('/context?select=1', { session, mode: 'member' });
    await send('/context?select=1', { session }); const response = await send('/session', { session }); session.csrf = (await response.json()).csrfToken;
    const blocked = await send('/auth/handoff/start', { session, body: { challenge: 'A'.repeat(43), returnPath: '/personal/' } });
    expect(blocked.status).toBe(409); expect((await blocked.json()).code).toBe('handoff_suppressed');
  });
  it('does not issue or redeem a late authorization after guest logout', async () => {
    const flow = await start(); let release, entered;
    const waiting = new Promise(resolve => { entered = resolve; }), barrier = new Promise(resolve => { release = resolve; });
    notionHook = async url => { if (url.pathname.includes('/query')) { entered(); await barrier; } };
    const pending = authorize(flow); await waiting;
    expect((await send('/logout', { session: flow.session, body: {} })).status).toBe(200); release();
    expect((await pending).status).toBe(401); expect(authenticatedCount()).toBe(0);
  });
  it('does not set a new cookie when member selection cancels pending completion', async () => {
    const flow = await authorized(); let release, entered;
    const waiting = new Promise(resolve => { entered = resolve; }), barrier = new Promise(resolve => { release = resolve; });
    notionHook = async url => { if (url.pathname.includes('/pages/')) { entered(); await barrier; } };
    const pending = complete(flow); await waiting;
    await send('/context?select=1', { session: flow.session, mode: 'member' }); release();
    const result = await pending; expect([401, 403]).toContain(result.status); expect(result.headers.get('Set-Cookie')).toBeNull(); expect(authenticatedCount()).toBe(0);
    expect(await legacyStudentProofAllowed(env, legacy)).toBe(false);
  });
  it('pins a proof baseline so later new tickets cannot refresh it across OFF then ON', async () => {
    await authorized(); local.sqlite.exec('UPDATE student_app_access SET revision=3');
    const flow = await start(); expect((await authorize(flow)).status).toBe(403); expect(await legacyStudentProofAllowed(env, legacy)).toBe(false);
  });
  it('preserves an already authenticated guest instead of replacing it', async () => {
    const flow = await imported(), result = await send('/auth/handoff/start', { session: flow.session, body: { challenge: flow.challenge, returnPath: '/personal/' } });
    expect(result.status).toBe(409); expect((await result.json()).code).toBe('handoff_session_conflict'); expect(authenticatedCount()).toBe(1);
  });
  it('preserves an already authenticated member even if the chosen mode is student OTP', async () => {
    const session = await anonymous(), boot = await handleSiteAuthRoutes(new Request(`${ORIGIN}/api/site/session`, { headers: { Origin: ORIGIN } }), env);
    session.accept(boot); const at = new Date().toISOString();
    local.sqlite.prepare(`INSERT INTO site_members(id,status,name,member_code,customer_key,provider,terms_accepted_at,privacy_accepted_at,created_at,updated_at)
      VALUES('fixture-member','active','합성','code','customer','google',?,?,?,?)`).run(at, at, at, at);
    local.sqlite.exec("UPDATE site_sessions SET member_id='fixture-member'");
    local.sqlite.prepare("INSERT INTO site_student_links(member_id,student_id,verified_at,verified_by) VALUES('fixture-member',?,?,'teacher')").run(STUDENT, at);
    const response = await send('/auth/handoff/start', { session, body: { challenge: 'A'.repeat(43), returnPath: '/personal/' } }); expect(response.status).toBe(409);
    expect((await response.json()).code).toBe('handoff_session_conflict'); expect(authenticatedCount()).toBe(0);
  });
  it.each(['unlinked', 'profile-pending'])('preserves a %s website cookie while importing independent student access', async state => {
    const session = await anonymous(), boot = await handleSiteAuthRoutes(new Request(`${ORIGIN}/api/site/session`, { headers: { Origin: ORIGIN } }), env);
    session.accept(boot); const at = new Date().toISOString();
    local.sqlite.prepare(`INSERT INTO site_members(id,status,name,member_code,customer_key,provider,terms_accepted_at,privacy_accepted_at,created_at,updated_at)
      VALUES('fixture-member',?,'합성','code','customer','google',?,?,?,?)`).run(state === 'profile-pending' ? 'pending' : 'active', state === 'profile-pending' ? null : at, at, at, at);
    local.sqlite.exec("UPDATE site_sessions SET member_id='fixture-member'");
    const memberCookie = session.values.get('__Host-hanul_site'), flow = await authorized(await start(session));
    expect((await complete(flow)).status).toBe(200); expect(session.values.get('__Host-hanul_site')).toBe(memberCookie);
    expect(await (await send('/context', { session })).json()).toMatchObject({ allowed: true, authKind: 'student-otp' });
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_sessions WHERE member_id IS NOT NULL AND revoked_at IS NULL').get().n).toBe(1);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_members').get().n).toBe(1);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_student_links').get().n).toBe(0);
  });
});
