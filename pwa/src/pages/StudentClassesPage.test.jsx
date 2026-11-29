import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import StudentClassesPage from './StudentClassesPage.jsx';
import { getPage, deletePage } from '../api/notionClient.js';
import { fetchUpcomingClasses, fetchCompletedClasses } from '../api/classes.js';
import { fetchAllLessonLogs } from '../api/lessonLogs.js';

vi.mock('../api/notionClient.js', () => ({ getPage: vi.fn(), deletePage: vi.fn() }));
vi.mock('../api/students.js', () => ({ parseStudent: page => page }));
vi.mock('../api/classes.js', () => ({ fetchUpcomingClasses: vi.fn(), fetchCompletedClasses: vi.fn(), parseClass: page => page }));
vi.mock('../api/lessonLogs.js', () => ({ fetchAllLessonLogs: vi.fn(), parseLessonLog: page => page, createLessonLog: vi.fn(), fetchLogsByClassIds: vi.fn() }));
vi.mock('../hooks/useCachedResource.js', () => ({ invalidateCache: vi.fn() }));
vi.mock('../context/DataContext.jsx', () => ({ useData: () => ({ studentNameMap: { student: '도윤' }, classTypeMap: { type: { title: '1:1 중국어' } } }) }));
vi.mock('../components/ui/MonthRangeFilter.jsx', async importOriginal => {
  const actual = await importOriginal();
  return {
    default: ({ onChange }) => <button onClick={() => onChange({ sy: '2026', sm: '01', ey: '2026', em: '01' })}>전체 기간</button>,
    yearsOf: () => ['2026'], filterByMonthRange: actual.filterByMonthRange,
  };
});
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const lesson = (id, datetime, location) => ({ id, datetime, location, duration: '60', status: id === 'done' ? '완료' : '예정', studentIds: ['student'], classTypeId: 'type' });
function open() {
  render(<MemoryRouter initialEntries={['/students/student/classes']}><Routes>
    <Route path="/students/:id/classes" element={<StudentClassesPage />} />
    <Route path="/classes/:id" element={<p>수업 상세 도착</p>} />
  </Routes></MemoryRouter>);
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('운영 네트워크 호출 금지'); }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  getPage.mockResolvedValue({ name: '도윤' });
  fetchUpcomingClasses.mockResolvedValue([lesson('next-one', '2026-11-03T17:00:00+09:00', '강남'), lesson('next-two', '2026-11-10T17:00:00+09:00', '온라인')]);
  fetchCompletedClasses.mockResolvedValue([lesson('done', '2026-10-27T17:00:00+09:00', '종로')]);
  fetchAllLessonLogs.mockResolvedValue([{ classId: 'done', content: '길 찾기와 위치 표현을 연습했어요.' }]);
  deletePage.mockResolvedValue({});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('학생별 통합 수업 조회와 편집', () => {
  it('예정·완료를 한 목록에 표시하고 행에서 같은 수업 상세로 이동한다', async () => {
    open();
    expect(await screen.findByRole('button', { name: /11월 3일/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /10월 27일/ })).toBeTruthy();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(fetchAllLessonLogs).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /11월 3일/ }));
    expect(await screen.findByText('수업 상세 도착')).toBeTruthy();
  });

  it('메모뿐 아니라 해당 학생의 전체 수업 일지 본문에서도 찾고 검색을 지우면 목록을 복원한다', async () => {
    open();
    await screen.findByRole('button', { name: /11월 3일/ });
    const input = screen.getByPlaceholderText('수업 내용·메모 검색');
    fireEvent.change(input, { target: { value: '길 찾기' } });
    expect(await screen.findByText('길 찾기', { selector: 'strong' })).toBeTruthy();
    expect(fetchAllLessonLogs).toHaveBeenCalledWith('student');
    expect(screen.queryByRole('button', { name: /11월 3일/ })).toBeNull();
    fireEvent.change(input, { target: { value: '' } });
    expect(screen.getByRole('button', { name: /11월 3일/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /10월 27일/ })).toBeTruthy();
  });

  it('편집 모드에서는 예정 수업만 선택하고 여러 건을 확인 후 삭제한다', async () => {
    open();
    await screen.findByRole('button', { name: '편집' });
    fireEvent.click(screen.getByRole('button', { name: '편집' }));
    expect(screen.queryByRole('button', { name: /10월 27일/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '전체 선택' }));
    fireEvent.click(screen.getByRole('button', { name: '2개 삭제' }));
    expect(deletePage).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '2개 삭제' }));
    await waitFor(() => expect(deletePage).toHaveBeenCalledTimes(2));
    expect(deletePage.mock.calls.map(call => call[0])).toEqual(['next-one', 'next-two']);
    expect(screen.queryByRole('button', { name: /11월 3일/ })).toBeNull();
  });

  it('기간 필터 결과가 비어도 수업 추가를 유도하지 않는다', async () => {
    open();
    await screen.findByRole('button', { name: /11월 3일/ });
    fireEvent.click(screen.getByRole('button', { name: '전체 기간' }));
    expect(screen.getByText('조건에 맞는 수업이 없어요')).toBeTruthy();
    expect(screen.getByText('상태나 기간을 바꿔 다시 확인해 보세요.')).toBeTruthy();
    expect(screen.queryByText('‘+’로 수업을 추가할 수 있어요.')).toBeNull();
  });

  it('등록된 수업이 전혀 없으면 추가 안내를 유지한다', async () => {
    fetchUpcomingClasses.mockResolvedValue([]);
    fetchCompletedClasses.mockResolvedValue([]);
    open();
    expect(await screen.findByText('수업이 없어요')).toBeTruthy();
    expect(screen.getByText('‘+’로 수업을 추가할 수 있어요.')).toBeTruthy();
    expect(screen.queryByText('조건에 맞는 수업이 없어요')).toBeNull();
  });
});
