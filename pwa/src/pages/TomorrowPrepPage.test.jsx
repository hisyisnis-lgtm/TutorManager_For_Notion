import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import TomorrowPrepPage, { waitForPrepAvatarMedia } from './TomorrowPrepPage.jsx';
import { getPage, queryPage } from '../api/notionClient.js';

const fixture = vi.hoisted(() => ({ names: {}, students: [] }));
vi.mock('../context/DataContext.jsx', () => ({ useData: () => ({ studentNameMap: fixture.names, students: fixture.students }) }));
vi.mock('../api/notionClient.js', () => ({ getPage: vi.fn(), queryPage: vi.fn() }));
vi.mock('../api/classes.js', () => ({ CLASSES_DB: 'classes', parseClass: page => page }));
vi.mock('../api/lessonLogs.js', () => ({ parseLessonLog: page => page, isEmpty: log => !log.content }));
vi.mock('../hooks/useCachedResource.js', () => ({ swrLoad: async (_key, fetcher, apply) => apply(await fetcher()) }));
vi.mock('embla-carousel-react', () => ({ default: () => [() => {}, null] }));
vi.mock('../components/students/StudentDetailAvatar.jsx', () => ({ default: ({ studentId, gender }) => <span data-testid="prep-avatar" data-student-id={studentId || ''} data-gender={gender || 'unset'} data-student-avatar-loading="false" /> }));
vi.mock('modern-screenshot', () => ({ domToPng: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
afterEach(() => { cleanup(); vi.clearAllMocks(); fixture.names = {}; fixture.students = []; });

describe('수업 준비의 학생 이름', () => {
  it('학생 이름이 먼저 도착하고 일지가 나중에 도착해도 최신 이름을 표시한다', async () => {
    let finishLog;
    getPage.mockImplementation(() => new Promise(resolve => { finishLog = resolve; }));
    queryPage.mockResolvedValueOnce({ results: [{ id: 'next', studentIds: ['student'], datetime: '2026-11-26T17:00:00+09:00', duration: '60' }] })
      .mockResolvedValueOnce({ results: [{ id: 'previous', studentIds: ['student'], datetime: '2026-11-25T17:00:00+09:00', lessonLogIds: ['log'] }] });
    const view = render(<MemoryRouter><TomorrowPrepPage /></MemoryRouter>);
    await act(async () => {});
    expect(getPage).toHaveBeenCalledWith('log');
    fixture.names = { student: '도윤' };
    fixture.students = [{ id: 'student', name: '도윤', gender: 'male' }];
    view.rerender(<MemoryRouter><TomorrowPrepPage /></MemoryRouter>);
    await act(async () => finishLog({ content: '위치 표현을 복습했어요.' }));
    expect(await screen.findByRole('heading', { name: '도윤' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '학생' })).toBeNull();
    const avatars = screen.getAllByTestId('prep-avatar');
    expect(avatars).toHaveLength(2); // 화면과 PNG 저장용 헤더 모두 최신 학생 정보를 사용
    for (const avatar of avatars) {
      expect(avatar.dataset.studentId).toBe('student');
      expect(avatar.dataset.gender).toBe('male');
    }
  });
});


describe('수업 준비 이미지 저장의 프로필 대기', () => {
  it('사진 조회와 이미지 로드가 모두 끝난 후에 캡처를 허용한다', async () => {
    const node = document.createElement('div');
    node.innerHTML = '<div data-student-avatar-loading="true"><img alt="프로필" /></div>';
    const avatar = node.firstElementChild;
    const image = node.querySelector('img');
    Object.defineProperty(image, 'complete', { configurable: true, writable: true, value: false });
    let resolved = false;
    const pending = waitForPrepAvatarMedia(node).then(() => { resolved = true; });
    avatar.dataset.studentAvatarLoading = 'false';
    await Promise.resolve();
    expect(resolved).toBe(false);
    image.complete = true;
    fireEvent.load(image);
    await pending;
    expect(resolved).toBe(true);
  });

  it('사진 조회가 끝나지 않으면 기본 아이콘으로 잘못 저장하지 않고 오류를 반환한다', async () => {
    const node = document.createElement('div');
    node.innerHTML = '<div data-student-avatar-loading="true"></div>';
    await expect(waitForPrepAvatarMedia(node, 5)).rejects.toThrow('프로필 사진을 불러오는 중이에요');
  });

  it('사진 오류로 fallback이 교체될 때까지 기다리고 중립·성별 아이콘을 캡처한다', async () => {
    const node = document.createElement('div');
    node.innerHTML = '<div data-student-avatar-loading="false"><img alt="실패한 사진" /></div>';
    const image = node.querySelector('img');
    Object.defineProperty(image, 'complete', { configurable: true, writable: true, value: false });
    const pending = waitForPrepAvatarMedia(node);
    image.complete = true;
    fireEvent.error(image);
    node.firstElementChild.innerHTML = '<svg aria-label="기본 프로필"></svg>';
    await pending;
    await waitFor(() => expect(node.querySelector('img')).toBeNull());
    expect(node.querySelector('svg')).toBeTruthy();
  });
});
