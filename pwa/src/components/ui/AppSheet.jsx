import { XIcon } from '@phosphor-icons/react';
import { Dialog, DialogContent, DialogTitle, DialogClose } from '../shadcn/dialog.jsx';

export default function AppSheet({ open, onOpenChange, title, children, footer }) {
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent showClose={false} aria-describedby={undefined}
      className="bottom-0 left-1/2 top-auto flex max-h-[90dvh] w-full max-w-lg -translate-x-1/2 translate-y-0 flex-col gap-0 rounded-b-none rounded-t-xl bg-card p-0 data-[state=open]:slide-in-from-bottom-4 data-[state=closed]:slide-out-to-bottom-4 data-[state=open]:slide-in-from-left-0 data-[state=closed]:slide-out-to-left-0 data-[state=open]:zoom-in-100 data-[state=closed]:zoom-out-100">
      <div className="flex shrink-0 items-center justify-between gap-2 px-5 pb-2 pt-5">
        <DialogTitle className="text-xl font-semibold leading-8">{title}</DialogTitle>
        <DialogClose aria-label="닫기" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-muted-foreground"><XIcon size={24} weight="bold" aria-hidden /></DialogClose>
      </div>
      <div className="min-h-0 overflow-y-auto px-5 pb-5 pt-2">{children}</div>
      {footer && <div className="shrink-0 px-5 pt-3" style={{ paddingBottom: 'calc(20px + env(safe-area-inset-bottom))' }}>{footer}</div>}
    </DialogContent>
  </Dialog>;
}
