import { readFileSync } from 'node:fs';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { siteD1 } from './helpers/siteD1.js';
import { allowSyntheticStudentApps } from './helpers/studentAppFixture.js';
import { handleSiteStudentAppRoutes, revalidateSiteStudentAppAccess } from '../lib/siteStudentApp.js';
import { handleSiteAuthRoutes, siteAuthHash } from '../lib/siteAuth.js';
import { cleanupStudentGuestAuthState } from '../lib/siteStudentGuestAuth.js';
import { SITE_LEDGER_DATABASES } from '../lib/siteNotionSync.js';
import worker from '../src/index.js';

const ORIGIN = 'https://tiantianchinese.com', PHONE = '01012345678';
const STUDENT = '11111111111141118111111111111111', OTHER = '22222222222242228222222222222222';
const TOKEN = 'ABCDEFGH1234', IP = '198.51.100.143';
let local, env, sms, sendSms, pages, queryResult, notionHook, dispatch;
function student(id = STUDENT, phone = PHONE) {
  return { object: 'page', id, parent: { database_id: SITE_LEDGER_DATABASES.student }, properties: {
    '전화번호': { type: 'phone_number', phone_number: phone }, '예약 코드': { rich_text: [{ plain_text: TOKEN }] },
    VIP: { type: 'checkbox', checkbox: true },
  } };
}
function jar() {
  const values = new Map();
  return { values, csrf: null, get cookie() { return [...values].map(([key, value]) => `${key}=${value}`).join('; '); },
    accept(response) { for (const item of response.headers.getSetCookie()) { const [key, ...value] = item.split(';')[0].split('='); values.set(key, value.join('=')); } } };
}
function request(path, { session, method = 'GET', body, mode = 'student-otp', origin = ORIGIN, csrf = true, headers = {} } = {}) {
  return new Request(`${ORIGIN}/api/site/student-app${path}`, { method, headers: { ...(origin ? { Origin: origin } : {}), 'CF-Connecting-IP': IP,
    ...(session?.cookie ? { Cookie: session.cookie } : {}), ...(mode ? { 'X-Student-App-Auth': mode } : {}),
    ...(csrf && session?.csrf ? { 'X-CSRF-Token': session.csrf } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
async function send(path, options = {}) {
  const response = await handleSiteStudentAppRoutes(request(path, options), env, {}, { sendPhoneSms: sendSms, dispatch });
  options.session?.accept(response); return response;
}
async function anonymous() {
  const session = jar();
  const selected = await send('/context?select=1', { session }); expect(selected.status).toBe(200);
  const response = await send('/session', { session }); expect(response.status).toBe(200);
  session.csrf = (await response.json()).csrfToken; return session;
}
async function challenge(session, phone = PHONE) {
  const response = await send('/auth/request-otp', { session, method: 'POST', body: { phone } });
  expect(response.status).toBe(200); return { ...await response.json(), code: sms.at(-1).text.match(/\[(\d{6})\]/)[1] };
}
const verify = (session, proof) => send('/auth/verify-otp', { session, method: 'POST', body: { challengeId: proof.challengeId, code: proof.code } });
async function authenticated() {
  const session = await anonymous(), proof = await challenge(session), response = await verify(session, proof);
  expect(response.status).toBe(200); const bootstrap = await send('/session', { session });
  session.csrf = (await bootstrap.json()).csrfToken; return session;
}
async function websiteMember(session = jar(), status = 'active') {
  const response = await handleSiteAuthRoutes(new Request(`${ORIGIN}/api/site/session`, { headers: { Origin: ORIGIN, 'CF-Connecting-IP': IP } }), env);
  session.accept(response); session.memberCsrf = (await response.json()).csrfToken;
  const id = crypto.randomUUID(), at = new Date().toISOString();
  local.sqlite.prepare(`INSERT INTO site_members(id,status,name,phone,member_code,customer_key,provider,provider_subject,terms_accepted_at,privacy_accepted_at,created_at,updated_at)
    VALUES(?,?,'합성 회원',?,?,?,'google',?,?,?,?,?)`).run(id, status, PHONE, `CODE-${id}`, `CUSTOMER-${id}`, `GOOGLE-${id}`, at, at, at, at);
  local.sqlite.prepare('UPDATE site_sessions SET member_id=? WHERE id=(SELECT id FROM site_sessions ORDER BY rowid DESC LIMIT 1)').run(id);
  local.sqlite.prepare("INSERT INTO site_student_links(member_id,student_id,verified_at,verified_by) VALUES(?,?,?,'teacher')").run(id, STUDENT, at);
  return { session, id };
}
beforeEach(() => {
  local = siteD1({ signupPhoneAuth: true }); allowSyntheticStudentApps(local, [STUDENT], { bearerProofs: false });
  local.sqlite.exec(readFileSync(new URL('../migrations/0037_student_app_guest_auth.sql', import.meta.url), 'utf8'));
  env = { GAME_DB: local.db, SITE_SESSION_SECRET: 'synthetic-student-phone-session-secret-32', SITE_PHONE_ENABLED: 'true',
    SOLAPI_API_KEY: 'synthetic-key', SOLAPI_API_SECRET: 'synthetic-secret', SOLAPI_SENDER: '01000000000', NOTION_TOKEN: 'synthetic-notion-token', JWT_SECRET: 'synthetic-student-api-rate-secret-32' };
  sms = []; sendSms = vi.fn(async (to, text) => { sms.push({ to, text }); return { ok: true, state: 'accepted' }; });
  pages = [student()]; queryResult = null; notionHook = null;
  dispatch = vi.fn(async (_request, context) => {
    const denial = await revalidateSiteStudentAppAccess(env, context); return denial || Response.json({ ok: true });
  });
  vi.stubGlobal('fetch', vi.fn(async (raw, options = {}) => {
    const url = new URL(raw); if (url.origin !== 'https://api.notion.com') throw new Error('External network is forbidden');
    if (notionHook) await notionHook(url, options);
    if (url.pathname === `/v1/databases/${SITE_LEDGER_DATABASES.student}/query` && options.method === 'POST') {
      return Response.json(queryResult || { results: pages, has_more: false, next_cursor: null });
    }
    const page = pages.find(item => url.pathname === `/v1/pages/${item.id}`);
    if (page && options.method === 'GET') return Response.json(page);
    throw new Error('Unexpected isolated Notion request');
  }));
});
afterEach(() => { local.close(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('independent student phone proof', () => {
  it('starts with scoped HttpOnly credentials and verifies ownership before any student lookup', async () => {
    const session = await anonymous(); expect(fetch).not.toHaveBeenCalled();
    expect(session.cookie).toContain('__Host-hanul_student=');
    const proof = await challenge(session); expect(fetch).not.toHaveBeenCalled();
    expect(sms).toHaveLength(1); expect(sms[0].to).toBe(PHONE);
    const row = local.sqlite.prepare('SELECT * FROM student_app_guest_challenges').get();
    expect(row.proof_hash).not.toContain(proof.code); expect(row.phone_hash).not.toContain(PHONE);
    const verified = await verify(session, proof); expect(verified.status).toBe(200);
    expect(await verified.json()).toEqual({ ok: true }); expect(verified.headers.get('Set-Cookie')).toMatch(/HttpOnly; SameSite=Lax; Secure/);
    expect(verified.headers.get('Set-Cookie')).not.toContain('_mode');
    const context = await (await send('/context', { session })).json();
    expect(context).toMatchObject({ allowed: true, authKind: 'student-otp', studentId: STUDENT, revision: 1, capabilities: { avatar: true } });
    expect(context).not.toHaveProperty('memberId'); expect(JSON.stringify(context)).not.toContain(TOKEN);
    for (const table of ['site_members', 'site_member_identities', 'site_student_links']) expect(local.sqlite.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n).toBe(0);
    const before = fetch.mock.calls.filter(([url]) => new URL(url).pathname.includes('/query')).length;
    expect((await send('/student', { session })).status).toBe(200);
    expect(fetch.mock.calls.filter(([url]) => new URL(url).pathname.includes('/query'))).toHaveLength(before);
  });
  it('uses the same request response and no student lookup for every syntactically valid number', async () => {
    pages = []; const session = await anonymous(), proof = await challenge(session);
    expect(proof).toMatchObject({ ok: true, expiresIn: 300, resendAfter: 60 }); expect(fetch).not.toHaveBeenCalled();
    const response = await verify(session, proof); expect(response.status).toBe(403);
    expect(JSON.stringify(await response.json())).not.toContain(PHONE);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM student_app_guest_sessions WHERE student_id IS NOT NULL').get().n).toBe(0);
  });
  it.each([
    ['duplicate number including an ungranted student', () => { pages.push(student(OTHER, '+82 10-1234-5678')); }],
    ['incomplete pagination', () => { queryResult = { results: pages, has_more: true, next_cursor: null }; }],
    ['unknown pagination status', () => { queryResult = { results: pages }; }],
    ['repeated student rows', () => { pages.push(student()); }],
    ['invalid stored phone format', () => { pages[0].properties.전화번호.phone_number = '01012345678x'; }],
  ])('fails closed for %s after phone proof', async (_name, prepare) => {
    prepare(); const session = await anonymous(), proof = await challenge(session), response = await verify(session, proof);
    expect(response.status).toBe(403); expect(response.headers.get('Set-Cookie')).toBeNull();
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM student_app_guest_sessions WHERE student_id IS NOT NULL').get().n).toBe(0);
  });
  it('walks every page and detects a second matching student outside the first page', async () => {
    let count = 0; notionHook = (url, options) => {
      if (!url.pathname.includes('/query')) return;
      count++; queryResult = count === 1 ? { results: pages, has_more: true, next_cursor: 'next-fixture-page' }
        : { results: [student(OTHER, '+821012345678')], has_more: false };
      if (count === 2) expect(JSON.parse(options.body).start_cursor).toBe('next-fixture-page');
    };
    const session = await anonymous(), proof = await challenge(session);
    expect((await verify(session, proof)).status).toBe(403); expect(count).toBe(2);
  });
  it('claims a challenge once under concurrent verification and rejects its replay', async () => {
    const session = await anonymous(), proof = await challenge(session);
    const results = await Promise.all([verify(session, proof), verify(session, proof)]);
    expect(results.map(item => item.status).sort()).toEqual([200, 401]);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM student_app_guest_sessions WHERE student_id IS NOT NULL').get().n).toBe(1);
    expect((await verify(session, proof)).status).not.toBe(200);
  });
  it('binds the OTP to its preauth session and limits incorrect guesses to five', async () => {
    const session = await anonymous(), other = await anonymous(), proof = await challenge(session);
    expect((await verify(other, proof)).status).toBe(400);
    const wrong = proof.code === '000000' ? '000001' : '000000';
    for (let attempt = 0; attempt < 5; attempt++) expect((await verify(session, { ...proof, code: wrong })).status).toBe(400);
    expect((await verify(session, proof)).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
    expect(local.sqlite.prepare('SELECT attempts FROM student_app_guest_challenges').get().attempts).toBe(5);
  });
  it('wires the isolated guest route to the existing signed SMS sender in the Worker', async () => {
    const session = await anonymous();
    fetch.mockImplementation(async (url, options) => {
      expect(url).toBe('https://api.solapi.com/messages/v4/send'); expect(options.redirect).toBe('manual');
      expect(JSON.parse(options.body).message.to).toBe(PHONE); return Response.json({ statusCode: '2000' });
    });
    const response = await worker.fetch(request('/auth/request-otp', { session, method: 'POST', body: { phone: PHONE } }), env, { waitUntil() {} });
    expect(response.status).toBe(200); expect(fetch).toHaveBeenCalledTimes(1); expect(sendSms).not.toHaveBeenCalled();
  });
  it.each(['failed', 'unknown', 'throw'])('does not retry or accept a provider %s delivery', async state => {
    sendSms.mockImplementation(async () => { if (state === 'throw') throw new Error('Private provider detail'); return { ok: false, state }; });
    const session = await anonymous(), response = await send('/auth/request-otp', { session, method: 'POST', body: { phone: PHONE } });
    expect(response.status).toBe(503); expect(sendSms).toHaveBeenCalledTimes(1);
    const row = local.sqlite.prepare('SELECT * FROM student_app_guest_challenges').get(); expect(row.consumed_at).not.toBeNull();
    expect((await verify(session, { challengeId: row.id, code: '000000' })).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled(); expect(await response.text()).not.toContain('Private');
  });
});

describe('student session boundaries and revocation', () => {
  it('rejects a partially authenticated row with NULL revision at the schema boundary', () => {
    expect(() => local.sqlite.prepare(`INSERT INTO student_app_guest_sessions(id,token_hash,csrf_hash,browser_id,student_id,phone_e164,phone_hash,reservation_hash,expires_at,created_at)
      VALUES('fixture','hash','csrf','browser',?,'+821012345678','phone-hash','reservation',9999999999,'fixture')`).run(STUDENT)).toThrow(/CHECK/);
  });
  it('rejects cross-origin, missing origin, foreign CSRF and unexpected JSON fields without SMS', async () => {
    const session = await anonymous(), other = await anonymous();
    for (const options of [{ origin: 'https://evil.invalid' }, { origin: null }, { csrf: false }, { headers: { 'X-CSRF-Token': other.csrf } }, { body: { phone: PHONE, studentId: OTHER } }]) {
      const response = await send('/auth/request-otp', { session, method: 'POST', body: { phone: PHONE }, ...options });
      expect([400, 403]).toContain(response.status);
    }
    expect(sendSms).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
    expect((await send('/auth/request-otp?phone=private', { session, method: 'POST', body: { phone: PHONE } })).status).toBe(400);
  });
  it('bounds actual streamed request bytes and refuses non-JSON content', async () => {
    const session = await anonymous();
    const invalid = await send('/auth/request-otp', { session, method: 'POST', body: { phone: PHONE }, headers: { 'Content-Type': 'text/plain' } });
    expect(invalid.status).toBe(400);
    let cancelled = false;
    const stream = new ReadableStream({ pull(controller) { controller.enqueue(new TextEncoder().encode('x'.repeat(8193))); }, cancel() { cancelled = true; } });
    const raw = new Request(`${ORIGIN}/api/site/student-app/auth/request-otp`, { method: 'POST', duplex: 'half', body: stream,
      headers: { Origin: ORIGIN, Cookie: session.cookie, 'X-CSRF-Token': session.csrf, 'X-Student-App-Auth': 'student-otp', 'Content-Type': 'application/json' } });
    expect((await handleSiteStudentAppRoutes(raw, env, {}, { sendPhoneSms: sendSms })).status).toBe(413);
    expect(cancelled).toBe(true); expect(sendSms).not.toHaveBeenCalled();
  });
  it('shares the website global SMS quota and per-number cooldown', async () => {
    env.SITE_PHONE_DAILY_LIMIT = '1'; const session = await anonymous(); await challenge(session);
    const response = await handleSiteAuthRoutes(new Request(`${ORIGIN}/api/site/session`, { headers: { Origin: ORIGIN } }), env);
    const site = jar(); site.accept(response); const csrf = (await response.json()).csrfToken;
    const limited = await handleSiteAuthRoutes(new Request(`${ORIGIN}/api/site/auth/phone/request`, { method: 'POST', body: JSON.stringify({ phone: '01087654321', purpose: 'signin' }),
      headers: { Origin: ORIGIN, Cookie: site.cookie, 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' } }), env, { sendPhoneSms: sendSms });
    expect(limited.status).toBe(429); expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0); expect((await limited.json()).retryAfter).toBeGreaterThan(0);
    expect(sendSms).toHaveBeenCalledTimes(1);
  });
  it('limits anonymous session creation with the existing shared per-IP allowance', async () => {
    const hash = await siteAuthHash(env.SITE_SESSION_SECRET, 'rate', `guest-session:${IP}`);
    local.sqlite.prepare('INSERT INTO site_auth_rate_limits(key_hash,count,expires_at) VALUES(?,120,?)').run(hash, Math.floor(Date.now() / 1000) + 3600);
    const response = await send('/session'); expect(response.status).toBe(429);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM student_app_guest_sessions').get().n).toBe(0);
  });
  it.each(['phone', 'reservation', 'revision', 'grant', 'sync-null'])('denies stale %s credentials, and issues only fresh preauth credentials for explicit retry', async change => {
    const session = await authenticated();
    if (change === 'phone') pages[0].properties.전화번호.phone_number = '01087654321';
    if (change === 'reservation') pages[0].properties['예약 코드'].rich_text[0].plain_text = 'IJKLMNOP5678';
    if (change === 'revision') local.sqlite.exec('UPDATE student_app_access SET revision=2');
    if (change === 'grant') local.sqlite.exec("UPDATE student_app_access SET allowed=0,revision=2,revoked_at='fixture',revoked_by='teacher'");
    if (change === 'sync-null') local.sqlite.prepare("INSERT INTO student_app_homework_sync(student_id,operation_id,requested_allowed,expected_revision,state,updated_at) VALUES(?,'fixture',1,1,'synced','fixture')").run(STUDENT);
    expect([401, 403]).toContain((await send('/student', { session })).status); expect(dispatch).not.toHaveBeenCalled();
    const bootstrap = await send('/session', { session }); expect(bootstrap.status).toBe(200);
    const data = await bootstrap.json(); expect(data).toMatchObject({ authenticated: false, studentScope: null }); expect(data.csrfToken).not.toBe(session.csrf);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM student_app_guest_sessions WHERE student_id IS NOT NULL AND revoked_at IS NULL').get().n).toBe(0);
  });
  it('rechecks a revoked grant after Notion awaits before dispatching a write', async () => {
    const session = await authenticated(); notionHook = () => local.sqlite.exec("UPDATE student_app_access SET allowed=0,revision=2,revoked_at='fixture',revoked_by='teacher'");
    expect((await send('/panda/action', { session, method: 'POST', body: { action: 'fixture' } })).status).toBe(403);
    expect(dispatch).not.toHaveBeenCalled();
  });
  it('does not issue a stale session when a grant changes during phone matching', async () => {
    const session = await anonymous(), proof = await challenge(session);
    notionHook = url => { if (url.pathname.includes('/query')) local.sqlite.exec("UPDATE student_app_access SET allowed=0,revision=2,revoked_at='fixture',revoked_by='teacher'"); };
    expect((await verify(session, proof)).status).toBe(403);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM student_app_guest_sessions WHERE student_id IS NOT NULL').get().n).toBe(0);
  });
  it('treats NULL sync evidence as a denial even when it changes immediately before session insertion', async () => {
    const session = await anonymous(), proof = await challenge(session);
    const batch = local.db.batch.bind(local.db);
    env.GAME_DB = { ...local.db, batch: async statements => {
      if (statements.length === 2) local.sqlite.prepare("INSERT INTO student_app_homework_sync(student_id,operation_id,requested_allowed,expected_revision,state,updated_at) VALUES(?,'fixture',1,1,'synced','fixture')").run(STUDENT);
      return batch(statements);
    } };
    expect((await verify(session, proof)).status).toBe(401);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM student_app_guest_sessions WHERE student_id IS NOT NULL').get().n).toBe(0);
  });
  it('allows a new proof after OFF then ON while keeping the old revision unusable', async () => {
    const session = await authenticated();
    local.sqlite.exec("UPDATE student_app_access SET allowed=0,revision=2,revoked_at='fixture',revoked_by='teacher'");
    expect((await send('/student', { session })).status).toBe(403);
    local.sqlite.exec('UPDATE student_app_access SET allowed=1,revision=3,revoked_at=NULL,revoked_by=NULL; UPDATE site_phone_send_cooldowns SET expires_at=0');
    expect((await send('/student', { session })).status).toBe(401);
    const bootstrap = await send('/session', { session }); session.csrf = (await bootstrap.json()).csrfToken;
    const proof = await challenge(session); expect((await verify(session, proof)).status).toBe(200);
    expect(await (await send('/context', { session })).json()).toMatchObject({ allowed: true, revision: 3 });
  });
  it('does not promote guest credentials or challenges into website members', async () => {
    const session = await anonymous(), proof = await challenge(session);
    const site = jar(), bootstrap = await handleSiteAuthRoutes(new Request(`${ORIGIN}/api/site/session`, { headers: { Origin: ORIGIN } }), env);
    site.accept(bootstrap); site.csrf = (await bootstrap.json()).csrfToken;
    const foreign = await handleSiteAuthRoutes(new Request(`${ORIGIN}/api/site/auth/phone/verify`, { method: 'POST', body: JSON.stringify({ challengeId: proof.challengeId, code: proof.code }),
      headers: { Origin: ORIGIN, Cookie: site.cookie, 'X-CSRF-Token': site.csrf, 'Content-Type': 'application/json' } }), env);
    expect(foreign.status).toBe(400); expect((await verify(session, proof)).status).toBe(200);
    expect((await send('/avatar', { session })).status).toBe(200);
    const copied = await handleSiteAuthRoutes(new Request(`${ORIGIN}/api/site/me`, { headers: { Origin: ORIGIN, Cookie: `__Host-hanul_site=${session.values.get('__Host-hanul_student')}` } }), env);
    expect(copied.status).toBe(401);
    for (const path of ['/api/site/me/avatar', '/api/site/shop-orders']) {
      const isolated = await worker.fetch(new Request(`${ORIGIN}${path}`, { headers: { Origin: ORIGIN, Cookie: session.cookie } }), env, { waitUntil() {} });
      expect(isolated.status).toBe(401);
    }
  });
  it('keeps an independent student grant usable without activating a linked website account', async () => {
    await websiteMember(jar(), 'suspended');
    const session = await authenticated();
    expect(await (await send('/context', { session })).json()).toMatchObject({ allowed: true, authKind: 'student-otp' });
    expect(local.sqlite.prepare('SELECT status FROM site_members').get().status).toBe('suspended');
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_members').get().n).toBe(1);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_student_links').get().n).toBe(1);
  });
  it('preserves member clients without a mode header and labels denied member contexts', async () => {
    const { session } = await websiteMember();
    const context = await (await send('/context', { session, mode: null })).json(); expect(context).toMatchObject({ allowed: true, authKind: 'member', capabilities: { avatar: true } });
    const bootstrap = await (await send('/session', { session, mode: null })).json(); expect(bootstrap).toMatchObject({ authKind: 'member', authenticated: true, csrfToken: session.memberCsrf });
    local.sqlite.exec("UPDATE site_members SET status='suspended'");
    const denied = await send('/context', { session, mode: null }); expect([401, 403]).toContain(denied.status); expect(await denied.json()).toMatchObject({ authKind: 'member' });
  });
  it('keeps guest logout selected even while a valid member cookie coexists', async () => {
    const session = await authenticated(); await websiteMember(session);
    expect((await send('/logout', { session, method: 'POST', body: {} })).status).toBe(200);
    const response = await send('/context', { session, mode: null }); expect(await response.json()).toMatchObject({ allowed: false, authKind: 'student-otp', reason: 'login_required' });
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_sessions WHERE member_id IS NOT NULL AND revoked_at IS NULL').get().n).toBe(1);
  });
  it('requires explicit selection and blocks old automatic contexts from switching the current student', async () => {
    const session = await authenticated(); await websiteMember(session);
    const selected = await send('/context?select=1', { session, mode: 'member' }); expect(selected.status).toBe(200);
    expect((await selected.json()).authKind).toBe('member');
    const stale = await send('/context', { session }); expect(stale.status).toBe(403); expect(stale.headers.get('Set-Cookie')).toBeNull();
    expect(session.values.get('__Host-hanul_student_mode')).toBe('member');
  });
  it('does not resurrect a late guest verification after member selection', async () => {
    const session = await anonymous(), proof = await challenge(session); await websiteMember(session);
    let release, entered; const waiting = new Promise(resolve => { entered = resolve; }), barrier = new Promise(resolve => { release = resolve; });
    notionHook = async url => { if (url.pathname.includes('/query')) { entered(); await barrier; } };
    const pending = verify(session, proof); await waiting;
    const selected = await send('/context?select=1', { session, mode: 'member' }); expect(selected.status).toBe(200);
    release(); const response = await pending; expect(response.status).toBe(401); expect(response.headers.get('Set-Cookie')).toBeNull();
    expect(session.values.get('__Host-hanul_student_mode')).toBe('member');
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM student_app_guest_sessions WHERE student_id IS NOT NULL AND revoked_at IS NULL').get().n).toBe(0);
  });
  it('does not resurrect verification after a guest logout while phone lookup is pending', async () => {
    const session = await anonymous(), proof = await challenge(session);
    let release, entered; const waiting = new Promise(resolve => { entered = resolve; }), barrier = new Promise(resolve => { release = resolve; });
    notionHook = async url => { if (url.pathname.includes('/query')) { entered(); await barrier; } };
    const pending = verify(session, proof); await waiting;
    expect((await send('/logout', { session, method: 'POST', body: {} })).status).toBe(200);
    release(); const response = await pending; expect(response.status).toBe(401); expect(response.headers.get('Set-Cookie')).toBeNull();
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM student_app_guest_sessions WHERE student_id IS NOT NULL AND revoked_at IS NULL').get().n).toBe(0);
  });
  it('cleans expired anonymous sessions and challenges without touching student grants', async () => {
    const session = await anonymous(); await challenge(session);
    local.sqlite.exec('UPDATE student_app_guest_sessions SET expires_at=0; UPDATE student_app_guest_challenges SET expires_at=0');
    await cleanupStudentGuestAuthState(env);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM student_app_guest_sessions').get().n).toBe(0);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM student_app_guest_challenges').get().n).toBe(0);
    expect(local.sqlite.prepare('SELECT allowed,revision FROM student_app_access').get()).toMatchObject({ allowed: 1, revision: 1 });
  });
});
