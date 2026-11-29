import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import DatePickerField from './DatePickerField.jsx';

vi.mock('../../hooks/useKoreanHolidays.js', async () => {
  const data = await import('../../utils/koreanHolidays.js');
  return { default: year => ({ getHoliday: data.getKoreanHoliday, getCalendarDay: data.getKoreanCalendarDay,
    available: data.hasKoreanHolidayData(year), stale: true, checkedDate: '2026.11.29' }) };
});

const LABEL = '특강 날짜';
const trigger = () => screen.getByRole('button', { name: LABEL, exact: true });
const calendar = () => screen.getByRole('region', { name: `${LABEL} 달력`, exact: true });
const day = name => within(calendar()).getByLabelText(name, { exact: true });
const openCalendar = () => fireEvent.click(trigger());
const schedule = () => screen.getByRole('region', { name: `${LABEL} 일정`, exact: true });
const events = [
  { id: 'morning', date: '2026-12-05', startTime: '10:00', endTime: '11:00', title: '민서 · 일반 수업', status: '완료' },
  { id: 'afternoon', date: '2026-12-05', startTime: '17:00', endTime: '18:00', title: '도윤 · 특강 수업', status: '예정' },
  { id: 'tomorrow', date: '2026-12-06', startTime: '14:00', endTime: '15:30', title: '지안 · 일반 수업', status: '예정' },
];

function FieldForm({ initial = '', onChange = () => {}, onSubmit = () => {}, onOutside = () => {}, ...props }) {
  const [value, setValue] = useState(initial);
  return <form onSubmit={event => { event.preventDefault(); onSubmit(value); }}>
    <DatePickerField label={LABEL} value={value} onChange={next => { onChange(next); setValue(next); }} {...props} />
    <output aria-label="선택한 ISO 날짜">{value}</output>
    <button type="button" onClick={onOutside}>다른 작업</button>
    <button type="submit">다음 단계</button>
  </form>;
}

beforeEach(() => {
  // UTC November 30 is already December 1 in Korea. Keep real timers for focus handling.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-30T15:15:00Z'));
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Date field must not perform network requests'); }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('날짜 필드와 인라인 달력', () => {
  it('빈 필드는 읽을 수 있는 문구를 사용하고 native date 입력을 노출하지 않는다', () => {
    render(<FieldForm />);
    expect(trigger().textContent).toBe('날짜를 선택해 주세요');
    expect(document.querySelector('input[type="date"]')).toBeNull();
    expect(trigger().getAttribute('aria-haspopup')).toBeNull();
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(trigger().getAttribute('aria-controls')).toBeTruthy();
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('선택한 ISO 날짜는 운영체제 형식 대신 한글 날짜와 요일로 표시한다', () => {
    render(<FieldForm initial="2026-12-05" />);
    expect(trigger().textContent).toBe('2026년 12월 5일 (토)');
    expect(screen.getByLabelText('선택한 ISO 날짜').textContent).toBe('2026-12-05');
  });

  it('처음 여는 월과 초점은 UTC가 아닌 한국의 오늘을 따른다', async () => {
    render(<FieldForm />); openCalendar();
    expect(within(calendar()).getByRole('grid', { name: '2026년 12월', exact: true })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(day('2026년 12월 1일 (화)')));
    expect(within(calendar()).queryByRole('button', { name: '선택 완료', exact: true })).toBeNull();
    expect(within(calendar()).queryByRole('button', { name: '닫기', exact: true })).toBeNull();
  });

  it('날짜 클릭은 즉시 ISO 값을 반영하고 달력을 접지만 부모 폼은 제출하지 않는다', async () => {
    const onChange = vi.fn(), onSubmit = vi.fn();
    render(<FieldForm onChange={onChange} onSubmit={onSubmit} />); openCalendar();
    fireEvent.click(day('2026년 12월 5일 (토)'));
    await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
    expect(onChange).toHaveBeenCalledExactlyOnceWith('2026-12-05');
    expect(trigger().textContent).toBe('2026년 12월 5일 (토)');
    await waitFor(() => expect(document.activeElement).toBe(trigger()));
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '다음 단계', exact: true }));
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith('2026-12-05');
  });

  it('Escape로 닫으면 이동 중인 날짜를 저장하지 않고 원래 값과 필드 초점을 보존한다', async () => {
    const onChange = vi.fn();
    render(<FieldForm initial="2026-12-05" onChange={onChange} />); openCalendar();
    await waitFor(() => expect(document.activeElement).toBe(day('2026년 12월 5일 (토)')));
    fireEvent.keyDown(document.activeElement, { key: 'ArrowRight' });
    await waitFor(() => expect(document.activeElement).toBe(day('2026년 12월 6일 (일)')));
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger()));
    expect(onChange).not.toHaveBeenCalled();
    expect(trigger().textContent).toBe('2026년 12월 5일 (토)');
  });

  it('외부 작업을 가리지 않으며 외부 클릭으로 닫을 때 날짜를 변경하지 않는다', async () => {
    const onChange = vi.fn(), onOutside = vi.fn();
    render(<FieldForm initial="2026-12-05" onChange={onChange} onOutside={onOutside} />); openCalendar();
    await waitFor(() => expect(document.activeElement).toBe(day('2026년 12월 5일 (토)')));
    expect(calendar().getAttribute('aria-modal')).not.toBe('true');
    expect(document.body.style.pointerEvents).not.toBe('none');
    const outside = screen.getByRole('button', { name: '다른 작업', exact: true });
    fireEvent.pointerDown(outside); fireEvent.click(outside);
    await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
    expect(onOutside).toHaveBeenCalledOnce(); expect(onChange).not.toHaveBeenCalled();
  });

  it('달 이동은 값을 바꾸지 않으며 연도 경계를 넘겨 선택한 날짜를 바로 저장한다', async () => {
    const onChange = vi.fn();
    render(<FieldForm initial="2026-12-31" onChange={onChange} />); openCalendar();
    fireEvent.click(within(calendar()).getByRole('button', { name: '다음 달', exact: true }));
    expect(within(calendar()).getByRole('grid', { name: '2027년 1월', exact: true })).toBeTruthy();
    fireEvent.click(within(calendar()).getByRole('button', { name: '이전 달', exact: true }));
    expect(onChange).not.toHaveBeenCalled();
    expect(trigger().textContent).toBe('2026년 12월 31일 (목)');
    fireEvent.click(within(calendar()).getByRole('button', { name: '다음 달', exact: true }));
    fireEvent.click(day('2027년 1월 1일 (금)'));
    expect(onChange).toHaveBeenCalledExactlyOnceWith('2027-01-01');
    await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
  });

  it('윤년의 월말에서 화살표로 실제 다음 날짜에 초점을 이동한다', async () => {
    const onChange = vi.fn();
    render(<FieldForm initial="2028-02-28" onChange={onChange} />); openCalendar();
    await waitFor(() => expect(document.activeElement).toBe(day('2028년 2월 28일 (월)')));
    fireEvent.keyDown(document.activeElement, { key: 'ArrowRight' });
    await waitFor(() => expect(document.activeElement).toBe(day('2028년 2월 29일 (화)')));
    fireEvent.keyDown(document.activeElement, { key: 'ArrowRight' });
    await waitFor(() => expect(document.activeElement).toBe(day('2028년 3월 1일 (수)')));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledExactlyOnceWith('2028-03-01');
  });

  it('주·월 이동 키와 주 시작·끝 키는 초점만 이동하며 한 날짜만 Tab으로 접근한다', async () => {
    const onChange = vi.fn();
    render(<FieldForm initial="2026-12-31" onChange={onChange} />); openCalendar();
    await waitFor(() => expect(document.activeElement).toBe(day('2026년 12월 31일 (목)')));
    for (const [key, label] of [
      ['ArrowRight', '2027년 1월 1일 (금)'],
      ['ArrowDown', '2027년 1월 8일 (금)'],
      ['Home', '2027년 1월 3일 (일)'],
      ['End', '2027년 1월 9일 (토)'],
      ['PageDown', '2027년 2월 9일 (화)'],
      ['PageUp', '2027년 1월 9일 (토)'],
    ]) {
      fireEvent.keyDown(document.activeElement, { key });
      await waitFor(() => expect(document.activeElement).toBe(day(label)));
    }
    expect([...within(calendar()).getByRole('grid').querySelectorAll('[tabindex="0"]')]).toHaveLength(1);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('키보드로 짧은 달에 이동할 때 없는 날짜를 만들지 않는다', async () => {
    render(<FieldForm initial="2028-01-31" />); openCalendar();
    await waitFor(() => expect(document.activeElement).toBe(day('2028년 1월 31일 (월)')));
    fireEvent.keyDown(document.activeElement, { key: 'PageDown' });
    await waitFor(() => expect(document.activeElement).toBe(day('2028년 2월 29일 (화)')));
    expect(within(calendar()).queryByLabelText('2028년 2월 31일 (목)')).toBeNull();
  });

  it.each(['Enter', ' '])('%s 키는 초점 날짜를 바로 반영하고 부모 폼을 제출하지 않는다', async key => {
    const onChange = vi.fn(), onSubmit = vi.fn();
    render(<FieldForm initial="2026-12-05" onChange={onChange} onSubmit={onSubmit} />); openCalendar();
    await waitFor(() => expect(document.activeElement).toBe(day('2026년 12월 5일 (토)')));
    fireEvent.keyDown(document.activeElement, { key: 'ArrowRight' });
    await waitFor(() => expect(document.activeElement).toBe(day('2026년 12월 6일 (일)')));
    fireEvent.keyDown(document.activeElement, { key });
    expect(onChange).toHaveBeenCalledExactlyOnceWith('2026-12-06');
    expect(onSubmit).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
  });

  it('min/max 바깥 날짜는 비활성이고 키보드도 범위를 넘지 않으며 유효 날짜만 선택한다', async () => {
    const onChange = vi.fn();
    render(<FieldForm initial="2026-12-05" min="2026-12-05" max="2026-12-08" onChange={onChange} />); openCalendar();
    expect(day('2026년 12월 4일 (금)').disabled).toBe(true);
    expect(day('2026년 12월 9일 (수)').disabled).toBe(true);
    fireEvent.click(day('2026년 12월 4일 (금)'));
    expect(onChange).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(day('2026년 12월 5일 (토)')));
    fireEvent.keyDown(document.activeElement, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(day('2026년 12월 5일 (토)'));
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    await waitFor(() => expect(document.activeElement).toBe(day('2026년 12월 8일 (화)')));
    fireEvent.click(document.activeElement);
    expect(onChange).toHaveBeenCalledExactlyOnceWith('2026-12-08');
  });

  it('잘못된 원본 날짜는 보여주지 않고 최소 날짜에서 유효 날짜를 선택하게 한다', async () => {
    const onChange = vi.fn();
    render(<FieldForm initial="2026-02-31" min="2026-12-04" max="2026-12-07" onChange={onChange} />);
    expect(trigger().textContent).toBe('날짜를 선택해 주세요'); openCalendar();
    await waitFor(() => expect(document.activeElement).toBe(day('2026년 12월 4일 (금)')));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(day('2026년 12월 6일 (일)'));
    expect(onChange).toHaveBeenCalledExactlyOnceWith('2026-12-06');
  });

  it('필드가 비활성화되거나 범위가 역전되면 달력을 열거나 값을 바꾸지 않는다', () => {
    const onChange = vi.fn();
    const view = render(<FieldForm disabled onChange={onChange} />);
    expect(trigger().disabled).toBe(true); fireEvent.click(trigger());
    expect(screen.queryByRole('region')).toBeNull();
    view.rerender(<FieldForm min="2026-12-08" max="2026-12-05" onChange={onChange} />);
    expect(trigger().disabled).toBe(true); fireEvent.click(trigger());
    expect(screen.queryByRole('region')).toBeNull(); expect(onChange).not.toHaveBeenCalled();
  });

  it('열린 도중 외부 값이 갱신되면 이전 초점 날짜를 반영하지 않고 새 저장 값을 보여준다', async () => {
    const onChange = vi.fn();
    const view = render(<DatePickerField label={LABEL} value="2026-12-05" onChange={onChange} />); openCalendar();
    await waitFor(() => expect(document.activeElement).toBe(day('2026년 12월 5일 (토)')));
    fireEvent.keyDown(document.activeElement, { key: 'ArrowRight' });
    view.rerender(<DatePickerField label={LABEL} value="2026-12-12" onChange={onChange} />);
    await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
    expect(onChange).not.toHaveBeenCalled();
    expect(trigger().textContent).toBe('2026년 12월 12일 (토)');
    openCalendar();
    await waitFor(() => expect(document.activeElement).toBe(day('2026년 12월 12일 (토)')));
  });

  it('열린 도중 disabled가 되면 날짜를 반영하지 않고 달력을 닫는다', async () => {
    const onChange = vi.fn();
    const view = render(<DatePickerField label={LABEL} value="2026-12-05" onChange={onChange} />); openCalendar();
    fireEvent.keyDown(day('2026년 12월 5일 (토)'), { key: 'ArrowRight' });
    view.rerender(<DatePickerField label={LABEL} value="2026-12-05" onChange={onChange} disabled />);
    await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
    expect(trigger().disabled).toBe(true); expect(onChange).not.toHaveBeenCalled();
  });

  it('날짜 지우기는 빈 문자열을 반영하고 필드로 돌아가며 폼을 제출하지 않는다', async () => {
    const onChange = vi.fn(), onSubmit = vi.fn();
    render(<FieldForm initial="2026-12-05" onChange={onChange} onSubmit={onSubmit} />); openCalendar();
    fireEvent.click(within(calendar()).getByRole('button', { name: '날짜 지우기', exact: true }));
    await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger()));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(''); expect(onSubmit).not.toHaveBeenCalled();
    expect(trigger().textContent).toBe('날짜를 선택해 주세요');
  });

  it('clearable=false이면 선택된 값이 있어도 지우기 동작을 제공하지 않는다', () => {
    render(<FieldForm initial="2026-12-05" clearable={false} />); openCalendar();
    expect(within(calendar()).queryByRole('button', { name: '날짜 지우기', exact: true })).toBeNull();
  });

  it.each([
    ['2026-02-05', '2026년 2월', 4],
    ['2026-09-05', '2026년 9월', 5],
    ['2026-08-05', '2026년 8월', 6],
  ])('%s 달력(%s)은 필요한 %i주만 표시한다', (value, monthLabel, rows) => {
    render(<FieldForm initial={value} />); openCalendar();
    const grid = within(calendar()).getByRole('grid', { name: monthLabel, exact: true });
    expect(within(grid).getAllByRole('row')).toHaveLength(rows + 1);
  });
});

describe('수업 일정을 함께 확인하는 인라인 날짜 필드', () => {
  it('날짜 미선택 상태에는 안내 문구와 빈 일정 구분 영역을 만들지 않는다', () => {
    render(<FieldForm showSchedule events={events} />); openCalendar();
    expect(screen.queryByRole('region', { name: `${LABEL} 일정`, exact: true })).toBeNull();
    expect(within(calendar()).queryByText('날짜를 선택하면 수업 일정을 볼 수 있어요.')).toBeNull();
    expect(within(calendar()).queryByText('등록된 수업이 없어요.')).toBeNull();
  });

  it('선택일이 다른 달에 있으면 빈 시간표와 구분선을 남기지 않는다', () => {
    render(<FieldForm initial="2026-12-05" showSchedule events={events} />); openCalendar();
    expect(schedule()).toBeTruthy();
    fireEvent.click(within(calendar()).getByRole('button', { name: '다음 달', exact: true }));
    expect(screen.queryByRole('region', { name: `${LABEL} 일정`, exact: true })).toBeNull();
    expect(within(calendar()).queryByText('등록된 수업이 없어요.')).toBeNull();
  });

  it.each([
    [{ eventsLoading: true }, '수업 일정을 불러오고 있어요.'],
    [{ eventsError: '실패' }, '수업 일정을 불러오지 못했어요.'],
    [{ eventsRefreshing: true }, '일정을 새로 확인하고 있어요.'],
  ])('날짜 미선택이어도 실제 로딩·실패·갱신 상태는 유지한다 (%s)', (props, message) => {
    render(<FieldForm showSchedule events={[]} {...props} />); openCalendar();
    expect(within(schedule()).getByRole('status').textContent).toBe(message);
    expect(schedule().textContent).not.toContain('등록된 수업이 없어요.');
    expect(schedule().textContent).not.toContain('날짜를 선택하면');
  });

  it('날짜별 수업 건수와 선택한 날의 시간·학생·상태를 보여 주고 날짜 선택 후에도 유지한다', async () => {
    const onChange = vi.fn(), onSubmit = vi.fn();
    render(<FieldForm initial="2026-12-05" showSchedule events={events} onChange={onChange} onSubmit={onSubmit} />);
    openCalendar();
    const selectedDay = day('2026년 12월 5일 (토)');
    const countId = selectedDay.getAttribute('aria-describedby');
    expect(countId).toBeTruthy();
    expect(countId.split(/\s+/).map(id => document.getElementById(id)?.textContent).join(' ')).toContain('2건');
    expect(schedule().textContent).toContain('민서 · 일반 수업');
    expect(schedule().textContent).toContain('10:00');
    expect(schedule().textContent).toContain('11:00');
    expect(schedule().textContent).toContain('완료');
    expect(schedule().textContent).toContain('도윤 · 특강 수업');
    expect(schedule().textContent).toContain('17:00');
    expect(schedule().textContent).toContain('예정');
    expect(schedule().textContent).not.toContain('지안 · 일반 수업');

    fireEvent.click(day('2026년 12월 6일 (일)'));
    expect(onChange).toHaveBeenCalledExactlyOnceWith('2026-12-06');
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    expect(calendar()).toBeTruthy();
    expect(schedule().textContent).toContain('지안 · 일반 수업');
    expect(schedule().textContent).toContain('14:00');
    expect(schedule().textContent).toContain('15:30');
    expect(schedule().textContent).not.toContain('민서 · 일반 수업');
    expect(onSubmit).not.toHaveBeenCalled();
    expect(within(schedule()).queryByRole('button')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(day('2026년 12월 6일 (일)')));
  });

  it('로딩과 실패를 수업 없음으로 오표시하지 않고 재시도 콜백만 실행한다', () => {
    const onRetrySchedule = vi.fn(), onChange = vi.fn();
    const view = render(<DatePickerField label={LABEL} value="2026-12-05" onChange={onChange}
      showSchedule events={[]} eventsLoading />);
    openCalendar();
    expect(within(schedule()).getByRole('status').textContent).toContain('수업 일정을 불러오고 있어요.');
    expect(schedule().textContent).not.toContain('등록된 수업이 없어요.');
    expect(within(schedule()).queryByRole('button', { name: '다시 시도', exact: true })).toBeNull();
    view.rerender(<DatePickerField label={LABEL} value="2026-12-05" onChange={onChange}
      showSchedule events={[]} eventsError="일정을 불러오지 못했어요" onRetrySchedule={onRetrySchedule} />);
    expect(within(schedule()).getByRole('status').textContent).toContain('수업 일정을 불러오지 못했어요.');
    expect(schedule().textContent).not.toContain('등록된 수업이 없어요.');
    fireEvent.click(within(schedule()).getByRole('button', { name: '다시 시도', exact: true }));
    expect(onRetrySchedule).toHaveBeenCalledOnce();
    expect(onChange).not.toHaveBeenCalled();
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
  });

  it('조회를 마친 선택일에 수업이 없을 때만 빈 시간표를 보여 준다', () => {
    render(<FieldForm initial="2026-12-07" showSchedule events={events} />);
    openCalendar();
    expect(schedule().textContent).toContain('등록된 수업이 없어요.');
    expect(schedule().textContent).not.toContain('민서 · 일반 수업');
    expect(schedule().textContent).not.toContain('지안 · 일반 수업');
  });

  it('다시 불러오는 중에는 이미 받은 시간표를 유지하고 새 빈 결과로 덮지 않는다', () => {
    render(<FieldForm initial="2026-12-05" showSchedule events={events} eventsRefreshing />);
    openCalendar();
    expect(schedule().textContent).toContain('민서 · 일반 수업');
    expect(schedule().textContent).toContain('도윤 · 특강 수업');
    expect(schedule().textContent).not.toContain('등록된 수업이 없어요.');
  });

  it('실제로 열린 월과 열림 상태를 알리며 달 이동이나 다시 그리기는 날짜를 저장하지 않는다', () => {
    const onVisibleMonthChange = vi.fn(), onOpenChange = vi.fn(), onChange = vi.fn();
    const props = { label: LABEL, value: '2026-12-05', onChange, showSchedule: true, events, onVisibleMonthChange, onOpenChange };
    const view = render(<DatePickerField {...props} />);
    onVisibleMonthChange.mockClear(); onOpenChange.mockClear();
    openCalendar();
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    expect(onVisibleMonthChange).toHaveBeenLastCalledWith('2026-12');
    fireEvent.click(within(calendar()).getByRole('button', { name: '다음 달', exact: true }));
    expect(onVisibleMonthChange).toHaveBeenLastCalledWith('2027-01');
    expect(onChange).not.toHaveBeenCalled();
    const calls = onVisibleMonthChange.mock.calls.length;
    view.rerender(<DatePickerField {...props} events={[...events]} />);
    expect(onVisibleMonthChange.mock.calls).toHaveLength(calls);
    fireEvent.click(trigger());
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('일정 모드도 지우기와 외부 값 변경을 구분하고 이전 날짜를 다시 저장하지 않는다', async () => {
    const onChange = vi.fn();
    render(<FieldForm initial="2026-12-05" showSchedule events={events} onChange={onChange} />);
    openCalendar();
    fireEvent.click(within(calendar()).getByRole('button', { name: '날짜 지우기', exact: true }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith('');
    await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
    cleanup(); onChange.mockClear();
    const view = render(<DatePickerField label={LABEL} value="2026-12-05" showSchedule events={events} onChange={onChange} />);
    openCalendar();
    view.rerender(<DatePickerField label={LABEL} value="2026-12-06" showSchedule events={events} onChange={onChange} />);
    await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
    expect(trigger().textContent).toBe('2026년 12월 6일 (일)');
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('한국 달력의 주말과 공휴일', () => {
  it('공휴일 자료의 확인 날짜와 서버 설정 안내를 표시하지 않는다', () => {
    render(<FieldForm initial="2026-12-07" />); openCalendar();
    expect(within(calendar()).queryByText('공휴일은 2026.11.29 확인한 자료예요.')).toBeNull();
    expect(calendar().textContent).not.toMatch(/KASI|SERVICE_KEY|not_configured/);
  });

  it('토요일은 파랑, 일요일과 평일 공휴일은 빨강으로 구분하고 휴일 이름을 설명한다', () => {
    render(<FieldForm initial="2026-12-07" />); openCalendar();
    expect(day('2026년 12월 5일 (토)').style.color).toBe('rgb(9, 88, 217)');
    expect(day('2026년 12월 6일 (일)').style.color).toBe('rgb(207, 19, 34)');
    const holiday = day('2026년 12월 25일 (금)');
    expect(holiday.style.color).toBe('rgb(207, 19, 34)');
    expect(holiday.title).toBe('성탄절');
    const description = holiday.getAttribute('aria-describedby').split(/\s+/)
      .map(id => document.getElementById(id)?.textContent).join(' ');
    expect(description).toContain('성탄절');
    expect(within(calendar()).getByRole('columnheader', { name: '토', exact: true }).style.color).toBe('rgb(9, 88, 217)');
    expect(within(calendar()).getByRole('columnheader', { name: '일', exact: true }).style.color).toBe('rgb(207, 19, 34)');
  });

  it('토요일과 겹치는 공휴일은 빨강이 우선이며 선택 원의 흰 글씨를 덮지 않는다', () => {
    const view = render(<DatePickerField label={LABEL} value="2026-06-05" />); openCalendar();
    expect(day('2026년 6월 6일 (토)').style.color).toBe('rgb(207, 19, 34)');
    fireEvent.click(trigger());
    view.rerender(<DatePickerField label={LABEL} value="2026-06-06" />); openCalendar();
    const selected = day('2026년 6월 6일 (토)');
    expect(selected.getAttribute('aria-pressed')).toBe('true');
    expect(selected.style.color).toBe('');
    expect(selected.querySelector('.text-card')).toBeTruthy();
    expect(within(selected).getByText('현충일', { exact: true })).toBeTruthy();
  });

  it('일정 모드에서 선택한 공휴일의 원은 흰 글씨를 유지하고 이름과 수업 건수를 함께 알린다', () => {
    render(<FieldForm initial="2026-12-25" showSchedule events={[
      { id: 'holiday-class', date: '2026-12-25', startTime: '10:00', endTime: '11:00', title: '성탄 특강', status: '예정' },
    ]} />); openCalendar();
    const selected = day('2026년 12월 25일 (금)');
    expect(selected.style.color).toBe('');
    expect(selected.querySelector('.text-card')).toBeTruthy();
    const description = selected.getAttribute('aria-describedby').split(/\s+/)
      .map(id => document.getElementById(id)?.textContent).join(' ');
    expect(description).toContain('수업 1건');
    expect(description).toContain('성탄절');
    expect(within(selected).getByText('성탄절', { exact: true })).toBeTruthy();
    expect(schedule().textContent).toContain('성탄 특강');
  });

  it('날짜 칸의 짧은 휴일명과 건수를 표시하고 원문 접근 설명과 키보드 동작을 보존한다', async () => {
    const onChange = vi.fn();
    render(<FieldForm initial="2026-05-25" showSchedule onChange={onChange} events={[
      { id: 'one', date: '2026-05-25', startTime: '10:00', endTime: '11:00', title: '민서', status: '예정' },
      { id: 'two', date: '2026-05-25', startTime: '14:00', endTime: '15:00', title: '지안', status: '예정' },
    ]} />); openCalendar();
    const selected = day('2026년 5월 25일 (월)');
    const name = within(selected).getByText('대체공휴일(부처님오신날)', { exact: true });
    expect(within(selected).getByText('대체휴일', { exact: true })).toBeTruthy();
    expect(selected.title).toBe('대체공휴일(부처님오신날)');
    expect(within(selected).getByText('2건', { exact: true })).toBeTruthy();
    expect(selected.getAttribute('aria-describedby').split(/\s+/)).toContain(name.id);
    fireEvent.keyDown(selected, { key: 'ArrowRight' });
    await waitFor(() => expect(document.activeElement).toBe(day('2026년 5월 26일 (화)')));
    fireEvent.keyDown(document.activeElement, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledExactlyOnceWith('2026-05-26');
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    expect(screen.getAllByText('대체공휴일(부처님오신날)', { exact: true })).toHaveLength(1);
  });

  it('공휴일 선택 후 달력이 접혀도 이름을 남기며 일반 날짜로 바꾸면 제거한다', () => {
    render(<FieldForm initial="2026-12-07" />); openCalendar();
    fireEvent.click(day('2026년 12월 25일 (금)'));
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByText('성탄절', { exact: true })).toBeTruthy();
    const description = trigger().getAttribute('aria-describedby').split(/\s+/)
      .map(id => document.getElementById(id)?.textContent).join(' ');
    expect(description).toContain('성탄절');
    openCalendar(); fireEvent.click(day('2026년 12월 24일 (목)'));
    expect(screen.queryByText('성탄절', { exact: true })).toBeNull();
  });

  it('지원하지 않는 연도는 주말만 표시한다는 사실을 안내하고 공휴일을 추정하지 않는다', () => {
    render(<FieldForm initial="2028-01-05" />); openCalendar();
    expect(within(calendar()).getByText('2028년 공휴일 자료가 없어요. 주말만 표시해요.')).toBeTruthy();
    const saturday = day('2028년 1월 1일 (토)');
    expect(saturday.style.color).toBe('rgb(9, 88, 217)');
    expect(saturday.title).toBe('');
    expect(day('2028년 1월 2일 (일)').style.color).toBe('rgb(207, 19, 34)');
  });
});

describe('한국 달력의 주말과 공휴일', () => {
  it('토요일은 파랑, 일요일과 평일 공휴일은 빨강으로 구분하고 휴일 이름을 설명한다', () => {
    render(<FieldForm initial="2026-12-07" />); openCalendar();
    expect(day('2026년 12월 5일 (토)').style.color).toBe('rgb(9, 88, 217)');
    expect(day('2026년 12월 6일 (일)').style.color).toBe('rgb(207, 19, 34)');
    const holiday = day('2026년 12월 25일 (금)');
    expect(holiday.style.color).toBe('rgb(207, 19, 34)');
    expect(holiday.title).toBe('성탄절');
    const description = holiday.getAttribute('aria-describedby').split(/\s+/)
      .map(id => document.getElementById(id)?.textContent).join(' ');
    expect(description).toContain('성탄절');
    expect(within(calendar()).getByRole('columnheader', { name: '토', exact: true }).style.color).toBe('rgb(9, 88, 217)');
    expect(within(calendar()).getByRole('columnheader', { name: '일', exact: true }).style.color).toBe('rgb(207, 19, 34)');
  });

  it('토요일과 겹치는 공휴일은 빨강이 우선이며 선택 원의 흰 글씨를 덮지 않는다', () => {
    const view = render(<DatePickerField label={LABEL} value="2026-06-05" />); openCalendar();
    expect(day('2026년 6월 6일 (토)').style.color).toBe('rgb(207, 19, 34)');
    fireEvent.click(trigger());
    view.rerender(<DatePickerField label={LABEL} value="2026-06-06" />); openCalendar();
    const selected = day('2026년 6월 6일 (토)');
    expect(selected.getAttribute('aria-pressed')).toBe('true');
    expect(selected.style.color).toBe('');
    expect(selected.querySelector('.text-card')).toBeTruthy();
    expect(within(selected).getByText('현충일', { exact: true })).toBeTruthy();
  });

  it('일정 모드에서 선택한 공휴일의 원은 흰 글씨를 유지하고 이름과 수업 건수를 함께 알린다', () => {
    render(<FieldForm initial="2026-12-25" showSchedule events={[
      { id: 'holiday-class', date: '2026-12-25', startTime: '10:00', endTime: '11:00', title: '성탄 특강', status: '예정' },
    ]} />); openCalendar();
    const selected = day('2026년 12월 25일 (금)');
    expect(selected.style.color).toBe('');
    expect(selected.querySelector('.text-card')).toBeTruthy();
    const description = selected.getAttribute('aria-describedby').split(/\s+/)
      .map(id => document.getElementById(id)?.textContent).join(' ');
    expect(description).toContain('수업 1건');
    expect(description).toContain('성탄절');
    expect(within(selected).getByText('성탄절', { exact: true })).toBeTruthy();
    expect(schedule().textContent).toContain('성탄 특강');
  });

  it('공휴일 선택 후 달력이 접혀도 이름을 남기며 일반 날짜로 바꾸면 제거한다', () => {
    render(<FieldForm initial="2026-12-07" />); openCalendar();
    fireEvent.click(day('2026년 12월 25일 (금)'));
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByText('성탄절', { exact: true })).toBeTruthy();
    const description = trigger().getAttribute('aria-describedby').split(/\s+/)
      .map(id => document.getElementById(id)?.textContent).join(' ');
    expect(description).toContain('성탄절');
    openCalendar(); fireEvent.click(day('2026년 12월 24일 (목)'));
    expect(screen.queryByText('성탄절', { exact: true })).toBeNull();
  });

  it('지원하지 않는 연도는 주말만 표시한다는 사실을 안내하고 공휴일을 추정하지 않는다', () => {
    render(<FieldForm initial="2028-01-05" />); openCalendar();
    expect(within(calendar()).getByText('2028년 공휴일 자료가 없어요. 주말만 표시해요.')).toBeTruthy();
    const saturday = day('2028년 1월 1일 (토)');
    expect(saturday.style.color).toBe('rgb(9, 88, 217)');
    expect(saturday.title).toBe('');
    expect(day('2028년 1월 2일 (일)').style.color).toBe('rgb(207, 19, 34)');
  });
});
