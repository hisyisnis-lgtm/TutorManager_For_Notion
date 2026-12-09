import { consumeChallenge, putChallenge, rateLimitCheck, SecurityStoreUnavailable } from './securityStore.js';
import { siteAdminPhoneAllowlist } from './siteAdminPhoneAuth.js';
import { domesticSitePhone, normalizeSitePhone, sitePhoneReady } from './sitePhoneAuth.js';

const encoder = new TextEncoder();
const NAMESPACE = 'staff-login-v1';
const TTL = 300;
const COOLDOWN = 60;
const CHALLENGE_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

export function staffMfaResponse(value, status = 200, headers = {}) {
  return Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store', ...headers } });
}

function failure(status, code, error, retryAfter) {
  return staffMfaResponse({ error, code, ...(retryAfter ? { retryAfter } : {}) }, status,
    retryAfter ? { 'Retry-After': String(retryAfter) } : {});
}

const unavailable = () => failure(503, 'staff_mfa_unavailable', '직원 이중 인증을 잠시 사용할 수 없어요. 관리자에게 문의해주세요.');
const invalidCode = () => failure(400, 'staff_mfa_verification_failed', '인증번호가 틀렸거나 만료되었습니다. 다시 확인해주세요.');
const limited = seconds => failure(429, 'staff_mfa_rate_limited', '잠시 후 다시 인증번호를 요청하거나 확인해주세요.', seconds);

// The unset value supports the client rollout. Unexpected configured values fail closed.
export const staffMfaRequired = env => env.STAFF_MFA_REQUIRED !== undefined && env.STAFF_MFA_REQUIRED !== 'false';
export const staffMfaRequiredResponse = () => failure(403, 'staff_mfa_required', '이중 인증이 필요합니다. 화면을 새로고침하고 다시 로그인해주세요.');

export function parseStaffLogin(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const keys = Object.keys(value);
  const { challengeId, code, password, useMfa, phone } = value;
  if (keys.length === 2 && typeof challengeId === 'string' && CHALLENGE_ID.test(challengeId)
    && typeof code === 'string' && /^\d{6}$/.test(code)) return { step: 'code', challengeId, code };
  if (typeof password !== 'string' || !password || password.length > 1024) return null;
  if (keys.length === 1) return { step: 'legacy', password };
  if (useMfa === true && (keys.length === 2 || keys.length === 3 && typeof phone === 'string' && phone.length <= 24)) {
    return { step: 'password', password, phone };
  }
  return null;
}

export async function staffPasswordMatches(password, expected) {
  const supplied = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(password)));
  const configured = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(expected)));
  if (typeof crypto.subtle.timingSafeEqual === 'function') return crypto.subtle.timingSafeEqual(supplied, configured);
  const key = await crypto.subtle.importKey('raw', configured, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  return crypto.subtle.verify('HMAC', key, await crypto.subtle.sign('HMAC', key, configured), supplied);
}

function configuredPhones(env) {
  return env.GAME_DB && env.JWT_SECRET && env.AUTH_PASSWORD && sitePhoneReady(env) ? siteAdminPhoneAllowlist(env) : null;
}

export const staffMfaReady = env => !!configuredPhones(env);

function challengeKey(env, challengeId, scope, binding, phones) {
  // The store HMACs the full key and both proof inputs. No credential or phone is stored.
  return JSON.stringify([challengeId, scope, binding, env.AUTH_PASSWORD, env.SITE_SESSION_SECRET, phones.map(entry => entry.phone)]);
}

export async function startStaffMfa(env, input, { scope, binding, sendPhoneSms }) {
  const phones = configuredPhones(env);
  if (!phones || typeof sendPhoneSms !== 'function') return unavailable();
  if (input.phone === undefined && phones.length > 1) {
    return failure(400, 'staff_mfa_phone_required', '등록된 직원 휴대폰 번호를 입력해주세요.');
  }
  const phone = input.phone === undefined ? phones[0].phone : normalizeSitePhone(input.phone);
  if (!phones.some(entry => entry.phone === phone)) return failure(400, 'staff_mfa_phone_invalid', '등록된 직원 휴대폰 번호를 확인해주세요.');

  // Both staff surfaces share these buckets, separate from the student SMS quota.
  for (const [key, limit, window] of [[`cooldown:${phone}`, 1, COOLDOWN], [`send:${phone}`, 5, 3600], ['send:staff', 40, 86400]]) {
    if (!await rateLimitCheck(env, `${NAMESPACE}:${key}`, limit, window)) return limited(window);
  }

  const challengeId = crypto.randomUUID();
  const key = challengeKey(env, challengeId, scope, binding, phones);
  let number;
  do { number = crypto.getRandomValues(new Uint32Array(1))[0]; } while (number >= 4_294_000_000);
  const code = String(number % 1_000_000).padStart(6, '0');
  const expiresAt = Math.floor(Date.now() / 1000) + TTL;
  try {
    await env.GAME_DB.prepare('SELECT proof_hash FROM security_challenges LIMIT 0').all();
    const delivery = await sendPhoneSms(domesticSitePhone(phone), `[하늘하늘중국어] 직원 로그인 인증번호 [${code}] (5분 내 입력)`);
    if (!delivery?.ok || delivery.state !== 'accepted') {
      return failure(503, 'staff_mfa_delivery_failed', '인증번호를 보내지 못했어요. 잠시 후 다시 요청해주세요.', COOLDOWN);
    }
    const expiresIn = expiresAt - Math.floor(Date.now() / 1000);
    if (expiresIn <= 0) return unavailable();
    await putChallenge(env, NAMESPACE, key, code, true, expiresIn);
    return staffMfaResponse({ mfaRequired: true, challengeId, expiresIn, resendAfter: COOLDOWN });
  } catch {
    return unavailable();
  }
}

export async function verifyStaffMfa(env, { challengeId, code }, { scope, binding, ip }) {
  const phones = configuredPhones(env);
  if (!phones) return unavailable();
  if (!await rateLimitCheck(env, `${NAMESPACE}:verify-ip:${ip}`, 30, TTL)) return limited(TTL);
  const attemptKey = JSON.stringify([challengeId, scope, binding]);
  if (!await rateLimitCheck(env, `${NAMESPACE}:verify-challenge:${attemptKey}`, 5, TTL)) return limited(TTL);

  try {
    const key = challengeKey(env, challengeId, scope, binding, phones);
    return await consumeChallenge(env, NAMESPACE, key, code) === true ? null : invalidCode();
  } catch (error) {
    if (error instanceof SecurityStoreUnavailable) return unavailable();
    throw error;
  }
}
