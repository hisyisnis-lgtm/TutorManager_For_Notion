import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import PaymentFormPage from './PaymentFormPage.jsx';
import { checkSpecialPaymentSetup, createPayment, updatePayment } from '../api/payments.js';
import { getPage } from '../api/notionClient.js';
import { resolveSpecialClass } from '../api/specialClasses.js';

const state = vi.hoisted(() => ({ refresh: vi.fn(), catalog: [
  { id: 'catalog1', name: '발음 특강 3회차', date: '2026-12-05', amount: 40000, itemKind: '특강', active: true },
  { id: 'catalog2', name: '대만 여행 회화', date: '2026-12-12', amount: 90000, itemKind: '특강', active: true },
  { id: 'materials', name: '중국어 교재', date: '', amount: 25000, itemKind: '교재·자료', active: true },
] }));
vi.mock('../context/DataContext.jsx', () => ({ useData: () => ({ students: [{ id: 'student', name: '기존 학생', phone: '010-1111-2222' }],
  classTypes: [{ id: 'regular', title: '1:1 중국어', unitPrice: 50000 }, { id: 'group', title: '온라인그룹수업', unitPrice: 0 },
    { id: 'catalog1', title: '발음 특강 3회차', classType: '특강', unitPrice: 40000 },
    { id: 'materials', title: '중국어 교재', classType: '교재·자료', duration: 60, unitPrice: 25000 },
    { id: 'event', title: '문화 행사', classType: '행사', duration: 60, unitPrice: 10000 },
    { id: 'other', title: '기타 항목', classType: '기타', duration: 60, unitPrice: 5000 }], discounts: [], refresh: state.refresh }) }));
vi.mock('../api/notionClient.js', () => ({ getPage: vi.fn(), getDatabase: vi.fn(), createPage: vi.fn(), updatePage: vi.fn(), deletePage: vi.fn(), queryAll: vi.fn(), queryPage: vi.fn() }));
vi.mock('../api/specialClasses.js', () => ({ resolveSpecialClass: vi.fn(), checkSpecialClassSetup: vi.fn() }));
vi.mock('../api/payments.js', async importOriginal => ({ ...await importOriginal(), checkSpecialPaymentSetup: vi.fn(), createPayment: vi.fn(), updatePayment: vi.fn() }));
vi.mock('../hooks/useCachedResource.js', () => ({ invalidateCache: vi.fn() }));
// The schedule-backed date field remains controlled; its UI and data loading have separate coverage.
vi.mock('../components/classes/ClassDatePickerField.jsx', () => ({ default: ({ value, onChange, label = '날짜', disabled, id, min, max }) =>
  <input id={id} type="date" aria-label={label} value={value || ''} disabled={disabled} min={min} max={max}
    onChange={event => onChange(event.target.value)} /> }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('../components/ui/SelectField.jsx', () => ({ default: ({ options, value, onChange, placeholder }) =>
  <select aria-label={placeholder} value={value || ''} onChange={event => onChange(event.target.value)}><option value="">{placeholder}</option>{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select> }));
vi.mock('../components/payments/SpecialClassPicker.jsx', () => ({ default: ({ value, legacyName, onChange, needsRefresh, onPendingChange }) => <div>
  <select aria-label="결제 항목 선택" value={value || ''} onChange={event => onChange(state.catalog.find(item => item.id === event.target.value), { reason: 'select' })}>
    <option value="">{legacyName || '결제 항목 선택'}</option>{state.catalog.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
  </select>
  <button type="button" onClick={() => onPendingChange?.(true)}>다른 결제 항목명 입력</button>
  <button type="button" onClick={() => onPendingChange?.(false)}>기존 선택으로 돌아가기</button>
  <button type="button" onClick={() => { onPendingChange?.(false); onChange({ name: '즉석 특강' }, { reason: 'draft' }); }}>새 결제 항목명 확정</button>
  <button type="button" onClick={() => onChange({ ...state.catalog.find(item => item.id === value), name: '이름이 바뀐 특강', date: '2027-01-01', amount: 150000 }, { reason: 'updated' })}>선택 결제 항목 수정 반영</button>
  {needsRefresh && <button type="button" onClick={() => onChange({ ...state.catalog.find(item => item.id === value), name: '다시 조회한 특강', date: '2027-02-01', amount: 65000 }, { reason: 'refreshed' })}>결제 항목 다시 불러오기</button>}
</div> }));

let router;
function open(path = '/payments/new', routeState = { paymentKind: 'special' }) {
  router = createMemoryRouter([
    { path: '/payments', element: <p>결제 목록 도착</p> },
    { path: '/payments/new', element: <PaymentFormPage /> },
    { path: '/payments/:id/edit', element: <PaymentFormPage /> },
  ], { initialEntries: ['/payments', { pathname: path, state: routeState }] });
  render(<RouterProvider router={router} />);
}
const change = (label, value) => fireEvent.change(screen.getByLabelText(label, { exact: true }), { target: { value } });
async function special() {
  await waitFor(() => expect(checkSpecialPaymentSetup).toHaveBeenCalled());
  change('항목 종류 선택', '특강');
  change('특강 날짜', '2026-12-05');
  change('결제 항목 선택', 'catalog1');
}
const editedPayment = (classTypeId = 'catalog1', actualAmount = 40000) => ({ id: 'special', properties: {
  타이틀: { title: [{ plain_text: '참가자' }] }, 메모: { rich_text: [{ plain_text: '입금 확인' }] },
  '수업 종류': { relation: classTypeId ? [{ id: classTypeId }] : [] },
  '결제 구분': { select: { name: '특강' } }, 특강명: { rich_text: [{ plain_text: '결제 당시 발음 특강' }] },
  특강일: { date: { start: '2026-11-05' } }, '특강 금액': { number: 40000 },
  '실제 결제 금액': { number: actualAmount }, 전화번호: { phone_number: '010-1234-5678' },
} });
beforeEach(() => { vi.clearAllMocks(); checkSpecialPaymentSetup.mockResolvedValue(true); createPayment.mockResolvedValue({}); updatePayment.mockResolvedValue({}); resolveSpecialClass.mockResolvedValue({ item: state.catalog[0], created: false }); });
afterEach(() => { cleanup(); router?.dispose(); });

describe('일회성 결제 참가자 입력', () => {
  it('선택 후 다른 이름을 입력 중이면 이전 특강으로 버튼·Enter 저장하지 않는다', async () => {
    open(); await special(); change('이름', '새 참가자'); change('연락처', '010-1234-5678');
    fireEvent.click(screen.getByRole('button', { name: '다른 결제 항목명 입력' }));
    expect(screen.queryByRole('button', { name: '결제 저장' })).toBeNull();
    fireEvent.submit(document.querySelector('form'));
    expect(createPayment).not.toHaveBeenCalled();
    change('결제 항목 선택', 'catalog2');
    await waitFor(() => expect(screen.getByRole('button', { name: '결제 저장' }).getAttribute('aria-disabled')).toBeNull());
    fireEvent.submit(document.querySelector('form'));
    await screen.findByText('결제 목록 도착');
    expect(createPayment).toHaveBeenCalledWith(expect.objectContaining({ classTypeId: 'catalog2', specialName: '대만 여행 회화' }));
  });
  it('학생 등록 없이 이름·연락처와 금액을 저장하고 일반 시간 필드는 숨긴다', async () => {
    open(); await special(); change('이름', '새 참가자'); change('연락처', '010-1234-5678');
    expect(screen.getByPlaceholderText('실제로 받은 금액').value).toBe('40000');
    expect(screen.queryByText('결제 시간', { exact: true })).toBeNull();
    expect(screen.queryByText('수업 종류', { exact: true })).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: '결제 저장' }).getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: '결제 저장' }));
    await screen.findByText('결제 목록 도착');
    expect(createPayment).toHaveBeenCalledWith(expect.objectContaining({ paymentKind: 'special', specialName: '발음 특강 3회차', specialDate: '2026-12-05',
      studentId: null, guestName: '새 참가자', phone: '010-1234-5678', flatAmount: 40000, actualAmount: 40000, sessionCount: 0, classTypeId: 'catalog1' }));
  });
  it('기존 학생을 검색·선택하면 이름과 연락처를 채우고 같은 학생에 연결한다', async () => {
    open(); await special(); fireEvent.click(screen.getByRole('tab', { name: '기존 학생' }));
    change('학생 검색·선택', 'student');
    expect(screen.getByLabelText('연락처 (선택)').value).toBe('010-1111-2222');
    change('결제 항목 금액', '30000');
    fireEvent.click(screen.getByRole('button', { name: '결제 저장' }));
    await screen.findByText('결제 목록 도착');
    expect(createPayment).toHaveBeenCalledWith(expect.objectContaining({ studentId: 'student', guestName: '기존 학생', phone: '010-1111-2222', sessionCount: 0 }));
  });
  it('학생 선택을 취소하고 직접 입력으로 바꾸면 이전 학생 연결과 연락처를 남기지 않는다', async () => {
    open(); await special(); fireEvent.click(screen.getByRole('tab', { name: '기존 학생' })); change('학생 검색·선택', 'student');
    fireEvent.click(screen.getByRole('tab', { name: '직접 입력' }));
    expect(screen.getByLabelText('이름').value).toBe(''); expect(screen.queryByLabelText('연락처')).toBeNull();
    change('이름', '다른 참가자');
    expect(screen.getByLabelText('연락처').value).toBe('');
    expect(screen.queryByRole('button', { name: '결제 저장' })).toBeNull();
    fireEvent.submit(document.querySelector('form'));
    expect(createPayment).not.toHaveBeenCalled();
  });
  it('부분 수납액을 별도로 보존하고 미수금을 안내한다', async () => {
    open(); await special(); change('이름', '새 참가자'); change('연락처', '010-1234-5678'); change('결제 항목 금액', '40000');
    fireEvent.change(screen.getByPlaceholderText('실제로 받은 금액'), { target: { value: '20000' } });
    expect(screen.getByText(/미수금.*20,000/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '결제 저장' })); await screen.findByText('결제 목록 도착');
    expect(createPayment).toHaveBeenCalledWith(expect.objectContaining({ flatAmount: 40000, actualAmount: 20000 }));
  });
  it('장부 준비가 안 됐으면 버튼과 Enter 제출 양쪽 모두 저장하지 않는다', async () => {
    checkSpecialPaymentSetup.mockResolvedValue(false);
    open(); await special(); change('이름', '새 참가자'); change('연락처', '010-1234-5678'); change('결제 항목 금액', '40000');
    await screen.findByRole('button', { name: '다시 확인' });
    expect(screen.getByRole('button', { name: '결제 저장' }).getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '결제 저장' }));
    fireEvent.submit(document.querySelector('form'));
    expect(createPayment).not.toHaveBeenCalled();
  });
  it('일회성 결제 편집은 기존 참가자 스냅샷·비고·일자를 불러오고 일반 결제로 바꾸지 않는다', async () => {
    getPage.mockResolvedValue(editedPayment());
    open('/payments/special/edit'); await screen.findByDisplayValue('참가자');
    expect(screen.getByLabelText('이름').value).toBe('참가자'); expect(screen.getByPlaceholderText('메모').value).toBe('입금 확인');
    expect(screen.getByRole('button', { name: '추가 정보' }).getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '추가 정보' }));
    expect(screen.queryByPlaceholderText('메모')).toBeNull();
    expect(screen.queryByRole('button', { name: '수업료 결제', exact: true })).toBeNull();
    expect(screen.queryByRole('button', { name: '일회성 결제', exact: true })).toBeNull();
    expect(screen.queryByRole('button', { name: '변경', exact: true })).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: '수정하기' }).getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: '수정하기' })); await screen.findByText('결제 목록 도착');
    expect(updatePayment).toHaveBeenCalledWith('special', expect.objectContaining({ paymentKind: 'special', classTypeId: 'catalog1', specialName: '결제 당시 발음 특강', guestName: '참가자', note: '입금 확인', specialDate: '2026-11-05', sessionCount: 0 }));
  });

  it('기존 결제와 같은 특강의 카탈로그 이름·일자·기본금액을 수정해도 결제 스냅샷은 유지한다', async () => {
    getPage.mockResolvedValue(editedPayment('catalog1', 20000));
    open('/payments/special/edit'); await screen.findByDisplayValue('참가자');
    fireEvent.click(screen.getByRole('button', { name: '선택 결제 항목 수정 반영' }));
    expect(state.refresh).toHaveBeenCalledOnce();
    expect(screen.getByPlaceholderText('실제로 받은 금액').value).toBe('20000');
    await waitFor(() => expect(screen.getByRole('button', { name: '수정하기' }).getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: '수정하기' }));
    await screen.findByText('결제 목록 도착');
    expect(updatePayment).toHaveBeenCalledWith('special', expect.objectContaining({ classTypeId: 'catalog1', specialName: '결제 당시 발음 특강',
      specialDate: '2026-11-05', flatAmount: 40000, actualAmount: 20000 }));
  });

  it('다른 특강을 선택하면 최신 스냅샷을 채우되 별도로 조정한 실수납액은 보존한다', async () => {
    getPage.mockResolvedValue(editedPayment('catalog1', 20000));
    open('/payments/special/edit'); await screen.findByDisplayValue('참가자');
    change('결제 항목 선택', 'catalog2');
    expect(screen.getByLabelText('결제 항목 금액').value).toBe('90000');
    expect(screen.getByPlaceholderText('실제로 받은 금액').value).toBe('20000');
    await waitFor(() => expect(screen.getByRole('button', { name: '수정하기' }).getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: '수정하기' }));
    await screen.findByText('결제 목록 도착');
    expect(updatePayment).toHaveBeenCalledWith('special', expect.objectContaining({ classTypeId: 'catalog2', specialName: '대만 여행 회화',
      specialDate: '2026-12-12', flatAmount: 90000, actualAmount: 20000 }));
  });

  it('실수납액을 따로 조정하지 않았다면 다른 특강 선택 때 기본금액에 맞춰 함께 채운다', async () => {
    open(); await special();
    change('이름', '새 참가자'); change('연락처', '010-1234-5678');
    change('결제 항목 선택', 'catalog2');
    expect(screen.getByLabelText('결제 항목 금액').value).toBe('90000');
    expect(screen.getByPlaceholderText('실제로 받은 금액').value).toBe('90000');
  });

  it('카탈로그 연결이 없던 예전 일회성 결제는 명시적으로 선택해야 전체 수정할 수 있다', async () => {
    getPage.mockResolvedValue(editedPayment(''));
    open('/payments/special/edit'); await screen.findByDisplayValue('참가자');
    expect(screen.getByRole('button', { name: '수정하기' }).getAttribute('aria-disabled')).toBe('true');
    fireEvent.submit(document.querySelector('form'));
    expect(updatePayment).not.toHaveBeenCalled();
    change('결제 항목 선택', 'catalog1');
    await waitFor(() => expect(screen.getByRole('button', { name: '수정하기' }).getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: '수정하기' }));
    await screen.findByText('결제 목록 도착');
    expect(updatePayment).toHaveBeenCalledWith('special', expect.objectContaining({ classTypeId: 'catalog1', specialName: '발음 특강 3회차', specialDate: '2026-12-05' }));
  });

  it('네 가지 일회성 카탈로그 항목은 일반 결제의 수업 종류 선택에 노출하지 않는다', () => {
    open('/payments/new', { paymentKind: 'regular' });
    expect(screen.getByRole('option', { name: /1:1 중국어/ })).toBeTruthy();
    expect(screen.queryByRole('option', { name: /발음 특강/ })).toBeNull();
    expect(screen.queryByRole('option', { name: /중국어 교재|문화 행사|기타 항목/ })).toBeNull();
  });

  it('교재·자료 종류를 먼저 고르고 기존 항목의 기본 금액을 불러와 일회성 결제로 저장한다', async () => {
    open(); await waitFor(() => expect(checkSpecialPaymentSetup).toHaveBeenCalled());
    change('항목 종류 선택', '교재·자료');
    change('결제 항목 선택', 'materials');
    expect(screen.getByLabelText('항목 종류 선택').value).toBe('교재·자료');
    expect(screen.queryByLabelText('특강 날짜')).toBeNull();
    change('이름', '교재 구매자'); change('연락처', '010-1234-5678');
    expect(screen.getByLabelText('결제 항목 금액').value).toBe('25000');
    expect(screen.getByPlaceholderText('실제로 받은 금액').value).toBe('25000');
    fireEvent.submit(document.querySelector('form')); await screen.findByText('결제 목록 도착');
    expect(resolveSpecialClass).not.toHaveBeenCalled();
    expect(createPayment).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ paymentKind: 'special', classTypeId: 'materials',
      specialName: '중국어 교재', flatAmount: 25000, actualAmount: 25000, sessionCount: 0 }));
  });

  it('전액 수납한 기존 결제의 A→B·B수정·B→A에서도 실수납은 고정하고 A의 원본 스냅샷을 복원한다', async () => {
    updatePayment.mockRejectedValueOnce(new Error('중간 상태 검수'));
    getPage.mockResolvedValue(editedPayment());
    open('/payments/special/edit'); await screen.findByDisplayValue('참가자');
    change('결제 항목 선택', 'catalog2');
    expect(screen.getByLabelText('결제 항목 금액').value).toBe('90000');
    expect(screen.getByPlaceholderText('실제로 받은 금액').value).toBe('40000');
    fireEvent.click(screen.getByRole('button', { name: '선택 결제 항목 수정 반영' }));
    expect(screen.getByRole('option', { name: '이름이 바뀐 특강' })).toBeTruthy();
    expect(screen.getByLabelText('결제 항목 금액').value).toBe('150000');
    expect(screen.getByPlaceholderText('실제로 받은 금액').value).toBe('40000');
    await waitFor(() => expect(screen.getByRole('button', { name: '수정하기' }).getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: '수정하기' }));
    await screen.findByText('중간 상태 검수');
    expect(updatePayment).toHaveBeenNthCalledWith(1, 'special', expect.objectContaining({ classTypeId: 'catalog2', specialName: '이름이 바뀐 특강',
      specialDate: '2027-01-01', flatAmount: 150000, actualAmount: 40000 }));
    change('결제 항목 선택', 'catalog1');
    expect(screen.getByRole('option', { name: '결제 당시 발음 특강' })).toBeTruthy();
    expect(screen.getByLabelText('결제 항목 금액').value).toBe('40000');
    await waitFor(() => expect(screen.getByRole('button', { name: '수정하기' }).getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: '수정하기' }));
    await screen.findByText('결제 목록 도착');
    expect(updatePayment).toHaveBeenLastCalledWith('special', expect.objectContaining({ classTypeId: 'catalog1', specialName: '결제 당시 발음 특강',
      specialDate: '2026-11-05', flatAmount: 40000, actualAmount: 40000 }));
  });

  it('편집 중 특강 금액을 직접 바꿔도 이미 받은 금액은 자동 변경하지 않는다', async () => {
    getPage.mockResolvedValue(editedPayment());
    open('/payments/special/edit'); await screen.findByDisplayValue('참가자');
    change('결제 항목 금액', '60000');
    expect(screen.getByPlaceholderText('실제로 받은 금액').value).toBe('40000');
    await waitFor(() => expect(screen.getByRole('button', { name: '수정하기' }).getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: '수정하기' }));
    await screen.findByText('결제 목록 도착');
    expect(updatePayment).toHaveBeenCalledWith('special', expect.objectContaining({ flatAmount: 60000, actualAmount: 40000 }));
  });

  it('신규 결제 409 뒤에는 명시적 특강 재조회로 최신 정보를 받아 다시 저장할 수 있다', async () => {
    createPayment.mockRejectedValueOnce(Object.assign(new Error('특강 정보가 변경됐어요.'), { status: 409 }));
    open(); await special(); change('이름', '새 참가자'); change('연락처', '010-1234-5678');
    fireEvent.click(screen.getByRole('button', { name: '결제 저장' }));
    await screen.findByRole('button', { name: '결제 항목 다시 불러오기' });
    expect(screen.getByRole('alert').textContent).toContain('결제 항목 정보가 변경됐어요.');
    expect(createPayment).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('결제 항목 금액').value).toBe('40000');
    fireEvent.click(screen.getByRole('button', { name: '결제 항목 다시 불러오기' }));
    expect(screen.queryByRole('button', { name: '결제 항목 다시 불러오기' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '결제 저장' }));
    await screen.findByText('결제 목록 도착');
    expect(createPayment).toHaveBeenLastCalledWith(expect.objectContaining({ classTypeId: 'catalog1', specialName: '다시 조회한 특강',
      specialDate: '2027-02-01', flatAmount: 65000, actualAmount: 65000 }));
  });

  it('기존 결제 409 복구는 원래 결제의 이름·일자·금액과 실수납을 덮어쓰지 않는다', async () => {
    updatePayment.mockRejectedValueOnce(Object.assign(new Error('Notion API 오류: 특강 정보가 변경됐어요.'), { status: 409 }));
    getPage.mockResolvedValue(editedPayment('catalog1', 20000));
    open('/payments/special/edit'); await screen.findByDisplayValue('참가자');
    await waitFor(() => expect(screen.getByRole('button', { name: '수정하기' }).getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: '수정하기' }));
    const retry = await screen.findByRole('button', { name: '결제 항목 다시 불러오기' });
    expect(screen.getByRole('alert').textContent).toContain('결제 항목 정보가 변경됐어요.');
    fireEvent.click(retry);
    expect(screen.getByLabelText('결제 항목 금액').value).toBe('40000');
    expect(screen.getByPlaceholderText('실제로 받은 금액').value).toBe('20000');
    fireEvent.click(screen.getByRole('button', { name: '수정하기' }));
    await screen.findByText('결제 목록 도착');
    expect(updatePayment).toHaveBeenLastCalledWith('special', expect.objectContaining({ classTypeId: 'catalog1', specialName: '결제 당시 발음 특강',
      specialDate: '2026-11-05', flatAmount: 40000, actualAmount: 20000 }));
  });
  it('기존 온라인 그룹수업의 이름·금액 단건 저장은 그대로 유지한다', async () => {
    open('/payments/new', { paymentKind: 'regular' });
    change('선택하세요', 'group');
    fireEvent.change(screen.getByPlaceholderText('결제한 수강생 이름'), { target: { value: '그룹 참가자' } });
    fireEvent.change(screen.getByPlaceholderText('실제로 받은 금액'), { target: { value: '140000' } });
    fireEvent.click(screen.getByRole('button', { name: '저장하고 닫기' })); await screen.findByText('결제 목록 도착');
    expect(createPayment).toHaveBeenCalledWith(expect.objectContaining({ guestName: '그룹 참가자', classTypeId: 'group', sessionCount: 0, actualAmount: 140000 }));
    expect(checkSpecialPaymentSetup).not.toHaveBeenCalled();
  });
});
