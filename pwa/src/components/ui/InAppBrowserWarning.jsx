import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '../shadcn/button.jsx';
import AppSheet from './AppSheet.jsx';
import { detectInAppBrowser, openInChromeAndroid } from '../../utils/inAppBrowser.js';

const DISMISS_KEY = 'inapp_warning_dismissed_at';
const DISMISS_TTL_MS = 24 * 60 * 60 * 1000;
function isRecentlyDismissed() {
  try { const at = Number(localStorage.getItem(DISMISS_KEY) || 0); return at > 0 && Date.now() - at < DISMISS_TTL_MS; }
  catch { return false; }
}
export default function InAppBrowserWarning() {
  const [info] = useState(detectInAppBrowser);
  const [dismissed, setDismissed] = useState(isRecentlyDismissed);
  const close = () => {
    try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch {}
    setDismissed(true);
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(window.location.href); toast.success('주소를 복사했어요. 브라우저 주소창에 붙여넣어 주세요.'); }
    catch { toast.error('주소 복사에 실패했어요. 주소창에서 직접 복사해 주세요.'); }
  };
  const android = info.os === 'android';
  const title = android ? 'Chrome으로 열어주세요' : info.os === 'ios' ? 'Safari에서 열어주세요' : '외부 브라우저로 열어주세요';
  return <AppSheet open={info.isInApp && !dismissed} onOpenChange={open => { if (!open) close(); }} title={title}
    footer={<div className="grid grid-cols-2 gap-2">
      <Button className="h-12" onClick={android ? () => openInChromeAndroid(window.location.href) : copy}>{android ? 'Chrome으로 열기' : '주소 복사'}</Button>
      <Button variant="ghost" className="h-12" onClick={close}>그냥 사용할게요</Button>
    </div>}>
    <p className="text-base leading-[26px]">{android ? 'Chrome에서 열면 더 안정적으로 사용할 수 있어요.' : <>현재 {info.appLabel} 안에서 열려 있어요.<br />홈 화면 추가나 마이크 사용이 제한될 수 있어요.</>}</p>
  </AppSheet>;
}
