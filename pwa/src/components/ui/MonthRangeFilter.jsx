import { useState } from 'react';
import { CaretDownIcon } from '@phosphor-icons/react';
import { Button } from '../shadcn/button.jsx';
import { Input } from '../shadcn/input.jsx';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '../shadcn/dialog.jsx';
import { BG_CARD, TEXT_PRIMARY, TEXT_SECONDARY } from '../../constants/theme.js';

export function yearsOf(isoDates) {
  return [...new Set(isoDates.map(d => d?.slice(0, 4)).filter(Boolean))].sort();
}

export function resolveMonthRange(range, years) {
  const sy = years.includes(range.sy) ? range.sy : (years[0] ?? '');
  const ey = years.includes(range.ey) ? range.ey : (years[years.length - 1] ?? '');
  const sm = range.sm || '01';
  const em = range.em || '12';
  const [from, to] = [`${sy}-${sm}`, `${ey}-${em}`].sort();
  return { sy, sm, ey, em, from, to };
}

export function filterByMonthRange(items, getDate, range, years) {
  if (!years.length) return items;
  const { from, to } = resolveMonthRange(range, years);
  return items.filter(it => {
    const k = getDate(it)?.slice(0, 7);
    return k && k >= from && k <= to;
  });
}

/** One range trigger; edit both endpoints before applying the existing range contract. */
export default function MonthRangeFilter({ years, value = {}, onChange }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({ start: '', end: '' });
  if (!years.length) return null;
  const { from, to } = resolveMonthRange(value, years);
  const hasSelection = Object.values(value).some(Boolean);
  const label = !hasSelection ? '전체 기간' : from === to ? from.replace('-', '.') : `${from.replace('-', '.')} – ${to.replace('-', '.')}`;
  const changeOpen = next => {
    if (next) setDraft({ start: from, end: to });
    setOpen(next);
  };
  const apply = () => {
    const [start, end] = [draft.start, draft.end].sort();
    const [sy, sm] = start.split('-');
    const [ey, em] = end.split('-');
    onChange({ ...value, sy, sm, ey, em });
    setOpen(false);
  };
  return <Dialog open={open} onOpenChange={changeOpen}>
    <button type="button" onClick={() => changeOpen(true)} aria-label={`기간 선택, ${label}`}
      aria-haspopup="dialog" aria-expanded={open} className="flex h-12 min-w-0 flex-1 items-center justify-between gap-3 rounded-xl px-4 text-sm font-semibold tabular-nums"
      style={{ background: BG_CARD, color: TEXT_PRIMARY }}>
      <span className="truncate">{label}</span><CaretDownIcon size={16} weight="bold" aria-hidden="true" />
    </button>
    <DialogContent className="max-w-sm bg-card">
      <DialogHeader><DialogTitle>기간 선택</DialogTitle>
        <DialogDescription>조회할 시작 월과 종료 월을 선택하세요.</DialogDescription></DialogHeader>
      <div className="grid gap-5 py-2">
        {[['start', '시작 월'], ['end', '종료 월']].map(([key, title]) => <label key={key} className="grid gap-2 text-sm font-semibold" style={{ color: TEXT_SECONDARY }}>
          {title}<Input type="month" aria-label={title} className="h-12 min-w-0 bg-card text-base font-normal"
            min={`${years[0]}-01`} max={`${years[years.length - 1]}-12`} value={draft[key]}
            onChange={event => setDraft(previous => ({ ...previous, [key]: event.target.value }))} />
        </label>)}
      </div>
      <DialogFooter className="flex-row gap-2">
        <Button variant="secondary" className="flex-1" onClick={() => { onChange({}); setOpen(false); }}>전체 기간</Button>
        <Button className="flex-1" onClick={apply} disabled={!/^\d{4}-\d{2}$/.test(draft.start) || !/^\d{4}-\d{2}$/.test(draft.end)}>적용</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
