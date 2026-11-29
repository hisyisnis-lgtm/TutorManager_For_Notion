import { DAY_KR, timeToMin, formatDuration } from '../../utils/dateUtils.js';

export const LOCATION_LABEL = { '강남사무실': '강남', '온라인 (Zoom/화상)': 'Zoom' };

/** KST 날짜를 그대로 읽는 연속 수업 목록 행. */
export default function ClassCard({ cls, todayStr, nowMin }) {
  const date = new Date(cls.date + 'T00:00:00Z');
  const start = timeToMin(cls.startTime);
  const end = start + cls.durationMin;
  const endTime = `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
  const ongoing = !cls.isCancelled && cls.date === todayStr && nowMin >= start && nowMin < end;
  const completed = cls.date < todayStr || (cls.date === todayStr && nowMin >= end);
  const state = cls.isCancelled ? '취소' : ongoing ? '수업 중' : completed ? '완료' : cls.date === todayStr ? '오늘' : '예정';
  return <article className="student-class-row">
    <div className="student-class-row__heading"><strong className="tabular-nums">{String(date.getUTCMonth() + 1).padStart(2, '0')}.{String(date.getUTCDate()).padStart(2, '0')} {DAY_KR[date.getUTCDay()]} · {cls.startTime}–{endTime}</strong><span>{cls.classType === '특강' ? '특강' : cls.classType === '2:1' ? '2:1' : '1:1'}</span></div>
    <p>{[LOCATION_LABEL[cls.location] ?? cls.location, formatDuration(cls.durationMin), state, cls.specialNote].filter(Boolean).join(' · ')}</p>
  </article>;
}
