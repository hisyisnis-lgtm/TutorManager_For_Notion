import { useEffect, useId, useRef, useState } from 'react';
import { CalendarBlankIcon, CaretLeftIcon, CaretRightIcon } from '@phosphor-icons/react';
import { cn } from '@/lib/utils';
import { Button } from '../shadcn/button.jsx';
import { DAY_KR, todayKST } from '../../utils/dateUtils.js';
import useKoreanHolidays from '../../hooks/useKoreanHolidays.js';
import { getKoreanHolidayLabel } from '../../utils/koreanHolidays.js';
import { STATUS_ERROR_TEXT, STATUS_INFO_DARK } from '../../constants/theme.js';
import './date-picker-field.css';

const pad = value => String(value).padStart(2, '0');
const firstDate = '0001-01-01', lastDate = '9999-12-31';

// Calendar arithmetic uses UTC so a device timezone cannot move the chosen day.
function calendarDate(year, month, day) {
  const date = new Date(0);
  date.setUTCHours(12, 0, 0, 0);
  date.setUTCFullYear(year, month, day);
  return date;
}

function parseDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = calendarDate(year, month - 1, day);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null;
}

function dayString(date) {
  if (date.getUTCFullYear() < 1) return firstDate;
  if (date.getUTCFullYear() > 9999) return lastDate;
  return `${String(date.getUTCFullYear()).padStart(4, '0')}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function dayLabel(value) {
  const date = parseDay(value);
  return date ? `${date.getUTCFullYear()}년 ${date.getUTCMonth() + 1}월 ${date.getUTCDate()}일 (${DAY_KR[date.getUTCDay()]})` : '';
}

function moveDay(value, offset) {
  const date = parseDay(value);
  date.setUTCDate(date.getUTCDate() + offset);
  return dayString(date);
}

function moveMonth(value, offset) {
  const date = parseDay(value);
  const next = calendarDate(date.getUTCFullYear(), date.getUTCMonth() + offset, 1);
  const days = calendarDate(next.getUTCFullYear(), next.getUTCMonth() + 1, 0).getUTCDate();
  next.setUTCDate(Math.min(date.getUTCDate(), days));
  return dayString(next);
}

export default function DatePickerField({
  value = '', onChange, label = '날짜', placeholder = '날짜를 선택해 주세요',
  disabled = false, min, max, clearable = true, id, className,
  showSchedule = false, events = [], eventsLoading = false, eventsRefreshing = false,
  eventsError, onRetrySchedule, onVisibleMonthChange, onOpenChange,
}) {
  const fieldId = useId();
  const container = useRef(null), trigger = useRef(null), days = useRef({}), openedValue = useRef(value);
  const pendingSelection = useRef(null), visibleMonth = useRef(null), lastOpen = useRef(false);
  const scrollFocus = useRef(false);
  const lower = parseDay(min) ? min : firstDate, upper = parseDay(max) ? max : lastDate;
  const unavailable = disabled || lower > upper;
  const today = todayKST();
  const clamp = date => date < lower ? lower : date > upper ? upper : date;
  const allowed = date => Boolean(parseDay(date)) && date >= lower && date <= upper;
  const [open, setOpen] = useState(false);
  const [focusedDay, setFocusedDay] = useState(() => clamp(parseDay(value) ? value : today));
  const selectedLabel = dayLabel(value);
  const month = parseDay(focusedDay);
  const year = month.getUTCFullYear(), monthIndex = month.getUTCMonth();
  const holidays = useKoreanHolidays(year, { enabled: open });
  const selectedHoliday = holidays.getHoliday(value);
  const firstDow = calendarDate(year, monthIndex, 1).getUTCDay();
  const monthDays = calendarDate(year, monthIndex + 1, 0).getUTCDate();
  const monthKey = focusedDay.slice(0, 7);
  const weekCount = Math.ceil((firstDow + monthDays) / 7);
  const scheduleReady = showSchedule && !eventsLoading && !eventsError;
  const validEvents = Array.isArray(events) ? events.filter(event => parseDay(event.date)) : [];
  const counts = scheduleReady ? validEvents.reduce((result, event) => {
    result[event.date] = (result[event.date] || 0) + 1;
    return result;
  }, {}) : {};
  const selectedInMonth = Boolean(parseDay(value)) && value.slice(0, 7) === monthKey;
  const selectedEvents = selectedInMonth
    ? validEvents.filter(event => event.date === value).sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''))
    : [];

  const changeOpen = next => {
    if (next && unavailable) return;
    if (next) {
      openedValue.current = value;
      pendingSelection.current = null;
      setFocusedDay(clamp(parseDay(value) ? value : today));
    }
    setOpen(next);
  };

  useEffect(() => {
    if (!open) return;
    if (unavailable) { setOpen(false); return; }
    if (openedValue.current === value) return;
    if (showSchedule && pendingSelection.current === value) {
      openedValue.current = value;
      pendingSelection.current = null;
      return;
    }
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }, [open, unavailable, value, showSchedule]);

  useEffect(() => {
    if (lastOpen.current === open) return;
    lastOpen.current = open;
    onOpenChange?.(open);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (!open) { visibleMonth.current = null; return; }
    if (visibleMonth.current === monthKey) return;
    visibleMonth.current = monthKey;
    onVisibleMonthChange?.(monthKey);
  }, [open, monthKey, onVisibleMonthChange]);

  useEffect(() => {
    if (!open) return;
    const target = days.current[focusedDay];
    target?.focus({ preventScroll: true });
    if (scrollFocus.current) {
      const bounds = target?.getBoundingClientRect();
      const viewport = window.visualViewport;
      const top = viewport?.offsetTop || 0, bottom = top + (viewport?.height || window.innerHeight);
      if (bounds && (bounds.top < top + 16 || bounds.bottom > bottom - 96)) {
        const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        target.scrollIntoView?.({ block: 'nearest', behavior: reduced ? 'instant' : 'smooth' });
      }
    }
  }, [open, focusedDay]);

  useEffect(() => {
    if (!open) return;
    const close = () => { setOpen(false); trigger.current?.focus({ preventScroll: true }); };
    const outside = event => { if (!container.current?.contains(event.target)) close(); };
    const escape = event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  const focusDate = next => { scrollFocus.current = true; setFocusedDay(clamp(next)); };
  const chooseDate = date => {
    if (!allowed(date)) return;
    if (showSchedule) {
      pendingSelection.current = date;
      scrollFocus.current = false;
      setFocusedDay(date);
    }
    onChange?.(date);
    if (!showSchedule) {
      setOpen(false);
      trigger.current?.focus({ preventScroll: true });
    }
  };
  const onDayKeyDown = (event, date) => {
    let next;
    switch (event.key) {
      case 'Enter':
      case ' ':
        event.preventDefault();
        chooseDate(date);
        return;
      case 'ArrowLeft': next = moveDay(date, -1); break;
      case 'ArrowRight': next = moveDay(date, 1); break;
      case 'ArrowUp': next = moveDay(date, -7); break;
      case 'ArrowDown': next = moveDay(date, 7); break;
      case 'Home': next = moveDay(date, -parseDay(date).getUTCDay()); break;
      case 'End': next = moveDay(date, 6 - parseDay(date).getUTCDay()); break;
      case 'PageUp': next = moveMonth(date, -1); break;
      case 'PageDown': next = moveMonth(date, 1); break;
      default: return;
    }
    event.preventDefault();
    focusDate(next);
  };

  return <div ref={container} className="min-w-0">
    <Button ref={trigger} id={id || fieldId} type="button" variant="outline" disabled={unavailable}
      aria-label={label} aria-describedby={`${fieldId}-value${selectedHoliday ? ` ${fieldId}-selected-holiday` : ''}`} aria-expanded={open} aria-controls={`${fieldId}-calendar`}
      onClick={event => { scrollFocus.current = event.detail === 0; changeOpen(!open); }}
      className={cn('h-12 w-full min-w-0 justify-between gap-3 rounded-xl bg-card px-3.5 text-left text-base font-normal leading-[26px] hover:bg-card', className)}>
      <span className={cn('min-w-0 truncate', selectedLabel ? 'text-foreground' : 'text-muted-foreground')}>
        {selectedLabel || placeholder}
      </span>
      <CalendarBlankIcon size={20} weight="bold" className="shrink-0 text-muted-foreground" aria-hidden="true" />
    </Button>
    <span id={`${fieldId}-value`} className="sr-only">{selectedLabel || placeholder}</span>
    {selectedHoliday && <p id={`${fieldId}-selected-holiday`} aria-live="polite"
      className="mt-1.5 text-sm leading-[22px]" style={{ color: STATUS_ERROR_TEXT }}>{selectedHoliday}</p>}
    {open && <section id={`${fieldId}-calendar`} aria-label={`${label} 달력`}
      className="date-picker-calendar mt-2 rounded-xl bg-card px-1.5 py-3 min-[380px]:px-3">
          <div className="mb-2 flex h-11 items-center justify-between">
            <Button variant="ghost" size="icon" aria-label="이전 달" disabled={monthKey <= lower.slice(0, 7)}
              onClick={() => focusDate(moveMonth(focusedDay, -1))} className="rounded-xl text-muted-foreground">
              <CaretLeftIcon size={20} weight="bold" aria-hidden="true" />
            </Button>
            <span className="text-base font-semibold leading-[26px] tabular-nums" aria-live="polite" aria-atomic="true">
              {year}년 {monthIndex + 1}월
            </span>
            <Button variant="ghost" size="icon" aria-label="다음 달" disabled={monthKey >= upper.slice(0, 7)}
              onClick={() => focusDate(moveMonth(focusedDay, 1))} className="rounded-xl text-muted-foreground">
              <CaretRightIcon size={20} weight="bold" aria-hidden="true" />
            </Button>
          </div>
          <div role="grid" aria-label={`${year}년 ${monthIndex + 1}월`}>
            <div role="row" className="mb-1 grid grid-cols-7">
              {DAY_KR.map((day, weekday) => <span role="columnheader" key={day}
                className="py-1 text-center text-sm leading-[22px] text-muted-foreground"
                style={{ color: weekday === 0 ? STATUS_ERROR_TEXT : weekday === 6 ? STATUS_INFO_DARK : undefined }}>{day}</span>)}
            </div>
            {Array.from({ length: weekCount }, (_, week) => <div role="row" key={week} className="grid grid-cols-7">
              {Array.from({ length: 7 }, (_, dow) => {
                const day = week * 7 + dow - firstDow + 1;
                if (day < 1 || day > monthDays) return <div role="gridcell" aria-disabled="true" key={dow} className="min-h-16 min-w-0" />;
                const date = `${String(year).padStart(4, '0')}-${pad(monthIndex + 1)}-${pad(day)}`;
                const selected = value === date;
                const count = counts[date] || 0;
                const { holidayName, isSaturday, isSunday } = holidays.getCalendarDay(date);
                const holidayLabel = getKoreanHolidayLabel(holidayName);
                const dateColor = holidayName || isSunday ? STATUS_ERROR_TEXT : isSaturday ? STATUS_INFO_DARK : undefined;
                return <div role="gridcell" aria-selected={selected} key={dow} className="flex min-h-16 min-w-0 items-stretch justify-center">
                  <Button ref={node => { if (node) days.current[date] = node; else delete days.current[date]; }}
                    type="button" variant="ghost" aria-label={dayLabel(date)} aria-pressed={selected}
                    aria-describedby={[count > 0 && `${fieldId}-${date}-count`, holidayName && `${fieldId}-${date}-holiday`].filter(Boolean).join(' ') || undefined}
                    title={holidayName || undefined} style={{ color: selected ? undefined : dateColor }}
                    aria-current={date === today ? 'date' : undefined} disabled={!allowed(date)} tabIndex={date === focusedDay ? 0 : -1}
                    onKeyDown={event => onDayKeyDown(event, date)} onClick={() => chooseDate(date)}
                    className={cn('relative h-auto min-h-16 w-11 min-w-0 max-w-full scroll-mt-20 scroll-mb-32 flex-col justify-start gap-0.5 rounded-lg border border-transparent px-0 py-1 text-sm font-normal leading-5 tabular-nums text-foreground',
                      date === today && 'font-semibold')}>
                    <span className={cn('relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full', selected && 'bg-foreground font-semibold text-card')}>
                      {day}
                      {date === today && <span className="absolute bottom-0 h-1 w-1 rounded-full bg-current" aria-hidden="true" />}
                    </span>
                    {holidayName && <>
                      <span id={holidayLabel === holidayName ? `${fieldId}-${date}-holiday` : undefined}
                        aria-hidden={holidayLabel !== holidayName || undefined}
                        className="w-full whitespace-normal break-all px-0.5 text-balance text-center text-[11px] font-normal leading-[14px] text-muted-foreground">{holidayLabel}</span>
                      {holidayLabel !== holidayName && <span id={`${fieldId}-${date}-holiday`} className="sr-only">{holidayName}</span>}
                    </>}
                    {count > 0 && <span aria-hidden="true" className="shrink-0 whitespace-nowrap text-xs font-normal leading-4 text-muted-foreground">{count}건</span>}
                  </Button>
                  {count > 0 && <span id={`${fieldId}-${date}-count`} className="sr-only">수업 {count}건</span>}
                </div>;
              })}
            </div>)}
          </div>
        {!holidays.available && <p className="mt-3 px-1.5 text-xs leading-[18px] text-muted-foreground">
          {year}년 공휴일 자료가 없어요. 주말만 표시해요.
        </p>}
        {showSchedule && (selectedInMonth || eventsLoading || eventsError || eventsRefreshing) && <section aria-label={`${label} 일정`} className="mt-4 border-t border-border px-1.5 pt-4">
          {selectedInMonth && <h3 className="mb-1 text-sm font-semibold leading-[22px]">{dayLabel(value)}</h3>}
          {eventsLoading ? <p role="status" className="py-3 text-sm leading-[22px] text-muted-foreground">수업 일정을 불러오고 있어요.</p>
            : eventsError ? <div className="py-2">
              <p role="status" className="text-sm leading-[22px] text-muted-foreground">수업 일정을 불러오지 못했어요.</p>
              {onRetrySchedule && <Button variant="ghost" onClick={onRetrySchedule} className="mt-1 h-11 px-0 text-foreground">다시 시도</Button>}
            </div> : <>
              {eventsRefreshing && <p role="status" className="py-2 text-xs leading-4 text-muted-foreground">일정을 새로 확인하고 있어요.</p>}
              {selectedInMonth && (selectedEvents.length === 0 ? <p className="py-3 text-sm leading-[22px] text-muted-foreground">등록된 수업이 없어요.</p>
                  : <ul className="divide-y divide-border">
                    {selectedEvents.map((event, index) => <li key={event.id || `${event.date}-${index}`}
                      className="grid grid-cols-[88px_minmax(0,1fr)_auto] items-start gap-x-2 py-3">
                      <span className="whitespace-nowrap text-sm leading-5 tabular-nums text-muted-foreground">
                        {event.startTime ? `${event.startTime}${event.endTime ? `–${event.endTime}` : ''}` : '시간 미정'}
                      </span>
                      <span className="min-w-0 break-words text-sm font-semibold leading-5">{event.title}</span>
                      {event.status && <span className="whitespace-nowrap pt-0.5 text-xs leading-4 text-muted-foreground">{event.status}</span>}
                    </li>)}
                  </ul>)}
            </>}
        </section>}
        {clearable && value && <div className="mt-2 pt-1">
          <Button variant="ghost" className="h-11 w-full text-muted-foreground"
            onClick={() => { onChange?.(''); setOpen(false); trigger.current?.focus({ preventScroll: true }); }}>날짜 지우기</Button>
        </div>}
    </section>}
  </div>;
}
