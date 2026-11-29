import { Button } from '../shadcn/button.jsx';
import AppSheet from './AppSheet.jsx';

/** Installation is opened from settings. Home banners are intentionally omitted. */
export default function InstallBanner({ isIOS, dismiss, showIOSGuide, setShowIOSGuide }) {
  const steps = isIOS
    ? [['공유 버튼 누르기', 'Safari의 공유 메뉴를 열어요.'], ['홈 화면에 추가', '메뉴에서 홈 화면에 추가를 선택해요.']]
    : [['브라우저 메뉴 열기', '주소창 옆의 메뉴를 열어요.'], ['홈 화면에 추가', '홈 화면에 추가 또는 앱 설치를 선택해요.']];
  return <AppSheet open={!!showIOSGuide} onOpenChange={setShowIOSGuide} title="홈 화면에 추가"
    footer={<Button variant="ghost" className="h-12 w-full text-base" onClick={() => { setShowIOSGuide(false); dismiss?.(); }}>확인</Button>}>
    <p className="mb-6 text-base leading-[26px]">{isIOS ? 'Safari 아래쪽 공유 버튼을 누른 뒤 ‘홈 화면에 추가’를 선택해 주세요.' : '브라우저 메뉴에서 ‘홈 화면에 추가’ 또는 ‘앱 설치’를 선택해 주세요.'}</p>
    <ol className="divide-y divide-border">
      {steps.map(([title, description], index) => <li key={title} className="py-3">
        <p className="text-base font-semibold leading-[26px]">{index + 1}. {title}</p>
        <p className="mt-1 text-sm leading-[22px] text-muted-foreground">{description}</p>
      </li>)}
    </ol>
  </AppSheet>;
}
