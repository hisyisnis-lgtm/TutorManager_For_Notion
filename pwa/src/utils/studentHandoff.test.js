import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { authorizeOldStudentHandoff, bootstrapStudentHandoff, canRetryInstalledStudentHandoff, captureCanonicalStudentHandoff, createStudentHandoffPkce, resetInstalledStudentHandoffAttempt } from './studentHandoff.js';
import { completeStudentHandoff, startStudentHandoff } from '../api/studentApp.js';
import { HANDOFF_ATTEMPT_KEY, HANDOFF_PENDING_KEY, HANDOFF_SUPPRESS_KEY, LEGACY_STUDENT_APP_ORIGIN } from './studentHandoffState.js';
import { STUDENT_APP_ORIGIN } from './studentAppPaths.js';
import { fixtureSession } from '../api/authFixtures.js';
vi.mock('../api/studentApp.js', () => ({ startStudentHandoff: vi.fn(), completeStudentHandoff: vi.fn() }));
const id = '11111111-1111-4111-8111-111111111111';
const ticket = 't'.repeat(43);
function target(hash = '') {
  const storage = () => { const values = new Map(); return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: key => values.delete(key) }; };
  return { location: { origin: STUDENT_APP_ORIGIN, pathname: '/personal/homework/22222222-2222-4222-8222-222222222222', hash, replace: vi.fn() }, history: { replaceState: vi.fn() }, sessionStorage: storage(), localStorage: storage() };
}
const pending = (browser, extra = {}) => browser.sessionStorage.setItem(HANDOFF_PENDING_KEY, JSON.stringify({ requestId: id, verifier: 'v'.repeat(43), returnPath: browser.location.pathname, expiresAt: Date.now() + 120_000, ...extra }));
beforeEach(() => { vi.resetAllMocks(); vi.stubGlobal('crypto', webcrypto); startStudentHandoff.mockResolvedValue({ ok: true, requestId: id, expiresIn: 120 }); completeStudentHandoff.mockResolvedValue({ allowed: true }); });
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); sessionStorage.clear(); });
describe('통합 학생앱 PKCE 이관', () => {
  it('CSPRNG verifier를 S256 challenge로 묶는다', async () => {
    const first = await createStudentHandoffPkce(webcrypto), second = await createStudentHandoffPkce(webcrypto);
    expect(first.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/); expect(first.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(first.verifier).not.toBe(second.verifier); expect(first.challenge).not.toBe(first.verifier);
  });
  it('미인증 직접 방문도 한 번만 old first-party bridge로 보내며 verifier는 URL에 싣지 않는다', async () => {
    const browser = target();
    expect(await bootstrapStudentHandoff({ allowed: false, reason: 'login_required' }, browser)).toBe(true);
    const saved = JSON.parse(browser.sessionStorage.getItem(HANDOFF_PENDING_KEY));
    expect(startStudentHandoff).toHaveBeenCalledWith(expect.stringMatching(/^[A-Za-z0-9_-]{43}$/), browser.location.pathname, undefined);
    expect(browser.location.replace).toHaveBeenCalledWith(`${LEGACY_STUDENT_APP_ORIGIN}/student-session-transfer?requestId=${id}`);
    expect(browser.location.replace.mock.calls[0][0]).not.toContain(saved.verifier);
    await bootstrapStudentHandoff({ allowed: false }, browser);
    expect(startStudentHandoff).toHaveBeenCalledOnce(); expect(browser.sessionStorage.getItem(HANDOFF_PENDING_KEY)).toBeNull();
  });
  it('callback 주소를 먼저 정리하고 같은 탭 verifier로 complete 한 번만 보낸다', async () => {
    const browser = target(`#student-transfer=${id}.${ticket}`); pending(browser);
    captureCanonicalStudentHandoff(browser);
    expect(browser.history.replaceState).toHaveBeenCalledWith(null, '', browser.location.pathname);
    await bootstrapStudentHandoff({ allowed: false }, browser);
    expect(completeStudentHandoff).toHaveBeenCalledWith(id, ticket, 'v'.repeat(43), undefined);
    expect(browser.sessionStorage.getItem(HANDOFF_PENDING_KEY)).toBeNull();
  });
  it.each([{ expiresAt: 0 }, { requestId: '33333333-3333-4333-8333-333333333333' }, { returnPath: 'https://attacker.invalid' }, { verifier: 'bad' }])('만료·다른 요청·외부 복귀·잘못된 verifier는 거부한다: %j', extra => {
    const browser = target(`#student-transfer=${id}.${ticket}`); pending(browser, extra);
    return bootstrapStudentHandoff({ allowed: false }, browser).then(() => expect(completeStudentHandoff).not.toHaveBeenCalled());
  });
  it('pending 없는 다른 탭 callback은 이관하지 않는다', async () => {
    await bootstrapStudentHandoff({ allowed: false }, target(`#student-transfer=${id}.${ticket}`));
    expect(completeStudentHandoff).not.toHaveBeenCalled(); expect(startStudentHandoff).not.toHaveBeenCalled();
  });
  it('기존 member/guest 세션은 callback이나 옛 인증으로 자동 덮어쓰지 않는다', async () => {
    const browser = target(`#student-transfer=${id}.${ticket}`); pending(browser);
    await bootstrapStudentHandoff({ allowed: true, authKind: 'member' }, browser);
    expect(completeStudentHandoff).not.toHaveBeenCalled(); expect(startStudentHandoff).not.toHaveBeenCalled();
  });
  it('복수 학생 안내 뒤 정확한 옛 링크로 다시 방문하면 한번 새로 시작하고 suppression은 유지한다', async () => {
    const browser = target('#student-transfer-ready'); browser.sessionStorage.setItem(HANDOFF_ATTEMPT_KEY, '1');
    expect(await bootstrapStudentHandoff({ allowed: false }, browser)).toBe(true);
    expect(startStudentHandoff).toHaveBeenCalledOnce();
    const suppressed = target('#student-transfer-ready'); suppressed.localStorage.setItem(HANDOFF_SUPPRESS_KEY, '1');
    await bootstrapStudentHandoff({ allowed: false }, suppressed);
    expect(startStudentHandoff).toHaveBeenCalledOnce();
  });
  it('로그아웃·회원 선택 억제와 연결 실패는 자동 이관 루프를 만들지 않는다', async () => {
    const suppressed = target(); suppressed.localStorage.setItem(HANDOFF_SUPPRESS_KEY, '1');
    await bootstrapStudentHandoff({ allowed: false }, suppressed); expect(startStudentHandoff).not.toHaveBeenCalled();
    const failed = target(); startStudentHandoff.mockRejectedValueOnce(new Error('handoff_suppressed'));
    await bootstrapStudentHandoff({ allowed: false }, failed); await bootstrapStudentHandoff({ allowed: false }, failed);
    expect(startStudentHandoff).toHaveBeenCalledOnce(); expect(failed.sessionStorage.getItem(HANDOFF_ATTEMPT_KEY)).toBe('1');
  });
  it('old bridge는 선택된 학생 JWT만 Authorization에 붙이고 StrictMode 중복 호출을 공유한다', async () => {
    const browser = target(); browser.location.origin = LEGACY_STUDENT_APP_ORIGIN; browser.localStorage = localStorage; browser.sessionStorage = sessionStorage;
    const student = fixtureSession('student', 'personal:STUDENT_A');
    localStorage.setItem('student_session_STUDENT_A', student); localStorage.setItem('auth_token', fixtureSession());
    const fetch = vi.fn(async () => Response.json({ ok: true, requestId: id, ticket, expiresIn: 60 })); vi.stubGlobal('fetch', fetch);
    const [first, second] = await Promise.all([authorizeOldStudentHandoff(id, browser), authorizeOldStudentHandoff(id, browser)]);
    expect(fetch).toHaveBeenCalledOnce(); expect(first).toEqual(second);
    expect(first.target).toBe(`${STUDENT_APP_ORIGIN}/personal/#student-transfer=${id}.${ticket}`);
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'POST', credentials: 'omit', redirect: 'error', body: JSON.stringify({ requestId: id }), headers: { Authorization: `Bearer ${student}` } });
    expect(first.target).not.toContain('STUDENT_A'); expect(first.target).not.toContain(student);
  });
  it('teacher JWT만 저장한 기기는 학생 이관 authorize 요청을 보내지 않는다', async () => {
    const browser = target(); browser.location.origin = LEGACY_STUDENT_APP_ORIGIN; browser.localStorage = localStorage; browser.sessionStorage = sessionStorage;
    localStorage.setItem('auth_token', fixtureSession());
    vi.stubGlobal('fetch', vi.fn());
    expect(await authorizeOldStudentHandoff('33333333-3333-4333-8333-333333333333', browser)).toEqual({ state: 'missing' });
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([['55555555-5555-4555-8555-555555555555', 503], ['66666666-6666-4666-8666-666666666666', null]])('유효한 기존 인증의 서버/네트워크 실패는 인증 없음으로 바꾸지 않는다: %s', async (requestId, status) => {
    const browser = target(); browser.location.origin = LEGACY_STUDENT_APP_ORIGIN; browser.localStorage = localStorage; browser.sessionStorage = sessionStorage;
    const student = fixtureSession('student', 'personal:STUDENT_A'); localStorage.setItem('student_session_STUDENT_A', student);
    const fetch = vi.fn();
    if (status) fetch.mockResolvedValue(new Response(null, { status })); else fetch.mockRejectedValue(new TypeError('offline'));
    vi.stubGlobal('fetch', fetch);
    expect(await authorizeOldStudentHandoff(requestId, browser)).toEqual({ state: 'unavailable' });
    expect(localStorage.getItem('student_session_STUDENT_A')).toBe(student);
    expect(fetch).toHaveBeenCalledOnce();
  });
});

describe('기존 설치 학생앱의 같은 origin PKCE 전환', () => {
  const requestId = '77777777-7777-4777-8777-777777777777';
  function installed() {
    const browser = target();
    browser.location.origin = LEGACY_STUDENT_APP_ORIGIN;
    browser.navigator = { standalone: true };
    browser.localStorage = localStorage; browser.sessionStorage = sessionStorage;
    return browser;
  }
  it('선택된 학생 인증으로 이관하고 어떤 브라우저 이동도 하지 않는다', async () => {
    const browser = installed();
    const student = fixtureSession('student', 'personal:INSTALLED_STUDENT');
    localStorage.setItem('student_session_INSTALLED_STUDENT', student);
    localStorage.setItem('auth_token', fixtureSession());
    startStudentHandoff.mockResolvedValueOnce({ requestId, expiresIn: 120 });
    const send = vi.fn(async () => Response.json({ ok: true, requestId, ticket })); vi.stubGlobal('fetch', send);
    expect(await bootstrapStudentHandoff({ allowed: false }, browser)).toBe(false);
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${student}`);
    expect(completeStudentHandoff).toHaveBeenCalledWith(requestId, ticket, expect.stringMatching(/^[A-Za-z0-9_-]{43}$/), undefined);
    expect(browser.location.replace).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(HANDOFF_PENDING_KEY)).toBeNull();
    await bootstrapStudentHandoff({ allowed: false }, browser);
    expect(startStudentHandoff).toHaveBeenCalledOnce();
  });
  it.each(['missing', 'ambiguous', 'suppressed', 'authenticated', 'aborted'])('%s 상태는 이관 요청을 새로 만들지 않는다', async state => {
    const browser = installed();
    if (state !== 'missing') localStorage.setItem('student_session_INSTALLED_STUDENT', fixtureSession('student', 'personal:INSTALLED_STUDENT'));
    if (state === 'ambiguous') localStorage.setItem('student_session_ANOTHER', fixtureSession('student', 'personal:ANOTHER'));
    if (state === 'suppressed') localStorage.setItem(HANDOFF_SUPPRESS_KEY, '1');
    const controller = new AbortController(); if (state === 'aborted') controller.abort();
    vi.stubGlobal('fetch', vi.fn());
    await bootstrapStudentHandoff({ allowed: state === 'authenticated' }, browser, controller.signal);
    expect(startStudentHandoff).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(browser.location.replace).not.toHaveBeenCalled();
  });
  it('같은 origin 이관의 서버 오류에도 기존 인증은 보존하고 외부 이동하지 않는다', async () => {
    const browser = installed();
    const student = fixtureSession('student', 'personal:INSTALLED_STUDENT');
    localStorage.setItem('student_session_INSTALLED_STUDENT', student);
    const failedId = '88888888-8888-4888-8888-888888888888';
    startStudentHandoff.mockResolvedValueOnce({ requestId: failedId, expiresIn: 120 });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })));
    await expect(bootstrapStudentHandoff({ allowed: false }, browser)).rejects.toMatchObject({ code: 'student_handoff_unavailable' });
    expect(completeStudentHandoff).not.toHaveBeenCalled();
    expect(localStorage.getItem('student_session_INSTALLED_STUDENT')).toBe(student);
    expect(browser.location.replace).not.toHaveBeenCalled();
  });
  let sequence = 0;
  function retryFixture() {
    const browser = installed();
    const student = fixtureSession('student', 'personal:RETRY_STUDENT');
    localStorage.setItem('student_session_RETRY_STUDENT', student);
    const request = () => `9${String(++sequence).padStart(7, '0')}-0000-4000-8000-000000000000`;
    const first = request(), second = request();
    startStudentHandoff.mockResolvedValueOnce({ requestId: first, expiresIn: 120 }).mockResolvedValueOnce({ requestId: second, expiresIn: 120 });
    return { browser, student, first, second };
  }
  it.each(['start-network', 'start-429', 'start-503', 'authorize-network', 'authorize-429', 'authorize-503', 'complete-network', 'complete-429', 'complete-503'])('%s 실패 뒤 명시적 재연결은 새 요청·verifier로 서버 확인하고 외부로 이동하지 않는다', async failure => {
    const { browser, student, first, second } = retryFixture();
    const [stage, status] = failure.split('-');
    const error = status === 'network' ? new TypeError('offline') : Object.assign(new Error('unavailable'), { status: Number(status) });
    if (stage === 'start') startStudentHandoff.mockReset().mockRejectedValueOnce(error).mockResolvedValueOnce({ requestId: second, expiresIn: 120 });
    if (stage === 'complete') completeStudentHandoff.mockRejectedValueOnce(error);
    const send = vi.fn(async (_url, options) => Response.json({ ok: true, requestId: JSON.parse(options.body).requestId, ticket }));
    if (stage === 'authorize') {
      if (status === 'network') send.mockRejectedValueOnce(error);
      else send.mockResolvedValueOnce(new Response(null, { status: Number(status) }));
    }
    vi.stubGlobal('fetch', send);
    await expect(bootstrapStudentHandoff({ allowed: false }, browser)).rejects.toMatchObject({ code: 'student_handoff_unavailable' });
    expect(canRetryInstalledStudentHandoff(browser)).toBe(true);
    expect(localStorage.getItem('student_session_RETRY_STUDENT')).toBe(student);
    const initialCalls = startStudentHandoff.mock.calls.length;
    await bootstrapStudentHandoff({ allowed: false }, browser);
    expect(startStudentHandoff).toHaveBeenCalledTimes(initialCalls);
    expect(resetInstalledStudentHandoffAttempt(browser)).toBe(true);
    await bootstrapStudentHandoff({ allowed: false }, browser);
    expect(startStudentHandoff).toHaveBeenCalledTimes(2);
    expect(completeStudentHandoff).toHaveBeenLastCalledWith(second, ticket, expect.stringMatching(/^[A-Za-z0-9_-]{43}$/), undefined);
    expect(startStudentHandoff.mock.calls[0][0]).not.toBe(startStudentHandoff.mock.calls[1][0]);
    if (stage === 'complete') expect(completeStudentHandoff.mock.calls[0][2]).not.toBe(completeStudentHandoff.mock.calls[1][2]);
    expect(send.mock.calls.every(([, options]) => options.headers.Authorization === `Bearer ${student}`)).toBe(true);
    expect(browser.location.replace).not.toHaveBeenCalled();
    expect(first).not.toBe(second);
  });
  it.each(['start-401', 'start-403', 'authorize-401', 'authorize-403', 'complete-401', 'complete-403'])('%s 거절은 재연결 대상으로 추정하지 않는다', async failure => {
    const { browser } = retryFixture();
    const [stage, status] = failure.split('-');
    const error = Object.assign(new Error('denied'), { status: Number(status) });
    if (stage === 'start') startStudentHandoff.mockReset().mockRejectedValueOnce(error);
    if (stage === 'complete') completeStudentHandoff.mockRejectedValueOnce(error);
    vi.stubGlobal('fetch', vi.fn(async (_url, options) => stage === 'authorize'
      ? new Response(null, { status: Number(status) }) : Response.json({ ok: true, requestId: JSON.parse(options.body).requestId, ticket })));
    await bootstrapStudentHandoff({ allowed: false }, browser);
    expect(canRetryInstalledStudentHandoff(browser)).toBe(false);
    expect(resetInstalledStudentHandoffAttempt(browser)).toBe(false);
    await bootstrapStudentHandoff({ allowed: false }, browser);
    expect(startStudentHandoff).toHaveBeenCalledOnce();
    expect(browser.location.replace).not.toHaveBeenCalled();
  });
  it('이전 버전에서 남은 attempt만 있어도 유효한 단일 증거에 한해 명시적으로 다시 확인한다', () => {
    const { browser } = retryFixture();
    sessionStorage.setItem(HANDOFF_ATTEMPT_KEY, '1');
    expect(canRetryInstalledStudentHandoff(browser)).toBe(true);
    expect(resetInstalledStudentHandoffAttempt(browser)).toBe(true);
    expect(sessionStorage.getItem(HANDOFF_ATTEMPT_KEY)).toBeNull();
    expect(startStudentHandoff).not.toHaveBeenCalled();
  });
  it.each(['expired', 'ambiguous', 'suppressed', 'not-installed', 'canonical', 'rejected'])('%s 상태는 attempt 키도 다시 열지 않는다', state => {
    const { browser } = retryFixture();
    sessionStorage.setItem(HANDOFF_ATTEMPT_KEY, state === 'rejected' ? 'rejected' : '1');
    if (state === 'expired') localStorage.setItem('student_session_RETRY_STUDENT', fixtureSession('student', 'personal:RETRY_STUDENT', { exp: 1 }));
    if (state === 'ambiguous') localStorage.setItem('student_session_ANOTHER', fixtureSession('student', 'personal:ANOTHER'));
    if (state === 'suppressed') localStorage.setItem(HANDOFF_SUPPRESS_KEY, '1');
    if (state === 'not-installed') browser.navigator.standalone = false;
    if (state === 'canonical') browser.location.origin = STUDENT_APP_ORIGIN;
    expect(canRetryInstalledStudentHandoff(browser)).toBe(false);
    expect(resetInstalledStudentHandoffAttempt(browser)).toBe(false);
    expect(sessionStorage.getItem(HANDOFF_ATTEMPT_KEY)).not.toBeNull();
    expect(startStudentHandoff).not.toHaveBeenCalled();
  });
  it('취소 뒤 도착한 시작 응답은 authorize·complete·오류 복구를 새로 실행하지 않는다', async () => {
    const { browser, first } = retryFixture();
    let finish;
    startStudentHandoff.mockReset().mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const controller = new AbortController();
    vi.stubGlobal('fetch', vi.fn());
    const pending = bootstrapStudentHandoff({ allowed: false }, browser, controller.signal);
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    controller.abort(); finish({ requestId: first, expiresIn: 120 });
    await expect(pending).resolves.toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(completeStudentHandoff).not.toHaveBeenCalled();
  });
});
