import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { siteD1 } from './helpers/siteD1.js';
import { fixturePhoneEnvironment, verifiedSignupPhone } from './helpers/siteSignupPhone.js';
import { handleSiteAuthRoutes } from '../lib/siteAuth.js';
import { handleSiteShopRoutes, reconcileSiteShopPayments } from '../lib/siteShop.js';

// The adapter has its own signature/HTTP tests. These fixtures exercise the shop's
// persistent state transitions without credentials or requests to a real PG.
const pg = vi.hoisted(() => ({ payments: new Map(), calls: [], loseApprove: false, loseCancel: false, unavailable: false, override: null,
  cancelGate: null, cancelStarted: null, cancelReject: false, postCancelQueryFailure: false, lookupGate: null, lookupStarted: null,
  NicepayError: class extends Error { constructor(code, { definitive = false } = {}) { super(code); this.definitive = definitive; } } }));
vi.mock('../lib/siteNicepay.js', () => ({
  NicepayError: pg.NicepayError,
  nicepayReady: env => ['test', 'live'].includes(env.SITE_NICEPAY_MODE) && !!env.SITE_NICEPAY_CLIENT_ID && !!env.SITE_NICEPAY_SECRET_KEY,
  nicepayCheckout: (env, fields) => ({ clientId: env.SITE_NICEPAY_CLIENT_ID, method: 'card', ...fields, sdkUrl: 'https://pay.nicepay.co.kr/v1/js/' }),
  verifyNicepayAuth: async (env, fields, expected) => {
    if (fields.authResultCode !== '0000' || fields.signature !== 'synthetic-verified-signature' || fields.clientId !== env.SITE_NICEPAY_CLIENT_ID
      || fields.orderId !== expected.orderId || Number(fields.amount) !== expected.amount || fields.mallReserved !== expected.mallReserved) throw new Error('auth_mismatch');
    return { tid: fields.tid, orderId: fields.orderId, amount: Number(fields.amount), mallReserved: fields.mallReserved };
  },
  approveNicepay: async (env, tid, amount) => {
    pg.calls.push({ action: 'approve', tid, amount });
    const previous = pg.payments.get(tid);
    if (!previous || previous.status !== 'pending') throw new Error('already_handled');
    const proof = { ...previous, status: 'paid', approvedAt: '2026-10-11T01:00:00.000Z' };
    pg.payments.set(tid, proof);
    if (pg.loseApprove) throw new Error('approval_response_lost');
    return proof;
  },
  getNicepayPayment: async (env, tid) => {
    pg.calls.push({ action: 'get', tid });
    pg.lookupStarted?.();
    if (pg.lookupGate) await pg.lookupGate;
    if (pg.postCancelQueryFailure && pg.calls.some(call => call.action === 'cancel')) throw new pg.NicepayError('query_rejected_after_cancellation', { definitive: true });
    if (pg.unavailable) throw new Error('query_temporarily_unavailable');
    const value = pg.override || pg.payments.get(tid); if (!value) throw new Error('not_found'); return value;
  },
  cancelNicepay: async (env, tid, fields) => {
    pg.calls.push({ action: 'cancel', tid, ...fields });
    pg.cancelStarted?.();
    if (pg.cancelGate) await pg.cancelGate;
    if (pg.cancelReject) throw new pg.NicepayError('definitive_cancel_rejection', { definitive: true });
    const previous = pg.payments.get(tid), refundedAmount = previous.refundedAmount + fields.amount;
    if (refundedAmount > previous.amount) throw new Error('cancel_over_balance');
    pg.payments.set(tid, { ...previous, refundedAmount, status: refundedAmount === previous.amount ? 'refunded' : 'partially_refunded',
      cancellations: [...previous.cancellations, { tid: fields.orderId, amount: fields.amount, cancelledAt: '2026-10-11T02:00:00.000Z' }] });
    if (pg.loseCancel) throw new Error('cancel_response_lost'); return { ok: true };
  },
  verifyNicepayPayment: async (env, value, expected) => {
    if (value.orderId !== expected.orderId || value.amount !== expected.amount || value.mode !== expected.mode
      || value.currency !== 'KRW' || (expected.tid && value.tid !== expected.tid) || !Number.isInteger(value.refundedAmount)
      || value.refundedAmount < 0 || value.refundedAmount > value.amount) throw new Error('payment_evidence_mismatch');
    return value;
  },
}));

const ORIGIN = 'http://localhost:4325';
const cookie = response => response.headers.get('Set-Cookie')?.split(';')[0];
let local, env, mail, files;
const teacherAuthorization = async request => request.headers.get('Authorization') === 'Bearer synthetic-teacher'
  ? null : Response.json({ error: 'teacher_required' }, { status: 401 });
async function send(path, { method = 'GET', body, session, admin = false, headers = {} } = {}) {
  const request = new Request(`${ORIGIN}/api/site${path}`, { method,
    headers: { Origin: ORIGIN, 'CF-Connecting-IP': '198.51.100.29', ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(session?.cookie ? { Cookie: session.cookie } : {}), ...(session?.csrfToken ? { 'X-CSRF-Token': session.csrfToken } : {}),
      ...(admin ? { Authorization: 'Bearer synthetic-teacher' } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return await handleSiteShopRoutes(request, env, {}, { authorizeTeacher: teacherAuthorization })
    || await handleSiteAuthRoutes(request, env);
}
async function member(email = 'shop-member@fixture.invalid') {
  let response = await send('/session'), session = { cookie: cookie(response), ...(await response.json()) };
  response = await send('/auth/email/request', { method: 'POST', session, body: { email } }); expect(response.status).toBe(200);
  const requested = await response.json(), code = mail.at(-1).text.match(/\b\d{6}\b/)[0];
  response = await send('/auth/email/verify', { method: 'POST', session, body: { challengeId: requested.challengeId, code } });
  const verified = await response.json();
  const phoneProof = await verifiedSignupPhone({ env, session });
  response = await send('/auth/signup', { method: 'POST', session, body: { registrationToken: verified.registrationToken, ...phoneProof,
    password: 'Synthetic-shop-42', passwordConfirm: 'Synthetic-shop-42', name: '합성 구매자', nickname: '구매자', termsAccepted: true, privacyAccepted: true } });
  expect(response.status).toBe(201); return { cookie: cookie(response), ...(await response.json()) };
}
async function product(overrides = {}) {
  const input = { regionalShipping: { jejuExtraFee: 0, remoteExtraFee: 0, remotePostalRanges: [] }, slug: 'synthetic-pdf', name: '합성 PDF 상품', description: '격리 검수 전용', productType: 'digital', price: 12000,
    termsVersion: 'synthetic-v1', refundPolicy: '합성 상품의 환불 요청은 담당자가 구매 및 제공 내역을 확인하고 검토합니다.',
    deliveryPolicy: '결제 완료가 검증된 후 본인 구매내역에서 합성 파일을 내려받을 수 있습니다.',
    fileKey: 'shop/synthetic.pdf', fileName: '합성 자료.pdf', fileContentType: 'application/pdf', active: true, ...overrides };
  const response = await send('/admin/products', { method: 'POST', admin: true, body: input });
  expect(response.status).toBe(201); return { input, ...(await response.json()).product };
}
function orderInput(selected, overrides = {}) {
  return { productId: selected.id, idempotencyKey: crypto.randomUUID(), customerName: '합성 구매자', customerPhone: '010-1234-5678',
    termsVersion: selected.termsVersion, termsAccepted: true, ...(selected.productType === 'physical' ? {
      shipping: { recipientName: '합성 수령인', phone: '010-1234-5678', postalCode: '12345', address: '합성시 검수로 1', addressDetail: '검수 주소' },
    } : {}), ...overrides };
}
async function started(session, selected, overrides = {}) {
  // Historical NICEPAY rows are seeded. New product orders must never issue a NICE checkout.
  const input = orderInput(selected, overrides), id = crypto.randomUUID(), at = new Date().toISOString();
  const pgOrderId = `shop_${id.replace(/-/g, '')}`, nonce = 'n'.repeat(43), physical = selected.productType === 'physical';
  const snapshot = { name: selected.name, price: selected.price, customerName: input.customerName, customerPhone: input.customerPhone,
    shipping: input.shipping || null, termsVersion: selected.termsVersion, refundPolicy: selected.refundPolicy, deliveryPolicy: selected.deliveryPolicy,
    fileKey: selected.input.fileKey, fileName: selected.input.fileName, fileContentType: selected.input.fileContentType };
  await local.db.batch([
    local.db.prepare(`INSERT INTO site_shop_orders(id,member_id,product_slug,product_type,idempotency_hash,payload_hash,snapshot,amount,shipping_fee,
      pg_order_id,pg_environment,pg_client_id,callback_nonce,approval_key,stock_state,shipping_status,expires_at,created_at,updated_at)
      VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,'test',?11,?12,?13,?14,?15,?16,?17,?17)`)
      .bind(id, session.member.id, selected.id, selected.productType, crypto.randomUUID(), crypto.randomUUID(), JSON.stringify(snapshot),
        selected.price + (physical ? selected.shippingFee : 0), physical ? selected.shippingFee : 0, pgOrderId, env.SITE_NICEPAY_CLIENT_ID,
        `${id.replace(/-/g, '')}${nonce.slice(0, 11)}`, crypto.randomUUID(), physical ? 'reserved' : 'none', physical ? 'pending' : 'not_applicable',
        new Date(Date.now() + 30 * 60_000).toISOString(), at),
    ...(physical ? [local.db.prepare('UPDATE site_shop_products SET stock=stock-1 WHERE slug=?1').bind(selected.id)] : []),
  ]);
  const detail = await (await send(`/shop-orders/${id}`, { session })).json();
  const row = local.sqlite.prepare('SELECT * FROM site_shop_orders WHERE id=?').get(id);
  const checkout = { provider: 'nicepay', clientId: row.pg_client_id, method: 'card', orderId: row.pg_order_id, amount: row.amount,
    goodsName: selected.name, returnUrl: `${ORIGIN}/api/site/payments/nicepay/return`, mallReserved: row.callback_nonce };
  expect(detail.checkout).toBeNull(); return { input, order: detail.order, checkout };
}
function authFields(order, overrides = {}) {
  const tid = `synthetic_tid_${order.order.id.replace(/-/g, '')}`;
  if (!pg.payments.has(tid)) pg.payments.set(tid, { tid, orderId: order.checkout.orderId, amount: order.order.amount, refundedAmount: 0,
    currency: 'KRW', mode: env.SITE_NICEPAY_MODE, status: 'pending', method: 'card', approvedAt: null, cancellations: [] });
  return { authResultCode: '0000', clientId: env.SITE_NICEPAY_CLIENT_ID, tid, orderId: order.checkout.orderId,
    amount: String(order.order.amount), authToken: `test_${order.order.id.replace(/-/g, '')}`, signature: 'synthetic-verified-signature',
    mallReserved: order.checkout.mallReserved, ...overrides };
}
async function callback(fields) {
  return handleSiteShopRoutes(new Request(`${ORIGIN}/api/site/payments/nicepay/return`, { method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://pay.nicepay.co.kr', 'CF-Connecting-IP': '198.51.100.29' },
    body: new URLSearchParams(fields) }), env, {}, { authorizeTeacher: teacherAuthorization });
}
async function paid(session, order) {
  const fields = authFields(order), response = await callback(fields); expect(response.status).toBe(303);
  expect(response.headers.get('Location')).toBe(`${ORIGIN}/checkout/?order=${order.order.id}`);
  const detail = await send(`/shop-orders/${order.order.id}`, { session }); return { fields, ...(await detail.json()) };
}
beforeEach(() => {
  local = siteD1({ signupPhoneAuth: true });
  if (!local.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='site_shop_products'").get()) {
    local.sqlite.exec(readFileSync(new URL('../migrations/0012_site_shop.sql', import.meta.url), 'utf8'));
  }
  local.sqlite.exec(readFileSync(new URL('../migrations/0013_site_shop_payssam.sql', import.meta.url), 'utf8'));
  local.sqlite.exec(readFileSync(new URL('../migrations/0015_site_content.sql', import.meta.url), 'utf8'));
  local.sqlite.exec(readFileSync(new URL('../migrations/0016_site_shop_smartstore.sql', import.meta.url), 'utf8'));
  local.sqlite.exec(readFileSync(new URL('../migrations/0017_site_shop_thumbnails.sql', import.meta.url), 'utf8'));
  local.sqlite.exec(readFileSync(new URL('../migrations/0020_site_shop_coupons.sql', import.meta.url), 'utf8'));
  local.sqlite.exec(readFileSync(new URL('../migrations/0021_site_shop_shipping_note.sql', import.meta.url), 'utf8'));
  local.sqlite.exec(readFileSync(new URL('../migrations/0022_site_shop_regional_shipping.sql', import.meta.url), 'utf8'));
  local.sqlite.exec(readFileSync(new URL('../migrations/0023_site_shop_free_shipping.sql', import.meta.url), 'utf8'));
  local.sqlite.exec(readFileSync(new URL('../migrations/0024_site_shop_bundle_orders.sql', import.meta.url), 'utf8'));
  local.sqlite.exec(readFileSync(new URL('../migrations/0029_site_shop_recovery.sql', import.meta.url), 'utf8'));
  local.sqlite.exec(readFileSync(new URL('../migrations/0046_payment_webhook_retry.sql', import.meta.url), 'utf8'));
  mail = []; files = new Map([['shop/synthetic.pdf', '%PDF-synthetic-private']]);
  pg.payments.clear(); pg.calls = []; pg.loseApprove = false; pg.loseCancel = false; pg.unavailable = false; pg.override = null;
  pg.cancelGate = null; pg.cancelStarted = null;
  pg.cancelReject = false; pg.postCancelQueryFailure = false;
  pg.lookupGate = null; pg.lookupStarted = null;
  env = fixturePhoneEnvironment({ GAME_DB: local.db, JWT_SECRET: 'synthetic-shop-security-secret', SITE_SESSION_SECRET: 'synthetic-shop-session-secret-32-characters',
    SITE_PASSWORD_SECRET: 'synthetic-shop-password-secret-32-characters', SITE_ENVIRONMENT: 'development', SITE_ORIGIN: ORIGIN,
    SITE_EMAIL_FROM: 'sender@fixture.invalid', SITE_EMAIL: { send: async message => { mail.push(message); return { messageId: 'fixture' }; } },
    SITE_SHOP_ENABLED: 'true', SITE_SHOP_SALES_MODE: 'direct', SITE_NICEPAY_MODE: 'test', SITE_NICEPAY_CLIENT_ID: 'synthetic-client', SITE_NICEPAY_SECRET_KEY: 'synthetic-secret',
    SITE_PAYSSAM_MODE: 'test', SITE_PAYSSAM_API_KEY: 'synthetic_key_12345678', SITE_PAYSSAM_MEMBER_CODE: 'fixture-member', SITE_PAYSSAM_MERCHANT_CODE: 'fixture-merchant',
    SITE_PAYSSAM_CONTRACT_VERIFIED: 'true', SITE_PAYSSAM_API_BASE_URL: 'http://localhost:8799/partner', SITE_PAYSSAM_CHECKOUT_ORIGIN: ORIGIN,
    SITE_PAYSSAM_CALLBACK_ORIGIN: 'http://localhost:8798',
    SITE_SHOP_FILES: { head: async key => files.has(key) ? { key } : null, get: async key => files.has(key) ? { body: new Response(files.get(key)).body } : null } });
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('external_http_blocked'); }));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { local.close(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('account-restricted normal NICEPAY launch', () => {
  async function setup(overrides = {}) {
    const owner = await member('launch-owner@fixture.invalid'), other = await member('launch-other@fixture.invalid');
    const selected = await product({ slug: 'launch-notebook', name: '합성 예약판매 노트', productType: 'physical', price: 7000,
      shippingFee: 3000, stock: 30, fileKey: null, fileName: null,
      deliveryPolicy: '예약판매 상품이며 2027년 2월부터 출고 예정입니다.', ...overrides });
    env.SITE_NICEPAY_REVIEW_ENABLED = 'true';
    env.SITE_NICEPAY_REVIEW_MEMBER_ID = owner.member.id;
    env.SITE_NICEPAY_REVIEW_PRODUCT_SLUG = selected.id;
    env.SITE_SHOP_ENABLED = 'false'; env.SITE_SHOP_PAYMENT_PROVIDER = 'nicepay'; env.SITE_NICEPAY_MODE = 'live';
    env.SITE_NICEPAY_CLIENT_ID = `R2_${'a'.repeat(32)}`;
    env.SITE_NICEPAY_SECRET_KEY = 'b'.repeat(32);
    env.SITE_NICEPAY_MERCHANT_ID = 'synthetic-launch';
    local.sqlite.prepare('UPDATE site_members SET terms_accepted_at=NULL,privacy_accepted_at=NULL WHERE id=?').run(owner.member.id);
    return { owner, other, selected };
  }
  const quoteInput = selected => ({ productId: selected.id, quantity: 1, postalCode: '10000', address: '경기도 검수시 검수로 1' });
  async function create(owner, selected, overrides = {}) {
    const input = orderInput(selected, overrides);
    input.shipping = { ...input.shipping, postalCode: '10000', address: '경기도 검수시 검수로 1' };
    const response = await send('/shop-orders', { session: owner, method: 'POST', body: input });
    return { response, input, ...(await response.json()) };
  }
  const storedStock = selected => local.sqlite.prepare('SELECT stock FROM site_shop_products WHERE slug=?').get(selected.id).stock;

  it('exposes authenticated normal checkout context while the public selling flag stays false', async () => {
    const { owner, other, selected } = await setup();
    expect((await send(`/checkout-context?product=${selected.id}`)).status).toBe(401);
    expect((await send(`/checkout-context?product=${selected.id}`, { session: other })).status).toBe(403);
    expect((await send('/checkout-context?product=another-product', { session: owner })).status).toBe(403);
    expect((await send(`/checkout-context?product=${selected.id}&memberId=${owner.member.id}`, { session: owner })).status).toBe(400);
    const response = await send(`/checkout-context?product=${selected.id}`, { session: owner });
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.json()).toMatchObject({ memberId: owner.member.id, canCheckout: true, purchaseReady: true,
      product: { id: selected.id, price: 7000, shippingFee: 3000, maxQuantity: 30, available: true },
      readiness: { payment: true, inventory: true, shipping: true, terms: true } });
    const publicProduct = await (await send(`/products/${selected.id}`)).json();
    expect(publicProduct.purchaseReady).toBe(false);
    expect(publicProduct.product.available).toBe(false);
    expect(env.SITE_SHOP_ENABLED).toBe('false');
    expect(pg.calls).toEqual([]);
  });

  it('allows one additional complete member to pay for the configured product without opening public sales', async () => {
    const { owner, other, selected } = await setup();
    const capability = async session => (await (await send('/session', { session })).json()).capabilities.restrictedShopCheckout;
    expect(await capability(other)).toBe(false);
    env.SITE_NICEPAY_TEST_MEMBER_ID = other.member.id;
    expect(await capability(owner)).toBe(true);
    expect(await capability(other)).toBe(true);
    expect(await capability()).toBe(false);
    expect((await send(`/checkout-context?product=${selected.id}`, { session: owner })).status).toBe(200);
    expect((await send(`/checkout-context?product=${selected.id}`, { session: other })).status).toBe(200);
    expect((await send('/checkout-context?product=another-product', { session: other })).status).toBe(403);
    expect((await (await send(`/products/${selected.id}`)).json()).purchaseReady).toBe(false);
    const order = await create(other, selected);
    expect(order.response.status).toBe(201);
    expect(order.checkout).toMatchObject({ provider: 'nicepay', status: 'ready', amount: 10000 });
    const payment = `/shop-orders/${order.order.id}/payment`;
    expect((await send(payment, { method: 'POST', body: {}, session: owner })).status).toBe(404);
    expect((await send(payment, { method: 'POST', body: {}, session: other })).status).toBe(200);
    env.SITE_NICEPAY_TEST_MEMBER_ID = crypto.randomUUID();
    expect(await capability(other)).toBe(false);
    expect((await send(payment, { method: 'POST', body: {}, session: other })).status).toBe(403);
    expect((await callback(authFields(order))).status).toBe(403);
    expect(pg.calls).toEqual([]);
    env.SITE_NICEPAY_TEST_MEMBER_ID = other.member.id;
    expect((await paid(other, order)).order.status).toBe('paid');
    expect(pg.calls.filter(call => call.action === 'approve')).toHaveLength(1);
    expect(env.SITE_SHOP_ENABLED).toBe('false');
  });

  it('rejects malformed or unrelated test IDs and never gives an incomplete tester the review profile exception', async () => {
    const { owner, other, selected } = await setup();
    for (const id of [undefined, '', crypto.randomUUID(), [other.member.id], `${other.member.id},${owner.member.id}`]) {
      env.SITE_NICEPAY_TEST_MEMBER_ID = id;
      expect((await send(`/checkout-context?product=${selected.id}`, { session: owner })).status).toBe(200);
      expect((await create(other, selected)).response.status).toBe(403);
    }
    env.SITE_NICEPAY_TEST_MEMBER_ID = other.member.id;
    env.SITE_NICEPAY_REVIEW_MEMBER_ID = 'invalid';
    expect((await create(other, selected)).response.status).toBe(403);
    env.SITE_NICEPAY_REVIEW_MEMBER_ID = owner.member.id;
    local.sqlite.prepare('UPDATE site_members SET privacy_accepted_at=NULL WHERE id=?').run(other.member.id);
    const session = await (await send('/session', { session: other })).json();
    expect(session.capabilities.restrictedShopCheckout).toBe(false);
    expect((await create(other, selected)).code).toBe('profile_incomplete');
    expect(storedStock(selected)).toBe(30);
    expect(pg.calls).toEqual([]);
  });

  it('uses the existing quote, order reservation, normal SDK and approval transaction without a review-only branch', async () => {
    const { owner, selected } = await setup();
    const quoted = await send('/shipping-quote', { session: owner, method: 'POST', body: quoteInput(selected) });
    expect(quoted.status).toBe(200);
    expect((await quoted.json()).quote).toMatchObject({ quantity: 1, itemAmount: 7000, shippingFee: 3000, amount: 10000 });
    const order = await create(owner, selected);
    expect(order.response.status).toBe(201);
    expect(order.checkout).toMatchObject({ provider: 'nicepay', status: 'ready', amount: 10000,
      returnUrl: `${ORIGIN}/api/site/payments/nicepay/return` });
    expect(order.checkout.orderId).toMatch(/^shop_[a-f0-9]{32}$/);
    expect(order.checkout).not.toHaveProperty('reviewOnly');
    expect(storedStock(selected)).toBe(29);
    expect(local.sqlite.prepare('SELECT stock_state FROM site_shop_orders WHERE id=?').get(order.order.id).stock_state).toBe('reserved');
    const completed = await paid(owner, order);
    expect(completed.order.status).toBe('paid');
    expect(completed.order.deliveryPolicy).toContain('2027년 2월');
    expect(local.sqlite.prepare('SELECT stock_state FROM site_shop_orders WHERE id=?').get(order.order.id).stock_state).toBe('committed');
    expect(storedStock(selected)).toBe(29);
    expect(pg.calls.filter(call => call.action === 'approve')).toHaveLength(1);
    expect(env.SITE_SHOP_ENABLED).toBe('false');
  });

  it('restores a real stock reservation once when an unfinished normal order expires', async () => {
    const { owner, selected } = await setup(), order = await create(owner, selected);
    expect(order.response.status).toBe(201); expect(storedStock(selected)).toBe(29);
    local.sqlite.prepare("UPDATE site_shop_orders SET expires_at='2020-01-01T00:00:00.000Z' WHERE id=?").run(order.order.id);
    const result = await (await send(`/shop-orders/${order.order.id}`, { session: owner })).json();
    expect(result.order.status).toBe('expired'); expect(storedStock(selected)).toBe(30);
    await send(`/shop-orders/${order.order.id}`, { session: owner });
    expect(storedStock(selected)).toBe(30);
    expect(pg.calls).toEqual([]);
  });

  it('uses the same allowed product in a normal bundle reservation and restores its quantity on expiry', async () => {
    const { owner, selected } = await setup();
    const items = [{ productId: selected.id, quantity: 2 }], destination = { postalCode: '10000', address: '경기도 검수시 1' };
    const quoted = await send('/cart-quote', { session: owner, method: 'POST', body: { items, ...destination } });
    expect(quoted.status).toBe(200);
    const quote = await quoted.json();
    const response = await send('/shop-orders', { session: owner, method: 'POST', body: { items,
      idempotencyKey: crypto.randomUUID(), customerName: '합성 구매자', customerPhone: '01012345678', termsAccepted: true,
      cartQuoteVersions: quote.productVersions, shipping: { ...orderInput(selected).shipping, ...destination } } });
    expect(response.status).toBe(201);
    const order = await response.json();
    expect(order.order.purchaseType).toBe('bundle'); expect(order.checkout.orderId).toMatch(/^shop_/);
    expect(storedStock(selected)).toBe(28);
    const resumed = await send(`/shop-orders/${order.order.id}/payment`, { session: owner, method: 'POST', body: {} });
    expect(resumed.status).toBe(200); expect((await resumed.json()).checkout.status).toBe('ready');
    local.sqlite.prepare("UPDATE site_shop_orders SET expires_at='2020-01-01T00:00:00.000Z' WHERE id=?").run(order.order.id);
    expect((await send(`/shop-orders/${order.order.id}`, { session: owner })).status).toBe(200);
    expect(storedStock(selected)).toBe(30);
    expect(pg.calls).toEqual([]);
  });

  it('rechecks a launch member session after reading an asynchronous order request', async () => {
    const { owner, selected } = await setup();
    const body = new ReadableStream({ pull(controller) {
      local.sqlite.prepare('UPDATE site_sessions SET revoked_at=1 WHERE member_id=?').run(owner.member.id);
      controller.enqueue(new TextEncoder().encode(JSON.stringify(orderInput(selected)))); controller.close();
    } }, { highWaterMark: 0 });
    const response = await handleSiteShopRoutes(new Request(`${ORIGIN}/api/site/shop-orders`, { method: 'POST',
      headers: { Origin: ORIGIN, Cookie: owner.cookie, 'X-CSRF-Token': owner.csrfToken, 'Content-Type': 'application/json' },
      body, duplex: 'half' }), env, {});
    expect(response.status).toBe(401);
    expect(storedStock(selected)).toBe(30);
    expect(local.sqlite.prepare('SELECT count(*) AS n FROM site_shop_orders').get().n).toBe(0);
    expect(pg.calls).toEqual([]);
  });

  it('does not bypass zero stock, shipping configuration, provider choice or CSRF', async () => {
    const { owner, other, selected } = await setup({ stock: 0 });
    let context = await (await send(`/checkout-context?product=${selected.id}`, { session: owner })).json();
    expect(context.canCheckout).toBe(true); expect(context.readiness.inventory).toBe(false);
    expect(context.product.maxQuantity).toBe(0); expect(context.product.available).toBe(false);
    expect((await create(owner, selected)).response.status).toBe(409);
    local.sqlite.prepare('UPDATE site_shop_products SET stock=30,regional_shipping_json=NULL WHERE slug=?').run(selected.id);
    context = await (await send(`/checkout-context?product=${selected.id}`, { session: owner })).json();
    expect(context.readiness.shipping).toBe(false);
    expect((await send('/shipping-quote', { session: owner, method: 'POST', body: quoteInput(selected) })).status).toBe(409);
    expect((await create(owner, selected)).response.status).toBe(409);
    expect((await send('/shipping-quote', { session: owner, method: 'POST', body: quoteInput(selected), headers: { 'X-CSRF-Token': '' } })).status).toBe(403);
    expect((await create(other, selected)).response.status).toBe(403);
    env.SITE_SHOP_PAYMENT_PROVIDER = 'payssam';
    context = await (await send(`/checkout-context?product=${selected.id}`, { session: owner })).json();
    expect(context.readiness.payment).toBe(false); expect(context.purchaseReady).toBe(false);
    expect((await create(owner, selected)).response.status).toBe(503);
    expect(local.sqlite.prepare('SELECT count(*) AS n FROM site_shop_orders').get().n).toBe(0);
    expect(pg.calls).toEqual([]);
  });

  it('enforces the same account and product boundary on coupons, cart quotes and bundle orders', async () => {
    const { owner, other, selected } = await setup();
    expect((await send(`/coupons?product=${selected.id}`)).status).toBe(401);
    expect((await send(`/coupons?product=${selected.id}`, { session: other })).status).toBe(403);
    expect((await send('/coupons?product=another-product', { session: owner })).status).toBe(403);
    expect((await send(`/coupons?product=${selected.id}&quantity=1`, { session: owner })).status).toBe(200);
    const allowed = { items: [{ productId: selected.id, quantity: 1 }], postalCode: '10000', address: '경기도 검수시 1' };
    expect((await send('/cart-quote', { session: owner, method: 'POST', body: allowed })).status).toBe(200);
    expect((await send('/cart-quote', { session: other, method: 'POST', body: allowed })).status).toBe(403);
    const mixed = { ...allowed, items: [...allowed.items, { productId: 'another-product', quantity: 1 }] };
    expect((await send('/cart-quote', { session: owner, method: 'POST', body: mixed })).status).toBe(403);
    const bundle = { items: mixed.items, idempotencyKey: crypto.randomUUID(), customerName: '합성 구매자', customerPhone: '01012345678',
      termsAccepted: true, cartQuoteVersions: { [selected.id]: 1, 'another-product': 1 }, shipping: orderInput(selected).shipping };
    expect((await send('/shop-orders', { session: owner, method: 'POST', body: bundle })).status).toBe(403);
    expect(local.sqlite.prepare('SELECT count(*) AS n FROM site_shop_orders').get().n).toBe(0);
    expect(storedStock(selected)).toBe(30);
  });

  it('preserves past order reads but denies out-of-scope payment resumption and callback capture', async () => {
    const { owner, other, selected } = await setup();
    env.SITE_NICEPAY_REVIEW_ENABLED = 'false'; env.SITE_SHOP_ENABLED = 'true';
    const previous = await create(other, selected);
    expect(previous.response.status).toBe(201);
    env.SITE_NICEPAY_REVIEW_ENABLED = 'true'; env.SITE_SHOP_ENABLED = 'false';
    const detail = await send(`/shop-orders/${previous.order.id}`, { session: other });
    expect(detail.status).toBe(200);
    expect((await detail.json()).checkout).toEqual({ provider: 'nicepay', status: 'unavailable' });
    expect((await send(`/shop-orders/${previous.order.id}/payment`, { session: other, method: 'POST', body: {} })).status).toBe(403);
    expect((await send(`/shop-orders/${previous.order.id}/payment`, { session: owner, method: 'POST', body: {} })).status).toBe(404);
    expect((await callback(authFields(previous))).status).toBe(403);
    expect(pg.calls).toEqual([]);
    local.sqlite.prepare("UPDATE site_shop_orders SET status='paid',approved_at='2026-12-08T00:00:00.000Z',stock_state='committed' WHERE id=?").run(previous.order.id);
    const history = await send(`/shop-orders/${previous.order.id}`, { session: other });
    expect(history.status).toBe(200); expect((await history.json()).order.status).toBe('paid');
  });

  it('rejects a suspended designated member before normal callback capture', async () => {
    const { owner, selected } = await setup(), order = await create(owner, selected);
    expect(order.response.status).toBe(201);
    local.sqlite.prepare("UPDATE site_members SET status='suspended' WHERE id=?").run(owner.member.id);
    expect((await callback(authFields(order))).status).toBe(403);
    expect(pg.calls).toEqual([]);
  });

  it('rejects restricted destinations in single and bundled normal orders before reserving stock', async () => {
    const region = { jejuExtraFee: null, remoteExtraFee: null, remotePostalRanges: [{ start: '12345', end: '12349' }], restrictedZones: ['jeju', 'remote'] };
    const { owner, selected } = await setup({ regionalShipping: region });
    for (const destination of [{ postalCode: '63010', address: '제주특별자치도 제주시 검수로 1' }, { postalCode: '12345', address: '경기도 검수시 1' }]) {
      const quote = await send('/shipping-quote', { session: owner, method: 'POST', body: { ...quoteInput(selected), ...destination } });
      expect(quote.status).toBe(409); expect((await quote.json()).code).toBe('shipping_destination_unavailable');
      const single = orderInput(selected); single.shipping = { ...single.shipping, ...destination };
      const rejected = await send('/shop-orders', { session: owner, method: 'POST', body: single });
      expect(rejected.status).toBe(409); expect((await rejected.json()).code).toBe('shipping_destination_unavailable');
      const cart = await send('/cart-quote', { session: owner, method: 'POST', body: { items: [{ productId: selected.id, quantity: 1 }], ...destination } });
      expect(cart.status).toBe(409); expect((await cart.json()).code).toBe('shipping_destination_unavailable');
    }
    expect(storedStock(selected)).toBe(30);
    expect(local.sqlite.prepare('SELECT count(*) AS n FROM site_shop_orders').get().n).toBe(0);
    expect(pg.calls).toEqual([]);
  });
});

describe('server-selected new NICEPAY product purchases', () => {
  async function fresh(session, selected, overrides = {}) {
    const input = orderInput(selected, overrides);
    const response = await send('/shop-orders', { method: 'POST', session, body: input });
    expect(response.status).toBe(201);
    return { input, ...(await response.json()) };
  }
  const stored = order => local.sqlite.prepare('SELECT * FROM site_shop_orders WHERE id=?').get(order.order.id);
  const payment = (session, order, body = {}) => send(`/shop-orders/${order.order.id}/payment`, { method: 'POST', session, body });

  it('keeps Payssam as the default even when NICE credentials exist and exposes no administrator credentials', async () => {
    const session = await member(), selected = await product(), order = await fresh(session, selected);
    expect(order.checkout).toMatchObject({ provider: 'payssam', status: 'not_created' });
    expect(stored(order).payment_provider).toBe('payssam'); expect(pg.calls).toHaveLength(0);
    const settings = await (await send('/admin/shop-settings', { admin: true })).json();
    expect(settings).toMatchObject({ paymentProvider: 'payssam', nicepayReady: true, legacyNicepayReady: true, commerceReady: true, mode: 'test' });
    expect(JSON.stringify(settings)).not.toContain(env.SITE_NICEPAY_CLIENT_ID);
    expect(JSON.stringify(settings)).not.toContain(env.SITE_NICEPAY_SECRET_KEY);
  });
  it('creates a real NICE order through the public owner API, pins its provider and preserves retries after selection changes', async () => {
    env.SITE_SHOP_PAYMENT_PROVIDER = 'nicepay';
    const owner = await member(), other = await member('nice-other@fixture.invalid'), selected = await product();
    expect((await send('/shop-orders', { method: 'POST', session: owner, body: orderInput(selected, { paymentProvider: 'nicepay' }) })).status).toBe(400);
    const order = await fresh(owner, selected), row = stored(order);
    expect(row).toMatchObject({ payment_provider: 'nicepay', pg_environment: 'test', pg_client_id: env.SITE_NICEPAY_CLIENT_ID,
      payssam_bill_id: null, payssam_account_hash: null });
    expect(JSON.parse(row.snapshot).nicepayCheckoutVersion).toBe(2);
    expect(order.order).toMatchObject({ paymentProvider: 'nicepay', providerOrderId: row.pg_order_id, canResume: true });
    expect(order.checkout).toMatchObject({ provider: 'nicepay', status: 'ready', orderId: row.pg_order_id, amount: row.amount,
      method: 'card', clientId: row.pg_client_id, mallReserved: row.callback_nonce,
      returnUrl: `${ORIGIN}/api/site/payments/nicepay/return` });
    expect((await payment(other, order)).status).toBe(404);
    expect((await payment({ cookie: owner.cookie }, order)).status).toBe(403);
    expect((await payment(owner, order, { amount: 1 })).status).toBe(400);
    env.SITE_SHOP_PAYMENT_PROVIDER = 'payssam'; delete env.SITE_PAYSSAM_API_KEY;
    const retry = await send('/shop-orders', { method: 'POST', session: owner, body: order.input });
    expect(retry.status).toBe(200); expect((await retry.json()).order.id).toBe(row.id);
    const resumed = await (await payment(owner, order)).json();
    expect(resumed.checkout).toMatchObject({ provider: 'nicepay', status: 'ready', orderId: row.pg_order_id });
    expect(local.sqlite.prepare('SELECT COUNT(*) AS n FROM site_shop_orders').get().n).toBe(1);
    expect(fetch).not.toHaveBeenCalled(); expect(pg.calls).toHaveLength(0);
  });
  it('fails closed for unknown provider selections and missing NICE credentials without reserving stock', async () => {
    const owner = await member(), selected = await product({ productType: 'physical', shippingFee: 3000, stock: 2 });
    for (const provider of ['', 'NICEPAY', '__proto__']) {
      env.SITE_SHOP_PAYMENT_PROVIDER = provider;
      expect((await send('/shop-orders', { method: 'POST', session: owner, body: orderInput(selected) })).status).toBe(503);
      const settings = await (await send('/admin/shop-settings', { admin: true })).json();
      expect(settings).toMatchObject({ commerceReady: false, paymentProvider: null, mode: 'preparing' });
    }
    env.SITE_SHOP_PAYMENT_PROVIDER = 'nicepay'; delete env.SITE_NICEPAY_SECRET_KEY;
    expect((await send('/shop-orders', { method: 'POST', session: owner, body: orderInput(selected) })).status).toBe(503);
    expect(local.sqlite.prepare('SELECT stock FROM site_shop_products WHERE slug=?').get(selected.id).stock).toBe(2);
    expect(local.sqlite.prepare('SELECT COUNT(*) AS n FROM site_shop_orders').get().n).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('keeps unknown regional shipping and sold-out inventory closed for NICE purchases', async () => {
    env.SITE_SHOP_PAYMENT_PROVIDER = 'nicepay'; const owner = await member();
    const unknown = await product({ slug: 'nice-unknown-shipping', productType: 'physical', shippingFee: 3000, stock: 1, regionalShipping: null });
    const blocked = await send('/shop-orders', { method: 'POST', session: owner, body: orderInput(unknown) });
    expect(blocked.status).toBe(409); expect(await blocked.json()).toMatchObject({ code: 'shipping_configuration_pending' });
    const soldOut = await product({ slug: 'nice-sold-out', productType: 'physical', shippingFee: 3000, stock: 0 });
    expect((await send('/shop-orders', { method: 'POST', session: owner, body: orderInput(soldOut) })).status).toBe(409);
    expect(local.sqlite.prepare('SELECT stock FROM site_shop_products WHERE slug=?').get(unknown.id).stock).toBe(1);
    expect(local.sqlite.prepare('SELECT COUNT(*) AS n FROM site_shop_orders').get().n).toBe(0);
  });
  it('captures a new card order once without a pre-approval lookup and commits its reserved stock before redirect', async () => {
    env.SITE_SHOP_PAYMENT_PROVIDER = 'nicepay';
    const owner = await member(), selected = await product({ productType: 'physical', price: 7000, shippingFee: 3000, stock: 2 });
    const order = await fresh(owner, selected), fields = authFields(order, { isBill: 'N' }), originalKey = stored(order).approval_key;
    pg.unavailable = true;
    const result = await callback(fields);
    expect(result.status).toBe(303);
    expect(result.headers.get('Location')).toBe(`${ORIGIN}/checkout/?order=${order.order.id}`);
    expect(pg.calls).toEqual([{ action: 'approve', tid: fields.tid, amount: 10000 }]);
    const row = stored(order);
    expect(row).toMatchObject({ status: 'paid', tid: fields.tid, stock_state: 'committed', approved_at: expect.any(String) });
    expect(row.approval_key).not.toBe(originalKey);
    expect(row.approval_key).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(row)).not.toContain(fields.authToken);
    expect(local.sqlite.prepare('SELECT stock FROM site_shop_products WHERE slug=?').get(selected.id).stock).toBe(1);
  });
  it('keeps the pre-approval lookup for a previously issued v1 checkout', async () => {
    env.SITE_SHOP_PAYMENT_PROVIDER = 'nicepay';
    const owner = await member(), order = await fresh(owner, await product()), fields = authFields(order);
    local.sqlite.prepare("UPDATE site_shop_orders SET snapshot=json_set(snapshot,'$.nicepayCheckoutVersion',1) WHERE id=?").run(order.order.id);
    expect((await (await payment(owner, order)).json()).checkout.status).toBe('ready');
    pg.unavailable = true;
    expect((await callback(fields)).status).toBe(303);
    expect(pg.calls).toEqual([{ action: 'get', tid: fields.tid }]);
    expect(stored(order)).toMatchObject({ status: 'confirming', auth_tid: fields.tid, tid: null });
    pg.unavailable = false;
    expect((await callback(fields)).status).toBe(303);
    expect(pg.calls.some(call => call.action === 'approve')).toBe(false);
  });
  it('refuses a previously claimed transaction or authentication token on another new order', async () => {
    env.SITE_SHOP_PAYMENT_PROVIDER = 'nicepay';
    const owner = await member(), selected = await product();
    const first = await fresh(owner, selected), other = await fresh(owner, selected);
    const claimed = authFields(first), next = authFields(other);
    expect((await callback(claimed)).status).toBe(303);
    expect(stored(first).status).toBe('paid');
    for (const replay of [{ tid: claimed.tid }, { authToken: claimed.authToken }]) {
      expect((await callback({ ...next, ...replay })).status).toBe(303);
      expect(stored(other)).toMatchObject({ status: 'pending', tid: null, auth_tid: null });
    }
    expect(pg.calls).toEqual([{ action: 'approve', tid: claimed.tid, amount: first.order.amount }]);
    expect((await callback(next)).status).toBe(303);
    expect(stored(other).status).toBe('paid');
  });
  it('atomically accepts a shared authentication token on at most one of two simultaneous orders', async () => {
    env.SITE_SHOP_PAYMENT_PROVIDER = 'nicepay';
    const owner = await member(), selected = await product(), a = await fresh(owner, selected), b = await fresh(owner, selected);
    const first = authFields(a), second = authFields(b, { authToken: first.authToken });
    const results = await Promise.all([callback(first), callback(second)]);
    expect(results.map(result => result.status)).toEqual([303, 303]);
    expect([stored(a).status, stored(b).status].sort()).toEqual(['paid', 'pending']);
    expect(pg.calls.map(call => call.action)).toEqual(['approve']);
  });
  it('keeps transaction IDs from legacy payments and expired authentications unavailable for a new checkout', async () => {
    env.SITE_SHOP_PAYMENT_PROVIDER = 'nicepay';
    const owner = await member(), selected = await product(), previous = await started(owner, selected), order = await fresh(owner, selected);
    const { tid } = authFields(previous);
    local.sqlite.prepare("UPDATE site_shop_orders SET status='expired',auth_tid=?,expires_at='2000-01-01T00:00:00.000Z' WHERE id=?")
      .run(tid, previous.order.id);
    expect((await callback(authFields(order, { tid }))).status).toBe(303);
    expect(stored(order)).toMatchObject({ status: 'pending', tid: null, auth_tid: null });
    const older = await started(owner, selected), paidTid = authFields(older).tid;
    local.sqlite.prepare("UPDATE site_shop_orders SET status='paid',tid=?,approved_at=? WHERE id=?")
      .run(paidTid, new Date().toISOString(), older.order.id);
    expect((await callback(authFields(order, { tid: paidTid }))).status).toBe(303);
    expect(stored(order)).toMatchObject({ status: 'pending', tid: null, auth_tid: null });
    expect(pg.calls).toEqual([]);
  });
  it('never captures an expired, failed, or previously authenticated v2 order', async () => {
    env.SITE_SHOP_PAYMENT_PROVIDER = 'nicepay';
    const owner = await member(), selected = await product(), expired = await fresh(owner, selected), failed = await fresh(owner, selected);
    const existing = await fresh(owner, selected), fields = authFields(existing);
    local.sqlite.prepare("UPDATE site_shop_orders SET expires_at='2000-01-01T00:00:00.000Z' WHERE id=?").run(expired.order.id);
    local.sqlite.prepare("UPDATE site_shop_orders SET status='failed' WHERE id=?").run(failed.order.id);
    local.sqlite.prepare("UPDATE site_shop_orders SET status='confirming',auth_tid=? WHERE id=?").run(fields.tid, existing.order.id);
    for (const order of [expired, failed, existing]) expect((await callback(authFields(order))).status).toBe(303);
    expect(stored(expired).status).toBe('expired');
    expect(stored(failed).status).toBe('failed');
    expect(stored(existing)).toMatchObject({ status: 'confirming', tid: null, auth_tid: fields.tid });
    expect(pg.calls.filter(call => call.action === 'approve')).toHaveLength(0);
  });
  it('does not mark payment complete when approval evidence belongs to a different order', async () => {
    env.SITE_SHOP_PAYMENT_PROVIDER = 'nicepay';
    const owner = await member(), order = await fresh(owner, await product({ productType: 'physical', stock: 1, shippingFee: 3000 })), fields = authFields(order);
    pg.payments.get(fields.tid).orderId = 'shop_another_synthetic_order';
    expect((await callback(fields)).status).toBe(303);
    expect(stored(order)).toMatchObject({ status: 'confirming', tid: fields.tid, approved_at: null, stock_state: 'reserved' });
    const detail = await (await send(`/shop-orders/${order.order.id}`, { session: owner })).json();
    expect(detail.order).toMatchObject({ status: 'confirming', canResume: false, canDownload: false });
    expect(pg.calls.map(call => call.action)).toEqual(['approve', 'get']);
  });
  it('validates the new order callback before one approval and preserves webhook and partial-refund idempotency', async () => {
    env.SITE_SHOP_PAYMENT_PROVIDER = 'nicepay'; const owner = await member(), order = await fresh(owner, await product());
    const fields = authFields(order);
    expect((await callback({ ...fields, amount: '1' })).status).toBe(400);
    expect((await callback({ ...fields, mallReserved: 'x'.repeat(43) })).status).toBe(400);
    expect((await callback({ ...fields, isBill: 'Y' })).status).toBe(400);
    expect((await callback({ ...fields, authResultCode: 'I002' })).status).toBe(400);
    expect((await callback({ ...fields, signature: 'forged' })).status).toBe(400);
    expect(stored(order)).toMatchObject({ status: 'pending', tid: null, auth_tid: null, approved_at: null });
    expect(pg.calls).toHaveLength(0);
    const callbacks = await Promise.all([callback(fields), callback(fields)]);
    expect(callbacks.every(response => response.status === 303)).toBe(true);
    expect(pg.calls.filter(call => call.action === 'approve')).toHaveLength(1);
    const hook = { orderId: order.checkout.orderId, tid: fields.tid };
    expect((await send('/webhooks/nicepay', { method: 'POST', body: hook })).status).toBe(200);
    const detail = await (await send(`/shop-orders/${order.order.id}`, { session: owner })).json();
    expect(detail.order).toMatchObject({ status: 'paid', canResume: false, canDownload: true });
    expect(detail.checkout).toEqual({ provider: 'nicepay', status: 'paid' });
    expect(JSON.stringify(detail.checkout)).not.toContain(order.checkout.mallReserved);
    const refund = { amount: 4000, reason: '합성 신규 NICE 일부 환불 검수', idempotencyKey: crypto.randomUUID() };
    expect((await send(`/admin/shop-orders/${order.order.id}/refund`, { method: 'POST', admin: true, body: refund })).status).toBe(200);
    await send(`/admin/shop-orders/${order.order.id}/refund`, { method: 'POST', admin: true, body: refund });
    expect(pg.calls.filter(call => call.action === 'cancel')).toHaveLength(1);
    expect(stored(order)).toMatchObject({ status: 'partially_refunded', refunded_amount: 4000 });
  });
  it('keeps mixed bundle stock committed on partial cancellation and restores only physical lines once on full cancellation', async () => {
    env.SITE_SHOP_PAYMENT_PROVIDER = 'nicepay'; const owner = await member();
    const digital = await product(), physical = await product({ slug: 'nice-physical-bundle', productType: 'physical', price: 7000, shippingFee: 3000, stock: 3 });
    const items = [{ productId: digital.id, quantity: 1 }, { productId: physical.id, quantity: 2 }];
    const shipping = orderInput(physical).shipping;
    const quoteResponse = await send('/cart-quote', { method: 'POST', session: owner, body: { items, postalCode: shipping.postalCode, address: shipping.address } });
    expect(quoteResponse.status).toBe(200); const quote = await quoteResponse.json();
    const input = { items, cartQuoteVersions: quote.productVersions, idempotencyKey: crypto.randomUUID(),
      customerName: '합성 구매자', customerPhone: '010-1234-5678', termsAccepted: true, shipping };
    const response = await send('/shop-orders', { method: 'POST', session: owner, body: input }); expect(response.status).toBe(201);
    const order = { input, ...(await response.json()) }, row = stored(order);
    expect(order.order).toMatchObject({ paymentProvider: 'nicepay', purchaseType: 'bundle', providerOrderId: row.pg_order_id, amount: 29000 });
    expect(order.checkout).toMatchObject({ provider: 'nicepay', status: 'ready', amount: 29000 });
    expect(JSON.parse(row.snapshot)).toMatchObject({ nicepayCheckoutVersion: 2, purchaseType: 'bundle' });
    expect(row.payssam_bill_id).toBeNull();
    const retry = await send('/shop-orders', { method: 'POST', session: owner, body: input }); expect(retry.status).toBe(200);
    expect(local.sqlite.prepare('SELECT stock FROM site_shop_products WHERE slug=?').get(physical.id).stock).toBe(1);
    expect(local.sqlite.prepare('SELECT COUNT(*) AS n FROM site_shop_order_items WHERE order_id=?').get(row.id).n).toBe(2);
    const approved = await paid(owner, order); expect(approved.order.status).toBe('paid');
    expect(pg.calls.filter(call => call.action === 'approve')).toHaveLength(1);
    const partial = await send(`/admin/shop-orders/${row.id}/refund`, { method: 'POST', admin: true,
      body: { amount: 4000, reason: '합성 묶음 일부 환불', idempotencyKey: crypto.randomUUID() } });
    expect(partial.status).toBe(200);
    expect(pg.calls.find(call => call.action === 'cancel')).toMatchObject({ amount: 4000, fullCancel: false });
    expect(stored(order)).toMatchObject({ status: 'partially_refunded', stock_state: 'committed', shipping_status: 'pending' });
    expect(local.sqlite.prepare('SELECT stock FROM site_shop_products WHERE slug=?').get(physical.id).stock).toBe(1);
    const tid = approved.fields.tid, previous = pg.payments.get(tid);
    const final = { tid: 'synthetic-bundle-cancel', amount: row.amount - 4000, cancelledAt: '2026-10-11T03:00:00.000Z' };
    pg.payments.set(tid, { ...previous, status: 'refunded', refundedAmount: row.amount, cancellations: [...previous.cancellations, final] });
    const notify = () => send('/webhooks/nicepay', { method: 'POST',
      body: { orderId: row.pg_order_id, tid, status: 'cancelled', cancelledTid: final.tid } });
    expect((await notify()).status).toBe(200);
    expect(stored(order)).toMatchObject({ status: 'refunded', stock_state: 'released', shipping_status: 'cancelled' });
    expect((await notify()).status).toBe(200);
    expect(local.sqlite.prepare('SELECT stock FROM site_shop_products WHERE slug=?').get(physical.id).stock).toBe(3);
  });
  it.each([[0], [4000]])('restores a notebook only after the full balance is verified with %i already refunded', async prior => {
    env.SITE_SHOP_PAYMENT_PROVIDER = 'nicepay';
    const owner = await member(), selected = await product({ productType: 'physical', price: 7000, shippingFee: 3000, stock: 30 });
    const order = await fresh(owner, selected), { fields } = await paid(owner, order);
    const stock = () => local.sqlite.prepare('SELECT stock FROM site_shop_products WHERE slug=?').get(selected.id).stock;
    const refund = amount => send(`/admin/shop-orders/${order.order.id}/refund`, { method: 'POST', admin: true,
      body: { amount, reason: '합성 예문노트 환불', idempotencyKey: crypto.randomUUID() } });
    if (prior) expect((await refund(prior)).status).toBe(200);
    expect(stock()).toBe(29);
    const response = await refund(10000 - prior);
    expect(response.status).toBe(200);
    expect((await response.json()).order).toMatchObject({ status: 'refunded', refundedAmount: 10000, shipping: { status: 'cancelled' } });
    expect(pg.calls.filter(c => c.action === 'cancel').at(-1)).toMatchObject({ tid: fields.tid, amount: 10000 - prior, fullCancel: !prior });
    expect(pg.calls.at(-1)).toMatchObject({ action: 'get', tid: fields.tid });
    expect(stored(order).stock_state).toBe('released');
    expect(stock()).toBe(30);
  });
  it('does not send a cancellation if the confirmed balance changed before the refund claim', async () => {
    env.SITE_SHOP_PAYMENT_PROVIDER = 'nicepay';
    const owner = await member(), order = await fresh(owner, await product());
    await paid(owner, order);
    local.sqlite.exec(`CREATE TRIGGER competing_refund AFTER INSERT ON site_shop_refunds BEGIN
      UPDATE site_shop_orders SET status='partially_refunded',refunded_amount=1000 WHERE id=NEW.order_id;
    END`);
    const response = await send(`/admin/shop-orders/${order.order.id}/refund`, { method: 'POST', admin: true,
      body: { amount: order.order.amount, reason: '동시 환불 검수', idempotencyKey: crypto.randomUUID() } });
    expect(response.status).toBe(409);
    expect(pg.calls.some(c => c.action === 'cancel')).toBe(false);
  });
  it('restores the exact unshipped quantity once after a lost full cancellation response and concurrent evidence reads', async () => {
    env.SITE_SHOP_PAYMENT_PROVIDER = 'nicepay';
    const owner = await member(), selected = await product({ productType: 'physical', price: 7000, shippingFee: 3000, stock: 5 });
    const order = await fresh(owner, selected, { quantity: 2 }), approved = await paid(owner, order);
    const path = `/admin/shop-orders/${order.order.id}`, stock = () => local.sqlite.prepare('SELECT stock FROM site_shop_products WHERE slug=?').get(selected.id).stock;
    expect((await send(`${path}/shipment`, { method: 'PUT', admin: true, body: { status: 'processing', version: 1 } })).status).toBe(200);
    const body = { amount: 17000, reason: '합성 출고 전 전액 취소', idempotencyKey: crypto.randomUUID() };
    const refund = () => send(`${path}/refund`, { method: 'POST', admin: true, body });
    pg.loseCancel = true;
    expect((await refund()).status).toBe(200);
    expect(pg.calls.find(call => call.action === 'cancel')).toMatchObject({ amount: 17000, fullCancel: true });
    expect(local.sqlite.prepare('SELECT state FROM site_shop_refunds').get().state).toBe('unknown');
    expect(stored(order)).toMatchObject({ status: 'paid', stock_state: 'committed', shipping_status: 'processing' });
    expect(stock()).toBe(3);
    const notify = () => send('/webhooks/nicepay', { method: 'POST',
      body: { orderId: order.checkout.orderId, tid: approved.fields.tid, status: 'cancelled' } });
    const read = () => send(path, { admin: true });
    const results = await Promise.all([read(), read(), notify(), notify()]);
    expect(results.map(result => result.status)).toEqual([200, 200, 200, 200]);
    expect(stored(order)).toMatchObject({ status: 'refunded', refunded_amount: 17000, stock_state: 'released', shipping_status: 'cancelled' });
    expect(local.sqlite.prepare('SELECT state FROM site_shop_refunds').get().state).toBe('completed');
    expect(stock()).toBe(5);
    expect((await (await read()).json()).reconciliationStatus).toBe('confirmed');
    expect((await refund()).status).toBe(200);
    expect(stock()).toBe(5);
    expect(pg.calls.filter(call => call.action === 'cancel')).toHaveLength(1);
  });
  it('withholds proofs after environment changes or pending authentication and releases expired physical stock', async () => {
    env.SITE_SHOP_PAYMENT_PROVIDER = 'nicepay'; const owner = await member();
    const selected = await product({ productType: 'physical', shippingFee: 3000, stock: 2 }), order = await fresh(owner, selected);
    env.SITE_NICEPAY_CLIENT_ID = 'different-synthetic-client';
    expect((await (await send(`/shop-orders/${order.order.id}`, { session: owner })).json()).checkout).toEqual({ provider: 'nicepay', status: 'confirming' });
    expect((await payment(owner, order)).status).toBe(503);
    env.SITE_NICEPAY_CLIENT_ID = stored(order).pg_client_id;
    local.sqlite.prepare('UPDATE site_shop_orders SET auth_tid=? WHERE id=?').run('synthetic-auth-in-progress', order.order.id);
    expect((await (await send(`/shop-orders/${order.order.id}`, { session: owner })).json()).checkout).toEqual({ provider: 'nicepay', status: 'confirming' });
    local.sqlite.prepare('UPDATE site_shop_orders SET auth_tid=NULL,expires_at=? WHERE id=?').run('2000-01-01T00:00:00.000Z', order.order.id);
    const expired = await (await payment(owner, order)).json();
    expect(expired.checkout).toEqual({ provider: 'nicepay', status: 'expired' });
    expect(expired.order.canResume).toBe(false); expect(stored(order).stock_state).toBe('released');
    expect(local.sqlite.prepare('SELECT stock FROM site_shop_products WHERE slug=?').get(selected.id).stock).toBe(2);
    expect(pg.calls).toHaveLength(0);
  });
  it('never reopens a legacy NICE row or migrates an existing Payssam order when the selection changes', async () => {
    const owner = await member(), selected = await product({ price: 30000 }), payssamOrder = await fresh(owner, selected);
    env.SITE_SHOP_PAYMENT_PROVIDER = 'nicepay';
    const legacy = await started(owner, selected);
    expect((await payment(owner, legacy)).status).toBe(409);
    expect((await (await send(`/shop-orders/${legacy.order.id}`, { session: owner })).json()).checkout).toBeNull();
    delete env.SITE_NICEPAY_SECRET_KEY;
    const previous = await (await send(`/shop-orders/${payssamOrder.order.id}`, { session: owner })).json();
    expect(previous.checkout).toMatchObject({ provider: 'payssam', status: 'not_created' });
    expect(previous.order.canResume).toBe(true);
    const attempted = await payment(owner, payssamOrder); expect(attempted.status).toBe(200);
    expect(stored(payssamOrder).payment_provider).toBe('payssam');
    expect(fetch).toHaveBeenCalledTimes(1); expect(pg.calls).toHaveLength(0);
  });
  it('pins a discounted NICE amount and consumes the same coupon reservation once after approval', async () => {
    env.SITE_SHOP_PAYMENT_PROVIDER = 'nicepay'; const owner = await member(), selected = await product();
    const couponResponse = await send('/admin/coupons', { method: 'POST', admin: true, body: {
      id: crypto.randomUUID(), code: 'NICE_SAVE', name: '합성 신규 NICE 할인', discountType: 'fixed', discountValue: 2000,
      minItemAmount: 0, perMemberOnce: true, status: 'active', productId: selected.id,
    } });
    expect(couponResponse.status).toBe(201); const coupon = (await couponResponse.json()).coupon;
    const order = await fresh(owner, selected, { couponId: coupon.id });
    expect(order.checkout.amount).toBe(10000); expect(stored(order).amount).toBe(10000);
    expect(JSON.parse(stored(order).snapshot)).toMatchObject({ nicepayCheckoutVersion: 2, discountAmount: 2000 });
    const approved = await paid(owner, order); await callback(approved.fields);
    expect(local.sqlite.prepare('SELECT state FROM site_shop_coupon_redemptions WHERE order_id=?').get(order.order.id).state).toBe('used');
    expect(pg.calls.filter(call => call.action === 'approve')).toHaveLength(1);
  });
  it('does not re-expose a new checkout after an uncertain approval and reconciles without a second capture', async () => {
    env.SITE_SHOP_PAYMENT_PROVIDER = 'nicepay'; const owner = await member(), order = await fresh(owner, await product());
    const fields = authFields(order); pg.loseApprove = true;
    expect((await callback(fields)).status).toBe(303);
    expect(pg.calls.map(call => call.action)).toEqual(['approve']);
    expect(stored(order)).toMatchObject({ status: 'confirming', tid: fields.tid });
    const resumed = await (await payment(owner, order)).json();
    expect(resumed.checkout).toEqual({ provider: 'nicepay', status: 'confirming' });
    expect(resumed.order.canResume).toBe(false);
    const recovered = await (await send(`/shop-orders/${order.order.id}`, { session: owner })).json();
    expect(recovered.order).toMatchObject({ status: 'paid', canDownload: true });
    expect(recovered.checkout).toEqual({ provider: 'nicepay', status: 'paid' });
    expect(pg.calls.map(call => call.action)).toEqual(['approve', 'get']);
    expect(pg.calls.filter(call => call.action === 'approve')).toHaveLength(1);
  });
});

describe('independent product shop', () => {
  it('starts empty and fails closed without the selling switch, PG setup, policies or private files', async () => {
    const session = await member(); env.SITE_SHOP_ENABLED = 'false';
    expect(await (await send('/products')).json()).toEqual({ products: [], nextCursor: null, status: 'ready', purchaseChannel: 'direct', purchaseReady: false, suppressedCuratedProducts: [] });
    expect((await send('/shop-orders', { method: 'POST', session, body: orderInput({ id: 'unpublished', termsVersion: 'v1' }) })).status).toBe(503);
    env.SITE_SHOP_ENABLED = 'true';
    expect(await (await send('/products')).json()).toMatchObject({ products: [], purchaseReady: true });
    expect((await send('/admin/products', { method: 'POST', admin: true, body: { slug: 'unsafe', name: '미준비', productType: 'digital', price: 1, active: true } })).status).toBe(400);
    delete env.SITE_SHOP_FILES;
    expect((await send('/admin/products', { method: 'POST', admin: true, body: { slug: 'no-file', name: '파일 없음', productType: 'digital', price: 100,
      active: true, termsVersion: 'v1', refundPolicy: '검토', deliveryPolicy: '전달', fileKey: 'shop/no.pdf', fileName: 'no.pdf' } })).status).toBe(503);
    delete env.SITE_PAYSSAM_API_KEY; expect(await (await send('/products')).json()).toMatchObject({ purchaseReady: false });
  });
  it('uses server prices, member ownership and CSRF and never creates a tuition ledger', async () => {
    const owner = await member(), other = await member('other-shop@fixture.invalid'), selected = await product();
    expect((await send('/shop-orders', { method: 'POST', session: owner, body: orderInput(selected, { amount: 1 }) })).status).toBe(400);
    expect((await send('/shop-orders', { method: 'POST', session: { cookie: owner.cookie }, body: orderInput(selected) })).status).toBe(403);
    const order = await started(owner, selected); expect(order.order).toMatchObject({ kind: 'shop', amount: 12000, shippingFee: 0, status: 'pending' });
    expect(order.checkout.orderId).toMatch(/^shop_[a-f0-9]{32}$/); expect(order.checkout.orderId).not.toBe(order.order.id);
    expect(order.checkout).toMatchObject({ provider: 'nicepay', method: 'card', amount: 12000 });
    expect((await send(`/shop-orders/${order.order.id}`, { session: other })).status).toBe(404);
    expect((await send(`/shop-orders/${order.order.id}`)).status).toBe(401);
    const list = await (await send('/shop-orders', { session: owner })).json();
    expect(list.orders[0]).not.toHaveProperty('shippingAddress'); expect(list.orders[0]).not.toHaveProperty('callback_nonce');
    await paid(owner, order);
    for (const table of ['site_payment_requests', 'site_orders', 'site_order_items', 'site_notion_outbox']) expect(local.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('deduplicates response-loss retries and reserves the last physical item once under concurrent orders', async () => {
    const session = await member(), selected = await product({ slug: 'physical-book', productType: 'physical', price: 25000, shippingFee: 3000, stock: 1 });
    const input = orderInput(selected);
    const responses = await Promise.all([send('/shop-orders', { method: 'POST', session, body: input }), send('/shop-orders', { method: 'POST', session, body: input })]);
    expect(responses.map(response => response.status).sort()).toEqual([200, 201]);
    const [first, duplicate] = await Promise.all(responses.map(response => response.json())); expect(first.order.id).toBe(duplicate.order.id);
    expect(first.order.amount).toBe(28000); expect(local.sqlite.prepare('SELECT stock FROM site_shop_products').get().stock).toBe(0);
    expect((await send('/shop-orders', { method: 'POST', session, body: orderInput(selected) })).status).toBe(409);
    expect((await send('/shop-orders', { method: 'POST', session, body: { ...input, customerName: '변경 이름' } })).status).toBe(409);
    expect(local.sqlite.prepare('SELECT COUNT(*) AS n FROM site_shop_orders').get().n).toBe(1);
    const current = await (await send('/admin/products/physical-book', { admin: true })).json();
    const inactive = await send('/admin/products/physical-book', { method: 'PUT', admin: true, body: { ...selected.input, active: false, version: current.product.version } }); expect(inactive.status).toBe(200);
    const same = await send('/shop-orders', { method: 'POST', session, body: input }); expect((await same.json()).order.id).toBe(first.order.id);
  });
  it('does not oversell when two distinct concurrent submissions compete for one item', async () => {
    const session = await member(), selected = await product({ slug: 'one-item', productType: 'physical', shippingFee: 0, stock: 1 });
    const responses = await Promise.all([send('/shop-orders', { method: 'POST', session, body: orderInput(selected) }), send('/shop-orders', { method: 'POST', session, body: orderInput(selected) })]);
    expect(responses.map(response => response.status).sort()).toEqual([201, 409]);
    expect(local.sqlite.prepare('SELECT stock FROM site_shop_products').get().stock).toBe(0);
  });
  it('blocks a forged nonce, client, amount, duplicate form field and expired ready callback before capture', async () => {
    const session = await member(), order = await started(session, await product()), fields = authFields(order);
    for (const change of [{ mallReserved: 'forged' }, { clientId: 'foreign' }, { amount: '1' }, { signature: 'forged' }]) expect((await callback({ ...fields, ...change })).status).toBe(400);
    const duplicate = new URLSearchParams(fields); duplicate.append('mallReserved', fields.mallReserved);
    expect((await handleSiteShopRoutes(new Request(`${ORIGIN}/api/site/payments/nicepay/return`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: duplicate }), env, {})).status).toBe(400);
    local.sqlite.prepare("UPDATE site_shop_orders SET expires_at='2000-01-01T00:00:00.000Z'").run();
    expect((await callback(fields)).status).toBe(303); expect(local.sqlite.prepare('SELECT status FROM site_shop_orders').get().status).toBe('expired');
    expect(pg.calls.filter(call => call.action === 'approve')).toHaveLength(0);
  });
  it('captures once for simultaneous callbacks and recovers a lost approval through a fresh lookup', async () => {
    const session = await member(), order = await started(session, await product()), fields = authFields(order); pg.loseApprove = true;
    const results = await Promise.all([callback(fields), callback(fields)]); expect(results.every(response => response.status === 303)).toBe(true);
    expect(pg.calls.filter(call => call.action === 'approve')).toHaveLength(1);
    await reconcileSiteShopPayments(env);
    const detail = await (await send(`/shop-orders/${order.order.id}`, { session })).json(); expect(detail.order.status).toBe('paid');
    await callback(fields); expect(pg.calls.filter(call => call.action === 'approve')).toHaveLength(1);
  });
  it('rejects an unsigned cross-order tid before capture without locking the other order transaction', async () => {
    const session = await member(), selected = await product(), first = await started(session, selected), other = await started(session, selected);
    const firstFields = authFields(first), otherFields = authFields(other);
    expect((await callback({ ...firstFields, tid: otherFields.tid })).status).toBe(303);
    expect(pg.calls.filter(call => call.action === 'approve')).toHaveLength(0);
    expect(local.sqlite.prepare('SELECT tid,status FROM site_shop_orders WHERE id=?').get(first.order.id)).toMatchObject({ tid: null, status: 'confirming' });
    await paid(session, other); expect(pg.calls.filter(call => call.action === 'approve')).toHaveLength(1);
    expect(local.sqlite.prepare('SELECT status FROM site_shop_orders WHERE id=?').get(other.order.id).status).toBe('paid');
  });
  it('fails closed when the preapproval transaction cannot be read and never captures during recovery', async () => {
    const session = await member(), order = await started(session, await product()), fields = authFields(order);
    pg.unavailable = true; expect((await callback(fields)).status).toBe(303);
    expect(pg.calls.filter(call => call.action === 'approve')).toHaveLength(0);
    pg.unavailable = false; await reconcileSiteShopPayments(env);
    expect(local.sqlite.prepare('SELECT status FROM site_shop_orders').get().status).toBe('confirming');
    expect(pg.calls.filter(call => call.action === 'approve')).toHaveLength(0);
  });
  it('resumes an auth-only callback after a transient preflight failure and captures exactly once', async () => {
    const session = await member(), order = await started(session, await product()), fields = authFields(order);
    pg.unavailable = true; await callback(fields);
    expect(local.sqlite.prepare('SELECT tid,status FROM site_shop_orders').get()).toMatchObject({ tid: null, status: 'confirming' });
    pg.unavailable = false; await callback(fields); await callback(fields);
    expect(local.sqlite.prepare('SELECT status FROM site_shop_orders').get().status).toBe('paid');
    expect(pg.calls.filter(call => call.action === 'approve')).toHaveLength(1);
  });
  it('expires and releases an auth-only preflight failure without capturing or releasing a sent approval', async () => {
    const session = await member(), selected = await product({ slug: 'auth-only-hold', productType: 'physical', shippingFee: 0, stock: 2 });
    const authOnly = await started(session, selected), sent = await started(session, selected);
    pg.unavailable = true; const firstFields = authFields(authOnly); await callback(firstFields);
    pg.unavailable = false; pg.loseApprove = true; await callback(authFields(sent)); pg.unavailable = true;
    local.sqlite.prepare("UPDATE site_shop_orders SET expires_at='2000-01-01T00:00:00.000Z'").run();
    await reconcileSiteShopPayments(env); await reconcileSiteShopPayments(env);
    expect(local.sqlite.prepare('SELECT status,stock_state,tid FROM site_shop_orders WHERE id=?').get(authOnly.order.id))
      .toMatchObject({ status: 'expired', stock_state: 'released', tid: null });
    expect(local.sqlite.prepare('SELECT status,stock_state FROM site_shop_orders WHERE id=?').get(sent.order.id))
      .toMatchObject({ status: 'confirming', stock_state: 'reserved' });
    expect(local.sqlite.prepare('SELECT stock FROM site_shop_products').get().stock).toBe(1);
    pg.unavailable = false; await callback(firstFields); expect(pg.calls.filter(call => call.action === 'approve')).toHaveLength(1);
  });
  it('does not capture when the clock reaches order expiration while the preflight GET is pending', async () => {
    const session = await member(), order = await started(session, await product({ slug: 'clock-boundary', productType: 'physical', shippingFee: 0, stock: 1 }));
    const fields = authFields(order), expires = local.sqlite.prepare('SELECT expires_at FROM site_shop_orders').get().expires_at;
    let lookupStarted, releaseLookup;
    const lookupEntered = new Promise(resolve => { lookupStarted = resolve; });
    pg.lookupStarted = lookupStarted; pg.lookupGate = new Promise(resolve => { releaseLookup = resolve; });
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(Date.parse(expires) - 10));
    const returning = callback(fields); await lookupEntered;
    // No cleanup job ran: the approval CAS itself must observe the new clock.
    vi.setSystemTime(new Date(expires)); releaseLookup();
    expect((await returning).status).toBe(303);
    expect(pg.calls.filter(call => call.action === 'approve')).toHaveLength(0);
    expect(local.sqlite.prepare('SELECT status,tid,stock_state FROM site_shop_orders').get())
      .toMatchObject({ status: 'expired', tid: null, stock_state: 'released' });
    expect(local.sqlite.prepare('SELECT stock FROM site_shop_products').get().stock).toBe(1);
  });
  it('retains reserved stock while approval is uncertain and releases expired unused stock once', async () => {
    const session = await member(), selected = await product({ slug: 'stock-hold', productType: 'physical', shippingFee: 0, stock: 2 });
    const unknown = await started(session, selected), unused = await started(session, selected); pg.loseApprove = true;
    await callback(authFields(unknown)); pg.unavailable = true;
    local.sqlite.prepare("UPDATE site_shop_orders SET expires_at='2000-01-01T00:00:00.000Z'").run();
    await reconcileSiteShopPayments(env); await reconcileSiteShopPayments(env);
    const first = local.sqlite.prepare('SELECT status,stock_state FROM site_shop_orders WHERE id=?').get(unknown.order.id);
    expect(first).toMatchObject({ status: 'confirming', stock_state: 'reserved' });
    expect(local.sqlite.prepare('SELECT status,stock_state FROM site_shop_orders WHERE id=?').get(unused.order.id)).toMatchObject({ status: 'expired', stock_state: 'released' });
    expect(local.sqlite.prepare('SELECT stock FROM site_shop_products').get().stock).toBe(1);
    pg.unavailable = false; await reconcileSiteShopPayments(env); expect(local.sqlite.prepare('SELECT stock_state FROM site_shop_orders WHERE id=?').get(unknown.order.id).stock_state).toBe('committed');
  });
  it('requeries webhook evidence and rejects foreign currency or environment without trusting its status', async () => {
    const session = await member(), order = await started(session, await product()); const approved = await paid(session, order);
    pg.override = { ...pg.payments.get(approved.fields.tid), currency: 'USD', refundedAmount: order.order.amount, status: 'refunded' };
    const input = { orderId: order.checkout.orderId, tid: approved.fields.tid, status: 'refunded', amount: 1 };
    expect((await send('/webhooks/nicepay', { method: 'POST', body: input })).status).toBe(503);
    expect(local.sqlite.prepare('SELECT status FROM site_shop_orders').get().status).toBe('paid');
    pg.override = null; const acknowledged = await send('/webhooks/nicepay', { method: 'POST', body: input });
    expect(acknowledged.status).toBe(200); expect(acknowledged.headers.get('Content-Type')).toContain('text/html'); expect(await acknowledged.text()).toBe('OK');
    expect(local.sqlite.prepare('SELECT status FROM site_shop_orders').get().status).toBe('paid');
    env.SITE_NICEPAY_MODE = 'live'; expect((await send('/webhooks/nicepay', { method: 'POST', body: input })).status).toBe(400);
  });
  it('claims a NICEPAY notification once across cron and deliveries, then waits for each distinct cancellation', async () => {
    const session = await member(), order = await started(session, await product()), approved = await paid(session, order);
    const input = { orderId: order.checkout.orderId, tid: approved.fields.tid };
    const sendHook = body => send('/webhooks/nicepay', { method: 'POST', body: { ...input, ...body } });
    let finishLookup, markStarted;
    pg.lookupGate = new Promise(resolve => { finishLookup = resolve; });
    const lookupStarted = new Promise(resolve => { markStarted = resolve; });
    pg.lookupStarted = markStarted;
    const fresh = sendHook({ status: 'paid' });
    await lookupStarted;
    try {
      const reads = pg.calls.filter(call => call.action === 'get').length;
      expect((await sendHook({ status: 'paid' })).status).toBe(200);
      await reconcileSiteShopPayments(env);
      expect(pg.calls.filter(call => call.action === 'get')).toHaveLength(reads);
    } finally {
      finishLookup();
      pg.lookupGate = pg.lookupStarted = null;
    }
    expect((await fresh).status).toBe(200);

    const original = pg.payments.get(input.tid), first = { tid: 'cancel1', amount: 4000, cancelledAt: '2026-10-11T02:00:00.000Z' };
    pg.payments.set(input.tid, { ...original, status: 'partially_refunded', refundedAmount: 4000, cancellations: [first] });
    expect((await sendHook({ status: 'partialCancelled', cancelledTid: 'cancel1' })).status).toBe(200);
    expect((await sendHook({ status: 'partialCancelled', cancelledTid: 'cancel2' })).status).toBe(200);
    const rows = local.sqlite.prepare("SELECT signal_cancel_id,state FROM site_shop_webhook_inbox WHERE signal_status='partialCancelled' ORDER BY signal_cancel_id");
    expect(rows.all()).toEqual([{ signal_cancel_id: 'cancel1', state: 'processed' }, { signal_cancel_id: 'cancel2', state: 'pending' }]);
    const second = { tid: 'cancel2', amount: 3000, cancelledAt: '2026-10-11T03:00:00.000Z' };
    pg.payments.set(input.tid, { ...original, status: 'partially_refunded', refundedAmount: 7000, cancellations: [first, second] });
    local.sqlite.prepare("UPDATE site_shop_webhook_inbox SET retry_after=0 WHERE signal_cancel_id='cancel2'").run();
    await reconcileSiteShopPayments(env);
    expect(rows.all().every(row => row.state === 'processed')).toBe(true);
    expect(local.sqlite.prepare('SELECT refunded_amount FROM site_shop_orders').get().refunded_amount).toBe(7000);
    expect(pg.calls.filter(call => call.action === 'cancel')).toHaveLength(0);
  });
  it('restricts private files to the owner and removes access after a verified full refund', async () => {
    const owner = await member(), other = await member('file-other@fixture.invalid'), order = await started(owner, await product());
    expect((await send(`/shop-orders/${order.order.id}/download`, { session: owner })).status).toBe(403);
    await paid(owner, order);
    expect((await send(`/shop-orders/${order.order.id}/download`, { session: other })).status).toBe(404);
    const download = await send(`/shop-orders/${order.order.id}/download`, { session: owner }); expect(download.status).toBe(200);
    expect(download.headers.get('Content-Disposition')).toContain('attachment'); expect(download.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await download.text()).toBe('%PDF-synthetic-private');
    expect((await send(`/shop-orders/${order.order.id}/refund-request`, { method: 'POST', session: owner, body: { reason: '합성 환불 검토 요청' } })).status).toBe(201);
    const refundBody = { amount: 12000, reason: '합성 승인', idempotencyKey: crypto.randomUUID() };
    expect((await send(`/admin/shop-orders/${order.order.id}/refund`, { method: 'POST', session: owner, body: refundBody })).status).toBe(401);
    expect((await send(`/admin/shop-orders/${order.order.id}/refund`, { method: 'POST', admin: true, body: refundBody })).status).toBe(200);
    const detail = await (await send(`/shop-orders/${order.order.id}`, { session: owner })).json(); expect(detail.order).toMatchObject({ status: 'refunded', refundedAmount: 12000, canDownload: false });
    expect((await send(`/shop-orders/${order.order.id}/download`, { session: owner })).status).toBe(403);
  });
  it('reconciles an uncertain partial refund without a second cancellation and refuses cumulative regressions', async () => {
    const session = await member(), order = await started(session, await product()); const approved = await paid(session, order);
    pg.loseCancel = true;
    const body = { amount: 4000, reason: '합성 일부 환불 승인', idempotencyKey: crypto.randomUUID() };
    expect((await send(`/admin/shop-orders/${order.order.id}/refund`, { method: 'POST', admin: true, body })).status).toBe(200);
    expect(local.sqlite.prepare('SELECT state FROM site_shop_refunds').get().state).toBe('unknown');
    await send(`/admin/shop-orders/${order.order.id}/refund`, { method: 'POST', admin: true, body });
    expect(pg.calls.filter(call => call.action === 'cancel')).toHaveLength(1);
    expect(local.sqlite.prepare('SELECT state FROM site_shop_refunds').get().state).toBe('completed');
    expect(local.sqlite.prepare('SELECT refunded_amount FROM site_shop_orders').get().refunded_amount).toBe(4000);
    await send(`/admin/shop-orders/${order.order.id}/refund`, { method: 'POST', admin: true, body });
    expect(pg.calls.filter(call => call.action === 'cancel')).toHaveLength(1);
    pg.override = { ...pg.payments.get(approved.fields.tid), refundedAmount: 0, status: 'paid' };
    expect((await send('/webhooks/nicepay', { method: 'POST', body: { orderId: order.checkout.orderId, tid: approved.fields.tid } })).status).toBe(503);
    expect(local.sqlite.prepare('SELECT refunded_amount FROM site_shop_orders').get().refunded_amount).toBe(4000);
  });
  it('withholds a digital file while a full refund result is unknown and recovers it before serving bytes', async () => {
    const session = await member(), order = await started(session, await product()); await paid(session, order); pg.loseCancel = true;
    const body = { amount: 12000, reason: '합성 전체 환불 검토 완료', idempotencyKey: crypto.randomUUID() };
    await send(`/admin/shop-orders/${order.order.id}/refund`, { method: 'POST', admin: true, body });
    pg.unavailable = true; expect((await send(`/shop-orders/${order.order.id}/download`, { session })).status).toBe(503);
    const listed = await (await send('/shop-orders', { session })).json(); expect(listed.orders[0].canDownload).toBe(false);
    pg.unavailable = false; expect((await send(`/shop-orders/${order.order.id}/download`, { session })).status).toBe(403);
    expect(local.sqlite.prepare('SELECT status FROM site_shop_orders').get().status).toBe('refunded');
    expect(pg.calls.filter(call => call.action === 'cancel')).toHaveLength(1);
  });
  it('records only a definitive cancellation rejection as failed and keeps the paid file usable', async () => {
    const session = await member(), order = await started(session, await product()); await paid(session, order); pg.cancelReject = true;
    const body = { amount: 4000, reason: '합성 부분취소 거절 검수', idempotencyKey: crypto.randomUUID() };
    await send(`/admin/shop-orders/${order.order.id}/refund`, { method: 'POST', admin: true, body });
    expect(local.sqlite.prepare('SELECT state FROM site_shop_refunds').get().state).toBe('failed');
    expect(local.sqlite.prepare('SELECT status,refunded_amount FROM site_shop_orders').get()).toMatchObject({ status: 'paid', refunded_amount: 0 });
    expect((await send(`/shop-orders/${order.order.id}/download`, { session })).status).toBe(200);
    expect((await send(`/admin/shop-orders/${order.order.id}/refund`, { method: 'POST', admin: true, body })).status).toBe(409);
    expect(pg.calls.filter(call => call.action === 'cancel')).toHaveLength(1);
  });
  it('keeps a post-cancellation lookup rejection unknown until authoritative refund reconciliation', async () => {
    const session = await member(), order = await started(session, await product()); await paid(session, order); pg.postCancelQueryFailure = true;
    const body = { amount: 4000, reason: '합성 취소 후 조회 거절 검수', idempotencyKey: crypto.randomUUID() };
    await send(`/admin/shop-orders/${order.order.id}/refund`, { method: 'POST', admin: true, body });
    expect(local.sqlite.prepare('SELECT state FROM site_shop_refunds').get().state).toBe('unknown');
    pg.postCancelQueryFailure = false; await reconcileSiteShopPayments(env);
    expect(local.sqlite.prepare('SELECT state FROM site_shop_refunds').get().state).toBe('completed');
    expect(local.sqlite.prepare('SELECT refunded_amount FROM site_shop_orders').get().refunded_amount).toBe(4000);
    expect(pg.calls.filter(call => call.action === 'cancel')).toHaveLength(1);
  });
  it.each(['approving', 'unknown'])('closes the final download decision when a refund becomes %s during R2.get', async state => {
    const session = await member(), order = await started(session, await product()); await paid(session, order);
    let releaseFile, fileStarted, releaseCancel, cancelStarted;
    const fileGate = new Promise(resolve => { releaseFile = resolve; });
    const fileEntered = new Promise(resolve => { fileStarted = resolve; });
    const cancelEntered = new Promise(resolve => { cancelStarted = resolve; });
    const cancelledStream = vi.fn();
    env.SITE_SHOP_FILES.get = async () => {
      fileStarted(); await fileGate;
      return { body: new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('private bytes')); }, cancel: cancelledStream }) };
    };
    pg.cancelStarted = cancelStarted;
    if (state === 'approving') pg.cancelGate = new Promise(resolve => { releaseCancel = resolve; });
    else pg.loseCancel = true;
    const downloading = send(`/shop-orders/${order.order.id}/download`, { session });
    await fileEntered;
    const refunding = send(`/admin/shop-orders/${order.order.id}/refund`, { method: 'POST', admin: true,
      body: { amount: 12000, reason: 'R2 조회 중 합성 환불 승인', idempotencyKey: crypto.randomUUID() } });
    await cancelEntered;
    if (state === 'unknown') await refunding;
    const during = local.sqlite.prepare('SELECT status,download_count FROM site_shop_orders').get();
    const refundState = local.sqlite.prepare('SELECT state FROM site_shop_refunds').get().state;
    releaseFile();
    const response = await downloading;
    releaseCancel?.(); await refunding;
    expect(during).toMatchObject({ status: 'paid', download_count: 0 }); expect(refundState).toBe(state);
    expect(response.status).toBe(403); expect(cancelledStream).toHaveBeenCalledOnce();
    expect(local.sqlite.prepare('SELECT download_count FROM site_shop_orders').get().download_count).toBe(0);
  });
  it('permits shipment updates only for an authorized instructor and retains immutable order delivery data', async () => {
    const session = await member(), order = await started(session, await product({ slug: 'shipped-book', productType: 'physical', shippingFee: 3000, stock: 1 }));
    await paid(session, order); const shipment = { status: 'shipped', carrier: '합성 택배', trackingNumber: 'SYNTHETIC-123', version: 1 };
    expect((await send(`/admin/shop-orders/${order.order.id}/shipment`, { method: 'PUT', session, body: shipment })).status).toBe(401);
    const response = await send(`/admin/shop-orders/${order.order.id}/shipment`, { method: 'PUT', admin: true, body: shipment }); expect(response.status).toBe(200);
    expect((await response.json()).order.shipping).toEqual({ status: shipment.status, carrier: shipment.carrier, trackingNumber: shipment.trackingNumber });
    expect((await send(`/admin/shop-orders/${order.order.id}/shipment`, { method: 'PUT', admin: true, body: { status: 'pending', version: 2 } })).status).toBe(409);
    const detail = await (await send(`/shop-orders/${order.order.id}`, { session })).json(); expect(detail.order.shippingAddress.recipientName).toBe('합성 수령인');
    expect((await (await send('/shop-orders', { session })).json()).orders[0]).not.toHaveProperty('shippingAddress');
    const refund = await send(`/admin/shop-orders/${order.order.id}/refund`, { method: 'POST', admin: true,
      body: { amount: order.order.amount, reason: '합성 출고 후 환불', idempotencyKey: crypto.randomUUID() } });
    expect(refund.status).toBe(200);
    expect(local.sqlite.prepare('SELECT status,stock_state,shipping_status FROM site_shop_orders').get())
      .toMatchObject({ status: 'refunded', stock_state: 'committed', shipping_status: 'shipped' });
    expect(local.sqlite.prepare('SELECT stock FROM site_shop_products').get().stock).toBe(0);
  });
  it('keeps paid purchase history available after sales are disabled and leaves unrelated routes alone', async () => {
    const session = await member(), order = await started(session, await product()); await paid(session, order);
    env.SITE_SHOP_ENABLED = 'false'; delete env.SITE_NICEPAY_SECRET_KEY;
    expect((await send('/shop-orders', { session })).status).toBe(200);
    const detail = await (await send(`/shop-orders/${order.order.id}`, { session })).json(); expect(detail.order.status).toBe('paid'); expect(detail.checkout).toBeNull();
    expect((await send(`/shop-orders/${order.order.id}/download`, { session })).status).toBe(200);
    expect(await handleSiteShopRoutes(new Request(`${ORIGIN}/api/site/orders`), env, {})).toBeNull();
  });
});
