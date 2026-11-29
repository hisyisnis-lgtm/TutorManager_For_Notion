import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import StudentDetailAvatar from './StudentDetailAvatar.jsx';
import { getTeacherStudentAvatar } from '../../api/teacherStudentAvatar.js';
import { getStudentAppAccess } from '../../api/studentAppAccess.js';

const auth = vi.hoisted(() => ({ token: 'teacher', revision: 0, listeners: new Set() }));
vi.mock('../../api/teacherStudentAvatar.js', () => ({ getTeacherStudentAvatar: vi.fn() }));
vi.mock('../../api/studentAppAccess.js', () => ({ getStudentAppAccess: vi.fn() }));
vi.mock('../../api/authUtils.js', () => ({ getToken: () => auth.token }));
vi.mock('../../api/authState.js', () => ({ getAuthRevision: () => auth.revision,
  subscribeAuthChanges: callback => { auth.listeners.add(callback); return () => auth.listeners.delete(callback); } }));
beforeEach(() => {
  auth.token = 'teacher'; auth.revision = 0; vi.resetAllMocks();
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = vi.fn(() => 'blob:current-avatar');
    static revokeObjectURL = vi.fn();
  });
  getTeacherStudentAvatar.mockResolvedValue(null);
  getStudentAppAccess.mockResolvedValue({ allowed: true, revision: 1, sync: { ready: true, homeworkEnabled: true } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('학생 상세 프로필', () => {
  it('기본 프로필에서 시작하고 포커스 복귀 때 새 사진과 삭제를 다시 읽는다', async () => {
    render(<StudentDetailAvatar studentId="one" name="도윤" provided accessRevision={1} />);
    await waitFor(() => expect(getTeacherStudentAvatar).toHaveBeenCalledOnce());
    expect(screen.queryByRole('img')).toBeNull();
    getTeacherStudentAvatar.mockResolvedValue(new Blob(['photo'], { type: 'image/jpeg' }));
    fireEvent.focus(window);
    expect((await screen.findByRole('img')).getAttribute('src')).toBe('blob:current-avatar');
    getTeacherStudentAvatar.mockResolvedValue(null);
    fireEvent.focus(window);
    await waitFor(() => expect(screen.queryByRole('img')).toBeNull());
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:current-avatar');
  });
  it('학생 이동 후 도착한 이전 학생 사진은 표시하지 않고 이전 조회를 취소한다', async () => {
    let finish, oldSignal;
    getTeacherStudentAvatar.mockImplementationOnce((_id, { signal }) => { oldSignal = signal; return new Promise(resolve => { finish = resolve; }); });
    const view = render(<StudentDetailAvatar studentId="one" name="도윤" provided accessRevision={1} />);
    getTeacherStudentAvatar.mockResolvedValue(new Blob(['two']));
    view.rerender(<StudentDetailAvatar studentId="two" name="지민" provided accessRevision={1} />);
    expect((await screen.findByAltText('지민 프로필')).getAttribute('src')).toBe('blob:current-avatar');
    await act(async () => finish(new Blob(['one'])));
    expect(oldSignal.aborted).toBe(true);
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(screen.queryByAltText('도윤 프로필')).toBeNull();
  });
  it('로그아웃 때 표시 중인 사진과 object URL을 즉시 정리한다', async () => {
    getTeacherStudentAvatar.mockResolvedValue(new Blob(['photo']));
    render(<StudentDetailAvatar studentId="one" name="도윤" provided accessRevision={1} />);
    await screen.findByRole('img');
    await act(async () => { auth.token = ''; auth.revision++; auth.listeners.forEach(listener => listener()); });
    expect(screen.queryByRole('img')).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:current-avatar');
    expect(getTeacherStudentAvatar).toHaveBeenCalledOnce();
  });
  it('제공 상태 확인 전에는 사진을 읽지 않고 검증 후에만 읽는다', async () => {
    getTeacherStudentAvatar.mockResolvedValue(new Blob(['photo']));
    const view = render(<StudentDetailAvatar studentId="one" name="도윤" provided={null} />);
    fireEvent.focus(window);
    expect(getTeacherStudentAvatar).not.toHaveBeenCalled();
    expect(screen.queryByRole('img')).toBeNull();
    view.rerender(<StudentDetailAvatar studentId="one" name="도윤" provided accessRevision={1} />);
    await screen.findByRole('img');
    view.rerender(<StudentDetailAvatar studentId="one" name="도윤" provided={null} accessRevision={1} />);
    expect(screen.queryByRole('img')).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:current-avatar');
    fireEvent.focus(window);
    expect(getTeacherStudentAvatar).toHaveBeenCalledOnce();
  });
  it('제공 해제 즉시 기존 URL과 진행 중 조회를 폐기하고 늦은 사진을 무시한 뒤 재승인 때 다시 읽는다', async () => {
    getTeacherStudentAvatar.mockResolvedValue(new Blob(['first']));
    const view = render(<StudentDetailAvatar studentId="one" name="도윤" provided accessRevision={1} />);
    await screen.findByRole('img');
    let finish, oldSignal;
    getTeacherStudentAvatar.mockImplementationOnce((_id, { signal }) => {
      oldSignal = signal;
      return new Promise(resolve => { finish = resolve; });
    });
    fireEvent.focus(window);
    expect(getTeacherStudentAvatar).toHaveBeenCalledTimes(2);
    view.rerender(<StudentDetailAvatar studentId="one" name="도윤" provided={false} accessRevision={2} />);
    expect(screen.queryByRole('img')).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:current-avatar');
    expect(oldSignal.aborted).toBe(true);
    await act(async () => finish(new Blob(['stale'])));
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    fireEvent.focus(window);
    expect(getTeacherStudentAvatar).toHaveBeenCalledTimes(2);
    URL.createObjectURL.mockReturnValue('blob:approved-avatar');
    view.rerender(<StudentDetailAvatar studentId="one" name="도윤" provided accessRevision={3} />);
    expect((await screen.findByRole('img')).getAttribute('src')).toBe('blob:approved-avatar');
    expect(getTeacherStudentAvatar).toHaveBeenCalledTimes(3);
  });
  it('제공 상태가 같아도 access revision이 바뀌면 기존 사진을 숨기고 새 권한으로 재조회한다', async () => {
    getTeacherStudentAvatar.mockResolvedValueOnce(new Blob(['first']));
    const view = render(<StudentDetailAvatar studentId="one" name="도윤" provided accessRevision={1} />);
    await screen.findByRole('img');
    let finish;
    getTeacherStudentAvatar.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    view.rerender(<StudentDetailAvatar studentId="one" name="도윤" provided accessRevision={2} />);
    expect(screen.queryByRole('img')).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:current-avatar');
    expect(getTeacherStudentAvatar).toHaveBeenCalledTimes(2);
    URL.createObjectURL.mockReturnValue('blob:new-revision');
    await act(async () => finish(new Blob(['latest'])));
    expect(screen.getByRole('img').getAttribute('src')).toBe('blob:new-revision');
  });

  it.each([['male', 'male'], ['여성', 'female']])('사진이 없는 %s 학생은 해당 기본 아이콘을 표시한다', (gender, filename) => {
    const { container } = render(<StudentDetailAvatar studentId="one" name="도윤" gender={gender} provided={false} />);
    expect(container.querySelector('img').getAttribute('src')).toBe(`/icons/student-avatar/${filename}.svg`);
    expect(screen.queryByRole('img')).toBeNull();
    expect(getTeacherStudentAvatar).not.toHaveBeenCalled();
  });

  it.each([null, 'unknown', '기타'])('성별 %s은 이름에서 추정하지 않고 중립 아이콘을 표시한다', gender => {
    const { container } = render(<StudentDetailAvatar studentId="one" name="여성" gender={gender} provided={false} />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();
  });

  it('등록 사진을 성별 기본 아이콘보다 우선하고 이미지 오류가 나면 해당 성별로 복귀한다', async () => {
    getTeacherStudentAvatar.mockResolvedValue(new Blob(['photo']));
    const { container } = render(<StudentDetailAvatar studentId="one" name="도윤" gender="male" provided />);
    const image = await screen.findByAltText('도윤 프로필');
    expect(image.getAttribute('src')).toBe('blob:current-avatar');
    expect(container.querySelectorAll('img')).toHaveLength(1);
    fireEvent.error(image);
    expect(screen.queryByAltText('도윤 프로필')).toBeNull();
    expect(container.querySelector('img').getAttribute('src')).toBe('/icons/student-avatar/male.svg');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:current-avatar');
    expect(container.firstChild.dataset.studentAvatarLoading).toBe('false');
  });

  it('다른 상세 화면은 제공 권한과 동기화 확인이 끝난 다음에만 사진을 읽는다', async () => {
    let finishAccess;
    getStudentAppAccess.mockImplementationOnce(() => new Promise(resolve => { finishAccess = resolve; }));
    getTeacherStudentAvatar.mockResolvedValue(new Blob(['photo']));
    const { container } = render(<StudentDetailAvatar studentId="one" name="도윤" gender="male" />);
    expect(container.firstChild.dataset.studentAvatarLoading).toBe('true');
    expect(getTeacherStudentAvatar).not.toHaveBeenCalled();
    await act(async () => finishAccess({ allowed: true, revision: 1, sync: { ready: true, homeworkEnabled: true } }));
    await screen.findByAltText('도윤 프로필');
    expect(getStudentAppAccess).toHaveBeenCalledWith('one', expect.objectContaining({ signal: expect.objectContaining({ aborted: false }) }));
    expect(container.firstChild.dataset.studentAvatarLoading).toBe('false');
  });

  it.each([
    { allowed: false, sync: { ready: true, homeworkEnabled: false } },
    { allowed: true, sync: { ready: false, homeworkEnabled: true } },
    { allowed: true, sync: { ready: true, homeworkEnabled: false } },
  ])('미제공·동기화 미확인 상태에서는 자동 사진 조회를 하지 않는다', async access => {
    getStudentAppAccess.mockResolvedValue(access);
    const { container } = render(<StudentDetailAvatar studentId="one" name="도윤" gender="female" />);
    await waitFor(() => expect(container.firstChild.dataset.studentAvatarLoading).toBe('false'));
    expect(getTeacherStudentAvatar).not.toHaveBeenCalled();
    expect(container.querySelector('img').getAttribute('src')).toBe('/icons/student-avatar/female.svg');
  });

  it.each([new Error('unavailable'), new DOMException('timeout', 'AbortError')])('권한 조회 실패도 기본 프로필로 끝나며 이미지 내보내기 대기가 해제된다', async failure => {
    getStudentAppAccess.mockRejectedValue(failure);
    const { container } = render(<StudentDetailAvatar studentId="one" name="도윤" />);
    await waitFor(() => expect(container.firstChild.dataset.studentAvatarLoading).toBe('false'));
    expect(getTeacherStudentAvatar).not.toHaveBeenCalled();
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('포커스 복귀 즉시 과거 사진을 버리고 재확인 결과 미제공이면 기본 프로필을 유지한다', async () => {
    getTeacherStudentAvatar.mockResolvedValue(new Blob(['photo']));
    const { container } = render(<StudentDetailAvatar studentId="one" name="도윤" gender="male" />);
    await screen.findByAltText('도윤 프로필');
    let finishAccess;
    getStudentAppAccess.mockImplementationOnce(() => new Promise(resolve => { finishAccess = resolve; }));
    fireEvent.focus(window);
    expect(screen.queryByAltText('도윤 프로필')).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:current-avatar');
    expect(container.firstChild.dataset.studentAvatarLoading).toBe('true');
    await act(async () => finishAccess({ allowed: false, sync: { ready: true, homeworkEnabled: false } }));
    expect(container.firstChild.dataset.studentAvatarLoading).toBe('false');
    expect(getTeacherStudentAvatar).toHaveBeenCalledOnce();
  });

  it('학생이 바뀐 뒤 늦게 끝난 이전 권한 조회로 이전 사진을 요청하지 않는다', async () => {
    let finishAccess, previousSignal;
    getStudentAppAccess.mockImplementationOnce((_id, { signal }) => {
      previousSignal = signal;
      return new Promise(resolve => { finishAccess = resolve; });
    });
    getTeacherStudentAvatar.mockResolvedValue(new Blob(['current']));
    const view = render(<StudentDetailAvatar studentId="one" name="도윤" />);
    view.rerender(<StudentDetailAvatar studentId="two" name="지민" />);
    await screen.findByAltText('지민 프로필');
    await act(async () => finishAccess({ allowed: true, sync: { ready: true, homeworkEnabled: true } }));
    expect(previousSignal.aborted).toBe(true);
    expect(getTeacherStudentAvatar).toHaveBeenCalledOnce();
    expect(getTeacherStudentAvatar).toHaveBeenCalledWith('two', expect.any(Object));
  });

  it('학생 ID가 없는 게스트는 전달된 성별도 사용하지 않고 권한·사진을 조회하지 않는다', () => {
    const { container } = render(<StudentDetailAvatar name="게스트" gender="female" />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.firstChild.dataset.studentAvatarLoading).toBe('false');
    expect(getStudentAppAccess).not.toHaveBeenCalled();
    expect(getTeacherStudentAvatar).not.toHaveBeenCalled();
  });
});
