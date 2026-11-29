import { useEffect, useState } from 'react';
import { Button } from './shadcn/button';
import LoadingSpinner from './ui/LoadingSpinner.jsx';
import { authorizeOldStudentHandoff } from '../utils/studentHandoff.js';
import { STUDENT_APP_ORIGIN } from '../utils/studentAppPaths.js';
import { STUDENT_HANDOFF_PATH } from '../utils/studentHandoffState.js';

export default function OldStudentSessionTransfer() {
  const [requestId] = useState(() => new URLSearchParams(window.location.search).get('requestId') || '');
  const [status, setStatus] = useState('checking');
  useEffect(() => {
    let active = true;
    window.history.replaceState(null, '', STUDENT_HANDOFF_PATH);
    authorizeOldStudentHandoff(requestId).then(result => {
      if (!active) return;
      if (result.state === 'ambiguous' || result.state === 'unavailable') { setStatus(result.state); return; }
      window.location.replace(result.state === 'ready' ? result.target : `${STUDENT_APP_ORIGIN}/personal/`);
    });
    return () => { active = false; };
  }, [requestId]);
  if (status === 'checking') return <div className="flex min-h-dvh items-center justify-center"><LoadingSpinner message="기존 학생 인증을 연결하고 있어요" /></div>;
  if (status === 'unavailable') return <main className="mx-auto flex min-h-dvh max-w-[480px] flex-col justify-center gap-5 bg-background px-5 py-8 text-foreground">
    <h1 className="text-2xl font-semibold leading-9">기존 인증을 연결하지 못했어요</h1>
    <p className="text-base leading-[26px] text-muted-foreground">이 기기에 저장된 인증은 그대로 있어요. 연결을 다시 시도해 주세요.</p>
    <Button size="lg" block asChild><a href={`${STUDENT_APP_ORIGIN}/personal/#student-transfer-ready`}>다시 연결하기</a></Button>
    <Button variant="ghost" block asChild><a href={`${STUDENT_APP_ORIGIN}/personal/`}>휴대폰 인증으로 이용하기</a></Button>
  </main>;
  return <main className="mx-auto flex min-h-dvh max-w-[480px] flex-col justify-center gap-5 bg-background px-5 py-8 text-foreground">
    <h1 className="text-2xl font-semibold leading-9">학생앱 링크로 열어 주세요</h1>
    <p className="text-base leading-[26px] text-muted-foreground">이 기기에 여러 학생의 인증이 있어요. 알림톡이나 저장한 학생앱 링크로 열면 해당 학생의 기존 인증을 연결할 수 있어요.</p>
    <Button size="lg" block asChild><a href={`${STUDENT_APP_ORIGIN}/personal/`}>휴대폰 인증으로 이용하기</a></Button>
  </main>;
}
