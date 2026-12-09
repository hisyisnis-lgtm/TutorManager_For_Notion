import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { localD1 } from '../tests/helpers/localD1.js';
import { isToneEngagementOrigin, pruneToneEngagement, queryToneEngagement, recordToneEngagement } from './toneEngagement.js';

const DAY = 86400000, KST = 9 * 3600000;
const now = Date.parse('2026-12-09T03:00:00.000Z');
const todayFrom = Math.floor((now + KST) / DAY) * DAY - KST;
let local, env;
beforeEach(() => {
  local = localD1();
  local.sqlite.exec(readFileSync(new URL('../migrations/0044_tone_engagement.sql', import.meta.url), 'utf8'));
  env = { GAME_DB: local.db };
});
afterEach(() => local.close());
const payload = () => ({ playerId: crypto.randomUUID(), sessionId: crypto.randomUUID(), startedAt: now - 200000, foregroundSeconds: 100, playSeconds: 70 });
async function seedPlayer(first, sessions, last = Math.max(first, ...sessions)) {
  const id = crypto.randomUUID();
  await local.db.prepare('INSERT INTO tone_engagement_players (id, first_seen_at, last_seen_at) VALUES (?, ?, ?)').bind(id, first, last).run();
  for (const at of sessions) await local.db.prepare('INSERT INTO tone_engagement_sessions (session_id, player_id, started_at, last_seen_at, foreground_seconds, play_seconds) VALUES (?, ?, ?, ?, ?, ?)').bind(crypto.randomUUID(), id, at, at + 1000, 100, 60).run();
  return id;
}

describe('anonymous game engagement writes', () => {
  it('stores cumulative maxima idempotently while preserving the first observation', async () => {
    const body = payload();
    await recordToneEngagement(env, body, now);
    await recordToneEngagement(env, { ...body, foregroundSeconds: 50, playSeconds: 40 }, now + 1000);
    await recordToneEngagement(env, { ...body, foregroundSeconds: 120, playSeconds: 80 }, now + 2000);
    const session = await local.db.prepare('SELECT * FROM tone_engagement_sessions').first();
    expect(session).toMatchObject({ session_id: body.sessionId, player_id: body.playerId, started_at: body.startedAt, last_seen_at: now + 2000, foreground_seconds: 120, play_seconds: 80 });
    expect(await local.db.prepare('SELECT * FROM tone_engagement_players').first()).toMatchObject({ id: body.playerId, first_seen_at: now, last_seen_at: now + 2000 });
    expect((await local.db.prepare('SELECT COUNT(*) AS n FROM tone_engagement_sessions').first()).n).toBe(1);
  });
  it('does not let another player or changed start time claim an existing session', async () => {
    const body = payload(), other = crypto.randomUUID();
    await recordToneEngagement(env, body, now);
    await expect(recordToneEngagement(env, { ...body, playerId: other }, now + 1000)).rejects.toMatchObject({ status: 409 });
    await expect(recordToneEngagement(env, { ...body, startedAt: body.startedAt + 1000 }, now + 1000)).rejects.toMatchObject({ status: 409 });
    expect((await local.db.prepare('SELECT COUNT(*) AS n FROM tone_engagement_players').first()).n).toBe(1);
    expect((await local.db.prepare('SELECT player_id FROM tone_engagement_sessions').first()).player_id).toBe(body.playerId);
  });
  it('rejects PII fields, invalid clocks, forged elapsed time and invalid durations', async () => {
    const body = payload();
    for (const invalid of [{ ...body, email: 'test@example.test' }, { ...body, playerId: 'invalid' }, { ...body, startedAt: now + 1 }, { ...body, startedAt: now - DAY - 1 }, { ...body, foregroundSeconds: 201 }, { ...body, foregroundSeconds: -1 }, { ...body, playSeconds: 101 }, { ...body, foregroundSeconds: 1.1 }]) await expect(recordToneEngagement(env, invalid, now)).rejects.toMatchObject({ status: 400 });
    expect((await local.db.prepare('SELECT COUNT(*) AS n FROM tone_engagement_players').first()).n).toBe(0);
  });
  it('limits collection origins to known game hosts', () => {
    expect(isToneEngagementOrigin('https://tiantianchinese.com')).toBe(true);
    expect(isToneEngagementOrigin('https://abc.tiantian-chinese.pages.dev')).toBe(true);
    for (const origin of ['', 'https://evil.test', 'https://hanul-insights.pages.dev', 'https://tiantianchinese.com.evil.test', 'http://localhost:5173']) expect(isToneEngagementOrigin(origin)).toBe(false);
  });
});

describe('game engagement summaries', () => {
  it('distinguishes an empty tracking setup from a measured zero and leaves ratios undefined', async () => {
    const data = await queryToneEngagement(env, { days: 7, now });
    expect(data).toMatchObject({ status: 'not_ready', firstTrackedAt: null, activeDaily: 0, activeWeekly: 0, activeMonthly: 0, uniquePlayers: 0, newPlayers: 0, returningPlayers: 0, sessions: 0, sessionsPerPlayer: null, avgSessionSeconds: null, avgPlaySeconds: null, playSeconds: 0 });
    expect(data.retention).toEqual([1, 7, 30].map(day => ({ day, eligible: 0, returned: 0, rate: null })));
    expect(data.daily).toHaveLength(7);
    expect(data.daily.at(-1)).toEqual({ date: '2026-12-09', active: 0, newPlayers: 0 });
  });
  it('counts anonymous active players, sessions and playtime using matching populations', async () => {
    await seedPlayer(now - 10 * DAY, [now - 6 * DAY, now - 100000]);
    await seedPlayer(now - 2 * DAY, [now - 2 * DAY, now - 50000]);
    await seedPlayer(now - 20 * DAY, [now - 20 * DAY]);
    const data = await queryToneEngagement(env, { days: 7, now });
    expect(data).toMatchObject({ status: 'ready', activeDaily: 2, activeWeekly: 2, activeMonthly: 3, uniquePlayers: 2, newPlayers: 1, returningPlayers: 1, sessions: 4, sessionsPerPlayer: 2, avgSessionSeconds: 100, avgPlaySeconds: 120, playSeconds: 240 });
    expect(data.daily.at(-1)).toEqual({ date: '2026-12-09', active: 2, newPlayers: 0 });
    expect(data.firstTrackedAt).toBe(new Date(now - 20 * DAY).toISOString());
    expect(JSON.stringify(data)).not.toMatch(/player_id|session_id|foreground_seconds/);
  });
  it('uses KST calendar boundaries for daily actives instead of UTC midnights', async () => {
    await seedPlayer(todayFrom - 1000, [todayFrom - 1000]);
    await seedPlayer(todayFrom + 1000, [todayFrom + 1000]);
    const data = await queryToneEngagement(env, { days: 7, now });
    expect(data.activeDaily).toBe(1);
    expect(data.daily.at(-2)).toMatchObject({ date: '2026-12-08', active: 1, newPlayers: 1 });
    expect(data.daily.at(-1)).toMatchObject({ date: '2026-12-09', active: 1, newPlayers: 1 });
  });
  it('compares fully observed D1/D7/D30 cohorts even in a seven-day view', async () => {
    await seedPlayer(todayFrom - 2 * DAY + 3600000, [todayFrom - 2 * DAY + 3600000, todayFrom - DAY + 5000]);
    await seedPlayer(todayFrom - 8 * DAY + 3600000, [todayFrom - 8 * DAY + 3600000, todayFrom - DAY + 6000]);
    await seedPlayer(todayFrom - 31 * DAY + 3600000, [todayFrom - 31 * DAY + 3600000, todayFrom - DAY + 7000]);
    await seedPlayer(todayFrom - DAY + 3600000, [todayFrom - DAY + 3600000, todayFrom + 8000]);
    const data = await queryToneEngagement(env, { days: 7, now });
    expect(data.retention.find(r => r.day === 1)).toMatchObject({ eligible: 2, returned: 1, rate: .5 });
    expect(data.retention.find(r => r.day === 7)).toMatchObject({ eligible: 1, returned: 1, rate: 1 });
    expect(data.retention.find(r => r.day === 30)).toMatchObject({ eligible: 1, returned: 1, rate: 1 });
  });
  it('requires return on exactly Dn and does not accept a later visit as Dn retention', async () => {
    await seedPlayer(todayFrom - 4 * DAY + 1000, [todayFrom - 4 * DAY + 1000, todayFrom - 2 * DAY + 1000]);
    const data = await queryToneEngagement(env, { days: 7, now });
    expect(data.retention.find(r => r.day === 1)).toEqual({ day: 1, eligible: 1, returned: 0, rate: 0 });
  });
  it.each([7, 14, 30])('can populate D30 from fully observed cohorts in a %i-day view', async days => {
    await seedPlayer(todayFrom - 31 * DAY + 1000, [todayFrom - 31 * DAY + 1000, todayFrom - DAY + 1000]);
    const data = await queryToneEngagement(env, { days, now });
    expect(data.retention.find(r => r.day === 30)).toEqual({ day: 30, eligible: 1, returned: 1, rate: 1 });
  });
});

describe('engagement retention cleanup', () => {
  it('prunes inactive sessions/players while preserving an active player first observation', async () => {
    const active = await seedPlayer(now - 120 * DAY, [now - 100 * DAY, now - DAY]);
    const inactive = await seedPlayer(now - 110 * DAY, [now - 100 * DAY]);
    await pruneToneEngagement(env, now);
    expect((await local.db.prepare('SELECT COUNT(*) AS n FROM tone_engagement_sessions WHERE player_id = ?').bind(active).first()).n).toBe(1);
    expect((await local.db.prepare('SELECT first_seen_at FROM tone_engagement_players WHERE id = ?').bind(active).first()).first_seen_at).toBe(now - 120 * DAY);
    expect(await local.db.prepare('SELECT id FROM tone_engagement_players WHERE id = ?').bind(inactive).first()).toBeNull();
  });
});
