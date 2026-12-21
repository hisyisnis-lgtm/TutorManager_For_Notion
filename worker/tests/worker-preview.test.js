import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import * as miniflare from 'miniflare';
import { SITE_LEDGER_DATABASES } from '../lib/siteNotionSync.js';
import { hashSitePassword } from '../lib/siteAuth.js';
import { reviewMultipart } from './helpers/reviewPhotoFixture.js';

// Exercise the real entry point, cookies and D1 queries. All bindings are
// disposable. Outgoing fetches stop inside the preview, including alerts.
const SITE = 'https://preview.invalid', TEACHER = 'https://tiantian-chinese.pages.dev';
const MEMBER = '11111111-1111-4111-8111-111111111111', STUDENT = '22222222-2222-4222-8222-222222222222';
const EMAIL = 'preview@example.invalid', PASSWORD = 'Preview-only-student-42';
const staff = 'Preview-only-teacher-42';
const bindings = {
  SITE_ENVIRONMENT: 'development', SITE_ORIGIN: SITE, STAFF_MFA_REQUIRED: 'false',
  SITE_ADMIN_ENABLED: 'true', SITE_SESSION_SECRET: crypto.randomUUID(),
  SITE_PASSWORD_SECRET: crypto.randomUUID(), JWT_SECRET: crypto.randomUUID(),
  AUTH_PASSWORD: staff, NOTION_TOKEN: 'preview-only', REVIEW_PASSWORD_SECRET: crypto.randomUUID(),
};
const page = { object: 'page', id: STUDENT, parent: { database_id: SITE_LEDGER_DATABASES.student }, properties: {
  이름: { title: [{ plain_text: '테스트학생' }] }, 전화번호: { type: 'phone_number', phone_number: '01000000000' },
  '사용 시간 회차': { rollup: { number: 0 } },
  '예약 코드': { rich_text: [{ plain_text: 'ABCDEFGH1234' }] }, VIP: { type: 'checkbox', checkbox: false },
} };
const unexpected = [];
async function outboundService(request) {
  const { origin, pathname } = new URL(request.url);
  if (origin === 'https://api.notion.com') {
    if (pathname.replaceAll('-', '') === '/v1/pages/' + STUDENT.replaceAll('-', '')) {
      if (request.method === 'GET') return Response.json(page);
      if (request.method === 'PATCH') {
        const allowed = (await request.json()).properties?.VIP?.checkbox;
        if (typeof allowed === 'boolean') {
          page.properties.VIP.checkbox = allowed;
          return Response.json(page);
        }
      }
    }
    if (request.method === 'POST' && /^\/v1\/databases\/[a-f0-9-]+\/query$/.test(pathname)) {
      const students = pathname === '/v1/databases/' + SITE_LEDGER_DATABASES.student + '/query';
      return Response.json({ results: students ? [page] : [], has_more: false, next_cursor: null });
    }
  }
  unexpected.push(request.method + ' ' + origin + pathname);
  return new Response('Unexpected outbound request', { status: 599 });
}

function statements(sql) {
  const result = [];
  let pending = '';
  for (const line of sql.split(/\r?\n/)) {
    if (/^\s*--/.test(line) || !line.trim()) continue;
    pending += line + '\n';
    if (/^\s*CREATE\s+TRIGGER\b/i.test(pending) ? /\bEND;\s*$/.test(pending) : /;\s*$/.test(line)) {
      result.push(pending.trim());
      pending = '';
    }
  }
  expect(pending.trim()).toBe('');
  return result;
}
let runtime, db;
beforeAll(async () => {
  const config = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  for (const key of ['GAME_DB', 'SITE_SHOP_FILES']) expect(config).toContain('binding = "' + key + '"');
  const entry = config.match(/^main\s*=\s*"([^"]+)"/m)[1];
  const output = await build({
    entryPoints: [fileURLToPath(new URL('../' + entry, import.meta.url))],
    bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022',
  });
  const options = {
    modules: true, script: output.outputFiles[0].text, cf: false,
    compatibilityDate: config.match(/^compatibility_date\s*=\s*"([\d-]+)"/m)[1],
    d1Databases: { GAME_DB: 'isolated-release-preview' }, r2Buckets: ['SITE_SHOP_FILES'], bindings, outboundService,
  };
  runtime = new miniflare.Miniflare(miniflare.convertV4MiniflareOptions ? miniflare.convertV4MiniflareOptions(options) : options);
  db = await runtime.getD1Database('GAME_DB');
  const migrations = new URL('../migrations/', import.meta.url);
  for (const name of readdirSync(migrations).filter(file => file.endsWith('.sql')).sort()) {
    const sql = readFileSync(new URL(name, migrations), 'utf8');
    try { await db.batch(statements(sql).map(item => db.prepare(item))); }
    catch (cause) { throw new Error('Worker preview D1 migration failed: ' + name, { cause }); }
  }
  const pwd = await hashSitePassword(PASSWORD, bindings.SITE_PASSWORD_SECRET);
  const date = '2026-10-01T00:00:00.000Z';
  await db.prepare('INSERT INTO site_members(id,status,email,name,nickname,phone,member_code,customer_key,provider,' +
    'password_hash,password_salt,password_iterations,terms_accepted_at,privacy_accepted_at,created_at,updated_at) ' +
    "VALUES(?1,'active',?2,'테스트학생','테스트학생','01000000000','TEST01','test-member','email',?3,?4,?5,?6,?6,?6,?6)")
    .bind(MEMBER, EMAIL, pwd.hash, pwd.salt, pwd.iterations, date).run();
  await db.prepare("INSERT INTO site_member_identities(provider,provider_subject,member_id,email,created_at) VALUES('email',?1,?2,?1,?3)")
    .bind(EMAIL, MEMBER, date).run();
}, 60000);
afterAll(async () => {
  await runtime?.dispose();
  expect(unexpected).toEqual([]);
});

async function send(path, { origin = SITE, session, token, body, form, method = body || form ? 'POST' : 'GET',
  headers = {}, status = 200, photo = false } = {}) {
  // Encode with the client's FormData implementation before crossing the runtime boundary.
  const multipart = form && new Response(form);
  const response = await runtime.dispatchFetch('https://worker.invalid' + path, {
    method, redirect: 'manual', headers: {
      Origin: origin, 'CF-Connecting-IP': '198.51.100.121',
      ...(session && { Cookie: session.cookie, 'X-CSRF-Token': session.csrfToken }),
      ...(token && { Authorization: 'Bearer ' + token }),
      ...(body && { 'Content-Type': 'application/json' }),
      ...(multipart && { 'Content-Type': multipart.headers.get('Content-Type') }), ...headers,
    }, body: multipart ? await multipart.arrayBuffer() : body && JSON.stringify(body),
  });
  const label = method + ' ' + path;
  expect(response.status, label).toBe(status);
  if (path.startsWith('/api/site/')) expect(response.headers.get('Cache-Control'), label).toContain('no-store');
  if (photo) {
    expect(response.headers.get('Content-Type'), label).toBe('image/jpeg');
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect([...bytes.slice(0, 2)]).toEqual([0xff, 0xd8]);
    return bytes;
  }
  expect(response.headers.get('Content-Type'), label).toContain('application/json');
  const data = await response.json();
  if (status >= 400) expect(data, label).toHaveProperty('error', expect.any(String));
  return { status: response.status, data, headers: response.headers, cookie: response.headers.get('Set-Cookie')?.split(';')[0], csrfToken: data.csrfToken };
}

const site = (path, args) => send('/api/site' + path, args);
const admin = (path, args) => site('/admin' + path, args);
const student = (path, args) => site('/student-app' + path, args);
const teacher = (path, args) => send(path, { origin: TEACHER, ...args });

async function login(client) {
  const first = await client('/session');
  const isAdmin = client === admin;
  expect(first.data).toMatchObject(isAdmin ? { authenticated: false, admin: null } : { member: null });
  expect(first.csrfToken).toEqual(expect.any(String));
  const session = await client('/auth/login', {
    session: first, body: isAdmin ? { password: staff } : { email: EMAIL, password: PASSWORD },
  });
  expect(session.data).toMatchObject(isAdmin ? { authenticated: true, admin: { role: 'teacher' } } : { member: { id: MEMBER } });
  const cookie = session.headers.get('Set-Cookie');
  expect(cookie).toContain(isAdmin ? '__Host-hanul_site_admin=' : '__Host-hanul_site=');
  expect(cookie).toContain('HttpOnly');
  expect(cookie).toContain('Secure');
  expect(session.cookie).not.toBe(first.cookie);
  return session;
}

describe('배포 전 Worker API 미리보기', () => {
  it('홈페이지 문서·후기·상품, 회원 구매·후기 목록과 세션 경계를 유지한다', async () => {
    expect((await site('/health')).data).toEqual({ ok: true, schema: 'ready' });
    await site('/health', { method: 'POST', status: 405 });
    expect((await site('/content?home=1')).data).toMatchObject({ contents: expect.any(Array), nextCursor: null });
    expect((await site('/products')).data).toMatchObject({ products: expect.any(Array), purchaseChannel: expect.any(String) });
    expect((await site('/public-reviews')).data).toMatchObject({ reviews: expect.any(Array), nextCursor: null });
    const session = await login(site);
    for (const [path, key] of [['/reviews', 'reviews'], ['/orders', 'orders'], ['/shop-orders', 'orders']]) {
      expect((await site(path, { status: 401 })).data.code).toBe('session_required');
      expect((await site(path, { session })).data).toMatchObject({ [key]: expect.any(Array), nextCursor: null });
    }
    await admin('/members', { session, status: 401 });
    await site('/orders', { session, origin: 'https://other.invalid', status: 403 });
  });

  it('관리자 업무별 응답과 권한 분리를 유지한다', async () => {
    const session = await login(admin);
    const overview = await admin('/overview', { session });
    const queue = { count: expect.any(Number) };
    expect(overview.data).toMatchObject({ tasks: { paymentAttention: queue, refundPending: queue, shippingPending: queue, reviewsPending: queue },
      operations: { webhookBacklog: queue, notionSync: queue } });
    for (const [path, key] of [['/members', 'members'], ['/orders', 'orders'], ['/reviews', 'reviews'], ['/content', 'contents'],
      ['/products', 'products'], ['/shop-orders', 'orders'], ['/payment-requests', 'requests'], ['/targets', 'targets'], ['/notion-sync', 'jobs']]) {
      await admin(path, { status: 401 });
      expect((await admin(path, { session })).data[key], path).toBeInstanceOf(Array);
    }
    await admin('/student-members', { session, status: 401 }); // bearer-only teacher workflow
  });

  it('회원이 올린 후기 사진은 관리자 승인 전까지 비공개이며 승인 후 공개 목록과 사진이 일치한다', async () => {
    const session = await login(site), reviewer = await login(admin);
    const form = reviewMultipart({
      idempotencyKey: crypto.randomUUID(), photoIds: [null], nickname: '테스트회원', experienceType: 'external',
      activityName: '중국어 모임', title: '회화 모임에 참여한 후기', rating: 5, targetId: null,
      body: '오늘 회화 모임에서 중국어로 대화하는 방법을 즐겁게 배웠습니다. 다음에도 꼭 참여하고 싶어요.',
    });
    const { data: { review } } = await site('/reviews', { session, form, status: 201 });
    expect(review.photoIds).toEqual([expect.any(String)]);
    const path = '/' + review.id + '/photos/' + review.photoIds[0];
    const photo = await site('/reviews' + path, { session, photo: true });
    await site('/public-reviews' + path, { status: 404 });
    expect(await admin('/reviews' + path, { session: reviewer, photo: true })).toEqual(photo);
    await admin('/reviews/' + review.id + '/moderate', { session: reviewer, body: { version: review.version, action: 'approve' } });
    expect((await site('/public-reviews')).data.reviews).toContainEqual(expect.objectContaining({ id: review.id, photoIds: review.photoIds }));
    expect(await site('/public-reviews' + path, { photo: true })).toEqual(photo);
  });

  it('관리자 학생 상세에서 기존 학생 확인·연결·권한 부여 후 학생앱을 열고 취소 즉시 차단한다', async () => {
    const session = await login(site), operator = await login(admin);
    const member = '/members/' + MEMBER, link = member + '/student-link', access = '/student-app/access/' + STUDENT;
    expect((await admin(member, { session: operator })).data).toMatchObject({ member: { id: MEMBER }, studentApp: expect.any(Object) });
    const initial = await admin(link + '?query=' + encodeURIComponent('테스트'), { session: operator });
    expect(initial.data).toMatchObject({ member: { id: MEMBER, phone: '01000000000', name: '테스트학생' }, verified: false,
      candidates: [{ id: STUDENT, name: '테스트학생', phone: '01000000000' }] });
    const context = async () => (await student('/context', { session })).data;
    expect(await context()).toMatchObject({ allowed: false, reason: 'not_linked' });
    await admin(link, { session: operator, body: { studentId: STUDENT }, headers: { 'X-CSRF-Token': '' }, status: 403 });
    expect((await admin(link, { session: operator, body: { studentId: STUDENT } })).data).toEqual({ ok: true });
    expect((await admin(link, { session: operator })).data).toMatchObject({ verified: true, student: { id: STUDENT } });
    expect(await context()).toMatchObject({ allowed: false, reason: 'not_provided' });
    const change = (allowed, expectedRevision) => admin(access, { session: operator, method: 'PUT',
      body: { allowed, expectedRevision, expectedMemberId: MEMBER } });
    expect((await change(true, 0)).data).toMatchObject({ access: { allowed: true, revision: 1 }, sync: { ready: true } });
    expect(await context()).toMatchObject({ allowed: true, authKind: 'member', memberId: MEMBER,
      revision: 1, studentScope: expect.any(String), capabilities: { avatar: true } });
    expect((await student('/student', { session })).data).toMatchObject({ name: '테스트학생', homeworkEnabled: true,
      timeLedger: { summary: { remainingHours: expect.any(Number) } } });
    for (const path of ['/classes', '/homework', '/notices']) expect((await student(path, { session })).data, path).toEqual([]);
    expect((await student('/consent', { session })).data).toHaveProperty('refundAfter');
    expect((await change(false, 1)).data).toMatchObject({ access: { allowed: false, revision: 2 } });
    await student('/classes', { session, status: 403 });
  }, 20000);

  it('학생앱 비회원 인증 및 하위 경로별 메서드 계약을 유지한다', async () => {
    const guest = await student('/context', { headers: { 'X-Student-App-Auth': 'student-otp' } });
    expect(guest.data).toEqual({ allowed: false, authKind: 'student-otp', reason: 'login_required' });
    await student('/classes', { status: 401 });
    for (const [path, allowed] of [
      ['/context', 'GET'], ['/student', 'GET'], ['/classes', 'GET'], ['/homework', 'GET'], ['/notices', 'GET'],
      ['/consent', 'GET'], ['/panda', 'GET'], ['/panda/action', 'POST'], ['/homework/upload', 'POST'],
      ['/homework/feedback-seen', 'POST'], ['/homework/' + STUDENT + '/submit', 'POST'],
      ['/homework/' + STUDENT + '/file', 'GET'], ['/homework/' + STUDENT + '/file-sizes', 'GET'],
    ]) {
      const denied = await student(path, { method: 'DELETE', status: 405 });
      expect(denied.headers.get('Allow'), path).toBe(allowed);
    }
  });

  it('강사앱 로그인·예약·학생 관리·약관과 로그아웃 후 접근 차단을 확인한다', async () => {
    const slots = '/booking/time-slots?date=2030-01-01&skipMinDate=1';
    await teacher(slots, { status: 401 });
    const { data: { token } } = await teacher('/auth/login', { body: { password: staff } });
    expect(token).toEqual(expect.any(String));
    expect((await teacher(slots, { token })).data).toMatchObject({ available: expect.any(Array), passable: expect.any(Array), busyIntervals: [] });
    expect((await teacher('/booking/check-conflict?date=2030-01-01&startTime=14:00&duration=60', { token })).data).toEqual({ conflict: false });
    expect((await teacher('/booking/blocked', { token })).data).toEqual([]);
    expect((await teacher('/notice', { token })).data).toEqual([]);
    for (const database of [SITE_LEDGER_DATABASES.student, SITE_LEDGER_DATABASES.payment]) {
      const query = '/v1/databases/' + database + '/query';
      await teacher(query, { body: {}, status: 401 });
      const response = await teacher(query, { token, body: { page_size: 10 } });
      expect(response.data).toMatchObject({ results: expect.any(Array), has_more: false, next_cursor: null });
    }
    expect((await teacher('/booking/consent', { token })).data).toHaveProperty('refundBefore');
    expect((await teacher('/api/site/admin/student-members', { token })).data).toMatchObject({ members: expect.any(Array), nextCursor: null });
    expect((await teacher('/api/site/admin/student-app/access/' + STUDENT, { token })).data).toMatchObject({ access: {}, sync: {} });
    await teacher('/auth/logout', { token, method: 'POST' });
    await teacher(slots, { token, status: 401 });
    await teacher('/api/site/admin/student-members', { token, status: 401 });
  });

  it('공개 게임의 요청 출처를 허용하되 강사 전용 요청은 거부한다', async () => {
    const origin = 'https://tiantianchinese.com';
    const game = await send('/game/me', { origin, status: 401 });
    expect(game.headers.get('Access-Control-Allow-Origin')).toEqual(origin);
    await send('/notifications', { origin, status: 403 });
    await send('/auth/login', { origin, body: {}, status: 403 });
  });
});
