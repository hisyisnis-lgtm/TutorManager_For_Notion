import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { hashSitePassword } from '../lib/siteAuth.js';
import { SITE_LEDGER_DATABASES } from '../lib/siteNotionSync.js';
import worker from '../src/index.js';
import { reviewMultipart } from './helpers/reviewPhotoFixture.js';
import { siteD1 } from './helpers/siteD1.js';
import { allowSyntheticStudentApps } from './helpers/studentAppFixture.js';

const ORIGIN = 'https://tiantianchinese.com';
const PATH = '/api/site/me/avatar';
const STUDENT_PATH = '/api/site/student-app/avatar';
const STUDENT = 'd76f029c-bbcc-40d1-a157-c5b066aa24c7';
const OTHER_STUDENT = '2e8ce0ef-9c13-4793-942a-afcf3afd32c4';
const PASSWORD = 'Synthetic-avatar-password42';
const PASSWORD_SECRET = 'synthetic-avatar-password-secret-32-characters';
const SESSION_SECRET = 'synthetic-avatar-session-secret-32-characters';
const JPEG = new Uint8Array(await reviewMultipart({}).get('photos').arrayBuffer());
let local, env, credential, owner, other;

const cookie = response => response.headers.get('Set-Cookie').split(';')[0];
function send(path, { method = 'GET', account, body, type, origin = ORIGIN, csrf = true } = {}) {
  const headers = new Headers();
  if (origin) headers.set('Origin', origin);
  if (account?.cookie) headers.set('Cookie', account.cookie);
  if (account?.csrfToken && csrf) headers.set('X-CSRF-Token', account.csrfToken);
  if (type) headers.set('Content-Type', type);
  const request = new Request(ORIGIN + path, { method, headers, body, ...(body instanceof ReadableStream ? { duplex: 'half' } : {}) });
  return worker.fetch(request, env, { waitUntil() {} });
}

async function account(name) {
  const id = crypto.randomUUID(), at = new Date().toISOString(), email = `${name}@example.invalid`;
  local.sqlite.prepare(`INSERT INTO site_members(id,status,email,name,member_code,customer_key,provider,
    password_hash,password_salt,password_iterations,terms_accepted_at,privacy_accepted_at,created_at,updated_at)
    VALUES(?,'active',?,?,?,?,'email',?,?,?,?,?,?,?)`)
    .run(id, email, name, `code-${id}`, `key-${id}`, credential.hash, credential.salt, credential.iterations, at, at, at, at);
  local.sqlite.prepare(`INSERT INTO site_member_identities(provider,provider_subject,member_id,email,created_at)
    VALUES('email',?,?,?,?)`).run(email, id, email, at);
  const guest = await send('/api/site/session');
  const entered = await send('/api/site/auth/login', { method: 'POST', account: { cookie: cookie(guest), ...(await guest.json()) },
    body: JSON.stringify({ email, password: PASSWORD }), type: 'application/json' });
  expect(entered.status).toBe(200);
  return { id, cookie: cookie(entered), ...(await entered.json()) };
}

const avatar = (account = owner, method = 'GET', options = {}) => send(PATH, { account, method, ...options });
const save = (account = owner, body = JPEG, options = {}) => avatar(account, 'PUT', { body, type: 'image/jpeg', ...options });

beforeAll(async () => { credential = await hashSitePassword(PASSWORD, PASSWORD_SECRET); });
beforeEach(async () => {
  local = siteD1();
  local.sqlite.exec(readFileSync(new URL('../migrations/0035_site_member_avatars.sql', import.meta.url), 'utf8'));
  env = { GAME_DB: local.db, SITE_SESSION_SECRET: SESSION_SECRET, SITE_PASSWORD_SECRET: PASSWORD_SECRET };
  owner = await account('owner');
  other = await account('other');
});
afterEach(() => {
  vi.unstubAllGlobals();
  local.close();
});

describe('private member avatar routes', () => {
  it('replaces one photo per account, removes metadata, and deletes idempotently', async () => {
    expect((await avatar(owner, 'GET', { origin: null })).status).toBe(404);
    const stored = await save();
    expect(stored.status).toBe(200);
    expect(await stored.json()).toEqual({ ok: true });
    expect((await avatar(other)).status).toBe(404);
    const image = await avatar(owner, 'GET', { origin: null });
    expect(image.status).toBe(200);
    expect(image.headers.get('Content-Type')).toBe('image/jpeg');
    expect(image.headers.get('Cache-Control')).toBe('private, no-store');
    expect(image.headers.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
    expect(image.headers.get('X-Content-Type-Options')).toBe('nosniff');
    const received = new Uint8Array(await image.arrayBuffer());
    // The fixture starts with an APP0 segment containing JFIF. Only image data is stored.
    expect(received).toEqual(new Uint8Array([...JPEG.subarray(0, 2), ...JPEG.subarray(20)]));

    const replacement = JPEG.slice();
    const quantization = replacement.findIndex((value, i) => value === 255 && replacement[i + 1] === 219);
    replacement[quantization + 5]++;
    expect((await save(owner, replacement)).status).toBe(200);
    expect(new Uint8Array(await (await avatar()).arrayBuffer())).not.toEqual(received);
    expect(local.sqlite.prepare('SELECT count(*) AS count FROM site_member_avatars').get().count).toBe(1);
    expect((await avatar(other, 'DELETE')).status).toBe(200);
    expect((await avatar()).status).toBe(200);
    expect(await (await avatar(owner, 'DELETE')).json()).toEqual({ ok: true });
    expect(await (await avatar(owner, 'DELETE')).json()).toEqual({ ok: true });
    expect((await avatar()).status).toBe(404);
  });

  it('requires the account session and checks origin, CSRF and image bounds', async () => {
    expect((await send(PATH)).status).toBe(401);
    expect((await save(owner, JPEG, { csrf: false })).status).toBe(403);
    expect((await save(owner, JPEG, { origin: 'https://other.example.invalid' })).status).toBe(403);
    expect((await save(owner, JPEG, { origin: null })).status).toBe(403);
    expect((await save(owner, JPEG, { type: 'image/png' })).status).toBe(415);
    expect((await save(owner, '<svg/>')).status).toBe(400);
    expect((await save(owner, JPEG.subarray(0, JPEG.length - 3))).status).toBe(400);
    const oversizedDimensions = JPEG.slice();
    const frame = oversizedDimensions.findIndex((value, i) => value === 255 && oversizedDimensions[i + 1] === 192);
    new DataView(oversizedDimensions.buffer).setUint16(frame + 7, 1025);
    expect((await save(owner, oversizedDimensions)).status).toBe(400);
    expect((await save(owner, new Uint8Array(128 * 1024 + 1))).status).toBe(413);
    expect((await avatar(owner, 'POST')).status).toBe(405);
    local.sqlite.prepare("UPDATE site_members SET status='pending' WHERE id=?").run(other.id);
    expect((await save(other)).status).toBe(409);
    expect(local.sqlite.prepare('SELECT count(*) AS count FROM site_member_avatars').get().count).toBe(0);
  });

  it('does not recreate a withdrawn account photo from an in-progress request', async () => {
    expect((await save()).status).toBe(200);
    const photo = new ReadableStream({ pull(controller) {
      local.sqlite.prepare("UPDATE site_members SET status='withdrawn' WHERE id=?").run(owner.id);
      controller.enqueue(JPEG);
      controller.close();
    } }, { highWaterMark: 0 });
    expect((await save(owner, photo)).status).toBe(401);
    expect(local.sqlite.prepare('SELECT count(*) AS count FROM site_member_avatars').get().count).toBe(0);
    expect((await avatar()).status).toBe(401);
  });
});

describe('student app avatar for linked website members', () => {
  function link(account, studentId) {
    local.sqlite.prepare('INSERT INTO site_student_links(member_id,student_id,verified_at,verified_by) VALUES(?,?,?,?)')
      .run(account.id, studentId, new Date().toISOString(), 'teacher');
  }

  const studentAvatar = (account = owner, method = 'GET', options = {}) =>
    send(STUDENT_PATH, { account, method, ...options });
  const saveStudent = (account = owner, body = JPEG, options = {}) =>
    studentAvatar(account, 'PUT', { body, type: 'image/jpeg', ...options });

  beforeEach(async () => {
    await allowSyntheticStudentApps(local, [STUDENT, OTHER_STUDENT]);
    link(owner, STUDENT);
    env.NOTION_TOKEN = 'fixture-only-notion';
    vi.stubGlobal('fetch', vi.fn(async raw => {
      const url = new URL(raw);
      const id = [STUDENT, OTHER_STUDENT].find(value => value.replaceAll('-', '') === url.pathname.split('/').at(-1).replaceAll('-', ''));
      if (url.origin !== 'https://api.notion.com' || !url.pathname.startsWith('/v1/pages/') || ![STUDENT, OTHER_STUDENT].includes(id)) {
        throw new Error('Unmocked network forbidden');
      }
      return Response.json({ object: 'page', id, parent: { database_id: SITE_LEDGER_DATABASES.student }, properties: {
        '예약 코드': { rich_text: [{ plain_text: id === STUDENT ? 'ABCDEFGH1234' : 'IJKLMNOP5678' }] },
        VIP: { type: 'checkbox', checkbox: true },
      } });
    }));
  });

  it('shares the same photo between the student and website account while isolating other members', async () => {
    const missing = await studentAvatar();
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ code: 'avatar_not_found' });
    expect(await (await saveStudent()).json()).toEqual({ ok: true });
    const websitePhoto = new Uint8Array(await (await avatar()).arrayBuffer());
    const studentPhoto = await studentAvatar();
    expect(studentPhoto.headers.get('Cache-Control')).toBe('private, no-store');
    expect(new Uint8Array(await studentPhoto.arrayBuffer())).toEqual(websitePhoto);

    expect((await studentAvatar(other)).status).toBe(403);
    link(other, OTHER_STUDENT);
    expect((await studentAvatar(other)).status).toBe(404);
    expect(await (await studentAvatar(other, 'DELETE')).json()).toEqual({ ok: true });
    expect(local.sqlite.prepare('SELECT member_id FROM site_member_avatars').all()).toEqual([{ member_id: owner.id }]);

    const replacement = JPEG.slice();
    const quantization = replacement.findIndex((value, i) => value === 255 && replacement[i + 1] === 219);
    replacement[quantization + 5]++;
    expect((await save(owner, replacement)).status).toBe(200);
    const newPhoto = new Uint8Array(await (await studentAvatar()).arrayBuffer());
    expect(newPhoto).not.toEqual(websitePhoto);
    expect(newPhoto).toEqual(new Uint8Array(await (await avatar()).arrayBuffer()));
    expect(await (await studentAvatar(owner, 'DELETE')).json()).toEqual({ ok: true });
    expect((await avatar()).status).toBe(404);
  });

  it('requires CSRF and discards an upload if the student link changes while reading the body', async () => {
    expect((await send(STUDENT_PATH)).status).toBe(401);
    expect((await saveStudent(owner, JPEG, { csrf: false })).status).toBe(403);
    expect((await studentAvatar(owner, 'DELETE', { csrf: false })).status).toBe(403);
    expect((await save()).status).toBe(200);
    const websitePhoto = new Uint8Array(await (await avatar()).arrayBuffer());
    const replacement = JPEG.slice();
    const quantization = replacement.findIndex((value, i) => value === 255 && replacement[i + 1] === 219);
    replacement[quantization + 5]++;
    const photo = new ReadableStream({ pull(controller) {
      local.sqlite.prepare('DELETE FROM site_student_links WHERE member_id=?').run(owner.id);
      controller.enqueue(replacement);
      controller.close();
    } }, { highWaterMark: 0 });

    expect((await saveStudent(owner, photo)).status).toBe(403);
    expect((await studentAvatar()).status).toBe(403);
    expect((await studentAvatar(owner, 'DELETE')).status).toBe(403);
    expect(new Uint8Array(await (await avatar()).arrayBuffer())).toEqual(websitePhoto);
  });
});
