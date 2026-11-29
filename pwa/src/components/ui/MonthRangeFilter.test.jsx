import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import MonthRangeFilter, { filterByMonthRange } from './MonthRangeFilter.jsx';

afterEach(cleanup);
describe('기간 필터', () => {
  it('아직 고르지 않은 기간은 데이터의 전체 범위 대신 전체 기간으로 표시한다', () => {
    render(<MonthRangeFilter years={['2026']} value={{ sy: '', sm: '', ey: '', em: '' }} onChange={() => {}} />);
    expect(screen.getByRole('button', { name: '기간 선택, 전체 기간' })).toBeTruthy();
  });
  it('시작·종료를 고르는 동안 적용 전 목록 조건을 바꾸지 않고 적용 때 정규화한다', () => {
    const onChange = vi.fn();
    render(<MonthRangeFilter years={['2025', '2026']} value={{ sy: '2026', sm: '03', ey: '2026', em: '11' }} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /기간 선택/ }));
    fireEvent.change(screen.getByLabelText('시작 월'), { target: { value: '2026-12' } });
    fireEvent.change(screen.getByLabelText('종료 월'), { target: { value: '2025-02' } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '적용', exact: true }));
    expect(onChange).toHaveBeenCalledWith({ sy: '2025', sm: '02', ey: '2026', em: '12' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('닫으면 임시 선택을 버리고 다시 열 때 현재 조건을 보여준다', () => {
    const onChange = vi.fn();
    render(<MonthRangeFilter years={['2026']} value={{ sy: '2026', sm: '03', ey: '2026', em: '11' }} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /기간 선택/ }));
    fireEvent.change(screen.getByLabelText('시작 월'), { target: { value: '2026-05' } });
    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    fireEvent.click(screen.getByRole('button', { name: /기간 선택/ }));
    expect(screen.getByLabelText('시작 월').value).toBe('2026-03');
    expect(onChange).not.toHaveBeenCalled();
  });
  it('종료 월의 마지막 날까지 포함하고 날짜가 없는 자료는 제외한다', () => {
    const items = [{ date: '2026-02-28' }, { date: '2026-03-31' }, { date: '2026-04-01' }, {}];
    expect(filterByMonthRange(items, row => row.date, { sm: '03', em: '03' }, ['2026'])).toEqual([{ date: '2026-03-31' }]);
  });
});
