// 클라이언트 JS 에러 → Worker /error-log 전송
// - window.onerror, window.onunhandledrejection 두 가지 후크
// - 동일 에러 폭주 방지: sessionStorage에 메시지별 전송 시각 보관, 5분 내 1회 전송
// - URL 쿼리·인증 정보는 제거하고 학생앱은 동일 출처로 전송

import { WORKER_URL } from '../config.js';

const DEDUP_TTL_MS = 5 * 60 * 1000;
const STORAGE_KEY = 'errorReporter:sentAt';
let reportEndpoint = WORKER_URL ? `${WORKER_URL}/error-log` : '';

function redactStudentPath(value) {
  return value.replace(/(\/(?:book|personal|student|homework\/student)\/)[a-z0-9]{12}(?=[/?#\s]|$)/gi, '$1[redacted]');
}

function diagnosticUrl(value) {
  try {
    const url = new URL(value);
    url.username = '';
    url.password = '';
    url.search = '';
    // Retain the SPA route for diagnosis without its query/fragment credentials.
    url.hash = url.hash.startsWith('#/') ? url.hash.split('?')[0].split('&')[0] : '';
    return redactStudentPath(url.href);
  } catch { return ''; }
}

function diagnosticText(value) {
  return redactStudentPath(String(value || '')
    .replace(/https?:\/\/[^\s"'<>]+/gi, diagnosticUrl)
    .replace(/\bBearer\s+[a-z0-9._~+/-]+=*/gi, 'Bearer [redacted]')
    .replace(/\beyJ[a-z0-9_-]+\.[a-z0-9_-]+\.[a-z0-9_-]+\b/gi, '[redacted]')
    .replace(/((?:password|authorization|access_token|refresh_token|id_token|csrf_token|api_key|ticket|verifier)\s*[=:]\s*["']?)[^\s"',;]+/gi, '$1[redacted]'));
}

function shouldSkip(message) {
  // ResizeObserver 경고 등 무해한 노이즈 차단
  if (!message) return true;
  if (/ResizeObserver loop/i.test(message)) return true;
  if (/Script error/i.test(message)) return true; // cross-origin 보호로 정보 0
  if (/Non-Error promise rejection/i.test(message)) return true;
  return false;
}

function isDuplicate(key) {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    const now = Date.now();
    // 만료된 항목 정리
    for (const k of Object.keys(map)) {
      if (now - map[k] > DEDUP_TTL_MS) delete map[k];
    }
    if (map[key] && now - map[key] < DEDUP_TTL_MS) return true;
    map[key] = now;
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(map));
    return false;
  } catch {
    return false;
  }
}

async function send(payload) {
  if (!reportEndpoint) return;
  try {
    // sendBeacon이 가능하면 우선 사용 (페이지 언로드 중에도 전송 보장)
    const data = JSON.stringify(payload);
    if (navigator.sendBeacon) {
      const blob = new Blob([data], { type: 'application/json' });
      try { if (navigator.sendBeacon(reportEndpoint, blob)) return; } catch { /* Fall back to fetch. */ }
    }
    await fetch(reportEndpoint, {
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: data,
      keepalive: true,
    });
  } catch {
    // 에러 리포터가 에러를 던지면 안 됨
  }
}

function buildPayload({ message, source, lineno, colno, error }) {
  return {
    message: diagnosticText(message || error?.message || 'unknown').slice(0, 400),
    source: diagnosticText(source).slice(0, 200),
    lineno: lineno ?? null,
    colno: colno ?? null,
    stack: diagnosticText(error?.stack).slice(0, 1000),
    url: diagnosticUrl(window.location.href).slice(0, 300),
    userAgent: String(navigator.userAgent || '').slice(0, 200),
  };
}

/**
 * catch로 처리한 실패를 원격에 남긴다 — window.onerror가 잡지 못하는 경로용.
 *
 * 숙제 제출처럼 "실패해도 토스트 한 줄이 전부"인 지점에서 호출한다. 학생이 화면을 나가면
 * 그 토스트조차 사라져 강사도 우리도 무슨 일이 있었는지 알 수 없었다(2026-08-01 사고).
 *
 * @param {string} message  사람이 읽는 실패 요약 (파일명·크기 등 원인 판별에 필요한 값 포함)
 * @param {{ source?: string, detail?: string }} [context]
 */
export function reportHandledError(message, context = {}) {
  const text = diagnosticText(message).slice(0, 400);
  if (!text) return;
  if (isDuplicate(`handled:${text}`)) return;
  send({
    message: `[처리된 실패] ${text}`,
    source: diagnosticText(context.source).slice(0, 200),
    lineno: null,
    colno: null,
    stack: diagnosticText(context.detail).slice(0, 1000),
    url: diagnosticUrl(window.location.href).slice(0, 300),
    userAgent: String(navigator.userAgent || '').slice(0, 200),
  });
}

export function installErrorReporter({ endpoint } = {}) {
  if (typeof window === 'undefined') return;
  // Student builds allow connect-src 'self'; no wider CSP exception is needed.
  if (endpoint === '/api/site/error-log') reportEndpoint = endpoint;
  if (window.__errorReporterInstalled) return;
  window.__errorReporterInstalled = true;

  window.addEventListener('error', (event) => {
    const { message, filename, lineno, colno, error } = event;
    if (shouldSkip(message)) return;
    const dedupKey = `${diagnosticText(message)}:${diagnosticText(filename)}:${lineno}`;
    if (isDuplicate(dedupKey)) return;
    send(buildPayload({ message, source: filename, lineno, colno, error }));
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const message = reason?.message || String(reason);
    if (shouldSkip(message)) return;
    const dedupKey = `unhandled:${diagnosticText(message)}`;
    if (isDuplicate(dedupKey)) return;
    send(buildPayload({
      message: `Unhandled Promise Rejection: ${message}`,
      error: reason instanceof Error ? reason : null,
    }));
  });
}
