import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import ClassesPage from './ClassesPage.jsx';
import { fetchClassesPage } from '../api/classes.js';
import { setAuth } from '../api/authUtils.js';
import { fixtureSession } from '../api/authFixtures.js';
import { notifyAuthChange } from '../api/authState.js';

vi.mock('../context/DataContext.jsx', () => ({ useData: () => ({ studentNameMap: { early: '먼저 학생', late: '다음쪽 학생' },
  studentsReady: true, classTypes: [{ id: 'regular', title: '개인 수업' }], classTypeMap: {} }) }));
vi.mock('../api/classes.js', () => ({ fetchClassesPage: vi.fn(), parseClass: value => value }));
vi.mock('../hooks/useClassMonthSchedule.js', () => ({ default: () => ({ data: [], loading: false, refresh: async () => {} }) }));
vi.mock('../components/classes/ClassCard.jsx', () => ({ default: ({ cls }) => <li>{cls.id}</li> }));
vi.mock('../components/ui/MonthCalendar.jsx', () => ({ default: () => <div>월별 수업</div> }));
vi.mock('../components/ui/PullToRefresh.jsx', () => ({ default: ({ children, onRefresh }) => <>
  <button onClick={onRefresh}>검수 새로고침</button>{children}</> }));
vi.mock('../components/ui/MonthRangeFilter.jsx', () => ({ default: () => null, resolveMonthRange: value => value }));
vi.mock('../components/ui/SelectField.jsx', () => ({ default: ({ value, onChange, options, ...props }) =>
  <select aria-label={props['aria-label']} value={value || ''} onChange={event => onChange(event.target.value)}>
    <option value="">전체</option>{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
  </select> }));
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

let router;
const page = (id, more = false) => ({ results: [{ id }], has_more: more, next_cursor: more ? 'next-page' : null });
function show() {
  router = createMemoryRouter([{ path: '/classes', element: <ClassesPage /> }], { initialEntries: ['/classes'] });
  render(<RouterProvider router={router} />);
}
beforeEach(() => {
  vi.clearAllMocks(); localStorage.clear(); sessionStorage.clear(); setAuth(fixtureSession());
  vi.stubGlobal('fetch', vi.fn(() => { throw Error('운영 요청 금지'); }));
});
afterEach(() => { cleanup(); router?.dispose(); localStorage.clear(); sessionStorage.clear(); notifyAuthChange(); vi.unstubAllGlobals(); });

describe('전체 수업 검색과 페이지 요청 소유권', () => {
  it('첫 페이지에 없는 학생도 서버 관계 검색으로 찾고 검색 해제 시 기본 목록으로 복귀한다', async () => {
    fetchClassesPage.mockImplementation(async options => options.matchingStudentIds
      ? page('검색된 다음 페이지 수업') : page('기본 목록 수업', true));
    show();
    await screen.findByText('기본 목록 수업');
    const search = screen.getByRole('textbox', { name: '학생 이름으로 검색' });
    fireEvent.change(search, { target: { value: '다음쪽' } });
    await screen.findByText('검색된 다음 페이지 수업');
    expect(fetchClassesPage).toHaveBeenLastCalledWith(expect.objectContaining({ matchingStudentIds: ['late'], cursor: null }));
    expect(screen.queryByText('기본 목록 수업')).toBeNull();
    fireEvent.change(search, { target: { value: '' } });
    await screen.findByText('기본 목록 수업');
    await waitFor(() => expect(fetchClassesPage).toHaveBeenLastCalledWith(expect.objectContaining({ matchingStudentIds: undefined, cursor: null })));
  });

  it('더보기 대기 중 필터가 바뀌면 이전 응답과 cursor를 버린다', async () => {
    let resolveOld;
    fetchClassesPage.mockImplementation(options => options.cursor
      ? new Promise(resolve => { resolveOld = resolve; })
      : Promise.resolve(page(options.classTypeId ? '새 필터 수업' : '기존 수업', !options.classTypeId)));
    show();
    fireEvent.click(await screen.findByRole('button', { name: '더 보기' }));
    fireEvent.change(screen.getByRole('combobox', { name: '수업 종류 필터' }), { target: { value: 'regular' } });
    await screen.findByText('새 필터 수업');
    await act(async () => resolveOld(page('늦게 도착한 옛 수업', true)));
    expect(screen.queryByText('늦게 도착한 옛 수업')).toBeNull();
    expect(screen.queryByRole('button', { name: '더 보기' })).toBeNull();
  });

  it('새로고침도 진행 중인 더보기를 무효화한다', async () => {
    let resolveOld;
    fetchClassesPage.mockImplementation(options => options.cursor
      ? new Promise(resolve => { resolveOld = resolve; }) : Promise.resolve(page('최신 첫 페이지', true)));
    show();
    fireEvent.click(await screen.findByRole('button', { name: '더 보기' }));
    fireEvent.click(screen.getByRole('button', { name: '검수 새로고침' }));
    await act(async () => resolveOld(page('새로고침 전 응답')));
    expect(screen.queryByText('새로고침 전 응답')).toBeNull();
    expect(screen.getByText('최신 첫 페이지')).toBeTruthy();
  });
});
