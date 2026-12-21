import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import PaymentsPage from './PaymentsPage.jsx';
import PaymentFormPage from './PaymentFormPage.jsx';
import { checkSpecialPaymentSetup, createPayment, fetchPaymentsPage, updatePayment } from '../api/payments.js';
import { getPage } from '../api/notionClient.js';
import { setAuth } from '../api/authUtils.js';
import { notifyAuthChange } from '../api/authState.js';
import { fixtureSession } from '../api/authFixtures.js';

const fixture = vi.hoisted(() => ({ data: null }));
vi.mock('../context/DataContext.jsx', () => ({ useData: () => fixture.data }));
vi.mock('../api/payments.js', async importOriginal => ({ ...await importOriginal(),
  fetchPaymentsPage: vi.fn(), checkSpecialPaymentSetup: vi.fn(), createPayment: vi.fn(), updatePayment: vi.fn(),
}));
vi.mock('../api/notionClient.js', () => ({ getPage: vi.fn(), queryAll: vi.fn(async () => []), queryPage: vi.fn(),
  getDatabase: vi.fn(), createPage: vi.fn(), updatePage: vi.fn(), deletePage: vi.fn(),
}));
vi.mock('../api/specialClasses.js', () => ({ resolveSpecialClass: vi.fn(), checkSpecialClassSetup: vi.fn() }));
vi.mock('../components/payments/PaymentTrendChart.jsx', () => ({ default: () => <div>결제 추이</div> }));
vi.mock('../components/payments/IncomeSummary.jsx', async () => ({ default: (await import('react')).forwardRef(function Summary(_props, _ref) { return <div>수입 요약</div>; }) }));
vi.mock('../components/payments/SpecialClassPicker.jsx', () => ({ default: () => <input aria-label="특강 선택" readOnly value="" /> }));
vi.mock('../components/ui/SelectField.jsx', () => ({ default: ({ options, value, onChange, placeholder }) =>
  <select aria-label={placeholder} value={value || ''} onChange={event => onChange(event.target.value)}>
    <option value="">{placeholder}</option>{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
  </select>,
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

let router;
function show() {
  router = createMemoryRouter([
    { path: '/payments', element: <PaymentsPage /> },
    { path: '/payments/new', element: <PaymentFormPage /> },
  ], { initialEntries: ['/payments'] });
  render(<RouterProvider router={router} />);
}
beforeEach(() => {
  vi.clearAllMocks(); localStorage.clear(); sessionStorage.clear(); setAuth(fixtureSession());
  fixture.data = {
    students: [{ id: 'student', name: '기존 학생', status: '수강중' }], studentsReady: true,
    classTypes: [{ id: 'regular', title: '1:1 중국어', unitPrice: 50000, duration: 60 },
      ...['특강', '교재·자료', '행사', '기타'].map((classType, index) => ({ id: `one-off-${index}`, title: `${classType} 항목`, classType, unitPrice: 10000, duration: 0 }))],
    studentNameMap: { student: '기존 학생' }, classTypeMap: {}, discounts: [], refresh: vi.fn(),
  };
  fetchPaymentsPage.mockResolvedValue({ results: [], has_more: false, next_cursor: null });
  checkSpecialPaymentSetup.mockResolvedValue(true);
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('운영 네트워크 요청 금지'); }));
});
afterEach(() => {
  cleanup(); router?.dispose(); localStorage.clear(); sessionStorage.clear(); notifyAuthChange(); vi.unstubAllGlobals();
});

describe('결제 목록에서 종류 선택 후 입력 폼 진입', () => {
  it('추가 FAB는 목록 위 시트만 열고 닫기·Escape는 이동하거나 저장하지 않는다', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: '결제 추가', exact: true }));
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).getByRole('button', { name: '수업료 결제', exact: true })).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: '일회성 결제', exact: true })).toBeTruthy();
    expect(router.state.location.pathname).toBe('/payments');
    expect(router.state.location.state).toBeNull();
    fireEvent.click(within(sheet).getByRole('button', { name: '닫기', exact: true }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(router.state.location.pathname).toBe('/payments');
    fireEvent.click(screen.getByRole('button', { name: '결제 추가', exact: true }));
    fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(router.state.location.pathname).toBe('/payments');
    expect(getPage).not.toHaveBeenCalled(); expect(checkSpecialPaymentSetup).not.toHaveBeenCalled();
    expect(createPayment).not.toHaveBeenCalled(); expect(updatePayment).not.toHaveBeenCalled();
  });

  it.each([{ kind: 'regular', label: '수업료 결제' }, { kind: 'special', label: '일회성 결제' }])('$label 선택은 종류 state를 전달하고 선택 단계를 반복하지 않는다', async ({ kind, label }) => {
    show(); fireEvent.click(screen.getByRole('button', { name: '결제 추가', exact: true }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: label, exact: true }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/payments/new'));
    expect(router.state.location.state).toEqual({ paymentKind: kind });
    expect(router.state.historyAction).toBe('PUSH');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: '수업료 결제', exact: true })).toBeNull();
    expect(screen.queryByRole('button', { name: '일회성 결제', exact: true })).toBeNull();
    expect(screen.getByText(label, { selector: 'span', exact: true })).toBeTruthy();
    expect(screen.getByRole('button', { name: '변경', exact: true })).toBeTruthy();
    if (kind === 'regular') {
      const classTypeSelect = screen.getByLabelText('선택하세요');
      expect(within(classTypeSelect).getAllByRole('option').map(option => option.textContent)).toEqual(['선택하세요', '1:1 중국어 (50,000원)']);
      expect(checkSpecialPaymentSetup).not.toHaveBeenCalled();
    } else {
      expect(screen.getByLabelText('항목 종류 선택')).toBeTruthy();
      expect(screen.queryByLabelText('특강 선택')).toBeNull();
      await waitFor(() => expect(checkSpecialPaymentSetup).toHaveBeenCalled());
    }
    expect(getPage).not.toHaveBeenCalled(); expect(createPayment).not.toHaveBeenCalled(); expect(updatePayment).not.toHaveBeenCalled();
  });
});
