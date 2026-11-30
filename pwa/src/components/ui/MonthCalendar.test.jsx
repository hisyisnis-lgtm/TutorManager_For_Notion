import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import MonthCalendar from './MonthCalendar.jsx';

vi.mock('../../hooks/useKoreanHolidays.js', async () => {
  const data = await import('../../utils/koreanHolidays.js');
  return { default: year => ({ getHoliday: data.getKoreanHoliday, getCalendarDay: data.getKoreanCalendarDay,
    available: data.hasKoreanHolidayData(year), stale: true, checkedDate: '2026.11.29' }) };
});

afterEach(cleanup);

const defaults = {
  year: 2026, month: 12, todayStr: '2026-12-01', selectedDay: null,
  onDayClick: () => {}, onPrevMonth: () => {}, onNextMonth: () => {},
};

describe('공용 월 달력의 주말·공휴일 표시', () => {
  it('오늘 표시와 선택 상태를 구분하고 다른 달에는 오늘 표시를 남기지 않는다', () => {
    const onDayClick = vi.fn();
    const view = render(<MonthCalendar {...defaults} selectedDay={2} classCountMap={{ 1: 1, 2: 2 }} onDayClick={onDayClick} />);
    const today = screen.getByRole('button', { name: '12월 1일, 오늘, 수업 1개', exact: true });
    const selected = screen.getByRole('button', { name: '12월 2일, 수업 2개', exact: true });
    expect(today.getAttribute('aria-current')).toBe('date');
    expect(today.getAttribute('aria-pressed')).toBe('false');
    expect(selected.getAttribute('aria-current')).toBeNull();
    expect(selected.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(today);
    expect(onDayClick).toHaveBeenCalledWith(1);
    view.rerender(<MonthCalendar {...defaults} month={11} />);
    expect(document.querySelector('[aria-current="date"]')).toBeNull();
  });

  it('동기화 자료의 확인 날짜를 달력 하단에 표시하지 않는다', () => {
    render(<MonthCalendar {...defaults} />);
    expect(screen.queryByText('공휴일은 2026.11.29 확인한 자료예요.')).toBeNull();
    expect(document.body.textContent).not.toMatch(/KASI|SERVICE_KEY|not_configured/);
  });

  it('두 앱이 사용하는 공용 달력에서 주말 색상과 수업 없는 공휴일 이름을 제공한다', () => {
    render(<MonthCalendar {...defaults} />);
    const holiday = screen.getByRole('group', { name: '12월 25일, 성탄절', exact: true });
    expect(holiday.style.color).toBe('rgb(207, 19, 34)');
    expect(holiday.title).toBe('성탄절');
    expect(holiday.getAttribute('tabindex')).toBeNull();
    expect(screen.getByText('5', { exact: true }).parentElement.style.color).toBe('rgb(9, 88, 217)');
    expect(screen.getByText('6', { exact: true }).parentElement.style.color).toBe('rgb(207, 19, 34)');
    expect(screen.getByText('토', { exact: true }).style.color).toBe('rgb(9, 88, 217)');
    expect(screen.getByText('일', { exact: true }).style.color).toBe('rgb(207, 19, 34)');
    expect(within(holiday).getByText('성탄절', { exact: true })).toBeTruthy();
    expect(screen.queryByRole('list', { name: '이번 달 공휴일', exact: true })).toBeNull();
  });

  it('토요일 공휴일은 빨강이 우선이고 선택된 수업 날짜의 흰 글씨와 건수를 유지한다', () => {
    const view = render(<MonthCalendar {...defaults} month={6} classCountMap={{ 6: 2 }} />);
    let holiday = screen.getByRole('button', { name: '6월 6일, 현충일, 수업 2개', exact: true });
    expect(holiday.style.color).toBe('rgb(207, 19, 34)');
    view.rerender(<MonthCalendar {...defaults} month={6} classCountMap={{ 6: 2 }} selectedDay={6} />);
    holiday = screen.getByRole('button', { name: '6월 6일, 현충일, 수업 2개', exact: true });
    expect(holiday.style.color).toBe('');
    expect(holiday.classList.contains('text-white')).toBe(true);
    expect(holiday.getAttribute('aria-pressed')).toBe('true');
    expect(within(holiday).getByText('2건', { exact: true })).toBeTruthy();
    expect(within(holiday).getByText('현충일', { exact: true })).toBeTruthy();
  });

  it('짧게 표시한 휴일명과 건수를 같은 칸에 두고 접근 이름과 title에는 원문을 보존한다', () => {
    render(<MonthCalendar {...defaults} month={5} classCountMap={{ 25: 3 }} />);
    const holiday = screen.getByRole('button', { name: '5월 25일, 대체공휴일(부처님오신날), 수업 3개', exact: true });
    expect(within(holiday).getByText('대체휴일', { exact: true })).toBeTruthy();
    expect(holiday.title).toBe('대체공휴일(부처님오신날)');
    expect(within(holiday).getByText('3건', { exact: true })).toBeTruthy();
    expect(screen.queryByRole('list', { name: '이번 달 공휴일', exact: true })).toBeNull();
  });

  it('공휴일 표시를 추가해도 수업 있는 날짜만 클릭·키보드로 선택한다', () => {
    const onDayClick = vi.fn();
    render(<MonthCalendar {...defaults} classCountMap={{ 24: 1 }} onDayClick={onDayClick} />);
    const holiday = screen.getByRole('group', { name: '12월 25일, 성탄절', exact: true });
    fireEvent.click(holiday); fireEvent.keyDown(holiday, { key: 'Enter' });
    expect(onDayClick).not.toHaveBeenCalled();
    const classDay = screen.getByRole('button', { name: '12월 24일, 수업 1개', exact: true });
    fireEvent.click(classDay);
    fireEvent.keyDown(classDay, { key: ' ' });
    expect(onDayClick.mock.calls).toEqual([[24], [24]]);
  });

  it('공휴일 데이터가 있는 평월에는 불필요한 빈 안내를 추가하지 않는다', () => {
    render(<MonthCalendar {...defaults} month={11} />);
    expect(screen.queryByRole('list', { name: '이번 달 공휴일', exact: true })).toBeNull();
    expect(screen.queryByText(/공휴일 자료가 없어요/)).toBeNull();
  });

  it('지원하지 않는 연도의 주말 색상은 유지하고 공휴일 자료가 없음을 구분한다', () => {
    render(<MonthCalendar {...defaults} year={2028} month={1} />);
    expect(screen.getByText('2028년 공휴일 자료가 없어요. 주말만 표시해요.')).toBeTruthy();
    expect(screen.getByText('1', { exact: true }).parentElement.style.color).toBe('rgb(9, 88, 217)');
    expect(screen.getByText('2', { exact: true }).parentElement.style.color).toBe('rgb(207, 19, 34)');
    expect(screen.queryByRole('list', { name: '이번 달 공휴일', exact: true })).toBeNull();
  });
});
