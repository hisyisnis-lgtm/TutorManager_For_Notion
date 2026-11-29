import assert from 'node:assert/strict';
import { handleSiteAuthRoutes, siteOrigin } from '../../lib/siteAuth.js';

const phoneSequences = new WeakMap();

// Only synthetic configuration; delivery is always injected below, never sent.
export function fixturePhoneEnvironment(env) {
  return { ...env, SITE_PHONE_ENABLED: 'true', SOLAPI_API_KEY: 'synthetic-signup-phone-key',
    SOLAPI_API_SECRET: 'synthetic-signup-phone-secret', SOLAPI_SENDER: '0212345678' };
}

export async function verifiedSignupPhone({ env, session, phone, origin = siteOrigin(env) }) {
  if (!phone) {
    const sequence = (phoneSequences.get(env.GAME_DB) || 0) + 1;
    phoneSequences.set(env.GAME_DB, sequence);
    phone = `010${String(10000000 + sequence).padStart(8, '0')}`;
  }
  let deliveredCode;
  const send = (path, body) => handleSiteAuthRoutes(new Request(`${origin}/api/site${path}`, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.247',
      Cookie: session.cookie, 'X-CSRF-Token': session.csrfToken }, body: JSON.stringify(body),
  }), env, { sendPhoneSms: async (_phone, message) => {
    deliveredCode = message.match(/\b\d{6}\b/)?.[0];
    return { ok: true, state: 'accepted' };
  } });
  const requested = await send('/auth/phone/request', { phone, purpose: 'signup' });
  assert.equal(requested.status, 200, 'Synthetic signup phone request must succeed');
  assert.match(deliveredCode || '', /^\d{6}$/, 'Synthetic SMS must include its verification code');
  const verified = await send('/auth/phone/verify', { challengeId: (await requested.json()).challengeId, code: deliveredCode });
  assert.equal(verified.status, 200, 'Synthetic signup phone verification must succeed');
  const proof = await verified.json();
  assert.equal(proof.authenticated, undefined, 'Signup verification must not sign in an existing identity');
  assert.match(proof.registrationToken || '', /^[A-Za-z0-9_-]{43}$/);
  return { phone, phoneRegistrationToken: proof.registrationToken };
}
