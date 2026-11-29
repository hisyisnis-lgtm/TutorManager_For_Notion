import { WarningCircleIcon } from '@phosphor-icons/react';
import { Button } from '../shadcn/button.jsx';

export default function ErrorMessage({ message, onRetry, onBack, variant = 'inline', title }) {
  const back = onBack || (() => {
    if (window.history.length > 1) window.history.back();
    else window.location.assign(window.location.pathname.startsWith('/personal') ? '/personal/' : '/#/home');
  });
  if (variant === 'page') return <div role="alert" className="flex min-h-[calc(100dvh-160px)] flex-col items-center justify-center px-5 py-12 text-center">
    <span className="mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-muted"><img src={`${import.meta.env.BASE_URL}icons/app/error.svg`} width={22} height={22} alt="" aria-hidden /></span>
    <h2 className="text-base font-semibold leading-[26px]">{title || '정보를 불러오지 못했어요'}</h2>
    <p className="mt-1 text-sm leading-[22px] text-muted-foreground">{message || '연결 상태를 확인하고 다시 시도해 주세요.'}</p>
    <Button onClick={onRetry || (() => window.location.reload())} className="mt-4 min-w-40">다시 시도</Button>
    <Button variant="ghost" onClick={back} className="mt-2 min-w-40">뒤로 가기</Button>
  </div>;
  return <div role="alert" className="mx-5 mt-4 flex items-start gap-3 rounded-xl bg-muted px-4 py-3">
    <WarningCircleIcon size={20} weight="bold" className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden />
    <div className="min-w-0 flex-1"><p className="text-sm leading-[22px]">{message || '정보를 불러오지 못했어요.'}</p>
      {onRetry && <Button variant="ghost" onClick={onRetry} className="-ml-3 mt-1">다시 시도</Button>}</div>
  </div>;
}
