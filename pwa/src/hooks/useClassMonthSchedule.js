import { fetchClassesForMonths, parseClass } from '../api/classes.js';
import { captureAuthScope, isAuthScopeCurrent, SENSITIVE_CACHE_TTL } from '../api/authState.js';
import { toDatetimeLocal } from '../utils/dateUtils.js';
import { useCachedResource, writeCacheValue } from './useCachedResource.js';

// Only in-flight work is shared; successful data lives in the existing bounded SWR cache.
const pendingWindows = new Map();

async function fetchScheduleWindow(month) {
  const [year, selectedMonth] = month.split('-').map(Number);
  const firstMonth = Math.floor((selectedMonth - 1) / 3) * 3 + 1;
  const auth = captureAuthScope('teacher');
  const windowKey = `${auth.revision}:${year}-${firstMonth}`;
  let request = pendingWindows.get(windowKey);
  if (!request || request.auth.credential !== auth.credential) {
    request = { auth };
    request.promise = (async () => {
      // queryAll must finish every page before even an empty month is published.
      const classes = (await fetchClassesForMonths(year, firstMonth, 3)).map(parseClass);
      const months = Object.fromEntries(Array.from({ length: 3 }, (_, offset) =>
        [`${String(year).padStart(4, '0')}-${String(firstMonth + offset).padStart(2, '0')}`, []]));
      for (const cls of classes) {
        if (!cls.datetime || !Number.isFinite(new Date(cls.datetime).getTime())) continue;
        const key = toDatetimeLocal(cls.datetime).slice(0, 7);
        months[key]?.push(cls);
      }
      if (isAuthScopeCurrent(auth)) {
        for (const [key, values] of Object.entries(months)) writeCacheValue(`classes:cal:${key}`, values, auth);
      }
      return months;
    })().finally(() => {
      if (pendingWindows.get(windowKey) === request) pendingWindows.delete(windowKey);
    });
    pendingWindows.set(windowKey, request);
  }
  return (await request.promise)[month];
}

/** Existing class calendar and date fields share the same parsed monthly cache. */
export default function useClassMonthSchedule(month, enabled) {
  const validMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(month || '') && !month.startsWith('0000');
  const key = enabled && validMonth ? `classes:cal:${month}` : null;
  return useCachedResource(key, () => fetchScheduleWindow(month), { revalidateIfStaleMs: SENSITIVE_CACHE_TTL });
}
