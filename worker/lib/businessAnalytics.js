import { z } from 'zod';
import { SERVICES, CHANNELS, EVENTS, FUNNELS } from '../../pwa/src/analytics/catalog.js';

export const BusinessEvent = z.object({
  service: z.enum(Object.keys(SERVICES)), event: z.enum(EVENTS), sid: z.string().uuid(),
  source: z.enum(Object.keys(CHANNELS)), at: z.number().int().positive(), id: z.string().uuid(),
}).strict();
export const SERVICE_EVENTS = {
  site: new Set(['visit', 'lesson_view', 'book_view', 'inquiry_click', 'game_view', 'game_click']),
  tone: new Set(['game_enter', 'run_start', 'run_end', 'business_click']),
  finder: new Set(['game_enter', 'run_start', 'run_end']),
};

export function collectBusinessEvent(env, body, now = Date.now()) {
  const parsed = BusinessEvent.safeParse(body);
  if (!parsed.success) return false;
  const e = parsed.data;
  if (!SERVICE_EVENTS[e.service].has(e.event) || Math.abs(e.at - now) > 300000) return false;
  env.GAME_AE.writeDataPoint({
    // 기존 게임의 blob1과 구분하고 세션별로 샘플링 인덱스를 분산한다.
    indexes: [e.sid], blobs: ['business_v1', e.service, e.event, e.sid, e.source, e.id], doubles: [e.at],
  });
  return true;
}

const DAY = 86400000;
export function summarizeBusiness(rows, { days = 7, source = 'all', now = Date.now() } = {}) {
  const unique = new Map();
  for (const row of rows) {
    const e = { service: row.service, event: row.event, sid: row.sid, source: row.source, at: Number(row.at), id: row.id };
    if (BusinessEvent.safeParse(e).success && SERVICE_EVENTS[e.service].has(e.event)) unique.set(e.id, e);
  }
  const events = [...unique.values()].filter(e => source === 'all' || e.source === source).sort((a, b) => a.at - b.at || EVENTS.indexOf(a.event) - EVENTS.indexOf(b.event));
  function period(start, end) {
    const sessions = new Map();
    for (const e of events) {
      if (e.at < start || e.at >= end) continue;
      if (!sessions.has(e.sid)) sessions.set(e.sid, []);
      sessions.get(e.sid).push(e);
    }
    const funnels = FUNNELS.map(f => {
      const counts = f.steps.map(s => s.connected ? 0 : null);
      for (const list of sessions.values()) {
        let next = 0, began = null;
        for (const e of list) {
          const s = f.steps[next];
          if (!s?.connected) break;
          if (e.event === s.event && e.service === s.service && (began === null || e.at - began <= 1800000)) {
            began ??= e.at;
            counts[next++]++;
          }
        }
      }
      return { ...f, steps: f.steps.map((s, i) => ({ ...s, count: counts[i], rate: counts[i] !== null && counts[i - 1] > 0 ? counts[i] / counts[i - 1] : null, drop: counts[i] !== null && i > 0 ? counts[i - 1] - counts[i] : null })) };
    });
    const services = Object.entries(SERVICES).map(([id, name]) => {
      const matching = [...sessions.values()].filter(list => list.some(e => e.service === id));
      return { id, name, sessions: matching.length, interested: matching.filter(list => list.some(e => e.service === id && ['lesson_view', 'book_view', 'run_start'].includes(e.event))).length };
    });
    const channels = Object.entries(CHANNELS).map(([id, name]) => ({ id, name, sessions: [...sessions.values()].filter(list => list[0].source === id).length }));
    const selected = [...sessions.values()].flat();
    const count = names => new Set(selected.filter(e => names.includes(e.event)).map(e => e.sid)).size;
    return { sessions: sessions.size, interest: count(['lesson_view', 'book_view', 'run_start']), inquiries: count(['inquiry_click']), completed: count(['run_end']), funnels, services, channels };
  }
  const start = now - days * DAY;
  const current = period(start, now);
  return { ...current, previous: period(start - days * DAY, start), days, generatedAt: new Date(now).toISOString(), daily: Array.from({ length: days }, (_, i) => {
    const end = now - (days - 1 - i) * DAY;
    const bucket = events.filter(e => e.at >= end - DAY && e.at < end);
    const count = names => new Set(bucket.filter(e => !names || names.includes(e.event)).map(e => e.sid)).size;
    return { date: new Date(end).toISOString(), sessions: count(), inquiries: count(['inquiry_click']), completed: count(['run_end']) };
  }) };
}

export const QUERY_LIMIT = 10001;
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const ACTIVITY_EVENTS = {
  visits: new Set(['visit', 'game_enter']),
  interest: new Set(['lesson_view', 'book_view', 'run_start']),
  lessonViews: new Set(['lesson_view']),
  bookViews: new Set(['book_view']),
  inquiries: new Set(['inquiry_click']),
  completed: new Set(['run_end']),
};

export class AnalyticsResponseLimit extends Error {}

export async function queryRows(env, sql, fetcher) {
  const response = await fetcher('https://api.cloudflare.com/client/v4/accounts/6bb3d7a51e3f42a7ba6367187ee8be16/analytics_engine/sql', {
    method: 'POST', headers: { Authorization: `Bearer ${env.CF_ANALYTICS_TOKEN}`, 'Content-Type': 'text/plain' },
    body: sql, signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    if (response.body) await response.body.cancel().catch(() => {});
    throw new Error('통계를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.');
  }
  if (!response.body) throw new Error('통계 응답을 확인할 수 없습니다.');
  const reader = response.body.getReader();
  let text = '', size = 0;
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new AnalyticsResponseLimit('집계 결과가 너무 많습니다. 조회 조건을 줄여주세요.');
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } finally { reader.releaseLock(); }
  let rows;
  try { rows = JSON.parse(text).data; } catch { throw new Error('통계 응답을 확인할 수 없습니다.'); }
  if (!Array.isArray(rows)) throw new Error('통계 응답을 확인할 수 없습니다.');
  return rows;
}

const emptyActivity = () => Object.fromEntries(Object.keys(ACTIVITY_EVENTS).map(key => [key, 0]));

// 샘플링 가중치는 이벤트 횟수에만 적용한다. 고유 세션이나 순서 전환율로 환산하지 않는다.
export function summarizeBusinessActivity(rows, { days = 7, now = Date.now() } = {}) {
  const buckets = Array.from({ length: days * 2 }, () => ({
    ...emptyActivity(),
    services: Object.entries(SERVICES).map(([id, name]) => ({ id, name, ...emptyActivity() })),
    channels: Object.entries(CHANNELS).map(([id, name]) => ({ id, name, visits: 0 })),
  }));
  let estimated = false;
  for (const row of rows) {
    const bucket = Number(row.bucket), count = Number(row.count), weight = Number(row.weight);
    if (!Number.isInteger(bucket) || bucket < 0 || bucket >= days * 2 || !Number.isSafeInteger(count) || count < 0 || !Number.isInteger(weight) || weight < 1 || !Object.hasOwn(SERVICES, row.service) || !Object.hasOwn(CHANNELS, row.source) || !SERVICE_EVENTS[row.service].has(row.event)) {
      throw new Error('통계 집계 응답을 확인할 수 없습니다.');
    }
    estimated ||= weight > 1;
    const data = buckets[bucket];
    const service = data.services.find(s => s.id === row.service);
    for (const [key, events] of Object.entries(ACTIVITY_EVENTS)) {
      if (events.has(row.event)) { data[key] += count; service[key] += count; }
    }
    if (ACTIVITY_EVENTS.visits.has(row.event)) data.channels.find(c => c.id === row.source).visits += count;
  }
  function period(values) {
    const result = {
      ...emptyActivity(),
      services: Object.entries(SERVICES).map(([id, name]) => ({ id, name, ...emptyActivity() })),
      channels: Object.entries(CHANNELS).map(([id, name]) => ({ id, name, visits: 0 })),
    };
    for (const value of values) {
      for (const key of Object.keys(ACTIVITY_EVENTS)) result[key] += value[key];
      for (let i = 0; i < result.services.length; i++) for (const key of Object.keys(ACTIVITY_EVENTS)) result.services[i][key] += value.services[i][key];
      for (let i = 0; i < result.channels.length; i++) result.channels[i].visits += value.channels[i].visits;
    }
    return result;
  }
  return {
    ...period(buckets.slice(days)), previous: period(buckets.slice(0, days)), estimated,
    daily: buckets.slice(days).map((bucket, i) => ({
      date: new Date(now - (days - 1 - i) * DAY).toISOString(),
      visits: bucket.visits, inquiries: bucket.inquiries, completed: bucket.completed,
    })),
  };
}

function unavailableSessionReport(options) {
  const data = summarizeBusiness([], options);
  for (const period of [data, data.previous]) {
    for (const key of ['sessions', 'interest', 'inquiries', 'completed']) period[key] = null;
    for (const funnel of period.funnels) for (const step of funnel.steps) { step.count = null; step.rate = null; step.drop = null; }
    for (const service of period.services) { service.sessions = null; service.interested = null; }
    for (const channel of period.channels) channel.sessions = null;
  }
  for (const day of data.daily) { day.sessions = null; day.inquiries = null; day.completed = null; }
  return data;
}

export async function queryBusinessAnalytics(env, { days = 7, source = 'all', scope = 'all', now = Date.now() }, fetcher = fetch) {
  if (!env.CF_ANALYTICS_TOKEN) throw new Error('통계 조회 연결이 필요합니다.');
  if (![7, 14, 30].includes(days) || !['all', ...Object.keys(CHANNELS)].includes(source) || !['all', 'site'].includes(scope)) throw new Error('잘못된 조회 조건입니다.');
  const start = now - days * 2 * DAY;
  const where = `blob1 = 'business_v1' AND timestamp > NOW() - INTERVAL '${days * 2 + 1}' DAY AND double1 >= ${start} AND double1 < ${now}${source === 'all' ? '' : ` AND blob5 = '${source}'`}${scope === 'site' ? " AND blob2 = 'site'" : ''}`;
  const reasons = [];
  let rows;
  try {
    rows = await queryRows(env, `SELECT blob2 AS service, blob3 AS event, blob4 AS sid, blob5 AS source, blob6 AS id, double1 AS at, _sample_interval AS weight FROM tone_game_events WHERE ${where} LIMIT ${QUERY_LIMIT}`, fetcher);
  } catch (error) {
    if (!(error instanceof AnalyticsResponseLimit)) throw error;
    reasons.push('response_size');
  }
  if (rows) {
    if (rows.length >= QUERY_LIMIT) reasons.push('row_limit');
    if (rows.some(row => Number(row.weight) !== 1)) reasons.push('sampling');
  }
  if (!reasons.length) return { ...summarizeBusiness(rows, { days, source, now }), scope, quality: { sessionMetricsAvailable: true, reasons: [] } };

  // GROUP BY는 개별 세션 대신 제한된 서비스·이벤트·채널·24시간 구간만 반환한다.
  const activityRows = await queryRows(env, `SELECT floor((double1 - ${start}) / ${DAY}) AS bucket, blob2 AS service, blob3 AS event, blob5 AS source, SUM(_sample_interval) AS count, MAX(_sample_interval) AS weight FROM tone_game_events WHERE ${where} GROUP BY bucket, service, event, source LIMIT ${QUERY_LIMIT}`, fetcher);
  if (activityRows.length >= QUERY_LIMIT) throw new Error('집계 결과가 너무 많습니다. 조회 조건을 줄여주세요.');
  return {
    ...unavailableSessionReport({ days, source, now }),
    scope,
    quality: { sessionMetricsAvailable: false, reasons },
    activity: summarizeBusinessActivity(activityRows, { days, now }),
  };
}
