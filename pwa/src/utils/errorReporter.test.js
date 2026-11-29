import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let reporter;
let listeners;
let beacon;
let originalLocation;

beforeEach(async () => {
  vi.resetModules();
  vi.doMock('../config.js', () => ({ WORKER_URL: 'https://worker.fixture.invalid' }));
  sessionStorage.clear();
  delete window.__errorReporterInstalled;
  originalLocation = window.location.href;
  listeners = {};
  vi.spyOn(window, 'addEventListener').mockImplementation((type, callback) => { listeners[type] = callback; });
  beacon = vi.fn(() => true);
  vi.stubGlobal('navigator', { userAgent: 'isolated-test', sendBeacon: beacon });
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
  reporter = await import('./errorReporter.js');
});

afterEach(() => {
  window.history.replaceState(null, '', originalLocation);
  delete window.__errorReporterInstalled;
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.doUnmock('../config.js');
});

describe('클라이언트 오류 수집', () => {
  it('강사앱은 기존 Worker 수집 주소를 유지하고 중복을 억제한다', () => {
    reporter.installErrorReporter();
    reporter.reportHandledError('파일 확인 실패', { source: 'FilePreview' });
    reporter.reportHandledError('파일 확인 실패', { source: 'FilePreview' });
    expect(beacon).toHaveBeenCalledOnce();
    expect(beacon.mock.calls[0][0]).toBe('https://worker.fixture.invalid/error-log');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('학생앱은 CSP가 허용하는 동일 출처 endpoint로 전송한다', () => {
    reporter.installErrorReporter({ endpoint: '/api/site/error-log' });
    reporter.reportHandledError('제출 상태 확인 실패');
    expect(beacon.mock.calls[0][0]).toBe('/api/site/error-log');
  });

  it('Worker URL 설정이 없어도 학생앱의 동일 출처 수집은 동작한다', async () => {
    vi.resetModules();
    vi.doMock('../config.js', () => ({ WORKER_URL: undefined }));
    const studentReporter = await import('./errorReporter.js');
    studentReporter.installErrorReporter({ endpoint: '/api/site/error-log' });
    studentReporter.reportHandledError('연결 상태 확인 실패');
    expect(beacon.mock.calls[0][0]).toBe('/api/site/error-log');
  });

  it.each(['queue-full', 'exception'])('Beacon %s 실패 시 fetch로 대체한다', async (failure) => {
    if (failure === 'exception') beacon.mockImplementation(() => { throw new Error('unavailable'); });
    else beacon.mockReturnValue(false);
    reporter.installErrorReporter({ endpoint: '/api/site/error-log' });
    reporter.reportHandledError('오류 전송 대체');
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(fetch).toHaveBeenCalledWith('/api/site/error-log', expect.objectContaining({
      method: 'POST', credentials: 'omit', redirect: 'error', keepalive: true,
      headers: { 'Content-Type': 'application/json' },
    }));
  });

  it('인증 토큰과 URL 쿼리를 payload 및 중복 저장에서 제거한다', () => {
    beacon.mockReturnValue(false);
    window.history.replaceState(null, '', '/personal/ABCDEF123456?ticket=private-ticket#/personal/ABCDEF123456?code=private-code');
    reporter.installErrorReporter({ endpoint: '/api/site/error-log' });
    listeners.error({
      message: '요청 실패 Bearer fixture-secret https://fixture.invalid/api?access_token=query-secret',
      filename: 'https://fixture.invalid/app.js?ticket=source-secret', lineno: 3, colno: 2,
      error: { stack: 'authorization=stack-secret at https://fixture.invalid/app.js?code=stack-code' },
    });
    const raw = fetch.mock.calls[0][1].body;
    const payload = JSON.parse(raw);
    for (const secret of ['ABCDEF123456', 'private-ticket', 'private-code', 'fixture-secret', 'query-secret', 'source-secret', 'stack-secret', 'stack-code']) {
      expect(raw).not.toContain(secret);
      expect(sessionStorage.getItem('errorReporter:sentAt')).not.toContain(secret);
    }
    expect(payload).not.toHaveProperty('studentToken');
    expect(payload.source).toBe('https://fixture.invalid/app.js');
  });

  it('전역 리포터 중복 설치와 무해한 브라우저 경고는 전송하지 않는다', () => {
    reporter.installErrorReporter();
    reporter.installErrorReporter();
    expect(window.addEventListener).toHaveBeenCalledTimes(2);
    listeners.error({ message: 'ResizeObserver loop limit exceeded' });
    listeners.unhandledrejection({ reason: 'Non-Error promise rejection' });
    expect(beacon).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('오류 수집 네트워크 실패를 사용자 작업의 예외로 전파하지 않는다', async () => {
    beacon.mockReturnValue(false);
    fetch.mockRejectedValue(new Error('offline'));
    reporter.installErrorReporter();
    expect(() => reporter.reportHandledError('오프라인')).not.toThrow();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  });
});
