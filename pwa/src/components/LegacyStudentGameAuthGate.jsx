import { Fragment, useState, useEffect, useRef, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import { getAuthRevision, subscribeAuthChanges } from '../api/authState.js';
import { KAKAO_CHANNEL_CHAT_URL } from '../constants.js';
import { Button } from './shadcn/button';
import OtpInput from './ui/OtpInput.jsx';
import { ShieldCheckIcon, ArrowLeftIcon, DeviceMobileIcon } from '@phosphor-icons/react';
import {
  PRIMARY, PRIMARY_BG, TEXT_PRIMARY, TEXT_SECONDARY, TEXT_TERTIARY,
  BG_APP, STATUS_ERROR_TEXT, STATUS_SUCCESS_DARK, BORDER_DEFAULT,
} from '../constants/theme.js';
import {
  studentBearer, requestStudentOtp, verifyStudentOtp,
} from '../api/studentAuth.js';

const RESEND_SECONDS = 30;

// 학생 페이지 진입 게이트 — 새 기기는 휴대폰 인증을 거쳐야 통과.
// disabled(게스트 게임 등)이거나 이미 권한이 있으면 즉시 children 렌더.
export default function LegacyStudentGameAuthGate({ token, disabled = false, children }) {
  const revision = useSyncExternalStore(subscribeAuthChanges, getAuthRevision, () => 0);
  const access = studentBearer(token);
  if (disabled) return children;
  if (access) return <Fragment key={`${token}:${revision}`}>{children}</Fragment>;
  return <StudentVerification key={token} token={token} />;
}

function StudentVerification({ token }) {
  const navigate = useNavigate();
  const [phase, setPhase] = useState('idle');   // idle | sent | no_phone
  const [code, setCode] = useState('');
  const [phoneTail, setPhoneTail] = useState('');
  const [error, setError] = useState('');
  const [errNonce, setErrNonce] = useState(0);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [resendIn, setResendIn] = useState(0);
  const timerRef = useRef(null);
  const requestRef = useRef(null);

  useEffect(() => () => {
    requestRef.current?.abort();
    clearInterval(timerRef.current);
  }, []);

  function reenterStudentCode() {
    requestRef.current?.abort();
    clearInterval(timerRef.current);
    // 자동 진입용 코드만 지운다. 다른 학생의 인증 세션은 변경하지 않는다.
    try { localStorage.removeItem('personal_student_token'); } catch {}
    navigate('/personal', { replace: true, state: { reenterCode: true } });
  }

  useEffect(() => {
    if (resendIn <= 0) return undefined;
    timerRef.current = setInterval(() => setResendIn((s) => (s <= 1 ? 0 : s - 1)), 1000);
    return () => clearInterval(timerRef.current);
  }, [resendIn]);

  function fail(msg) { setError(msg); setErrNonce((n) => n + 1); }

  async function sendOtp(resend = false) {
    requestRef.current?.abort();
    const request = new AbortController();
    requestRef.current = request;
    setBusy(true); setError(''); setNotice('');
    try {
      const res = await requestStudentOtp(token, request.signal);
      if (request.signal.aborted || requestRef.current !== request) return;
      if (res.ok === false && res.reason === 'no_phone') { setPhase('no_phone'); return; }
      setPhoneTail(res.phoneTail || '');
      setCode('');
      setPhase('sent');
      setResendIn(RESEND_SECONDS);
      if (resend) setNotice('인증번호를 다시 보냈어요.');
    } catch (e) {
      if (e.name === 'AbortError' || request.signal.aborted || requestRef.current !== request) return;
      fail(e.status === 429 ? '요청이 많아요. 잠시 후 다시 시도해 주세요.'
        : e.status === 404 ? '학생 코드를 확인해 주세요.'
        : '인증번호 발송에 실패했어요. 잠시 후 다시 시도해 주세요.');
    } finally {
      if (!request.signal.aborted && requestRef.current === request) setBusy(false);
    }
  }

  async function submitCode(codeArg) {
    const c = codeArg ?? code;
    if (c.length !== 6 || busy) return;
    requestRef.current?.abort();
    const request = new AbortController();
    requestRef.current = request;
    setBusy(true); setError('');
    try {
      await verifyStudentOtp(token, c, request.signal);
    } catch (e) {
      if (e.name === 'AbortError' || request.signal.aborted || requestRef.current !== request) return;
      setCode('');
      fail(e.status === 401 ? '인증번호가 일치하지 않아요. 다시 확인해 주세요.'
        : e.status === 429 ? '시도가 많아요. 잠시 후 다시 시도해 주세요.'
        : '인증에 실패했어요. 잠시 후 다시 시도해 주세요.');
    } finally {
      if (!request.signal.aborted && requestRef.current === request) setBusy(false);
    }
  }

  return (
    <div
      style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '100dvh', background: BG_APP, padding: 'max(20px, env(safe-area-inset-top)) 20px max(20px, env(safe-area-inset-bottom))' }}
    >
      <div
        className="sa-gate-card"
        style={{
          width: '100%', maxWidth: 360, background: '#fff', borderRadius: 20,
          border: `1px solid ${BORDER_DEFAULT}`, padding: '36px 26px 30px',
          boxShadow: '0 12px 40px rgba(0,0,0,0.08)',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 }}>
          <div
            className="sa-gate-icon"
            style={{
              width: 60, height: 60, borderRadius: 20, background: PRIMARY_BG,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              boxShadow: `0 0 0 6px ${PRIMARY_BG}66`,
            }}
          >
            {phase === 'no_phone'
              ? <DeviceMobileIcon size={24} weight="fill" color={PRIMARY} />
              : <ShieldCheckIcon size={24} weight="fill" color={PRIMARY} />}
          </div>
          <h4 style={{ margin: 0, fontSize: 20, fontWeight: 600, lineHeight: 1.4, color: TEXT_PRIMARY, textAlign: 'center', letterSpacing: '-0.01em' }}>
            {phase === 'no_phone' ? '인증을 받을 수 없어요' : '본인 확인'}
          </h4>
          <span style={{ color: TEXT_SECONDARY, textAlign: 'center', fontSize: 14, lineHeight: 1.65 }}>
            {phase === 'sent'
              ? <>휴대폰으로 보낸 인증번호 6자리를<br />입력해 주세요.</>
              : phase === 'no_phone'
                ? <>등록된 휴대폰 번호가 없어요.</>
                : <>소중한 정보를 지키기 위해<br />새 기기에서는 한 번만 확인할게요.</>}
          </span>
        </div>

        {/* 전화 미등록 — 막다른 길 방지 */}
        {phase === 'no_phone' && (
          <div style={{
            marginTop: 22, padding: '16px 18px', borderRadius: 14, background: PRIMARY_BG,
            color: TEXT_SECONDARY, fontSize: 14, lineHeight: 1.65, textAlign: 'center',
          }}>
            선생님께 휴대폰 번호 등록을 요청한 뒤<br />다시 인증해 주세요.
          </div>
        )}

        {phase === 'sent' && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, marginTop: 22, marginBottom: 4 }}>
            <span style={{
              display: 'inline-flex', alignItems: 'center', gap: 6,
              padding: '5px 12px', borderRadius: 999, background: PRIMARY_BG,
              color: PRIMARY, fontWeight: 700, fontSize: 13,
            }}>
              <DeviceMobileIcon size={16} weight="fill" />
              {phoneTail ? `010 ···· ${phoneTail}` : '등록된 번호'}
            </span>
            <span style={{ color: TEXT_TERTIARY, fontSize: 12, textAlign: 'center' }}>
              문자가 도착하기까지 1~2분 걸릴 수 있어요.
            </span>
          </div>
        )}

        {/* 액션 영역 */}
        {phase !== 'no_phone' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: phase === 'sent' ? 14 : 24 }}>
            {phase === 'sent' && (
              <OtpInput
                length={6}
                value={code}
                onChange={(val) => { setError(''); setCode(val); if (val.length === 6) submitCode(val); }}
                autoFocus
              />
            )}

            {notice && !error && (
              <span style={{ color: STATUS_SUCCESS_DARK, fontSize: 13, textAlign: 'center', fontWeight: 600 }}>
                ✓ {notice}
              </span>
            )}

            {error && (
              <span
                key={errNonce}
                className="sa-gate-shake"
                style={{ color: STATUS_ERROR_TEXT, fontSize: 13, textAlign: 'center', fontWeight: 600 }}
              >
                {error}
              </span>
            )}

            {phase === 'idle' && (
              <Button
                size="lg" block loading={busy} onClick={() => sendOtp(false)}
                className="rounded-[14px] text-base"
              >
                인증번호 받기
              </Button>
            )}

            {phase === 'sent' && (
              <>
                <Button
                  size="lg" block loading={busy}
                  disabled={code.length !== 6} onClick={() => submitCode()}
                  className="rounded-[14px] text-base"
                >
                  확인
                </Button>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4, marginTop: 2 }}>
                  <Button
                    variant="ghost" size="sm" disabled={resendIn > 0 || busy} onClick={() => sendOtp(true)}
                    style={{ color: resendIn > 0 ? TEXT_TERTIARY : PRIMARY }}
                    className="px-2"
                  >
                    {resendIn > 0 ? `다시 보내기 (${resendIn})` : '다시 보내기'}
                  </Button>
                </div>
              </>
            )}
          </div>
        )}

        <div className="mt-5 flex flex-col gap-1">
          <Button variant="outline" block onClick={reenterStudentCode}>
            <ArrowLeftIcon size={16} />
            학생 코드 다시 입력
          </Button>
          <Button variant="ghost" block asChild>
            <a href={KAKAO_CHANNEL_CHAT_URL} target="_blank" rel="noopener noreferrer">선생님께 문의</a>
          </Button>
        </div>
      </div>
    </div>
  );
}


// 학생 라우트(path-based `/personal/{token}` 또는 hash-based) 진입 시 manifest 동작을 우회한다.
//
// iOS Safari PWA quirk:
//  - manifest의 start_url은 hash·query를 잘라낸다 (data URL·blob URL도 마찬가지)
//  - manifest 자체가 없으면 "홈 화면에 추가" 시점의 페이지 URL을 그대로 사용 (path는 보존)
//  - 따라서 iOS에서는 학생 라우트일 때 <link rel="manifest"> 자체를 DOM에서 제거해
//    iOS가 강제로 현재 URL을 사용하게 한다. path 기반 학생 URL이므로 토큰이 박힌다.
//  - Android Chrome 등은 manifest가 있어야 PWA 설치 가능하므로 iOS만 제거.

function isIOSDevice() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  // iPadOS 13+ Safari는 UA에 Macintosh를 보내므로 touch points로 보정
  return /Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1;
}

// Android·Desktop용 — vite-plugin-pwa가 빌드 시점에 생성하는 manifest와 동일한 메타데이터를 유지하고
// start_url에 학생 path를 박는다. Android Chrome의 PWA 설치 흐름에서 사용.
function buildManifest(studentToken) {
  return {
    name: '하늘하늘중국어',
    short_name: '하늘하늘중국어',
    description: '중국어 튜터링 관리 시스템',
    theme_color: '#830009',
    background_color: '#F9FAFB',
    display: 'standalone',
    orientation: 'portrait',
    start_url: `/personal/${encodeURIComponent(studentToken)}`,
    scope: '/',
    lang: 'ko',
    icons: [
      { src: '/pwa-64x64.png', sizes: '64x64', type: 'image/png' },
      { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
      { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png' },
      { src: '/maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}

function extractTokenFromUrl() {
  // path 기반 URL 우선 (BrowserRouter 환경)
  const pathMatch = window.location.pathname.match(/^\/(personal|student)\/([^/?#]+)/);
  if (pathMatch) {
    const token = decodeURIComponent(pathMatch[2]);
    if (token && token !== 'undefined' && token.length >= 4) return token;
  }
  // hash 기반 URL (HashRouter 환경 호환)
  const hashMatch = window.location.hash.match(/^#\/personal\/([^/?#]+)/);
  if (hashMatch) {
    const token = decodeURIComponent(hashMatch[1]);
    if (token && token !== 'undefined' && token.length >= 4) return token;
  }
  return '';
}

export function LegacyStudentGameManifest() {
  useEffect(() => {
    const isIOS = isIOSDevice();

    // iOS: manifest link가 있으면 DOM에서 제거 (학생 path에서는 index.html inline script가 link를 추가하지
    // 않으니 보통은 없지만, 혹시 다른 곳에서 추가됐다면 cleanup). manifest 없는 상태로 "홈 화면에 추가"
    // 시 현재 페이지 URL이 그대로 PWA에 박힘.
    if (isIOS) {
      const existing = document.querySelector('link[rel="manifest"]');
      if (!existing) return;
      const parent = existing.parentNode;
      const nextSibling = existing.nextSibling;
      parent?.removeChild(existing);
      return () => {
        if (parent) parent.insertBefore(existing, nextSibling);
      };
    }

    // Android·Desktop: 학생 path에서는 index.html inline script가 manifest link를 추가하지 않으므로
    // 직접 새 link를 만들어 학생 토큰이 박힌 동적 manifest를 적용한다. 이러면 Android Chrome에서
    // "앱 설치" 옵션이 떠 PWA로 정상 설치 가능.
    let createdLink = null;
    let link = document.querySelector('link[rel="manifest"]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'manifest';
      document.head.appendChild(link);
      createdLink = link;
    }
    const originalHref = createdLink ? '' : (link.getAttribute('href') || '/manifest.webmanifest');
    let lastApplied = '';

    function apply() {
      const token = extractTokenFromUrl();
      if (!token) {
        if (lastApplied) {
          lastApplied = '';
          if (createdLink) {
            link.remove();
          } else {
            link.setAttribute('href', originalHref);
          }
        }
        return;
      }
      if (lastApplied === token) return;
      lastApplied = token;
      const json = JSON.stringify(buildManifest(token));
      const dataUrl = `data:application/manifest+json;charset=utf-8,${encodeURIComponent(json)}`;
      link.setAttribute('href', dataUrl);
    }

    apply();
    window.addEventListener('hashchange', apply);
    window.addEventListener('popstate', apply);
    return () => {
      window.removeEventListener('hashchange', apply);
      window.removeEventListener('popstate', apply);
      if (createdLink) {
        link.remove();
      } else if (lastApplied) {
        link.setAttribute('href', originalHref);
      }
    };
  }, []);

  return null;
}
