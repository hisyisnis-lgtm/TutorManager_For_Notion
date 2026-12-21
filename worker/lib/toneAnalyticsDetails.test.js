import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { localD1 } from '../tests/helpers/localD1.js';
import { queryDashboardMembers, queryToneAnalyticsDetails } from './toneAnalyticsDetails.js';

const now = Date.parse('2026-12-09T03:00:00.000Z');
const env = { CF_ANALYTICS_TOKEN: 'test-only' };
let local;

beforeEach(() => { local = localD1(); });
afterEach(() => local.close());

function insertMember(id, { seen, created = '2026-10-10T18:20:00.000Z', data, nickname = '게임별명' } = {}) {
  local.sqlite.prepare('INSERT INTO game_users (id, provider, social_id, nickname, game_data, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, 'google', `private-social-${id}`, nickname, typeof data === 'string' ? data : JSON.stringify(data ?? {}), created, seen ?? null);
}

describe('tone game detail report', () => {
  it('reads only the legacy access groups with sampled event counts in the selected period', async () => {
    const fetcher = vi.fn(async (_, options) => Response.json({ data: options.body.includes("blob1 = 'enter'")
      ? [{ id: 'ios', count: 6 }, { id: '', count: '2' }, { id: 'unexpected-private-value', count: 1 }]
      : [{ id: 'member', count: 4 }, { id: 'guest', count: 5 }] }));
    const result = await queryToneAnalyticsDetails(env, { days: 14, now }, fetcher);
    expect(result).toEqual({ access: {
      environments: [{ id: 'ios', count: 6 }, { id: 'unknown', count: 3 }],
      identities: [{ id: 'guest', count: 5 }, { id: 'member', count: 4 }],
    }, stats: null, members: null });
    const [enter, start] = fetcher.mock.calls.map(([, options]) => options.body);
    expect(enter).toMatch(/blob3 AS id.*SUM\(_sample_interval\).*blob1 = 'enter'/);
    expect(start).toMatch(/blob4 AS id.*SUM\(_sample_interval\).*blob1 = 'run_start'/);
    for (const sql of [enter, start]) {
      expect(sql).toContain(`timestamp >= toDateTime(${(now - 14 * 86_400_000) / 1000})`);
      expect(sql).toContain(`timestamp < toDateTime(${now / 1000})`);
    }
  });

  it('aggregates cumulative counts and projects only valid display fields for active members', async () => {
    insertMember('private-active-id', { seen: '2026-12-08T20:00:00.000Z', data: {
      best: { 'tone-easy': { bestScore: 700, playCount: '8' }, 'tone-cooking': { bestScore: -1, playCount: '12broken' }, 'private-mode': { bestScore: 9999 } },
      tone: { 1: [6, 8, 0.7], 2: [11, 10], 3: false },
      xp: 40, streak: { longest: 2 }, words: { privateWord: [3, 1, 0, 0] },
    } });
    insertMember('private-boundary-id', { seen: '2026-12-02 03:00:00', nickname: '시작 경계', data: '{broken' });
    insertMember('private-inactive-id', { seen: '2026-12-02 02:59:59', data: { best: { 'tone-easy': { bestScore: 750, playCount: 3 } }, tone: { 1: [4, 10] } } });
    insertMember('private-upper-id', { seen: '2026-12-09T03:00:00.000Z', data: { best: null, tone: null } });
    insertMember('private-invalid-date', { seen: 'invalid', data: { best: false } });

    const result = await queryToneAnalyticsDetails({ GAME_DB: local.db }, { now });
    expect(result.access).toBeNull();
    expect(result.stats).toEqual({
      modes: [{ id: 'tone-easy', best: 750, plays: 11 }, { id: 'tone-cooking', best: 0, plays: 0 }],
      tones: [{ tone: 1, correct: 10, attempts: 18 }, { tone: 2, correct: 10, attempts: 10 }],
    });
    expect(result.members).toEqual({ hasMore: false, rows: [{
      nickname: '게임별명', provider: 'google', created: '2026-10-11', seen: '2026-12-09',
      best: { 'tone-easy': 700, 'tone-cooking': 0 }, plays: { 'tone-easy': 8, 'tone-cooking': 0 },
      tone: { 1: [6, 8], 2: [10, 10] }, streak: 2, xp: 40,
    }, {
      nickname: '시작 경계', provider: 'google', created: '2026-10-11', seen: '2026-12-02',
      best: {}, plays: {}, tone: {}, streak: 0, xp: 0,
    }] });
    expect(JSON.stringify(result)).not.toMatch(/private-|privateWord|game_data|social_id/);
  });

  it('paginates a rolling window without duplicate or missing equal-timestamp rows', async () => {
    for (let i = 26; i >= 0; i--) {
      const key = String(i).padStart(2, '0');
      insertMember(`private-${key}`, { seen: '2026-12-09T01:00:00.000Z', nickname: `회원 ${key}` });
    }
    const db = { GAME_DB: local.db };
    const first = await queryToneAnalyticsDetails(db, { now, page: 1 });
    const second = await queryToneAnalyticsDetails(db, { now, page: 2 });
    expect(first.members.rows).toHaveLength(25);
    expect(first.members.rows[0].nickname).toBe('회원 00');
    expect(first.members.rows.at(-1).nickname).toBe('회원 24');
    expect(first.members.hasMore).toBe(true);
    expect(second.members.rows.map(row => row.nickname)).toEqual(['회원 25', '회원 26']);
    expect(second.members.hasMore).toBe(false);
  });

  it('projects only recent dashboard rows across pages while keeping all-time totals', async () => {
    for (let n = 0; n < 251; n++) insertMember('synthetic-' + n, {
      seen: '2026-12-09T01:00:00.000Z', nickname: '회원' + n,
      data: { words: { excludedWord: [5, 5, 0, 0] }, best: { 'tone-easy': { bestScore: 500, playCount: 1 } } },
    });
    insertMember('old', { seen: '2026-10-09T01:00:00.000Z', nickname: 'hidden-name',
      data: { best: { 'tone-easy': { bestScore: 900, playCount: 5 } }, xp: 5000, streak: { longest: 17 } } });
    const result = await queryDashboardMembers(local.db, '2026-11-10');
    expect(result.members).toHaveLength(251);
    expect(new Set(result.members.map(m => m.nickname)).size).toBe(251);
    expect(result.members.at(-1)).toMatchObject({ nickname: '회원250', best: { 'tone-easy': 500 } });
    expect(result.totals.profiles).toEqual([{ provider: 'google', count: 252, xp: 5000, longest: 17 }]);
    expect(result.totals.modes).toEqual([{ id: 'tone-easy', best: 900, plays: 256 }]);
    expect(JSON.stringify(result)).not.toMatch(/hidden-name|private-social-|excludedWord|synthetic-|game_data|cursor/);
    await expect(queryDashboardMembers({ prepare() { throw new Error('read failed'); } }, '2026-11-10')).rejects.toThrow();
  });

  it('distinguishes empty data from an unavailable source', async () => {
    const noEvents = vi.fn(async () => Response.json({ data: [] }));
    expect(await queryToneAnalyticsDetails({ ...env, GAME_DB: local.db }, { now }, noEvents)).toEqual({
      access: { environments: [], identities: [] }, stats: { modes: [], tones: [] }, members: { rows: [], hasMore: false },
    });
    const failedEvents = vi.fn(async () => new Response(null, { status: 503 }));
    const brokenDb = { prepare() { throw new Error('private database detail'); } };
    expect(await queryToneAnalyticsDetails({ ...env, GAME_DB: brokenDb }, { now }, failedEvents)).toEqual({ access: null, stats: null, members: null });
  });
});
