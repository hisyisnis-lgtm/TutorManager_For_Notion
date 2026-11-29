import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { getPage, queryAll, updatePage } from '../api/notionClient.js';
import { parsePayment } from '../api/payments.js';
import { formatKRW } from '../utils/dateUtils.js';
import PaymentCard from '../components/payments/PaymentCard.jsx';
import PaymentDetailPage from './PaymentDetailPage.jsx';
import StudentPaymentsPage from './StudentPaymentsPage.jsx';

vi.mock('../api/notionClient.js', () => ({ getPage: vi.fn(), queryAll: vi.fn(), queryPage: vi.fn(),
  updatePage: vi.fn(), createPage: vi.fn(), getDatabase: vi.fn() }));
vi.mock('../api/students.js', () => ({ parseStudent: student => student }));
const data = vi.hoisted(() => ({ studentNameMap: { student: '등록 학생' },
  classTypeMap: { regular: { title: '개인 수업' } }, refresh: vi.fn() }));
vi.mock('../context/DataContext.jsx', () => ({ useData: () => data }));

function special({ linked = true, phone = '010-1234-5678', actual = 80000, refund = 0, website = false } = {}) {
  return { id: 'special', properties: {
    타이틀: { title: [{ plain_text: '참가자 이름' }] },
    학생: { relation: linked ? [{ id: 'student' }] : [] },
    '수업 종류': { relation: [] },
    '결제 구분': { select: { name: '특강' } },
    특강명: { rich_text: [{ plain_text: '중국 문화 특강' }] },
    특강일: { date: { start: '2026-11-30' } },
    '특강 금액': { number: 120000 },
    '실제 결제 금액': { number: actual },
    '시간 회차': { number: 0 },
    // 이전 수식의 0원·유효시간 오염이 있어도 명시된 특강 필드를 우선한다.
    '결제 금액': { formula: { number: 0 } },
    미수금: { formula: { number: -actual } },
    '유효 시간 회차': { formula: { number: 99 } },
    전화번호: { phone_number: phone },
    메모: { rich_text: [{ plain_text: '참가자 요청 메모' }] },
    결제일: { date: { start: '2026-11-26' } },
    결제수단: { select: { name: '카드' } },
    '환불 금액': { number: refund },
    '웹 주문 항목 ID': { rich_text: website ? [{ plain_text: 'website-order' }] : [] },
  } };
}
function regular() {
  return { id: 'regular', properties: {
    학생: { relation: [{ id: 'student' }] }, '수업 종류': { relation: [{ id: 'regular' }] },
    '시간 회차': { number: 10 }, '실제 결제 금액': { number: 500000 },
    '결제 금액': { formula: { number: 500000 } },
    '시간당 단가': { rollup: { number: 50000 } },
    '유효 시간 회차': { formula: { number: 10 } },
    결제일: { date: { start: '2026-11-20' } },
  } };
}

let rows, router;
function show(element, path = '/payments/special', route = '/payments/:id') {
  router = createMemoryRouter([{ path: route, element }], { initialEntries: [path] });
  render(<RouterProvider router={router} />);
}
function card(payment, props = {}) {
  show(<ul><PaymentCard payment={parsePayment(payment)} studentNameMap={data.studentNameMap} classTypeMap={data.classTypeMap} {...props} /></ul>);
}
beforeEach(() => {
  vi.clearAllMocks();
  rows = [special()];
  getPage.mockImplementation(async id => id === 'student' ? { id, name: '등록 학생' } : rows.find(row => row.id === id));
  queryAll.mockImplementation(async () => rows);
  updatePage.mockImplementation(async (id, properties) => {
    rows = rows.map(row => row.id === id ? { ...row, properties: { ...row.properties, ...properties } } : row);
    return {};
  });
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Non-mocked network denied'); }));
});
afterEach(() => { cleanup(); router?.dispose(); vi.unstubAllGlobals(); });

describe('시간 원장과 구분한 특강 조회·환불', () => {
  it('학생 연결 특강 카드에 참가자·예정 총액·특강명·특강일·미수금을 표시하고 0시간을 숨긴다', () => {
    card(special({ refund: 10000 }));
    expect(screen.getByRole('link').textContent).toContain('등록 학생');
    expect(screen.getByText(`${formatKRW(120000)} · 중국 문화 특강`)).toBeTruthy();
    expect(screen.getByText('항목 일자 2026.11.30')).toBeTruthy();
    expect(screen.getByText(text => text.includes('미수금 ' + formatKRW(40000)))).toBeTruthy();
    expect(screen.getByText('환불 −' + formatKRW(10000))).toBeTruthy();
    expect(screen.queryByText(/시간/)).toBeNull();
  });

  it('미등록 참가자와 학생 이름 조회 누락 시 저장한 참가자 이름을 사용한다', () => {
    card(special(), { studentNameMap: {} });
    expect(screen.getByRole('link').textContent).toContain('참가자 이름');
    expect(screen.queryByText('학생 없음')).toBeNull();
  });

  it('학생 결제 목록의 특강 행에도 특강명과 특강일을 남긴다', () => {
    card(special(), { hideStudentName: true });
    expect(screen.getByText(formatKRW(120000))).toBeTruthy();
    expect(screen.getByText('중국 문화 특강 · 항목 일자 2026.11.30')).toBeTruthy();
    expect(screen.queryByText(/시간/)).toBeNull();
  });

  it.each([false, true])('날짜가 이미 제목에 있는 특강은 항목 일자를 반복하지 않고 결제일은 보존한다 (학생별=%s)', hideStudentName => {
    const row = special();
    row.properties.특강명 = { rich_text: [{ plain_text: '2026.11.30 · 중국 문화 특강' }] };
    card(row, { hideStudentName });
    const item = screen.getByRole('link');
    expect(item.textContent.match(/2026\.11\.30/g)).toHaveLength(1);
    expect(item.textContent).toContain('중국 문화 특강');
    expect(item.textContent).not.toContain('항목 일자');
    expect(screen.getByText('결제일 2026.11.26 · 카드')).toBeTruthy();
  });

  it('제목 날짜와 항목 날짜가 다르면 기존 항목 일자 표시를 숨기지 않는다', () => {
    const row = special();
    row.properties.특강명 = { rich_text: [{ plain_text: '2026.12.01 · 중국 문화 특강' }] };
    card(row);
    expect(screen.getByText('항목 일자 2026.11.30')).toBeTruthy();
    expect(screen.getByRole('link').textContent).toContain('2026.12.01 · 중국 문화 특강');
  });

  it('특강 상세는 예정 금액과 실수납·미수금을 구분하고 연락처·비고를 표시한다', async () => {
    show(<PaymentDetailPage />);
    expect(await screen.findByText(formatKRW(80000))).toBeTruthy();
    expect(screen.getByText(formatKRW(120000))).toBeTruthy();
    expect(screen.getByText(formatKRW(40000))).toBeTruthy();
    expect(screen.getByText('등록 학생')).toBeTruthy();
    expect(screen.getByText('중국 문화 특강')).toBeTruthy();
    expect(screen.getByText('2026-11-30')).toBeTruthy();
    expect(screen.getByText('010-1234-5678')).toBeTruthy();
    expect(screen.getByText('참가자 요청 메모')).toBeTruthy();
    expect(screen.queryByText('결제 시간')).toBeNull();
    expect(screen.queryByText('참가자 이름')).toBeNull();
  });

  it('연락처가 없는 학생 연결 특강은 빈 전화번호 행을 만들지 않는다', async () => {
    rows = [special({ phone: '' })];
    show(<PaymentDetailPage />);
    await screen.findByText('중국 문화 특강');
    expect(screen.queryByText('전화번호')).toBeNull();
  });

  it('특강 환불은 금액만 미리보기·저장하고 유효 시간과 환불 시간은 표시하지 않는다', async () => {
    show(<PaymentDetailPage />);
    fireEvent.click(await screen.findByRole('button', { name: '환불 처리' }));
    const dialog = screen.getByRole('dialog', { name: '환불 처리' });
    fireEvent.change(within(dialog).getByPlaceholderText('환불할 금액'), { target: { value: '20000' } });
    expect(within(dialog).queryByText(/남는 시간|예약 가능|정가|30분/)).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: '저장' }));
    const confirm = await screen.findByRole('dialog', { name: '환불을 처리하시겠습니까?' });
    fireEvent.click(within(confirm).getByRole('button', { name: '환불 처리' }));
    await screen.findByRole('button', { name: '환불 내역 수정' });
    expect(updatePage).toHaveBeenCalledWith('special', expect.objectContaining({ '환불 금액': { number: 20000 } }));
    expect(data.refresh).toHaveBeenCalledOnce();
    expect(screen.queryByText('환불 시간')).toBeNull();
    expect(screen.queryByText(/0시간/)).toBeNull();
  });

  it('특강도 실제 받은 금액보다 큰 환불은 저장하지 않는다', async () => {
    show(<PaymentDetailPage />);
    fireEvent.click(await screen.findByRole('button', { name: '환불 처리' }));
    fireEvent.change(screen.getByPlaceholderText('환불할 금액'), { target: { value: '80001' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(await screen.findByText('환불 금액이 실제 결제 금액보다 클 수 없습니다.')).toBeTruthy();
    expect(updatePage).not.toHaveBeenCalled();
  });

  it('정규 시간제 결제에는 기존 결제 시간과 환불 후 시간 미리보기를 유지한다', async () => {
    rows = [regular()];
    show(<PaymentDetailPage />, '/payments/regular');
    expect(await screen.findByText('10시간')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '환불 처리' }));
    const dialog = screen.getByRole('dialog', { name: '환불 처리' });
    fireEvent.change(within(dialog).getByPlaceholderText('환불할 금액'), { target: { value: '100000' } });
    expect(within(dialog).getByText(/환불 후 이 결제에 남는 시간은/)).toBeTruthy();
    expect(within(dialog).getByText(/진행한 수업은 정가/)).toBeTruthy();
  });

  it('레거시 0시간 결제는 학생 연결과 무관하게 실제 금액을 표시한다', () => {
    const legacy = regular();
    legacy.properties['시간 회차'] = { number: 0 };
    legacy.properties['결제 금액'] = { formula: { number: 0 } };
    card(legacy);
    expect(screen.getByText(`${formatKRW(500000)} · 개인 수업`)).toBeTruthy();
    expect(screen.queryByText(/0시간/)).toBeNull();
  });

  it('홈페이지 주문 특강은 수동 환불과 직접 편집 대신 주문 관리 경로를 유지한다', async () => {
    rows = [special({ website: true })];
    show(<PaymentDetailPage />);
    expect((await screen.findByRole('link', { name: '주문 관리' })).getAttribute('href')).toBe('/commerce-manage');
    expect(screen.queryByRole('button', { name: '환불 처리' })).toBeNull();
  });

  it('특강만 있는 학생 목록은 예정 금액을 합산하고 결제 시간 합계를 숨긴다', async () => {
    show(<StudentPaymentsPage />, '/students/student/payments', '/students/:id/payments');
    await screen.findByText('등록 학생 결제');
    expect(screen.getByText('12만원')).toBeTruthy();
    expect(screen.getByText(formatKRW(40000))).toBeTruthy();
    expect(screen.queryByText('결제 시간')).toBeNull();
    expect(screen.queryByText(/0시간/)).toBeNull();
  });

  it('특강과 정규 결제가 섞이면 금액은 모두 더하고 시간은 정규 결제만 합산한다', async () => {
    rows.push(regular());
    show(<StudentPaymentsPage />, '/students/student/payments', '/students/:id/payments');
    await screen.findByText('등록 학생 결제');
    expect(screen.getByText('62만원')).toBeTruthy();
    expect(screen.getByText('10시간')).toBeTruthy();
    expect(screen.getByText('결제 시간')).toBeTruthy();
    await waitFor(() => expect(queryAll).toHaveBeenCalledOnce());
  });
});
