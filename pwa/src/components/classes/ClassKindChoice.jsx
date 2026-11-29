import { BookOpenIcon, ChalkboardSimpleIcon, CaretRightIcon, XIcon } from '@phosphor-icons/react';
import { Content as DialogSurface } from '@radix-ui/react-dialog';
import { Button } from '../shadcn/button';
import { Dialog, DialogPortal, DialogOverlay, DialogTitle, DialogClose } from '../shadcn/dialog.jsx';
import '../payments/payment-kind-choice.css';

const CLASS_KINDS = [
  { value: 'regular', label: '일반 수업', description: '1:1·2:1·그룹 수업 등을 등록해요.', Icon: BookOpenIcon },
  { value: 'special', label: '특강', description: '특강 일정과 참가자를 등록해요.', Icon: ChalkboardSimpleIcon },
];

export default function ClassKindSheet({ open, onOpenChange, onSelect, returnFocusRef }) {
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogPortal>
      <DialogOverlay className="payment-kind-backdrop" />
      {/* 결제 선택과 같은 하단 surface: 중앙 DialogContent의 X축 모션을 상속하지 않는다. */}
      <DialogSurface aria-describedby={undefined} onCloseAutoFocus={event => {
        if (returnFocusRef?.current) {
          event.preventDefault();
          returnFocusRef.current.focus();
        }
      }} className="payment-kind-sheet fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[90dvh] w-full max-w-lg flex-col rounded-t-2xl bg-card shadow-[shadow:var(--shadow-modal)]">
        <div className="relative shrink-0 px-5 pb-4 pt-[52px]">
          <DialogClose aria-label="닫기" className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-xl text-muted-foreground">
            <XIcon size={20} weight="bold" aria-hidden />
          </DialogClose>
          <DialogTitle className="text-xl font-semibold leading-[26px]">수업 종류를<br />선택해 주세요.</DialogTitle>
        </div>
        <div className="min-h-0 overflow-y-auto px-5" style={{ paddingBottom: 'calc(48px + env(safe-area-inset-bottom))' }}>
          <div className="space-y-3">
            {CLASS_KINDS.map(({ value, label, description, Icon }) => <Button key={value} type="button" variant="ghost"
              aria-label={label} aria-describedby={`class-kind-${value}-description`}
              className="h-auto min-h-[88px] w-full justify-start gap-3 whitespace-normal rounded-xl bg-muted px-3 py-2.5 text-left hover:bg-secondary"
              onClick={() => onSelect(value)}>
              <span className="flex size-16 shrink-0 items-center justify-center text-muted-foreground"><Icon size={44} weight="bold" aria-hidden="true" /></span>
              <span className="min-w-0 flex-1 space-y-1">
                <span className="block text-base font-semibold leading-[26px]">{label}</span>
                <span id={`class-kind-${value}-description`} className="block text-sm font-normal leading-[22px] text-muted-foreground">{description}</span>
              </span>
              <CaretRightIcon size={20} weight="bold" className="text-muted-foreground" aria-hidden />
            </Button>)}
          </div>
        </div>
      </DialogSurface>
    </DialogPortal>
  </Dialog>;
}
