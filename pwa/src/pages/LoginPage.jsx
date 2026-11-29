import { useState } from 'react';
import { Button } from '@/components/shadcn/button';
import { Input } from '@/components/shadcn/input';
import { BG_APP, TEXT_PRIMARY, TEXT_SECONDARY, STATUS_ERROR_TEXT } from '../constants/theme.js';
import { WORKER_URL } from '../config.js';
import { setAuth } from '../api/authUtils.js';

export default function LoginPage({ onSuccess }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    if (loading) return;
    setLoading(true);
    setError('');
    try {
      const response = await fetch(`${WORKER_URL}/auth/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: pin }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data.error || '비밀번호가 틀렸습니다.');
        setPin('');
        return;
      }
      setAuth(data.token);
      onSuccess(data.token);
    } catch {
      setError('서버에 연결할 수 없습니다.');
    } finally {
      setLoading(false);
    }
  }

  return <main className="mx-auto min-h-[100dvh] max-w-lg" style={{ background: BG_APP, color: TEXT_PRIMARY }}>
    <header className="flex h-14 items-center justify-center px-5 text-base font-semibold leading-[26px]">강사 로그인</header>
    <div className="px-5 pb-8 pt-5">
      <div className="mb-4 space-y-1">
        <p className="text-sm leading-[22px]" style={{ color: TEXT_SECONDARY }}>하늘하늘중국어</p>
        <h1 className="text-2xl font-semibold leading-9">欢迎回来</h1>
        <p className="text-base leading-[26px]" style={{ color: TEXT_SECONDARY }}>다시 오셨네요. 강사 계정 비밀번호를 입력해 주세요.</p>
      </div>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-2">
          <label htmlFor="teacher-password" className="block text-base font-semibold leading-[26px]">비밀번호 <span aria-hidden="true">*</span></label>
          <Input id="teacher-password" type="password" required autoComplete="current-password" value={pin}
            onChange={event => { setPin(event.target.value); setError(''); }} placeholder="입력해 주세요"
            aria-label="비밀번호" aria-invalid={Boolean(error)} aria-describedby={error ? 'teacher-login-error' : undefined}
            className="h-12 text-base" autoFocus disabled={loading} />
          {error && <p id="teacher-login-error" role="alert" className="text-sm leading-[22px]" style={{ color: STATUS_ERROR_TEXT }}>{error}</p>}
        </div>
        <Button type="submit" size="lg" block loading={loading} className="text-base font-semibold">{loading ? '확인 중...' : '로그인'}</Button>
      </form>
    </div>
  </main>;
}
