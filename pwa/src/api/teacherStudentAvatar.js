import { WORKER_URL } from '../config.js';
import { fetchWithTimeout } from './fetchTimeout.js';
import { getToken, handleTeacherAuthExpiry } from './authUtils.js';
import { getAuthRevision } from './authState.js';

const MAX_PHOTO_BYTES = 128 * 1024;
const changed = () => new DOMException('로그인 상태가 바뀌었습니다.', 'AbortError');

export async function getTeacherStudentAvatar(studentId, { signal } = {}) {
  const bearer = getToken(), revision = getAuthRevision();
  if (!bearer) throw changed();
  const current = () => !signal?.aborted && bearer === getToken() && revision === getAuthRevision();
  const response = await fetchWithTimeout(`${WORKER_URL}/api/site/admin/student-app/avatar/${encodeURIComponent(studentId)}`, {
    signal, cache: 'no-store', headers: { Authorization: `Bearer ${bearer}` },
  });
  if (!current()) throw changed();
  if (response.status === 401) handleTeacherAuthExpiry(bearer);
  if (response.status === 404) return null;
  if (!response.ok) {
    const error = new Error('프로필 사진을 불러오지 못했어요.');
    error.status = response.status;
    throw error;
  }
  if (response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'image/jpeg') throw new Error('프로필 사진을 읽을 수 없어요.');
  const photo = await response.blob();
  if (!current()) throw changed();
  if (!photo.size || photo.size > MAX_PHOTO_BYTES) throw new Error('프로필 사진을 읽을 수 없어요.');
  return photo;
}
