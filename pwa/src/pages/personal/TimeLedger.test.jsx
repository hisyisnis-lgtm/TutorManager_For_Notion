import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import TimeLedger from './TimeLedger.jsx';

const ledger = (extra = {}) => ({ version: 1, status: 'matched', issues: [], asOf: '2026-09-10T00:00:00Z',
  summary: { creditedHours: 2, completedHours: 1, scheduledHours: 2, availableHours: -1, remainingHours: 1, differenceHours: 0 },
  rows: [], ...extra });
afterEach(cleanup);
describe('학생 시간 내역', () => {
  it('남은 시간과 예정 수업만 보여주고 내부 예약 가능 시간이 음수여도 별도 경고하지 않는다', () => {
    render(<TimeLedger ledger={ledger()} />);
    expect(screen.getByText('남은 수업 시간(예정 포함)')).toBeTruthy();
    expect(screen.getByText('예정 수업')).toBeTruthy();
    expect(screen.queryByText(/예약 가능/)).toBeNull();
    expect(screen.queryByText('-1시간')).toBeNull();
    expect(screen.queryByText(/반영된 충전보다 수업 시간이 많아요/)).toBeNull();
    expect(screen.getByText('아직 등록된 시간 내역이 없어요.')).toBeTruthy();
  });
  it('실제 남은 수업 시간이 음수인 경우에는 숫자와 확인 안내를 유지한다', () => {
    render(<TimeLedger ledger={ledger({ summary: { creditedHours: 2, completedHours: 2.5, scheduledHours: 2,
      availableHours: -2.5, remainingHours: -0.5, differenceHours: 0 } })} />);
    expect(screen.getByText('-0.5시간')).toBeTruthy();
    expect(screen.getByText(/반영된 충전보다 수업 시간이 많아요/)).toBeTruthy();
    expect(screen.queryByText('-2.5시간')).toBeNull();
  });
  it('실패·누락은 정상 빈 기록이나 0시간으로 보이지 않는다', () => {
    const { rerender } = render(<TimeLedger />);
    expect(screen.getByText(/시간 내역을 아직 확인하지 못했어요/)).toBeTruthy();
    expect(screen.queryByText('아직 등록된 시간 내역이 없어요.')).toBeNull();
    rerender(<TimeLedger ledger={ledger({ status: 'needs_review', issues: ['totals_unconfirmed'], summary: { availableHours: null, remainingHours: null, scheduledHours: null, creditedHours: null, completedHours: null } })} />);
    expect(screen.getByText('기록 확인이 필요해요')).toBeTruthy();
    expect(screen.getAllByText('확인 필요')).toHaveLength(2);
    expect(screen.queryByText('0시간')).toBeNull();
  });
  it('미납·환불·기록 차이·미등록 날짜를 구분하고 임의 이월을 만들지 않는다', () => {
    render(<TimeLedger ledger={ledger({ status: 'needs_review', issues: ['usage_mismatch', 'missing_dates'],
      summary: { ...ledger().summary, differenceHours: 2 }, rows: [
        { id: 'pending', kind: 'payment', date: null, hours: 3, effectiveHours: 0, reductionHours: 3, reductionKind: 'unreflected' },
        { id: 'refund', kind: 'payment', date: '2026-09-01', hours: 10, effectiveHours: 4, reductionHours: 6, reductionKind: 'refund', refundDate: '2026-09-09' },
        { id: 'cancel', kind: 'class', date: '2026-09-09', hours: 0, exemption: 'cancelled', state: 'used' },
      ] })} />);
    expect(screen.getByText(/반영 대기 3시간/)).toBeTruthy();
    expect(screen.getByText(/환불로 줄어든 시간 6시간/)).toBeTruthy();
    expect(screen.getByText('날짜 미등록')).toBeTruthy();
    expect(screen.getByText(/수업 기록과 사용 합계에 2시간 차이/)).toBeTruthy();
    expect(screen.queryByText(/반영된 충전보다 수업 시간이 많아요/)).toBeNull();
    expect(screen.getByText('차감되지 않은 수업이에요.')).toBeTruthy();
    expect(screen.queryByText(/이월/)).toBeNull();
  });
  it('이전 기록 더 보기는 표시만 늘리고 총합을 바꾸지 않는다', () => {
    render(<TimeLedger ledger={ledger({ rows: Array.from({ length: 12 }, (_, i) => ({ id: String(i), kind: 'class', date: '2026-09-09', hours: 1, state: 'used' })) })} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(10);
    fireEvent.click(screen.getByRole('button', { name: '이전 기록 더 보기 (2건)' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(12);
    expect(screen.queryByRole('button', { name: /이전 기록 더 보기/ })).toBeNull();
    expect(within(screen.getByText('남은 수업 시간(예정 포함)').parentElement).getByText('1시간')).toBeTruthy();
  });
});
