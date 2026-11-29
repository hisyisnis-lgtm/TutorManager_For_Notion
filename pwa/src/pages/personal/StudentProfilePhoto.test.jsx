import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useStudentProfilePhoto } from './StudentProfilePhoto.jsx';
import { getStudentProfilePhoto, saveStudentProfilePhoto } from '../../api/studentProfilePhoto.js';
import { normalizeStudentAppContext, setStudentAppContext } from '../../api/studentAppState.js';
import { notifyAuthChange } from '../../api/authState.js';

vi.mock('../../api/studentProfilePhoto.js', () => ({ getStudentProfilePhoto: vi.fn(), saveStudentProfilePhoto: vi.fn(), deleteStudentProfilePhoto: vi.fn(), prepareStudentProfilePhoto: vi.fn() }));
const member = normalizeStudentAppContext({ allowed: true, authKind: 'member', memberId: 'fixture-member', studentId: 'fixture-student', revision: 1, studentScope: 'fixture-scope' });
beforeEach(() => { vi.resetAllMocks(); setStudentAppContext(member); notifyAuthChange(); });
afterEach(() => { cleanup(); setStudentAppContext(null); notifyAuthChange(); });

describe('프로필 사진 capability', () => {
  it('비활성 상태는 mount·focus·새로고침·저장 모두 회원 사진 API를 호출하지 않는다', async () => {
    const { result } = renderHook(() => useStudentProfilePhoto(member.scope, { enabled: false }));
    await act(async () => { window.dispatchEvent(new Event('focus')); await result.current.refresh(); });
    await expect(result.current.save(new Blob())).resolves.toBe(false);
    expect(getStudentProfilePhoto).not.toHaveBeenCalled();
    expect(saveStudentProfilePhoto).not.toHaveBeenCalled();
    expect(result.current.photoUrl).toBeNull();
  });
  it('권한 변경은 진행중 사진 조회를 취소하고 늦은 사진을 노출하지 않는다', async () => {
    let finish;
    getStudentProfilePhoto.mockImplementation((_scope, signal) => new Promise(resolve => { finish = resolve; expect(signal.aborted).toBe(false); }));
    const { result, rerender } = renderHook(({ enabled }) => useStudentProfilePhoto(member.scope, { enabled }), { initialProps: { enabled: true } });
    const signal = getStudentProfilePhoto.mock.calls[0][1];
    rerender({ enabled: false });
    expect(signal.aborted).toBe(true);
    await act(async () => finish(new Blob(['private-photo'], { type: 'image/jpeg' })));
    expect(result.current.photo).toBeUndefined();
    expect(result.current.photoUrl).toBeNull();
  });
});
