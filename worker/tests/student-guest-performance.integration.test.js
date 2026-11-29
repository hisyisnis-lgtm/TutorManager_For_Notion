import { readFileSync, writeFileSync } from 'node:fs';
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import worker from '../src/index.js';
import { siteD1 } from './helpers/siteD1.js';
import { allowSyntheticStudentApps } from './helpers/studentAppFixture.js';
import { siteAuthHash } from '../lib/siteAuth.js';
import { authorizeStudentGuest, createStudentGuestSession, revalidateStudentGuestAccess } from '../lib/siteStudentGuestAuth.js';

const ORIGIN = 'https://tiantianchinese.com';
const STUDENT = '11111111111141118111111111111111', OTHER = '22222222222242228222222222222222';
const TOKEN = 'QAABCD123456', PHONE = '+821012345678';
const STUDENT_DB = '314838fa-f2a6-8143-a6c7-e59c50f3bbdb';
const PAYMENT_DB = '314838fa-f2a6-8154-935b-edd3d2fbea83';
const CLASS_DB = '314838fa-f2a6-81bc-8b67-d9e1c8fb7ecb';
const HOMEWORK_DB = '5ce7d5ef-7b80-4795-843f-325f4ca868e2';
const NOTICE_DB = 'f93b423b-8ab0-493b-bdf3-78fde6ec430f';
let local, env, session, calls, hook, delayMs, page;
const measurements = [];

const request = (path = '/student', active = session) => new Request(`${ORIGIN}/api/site/student-app${path}`, {
  headers: { Origin: ORIGIN, Cookie: `__Host-hanul_student=${active.token}`, 'X-Student-App-Auth': 'student-otp' },
});
const send = (path, active) => worker.fetch(request(path, active), env, { waitUntil: promise => promise.catch(() => {}) });
async function guest(studentId = STUDENT) {
  const phone = studentId === STUDENT ? PHONE : '+821087654321';
  const value = await createStudentGuestSession(env, { studentId, phone, revision: 1,
    phoneHash: await siteAuthHash(env.SITE_SESSION_SECRET, 'phone-number', phone),
    reservationHash: await siteAuthHash(env.SITE_SESSION_SECRET, 'student-guest-reservation', TOKEN) });
  local.sqlite.prepare(`INSERT INTO student_app_guest_sessions(id,token_hash,csrf_hash,student_id,phone_e164,
    phone_hash,reservation_hash,access_revision,expires_at,created_at,browser_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
    .run(value.id, value.tokenHash, value.csrfHash, studentId, phone, value.phoneHash, value.reservationHash,
      value.revision, value.expires, value.created, value.browserId);
  return value;
}
function revoke() {
  local.sqlite.exec("UPDATE student_app_access SET allowed=0,revision=revision+1,revoked_at='fixture',revoked_by='fixture'");
}
beforeEach(async () => {
  local = siteD1(); allowSyntheticStudentApps(local, [STUDENT, OTHER]);
  local.sqlite.exec(readFileSync(new URL('../migrations/0037_student_app_guest_auth.sql', import.meta.url), 'utf8'));
  env = { GAME_DB: local.db, SITE_SESSION_SECRET: 'synthetic-student-guest-performance-secret-32',
    JWT_SECRET: 'synthetic-guest-performance-api-secret', NOTION_TOKEN: 'fixture-only' };
  session = await guest(); calls = []; hook = null; delayMs = 0;
  page = { object: 'page', id: STUDENT, parent: { database_id: STUDENT_DB }, properties: {
    '이름': { title: [{ plain_text: '합성 검수 학생' }] }, '전화번호': { phone_number: PHONE },
    '예약 코드': { rich_text: [{ plain_text: TOKEN }] }, VIP: { type: 'checkbox', checkbox: true },
    '공유일': { date: null }, '사용 시간 회차': { rollup: { number: 0 } },
  } };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async (raw, options = {}) => {
    const url = new URL(raw), body = JSON.parse(options.body || '{}');
    if (url.origin !== 'https://api.notion.com') throw new Error('External request is forbidden');
    const call = { path: url.pathname, body }; calls.push(call);
    if (delayMs) await new Promise(resolve => setTimeout(resolve, delayMs));
    const response = await hook?.(call);
    if (response) return response;
    if (url.pathname === `/v1/pages/${STUDENT}`) return Response.json(page);
    if (url.pathname === `/v1/pages/${OTHER}`) return Response.json({ ...page, id: OTHER,
      properties: { ...page.properties, '전화번호': { phone_number: '+821087654321' } } });
    if (url.pathname === `/v1/databases/${STUDENT_DB}/query`) return Response.json({ results: [page], has_more: false });
    if ([PAYMENT_DB, CLASS_DB, HOMEWORK_DB, NOTICE_DB].some(id => url.pathname === `/v1/databases/${id}/query`)) {
      return Response.json({ results: [], has_more: false, next_cursor: null });
    }
    throw new Error(`Unexpected synthetic path: ${url.pathname}`);
  }));
});
afterEach(() => { local.close(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('phone-authenticated student request performance and revocation', () => {
  it.each([
    ['/student', 13, 10], ['/homework', 10, 9], ['/notices', 7, 6], ['/classes?month=2026-11', 10, 9],
  ])('bounds complete Worker upstream reads for %s without storing a permission result', async (path, baseline, maximum) => {
    delayMs = 12; const start = performance.now();
    const response = await send(path); const durationMs = Math.round(performance.now() - start);
    expect(response.status).toBe(200); expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    const expectedMaximum = process.env.STUDENT_GUEST_PERF_BASELINE ? baseline : maximum;
    expect(calls.length).toBeLessThanOrEqual(expectedMaximum);
    const record = { fixture: true, path, notionFetches: calls.length, durationMs, syntheticUpstreamDelayMs: delayMs,
      productionLatencyMeasured: false };
    measurements.push(record);
    if (process.env.STUDENT_GUEST_PERF_FILE) writeFileSync(process.env.STUDENT_GUEST_PERF_FILE, JSON.stringify(measurements, null, 2) + '\n');
    const initial = calls.length;
    expect((await send(path)).status).toBe(200);
    expect(calls.length).toBe(initial * 2); // A later HTTP request rechecks everything.
  });

  it('shares only concurrent validation of one request context and refreshes after settlement', async () => {
    const context = await authorizeStudentGuest(request(), env); calls = []; delayMs = 12;
    const checks = await Promise.all(Array.from({ length: 4 }, () => revalidateStudentGuestAccess(env, context)));
    expect(checks).toEqual([null, null, null, null]);
    expect(calls).toHaveLength(process.env.STUDENT_GUEST_PERF_BASELINE ? 4 : 1);
    calls = []; revoke();
    const denied = await revalidateStudentGuestAccess(env, context);
    expect(denied.status).toBe(403); expect(calls).toHaveLength(1);
  });

  it('never merges separate request contexts or different students', async () => {
    const other = await guest(OTHER);
    const contexts = await Promise.all([authorizeStudentGuest(request(), env), authorizeStudentGuest(request('/student', other), env)]);
    calls = []; delayMs = 12;
    expect(await Promise.all(contexts.map(context => revalidateStudentGuestAccess(env, context)))).toEqual([null, null]);
    expect(calls.map(call => call.path).sort()).toEqual([`/v1/pages/${STUDENT}`, `/v1/pages/${OTHER}`].sort());
  });

  it('returns independently readable denial bodies to concurrent callers', async () => {
    const context = await authorizeStudentGuest(request(), env); calls = []; delayMs = 12;
    hook = () => { revoke(); };
    const responses = await Promise.all([revalidateStudentGuestAccess(env, context), revalidateStudentGuestAccess(env, context)]);
    expect(responses.map(response => response.status)).toEqual([403, 403]);
    expect(await Promise.all(responses.map(response => response.json()))).toEqual([
      expect.objectContaining({ code: 'student_app_not_provided' }), expect.objectContaining({ code: 'student_app_not_provided' }),
    ]);
  });

  it.each(['grant', 'session', 'phone', 'reservation', 'vip'])('discards the result when %s changes during the final business read', async change => {
    hook = call => {
      if (call.path !== `/v1/databases/${CLASS_DB}/query`) return;
      if (change === 'grant') revoke();
      if (change === 'session') local.sqlite.exec('UPDATE student_app_guest_sessions SET revoked_at=1');
      if (change === 'phone') page.properties['전화번호'].phone_number = '01011112222';
      if (change === 'reservation') page.properties['예약 코드'].rich_text[0].plain_text = 'OTHERABC1234';
      if (change === 'vip') page.properties.VIP.checkbox = false;
    };
    const response = await send('/student');
    expect([401, 403]).toContain(response.status);
    expect(await response.json()).not.toHaveProperty('timeLedger');
  });

  it('blocks a changed identity before retrying an upstream failure', async () => {
    hook = call => {
      if (call.path === `/v1/databases/${NOTICE_DB}/query`) {
        page.properties['예약 코드'].rich_text[0].plain_text = 'OTHERABC1234';
        return Response.json({ object: 'error', status: 503 }, { status: 503 });
      }
    };
    const response = await send('/notices');
    expect(response.status).toBe(401);
    expect(calls.filter(call => call.path === `/v1/databases/${NOTICE_DB}/query`)).toHaveLength(1);
  });

  it('does not expose server-only session snapshots from the context endpoint', async () => {
    const response = await send('/context');
    expect(response.status).toBe(200);
    const json = await response.json();
    for (const key of ['sessionPhoneHash', 'sessionReservationHash', 'legacyProofHash', 'sessionExpiresAt', 'sessionCsrfHash']) {
      expect(json).not.toHaveProperty(key);
    }
    expect(JSON.stringify(json)).not.toContain(PHONE);
  });
});
