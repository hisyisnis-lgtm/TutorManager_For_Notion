import { sessionClaims } from '../api/authState.js';

export const LEGACY_STUDENT_APP_ORIGIN = 'https://tiantian-chinese.pages.dev';
export const STUDENT_HANDOFF_PATH = '/student-session-transfer';
export const HANDOFF_TOKEN = /^[A-Za-z0-9_-]{43}$/;
export const HANDOFF_REQUEST_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
export const HANDOFF_PENDING_KEY = 'student_handoff_pending_v1';
export const HANDOFF_ATTEMPT_KEY = 'student_handoff_attempt_v1';
export const HANDOFF_SUPPRESS_KEY = 'student_handoff_suppressed_v1';
const LEGACY_HINT_KEY = 'student_handoff_legacy_hint_v1';
const STUDENT_CODE = /^[A-Za-z0-9_-]{1,128}$/;
const reserved = new Set(['homework', 'notice', 'consent', 'panda']);

export function suppressStudentHandoff(browser = window) {
  try { browser.localStorage.setItem(HANDOFF_SUPPRESS_KEY, '1'); } catch { /* 서버도 명시 선택·로그아웃을 기억한다. */ }
  try { browser.sessionStorage.removeItem(HANDOFF_PENDING_KEY); browser.sessionStorage.setItem(HANDOFF_ATTEMPT_KEY, '1'); } catch { /* 선택적 브라우저 기록 */ }
}

// 주소 정규화 전에 식별 힌트만 옛 origin에 보관한다. JWT는 기존 키에서만 읽는다.
export function captureLegacyStudentHint(browser = window) {
  if (browser.location.origin !== LEGACY_STUDENT_APP_ORIGIN) return;
  const path = browser.location.hash?.startsWith('#/') ? browser.location.hash.slice(1) : browser.location.pathname;
  if (/^\/personal\/[^/]+\/game\/tone(?:\/|[?#]|$)/.test(path)) return;
  const match = path.match(/^\/(?:personal|student)\/([^/?#]+)/);
  const exact = match && STUDENT_CODE.test(match[1]) && !reserved.has(match[1]) ? match[1] : null;
  try {
    const hint = exact || browser.localStorage.getItem('personal_student_token');
    if (hint && STUDENT_CODE.test(hint)) browser.sessionStorage.setItem(LEGACY_HINT_KEY, JSON.stringify({ token: hint, expiresAt: Date.now() + 5 * 60_000 }));
  } catch { /* 제한된 저장소에서 인증을 추측하지 않는다. */ }
}

export function legacyStudentProof(browser = window) {
  if (browser.location.origin !== LEGACY_STUDENT_APP_ORIGIN) return { state: 'missing' };
  try {
    let hint = null;
    try { hint = JSON.parse(browser.sessionStorage.getItem(LEGACY_HINT_KEY)); } catch { /* 손상된 힌트 무시 */ }
    const token = hint?.expiresAt > Date.now() ? hint.token : browser.localStorage.getItem('personal_student_token');
    if (typeof token === 'string' && STUDENT_CODE.test(token)) {
      const session = browser.localStorage.getItem(`student_session_${token}`);
      if (sessionClaims(session || '', 'student', `personal:${token}`)) return { state: 'ready', token, session };
      // 명확히 선택한 학생의 세션이 없다고 다른 학생을 자동으로 선택하지 않는다.
      if (hint?.expiresAt > Date.now()) return { state: 'missing' };
    }
    const candidates = [];
    for (let index = 0; index < browser.localStorage.length; index += 1) {
      const key = browser.localStorage.key(index);
      if (!key?.startsWith('student_session_')) continue;
      const code = key.slice('student_session_'.length);
      const session = browser.localStorage.getItem(key);
      if (STUDENT_CODE.test(code) && sessionClaims(session || '', 'student', `personal:${code}`)) candidates.push({ token: code, session });
      if (candidates.length > 1) return { state: 'ambiguous' };
    }
    return candidates.length === 1 ? { state: 'ready', ...candidates[0] } : { state: 'missing' };
  } catch { return { state: 'missing' }; }
}

export function readStudentHandoffCallback(browser = window) {
  if (browser.location.hash === '#student-transfer-ready') {
    browser.history.replaceState(null, '', browser.location.pathname);
    return { ready: true };
  }
  if (!browser.location.hash?.startsWith('#student-transfer=')) return null;
  const value = browser.location.hash.slice('#student-transfer='.length);
  // 앱·오류수집·외부요청보다 먼저 일회 코드도 주소에서 제거한다.
  browser.history.replaceState(null, '', browser.location.pathname);
  const parts = value.split('.');
  return parts.length === 2 && HANDOFF_REQUEST_ID.test(parts[0]) && HANDOFF_TOKEN.test(parts[1]) ? { requestId: parts[0], ticket: parts[1] } : { invalid: true };
}
