import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { CaretDownIcon, CheckIcon, XIcon } from '@phosphor-icons/react';
import { Button } from '../shadcn/button';
import { Input } from '../shadcn/input';
import SelectField from '../ui/SelectField.jsx';
import ClassDatePickerField from '../classes/ClassDatePickerField.jsx';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '../shadcn/dialog';
import { listSpecialClasses, normalizeSpecialClassName, updateSpecialClass } from '../../api/specialClasses.js';
import { paymentItemErrorMessage } from '../../utils/paymentKind.js';
import { ONE_OFF_CLASS_KINDS, isOneDayClassName, ONE_DAY_PAYMENT_GUIDE } from '../../utils/classTypeKind.js';
import { isSpecialClassDate, specialClassTitle, specialClassTopic } from '../../utils/specialClassIdentity.js';

const LEGACY = '__legacy_special_class__';
const include = (items, item) => items.some(existing => existing.id === item.id)
  ? items.map(existing => existing.id === item.id ? item : existing) : [...items, item];
const cleanName = name => name.trim().replace(/\s+/g, ' ');
const normalizeName = normalizeSpecialClassName;

export default function SpecialClassPicker({ value, onChange, legacyName = '', draftName = '', resolvedItem = null, needsRefresh = false, onPendingChange, onSwitchToTuition, saveContext = '결제', catalogKind, catalogDate }) {
  const isPayment = saveContext === '결제';
  const datedSpecial = catalogDate !== undefined && (!catalogKind || catalogKind === '특강');
  const pickerName = isPayment ? '결제 항목' : '특강';
  const inputLabel = datedSpecial ? '특강 이름 선택 또는 입력' : isPayment ? '결제 항목 선택 또는 입력' : '특강 검색 또는 입력';
  const nameLabel = `${pickerName}명`;
  const editLabel = isPayment ? '결제 항목 수정' : '특강 정보 수정';
  const refreshLabel = isPayment ? '결제 항목 다시 불러오기' : '특강 정보 다시 불러오기';
  const displayError = useCallback(message => isPayment ? paymentItemErrorMessage(message) : message, [isPayment]);
  const inputId = useId();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState('');
  const [refreshMessage, setRefreshMessage] = useState('');
  const [inputMessage, setInputMessage] = useState('');
  const [editor, setEditor] = useState(null);
  const [form, setForm] = useState({ name: '', date: '', amount: '', itemKind: '특강' });
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const owner = JSON.stringify([value || '', legacyName, value ? '' : draftName, catalogKind, catalogDate]);
  const [draft, setDraft] = useState({ owner, text: null });
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [placement, setPlacement] = useState({ above: false, maxHeight: 288 });
  const container = useRef(null), input = useRef(null), nameInput = useRef(null);
  const composing = useRef(false), quietFocus = useRef(false);
  const active = useRef(false), readRequest = useRef(0), saveRequest = useRef(0), saveBusy = useRef(false);
  const callback = useRef(onChange), selectedValue = useRef(value);
  const pendingCallback = useRef(onPendingChange), pendingValue = useRef(null);
  callback.current = onChange;
  selectedValue.current = value;
  pendingCallback.current = onPendingChange;

  const catalog = resolvedItem?.id && resolvedItem.id === value && !items.some(item => item.id === value) ? include(items, resolvedItem) : items;
  const selected = catalog.find(item => item.id === value);
  const storedName = value ? legacyName || selected?.name || `기존 ${pickerName}` : draftName || legacyName;
  const selectedName = datedSpecial ? specialClassTopic(storedName, selected?.date || catalogDate) : storedName;
  const pending = draft.owner === owner && draft.text !== null;
  const query = pending ? draft.text : selectedName;
  const notifyPending = useCallback(next => {
    if (pendingValue.current === next) return;
    pendingValue.current = next;
    pendingCallback.current?.(next);
  }, []);
  useEffect(() => { notifyPending(pending); }, [pending, notifyPending]);
  useEffect(() => { setOpen(false); setActiveIndex(-1); setInputMessage(''); }, [owner]);
  useEffect(() => {
    if (resolvedItem?.id && resolvedItem.id === value) setItems(current => include(current, resolvedItem));
  }, [resolvedItem, value]);

  const restore = () => {
    setDraft({ owner, text: null });
    setOpen(false);
    setActiveIndex(-1);
    setInputMessage('');
    notifyPending(false);
  };
  const focusInput = () => {
    quietFocus.current = true;
    input.current?.focus({ preventScroll: true });
    quietFocus.current = false;
  };

  const load = useCallback(async keptItem => {
    const request = ++readRequest.current;
    setLoading(true);
    setReadError('');
    try {
      const result = await listSpecialClasses({ includePaymentItems: isPayment });
      if (!active.current || request !== readRequest.current) return;
      if (!Array.isArray(result)) throw new Error(`${pickerName} 목록을 확인하지 못했어요.`);
      setItems(keptItem ? include(result, keptItem) : result);
      return result;
    } catch (error) {
      if (active.current && request === readRequest.current) setReadError(keptItem
        ? `${pickerName}은 저장했지만 목록을 다시 불러오지 못했어요.` : displayError(error.message) || `${pickerName} 목록을 불러오지 못했어요.`);
    } finally {
      if (active.current && request === readRequest.current) setLoading(false);
    }
  }, [pickerName, displayError, isPayment]);

  useEffect(() => {
    const mounted = active, reads = readRequest, saves = saveRequest;
    mounted.current = true;
    load();
    return () => { mounted.current = false; reads.current++; saves.current++; };
  }, [load]);

  useEffect(() => { setRefreshMessage(''); }, [value, needsRefresh]);

  const refreshSelected = async () => {
    const id = selectedValue.current;
    setRefreshMessage('');
    const result = await load();
    if (!result || !active.current || selectedValue.current !== id) return;
    const item = result.find(candidate => candidate.id === id && candidate.active);
    if (item) { restore(); callback.current?.(item, { reason: 'refreshed' }); }
    else setRefreshMessage(`현재 ${pickerName}을 사용할 수 없어요. 다른 ${pickerName}을 선택해 주세요.`);
  };

  const normalizedQuery = pending ? normalizeName(query) : '';
  const matchesContext = item => (catalogKind === undefined || (item.itemKind || '특강') === catalogKind)
    && (catalogDate === undefined || item.date === catalogDate);
  const topicOf = item => item.topic || specialClassTopic(item.name, item.date);
  // 과거 영수증에 연결된 항목은 표시하되, 0시간 원데이를 새로 고르거나 이름으로 재사용하지 않는다.
  const selectable = catalog.filter(item => item.active && !isOneDayClassName(item.name));
  const scopedCatalog = selectable.filter(matchesContext);
  const options = selectable.filter(item => matchesContext(item) || item.id === value).map(item => ({ key: item.id,
    name: datedSpecial ? specialClassTitle(topicOf(item), item.date) || item.name : item.name, item,
    detail: [isPayment && !catalogKind ? item.itemKind || '특강' : '', !datedSpecial && item.date ? item.date.replaceAll('-', '.') : ''].filter(Boolean).join(' · ') }));
  if ((value || (legacyName && !draftName)) && !options.some(option => option.key === value)) {
    options.unshift({ key: LEGACY, name: selectedName, detail: '기존 선택' });
  }
  const visible = options.filter(option => !normalizedQuery || normalizeName(option.name).includes(normalizedQuery));
  const newName = cleanName(datedSpecial ? specialClassTopic(query, catalogDate) : query);
  const exact = scopedCatalog.filter(item => normalizeName(datedSpecial ? topicOf(item) : item.name) === normalizeName(newName));
  const newDraft = !!newName && !exact.length && !readError && (pending || (!value && !!draftName));
  const optionId = index => `${inputId}-option-${index}`;
  const oneDayDraft = pending && isOneDayClassName(newName);
  const expanded = open && !loading && !saving && !oneDayDraft;
  const oneDayGuide = isPayment ? ONE_DAY_PAYMENT_GUIDE : '원데이클래스는 일반 수업에서 등록해 주세요.';

  useLayoutEffect(() => {
    if (!open) return;
    const position = () => {
      const rect = input.current?.getBoundingClientRect();
      if (!rect) return;
      const viewport = window.visualViewport;
      const top = viewport?.offsetTop || 0, bottom = top + (viewport?.height || window.innerHeight);
      const below = bottom - rect.bottom - 8, above = rect.top - top - 8;
      const showAbove = below < 288 && above > below;
      setPlacement({ above: showAbove, maxHeight: Math.max(44, Math.min(288, showAbove ? above : below)) });
    };
    const outside = event => { if (!container.current?.contains(event.target)) setOpen(false); };
    position();
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    window.visualViewport?.addEventListener('resize', position);
    window.visualViewport?.addEventListener('scroll', position);
    document.addEventListener('pointerdown', outside);
    return () => {
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
      window.visualViewport?.removeEventListener('resize', position);
      window.visualViewport?.removeEventListener('scroll', position);
      document.removeEventListener('pointerdown', outside);
    };
  }, [open]);

  useEffect(() => {
    if (open && activeIndex >= 0) document.getElementById(`${inputId}-option-${activeIndex}`)?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex, inputId]);

  const openEditor = item => {
    setOpen(false);
    setActiveIndex(-1);
    setEditor({ id: item.id, active: item.active, date: item.date, itemKind: item.itemKind || '특강' });
    setForm({ name: item.itemKind === '특강' || !item.itemKind ? topicOf(item) : item.name,
      date: item.date, amount: String(item.amount), itemKind: item.itemKind || '특강' });
    setFormError('');
  };

  const choose = option => {
    if (!option) return;
    restore();
    if (option.item) callback.current?.(option.item, { reason: 'select' });
    focusInput();
  };

  const commitName = () => {
    if (!pending || composing.current || loading || readError || !newName || oneDayDraft) return false;
    if (datedSpecial && specialClassTitle(newName, catalogDate).length > 120) { setInputMessage('특강 이름은 107자 이내로 입력해 주세요.'); return false; }
    if (newName.length > 120) { setInputMessage(`${nameLabel}은 120자 이내로 입력해 주세요.`); return false; }
    if (exact.length > 1) { setInputMessage(`같은 이름의 ${pickerName}이 여러 개예요. 목록에서 선택해 주세요.`); return false; }
    restore();
    if (exact.length === 1) callback.current?.(exact[0], { reason: 'select' });
    else callback.current?.({ id: '', name: newName, date: catalogDate || '', amount: null, active: true,
      ...(catalogKind !== undefined || datedSpecial ? { topic: newName, itemKind: catalogKind || '특강' } : {}) }, { reason: 'draft' });
    return true;
  };

  const onKeyDown = event => {
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) {
      if (event.key === 'Enter') event.stopPropagation();
      return;
    }
    if (event.key === 'Tab' && !event.shiftKey && pending) {
      const field = input.current, form = field?.closest('form');
      if (form && commitName()) {
        event.preventDefault();
        requestAnimationFrame(() => {
          if (!active.current || !field.isConnected || document.activeElement !== field) return;
          const next = [...form.querySelectorAll('a[href],button,input,select,textarea,[tabindex]')].find(node =>
            !container.current?.contains(node) && (field.compareDocumentPosition(node) & window.Node.DOCUMENT_POSITION_FOLLOWING)
            && node.tabIndex >= 0 && !node.matches(':disabled,[type="hidden"]')
            && !node.closest('[hidden],[inert],[aria-hidden="true"]') && node.getClientRects().length > 0
            && window.getComputedStyle(node).visibility !== 'hidden');
          next?.focus();
        });
      }
      return;
    }
    if (oneDayDraft && event.key !== 'Escape') {
      if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); }
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      setActiveIndex(index => !visible.length ? -1 : !open || index < 0
        ? delta > 0 ? 0 : visible.length - 1 : (index + delta + visible.length) % visible.length);
    } else if (event.key === 'Enter') {
      event.preventDefault(); event.stopPropagation();
      if (open && activeIndex >= 0 && visible[activeIndex]) choose(visible[activeIndex]);
      else if (pending) commitName();
      else restore();
    } else if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); restore();
    }
  };

  const save = async event => {
    event.preventDefault();
    event.stopPropagation();
    if (saveBusy.current || !editor?.id) return;
    const name = cleanName(form.name), amount = Number(form.amount);
    if (!name || name.length > 120) { setFormError(`${nameLabel}을 1~120자로 입력하세요.`); return; }
    if (isOneDayClassName(name)) { setFormError(oneDayGuide); return; }
    const isSpecial = form.itemKind === '특강';
    const existingUndated = editor.itemKind === '특강' && !editor.date && !form.date;
    if (isSpecial && !existingUndated && !isSpecialClassDate(form.date)) { setFormError('특강 날짜를 선택하세요.'); return; }
    if (isSpecial && specialClassTitle(name, form.date).length > 120) { setFormError('특강 이름은 107자 이내로 입력해 주세요.'); return; }
    if (catalog.some(item => item.id !== editor.id && (item.itemKind || '특강') === form.itemKind
      && (!isSpecial || item.date === form.date) && normalizeName(isSpecial ? topicOf(item) : item.name) === normalizeName(name))) {
      setFormError(`같은 이름의 ${pickerName}이 있어요. 목록에서 선택해 주세요.`); return;
    }
    if (!form.amount.trim() || !Number.isSafeInteger(amount) || amount < 0 || amount > 1_000_000_000) {
      setFormError('기본 금액을 0 이상 1,000,000,000 이하의 정수로 입력하세요.'); return;
    }
    if (isPayment && !ONE_OFF_CLASS_KINDS.includes(form.itemKind)) { setFormError('항목 종류를 선택하세요.'); return; }
    const request = ++saveRequest.current;
    saveBusy.current = true;
    setSaving(true);
    setFormError('');
    try {
      const payload = { name, date: form.date, amount, ...(isPayment ? { itemKind: form.itemKind } : {}) };
      const result = await updateSpecialClass(editor.id, { ...payload, active: editor.active });
      if (!active.current || request !== saveRequest.current) return;
      setItems(current => include(current, result));
      setEditor(null);
      restore();
      if (selectedValue.current === editor.id) callback.current?.(result, { reason: 'updated' });
      load(result);
    } catch (error) {
      if (active.current && request === saveRequest.current) setFormError(displayError(error.message) || `${pickerName}을 저장하지 못했어요. 다시 시도해 주세요.`);
    } finally {
      saveBusy.current = false;
      if (active.current && request === saveRequest.current) setSaving(false);
    }
  };

  return <div ref={container} className="space-y-2" role="group" aria-label={`${pickerName} 선택`}
    onBlur={event => {
      const next = event.relatedTarget;
      if (event.target === input.current && next?.getAttribute?.('role') === 'option' && event.currentTarget.contains(next)) return;
      if (!event.currentTarget.contains(next) || event.target === input.current) {
        setOpen(false);
        if (event.target === input.current) commitName();
      }
    }}>
    {datedSpecial && <label htmlFor={inputId} className="block text-base font-semibold leading-[26px] text-muted-foreground">특강 이름</label>}
    <div className="relative">
      <Input ref={input} id={inputId} role="combobox" aria-label={inputLabel} aria-autocomplete="list" aria-haspopup="listbox"
        aria-invalid={oneDayDraft || undefined} aria-describedby={oneDayDraft ? `${inputId}-guide` : undefined}
        aria-expanded={expanded} aria-controls={`${inputId}-list`} aria-activedescendant={expanded && visible[activeIndex] ? optionId(activeIndex) : undefined}
        autoComplete="off" maxLength={120} value={query} disabled={loading || saving}
        placeholder={loading ? `${pickerName} 목록 확인 중…` : inputLabel} className="pr-11"
        onFocus={() => { if (!quietFocus.current) setOpen(true); }} onClick={() => setOpen(true)}
        onChange={event => {
          const text = event.target.value;
          const dirty = text !== selectedName || !text.trim();
          setDraft({ owner, text: dirty ? text : null });
          notifyPending(dirty);
          setInputMessage('');
          setOpen(true); setActiveIndex(-1);
        }} onKeyDown={onKeyDown} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} />
      <CaretDownIcon size={20} weight="bold" aria-hidden className="pointer-events-none absolute right-3.5 top-3.5 text-muted-foreground" />
      {expanded && <div id={`${inputId}-list`} role="listbox" aria-label={`${pickerName} 목록`}
        className={`absolute left-0 right-0 z-[45] overflow-y-auto overscroll-contain rounded-xl bg-card p-1 shadow-[shadow:var(--shadow-modal)] ${placement.above ? 'bottom-full mb-1' : 'top-full mt-1'}`}
        style={{ maxHeight: placement.maxHeight }}>
        {visible.map((option, index) => <button key={option.key} id={optionId(index)} type="button" role="option" tabIndex={-1}
          aria-selected={option.item ? option.item.id === value : option.key === LEGACY}
          className={`flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm leading-[22px] ${activeIndex === index ? 'bg-muted' : 'hover:bg-muted'}`}
          onMouseDown={event => event.preventDefault()} onMouseEnter={() => setActiveIndex(index)} onClick={() => choose(option)}>
          <span className="min-w-0 break-words"><span>{option.name}</span>
            {option.detail && <span className="block text-xs leading-[18px] text-muted-foreground">{option.detail}</span>}</span>
          {option.item?.id === value && <CheckIcon size={20} weight="bold" aria-hidden className="shrink-0 text-muted-foreground" />}
        </button>)}
        {newDraft ? <p className="px-3 py-3 text-sm leading-[22px] text-muted-foreground">새 {pickerName}은 {saveContext === '수업' ? '수업과' : '결제와'} 함께 저장돼요</p>
          : !visible.length && <p className="px-3 py-3 text-sm leading-[22px] text-muted-foreground">{readError ? '목록을 다시 불러와 주세요.' : '검색 결과가 없어요'}</p>}
      </div>}
    </div>
    {oneDayDraft && <div className="space-y-2">
      <p id={`${inputId}-guide`} role="status" className="break-keep text-sm leading-[22px] text-muted-foreground">{oneDayGuide}</p>
      {onSwitchToTuition && <Button type="button" variant="outline" className="w-full" onClick={onSwitchToTuition}>
        수업료 결제로 전환
      </Button>}
    </div>}
    {inputMessage && <p role="status" className="text-sm leading-[22px] text-muted-foreground">{inputMessage}</p>}
    {!oneDayDraft && !loading && !readError && !scopedCatalog.length && !(datedSpecial && draftName && !value && !pending) && <p className="text-sm leading-[22px] text-muted-foreground">{draftName && !value && !pending ? `${saveContext} 저장 시 새 ${pickerName}으로 등록돼요.` : isPayment ? '등록된 항목이 없어요' : '등록된 특강이 없어요'}</p>}
    {readError && <div className="flex flex-wrap items-center gap-x-2" role="alert">
      <p className="text-sm leading-[22px] text-muted-foreground">{readError}</p>
      {!needsRefresh && <Button variant="ghost" onClick={() => load()}>다시 시도</Button>}
    </div>}
    {needsRefresh && <div className="space-y-2">
      <Button variant="outline" disabled={loading || saving || pending} loading={loading} onClick={refreshSelected}>{refreshLabel}</Button>
      {refreshMessage && <p role="status" className="text-sm leading-[22px] text-muted-foreground">{refreshMessage}</p>}
    </div>}
    <div className="flex flex-wrap items-center gap-x-3">
      {isPayment && selected && <span className="rounded-md bg-muted px-2 py-1 text-xs leading-[18px] text-muted-foreground">{selected.itemKind || '특강'}</span>}
      {selected && !isOneDayClassName(selected.name) && <Button variant="ghost" className="px-0 text-muted-foreground" disabled={loading || saving || pending} onClick={() => openEditor(selected)}>{editLabel}</Button>}
    </div>

    <Dialog open={!!editor} onOpenChange={open => { if (!open && !saveBusy.current) setEditor(null); }}>
      <DialogContent showClose={false} className="max-h-[90dvh] max-w-[420px] overflow-y-auto bg-card p-5"
        onOpenAutoFocus={event => { event.preventDefault(); nameInput.current?.focus(); }}
        onCloseAutoFocus={event => { event.preventDefault(); focusInput(); }}>
        <DialogTitle className="pr-12 text-xl font-semibold leading-8">{editLabel}</DialogTitle>
        <DialogDescription className="sr-only">{pickerName} 이름과 일자, 기본 금액을 입력하세요.</DialogDescription>
        <DialogClose aria-label="닫기" disabled={saving} className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-xl text-muted-foreground">
          <XIcon size={24} weight="bold" aria-hidden />
        </DialogClose>
        <form onSubmit={save} className="space-y-5">
          {isPayment ? <label className="block space-y-2">
            <span className="block text-base font-semibold leading-[26px]">항목 종류</span>
            <SelectField value={form.itemKind} disabled={saving} placeholder="항목 종류 선택"
              options={ONE_OFF_CLASS_KINDS.map(kind => ({ value: kind, label: kind }))}
              onChange={itemKind => setForm(current => ({ ...current, itemKind }))} />
          </label> : <p className="text-sm leading-[22px] text-muted-foreground">항목 종류 · 특강</p>}
          <div className="space-y-2"><label htmlFor={`${inputId}-date`} className="block text-base font-semibold leading-[26px]">{form.itemKind === '특강' ? '특강 날짜' : '일자'}{form.itemKind !== '특강' || editor?.itemKind === '특강' && !editor.date ? <span className="font-normal text-muted-foreground"> (선택)</span> : null}</label>
            {form.itemKind === '특강'
              ? <ClassDatePickerField id={`${inputId}-date`} label="특강 날짜" value={form.date} disabled={saving}
                  onChange={date => setForm(current => ({ ...current, date }))} />
              : <Input id={`${inputId}-date`} type="date" value={form.date} disabled={saving} onChange={event => setForm(current => ({ ...current, date: event.target.value }))} />}
          </div>
          <div className="space-y-2"><label htmlFor={`${inputId}-name`} className="block text-base font-semibold leading-[26px]">{form.itemKind === '특강' ? '특강 이름' : nameLabel}</label>
            <Input ref={nameInput} id={`${inputId}-name`} value={form.name} maxLength={120} disabled={saving} onChange={event => setForm(current => ({ ...current, name: event.target.value }))} placeholder={`${pickerName} 이름을 입력하세요`} />
          </div>
          {form.itemKind === '특강' && specialClassTitle(form.name, form.date) && <p className="text-sm leading-[22px] text-muted-foreground">등록 이름 · {specialClassTitle(form.name, form.date)}</p>}
          <div className="space-y-2"><label htmlFor={`${inputId}-amount`} className="block text-base font-semibold leading-[26px]">기본 금액</label>
            <Input id={`${inputId}-amount`} type="number" min="0" max="1000000000" step="1" value={form.amount} disabled={saving} onChange={event => setForm(current => ({ ...current, amount: event.target.value }))} placeholder="0" />
          </div>
          {formError && <p role="alert" className="text-sm leading-[22px] text-destructive">{formError}</p>}
          <div className="grid grid-cols-2 gap-2 pt-1">
            <Button variant="ghost" size="lg" disabled={saving} onClick={() => setEditor(null)}>취소</Button>
            <Button type="submit" size="lg" loading={saving}>수정 완료</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  </div>;
}
