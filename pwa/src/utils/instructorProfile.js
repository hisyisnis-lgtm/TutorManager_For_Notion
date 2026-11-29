import { prepareReviewPhoto } from './reviewPhoto.js';
import { captureAuthScope, isAuthScopeCurrent } from '../api/authState.js';

const PHOTO_KEY = 'instructor_profile_photo';

export function getInstructorPhoto() {
  try { return localStorage.getItem(PHOTO_KEY) || ''; } catch { return ''; }
}

export async function saveInstructorPhoto(file) {
  const scope = captureAuthScope();
  const photo = await prepareReviewPhoto(file, { maxEdge: 512, maxBytes: 128 * 1024, fileName: 'instructor-profile.jpg' });
  const value = await new Promise((resolve, reject) => {
    const reader = new window.FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('사진을 읽지 못했어요. 다시 선택해 주세요.'));
    reader.readAsDataURL(photo);
  });
  if (!isAuthScopeCurrent(scope)) throw new DOMException('로그인 상태가 바뀌었어요. 다시 등록해 주세요.', 'AbortError');
  localStorage.setItem(PHOTO_KEY, value);
  window.dispatchEvent(new Event('instructor-profile-change'));
  return value;
}

export function deleteInstructorPhoto() {
  localStorage.removeItem(PHOTO_KEY);
  window.dispatchEvent(new Event('instructor-profile-change'));
}
