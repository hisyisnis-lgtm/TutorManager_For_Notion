import { CircleNotchIcon } from '@phosphor-icons/react';
import { GRAY_200, TEXT_PRIMARY, TEXT_SECONDARY } from '../../constants/theme.js';

export default function LoadingSpinner({ message = '불러오는 중이에요' }) {
  return (
    <div className="flex flex-col items-center justify-center px-5 py-20 text-center" style={{ minHeight: 'min(566px, calc(100dvh - 156px))' }}>
      <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-full" style={{ background: GRAY_200, color: TEXT_SECONDARY }}>
        <CircleNotchIcon size={22} weight="bold" className="animate-spin motion-reduce:animate-none" aria-hidden />
      </div>
      <p role="status" className="text-base font-semibold leading-[26px]" style={{ color: TEXT_PRIMARY }}>{message}</p>
      <p className="mt-1 text-sm leading-[22px]" style={{ color: TEXT_SECONDARY }}>잠시만 기다려 주세요.</p>
    </div>
  );
}
