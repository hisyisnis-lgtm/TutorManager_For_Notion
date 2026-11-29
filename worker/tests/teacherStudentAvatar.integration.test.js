import { teacherSession } from './helpers/teacherSessionFixture.js';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.js';
import { signTypedToken } from '../lib/auth.js';
import { SITE_LEDGER_DATABASES } from '../lib/siteNotionSync.js';
import { writeStudentAppAccess } from '../lib/studentAppAccess.js';
import { siteD1 } from './helpers/siteD1.js';

const STUDENT = '11111111-1111-4111-8111-111111111111', ID = STUDENT.replaceAll('-', '');
const MEMBER = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';
const ORIGIN = 'http://localhost:5180', SECRET = 'synthetic-avatar-teacher-secret';
const PHOTO = new Uint8Array([255, 216, 255, 217]);
let local, env, token, upstream;
const path = id => `/api/site/admin/student-app/avatar/${id}`;
const send = (id = STUDENT, { bearer = token, method = 'GET', origin = ORIGIN } = {}) => worker.fetch(new Request(`https://worker.test${path(id)}`, {
  method, headers: { Origin: origin, ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
}), env, { waitUntil() {} });
function member(id, studentId = STUDENT, verified = 'teacher') {
  local.sqlite.prepare(`INSERT INTO site_members(id,status,email,name,member_code,customer_key,provider,provider_subject,terms_accepted_at,privacy_accepted_at,created_at,updated_at)
    VALUES(?,'active',?,'사진 학생',?,?,'kakao',?,'2026-11-25','2026-11-25','2026-11-25','2026-11-25')`)
    .run(id, `${id}@fixture.invalid`, `code-${id}`, `key-${id}`, `provider-${id}`);
  local.sqlite.prepare('INSERT INTO site_student_links(member_id,student_id,verified_at,verified_by) VALUES(?,?,?,?)')
    .run(id, studentId, '2026-11-25T00:00:00.000Z', verified);
}
beforeEach(async () => {
  local = siteD1();
  for (const file of ['0011_student_app_access.sql', '0035_site_member_avatars.sql']) {
    local.sqlite.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8'));
  }
  env = { GAME_DB: local.db, JWT_SECRET: SECRET, NOTION_TOKEN: 'synthetic-avatar-notion',
    SITE_ADMIN_ENABLED: 'true', AUTH_PASSWORD: 'synthetic-admin-only', SITE_SESSION_SECRET: 'synthetic-avatar-session-secret-32-characters',
    SITE_ENVIRONMENT: 'development', SITE_ORIGIN: ORIGIN };
  token = await teacherSession(env, 600);
  member(MEMBER);
  await writeStudentAppAccess(env, ID, { allowed: true, expectedRevision: 0 });
  local.sqlite.prepare('INSERT INTO site_member_avatars(member_id,jpeg) VALUES(?,?)').run(MEMBER, PHOTO);
  upstream = { object: 'page', id: STUDENT, parent: { database_id: SITE_LEDGER_DATABASES.student }, properties: {} };
  vi.stubGlobal('fetch', vi.fn(async raw => {
    if (new URL(raw).origin !== 'https://api.notion.com') throw new Error('Unmocked network forbidden');
    return Response.json(upstream);
  }));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); local.close(); });

describe('강사 학생 프로필 사진 읽기', () => {
  it('강사 서명만 허용하고 읽기 외 메서드와 다른 출처는 거부한다', async () => {
    expect((await send(STUDENT, { bearer: '' })).status).toBe(401);
    const student = await signTypedToken(SECRET, 'student', 'personal:SYNTHETIC', 600);
    expect((await send(STUDENT, { bearer: student })).status).toBe(401);
    expect((await send(STUDENT, { method: 'DELETE' })).status).toBe(405);
    expect((await send(STUDENT, { origin: 'https://other.fixture.invalid' })).status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
    expect(local.sqlite.prepare('SELECT count(*) n FROM site_member_avatars').get().n).toBe(1);
  });
  it('통합 계정의 현재 사진을 private/no-store로 제공하고 교체·삭제를 바로 반영한다', async () => {
    const first = await send();
    expect(first.status).toBe(200);
    expect(first.headers.get('Content-Type')).toBe('image/jpeg');
    expect(first.headers.get('Cache-Control')).toBe('private, no-store');
    expect(first.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(new Uint8Array(await first.arrayBuffer())).toEqual(PHOTO);
    const changed = new Uint8Array([255, 216, 0, 255, 217]);
    local.sqlite.prepare('UPDATE site_member_avatars SET jpeg=? WHERE member_id=?').run(changed, MEMBER);
    expect(new Uint8Array(await (await send(ID)).arrayBuffer())).toEqual(changed);
    local.sqlite.prepare('DELETE FROM site_member_avatars WHERE member_id=?').run(MEMBER);
    expect((await send()).status).toBe(404);
  });
  it('미확인·모호한 계정 연결이나 충돌하는 학생 클레임의 사진을 노출하지 않는다', async () => {
    local.sqlite.prepare("UPDATE site_student_links SET verified_by='unverified'").run();
    expect((await send()).status).toBe(404);
    local.sqlite.prepare("UPDATE site_student_links SET verified_by='teacher'").run();
    member(OTHER);
    expect((await send()).status).toBe(404);
    local.sqlite.prepare('DELETE FROM site_student_links WHERE member_id=?').run(OTHER);
    local.sqlite.prepare('INSERT INTO site_student_identity_claims(student_id,member_id,created_at) VALUES(?,?,?)').run(ID, OTHER, '2026-11-25');
    expect((await send()).status).toBe(404);
  });
  it('회원 없는 학생 사진을 공유하고 삭제·탈퇴 후 옛 회원 사진으로 돌아가지 않는다', async () => {
    local.sqlite.prepare('INSERT INTO student_app_avatars(student_id,jpeg) VALUES(?,?)').run(ID, PHOTO);
    local.sqlite.prepare('DELETE FROM site_student_links WHERE member_id=?').run(MEMBER);
    expect(new Uint8Array(await (await send()).arrayBuffer())).toEqual(PHOTO);
    local.sqlite.prepare("INSERT INTO site_student_links(member_id,student_id,verified_at,verified_by) VALUES(?,?,?,'teacher')")
      .run(MEMBER, STUDENT, '2026-11-25T00:00:00.000Z');
    local.sqlite.prepare('UPDATE student_app_avatars SET jpeg=NULL WHERE student_id=?').run(ID);
    expect((await send()).status).toBe(404);
    local.sqlite.prepare('UPDATE student_app_avatars SET jpeg=? WHERE student_id=?').run(PHOTO, ID);
    local.sqlite.prepare("UPDATE site_members SET status='withdrawn' WHERE id=?").run(MEMBER);
    expect((await send()).status).toBe(404);
    expect(local.sqlite.prepare('SELECT jpeg FROM student_app_avatars WHERE student_id=?').get(ID).jpeg).toBeNull();
  });
  it('정지 회원과 회수된 학생앱 권한 또는 미확인 동기화는 거부한다', async () => {
    local.sqlite.prepare("UPDATE site_members SET status='suspended' WHERE id=?").run(MEMBER);
    expect((await send()).status).toBe(404);
    local.sqlite.prepare("UPDATE site_members SET status='active' WHERE id=?").run(MEMBER);
    await writeStudentAppAccess(env, ID, { allowed: false, expectedRevision: 1 });
    expect((await send()).status).toBe(404);
    await writeStudentAppAccess(env, ID, { allowed: true, expectedRevision: 2 });
    local.sqlite.prepare(`INSERT INTO student_app_homework_sync(student_id,operation_id,requested_allowed,expected_revision,state,updated_at)
      VALUES(?,'avatar-fixture',1,0,'unknown','2026-11-25')`).run(ID);
    expect((await send()).status).toBe(404);
  });
  it('Notion 조회 중 연결·승인이 바뀌면 이전 사진을 반환하지 않는다', async () => {
    fetch.mockImplementationOnce(async () => {
      await writeStudentAppAccess(env, ID, { allowed: false, expectedRevision: 1 });
      return Response.json(upstream);
    });
    expect((await send()).status).toBe(404);
  });
  it('Notion 조회 중 강사 세션이 만료되면 사진을 반환하지 않는다', async () => {
    fetch.mockImplementationOnce(async () => {
      const expires = Date.now() + 601000;
      vi.spyOn(Date, 'now').mockReturnValue(expires);
      return Response.json(upstream);
    });
    expect((await send()).status).toBe(401);
  });
  it('삭제된 학생·다른 DB와 저장소 오류는 정보 없이 실패하고 잘못된 ID는 조회하지 않는다', async () => {
    expect((await send('invalid-id')).status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
    upstream.archived = true;
    expect((await send()).status).toBe(503);
    upstream.archived = false; upstream.parent.database_id = SITE_LEDGER_DATABASES.payment;
    expect((await send()).status).toBe(503);
    upstream.parent.database_id = SITE_LEDGER_DATABASES.student;
    local.sqlite.exec('DROP TABLE site_member_avatars');
    const response = await send();
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toMatch(/SQL|synthetic-avatar-notion|site_member/);
  });
});
