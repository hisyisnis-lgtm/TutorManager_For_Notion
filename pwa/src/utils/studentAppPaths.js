import { legacyStudentProof } from './studentHandoffState.js';
const fixedRoute = /^\/(?:homework\/[a-zA-Z0-9_-]+|notice\/[a-zA-Z0-9_-]+|consent|panda)\/?$/;
export const STUDENT_APP_ORIGIN = 'https://tiantianchinese.com';

// 이 경로는 학생 자료가 아니라 독립 게임의 이전 진입점이다.
export function isLegacyStudentGamePath(path) {
  return /^\/(?:personal|student)\/[^/]+\/game\/tone\/?$/.test(String(path).split(/[?#]/)[0]);
}

export function canonicalStudentPath(path) {
  const clean = String(path).split(/[?#]/)[0];
  if (isLegacyStudentGamePath(clean)) return null;
  const match = clean.match(/^\/(?:personal|student)(\/.*)?$/);
  if (!match) return null;
  const suffix = match[1] || '/';
  if (suffix === '/') return '/personal/';
  if (fixedRoute.test(suffix)) return `/personal${suffix.replace(/\/$/, '')}`;
  const legacySuffix = suffix.replace(/^\/[^/]+/, '');
  return fixedRoute.test(legacySuffix) ? `/personal${legacySuffix.replace(/\/$/, '')}` : '/personal/';
}

function studentEntryPath(location) {
  const hash = typeof location?.hash === 'string' && location.hash.startsWith('#/') ? location.hash.slice(1) : '';
  // 게임 해시가 붙은 루트 진입을 학생 홈으로 축약하지 않는다.
  if (isLegacyStudentGamePath(hash)) return null;
  return canonicalStudentPath(hash) || canonicalStudentPath(location?.pathname);
}

// 자격정보나 입력한 origin은 목적지에 사용하지 않는다. 개발 중에만 같은
// 서버의 학생 전용 HTML을 열어 운영 계정 없이 화면을 검수할 수 있다.
export function studentAppRedirectTarget(location, { development = false } = {}) {
  const path = studentEntryPath(location);
  if (!path) return null;
  return development ? `/student.html#${path}` : `${STUDENT_APP_ORIGIN}${path}`;
}

export function redirectStudentAppEntry(browser = typeof window === 'undefined' ? null : window, options) {
  if (!browser) return false;
  let target = studentAppRedirectTarget(browser.location, options);
  if (!target) return false;
  if (!options?.development && legacyStudentProof(browser).state === 'ready') target += '#student-transfer-ready';
  const here = `${browser.location.origin}${browser.location.pathname}${browser.location.search || ''}${browser.location.hash || ''}`;
  const destination = target.startsWith('/') ? `${browser.location.origin}${target}` : target;
  if (destination === here) return false;
  try { browser.localStorage.removeItem('personal_student_token'); } catch { /* 저장소 차단 */ }
  // 이동 요청의 referrer에도 옛 개인 코드와 query/hash를 남기지 않는다.
  try { browser.history.replaceState(null, '', studentEntryPath(browser.location)); } catch { /* 제한된 history */ }
  browser.location.replace(target);
  return true;
}

export function normalizeStudentAppEntry() {
  if (typeof window === 'undefined') return false;
  const target = studentEntryPath(window.location);
  if (!target) return false;
  try { localStorage.removeItem('personal_student_token'); } catch { /* 저장소 차단 */ }
  if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== target) {
    window.history.replaceState(null, '', target);
  }
  return true;
}

// Preserve the old game callers while routing member/student scopes to the canonical app.
export function studentPagePath(scope, suffix = '') {
  const tail = suffix ? '/' + suffix.replace(/^\/+/, '') : '/';
  return '/personal' + tail;
}
