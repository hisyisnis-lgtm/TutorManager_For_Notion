import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.js';
import { phoneQuotaDay } from '../lib/sitePhoneAuth.js';
import { siteD1 } from './helpers/siteD1.js';

const ADMIN_ORIGIN = 'https://staff.example.invalid';
const PWA_ORIGIN = 'http://localhost:5173';
const INSIGHTS_ORIGIN = 'https://hanul-insights.pages.dev';
const ADMIN_PATH = '/api/site/admin';
const PHONE = '01000000058';
const OTHER_PHONE = '01000000059';
const PASSWORD = 'synthetic-staff-password';
let local, env, messages;

function request(path, { body, token, session, origin = PWA_ORIGIN, headers = {} } = {}) {
  return worker.fetch(new Request(`https://worker.fixture.invalid${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      Origin: origin, 'Sec-Fetch-Site': 'same-origin', 'CF-Connecting-IP': '198.51.100.83',
      ...(session ? { Cookie: session.cookie, 'X-CSRF-Token': session.csrfToken } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  }), env, { waitUntil() {} });
}

const teacherLogin = (body, origin = PWA_ORIGIN) => request('/auth/login', { body, origin });
const admin = (path, options = {}) => request(`${ADMIN_PATH}${path}`, { origin: ADMIN_ORIGIN, ...options });
const adminLogin = (session, body, headers) => admin('/auth/login', { session, body, headers });
const sessionFrom = async response => ({
  cookie: response.headers.get('Set-Cookie')?.split(';')[0],
  ...await response.json(),
});
const codeSent = () => messages.at(-1).text.match(/\[(\d{6})\]/)[1];
const startBody = { password: PASSWORD, useMfa: true };
const teacherCount = () => local.sqlite.prepare('SELECT count(*) n FROM teacher_sessions').get().n;
const adminCount = () => local.sqlite.prepare("SELECT count(*) n FROM site_admin_sessions WHERE role='teacher' AND revoked_at IS NULL").get().n;

async function challengeFrom(response) {
  expect(response.status).toBe(200);
  expect(response.headers.get('Set-Cookie')).toBeNull();
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  const challenge = await response.json();
  expect(challenge).toEqual({
    mfaRequired: true, challengeId: expect.any(String), expiresIn: expect.any(Number), resendAfter: 60,
  });
  expect(challenge.expiresIn).toBeGreaterThan(0);
  expect(challenge.expiresIn).toBeLessThanOrEqual(300);
  return { challengeId: challenge.challengeId, code: codeSent() };
}

beforeEach(() => {
  local = siteD1({ signupPhoneAuth: true });
  for (const file of ['0014_site_admin_sessions.sql', '0031_site_admin_phone_auth.sql']) {
    local.sqlite.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8'));
  }
  env = {
    GAME_DB: local.db, AUTH_PASSWORD: PASSWORD, JWT_SECRET: 'synthetic-worker-signing-key',
    SITE_ADMIN_ENABLED: 'true', SITE_ORIGIN: ADMIN_ORIGIN,
    STAFF_MFA_REQUIRED: 'true', SITE_PHONE_ENABLED: 'true', SITE_PHONE_DAILY_LIMIT: '1',
    SITE_SESSION_SECRET: 'synthetic-administrator-key-longer-than-32', SOLAPI_API_KEY: 'example-sms-key',
    SOLAPI_API_SECRET: 'example-sms-secret', SOLAPI_SENDER: '01000000057',
    SITE_ADMIN_PHONE_ALLOWLIST: JSON.stringify([{ name: '테스트 운영자', phone: PHONE }]),
  };
  messages = [];
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    if (url !== 'https://api.solapi.com/messages/v4/send') throw new Error('Unmocked network denied');
    messages.push(JSON.parse(init.body).message);
    return Response.json({ statusCode: '2000' });
  }));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  local.close();
});

describe('staff login with production routes and isolated fixtures', () => {
  it.each([PWA_ORIGIN, INSIGHTS_ORIGIN])('issues a bearer session only after password and one-use proof for %s', async origin => {
    expect((await teacherLogin({ password: 'wrong', useMfa: true }, origin)).status).toBe(401);
    expect((await teacherLogin({ password: PASSWORD }, origin)).status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
    const response = await teacherLogin(startBody, origin);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(origin);
    const proof = await challengeFrom(response);
    expect(teacherCount()).toBe(0);
    expect(messages).toHaveLength(1);
    expect(messages[0].to).toBe(PHONE);
    const stored = local.sqlite.prepare('SELECT key_hash, proof_hash, payload FROM security_challenges').get();
    expect(stored).toMatchObject({ key_hash: expect.stringMatching(/^[0-9a-f]{64}$/), proof_hash: expect.stringMatching(/^[0-9a-f]{64}$/), payload: 'true' });
    expect(stored.proof_hash).not.toBe(proof.code);
    const results = await Promise.all([teacherLogin(proof, origin), teacherLogin(proof, origin)]);
    expect(results.map(result => result.status).sort()).toEqual([200, 400]);
    const { token } = await results.find(result => result.ok).json();
    expect(teacherCount()).toBe(1);
    expect((await request('/booking/time-slots', { token })).status).toBe(200);
  });

  it('requires an anonymous administrator session and issues only a rotated admin cookie after confirmation', async () => {
    const initial = await sessionFrom(await admin('/session'));
    const other = await sessionFrom(await admin('/session'));
    expect(initial).toMatchObject({ authenticated: false, phoneLoginAvailable: false, staffMfaAvailable: true, staffMfaRequired: true });
    expect((await adminLogin(initial, startBody, { 'X-CSRF-Token': other.csrfToken })).status).toBe(403);
    expect((await adminLogin(initial, { password: 'wrong', useMfa: true })).status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
    const proof = await challengeFrom(await adminLogin(initial, startBody));
    expect(adminCount()).toBe(0);
    expect((await adminLogin(other, proof)).status).toBe(400);
    expect((await teacherLogin(proof)).status).toBe(400);
    const result = await adminLogin(initial, proof);
    expect(result.status).toBe(200);
    expect(result.headers.get('Set-Cookie')).toContain('HttpOnly');
    const authenticated = await sessionFrom(result);
    expect(authenticated).toMatchObject({ authenticated: true, admin: { role: 'teacher' } });
    expect(authenticated).not.toHaveProperty('token');
    expect(authenticated.cookie).not.toBe(initial.cookie);
    expect(authenticated.csrfToken).not.toBe(initial.csrfToken);
    expect(adminCount()).toBe(1);
    expect(teacherCount()).toBe(0);
    expect((await adminLogin(initial, proof)).status).toBe(401);
  });

  it('rejects cross-origin use between PWA and insights and drops in-flight proofs after rotation', async () => {
    const proof = await challengeFrom(await teacherLogin(startBody));
    expect((await teacherLogin(proof, INSIGHTS_ORIGIN)).status).toBe(400);
    env.AUTH_PASSWORD += '-changed';
    expect((await teacherLogin(proof)).status).toBe(400);
    expect(teacherCount()).toBe(0);
  });

  it('limits wrong codes and rejects expired proofs', async () => {
    const proof = await challengeFrom(await teacherLogin(startBody));
    const wrongCode = proof.code === '000000' ? '111111' : '000000';
    for (let attempt = 0; attempt < 5; attempt++) {
      expect((await teacherLogin({ ...proof, code: wrongCode })).status).toBe(400);
    }
    expect((await teacherLogin(proof)).status).toBe(429);
    local.sqlite.exec('UPDATE security_rate_limits SET expires_at=0');
    const expired = await challengeFrom(await teacherLogin(startBody));
    local.sqlite.exec('UPDATE security_challenges SET expires_at=0');
    expect((await teacherLogin(expired)).status).toBe(400);
    expect(teacherCount()).toBe(0);
  });

  it('only sends to the allowlisted number and keeps student SMS quota unchanged', async () => {
    env.SITE_ADMIN_PHONE_ALLOWLIST = JSON.stringify([{ name: '테스트 운영자 A', phone: PHONE }, { name: '테스트 운영자 B', phone: OTHER_PHONE }]);
    const day = phoneQuotaDay(Math.floor(Date.now() / 1000));
    local.sqlite.prepare('INSERT INTO site_phone_daily_usage(day,sends) VALUES (?,1)').run(day);
    for (const [body, code] of [[startBody, 'staff_mfa_phone_required'],
      [{ ...startBody, phone: '01000000060' }, 'staff_mfa_phone_invalid']]) {
      const denied = await teacherLogin(body);
      expect(denied.status).toBe(400);
      expect(await denied.json()).toMatchObject({ code });
    }
    expect(fetch).not.toHaveBeenCalled();
    await challengeFrom(await teacherLogin({ ...startBody, phone: '010-0000-0059' }));
    expect(messages[0].to).toBe(OTHER_PHONE);
    const anonymous = await sessionFrom(await admin('/session'));
    const limited = await adminLogin(anonymous, { ...startBody, phone: OTHER_PHONE });
    expect(limited.status).toBe(429);
    expect(limited.headers.get('Retry-After')).toBe('60');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(local.sqlite.prepare('SELECT sends FROM site_phone_daily_usage WHERE day=?').get(day).sends).toBe(1);
  });

  it('closes legacy teacher password and administrator password and phone paths when enforcement starts', async () => {
    env.SITE_ENVIRONMENT = 'development';
    env.STAFF_MFA_REQUIRED = 'false';
    const passwordOnly = await teacherLogin({ password: PASSWORD });
    const { token } = await passwordOnly.json();
    expect(passwordOnly.status).toBe(200);
    const oldAdmin = await sessionFrom(await adminLogin(await sessionFrom(await admin('/session')), { password: PASSWORD }));
    expect(oldAdmin.authenticated).toBe(true);
    const initial = await sessionFrom(await admin('/session'));
    const legacyResponse = await admin('/auth/phone/request', { session: initial, body: { phone: PHONE } });
    expect(legacyResponse.status).toBe(200);
    const { challengeId } = await legacyResponse.json();
    env.STAFF_MFA_REQUIRED = 'true';
    expect((await teacherLogin({ password: PASSWORD })).status).toBe(403);
    expect((await adminLogin(initial, { password: PASSWORD })).status).toBe(403);
    expect((await admin('/auth/phone/request', { session: initial, body: { phone: PHONE } })).status).toBe(403);
    expect((await admin('/auth/phone/verify', { session: initial, body: { challengeId, code: codeSent() } })).status).toBe(403);
    expect((await adminLogin(initial, { challengeId, code: codeSent() })).status).toBe(400);
    expect((await request('/booking/time-slots', { token })).status).toBe(200);
    expect(await (await admin('/session', { session: oldAdmin })).json()).toMatchObject({ authenticated: true, expiresAt: oldAdmin.expiresAt });
    expect(teacherCount()).toBe(1);
    expect(adminCount()).toBe(1);
  });

  it.each([undefined, 'false'])('keeps both factors required in production with MFA override %s', async override => {
    env.SITE_ENVIRONMENT = 'production';
    if (override === undefined) delete env.STAFF_MFA_REQUIRED;
    else env.STAFF_MFA_REQUIRED = override;
    const anonymous = await sessionFrom(await admin('/session'));
    expect(anonymous.staffMfaRequired).toBe(true);
    expect(anonymous.phoneLoginAvailable).toBe(false);
    expect((await teacherLogin({ password: PASSWORD })).status).toBe(403);
    expect((await adminLogin(anonymous, { password: PASSWORD })).status).toBe(403);
    expect((await admin('/auth/phone/request', { session: anonymous, body: { phone: PHONE } })).status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
    const challenge = await challengeFrom(await teacherLogin(startBody));
    expect((await teacherLogin(challenge)).status).toBe(200);
  });

  it('fails closed without staff configuration or OTP persistence and after uncertain delivery', async () => {
    const allowlist = env.SITE_ADMIN_PHONE_ALLOWLIST;
    delete env.SITE_ADMIN_PHONE_ALLOWLIST;
    expect((await teacherLogin(startBody)).status).toBe(503);
    expect(fetch).not.toHaveBeenCalled();
    env.SITE_ADMIN_PHONE_ALLOWLIST = allowlist;
    fetch.mockRejectedValueOnce(new Error('Synthetic delivery timeout'));
    const unavailable = await teacherLogin(startBody);
    expect(unavailable.status).toBe(503);
    expect(await unavailable.json()).toMatchObject({ code: 'staff_mfa_delivery_failed' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(local.sqlite.prepare('SELECT count(*) AS n FROM security_challenges').get().n).toBe(0);
    local.sqlite.exec('UPDATE security_rate_limits SET expires_at=0; DROP TABLE security_challenges');
    expect((await teacherLogin(startBody)).status).toBe(503);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(teacherCount()).toBe(0);
  });
});
