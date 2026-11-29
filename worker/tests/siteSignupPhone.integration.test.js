import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleSiteAuthRoutes } from '../lib/siteAuth.js';
import { siteD1 } from './helpers/siteD1.js';
import { fixturePhoneEnvironment, verifiedSignupPhone } from './helpers/siteSignupPhone.js';

const ORIGIN = 'https://tiantianchinese.com', PASSWORD = 'Synthetic-signup-password42';
const PHONE = '01012345678', OTHER = '01087654321';
let local, env, mail, sms;
const cookie = response => response.headers.get('Set-Cookie')?.split(';')[0];
const send = (path, { session, body, method = body ? 'POST' : 'GET' } = {}) => handleSiteAuthRoutes(new Request(`${ORIGIN}/api/site${path}`, {
  method, headers: { Origin: ORIGIN, 'CF-Connecting-IP': '198.51.100.213',
    ...(session ? { Cookie: session.cookie, 'X-CSRF-Token': session.csrfToken } : {}),
    ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
}), env, { sendPhoneSms: async (_phone, text) => { sms.push(text); return { ok: true, state: 'accepted' }; } });
async function guest() {
  const response = await send('/session'); expect(response.status).toBe(200);
  return { cookie: cookie(response), ...(await response.json()) };
}
async function emailProof(session, email = 'signup@fixture.invalid') {
  const requested = await send('/auth/email/request', { session, body: { email } }); expect(requested.status).toBe(200);
  const response = await send('/auth/email/verify', { session, body: { challengeId: (await requested.json()).challengeId,
    code: mail.at(-1).text.match(/\b\d{6}\b/)[0] } }); expect(response.status).toBe(200);
  return (await response.json()).registrationToken;
}
async function phoneProof(session, phone = PHONE, purpose = 'signup') {
  const requested = await send('/auth/phone/request', { session, body: { phone, purpose } }); expect(requested.status).toBe(200);
  const response = await send('/auth/phone/verify', { session, body: { challengeId: (await requested.json()).challengeId,
    code: sms.at(-1).match(/\[(\d{6})\]/)[1] } }); expect(response.status).toBe(200);
  return { response, ...(await response.json()) };
}
async function signupInput(session, email = 'signup@fixture.invalid', phone = PHONE) {
  return { registrationToken: await emailProof(session, email), ...(await verifiedSignupPhone({ env, session, phone })),
    password: PASSWORD, passwordConfirm: PASSWORD, name: '합성 가입자', termsAccepted: true, privacyAccepted: true };
}
function seedSocial(status = 'pending') {
  const id = crypto.randomUUID(), at = new Date().toISOString();
  local.sqlite.prepare(`INSERT INTO site_members(id,status,name,email,member_code,customer_key,provider,provider_subject,
    terms_accepted_at,privacy_accepted_at,created_at,updated_at) VALUES(?,?,?,?,?,?,'google',?,?,?,?,?)`)
    .run(id, status, status === 'active' ? '기존 회원' : '', 'social@fixture.invalid', `CODE-${id}`, `CUSTOMER-${id}`, `GOOGLE-${id}`,
      status === 'active' ? at : null, status === 'active' ? at : null, at, at);
  local.sqlite.prepare("INSERT INTO site_member_identities VALUES('google',?,?,'social@fixture.invalid',?)").run(`GOOGLE-${id}`, id, at);
  return id;
}
async function socialSession(status = 'pending') {
  const session = await guest(), id = seedSocial(status);
  local.sqlite.prepare('UPDATE site_sessions SET member_id=? WHERE rowid=(SELECT MAX(rowid) FROM site_sessions)').run(id);
  return { ...session, id };
}
const releaseCooldown = () => local.sqlite.exec('UPDATE site_phone_send_cooldowns SET expires_at=0');
const unused = () => {
  expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_registration_tokens WHERE consumed_at IS NOT NULL').get().n).toBe(0);
  expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_phone_proofs WHERE consumed_at IS NOT NULL').get().n).toBe(0);
};
const noMember = () => expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_members').get().n).toBe(0);
async function rejected(response, status, code) {
  expect(response.status).toBe(status); expect((await response.json()).code).toBe(code);
}
beforeEach(() => {
  local = siteD1({ signupPhoneAuth: true }); mail = []; sms = [];
  env = fixturePhoneEnvironment({ GAME_DB: local.db, SITE_ORIGIN: ORIGIN,
    SITE_SESSION_SECRET: 'synthetic-signup-session-secret-longer-than-32', SITE_PASSWORD_SECRET: 'synthetic-signup-password-secret-longer-than-32',
    SITE_EMAIL_FROM: 'sender@fixture.invalid', SITE_EMAIL: { send: async message => { mail.push(message); return { messageId: 'synthetic-signup-mail' }; } } });
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Real external network is forbidden'); }));
});
afterEach(() => { expect(fetch).not.toHaveBeenCalled(); local.close(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('required signup-purpose phone proof', () => {
  it('requires SMS verification rather than a merely valid contact number', async () => {
    const session = await guest(), input = await signupInput(session);
    await rejected(await send('/auth/signup', { session, body: { ...input, phoneRegistrationToken: undefined } }), 400, 'phone_verification_required');
    unused(); noMember();
    expect((await send('/auth/signup', { session, body: input })).status).toBe(201);
    expect(local.sqlite.prepare('SELECT provider FROM site_member_identities ORDER BY provider').all()).toEqual([{ provider: 'email' }, { provider: 'phone' }]);
  });
  it('fails closed when phone delivery is disabled even for an already issued proof', async () => {
    const session = await guest(), input = await signupInput(session); env.SITE_PHONE_ENABLED = 'false';
    await rejected(await send('/auth/signup', { session, body: input }), 503, 'phone_not_configured'); unused(); noMember();
  });
  it('does not accept a signin-purpose OTP as signup verification', async () => {
    const session = await guest(), registrationToken = await emailProof(session), phone = await phoneProof(session, PHONE, 'signin');
    const body = { registrationToken, phoneRegistrationToken: phone.registrationToken, phone: PHONE,
      password: PASSWORD, passwordConfirm: PASSWORD, name: '합성 가입자', termsAccepted: true, privacyAccepted: true };
    await rejected(await send('/auth/signup', { session, body }), 400, 'phone_registration_expired'); unused(); noMember();
  });
  it.each(['expiry', 'phone', 'browser', 'csrf'])('rejects a changed %s without consuming either signup proof', async changed => {
    const session = await guest(), input = await signupInput(session);
    if (changed === 'expiry') local.sqlite.exec('UPDATE site_phone_proofs SET expires_at=0');
    if (changed === 'phone') input.phone = OTHER;
    if (changed === 'browser') {
      const other = await guest(); input.registrationToken = await emailProof(other, 'other@fixture.invalid');
      await rejected(await send('/auth/signup', { session: other, body: input }), 400, 'phone_registration_expired');
    } else {
      if (changed === 'csrf') local.sqlite.exec("UPDATE site_phone_proofs SET csrf_hash='different-csrf'");
      await rejected(await send('/auth/signup', { session, body: input }), 400,
        changed === 'phone' ? 'phone_registration_mismatch' : 'phone_registration_expired');
    }
    unused(); noMember();
  });
  it('keeps phone verification available when only the email proof expires', async () => {
    const session = await guest(), input = await signupInput(session);
    local.sqlite.exec('UPDATE site_registration_tokens SET expires_at=0');
    await rejected(await send('/auth/signup', { session, body: input }), 400, 'registration_expired'); unused(); noMember();
    input.registrationToken = await emailProof(session);
    expect((await send('/auth/signup', { session, body: input })).status).toBe(201);
  });
  it('does not sign into or merge a previously owned phone while verifying signup', async () => {
    const owner = await socialSession('active'), linked = await phoneProof(owner, PHONE, 'link');
    expect((await send('/auth/phone/link', { session: owner, body: { registrationToken: linked.registrationToken } })).status).toBe(200);
    releaseCooldown(); const session = await guest(), input = await signupInput(session);
    await rejected(await send('/auth/signup', { session, body: input }), 409, 'phone_already_registered');
    expect((await send('/me', { session })).status).toBe(401);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_members').get().n).toBe(1);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_registration_tokens WHERE consumed_at IS NOT NULL').get().n).toBe(0);
    expect(local.sqlite.prepare("SELECT consumed_at FROM site_phone_proofs WHERE purpose='signup'").get().consumed_at).toBeNull();
  });
  it('uses the existing send quotas for signup OTPs', async () => {
    const session = await guest();
    for (let index = 0; index < 5; index++) { await phoneProof(session); releaseCooldown(); }
    const response = await send('/auth/phone/request', { session, body: { phone: PHONE, purpose: 'signup' } });
    expect(response.status).toBe(429); expect(sms).toHaveLength(5);
  });
});

describe('atomic signup ownership and browser races', () => {
  it('lets only one concurrent signup claim a phone and leaves the losing email and phone proofs unused', async () => {
    const one = await guest(), first = await signupInput(one, 'one@fixture.invalid'); releaseCooldown();
    const two = await guest(), second = await signupInput(two, 'two@fixture.invalid');
    const results = await Promise.all([send('/auth/signup', { session: one, body: first }), send('/auth/signup', { session: two, body: second })]);
    expect(results.map(response => response.status).sort()).toEqual([201, 409]);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_members').get().n).toBe(1);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_registration_tokens WHERE consumed_at IS NULL').get().n).toBe(1);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_phone_proofs WHERE consumed_at IS NULL').get().n).toBe(1);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_member_identities').get().n).toBe(2);
  });
  it('consumes a replayed pair at most once during concurrent submissions', async () => {
    const session = await guest(), input = await signupInput(session);
    const results = await Promise.all([send('/auth/signup', { session, body: input }), send('/auth/signup', { session, body: input })]);
    expect(results.map(response => response.status).sort()).toEqual([201, 409]);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_members').get().n).toBe(1);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_member_identities').get().n).toBe(2);
    const other = await guest(), registrationToken = await emailProof(other, 'replay@fixture.invalid');
    await rejected(await send('/auth/signup', { session: other, body: { ...input, registrationToken } }), 400, 'phone_registration_expired');
  });
  it('preserves both proofs if a phone identity claim wins before the signup transaction', async () => {
    const owner = await socialSession('active'), linked = await phoneProof(owner, PHONE, 'link'); releaseCooldown();
    const session = await guest(), input = await signupInput(session), batch = local.db.batch; let claimed = false;
    local.db.batch = async statements => {
      if (!claimed) { claimed = true; expect((await send('/auth/phone/link', { session: owner, body: { registrationToken: linked.registrationToken } })).status).toBe(200); }
      return batch(statements);
    };
    await rejected(await send('/auth/signup', { session, body: input }), 409, 'phone_already_registered');
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_members').get().n).toBe(1);
    expect(local.sqlite.prepare('SELECT consumed_at FROM site_registration_tokens').get().consumed_at).toBeNull();
    expect(local.sqlite.prepare("SELECT consumed_at FROM site_phone_proofs WHERE purpose='signup'").get().consumed_at).toBeNull();
  });
  it('preserves both proofs if the browser session rotates before the transaction', async () => {
    const session = await guest(), input = await signupInput(session), batch = local.db.batch;
    local.db.batch = statements => { local.sqlite.exec('UPDATE site_sessions SET revoked_at=1'); return batch(statements); };
    await rejected(await send('/auth/signup', { session, body: input }), 401, 'session_expired'); unused(); noMember();
  });
  it('rolls back account creation and both proofs on an identity uniqueness failure', async () => {
    const session = await guest(), input = await signupInput(session);
    local.sqlite.exec("CREATE TRIGGER reject_signup_phone BEFORE INSERT ON site_member_identities WHEN NEW.provider='phone' BEGIN SELECT RAISE(ABORT,'UNIQUE constraint failed: site_member_identities.provider'); END;");
    await rejected(await send('/auth/signup', { session, body: input }), 409, 'signup_conflict'); unused(); noMember();
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_member_identities').get().n).toBe(0);
    expect(local.sqlite.prepare('SELECT revoked_at FROM site_sessions').get().revoked_at).toBeNull();
  });
  it('rolls back if a trigger removes phone proof after inserting the member', async () => {
    const session = await guest(), input = await signupInput(session);
    local.sqlite.exec('CREATE TRIGGER remove_signup_proof AFTER INSERT ON site_members BEGIN DELETE FROM site_phone_proofs; END;');
    await rejected(await send('/auth/signup', { session, body: input }), 409, 'signup_conflict'); unused(); noMember();
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_phone_proofs').get().n).toBe(1);
  });
  it('uses one time snapshot for the complete signup transaction across a clock boundary', async () => {
    const session = await guest(), input = await signupInput(session), started = Date.now(), prepare = local.db.prepare;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(started);
    local.sqlite.prepare('UPDATE site_phone_proofs SET expires_at=?').run(Math.floor(started / 1000) + 1);
    let identities = 0;
    local.db.prepare = sql => {
      if (sql.startsWith('INSERT INTO site_member_identities') && ++identities === 2) clock.mockReturnValue(started + 2000);
      return prepare(sql);
    };
    expect((await send('/auth/signup', { session, body: input })).status).toBe(201);
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_member_identities').get().n).toBe(2);
    expect(local.sqlite.prepare('SELECT consumed_at FROM site_phone_proofs').get().consumed_at).not.toBeNull();
  });
});

describe('pending social signup verification', () => {
  it('permits signup verification for a pending social member while retaining signin/link restrictions', async () => {
    const session = await socialSession();
    for (const purpose of ['signin', 'link']) expect((await send('/auth/phone/request', { session, body: { phone: PHONE, purpose } })).status).toBe(409);
    const proof = await phoneProof(session); expect(proof.authenticated).toBeUndefined();
    const response = await send('/auth/profile-complete', { session, body: { name: '소셜 가입자', phone: PHONE,
      phoneRegistrationToken: proof.registrationToken, email: 'replacement@fixture.invalid', termsAccepted: true, privacyAccepted: true } });
    expect(response.status).toBe(200);
    expect((await response.json()).member).toMatchObject({ email: 'social@fixture.invalid', phone: PHONE, profileComplete: true });
    expect(local.sqlite.prepare('SELECT provider FROM site_member_identities ORDER BY provider').all()).toEqual([{ provider: 'google' }, { provider: 'phone' }]);
    await rejected(await send('/me', { method: 'PUT', session, body: { phone: OTHER } }), 409, 'phone_verification_required');
    releaseCooldown(); const anonymous = await guest(), signedIn = await phoneProof(anonymous, PHONE, 'signin');
    expect(signedIn.authenticated).toBe(true); expect(signedIn.member.id).toBe(session.id);
  });
  it.each(['missing', 'mismatch', 'expiry', 'rotation'])('keeps the pending member and phone proof untouched on %s', async reason => {
    const session = await socialSession(), proof = await phoneProof(session);
    const body = { name: '소셜 가입자', phone: PHONE, phoneRegistrationToken: proof.registrationToken, termsAccepted: true, privacyAccepted: true };
    if (reason === 'missing') delete body.phoneRegistrationToken;
    if (reason === 'mismatch') body.phone = OTHER;
    if (reason === 'expiry') local.sqlite.exec('UPDATE site_phone_proofs SET expires_at=0');
    if (reason === 'rotation') { const batch = local.db.batch; local.db.batch = statements => { local.sqlite.exec('UPDATE site_sessions SET revoked_at=1'); return batch(statements); }; }
    await rejected(await send('/auth/profile-complete', { session, body }), reason === 'rotation' ? 401 : 400,
      { missing: 'phone_verification_required', mismatch: 'phone_registration_mismatch', expiry: 'phone_registration_expired', rotation: 'session_expired' }[reason]);
    expect(local.sqlite.prepare('SELECT status,name,phone FROM site_members').get()).toEqual({ status: 'pending', name: '', phone: '' }); unused();
    expect(local.sqlite.prepare('SELECT COUNT(*) n FROM site_member_identities').get().n).toBe(1);
  });
  it('rolls back a social completion if phone ownership insertion fails', async () => {
    const session = await socialSession(), proof = await phoneProof(session);
    local.sqlite.exec("CREATE TRIGGER reject_social_phone BEFORE INSERT ON site_member_identities WHEN NEW.provider='phone' BEGIN SELECT RAISE(ABORT,'UNIQUE constraint failed: site_member_identities.provider'); END;");
    await rejected(await send('/auth/profile-complete', { session, body: { name: '소셜 가입자', phone: PHONE,
      phoneRegistrationToken: proof.registrationToken, termsAccepted: true, privacyAccepted: true } }), 409, 'signup_conflict');
    expect(local.sqlite.prepare('SELECT status,name,phone FROM site_members').get()).toEqual({ status: 'pending', name: '', phone: '' }); unused();
  });
  it('does not consume social phone proof if an ignored member update prevents completion', async () => {
    const session = await socialSession(), proof = await phoneProof(session);
    local.sqlite.exec("CREATE TRIGGER ignore_social_completion BEFORE UPDATE OF status ON site_members WHEN OLD.status='pending' BEGIN SELECT RAISE(IGNORE); END;");
    await rejected(await send('/auth/profile-complete', { session, body: { name: '소셜 가입자', phone: PHONE,
      phoneRegistrationToken: proof.registrationToken, termsAccepted: true, privacyAccepted: true } }), 409, 'signup_conflict');
    expect(local.sqlite.prepare('SELECT status,name,phone FROM site_members').get()).toEqual({ status: 'pending', name: '', phone: '' }); unused();
  });
});


describe('optional explicit signup gender', () => {
  it.each(['male', 'female', null])('stores email signup gender %s and returns it from session and member snapshots', async gender => {
    const session = await guest(), input = { ...(await signupInput(session)), gender };
    const response = await send('/auth/signup', { session, body: input });
    expect(response.status).toBe(201);
    const result = await response.json(), memberSession = { cookie: cookie(response), csrfToken: result.csrfToken };
    expect(result.member.gender).toBe(gender);
    expect(local.sqlite.prepare('SELECT gender FROM site_members WHERE id=?').get(result.member.id).gender).toBe(gender);
    expect((await (await send('/session', { session: memberSession })).json()).member.gender).toBe(gender);
    expect((await (await send('/me', { session: memberSession })).json()).member.gender).toBe(gender);
    const preserved = await send('/me', { method: 'PUT', session: memberSession, body: { nickname: '변경한 별명' } });
    expect(preserved.status).toBe(200); expect((await preserved.json()).member.gender).toBe(gender);
    const invalid = await send('/me', { method: 'PUT', session: memberSession, body: { gender: 'inferred' } });
    expect(invalid.status).toBe(400);
    expect(local.sqlite.prepare('SELECT gender FROM site_members WHERE id=?').get(result.member.id).gender).toBe(gender);
    const cleared = await send('/me', { method: 'PUT', session: memberSession, body: { gender: null } });
    expect(cleared.status).toBe(200);
    const clearedMember = (await cleared.json()).member;
    expect(clearedMember.gender).toBeNull();
    expect(clearedMember.nickname).toBe('변경한 별명');
    expect(clearedMember.phone).toBe(PHONE);
    expect((await send('/me', { method: 'PUT', session: memberSession, body: {} })).status).toBe(400);
  });

  it.each(['male', 'female', null])('stores explicit social profile completion gender %s', async gender => {
    const session = await socialSession(), proof = await verifiedSignupPhone({ env, session, phone: PHONE });
    const body = { name: '소셜 가입자', ...proof, termsAccepted: true, privacyAccepted: true, gender };
    const invalid = await send('/auth/profile-complete', { session, body: { ...body, gender: 'unrecognized' } });
    expect(invalid.status).toBe(400);
    expect(local.sqlite.prepare('SELECT status,gender FROM site_members WHERE id=?').get(session.id)).toEqual({ status: 'pending', gender: null });
    const response = await send('/auth/profile-complete', { session, body });
    expect(response.status).toBe(200); expect((await response.json()).member.gender).toBe(gender);
    expect(local.sqlite.prepare('SELECT gender FROM site_members WHERE id=?').get(session.id).gender).toBe(gender);
  });

  it('rejects unsupported signup gender before consuming valid phone and email proofs', async () => {
    const session = await guest(), input = await signupInput(session);
    const invalid = await send('/auth/signup', { session, body: { ...input, gender: '여성' } });
    expect(invalid.status).toBe(400); unused(); noMember();
    expect((await send('/auth/signup', { session, body: { ...input, gender: 'female' } })).status).toBe(201);
  });
});
