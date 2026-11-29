import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { setAuth } from '../api/authUtils.js';
import { fixtureSession } from '../api/authFixtures.js';
import { notifyAuthChange } from '../api/authState.js';
import ClassDetailPage from './ClassDetailPage.jsx';
import LessonLogDetailPage from './LessonLogDetailPage.jsx';
import LessonLogFormPage from './LessonLogFormPage.jsx';
import { getPage, queryPage } from '../api/notionClient.js';

const routers = [];
const data = vi.hoisted(() => ({ students: [], names: {}, types: {} }));
vi.mock('../context/DataContext.jsx', () => ({ useData: () => ({ students: data.students, studentNameMap: data.names, classTypeMap: data.types }) }));
vi.mock('../api/notionClient.js', () => ({ getPage: vi.fn(), queryPage: vi.fn(), queryAll: vi.fn(), updatePage: vi.fn(), createPage: vi.fn(), deletePage: vi.fn() }));
vi.mock('../api/classes.js', async importOriginal => ({ ...(await importOriginal()), parseClass: value => value }));
vi.mock('../api/lessonLogs.js', async importOriginal => ({ ...(await importOriginal()), parseLessonLog: value => value, fetchLogsByClassIds: vi.fn().mockResolvedValue({}) }));
vi.mock('../components/students/StudentDetailAvatar.jsx', () => ({ default: ({ studentId, name, gender }) => <span data-testid="student-avatar" data-student-id={studentId || ''} data-gender={gender || 'unset'} aria-label={`${name} 프로필`} /> }));

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); setAuth(fixtureSession()); vi.clearAllMocks();
  data.students = [{ id: 'female', name: '지민', gender: 'female' }, { id: 'male', name: '도윤', gender: 'male' }];
  data.names = { male: '도윤', female: '지민' };
  data.types = {};
  queryPage.mockResolvedValue({ results: [] });
  getPage.mockImplementation(async id => ({
    id,
    studentIds: ['male', 'female'],
    classId: id === 'log' ? 'class' : null,
    datetime: '2026-11-29T10:00:00+09:00',
    duration: '60',
    content: '위치 표현 복습',
    homework: '', nextPrepare: '', memo: '', engagement: '',
  }));
});
afterEach(() => { cleanup(); routers.splice(0).forEach(router => router.dispose()); localStorage.clear(); sessionStorage.clear(); notifyAuthChange(); });

describe('수업·일지의 학생별 프로필 연결', () => {
  it.each([
    ['수업 상세', '/classes/class', '/classes/:id', ClassDetailPage],
    ['수업 일지 상세', '/logs/log', '/logs/:id', LessonLogDetailPage],
    ['수업 일지 편집', '/logs/log/edit', '/logs/:id/edit', LessonLogFormPage],
  ])('%s에서 각 학생 ID의 성별과 사진 조회 대상을 이름 옆에 전달한다', async (_label, url, route, Page) => {
    const router = createMemoryRouter([{ path: route, element: <Page /> }], { initialEntries: [url] });
    routers.push(router);
    render(<RouterProvider router={router} />);
    const avatars = await screen.findAllByTestId('student-avatar');
    expect(avatars).toHaveLength(2);
    expect(avatars.map(avatar => [avatar.dataset.studentId, avatar.dataset.gender])).toEqual([['male', 'male'], ['female', 'female']]);
    expect(avatars[0].parentElement.textContent).toBe('도윤');
    expect(avatars[1].parentElement.textContent).toBe('지민');
  });

  it('그룹 명단의 이름이 등록 학생과 같아도 게스트를 그 학생 사진·성별에 연결하지 않는다', async () => {
    data.types.group = { title: '온라인그룹수업' };
    getPage.mockResolvedValue({ id: 'class', title: '온라인 그룹수업', classTypeId: 'group', studentIds: [], roster: '도윤, 외부 참가자', datetime: '2026-11-29T10:00:00+09:00', duration: '60' });
    const router = createMemoryRouter([{ path: '/classes/:id', element: <ClassDetailPage /> }], { initialEntries: ['/classes/class'] });
    routers.push(router);
    render(<RouterProvider router={router} />);
    const avatars = await screen.findAllByTestId('student-avatar');
    expect(avatars).toHaveLength(2);
    for (const avatar of avatars) {
      expect(avatar.dataset.studentId).toBe('');
      expect(avatar.dataset.gender).toBe('unset');
    }
    expect(screen.getAllByText('도윤', { selector: 'h1' })).toHaveLength(1);
    expect(screen.queryByText('수강생')).toBeNull();
  });
});
