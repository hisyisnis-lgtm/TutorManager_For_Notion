// A phone login identity is verified ownership, never the editable profile phone.
export function normalizeSitePhone(value) {
  if (typeof value !== 'string' || value.length > 24 || !/^[+\d\s()-]+$/.test(value)) return null;
  const compact = value.replace(/[\s()-]/g, '');
  if (/^010\d{8}$/.test(compact)) return `+82${compact.slice(1)}`;
  return /^\+8210\d{8}$/.test(compact) ? compact : null;
}
export const domesticSitePhone = value => `0${value.slice(3)}`;
export function maskSitePhone(value) {
  const normalized = normalizeSitePhone(value);
  return normalized ? `010-****-${normalized.slice(-4)}` : null;
}
export function sitePhoneDailyLimit(env) {
  const raw = env.SITE_PHONE_DAILY_LIMIT === undefined ? '100' : env.SITE_PHONE_DAILY_LIMIT;
  return typeof raw === 'string' && /^[1-9]\d{0,4}$/.test(raw) && Number(raw) <= 10000 ? Number(raw) : null;
}
export function sitePhoneReady(env) {
  return env.SITE_PHONE_ENABLED === 'true' && sitePhoneDailyLimit(env) !== null
    && typeof env.SOLAPI_API_KEY === 'string' && env.SOLAPI_API_KEY.length > 0
    && typeof env.SOLAPI_API_SECRET === 'string' && env.SOLAPI_API_SECRET.length > 0
    && typeof env.SOLAPI_SENDER === 'string' && /^0\d{8,10}$/.test(env.SOLAPI_SENDER);
}
export const phoneQuotaDay = now => new Date(now * 1000 + 9 * 3600_000).toISOString().slice(0, 10);
export const phoneQuotaRetryAfter = now => (Math.floor((now + 9 * 3600) / 86400) + 1) * 86400 - 9 * 3600 - now;

const phoneFailure = (status, code, error, retryAfter) => Response.json({ error, code, ...(retryAfter ? { retryAfter } : {}) },
  { status, headers: { 'Cache-Control': 'private, no-store', ...(retryAfter ? { 'Retry-After': String(retryAfter) } : {}) } });
export async function issueSitePhoneChallenge(env, { phone, purpose, access, sessionGuard, table = 'site_phone_challenges',
  hash, enforceRate, ip, sendPhoneSms }) {
  if (!['site_phone_challenges', 'student_app_guest_challenges'].includes(table)) throw new Error('Invalid phone challenge store');
  if (!sitePhoneReady(env) || typeof sendPhoneSms !== 'function') return phoneFailure(503, 'phone_not_configured', '휴대폰 인증을 준비 중입니다.');
  const current = Math.floor(Date.now() / 1000), phoneHash = await hash('phone-number', phone);
  const retryAfter = async (rate = 0) => {
    const quota = await env.GAME_DB.prepare(`SELECT
      COALESCE((SELECT expires_at FROM site_phone_send_cooldowns WHERE phone_hash=?1),0) AS cooldown_expires_at,
      COALESCE((SELECT sends FROM site_phone_daily_usage WHERE day=?2),0) AS sends`).bind(phoneHash, phoneQuotaDay(current)).first();
    return Math.max(rate, 0, quota.cooldown_expires_at - current,
      quota.sends >= sitePhoneDailyLimit(env) ? phoneQuotaRetryAfter(current) : 0);
  };
  const limited = await enforceRate([[`phone-send-ip:${ip}`, 20, 3600], [`phone-send:${phone}`, 5, 3600], [`phone-send-session:${access.session.id}`, 5, 3600]]);
  if (limited) return phoneFailure(429, 'phone_rate_limited', '잠시 후 다시 인증번호를 요청해주세요.', await retryAfter(Number(limited.headers.get('Retry-After'))));
  let number;
  do { number = crypto.getRandomValues(new Uint32Array(1))[0]; } while (number >= 4_294_000_000);
  const code = String(number % 1_000_000).padStart(6, '0'), id = crypto.randomUUID();
  const domain = table === 'site_phone_challenges' ? 'phone-code' : 'student-app-phone-code';
  const proof = await hash(`${domain}:${id}`, code), base = [access.session.member_id || null, access.session.id, access.session.csrf_hash, current];
  await env.GAME_DB.batch([
    env.GAME_DB.prepare(`INSERT INTO ${table}(id,phone_e164,phone_hash,purpose,member_id,session_id,csrf_hash,proof_hash,expires_at,created_at)
      SELECT ?5,?6,?7,?8,?1,?2,?3,?9,?10,?11 WHERE ${sessionGuard}
      AND NOT EXISTS(SELECT 1 FROM site_phone_send_cooldowns WHERE phone_hash=?7 AND expires_at>?4)
      AND COALESCE((SELECT sends FROM site_phone_daily_usage WHERE day=?12),0)<?13`)
      .bind(...base, id, phone, phoneHash, purpose, proof, current + 300, new Date().toISOString(), phoneQuotaDay(current), sitePhoneDailyLimit(env)),
    env.GAME_DB.prepare(`INSERT INTO site_phone_daily_usage(day,sends) SELECT ?2,1 FROM ${table} WHERE id=?1
      ON CONFLICT(day) DO UPDATE SET sends=sends+1`).bind(id, phoneQuotaDay(current)),
    env.GAME_DB.prepare(`INSERT INTO site_phone_send_cooldowns(phone_hash,expires_at) SELECT phone_hash,?2 FROM ${table} WHERE id=?1
      ON CONFLICT(phone_hash) DO UPDATE SET expires_at=excluded.expires_at`).bind(id, current + 60),
    env.GAME_DB.prepare(`UPDATE ${table} SET consumed_at=?3,delivery_state='superseded'
      WHERE phone_hash=?2 AND id!=?1 AND consumed_at IS NULL AND EXISTS(SELECT 1 FROM ${table} WHERE id=?1)`).bind(id, phoneHash, current),
  ]);
  if (!await env.GAME_DB.prepare(`SELECT id FROM ${table} WHERE id=?1`).bind(id).first()) {
    const wait = await retryAfter();
    if (wait > 0) return phoneFailure(429, 'phone_rate_limited', '잠시 후 다시 인증번호를 요청해주세요.', wait);
    return phoneFailure(401, 'session_expired', '세션이 변경되었습니다. 화면을 새로고침해주세요.');
  }
  let delivered;
  try { delivered = await sendPhoneSms(domesticSitePhone(phone), `[하늘하늘중국어] 인증번호 [${code}] (5분 내 입력)`); }
  catch { delivered = { ok: false, state: 'unknown' }; }
  if (!delivered?.ok || delivered.state !== 'accepted') {
    await env.GAME_DB.prepare(`UPDATE ${table} SET delivery_state=?1,consumed_at=?2 WHERE id=?3 AND delivery_state='pending'`)
      .bind(delivered?.state === 'failed' ? 'failed' : 'unknown', Math.floor(Date.now() / 1000), id).run();
    return phoneFailure(503, 'phone_delivery_failed', '인증번호를 보내지 못했어요. 잠시 후 다시 요청해주세요.');
  }
  base[3] = Math.floor(Date.now() / 1000);
  const accepted = await env.GAME_DB.prepare(`UPDATE ${table} SET delivery_state='accepted'
    WHERE id=?5 AND delivery_state='pending' AND consumed_at IS NULL AND expires_at>?4 AND ${sessionGuard} RETURNING id`).bind(...base, id).first();
  return accepted ? { challengeId: id, expiresIn: 300, resendAfter: 60 }
    : phoneFailure(400, 'phone_verification_failed', '인증번호가 틀렸거나 만료되었습니다. 다시 요청해주세요.');
}
