import { captureLegacyStudentHint, legacyStudentProof, LEGACY_STUDENT_APP_ORIGIN } from './studentHandoffState.js';
const fixedRoute = /^\/(?:homework\/[a-zA-Z0-9_-]+|notice\/[a-zA-Z0-9_-]+|consent|panda)\/?$/;
export const STUDENT_APP_ORIGIN = 'https://tiantianchinese.com';
export const STUDENT_APP_INSTALLED_DEVICE_KEY = 'student_app_installed_device_v1';

// iOS opens another origin outside the installed app in Safari View Controller.
// Only an existing installation on the trusted legacy origin keeps its address.
export function isLegacyInstalledStudentApp(browser = typeof window === 'undefined' ? null : window) {
  if (browser?.location?.origin !== LEGACY_STUDENT_APP_ORIGIN) return false;
  try {
    return browser.navigator?.standalone === true || browser.matchMedia?.('(display-mode: standalone)').matches === true;
  } catch { return false; }
}

export function restoreLegacyRootStudentEntry(browser = typeof window === 'undefined' ? null : window) {
  if (!isLegacyInstalledStudentApp(browser) || browser.location.pathname !== '/'
    || !['', '#', '#/'].includes(browser.location.hash || '')) return false;
  try {
    // The teacher routing hint survives logout and must remain authoritative.
    if (browser.localStorage.getItem('auth_token') || browser.localStorage.getItem('teacher_device')) return false;
    // This role hint contains no identity or credential. It only chooses the
    // student login shell after legacy JWT expiry; StudentAuthGate still checks
    // the current HttpOnly session and grant before displaying any data.
    if (browser.localStorage.getItem(STUDENT_APP_INSTALLED_DEVICE_KEY) !== '1'
      && legacyStudentProof(browser).state !== 'ready') return false;
    browser.history.replaceState(null, '', '/personal/');
    return true;
  } catch { return false; }
}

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
  if (!options?.development && isLegacyInstalledStudentApp(browser)) return false;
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

export function normalizeStudentAppEntry(browser = typeof window === 'undefined' ? null : window) {
  if (!browser) return false;
  const target = studentEntryPath(browser.location);
  if (!target) return false;
  try { browser.localStorage.removeItem('personal_student_token'); } catch { /* 저장소 차단 */ }
  if (`${browser.location.pathname}${browser.location.search}${browser.location.hash}` !== target) {
    browser.history.replaceState(null, '', target);
  }
  return true;
}

export function prepareStudentAppEntry(browser = typeof window === 'undefined' ? null : window) {
  if (!browser) return false;
  // Capture the selected legacy identity before stripping the old URL code.
  captureLegacyStudentHint(browser);
  if (browser.location.origin === LEGACY_STUDENT_APP_ORIGIN && !isLegacyInstalledStudentApp(browser)) {
    return redirectStudentAppEntry(browser);
  }
  if (isLegacyInstalledStudentApp(browser) && studentEntryPath(browser.location)) {
    try { browser.localStorage.setItem(STUDENT_APP_INSTALLED_DEVICE_KEY, '1'); } catch { /* 선택적 비보안 진입 힌트 */ }
  }
  normalizeStudentAppEntry(browser);
  return false;
}

// Preserve the old game callers while routing member/student scopes to the canonical app.
export function studentPagePath(scope, suffix = '') {
  const tail = suffix ? '/' + suffix.replace(/^\/+/, '') : '/';
  return '/personal' + tail;
}
