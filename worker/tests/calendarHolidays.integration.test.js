import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.js';
import { fetchHolidayYear, handleCalendarHolidays, HOLIDAY_DAILY_CRON, syncDailyCalendarHolidays } from '../lib/calendarHolidays.js';
import { localD1 } from './helpers/localD1.js';

const NOW = new Date('2026-11-29T00:00:00Z');
const DAY = 86_400_000;
const annual = { '2026-01-01': '1월 1일', '2026-12-25': '기독탄신일' };
let local, env;

function annualPayload(year = 2026) {
  return { [`${year}-01-01`]: ['1월 1일'], [`${year}-12-25`]: ['기독탄신일'] };
}
function mockProvider(transform = payload => payload) {
  const mocked = vi.fn(async (raw, init) => {
    const url = new URL(raw);
    expect(url.origin).toBe('https://holidays.hyunbin.page');
    expect(url.pathname).toMatch(/^\/\d{4}\.json$/);
    expect(url.search).toBe('');
    expect(init.redirect).toBe('manual');
    const year = Number(url.pathname.slice(1, 5));
    return Response.json(transform(annualPayload(year), year));
  });
  vi.stubGlobal('fetch', mocked);
  return mocked;
}
const request = (query = 'year=2026', method = 'GET') => new Request(`https://fixture.invalid/calendar/holidays?${query}`, { method });
const call = (query, options) => handleCalendarHolidays(request(query), env, { 'Access-Control-Allow-Origin': 'http://localhost:5185' }, options);
const seed = (checkedAt = NOW.getTime() - DAY - 1, holidays = annual, source = 'holidays-kr') => local.sqlite.prepare('INSERT INTO calendar_holiday_cache(year, holidays_json, checked_at, source) VALUES (2026, ?, ?, ?)').run(JSON.stringify(holidays), checkedAt, source);
const readStored = () => local.sqlite.prepare('SELECT * FROM calendar_holiday_cache WHERE year=2026').get();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  local = localD1();
  local.sqlite.exec(readFileSync(new URL('../migrations/0039_calendar_holiday_cache.sql', import.meta.url), 'utf8'));
  local.sqlite.exec(readFileSync(new URL('../migrations/0040_calendar_holiday_source.sql', import.meta.url), 'utf8'));
  env = { GAME_DB: local.db, JWT_SECRET: 'isolated-holiday-limit-key' };
});
afterEach(() => { local.close(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('public annual holiday JSON', () => {
  it('fetches one annual file without keys and merges duplicate names', async () => {
    const mocked = mockProvider(payload => ({ ...payload, '2026-05-05': ['어린이날', '부처님 오신 날', '어린이날'] }));
    expect(await fetchHolidayYear(2026)).toEqual({ ...annual, '2026-05-05': '어린이날 · 부처님 오신 날' });
    expect(mocked).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['wrong year', payload => ({ ...payload, '2027-02-01': ['잘못된 날짜'] })],
    ['impossible day', payload => ({ ...payload, '2026-02-29': ['잘못된 날짜'] })],
    ['old string format', payload => ({ ...payload, '2026-05-05': '어린이날' })],
    ['empty names', payload => ({ ...payload, '2026-05-05': [] })],
    ['empty name', payload => ({ ...payload, '2026-05-05': ['  '] })],
    ['nonstring name', payload => ({ ...payload, '2026-05-05': [1] })],
    ['control characters', payload => ({ ...payload, '2026-05-05': ['name\ncontrol'] })],
    ['overlong merged names', payload => ({ ...payload, '2026-05-05': Array.from({ length: 6 }, (_, i) => String(i).repeat(90)) })],
    ['missing January 1', payload => ({ '2026-12-25': payload['2026-12-25'] })],
    ['missing Christmas', payload => ({ '2026-01-01': payload['2026-01-01'] })],
    ['empty year', () => ({})],
    ['array payload', () => []],
  ])('rejects %s rather than accepting a partial/empty year', async (_, transform) => {
    mockProvider(transform);
    await expect(fetchHolidayYear(2026)).rejects.toThrow('Holiday provider unavailable');
  });

  it('aborts an unavailable provider after 12 seconds', async () => {
    vi.stubGlobal('fetch', vi.fn((_, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    })));
    const pending = expect(fetchHolidayYear(2026)).rejects.toThrow('Holiday provider unavailable');
    await vi.advanceTimersByTimeAsync(12_000);
    await pending;
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('bounds declared/streamed bytes and sanitizes provider failures', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { headers: { 'Content-Length': String(128 * 1024 + 1) } })));
    await expect(fetchHolidayYear(2026)).rejects.toThrow('Holiday provider unavailable');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x'.repeat(128 * 1024 + 1))));
    await expect(fetchHolidayYear(2026)).rejects.toThrow('Holiday provider unavailable');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('private upstream diagnostic'); }));
    expect(await (await call()).text()).not.toContain('private upstream diagnostic');
  });

  it.each([302, 307])('rejects HTTP %s without following a redirect', async status => {
    const mocked = vi.fn(async (_, init) => {
      expect(init.redirect).toBe('manual');
      return new Response(null, { status, headers: { Location: 'https://untrusted.invalid/holidays.json' } });
    });
    vi.stubGlobal('fetch', mocked);
    await expect(fetchHolidayYear(2026)).rejects.toThrow('Holiday provider unavailable');
    expect(mocked).toHaveBeenCalledTimes(1);
  });
});

describe('durable daily refresh and safe fallback', () => {
  it('needs no account/service key, stores a complete year, and caches it for 24 hours', async () => {
    const mocked = mockProvider();
    const response = await call();
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const body = await response.json();
    expect(body).toMatchObject({ year: 2026, holidays: annual, source: 'holidays-kr', available: true, stale: false, checkedAt: NOW.toISOString(), error: null });
    expect(body).not.toHaveProperty('configured');
    vi.setSystemTime(new Date(NOW.getTime() + DAY - 1));
    expect((await call()).status).toBe(200);
    expect(mocked).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date(NOW.getTime() + DAY));
    expect((await call()).status).toBe(200);
    expect(mocked).toHaveBeenCalledTimes(2);
    expect(readStored().checked_at).toBe(NOW.getTime() + DAY);
  });

  it('uses a durable lease so simultaneous requests refresh once', async () => {
    const mocked = mockProvider();
    const responses = await Promise.all(Array.from({ length: 20 }, () => call()));
    expect(mocked).toHaveBeenCalledTimes(1);
    expect(responses.some(response => response.status === 200)).toBe(true);
    expect(JSON.parse(readStored().holidays_json)).toEqual(annual);
  });

  it('retains the exact last good JSON/source/timestamp and backs off after a failed refresh', async () => {
    seed();
    const before = readStored();
    const mocked = vi.fn(async () => new Response('failure', { status: 503 }));
    vi.stubGlobal('fetch', mocked);
    expect(await (await call()).json()).toMatchObject({ holidays: annual, available: true, stale: true, source: 'holidays-kr', error: 'upstream_unavailable', checkedAt: new Date(before.checked_at).toISOString() });
    expect(readStored()).toMatchObject({ holidays_json: before.holidays_json, checked_at: before.checked_at, source: before.source, lease_until: 0, retry_at: NOW.getTime() + 15 * 60_000 });
    await call();
    expect(mocked).toHaveBeenCalledTimes(1);
  });

  it('preserves a legacy KASI year with honest stale provenance, then migrates only on success', async () => {
    seed(NOW.getTime(), annual, 'kasi');
    const old = readStored();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('failure', { status: 503 })));
    expect(await (await call()).json()).toMatchObject({ source: 'kasi', stale: true, available: true, holidays: annual });
    expect(readStored()).toMatchObject({ source: 'kasi', checked_at: old.checked_at, holidays_json: old.holidays_json });
    local.sqlite.prepare('UPDATE calendar_holiday_cache SET retry_at=0').run();
    const mocked = mockProvider();
    expect(await (await call()).json()).toMatchObject({ source: 'holidays-kr', stale: false, available: true });
    expect(readStored().source).toBe('holidays-kr');
    expect(mocked).toHaveBeenCalledTimes(1);
  });

  it('the source migration labels preexisting cached rows KASI without changing their contents', () => {
    const oldDb = localD1();
    try {
      oldDb.sqlite.exec(readFileSync(new URL('../migrations/0039_calendar_holiday_cache.sql', import.meta.url), 'utf8'));
      oldDb.sqlite.prepare('INSERT INTO calendar_holiday_cache(year,holidays_json,checked_at) VALUES (2026,?,?)').run(JSON.stringify(annual), NOW.getTime());
      oldDb.sqlite.exec(readFileSync(new URL('../migrations/0040_calendar_holiday_source.sql', import.meta.url), 'utf8'));
      expect(oldDb.sqlite.prepare('SELECT source,holidays_json,checked_at FROM calendar_holiday_cache').get()).toEqual({ source: 'kasi', holidays_json: JSON.stringify(annual), checked_at: NOW.getTime() });
    } finally { oldDb.close(); }
  });

  it('an initial unpublished year is unavailable and never saved as a normal empty year', async () => {
    mockProvider(() => ({}));
    const response = await call('year=2028');
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ available: false, checkedAt: null, holidays: {}, error: 'upstream_unavailable' });
    expect(local.sqlite.prepare('SELECT holidays_json,checked_at FROM calendar_holiday_cache WHERE year=2028').get()).toEqual({ holidays_json: null, checked_at: null });
  });

  it('serves the last good year while another instance owns a refresh lease', async () => {
    seed();
    local.sqlite.prepare('UPDATE calendar_holiday_cache SET lease_until=?').run(NOW.getTime() + 20_000);
    const mocked = mockProvider();
    expect(await (await call()).json()).toMatchObject({ available: true, stale: true, holidays: annual, error: 'refreshing' });
    expect(mocked).not.toHaveBeenCalled();
  });

  it('missing storage or source migration remains unavailable without provider traffic', async () => {
    const mocked = mockProvider();
    delete env.GAME_DB;
    expect(await (await call()).json()).toMatchObject({ available: false, error: 'storage_unavailable' });
    env.GAME_DB = local.db;
    local.sqlite.exec('ALTER TABLE calendar_holiday_cache DROP COLUMN source');
    expect((await call()).status).toBe(503);
    expect(mocked).not.toHaveBeenCalled();
  });

  it('failed persistence leaves the previous complete year unchanged', async () => {
    seed();
    const before = readStored();
    mockProvider();
    env.GAME_DB = { prepare: sql => {
      if (sql.startsWith('UPDATE calendar_holiday_cache SET holidays_json')) return { bind: () => ({ run: async () => { throw new Error('storage failed'); } }) };
      return local.db.prepare(sql);
    } };
    expect(await (await call()).json()).toMatchObject({ available: true, stale: true, holidays: annual, error: 'storage_unavailable' });
    expect(readStored()).toMatchObject({ holidays_json: before.holidays_json, checked_at: before.checked_at, source: before.source });
  });

  it('rate-limit failures keep the last good year readable without provider requests', async () => {
    seed();
    const mocked = mockProvider();
    expect(await (await call(undefined, { allowRefresh: async () => false })).json()).toMatchObject({ available: true, stale: true, holidays: annual, error: 'rate_limited' });
    expect(mocked).not.toHaveBeenCalled();
  });

  it.each(['', 'year=1999', 'year=2029', 'year=9999', 'year=2026&year=2025', 'year=2026&key=forbidden', 'year=2e3'])('bounds year queries: %s', async query => {
    const mocked = mockProvider();
    expect((await call(query)).status).toBe(400);
    expect(mocked).not.toHaveBeenCalled();
  });
});

describe('09:00 KST daily synchronization', () => {
  it('refreshes current/next year before 24h expires if not checked on this KST day, once per day', async () => {
    seed(Date.parse('2026-11-28T15:00:00+09:00'));
    const mocked = mockProvider();
    expect(await syncDailyCalendarHolidays(env, NOW.getTime())).toEqual([
      { year: 2026, ok: true, error: null }, { year: 2027, ok: true, error: null },
    ]);
    expect(mocked).toHaveBeenCalledTimes(2);
    await syncDailyCalendarHolidays(env, NOW.getTime());
    expect(mocked).toHaveBeenCalledTimes(2);
  });

  it('skips a successful check since KST midnight and isolates the next-year failure', async () => {
    seed(Date.parse('2026-11-29T00:00:00+09:00'));
    const mocked = vi.fn(async () => new Response('unpublished', { status: 404 }));
    vi.stubGlobal('fetch', mocked);
    expect(await syncDailyCalendarHolidays(env, NOW.getTime())).toEqual([
      { year: 2026, ok: true, error: null }, { year: 2027, ok: false, error: 'upstream_unavailable' },
    ]);
    expect(mocked).toHaveBeenCalledTimes(1);
    expect(JSON.parse(readStored().holidays_json)).toEqual(annual);
  });

  it('wires a separate daily cron, preserves all existing expressions, and does not run unrelated jobs', async () => {
    const mocked = mockProvider();
    const pending = [];
    await worker.scheduled({ cron: HOLIDAY_DAILY_CRON, scheduledTime: NOW.getTime() }, env, { waitUntil: promise => pending.push(promise) });
    await Promise.all(pending);
    expect(mocked).toHaveBeenCalledTimes(2);
    const config = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
    expect(config).toContain('crons = ["0 * * * *", "*/5 * * * *", "17 * * * *", "0 0 * * *"]');
    expect(local.sqlite.prepare('SELECT COUNT(*) AS n FROM security_rate_limits').get().n).toBe(0);
  });
});

describe('production holiday route boundaries', () => {
  const route = (path = '/calendar/holidays?year=2026', origin = 'http://localhost:5185', method = 'GET') => worker.fetch(new Request(`https://worker.fixture.invalid${path}`, { method, headers: { Origin: origin } }), env, { waitUntil() {} });

  it('retains both app/native Origins without opening private routes or requiring teacher JWT', async () => {
    seed(NOW.getTime());
    const mocked = mockProvider();
    for (const origin of ['http://localhost:5185', 'https://tiantian-chinese.pages.dev', 'capacitor://localhost']) {
      const response = await route(undefined, origin);
      expect(response.status).toBe(200);
      expect(response.headers.get('Access-Control-Allow-Origin')).toBe(origin);
    }
    expect((await route(undefined, 'https://untrusted.invalid')).status).toBe(403);
    expect((await route('/v1/pages/11111111-1111-4111-8111-111111111111')).status).toBe(401);
    expect(mocked).not.toHaveBeenCalled();
  });

  it('does not accept write methods', async () => {
    expect((await route(undefined, undefined, 'POST')).status).toBe(405);
  });

  it('shares the same cache through the exact website alias without member credentials', async () => {
    seed(NOW.getTime());
    const mocked = mockProvider();
    const path = '/api/site/calendar/holidays?year=2026';
    const response = await route(path, 'https://tiantianchinese.com');
    expect(response.status).toBe(200);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://tiantianchinese.com');
    expect(response.headers.get('Set-Cookie')).toBeNull();
    expect(await response.json()).toEqual(await (await route()).json());
    const serverResponse = await worker.fetch(new Request(`https://worker.fixture.invalid${path}`), env, { waitUntil() {} });
    expect(serverResponse.status).toBe(200);
    expect(mocked).not.toHaveBeenCalled();
  });

  it('refreshes from the website alias without API keys and reuses the result in teacher app', async () => {
    const mocked = mockProvider();
    const response = await route('/api/site/calendar/holidays?year=2026', 'https://tiantianchinese.com');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ year: 2026, holidays: annual, available: true, source: 'holidays-kr' });
    expect((await route()).status).toBe(200);
    expect(mocked).toHaveBeenCalledTimes(1);
  });

  it('keeps website Origin, path, query, and method boundaries exact', async () => {
    const mocked = mockProvider();
    const path = '/api/site/calendar/holidays?year=2026';
    for (const origin of ['https://untrusted.invalid', 'https://www.tiantianchinese.com', 'http://localhost:5185']) expect((await route(path, origin)).status).toBe(403);
    expect((await route('/calendar/holidays?year=2026', 'https://tiantianchinese.com')).status).toBe(403);
    expect((await route(path, 'https://tiantianchinese.com', 'POST')).status).toBe(405);
    expect((await route(path + '&extra=1', 'https://tiantianchinese.com')).status).toBe(400);
    const unrelated = await route('/api/site/calendar/holidays/extra?year=2026', 'https://tiantianchinese.com');
    expect(unrelated.status).not.toBe(200);
    expect(await unrelated.json()).not.toHaveProperty('source', 'holidays-kr');
    expect(mocked).not.toHaveBeenCalled();
  });

  it('uses the configured development site Origin without changing production allowlists', async () => {
    seed(NOW.getTime());
    env.SITE_ORIGIN = 'http://localhost:5187';
    env.SITE_ENVIRONMENT = 'development';
    const path = '/api/site/calendar/holidays?year=2026';
    expect((await route(path, 'http://localhost:5187')).status).toBe(200);
    expect((await route(path, 'https://tiantianchinese.com')).status).toBe(403);
  });
});
