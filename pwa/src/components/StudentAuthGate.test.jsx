import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import StudentAuthGate from './StudentAuthGate.jsx';
import { useStudentAppContext } from '../context/StudentAppContext.jsx';
import { clearStudentAppContext, getStudentAppContext, studentAppJson } from '../api/studentApp.js';
import { normalizeStudentAppContext, setStudentAppContext } from '../api/studentAppState.js';
import { clearStudentAppMemory, studentAppMemoryStorage } from '../api/studentAppMemory.js';
import { captureAuthScope } from '../api/authState.js';
import { peekCache, writeCacheValue } from '../hooks/useCachedResource.js';
import { fixtureSession } from '../api/authFixtures.js';
import * as studentHandoff from '../utils/studentHandoff.js';

const allowed = { allowed: true, memberId: 'member-a', studentId: 'student-a', revision: 1, studentScope: 'opaque-a' };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
const mount = (children = <p>학생 개인정보</p>) => render(<StudentAuthGate>{children}</StudentAuthGate>);
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); clearStudentAppMemory(); clearStudentAppContext();
});
afterEach(() => {
  cleanup(); clearStudentAppContext(); clearStudentAppMemory(); vi.useRealTimers(); vi.restoreAllMocks();
});

describe('회원 세션 기반 학생 인증 게이트', () => {
  it('canonical 첫 방문의 회원 401도 최신 미인증 context로 기존 학생 인증 이관을 시작한다', async () => {
    const bridge = vi.spyOn(studentHandoff, 'bootstrapStudentHandoff').mockResolvedValue(true);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ code: 'session_expired', authKind: 'member' }, 401));
    mount();
    await act(async () => {});
    expect(bridge).toHaveBeenCalledWith(expect.objectContaining({ allowed: false, reason: 'login_required', authKind: 'member' }), window, expect.any(globalThis.AbortSignal));
    expect(bridge).toHaveBeenCalledOnce();
    expect(screen.queryByRole('textbox', { name: '휴대폰 번호' })).toBeNull();
    expect(screen.queryByText('학생 개인정보')).toBeNull();
  });
  it('서버 장애 503에서는 기존 인증 이관을 시작하지 않고 연결 재시도를 안내한다', async () => {
    const bridge = vi.spyOn(studentHandoff, 'bootstrapStudentHandoff').mockResolvedValue(true);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ error: 'unavailable' }, 503));
    mount();
    expect(await screen.findByText('연결을 확인하지 못했어요')).toBeTruthy();
    expect(bridge).not.toHaveBeenCalled();
  });
  it('기존 로그인 일시 실패는 명시적으로 다시 연결하고 서버가 허용하기 전 보호 화면을 숨긴다', async () => {
    let retryAvailable = false;
    let finish;
    const bridge = vi.spyOn(studentHandoff, 'bootstrapStudentHandoff')
      .mockImplementationOnce(async () => {
        retryAvailable = true;
        throw Object.assign(new Error('unavailable'), { code: 'student_handoff_unavailable' });
      })
      .mockImplementationOnce(() => new Promise(resolve => { finish = () => { setStudentAppContext(normalizeStudentAppContext({ ...allowed, authKind: 'student-otp', memberId: undefined })); resolve(false); }; }));
    vi.spyOn(studentHandoff, 'canRetryInstalledStudentHandoff').mockImplementation(() => retryAvailable);
    const reset = vi.spyOn(studentHandoff, 'resetInstalledStudentHandoffAttempt').mockImplementation(() => { retryAvailable = false; return true; });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json({ code: 'session_expired', authKind: 'member' }, 401));
    mount();
    expect(await screen.findByRole('button', { name: '다시 연결' })).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: '휴대폰 번호' })).toBeNull();
    expect(screen.queryByText('학생 개인정보')).toBeNull();
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      window.dispatchEvent(new Event('pageshow'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(bridge).toHaveBeenCalledOnce();
    act(() => {
      const button = screen.getByRole('button', { name: '다시 연결' });
      fireEvent.click(button); fireEvent.click(button);
    });
    await act(async () => {});
    expect(reset).toHaveBeenCalledOnce();
    expect(bridge).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('학생 개인정보')).toBeNull();
    await act(async () => finish());
    expect(screen.getByText('학생 개인정보')).toBeTruthy();
  });
  it('이전 시도의 키만 남은 설치앱도 명시적 다시 연결 기회가 있고 focus는 재시도하지 않는다', async () => {
    vi.spyOn(studentHandoff, 'canRetryInstalledStudentHandoff').mockReturnValue(true);
    const bridge = vi.spyOn(studentHandoff, 'bootstrapStudentHandoff').mockResolvedValue(false);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json({ code: 'session_expired', authKind: 'member' }, 401));
    mount();
    await screen.findByRole('button', { name: '다시 연결' });
    await act(async () => window.dispatchEvent(new Event('focus')));
    expect(bridge).toHaveBeenCalledOnce();
    expect(screen.queryByText('학생 개인정보')).toBeNull();
  });
  it('명시적 재연결 전에 로그아웃·기존 증거 변경이 확인되면 이관을 다시 시작하지 않는다', async () => {
    let retryAvailable = true;
    vi.spyOn(studentHandoff, 'canRetryInstalledStudentHandoff').mockImplementation(() => retryAvailable);
    const reset = vi.spyOn(studentHandoff, 'resetInstalledStudentHandoffAttempt').mockImplementation(() => { retryAvailable = false; return false; });
    const bridge = vi.spyOn(studentHandoff, 'bootstrapStudentHandoff').mockResolvedValue(false);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json({ code: 'session_expired', authKind: 'member' }, 401));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: '다시 연결' }));
    await act(async () => {});
    expect(reset).toHaveBeenCalledOnce();
    expect(bridge).toHaveBeenCalledOnce();
    expect(screen.getByRole('textbox', { name: '휴대폰 번호' })).toBeTruthy();
    expect(screen.queryByText('학생 개인정보')).toBeNull();
  });
  it('강사와 옛 학생 인증이 있어도 회원 세션 확인 없이 보호 화면을 열지 않는다', async () => {
    localStorage.setItem('auth_token', fixtureSession());
    localStorage.setItem('student_session_STUDENT_A', fixtureSession('student'));
    localStorage.setItem('personal_student_token', 'ABCD1234EFGH');
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ code: 'session_expired' }, 401));
    mount();
    expect(screen.queryByText('학생 개인정보')).toBeNull();
    const login = await screen.findByRole('link', { name: '홈페이지 계정으로 로그인' });
    expect(login.getAttribute('href')).toBe('/login/?next=%2Fpersonal%2F');
    expect(screen.getByRole('textbox', { name: '휴대폰 번호' })).toBeTruthy();
    expect(screen.queryByText('학생 코드')).toBeNull();
    expect(fetchMock.mock.calls[0][0]).toBe('/api/site/student-app/context');
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ credentials: 'same-origin', cache: 'no-store', redirect: 'error' });
    expect(fetchMock.mock.calls[0][1].headers?.Authorization).toBeUndefined();
  });

  it('서버가 허용한 회원 범위만 Provider에 연결하고 디스크에 저장하지 않는다', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(allowed));
    function Protected() { const context = useStudentAppContext(); return <p>{context.memberId}:{context.studentId}</p>; }
    mount(<Protected />);
    expect(await screen.findByText('member-a:student-a')).toBeTruthy();
    expect(getStudentAppContext().scope).toMatch(/^app-/);
    expect(Object.values(localStorage).join('')).not.toContain('opaque-a');
    expect(Object.values(sessionStorage).join('')).not.toContain('opaque-a');
  });

  it('이전 탭 메모리에 허용 context가 남아도 최초 서버 응답 전에 노출하지 않는다', async () => {
    setStudentAppContext(normalizeStudentAppContext(allowed));
    let resolve;
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(done => { resolve = done; }));
    mount();
    expect(screen.queryByText('학생 개인정보')).toBeNull();
    await act(async () => resolve(json({ allowed: false, reason: 'not_provided' })));
    expect(screen.queryByText('학생 개인정보')).toBeNull();
    expect(screen.getByText('학생 휴대폰 번호로 확인할 수 있어요')).toBeTruthy();
  });

  it('탭 복귀 이벤트가 겹쳐도 최초 서버 검증을 취소하거나 반복하지 않는다', async () => {
    let resolve;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(done => { resolve = done; }));
    mount();
    act(() => {
      window.dispatchEvent(new Event('focus'));
      window.dispatchEvent(new Event('pageshow'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(false);
    expect(screen.queryByText('학생 개인정보')).toBeNull();
    await act(async () => resolve(json(allowed)));
    expect(screen.getByText('학생 개인정보')).toBeTruthy();
  });

  it('허용된 화면의 재검증도 복귀 이벤트 한 묶음에 요청 하나를 사용한다', async () => {
    let resolve;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json(allowed))
      .mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    mount();
    await screen.findByText('학생 개인정보');
    act(() => {
      window.dispatchEvent(new Event('focus'));
      window.dispatchEvent(new Event('pageshow'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1].signal.aborted).toBe(false);
    expect(screen.getByText('학생 개인정보')).toBeTruthy();
    await act(async () => resolve(json({ allowed: false, reason: 'not_provided' })));
    expect(screen.queryByText('학생 개인정보')).toBeNull();
    expect(screen.getByText('학생 휴대폰 번호로 확인할 수 있어요')).toBeTruthy();
  });

  it.each([
    ['not_linked', '내 학생 정보를 확인해 주세요'],
    ['not_provided', '학생 휴대폰 번호로 확인할 수 있어요'],
  ])('%s이면 회원 권한을 확대하지 않고 문의와 마이페이지를 제공한다', async (reason, title) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ allowed: false, reason, authKind: 'member' }));
    mount();
    expect(await screen.findByText(title)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '이용 도움말' }));
    expect(screen.getByRole('link', { name: '홈페이지 마이페이지' }).getAttribute('href')).toBe('/account/');
    expect(screen.queryByText('학생 개인정보')).toBeNull();
  });

  it('필수 회원 정보가 미완료이면 마이페이지로 안내한다', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ code: 'profile_incomplete' }, 409));
    mount();
    expect(await screen.findByText('휴대폰 인증으로 학생앱을 이용해요')).toBeTruthy();
    expect(screen.queryByText('학생 개인정보')).toBeNull();
  });

  it('보호 API에서 권한 회수가 확인되면 즉시 언마운트하고 개인 캐시를 지운다', async () => {
    const unmounted = vi.fn();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json(allowed));
    function Protected() { useEffect(() => unmounted, []); return <p>학생 개인정보</p>; }
    mount(<Protected />);
    await screen.findByText('학생 개인정보');
    const scope = getStudentAppContext().scope;
    writeCacheValue(`student:info:${scope}`, { name: '개인정보' }, captureAuthScope(`student:${scope}`));
    studentAppMemoryStorage.setItem(`panda:${scope}`, '개인기록');
    fetchMock.mockResolvedValueOnce(json({ code: 'student_app_access_changed' }, 403));
    await act(async () => { await studentAppJson('/me', { scope }).catch(() => {}); });
    expect(screen.queryByText('학생 개인정보')).toBeNull();
    expect(unmounted).toHaveBeenCalledOnce();
    expect(peekCache(`student:info:${scope}`)).toBeUndefined();
    expect(studentAppMemoryStorage.length).toBe(0);
  });

  it('다른 탭의 회원 변경은 기존 데이터를 먼저 제거하고 새 회원을 확인한다', async () => {
    let resolveNext;
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json(allowed))
      .mockImplementationOnce(() => new Promise(resolve => { resolveNext = resolve; }));
    function Protected() { return <p>개인정보:{useStudentAppContext().memberId}</p>; }
    mount(<Protected />);
    await screen.findByText('개인정보:member-a');
    act(() => window.dispatchEvent(new StorageEvent('storage', { key: 'hanul_member_auth_changed', newValue: 'changed' })));
    expect(screen.queryByText('개인정보:member-a')).toBeNull();
    await act(async () => resolveNext(json({ ...allowed, memberId: 'member-b', revision: 2 })));
    expect(screen.getByText('개인정보:member-b')).toBeTruthy();
  });

  it('회원 변경은 진행 중 재검증을 대체하고 이전 응답을 무시한다', async () => {
    let resolvePrevious;
    let resolveNext;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json(allowed))
      .mockImplementationOnce(() => new Promise(resolve => { resolvePrevious = resolve; }))
      .mockImplementationOnce(() => new Promise(resolve => { resolveNext = resolve; }));
    const mounted = vi.fn();
    const unmounted = vi.fn();
    function Protected() {
      const context = useStudentAppContext();
      useEffect(() => { mounted(context.memberId); return () => unmounted(context.memberId); }, []);
      return <p>개인정보:{context.memberId}</p>;
    }
    mount(<Protected />);
    await screen.findByText('개인정보:member-a');
    act(() => window.dispatchEvent(new Event('focus')));
    act(() => window.dispatchEvent(new StorageEvent('storage', { key: 'hanul_member_auth_changed', newValue: 'changed' })));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[1][1].signal.aborted).toBe(true);
    expect(fetchMock.mock.calls[2][1].signal.aborted).toBe(false);
    expect(screen.queryByText('개인정보:member-a')).toBeNull();
    await act(async () => resolvePrevious(json(allowed)));
    expect(screen.queryByText('개인정보:member-a')).toBeNull();
    await act(async () => resolveNext(json({ ...allowed, memberId: 'member-b', revision: 2 })));
    expect(screen.getByText('개인정보:member-b')).toBeTruthy();
    expect(mounted.mock.calls).toEqual([['member-a'], ['member-b']]);
    expect(unmounted).toHaveBeenCalledWith('member-a');
  });

  it('열린 탭도 60초마다 권한을 재확인해 회수된 보호 화면을 닫는다', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json(allowed))
      .mockResolvedValueOnce(json({ allowed: false, reason: 'not_provided' }));
    await act(async () => mount());
    expect(screen.getByText('학생 개인정보')).toBeTruthy();
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(screen.queryByText('학생 개인정보')).toBeNull();
    expect(screen.getByText('학생 휴대폰 번호로 확인할 수 있어요')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('네트워크 오류를 로그인 상태로 오인하지 않고 재시도한다', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(json(allowed));
    mount();
    expect(await screen.findByText('연결을 확인하지 못했어요')).toBeTruthy();
    await act(async () => screen.getByRole('button', { name: '다시 시도' }).click());
    expect(screen.getByText('학생 개인정보')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('실패한 검증이 끝나면 다음 탭 복귀에서 다시 서버를 확인한다', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(json(allowed));
    mount();
    expect(await screen.findByText('연결을 확인하지 못했어요')).toBeTruthy();
    await act(async () => window.dispatchEvent(new Event('focus')));
    expect(screen.getByText('학생 개인정보')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('해제 뒤 도착한 확인 응답이 context를 다시 허용하지 않는다', async () => {
    let resolve;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(done => { resolve = done; }));
    const view = mount();
    view.unmount();
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
    await act(async () => resolve(json(allowed)));
    expect(getStudentAppContext().allowed).toBe(false);
  });
  it('focus와 60초 자동 확인 중에도 같은 OTP 입력·challenge·재발송 시간을 유지한다', async () => {
    vi.useFakeTimers();
    let deferRefresh = false;
    let finishRefresh;
    let verified = false;
    const denied = authKind => ({ allowed: false, reason: 'login_required', authKind });
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((url, options) => {
      const authKind = options.headers?.['X-Student-App-Auth'] || 'member';
      if (url.includes('/context')) {
        if (deferRefresh && !url.includes('?select=1')) return new Promise(resolve => { finishRefresh = resolve; });
        return Promise.resolve(json(verified
          ? { allowed: true, authKind: 'student-otp', studentId: 'guest-student', revision: 'guest-session', studentScope: 'guest-private-scope' }
          : denied(authKind)));
      }
      if (url.endsWith('/session')) return Promise.resolve(json({ authKind, csrfToken: 'fixture-preauth', studentScope: null }));
      if (url.endsWith('/request-otp')) return Promise.resolve(json({ ok: true, challengeId: 'retained-challenge', expiresIn: 300, resendAfter: 60 }));
      if (url.endsWith('/verify-otp')) { verified = true; return Promise.resolve(json({ ok: true })); }
      throw new Error(`예상하지 않은 요청: ${url}`);
    });
    await act(async () => mount());
    fireEvent.change(screen.getByRole('textbox', { name: '휴대폰 번호' }), { target: { value: '01000000001' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '인증번호 받기' })));
    const firstDigit = screen.getByRole('textbox', { name: '인증번호 1번째 자리' });
    fireEvent.change(firstDigit, { target: { value: '123' } });
    expect(screen.getByRole('button', { name: '60초 후 재발송' }).disabled).toBe(true);

    deferRefresh = true;
    act(() => {
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(screen.getByRole('textbox', { name: '인증번호 1번째 자리' })).toBe(firstDigit);
    expect(firstDigit.value).toBe('1');
    expect(screen.getByRole('textbox', { name: '인증번호 3번째 자리' }).value).toBe('3');
    expect(screen.queryByText('학생 앱 이용 상태를 확인하고 있어요')).toBeNull();
    await act(async () => finishRefresh(json(denied('student-otp'))));
    expect(screen.getByRole('textbox', { name: '인증번호 1번째 자리' })).toBe(firstDigit);

    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(screen.getByRole('textbox', { name: '인증번호 1번째 자리' })).toBe(firstDigit);
    expect(firstDigit.value).toBe('1');
    expect(screen.getByRole('button', { name: '인증번호 재발송' }).disabled).toBe(false);
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith('/request-otp'))).toHaveLength(1);
    await act(async () => finishRefresh(json(denied('student-otp'))));
    deferRefresh = false;
    fireEvent.change(firstDigit, { target: { value: '123456' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '인증하고 학생앱 열기' })));
    expect(fetchMock.mock.calls.find(([url]) => url.endsWith('/verify-otp'))[1].body).toBe('{"challengeId":"retained-challenge","code":"123456"}');
    expect(screen.getByText('학생 개인정보')).toBeTruthy();
  });

  it('다른 탭의 인증 변경은 진행 중 OTP 입력을 폐기하고 새 접속 상태를 확인한다', async () => {
    let deferRefresh = false;
    let finishRefresh;
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, options) => {
      const authKind = options.headers?.['X-Student-App-Auth'] || 'student-otp';
      if (url.includes('/context')) return deferRefresh
        ? new Promise(resolve => { finishRefresh = resolve; })
        : Promise.resolve(json({ allowed: false, reason: 'login_required', authKind }));
      if (url.endsWith('/session')) return Promise.resolve(json({ authKind, csrfToken: 'fixture-preauth', studentScope: null }));
      if (url.endsWith('/request-otp')) return Promise.resolve(json({ ok: true, challengeId: 'discarded-challenge', expiresIn: 300, resendAfter: 60 }));
      throw new Error(`예상하지 않은 요청: ${url}`);
    });
    mount();
    fireEvent.change(await screen.findByRole('textbox', { name: '휴대폰 번호' }), { target: { value: '01000000001' } });
    fireEvent.click(screen.getByRole('button', { name: '인증번호 받기' }));
    await screen.findByRole('textbox', { name: '인증번호 1번째 자리' });
    deferRefresh = true;
    act(() => window.dispatchEvent(new StorageEvent('storage', { key: 'hanul_student_app_auth_changed', newValue: 'changed' })));
    expect(screen.queryByRole('textbox', { name: '인증번호 1번째 자리' })).toBeNull();
    expect(screen.getByRole('textbox', { name: '휴대폰 번호' }).value).toBe('');
    await act(async () => finishRefresh(json({ allowed: false, reason: 'auth_choice_required', authKind: 'student-otp' })));
    expect(screen.queryByText('학생 개인정보')).toBeNull();
  });

  it('가입 없는 휴대폰 인증도 같은 게이트와 공통 Provider를 통해서만 보호 화면을 연다', async () => {
    let verified = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, options) => {
      const authKind = options.headers?.['X-Student-App-Auth'] || 'member';
      if (url.includes('/context')) return Promise.resolve(json(verified
        ? { allowed: true, authKind: 'student-otp', studentId: 'guest-student', revision: 'guest-session', studentScope: 'guest-private-scope', capabilities: { avatar: false } }
        : { allowed: false, reason: 'login_required', authKind }));
      if (url.endsWith('/session')) return Promise.resolve(json({ authKind, csrfToken: 'fixture-preauth', studentScope: null }));
      if (url.endsWith('/request-otp')) return Promise.resolve(json({ ok: true, challengeId: 'fixture-challenge', expiresIn: 300, resendAfter: 60 }));
      if (url.endsWith('/verify-otp')) { verified = true; return Promise.resolve(json({ ok: true })); }
      throw new Error(`예상하지 않은 요청: ${url}`);
    });
    function Protected() { const context = useStudentAppContext(); return <p>{context.authKind}:{context.studentId}</p>; }
    mount(<Protected />);
    fireEvent.change(await screen.findByRole('textbox', { name: '휴대폰 번호' }), { target: { value: '01000000001' } });
    fireEvent.click(screen.getByRole('button', { name: '인증번호 받기' }));
    fireEvent.change(await screen.findByRole('textbox', { name: '인증번호 1번째 자리' }), { target: { value: '123456' } });
    expect(screen.queryByText('student-otp:guest-student')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '인증하고 학생앱 열기' }));
    expect(await screen.findByText('student-otp:guest-student')).toBeTruthy();
    expect(getStudentAppContext().memberId).toBeUndefined();
    expect(Object.values(localStorage).join('')).not.toContain('guest-private-scope');
  });

});
