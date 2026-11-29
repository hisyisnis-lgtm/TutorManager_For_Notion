import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, useLocation, useNavigate } from 'react-router-dom';
import ClassesPage from './ClassesPage.jsx';

vi.mock('../context/DataContext.jsx', () => ({ useData: () => ({ studentNameMap: {}, classTypeMap: {}, classTypes: [] }) }));
vi.mock('../hooks/useCachedResource.js', () => ({ useCachedResource: key => ({
  data: key.startsWith('classes:cal:') ? [] : { classes: [], hasMore: false, nextCursor: null },
  loading: false, error: null, refresh: vi.fn(),
}) }));
vi.mock('../components/ui/MonthCalendar.jsx', () => ({ default: () => <div>월별 캘린더</div> }));
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

let router;
function FormDestination() {
  const location = useLocation(), navigate = useNavigate();
  return <><h1>수업 입력 {location.state?.classKind}</h1><button onClick={() => navigate(-1)}>입력 뒤로가기</button></>;
}
function show(initialEntry = '/classes') {
  router = createMemoryRouter([
    { path: '/origin', element: <h1>이전 화면</h1> },
    { path: '/classes', element: <ClassesPage /> },
    { path: '/classes/new', element: <FormDestination /> },
    { path: '/elsewhere', element: <h1>다른 화면</h1> },
  ], { initialEntries: ['/origin', initialEntry], initialIndex: 1 });
  return render(<RouterProvider router={router} />);
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('운영 네트워크 요청 금지'); }));
});
afterEach(() => { cleanup(); router?.dispose(); vi.unstubAllGlobals(); });

describe('수업 목록의 종류 선택 시트', () => {
  it('추가 버튼은 현재 목록 위에 두 종류를 열고 닫기와 Escape는 이동하지 않고 초점을 복원한다', async () => {
    show();
    const trigger = screen.getByRole('button', { name: '수업 추가', exact: true });
    trigger.focus(); fireEvent.click(trigger);
    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).getByRole('button', { name: '일반 수업', exact: true })).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: '특강', exact: true })).toBeTruthy();
    expect(within(sheet).getByText('1:1·2:1·그룹 수업 등을 등록해요.')).toBeTruthy();
    expect(within(sheet).getByText('특강 일정과 참가자를 등록해요.')).toBeTruthy();
    const regularIcon = within(sheet).getByRole('button', { name: '일반 수업', exact: true }).querySelector('svg[width="44"]');
    const specialIcon = within(sheet).getByRole('button', { name: '특강', exact: true }).querySelector('svg[width="44"]');
    // 장식 아이콘은 버튼 이름을 중복해서 읽지 않는다.
    expect(regularIcon.getAttribute('aria-hidden')).toBe('true');
    expect(specialIcon.getAttribute('aria-hidden')).toBe('true');
    expect(within(sheet).queryByRole('img')).toBeNull();
    expect(router.state.location.pathname).toBe('/classes');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(within(sheet).getByRole('button', { name: '닫기' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(trigger);
    fireEvent.keyDown(await screen.findByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(router.state.location.pathname).toBe('/classes');
    expect(router.state.location.state).toBeNull();
  });

  it.each([['regular', '일반 수업'], ['special', '특강']])('%s 선택은 한 번만 입력으로 이동하고 뒤로 와도 다시 자동으로 열지 않는다', async (classKind, label) => {
    show(); fireEvent.click(screen.getByRole('button', { name: '수업 추가' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: label, exact: true }));
    await screen.findByRole('heading', { name: `수업 입력 ${classKind}` });
    expect(router.state.location.pathname).toBe('/classes/new');
    expect(router.state.location.state).toEqual({ classKind });
    expect(router.state.historyAction).toBe('PUSH');
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '입력 뒤로가기' }));
    await screen.findByRole('heading', { name: '수업 캘린더' });
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => router.navigate(-1));
    expect(screen.getByRole('heading', { name: '이전 화면' })).toBeTruthy();
  });

  it('진입 플래그만 replace로 소비하고 query/hash/다른 state를 보존한다', async () => {
    show({ pathname: '/classes', search: '?month=2026-11', hash: '#selected', state: { openClassKindChoice: true, from: 'home' } });
    const sheet = await screen.findByRole('dialog');
    await waitFor(() => expect(router.state.location.state).toEqual({ from: 'home' }));
    expect(router.state.historyAction).toBe('REPLACE');
    expect(router.state.location.search).toBe('?month=2026-11');
    expect(router.state.location.hash).toBe('#selected');
    fireEvent.click(within(sheet).getByRole('button', { name: '닫기' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await act(async () => router.navigate('/elsewhere'));
    await act(async () => router.navigate(-1));
    expect(screen.getByRole('heading', { name: '수업 캘린더' })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(router.state.location.state).toEqual({ from: 'home' });
  });

  it('플래그가 true가 아니면 선택 시트를 자동으로 열지 않는다', () => {
    show({ pathname: '/classes', state: { openClassKindChoice: 'true', from: 'home' } });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(router.state.location.state).toEqual({ openClassKindChoice: 'true', from: 'home' });
  });

  it('시트의 Tab 이동은 내부에 머무르고 중앙 모달의 가로 이동 클래스를 사용하지 않는다', async () => {
    show(); fireEvent.click(screen.getByRole('button', { name: '수업 추가' }));
    const sheet = await screen.findByRole('dialog');
    const first = within(sheet).getByRole('button', { name: '닫기' }), last = within(sheet).getByRole('button', { name: '특강', exact: true });
    expect(sheet.classList.contains('payment-kind-sheet')).toBe(true);
    expect(sheet.className).not.toMatch(/translate-x|slide-in-from-right|slide-out-to-right|zoom-in/);
    last.focus(); fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(first);
    first.focus(); fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it('오버레이를 누르면 입력으로 이동하지 않고 시트를 닫는다', async () => {
    show(); const trigger = screen.getByRole('button', { name: '수업 추가' });
    trigger.focus(); fireEvent.click(trigger);
    await screen.findByRole('dialog');
    await new Promise(resolve => setTimeout(resolve, 0));
    const overlay = document.querySelector('.payment-kind-backdrop');
    fireEvent.pointerDown(overlay, { button: 0, ctrlKey: false });
    fireEvent.pointerUp(overlay, { button: 0 });
    fireEvent.click(overlay, { button: 0 });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(router.state.location.pathname).toBe('/classes');
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });
});
