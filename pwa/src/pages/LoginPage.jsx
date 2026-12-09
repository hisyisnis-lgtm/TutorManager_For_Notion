import StaffLoginForm from '../components/ui/StaffLoginForm.jsx';
import { BG_APP, TEXT_PRIMARY, TEXT_SECONDARY } from '../constants/theme.js';

export default function LoginPage({ onSuccess }) {
  return <main className="mx-auto min-h-[100dvh] max-w-lg" style={{ background: BG_APP, color: TEXT_PRIMARY }}>
    <header className="flex h-14 items-center justify-center px-5 text-base font-semibold leading-[26px]">강사 로그인</header>
    <div className="px-5 pb-8 pt-5">
      <div className="mb-4 space-y-1">
        <p className="text-sm leading-[22px]" style={{ color: TEXT_SECONDARY }}>하늘하늘중국어</p>
        <h1 className="text-2xl font-semibold leading-9">欢迎回来</h1>
        <p className="text-base leading-[26px]" style={{ color: TEXT_SECONDARY }}>비밀번호와 등록된 휴대폰으로 본인을 확인해 주세요.</p>
      </div>
      <StaffLoginForm onSuccess={onSuccess} autoFocus />
    </div>
  </main>;
}
