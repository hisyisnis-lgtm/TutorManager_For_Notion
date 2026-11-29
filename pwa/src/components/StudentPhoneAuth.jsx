import { useEffect, useId, useRef, useState } from 'react';
import { requestStudentAppOtp, verifyStudentAppOtp } from '../api/studentApp.js';
import { Button } from './shadcn/button';
import { Input } from './shadcn/input';
import OtpInput from './ui/OtpInput.jsx';

export default function StudentPhoneAuth() {
  const id = useId();
  const [phone, setPhone] = useState('');
  const [challenge, setChallenge] = useState(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [remaining, setRemaining] = useState(0);
  const [expired, setExpired] = useState(false);
  const request = useRef(null);
  const phoneInput = useRef(null);
  const resendAt = useRef(0);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    const tick = () => {
      setRemaining(Math.max(0, Math.ceil((resendAt.current - Date.now()) / 1000)));
      setExpired(Boolean(challenge && Date.now() >= challenge.expiresAt));
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [challenge]);

  async function run(action) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    try { await action(controller.signal); }
    catch (failure) {
      if (!controller.signal.aborted && failure.name !== 'AbortError') {
        if (failure.retryAfter) {
          resendAt.current = Date.now() + failure.retryAfter * 1000;
          setRemaining(failure.retryAfter);
        }
        setError(failure.message || '인증하지 못했어요. 다시 시도해 주세요.');
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
  }
  function send(event) {
    event?.preventDefault();
    if (remaining > 0) return;
    const normalized = phone.replace(/\D/g, '');
    if (!/^01[016789]\d{7,8}$/.test(normalized)) {
      setError('휴대폰 번호를 확인해 주세요.');
      phoneInput.current?.focus();
      return;
    }
    run(async signal => {
      const result = await requestStudentAppOtp(normalized, signal);
      if (signal.aborted || result.authenticated) return;
      resendAt.current = Date.now() + result.resendAfter * 1000;
      setRemaining(result.resendAfter);
      setCode('');
      setChallenge({ id: result.challengeId, expiresAt: Date.now() + result.expiresIn * 1000 });
    });
  }
  function verify(event) {
    event.preventDefault();
    if (!challenge || expired || code.length !== 6) return;
    run(async signal => {
      const context = await verifyStudentAppOtp(challenge.id, code, signal);
      if (!signal.aborted && context?.allowed !== true) throw new Error('학생앱 이용 상태를 확인하지 못했어요. 선생님께 문의해 주세요.');
    });
  }
  function editPhone() {
    request.current?.abort();
    request.current = null;
    setBusy(false);
    setChallenge(null);
    setCode('');
    setError('');
    // 재발송 제한은 번호를 수정해도 유지한다.
    requestAnimationFrame(() => phoneInput.current?.focus());
  }

  return <form onSubmit={challenge ? verify : send} className="space-y-5">
    <div>
      <label htmlFor={`${id}-phone`} className="mb-2 block text-base font-semibold leading-[26px]">휴대폰 번호</label>
      <Input ref={phoneInput} id={`${id}-phone`} type="tel" inputMode="tel" autoComplete="tel-national" maxLength={14}
        value={phone} readOnly={Boolean(challenge)} disabled={busy} placeholder="01012345678"
        aria-describedby={`${id}-help${error ? ` ${id}-error` : ''}`} aria-invalid={Boolean(error) || undefined}
        onChange={event => { setPhone(event.target.value.replace(/[^\d-]/g, '')); setError(''); }} />
      <p id={`${id}-help`} className="mb-0 mt-1 text-sm leading-[22px] text-muted-foreground">선생님께 등록한 학생 본인의 번호를 입력해 주세요.</p>
    </div>
    {challenge && <div>
      <p id={`${id}-code-label`} className="mb-2 text-base font-semibold leading-[26px]">인증번호</p>
      <OtpInput value={code} onChange={value => { if (!busy) { setCode(value); setError(''); } }} autoFocus role="group"
        aria-labelledby={`${id}-code-label`} aria-describedby={`${id}-code-help`} aria-busy={busy || undefined} />
      <p id={`${id}-code-help`} role="status" className="mb-0 mt-1 text-sm leading-[22px] text-muted-foreground">
        {expired ? '인증 시간이 지났어요. 인증번호를 다시 받아 주세요.' : '문자로 받은 6자리 번호를 입력해 주세요.'}
      </p>
    </div>}
    {error && <p id={`${id}-error`} role="alert" className="text-sm leading-[22px] text-destructive">{error}</p>}
    <div>
      <Button type="submit" size="lg" block loading={busy} disabled={challenge ? code.length !== 6 || expired : remaining > 0}>
        {challenge ? '인증하고 학생앱 열기' : remaining > 0 ? `${remaining}초 후 인증번호 받기` : '인증번호 받기'}
      </Button>
      {challenge && <div className="mt-2 flex justify-between gap-2">
        <Button variant="ghost" disabled={busy} onClick={editPhone}>번호 수정</Button>
        <Button variant="ghost" disabled={busy || remaining > 0} onClick={send}>{remaining > 0 ? `${remaining}초 후 재발송` : '인증번호 재발송'}</Button>
      </div>}
      {!challenge && <p className="mb-0 mt-3 text-center text-sm leading-[22px] text-muted-foreground">회원가입 없이 이용할 수 있어요.</p>}
    </div>
  </form>;
}
