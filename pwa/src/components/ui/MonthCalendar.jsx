import { useRef, useEffect } from 'react';
import { CaretLeftIcon, CaretRightIcon } from '@phosphor-icons/react';
import { Card, CardContent } from '@/components/shadcn/card';
import useKoreanHolidays from '../../hooks/useKoreanHolidays.js';
import { getKoreanHolidayLabel } from '../../utils/koreanHolidays.js';
import { STATUS_ERROR_TEXT, STATUS_INFO_DARK } from '../../constants/theme.js';

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const pad = n => String(n).padStart(2, '0');

/**
 * 공통 월별 캘린더 컴포넌트
 *
 * Props:
 *   year        {number}  연도
 *   month       {number}  월 (1-indexed)
 *   todayStr    {string}  오늘 날짜 'YYYY-MM-DD'
 *   classCountMap {object} { [day: number]: count } — 수업 있는 날
 *   selectedDay {number|null}
 *   onDayClick  {(day: number) => void}
 *   onPrevMonth {() => void}
 *   onNextMonth {() => void}
 *   loading     {boolean}
 *   footer      {ReactNode}  캘린더 카드 내부 하단 슬롯 (드릴다운 등)
 *   onDeselect  {() => void} 카드 외부 클릭 시 선택 해제 콜백
 */
export default function MonthCalendar({
  year,
  month,
  todayStr,
  classCountMap = {},
  selectedDay,
  onDayClick,
  onPrevMonth,
  onNextMonth,
  loading = false,
  footer,
  onDeselect,
}) {
  const containerRef = useRef(null);
  const holidays = useKoreanHolidays(year);

  // 카드 외부 클릭 시 선택 해제
  // click 이벤트는 브라우저가 스크롤 후 자동으로 억제하므로 스크롤과 구분됨
  useEffect(() => {
    if (selectedDay === null || !onDeselect) return;

    const handleClick = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        onDeselect();
      }
    };

    // setTimeout으로 현재 이벤트 루프 이후에 등록 (날짜 클릭 자체가 즉시 해제되는 것 방지)
    const id = setTimeout(() => {
      document.addEventListener('click', handleClick);
    }, 0);

    return () => {
      clearTimeout(id);
      document.removeEventListener('click', handleClick);
    };
  }, [selectedDay, onDeselect]);

  const firstDow = new Date(year, month - 1, 1).getDay();
  const daysInMonth = new Date(year, month, 0).getDate();
  const cells = Array(firstDow).fill(null).concat(
    Array.from({ length: daysInMonth }, (_, i) => i + 1)
  );

  return (
    <div ref={containerRef}>
    <Card
      className="rounded-2xl border-0 shadow-none"
      onClick={() => onDeselect?.()}
    >
      <CardContent className="px-1.5 py-4 min-[380px]:px-4">
      {/* 월 네비게이션 */}
      <div className="flex items-center justify-between mb-3">
        <button
          type="button"
          onClick={onPrevMonth}
          aria-label="이전 달"
          className="w-11 h-11 flex items-center justify-center rounded-lg active:bg-muted transition-[background-color] duration-150 ease-out text-muted-foreground"
        >
          <CaretLeftIcon size={20} weight="bold" aria-hidden="true" />
        </button>
        <div className="flex items-center gap-2">
          <span
            className="text-sm font-semibold tabular-nums text-gray-800"
            aria-live="polite"
            aria-atomic="true"
          >
            {year}년 {month}월
          </span>
          {loading && (
            <span className="w-1.5 h-1.5 rounded-full bg-brand-400 animate-pulse" aria-hidden="true" />
          )}
        </div>
        <button
          type="button"
          onClick={onNextMonth}
          aria-label="다음 달"
          className="w-11 h-11 flex items-center justify-center rounded-lg active:bg-muted transition-[background-color] duration-150 ease-out text-muted-foreground"
        >
          <CaretRightIcon size={20} weight="bold" aria-hidden="true" />
        </button>
      </div>

      {/* 요일 헤더 */}
      <div className="grid grid-cols-7 mb-1">
        {WEEKDAYS.map((w, weekday) => (
          <div
            key={w}
            className="text-center text-xs text-muted-foreground py-1"
            style={{ color: weekday === 0 ? STATUS_ERROR_TEXT : weekday === 6 ? STATUS_INFO_DARK : undefined }}
          >
            {w}
          </div>
        ))}
      </div>

      {/* 날짜 그리드 */}
      <div className="grid grid-cols-7">
        {cells.map((day, i) => {
          if (!day) return <div key={`e-${i}`} className="min-h-16" />;
          const dateStr = `${year}-${pad(month)}-${pad(day)}`;
          const isToday = dateStr === todayStr;
          const isSelected = selectedDay === day;
          const count = classCountMap[day] || 0;
          const hasClass = count > 0;
          const { holidayName, isSaturday, isSunday } = holidays.getCalendarDay(dateStr);
          const dateColor = holidayName || isSunday ? STATUS_ERROR_TEXT : isSaturday ? STATUS_INFO_DARK : undefined;

          return (
            <div
              key={day}
              role={hasClass ? 'button' : holidayName ? 'group' : undefined}
              tabIndex={hasClass ? 0 : undefined}
              aria-label={hasClass || holidayName || isToday ? `${month}월 ${day}일${isToday ? ', 오늘' : ''}${holidayName ? `, ${holidayName}` : ''}${hasClass ? `, 수업 ${count}개` : ''}` : undefined}
              aria-current={isToday ? 'date' : undefined}
              title={holidayName || undefined}
              aria-pressed={hasClass ? isSelected : undefined}
              onKeyDown={hasClass
                ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onDayClick(day); } }
                : undefined}
              className={`flex min-h-16 flex-col items-center justify-start gap-0.5 rounded-lg py-1 ${hasClass ? 'cursor-pointer' : ''} ${isSelected ? 'bg-primary text-white' : 'text-foreground'}`}
              style={{ color: isSelected ? undefined : dateColor }}
              onClick={(e) => { if (hasClass) { e.stopPropagation(); onDayClick(day); } }}
            >
              <span
                className={`flex h-7 shrink-0 items-center justify-center text-sm leading-5 tabular-nums ${isToday ? 'w-7 rounded-full font-semibold ring-1 ring-inset ring-current' : ''}`}
              >
                {day}
              </span>
              {holidayName && <span className={`w-full break-all px-0.5 text-balance text-center text-[11px] leading-[14px] ${isSelected ? 'text-white/80' : 'text-muted-foreground'}`}>
                {getKoreanHolidayLabel(holidayName)}
              </span>}
              {hasClass && (
                <span
                  className={`text-xs leading-4 ${isSelected ? 'text-white' : 'text-muted-foreground'}`}
                >
                  {count}건
                </span>
              )}
            </div>
          );
        })}
      </div>

      {!holidays.available && <p className="mt-3 text-xs leading-[18px] text-muted-foreground">
        {year}년 공휴일 자료가 없어요. 주말만 표시해요.
      </p>}
      {/* 드릴다운 슬롯 */}
      {footer}
      </CardContent>
    </Card>
    </div>
  );
}
