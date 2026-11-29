import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ClassDatePickerField from './ClassDatePickerField.jsx';
import DatePickerField from '../ui/DatePickerField.jsx';
import useClassMonthSchedule from '../../hooks/useClassMonthSchedule.js';

vi.mock('../ui/DatePickerField.jsx', () => ({ default: vi.fn(() => null) }));
vi.mock('../../hooks/useClassMonthSchedule.js', () => ({ default: vi.fn() }));
vi.mock('../../context/DataContext.jsx', () => ({ useData: () => ({
  studentNameMap: { a: '민서', b: '지안' },
  classTypeMap: { regular: { title: '1:1 중국어', classType: '일반' }, special: { title: '2026.12.12 · 발음 집중', classType: '특강' } },
}) }));
const resource = data => ({ data, loading: false, refreshing: false, error: null, refreshError: null, refresh: vi.fn() });
const props = () => DatePickerField.mock.lastCall[0];

beforeEach(() => { vi.clearAllMocks(); useClassMonthSchedule.mockReturnValue(resource([])); });
afterEach(cleanup);

describe('수업 일정이 있는 날짜 필드', () => {
  it('KST 새벽 수업을 실제 날짜로 배치하고 학생명·특강 주제·시간·상태를 읽기전용으로 전달한다', () => {
    useClassMonthSchedule.mockReturnValue(resource([
      { id: 'r', datetime: '2026-12-11T15:30:00Z', duration: '60', classTypeId: 'regular', studentIds: ['a', 'b'], status: '🔵 예정' },
      { id: 's', datetime: '2026-12-12T10:30:00+09:00', endTime: '2026-12-12T12:00:00+09:00', classTypeId: 'special', title: '2026.12.12 · 발음 집중', notes: '🚫 취소', status: '🔵 예정' },
    ]));
    render(<ClassDatePickerField label="특강 날짜" value="2026-12-12" />);
    expect(props().events).toEqual([
      { id: 'r', date: '2026-12-12', startTime: '00:30', endTime: '01:30', title: '민서, 지안', status: '예정' },
      { id: 's', date: '2026-12-12', startTime: '10:30', endTime: '12:00', title: '발음 집중', status: '취소' },
    ]);
    expect(props().showSchedule).toBe(true);
  });
  it('열릴 때 월 조회를 활성화하고 월 이동을 전달하며 닫으면 요청을 멈춘다', () => {
    const changed = vi.fn(), opened = vi.fn();
    render(<ClassDatePickerField value="2026-12-12" onVisibleMonthChange={changed} onOpenChange={opened} />);
    expect(useClassMonthSchedule).toHaveBeenLastCalledWith('2026-12', false);
    act(() => props().onOpenChange(true));
    expect(useClassMonthSchedule).toHaveBeenLastCalledWith('2026-12', true);
    act(() => props().onVisibleMonthChange('2027-01'));
    expect(useClassMonthSchedule).toHaveBeenLastCalledWith('2027-01', true);
    expect(changed).toHaveBeenCalledWith('2027-01');
    act(() => props().onOpenChange(false));
    expect(useClassMonthSchedule).toHaveBeenLastCalledWith('2027-01', false);
    expect(opened.mock.calls).toEqual([[true], [false]]);
  });
  it('첫 조회와 빈 캐시 재확인 중에는 수업 없음으로 표시하지 않고 갱신 오류·재시도를 전달한다', () => {
    useClassMonthSchedule.mockReturnValue({ ...resource([]), refreshing: true });
    const view = render(<ClassDatePickerField value="2026-12-12" />);
    act(() => props().onOpenChange(true));
    expect(props().eventsLoading).toBe(true);
    const failed = { ...resource([]), refreshError: '조회 제한' };
    useClassMonthSchedule.mockReturnValue(failed);
    view.rerender(<ClassDatePickerField value="2026-12-12" />);
    expect(props().eventsError).toBe('조회 제한');
    expect(props().onRetrySchedule).toBe(failed.refresh);
  });
  it('날짜의 ISO 값·지우기·disabled 계약을 그대로 유지한다', () => {
    const change = vi.fn();
    render(<ClassDatePickerField value="2026-12-12" onChange={change} disabled clearable={false} />);
    expect(props().value).toBe('2026-12-12');
    expect(props().disabled).toBe(true);
    expect(props().clearable).toBe(false);
    props().onChange('2026-12-13');
    expect(change).toHaveBeenCalledWith('2026-12-13');
  });
});
