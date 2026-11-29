import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { fetchPaymentsPage } from '../api/payments.js';
import { setAuth } from '../api/authUtils.js';
import { notifyAuthChange } from '../api/authState.js';
import { fixtureSession } from '../api/authFixtures.js';
import PaymentsPage from './PaymentsPage.jsx';

vi.mock('../api/payments.js', async importOriginal => ({ ...await importOriginal(), fetchPaymentsPage: vi.fn(), parsePayment: payment => payment }));
vi.mock('../api/notionClient.js', () => ({ queryAll: vi.fn(async () => []), queryPage: vi.fn(), getDatabase: vi.fn(), createPage: vi.fn(), updatePage: vi.fn() }));
vi.mock('../components/payments/PaymentTrendChart.jsx', () => ({ default: () => <div>결제 추이</div> }));
vi.mock('../components/payments/IncomeSummary.jsx', async () => ({ default: (await import('react')).forwardRef(function Summary(_props, _ref) { return <div>수입 요약</div>; }) }));
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));
const fixture = vi.hoisted(() => ({ data: null }));
vi.mock('../context/DataContext.jsx', () => ({ useData: () => fixture.data }));

const payment = (id, guestName = id) => ({ id, guestName, note: '', studentIds: [], classTypeId: '',
  paymentKind: 'special', specialName: '여행 회화 특강', specialDate: '2026-11-30', flatAmount: 120000,
  actualAmount: 120000, unpaid: 0, refundAmount: 0, sessionCount: 0, paymentDate: '2026-11-26', paymentStatus: '완료' });
const page = (results, next = null) => ({ results, has_more: !!next, next_cursor: next });
let router;
function show() {
  router = createMemoryRouter([{ path: '/payments', element: <PaymentsPage /> }], { initialEntries: ['/payments'] });
  render(<RouterProvider router={router} />);
}
const input = () => screen.getByRole('textbox', { name: '이름·결제 항목명 검색' });
beforeEach(() => {
  vi.clearAllMocks(); localStorage.clear(); sessionStorage.clear(); setAuth(fixtureSession());
  fixture.data = { students: [{ id: 'one', name: '도윤', status: '수강중' }, { id: 'two', name: '도하', status: '수강중' }],
    studentsReady: true, classTypes: [], studentNameMap: { one: '도윤', two: '도하' }, classTypeMap: {} };
  fetchPaymentsPage.mockResolvedValue(page([payment('all', '전체 결제')]));
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Non-mocked network denied'); }));
});
afterEach(() => { cleanup(); router?.dispose(); localStorage.clear(); sessionStorage.clear(); notifyAuthChange(); vi.unstubAllGlobals(); });

describe('결제 직접 검색과 학생 선택', () => {
  it('학생 추천이 없어도 debounce 후 직접 입력한 참가자·특강명으로 서버 결제를 검색한다', async () => {
    show();
    await screen.findByRole('link', { name: /전체 결제/ });
    fetchPaymentsPage.mockResolvedValue(page([payment('guest', '미등록 참가자')]));
    fireEvent.focus(input());
    fireEvent.change(input(), { target: { value: '여행' } });
    expect(fetchPaymentsPage).toHaveBeenCalledOnce();
    expect(screen.queryByText('검색 결과 없음')).toBeNull();
    await screen.findByRole('link', { name: /미등록 참가자/ });
    expect(fetchPaymentsPage).toHaveBeenLastCalledWith(expect.objectContaining({ search: '여행', matchingStudentIds: [], cursor: null }));
  });

  it('같은 입력에 맞는 학생을 모두 직접 검색 조건에 담고 기존 학생 선택은 단일 관계로 유지한다', async () => {
    show();
    await screen.findByRole('link', { name: /전체 결제/ });
    fireEvent.focus(input());
    fireEvent.change(input(), { target: { value: '도' } });
    await waitFor(() => expect(fetchPaymentsPage).toHaveBeenLastCalledWith(expect.objectContaining({ search: '도', matchingStudentIds: ['one', 'two'] })));
    fireEvent.click(screen.getByRole('button', { name: /도윤\s*수강중/ }));
    await waitFor(() => expect(fetchPaymentsPage).toHaveBeenLastCalledWith(expect.objectContaining({ studentId: 'one', search: undefined, matchingStudentIds: [] })));
    expect(input().value).toBe('도윤');
    fireEvent.click(screen.getByRole('button', { name: '검색어 지우기' }));
    await waitFor(() => expect(fetchPaymentsPage).toHaveBeenLastCalledWith(expect.objectContaining({ studentId: undefined, search: undefined, cursor: null })));
  });

  it('더 보기에도 같은 직접 검색 조건을 보내고 조회 순서대로 결과를 붙인다', async () => {
    fetchPaymentsPage.mockImplementation(async options => options.search
      ? options.cursor ? page([payment('second', '두 번째 참가자')]) : page([payment('first', '첫 번째 참가자')], 'next')
      : page([]));
    show();
    fireEvent.change(input(), { target: { value: '여행' } });
    await screen.findByRole('link', { name: /첫 번째 참가자/ });
    fireEvent.click(screen.getByRole('button', { name: '더 보기' }));
    await screen.findByRole('link', { name: /두 번째 참가자/ });
    expect(fetchPaymentsPage).toHaveBeenLastCalledWith(expect.objectContaining({ search: '여행', matchingStudentIds: [], cursor: 'next' }));
    expect(screen.getAllByRole('listitem').map(item => item.querySelector('a')?.getAttribute('href'))).toEqual(['/payments/first', '/payments/second']);
  });

  it('이전 검색의 더 보기 응답은 새 검색 결과에 섞이지 않는다', async () => {
    let finishOld;
    fetchPaymentsPage.mockImplementation(options => {
      if (options.cursor) return new Promise(resolve => { finishOld = resolve; });
      return Promise.resolve(options.search === '여행' ? page([payment('old', '이전 참가자')], 'next')
        : options.search === '문화' ? page([payment('new', '새 참가자')]) : page([]));
    });
    show();
    fireEvent.change(input(), { target: { value: '여행' } });
    await screen.findByRole('link', { name: /이전 참가자/ });
    fireEvent.click(screen.getByRole('button', { name: '더 보기' }));
    fireEvent.change(input(), { target: { value: '문화' } });
    await screen.findByRole('link', { name: /새 참가자/ });
    await act(async () => finishOld(page([payment('late', '늦은 참가자')])));
    expect(screen.queryByRole('link', { name: /늦은 참가자|이전 참가자/ })).toBeNull();
    expect(screen.getByRole('link', { name: /새 참가자/ })).toBeTruthy();
  });

  it('학생 목록 준비 전에는 관계 검색을 누락한 부분 결과를 요청하지 않는다', async () => {
    fixture.data = { ...fixture.data, students: [], studentsReady: false };
    show();
    await screen.findByRole('link', { name: /전체 결제/ });
    fireEvent.change(input(), { target: { value: '도' } });
    await act(async () => new Promise(resolve => setTimeout(resolve, 350)));
    expect(fetchPaymentsPage).toHaveBeenCalledOnce();
    fixture.data = { ...fixture.data, students: [{ id: 'one', name: '도윤' }], studentsReady: true };
    await act(async () => router.revalidate());
    // Router revalidation만으로 context fixture가 렌더되지 않으므로 입력 상태를 갱신한다.
    fireEvent.focus(input());
    await waitFor(() => expect(fetchPaymentsPage).toHaveBeenLastCalledWith(expect.objectContaining({ search: '도', matchingStudentIds: ['one'] })));
  });

  it('실제 서버 결과가 비었을 때만 공통 검색 빈 상태를 표시한다', async () => {
    show();
    await screen.findByRole('link', { name: /전체 결제/ });
    fetchPaymentsPage.mockResolvedValue(page([]));
    fireEvent.change(input(), { target: { value: '없는 특강' } });
    expect(screen.queryByText('검색 결과가 없어요')).toBeNull();
    await screen.findByText('검색 결과가 없어요');
    expect(screen.getByText('다른 이름이나 결제 항목명으로 검색해 보세요.')).toBeTruthy();
    expect(screen.queryByText('검색 결과 없음')).toBeNull();
  });
});
