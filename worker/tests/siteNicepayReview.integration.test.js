import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleSiteAuthRoutes, hashSitePassword, authorizeSiteMember } from '../lib/siteAuth.js';
import { authorizeSiteAdminRequest, handleSiteAdminAuthRoutes } from '../lib/siteAdminAuth.js';
import { handleSiteNicepayReviewRoutes } from '../lib/siteNicepayReview.js';
import { handleSiteShopRoutes } from '../lib/siteShop.js';
import worker from '../src/index.js';
import { siteD1 } from './helpers/siteD1.js';

const ORIGIN = 'https://tiantianchinese.com';
const PATH = '/api/site/review-checkout';
const RETURN_PATH = '/api/site/payments/nicepay/review-return';
const ADMIN_PATH = '/api/site/admin/review-account';
const REVIEW_EMAIL = 'nicepay-review@tiantianchinese.com';
const SLUG = 'synthetic-review-notebook';
const PASSWORD = 'Synthetic-review-password42';
const PASSWORD_SECRET = 'synthetic-review-password-secret-32-characters';
const SESSION_SECRET = 'synthetic-review-session-secret-32-characters';
let local, env, credential, owner, other, fetcher;

const cookie = response => response.headers.get('Set-Cookie').split(';')[0];
async function send(path = PATH, { method = 'GET', account, body, rawBody, origin = ORIGIN, csrf = true,
  type = 'application/json', headers = {}, throughWorker = false } = {}) {
  const request = new Request(`${ORIGIN}${path}`, { method,
    headers: { ...(origin ? { Origin: origin } : {}),
      ...(account?.cookie ? { Cookie: account.cookie } : {}),
      ...(account?.csrfToken && csrf ? { 'X-CSRF-Token': account.csrfToken } : {}),
      'Content-Type': type, ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : rawBody !== undefined ? { body: rawBody,
      ...(rawBody instanceof ReadableStream ? { duplex: 'half' } : {}) } : {}) });
  if (throughWorker) return worker.fetch(request, env, { waitUntil() {} });
  return await handleSiteNicepayReviewRoutes(request, env, {}, { authorizeTeacher: authorizeSiteAdminRequest })
    || await handleSiteAdminAuthRoutes(request, env)
    || await handleSiteShopRoutes(request, env, {}) || await handleSiteAuthRoutes(request, env);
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
  const response = await send('/api/site/auth/login', { method: 'POST',
    account: { cookie: cookie(guest), ...(await guest.json()) }, body: { email, password: PASSWORD } });
  expect(response.status).toBe(200);
  return { id, cookie: cookie(response), ...(await response.json()) };
}

function snapshot() {
  return JSON.stringify({ products: local.sqlite.prepare('SELECT * FROM site_shop_products ORDER BY slug').all(),
    orders: local.sqlite.prepare('SELECT * FROM site_shop_orders ORDER BY id').all(),
    sessions: local.sqlite.prepare('SELECT * FROM site_sessions ORDER BY id').all(),
    coupons: local.sqlite.prepare('SELECT * FROM site_shop_coupons ORDER BY id').all(),
    refunds: local.sqlite.prepare('SELECT * FROM site_shop_refunds ORDER BY id').all(),
    inbox: local.sqlite.prepare('SELECT * FROM site_shop_webhook_inbox ORDER BY id').all() });
}

beforeAll(async () => { credential = await hashSitePassword(PASSWORD, PASSWORD_SECRET); });
beforeEach(async () => {
  local = siteD1();
  for (const migration of ['0012_site_shop.sql', '0013_site_shop_payssam.sql', '0014_site_admin_sessions.sql', '0015_site_content.sql', '0016_site_shop_smartstore.sql',
    '0017_site_shop_thumbnails.sql', '0020_site_shop_coupons.sql', '0021_site_shop_shipping_note.sql',
    '0022_site_shop_regional_shipping.sql', '0023_site_shop_free_shipping.sql', '0024_site_shop_bundle_orders.sql',
    '0029_site_shop_recovery.sql']) {
    local.sqlite.exec(readFileSync(new URL(`../migrations/${migration}`, import.meta.url), 'utf8'));
  }
  local.sqlite.exec(`INSERT INTO site_shop_products(slug,name,description,product_type,price,shipping_fee,stock,active,
    terms_version,refund_policy,delivery_policy,smartstore_active,free_shipping_threshold,created_at,updated_at)
    VALUES('${SLUG}','합성 예문노트','격리된 검수 전용 상품','physical',7000,3000,0,0,
      'synthetic-v1','합성 반품 안내','합성 배송 안내',1,50000,'2026-12-08','2026-12-08')`);
  env = { GAME_DB: local.db, SITE_ORIGIN: ORIGIN, SITE_SESSION_SECRET: SESSION_SECRET,
    SITE_ENVIRONMENT: 'development', STAFF_MFA_REQUIRED: 'false',
    JWT_SECRET: 'synthetic-review-security-secret', SITE_ADMIN_ENABLED: 'true', AUTH_PASSWORD: 'Synthetic-admin-password42',
    SITE_PASSWORD_SECRET: PASSWORD_SECRET, SITE_NICEPAY_REVIEW_ENABLED: 'true',
    SITE_NICEPAY_REVIEW_PRODUCT_SLUG: SLUG, SITE_NICEPAY_MODE: 'live',
    SITE_NICEPAY_CLIENT_ID: `R2_${'a'.repeat(32)}` };
  owner = await account('owner');
  other = await account('other');
  env.SITE_NICEPAY_REVIEW_MEMBER_ID = owner.id;
  fetcher = vi.fn(async () => { throw new Error('external_http_forbidden'); });
  vi.stubGlobal('fetch', fetcher);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); local.close(); });

describe('retired SDK-only purchase paths', () => {
  it('retires the old GET and POST routes without exposing SDK credentials or creating an order', async () => {
    const before = snapshot();
    for (const account of [undefined, owner, other]) for (const method of ['GET', 'POST']) {
      const response = await send(PATH, { account, method, ...(method === 'POST' ? { body: { productId: SLUG } } : {}) });
      expect(response.status).toBe(410);
      const data = await response.json();
      expect(data).toEqual({ error: '상품 상세에서 구매를 진행해주세요.', code: 'normal_checkout_required' });
      expect(JSON.stringify(data)).not.toContain(env.SITE_NICEPAY_CLIENT_ID);
    }
    expect(snapshot()).toBe(before);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('retires the old external return without approving or trusting provider fields', async () => {
    const before = snapshot();
    const response = await send(RETURN_PATH, { method: 'POST', rawBody: 'authResultCode=0000&orderId=review_old&amount=10000',
      origin: 'https://pay.nicepay.co.kr', type: 'application/x-www-form-urlencoded', throughWorker: true });
    expect(response.status).toBe(410);
    expect(response.headers.get('Location')).toBeNull();
    expect(response.headers.get('Access-Control-Allow-Credentials')).toBeNull();
    expect(snapshot()).toBe(before);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
describe('session capability for the existing restricted shop account', () => {
  it('identifies the active allowlisted account without inventing profile consent or granting other member access', async () => {
    local.sqlite.prepare('UPDATE site_members SET terms_accepted_at=NULL,privacy_accepted_at=NULL WHERE id=?').run(owner.id);
    const session = await (await send('/api/site/session', { account: owner })).json();
    expect(session.member).toMatchObject({ id: owner.id, status: 'active', profileComplete: false });
    expect(session.capabilities.restrictedShopCheckout).toBe(true);
    expect((await authorizeSiteMember(new Request(ORIGIN + '/api/site/me', { headers: { Origin: ORIGIN, Cookie: owner.cookie } }), env)).status).toBe(409);
    for (const account of [undefined, other]) {
      expect((await (await send('/api/site/session', { account })).json()).capabilities.restrictedShopCheckout).toBe(false);
    }
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('fails closed for a disabled launch, invalid configuration and non-active account status', async () => {
    for (const change of [
      { SITE_NICEPAY_REVIEW_ENABLED: 'false' }, { SITE_NICEPAY_REVIEW_MEMBER_ID: 'invalid' },
      { SITE_NICEPAY_REVIEW_PRODUCT_SLUG: '../private' },
    ]) {
      const original = { ...env }; Object.assign(env, change);
      expect((await (await send('/api/site/session', { account: owner })).json()).capabilities.restrictedShopCheckout).toBe(false);
      env = original;
    }
    local.sqlite.prepare("UPDATE site_members SET status='pending' WHERE id=?").run(owner.id);
    expect((await (await send('/api/site/session', { account: owner })).json()).capabilities.restrictedShopCheckout).toBe(false);
    local.sqlite.prepare("UPDATE site_members SET status='suspended' WHERE id=?").run(owner.id);
    const suspended = await (await send('/api/site/session', { account: owner })).json();
    expect(suspended.member).toBeNull();
    expect(suspended.capabilities.restrictedShopCheckout).toBe(false);
  });
  it('removes the capability and member identity from the revoked browser session after logout', async () => {
    expect((await (await send('/api/site/session', { account: owner })).json()).capabilities.restrictedShopCheckout).toBe(true);
    expect((await send('/api/site/auth/logout', { method: 'POST', account: owner, body: {} })).status).toBe(200);
    const guest = await (await send('/api/site/session', { account: owner })).json();
    expect(guest.member).toBeNull();
    expect(guest.capabilities.restrictedShopCheckout).toBe(false);
    expect((await send('/api/site/checkout-context?product=' + SLUG, { account: owner })).status).toBe(401);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('administrator-created isolated review account', () => {
  async function admin() {
    const guest = await send('/api/site/admin/session', { throughWorker: true });
    expect(guest.status).toBe(200);
    const response = await send('/api/site/admin/auth/login', { throughWorker: true, method: 'POST',
      account: { cookie: cookie(guest), ...(await guest.json()) }, body: { password: env.AUTH_PASSWORD } });
    expect(response.status).toBe(200);
    return { cookie: cookie(response), ...(await response.json()) };
  }
  const provision = (administrator, options = {}) => send(ADMIN_PATH, {
    account: administrator, method: 'POST', body: {}, throughWorker: true, ...options,
  });

  it('creates a new account once, records no consent or personal links, and uses normal password login', async () => {
    env.SITE_NICEPAY_REVIEW_MEMBER_ID = crypto.randomUUID();
    const administrator = await admin(), beforeSessions = local.sqlite.prepare('SELECT count(*) AS n FROM site_sessions').get().n;
    const initial = await send(ADMIN_PATH, { account: administrator, throughWorker: true });
    expect(await initial.json()).toEqual({ memberId: env.SITE_NICEPAY_REVIEW_MEMBER_ID, email: REVIEW_EMAIL,
      exists: false, ready: false, status: null, reviewOnly: true });
    const response = await provision(administrator), created = await response.json();
    expect(response.status).toBe(201);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(created).toMatchObject({ memberId: env.SITE_NICEPAY_REVIEW_MEMBER_ID, email: REVIEW_EMAIL, created: true, reviewOnly: true });
    expect(created.password).toMatch(/^R9_[A-Za-z0-9_-]{43}$/);
    expect(Object.keys(created).sort()).toEqual(['created', 'email', 'memberId', 'password', 'reviewOnly']);
    const row = local.sqlite.prepare('SELECT * FROM site_members WHERE id=?').get(created.memberId);
    expect(row).toMatchObject({ status: 'active', provider: 'email', name: 'NICEPAY 심사', nickname: '', phone: '',
      terms_accepted_at: null, privacy_accepted_at: null, marketing_accepted: 0, provider_subject: null, registration_token_hash: null });
    expect(row.password_hash).not.toContain(created.password);
    expect(row.password_salt).toBeTruthy();
    expect(row.password_iterations).toBe(100_000);
    const identities = local.sqlite.prepare('SELECT * FROM site_member_identities WHERE member_id=?').all(created.memberId);
    expect(identities).toHaveLength(1);
    expect(identities[0]).toMatchObject({ provider: 'email', provider_subject: REVIEW_EMAIL, email: REVIEW_EMAIL, member_id: created.memberId });
    expect(local.sqlite.prepare('SELECT count(*) AS n FROM site_sessions').get().n).toBe(beforeSessions);
    expect(local.sqlite.prepare('SELECT count(*) AS n FROM site_shop_orders WHERE member_id=?').get(created.memberId).n).toBe(0);
    expect(local.sqlite.prepare('SELECT count(*) AS n FROM site_student_links WHERE member_id=?').get(created.memberId).n).toBe(0);
    expect(local.sqlite.prepare('SELECT count(*) AS n FROM site_student_enrollments WHERE member_id=?').get(created.memberId).n).toBe(0);
    expect(local.sqlite.prepare('SELECT count(*) AS n FROM site_student_identity_claims WHERE member_id=?').get(created.memberId).n).toBe(0);
    const audit = local.sqlite.prepare("SELECT * FROM site_admin_audit WHERE action='review.account.create'").all();
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actor: 'teacher', target: `review-account:${created.memberId}`, outcome: 'success' });
    expect(JSON.stringify(audit)).not.toContain(created.password);
    expect(JSON.stringify(audit)).not.toContain(row.password_hash);
    expect(JSON.stringify(audit)).not.toContain(created.email);
    expect(JSON.stringify(audit)).not.toContain(row.password_salt);
    const inspected = await (await send(ADMIN_PATH, { account: administrator, throughWorker: true })).json();
    expect(inspected).toEqual({ memberId: created.memberId, email: REVIEW_EMAIL, exists: true, ready: true, status: 'active', reviewOnly: true });
    expect(inspected).not.toHaveProperty('password');
    const unchanged = JSON.stringify(local.sqlite.prepare('SELECT * FROM site_members WHERE id=?').get(created.memberId));
    const duplicate = await provision(administrator);
    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).not.toHaveProperty('password');
    expect(JSON.stringify(local.sqlite.prepare('SELECT * FROM site_members WHERE id=?').get(created.memberId))).toBe(unchanged);
    const guest = await send('/api/site/session');
    const signedIn = await send('/api/site/auth/login', { method: 'POST', account: { cookie: cookie(guest), ...(await guest.json()) },
      body: { email: created.email, password: created.password } });
    expect(signedIn.status).toBe(200);
    const member = { cookie: cookie(signedIn), ...(await signedIn.json()) };
    expect(member.member).toMatchObject({ id: created.memberId, status: 'active', profileComplete: false });
    expect((await send(`/api/site/checkout-context?product=${SLUG}`, { account: member })).status).toBe(200);
    expect((await send(PATH, { account: member, method: 'POST', body: { productId: SLUG } })).status).toBe(410);
    const normal = await send('/api/site/me', { account: member, method: 'PUT', body: { nickname: '검수' } });
    expect(normal.status).toBe(409);
    expect((await normal.json()).code).toBe('profile_incomplete');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('requires the existing administrator cookie and CSRF, and rejects client-supplied account fields', async () => {
    env.SITE_NICEPAY_REVIEW_MEMBER_ID = crypto.randomUUID();
    expect((await provision()).status).toBe(401);
    expect((await provision(owner)).status).toBe(401);
    const administrator = await admin();
    expect((await provision(administrator, { csrf: false })).status).toBe(403);
    expect((await provision(administrator, { csrf: false, throughWorker: false })).status).toBe(403);
    expect((await provision(undefined, { throughWorker: false })).status).toBe(401);
    expect((await provision(owner, { throughWorker: false })).status).toBe(401);
    const noCallback = await handleSiteNicepayReviewRoutes(new Request(`${ORIGIN}${ADMIN_PATH}`, {
      method: 'POST', headers: { Origin: ORIGIN, Cookie: administrator.cookie, 'Content-Type': 'application/json',
        'X-CSRF-Token': administrator.csrfToken }, body: '{}',
    }), env, {});
    expect(noCallback.status).toBe(403);
    expect((await provision(administrator, { origin: 'https://untrusted.example' })).status).toBe(403);
    for (const extra of [{ email: 'attacker@example.invalid' }, { password: 'Injected-password42' }, { memberId: owner.id }, { termsAccepted: true }]) {
      expect((await provision(administrator, { body: extra })).status).toBe(400);
    }
    expect(local.sqlite.prepare('SELECT * FROM site_members WHERE id=?').get(env.SITE_NICEPAY_REVIEW_MEMBER_ID)).toBeUndefined();
    expect(local.sqlite.prepare("SELECT count(*) AS n FROM site_admin_audit WHERE action='review.account.create'").get().n).toBe(0);
  });

  it('never overwrites an existing configured UUID, occupied login email, or occupied identity', async () => {
    const administrator = await admin();
    const ownerBefore = JSON.stringify(local.sqlite.prepare('SELECT * FROM site_members WHERE id=?').get(owner.id));
    expect((await provision(administrator)).status).toBe(409);
    expect(JSON.stringify(local.sqlite.prepare('SELECT * FROM site_members WHERE id=?').get(owner.id))).toBe(ownerBefore);
    env.SITE_NICEPAY_REVIEW_MEMBER_ID = crypto.randomUUID();
    local.sqlite.prepare('UPDATE site_members SET email=? WHERE id=?').run(REVIEW_EMAIL, other.id);
    expect((await provision(administrator)).status).toBe(409);
    local.sqlite.prepare('UPDATE site_members SET email=? WHERE id=?').run('other@example.invalid', other.id);
    local.sqlite.prepare("UPDATE site_member_identities SET provider_subject=? WHERE member_id=? AND provider='email'").run(REVIEW_EMAIL, other.id);
    expect((await provision(administrator)).status).toBe(409);
    expect(local.sqlite.prepare('SELECT * FROM site_members WHERE id=?').get(env.SITE_NICEPAY_REVIEW_MEMBER_ID)).toBeUndefined();
  });

  it('creates one credential under simultaneous requests and never exposes a retry password', async () => {
    env.SITE_NICEPAY_REVIEW_MEMBER_ID = crypto.randomUUID();
    const administrator = await admin();
    const responses = await Promise.all([provision(administrator), provision(administrator)]);
    expect(responses.map(response => response.status).sort()).toEqual([201, 409]);
    const data = await Promise.all(responses.map(response => response.json()));
    expect(data.filter(value => typeof value.password === 'string')).toHaveLength(1);
    expect(local.sqlite.prepare('SELECT count(*) AS n FROM site_members WHERE id=?').get(env.SITE_NICEPAY_REVIEW_MEMBER_ID).n).toBe(1);
    expect(local.sqlite.prepare("SELECT count(*) AS n FROM site_member_identities WHERE provider='email' AND provider_subject=?").get(REVIEW_EMAIL).n).toBe(1);
    expect(local.sqlite.prepare("SELECT count(*) AS n FROM site_admin_audit WHERE action='review.account.create'").get().n).toBe(1);
  });

  it('marks a changed consent, phone or student link unsuitable for sharing', async () => {
    env.SITE_NICEPAY_REVIEW_MEMBER_ID = crypto.randomUUID();
    const administrator = await admin();
    expect((await provision(administrator)).status).toBe(201);
    const inspect = async () => (await (await send(ADMIN_PATH, { account: administrator, throughWorker: true })).json()).ready;
    expect(await inspect()).toBe(true);
    local.sqlite.prepare("UPDATE site_members SET terms_accepted_at='2026-12-08' WHERE id=?").run(env.SITE_NICEPAY_REVIEW_MEMBER_ID);
    expect(await inspect()).toBe(false);
    local.sqlite.prepare("UPDATE site_members SET terms_accepted_at=NULL,phone='01012345678' WHERE id=?").run(env.SITE_NICEPAY_REVIEW_MEMBER_ID);
    expect(await inspect()).toBe(false);
    local.sqlite.prepare("UPDATE site_members SET phone='' WHERE id=?").run(env.SITE_NICEPAY_REVIEW_MEMBER_ID);
    local.sqlite.prepare('INSERT INTO site_student_links(member_id,student_id,verified_at,verified_by) VALUES(?,?,?,?)')
      .run(env.SITE_NICEPAY_REVIEW_MEMBER_ID, '12345678123442348234123456789abc', '2026-12-08', 'synthetic-test');
    expect(await inspect()).toBe(false);
  });

  it('rolls back the account and identity if the atomic audit write fails', async () => {
    env.SITE_NICEPAY_REVIEW_MEMBER_ID = crypto.randomUUID();
    const administrator = await admin();
    local.sqlite.exec("CREATE TRIGGER synthetic_audit_failure BEFORE INSERT ON site_admin_audit BEGIN SELECT RAISE(ABORT,'synthetic failure'); END;");
    const response = await provision(administrator);
    expect(response.status).toBe(503);
    expect(await response.json()).not.toHaveProperty('password');
    expect(local.sqlite.prepare('SELECT * FROM site_members WHERE id=?').get(env.SITE_NICEPAY_REVIEW_MEMBER_ID)).toBeUndefined();
    expect(local.sqlite.prepare("SELECT * FROM site_member_identities WHERE provider='email' AND provider_subject=?").get(REVIEW_EMAIL)).toBeUndefined();
  });

  it('checks administrator validity again after asynchronous input processing', async () => {
    env.SITE_NICEPAY_REVIEW_MEMBER_ID = crypto.randomUUID();
    const administrator = await admin();
    const body = new ReadableStream({ pull(controller) {
      local.sqlite.exec("UPDATE site_admin_sessions SET revoked_at=created_at WHERE role='teacher'");
      controller.enqueue(new TextEncoder().encode('{}')); controller.close();
    } }, { highWaterMark: 0 });
    const response = await send(ADMIN_PATH, { account: administrator, method: 'POST', rawBody: body });
    expect(response.status).toBe(401);
    expect(local.sqlite.prepare('SELECT * FROM site_members WHERE id=?').get(env.SITE_NICEPAY_REVIEW_MEMBER_ID)).toBeUndefined();
  });
});
