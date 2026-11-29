import { startStudentHandoff, completeStudentHandoff } from '../api/studentApp.js';
import { getStudentSession } from '../api/studentAuth.js';
import { fetchWithTimeout } from '../api/fetchTimeout.js';
import { WORKER_URL } from '../config.js';
import { canonicalStudentPath, isLegacyInstalledStudentApp, STUDENT_APP_ORIGIN } from './studentAppPaths.js';
import {
  HANDOFF_ATTEMPT_KEY, HANDOFF_PENDING_KEY, HANDOFF_REQUEST_ID, HANDOFF_SUPPRESS_KEY, HANDOFF_TOKEN,
  LEGACY_STUDENT_APP_ORIGIN, STUDENT_HANDOFF_PATH, legacyStudentProof, readStudentHandoffCallback,
} from './studentHandoffState.js';

const callbacks = new WeakMap();
const oldRequests = new Map();
const HANDOFF_REJECTED = 'rejected';
const handoffUnavailable = () => Object.assign(new Error('기존 로그인 연결을 확인하지 못했어요.'), { code: 'student_handoff_unavailable' });
const transientHandoffError = error => error?.name !== 'AbortError' && (!error?.status || error.status === 429 || error.status >= 500);
const base64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export function captureCanonicalStudentHandoff(browser = window) {
  if (!callbacks.has(browser)) callbacks.set(browser, readStudentHandoffCallback(browser));
  return callbacks.get(browser);
}
export async function createStudentHandoffPkce(cryptoApi = globalThis.crypto) {
  const verifier = base64url(cryptoApi.getRandomValues(new Uint8Array(32)));
  const challenge = base64url(new Uint8Array(await cryptoApi.subtle.digest('SHA-256', new globalThis.TextEncoder().encode(verifier))));
  return { verifier, challenge };
}
export async function bootstrapStudentHandoff(context, browser = window, signal) {
  if (isLegacyInstalledStudentApp(browser)) return bootstrapInstalledStudentHandoff(context, browser, signal);
  if (browser.location.origin !== STUDENT_APP_ORIGIN || !/^\/personal(?:\/|$)/.test(browser.location.pathname)) return false;
  let received = captureCanonicalStudentHandoff(browser);
  callbacks.set(browser, null);
  let storage;
  try { storage = browser.sessionStorage; } catch { return false; }
  try {
    if (context?.allowed) { storage.removeItem(HANDOFF_PENDING_KEY); return false; }
    if (received?.ready) {
      storage.removeItem(HANDOFF_ATTEMPT_KEY); storage.removeItem(HANDOFF_PENDING_KEY); received = null;
    }
    if (received) {
      const pending = JSON.parse(storage.getItem(HANDOFF_PENDING_KEY) || 'null');
      storage.removeItem(HANDOFF_PENDING_KEY);
      if (received.invalid || !pending || pending.requestId !== received.requestId || pending.expiresAt <= Date.now()
        || !HANDOFF_TOKEN.test(pending.verifier) || typeof pending.returnPath !== 'string'
        || canonicalStudentPath(pending.returnPath) !== pending.returnPath || browser.localStorage.getItem(HANDOFF_SUPPRESS_KEY)) return false;
      const next = await completeStudentHandoff(received.requestId, received.ticket, pending.verifier, signal);
      if (next?.allowed && !signal?.aborted && pending.returnPath !== browser.location.pathname) browser.location.replace(pending.returnPath);
      return false;
    }
    if (storage.getItem(HANDOFF_ATTEMPT_KEY)) { storage.removeItem(HANDOFF_PENDING_KEY); return false; }
    if (signal?.aborted || context?.reason === 'connection_error' || browser.localStorage.getItem(HANDOFF_SUPPRESS_KEY)) return false;
    storage.setItem(HANDOFF_ATTEMPT_KEY, '1');
    const { verifier, challenge } = await createStudentHandoffPkce();
    if (signal?.aborted) return false;
    const returnPath = canonicalStudentPath(browser.location.pathname) || '/personal/';
    const started = await startStudentHandoff(challenge, returnPath, signal);
    if (started.alreadyAuthenticated || signal?.aborted) return false;
    if (!HANDOFF_REQUEST_ID.test(started.requestId) || !Number.isFinite(started.expiresIn) || started.expiresIn <= 0) return false;
    storage.setItem(HANDOFF_PENDING_KEY, JSON.stringify({ requestId: started.requestId, verifier, returnPath, expiresAt: Date.now() + Math.min(started.expiresIn, 120) * 1000 }));
    browser.location.replace(`${LEGACY_STUDENT_APP_ORIGIN}${STUDENT_HANDOFF_PATH}?requestId=${encodeURIComponent(started.requestId)}`);
    return true;
  } catch {
    try { storage.removeItem(HANDOFF_PENDING_KEY); } catch { /* 제한된 저장소 */ }
    return false;
  }
}

// The same PKCE exchange runs inside the old installed app. No navigation to
// the canonical origin is needed, and the HttpOnly cookie stays host-only.
export function canRetryInstalledStudentHandoff(browser = window) {
  if (!isLegacyInstalledStudentApp(browser) || !/^\/personal(?:\/|$)/.test(browser.location.pathname)) return false;
  try {
    return browser.sessionStorage.getItem(HANDOFF_ATTEMPT_KEY) === '1'
      && !browser.localStorage.getItem(HANDOFF_SUPPRESS_KEY) && legacyStudentProof(browser).state === 'ready';
  } catch { return false; }
}

// This only permits a new server-verified exchange after an explicit click.
// It never promotes a local JWT to an allowed app context or clears logout.
export function resetInstalledStudentHandoffAttempt(browser = window) {
  if (!canRetryInstalledStudentHandoff(browser)) return false;
  try {
    browser.sessionStorage.removeItem(HANDOFF_ATTEMPT_KEY);
    browser.sessionStorage.removeItem(HANDOFF_PENDING_KEY);
    return true;
  } catch { return false; }
}

async function bootstrapInstalledStudentHandoff(context, browser, signal) {
  if (context?.allowed || !/^\/personal(?:\/|$)/.test(browser.location.pathname) || signal?.aborted
    || context?.reason === 'connection_error') return false;
  let storage;
  try {
    storage = browser.sessionStorage;
    if (storage.getItem(HANDOFF_ATTEMPT_KEY) || browser.localStorage.getItem(HANDOFF_SUPPRESS_KEY)
      || legacyStudentProof(browser).state !== 'ready') return false;
    storage.setItem(HANDOFF_ATTEMPT_KEY, '1');
    const { verifier, challenge } = await createStudentHandoffPkce();
    if (signal?.aborted) return false;
    const returnPath = canonicalStudentPath(browser.location.pathname) || '/personal/';
    const exchange = async operation => {
      try { return await operation(); }
      catch (error) {
        if (!signal?.aborted && transientHandoffError(error)) throw handoffUnavailable();
        if (!signal?.aborted && error?.name !== 'AbortError') storage.setItem(HANDOFF_ATTEMPT_KEY, HANDOFF_REJECTED);
        throw error;
      }
    };
    const started = await exchange(() => startStudentHandoff(challenge, returnPath, signal));
    if (started.alreadyAuthenticated || signal?.aborted) return false;
    if (!HANDOFF_REQUEST_ID.test(started.requestId) || !Number.isFinite(started.expiresIn) || started.expiresIn <= 0) {
      storage.setItem(HANDOFF_ATTEMPT_KEY, HANDOFF_REJECTED); return false;
    }
    const authorized = await authorizeOldStudentHandoff(started.requestId, browser);
    if (signal?.aborted) return false;
    if (authorized.state === 'unavailable') throw handoffUnavailable();
    if (authorized.state !== 'ready') { storage.setItem(HANDOFF_ATTEMPT_KEY, HANDOFF_REJECTED); return false; }
    // Authorize returned only our fixed canonical callback. Consume its opaque
    // ticket locally; never put it or the verifier in the address bar.
    const callback = new URL(authorized.target);
    if (callback.origin !== STUDENT_APP_ORIGIN || callback.pathname !== '/personal/' || callback.search) {
      storage.setItem(HANDOFF_ATTEMPT_KEY, HANDOFF_REJECTED); return false;
    }
    const match = callback.hash.match(/^#student-transfer=([a-f0-9-]{36})\.([A-Za-z0-9_-]{43})$/i);
    if (!match || match[1] !== started.requestId || !HANDOFF_TOKEN.test(match[2])) {
      storage.setItem(HANDOFF_ATTEMPT_KEY, HANDOFF_REJECTED); return false;
    }
    const next = await exchange(() => completeStudentHandoff(started.requestId, match[2], verifier, signal));
    if (!signal?.aborted && !next?.allowed) storage.setItem(HANDOFF_ATTEMPT_KEY, HANDOFF_REJECTED);
  } catch (error) {
    if (error?.code === 'student_handoff_unavailable' && !signal?.aborted) throw error;
    // Existing credentials remain untouched. Failed/expired evidence falls
    // back to the normal phone login instead of guessing a different student.
  } finally {
    try { storage?.removeItem(HANDOFF_PENDING_KEY); } catch { /* 제한된 저장소 */ }
  }
  return false;
}

export function authorizeOldStudentHandoff(requestId, browser = window) {
  if (oldRequests.has(requestId)) return oldRequests.get(requestId);
  const operation = (async () => {
    if (!HANDOFF_REQUEST_ID.test(requestId)) return { state: 'missing' };
    const proof = legacyStudentProof(browser);
    if (proof.state !== 'ready') return proof;
    // 강사 우선 bearer를 쓰지 않는다. 선택한 학생의 기존 OTP 인증만 보낸다.
    const session = getStudentSession(proof.token);
    if (!session || session !== proof.session) return { state: 'missing' };
    const response = await fetchWithTimeout(`${WORKER_URL}/personal/auth/handoff/authorize`, {
      method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'error',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session}` }, body: JSON.stringify({ requestId }),
    });
    if (response.status >= 500 || response.status === 429) return { state: 'unavailable' };
    const data = await response.json().catch(() => null);
    if (!response.ok || data?.ok !== true || data.requestId !== requestId || !HANDOFF_TOKEN.test(data.ticket)) return { state: 'missing' };
    return { state: 'ready', target: `${STUDENT_APP_ORIGIN}/personal/#student-transfer=${requestId}.${data.ticket}` };
  })().catch(() => ({ state: 'unavailable' }));
  oldRequests.set(requestId, operation);
  return operation;
}
