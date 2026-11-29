import { requireStudentAppContext, studentAppJson, studentAppResponse } from './studentApp.js';
import { getStudentAppContext } from './studentAppState.js';
import { prepareReviewPhoto } from '../utils/reviewPhoto.js';

const AVATAR_PATH = '/avatar';
const MAX_PHOTO_BYTES = 128 * 1024;
function requireAvatar(scope) {
  const context = requireStudentAppContext(scope);
  if (context.capabilities?.avatar !== true) throw Object.assign(new Error('프로필 사진을 이용할 수 없어요. 로그인 상태를 다시 확인해 주세요.'), { status: 403 });
  return context;
}

export async function getStudentProfilePhoto(scope, signal) {
  const context = requireAvatar(scope);
  const response = await studentAppResponse(AVATAR_PATH, { scope, signal }).catch(error => {
    if (error.status === 404 && error.code === 'avatar_not_found') return null;
    throw error;
  });
  const photo = response ? await response.blob() : null;
  if (signal?.aborted || getStudentAppContext() !== context) {
    throw new DOMException('로그인 상태가 바뀌었습니다. 다시 확인해 주세요.', 'AbortError');
  }
  if (photo && (photo.type !== 'image/jpeg' || !photo.size || photo.size > MAX_PHOTO_BYTES)) {
    throw new Error('프로필 사진을 열지 못했어요. 잠시 후 다시 시도해 주세요.');
  }
  return photo;
}

export async function saveStudentProfilePhoto(scope, photo, signal) {
  requireAvatar(scope);
  const result = await studentAppJson(AVATAR_PATH, { scope, method: 'PUT', body: photo, signal });
  if (result.ok !== true) throw new Error('프로필 사진을 저장하지 못했어요.');
}

export async function deleteStudentProfilePhoto(scope, signal) {
  requireAvatar(scope);
  const result = await studentAppJson(AVATAR_PATH, { scope, method: 'DELETE', signal });
  if (result.ok !== true) throw new Error('프로필 사진을 삭제하지 못했어요.');
}

export function prepareStudentProfilePhoto(file) {
  return prepareReviewPhoto(file, { maxEdge: 512, maxBytes: MAX_PHOTO_BYTES, fileName: 'profile-photo.jpg' });
}
