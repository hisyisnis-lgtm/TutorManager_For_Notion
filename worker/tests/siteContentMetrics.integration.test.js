import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import worker from '../src/index.js';
import { handleSiteAdminContentRoutes } from '../lib/siteAdminContent.js';
import { siteD1 } from './helpers/siteD1.js';

const origin = 'https://tiantianchinese.com';
const baseMigrations = ['0012_site_shop.sql', '0013_site_shop_payssam.sql', '0015_site_content.sql', '0018_site_existing_content.sql'];
const metricsMigration = '0036_site_content_metrics.sql';
const authorizeTeacher = async request => request.headers.get('Authorization') === 'Bearer synthetic-teacher'
  ? null : Response.json({ error: 'teacher_required' }, { status: 401 });
const article = (overrides = {}) => ({ slug: 'measured-article', title: '조회 집계용 합성 글', summary: '요약', body: '홈페이지 본문',
  category: 'learn', status: 'published', sortOrder: 0, ...overrides });
let local, env;
function install(metrics = true) {
  local = siteD1();
  for (const name of [...baseMigrations, ...(metrics ? [metricsMigration] : [])]) {
    local.sqlite.exec(readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8'));
  }
  local.sqlite.exec('DELETE FROM site_content');
  env = { GAME_DB: local.db, SITE_ORIGIN: origin, JWT_SECRET: 'synthetic-metrics-security-secret',
    SITE_SESSION_SECRET: 'synthetic-metrics-session-secret-32-characters' };
}
function send(path, { method = 'GET', body, admin = false, headers = {}, wire = false, rawBody } = {}) {
  const request = new Request(`https://fixture-worker.invalid/api/site${path}`, { method,
    headers: { Origin: origin, 'CF-Connecting-IP': '198.51.100.71', ...(body !== undefined || rawBody !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(admin ? { Authorization: 'Bearer synthetic-teacher' } : {}), ...headers },
    ...(rawBody !== undefined ? { body: rawBody } : body !== undefined ? { body: JSON.stringify(body) } : {}) });
  return wire ? worker.fetch(request, env, { waitUntil() {} }) : handleSiteAdminContentRoutes(request, env, {}, { authorizeTeacher });
}
const metric = (event = 'view', options = {}, slug = 'measured-article') => send(`/content/${slug}/metrics`, { method: 'POST', body: { event }, ...options });
async function created(overrides = {}) {
  const response = await send('/admin/content', { method: 'POST', admin: true, body: article(overrides) });
  expect(response.status).toBe(201); return (await response.json()).content;
}
const counts = () => local.sqlite.prepare('SELECT slug,view_count,outbound_click_count,version,updated_at FROM site_content ORDER BY slug').all();
beforeEach(() => {
  install();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('external_http_blocked'); }));
});
afterEach(() => { local.close(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('public content aggregate metrics', () => {
  it('starts at zero and keeps aggregate counts private while actual Worker POSTs increment each metric separately', async () => {
    const saved = await created({ externalUrl: 'https://blog.naver.com/tiantian_chinese/224100629127' });
    expect(saved).toMatchObject({ viewCount: 0, outboundClickCount: 0 });
    const before = counts()[0], auditCount = local.sqlite.prepare('SELECT COUNT(*) AS n FROM site_admin_audit').get().n;
    for (const event of ['view', 'view', 'outbound_click']) {
      const response = await metric(event, { wire: true });
      expect(response.status).toBe(204); expect(await response.text()).toBe('');
      expect(response.headers.get('Cache-Control')).toContain('no-store');
      expect(response.headers.get('Set-Cookie')).toBeNull();
    }
    expect(counts()[0]).toEqual({ ...before, view_count: 2, outbound_click_count: 1 });
    expect(local.sqlite.prepare('SELECT COUNT(*) AS n FROM site_admin_audit').get().n).toBe(auditCount);
    const authenticated = (await (await send(`/admin/content/${saved.slug}`, { admin: true })).json()).content;
    expect(authenticated).toMatchObject({ viewCount: 2, outboundClickCount: 1 });
    const listed = await (await send('/admin/content', { admin: true })).json();
    expect(listed.contents[0]).toMatchObject({ viewCount: 2, outboundClickCount: 1 });
    for (const path of ['/content', `/content/${saved.slug}`]) {
      const response = await send(path); expect(response.status).toBe(200);
      const text = JSON.stringify(await response.json());
      expect(text).not.toContain('viewCount'); expect(text).not.toContain('outboundClickCount');
    }
    expect((await send('/admin/content')).status).toBe(401);
    expect((await send('/admin/content', { wire: true, admin: true })).status).toBe(401);
    expect(counts()[0]).toEqual({ ...before, view_count: 2, outbound_click_count: 1 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not lose concurrent increments or invalidate edit, reorder, archive, and restore versions', async () => {
    const input = article({ externalUrl: 'https://blog.naver.com/tiantian_chinese/224100629127' });
    const saved = await created(input), before = counts()[0];
    const responses = await Promise.all(Array.from({ length: 40 }, (_, index) => metric(index % 2 ? 'view' : 'outbound_click')));
    expect(responses.every(response => response.status === 204)).toBe(true);
    expect(counts()[0]).toEqual({ ...before, view_count: 20, outbound_click_count: 20 });
    const ordered = await send('/admin/content/reorder', { method: 'POST', admin: true,
      body: { placement: 'learn', items: [{ slug: saved.slug, version: saved.version }] } });
    expect(ordered.status).toBe(200); const row = (await ordered.json()).contents[0];
    expect(row).toMatchObject({ viewCount: 20, outboundClickCount: 20, version: saved.version + 1 });
    const edited = await send(`/admin/content/${saved.slug}`, { method: 'PUT', admin: true,
      body: { ...input, title: '수정된 제목', version: row.version } });
    expect(edited.status).toBe(200); const latest = (await edited.json()).content;
    expect(latest).toMatchObject({ viewCount: 20, outboundClickCount: 20, version: row.version + 1 });
    const archived = await send(`/admin/content/${saved.slug}`, { method: 'DELETE', admin: true, body: { version: latest.version } });
    expect(archived.status).toBe(200); const hidden = (await archived.json()).content;
    expect(hidden).toMatchObject({ viewCount: 20, outboundClickCount: 20, status: 'archived' });
    expect((await metric()).status).toBe(404);
    const restored = await send(`/admin/content/${saved.slug}`, { method: 'PUT', admin: true,
      body: { ...input, version: hidden.version } });
    expect(restored.status).toBe(200);
    expect((await restored.json()).content).toMatchObject({ viewCount: 20, outboundClickCount: 20, status: 'published' });
  });

  it('only records published content and only records outbound clicks for a valid configured blog link', async () => {
    await created();
    await created({ slug: 'draft-article', status: 'draft' });
    await created({ slug: 'archived-article', status: 'archived' });
    const before = counts();
    for (const slug of ['draft-article', 'archived-article', 'missing-article']) {
      for (const event of ['view', 'outbound_click']) expect((await metric(event, {}, slug)).status).toBe(404);
    }
    expect((await metric('outbound_click')).status).toBe(404);
    local.sqlite.prepare('UPDATE site_content SET external_url=? WHERE slug=?').run('https://external.invalid/private', 'measured-article');
    expect((await metric('outbound_click')).status).toBe(404);
    expect(counts()).toEqual(before);
    expect((await metric()).status).toBe(204);
    expect(counts().find(row => row.slug === 'measured-article').view_count).toBe(1);
  });

  it('respects DNT and GPC before writing even a rate-limit record', async () => {
    await created(); const before = counts();
    const security = local.sqlite.prepare('SELECT * FROM security_rate_limits ORDER BY key_hash').all();
    for (const headers of [{ DNT: '1' }, { 'Sec-GPC': '1' }]) expect((await metric('view', { headers })).status).toBe(204);
    expect(counts()).toEqual(before);
    expect(local.sqlite.prepare('SELECT * FROM security_rate_limits ORDER BY key_hash').all()).toEqual(security);
  });

  it('requires the exact site origin, bounded JSON event shape, valid slug, and POST method', async () => {
    await created(); const before = counts();
    for (const originHeader of ['', 'https://attacker.invalid']) expect((await metric('view', { headers: { Origin: originHeader } })).status).toBe(403);
    expect((await metric('view', { wire: true, headers: { Origin: 'https://attacker.invalid' } })).status).toBe(403);
    expect((await metric('view', { headers: { 'Content-Type': 'text/plain' } })).status).toBe(415);
    for (const body of [{}, { event: 'invalid' }, { event: 'view', visitorId: 'must-not-be-accepted' }, { event: 'view', count: 200 }]) {
      expect((await metric('view', { body })).status).toBe(400);
    }
    expect((await metric('view', { rawBody: '{not-json' })).status).toBe(400);
    expect((await metric('view', { rawBody: ' '.repeat(1025) })).status).toBe(413);
    expect((await metric('view', {}, 'invalid_slug')).status).toBe(400);
    for (const method of ['GET', 'PUT', 'DELETE']) {
      expect((await send('/content/measured-article/metrics', { method })).status).toBe(405);
    }
    expect(counts()).toEqual(before);
  });

  it('bounds anonymous request rates without blocking the independent public reading path', async () => {
    await created();
    for (let index = 0; index < 60; index++) expect((await metric()).status).toBe(204);
    expect((await metric()).status).toBe(429);
    expect(counts()[0].view_count).toBe(60);
    expect((await send('/content/measured-article')).status).toBe(200);
    expect(counts()[0].view_count).toBe(60);
  });

  it('distinguishes a missing migration from measured zero and preserves reading when metric storage is unavailable', async () => {
    local.close(); install(false);
    expect(await created()).toMatchObject({ viewCount: null, outboundClickCount: null });
    const row = local.sqlite.prepare('SELECT * FROM site_content').get();
    expect((await metric()).status).toBe(503);
    expect((await send('/content/measured-article')).status).toBe(200);
    expect(local.sqlite.prepare('SELECT * FROM site_content').get()).toEqual(row);
    local.sqlite.exec(readFileSync(new URL(`../migrations/${metricsMigration}`, import.meta.url), 'utf8'));
    expect((await (await send('/admin/content', { admin: true })).json()).contents[0]).toMatchObject({ viewCount: 0, outboundClickCount: 0 });
  });

  it('keeps the accumulated values inside the exact JavaScript integer range', async () => {
    await created();
    local.sqlite.prepare('UPDATE site_content SET view_count=?').run(Number.MAX_SAFE_INTEGER - 1);
    expect((await metric()).status).toBe(204);
    expect((await metric()).status).toBe(404);
    expect((await (await send('/admin/content', { admin: true })).json()).contents[0].viewCount).toBe(Number.MAX_SAFE_INTEGER);
    expect(() => local.sqlite.exec('UPDATE site_content SET view_count=-1')).toThrow();
  });
});
