import { teacherSession } from './helpers/teacherSessionFixture.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import worker from '../src/index.js';
import { signTypedToken } from '../lib/auth.js';
import { localD1 } from './helpers/localD1.js';
let local, env;
beforeEach(() => {
  local = localD1(); env = { GAME_DB: local.db, JWT_SECRET: 'ops-analytics-test-only', NOTION_TOKEN: 'fixture-only' };
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ results: [], has_more: false })));
});
afterEach(() => { local.close(); vi.unstubAllGlobals(); });
const request = (path, token, origin = 'https://hanul-insights.pages.dev') => worker.fetch(new Request(`https://worker.test${path}`, {
  headers: { Origin: origin, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
}), env, { waitUntil() {} });
it('allows only teachers to read operations and keeps public origins outside this route', async () => {
  for (const token of ['', await signTypedToken(env.JWT_SECRET, 'student', 'personal:test', 600), await signTypedToken(env.JWT_SECRET, 'game', 'user', 600)]) {
    expect((await request('/analytics/operations', token)).status).toBe(401);
  }
  expect(fetch).not.toHaveBeenCalled();
  const teacher = await teacherSession(env, 600);
  const response = await request('/analytics/operations?days=7', teacher);
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://hanul-insights.pages.dev');
  expect(await response.json()).toMatchObject({ business: { status: 'ready', consultations: 0 }, members: { status: 'ready', updatedAccounts: 0 } });
  expect((await request('/analytics/operations', teacher, 'https://tiantianchinese.com')).status).toBe(403);
  expect((await request('/analytics/operations?days=100', teacher)).status).toBe(400);
  expect((await request('/analytics/operations?source=kakao', teacher)).status).toBe(400);
});
it('does not depend on anonymous analytics being configured and limits expensive refreshes', async () => {
  const teacher = await teacherSession(env, 600);
  for (let i = 0; i < 6; i++) expect((await request('/analytics/operations', teacher)).status).toBe(200);
  expect((await request('/analytics/operations', teacher)).status).toBe(429);
});

it('reports real order, approval and refund records in their own periods without exposing customers', async () => {
  local.sqlite.exec(`
    CREATE TABLE site_shop_orders (id TEXT PRIMARY KEY, member_id TEXT, amount INTEGER, pg_environment TEXT, status TEXT, created_at TEXT, approved_at TEXT);
    CREATE TABLE site_shop_refunds (order_id TEXT, state TEXT, approved_at TEXT, approved_amount INTEGER);
  `);
  const now = Date.now(), offset = days => new Date(now - days * 86400000).toISOString();
  const order = local.sqlite.prepare('INSERT INTO site_shop_orders VALUES (?, ?, ?, ?, ?, ?, ?)');
  const refund = local.sqlite.prepare('INSERT INTO site_shop_refunds VALUES (?, ?, ?, ?)');
  order.run('within', 'private-member-fixture', 20000, 'live', 'partially_refunded', offset(9), offset(2));
  order.run('old', 'private-member-fixture', 35000, 'live', 'refunded', offset(20), offset(10));
  order.run('new', 'private-member-fixture', 12000, 'live', 'pending', offset(1), null);
  order.run('sandbox', 'private-member-fixture', 50000, 'test', 'paid', offset(2), offset(2));
  refund.run('within', 'completed', offset(1), 4000);
  refund.run('old', 'completed', offset(1), 35000);
  refund.run('within', 'pending', offset(1), 7000);
  refund.run('sandbox', 'completed', offset(1), 50000);

  const teacher = await teacherSession(env, 600);
  const response = await request('/analytics/operations?days=7&scope=business', teacher);
  expect(response.status).toBe(200);
  const report = await response.json();
  expect(report.business.status).toBe('ready');
  expect(report.shop).toEqual({ status: 'ready',
    current: { ordersCreated: 1, paidOrders: 1, grossAmount: 20000, refunds: 2, refundedAmount: 39000, netAmount: -19000 },
    previous: { ordersCreated: 1, paidOrders: 1, grossAmount: 35000, refunds: 0, refundedAmount: 0, netAmount: 35000 },
  });
  expect(report.members).toBeUndefined();
  expect(JSON.stringify(report)).not.toContain('private-member-fixture');
  expect((await request('/analytics/operations?scope=unknown', teacher)).status).toBe(400);
});

it('shows missing shop tables as unavailable while returning the consultation report', async () => {
  const teacher = await teacherSession(env, 600);
  const response = await request('/analytics/operations?scope=business', teacher);
  expect(await response.json()).toMatchObject({ business: { status: 'ready' }, shop: { status: 'unavailable' } });
});
