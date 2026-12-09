import { describe, expect, it, vi } from 'vitest';
import { localD1 } from '../tests/helpers/localD1.js';
import { queryToneAnalytics, queryToneMembers, summarizeToneActivity, summarizeToneAnalytics, summarizeToneModes } from './toneAnalytics.js';

const DAY = 86400000;
const now = Date.parse('2026-12-09T03:00:00.000Z');
const env = { CF_ANALYTICS_TOKEN: 'test-only' };
const row = (event, at = now - 1000, sid = crypto.randomUUID(), source = 'instagram', service = 'tone') => ({ event, service, at, sid, source, id: crypto.randomUUID(), weight: 1 });
const group = (event, bucket = 13, count = 1, weight = 1, source = 'instagram') => ({ event, bucket, count, weight, source });
const mode = (event, id, count, scoreSum = 0, period = 'current', weight = 1) => ({ event, mode: id, count, scoreSum, period, weight });
function mockFetch({ raw = [], aggregate = [], modes = [], rawResponse, failModes = false, failMain = false } = {}) {
  return vi.fn(async (_url, options) => {
    if (options.body.includes("blob1 IN ('run_start'")) return failModes ? new Response('', { status: 502 }) : Response.json({ data: modes });
    if (failMain) return new Response('', { status: 502 });
    if (options.body.includes('SUM(_sample_interval) AS count')) return Response.json({ data: aggregate });
    return rawResponse || Response.json({ data: raw });
  });
}

describe('tone game report', () => {
  it('counts repeat play events while deduplicating event IDs and ordered sessions', () => {
    const sid = crypto.randomUUID(), enter = row('game_enter', now - 5000, sid);
    const data = summarizeToneAnalytics([enter, enter, row('game_enter', now - 4500, sid), row('run_start', now - 4000, sid), row('run_start', now - 3000, sid), row('run_end', now - 2000, sid)], { now });
    expect(data.current).toMatchObject({ visits: 2, starts: 2, results: 1, sessions: { visits: 1, starts: 1, results: 1 } });
    expect(data.previous.sessions).toEqual({ visits: 0, starts: 0, results: 0 });
    expect(data.estimated).toBe(false);
    expect(JSON.stringify(data)).not.toContain(sid);
  });
  it('keeps source, service and supported event scopes separate', () => {
    const data = summarizeToneAnalytics([row('game_enter'), row('game_enter', now - 1000, crypto.randomUUID(), 'naver'), row('visit', now - 1000, crypto.randomUUID(), 'instagram', 'site'), row('game_enter', now - 1000, crypto.randomUUID(), 'instagram', 'finder'), row('business_click')], { now, source: 'instagram' });
    expect(data.current.visits).toBe(1);
    expect(data.channels.find(c => c.id === 'instagram').visits).toBe(1);
    expect(data.channels.find(c => c.id === 'naver').visits).toBe(0);
  });
  it('requires enter, start and result in order within thirty minutes', () => {
    const late = crypto.randomUUID(), orphan = crypto.randomUUID(), valid = crypto.randomUUID();
    const data = summarizeToneAnalytics([row('game_enter', now - 32 * 60000, late), row('run_start', now - 1000, late), row('run_end', now - 500, late), row('run_start', now - 1000, orphan), row('run_end', now - 500, orphan), row('run_end', now - 2000, valid), row('game_enter', now - 1000, valid), row('run_start', now - 1000, valid), row('run_end', now - 1000, valid)], { now });
    expect(data.current).toMatchObject({ visits: 2, starts: 3, results: 4, sessions: { visits: 2, starts: 1, results: 1 } });
  });
  it('does not link a previous-period entry to a current-period start', () => {
    const sid = crypto.randomUUID(), boundary = now - 7 * DAY;
    const data = summarizeToneAnalytics([row('game_enter', boundary - 1000, sid), row('run_start', boundary + 1000, sid), row('run_end', boundary + 2000, sid)], { now });
    expect(data.previous.sessions).toEqual({ visits: 1, starts: 0, results: 0 });
    expect(data.current).toMatchObject({ visits: 0, starts: 1, results: 1, sessions: { visits: 0, starts: 0, results: 0 } });
  });
  it('uses half-open periods and matching current/previous 24-hour buckets', () => {
    const start = now - 14 * DAY, boundary = now - 7 * DAY;
    const data = summarizeToneAnalytics([row('game_enter', start - 1), row('game_enter', start), row('game_enter', boundary - 1), row('game_enter', boundary), row('game_enter', now - 1), row('game_enter', now)], { now });
    expect(data.current.visits).toBe(2);
    expect(data.previous.visits).toBe(2);
    expect(data.series[0]).toMatchObject({ from: new Date(boundary).toISOString(), to: new Date(boundary + DAY).toISOString(), visits: 1, previous: { from: new Date(start).toISOString(), to: new Date(start + DAY).toISOString(), visits: 1 } });
    expect(data.series.at(-1).visits).toBe(1);
    expect(data.series.at(-1).previous.visits).toBe(1);
  });
  it('uses aggregate weights for event totals without inventing sessions', () => {
    const data = summarizeToneActivity([group('game_enter', 0, 3), group('game_enter', 7, 6, 2), group('run_start', 13, 9), group('run_end', 13, 4)], { now });
    expect(data.current).toMatchObject({ visits: 6, starts: 9, results: 4, sessions: null });
    expect(data.previous).toMatchObject({ visits: 3, sessions: null });
    expect(data.series[0]).toMatchObject({ visits: 6, previous: { visits: 3 } });
    expect(data.channels.find(c => c.id === 'instagram')).toMatchObject({ visits: 6, previousVisits: 3 });
    expect(data.estimated).toBe(true);
  });
  it('rejects malformed aggregates rather than displaying them as valid totals', () => {
    for (const change of [{ count: -1 }, { count: 'NaN' }, { weight: 0 }, { bucket: 14 }, { event: 'purchase' }, { source: 'invalid' }]) expect(() => summarizeToneActivity([{ ...group('game_enter'), ...change }], { now })).toThrow('응답');
  });
  it.each([7, 14, 30])('queries only tone events in the selected %i-day/source scope', async days => {
    const fetcher = mockFetch({ raw: [row('game_enter')] });
    const data = await queryToneAnalytics(env, { days, source: 'instagram', now }, fetcher);
    const sql = fetcher.mock.calls[0][1].body;
    expect(sql).toContain("blob2 = 'tone'");
    expect(sql).toContain("blob3 IN ('game_enter', 'run_start', 'run_end')");
    expect(sql).toContain("blob5 = 'instagram'");
    expect(sql).toContain(`double1 >= ${now - days * 2 * DAY}`);
    expect(sql).toContain(`double1 < ${now}`);
    expect(data.current.visits).toBe(1);
    expect(data.series).toHaveLength(days);
    expect(data.modes).toBeNull();
    expect(data.members).toBeNull();
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it('falls back on sampling and row limits without exposing partial sessions', async () => {
    for (const raw of [[{ ...row('game_enter'), weight: 2 }], Array(10001).fill(row('game_enter'))]) {
      const data = await queryToneAnalytics(env, { now }, mockFetch({ raw, aggregate: [group('game_enter', 13, 20, 2)] }));
      expect(data.current.visits).toBe(20);
      expect(data.current.sessions).toBeNull();
      expect(data.previous.sessions).toBeNull();
      expect(data.estimated).toBe(true);
    }
  });
  it('cancels oversized raw bodies and uses the bounded grouped query', async () => {
    const cancel = vi.fn();
    const rawResponse = new Response(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(4 * 1024 * 1024 + 1)); }, cancel }));
    const data = await queryToneAnalytics(env, { now, source: 'instagram' }, mockFetch({ rawResponse, aggregate: [group('game_enter', 13, 12000)] }));
    expect(cancel).toHaveBeenCalledOnce();
    expect(data.current.visits).toBe(12000);
    expect(data.current.sessions).toBeNull();
    expect(data.estimated).toBe(false);
  });
  it('keeps the main report when optional mode or member reads fail', async () => {
    const data = await queryToneAnalytics({ ...env, GAME_DB: { prepare() { throw new Error('D1 unavailable'); } } }, { now }, mockFetch({ raw: [row('game_enter')], failModes: true }));
    expect(data.current.visits).toBe(1);
    expect(data.modes).toBeNull();
    expect(data.members).toBeNull();
  });
  it('still rejects a failed main report and unsafe query conditions', async () => {
    await expect(queryToneAnalytics(env, { now }, mockFetch({ failMain: true }))).rejects.toThrow('불러오지');
    await expect(queryToneAnalytics({}, { now })).rejects.toThrow('연결');
    const fetcher = vi.fn();
    await expect(queryToneAnalytics(env, { days: 1, now }, fetcher)).rejects.toThrow('조회 조건');
    await expect(queryToneAnalytics(env, { source: "instagram' OR 1=1", now }, fetcher)).rejects.toThrow('조회 조건');
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('tone modes and members', () => {
  it('separates promotion exams and computes weighted average run scores', () => {
    const data = summarizeToneModes([mode('run_start', 'easy', 8), mode('run_end', 'easy', 4, 240, 'current', 2), mode('run_start', 'exam', 3), mode('exam_end', 'easy', 2, 16), mode('exam_end', 'normal', 1, 8, 'previous'), mode('run_end', 'exam', 100, 1000), mode('run_start', 'review', 1)]);
    expect(data.rows.find(r => r.id === 'easy')).toEqual({ id: 'easy', starts: 8, results: 4, avgScore: 60 });
    expect(data.rows.find(r => r.id === 'exam')).toEqual({ id: 'exam', starts: 3, results: 2, avgScore: null });
    expect(data.rows.find(r => r.id === 'review').avgScore).toBeNull();
    expect(data).toMatchObject({ estimated: true, examResults: 2, previousExamResults: 1 });
  });
  it('rejects invalid mode groups rather than inventing scores', () => {
    expect(() => summarizeToneModes([mode('run_end', 'easy', 1, -10)])).toThrow('응답');
    expect(() => summarizeToneModes([{ ...mode('run_end', 'easy', 1), count: -1 }])).toThrow('응답');
  });
  it('executes one aggregate member query without selecting identifiers or profiles', async () => {
    const local = localD1();
    try {
      const dates = [[-.5, -.5], [-8, -3], [-35, -20], [-70, -70], [-10, -10], [null, null], [1, 1]];
      for (let i = 0; i < dates.length; i++) {
        const [created, seen] = dates[i];
        await local.db.prepare('INSERT INTO game_users (id, provider, social_id, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)').bind(`test-${i}`, 'test', `social-${i}`, created === null ? 'invalid' : new Date(now + created * DAY).toISOString(), seen === null ? 'invalid' : new Date(now + seen * DAY).toISOString()).run();
      }
      const prepare = vi.spyOn(local.db, 'prepare');
      const data = await queryToneMembers({ GAME_DB: local.db }, { days: 7, now });
      expect(data).toEqual({ total: 7, activeToday: 1, activeWeek: 2, activeMonth: 4, newUsers: 1, previousNewUsers: 2 });
      expect(prepare).toHaveBeenCalledOnce();
      expect(prepare.mock.calls[0][0]).not.toMatch(/SELECT\s+(?:\*|id|nickname|game_data)/i);
    } finally { local.close(); }
  });
  it('returns zero counts for an empty member table and does not query for channel filters', async () => {
    const local = localD1();
    try {
      expect(await queryToneMembers({ GAME_DB: local.db }, { now })).toEqual({ total: 0, activeToday: 0, activeWeek: 0, activeMonth: 0, newUsers: 0, previousNewUsers: 0 });
      const prepare = vi.spyOn(local.db, 'prepare');
      const data = await queryToneAnalytics({ ...env, GAME_DB: local.db }, { source: 'instagram', now }, mockFetch());
      expect(data.members).toBeNull();
      expect(prepare).not.toHaveBeenCalled();
    } finally { local.close(); }
  });
});
