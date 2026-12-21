import { queryRows } from './businessAnalytics.js';
import { embedMembers, IDENT_LABEL, KEY_LABEL, SRC_LABEL } from './gameDashboard.js';

const DAY = 86_400_000;
const PAGE_SIZE = 25;
const ACCESS_GROUP_LIMIT = 32;
const MEMBER_MODE_IDS = JSON.stringify(Object.keys(KEY_LABEL));

const GAME_JSON = "CASE WHEN json_valid(game_data) THEN game_data ELSE '{}' END";
const MODE_JSON = "CASE WHEN mode.type = 'object' THEN mode.value ELSE '{}' END";
const TONE_JSON = "CASE WHEN tone.type = 'array' THEN tone.value ELSE '[]' END";
const MODE_FILTER = "mode.type = 'object' AND mode.key IN (SELECT value FROM json_each(?1))";
const TONE_FILTER = "tone.type = 'array' AND CAST(tone.key AS TEXT) IN ('0', '1', '2', '3', '4')";

// Stored snapshots can contain old numeric strings and damaged values. Keep the
// same non-negative counts as the dashboard without letting SQLite coerce text prefixes.
function gameNumber(json, path) {
  const type = `json_type(${json}, '${path}')`;
  const value = `json_extract(${json}, '${path}')`;
  return `MIN(${Number.MAX_SAFE_INTEGER}, MAX(0, CASE
    WHEN ${type} IN ('integer', 'real') THEN ${value}
    WHEN ${type} = 'text' AND json_valid(${value}) THEN CASE
      WHEN json_type(${value}) IN ('integer', 'real') THEN CAST(${value} AS REAL) ELSE 0 END
    ELSE 0 END))`;
}

const MODE_BEST = gameNumber(MODE_JSON, '$.bestScore');
const MODE_PLAYS = gameNumber(MODE_JSON, '$.playCount');
const TONE_ATTEMPTS = gameNumber(TONE_JSON, '$[1]');
const TONE_CORRECT = `MIN(${gameNumber(TONE_JSON, '$[0]')}, ${TONE_ATTEMPTS})`;

const STATS_SQL = `SELECT 'mode' AS kind, mode.key AS id, MAX(${MODE_BEST}) AS value, TOTAL(${MODE_PLAYS}) AS count
  FROM game_users, json_each(${GAME_JSON}, '$.best') AS mode
  WHERE ${MODE_FILTER}
  GROUP BY mode.key
  UNION ALL
  SELECT 'tone', CAST(tone.key AS TEXT), TOTAL(${TONE_CORRECT}), TOTAL(${TONE_ATTEMPTS})
  FROM game_users, json_each(${GAME_JSON}, '$.tone') AS tone
  WHERE ${TONE_FILTER}
  GROUP BY CAST(tone.key AS TEXT)`;

// Both dashboards project only profile metrics. Never fetch raw game_data or word maps.
const MEMBER_FIELDS = `json_object(
    'best', json((SELECT json_group_object(mode.key, json_object('bestScore', ${MODE_BEST}, 'playCount', ${MODE_PLAYS}))
      FROM json_each(data, '$.best') AS mode WHERE ${MODE_FILTER})),
    'tone', json((SELECT json_group_object(CAST(tone.key AS TEXT), json_array(${TONE_CORRECT}, ${TONE_ATTEMPTS}))
      FROM json_each(data, '$.tone') AS tone WHERE ${TONE_FILTER})),
    'streak', json_object('longest', ${gameNumber('data', '$.streak.longest')}),
    'xp', ${gameNumber('data', '$.xp')}
  ) AS game_data`;

// Only the selected page's display fields leave D1. Unrelated learning data
// and identifiers never enter the response. Dates shown in Insights use KST.
const MEMBERS_SQL = `WITH selected_members AS (
  SELECT id, substr(nickname, 1, 120) AS nickname, substr(provider, 1, 24) AS provider,
    date(julianday(created_at), '+9 hours') AS created_at,
    julianday(last_seen_at) AS seen_at,
    ${GAME_JSON} AS data
  FROM game_users
  WHERE julianday(last_seen_at) >= julianday(?2) AND julianday(last_seen_at) < julianday(?3)
  ORDER BY seen_at DESC, id
  LIMIT ?4 OFFSET ?5
)
SELECT nickname, provider, created_at, date(seen_at, '+9 hours') AS last_seen_at,
  ${MEMBER_FIELDS}
FROM selected_members
ORDER BY seen_at DESC, id`;

// The standalone dashboard uses UTC dates. Only active/new members can be
// opened in its 30-day window. All-time totals are computed separately in D1.
const LIVE_MEMBERS_SQL = `WITH recent AS (
  SELECT rowid AS cursor, substr(nickname, 1, 120) AS nickname, substr(provider, 1, 24) AS provider,
    date(created_at) AS created_at, date(last_seen_at) AS last_seen_at, ${GAME_JSON} AS data
  FROM game_users
  WHERE rowid > ?3 AND (date(last_seen_at) >= ?2 OR date(created_at) >= ?2)
  ORDER BY rowid LIMIT ?4
)
SELECT cursor, nickname, provider, created_at, last_seen_at, ${MEMBER_FIELDS}
FROM recent ORDER BY cursor`;

const PROFILE_TOTALS_SQL = `WITH profiles AS (
  SELECT provider, ${GAME_JSON} AS data FROM game_users
)
SELECT provider, COUNT(*) AS count, TOTAL(${gameNumber('data', '$.xp')}) AS xp,
  MAX(${gameNumber('data', '$.streak.longest')}) AS longest
FROM profiles GROUP BY provider`;

export async function queryDashboardMembers(db, earliestDay) {
  const [stats, profiles] = await Promise.all([
    queryStats(db), readD1(() => db.prepare(PROFILE_TOTALS_SQL).all()),
  ]);
  const members = [];
  const batchSize = 250;
  let cursor = 0;
  for (;;) {
    const rows = await readD1(() => db.prepare(LIVE_MEMBERS_SQL)
      .bind(MEMBER_MODE_IDS, earliestDay, cursor, batchSize).all());
    members.push(...embedMembers(rows));
    if (rows.length < batchSize) break;
    const next = rows.at(-1).cursor;
    if (!Number.isSafeInteger(next) || next <= cursor) throw new Error('회원 목록을 계속 읽지 못했습니다.');
    cursor = next;
  }
  return { members, totals: { ...stats, profiles } };
}

async function readD1(task) {
  let timer;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('게임 상세 기록 조회 시간이 초과됐습니다.')), 5000);
    });
    const result = await Promise.race([task(), timeout]);
    if (!result?.success || !Array.isArray(result.results)) throw new Error('게임 상세 기록을 확인할 수 없습니다.');
    return result.results;
  } finally {
    clearTimeout(timer);
  }
}

function groupEvents(rows, labels) {
  if (rows.length >= ACCESS_GROUP_LIMIT) throw new Error('게임 접속 분류가 너무 많습니다.');
  const groups = new Map();
  for (const row of rows) {
    const count = Number(row.count);
    if (!Number.isSafeInteger(count) || count < 0) throw new Error('게임 접속 수치를 확인할 수 없습니다.');
    const id = Object.hasOwn(labels, row.id) ? row.id : 'unknown';
    groups.set(id, (groups.get(id) || 0) + count);
  }
  return [...groups].map(([id, count]) => ({ id, count })).sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
}

async function queryAccess(env, from, to, fetcher) {
  const range = `timestamp >= toDateTime(${Math.floor(from / 1000)}) AND timestamp < toDateTime(${Math.floor(to / 1000)})`;
  const [envRows, identityRows] = await Promise.all([
    queryRows(env, `SELECT blob3 AS id, SUM(_sample_interval) AS count FROM tone_game_events WHERE blob1 = 'enter' AND ${range} GROUP BY id LIMIT ${ACCESS_GROUP_LIMIT}`, fetcher),
    queryRows(env, `SELECT blob4 AS id, SUM(_sample_interval) AS count FROM tone_game_events WHERE blob1 = 'run_start' AND ${range} GROUP BY id LIMIT ${ACCESS_GROUP_LIMIT}`, fetcher),
  ]);
  return { environments: groupEvents(envRows, SRC_LABEL), identities: groupEvents(identityRows, IDENT_LABEL) };
}

async function queryStats(db) {
  const rows = await readD1(() => db.prepare(STATS_SQL).bind(MEMBER_MODE_IDS).all());
  const modes = [], tones = [];
  for (const row of rows) {
    const value = Math.min(Number.MAX_SAFE_INTEGER, Number(row.value));
    const count = Math.min(Number.MAX_SAFE_INTEGER, Number(row.count));
    if (row.kind === 'mode') modes.push({ id: row.id, best: value, plays: count });
    else tones.push({ tone: Number(row.id), correct: value, attempts: count });
  }
  modes.sort((a, b) => b.best - a.best || a.id.localeCompare(b.id));
  tones.sort((a, b) => (a.tone || 5) - (b.tone || 5));
  return { modes, tones };
}

async function queryMembers(db, from, to, page) {
  const rows = await readD1(() => db.prepare(MEMBERS_SQL)
    .bind(MEMBER_MODE_IDS, new Date(from).toISOString(), new Date(to).toISOString(), PAGE_SIZE + 1, (page - 1) * PAGE_SIZE)
    .all());
  return { rows: embedMembers(rows.slice(0, PAGE_SIZE)), hasMore: rows.length > PAGE_SIZE };
}

export async function queryToneAnalyticsDetails(env, { days = 7, page = 1, now = Date.now() } = {}, fetcher = fetch) {
  if (![7, 14, 30].includes(days) || !Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger((page - 1) * PAGE_SIZE) || !Number.isSafeInteger(now)) {
    throw new Error('잘못된 조회 조건입니다.');
  }
  const from = now - days * DAY;
  const [access, stats, members] = await Promise.all([
    env.CF_ANALYTICS_TOKEN ? queryAccess(env, from, now, fetcher).catch(() => null) : null,
    env.GAME_DB ? queryStats(env.GAME_DB).catch(() => null) : null,
    env.GAME_DB ? queryMembers(env.GAME_DB, from, now, page).catch(() => null) : null,
  ]);
  return { access, stats, members };
}
