import { useSyncExternalStore } from 'react';
import { WORKER_URL } from '../config.js';
import { fetchWithTimeout } from './fetchTimeout.js';
import {
  teacherSession, sessionClaims, clearSensitiveCache, notifyAuthChange, subscribeAuthChanges,
  readStoredSession,
} from './authState.js';

/** 저장된 JWT 토큰 반환 (없으면 빈 문자열) */
export function getToken() {
  return teacherSession();
}

/** 강사용 v2 용도·역할·만료 확인. 실제 권한은 서버가 서명까지 검증한다. */
export function isAuthed() {
  return !!getToken();
}

export function useTeacherAuth() {
  return useSyncExternalStore(subscribeAuthChanges, isAuthed, () => false);
}

export function setAuth(token) {
  if (!sessionClaims(token, 'teacher', 'teacher')) throw new Error('유효한 강사 인증이 아닙니다.');
  clearSensitiveCache();
  localStorage.setItem('auth_token', token);
  // 라우팅 선호일 뿐 권한으로 사용하지 않는다.
  localStorage.setItem('teacher_device', '1');
  notifyAuthChange();
}

/** 토큰 삭제 (로그아웃 / 401 응답 시) */
export function clearAuth() {
  try { localStorage.removeItem('auth_token'); } catch {}
  try { sessionStorage.removeItem('auth_token'); } catch {}
  clearSensitiveCache();
  notifyAuthChange();
}

/** Explicit sign-out revokes this server session before clearing the browser. */
export async function logoutTeacher() {
  const bearer = getToken();
  if (!bearer) { clearAuth(); return; }
  const response = await fetchWithTimeout(`${WORKER_URL}/auth/logout`, {
    method: 'POST', headers: { Authorization: `Bearer ${bearer}` },
    credentials: 'omit', cache: 'no-store', redirect: 'error',
  });
  // An expired or already-revoked session cannot be used again. Other failures
  // keep the session so the user can retry rather than assume revocation worked.
  if (!response.ok && response.status !== 401) throw new Error('로그아웃하지 못했어요. 잠시 후 다시 시도해주세요.');
  if (readStoredSession('auth_token') === bearer) clearAuth();
}

export function handleTeacherAuthExpiry(bearer) {
  if (bearer && bearer === readStoredSession('auth_token')) clearAuth();
}
