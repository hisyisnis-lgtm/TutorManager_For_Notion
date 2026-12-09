import { teacherSession } from './helpers/teacherSessionFixture.js';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import worker from '../src/index.js';
import { signTypedToken } from '../lib/auth.js';
import { localD1 } from './helpers/localD1.js';
let local, env;
beforeEach(() => { local = localD1(); local.sqlite.exec(readFileSync(new URL('../migrations/0044_tone_engagement.sql', import.meta.url), 'utf8')); env = { GAME_DB: local.db, GAME_AE: { writeDataPoint: vi.fn() }, JWT_SECRET: 'analytics-test-only', CF_ANALYTICS_TOKEN: 'test' }; vi.stubGlobal('fetch', vi.fn(async () => Response.json({ data: [] }))); });
afterEach(() => { local.close(); vi.unstubAllGlobals(); });
const request = (path, token, body, origin = 'https://tiantian-chinese.pages.dev') => worker.fetch(new Request(`https://worker.test${path}`, { method: body ? 'POST' : 'GET', headers: { Origin: origin, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }), env, { waitUntil() {} });
it('allows the standalone origin only on login and authenticated reports', async () => {
  const origin = 'https://hanul-insights.pages.dev';
  expect((await request('/analytics/report', '', null, origin)).status).toBe(401);
  const token = await teacherSession(env, 600);
  const response = await request('/analytics/report', token, null, origin);
  expect(response.status).toBe(200);
  expect(response.headers.get('Access-Control-Allow-Origin')).toBe(origin);
  expect((await request('/notifications', token, null, origin)).status).toBe(403);
});
it('report requires teacher identity; student/game and anonymous cannot read it', async () => {
  for (const token of ['', await signTypedToken(env.JWT_SECRET, 'game', 'user', 600), await signTypedToken(env.JWT_SECRET, 'student', 'personal:test', 600)]) expect((await request('/analytics/report', token)).status).toBe(401);
  const token = await teacherSession(env, 600);
  expect((await request('/analytics/report?days=7', token)).status).toBe(200);
  expect((await request('/analytics/report?days=999', token)).status).toBe(400);
  expect((await request('/analytics/report?source=invalid', token)).status).toBe(400);
});
it('allows official site collection without granting it access to other API routes', async () => {
  const body = { event: 'visit', service: 'site', sid: crypto.randomUUID(), id: crypto.randomUUID(), source: 'direct', at: Date.now() };
  expect((await request('/analytics/event', '', body, 'https://tiantianchinese.com')).status).toBe(204);
  expect((await request('/analytics/event', '', body, 'https://evil.test')).status).toBe(403);
  expect((await request('/analytics/report', '', null, 'https://tiantianchinese.com')).status).toBe(403);
  expect((await request('/analytics/event', '', { ...body, event: 'purchase' }, 'https://tiantianchinese.com')).status).toBe(400);
});

it('accepts tone events on the official site while rejecting instructor analytics', async () => {
  const body = { event: 'game_enter', service: 'tone', sid: crypto.randomUUID(), id: crypto.randomUUID(), source: 'direct', at: Date.now() };
  expect((await request('/analytics/event', '', body, 'https://tiantianchinese.com')).status).toBe(204);
  expect((await request('/analytics/event', '', { ...body, service: 'teacher' }, 'https://tiantianchinese.com')).status).toBe(400);
});

it('keeps a sampled report available as activity counts behind teacher authentication', async () => {
  const token = await teacherSession(env, 600);
  const sid = crypto.randomUUID();
  vi.mocked(globalThis.fetch)
    .mockResolvedValueOnce(Response.json({ data: [{ service: 'tone', event: 'game_enter', sid, source: 'instagram', id: crypto.randomUUID(), at: Date.now() - 1000, weight: 2 }] }))
    .mockResolvedValueOnce(Response.json({ data: [
      { bucket: 13, service: 'tone', event: 'game_enter', source: 'instagram', count: '12', weight: '2' },
      { bucket: 6, service: 'tone', event: 'game_enter', source: 'instagram', count: '3', weight: '1' },
    ] }));
  const response = await request('/analytics/report?days=7', token, null, 'https://hanul-insights.pages.dev');
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  const data = await response.json();
  expect(data.quality).toEqual({ sessionMetricsAvailable: false, reasons: ['sampling'] });
  expect(data.sessions).toBeNull();
  expect(data.previous.sessions).toBeNull();
  expect(data.activity.visits).toBe(12);
  expect(data.activity.previous.visits).toBe(3);
  expect(data.activity.estimated).toBe(true);
  expect(data.funnels.find(f => f.id === 'tone').steps[0].count).toBeNull();
  expect(JSON.stringify(data)).not.toContain(sid);
});

it('does not turn a failed activity query into a successful empty report', async () => {
  const token = await teacherSession(env, 600);
  vi.mocked(globalThis.fetch)
    .mockResolvedValueOnce(Response.json({ data: [{ service: 'tone', event: 'game_enter', sid: crypto.randomUUID(), source: 'direct', id: crypto.randomUUID(), at: Date.now() - 1000, weight: 2 }] }))
    .mockResolvedValueOnce(new Response('', { status: 502 }));
  const response = await request('/analytics/report?days=7', token);
  expect(response.status).toBe(503);
  const data = await response.json();
  expect(data.error).toBeTruthy();
  expect(data.activity).toBeUndefined();
});

it('serves separate site and tone reports without weakening teacher authentication', async () => {
  const token = await teacherSession(env, 600);
  expect((await request('/analytics/report?game=tone', '')).status).toBe(401);
  const site = await request('/analytics/report?scope=site', token);
  expect(site.status).toBe(200);
  expect((await site.json()).scope).toBe('site');
  expect(vi.mocked(globalThis.fetch).mock.calls.at(-1)[1].body).toContain("blob2 = 'site'");
  const game = await request('/analytics/report?game=tone&days=7', token, null, 'https://hanul-insights.pages.dev');
  expect(game.status).toBe(200);
  expect(game.headers.get('Cache-Control')).toBe('private, no-store');
  const data = await game.json();
  expect(data.current).toMatchObject({ visits: 0, starts: 0, results: 0, sessions: { visits: 0, starts: 0, results: 0 } });
  expect(data.series).toHaveLength(7);
  expect(data.members).toMatchObject({ total: 0, activeToday: 0 });
  expect(data.engagement).toMatchObject({ status: 'not_ready', firstTrackedAt: null });
});

it('rejects unsupported or ambiguous game/site report scopes', async () => {
  const token = await teacherSession(env, 600);
  for (const query of ['game=finder', 'game=', 'scope=invalid', 'game=tone&scope=site', 'game=tone&days=1']) expect((await request(`/analytics/report?${query}`, token)).status).toBe(400);
});

it('returns scoped tone events and ordered sessions without exposing identifiers', async () => {
  const token = await teacherSession(env, 600), sid = crypto.randomUUID(), eventId = crypto.randomUUID();
  vi.mocked(globalThis.fetch).mockImplementation(async (_url, options) => {
    expect(options.body).toContain("blob2 = 'tone'");
    expect(options.body).toContain("blob5 = 'instagram'");
    return Response.json({ data: [{ service: 'tone', event: 'game_enter', sid, id: eventId, at: Date.now() - 1000, source: 'instagram', weight: 1 }] });
  });
  const response = await request('/analytics/report?game=tone&source=instagram', token);
  expect(response.status).toBe(200);
  const data = await response.json();
  expect(data.current).toMatchObject({ visits: 1, sessions: { visits: 1, starts: 0, results: 0 } });
  expect(data.modes).toBeNull();
  expect(data.members).toBeNull();
  expect(data.engagement).toBeNull();
  expect(JSON.stringify(data)).not.toContain(sid);
  expect(JSON.stringify(data)).not.toContain(eventId);
});

it('keeps sampled tone reports available without reporting partial ordered sessions', async () => {
  const token = await teacherSession(env, 600);
  vi.mocked(globalThis.fetch).mockImplementation(async (_url, options) => Response.json({ data: options.body.includes('SUM(_sample_interval)') ? [{ bucket: 13, event: 'game_enter', source: 'instagram', count: 12, weight: 2 }] : [{ service: 'tone', event: 'game_enter', sid: crypto.randomUUID(), id: crypto.randomUUID(), at: Date.now() - 1000, source: 'instagram', weight: 2 }] }));
  const response = await request('/analytics/report?game=tone&source=instagram', token);
  expect(response.status).toBe(200);
  const data = await response.json();
  expect(data.estimated).toBe(true);
  expect(data.current).toMatchObject({ visits: 12, sessions: null });
  expect(data.previous.sessions).toBeNull();
});

const sessionBody = () => ({ playerId: crypto.randomUUID(), sessionId: crypto.randomUUID(), startedAt: Date.now() - 200000, foregroundSeconds: 100, playSeconds: 70 });
it('collects opt-in anonymous game sessions from the official game without opening other APIs', async () => {
  const body = sessionBody(), origin = 'https://tone-attic.pages.dev';
  const preflight = await worker.fetch(new Request('https://worker.test/game/analytics-session', { method: 'OPTIONS', headers: { Origin: origin } }), env, { waitUntil() {} });
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe(origin);
  expect((await request('/game/analytics-session', '', body, origin)).status).toBe(204);
  expect((await request('/analytics/report', '', null, origin)).status).toBe(403);
  const token = await teacherSession(env, 600);
  const report = await request('/analytics/report?game=tone', token, null, 'https://hanul-insights.pages.dev');
  const data = await report.json();
  expect(data.engagement).toMatchObject({ status: 'ready', uniquePlayers: 1, sessions: 1, playSeconds: 70 });
  expect(JSON.stringify(data)).not.toContain(body.playerId);
  expect(JSON.stringify(data)).not.toContain(body.sessionId);
});

it('honors DNT and GPC before writing anonymous session records', async () => {
  for (const headers of [{ DNT: '1' }, { 'Sec-GPC': '1' }]) {
    const response = await worker.fetch(new Request('https://worker.test/game/analytics-session', { method: 'POST', headers: { Origin: 'https://tiantianchinese.com', 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(sessionBody()) }), env, { waitUntil() {} });
    expect(response.status).toBe(204);
  }
  expect((await local.db.prepare('SELECT COUNT(*) AS n FROM tone_engagement_players').first()).n).toBe(0);
  expect((await local.db.prepare('SELECT COUNT(*) AS n FROM tone_engagement_sessions').first()).n).toBe(0);
});

it('rejects non-game origins, invalid identifiers and oversized session payloads', async () => {
  const body = sessionBody();
  expect((await request('/game/analytics-session', '', body, 'https://evil.test')).status).toBe(403);
  expect((await request('/game/analytics-session', '', body, 'https://hanul-insights.pages.dev')).status).toBe(403);
  expect((await request('/game/analytics-session', '', { ...body, playerId: 'invalid' }, 'https://tiantianchinese.com')).status).toBe(400);
  expect((await request('/game/analytics-session', '', { ...body, extra: 'x'.repeat(2048) }, 'https://tiantianchinese.com')).status).toBe(413);
});

it('keeps session ownership immutable and rate limits anonymous collection', async () => {
  const body = sessionBody(), origin = 'https://tiantianchinese.com';
  expect((await request('/game/analytics-session', '', body, origin)).status).toBe(204);
  expect((await request('/game/analytics-session', '', { ...body, playerId: crypto.randomUUID() }, origin)).status).toBe(409);
  for (let i = 0; i < 58; i++) expect((await request('/game/analytics-session', '', body, origin)).status).toBe(204);
  expect((await request('/game/analytics-session', '', body, origin)).status).toBe(429);
  expect((await local.db.prepare('SELECT COUNT(*) AS n FROM tone_engagement_players').first()).n).toBe(1);
});
