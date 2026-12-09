import { isTimePayment } from '../../api/payments.js';
import { isFixedPriceTitle } from '../../utils/classTypeKind.js';
import { KST } from '../../utils/dateUtils.js';

export const FORECAST_DAY_MS = 86400000;
export const FORECAST_LESSON_HISTORY_DAYS = 28;
export const FORECAST_PAYMENT_HISTORY_DAYS = 180;
const RECENT_DAYS = 14;
const HOURS_EPSILON = 0.0001;

function kstTimestamp(value) {
  if (typeof value !== 'string') return NaN;
  return Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00+09:00` : value);
}

function median(values) {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function byStudent(rows) {
  const result = new Map();
  for (const row of rows) {
    for (const id of new Set(row.studentIds)) {
      if (!result.has(id)) result.set(id, []);
      result.get(id).push(row);
    }
  }
  return result;
}

function packageFrom(history) {
  const recent = history.filter((payment) => payment.classTypeId === history[0].classTypeId).slice(0, 3);
  // Use a previously purchased size. With two different sizes the smaller one avoids
  // projecting a one-off bulk top-up into both months.
  const sortedSizes = recent.map((payment) => payment.sessionCount).sort((a, b) => a - b);
  const hours = sortedSizes[Math.floor((sortedSizes.length - 1) / 2)];
  const latest = recent[0];
  return { hours, amount: Math.round(hours * (latest.actualAmount / latest.sessionCount)) };
}

function scheduledRenewals(classes, remaining, packageHours, today, end) {
  const past = classes.filter((lesson) => lesson.at < today);
  const scheduled = classes.filter((lesson) => lesson.at >= today);
  const lastPast = past.at(-1)?.at;
  const recent = past.filter((lesson) => lesson.at >= today - RECENT_DAYS * FORECAST_DAY_MS);
  const recentHours = recent.reduce((sum, lesson) => sum + lesson.sessionHours, 0);
  const previousHours = past.reduce((sum, lesson) => sum + lesson.sessionHours, 0) - recentHours;
  // Each window is two weeks. Give recent usage a 2:1 weight so a change in the
  // number or length of lessons changes the rate even before the next payment.
  const weeklyHours = (recentHours * 2 + previousHours) / 6;
  const usualHours = median(recent.map((lesson) => lesson.sessionHours));
  const hasPattern = recent.length > 0 && past.length >= 3 && lastPast - past[0].at >= 7 * FORECAST_DAY_MS;
  const cadence = hasPattern ? Math.max(FORECAST_DAY_MS, usualHours / weeklyHours * 7 * FORECAST_DAY_MS) : null;
  const renewals = [];

  // The shared ledger's available balance already deducts booked lessons.
  // Add them back once, then walk the bookings in chronological order.
  // Previously uncovered lessons are kept outside the new-purchase forecast.
  let hours = Math.max(0, remaining + scheduled.reduce((sum, lesson) => sum + lesson.sessionHours, 0));
  const consume = (lesson, basis) => {
    if (hours + HOURS_EPSILON < lesson.sessionHours) {
      const purchaseHours = Math.max(packageHours, lesson.sessionHours - hours);
      renewals.push({ at: lesson.at, basis, purchaseHours });
      hours += purchaseHours;
    }
    hours -= lesson.sessionHours;
  };
  for (const lesson of scheduled) {
    if (lesson.at >= end) break;
    consume(lesson, '예약 수업과 남은 시간');
  }
  if (cadence !== null && cadence <= 21 * FORECAST_DAY_MS) {
    const latest = scheduled.at(-1)?.at ?? lastPast;
    for (let at = Math.max(today, latest + cadence); at < end; at += cadence) {
      consume({ at, sessionHours: usualHours }, '최근 수업 패턴과 남은 시간');
    }
  }
  return renewals;
}

export function calculatePaymentForecast({ students, classTypeMap, remainingByStudent, payments, classes, today, nextMonth, end }) {
  const history = byStudent(payments.filter((payment) => isTimePayment(payment)
    && !isFixedPriceTitle(classTypeMap[payment.classTypeId]?.title)
    && payment.actualAmount > 0 && !(payment.refundAmount > 0) && !(payment.unpaid > 0))
    .map((payment) => ({ ...payment, at: kstTimestamp(payment.paymentDate) }))
    .filter((payment) => payment.at >= today - FORECAST_PAYMENT_HISTORY_DAYS * FORECAST_DAY_MS && payment.at < today + FORECAST_DAY_MS)
    .sort((a, b) => b.at - a.at));
  const calendar = byStudent(classes.filter((lesson) => lesson.sessionHours > 0 && lesson.notes !== '🚫 취소'
    && !isFixedPriceTitle(classTypeMap[lesson.classTypeId]?.title))
    .map((lesson) => ({ ...lesson, at: kstTimestamp(lesson.datetime) }))
    .filter((lesson) => lesson.at >= today - FORECAST_LESSON_HISTORY_DAYS * FORECAST_DAY_MS)
    .sort((a, b) => a.at - b.at));

  const rows = [];
  for (const student of students) {
    if (student.status !== '🟢 수강중') continue;
    const historyForStudent = history.get(student.id);
    if (!historyForStudent?.length) continue;
    const { hours, amount } = packageFrom(historyForStudent);
    const lessons = calendar.get(student.id) ?? [];
    const balance = remainingByStudent?.[student.id];
    if (!Number.isFinite(balance)) continue;
    for (const { at, basis, purchaseHours } of scheduledRenewals(lessons, balance, hours, today, end)) {
      const expectedDate = new Date(at);
      rows.push({
        studentId: student.id,
        studentName: student.name,
        expectedAmount: Math.round(amount * purchaseHours / hours),
        expectedDateRaw: expectedDate.toISOString(),
        expectedStr: expectedDate.toLocaleDateString('ko-KR', { timeZone: KST }),
        basis,
        bucket: at < nextMonth ? 'thisMonth' : 'nextMonth',
      });
    }
  }
  return rows.sort((a, b) => a.expectedDateRaw.localeCompare(b.expectedDateRaw));
}
