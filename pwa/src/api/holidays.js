import { WORKER_URL } from '../config.js';
import { fetchWithTimeout } from './fetchTimeout.js';

const invalid = () => new Error('공휴일 정보를 확인하지 못했어요.');
export const KOREAN_HOLIDAY_PROVIDER = 'holidays-kr';

/** Only complete, validated yearly responses may replace the previous calendar. */
export function normalizeKoreanHolidayResponse(data, year, { allowLegacyCache = false } = {}) {
  const legacy = data?.source === 'kasi' && (allowLegacyCache || data.stale === true);
  if (!data || data.year !== Number(year) || data.available !== true || (data.source !== KOREAN_HOLIDAY_PROVIDER && !legacy)
    || typeof data.stale !== 'boolean' || typeof data.checkedAt !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T/.test(data.checkedAt) || !Number.isFinite(Date.parse(data.checkedAt))
    || !data.holidays || typeof data.holidays !== 'object' || Array.isArray(data.holidays)) throw invalid();
  const entries = Object.entries(data.holidays);
  if (entries.length === 0 || entries.length > 366
    || !Object.hasOwn(data.holidays, `${year}-01-01`) || !Object.hasOwn(data.holidays, `${year}-12-25`)) throw invalid();
  for (const [date, name] of entries) {
    const parsed = new Date(`${date}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.slice(0, 4) !== String(year)
      || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date
      || typeof name !== 'string' || !name.trim() || name.length > 500) throw invalid();
  }
  return { year: Number(year), holidays: Object.fromEntries(entries.map(([date, name]) => [date, name.trim()])),
    checkedAt: data.checkedAt, source: data.source, stale: data.stale, available: true };
}

/** Public calendar data: no account credentials or upstream API key leave the Worker. */
export async function fetchKoreanHolidays(year) {
  if (!/^\d{4}$/.test(String(year)) || Number(year) < 1) throw invalid();
  // The student build keeps connect-src self and uses the website's exact public proxy route.
  const origin = import.meta.env.MODE === 'student' ? '/api/site' : WORKER_URL;
  const response = await fetchWithTimeout(`${origin}/calendar/holidays?${new URLSearchParams({ year: String(year) })}`, {
    method: 'GET', credentials: 'omit', cache: 'no-store', redirect: 'error',
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(invalid(), { status: response.status });
  return normalizeKoreanHolidayResponse(data, year);
}
