import { CHANNELS } from '../../pwa/src/analytics/catalog.js';
import { AnalyticsResponseLimit, BusinessEvent, QUERY_LIMIT, queryRows } from './businessAnalytics.js';
import { queryToneEngagement } from './toneEngagement.js';

const DAY = 86400000;
const SESSION_WINDOW = 1800000;
const TONE_EVENTS = ['game_enter', 'run_start', 'run_end'];
const EVENT_KEYS = { game_enter: 'visits', run_start: 'starts', run_end: 'results' };
const emptyCounts = () => ({ visits: 0, starts: 0, results: 0 });

function reportFrame({ days, now }) {
  const start = now - days * 2 * DAY;
  const boundary = now - days * DAY;
  const iso = at => new Date(at).toISOString();
  return {
    generatedAt: iso(now), estimated: false,
    current: { from: iso(boundary), to: iso(now), ...emptyCounts(), sessions: null },
    previous: { from: iso(start), to: iso(boundary), ...emptyCounts(), sessions: null },
    series: Array.from({ length: days }, (_, i) => ({
      from: iso(boundary + i * DAY), to: iso(boundary + (i + 1) * DAY), ...emptyCounts(),
      previous: { from: iso(start + i * DAY), to: iso(start + (i + 1) * DAY), ...emptyCounts() },
    })),
    channels: Object.entries(CHANNELS).map(([id, name]) => ({ id, name, visits: 0, previousVisits: 0 })),
  };
}

function addCounts(report, { bucket, event, source, count }, days) {
  const current = bucket >= days;
  const period = current ? report.current : report.previous;
  const day = current ? report.series[bucket - days] : report.series[bucket].previous;
  const key = EVENT_KEYS[event];
  period[key] += count;
  day[key] += count;
  if (event === 'game_enter') report.channels.find(channel => channel.id === source)[current ? 'visits' : 'previousVisits'] += count;
}

function orderedSessions(events) {
  const sessions = new Map();
  for (const event of events) {
    if (!sessions.has(event.sid)) sessions.set(event.sid, []);
    sessions.get(event.sid).push(event);
  }
  const counts = emptyCounts();
  for (const list of sessions.values()) {
    let next = 0, began;
    for (const event of list) {
      if (event.event !== TONE_EVENTS[next] || (began !== undefined && event.at - began > SESSION_WINDOW)) continue;
      began ??= event.at;
      counts[EVENT_KEYS[TONE_EVENTS[next]]]++;
      next++;
      if (next === TONE_EVENTS.length) break;
    }
  }
  return counts;
}

// 기간 경계는 [from, to). 두 기간의 같은 위치를 24시간씩 비교한다.
export function summarizeToneAnalytics(rows, { days = 7, source = 'all', now = Date.now() } = {}) {
  const report = reportFrame({ days, now });
  const start = now - days * 2 * DAY;
  const boundary = now - days * DAY;
  const unique = new Map();
  for (const row of rows) {
    const event = { service: row.service, event: row.event, sid: row.sid, source: row.source, at: Number(row.at), id: row.id };
    if (!BusinessEvent.safeParse(event).success || event.service !== 'tone' || !TONE_EVENTS.includes(event.event) || (source !== 'all' && event.source !== source) || event.at < start || event.at >= now) continue;
    unique.set(event.id, event);
  }
  const events = [...unique.values()].sort((a, b) => a.at - b.at || TONE_EVENTS.indexOf(a.event) - TONE_EVENTS.indexOf(b.event));
  for (const event of events) addCounts(report, { bucket: Math.floor((event.at - start) / DAY), event: event.event, source: event.source, count: 1 }, days);
  report.current.sessions = orderedSessions(events.filter(event => event.at >= boundary));
  report.previous.sessions = orderedSessions(events.filter(event => event.at < boundary));
  return report;
}

export function summarizeToneActivity(rows, { days = 7, now = Date.now() } = {}) {
  const report = reportFrame({ days, now });
  for (const row of rows) {
    const bucket = Number(row.bucket), count = Number(row.count), weight = Number(row.weight);
    if (!Number.isInteger(bucket) || bucket < 0 || bucket >= days * 2 || !Number.isSafeInteger(count) || count < 0 || !Number.isInteger(weight) || weight < 1 || !TONE_EVENTS.includes(row.event) || !Object.hasOwn(CHANNELS, row.source)) throw new Error('게임 통계 집계 응답을 확인할 수 없습니다.');
    report.estimated ||= weight > 1;
    addCounts(report, { bucket, event: row.event, source: row.source, count }, days);
  }
  return report;
}

async function queryToneReport(env, { days, source, now }, fetcher) {
  const start = now - days * 2 * DAY;
  const where = `blob1 = 'business_v1' AND blob2 = 'tone' AND blob3 IN ('game_enter', 'run_start', 'run_end') AND timestamp > NOW() - INTERVAL '${days * 2 + 1}' DAY AND double1 >= ${start} AND double1 < ${now}${source === 'all' ? '' : ` AND blob5 = '${source}'`}`;
  let rows;
  try {
    rows = await queryRows(env, `SELECT blob2 AS service, blob3 AS event, blob4 AS sid, blob5 AS source, blob6 AS id, double1 AS at, _sample_interval AS weight FROM tone_game_events WHERE ${where} LIMIT ${QUERY_LIMIT}`, fetcher);
  } catch (error) {
    if (!(error instanceof AnalyticsResponseLimit)) throw error;
  }
  if (rows && rows.length < QUERY_LIMIT && rows.every(row => Number(row.weight) === 1)) return summarizeToneAnalytics(rows, { days, source, now });
  const activityRows = await queryRows(env, `SELECT floor((double1 - ${start}) / ${DAY}) AS bucket, blob3 AS event, blob5 AS source, SUM(_sample_interval) AS count, MAX(_sample_interval) AS weight FROM tone_game_events WHERE ${where} GROUP BY bucket, event, source LIMIT ${QUERY_LIMIT}`, fetcher);
  if (activityRows.length >= QUERY_LIMIT) throw new Error('집계 결과가 너무 많습니다. 조회 조건을 줄여주세요.');
  return summarizeToneActivity(activityRows, { days, now });
}

export function summarizeToneModes(rows) {
  const modes = new Map();
  let estimated = false, examResults = 0, previousExamResults = 0;
  for (const row of rows) {
    const count = Number(row.count), weight = Number(row.weight), scoreSum = Number(row.scoreSum);
    if (!['current', 'previous'].includes(row.period) || !['run_start', 'run_end', 'exam_end'].includes(row.event) || typeof row.mode !== 'string' || row.mode.length > 64 || /[\u0000-\u001f\u007f]/.test(row.mode) || !Number.isSafeInteger(count) || count < 0 || !Number.isInteger(weight) || weight < 1 || !Number.isFinite(scoreSum) || scoreSum < 0) throw new Error('게임 모드 통계 응답을 확인할 수 없습니다.');
    estimated ||= weight > 1;
    if (row.event === 'exam_end') {
      if (row.period === 'current') examResults += count;
      else previousExamResults += count;
    }
    if (row.period !== 'current' || (row.event === 'run_end' && row.mode === 'exam')) continue;
    const id = row.event === 'exam_end' ? 'exam' : row.mode || 'unknown';
    if (!modes.has(id)) modes.set(id, { id, starts: 0, results: 0, scoreSum: 0 });
    const mode = modes.get(id);
    mode[row.event === 'run_start' ? 'starts' : 'results'] += count;
    if (row.event === 'run_end') mode.scoreSum += scoreSum;
  }
  return { estimated, rows: [...modes.values()].map(({ scoreSum, ...mode }) => ({ ...mode, avgScore: mode.id === 'exam' || !mode.results ? null : scoreSum / mode.results })).sort((a, b) => b.starts - a.starts || b.results - a.results || a.id.localeCompare(b.id)), examResults, previousExamResults };
}

async function queryToneModes(env, { days, now }, fetcher) {
  // 레거시 모드 통계에는 채널·세션 연결 정보가 없으므로 별도로 집계한다.
  const start = Math.floor((now - days * 2 * DAY) / 1000), boundary = Math.floor((now - days * DAY) / 1000), end = Math.floor(now / 1000);
  // AE는 CASE를 지원하지 않으므로 두 기간을 각각 집계하고 서버에서 구분한다.
  const periods = await Promise.all([{ period: 'current', from: boundary, to: end }, { period: 'previous', from: start, to: boundary }].map(async period => {
    const rows = await queryRows(env, `SELECT blob1 AS event, blob2 AS mode, SUM(_sample_interval) AS count, MAX(_sample_interval) AS weight, SUM(double1 * _sample_interval) AS scoreSum FROM tone_game_events WHERE blob1 IN ('run_start', 'run_end', 'exam_end') AND timestamp >= toDateTime(${period.from}) AND timestamp < toDateTime(${period.to}) GROUP BY event, mode LIMIT ${QUERY_LIMIT}`, fetcher);
    if (rows.length >= QUERY_LIMIT) throw new Error('게임 모드 집계 결과가 너무 많습니다.');
    return rows.map(row => ({ ...row, period: period.period }));
  }));
  return summarizeToneModes(periods.flat());
}

export async function queryToneMembers(env, { days = 7, now = Date.now() } = {}) {
  if (!env.GAME_DB) return null;
  const iso = at => new Date(at).toISOString();
  const end = iso(now), boundary = iso(now - days * DAY);
  const query = env.GAME_DB.prepare(`SELECT COUNT(*) AS total,
    COALESCE(SUM(CASE WHEN julianday(last_seen_at) >= julianday(?) AND julianday(last_seen_at) < julianday(?) THEN 1 ELSE 0 END), 0) AS activeToday,
    COALESCE(SUM(CASE WHEN julianday(last_seen_at) >= julianday(?) AND julianday(last_seen_at) < julianday(?) THEN 1 ELSE 0 END), 0) AS activeWeek,
    COALESCE(SUM(CASE WHEN julianday(last_seen_at) >= julianday(?) AND julianday(last_seen_at) < julianday(?) THEN 1 ELSE 0 END), 0) AS activeMonth,
    COALESCE(SUM(CASE WHEN julianday(created_at) >= julianday(?) AND julianday(created_at) < julianday(?) THEN 1 ELSE 0 END), 0) AS newUsers,
    COALESCE(SUM(CASE WHEN julianday(created_at) >= julianday(?) AND julianday(created_at) < julianday(?) THEN 1 ELSE 0 END), 0) AS previousNewUsers
    FROM game_users`).bind(iso(now - DAY), end, iso(now - 7 * DAY), end, iso(now - 30 * DAY), end, boundary, end, iso(now - days * 2 * DAY), boundary);
  let timer;
  const timeout = new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error('게임 회원 집계 시간이 초과됐습니다.')), 5000); });
  try {
    const row = await Promise.race([query.first(), timeout]);
    const keys = ['total', 'activeToday', 'activeWeek', 'activeMonth', 'newUsers', 'previousNewUsers'];
    if (!row || keys.some(key => !Number.isSafeInteger(Number(row[key])) || Number(row[key]) < 0)) throw new Error('게임 회원 집계 응답을 확인할 수 없습니다.');
    return Object.fromEntries(keys.map(key => [key, Number(row[key])]));
  } finally { clearTimeout(timer); }
}

export async function queryToneAnalytics(env, { days = 7, source = 'all', now = Date.now() } = {}, fetcher = fetch) {
  if (!env.CF_ANALYTICS_TOKEN) throw new Error('통계 조회 연결이 필요합니다.');
  if (![7, 14, 30].includes(days) || !['all', ...Object.keys(CHANNELS)].includes(source)) throw new Error('잘못된 조회 조건입니다.');
  const [report, modes, members, engagement] = await Promise.all([
    queryToneReport(env, { days, source, now }, fetcher),
    source === 'all' ? queryToneModes(env, { days, now }, fetcher).catch(() => null) : Promise.resolve(null),
    source === 'all' ? queryToneMembers(env, { days, now }).catch(() => null) : Promise.resolve(null),
    source === 'all' ? queryToneEngagement(env, { days, now }).catch(() => null) : Promise.resolve(null),
  ]);
  return { ...report, modes, members, engagement };
}
