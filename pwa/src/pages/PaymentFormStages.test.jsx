import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, Outlet, useLocation, useNavigationType } from 'react-router-dom';
import PaymentFormPage from './PaymentFormPage.jsx';
import { checkSpecialPaymentSetup, createPayment, updatePayment } from '../api/payments.js';
import { resolveSpecialClass } from '../api/specialClasses.js';
import { getPage } from '../api/notionClient.js';

const state = vi.hoisted(() => ({ refresh: vi.fn(), draftName: '현장 특강', catalog: [
  { id: 'catalog1', name: '발음 특강', date: '2026-12-05', amount: 40000, itemKind: '특강', active: true },
] }));
vi.mock('../context/DataContext.jsx', () => ({ useData: () => ({
  students: [{ id: 'student', name: '기존 학생', phone: '010-1111-2222' }, { id: 'student-no-phone', name: '연락처 없는 학생', phone: '' }],
  classTypes: [{ id: 'regular', title: '1:1 중국어', unitPrice: 50000, duration: 60 },
    { id: 'fixed', title: '원데이클래스', unitPrice: 60000, duration: 90 },
    { id: 'day50', title: '🔥원데이클래스', classType: '1:1', unitPrice: 50000, duration: 60 },
    { id: 'day70', title: '🔥원데이클래스 (7만원)', classType: '1:1', unitPrice: 70000, duration: 60 },
    { id: 'group', title: '온라인그룹수업', unitPrice: 0, duration: 60 }],
  discounts: [], refresh: state.refresh,
}) }));
vi.mock('../api/notionClient.js', () => ({ getPage: vi.fn(), getDatabase: vi.fn(), createPage: vi.fn(), updatePage: vi.fn(), deletePage: vi.fn(), queryAll: vi.fn(), queryPage: vi.fn() }));
vi.mock('../api/payments.js', async importOriginal => ({ ...await importOriginal(), checkSpecialPaymentSetup: vi.fn(), createPayment: vi.fn(), updatePayment: vi.fn() }));
vi.mock('../api/specialClasses.js', () => ({ resolveSpecialClass: vi.fn(), checkSpecialClassSetup: vi.fn() }));
vi.mock('../hooks/useCachedResource.js', () => ({ invalidateCache: vi.fn() }));
// Preserve the form's date/state contract without repeating the calendar's interaction tests here.
vi.mock('../components/classes/ClassDatePickerField.jsx', () => ({ default: ({ value, onChange, label = '날짜', disabled, id, min, max }) =>
  <input id={id} type="date" aria-label={label} value={value || ''} disabled={disabled} min={min} max={max}
    onChange={event => onChange(event.target.value)} /> }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('../components/ui/SelectField.jsx', () => ({ default: ({ options, value, onChange, placeholder }) =>
  <select aria-label={placeholder} value={value || ''} onChange={event => onChange(event.target.value)}>
    <option value="">{placeholder}</option>{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
  </select> }));
vi.mock('../components/payments/SpecialClassPicker.jsx', () => ({ default: ({ value, onChange, onPendingChange, legacyName, draftName, resolvedItem, onSwitchToTuition }) => {
  const options = resolvedItem && !state.catalog.some(item => item.id === resolvedItem.id) ? [...state.catalog, resolvedItem] : state.catalog;
  return <div>
    <select aria-label="결제 항목 선택" value={value || ''} onChange={event => onChange(options.find(item => item.id === event.target.value), { reason: 'select' })}>
      <option value="">{legacyName || draftName || '결제 항목 선택'}</option>{options.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>
    {onSwitchToTuition && <button type="button" onClick={onSwitchToTuition}>수업료 결제로 전환</button>}
    <output aria-label="확정 결제 항목명">{legacyName || draftName}</output>
    <button type="button" onClick={() => { onPendingChange?.(false); onChange({ name: state.draftName }, { reason: 'draft' }); }}>새 이름 확정</button>
  </div>;
} }));

const resolved = { id: 'created-catalog', name: '2026.12.05 · 현장 특강', topic: '현장 특강', date: '2026-12-05', amount: 50000, itemKind: '특강', active: true };
const change = (label, value) => fireEvent.change(screen.getByLabelText(label, { exact: true }), { target: { value } });
const cash = () => screen.queryByPlaceholderText('실제로 받은 금액');
const time = () => screen.queryByPlaceholderText('예: 8 (60분 수업 8회분)');
const paymentForm = () => document.querySelector('form');
function RouteStatus() {
  const location = useLocation(), action = useNavigationType();
  return <output aria-label="현재 경로">{location.pathname} {action}</output>;
}
let router;
function open(path = '/payments/new', routeState = { paymentKind: 'regular' }) {
  router = createMemoryRouter([{ element: <><RouteStatus /><Outlet /></>, children: [
    { path: '/payments', element: <p>결제 목록 도착</p> },
    { path: '/payments/new', element: <PaymentFormPage /> },
    { path: '/payments/:id/edit', element: <PaymentFormPage /> },
  ] }], { initialEntries: ['/payments', routeState === null ? path : { pathname: path, state: routeState }] });
  render(<RouterProvider router={router} />);
}

it('결제 작성 중 뒤로가기는 내용을 유지하거나 확인 후 나간다', async () => {
  open();
  change('선택하세요', 'regular');
  fireEvent.click(screen.getByRole('button', { name: '뒤로가기' }));
  let dialog = await screen.findByRole('dialog', { name: '작성 중인 내용을 두고 나갈까요?' });
  fireEvent.click(within(dialog).getByRole('button', { name: '계속 작성' }));
  expect(screen.getByLabelText('선택하세요').value).toBe('regular');
  fireEvent.click(screen.getByRole('button', { name: '뒤로가기' }));
  dialog = await screen.findByRole('dialog', { name: '작성 중인 내용을 두고 나갈까요?' });
  fireEvent.click(within(dialog).getByRole('button', { name: '나가기' }));
  expect(await screen.findByText('결제 목록 도착')).toBeTruthy();
  expect(createPayment).not.toHaveBeenCalled();
});
function chooseKind(kind) {
  if (!screen.queryByRole('dialog')) fireEvent.click(screen.getByRole('button', { name: '변경', exact: true }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: kind === 'special' ? '일회성 결제' : '수업료 결제', exact: true }));
}
async function specialDraft(itemKind = '특강') {
  chooseKind('special');
  await waitFor(() => expect(checkSpecialPaymentSetup).toHaveBeenCalled());
  if (!itemKind) return;
  change('항목 종류 선택', itemKind);
  if (itemKind === '특강') change('특강 날짜', '2026-12-05');
  fireEvent.click(screen.getByRole('button', { name: '새 이름 확정' }));
}
function participant() { change('이름', '참가자'); change('연락처', '010-1234-5678'); }
function amounts(fee = '50000', received = fee) {
  change('결제 항목 금액', fee);
  fireEvent.change(cash(), { target: { value: received } });
}
const receipt = ({ special = false, linked = true, received = 0, method = '카드' } = {}) => ({ id: 'receipt', properties: {
  타이틀: { title: [{ plain_text: special ? '참가자' : '기존 수납 기록' }] }, 메모: { rich_text: [{ plain_text: '보존할 메모' }] },
  학생: { relation: special ? [] : [{ id: 'student' }] },
  '수업 종류': { relation: linked ? [{ id: special ? 'catalog1' : 'regular' }] : [] },
  '시간 회차': { number: special ? 0 : 8 }, '실제 결제 금액': { number: received },
  결제수단: { select: method ? { name: method } : null }, 결제일: { date: { start: '2026-10-01' } },
  전화번호: { phone_number: '010-1234-5678' },
  ...(special ? { '결제 구분': { select: { name: '특강' } }, 특강명: { rich_text: [{ plain_text: '결제 당시 특강' }] },
    특강일: { date: { start: '2026-09-01' } }, '특강 금액': { number: 40000 } } : {}),
} });
beforeEach(() => {
  vi.resetAllMocks(); state.draftName = '현장 특강';
  checkSpecialPaymentSetup.mockResolvedValue(true); createPayment.mockResolvedValue({}); updatePayment.mockResolvedValue({});
  resolveSpecialClass.mockResolvedValue({ item: resolved, created: true }); getPage.mockResolvedValue(receipt());
});
afterEach(() => { cleanup(); router?.dispose(); });

describe('결제 입력 단계와 마지막 저장', () => {
  it('종류 state 없이 신규 폼 URL에 직접 들어오면 단독 선택 화면과 저장 없이 목록으로 replace 복귀한다', async () => {
    open('/payments/new', null);
    await screen.findByText('결제 목록 도착');
    expect(screen.getByLabelText('현재 경로').textContent).toBe('/payments REPLACE');
    expect(screen.queryByRole('button', { name: '수업료 결제', exact: true })).toBeNull();
    expect(screen.queryByRole('button', { name: '일회성 결제', exact: true })).toBeNull();
    expect(screen.queryByRole('tablist', { name: '결제 구분' })).toBeNull();
    expect(document.querySelectorAll('input, select, textarea')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: '결제 저장', exact: true })).toBeNull();
    expect(screen.queryByRole('button', { name: '저장하고 닫기', exact: true })).toBeNull();
    expect(paymentForm()).toBeNull();
    expect(createPayment).not.toHaveBeenCalled(); expect(resolveSpecialClass).not.toHaveBeenCalled();
    expect(checkSpecialPaymentSetup).not.toHaveBeenCalled();
    expect(updatePayment).not.toHaveBeenCalled();
  });

  it.each(['regular', 'special'])('목록에서 전달한 유효한 %s state는 선택을 반복하지 않고 해당 폼으로 바로 진입한다', async kind => {
    open('/payments/new', { paymentKind: kind });
    expect(screen.queryByRole('button', { name: '수업료 결제', exact: true })).toBeNull();
    expect(screen.queryByRole('button', { name: '일회성 결제', exact: true })).toBeNull();
    expect(screen.getByText(kind === 'special' ? '일회성 결제' : '수업료 결제', { selector: 'span', exact: true })).toBeTruthy();
    expect(screen.getByRole('button', { name: '변경', exact: true })).toBeTruthy();
    if (kind === 'special') {
      expect(screen.getByLabelText('항목 종류 선택')).toBeTruthy();
      expect(screen.queryByLabelText('결제 항목 선택')).toBeNull();
      await waitFor(() => expect(checkSpecialPaymentSetup).toHaveBeenCalled());
    } else {
      expect(screen.getByLabelText('선택하세요')).toBeTruthy();
      expect(checkSpecialPaymentSetup).not.toHaveBeenCalled();
    }
    expect(createPayment).not.toHaveBeenCalled(); expect(resolveSpecialClass).not.toHaveBeenCalled();
  });

  it.each([{}, { paymentKind: 'one-off' }, { paymentKind: ['special'] }])('유효하지 않은 라우트 state %j는 저장하지 않고 목록으로 replace 복귀한다', async routeState => {
    open('/payments/new', routeState);
    await screen.findByText('결제 목록 도착');
    expect(screen.getByLabelText('현재 경로').textContent).toBe('/payments REPLACE');
    expect(screen.queryByRole('button', { name: '수업료 결제', exact: true })).toBeNull();
    expect(screen.queryByRole('button', { name: '일회성 결제', exact: true })).toBeNull();
    expect(document.querySelectorAll('input, select, textarea')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: '변경', exact: true })).toBeNull();
    expect(checkSpecialPaymentSetup).not.toHaveBeenCalled(); expect(createPayment).not.toHaveBeenCalled();
    expect(resolveSpecialClass).not.toHaveBeenCalled(); expect(updatePayment).not.toHaveBeenCalled();
  });

  it.each(['regular', 'special'])('%s 입력 후 변경 시트를 닫거나 같은 종류를 고르면 전용 입력과 추가 정보를 모두 보존한다', async kind => {
    open();
    if (kind === 'special') {
      await specialDraft(); change('결제 항목 선택', 'catalog1');
      fireEvent.click(screen.getByRole('tab', { name: '기존 학생' }));
      change('학생 검색·선택', 'student'); amounts('30000', '20000');
    } else {
      change('선택하세요', 'regular'); change('학생 선택', 'student');
      fireEvent.change(time(), { target: { value: '8' } });
      fireEvent.change(cash(), { target: { value: '20000' } });
    }
    fireEvent.change(screen.getByLabelText('결제일'), { target: { value: '2026-12-08' } });
    fireEvent.click(screen.getByRole('button', { name: '추가 정보' }));
    change('결제 수단 선택', '현금(현영O)');
    fireEvent.change(screen.getByPlaceholderText('메모'), { target: { value: '보존할 추가 정보' } });
    fireEvent.click(screen.getByRole('button', { name: '변경', exact: true }));
    const sheet = screen.getByRole('dialog');
    expect(within(sheet).getByRole('button', { name: '수업료 결제', exact: true })).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: '일회성 결제', exact: true })).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: '닫기', exact: true }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(cash().value).toBe('20000');
    expect(createPayment).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '변경', exact: true }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: kind === 'special' ? '일회성 결제' : '수업료 결제', exact: true }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(kind === 'special' ? '일회성 결제' : '수업료 결제', { selector: 'span', exact: true })).toBeTruthy();
    expect(cash().value).toBe('20000');
    if (kind === 'special') {
      expect(screen.getByLabelText('결제 항목 선택').value).toBe('catalog1');
      expect(screen.getByLabelText('학생 검색·선택').value).toBe('student');
      expect(screen.getByLabelText('연락처 (선택)').value).toBe('010-1111-2222');
      expect(screen.getByLabelText('결제 항목 금액').value).toBe('30000');
    } else {
      expect(screen.getByLabelText('학생 선택').value).toBe('student');
      expect(time().value).toBe('8');
    }
    expect(screen.getByLabelText('결제일').value).toBe('2026-12-08');
    if (!screen.queryByPlaceholderText('메모')) fireEvent.click(screen.getByRole('button', { name: '추가 정보' }));
    expect(screen.getByPlaceholderText('메모').value).toBe('보존할 추가 정보');
    expect(screen.getByLabelText('결제 수단 선택').value).toBe('현금(현영O)');
    fireEvent.submit(paymentForm()); await screen.findByText('결제 목록 도착');
    expect(createPayment).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ studentId: 'student', actualAmount: 20000,
      note: '보존할 추가 정보', paymentMethod: '현금(현영O)', paymentDate: '2026-12-08',
      ...(kind === 'special' ? { classTypeId: 'catalog1', flatAmount: 30000, sessionCount: 0 } : { classTypeId: 'regular', sessionCount: 8 }),
    }));
  });

  it('다른 결제 종류를 고르면 학생·특강·시간·수납 전용 입력을 비우고 공통 추가 정보는 보존한다', async () => {
    open();
    change('선택하세요', 'regular'); change('학생 선택', 'student');
    fireEvent.change(time(), { target: { value: '8' } }); fireEvent.change(cash(), { target: { value: '20000' } });
    fireEvent.change(screen.getByLabelText('결제일'), { target: { value: '2026-12-08' } });
    fireEvent.click(screen.getByRole('button', { name: '추가 정보' }));
    change('결제 수단 선택', '현금(현영O)');
    fireEvent.change(screen.getByPlaceholderText('메모'), { target: { value: '공통 수납 메모' } });
    fireEvent.click(screen.getByRole('button', { name: '변경', exact: true }));
    await specialDraft();
    expect(screen.getByLabelText('결제 항목 선택').value).toBe('');
    expect(screen.getByLabelText('이름').value).toBe(''); expect(time()).toBeNull(); expect(cash()).toBeNull();
    change('이름', '새 참가자'); expect(screen.getByLabelText('연락처').value).toBe('');
    change('연락처', '010-1234-5678'); expect(screen.getByLabelText('결제 항목 금액').value).toBe('');
    amounts('35000', '10000');
    fireEvent.click(screen.getByRole('button', { name: '변경', exact: true }));
    fireEvent.click(screen.getByRole('button', { name: '수업료 결제', exact: true }));
    expect(screen.getByLabelText('선택하세요').value).toBe('');
    expect(screen.queryByLabelText('학생 선택')).toBeNull(); expect(screen.queryByLabelText('결제 항목 선택')).toBeNull();
    expect(time()).toBeNull(); expect(cash()).toBeNull();
    change('선택하세요', 'regular'); expect(screen.getByLabelText('학생 선택').value).toBe('');
    change('학생 선택', 'student'); expect(time().value).toBe('');
    fireEvent.change(time(), { target: { value: '6' } }); fireEvent.change(cash(), { target: { value: '30000' } });
    expect(screen.getByLabelText('결제일').value).toBe('2026-12-08');
    if (!screen.queryByPlaceholderText('메모')) fireEvent.click(screen.getByRole('button', { name: '추가 정보' }));
    expect(screen.getByPlaceholderText('메모').value).toBe('공통 수납 메모');
    fireEvent.submit(paymentForm()); await screen.findByText('결제 목록 도착');
    expect(createPayment).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ classTypeId: 'regular', studentId: 'student',
      sessionCount: 6, actualAmount: 30000, note: '공통 수납 메모', paymentMethod: '현금(현영O)', paymentDate: '2026-12-08' }));
    expect(createPayment.mock.calls[0][0]).not.toHaveProperty('specialName');
    expect(createPayment.mock.calls[0][0]).not.toHaveProperty('flatAmount');
    expect(resolveSpecialClass).not.toHaveBeenCalled();
  });

  it('항목 종류→특강 날짜→이름→참가자명→유효 연락처→정수 금액 순서로 노출하고0원도 다음 단계로 진행한다', async () => {
    open();
    chooseKind('special');
    await waitFor(() => expect(checkSpecialPaymentSetup).toHaveBeenCalled());
    expect(screen.queryByLabelText('이름')).toBeNull(); expect(screen.queryByLabelText('결제 항목 금액')).toBeNull();
    expect(screen.getByLabelText('항목 종류 선택').value).toBe('');
    expect(screen.queryByLabelText('결제 항목 선택')).toBeNull();
    expect(screen.queryByLabelText('이름')).toBeNull();
    change('항목 종류 선택', '특강');
    expect(screen.queryByLabelText('결제 항목 선택')).toBeNull();
    expect(screen.getByLabelText('특강 날짜').value).toBe('');
    change('특강 날짜', '2026-12-05');
    expect(screen.queryByLabelText('이름')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '새 이름 확정' }));
    expect(screen.getByText('등록 이름 · 2026.12.05 · 현장 특강')).toBeTruthy();
    expect(screen.getByLabelText('이름')).toBeTruthy(); expect(screen.queryByLabelText('연락처')).toBeNull();
    change('이름', '   '); expect(screen.queryByLabelText('연락처')).toBeNull();
    change('이름', '참가자'); expect(screen.getByLabelText('연락처')).toBeTruthy();
    change('연락처', '123'); expect(screen.queryByLabelText('결제 항목 금액')).toBeNull();
    change('연락처', '010-1234-5678');
    expect(screen.getByLabelText('결제 항목 금액')).toBeTruthy(); expect(cash()).toBeNull();
    expect(screen.queryByText('결제 수단', { exact: true })).toBeNull();
    change('결제 항목 금액', '0.5'); expect(cash()).toBeNull();
    change('결제 항목 금액', '0'); expect(cash().value).toBe('0');
    expect(screen.getByLabelText('결제 수단 선택').value).toBe('카드');
    expect(screen.getByRole('button', { name: '추가 정보' }).getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByText('결제일', { exact: true })).toBeTruthy(); expect(screen.queryByPlaceholderText('메모')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '추가 정보' }));
    expect(screen.getByText('결제 수단', { exact: true })).toBeTruthy();
    expect(screen.getByPlaceholderText('메모')).toBeTruthy();
    expect(screen.queryByLabelText('일자 (선택)')).toBeNull();
    expect(resolveSpecialClass).not.toHaveBeenCalled(); expect(createPayment).not.toHaveBeenCalled();
  });

  it('종류 변경은 이전 항목·금액을 지우고 새 종류의 항목을 먼저 선택하게 한다', async () => {
    open(); await specialDraft(null);
    const kinds = screen.getByLabelText('항목 종류 선택');
    expect(kinds.value).toBe('');
    expect(within(kinds).getAllByRole('option').map(option => option.value)).toEqual(['', '특강', '교재·자료', '행사', '기타']);
    expect(screen.queryByLabelText('이름')).toBeNull(); expect(screen.queryByLabelText('결제 항목 금액')).toBeNull();
    fireEvent.submit(paymentForm());
    expect(resolveSpecialClass).not.toHaveBeenCalled(); expect(createPayment).not.toHaveBeenCalled();
    change('항목 종류 선택', '기타');
    fireEvent.click(screen.getByRole('button', { name: '새 이름 확정' }));
    participant(); amounts();
    change('항목 종류 선택', '특강');
    expect(screen.getByLabelText('항목 종류 선택').value).toBe('특강');
    expect(screen.queryByLabelText('결제 항목 선택')).toBeNull();
    expect(screen.queryByLabelText('결제 항목 금액')).toBeNull();
    const save = screen.queryByRole('button', { name: '결제 저장', exact: true });
    expect(save === null || save.disabled || save.getAttribute('aria-disabled') === 'true').toBe(true);
    fireEvent.submit(paymentForm());
    expect(resolveSpecialClass).not.toHaveBeenCalled(); expect(createPayment).not.toHaveBeenCalled();
  });

  it.each(['특강', '교재·자료', '행사', '기타'])('새 %s 항목은 최종 결제 저장 때 선택한 종류로 함께 등록한다', async itemKind => {
    const item = { ...resolved, itemKind, ...(itemKind !== '특강' ? { name: '현장 특강', date: '' } : {}) };
    resolveSpecialClass.mockResolvedValue({ item, created: true });
    open(); await specialDraft(itemKind); participant(); amounts('30000', '10000');
    expect(resolveSpecialClass).not.toHaveBeenCalled();
    fireEvent.submit(paymentForm()); await screen.findByText('결제 목록 도착');
    expect(resolveSpecialClass).toHaveBeenCalledExactlyOnceWith({ name: '현장 특강', date: itemKind === '특강' ? '2026-12-05' : '', amount: 30000, itemKind });
    expect(createPayment).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ paymentKind: 'special', classTypeId: item.id,
      specialName: item.name, sessionCount: 0, flatAmount: 30000, actualAmount: 10000 }));
  });

  it('특강 날짜가 없으면 이름 선택과 참가자 입력을 열지 않고 Enter 제출도 막는다', async () => {
    open(); await specialDraft(null);
    change('항목 종류 선택', '특강');
    expect(screen.getByLabelText('특강 날짜').value).toBe('');
    expect(screen.queryByLabelText('결제 항목 선택')).toBeNull();
    expect(screen.queryByLabelText('이름')).toBeNull();
    fireEvent.submit(paymentForm());
    expect(resolveSpecialClass).not.toHaveBeenCalled(); expect(createPayment).not.toHaveBeenCalled();
  });

  it('특강 날짜 변경은 다른 회차로 보고 연결 ID·금액을 비우며 주제와 결제일은 보존한다', async () => {
    const later = { ...resolved, id: 'later-catalog', name: '2026.12.12 · 발음 특강', topic: '발음 특강', date: '2026-12-12' };
    resolveSpecialClass.mockResolvedValue({ item: later, created: false });
    open(); await specialDraft(); change('결제 항목 선택', 'catalog1'); participant(); amounts('30000', '20000');
    change('결제일', '2026-12-08');
    change('특강 날짜', '2026-12-12');
    expect(screen.getByLabelText('결제 항목 선택').value).toBe('');
    expect(screen.getByLabelText('확정 결제 항목명').textContent).toBe('발음 특강');
    expect(screen.getByLabelText('결제 항목 금액').value).toBe(''); expect(cash()).toBeNull();
    expect(screen.getByText('등록 이름 · 2026.12.12 · 발음 특강')).toBeTruthy();
    amounts('50000', '10000');
    expect(screen.getByLabelText('결제일').value).toBe('2026-12-08');
    fireEvent.submit(paymentForm()); await screen.findByText('결제 목록 도착');
    expect(resolveSpecialClass).toHaveBeenCalledExactlyOnceWith({ name: '발음 특강', date: '2026-12-12', amount: 50000, itemKind: '특강' });
    expect(createPayment).toHaveBeenCalledWith(expect.objectContaining({ classTypeId: later.id, specialName: later.name,
      specialDate: '2026-12-12', paymentDate: '2026-12-08', actualAmount: 10000 }));
  });

  it('자동 날짜 접두사를 포함한 특강 제목이120자를 넘으면 저장하지 않는다', async () => {
    state.draftName = '가'.repeat(108);
    open(); await specialDraft(); participant(); amounts();
    fireEvent.submit(paymentForm());
    expect(resolveSpecialClass).not.toHaveBeenCalled(); expect(createPayment).not.toHaveBeenCalled();
  });

  it('기존 학생은 연락처가 없어도 선택 후 금액을 입력할 수 있다', async () => {
    open(); await specialDraft();
    fireEvent.click(screen.getByRole('tab', { name: '기존 학생' }));
    expect(screen.queryByLabelText('연락처 (선택)')).toBeNull();
    change('학생 검색·선택', 'student-no-phone');
    expect(screen.getByLabelText('연락처 (선택)').value).toBe('');
    amounts();
    fireEvent.submit(paymentForm()); await screen.findByText('결제 목록 도착');
    expect(createPayment).toHaveBeenCalledWith(expect.objectContaining({ studentId: 'student-no-phone', guestName: '연락처 없는 학생', phone: '', classTypeId: resolved.id }));
  });

  it('같은 날짜에서 새 이름을 확정해도 종류·날짜·개별 금액을 보존하고 즉시 등록하지 않는다', async () => {
    open(); await specialDraft(); participant(); amounts('30000', '20000');
    state.draftName = '다음 현장 특강'; fireEvent.click(screen.getByRole('button', { name: '새 이름 확정' }));
    expect(screen.getByLabelText('항목 종류 선택').value).toBe('특강');
    expect(screen.getByLabelText('결제 항목 금액').value).toBe('30000'); expect(cash().value).toBe('20000');
    expect(screen.queryByLabelText('일자 (선택)')).toBeNull();
    expect(document.querySelectorAll('input[type="date"]')).toHaveLength(2);
    expect(screen.getByLabelText('특강 날짜').value).toBe('2026-12-05');
    expect(screen.getByLabelText('확정 결제 항목명').textContent).toBe('다음 현장 특강');
    expect(resolveSpecialClass).not.toHaveBeenCalled(); expect(createPayment).not.toHaveBeenCalled();
  });

  it('기존 선택에서 새 이름으로 바꿔도 개별 금액과 실제 수납은 초기화하지 않는다', async () => {
    open(); await specialDraft(); change('결제 항목 선택', 'catalog1'); participant(); amounts('30000', '20000');
    fireEvent.click(screen.getByRole('button', { name: '새 이름 확정' }));
    expect(screen.getByLabelText('결제 항목 선택').value).toBe('');
    expect(screen.getByLabelText('결제 항목 금액').value).toBe('30000'); expect(cash().value).toBe('20000');
    expect(screen.queryByLabelText('일자 (선택)')).toBeNull();
  });

  it('최종 저장 때만 조회·등록을 해결하고 실제 ID·canonical 메타데이터와 개별 금액을 결제에 전달한다', async () => {
    let finish;
    resolveSpecialClass.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    open(); await specialDraft(); participant(); amounts('30000', '20000');
    fireEvent.submit(paymentForm()); fireEvent.submit(paymentForm());
    expect(resolveSpecialClass).toHaveBeenCalledExactlyOnceWith({ name: '현장 특강', date: '2026-12-05', amount: 30000, itemKind: '특강' });
    expect(document.querySelector('fieldset').disabled).toBe(true);
    expect(screen.getByLabelText('이름').matches(':disabled')).toBe(true);
    expect(createPayment).not.toHaveBeenCalled();
    await act(async () => finish({ item: { ...resolved, name: '현장 특강 canonical', date: '2026-12-01', amount: 90000 }, created: false }));
    await screen.findByText('결제 목록 도착');
    expect(createPayment).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ paymentKind: 'special', classTypeId: resolved.id,
      specialName: '현장 특강 canonical', specialDate: '2026-12-01', flatAmount: 30000, actualAmount: 20000, guestName: '참가자', sessionCount: 0 }));
  });

  it('특강 조회·등록 실패는 결제를 보내지 않고 입력을 보존하며 재시도할 수 있다', async () => {
    resolveSpecialClass.mockRejectedValueOnce(new Error('특강 목록 확인 실패'));
    open(); await specialDraft(); participant(); amounts('30000', '20000');
    fireEvent.submit(paymentForm()); await screen.findByText('특강 목록 확인 실패');
    expect(createPayment).not.toHaveBeenCalled(); expect(document.querySelector('fieldset').disabled).toBe(false);
    expect(screen.getByLabelText('이름').value).toBe('참가자'); expect(screen.getByLabelText('확정 결제 항목명').textContent).toBe('현장 특강');
    expect(screen.getByLabelText('결제 항목 금액').value).toBe('30000'); expect(cash().value).toBe('20000');
    fireEvent.submit(paymentForm()); await screen.findByText('결제 목록 도착');
    expect(resolveSpecialClass).toHaveBeenCalledTimes(2); expect(createPayment).toHaveBeenCalledOnce();
  });

  it('특강 등록 뒤 결제 실패는 이미 받은 ID와 DTO를 남겨 재시도에서 다시 특강을 등록하지 않는다', async () => {
    createPayment.mockRejectedValueOnce(new Error('결제 저장 실패'));
    open(); await specialDraft(); participant(); amounts('30000', '20000');
    fireEvent.submit(paymentForm()); await screen.findByText('결제 저장 실패');
    expect(screen.getByLabelText('결제 항목 선택').value).toBe(resolved.id);
    expect(screen.getByLabelText('확정 결제 항목명').textContent).toBe(resolved.name);
    expect(cash().value).toBe('20000');
    fireEvent.submit(paymentForm()); await screen.findByText('결제 목록 도착');
    expect(resolveSpecialClass).toHaveBeenCalledOnce(); expect(createPayment).toHaveBeenCalledTimes(2);
    expect(createPayment).toHaveBeenLastCalledWith(expect.objectContaining({ classTypeId: resolved.id, flatAmount: 30000, actualAmount: 20000 }));
  });

  it('연결 없는 과거 특강은 자동 등록하지 않고 명시적으로 새 이름을 확정한 경우에만 해결한다', async () => {
    getPage.mockResolvedValue(receipt({ special: true, linked: false, received: 20000 }));
    open('/payments/receipt/edit'); await screen.findByDisplayValue('참가자');
    fireEvent.submit(paymentForm()); expect(resolveSpecialClass).not.toHaveBeenCalled(); expect(updatePayment).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '새 이름 확정' }));
    change('항목 종류 선택', '특강');
    expect(screen.getByLabelText('결제 항목 금액').value).toBe('40000'); expect(cash().value).toBe('20000');
    fireEvent.submit(paymentForm()); await screen.findByText('결제 목록 도착');
    expect(resolveSpecialClass).toHaveBeenCalledOnce();
    expect(updatePayment).toHaveBeenCalledWith('receipt', expect.objectContaining({ classTypeId: resolved.id, specialName: resolved.name, flatAmount: 40000, actualAmount: 20000 }));
  });

  it('이름 재확정이 원래 특강 ID로 해결되면 카탈로그 현재값 대신 원래 이름·일자를 보존한다', async () => {
    getPage.mockResolvedValue(receipt({ special: true, received: 20000 }));
    resolveSpecialClass.mockResolvedValue({ item: { ...state.catalog[0], name: '바뀐 카탈로그 이름', date: '2027-01-01' }, created: false });
    open('/payments/receipt/edit'); await screen.findByDisplayValue('참가자');
    fireEvent.click(screen.getByRole('button', { name: '새 이름 확정' }));
    change('항목 종류 선택', '특강');
    fireEvent.submit(paymentForm()); await screen.findByText('결제 목록 도착');
    expect(updatePayment).toHaveBeenCalledWith('receipt', expect.objectContaining({ classTypeId: 'catalog1', specialName: '결제 당시 특강',
      specialDate: '2026-09-01', flatAmount: 40000, actualAmount: 20000 }));
  });

  it.each([['day50', 50000], ['day70', 70000]])('원데이 전환 후 %s 상품과 학생·공통 정보를 확인하고 1시간을 저장한다', async (id, amount) => {
    open(); await specialDraft('기타');
    fireEvent.click(screen.getByRole('tab', { name: '기존 학생' }));
    change('학생 검색·선택', 'student');
    amounts('35000');
    change('결제일', '2026-12-21');
    change('결제 수단 선택', '현금(현영O)');
    fireEvent.click(screen.getByRole('button', { name: '추가 정보' }));
    fireEvent.change(screen.getByPlaceholderText('메모'), { target: { value: '원데이 메모' } });
    fireEvent.click(screen.getByRole('button', { name: '수업료 결제로 전환' }));
    expect(screen.getByLabelText('선택하세요').value).toBe('');
    expect(screen.getByRole('option', { name: `🔥원데이클래스 · ${amount.toLocaleString('ko-KR')}원 · 60분` }).value).toBe(id);
    change('선택하세요', id);
    expect(screen.getByLabelText('학생 선택').value).toBe('student');
    expect(time().value).toBe('1');
    expect(cash().value).toBe(String(amount));
    fireEvent.change(time(), { target: { value: '0.5' } });
    expect(screen.getByText(/수업 0.5시간이 충전/)).toBeTruthy();
    fireEvent.change(time(), { target: { value: '1' } });
    fireEvent.submit(paymentForm());
    await screen.findByText('결제 목록 도착');
    expect(createPayment).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ studentId: 'student', classTypeId: id,
      sessionCount: 1, actualAmount: amount, note: '원데이 메모', paymentMethod: '현금(현영O)', paymentDate: '2026-12-21' }));
    expect(createPayment.mock.calls[0][0]).not.toHaveProperty('specialName');
    expect(resolveSpecialClass).not.toHaveBeenCalled();
  });

  it('일반 결제는 학생→시간→실수납→결제 정보 순서로 진행한다', () => {
    open(); expect(screen.queryByLabelText('학생 선택')).toBeNull(); expect(time()).toBeNull(); expect(cash()).toBeNull();
    change('선택하세요', 'regular'); expect(screen.getByLabelText('학생 선택')).toBeTruthy(); expect(time()).toBeNull();
    change('학생 선택', 'student'); expect(time()).toBeTruthy(); expect(cash()).toBeNull();
    fireEvent.change(time(), { target: { value: '8' } }); expect(cash()).toBeTruthy();
    expect(screen.queryByText('결제 수단', { exact: true })).toBeNull();
    fireEvent.change(cash(), { target: { value: '0' } });
    expect(screen.getByRole('button', { name: '추가 정보' }).getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByLabelText('결제 수단 선택').value).toBe('카드');
    expect(screen.getByText('결제일', { exact: true })).toBeTruthy();
    expect(resolveSpecialClass).not.toHaveBeenCalled();
  });

  it('고정 가격은 학생 선택 후 자동 시간·금액으로 바로 결제 정보까지 열린다', () => {
    open();
    change('선택하세요', 'fixed'); expect(time()).toBeNull();
    change('학생 선택', 'student');
    expect(time().value).toBe('1.5'); expect(cash().value).toBe('90000');
    expect(screen.getByRole('button', { name: '추가 정보' }).getAttribute('aria-expanded')).toBe('false');
  });

  it('그룹0원 결제를 저장하고 계속 입력하면 이름 단계로 돌아가며 중복 제출하지 않는다', async () => {
    let finish; createPayment.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    open();
    change('선택하세요', 'group'); expect(cash()).toBeNull();
    const name = screen.getByPlaceholderText('결제한 수강생 이름');
    fireEvent.change(name, { target: { value: '그룹 참가자' } }); expect(cash()).toBeTruthy();
    expect(screen.queryByText('결제 수단', { exact: true })).toBeNull();
    fireEvent.change(cash(), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: '저장하고 계속 입력' })); fireEvent.submit(paymentForm());
    expect(createPayment).toHaveBeenCalledOnce();
    await act(async () => finish({}));
    await waitFor(() => expect(name.value).toBe(''));
    expect(screen.getByLabelText('선택하세요').value).toBe('group');
    expect(cash()).toBeNull(); expect(screen.queryByText('결제 수단', { exact: true })).toBeNull();
    expect(createPayment).toHaveBeenCalledWith(expect.objectContaining({ guestName: '그룹 참가자', sessionCount: 0, actualAmount: 0 }));
    expect(resolveSpecialClass).not.toHaveBeenCalled();
  });

  it('그룹 결제를 현금으로 저장하고 계속 입력할 때 다음 참가자는 카드로 시작한다', async () => {
    open();
    change('선택하세요', 'group');
    const name = screen.getByPlaceholderText('결제한 수강생 이름');
    const fill = guestName => {
      fireEvent.change(name, { target: { value: guestName } });
      fireEvent.change(cash(), { target: { value: '50000' } });
    };
    fill('첫 수강생');
    change('결제 수단 선택', '현금(현영O)');
    fireEvent.click(screen.getByRole('button', { name: '저장하고 계속 입력' }));
    await waitFor(() => expect(name.value).toBe(''));
    fill('다음 수강생');
    expect(screen.getByLabelText('결제 수단 선택').value).toBe('카드');
    fireEvent.click(screen.getByRole('button', { name: '저장하고 닫기' }));
    await screen.findByText('결제 목록 도착');
    expect(createPayment.mock.calls.map(([p]) => [p.guestName, p.paymentMethod])).toEqual([['첫 수강생', '현금(현영O)'], ['다음 수강생', '카드']]);
  });

  it('기존 일반 편집은 전체 항목과0원 수납·결제수단·날짜를 보존한다', async () => {
    open('/payments/receipt/edit'); await screen.findByDisplayValue('기존 수납 기록');
    expect(screen.queryByRole('button', { name: '수업료 결제', exact: true })).toBeNull();
    expect(screen.queryByRole('button', { name: '일회성 결제', exact: true })).toBeNull();
    expect(screen.queryByRole('button', { name: '변경', exact: true })).toBeNull();
    expect(time().value).toBe('8'); expect(cash().value).toBe('0');
    expect(screen.getByText('결제 수단', { exact: true })).toBeTruthy();
    expect(screen.getByDisplayValue('2026-10-01')).toBeTruthy();
    fireEvent.submit(paymentForm()); await screen.findByText('결제 목록 도착');
    expect(updatePayment).toHaveBeenCalledWith('receipt', expect.objectContaining({ sessionCount: 8, actualAmount: 0, paymentMethod: '카드', paymentDate: '2026-10-01' }));
    expect(resolveSpecialClass).not.toHaveBeenCalled();
  });

  it.each(['regular', 'special', 'group'])('신규 %s 결제는 카드가 기본이며 수단을 결제일 앞에서 바로 바꾸고 추가 정보와 독립적으로 저장한다', async kind => {
    open();
    if (kind === 'special') { await specialDraft(); participant(); amounts('40000'); }
    else if (kind === 'group') {
      change('선택하세요', 'group');
      fireEvent.change(screen.getByPlaceholderText('결제한 수강생 이름'), { target: { value: '그룹 참가자' } });
      fireEvent.change(cash(), { target: { value: '40000' } });
    } else {
      change('선택하세요', 'regular'); change('학생 선택', 'student');
      fireEvent.change(time(), { target: { value: '8' } });
      fireEvent.change(cash(), { target: { value: '40000' } });
    }
    const toggle = screen.getByRole('button', { name: '추가 정보' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByPlaceholderText('메모')).toBeNull();
    const methods = screen.getByLabelText('결제 수단 선택');
    expect(Array.from(methods.options, option => option.value)).toEqual(['', '카드', '계좌이체(현영O)', '계좌이체(현영X)', '현금(현영O)', '현금(현영X)']);
    expect(methods.value).toBe('카드');
    const paymentDate = screen.getByLabelText('결제일');
    expect(methods.compareDocumentPosition(paymentDate) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    change('결제 수단 선택', '현금(현영O)');
    fireEvent.change(paymentDate, { target: { value: '2026-12-08' } });
    fireEvent.click(toggle);
    const extra = screen.getByRole('region', { name: '추가 정보' });
    expect(extra.contains(paymentDate)).toBe(false);
    expect(extra.contains(methods)).toBe(false);
    fireEvent.change(within(extra).getByPlaceholderText('메모'), { target: { value: '입금 메모' } });
    fireEvent.click(toggle);
    expect(screen.queryByPlaceholderText('메모')).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByPlaceholderText('메모').value).toBe('입금 메모');
    expect(methods.value).toBe('현금(현영O)');
    fireEvent.click(toggle);
    fireEvent.submit(paymentForm());
    await screen.findByText('결제 목록 도착');
    expect(createPayment).toHaveBeenCalledWith(expect.objectContaining({ note: '입금 메모', paymentMethod: '현금(현영O)', paymentDate: '2026-12-08' }));
  });

  it.each(['regular', 'special', 'group'])('신규 %s 결제는 수단을 건드리거나 추가 정보를 열지 않아도 카드로 저장한다', async kind => {
    open();
    if (kind === 'special') { await specialDraft(); participant(); amounts('40000'); }
    else if (kind === 'group') {
      change('선택하세요', 'group');
      fireEvent.change(screen.getByPlaceholderText('결제한 수강생 이름'), { target: { value: '그룹 참가자' } });
      fireEvent.change(cash(), { target: { value: '40000' } });
    } else {
      change('선택하세요', 'regular'); change('학생 선택', 'student');
      fireEvent.change(time(), { target: { value: '8' } });
      fireEvent.change(cash(), { target: { value: '40000' } });
    }
    expect(screen.getByLabelText('결제 수단 선택').value).toBe('카드');
    expect(screen.getByRole('button', { name: '추가 정보' }).getAttribute('aria-expanded')).toBe('false');
    fireEvent.submit(paymentForm());
    await screen.findByText('결제 목록 도착');
    expect(createPayment).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ paymentMethod: '카드' }));
  });

  it.each([
    [false, '현금'], [true, '현금'], [false, ''], [true, ''],
    [false, '현금(현영O)'], [true, '현금(현영O)'],
    [false, '계좌이체(현영X)'], [true, '계좌이체(현영X)'],
  ])('기존 결제(special=%s)의 수단 "%s"는 새 카드 기본값으로 덮지 않고 저장한다', async (special, method) => {
    getPage.mockResolvedValue(receipt({ special, method }));
    open('/payments/receipt/edit');
    await screen.findByDisplayValue(special ? '참가자' : '기존 수납 기록');
    expect(screen.getByLabelText('결제 수단 선택').value).toBe(method);
    fireEvent.submit(paymentForm());
    await screen.findByText('결제 목록 도착');
    expect(updatePayment).toHaveBeenCalledExactlyOnceWith('receipt', expect.objectContaining({ paymentMethod: method || null }));
  });

  it('온라인 그룹 편집은 빈 추가 정보 없이 이름·결제수단을 기본 영역에서 수정하고 저장한다', async () => {
    const group = receipt({ received: 140000 });
    group.properties['학생'] = { relation: [] };
    group.properties['수업 종류'] = { relation: [{ id: 'group' }] };
    group.properties['시간 회차'] = { number: 0 };
    getPage.mockResolvedValue(group);
    open('/payments/receipt/edit');
    const name = await screen.findByPlaceholderText('수강생 이름');
    expect(name.value).toBe('기존 수납 기록');
    expect(screen.queryByRole('button', { name: '추가 정보' })).toBeNull();
    expect(screen.queryByRole('region', { name: '추가 정보' })).toBeNull();
    expect(screen.getByPlaceholderText('수강생 이름')).toBe(name);
    expect(screen.getByLabelText('결제 수단 선택').value).toBe('카드');
    fireEvent.change(name, { target: { value: '수정한 그룹 참가자' } });
    fireEvent.submit(paymentForm());
    await screen.findByText('결제 목록 도착');
    expect(updatePayment).toHaveBeenCalledWith('receipt', expect.objectContaining({ note: '수정한 그룹 참가자', paymentMethod: '카드', paymentDate: '2026-10-01' }));
  });
});
