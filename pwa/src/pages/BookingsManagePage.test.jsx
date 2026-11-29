import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import BookingsManagePage from './BookingsManagePage.jsx';
import { createBlockedDate, deleteBlockedDate } from '../api/bookingApi.js';

const fixture = vi.hoisted(() => ({ rows: [], refresh: vi.fn() }));
vi.mock('../hooks/useCachedResource.js', () => ({ useCachedResource: () => ({ data: fixture.rows, loading: false, error: null, refresh: fixture.refresh }) }));
vi.mock('../api/bookingApi.js', () => ({ fetchBlockedDates: vi.fn(), createBlockedDate: vi.fn(), deleteBlockedDate: vi.fn() }));
beforeEach(() => { fixture.rows = []; vi.clearAllMocks(); createBlockedDate.mockResolvedValue({}); });
afterEach(cleanup);

describe('휴무·불가 시간 편집', () => {
  it('반복 요일과 차단 시간을 선택해 기존 저장 계약으로 넘긴다', async () => {
    render(<MemoryRouter><BookingsManagePage /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: '+ 추가' }));
    fireEvent.click(screen.getByRole('tab', { name: '반복' }));
    fireEvent.click(screen.getByRole('button', { name: '월', exact: true }));
    fireEvent.click(screen.getByRole('button', { name: '토', exact: true }));
    fireEvent.click(screen.getByRole('button', { name: '08:00', exact: true }));
    fireEvent.click(screen.getByRole('button', { name: '저장', exact: true }));
    await waitFor(() => expect(createBlockedDate).toHaveBeenCalledWith({ type: '반복', days: ['월', '토'], start: undefined, end: undefined, memo: undefined, blockedTimes: ['08:00'] }));
    expect(fixture.refresh).toHaveBeenCalled();
  });
  it('삭제 확인을 취소하면 기존 항목을 보존한다', () => {
    fixture.rows = [{ id: 'block', type: '일회성', start: '2026-11-25', end: '', days: [], blockedTimes: [], memo: '개인 일정' }];
    render(<MemoryRouter><BookingsManagePage /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: '삭제', exact: true }));
    fireEvent.click(screen.getByRole('button', { name: '취소', exact: true }));
    expect(deleteBlockedDate).not.toHaveBeenCalled();
    expect(screen.getByText('개인 일정')).toBeTruthy();
  });
});
