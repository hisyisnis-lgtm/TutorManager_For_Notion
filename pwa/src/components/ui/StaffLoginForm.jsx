import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '../shadcn/button';
import { Input } from '../shadcn/input';
import { fetchWithTimeout } from '../../api/fetchTimeout.js';
import { setAuth } from '../../api/authUtils.js';
import { WORKER_URL } from '../../config.js';
import { STATUS_ERROR_TEXT, TEXT_SECONDARY } from '../../constants/theme.js';

export default function StaffLoginForm({ onSuccess, passwordLabel = '비밀번호', submitLabel = '로그인', autoFocus = false }) {
  const fieldId = useId();
  const input = useRef(null);
  const focusNext = useRef(autoFocus);
  const pending = useRef(null);
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [phoneRequired, setPhoneRequired] = useState(false);
  const [code, setCode] = useState('');
  const [challenge, setChallenge] = useState(null);
  const [blockedUntil, setBlockedUntil] = useState(0);
  const [now, setNow] = useState(Date.now);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const secondsLeft = challenge ? Math.max(0, Math.ceil((challenge.expiresAt - now) / 1000)) : 0;
  const resendIn = challenge ? Math.max(0, Math.ceil((challenge.resendAt - now) / 1000)) : 0;
  const blocked = blockedUntil > now;
  const counting = secondsLeft > 0 || resendIn > 0 || blocked;

  useEffect(() => () => {
    pending.current?.abort();
    pending.current = null;
  }, []);
  useEffect(() => {
    if (!counting) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [counting]);
  useEffect(() => {
    if (challenge || phoneRequired || focusNext.current) input.current?.focus();
    focusNext.current = false;
  }, [challenge, phoneRequired]);

  function restart() {
    focusNext.current = true;
    setChallenge(null);
    setCode('');
    setError('');
  }

  async function submit(event) {
    event.preventDefault();
    if (pending.current || Date.now() < blockedUntil) return;
    if (challenge && (code.length !== 6 || Date.now() >= challenge.expiresAt)) return;
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setError('');
    try {
      const body = challenge
        ? { challengeId: challenge.id, code }
        : { password, useMfa: true, ...(phoneRequired ? { phone } : {}) };
      const response = await fetchWithTimeout(WORKER_URL + '/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: controller.signal,
      });
      const data = await response.json().catch(() => ({}));
      if (controller.signal.aborted) return;
      if (!response.ok) {
        if (!challenge && data?.code === 'staff_mfa_phone_required') {
          setPhoneRequired(true);
        } else if (!challenge) {
          setPassword('');
        } else {
          setCode('');
        }
        const retry = Number(response.headers.get('Retry-After'));
        if (response.status === 429 && Number.isFinite(retry) && retry > 0) {
          const startedAt = Date.now();
          setNow(startedAt);
          setBlockedUntil(startedAt + Math.ceil(retry) * 1000);
        }
        setError(typeof data?.error === 'string' && data.error ? data.error : '로그인하지 못했어요. 다시 시도해 주세요.');
        return;
      }
      if (challenge) {
        if (typeof data?.token !== 'string' || !data.token) {
          setError('로그인 결과를 확인하지 못했어요. 다시 시도해 주세요.');
          return;
        }
        setCode('');
        setAuth(data.token);
        onSuccess?.(data.token);
        return;
      }
      setPassword('');
      if (data?.mfaRequired !== true || typeof data.challengeId !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(data.challengeId)
        || !Number.isFinite(data.expiresIn) || data.expiresIn <= 0 || data.expiresIn > 600
        || !Number.isFinite(data.resendAfter) || data.resendAfter < 1 || data.resendAfter > data.expiresIn) {
        setError('인증번호 요청 결과를 확인하지 못했어요. 다시 시도해 주세요.');
        return;
      }
      const startedAt = Date.now();
      setNow(startedAt);
      setChallenge({
        id: data.challengeId,
        expiresAt: startedAt + data.expiresIn * 1000,
        resendAt: startedAt + data.resendAfter * 1000,
      });
    } catch {
      if (!controller.signal.aborted) setError('서버에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.');
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setLoading(false);
      }
    }
  }

  const errorId = error ? fieldId + '-error' : undefined;
  const timeId = fieldId + '-time';
  return <form onSubmit={submit} className="space-y-4">
    {challenge ? <div className="space-y-2">
      <p className="text-sm leading-[22px]" style={{ color: TEXT_SECONDARY }} role="status">등록된 휴대폰으로 보낸 인증번호를 입력해 주세요.</p>
      <label htmlFor={fieldId + '-code'} className="block text-base font-semibold leading-[26px]">인증번호</label>
      <Input ref={input} id={fieldId + '-code'} type="text" inputMode="numeric" autoComplete="one-time-code"
        pattern="[0-9]{6}" maxLength={6} placeholder="숫자 6자리" value={code} required disabled={loading || !secondsLeft}
        onChange={event => { setCode(event.target.value.replace(/\D/g, '').slice(0, 6)); setError(''); }}
        aria-invalid={Boolean(error)} aria-describedby={[timeId, errorId].filter(Boolean).join(' ')} className="h-12 text-base" />
      <p id={timeId} className="text-sm leading-[22px]" style={{ color: TEXT_SECONDARY }}>
        {secondsLeft ? '남은 시간 ' + Math.floor(secondsLeft / 60) + ':' + String(secondsLeft % 60).padStart(2, '0') : '인증번호가 만료됐어요. 다시 받아 주세요.'}
      </p>
    </div> : <>
      <div className="space-y-2">
        <label htmlFor={fieldId + '-password'} className="block text-base font-semibold leading-[26px]">{passwordLabel}</label>
        <Input ref={phoneRequired ? undefined : input} id={fieldId + '-password'} type="password" required autoComplete="current-password"
          value={password} onChange={event => { setPassword(event.target.value); setError(''); }} placeholder="입력해 주세요"
          aria-invalid={Boolean(error) && !phoneRequired} aria-describedby={!phoneRequired ? errorId : undefined}
          className="h-12 text-base" disabled={loading} />
      </div>
      {phoneRequired && <div className="space-y-2">
        <label htmlFor={fieldId + '-phone'} className="block text-base font-semibold leading-[26px]">등록된 휴대폰 번호</label>
        <Input ref={input} id={fieldId + '-phone'} type="tel" autoComplete="tel-national" maxLength={20} placeholder="010 0000 0000"
          value={phone} onChange={event => { setPhone(event.target.value); setError(''); }} required disabled={loading}
          aria-invalid={Boolean(error)} aria-describedby={errorId} className="h-12 text-base" />
      </div>}
    </>}
    {error && <p id={errorId} role="alert" className="text-sm leading-[22px]" style={{ color: STATUS_ERROR_TEXT }}>{error}</p>}
    <Button type="submit" size="lg" block loading={loading} disabled={blocked || Boolean(challenge && (!secondsLeft || code.length !== 6))}
      className="text-base font-semibold">{loading ? '확인 중…' : challenge ? submitLabel : '계속'}</Button>
    {challenge && <Button type="button" variant="outline" size="lg" block onClick={restart} disabled={loading || blocked || resendIn > 0}>
      {resendIn > 0 ? resendIn + '초 후 다시 받기' : '인증번호 다시 받기'}
    </Button>}
  </form>;
}
