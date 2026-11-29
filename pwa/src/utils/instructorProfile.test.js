import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureSession } from '../api/authFixtures.js';
import { setAuth, clearAuth } from '../api/authUtils.js';
import { prepareReviewPhoto } from './reviewPhoto.js';
import { getInstructorPhoto, saveInstructorPhoto, deleteInstructorPhoto } from './instructorProfile.js';

vi.mock('./reviewPhoto.js', () => ({ prepareReviewPhoto: vi.fn() }));
const photo = () => new File(['fixture-image'], 'photo.jpg', { type: 'image/jpeg' });

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); setAuth(fixtureSession('teacher'));
  prepareReviewPhoto.mockReset().mockImplementation(async file => file);
});
afterEach(() => { vi.restoreAllMocks(); clearAuth(); localStorage.clear(); sessionStorage.clear(); });

describe('강사 기기 프로필 사진', () => {
  it('검증·축소한 사진을 저장하고 변경 알림을 보낸 뒤 삭제한다', async () => {
    const changed = vi.fn();
    window.addEventListener('instructor-profile-change', changed);
    const file = photo();
    const value = await saveInstructorPhoto(file);
    expect(prepareReviewPhoto).toHaveBeenCalledWith(file, { maxEdge: 512, maxBytes: 128 * 1024, fileName: 'instructor-profile.jpg' });
    expect(value).toMatch(/^data:image\/jpeg;base64,/);
    expect(getInstructorPhoto()).toBe(value);
    deleteInstructorPhoto();
    expect(getInstructorPhoto()).toBe('');
    expect(changed).toHaveBeenCalledTimes(2);
    window.removeEventListener('instructor-profile-change', changed);
  });

  it('사진을 준비하는 동안 로그아웃하면 저장을 취소한다', async () => {
    let finish;
    prepareReviewPhoto.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const pending = saveInstructorPhoto(photo());
    clearAuth();
    finish(photo());
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(getInstructorPhoto()).toBe('');
  });

  it('기기 저장 실패를 호출자에게 전달하고 이전 사진을 유지한다', async () => {
    localStorage.setItem('instructor_profile_photo', 'previous-photo');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('저장 공간 부족'); });
    await expect(saveInstructorPhoto(photo())).rejects.toThrow('저장 공간 부족');
    expect(getInstructorPhoto()).toBe('previous-photo');
  });
});
