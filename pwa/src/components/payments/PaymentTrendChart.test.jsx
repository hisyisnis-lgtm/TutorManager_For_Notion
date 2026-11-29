import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import PaymentTrendChart from './PaymentTrendChart.jsx';

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-25T03:00:00Z')); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('결제 추이의 음수 월과 조회', () => {
  it('환불로 월 수입이 음수여도 점은 차트 안에 표시한다', () => {
    const { container } = render(<PaymentTrendChart payments={[{ paymentDate: '2026-11-05', actualAmount: 0, refundAmount: 100000 }]} />);
    expect(screen.getByRole('button', { name: '11월 -10만원 보기' })).toBeTruthy();
    container.querySelectorAll('circle').forEach(point => {
      const y = Number(point.getAttribute('cy'));
      expect(y).toBeGreaterThanOrEqual(24);
      expect(y).toBeLessThanOrEqual(102);
    });
  });

  it('합계가 0이어도 서로 다른 월의 결제와 환불이 있으면 그래프를 유지하고 키보드로 월을 조회한다', () => {
    render(<PaymentTrendChart payments={[
      { paymentDate: '2026-10-05', actualAmount: 100000 },
      { paymentDate: '2026-11-05', actualAmount: 0, refundAmount: 100000 },
    ]} />);
    expect(screen.queryByText('최근 6개월 결제 내역이 없습니다.')).toBeNull();
    const october = screen.getByRole('button', { name: '10월 10만원 보기' });
    fireEvent.keyDown(october, { key: 'Enter' });
    expect(october.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('10월 10만원')).toBeTruthy();
  });
});
