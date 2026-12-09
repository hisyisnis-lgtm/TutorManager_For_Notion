import { z } from 'zod';

const DAY = 86400000;
const KST = 9 * 3600000;
const SESSION_MAX_SECONDS = 86400;
const RETENTION_DAYS = 90;
const countKeys = ['activeDaily', 'activeWeekly', 'activeMonthly', 'uniquePlayers', 'newPlayers', 'sessions', 'foregroundSeconds', 'playSeconds'];
export const ToneEngagementSession = z.object({
  playerId: z.string().uuid(), sessionId: z.string().uuid(), startedAt: z.number().int().positive(),
  foregroundSeconds: z.number().int().min(0).max(SESSION_MAX_SECONDS),
  playSeconds: z.number().int().min(0).max(SESSION_MAX_SECONDS),
}).strict().refine(body => body.playSeconds <= body.foregroundSeconds);

export class ToneEngagementValidationError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export function isToneEngagementOrigin(origin) {
  return ['https://tiantianchinese.com', 'https://www.tiantianchinese.com', 'https://tiantianchinese.pages.dev', 'https://tone-attic.pages.dev', 'https://tiantian-chinese.pages.dev', 'https://hisyisnis-lgtm.github.io', 'https://localhost', 'capacitor://localhost'].includes(origin)
    || /^https:\/\/[a-z0-9-]+\.tiantian-chinese\.pages\.dev$/.test(origin);
}

export async function recordToneEngagement(env, body, now = Date.now()) {
  const parsed = ToneEngagementSession.safeParse(body);
  if (!parsed.success || parsed.data.startedAt > now || parsed.data.startedAt < now - DAY || parsed.data.foregroundSeconds > Math.ceil((now - parsed.data.startedAt) / 1000)) throw new ToneEngagementValidationError('잘못된 게임 통계입니다.');
  if (!env.GAME_DB) throw new Error('게임 통계 저장소가 없습니다.');
  const e = parsed.data;
  const results = await env.GAME_DB.batch([
    env.GAME_DB.prepare(`INSERT INTO tone_engagement_players (id, first_seen_at, last_seen_at)
      SELECT ?, ?, ? WHERE NOT EXISTS (
        SELECT 1 FROM tone_engagement_sessions WHERE session_id = ? AND (player_id <> ? OR started_at <> ?)
      ) ON CONFLICT(id) DO UPDATE SET last_seen_at = MAX(tone_engagement_players.last_seen_at, excluded.last_seen_at)`)
      .bind(e.playerId, now, now, e.sessionId, e.playerId, e.startedAt),
    env.GAME_DB.prepare(`INSERT INTO tone_engagement_sessions (session_id, player_id, started_at, last_seen_at, foreground_seconds, play_seconds)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET
        last_seen_at = MAX(tone_engagement_sessions.last_seen_at, excluded.last_seen_at),
        foreground_seconds = MAX(tone_engagement_sessions.foreground_seconds, excluded.foreground_seconds),
        play_seconds = MAX(tone_engagement_sessions.play_seconds, excluded.play_seconds)
      WHERE tone_engagement_sessions.player_id = excluded.player_id AND tone_engagement_sessions.started_at = excluded.started_at`)
      .bind(e.sessionId, e.playerId, e.startedAt, now, e.foregroundSeconds, e.playSeconds),
  ]);
  if (results?.[1]?.meta?.changes === 0) throw new ToneEngagementValidationError('이미 등록된 세션과 일치하지 않습니다.', 409);
  if (!results?.[1]?.success) throw new Error('게임 통계 저장에 실패했습니다.');
}

export async function pruneToneEngagement(env, now = Date.now()) {
  if (!env.GAME_DB) return;
  // 계속 활동하는 player의 첫 관측일은 보존한다. 90일 이상 활동이 없고 세션도 정리된 ID는 삭제한다.
  for (let i = 0; i < 5; i++) {
    const result = await env.GAME_DB.prepare(`DELETE FROM tone_engagement_sessions WHERE session_id IN (
      SELECT session_id FROM tone_engagement_sessions WHERE last_seen_at < ? ORDER BY last_seen_at LIMIT 1000
    )`).bind(now - RETENTION_DAYS * DAY).run();
    if (!result.success) throw new Error('게임 통계 보존 기간 정리에 실패했습니다.');
    if (Number(result.meta?.changes || 0) < 1000) break;
  }
  for (let i = 0; i < 5; i++) {
    const result = await env.GAME_DB.prepare(`DELETE FROM tone_engagement_players WHERE id IN (
      SELECT p.id FROM tone_engagement_players p WHERE p.last_seen_at < ?
        AND NOT EXISTS (SELECT 1 FROM tone_engagement_sessions s WHERE s.player_id = p.id)
      ORDER BY p.last_seen_at LIMIT 1000
    )`).bind(now - RETENTION_DAYS * DAY).run();
    if (!result.success) throw new Error('게임 통계 보존 기간 정리에 실패했습니다.');
    if (Number(result.meta?.changes || 0) < 1000) break;
  }
}

// 활동은 세션 시작 시각 기준. today는 KST 달력일, week/month는 최근 7/30x24시간이다.
export async function queryToneEngagement(env, { days = 7, now = Date.now() } = {}) {
  if (!env.GAME_DB) throw new Error('게임 통계 저장소가 없습니다.');
  if (![7, 14, 30].includes(days)) throw new Error('잘못된 게임 통계 기간입니다.');
  const from = now - days * DAY, today = Math.floor((now + KST) / DAY), todayFrom = today * DAY - KST;
  const statements = [
    env.GAME_DB.prepare(`WITH active AS (
      SELECT player_id, COUNT(*) AS session_count, SUM(foreground_seconds) AS foreground_seconds, SUM(play_seconds) AS play_seconds
      FROM tone_engagement_sessions WHERE started_at >= ? AND started_at < ? GROUP BY player_id
    ) SELECT (SELECT MIN(first_seen_at) FROM tone_engagement_players) AS firstTrackedAt,
      COUNT(*) AS uniquePlayers, COALESCE(SUM(session_count), 0) AS sessions,
      COALESCE(SUM(a.foreground_seconds), 0) AS foregroundSeconds, COALESCE(SUM(a.play_seconds), 0) AS playSeconds,
      COALESCE(SUM(CASE WHEN p.first_seen_at >= ? AND p.first_seen_at < ? THEN 1 ELSE 0 END), 0) AS newPlayers
      FROM active a JOIN tone_engagement_players p ON p.id = a.player_id`).bind(from, now, from, now),
    env.GAME_DB.prepare(`SELECT COUNT(DISTINCT CASE WHEN started_at >= ? THEN player_id END) AS activeDaily,
      COUNT(DISTINCT CASE WHEN started_at >= ? THEN player_id END) AS activeWeekly,
      COUNT(DISTINCT player_id) AS activeMonthly FROM tone_engagement_sessions WHERE started_at >= ? AND started_at < ?`)
      .bind(todayFrom, now - 7 * DAY, now - 30 * DAY, now),
    env.GAME_DB.prepare(`WITH RECURSIVE calendar(day) AS (SELECT ? UNION ALL SELECT day + 1 FROM calendar WHERE day < ?)
      SELECT day,
        (SELECT COUNT(DISTINCT player_id) FROM tone_engagement_sessions WHERE started_at >= day * ${DAY} - ${KST} AND started_at < MIN((day + 1) * ${DAY} - ${KST}, ?)) AS active,
        (SELECT COUNT(*) FROM tone_engagement_players WHERE first_seen_at >= day * ${DAY} - ${KST} AND first_seen_at < MIN((day + 1) * ${DAY} - ${KST}, ?)) AS newPlayers
      FROM calendar ORDER BY day`).bind(today - days + 1, today, now, now),
    env.GAME_DB.prepare(`WITH retention_days(day) AS (VALUES (1), (7), (30))
      SELECT r.day, COUNT(c.id) AS eligible, COALESCE(SUM(CASE WHEN EXISTS (
      SELECT 1 FROM tone_engagement_sessions s WHERE s.player_id = c.id
        AND s.started_at >= (CAST((c.first_seen_at + ${KST}) / ${DAY} AS INTEGER) + r.day) * ${DAY} - ${KST}
        AND s.started_at < (CAST((c.first_seen_at + ${KST}) / ${DAY} AS INTEGER) + r.day + 1) * ${DAY} - ${KST}
    ) THEN 1 ELSE 0 END), 0) AS returned
      FROM retention_days r LEFT JOIN tone_engagement_players c
        ON c.first_seen_at >= ? - (r.day + ${days}) * ${DAY} AND c.first_seen_at < ? - r.day * ${DAY}
      GROUP BY r.day ORDER BY r.day`).bind(todayFrom, todayFrom),
  ];
  let timer;
  const timeout = new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error('게임 활동 통계 조회 시간이 초과됐습니다.')), 5000); });
  try {
    const results = await Promise.race([env.GAME_DB.batch(statements), timeout]);
    if (results.length !== 4 || results.some(result => !result.success)) throw new Error('게임 활동 통계 조회에 실패했습니다.');
    const total = results[0].results?.[0], active = results[1].results?.[0];
    const values = { ...total, ...active };
    if (countKeys.some(key => !Number.isSafeInteger(Number(values[key])) || Number(values[key]) < 0) || Number(values.newPlayers) > Number(values.uniquePlayers)) throw new Error('게임 활동 통계 응답을 확인할 수 없습니다.');
    const counts = Object.fromEntries(countKeys.map(key => [key, Number(values[key])]));
    const firstTrackedAt = total.firstTrackedAt === null ? null : new Date(Number(total.firstTrackedAt)).toISOString();
    if (results[2].results.length !== days || results[3].results.length !== 3) throw new Error('게임 활동 통계 응답을 확인할 수 없습니다.');
    const retention = results[3].results.map(row => {
      const day = Number(row.day), eligible = Number(row.eligible), returned = Number(row.returned);
      if (![1, 7, 30].includes(day) || !Number.isSafeInteger(eligible) || !Number.isSafeInteger(returned) || eligible < 0 || returned < 0 || returned > eligible) throw new Error('게임 재방문 통계 응답을 확인할 수 없습니다.');
      return { day, eligible, returned, rate: eligible ? returned / eligible : null };
    });
    const daily = results[2].results.map(row => {
      if (!Number.isInteger(Number(row.day)) || !Number.isSafeInteger(Number(row.active)) || !Number.isSafeInteger(Number(row.newPlayers)) || Number(row.active) < 0 || Number(row.newPlayers) < 0) throw new Error('게임 일별 통계 응답을 확인할 수 없습니다.');
      return { date: new Date(Number(row.day) * DAY).toISOString().slice(0, 10), active: Number(row.active), newPlayers: Number(row.newPlayers) };
    });
    return {
      status: firstTrackedAt === null ? 'not_ready' : 'ready', firstTrackedAt,
      activeDaily: counts.activeDaily, activeWeekly: counts.activeWeekly, activeMonthly: counts.activeMonthly,
      uniquePlayers: counts.uniquePlayers, newPlayers: counts.newPlayers, returningPlayers: counts.uniquePlayers - counts.newPlayers,
      sessions: counts.sessions, sessionsPerPlayer: counts.uniquePlayers ? counts.sessions / counts.uniquePlayers : null,
      avgSessionSeconds: counts.sessions ? counts.foregroundSeconds / counts.sessions : null,
      avgPlaySeconds: counts.uniquePlayers ? counts.playSeconds / counts.uniquePlayers : null,
      playSeconds: counts.playSeconds, retention, daily,
    };
  } finally { clearTimeout(timer); }
}
