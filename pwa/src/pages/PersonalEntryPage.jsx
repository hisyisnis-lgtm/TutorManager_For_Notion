import { useState } from 'react';
import { CaretLeftIcon } from '@phosphor-icons/react';
import { Button } from '../components/shadcn/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '../components/shadcn/dialog';
import { KAKAO_CHANNEL_CHAT_URL } from '../constants.js';
import { BG_CARD, TEXT_PRIMARY, TEXT_SECONDARY } from '../constants/theme.js';
import { selectStudentAppAuth } from '../api/studentApp.js';
import StudentPhoneAuth from '../components/StudentPhoneAuth.jsx';
import { isLegacyInstalledStudentApp, STUDENT_APP_ORIGIN } from '../utils/studentAppPaths.js';

const states = {
  login_required: { title: '내 수업과 숙제를\n한곳에서 확인해요', description: '휴대폰 인증으로\n내 학생앱을 열 수 있어요.' },
  auth_choice_required: { title: '내 수업과 숙제를\n한곳에서 확인해요', description: '휴대폰 인증으로\n내 학생앱을 열 수 있어요.' },
  not_linked: { title: '내 학생 정보를\n확인해 주세요', description: '홈페이지 계정에 수업이 연결되지 않았어요.\n학생 휴대폰 번호로 인증할 수 있어요.' },
  not_allowed: { title: '이용 승인이\n필요해요', description: '선생님께 학생앱 이용 상태를\n확인해 주세요.', automatic: '이용 상태를 자동으로 확인하고 있어요.' },
  profile_incomplete: { title: '휴대폰 인증으로\n학생앱을 이용해요', description: '홈페이지 회원 정보 입력 없이도\n학생 본인의 번호로 인증할 수 있어요.' },
  connection_error: { title: '연결을 확인하지\n못했어요', description: '잠시 후 다시 시도해 주세요.\n계속되면 로그인 상태를 확인해 주세요.' },
  handoff_connection_error: { title: '기존 로그인 연결을\n확인하지 못했어요', description: '다시 연결하면 인증번호 없이\n기존 로그인 상태를 확인할 수 있어요.' },
};

export default function PersonalEntryPage({ reason = 'login_required', authKind, onRetry }) {
  const [helpOpen, setHelpOpen] = useState(false);
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [reauthRequested, setReauthRequested] = useState(false);
  const key = reason === 'student_not_linked' ? 'not_linked' : reason === 'not_provided' ? 'not_allowed' : reason;
  const memberDenied = key === 'not_allowed' && authKind === 'member';
  const state = reauthRequested ? { title: '휴대폰 번호로\n다시 인증해요', description: '등록 정보가 바뀌었다면 다시 인증해 주세요.\n인증 후 현재 이용 상태를 확인해요.' }
    : memberDenied ? { title: '학생 휴대폰 번호로\n확인할 수 있어요', description: '홈페이지 계정의 이용 상태를 확인하지 못했어요.\n학생 본인의 번호로 인증해 주세요.' } : states[key] || states.not_allowed;
  const phoneEntry = ['login_required', 'auth_choice_required', 'not_linked', 'profile_incomplete'].includes(key) || memberDenied || reauthRequested;
  const error = key === 'connection_error' || key === 'handoff_connection_error';
  // Website account actions are explicit external navigation. An old installed
  // student app must not send those relative URLs to the teacher application.
  const websiteOrigin = isLegacyInstalledStudentApp() ? STUDENT_APP_ORIGIN : '';
  const memberLoginHref = `${websiteOrigin}/login/?next=%2Fpersonal%2F`;
  async function memberLogin(event) {
    event.preventDefault();
    if (loginBusy) return;
    setLoginBusy(true);
    setLoginError('');
    try {
      const context = await selectStudentAppAuth('member');
      if (!context?.allowed) window.location.assign(memberLoginHref);
    }
    catch { setLoginError('로그인 연결을 확인하지 못했어요. 다시 시도해 주세요.'); setLoginBusy(false); }
  }
  return <main className="min-h-dvh" style={{ background: BG_CARD, color: TEXT_PRIMARY }}>
    <header className="mx-auto grid h-14 max-w-[480px] grid-cols-[44px_1fr_44px] items-center px-5">
      <a href={`${websiteOrigin}/`} aria-label="뒤로가기" className="flex size-11 items-center justify-center rounded-xl" style={{ color: TEXT_SECONDARY }}><CaretLeftIcon size={20} weight="bold" /></a><span className="text-center text-base font-semibold">학생앱</span><span aria-hidden />
    </header>
    <div className="mx-auto max-w-[480px] px-5 pb-8 pt-12">
      <h1 className="m-0 whitespace-pre-line text-2xl font-semibold leading-9 break-keep">{state.title}</h1>
      <p className="mb-6 mt-3 whitespace-pre-line text-base leading-[26px] break-keep" style={{ color: TEXT_SECONDARY }}>{state.description}</p>
      {phoneEntry ? <StudentPhoneAuth />
        : error ? <Button size="lg" block onClick={onRetry}>{key === 'handoff_connection_error' ? '다시 연결' : '다시 시도'}</Button>
        : <Button variant="outline" size="lg" block asChild><a href={KAKAO_CHANNEL_CHAT_URL} target="_blank" rel="noopener noreferrer">선생님께 문의</a></Button>}
      {phoneEntry && <Button variant="ghost" block className="mt-4 text-sm" asChild><a href={memberLoginHref} aria-disabled={loginBusy || undefined} onClick={memberLogin}>{loginBusy ? '로그인 연결 중…' : '홈페이지 계정으로 로그인'}</a></Button>}
      {!phoneEntry && key === 'handoff_connection_error' && <Button variant="ghost" block className="mt-2 text-sm" onClick={() => setReauthRequested(true)}>휴대폰 번호로 인증</Button>}
      {!phoneEntry && !error && authKind === 'student-otp' && <Button variant="ghost" block className="mt-2 text-sm" onClick={() => setReauthRequested(true)}>휴대폰 다시 인증</Button>}
      {loginError && <p role="alert" className="mt-2 text-sm text-destructive">{loginError}</p>}
      {state.automatic && <p className="mb-0 mt-3 text-center text-sm leading-[22px]" style={{ color: TEXT_SECONDARY }}>{state.automatic}</p>}
      <Button variant="ghost" block className="mt-6 text-sm" onClick={() => setHelpOpen(true)}>이용 도움말</Button>
    </div>
    <Dialog open={helpOpen} onOpenChange={setHelpOpen}><DialogContent className="bottom-0 top-auto max-h-[80dvh] max-w-[480px] translate-y-0 rounded-b-none p-5 pb-[calc(20px+env(safe-area-inset-bottom))]">
      <DialogHeader><DialogTitle>이용 도움말</DialogTitle><DialogDescription className="sr-only">학생앱 이용 상태 확인과 문의</DialogDescription></DialogHeader>
      <div className="flex flex-col gap-1">
        {onRetry && !error && <Button variant="ghost" className="justify-start" onClick={() => { setHelpOpen(false); onRetry(); }}>다시 확인</Button>}
        {authKind === 'member' && <Button variant="ghost" className="justify-start" asChild><a href={`${websiteOrigin}/account/`}>홈페이지 마이페이지</a></Button>}
        <Button variant="ghost" className="justify-start" asChild><a href={KAKAO_CHANNEL_CHAT_URL} target="_blank" rel="noopener noreferrer">선생님께 문의</a></Button>
        <Button variant="ghost" className="justify-start" asChild><a href={`${websiteOrigin}/`}>홈페이지로</a></Button>
      </div>
    </DialogContent></Dialog>
  </main>;
}
