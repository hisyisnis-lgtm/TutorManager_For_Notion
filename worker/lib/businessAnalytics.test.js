import { describe, it, expect, vi } from 'vitest';
import { collectBusinessEvent, summarizeBusiness, summarizeBusinessActivity, queryBusinessAnalytics } from './businessAnalytics.js';

const now = Date.now(), sid = crypto.randomUUID();
const row = (event, service = 'site', at = now - 1000, session = sid, source = 'direct') => ({ event, service, at, sid: session, source, id: crypto.randomUUID(), weight: 1 });
const activityRow = (event, service = 'site', bucket = 13, count = 1, weight = 1, source = 'direct') => ({ event, service, bucket, count, weight, source });
const env = { CF_ANALYTICS_TOKEN: 'test' };
const request = (raw, aggregate = []) => {
  const fetcher = vi.fn().mockImplementationOnce(async () => Response.json({ data: raw })).mockImplementationOnce(async () => Response.json({ data: aggregate }));
  return { fetcher, result: queryBusinessAnalytics(env, { days: 7, source: 'all', now }, fetcher) };
};
describe('business funnels', () => {
  it('counts ordered unique sessions, not raw event totals; keeps disconnected outcomes null', () => {
    const visit = row('visit');
    const data = summarizeBusiness([visit, visit, row('inquiry_click', 'site', now - 2000), row('lesson_view', 'site', now - 900), row('inquiry_click', 'site', now - 800), row('inquiry_click', 'site', now - 700), row('inquiry_click', 'site', now - 500, crypto.randomUUID())], { now });
    expect(data.sessions).toBe(2);
    expect(data.funnels[0].steps.map(s => s.count)).toEqual([1, 1, 1, null, null]);
    expect(data.funnels[0].steps[2].rate).toBe(1);
  });
  it('does not merge different sessions or accept a step before its predecessor', () => {
    const data = summarizeBusiness([row('visit'), row('lesson_view', 'site', now - 2000), row('inquiry_click', 'site', now - 500, crypto.randomUUID())], { now });
    expect(data.funnels[0].steps.map(s => s.count)).toEqual([1, 0, 0, null, null]);
  });
  it('links site and game by session, but separates two games', () => {
    const data = summarizeBusiness([row('visit', 'site', now - 6000), row('game_view', 'site', now - 5000), row('game_click', 'site', now - 4000), row('game_enter', 'tone', now - 3000), row('run_start', 'finder', now - 2000), row('run_end', 'tone')], { now });
    expect(data.funnels.find(f => f.id === 'journey').steps.map(s => s.count)).toEqual([1, 1, 1, 1, 0, 0]);
  });
  it('enforces the 30 minute window and current/previous/channel filters', () => {
    const data = summarizeBusiness([row('visit', 'site', now - 2000000), row('lesson_view', 'site'), row('visit', 'site', now - 8 * 86400000, crypto.randomUUID()), row('visit', 'site', now - 500, crypto.randomUUID(), 'youtube')], { now, days: 7, source: 'direct' });
    expect(data.sessions).toBe(1);
    expect(data.previous.sessions).toBe(1);
    expect(data.funnels[0].steps[1].count).toBe(0);
  });
  it('does not accept arbitrary fields, fake purchase events, or stale timestamps', () => {
    const env = { GAME_AE: { writeDataPoint: vi.fn() } };
    const { weight, ...valid } = row('visit');
    expect(weight).toBe(1);
    expect(collectBusinessEvent(env, valid, now)).toBe(true);
    for (const body of [{ ...valid, email: 'test@example.test' }, { ...valid, event: 'purchase' }, { ...valid, service: 'tone' }, { ...valid, at: now - 3600000 }]) expect(collectBusinessEvent(env, body, now)).toBe(false);
    expect(env.GAME_AE.writeDataPoint).toHaveBeenCalledTimes(1);
  });
  it('preserves exact reports and avoids a second query when rows are complete', async () => {
    const { fetcher, result } = request([row('visit')]);
    const data = await result;
    expect(data.sessions).toBe(1);
    expect(data.quality).toEqual({ sessionMetricsAvailable: true, reasons: [] });
    expect(data.activity).toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect((await request([]).result).sessions).toBe(0);
  });
  it('keeps setup, upstream and malformed-response failures visible', async () => {
    await expect(queryBusinessAnalytics({}, { days: 7 })).rejects.toThrow('연결');
    await expect(queryBusinessAnalytics(env, { days: 7 }, async () => new Response('', { status: 403 }))).rejects.toThrow('불러오지');
    await expect(queryBusinessAnalytics(env, { days: 7 }, async () => new Response('not json'))).rejects.toThrow('응답');
    await expect(queryBusinessAnalytics(env, { days: 7 }, async () => Response.json({ data: null }))).rejects.toThrow('응답');
  });
});

describe('business activity fallback', () => {
  it('uses weighted event counts without inventing unique sessions or ordered conversions', async () => {
    const { fetcher, result } = request([{ ...row('game_enter', 'tone'), weight: 2 }], [activityRow('game_enter', 'tone', 13, 6, 2), activityRow('run_start', 'tone', 13, 4, 2), activityRow('game_enter', 'tone', 1, 3)]);
    const data = await result;
    expect(data.quality).toEqual({ sessionMetricsAvailable: false, reasons: ['sampling'] });
    expect(data.sessions).toBeNull();
    expect(data.previous.sessions).toBeNull();
    expect(data.funnels.find(f => f.id === 'tone').steps.map(s => [s.count, s.rate, s.drop])).toEqual([[null, null, null], [null, null, null], [null, null, null]]);
    expect(data.services.find(s => s.id === 'tone').sessions).toBeNull();
    expect(data.channels[0].sessions).toBeNull();
    expect(data.daily.every(d => d.sessions === null)).toBe(true);
    expect(data.activity.visits).toBe(6);
    expect(data.activity.interest).toBe(4);
    expect(data.activity.previous.visits).toBe(3);
    expect(data.activity.services.find(s => s.id === 'tone').visits).toBe(6);
    expect(data.activity.estimated).toBe(true);
    expect(fetcher.mock.calls[1][1].body).toContain('SUM(_sample_interval) AS count');
  });
  it('does not expose truncated raw metrics when the raw row limit is reached', async () => {
    const { result } = request(Array(10001).fill(row('visit')), [activityRow('visit', 'site', 13, 12000)]);
    const data = await result;
    expect(data.quality.reasons).toEqual(['row_limit']);
    expect(data.sessions).toBeNull();
    expect(data.activity.visits).toBe(12000);
    expect(data.activity.estimated).toBe(false);
  });
  it('cancels an oversized raw response and queries compact activity instead', async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(4 * 1024 * 1024 + 1)); }, cancel });
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(stream)).mockResolvedValueOnce(Response.json({ data: [activityRow('visit')] }));
    const data = await queryBusinessAnalytics(env, { days: 7, source: 'all', now }, fetcher);
    expect(cancel).toHaveBeenCalledOnce();
    expect(data.quality.reasons).toEqual(['response_size']);
    expect(data.sessions).toBeNull();
    expect(data.activity.visits).toBe(1);
  });
  it('pushes the selected channel and exact comparison boundaries into both queries', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ data: [{ ...row('visit', 'site', now - 1000, sid, 'naver'), weight: 2 }] })).mockResolvedValueOnce(Response.json({ data: [activityRow('visit', 'site', 13, 2, 2, 'naver')] }));
    const data = await queryBusinessAnalytics(env, { days: 7, source: 'naver', now }, fetcher);
    for (const [, options] of fetcher.mock.calls) {
      expect(options.body).toContain("AND blob5 = 'naver'");
      expect(options.body).toContain(`double1 >= ${now - 14 * 86400000}`);
      expect(options.body).toContain(`double1 < ${now}`);
    }
    expect(data.activity.channels.find(c => c.id === 'naver').visits).toBe(2);
    expect(data.activity.channels.find(c => c.id === 'direct').visits).toBe(0);
  });
  it.each([14, 30])('keeps the complete current and previous %i-day comparison windows', async days => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ data: [{ ...row('game_enter', 'tone'), weight: 2 }] })).mockResolvedValueOnce(Response.json({ data: [activityRow('game_enter', 'tone', days - 1, 3), activityRow('game_enter', 'tone', days * 2 - 1, 8, 2)] }));
    const data = await queryBusinessAnalytics(env, { days, now }, fetcher);
    expect(data.activity.visits).toBe(8);
    expect(data.activity.previous.visits).toBe(3);
    expect(data.activity.daily).toHaveLength(days);
    expect(data.activity.daily.at(-1).visits).toBe(8);
    expect(fetcher.mock.calls[1][1].body).toContain(`double1 >= ${now - days * 2 * 86400000}`);
  });
  it('does not turn failed or oversized aggregate queries into empty reports', async () => {
    const sampled = [{ ...row('visit'), weight: 2 }];
    const failing = vi.fn().mockResolvedValueOnce(Response.json({ data: sampled })).mockResolvedValueOnce(new Response('', { status: 403 }));
    await expect(queryBusinessAnalytics(env, { days: 7, now }, failing)).rejects.toThrow('불러오지');
    await expect(request(sampled, Array(10001).fill(activityRow('visit'))).result).rejects.toThrow('집계 결과가 너무 많습니다');
    const huge = vi.fn().mockResolvedValueOnce(Response.json({ data: sampled })).mockResolvedValueOnce(new Response('x'.repeat(4 * 1024 * 1024 + 1)));
    await expect(queryBusinessAnalytics(env, { days: 7, now }, huge)).rejects.toThrow('집계 결과가 너무 많습니다');
  });
  it('rejects unsupported query conditions before interpolating SQL', async () => {
    const fetcher = vi.fn();
    await expect(queryBusinessAnalytics(env, { days: 7, source: "naver' OR 1=1", now }, fetcher)).rejects.toThrow('조회 조건');
    await expect(queryBusinessAnalytics(env, { days: 1, now }, fetcher)).rejects.toThrow('조회 조건');
    await expect(queryBusinessAnalytics(env, { days: 7, scope: 'invalid', now }, fetcher)).rejects.toThrow('조회 조건');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('keeps site-only requests scoped in both exact and activity queries', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ data: [{ ...row('visit'), weight: 2 }] })).mockResolvedValueOnce(Response.json({ data: [activityRow('lesson_view', 'site', 13, 3), activityRow('book_view', 'site', 13, 5), activityRow('book_view', 'site', 6, 2)] }));
    const data = await queryBusinessAnalytics(env, { days: 7, scope: 'site', now }, fetcher);
    expect(data.scope).toBe('site');
    for (const [, options] of fetcher.mock.calls) expect(options.body).toContain("AND blob2 = 'site'");
    expect(data.activity).toMatchObject({ lessonViews: 3, bookViews: 5, previous: { bookViews: 2 } });
    const exact = await queryBusinessAnalytics(env, { days: 7, scope: 'site', now }, async () => Response.json({ data: [] }));
    expect(exact.scope).toBe('site');
  });
  it('preserves service, channel and moving 24-hour boundaries in weighted totals', () => {
    const data = summarizeBusinessActivity([
      activityRow('visit', 'site', 0, 2),
      activityRow('game_enter', 'tone', 6, 3, 2, 'naver'),
      activityRow('visit', 'site', 7, 5),
      activityRow('game_enter', 'tone', 13, 7, 2, 'naver'),
      activityRow('lesson_view', 'site', 13, 4),
      activityRow('book_view', 'site', 13, 2),
      activityRow('run_start', 'tone', 13, 8),
      activityRow('inquiry_click', 'site', 13, 2),
      activityRow('run_end', 'tone', 13, 6),
      activityRow('business_click', 'tone', 13, 1),
    ], { days: 7, now });
    expect(data).toMatchObject({ visits: 12, interest: 14, inquiries: 2, completed: 6, estimated: true, previous: { visits: 5, interest: 0 } });
    expect(data.services.find(s => s.id === 'site')).toMatchObject({ visits: 5, interest: 6, inquiries: 2, completed: 0 });
    expect(data.channels.find(c => c.id === 'naver').visits).toBe(7);
    expect(data.daily[0]).toMatchObject({ date: new Date(now - 6 * 86400000).toISOString(), visits: 5 });
    expect(data.daily[6]).toMatchObject({ date: new Date(now).toISOString(), visits: 7, inquiries: 2, completed: 6 });
    expect(data.previous.services.find(s => s.id === 'tone').visits).toBe(3);
  });
  it('rejects invalid aggregate counts instead of displaying misleading values', () => {
    for (const invalid of [{ count: -1 }, { count: 'NaN' }, { weight: 0 }, { bucket: 14 }, { source: 'untrusted' }, { event: 'purchase' }]) {
      expect(() => summarizeBusinessActivity([{ ...activityRow('visit'), ...invalid }], { days: 7, now })).toThrow('집계');
    }
  });
});
