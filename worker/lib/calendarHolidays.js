const SOURCE = 'holidays-kr';
export const HOLIDAY_DAILY_CRON = '0 0 * * *'; // 09:00 KST; Cloudflare cron is UTC.
const DAY = 86_400_000;
const RETRY_DELAY = 15 * 60_000;
const LEASE = 30_000;
const TIMEOUT = 12_000;
const MAX_BYTES = 128 * 1024;

function validDate(value) {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value)
    && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

function validHolidays(value, year) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && value[`${year}-01-01`] && value[`${year}-12-25`]
    && Object.entries(value).every(([date, name]) => validDate(date) && date.startsWith(`${year}-`)
      && typeof name === 'string' && name.trim() && name.length <= 500);
}

async function boundedJson(response) {
  if (!response.ok || Number(response.headers.get('Content-Length')) > MAX_BYTES) {
    await response.body?.cancel().catch(() => {});
    throw new Error('Invalid holiday response');
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Missing holiday response');
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) {
        await reader.cancel().catch(() => {});
        throw new Error('Holiday response too large');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder().decode(bytes));
}

// The maintainer publishes one date -> names[] map per year. No API key,
// account, lunar-calendar inference, or browser-to-provider request is needed.
export async function fetchHolidayYear(year) {
  if (!Number.isInteger(year) || year < 2000 || year > 9999) throw new Error('Invalid holiday year');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT);
  try {
    const response = await fetch(`https://holidays.hyunbin.page/${year}.json`, {
      signal: controller.signal, redirect: 'manual', headers: { Accept: 'application/json' },
    });
    const payload = await boundedJson(response);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Invalid holiday map');
    const entries = Object.entries(payload);
    if (!entries.length || entries.length > 366) throw new Error('Invalid holiday count');
    const holidays = {};
    for (const [date, names] of entries) {
      if (!validDate(date) || !date.startsWith(`${year}-`) || !Array.isArray(names) || names.length < 1 || names.length > 10
        || names.some(name => typeof name !== 'string' || !name.trim() || name.length > 100 || /[\u0000-\u001F\u007F]/.test(name))) {
        throw new Error('Invalid holiday item');
      }
      holidays[date] = [...new Set(names.map(name => name.trim()))].join(' · ');
    }
    // Reject unpublished/partial years instead of erasing a last good year.
    if (!validHolidays(holidays, year)) throw new Error('Incomplete holiday year');
    return holidays;
  } catch {
    controller.abort();
    throw new Error('Holiday provider unavailable');
  } finally { clearTimeout(timeout); }
}

function kstDate(timestamp = Date.now()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(timestamp));
}

async function syncHolidayYear(year, env, { allowRefresh = async () => true, freshAfter = Date.now() - DAY + 1 } = {}) {
  const now = Date.now();
  let row, cached;
  const result = (status, { error = null, stale = false, value = cached } = {}) => ({ status, body: {
    year, holidays: value?.holidays || {}, checkedAt: value ? new Date(value.checkedAt).toISOString() : null,
    source: value?.source || SOURCE, stale, available: Boolean(value), error,
  } });
  try {
    row = await env.GAME_DB.prepare('SELECT holidays_json, checked_at, source, retry_at, lease_until FROM calendar_holiday_cache WHERE year = ?1').bind(year).first();
    if (row?.holidays_json && ['kasi', SOURCE].includes(row.source) && Number.isFinite(row.checked_at) && row.checked_at > 0 && row.checked_at <= now + 60_000) {
      const holidays = JSON.parse(row.holidays_json);
      if (validHolidays(holidays, year)) cached = { holidays, checkedAt: row.checked_at, source: row.source };
    }
  } catch { return result(503, { error: 'storage_unavailable' }); }
  // Legacy KASI data is preserved honestly, but it must attempt the new source
  // even when its old timestamp would otherwise still be fresh.
  if (cached?.source === SOURCE && cached.checkedAt >= freshAfter) return result(200);
  if (row?.retry_at > now || row?.lease_until > now) return result(cached ? 200 : 503, { stale: Boolean(cached), error: row.retry_at > now ? 'upstream_unavailable' : 'refreshing' });
  if (!await allowRefresh()) return result(cached ? 200 : 429, { stale: Boolean(cached), error: 'rate_limited' });

  const leaseUntil = now + LEASE;
  try {
    const claimed = await env.GAME_DB.prepare(`
      INSERT INTO calendar_holiday_cache (year, lease_until) VALUES (?1, ?2)
      ON CONFLICT(year) DO UPDATE SET lease_until = excluded.lease_until
      WHERE calendar_holiday_cache.lease_until <= ?3 AND calendar_holiday_cache.retry_at <= ?3
        AND (calendar_holiday_cache.checked_at IS NULL OR calendar_holiday_cache.checked_at < ?4 OR ?5 = 1)
      RETURNING year
    `).bind(year, leaseUntil, now, freshAfter, cached?.source === SOURCE ? 0 : 1).first();
    if (!claimed) return result(cached ? 200 : 503, { stale: Boolean(cached), error: 'refreshing' });
  } catch { return result(cached ? 200 : 503, { stale: Boolean(cached), error: 'storage_unavailable' }); }

  let holidays;
  try { holidays = await fetchHolidayYear(year); }
  catch {
    try {
      await env.GAME_DB.prepare('UPDATE calendar_holiday_cache SET retry_at = ?1, lease_until = 0 WHERE year = ?2 AND lease_until = ?3').bind(Date.now() + RETRY_DELAY, year, leaseUntil).run();
    } catch { /* Last good JSON, timestamp, and source remain untouched. */ }
    return result(cached ? 200 : 503, { stale: Boolean(cached), error: 'upstream_unavailable' });
  }
  const checkedAt = Date.now();
  try {
    const saved = await env.GAME_DB.prepare('UPDATE calendar_holiday_cache SET holidays_json = ?1, checked_at = ?2, source = ?3, retry_at = 0, lease_until = 0 WHERE year = ?4 AND lease_until = ?5')
      .bind(JSON.stringify(holidays), checkedAt, SOURCE, year, leaseUntil).run();
    if (!saved.meta?.changes) throw new Error('Holiday lease changed');
  } catch { return result(cached ? 200 : 503, { stale: Boolean(cached), error: 'storage_unavailable' }); }
  return result(200, { value: { holidays, checkedAt, source: SOURCE } });
}

export async function handleCalendarHolidays(request, env, corsHeaders = {}, options = {}) {
  const url = new URL(request.url);
  const input = url.searchParams.get('year') || '';
  const year = /^\d{4}$/.test(input) ? Number(input) : null;
  const currentYear = Number(kstDate().slice(0, 4));
  const invalid = error => ({ status: error === 'invalid_year' ? 400 : 405, body: {
    year, holidays: {}, checkedAt: null, source: SOURCE, stale: false, available: false, error,
  } });
  const result = request.method !== 'GET' ? invalid('method_not_allowed')
    : !year || year < 2000 || year > currentYear + 2 || [...url.searchParams.keys()].some(key => key !== 'year') || url.searchParams.getAll('year').length !== 1 ? invalid('invalid_year')
      : await syncHolidayYear(year, env, options);
  return Response.json(result.body, { status: result.status, headers: { ...corsHeaders, 'Cache-Control': 'no-store' } });
}

export async function syncDailyCalendarHolidays(env, scheduledTime = Date.now()) {
  const date = kstDate(scheduledTime);
  const year = Number(date.slice(0, 4));
  const freshAfter = Date.parse(`${date}T00:00:00+09:00`);
  const results = [];
  // Daily cron checks this KST day, not a rolling 24h, so an afternoon first
  // request cannot defer the following morning's check for another day.
  for (const target of [year, year + 1]) {
    const result = await syncHolidayYear(target, env, { freshAfter });
    results.push({ year: target, ok: result.status === 200 && !result.body.stale, error: result.body.error });
  }
  return results;
}
