import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { fetchKoreanHolidays, normalizeKoreanHolidayResponse, KOREAN_HOLIDAY_PROVIDER } from '../api/holidays.js';
import { getKoreanCalendarDay, getKoreanHoliday, hasKoreanHolidayData, KOREAN_HOLIDAY_METADATA } from '../utils/koreanHolidays.js';
import { todayKST } from '../utils/dateUtils.js';

const PREFIX = 'tm:kr-holidays:v1:';
const DAY = 86_400_000, FAILURE_RETRY = 300_000, PENDING_LEASE = 30_000;
const records = new Map(), requests = new Map(), listeners = new Map();
const validYear = year => /^\d{4}$/.test(String(year)) && Number(year) > 0;
const syncableYear = year => Number(year) >= 2000 && Number(year) <= Number(todayKST().slice(0, 4)) + 2;

function readStored(year) {
  try {
    const stored = JSON.parse(localStorage.getItem(PREFIX + year) || 'null');
    if (!stored || stored.year !== Number(year)) return {};
    const lastSuccess = stored.lastSuccess ? normalizeKoreanHolidayResponse(stored.lastSuccess, year, { allowLegacyCache: true }) : null;
    const migrated = stored.provider === KOREAN_HOLIDAY_PROVIDER || lastSuccess?.source === KOREAN_HOLIDAY_PROVIDER;
    const nextCheckAt = migrated && Number.isFinite(stored.nextCheckAt) && stored.nextCheckAt <= Date.now() + DAY
      ? stored.nextCheckAt : 0;
    return { lastSuccess, nextCheckAt, failed: stored.failed === true };
  } catch { return {}; }
}

function persist(year, record) {
  try { localStorage.setItem(PREFIX + year, JSON.stringify({ year: Number(year), provider: KOREAN_HOLIDAY_PROVIDER, lastSuccess: record.lastSuccess,
    nextCheckAt: record.nextCheckAt, failed: record.failed })); } catch { /* Memory still works if storage is unavailable. */ }
}

function snapshotData(year) {
  if (!hasKoreanHolidayData(year)) return { year: Number(year), holidays: {}, checkedAt: null, source: 'snapshot', available: false, stale: true };
  const holidays = {};
  for (let offset = 0; offset < 366; offset += 1) {
    const date = new Date(Date.UTC(Number(year), 0, 1 + offset)).toISOString().slice(0, 10);
    if (date.slice(0, 4) !== String(year)) break;
    const name = getKoreanHoliday(date);
    if (name) holidays[date] = name;
  }
  return { year: Number(year), holidays, checkedAt: KOREAN_HOLIDAY_METADATA.checkedAt, source: 'snapshot', available: true, stale: true };
}

function updateSnapshot(year, record) {
  const data = record.lastSuccess || record.fallback;
  record.snapshot = { ...data, stale: data.source !== KOREAN_HOLIDAY_PROVIDER || data.stale || record.failed || Date.now() - Date.parse(data.checkedAt) >= DAY,
    loading: record.loading, nextCheckAt: record.nextCheckAt };
  listeners.get(year)?.forEach(listener => listener());
}

function getRecord(year) {
  if (!records.has(year)) {
    const stored = readStored(year);
    const record = { lastSuccess: stored.lastSuccess || null, fallback: snapshotData(year),
      nextCheckAt: stored.nextCheckAt || 0, failed: stored.failed || false, loading: false };
    records.set(year, record);
    updateSnapshot(year, record);
  }
  return records.get(year);
}

async function ensureYear(year) {
  const record = getRecord(year);
  if (!syncableYear(year) || record.nextCheckAt > Date.now()) return;
  if (requests.has(year)) return requests.get(year);
  record.loading = true;
  record.nextCheckAt = Date.now() + PENDING_LEASE;
  persist(year, record);
  updateSnapshot(year, record);
  const pending = (async () => {
    try {
      const data = await fetchKoreanHolidays(year);
      if (shouldReplace(record.lastSuccess, data)) record.lastSuccess = data;
      const freshUntil = Date.parse(data.checkedAt) + DAY;
      const fresh = data.source === KOREAN_HOLIDAY_PROVIDER && !data.stale && freshUntil > Date.now();
      record.failed = !fresh;
      record.nextCheckAt = fresh ? Math.min(Date.now() + DAY, freshUntil) : Date.now() + FAILURE_RETRY;
    } catch {
      record.failed = true;
      record.nextCheckAt = Date.now() + FAILURE_RETRY;
    } finally {
      record.loading = false;
      requests.delete(year);
      persist(year, record);
      updateSnapshot(year, record);
    }
  })();
  requests.set(year, pending);
  return pending;
}

function shouldReplace(previous, next) {
  if (!previous) return true;
  if (previous.source !== next.source) return next.source === KOREAN_HOLIDAY_PROVIDER;
  return Date.parse(next.checkedAt) >= Date.parse(previous.checkedAt);
}

function subscribe(year, listener) {
  if (!listeners.has(year)) listeners.set(year, new Set());
  listeners.get(year).add(listener);
  const storageChanged = event => {
    if (event.key !== PREFIX + year || requests.has(year)) return;
    const record = getRecord(year), stored = readStored(year);
    if (record.lastSuccess?.source === KOREAN_HOLIDAY_PROVIDER && stored.lastSuccess?.source === 'kasi') {
      // An older app tab must not replace or shorten the new provider's fresh cache.
      persist(year, record);
      return;
    }
    if (stored.lastSuccess && shouldReplace(record.lastSuccess, stored.lastSuccess)) record.lastSuccess = stored.lastSuccess;
    record.nextCheckAt = stored.nextCheckAt || 0;
    record.failed = stored.failed || false;
    updateSnapshot(year, record);
  };
  window.addEventListener('storage', storageChanged);
  return () => {
    listeners.get(year)?.delete(listener);
    if (listeners.get(year)?.size === 0) listeners.delete(year);
    window.removeEventListener('storage', storageChanged);
  };
}

/** Public yearly cache is shared by teacher/student calendars and never contains account data. */
export default function useKoreanHolidays(year, { enabled = true } = {}) {
  const key = validYear(year) ? String(year) : '0000';
  const data = useSyncExternalStore(listener => subscribe(key, listener),
    () => getRecord(key).snapshot, () => getRecord(key).snapshot);

  useEffect(() => {
    if (!enabled || !validYear(key) || !syncableYear(key)) return;
    const check = () => { if (document.visibilityState !== 'hidden') void ensureYear(key); };
    check();
    const timer = setTimeout(check, Math.max(1000, data.nextCheckAt - Date.now()));
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [key, enabled, data.nextCheckAt]);

  return useMemo(() => ({ ...data,
    checkedDate: data.checkedAt ? new Date(Date.parse(data.checkedAt) + 9 * 60 * 60 * 1000).toISOString().slice(0, 10).replaceAll('-', '.') : null,
    getHoliday: date => {
      const base = getKoreanCalendarDay(date);
      if (base.weekday === null) return '';
      return getRecord(date.slice(0, 4)).snapshot.holidays[date] || '';
    },
    getCalendarDay: date => {
      const base = getKoreanCalendarDay(date);
      if (base.weekday === null) return base;
      const current = getRecord(date.slice(0, 4)).snapshot;
      return { ...base, holidayName: current.holidays[date] || '', holidayDataAvailable: current.available };
    },
  }), [data]);
}
