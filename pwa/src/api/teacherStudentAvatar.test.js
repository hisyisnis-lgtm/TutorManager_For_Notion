import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTeacherStudentAvatar } from './teacherStudentAvatar.js';
import { fetchWithTimeout } from './fetchTimeout.js';
import { getToken, handleTeacherAuthExpiry } from './authUtils.js';
import { getAuthRevision } from './authState.js';

vi.mock('./fetchTimeout.js', () => ({ fetchWithTimeout: vi.fn() }));
vi.mock('./authUtils.js', () => ({ getToken: vi.fn(), handleTeacherAuthExpiry: vi.fn() }));
vi.mock('./authState.js', () => ({ getAuthRevision: vi.fn() }));
beforeEach(() => { vi.resetAllMocks(); getToken.mockReturnValue('teacher'); getAuthRevision.mockReturnValue(1); });
afterEach(() => vi.restoreAllMocks());

describe('강사 학생 사진 API', () => {
  it('teacher bearer와 no-store로 JPEG를 조회한다', async () => {
    fetchWithTimeout.mockResolvedValue(new Response(new Uint8Array([255, 216, 255, 217]), { headers: { 'Content-Type': 'image/jpeg' } }));
    const controller = new AbortController();
    const blob = await getTeacherStudentAvatar('student-one', { signal: controller.signal });
    expect(blob.type).toBe('image/jpeg');
    expect(fetchWithTimeout).toHaveBeenCalledWith(expect.stringContaining('/api/site/admin/student-app/avatar/student-one'), {
      signal: controller.signal, cache: 'no-store', headers: { Authorization: 'Bearer teacher' },
    });
  });
  it('등록된 사진이 없으면 기본 프로필을 위한 null을 반환한다', async () => {
    fetchWithTimeout.mockResolvedValue(new Response(null, { status: 404 }));
    expect(await getTeacherStudentAvatar('student')).toBeNull();
  });
  it('만료된 강사 세션을 정리하고 실패를 빈 사진으로 위장하지 않는다', async () => {
    fetchWithTimeout.mockResolvedValue(new Response(null, { status: 401 }));
    await expect(getTeacherStudentAvatar('student')).rejects.toMatchObject({ status: 401 });
    expect(handleTeacherAuthExpiry).toHaveBeenCalledWith('teacher');
  });
  it('로그인 상태가 바뀌는 동안 도착한 사진은 폐기한다', async () => {
    let finish;
    fetchWithTimeout.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const pending = getTeacherStudentAvatar('student');
    getAuthRevision.mockReturnValue(2);
    finish(new Response(new Uint8Array([1]), { headers: { 'Content-Type': 'image/jpeg' } }));
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
  it('JPEG가 아닌 응답과 과대 사진을 거부한다', async () => {
    fetchWithTimeout.mockResolvedValue(new Response('<html>', { headers: { 'Content-Type': 'text/html' } }));
    await expect(getTeacherStudentAvatar('student')).rejects.toThrow('사진');
    fetchWithTimeout.mockResolvedValue(new Response(new Uint8Array(128 * 1024 + 1), { headers: { 'Content-Type': 'image/jpeg' } }));
    await expect(getTeacherStudentAvatar('student')).rejects.toThrow('사진');
  });
});
