import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { clearStudentAppContext, fetchStudentAppContext, getStudentAppContext, subscribeStudentAppContext } from '../api/studentApp.js';
import { StudentAppContext } from '../context/StudentAppContext.jsx';
import LoadingSpinner from './ui/LoadingSpinner.jsx';
import PersonalEntryPage from '../pages/PersonalEntryPage.jsx';
import { bootstrapStudentHandoff, canRetryInstalledStudentHandoff, resetInstalledStudentHandoffAttempt } from '../utils/studentHandoff.js';

// 권한은 주소·강사 토큰·옛 OTP 세션으로 추정하지 않고 서버의 HttpOnly 인증 쿠키로 확인한다.
export default function StudentAuthGate({ children }) {
  const context = useSyncExternalStore(subscribeStudentAppContext, getStudentAppContext, () => null);
  const [verified, setVerified] = useState(false);
  const [entryRevision, setEntryRevision] = useState(0);
  const [handoffUnavailable, setHandoffUnavailable] = useState(false);
  const requestRef = useRef(null);
  const mountedRef = useRef(false);
  const initialRef = useRef(true);
  const refresh = useCallback((invalidate = false) => {
    // 탭 복귀 이벤트는 같은 서버 검증을 공유하고 회원 변경만 진행 중 검증을 교체한다.
    if (!invalidate && requestRef.current && !requestRef.current.controller.signal.aborted) return requestRef.current.promise;
    requestRef.current?.controller.abort();
    const request = { controller: new AbortController(), promise: null };
    requestRef.current = request;
    if (invalidate) {
      clearStudentAppContext('login_required');
      setHandoffUnavailable(false);
      setEntryRevision(revision => revision + 1);
    }
    const transferInitialSession = async next => {
      if (initialRef.current && requestRef.current === request && !request.controller.signal.aborted) {
        try { request.navigating = await bootstrapStudentHandoff(next, window, request.controller.signal); }
        catch (error) {
          if (error?.code === 'student_handoff_unavailable' && requestRef.current === request && !request.controller.signal.aborted) setHandoffUnavailable(true);
        }
      }
    };
    request.promise = fetchStudentAppContext(request.controller.signal).then(transferInitialSession).catch(async error => {
      if ([401, 403, 409].includes(error.status)) await transferInitialSession(getStudentAppContext());
      if (error.name !== 'AbortError' && !request.controller.signal.aborted && requestRef.current === request
        && !error.status) clearStudentAppContext('connection_error');
    }).finally(() => {
      if (requestRef.current !== request) return;
      requestRef.current = null;
      if (mountedRef.current && !request.controller.signal.aborted && !request.navigating) {
        setVerified(true);
        initialRef.current = false;
      }
    });
    return request.promise;
  }, []);
  const retryHandoff = useCallback(() => {
    if (requestRef.current) return requestRef.current.promise;
    setHandoffUnavailable(false);
    setVerified(false);
    if (resetInstalledStudentHandoffAttempt()) {
      initialRef.current = true;
    }
    return refresh();
  }, [refresh]);

  useEffect(() => {
    mountedRef.current = true;
    refresh();
    const changed = event => {
      if (event.key === null || event.key === 'hanul_member_auth_changed' || event.key === 'hanul_student_app_auth_changed') refresh(true);
    };
    const visible = () => { if (document.visibilityState === 'visible') refresh(); };
    window.addEventListener('storage', changed);
    window.addEventListener('focus', visible);
    window.addEventListener('pageshow', visible);
    document.addEventListener('visibilitychange', visible);
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, 60_000);
    return () => {
      mountedRef.current = false;
      requestRef.current?.controller.abort();
      clearInterval(interval);
      window.removeEventListener('storage', changed);
      window.removeEventListener('focus', visible);
      window.removeEventListener('pageshow', visible);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [refresh]);

  // 백그라운드 확인 중에는 OTP challenge·입력·재발송 대기 상태를 유지한다.
  if (!verified) return <div className="flex min-h-[100dvh] items-center justify-center"><LoadingSpinner message="학생 앱 이용 상태를 확인하고 있어요" /></div>;
  if (!context?.allowed) {
    const retryInstalled = canRetryInstalledStudentHandoff();
    return <PersonalEntryPage key={entryRevision} reason={retryInstalled && (handoffUnavailable || context?.reason !== 'connection_error') ? 'handoff_connection_error' : context?.reason}
      authKind={context?.authKind} onRetry={retryInstalled ? retryHandoff : () => refresh()} />;
  }
  return <StudentAppContext.Provider value={context} key={context.scope}>{children}</StudentAppContext.Provider>;
}
