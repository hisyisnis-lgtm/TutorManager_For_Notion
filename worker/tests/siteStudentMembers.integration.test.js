import { teacherSession } from './helpers/teacherSessionFixture.js';
import { readFileSync } from 'node:fs';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.js';
import { signTypedToken } from '../lib/auth.js';
import { SITE_LEDGER_DATABASES } from '../lib/siteNotionSync.js';
import { readStudentAppAccess, writeStudentAppAccess } from '../lib/studentAppAccess.js';
import { linkSiteStudentMember } from '../lib/siteStudentMembers.js';
import { siteD1 } from './helpers/siteD1.js';
import { fixturePhoneEnvironment, verifiedSignupPhone } from './helpers/siteSignupPhone.js';

const ORIGIN = 'http://localhost:4323', TEACHER_ORIGIN = 'http://localhost:5173';
const STUDENT = '11111111-1111-4111-8111-111111111111', OTHER = '22222222-2222-4222-8222-222222222222';
const PASSWORD = 'Synthetic-student-member42', TOKEN = 'ABCDEFGH1234';
const compact = id => id.replaceAll('-', '').toLowerCase();
const cookie = response => response.headers.get('Set-Cookie')?.split(';')[0];
let local, env, teacher, mail, pages, createCount, queryCount, loseCreateResponse, createBarrier, loseVipResponse, vipWrites, loseGenderResponse, genderWrites;
const ctx = { waitUntil: promise => promise.catch(() => {}) };
const send = (path, { method = 'GET', body, session, admin = false, authorization, headers = {}, origin } = {}) => worker.fetch(new Request(`${ORIGIN}/api/site${path}`, {
  method, headers: { Origin: origin || (admin ? TEACHER_ORIGIN : ORIGIN), 'CF-Connecting-IP': '198.51.100.113',
    ...(session?.cookie ? { Cookie: session.cookie } : {}), ...(session?.csrfToken ? { 'X-CSRF-Token': session.csrfToken } : {}),
    ...(admin ? { Authorization: `Bearer ${teacher}` } : {}), ...(authorization ? { Authorization: authorization } : {}),
    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
}), env, ctx);
const list = (query = '', options = {}) => send(`/admin/student-members${query}`, { admin: true, ...options });
const approve = (id, body, options = {}) => send(`/admin/student-members/${id}/approve`, { admin: true, method: 'POST', body, ...options });
function studentPage(id = STUDENT, code = TOKEN) {
  return { object: 'page', id, parent: { database_id: SITE_LEDGER_DATABASES.student }, properties: {
    이름: { title: [{ text: { content: '기존 학생' } }] }, '예약 코드': { rich_text: [{ text: { content: code } }] },
    성별: { type: 'select', select: null },
    상태: { select: { name: '🟡 일시중단' } }, VIP: { id: 'D%3D%7DP', type: 'checkbox', checkbox: true }, '잔여 시간 회차': { formula: { number: 8 } },
  } };
}
function seedMember({ status = 'active', name = '김회원', provider = 'kakao', terms = '2026-10-15', privacy = '2026-10-15',
  createdAt = '2026-10-15T03:00:00.000Z', email = 'member@fixture.invalid', phone = '01012345678', gender = null } = {}) {
  const id = crypto.randomUUID();
  local.sqlite.prepare(`INSERT INTO site_members(id,status,name,nickname,email,phone,provider,provider_subject,member_code,customer_key,
    terms_accepted_at,privacy_accepted_at,created_at,updated_at,gender) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(id, status, name, name, email, phone, provider, crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID(), terms, privacy, createdAt, createdAt, gender);
  return id;
}
async function memberSession(id) {
  const response = await send('/session'), session = { cookie: cookie(response), ...(await response.json()) };
  const row = local.sqlite.prepare('SELECT id FROM site_sessions ORDER BY created_at DESC,rowid DESC LIMIT 1').get();
  local.sqlite.prepare('UPDATE site_sessions SET member_id=? WHERE id=?').run(id, row.id);
  return session;
}
async function administratorSession() {
  const started = await send('/admin/session'), anonymous = { cookie: cookie(started), ...(await started.json()) };
  const entered = await send('/admin/auth/login', { method: 'POST', session: anonymous, body: { password: PASSWORD } });
  expect(entered.status).toBe(200);
  return { cookie: cookie(entered), ...(await entered.json()) };
}
async function signup(gender) {
  const initial = await send('/session'), session = { cookie: cookie(initial), ...(await initial.json()) };
  const requested = await send('/auth/email/request', { method: 'POST', session, body: { email: 'signup@fixture.invalid' } });
  expect(requested.status).toBe(200);
  const verified = await send('/auth/email/verify', { method: 'POST', session, body: {
    challengeId: (await requested.json()).challengeId, code: mail.at(-1).text.match(/\b\d{6}\b/)[0],
  } });
  expect(verified.status).toBe(200);
  const phoneProof = await verifiedSignupPhone({ env, session, phone: '01098765432' });
  const response = await send('/auth/signup', { method: 'POST', session, body: {
    registrationToken: (await verified.json()).registrationToken, ...phoneProof, password: PASSWORD, passwordConfirm: PASSWORD,
    name: '홍가입', nickname: '가입자', termsAccepted: true, privacyAccepted: true, gender,
  } });
  expect(response.status).toBe(201);
  return { cookie: cookie(response), ...(await response.json()) };
}
beforeEach(async () => {
  local = siteD1({ signupPhoneAuth: true });
  for (const migration of ['0011_student_app_access.sql', '0014_site_admin_sessions.sql']) {
    local.sqlite.exec(readFileSync(new URL(`../migrations/${migration}`, import.meta.url), 'utf8'));
  }
  env = fixturePhoneEnvironment({ GAME_DB: local.db, SITE_ENVIRONMENT: 'development', SITE_ORIGIN: ORIGIN, STAFF_MFA_REQUIRED: 'false',
    SITE_SESSION_SECRET: 'synthetic-student-site-session-secret32', SITE_PASSWORD_SECRET: 'synthetic-student-password-pepper-32',
    JWT_SECRET: 'synthetic-student-teacher-secret', SITE_ADMIN_ENABLED: 'true', AUTH_PASSWORD: PASSWORD,
    SITE_EMAIL_FROM: 'sender@fixture.invalid', SITE_EMAIL: { send: async message => { mail.push(message); return { messageId: 'fixture' }; } },
    NOTION_TOKEN: 'synthetic-notion-only' });
  teacher = await teacherSession(env, 600);
  mail = []; pages = new Map([[compact(STUDENT), studentPage()], [compact(OTHER), studentPage(OTHER, 'IJKLMNOP5678')]]);
  createCount = 0; queryCount = 0; loseCreateResponse = false; createBarrier = null; loseVipResponse = false; vipWrites = []; loseGenderResponse = false; genderWrites = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async (raw, options = {}) => {
    const url = new URL(raw), method = options.method || 'GET';
    if (url.origin !== 'https://api.notion.com') throw new Error('External network denied');
    if (url.pathname === '/v1/pages' && method === 'POST') {
      createCount++;
      if (createBarrier) await createBarrier;
      const input = JSON.parse(options.body), id = crypto.randomUUID();
      const page = { object: 'page', id, parent: input.parent, properties: { ...input.properties, VIP: { id: 'D%3D%7DP', type: 'checkbox', ...input.properties.VIP } } };
      pages.set(compact(id), page);
      if (loseCreateResponse) throw new Error('Synthetic Notion response lost after creation');
      return Response.json(page);
    }
    if (url.pathname === `/v1/databases/${SITE_LEDGER_DATABASES.student}/query` && method === 'POST') {
      queryCount++;
      const input = JSON.parse(options.body);
      if (input.filter.property === '이름') return Response.json({ results: [...pages.values()].slice(0, input.page_size) });
      const code = input.filter.rich_text.equals;
      const results = [...pages.values()].filter(page => (page.properties['예약 코드']?.rich_text || []).map(part => part.plain_text ?? part.text?.content ?? '').join('') === code);
      return Response.json({ results: results.slice(0, 2), has_more: results.length > 2 });
    }
    const match = url.pathname.match(/^\/v1\/pages\/([^/]+)$/);
    if (match && method === 'PATCH' && pages.has(compact(match[1]))) {
      const properties = JSON.parse(options.body).properties;
      if (properties.VIP) {
        const target = properties.VIP.checkbox; vipWrites.push(target);
        pages.get(compact(match[1])).properties.VIP.checkbox = target;
        if (loseVipResponse) throw new Error('Synthetic VIP response lost');
      }
      if (properties.성별) {
        genderWrites.push(properties.성별.select.name);
        pages.get(compact(match[1])).properties.성별 = properties.성별;
        if (loseGenderResponse) throw new Error('Synthetic gender response lost');
      }
      return Response.json(pages.get(compact(match[1])));
    }
    if (match && method === 'GET') return pages.has(compact(match[1])) ? Response.json(pages.get(compact(match[1]))) : Response.json({ object: 'error' }, { status: 404 });
    throw new Error('Unexpected isolated Notion path');
  }));
});
afterEach(() => { local.close(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('one common member account with explicit teacher approval', () => {
  it('adds completed signup to the teacher list without Notion and denies the student app until approval', async () => {
    const session = await signup();
    expect(fetch).not.toHaveBeenCalled();
    const data = await (await list()).json();
    expect(data.members).toHaveLength(1);
    expect(data.members[0]).toMatchObject({ id: session.member.id, name: '홍가입', email: 'signup@fixture.invalid', provider: 'email', enrollment: null });
    expect(JSON.stringify(data)).not.toMatch(/password|hash|customerKey|memberCode|registrationToken/i);
    expect(await (await send('/student-app/context', { session })).json()).toEqual({ allowed: false, authKind: 'member', reason: 'not_linked' });
    const input = { mode: 'new', idempotencyKey: crypto.randomUUID() }, response = await approve(session.member.id, input);
    expect(response.status).toBe(200);
    const granted = await response.json();
    expect(granted.access).toMatchObject({ allowed: true, revision: 1 });
    expect(createCount).toBe(1);
    const page = pages.get(granted.studentId);
    expect(page.properties.이름.title[0].text.content).toBe('홍가입');
    expect(page.properties['예약 코드'].rich_text[0].text.content).toMatch(/^[A-Z0-9]{12}$/);
    expect(page.properties.전화번호.phone_number).toBe('01098765432');
    expect(page.properties.이메일.email).toBe('signup@fixture.invalid');
    expect(page.properties.VIP).toMatchObject({ type: 'checkbox', checkbox: true });
    expect(await (await send('/student-app/context', { session })).json()).toMatchObject({ allowed: true, memberId: session.member.id, studentId: granted.studentId, revision: 1 });
    expect((await (await list()).json()).members).toEqual([]);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_orders').get().n).toBe(0);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM student_app_access_events').get().n).toBe(1);
    await writeStudentAppAccess(env, granted.studentId, { allowed: false, expectedRevision: 1 });
    expect(await (await send('/student-app/context', { session })).json()).toEqual({ allowed: false, authKind: 'member', reason: 'not_provided' });
    const retry = await approve(session.member.id, input);
    expect(retry.status).toBe(409); expect((await retry.json()).code).toBe('access_revision_changed');
    expect(await readStudentAppAccess(env, granted.studentId)).toMatchObject({ allowed: false, revision: 2 });
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM student_app_access_events').get().n).toBe(2);
    expect(createCount).toBe(1);
  }, 20_000);
  it('requires teacher JWT even when the request has a real website administrator session', async () => {
    const id = seedMember(), session = await memberSession(id), body = { mode: 'new', idempotencyKey: crypto.randomUUID() };
    expect((await list('', { admin: false })).status).toBe(401);
    expect((await list('', { admin: false, session })).status).toBe(401);
    const administrator = await administratorSession();
    expect((await list('', { admin: false, session: administrator })).status).toBe(401);
    expect((await approve(id, body, { admin: false, session: administrator })).status).toBe(401);
    const game = await signTypedToken(env.JWT_SECRET, 'game', 'fixture-game-user', 600);
    expect((await list('', { admin: false, authorization: `Bearer ${game}` })).status).toBe(401);
    expect((await approve(id, body, { admin: false, session })).status).toBe(401);
    expect(fetch).not.toHaveBeenCalled(); expect(createCount).toBe(0);
  });
  it('lists only complete active unlinked accounts, with bounded stable pagination and escaped search', async () => {
    const visible = [seedMember({ name: '김회원가' }), seedMember({ name: '김회원나', provider: 'google' }), seedMember({ name: '다른회원' })];
    seedMember({ status: 'pending' }); seedMember({ status: 'suspended' }); seedMember({ status: 'withdrawn' });
    seedMember({ name: '' }); seedMember({ terms: null }); seedMember({ privacy: null });
    seedMember({ terms: '' }); seedMember({ privacy: '' });
    const linked = seedMember(); await linkSiteStudentMember(env, linked, STUDENT);
    const all = [];
    let cursor = '';
    do {
      const response = await list(`?limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      expect(response.status).toBe(200);
      const data = await response.json(); all.push(...data.members.map(row => row.id)); cursor = data.nextCursor;
    } while (cursor);
    expect(all).toEqual([...visible].sort().reverse());
    expect((await (await list('?query=김회원')).json()).members).toHaveLength(2);
    expect((await (await list('?query=%25%25')).json()).members).toHaveLength(0);
    for (const query of ['?limit=101', '?limit=-1', '?limit=foo', '?query=x', '?cursor=invalid']) expect((await list(query)).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('blocks incomplete and suspended member approval without creating a teaching record', async () => {
    for (const id of [seedMember({ status: 'pending' }), seedMember({ privacy: null }), seedMember({ status: 'suspended' })]) {
      const response = await approve(id, { mode: 'new', idempotencyKey: crypto.randomUUID() });
      expect(response.status).toBe(404); expect((await response.json()).code).toBe('member_unavailable');
    }
    expect(fetch).not.toHaveBeenCalled(); expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_student_enrollments').get().n).toBe(0);
  });
});

describe('website administrator member linking and student-app permission', () => {
  const linkPath = id => `/admin/members/${id}/student-link`;
  const accessPath = studentId => `/admin/student-app/access/${studentId}`;

  it('limits roster contact data to eligible member linking requests and safe matching students', async () => {
    const id = seedMember(), member = await memberSession(id), admin = await administratorSession();
    expect((await send(linkPath(id), { session: member })).status).toBe(401);
    expect((await send(linkPath(id), { session: admin, origin: TEACHER_ORIGIN })).status).toBe(403);
    expect((await send(linkPath(seedMember({ status: 'pending' })), { session: admin })).status).toBe(404);
    expect((await send(`${linkPath(id)}?query=x`, { session: admin })).status).toBe(400);
    const initial = await send(linkPath(id), { session: admin });
    expect(initial.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await initial.json()).toEqual({ member: { id, name: '김회원', phone: '01012345678', email: 'member@fixture.invalid' },
      student: null, verified: false, candidates: [] });
    expect(queryCount).toBe(0);

    await linkSiteStudentMember(env, seedMember(), OTHER);
    const candidate = pages.get(compact(STUDENT));
    candidate.id = compact(STUDENT).toUpperCase();
    candidate.properties.전화번호 = { phone_number: '01011112222' };
    candidate.properties.이메일 = { email: 'student@fixture.invalid' };
    for (const props of [{ archived: true }, { in_trash: true }, { parent: { database_id: SITE_LEDGER_DATABASES.payment } }]) {
      const fixtureId = crypto.randomUUID();
      pages.set(compact(fixtureId), Object.assign(studentPage(fixtureId), props));
    }
    const response = await send(`${linkPath(id)}?query=${encodeURIComponent('기존 학생')}`, { session: admin });
    expect(response.status).toBe(200);
    expect((await response.json()).candidates).toEqual([{ id: STUDENT, name: '기존 학생', phone: '01011112222', email: 'student@fixture.invalid' }]);
    const queryCall = fetch.mock.calls.find(([url]) => new URL(url).pathname.endsWith('/query'));
    expect(JSON.parse(queryCall[1].body)).toEqual({ filter: { property: '이름', title: { contains: '기존 학생' } }, page_size: 15 });
  });

  it('confirms an existing link without granting access, then allows only a separate same-origin CSRF-verified permission change', async () => {
    const id = seedMember(), admin = await administratorSession();
    local.sqlite.prepare("INSERT INTO site_student_links VALUES(?,?,'2026-10-14','legacy')").run(id, compact(STUDENT));
    const readLink = () => send(linkPath(id), { session: admin });
    expect(await (await readLink()).json()).toMatchObject({ student: { id: STUDENT }, verified: false });
    expect((await send(accessPath(STUDENT), { session: admin })).status).toBe(409);
    const post = (studentId, session = admin) => send(linkPath(id), { method: 'POST', session, body: { studentId } });
    expect((await post(STUDENT, { cookie: admin.cookie })).status).toBe(403);
    expect((await post(OTHER)).status).toBe(409);
    expect(await (await post(STUDENT)).json()).toEqual({ ok: true });
    expect(await (await readLink()).json()).toMatchObject({ student: { id: STUDENT }, verified: true });
    expect(vipWrites).toEqual([]);
    expect(await readStudentAppAccess(env, STUDENT)).toMatchObject({ allowed: false, revision: 0 });
    expect((await send(accessPath(OTHER), { admin: true })).status).toBe(200);
    expect((await send(accessPath(OTHER), { session: admin })).status).toBe(409);
    const put = (allowed, expectedRevision, { session = admin, expectedMemberId = id } = {}) => send(accessPath(STUDENT), {
      method: 'PUT', body: { allowed, expectedRevision, expectedMemberId }, session,
    });
    expect((await put(true, 0, { session: { cookie: admin.cookie } })).status).toBe(403);
    const wrongOwner = await put(true, 0, { expectedMemberId: seedMember() });
    expect(wrongOwner.status).toBe(409);
    expect((await wrongOwner.json()).code).toBe('verified_student_link_required');
    expect((await send(accessPath(STUDENT), { method: 'PUT', body: { allowed: true, expectedRevision: 0 }, session: admin })).status).toBe(400);
    expect((await send(accessPath(STUDENT), { method: 'PUT', body: { allowed: true, expectedRevision: 0, expectedMemberId: id }, admin: true })).status).toBe(400);
    expect(await (await put(true, 0)).json()).toMatchObject({ access: { allowed: true, revision: 1 }, sync: { ready: true } });
    expect(await (await put(false, 1)).json()).toMatchObject({ access: { allowed: false, revision: 2 }, sync: { ready: true } });
    expect(await (await readLink()).json()).toMatchObject({ student: { id: STUDENT }, verified: true });
    pages.delete(compact(STUDENT));
    expect((await readLink()).status).toBe(503);
  });

  it('rejects a grant if another account claims the same student while the Notion permission is being confirmed', async () => {
    const id = seedMember(), other = seedMember(), admin = await administratorSession();
    await linkSiteStudentMember(env, id, STUDENT);
    pages.get(compact(STUDENT)).properties.VIP.checkbox = false;
    const original = fetch.getMockImplementation();
    fetch.mockImplementation(async (raw, options) => {
      const response = await original(raw, options);
      if (options.method === 'PATCH' && JSON.parse(options.body).properties.VIP.checkbox === true) {
        local.sqlite.prepare("INSERT INTO site_student_links VALUES(?,?,'2026-10-14','teacher')").run(other, compact(STUDENT));
      }
      return response;
    });
    const result = await send(accessPath(STUDENT), { method: 'PUT', body: { allowed: true, expectedRevision: 0, expectedMemberId: id }, session: admin });
    expect(result.status).toBe(409);
    expect((await result.json()).code).toBe('verified_student_link_required');
    expect(await readStudentAppAccess(env, STUDENT)).toMatchObject({ allowed: false, revision: 0 });
    expect(local.sqlite.prepare('SELECT count(*) AS count FROM student_app_access_events').get().count).toBe(0);
    expect(pages.get(compact(STUDENT)).properties.VIP.checkbox).toBe(false);
  });
});

describe('safe existing student attachment and identity claims', () => {
  it('connects an existing student and preserves all Notion history and fields', async () => {
    const id = seedMember(), before = structuredClone([...pages.values()]);
    const input = { mode: 'existing', studentId: STUDENT.toUpperCase(), idempotencyKey: crypto.randomUUID() };
    const response = await approve(id, input); expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ studentId: compact(STUDENT), access: { allowed: true, revision: 1 } });
    expect([...pages.values()]).toEqual(before); expect(createCount).toBe(0);
    expect((await approve(id, input)).status).toBe(200);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM student_app_access_events').get().n).toBe(1);
    expect((await approve(id, { ...input, idempotencyKey: crypto.randomUUID() })).status).toBe(409);
    expect((await approve(id, { ...input, studentId: OTHER })).status).toBe(409);
  });
  it('does not falsely grant existing students with no valid reservation code or an archived/foreign page', async () => {
    for (const change of [page => { page.properties['예약 코드'].rich_text = []; }, page => { page.archived = true; }, page => { page.parent.database_id = SITE_LEDGER_DATABASES.payment; }]) {
      pages.set(compact(STUDENT), studentPage()); change(pages.get(compact(STUDENT)));
      const id = seedMember(), response = await approve(id, { mode: 'existing', studentId: STUDENT, idempotencyKey: crypto.randomUUID() });
      expect([409, 503]).toContain(response.status);
      expect((await response.json()).canChangeSelection).toBe(true);
      expect(local.sqlite.prepare('SELECT * FROM site_student_links WHERE member_id=?').get(id)).toBeUndefined();
      expect(local.sqlite.prepare('SELECT * FROM site_student_enrollments WHERE member_id=?').get(id)).toBeUndefined();
      expect(await readStudentAppAccess(env, STUDENT)).toMatchObject({ allowed: false, revision: 0 });
    }
    expect(createCount).toBe(0);
  });
  it('rejects normalized duplicate links across new and old routes without reassignment', async () => {
    const owner = seedMember(), other = seedMember();
    await linkSiteStudentMember(env, owner, STUDENT.toUpperCase());
    const response = await approve(other, { mode: 'existing', studentId: compact(STUDENT), idempotencyKey: crypto.randomUUID() });
    expect(response.status).toBe(409); expect(await response.json()).toMatchObject({ code: 'student_already_linked', canChangeSelection: true });
    const manual = await send(`/admin/members/${other}/student-link`, { admin: true, method: 'POST', body: { studentId: STUDENT } });
    expect(manual.status).toBe(409);
    const reassigned = await send(`/admin/members/${owner}/student-link`, { admin: true, method: 'POST', body: { studentId: OTHER } });
    expect(reassigned.status).toBe(409);
    expect(compact(local.sqlite.prepare('SELECT student_id FROM site_student_links WHERE member_id=?').get(owner).student_id)).toBe(compact(STUDENT));
    expect(await readStudentAppAccess(env, STUDENT)).toMatchObject({ revision: 0 });
  });
  it('protects simultaneous legacy/new link attempts with one atomic owner', async () => {
    const first = seedMember(), second = seedMember();
    const results = await Promise.allSettled([linkSiteStudentMember(env, first, STUDENT), linkSiteStudentMember(env, second, compact(STUDENT))]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_student_links').get().n).toBe(1);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_student_identity_claims').get().n).toBe(1);
  });
  it('keeps ambiguous legacy duplicates intact and blocks a new claimant instead of failing migration', async () => {
    const first = seedMember(), second = seedMember();
    const insert = local.sqlite.prepare("INSERT INTO site_student_links(member_id,student_id,verified_at,verified_by) VALUES(?,?,?,'teacher')");
    insert.run(first, STUDENT, '2026-10-14'); insert.run(second, compact(STUDENT).toUpperCase(), '2026-10-14');
    expect(() => local.sqlite.exec(readFileSync(new URL('../migrations/0025_site_student_members.sql', import.meta.url), 'utf8'))).not.toThrow();
    await expect(linkSiteStudentMember(env, first, STUDENT)).rejects.toMatchObject({ code: 'student_already_linked' });
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_student_links').get().n).toBe(2);
    expect(await readStudentAppAccess(env, STUDENT)).toMatchObject({ allowed: false });
  });
});

describe('at most once Notion provisioning and resumable teacher approval', () => {
  it('resumes a saved existing-student selection after a lookup fails and the teacher reloads the queue', async () => {
    const id = seedMember(), input = { mode: 'existing', studentId: STUDENT, idempotencyKey: crypto.randomUUID() };
    const original = fetch.getMockImplementation(); let lookups = 0;
    fetch.mockImplementation(async (raw, options) => {
      if (new URL(raw).pathname === `/v1/pages/${compact(STUDENT)}` && (!options?.method || options.method === 'GET')
        && ++lookups === 2) throw new Error('Synthetic Notion temporary failure');
      return original(raw, options);
    });
    const failed = await approve(id, input); expect(failed.status).toBe(503);
    const stored = local.sqlite.prepare('SELECT * FROM site_student_enrollments WHERE member_id=?').get(id);
    expect(stored).toMatchObject({ state: 'pending', student_id: null, target_student_id: compact(STUDENT) });
    const queued = (await (await list()).json()).members.find(member => member.id === id);
    expect(queued.enrollment).toEqual({ state: 'pending', mode: 'existing', studentId: compact(STUDENT), idempotencyKey: input.idempotencyKey });
    const resumed = await approve(id, { mode: queued.enrollment.mode, studentId: queued.enrollment.studentId,
      idempotencyKey: queued.enrollment.idempotencyKey });
    expect(resumed.status).toBe(200);
    expect(await resumed.json()).toMatchObject({ studentId: compact(STUDENT), access: { allowed: true, revision: 1 } });
    expect(createCount).toBe(0);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM student_app_access_events').get().n).toBe(1);
    expect((await (await list()).json()).members.some(member => member.id === id)).toBe(false);
  });
  it('keeps a linked but unfinished approval in the queue and resumes VIP confirmation with the same key', async () => {
    const id = seedMember(), input = { mode: 'new', idempotencyKey: crypto.randomUUID() };
    loseVipResponse = true;
    const pending = await approve(id, input);
    expect(pending.status).toBe(503);
    expect(await pending.json()).toMatchObject({ code: 'student_app_sync_unknown', access: { allowed: false, revision: 0 }, sync: { state: 'unknown', ready: false } });
    const linked = local.sqlite.prepare('SELECT student_id FROM site_student_links WHERE member_id=?').get(id);
    expect(linked).toBeTruthy();
    const queued = (await (await list()).json()).members.find(member => member.id === id);
    expect(queued.enrollment).toMatchObject({ state: 'linked', studentId: linked.student_id, idempotencyKey: input.idempotencyKey });
    loseVipResponse = false;
    const resumed = await approve(id, input); expect(resumed.status).toBe(200);
    expect(await resumed.json()).toMatchObject({ studentId: linked.student_id, access: { allowed: true, revision: 1 },
      sync: { state: 'synced', ready: true, homeworkEnabled: true } });
    expect(createCount).toBe(1); expect(vipWrites).toEqual([true]);
    expect((await (await list()).json()).members.some(member => member.id === id)).toBe(false);
  });
  it('checks VIP again when replaying an already completed approval without duplicating the grant', async () => {
    const id = seedMember(), input = { mode: 'new', idempotencyKey: crypto.randomUUID() };
    const first = await approve(id, input); expect(first.status).toBe(200);
    const approved = await first.json();
    pages.get(approved.studentId).properties.VIP.checkbox = false;
    const replay = await approve(id, input); expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ access: { allowed: true, revision: 1 }, sync: { state: 'synced', ready: true, homeworkEnabled: true } });
    expect(createCount).toBe(1); expect(vipWrites).toEqual([true, true]);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM student_app_access_events').get().n).toBe(1);
  });
  it('deduplicates concurrent approval and subsequent clicks without a second Notion create or grant', async () => {
    const id = seedMember(), input = { mode: 'new', idempotencyKey: crypto.randomUUID() };
    let release;
    createBarrier = new Promise(resolve => { release = resolve; });
    const first = approve(id, input);
    await vi.waitFor(() => expect(createCount).toBe(1));
    const duplicate = await approve(id, input);
    expect(duplicate.status).toBe(409); expect((await duplicate.json()).code).toBe('enrollment_in_progress');
    expect(createCount).toBe(1); release();
    expect((await first).status).toBe(200);
    expect((await approve(id, input)).status).toBe(200);
    expect(createCount).toBe(1); expect(local.sqlite.prepare('SELECT COUNT(*) n FROM student_app_access_events').get().n).toBe(1);
    expect((await approve(id, { ...input, idempotencyKey: crypto.randomUUID() })).status).toBe(409);
    expect((await approve(id, { mode: 'existing', studentId: OTHER, idempotencyKey: input.idempotencyKey })).status).toBe(409);
  });
  it('recovers a lost create response only by its persisted reservation code', async () => {
    const id = seedMember(), input = { mode: 'new', idempotencyKey: crypto.randomUUID() };
    loseCreateResponse = true;
    const response = await approve(id, input);
    expect(response.status).toBe(409); expect((await response.json()).code).toBe('enrollment_unknown');
    const queued = (await (await list()).json()).members[0];
    expect(queued.enrollment).toMatchObject({ state: 'unknown', mode: 'new', studentId: null, idempotencyKey: input.idempotencyKey });
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_student_links').get().n).toBe(0);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM student_app_access').get().n).toBe(0);
    const recovered = await approve(id, input);
    expect(recovered.status).toBe(200); expect((await recovered.json()).access.allowed).toBe(true);
    expect(createCount).toBe(1); expect(queryCount).toBe(1);
  });
  it('keeps an unresolvable or ambiguous creation closed to retrying POST /pages', async () => {
    const id = seedMember(), input = { mode: 'new', idempotencyKey: crypto.randomUUID() };
    loseCreateResponse = true; await approve(id, input);
    const created = [...pages.values()].find(page => ![compact(STUDENT), compact(OTHER)].includes(compact(page.id)));
    pages.delete(compact(created.id));
    for (let i = 0; i < 2; i++) {
      const response = await approve(id, input); expect(response.status).toBe(409); expect((await response.json()).code).toBe('enrollment_unknown');
    }
    pages.set(compact(created.id), created); const duplicate = { ...created, id: crypto.randomUUID() }; pages.set(compact(duplicate.id), duplicate);
    expect((await approve(id, input)).status).toBe(409);
    expect(createCount).toBe(1); expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_student_links').get().n).toBe(0);
  });
  it('reports a stale in-flight operation as unknown without starting another create', async () => {
    const id = seedMember(), input = { mode: 'new', idempotencyKey: crypto.randomUUID() };
    loseCreateResponse = true; await approve(id, input);
    const created = [...pages.values()].find(page => ![compact(STUDENT), compact(OTHER)].includes(compact(page.id)));
    pages.delete(compact(created.id));
    local.sqlite.prepare("UPDATE site_student_enrollments SET state='creating',updated_at='2020-01-01T00:00:00.000Z' WHERE member_id=?").run(id);
    const response = await approve(id, input);
    expect(response.status).toBe(409); expect((await response.json()).code).toBe('enrollment_unknown');
    expect(local.sqlite.prepare('SELECT state FROM site_student_enrollments WHERE member_id=?').get(id).state).toBe('unknown');
    expect(createCount).toBe(1);
  });
  it('blocks an old manual route from replacing the identity during new provisioning', async () => {
    const id = seedMember(), input = { mode: 'new', idempotencyKey: crypto.randomUUID() };
    let release; createBarrier = new Promise(resolve => { release = resolve; });
    const first = approve(id, input); await vi.waitFor(() => expect(createCount).toBe(1));
    const manual = await send(`/admin/members/${id}/student-link`, { admin: true, method: 'POST', body: { studentId: OTHER } });
    expect(manual.status).toBe(409); expect((await manual.json()).code).toBe('enrollment_in_progress');
    release(); expect((await first).status).toBe(200);
    expect(local.sqlite.prepare('SELECT student_id FROM site_student_links WHERE member_id=?').get(id).student_id).not.toBe(compact(OTHER));
  });
  it('retains an existing entitlement revision instead of creating another grant event', async () => {
    const id = seedMember(); await writeStudentAppAccess(env, STUDENT, { allowed: true, expectedRevision: 0 });
    const response = await approve(id, { mode: 'existing', studentId: STUDENT, idempotencyKey: crypto.randomUUID() });
    expect(response.status).toBe(200); expect((await response.json()).access.revision).toBe(1);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM student_app_access_events').get().n).toBe(1);
  });
  it('allows a definite Notion setup rejection to be fixed without treating it as an uncertain create', async () => {
    const id = seedMember(), input = { mode: 'new', idempotencyKey: crypto.randomUUID() };
    fetch.mockImplementationOnce(async () => Response.json({ object: 'error' }, { status: 400 }));
    const rejected = await approve(id, input);
    expect(rejected.status).toBe(503); expect((await rejected.json()).code).toBe('student_setup_required');
    expect(local.sqlite.prepare('SELECT state FROM site_student_enrollments WHERE member_id=?').get(id).state).toBe('pending');
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_student_links').get().n).toBe(0);
    expect((await approve(id, input)).status).toBe(200); expect(createCount).toBe(1);
  });
  it('does not overwrite a concurrent teacher decision after saving the grant revision', async () => {
    const id = seedMember(), input = { mode: 'existing', studentId: STUDENT, idempotencyKey: crypto.randomUUID() };
    let injected = false;
    const prepare = local.db.prepare.bind(local.db);
    env.GAME_DB = { ...local.db, prepare(sql) {
      const statement = prepare(sql);
      if (!sql.includes("state='linked',grant_base_revision=")) return statement;
      return { ...statement, bind(...values) {
        const bound = statement.bind(...values);
        return { ...bound, async run() {
          const result = await bound.run();
          if (!injected) {
            injected = true;
            await writeStudentAppAccess({ GAME_DB: local.db }, STUDENT, { allowed: true, expectedRevision: 0 });
            await writeStudentAppAccess({ GAME_DB: local.db }, STUDENT, { allowed: false, expectedRevision: 1 });
          }
          return result;
        } };
      } };
    } };
    const response = await approve(id, input);
    expect(response.status).toBe(409); expect((await response.json()).code).toBe('access_revision_changed');
    expect(local.sqlite.prepare('SELECT state FROM site_student_enrollments WHERE member_id=?').get(id).state).toBe('linked');
    expect(await readStudentAppAccess(env, STUDENT)).toMatchObject({ allowed: false, revision: 2 });
    expect((await approve(id, input)).status).toBe(409);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM student_app_access_events').get().n).toBe(2);
  });
});


describe('explicit member gender and teacher-verified student links', () => {
  it('keeps legacy or omitted gender unset and enforces the database value constraint', () => {
    const id = seedMember();
    expect(local.sqlite.prepare('SELECT gender FROM site_members WHERE id=?').get(id).gender).toBeNull();
    expect(() => local.sqlite.prepare('UPDATE site_members SET gender=? WHERE id=?').run('inferred', id)).toThrow();
    expect(local.sqlite.prepare('SELECT gender FROM site_members WHERE id=?').get(id).gender).toBeNull();
  });

  it.each(['male', 'female'])('includes signup gender %s in the immutable new-student creation snapshot', async gender => {
    const session = await signup(gender), input = { mode: 'new', idempotencyKey: crypto.randomUUID() };
    const response = await approve(session.member.id, input);
    expect(response.status).toBe(200);
    const result = await response.json(), expected = gender === 'male' ? '남성' : '여성';
    expect(pages.get(result.studentId).properties.성별.select.name).toBe(expected);
    const snapshot = JSON.parse(local.sqlite.prepare('SELECT member_snapshot FROM site_student_enrollments WHERE member_id=?').get(session.member.id).member_snapshot);
    expect(snapshot.gender).toBe(gender);
    expect((await approve(session.member.id, input)).status).toBe(200);
    expect(createCount).toBe(1); expect(genderWrites).toEqual([]);
  }, 20_000);

  it('fills only an empty existing student gender after the teacher link and never creates another student', async () => {
    const id = seedMember({ gender: 'male' }), before = structuredClone(pages.get(compact(STUDENT)));
    const input = { mode: 'existing', studentId: STUDENT, idempotencyKey: crypto.randomUUID() };
    expect((await approve(id, input)).status).toBe(200);
    const page = pages.get(compact(STUDENT));
    expect(page.properties.성별.select.name).toBe('남성');
    delete page.properties.성별; delete before.properties.성별;
    expect(page).toEqual(before);
    expect(genderWrites).toEqual(['남성']); expect(createCount).toBe(0);
  });

  it.each(['여성', '알 수 없는 기존값'])('preserves a non-empty teacher value %s instead of replacing it from the member', async name => {
    const id = seedMember({ gender: 'male' });
    pages.get(compact(STUDENT)).properties.성별.select = { name };
    const before = structuredClone(pages.get(compact(STUDENT)));
    expect((await approve(id, { mode: 'existing', studentId: STUDENT, idempotencyKey: crypto.randomUUID() })).status).toBe(200);
    expect(pages.get(compact(STUDENT))).toEqual(before);
    expect(genderWrites).toEqual([]); expect(createCount).toBe(0);
  });

  it('recovers a lost gender PATCH response on the same explicit approval without duplicate creation or another write', async () => {
    const id = seedMember({ gender: 'female' }), input = { mode: 'existing', studentId: STUDENT, idempotencyKey: crypto.randomUUID() };
    loseGenderResponse = true;
    expect((await approve(id, input)).status).toBe(503);
    expect(genderWrites).toEqual(['여성']);
    expect(await readStudentAppAccess(env, STUDENT)).toMatchObject({ allowed: false, revision: 0 });
    loseGenderResponse = false;
    expect((await approve(id, input)).status).toBe(200);
    expect(genderWrites).toEqual(['여성']); expect(createCount).toBe(0);
  });

  it.each(['suspended', 'link-changed'])('does not write gender when the %s state changes while Notion is read', async change => {
    const id = seedMember({ gender: 'male' }), original = fetch.getMockImplementation();
    fetch.mockImplementation(async (raw, options) => {
      const result = await original(raw, options);
      if (options.method === 'GET' && local.sqlite.prepare('SELECT student_id FROM site_student_links WHERE member_id=?').get(id)) {
        if (change === 'suspended') local.sqlite.prepare("UPDATE site_members SET status='suspended' WHERE id=?").run(id);
        else local.sqlite.prepare('UPDATE site_student_links SET student_id=? WHERE member_id=?').run(OTHER, id);
      }
      return result;
    });
    const response = await approve(id, { mode: 'existing', studentId: STUDENT, idempotencyKey: crypto.randomUUID() });
    expect(response.status).toBe(409); expect(genderWrites).toEqual([]); expect(createCount).toBe(0);
    expect(pages.get(compact(STUDENT)).properties.성별.select).toBeNull();
  });
});
