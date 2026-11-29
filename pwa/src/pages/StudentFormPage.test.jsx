import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import StudentFormPage from './StudentFormPage.jsx';
import { createPage, getPage, updatePage, deletePage } from '../api/notionClient.js';
import { fetchUnlinkedConsults, matchConsults } from '../api/consults.js';

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('../api/notionClient.js', () => ({ getPage: vi.fn(), updatePage: vi.fn(), createPage: vi.fn(), queryAll: vi.fn(), deletePage: vi.fn() }));
vi.mock('../api/consults.js', () => ({ fetchUnlinkedConsults: vi.fn(), matchConsults: vi.fn(), linkConsultToStudent: vi.fn() }));
vi.mock('../context/DataContext.jsx', () => ({ useData: () => ({ refresh }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }));
vi.mock('@phosphor-icons/react', () => ({ WarningCircleIcon: () => null, LinkIcon: () => null, CaretLeftIcon: () => null, CircleNotchIcon: () => null, CheckIcon: () => null, CaretDownIcon: () => null, CaretUpIcon: () => null }));

const richText = (value) => [{ plain_text: value, text: { content: value } }];
const student = (id, name = '기존 학생', gender) => ({ id, properties: {
  ...(gender === undefined ? {} : { 성별: { select: gender ? { name: gender } : null } }),
  이름: { title: richText(name) },
  전화번호: { phone_number: '010-1234-5678' },
  이메일: { email: 'fixture@example.invalid' },
  레벨: { rich_text: richText('기존 레벨') },
  목표: { rich_text: richText('기존 목표') },
  상태: { select: { name: '🟡 일시중단' } },
  메모: { rich_text: richText('기존 메모') },
  '예약 코드': { rich_text: richText(id + '-code') },
  VIP: { checkbox: true },
} });
const renderPage = (entry = '/students/first/edit') => {
  const router = createMemoryRouter([
    { path: '/students', element: <p>학생 목록</p> },
    { path: '/students/new', element: <StudentFormPage /> },
    { path: '/students/:id/edit', element: <StudentFormPage /> },
  ], { initialEntries: ['/students', entry] });
  render(<RouterProvider router={router} />);
  return router;
};
beforeEach(() => {
  vi.resetAllMocks();
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('외부 API 호출은 허용하지 않습니다.'); }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  fetchUnlinkedConsults.mockResolvedValue([]);
  matchConsults.mockReturnValue({ byPhone: null, byName: [] });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('학생 편집 원본 조회와 저장 보호', () => {
  it('빈 신규 폼은 바로 나가고, 입력한 폼은 확인 후에만 나간다', async () => {
    const router = renderPage('/students/new');
    fireEvent.click(screen.getByRole('button', { name: '뒤로가기' }));
    expect(await screen.findByText('학생 목록')).toBeTruthy();
    await act(async () => router.navigate('/students/new'));
    fireEvent.change(screen.getByRole('textbox', { name: '이름 *' }), { target: { value: '임시 이름' } });
    expect(screen.getByRole('textbox', { name: '전화번호 (선택)' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: '메모 (선택)' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '뒤로가기' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '계속 작성' }));
    expect(screen.getByLabelText('이름 *').value).toBe('임시 이름');
    fireEvent.click(screen.getByRole('button', { name: '뒤로가기' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '나가기' }));
    expect(await screen.findByText('학생 목록')).toBeTruthy();
    expect(createPage).not.toHaveBeenCalled();
    router.dispose();
  });

  it('저장 중 나가기는 막고 성공 후 이동은 다시 경고하지 않는다', async () => {
    let resolveSave;
    createPage.mockImplementation(() => new Promise(resolve => { resolveSave = resolve; }));
    const router = renderPage('/students/new');
    fireEvent.change(screen.getByLabelText('이름 *'), { target: { value: '새 이름' } });
    fireEvent.submit(document.querySelector('form'));
    fireEvent.click(screen.getByRole('button', { name: '뒤로가기' }));
    const prompt = await screen.findByRole('dialog');
    expect(within(prompt).getByRole('button', { name: '나가기' }).disabled).toBe(true);
    await act(async () => resolveSave({ id: 'new-student' }));
    expect(await screen.findByText('학생 목록')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    router.dispose();
  });

  it('조회 실패와 재시도 중에는 빈 폼을 제공하지 않고 복구 뒤 기존 정보를 보존한다', async () => {
    let resolveRetry;
    getPage.mockRejectedValueOnce(new Error('학생 조회 실패'))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveRetry = resolve; }));
    updatePage.mockResolvedValue({});
    const router = renderPage();
    await screen.findByText('학생 조회 실패');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: '수정 완료' })).toBeNull();
    expect(screen.queryByRole('button', { name: '학생 페이지 공유' })).toBeNull();
    expect(updatePage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByText('학생 조회 실패')).toBeNull();
    await act(async () => resolveRetry(student('first')));
    const name = await screen.findByDisplayValue('기존 학생');
    expect(screen.getByDisplayValue('010-1234-5678')).toBeTruthy();
    expect(screen.getByDisplayValue('fixture@example.invalid')).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();
    fireEvent.submit(name.closest('form'));
    expect(updatePage).not.toHaveBeenCalled();
    fireEvent.change(name, { target: { value: '  수정 학생  ' } });
    fireEvent.click(screen.getByRole('button', { name: '수정 완료' }));
    expect(updatePage).toHaveBeenCalledWith('first', {
      이름: { title: [{ text: { content: '수정 학생' } }] },
      상태: { select: { name: '🟡 일시중단' } },
      전화번호: { phone_number: '010-1234-5678' },
      이메일: { email: 'fixture@example.invalid' },
      레벨: { rich_text: [{ text: { content: '기존 레벨' } }] },
      목표: { rich_text: [{ text: { content: '기존 목표' } }] },
      메모: { rich_text: [{ text: { content: '기존 메모' } }] },
      '예약 코드': { rich_text: [{ text: { content: 'first-code' } }] },
    });
    expect(await screen.findByText('학생 목록')).toBeTruthy();
    expect(refresh).toHaveBeenCalledOnce();
    expect(createPage).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    router.dispose();
  });

  it.each(['resolve', 'reject'])('학생 ID 변경 뒤 이전 요청의 늦은 %s가 새 학생을 덮어쓰지 않는다', async (outcome) => {
    let resolveOld, rejectOld;
    getPage.mockImplementationOnce(() => new Promise((resolve, reject) => { resolveOld = resolve; rejectOld = reject; }))
      .mockResolvedValueOnce(student('second', '새 학생'));
    updatePage.mockResolvedValue({});
    const router = renderPage();
    expect(screen.queryByRole('textbox')).toBeNull();
    await act(async () => router.navigate('/students/second/edit', { replace: true }));
    const name = await screen.findByDisplayValue('새 학생');
    await act(async () => {
      if (outcome === 'resolve') resolveOld(student('first', '늦은 이전 학생'));
      else rejectOld(new Error('늦은 이전 오류'));
    });
    expect(screen.getByDisplayValue('새 학생')).toBeTruthy();
    expect(screen.queryByDisplayValue('늦은 이전 학생')).toBeNull();
    expect(screen.queryByText('늦은 이전 오류')).toBeNull();
    expect(updatePage).not.toHaveBeenCalled();
    fireEvent.change(name, { target: { value: '새 학생 수정' } });
    fireEvent.submit(name.closest('form'));
    expect(updatePage).toHaveBeenCalledWith('second', expect.objectContaining({
      이름: { title: [{ text: { content: '새 학생 수정' } }] },
      '예약 코드': { rich_text: [{ text: { content: 'second-code' } }] },
    }));
    await screen.findByText('학생 목록');
    router.dispose();
  });

  it('다른 학생 조회가 실패하면 이전 학생의 폼이나 공유 링크로 새 ID를 저장할 수 없다', async () => {
    getPage.mockResolvedValueOnce(student('first')).mockRejectedValueOnce(new Error('다른 학생 조회 실패'));
    const router = renderPage();
    const name = await screen.findByDisplayValue('기존 학생');
    fireEvent.change(name, { target: { value: '수정 중 학생' } });
    await act(async () => router.navigate('/students/second/edit', { replace: true }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: '작성 중인 내용을 두고 나갈까요?' }))
      .getByRole('button', { name: '나가기' }));
    await screen.findByText('다른 학생 조회 실패');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: '수정 완료' })).toBeNull();
    expect(screen.queryByRole('button', { name: '학생 페이지 공유' })).toBeNull();
    expect(updatePage).not.toHaveBeenCalled();
    expect(createPage).not.toHaveBeenCalled();
    router.dispose();
  });

  it('정상 편집에서 의도한 연락처 삭제와 저장 실패 후 재시도를 유지한다', async () => {
    getPage.mockResolvedValue(student('first'));
    updatePage.mockRejectedValueOnce(new Error('학생 저장 실패')).mockResolvedValueOnce({});
    const router = renderPage();
    const phone = await screen.findByDisplayValue('010-1234-5678');
    fireEvent.change(phone, { target: { value: '' } });
    fireEvent.submit(phone.closest('form'));
    await screen.findByText('학생 저장 실패');
    expect(screen.getByPlaceholderText('010-0000-0000').value).toBe('');
    expect(screen.getByDisplayValue('기존 학생')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '다시 시도' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '수정 완료' }));
    expect(updatePage).toHaveBeenNthCalledWith(2, 'first', expect.objectContaining({
      전화번호: { phone_number: null },
      이메일: { email: 'fixture@example.invalid' },
      '예약 코드': { rich_text: [{ text: { content: 'first-code' } }] },
    }));
    await screen.findByText('학생 목록');
    router.dispose();
  });

  it('신규 학생은 원본 조회 없이 등록하고 기존 상담 연결 절차를 유지한다', async () => {
    createPage.mockResolvedValue({ id: 'created' });
    const router = renderPage('/students/new');
    const name = screen.getByPlaceholderText('이름을 입력해 주세요');
    fireEvent.change(name, { target: { value: '  신규 학생  ' } });
    fireEvent.change(screen.getByPlaceholderText('010-0000-0000'), { target: { value: '010-2222-3333' } });
    fireEvent.click(screen.getByRole('button', { name: '학생 추가' }));
    expect(createPage).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      이름: { title: [{ text: { content: '신규 학생' } }] },
      상태: { select: { name: '🟢 수강중' } },
      전화번호: { phone_number: '010-2222-3333' },
      '예약 코드': { rich_text: [{ text: { content: expect.stringMatching(/^[A-Z2-9]{12}$/) } }] },
    }));
    expect(await screen.findByText('학생 목록')).toBeTruthy();
    expect(fetchUnlinkedConsults).toHaveBeenCalledOnce();
    expect(matchConsults).toHaveBeenCalledWith([], { name: '신규 학생', phone: '010-2222-3333' });
    expect(getPage).not.toHaveBeenCalled();
    expect(updatePage).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    router.dispose();
  });
  it('학생 편집에서 신규로 이동하면 이전 학생 정보와 예약 코드를 새 등록에 사용하지 않는다', async () => {
    getPage.mockResolvedValue(student('first'));
    createPage.mockResolvedValue({ id: 'created' });
    const router = renderPage();
    await screen.findByDisplayValue('기존 학생');
    await act(async () => router.navigate('/students/new'));
    const name = screen.getByPlaceholderText('이름을 입력해 주세요');
    expect(name.value).toBe('');
    expect(screen.getByPlaceholderText('010-0000-0000').value).toBe('');
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByRole('button', { name: '학생 페이지 공유' })).toBeNull();
    fireEvent.change(name, { target: { value: '새로 등록할 학생' } });
    fireEvent.click(screen.getByRole('button', { name: '학생 추가' }));
    expect(createPage).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      이름: { title: [{ text: { content: '새로 등록할 학생' } }] },
      상태: { select: { name: '🟢 수강중' } },
      '예약 코드': { rich_text: [{ text: { content: expect.stringMatching(/^[A-Z2-9]{12}$/) } }] },
    }));
    expect(updatePage).not.toHaveBeenCalled();
    await screen.findByText('학생 목록');
    router.dispose();
  });

});


describe('학생 삭제 진입', () => {
  it('수정 화면에서 확인 후 학생을 삭제하고 학생 목록으로 돌아간다', async () => {
    getPage.mockResolvedValue(student('first'));
    deletePage.mockResolvedValue({});
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: '학생 삭제' }));
    expect(deletePage).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '삭제' }));
    await waitFor(() => expect(deletePage).toHaveBeenCalledWith('first'));
    expect(await screen.findByText('학생 목록')).toBeTruthy();
  });
});


describe('학생 성별 편집', () => {
  const selectGender = async (label) => {
    fireEvent.keyDown(screen.getByRole('combobox', { name: '성별 (선택)' }), { key: ' ', code: 'Space' });
    fireEvent.click(await screen.findByRole('option', { name: label }));
  };

  it.each([['여성', '여성'], ['기타', '미설정']])('원본 성별 %s를 불러오고 다른 정보만 수정하면 기존 값을 보존한다', async (stored, label) => {
    getPage.mockResolvedValue(student('first', '기존 학생', stored));
    updatePage.mockResolvedValue({});
    renderPage();
    const name = await screen.findByDisplayValue('기존 학생');
    expect(screen.getByRole('combobox', { name: '성별 (선택)' }).textContent).toContain(label);
    fireEvent.change(name, { target: { value: '이름만 수정' } });
    fireEvent.submit(name.closest('form'));
    expect(updatePage.mock.calls[0][1]).not.toHaveProperty('성별');
    await screen.findByText('학생 목록');
  });

  it('수정 폼에서 성별만 바꿔도 저장을 활성화하고 변경한 값을 저장한다', async () => {
    getPage.mockResolvedValue(student('first', '기존 학생', '여성'));
    updatePage.mockResolvedValue({});
    renderPage();
    await screen.findByDisplayValue('기존 학생');
    await selectGender('남성');
    fireEvent.click(screen.getByRole('button', { name: '수정 완료' }));
    expect(updatePage).toHaveBeenCalledWith('first', expect.objectContaining({ 성별: { select: { name: '남성' } } }));
    await screen.findByText('학생 목록');
  });

  it('미설정을 선택하면 등록된 성별을 지운다', async () => {
    getPage.mockResolvedValue(student('first', '기존 학생', '남성'));
    updatePage.mockResolvedValue({});
    renderPage();
    await screen.findByDisplayValue('기존 학생');
    await selectGender('미설정');
    fireEvent.click(screen.getByRole('button', { name: '수정 완료' }));
    expect(updatePage).toHaveBeenCalledWith('first', expect.objectContaining({ 성별: { select: null } }));
    await screen.findByText('학생 목록');
  });

  it('신규 학생의 성별 선택을 생성 요청에 포함한다', async () => {
    createPage.mockResolvedValue({ id: 'created' });
    renderPage('/students/new');
    fireEvent.change(screen.getByPlaceholderText('이름을 입력해 주세요'), { target: { value: '신규 학생' } });
    await selectGender('여성');
    fireEvent.click(screen.getByRole('button', { name: '학생 추가' }));
    expect(createPage.mock.calls[0][1]).toHaveProperty('성별', { select: { name: '여성' } });
    await screen.findByText('학생 목록');
  });
});
