import { CreditCardIcon, ReceiptIcon, CaretRightIcon, XIcon } from '@phosphor-icons/react';
import { Content as DialogSurface } from '@radix-ui/react-dialog';
import { Button } from '../shadcn/button';
import { Dialog, DialogPortal, DialogOverlay, DialogTitle, DialogClose } from '../shadcn/dialog.jsx';
import './payment-kind-choice.css';

const PAYMENT_KINDS = [
  { value: 'regular', label: '수업료 결제', description: '정규·원데이·체험 수업은 시간을 충전해요. 그룹 수업은 금액만 기록해요.', Icon: CreditCardIcon },
  { value: 'special', label: '일회성 결제', description: '특강·교재·행사 등은 금액만 기록해요. 수업 시간은 충전되지 않아요.', Icon: ReceiptIcon },
];

export function PaymentKindOptions({ onSelect }) {
  return <div className="space-y-3">
    {PAYMENT_KINDS.map(({ value, label, description, Icon }) => <Button key={value} type="button" variant="ghost"
      aria-label={label} aria-describedby={`payment-kind-${value}-description`}
      className="h-auto min-h-[88px] w-full justify-start gap-3 whitespace-normal rounded-xl bg-muted px-3 py-2.5 text-left hover:bg-secondary"
      onClick={() => onSelect(value)}>
      <span className="flex size-16 shrink-0 items-center justify-center text-muted-foreground"><Icon size={44} weight="bold" aria-hidden="true" /></span>
      <span className="min-w-0 flex-1 space-y-1">
        <span className="block text-base font-semibold leading-[26px]">{label}</span>
        <span id={`payment-kind-${value}-description`} className="block break-keep text-sm font-normal leading-[22px] text-muted-foreground">{description}</span>
      </span>
      <CaretRightIcon size={20} weight="bold" className="text-muted-foreground" aria-hidden />
    </Button>)}
  </div>;
}

export default function PaymentKindSheet({ open, onOpenChange, onSelect, returnFocusRef }) {
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogPortal>
      <DialogOverlay className="payment-kind-backdrop" />
      {/* 중앙 모달의 X축 transform·slide/zoom을 상속하지 않는 하단 surface. */}
      <DialogSurface aria-describedby={undefined} onCloseAutoFocus={event => {
        if (returnFocusRef?.current) {
          event.preventDefault();
          returnFocusRef.current.focus();
        }
      }}
        className="payment-kind-sheet fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[90dvh] w-full max-w-lg flex-col rounded-t-2xl bg-card shadow-[shadow:var(--shadow-modal)]">
        <div className="relative shrink-0 px-5 pb-4 pt-[52px]">
          <DialogClose aria-label="닫기" className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-xl text-muted-foreground">
            <XIcon size={20} weight="bold" aria-hidden />
          </DialogClose>
          <DialogTitle className="text-xl font-semibold leading-[26px]">결제 종류를<br />선택해 주세요.</DialogTitle>
        </div>
        <div className="min-h-0 overflow-y-auto px-5" style={{ paddingBottom: 'calc(48px + env(safe-area-inset-bottom))' }}>
          <PaymentKindOptions onSelect={onSelect} />
        </div>
      </DialogSurface>
    </DialogPortal>
  </Dialog>;
}
