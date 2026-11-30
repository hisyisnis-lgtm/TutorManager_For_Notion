import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { setAuth } from '../api/authUtils.js';
import { fixtureSession } from '../api/authFixtures.js';
import { notifyAuthChange } from '../api/authState.js';
import { getPage, queryPage } from '../api/notionClient.js';
import { fetchLogsByClassIds } from '../api/lessonLogs.js';
import ClassDetailPage from './ClassDetailPage.jsx';

vi.mock('../context/DataContext.jsx', () => ({ useData: () => ({
  studentNameMap: { student: '가상 학생' }, classTypeMap: {},
}) }));
vi.mock('../components/students/StudentDetailAvatar.jsx', () => ({ default: () => <span data-testid="avatar" /> }));
vi.mock('../api/notionClient.js', () => ({ getPage: vi.fn(), queryPage: vi.fn(), queryAll: vi.fn(), createPage: vi.fn(), updatePage: vi.fn() }));
vi.mock('../api/classes.js', async importOriginal => ({ ...(await importOriginal()), parseClass: value => value }));
vi.mock('../api/lessonLogs.js', async importOriginal => ({ ...(await importOriginal()), fetchLogsByClassIds: vi.fn() }));

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); setAuth(fixtureSession()); vi.clearAllMocks();
  getPage.mockResolvedValue({ id: 'class', studentIds: ['student'], datetime: '2026-10-10T10:00:00+09:00', duration: '60', lessonLogIds: [] });
  queryPage.mockResolvedValue({ results: [] });
});
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); notifyAuthChange(); });

describe('수업 상세 병렬 조회', () => {
  it('수업의 일지 응답을 기다리지 않고 학생별 준비 자료 조회를 시작한다', async () => {
    let respondLogs;
    fetchLogsByClassIds.mockImplementation(() => new Promise(resolve => { respondLogs = resolve; }));
    render(<MemoryRouter initialEntries={['/classes/class']}><Routes>
      <Route path="/classes/:id" element={<ClassDetailPage />} />
    </Routes></MemoryRouter>);
    await waitFor(() => expect(queryPage).toHaveBeenCalledOnce());
    expect(fetchLogsByClassIds).toHaveBeenCalledWith(['class']);
    expect(screen.queryByText('가상 학생')).toBeNull();
    await act(async () => respondLogs({}));
    expect(await screen.findByText('가상 학생', { selector: 'h1' })).toBeTruthy();
  });

  it('취소 상세는 예정 formula와 빈 자동 일지 안내 대신 취소를 보여주고 기존 작성 일지는 보존한다', async () => {
    getPage.mockResolvedValue({ id: 'class', studentIds: ['student'], datetime: '2026-10-10T10:00:00+09:00', duration: '60', notes: '🚫 취소', status: '예정', lessonLogIds: ['empty-log'] });
    fetchLogsByClassIds.mockResolvedValue({ class: { anyLogId: 'empty-log' } });
    const view = render(<MemoryRouter initialEntries={['/classes/class']}><Routes>
      <Route path="/classes/:id" element={<ClassDetailPage />} />
    </Routes></MemoryRouter>);
    expect(await screen.findByText('취소')).toBeTruthy();
    expect(screen.queryByText('예정')).toBeNull();
    expect(screen.queryByRole('link', { name: /수업 후 작성/ })).toBeNull();
    view.unmount();
    localStorage.clear(); sessionStorage.clear(); notifyAuthChange(); setAuth(fixtureSession());
    fetchLogsByClassIds.mockResolvedValue({ class: { writtenLogId: 'written-log', anyLogId: 'empty-log' } });
    render(<MemoryRouter initialEntries={['/classes/class']}><Routes>
      <Route path="/classes/:id" element={<ClassDetailPage />} />
    </Routes></MemoryRouter>);
    expect(await screen.findByRole('link', { name: /작성한 수업 내용을 확인/ })).toHaveProperty('href', expect.stringContaining('/logs/written-log'));
  });
});
