import { useState } from 'react';
import { toast } from 'sonner';
import PageHeader from '../components/layout/PageHeader.jsx';
import { fetchBlockedDates, createBlockedDate, deleteBlockedDate } from '../api/bookingApi.js';
import { useCachedResource } from '../hooks/useCachedResource.js';
import { Button } from '../components/shadcn/button';
import { Input } from '../components/shadcn/input';
import LoadingSpinner from '../components/ui/LoadingSpinner.jsx';
import EmptyState from '../components/ui/EmptyState.jsx';
import ErrorMessage from '../components/ui/ErrorMessage.jsx';
import ConfirmDialog from '../components/ui/ConfirmDialog.jsx';
import { ProhibitIcon } from '@phosphor-icons/react';
import InlineTabs from '../components/ui/InlineTabs.jsx';

const WEEK_DAYS = ['월', '화', '수', '목', '금', '토', '일'];

// 30분 단위 시간 슬롯 (08:00 ~ 22:00)
const TIME_SLOTS = [];
for (let m = 8 * 60; m <= 22 * 60; m += 30) {
  const h = String(Math.floor(m / 60)).padStart(2, '0');
  const min = String(m % 60).padStart(2, '0');
  TIME_SLOTS.push(`${h}:${min}`);
}

function formatBlockedLabel(item) {
  const timeStr = item.blockedTimes?.length > 0 ? ` (${item.blockedTimes.join(', ')})` : '';
  if (item.type === '반복') {
    const days = item.days.join('·');
    if (item.start && item.end) return `매주 ${days}${timeStr} (${item.start} ~ ${item.end})`;
    if (item.start) return `매주 ${days}${timeStr} (${item.start}~)`;
    if (item.end) return `매주 ${days}${timeStr} (~${item.end})`;
    return `매주 ${days}${timeStr}`;
  }
  if (item.end && item.end !== item.start) return `${item.start} ~ ${item.end}${timeStr}`;
  return `${item.start || ''}${timeStr}`;
}

export default function BookingsManagePage() {
  // 예약 불가 목록 캐시(기억+갱신). 쓰기(추가/삭제) 후 refresh()로 즉시 최신화.
  const blockedRes = useCachedResource('bookings:blocked', fetchBlockedDates);
  const blocked = blockedRes.data ?? [];
  const loading = blockedRes.loading;
  const error = blockedRes.error;

  const [showForm, setShowForm] = useState(false);
  const [deletingId, setDeletingId] = useState(null);

  const [form, setForm] = useState({
    type: '일회성',
    days: [],
    start: '',
    end: '',
    memo: '',
    blockedTimes: [],
  });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState(null);
  const [confirmItem, setConfirmItem] = useState(null);

  const toggleDay = (day) => {
    setForm(f => ({
      ...f,
      days: f.days.includes(day) ? f.days.filter(d => d !== day) : [...f.days, day],
    }));
  };

  const resetForm = () => setForm({ type: '일회성', days: [], start: '', end: '', memo: '', blockedTimes: [] });

  const toggleTime = (t) => {
    setForm(f => ({
      ...f,
      blockedTimes: f.blockedTimes.includes(t)
        ? f.blockedTimes.filter(x => x !== t)
        : [...f.blockedTimes, t].sort(),
    }));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      await createBlockedDate({
        type: form.type,
        days: form.type === '반복' ? form.days : [],
        start: form.start || undefined,
        end: form.end || undefined,
        memo: form.memo || undefined,
        blockedTimes: form.blockedTimes.length > 0 ? form.blockedTimes : undefined,
      });
      resetForm();
      setShowForm(false);
      blockedRes.refresh();
    } catch (e) {
      setFormError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    const item = confirmItem;
    setConfirmItem(null);
    setDeletingId(item.id);
    try {
      await deleteBlockedDate(item.id);
      await blockedRes.refresh();
    } catch (e) {
      toast.error(`삭제 실패: ${e.message}`);
    } finally {
      setDeletingId(null);
    }
  };

  const isFormValid = form.type === '반복'
    ? form.days.length > 0
    : !!form.start;

  return <div>
    <PageHeader title="휴무·불가 시간" action={showForm ? <Button variant="ghost" onClick={() => { setShowForm(false); setFormError(null); resetForm(); }}>닫기</Button> : undefined} />
    {!showForm && <div className="flex items-center justify-between px-5 pt-4 pb-3">
      <span className="text-sm text-muted-foreground">{blocked.length}개 등록됨</span>
      <Button variant="ghost" className="text-sm" onClick={() => { setShowForm(v => !v); setFormError(null); if (showForm) resetForm(); }}>{showForm ? '닫기' : '+ 추가'}</Button>
    </div>}
    {showForm && <form onSubmit={handleSave}>
      <InlineTabs className="mb-5" tabs={['일회성', '반복'].map(value => ({ value, label: value }))} value={form.type}
        onChange={type => setForm(f => ({ ...f, type, days: [], start: '', end: '' }))} ariaLabel="휴무 유형" />
      <div className="space-y-5 px-5 pb-6">
        {form.type === '반복' && <fieldset className="space-y-2">
          <legend className="mb-2 text-base font-semibold leading-[26px]">반복 요일</legend>
          <div className="flex flex-wrap gap-1">{WEEK_DAYS.map(day => <button type="button" key={day} onClick={() => toggleDay(day)}
            aria-pressed={form.days.includes(day)} className={`h-11 w-11 rounded-xl border text-sm transition-[background-color,border-color] ${form.days.includes(day) ? 'border-foreground bg-muted font-semibold text-foreground' : 'border-input bg-card text-muted-foreground'}`}>{day}</button>)}</div>
        </fieldset>}
        <label className="block space-y-2 text-base font-semibold leading-[26px]">{form.type === '반복' ? '시작일 (선택)' : '날짜 *'}
          <Input type="date" required={form.type === '일회성'} value={form.start} aria-label={form.type === '반복' ? '시작일' : '날짜'}
            onChange={event => setForm(f => ({ ...f, start: event.target.value }))} className="h-12 text-base font-normal" />
        </label>
        <label className="block space-y-2 text-base font-semibold leading-[26px]">{form.type === '반복' ? '종료일 (선택)' : '종료일 · 범위 시'}
          <Input type="date" value={form.end} min={form.start} aria-label="종료일" onChange={event => setForm(f => ({ ...f, end: event.target.value }))} className="h-12 text-base font-normal" />
        </label>
        <fieldset className="space-y-2" aria-label="차단 시간">
          <div className="flex items-start justify-between gap-3"><div>
            <p className="text-base font-semibold leading-[26px]">차단 시간</p>
            <p className="mt-1 text-sm font-normal leading-[22px] text-muted-foreground">선택 안 하면 하루 전체 차단</p>
          </div>{form.blockedTimes.length > 0 && <Button variant="ghost" className="shrink-0" onClick={() => setForm(f => ({ ...f, blockedTimes: [] }))}>전체 해제</Button>}</div>
          <div className="grid grid-cols-4 gap-2 min-[390px]:grid-cols-5">{TIME_SLOTS.map(time => <button type="button" key={time} onClick={() => toggleTime(time)}
            aria-pressed={form.blockedTimes.includes(time)} className={`min-h-11 rounded-xl border px-2 text-sm tabular-nums transition-[background-color,border-color] ${form.blockedTimes.includes(time) ? 'border-foreground bg-muted font-semibold text-foreground' : 'border-input bg-card text-muted-foreground'}`}>{time}</button>)}</div>
        </fieldset>
        <label className="block space-y-2 text-base font-semibold leading-[26px]">메모 (선택)
          <Input value={form.memo} onChange={event => setForm(f => ({ ...f, memo: event.target.value }))} placeholder="예: 추석 연휴" className="h-12 text-base font-normal" />
        </label>
        {formError && <p role="alert" className="text-sm leading-[22px] text-destructive">{formError}</p>}
        <Button block type="submit" size="lg" loading={saving} disabled={saving || !isFormValid} className="text-base">{saving ? '저장 중...' : '저장'}</Button>
      </div>
    </form>}
    {!showForm && loading && <LoadingSpinner />}
    {!showForm && error && <ErrorMessage message={error} onRetry={blockedRes.refresh} />}
    {!showForm && !loading && !error && blocked.length === 0 && <EmptyState icon={<ProhibitIcon />} title="등록된 휴무·불가 시간이 없습니다" />}
    {!showForm && <div className="space-y-3 px-5 pb-6">{blocked.map(item => <article key={item.id} className="rounded-xl bg-card p-4">
      <div className="mb-2 flex flex-wrap gap-2">
        <span className="rounded-md bg-muted px-2 py-1 text-xs font-semibold text-muted-foreground">{item.type}</span>
        {item.blockedTimes?.length > 0 && <span className="rounded-md bg-muted px-2 py-1 text-xs font-semibold text-muted-foreground">시간 차단</span>}
      </div>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="break-words text-base font-semibold leading-[26px]">{formatBlockedLabel(item)}</p>
          {item.memo && item.memo !== formatBlockedLabel(item) && <p className="mt-1 break-words text-sm leading-[22px] text-muted-foreground">{item.memo}</p>}
        </div>
        <Button variant="ghost" onClick={() => setConfirmItem(item)} disabled={deletingId === item.id} className="shrink-0">{deletingId === item.id ? '삭제 중...' : '삭제'}</Button>
      </div>
    </article>)}</div>}
    {confirmItem && <ConfirmDialog title="이 휴무·불가 시간을 삭제하시겠습니까?" message={`"${confirmItem.memo || formatBlockedLabel(confirmItem)}" 항목이 삭제됩니다.`}
      onConfirm={handleDelete} onCancel={() => setConfirmItem(null)} loading={deletingId === confirmItem.id} />}
  </div>;
}
