import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleSiteStudentAppRoutes } from '../lib/siteStudentApp.js';
import { handleSiteMemberAvatarRoutes } from '../lib/siteMemberAvatar.js';
import { handleSiteAuthRoutes } from '../lib/siteAuth.js';
import { SITE_LEDGER_DATABASES } from '../lib/siteNotionSync.js';
import { siteD1 } from './helpers/siteD1.js';
import { allowSyntheticStudentApps } from './helpers/studentAppFixture.js';
import { reviewMultipart } from './helpers/reviewPhotoFixture.js';

const ORIGIN = 'https://tiantianchinese.com';
const STUDENT = '11111111111141118111111111111111', OTHER = '22222222222242228222222222222222';
const PHONE = '01012345678', OTHER_PHONE = '01087654321';
const JPEG = new Uint8Array(await reviewMultipart({}).get('photos').arrayBuffer());
let local, env, sms, pages;
const student = (id, phone, token) => ({ object: 'page', id, parent: { database_id: SITE_LEDGER_DATABASES.student }, properties: {
  전화번호: { phone_number: phone }, '예약 코드': { rich_text: [{ plain_text: token }] }, VIP: { type: 'checkbox', checkbox: true },
} });
function jar() {
  const values = new Map();
  return { csrf: null, get cookie() { return [...values].map(([key, value]) => `${key}=${value}`).join('; '); },
    accept(response) { for (const item of response.headers.getSetCookie()) { const [key, ...value] = item.split(';')[0].split('='); values.set(key, value.join('=')); } } };
}
async function send(path, { session, method = 'GET', body, type, csrf = true, origin = ORIGIN } = {}) {
  const response = await handleSiteStudentAppRoutes(new Request(`${ORIGIN}/api/site/student-app${path}`, {
    method, headers: { ...(origin ? { Origin: origin } : {}), 'CF-Connecting-IP': '198.51.100.191', 'X-Student-App-Auth': 'student-otp',
      ...(session ? { Cookie: session.cookie } : {}), ...(csrf && session?.csrf ? { 'X-CSRF-Token': session.csrf } : {}),
      ...(type ? { 'Content-Type': type } : {}) },
    ...(body === undefined ? {} : { body }), ...(body instanceof ReadableStream ? { duplex: 'half' } : {}),
  }), env, {}, { sendPhoneSms: async (_to, text) => { sms.push(text.match(/\[(\d{6})\]/)[1]); return { ok: true, state: 'accepted' }; },
    dispatch: (request, context, descriptor) => descriptor.operation === 'avatar'
      ? handleSiteMemberAvatarRoutes(request, env, { studentContext: context }) : Response.json({ ok: true }) });
  session?.accept(response); return response;
}
async function authenticated(phone = PHONE) {
  const session = jar();
  await send('/context?select=1', { session });
  session.csrf = (await (await send('/session', { session })).json()).csrfToken;
  const proof = await send('/auth/request-otp', { session, method: 'POST', type: 'application/json', body: JSON.stringify({ phone }) });
  expect(proof.status).toBe(200);
  const response = await send('/auth/verify-otp', { session, method: 'POST', type: 'application/json',
    body: JSON.stringify({ challengeId: (await proof.json()).challengeId, code: sms.at(-1) }) });
  expect(response.status).toBe(200);
  session.csrf = (await (await send('/session', { session })).json()).csrfToken;
  return session;
}
const photo = (session, method = 'GET', options = {}) => send('/avatar', { session, method, ...options });
const save = (session, body = JPEG, options = {}) => photo(session, 'PUT', { body, type: 'image/jpeg', ...options });
async function websiteMember() {
  const session = jar(), response = await handleSiteAuthRoutes(new Request(`${ORIGIN}/api/site/session`, { headers: { Origin: ORIGIN } }), env);
  session.accept(response); session.csrf = (await response.json()).csrfToken;
  const id = crypto.randomUUID(), at = new Date().toISOString();
  local.sqlite.prepare(`INSERT INTO site_members(id,status,name,member_code,customer_key,provider,provider_subject,terms_accepted_at,privacy_accepted_at,created_at,updated_at)
    VALUES(?,'active','fixture',?,?,'google',?,?,?,?,?)`).run(id, `code-${id}`, `key-${id}`, `google-${id}`, at, at, at, at);
  local.sqlite.prepare('UPDATE site_sessions SET member_id=? WHERE id=(SELECT id FROM site_sessions ORDER BY rowid DESC LIMIT 1)').run(id);
  local.sqlite.prepare("INSERT INTO site_student_links(member_id,student_id,verified_at,verified_by) VALUES(?,?,?,'teacher')").run(id, STUDENT, at);
  return { id, session };
}
const memberPhoto = (account, method = 'GET', body) => handleSiteMemberAvatarRoutes(new Request(`${ORIGIN}/api/site/me/avatar`, {
  method, headers: { Origin: ORIGIN, Cookie: account.session.cookie, 'X-CSRF-Token': account.session.csrf,
    ...(body ? { 'Content-Type': 'image/jpeg' } : {}) }, ...(body ? { body } : {}),
}), env);

beforeEach(async () => {
  local = siteD1({ signupPhoneAuth: true });
  await allowSyntheticStudentApps(local, [STUDENT, OTHER], { bearerProofs: false });
  for (const name of ['0035_site_member_avatars.sql', '0037_student_app_guest_auth.sql', '0041_student_session_transfer.sql', '0045_student_legacy_proof_identity.sql']) {
    local.sqlite.exec(readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8'));
  }
  env = { GAME_DB: local.db, SITE_SESSION_SECRET: 'synthetic-guest-avatar-session-secret-32', SITE_PHONE_ENABLED: 'true',
    SOLAPI_API_KEY: 'synthetic-key', SOLAPI_API_SECRET: 'synthetic-secret', SOLAPI_SENDER: '01000000000', NOTION_TOKEN: 'synthetic-notion' };
  sms = []; pages = [student(STUDENT, PHONE, 'ABCDEFGH1234'), student(OTHER, OTHER_PHONE, 'IJKLMNOP5678')];
  vi.stubGlobal('fetch', vi.fn(async (raw, options = {}) => {
    const url = new URL(raw);
    if (url.origin !== 'https://api.notion.com') throw new Error('External network forbidden');
    if (url.pathname === `/v1/databases/${SITE_LEDGER_DATABASES.student}/query` && options.method === 'POST') return Response.json({ results: pages, has_more: false, next_cursor: null });
    const page = pages.find(item => url.pathname === `/v1/pages/${item.id}`);
    if (page && options.method === 'GET') return Response.json(page);
    throw new Error('Unexpected isolated request');
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); local.close(); });

describe('student-owned avatar without website membership', () => {
  it('stores, replaces and deletes a private student photo without creating an account', async () => {
    const session = await authenticated(), other = await authenticated(OTHER_PHONE);
    expect(await (await send('/context', { session })).json()).toMatchObject({ capabilities: { avatar: true } });
    expect((await photo(session)).status).toBe(404);
    expect((await save(session)).status).toBe(200);
    const first = await photo(session);
    expect(first.headers.get('Cache-Control')).toBe('private, no-store');
    expect(first.headers.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
    const bytes = new Uint8Array(await first.arrayBuffer());
    expect(bytes).toEqual(new Uint8Array([...JPEG.subarray(0, 2), ...JPEG.subarray(20)]));
    expect((await photo(other)).status).toBe(404);
    expect((await send(`/avatar?student=${STUDENT}`, { session: other })).status).toBe(404);
    const replacement = JPEG.slice(), offset = replacement.findIndex((value, i) => value === 255 && replacement[i + 1] === 219);
    replacement[offset + 5]++;
    expect((await save(session, replacement)).status).toBe(200);
    expect(new Uint8Array(await (await photo(session)).arrayBuffer())).not.toEqual(bytes);
    expect((await photo(session, 'DELETE')).status).toBe(200);
    expect((await photo(session, 'DELETE')).status).toBe(200);
    expect((await photo(session)).status).toBe(404);
    expect(local.sqlite.prepare('SELECT jpeg FROM student_app_avatars WHERE student_id=?').get(STUDENT).jpeg).toBeNull();
    for (const table of ['site_members', 'site_member_identities', 'site_student_links']) expect(local.sqlite.prepare(`SELECT count(*) n FROM ${table}`).get().n).toBe(0);
    const accountOnly = await handleSiteAuthRoutes(new Request(`${ORIGIN}/api/site/session`, { headers: { Origin: ORIGIN, Cookie: session.cookie } }), env);
    expect(await accountOnly.json()).toMatchObject({ member: null });
    expect((await handleSiteMemberAvatarRoutes(new Request(`${ORIGIN}/api/site/me/avatar`, { headers: { Origin: ORIGIN, Cookie: session.cookie } }), env)).status).toBe(401);
  });

  it('keeps CSRF, origin, JPEG validation and bounds for guest uploads', async () => {
    const session = await authenticated();
    expect((await save(session, JPEG, { csrf: false })).status).toBe(403);
    expect((await photo(session, 'DELETE', { csrf: false })).status).toBe(403);
    expect((await save(session, JPEG, { origin: 'https://other.invalid' })).status).toBe(403);
    expect((await save(session, JPEG, { type: 'image/svg+xml' })).status).toBe(415);
    expect((await save(session, new Uint8Array(128 * 1024 + 1))).status).toBe(413);
    expect((await save(session, JPEG.subarray(0, JPEG.length - 3))).status).toBe(400);
    expect(local.sqlite.prepare('SELECT count(*) n FROM student_app_avatars').get().n).toBe(0);
  });

  it('shares a verified member photo both ways and a deletion never resurrects its older fallback', async () => {
    const session = await authenticated(), account = await websiteMember();
    local.sqlite.prepare('INSERT INTO site_member_avatars(member_id,jpeg) VALUES(?,?)').run(account.id, JPEG);
    expect(new Uint8Array(await (await photo(session)).arrayBuffer())).toEqual(JPEG);
    expect((await save(session)).status).toBe(200);
    expect(new Uint8Array(await (await memberPhoto(account)).arrayBuffer()))
      .toEqual(new Uint8Array(await (await photo(session)).arrayBuffer()));
    const replacement = JPEG.slice(), offset = replacement.findIndex((value, i) => value === 255 && replacement[i + 1] === 219);
    replacement[offset + 5]++;
    expect((await memberPhoto(account, 'PUT', replacement)).status).toBe(200);
    const changed = new Uint8Array(await (await memberPhoto(account)).arrayBuffer());
    expect(new Uint8Array(await (await photo(session)).arrayBuffer())).toEqual(changed);
    expect((await photo(session, 'DELETE')).status).toBe(200);
    expect((await memberPhoto(account)).status).toBe(404);
    local.sqlite.prepare('INSERT INTO site_member_avatars(member_id,jpeg) VALUES(?,?)').run(account.id, JPEG);
    expect((await photo(session)).status).toBe(404);
    expect((await memberPhoto(account)).status).toBe(404);
    expect((await memberPhoto(account, 'PUT', replacement)).status).toBe(200);
    local.sqlite.prepare("UPDATE site_members SET status='withdrawn' WHERE id=?").run(account.id);
    expect((await photo(session)).status).toBe(404);
    expect(local.sqlite.prepare('SELECT count(*) n FROM site_member_avatars').get().n).toBe(0);
  });

  it('rechecks the exact guest session inside the write transaction', async () => {
    const session = await authenticated();
    expect((await save(session)).status).toBe(200);
    const originalPhoto = new Uint8Array(local.sqlite.prepare('SELECT jpeg FROM student_app_avatars WHERE student_id=?').get(STUDENT).jpeg);
    const replacement = JPEG.slice(), offset = replacement.findIndex((value, i) => value === 255 && replacement[i + 1] === 219);
    replacement[offset + 5]++;
    const originalBatch = env.GAME_DB.batch;
    env.GAME_DB.batch = async statements => {
      local.sqlite.prepare("UPDATE student_app_guest_sessions SET csrf_hash='changed' WHERE student_id=?").run(STUDENT);
      return originalBatch(statements);
    };
    const denied = await save(session, replacement);
    expect([401,403]).toContain(denied.status);
    expect(new Uint8Array(local.sqlite.prepare('SELECT jpeg FROM student_app_avatars WHERE student_id=?').get(STUDENT).jpeg)).toEqual(originalPhoto);
  });

  it.each(['session', 'grant', 'phone', 'reservation', 'legacy-proof', 'link'])('discards a photo when %s changes while reading its body', async kind => {
    const session = await authenticated();
    expect((await save(session)).status).toBe(200);
    const originalPhoto = new Uint8Array(local.sqlite.prepare('SELECT jpeg FROM student_app_avatars WHERE student_id=?').get(STUDENT).jpeg);
    const replacement = JPEG.slice(), offset = replacement.findIndex((value, i) => value === 255 && replacement[i + 1] === 219);
    replacement[offset + 5]++;
    if (kind === 'legacy-proof') {
      const row = local.sqlite.prepare('SELECT * FROM student_app_guest_sessions WHERE student_id=?').get(STUDENT);
      local.sqlite.prepare(`INSERT INTO student_legacy_proofs(proof_hash,student_id,phone_hash,reservation_hash,access_revision,legacy_expires_at,created_at,identity_verified)
        VALUES('fixture-proof',?,?,?,?,?,'fixture',1)`).run(STUDENT, row.phone_hash, row.reservation_hash, row.access_revision, row.expires_at);
      local.sqlite.prepare("UPDATE student_app_guest_sessions SET auth_source='legacy-session',legacy_proof_hash='fixture-proof' WHERE id=?").run(row.id);
    }
    let beginUpload, writer;
    const ready = new Promise(resolve => { beginUpload = resolve; });
    const originalPrepare = env.GAME_DB.prepare;
    env.GAME_DB.prepare = sql => {
      const statement = originalPrepare(sql);
      if (!sql.startsWith('SELECT member.member_id,link.verified_at')) return statement;
      return { ...statement, bind(...args) {
        const bound = statement.bind(...args);
        return { ...bound, async first() { const row = await bound.first(); beginUpload(); return row; } };
      } };
    };
    const body = new ReadableStream({ start(controller) { writer = controller; } });
    const pending = save(session, body);
    await ready;
      if (kind === 'session') local.sqlite.prepare('UPDATE student_app_guest_sessions SET revoked_at=1 WHERE student_id=?').run(STUDENT);
      if (kind === 'grant') local.sqlite.prepare("UPDATE student_app_access SET allowed=0,revision=revision+1,revoked_at='fixture',revoked_by='teacher' WHERE student_id=?").run(STUDENT);
      if (kind === 'phone') pages[0].properties.전화번호.phone_number = OTHER_PHONE;
      if (kind === 'reservation') pages[0].properties['예약 코드'].rich_text[0].plain_text = 'NEWRESERVE123';
      if (kind === 'legacy-proof') local.sqlite.prepare("UPDATE student_legacy_proofs SET revoked_at=1 WHERE proof_hash='fixture-proof'").run();
      if (kind === 'link') {
        const id = crypto.randomUUID(), at = new Date().toISOString();
        local.sqlite.prepare(`INSERT INTO site_members(id,status,name,member_code,customer_key,provider,provider_subject,terms_accepted_at,privacy_accepted_at,created_at,updated_at)
          VALUES(?,'active','fixture',?,?,'google',?,?,?,?,?)`).run(id, `code-${id}`, `key-${id}`, `google-${id}`, at, at, at, at);
        local.sqlite.prepare("INSERT INTO site_student_links(member_id,student_id,verified_at,verified_by) VALUES(?,?,?,'teacher')").run(id, STUDENT, at);
      }
    writer.enqueue(replacement); writer.close();
    const response = await pending;
    expect([401,403]).toContain(response.status);
    expect(new Uint8Array(local.sqlite.prepare('SELECT jpeg FROM student_app_avatars WHERE student_id=?').get(STUDENT).jpeg)).toEqual(originalPhoto);
  });
});
