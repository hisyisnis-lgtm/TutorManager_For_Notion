import { useState, useEffect, useRef } from 'react';
import { Navigate, useParams, useNavigate, useLocation } from 'react-router-dom';
import { CaretDownIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { toast } from 'sonner';
import { ABOVE_BOTTOM_NAV } from '../constants/styles.js';
import { Alert, AlertDescription } from '../components/shadcn/alert';
import { Button } from '../components/shadcn/button';
import { Input } from '../components/shadcn/input';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../components/shadcn/collapsible';
import SelectField from '../components/ui/SelectField.jsx';
import ClassDatePickerField from '../components/classes/ClassDatePickerField.jsx';
import PageHeader from '../components/layout/PageHeader.jsx';
import SubmitButton from '../components/ui/SubmitButton.jsx';
import LoadingSpinner from '../components/ui/LoadingSpinner.jsx';
import InlineTabs from '../components/ui/InlineTabs.jsx';
import SpecialClassPicker from '../components/payments/SpecialClassPicker.jsx';
import PaymentKindSheet from '../components/payments/PaymentKindChoice.jsx';
import { getPage, deletePage } from '../api/notionClient.js';
import { resolveSpecialClass } from '../api/specialClasses.js';
import { invalidateCache } from '../hooks/useCachedResource.js';
import ConfirmDialog from '../components/ui/ConfirmDialog.jsx';
import useUnsavedChanges from '../hooks/useUnsavedChanges.js';
import {
  parsePayment,
  createPayment,
  updatePayment,
  PAYMENT_METHODS,
  calcPaymentAmount,
  validatePaymentForm,
  checkSpecialPaymentSetup,
} from '../api/payments.js';
import { formatKRW, todayKST } from '../utils/dateUtils.js';
import { isOnlineGroupTitle, isFixedPriceTitle, isOneDayClassName, oneDayOptionLabel, isOneOffClassType, ONE_OFF_CLASS_KINDS } from '../utils/classTypeKind.js';
import { isValidPaymentAmount, isValidSpecialPhone, paymentItemErrorMessage } from '../utils/paymentKind.js';
import { isSpecialClassDate, specialClassTitle, specialClassTopic } from '../utils/specialClassIdentity.js';
import { useData } from '../context/DataContext.jsx';
import { TEXT_SECONDARY, TEXT_INACTIVE } from '../constants/theme.js';

const DEFAULT_PAYMENT_METHOD = '카드';

export default function PaymentFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { students, classTypes, discounts, refresh: refreshAll } = useData();
  const isEdit = Boolean(id);
  const initialKind = !isEdit && ['regular', 'special'].includes(location.state?.paymentKind)
    ? location.state.paymentKind : '';

  const [form, setForm] = useState({
    note: '',
    studentId: '',
    classTypeId: '',
    discountEventId: '',
    sessionCount: '',
    actualAmount: '',
    paymentMethod: isEdit ? '' : DEFAULT_PAYMENT_METHOD,
    paymentDate: todayKST(),
    guestName: '', // 온라인그룹수업 수강생 이름 (단건)
    paymentKind: isEdit ? 'regular' : initialKind, specialName: '', specialDate: '', flatAmount: '', phone: '', itemKind: '',
  });
  const [choosingKind, setChoosingKind] = useState(!isEdit && !initialKind);
  const changeKindRef = useRef(null);
  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [error, setError] = useState(null);
  const setNotice = (message) => { if (message) toast.success(message); };
  const [websitePayment, setWebsitePayment] = useState(false);
  const [participantMode, setParticipantMode] = useState('guest');
  const initialForm = useRef(isEdit ? null : JSON.stringify({ form, participantMode }));
  const [specialSetup, setSpecialSetup] = useState('idle');
  const [setupAttempt, setSetupAttempt] = useState(0);
  const [originalSpecial, setOriginalSpecial] = useState(null);
  const [specialNeedsRefresh, setSpecialNeedsRefresh] = useState(false);
  const [specialPending, setSpecialPending] = useState(false);
  const [resolvedSpecial, setResolvedSpecial] = useState(null);
  const [inlineNewSpecial, setInlineNewSpecial] = useState(false);
  const [additionalOpen, setAdditionalOpen] = useState(isEdit);
  const selectedCatalog = useRef(null);
  const submitting = useRef(false);
  const isSpecial = form.paymentKind === 'special';
  const methods = form.paymentMethod && !PAYMENT_METHODS.includes(form.paymentMethod)
    ? [...PAYMENT_METHODS, form.paymentMethod] : PAYMENT_METHODS;
  const isNewSpecial = isSpecial && !form.classTypeId && Boolean(form.specialName.trim()) && (!isEdit || inlineNewSpecial);
  const isDirty = !loading && initialForm.current !== null
    && JSON.stringify({ form, participantMode }) !== initialForm.current;
  const leaveGuard = useUnsavedChanges(isDirty || specialPending || saving || deleting);

  useEffect(() => {
    if (!isSpecial) return;
    let current = true;
    setSpecialSetup('checking');
    checkSpecialPaymentSetup().then(ready => {
      if (current) setSpecialSetup(ready ? 'ready' : 'unavailable');
    }).catch(() => { if (current) setSpecialSetup('unavailable'); });
    return () => { current = false; };
  }, [isSpecial, setupAttempt]);


  useEffect(() => {
    setAdditionalOpen(isEdit);
    if (!isEdit) return;
    const load = async () => {
      try {
        const page = await getPage(id);
        const p = parsePayment(page);
        setWebsitePayment(Boolean(p.websiteOrderItemId));
        if (p.paymentKind === 'special') setOriginalSpecial({ id: p.classTypeId || '', name: p.specialName,
          date: p.specialDate || '', amount: p.flatAmount });
        const loaded = {
          note: p.paymentKind === 'special' ? p.memo : p.note,
          studentId: p.studentIds[0] || '',
          classTypeId: p.classTypeId || '',
          discountEventId: p.discountEventId || '',
          sessionCount: String(p.sessionCount),
          actualAmount: String(p.actualAmount),
          paymentMethod: p.paymentMethod || '',
          paymentDate: p.paymentDate || '',
          guestName: p.paymentKind === 'special' ? p.guestName : '',
          paymentKind: p.paymentKind,
          specialName: p.specialName, specialDate: p.specialDate || '', flatAmount: String(p.flatAmount), phone: p.phone,
          itemKind: '',
        };
        const loadedMode = p.paymentKind === 'special' && p.studentIds.length ? 'student' : 'guest';
        initialForm.current = JSON.stringify({ form: loaded, participantMode: loadedMode });
        setForm(loaded);
        setParticipantMode(loadedMode);
      } catch (e) {
        setError(paymentItemErrorMessage(e.message));
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [id, isEdit]);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  // 선택된 수업 유형 정보
  const selectedClassType = classTypes.find((ct) => ct.id === form.classTypeId);
  const unitPrice = selectedClassType?.unitPrice ?? 0;

  // 온라인그룹수업: 학생앱 미등록자. 학생 없이 수강생 이름·금액만 기록(결제 시간·할인·고정가격 미사용).
  const isOnlineGroup = !isSpecial && isOnlineGroupTitle(selectedClassType?.title);
  // 신규 등록 + 온라인그룹수업일 때만 "수강생 이름 + 저장하고 계속" 단건 반복 UI
  const isGroupCreate = isOnlineGroup && !isEdit && !isSpecial;

  // 고정 가격 상품 (원데이클래스만): 1인 단가가 시간당 기준으로 저장됨 → 총액으로 표시·자동 채움.
  const isFixedPriceClass = isFixedPriceTitle(selectedClassType?.title);
  const fixedSessionCount = selectedClassType ? (selectedClassType.duration || 60) / 60 : 0;
  const fixedTotalPrice = selectedClassType ? Math.round(unitPrice * fixedSessionCount) : 0;

  // 선택된 할인 이벤트
  const selectedDiscount = discounts.find((d) => d.id === form.discountEventId);
  const discountRate = selectedDiscount?.rate ?? 0;

  // 실시간 금액 계산 (일반 결제용)
  const sessionCount = parseFloat(form.sessionCount) || 0;
  const expectedAmount = isSpecial ? Number(form.flatAmount) || 0 : calcPaymentAmount(sessionCount, unitPrice, discountRate);
  const actualAmount = parseFloat(form.actualAmount) || 0;
  const unpaid = expectedAmount - actualAmount;

  const paymentStatus = () => {
    if (!expectedAmount || !sessionCount) return null;
    if (actualAmount === 0) return { label: '미결제', color: 'text-gray-500' };
    if (actualAmount > expectedAmount) return { label: '초과금', color: 'text-amber-600' };
    if (unpaid === 0) return { label: '완료', color: 'text-green-600' };
    return { label: '미완료', color: 'text-red-500' };
  };
  const status = paymentStatus();

  const itemKindReady = isEdit && !isNewSpecial || ONE_OFF_CLASS_KINDS.includes(form.itemKind);
  const needsSpecialDate = form.itemKind === '특강' && (!isEdit || isNewSpecial);
  const specialDateReady = !needsSpecialDate || isSpecialClassDate(form.specialDate);
  const specialTitle = form.itemKind === '특강' ? specialClassTitle(specialClassTopic(form.specialName, form.specialDate), form.specialDate) : '';
  const typeReady = isSpecial ? Boolean(form.specialName.trim()) && !specialPending && itemKindReady && specialDateReady : Boolean(form.classTypeId);
  const participantReady = isSpecial
    ? participantMode === 'student' ? Boolean(form.studentId) : Boolean(form.guestName.trim()) && isValidSpecialPhone(form.phone)
    : isOnlineGroup ? Boolean(form.guestName.trim()) : Boolean(form.studentId);
  const showParticipant = isEdit || typeReady;
  const showContact = isEdit || (showParticipant && (participantMode === 'student' ? Boolean(form.studentId) : Boolean(form.guestName.trim())));
  const showTime = isEdit || (typeReady && participantReady);
  const showMoney = isEdit || (typeReady && participantReady && (isSpecial || isOnlineGroup || sessionCount > 0));
  const showActualAmount = isEdit || !isSpecial || isValidPaymentAmount(form.flatAmount);
  const showPaymentDetails = isEdit || (showMoney && (isSpecial
    ? isValidPaymentAmount(form.flatAmount) && isValidPaymentAmount(form.actualAmount)
    : form.actualAmount !== '' && Number.isFinite(Number(form.actualAmount)) && Number(form.actualAmount) >= 0));

  const chooseParticipantMode = mode => {
    setParticipantMode(mode);
    setForm(current => ({ ...current, studentId: '', guestName: '', phone: '' }));
  };
  const choosePaymentKind = (paymentKind, keepStudent = false) => {
    if (paymentKind !== form.paymentKind) {
      setForm(current => ({ ...current, paymentKind, classTypeId: '', studentId: keepStudent ? current.studentId : '', guestName: '', phone: '',
        sessionCount: '', discountEventId: '', actualAmount: '', flatAmount: '', specialName: '', specialDate: '', itemKind: '' }));
      selectedCatalog.current = null;
      setResolvedSpecial(null);
      setInlineNewSpecial(false);
      setSpecialPending(false);
      setSpecialNeedsRefresh(false);
      setParticipantMode('guest');
      setAdditionalOpen(false);
      setError(null);
    }
    setChoosingKind(false);
  };
  const switchToTuition = () => {
    choosePaymentKind('regular', true);
    requestAnimationFrame(() => document.getElementById('payment-class-type')?.focus());
  };
  const chooseStudent = studentId => {
    const participant = students.find(student => student.id === studentId);
    setForm(current => ({ ...current, studentId, guestName: participant?.name || '', phone: participant?.phone || '' }));
  };

  const resetSpecialSelection = () => {
    selectedCatalog.current = null;
    setResolvedSpecial(null);
    setSpecialPending(false);
    setSpecialNeedsRefresh(false);
    setError(null);
  };
  const chooseItemKind = itemKind => {
    if (itemKind === form.itemKind) return;
    const keepLegacyDraft = isEdit && inlineNewSpecial && !form.itemKind;
    resetSpecialSelection();
    setInlineNewSpecial(isEdit);
    setForm(current => ({ ...current, itemKind, classTypeId: '', specialName: keepLegacyDraft ? current.specialName : '',
      specialDate: keepLegacyDraft && itemKind === '특강' ? current.specialDate : '', flatAmount: keepLegacyDraft ? current.flatAmount : '',
      actualAmount: isEdit ? current.actualAmount : '' }));
  };
  const chooseSpecialDate = specialDate => {
    if (specialDate === form.specialDate) return;
    resetSpecialSelection();
    setInlineNewSpecial(true);
    setForm(current => ({ ...current, specialDate, classTypeId: '',
      specialName: specialClassTopic(current.specialName, current.specialDate), flatAmount: '',
      actualAmount: isEdit ? current.actualAmount : '' }));
  };

  const chooseSpecialClass = (item, { reason = 'select' } = {}) => {
    if (reason === 'draft') {
      selectedCatalog.current = null;
      setResolvedSpecial(null);
      setInlineNewSpecial(true);
      setForm(current => !current.classTypeId && current.specialName === item.name ? current : ({
        ...current, classTypeId: '', specialName: item.topic || item.name, specialDate: item.date || current.specialDate,
        discountEventId: '', sessionCount: '0', itemKind: item.itemKind || current.itemKind,
      }));
      setSpecialNeedsRefresh(false); setSpecialPending(false); setError(null);
      return;
    }
    setInlineNewSpecial(false);
    setResolvedSpecial(null);
    const previous = selectedCatalog.current;
    selectedCatalog.current = item;
    setForm(current => {
      // A catalog rename must not rewrite the name/date/price of an existing receipt.
      if (isEdit && originalSpecial?.id === item.id && current.classTypeId === item.id) {
        return current.itemKind ? current : { ...current, itemKind: item.itemKind || '특강' };
      }
      const snapshot = isEdit && originalSpecial?.id === item.id ? originalSpecial : item;
      const keepAdjustedAmount = current.classTypeId === item.id
        && (!previous || Number(current.flatAmount) !== previous.amount);
      const flatAmount = keepAdjustedAmount ? current.flatAmount : String(snapshot.amount);
      return { ...current, classTypeId: item.id, specialName: snapshot.name, specialDate: snapshot.date || '', itemKind: item.itemKind || '특강',
        flatAmount,
        actualAmount: !isEdit && (current.actualAmount === '' || Number(current.actualAmount) === Number(current.flatAmount))
          ? flatAmount : current.actualAmount };
    });
    setSpecialNeedsRefresh(false);
    setSpecialPending(false);
    setError(null);
    if (reason === 'created' || reason === 'updated') refreshAll();
  };

  // 수업 종류 선택 → 원데이클래스(고정가격)만 결제 시간·금액 자동 채움
  const onSelectClassType = (value) => {
    const ct = classTypes.find((c) => c.id === value);
    const isFixed = isFixedPriceTitle(ct?.title);
    if (isFixed) {
      const sc = (ct.duration || 60) / 60;
      const price = Math.round(ct.unitPrice * sc);
      setForm((f) => ({ ...f, classTypeId: value, sessionCount: String(sc), actualAmount: String(price) }));
    } else {
      setForm((f) => ({ ...f, classTypeId: value }));
    }
  };

  // 온라인그룹수업 신규 — 단건 저장 (keepOpen=true면 폼 유지하고 이름·금액만 비움)
  const saveGroup = async (keepOpen) => {
    if (submitting.current) return;
    const name = form.guestName.trim();
    if (!name) { toast.error('수강생 이름을 입력하세요.'); return; }
    if (form.actualAmount === '' || isNaN(parseFloat(form.actualAmount)) || parseFloat(form.actualAmount) < 0) {
      toast.error('결제 금액을 입력하세요.'); return;
    }
    submitting.current = true;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await createPayment({
        guestName: name,
        classTypeId: form.classTypeId,
        sessionCount: 0, // 그룹은 결제 시간 개념 없음 (매출은 실제 결제 금액으로 집계)
        actualAmount: parseFloat(form.actualAmount),
        paymentMethod: form.paymentMethod || null,
        paymentDate: form.paymentDate || null,
        note: form.note || undefined,
      });
    } catch (err) {
      setError(paymentItemErrorMessage(err.message));
      submitting.current = false;
      setSaving(false);
      return;
    }
    refreshAll();
    invalidateCache('payment');
    submitting.current = false;
    setSaving(false);
    leaveGuard.markSaved();
    if (keepOpen) {
      // 다음 사람은 새 결제이므로 수업 종류·결제일만 이어받는다.
      setForm((f) => {
        const next = { ...f, guestName: '', actualAmount: '', note: '', paymentMethod: DEFAULT_PAYMENT_METHOD };
        initialForm.current = JSON.stringify({ form: next, participantMode });
        return next;
      });
      setNotice(`${name} 결제 저장됨 · 이어서 입력하세요`);
    } else {
      navigate(-1);
    }
  };

  // 비활성 사유 — handleSubmit·saveGroup의 검사 순서를 그대로 따라간다.
  const groupAmountInvalid =
    form.actualAmount === '' || isNaN(parseFloat(form.actualAmount)) || parseFloat(form.actualAmount) < 0;
  const blockedReason =
    isSpecial ? (specialPending ? '결제 항목 이름 입력을 마치거나 목록에서 선택하세요.'
      : !itemKindReady ? '항목 종류를 선택하세요.'
      : !specialDateReady ? '특강 날짜를 선택하세요.'
      : specialTitle.length > 120 ? '특강 이름은 107자 이내로 입력하세요.'
      : participantMode === 'student' && !form.studentId ? '학생을 선택하세요.' : validatePaymentForm(form, { isOnlineGroup: false, isEdit, allowNewSpecial: isNewSpecial }))
      || (specialSetup !== 'ready' ? '일회성 결제 설정을 확인해 주세요.' : null)
    : !form.classTypeId ? '수업 종류를 선택하세요.'
    : isGroupCreate
      ? (!form.guestName.trim() ? '수강생 이름을 입력하세요.' : groupAmountInvalid ? '결제 금액을 입력하세요.' : null)
      : validatePaymentForm(form, { isOnlineGroup, isEdit });

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting.current) return;
    if (!isEdit && (choosingKind || !form.paymentKind)) return;
    if (!isSpecial && !form.classTypeId) { toast.error('수업 종류를 선택하세요.'); return; }
    if (isSpecial && specialSetup !== 'ready') { toast.error('일회성 결제 설정을 확인해 주세요.'); return; }
    if (isSpecial && specialPending) { toast.error('결제 항목 이름 입력을 마치거나 목록에서 선택하세요.'); return; }
    if (isSpecial && !itemKindReady) { toast.error('항목 종류를 선택하세요.'); return; }
    if (isSpecial && !specialDateReady) { toast.error('특강 날짜를 선택하세요.'); return; }
    if (isSpecial && specialTitle.length > 120) { toast.error('특강 이름은 107자 이내로 입력하세요.'); return; }
    if (isSpecial && participantMode === 'student' && !form.studentId) { toast.error('학생을 선택하세요.'); return; }

    // 온라인그룹수업 신규는 saveGroup으로 처리 (Enter 제출 시 닫기 저장)
    if (isGroupCreate) { saveGroup(false); return; }

    const validationError = validatePaymentForm(form, { isOnlineGroup, isEdit, allowNewSpecial: isNewSpecial });
    if (validationError) { toast.error(validationError); return; }

    submitting.current = true;
    setSaving(true);
    setError(null);
    try {
      let paymentForm = form;
      if (isNewSpecial) {
        const { item } = await resolveSpecialClass({ name: form.itemKind === '특강' ? specialClassTopic(form.specialName, form.specialDate) : form.specialName,
          date: form.itemKind === '특강' ? form.specialDate : '', amount: Number(form.flatAmount), itemKind: form.itemKind });
        const snapshot = isEdit && originalSpecial?.id === item.id ? originalSpecial : item;
        paymentForm = { ...form, classTypeId: item.id, specialName: snapshot.name, specialDate: snapshot.date || '' };
        setForm(paymentForm);
        setInlineNewSpecial(false);
        setResolvedSpecial(item);
        selectedCatalog.current = item;
        refreshAll();
      }
      const payload = {
        note: paymentForm.note,
        studentId: paymentForm.studentId,
        classTypeId: paymentForm.classTypeId,
        discountEventId: paymentForm.discountEventId || null,
        sessionCount: isOnlineGroup ? 0 : parseFloat(paymentForm.sessionCount),
        actualAmount: parseFloat(paymentForm.actualAmount),
        paymentMethod: paymentForm.paymentMethod || null,
        paymentDate: paymentForm.paymentDate || null,
        ...(isSpecial ? { paymentKind: 'special', specialName: paymentForm.specialName, specialDate: paymentForm.specialDate || null,
          flatAmount: Number(paymentForm.flatAmount), guestName: paymentForm.guestName, phone: paymentForm.phone,
          studentId: participantMode === 'student' ? paymentForm.studentId : null,
          discountEventId: null, sessionCount: 0 } : {}),
      };
      if (isEdit) {
        await updatePayment(id, payload);
      } else {
        await createPayment(payload);
      }
      refreshAll();
      invalidateCache('payment');
      leaveGuard.markSaved();
      navigate(-1);
    } catch (e) {
      setError(paymentItemErrorMessage(e.message));
      if (isSpecial && e.status === 409) setSpecialNeedsRefresh(true);
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await deletePage(id);
      invalidateCache('payment');
      await refreshAll();
      leaveGuard.markSaved();
      navigate(-1);
    } catch (e) {
      setError(paymentItemErrorMessage(e.message));
      setShowDeleteConfirm(false);
      setDeleting(false);
    }
  };

  if (loading) return <><PageHeader title="결제 추가" back /><LoadingSpinner /></>;

  if (websitePayment) return <>
    <PageHeader title="홈페이지 결제 내역" back />
    <div className="p-4 space-y-4">
      <Alert><AlertDescription>온라인 결제의 금액·시간·환불은 홈페이지 주문에서 관리해요. 이 장부 기록에는 승인된 결과가 자동 반영돼요.</AlertDescription></Alert>
      <Button block onClick={() => navigate('/commerce-manage')}>홈페이지 결제 관리</Button>
    </div>
  </>;

  if (!isEdit && !form.paymentKind) return <Navigate to="/payments" replace />;

  return (
    <>
      <PageHeader title={isEdit ? '결제 편집' : '결제 추가'} back />

      <form onSubmit={handleSubmit} className="px-5 pt-5 space-y-5" style={{ paddingBottom: isGroupCreate ? 168 : 104 }}>
        <fieldset disabled={saving || deleting} className="min-w-0 space-y-5">
        {error && (
          <Alert variant="destructive">
            <WarningCircleIcon size={16} weight="fill" aria-hidden />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {!isEdit && <div className="flex min-h-11 items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="text-sm leading-[22px] text-muted-foreground">결제 종류</span>
            <span className="text-base font-semibold leading-[26px]">{isSpecial ? '일회성 결제' : '수업료 결제'}</span>
          </div>
          <Button ref={changeKindRef} type="button" variant="ghost" aria-haspopup="dialog" aria-expanded={choosingKind} onClick={() => setChoosingKind(true)}>변경</Button>
        </div>}
        {isSpecial && <>
          {(!isEdit || inlineNewSpecial) && <div className="space-y-2">
            <label htmlFor="payment-item-kind" className="block text-base font-semibold leading-[26px] text-muted-foreground">항목 종류</label>
            <SelectField id="payment-item-kind" itemClassName="min-h-11" value={form.itemKind || undefined} onChange={chooseItemKind}
              placeholder="항목 종류 선택" options={ONE_OFF_CLASS_KINDS.map(kind => ({ value: kind, label: kind }))} />
          </div>}
          {form.itemKind === '특강' && (!isEdit || inlineNewSpecial) && <div className="space-y-2">
            <span className="block text-base font-semibold leading-[26px] text-muted-foreground">특강 날짜</span>
            <ClassDatePickerField label="특강 날짜" value={form.specialDate} onChange={chooseSpecialDate} disabled={saving} />
          </div>}
          {(isEdit || itemKindReady && specialDateReady) && <SpecialClassPicker
            value={form.classTypeId} onChange={chooseSpecialClass} onPendingChange={setSpecialPending}
            onSwitchToTuition={isEdit ? undefined : switchToTuition}
            draftName={!form.classTypeId ? form.specialName : ''} resolvedItem={resolvedSpecial} legacyName={form.specialName}
            needsRefresh={specialNeedsRefresh} catalogKind={isEdit && !inlineNewSpecial ? undefined : form.itemKind}
            catalogDate={form.itemKind === '특강' && (!isEdit || inlineNewSpecial) ? form.specialDate : undefined} />}
          {(!isEdit || inlineNewSpecial) && specialTitle && <p className="text-sm leading-[22px] text-muted-foreground">등록 이름 · {specialTitle}</p>}
          {isEdit && originalSpecial?.id === form.classTypeId && form.specialName && <p className="text-sm leading-[22px] text-muted-foreground">결제 당시: {form.specialName}{form.specialDate ? ` · ${form.specialDate.replaceAll('-', '.')}` : ''}</p>}
          {showParticipant && <div className="space-y-3">
            <span className="block text-base font-semibold leading-[26px] text-muted-foreground">참가자</span>
            <InlineTabs ariaLabel="참가자 입력 방법" value={participantMode}
              tabs={[{ value: 'guest', label: '직접 입력' }, { value: 'student', label: '기존 학생' }]} onChange={chooseParticipantMode} />
            {participantMode === 'student' ? <SelectField aria-label="참가자 학생" value={form.studentId || undefined} onChange={chooseStudent}
              placeholder="학생 검색·선택" searchable searchPlaceholder="학생 이름 검색"
              options={students.map(student => ({ value: student.id, label: student.name }))} />
              : <label className="block space-y-2"><span className="block text-sm leading-[22px] text-muted-foreground">이름</span>
                <Input value={form.guestName} onChange={set('guestName')} placeholder="참가자 이름" maxLength={100} />
              </label>}
            {showContact && <label className="block space-y-2"><span className="block text-sm leading-[22px] text-muted-foreground">연락처{participantMode === 'student' ? ' (선택)' : ''}</span>
              <Input type="tel" value={form.phone} onChange={set('phone')} placeholder="010-0000-0000" maxLength={30} />
            </label>}
          </div>}
          {specialSetup !== 'ready' && <div role="status" className="flex items-center justify-between gap-3 text-sm leading-[22px] text-muted-foreground">
            <span>{specialSetup === 'checking' ? '일회성 결제 설정을 확인하고 있어요.' : '장부 설정을 확인한 뒤 저장할 수 있어요.'}</span>
            {specialSetup === 'unavailable' && <Button type="button" variant="ghost" className="min-h-11 shrink-0" onClick={() => setSetupAttempt(value => value + 1)}>다시 확인</Button>}
          </div>}
        </>}
        {/* 수업 종류 선택 */}
        {!isSpecial && <div>
          <label htmlFor="payment-class-type" style={{ fontSize: 16, lineHeight: '26px', fontWeight: 600, color: TEXT_SECONDARY, display: 'block', marginBottom: 8 }}>
            수업 종류
          </label>
          <SelectField id="payment-class-type" itemClassName="min-h-11"
            value={form.classTypeId || undefined}
            onChange={onSelectClassType}
            placeholder="선택하세요"
            disabled={isEdit && isOnlineGroup}
            options={classTypes.filter(ct => !isOneOffClassType(ct)).map((ct) => {
              if (isOneDayClassName(ct.title)) return { value: ct.id, label: oneDayOptionLabel(ct) };
              const optGroup = isOnlineGroupTitle(ct.title);
              const optFixed = isFixedPriceTitle(ct.title);
              const totalPrice = Math.round(ct.unitPrice * (ct.duration || 60) / 60);
              return {
                value: ct.id,
                label: optGroup
                  ? ct.title
                  : optFixed
                  ? `${ct.title} (${ct.duration}분 ${totalPrice.toLocaleString()}원)`
                  : `${ct.title} (${ct.unitPrice.toLocaleString()}원)`,
              };
            })}
          />
          {selectedClassType && (
            isOnlineGroup ? (
              <p className="text-xs text-gray-500 mt-1.5">
                수강생 이름과 결제 금액을 직접 입력해 기록합니다.
              </p>
            ) : isOneDayClassName(selectedClassType.title) && !isEdit ? (
              <p className="mt-1 text-sm leading-[22px] text-muted-foreground">
                {sessionCount > 0 ? `결제가 완료되면 수업 ${sessionCount}시간이 충전돼요.` : '충전할 수업 시간을 입력해 주세요.'}
              </p>
            ) : isFixedPriceClass ? (
              <p className="text-xs text-gray-500 mt-1.5">
                <strong className="text-gray-700">
                  {selectedClassType.duration}분 고정 가격: {formatKRW(fixedTotalPrice)}
                </strong>
                <span className="text-gray-400 ml-1">
                  (결제 시간 {fixedSessionCount}시간 자동 입력)
                </span>
              </p>
            ) : (
              <p className="text-xs text-gray-500 mt-1.5">
                시간당 단가: <strong className="text-gray-700">{formatKRW(unitPrice)}</strong>
              </p>
            )
          )}
        </div>}

        {(isSpecial || form.classTypeId) && (<>
        {/* 수강생 — 온라인그룹수업(신규)이면 이름 한 명, 그 외엔 학생 선택 */}
        {isSpecial ? null : isGroupCreate ? (
          <div style={{ animation: 'fadeSlideUp 0.35s ease both' }}>
            <label htmlFor="payment-guest-name" style={{ fontSize: 16, lineHeight: '26px', fontWeight: 600, color: TEXT_SECONDARY, display: 'block', marginBottom: 8 }}>
              수강생 이름
            </label>
            <Input id="payment-guest-name"
              placeholder="결제한 수강생 이름"
              value={form.guestName}
              onChange={(e) => setForm((f) => ({ ...f, guestName: e.target.value }))}
            />
          </div>
        ) : isOnlineGroup ? null : (
          <div>
            <label htmlFor="payment-student" style={{ fontSize: 16, lineHeight: '26px', fontWeight: 600, color: TEXT_SECONDARY, display: 'block', marginBottom: 8 }}>
              학생
            </label>
            <SelectField id="payment-student"
              value={form.studentId || undefined}
              onChange={value => setForm(current => ({ ...current, studentId: value || '' }))}
              placeholder="학생 선택"
              searchable
              searchPlaceholder="학생 이름 검색"
              options={students.map(student => ({ value: student.id, label: student.name }))}
            />
          </div>
        )}

        {/* 할인 이벤트 — 일반 결제만 (그룹은 금액 직접 입력) */}
        {!isOnlineGroup && !isSpecial && showTime && (
          <div>
            <label htmlFor="payment-discount" style={{ fontSize: 16, lineHeight: '26px', fontWeight: 600, color: TEXT_SECONDARY, display: 'block', marginBottom: 8 }}>
              할인 이벤트 (선택)
            </label>
            <SelectField id="payment-discount"
              value={form.discountEventId || undefined}
              onChange={(value) => setForm((f) => ({ ...f, discountEventId: value || '' }))}
              placeholder="없음"
              allowClear
              options={discounts.map((d) => ({ value: d.id, label: `${d.name} (${d.rate}% 할인)` }))}
            />
            {discountRate > 0 && (
              <p className="text-xs text-green-600 mt-1.5">
                {discountRate}% 할인 적용 → {formatKRW(Math.round(unitPrice * (1 - discountRate / 100)))}원/시간
              </p>
            )}
          </div>
        )}

        {/* 결제 시간 — 일반 결제만 */}
        {!isOnlineGroup && !isSpecial && showTime && (
          <div>
            <label htmlFor="payment-hours" style={{ fontSize: 16, lineHeight: '26px', fontWeight: 600, color: TEXT_SECONDARY, display: 'block', marginBottom: 8 }}>
              결제 시간
            </label>
            <Input id="payment-hours"
              type="number"
              value={form.sessionCount}
              onChange={set('sessionCount')}
              step="0.5"
              min="0"
              placeholder="예: 8 (60분 수업 8회분)"
            />
            <p className="text-xs text-gray-400 mt-1.5">60분 수업 1회 = 1시간, 90분 = 1.5시간</p>
            {sessionCount > 0 && unitPrice > 0 && (
              <p className="text-sm font-semibold text-brand-700 mt-2 p-3 bg-brand-50 rounded-xl">
                결제 예정 금액: {formatKRW(expectedAmount)}
              </p>
            )}
          </div>
        )}

        {/* 결제 금액 */}
        {showMoney && <>
        {isSpecial && <label className="block space-y-2"><span className="block text-base font-semibold leading-[26px] text-muted-foreground">결제 항목 금액</span>
          <Input type="number" min="0" step="1" value={form.flatAmount} placeholder="결제 항목 금액 입력"
            onChange={event => { const value = event.target.value; setForm(current => ({ ...current, flatAmount: value,
              actualAmount: !isEdit && (current.actualAmount === '' || current.actualAmount === current.flatAmount) ? value : current.actualAmount })); }} />
        </label>}
        {showActualAmount && <div>
          <label htmlFor="payment-amount" style={{ fontSize: 16, lineHeight: '26px', fontWeight: 600, color: TEXT_SECONDARY, display: 'block', marginBottom: 8 }}>
            {isOnlineGroup ? '결제 금액' : '실제 결제 금액'}
          </label>
          <Input id="payment-amount"
            type="number"
            value={form.actualAmount}
            onChange={set('actualAmount')}
            step={isSpecial ? '1' : '1000'}
            min="0"
            placeholder={isOnlineGroup ? '실제로 받은 금액' : '실제로 받은 금액'}
          />
          {/* 일반 결제: 실시간 미수금 / 상태 표시 */}
          {!isOnlineGroup && !isSpecial && status && (
            <div className={`mt-2 p-3 rounded-xl bg-gray-50 text-sm`}>
              <span className="text-gray-500">결제 상태: </span>
              <strong className={status.color}>{status.label}</strong>
              {unpaid !== 0 && (
                <span className="text-gray-500 ml-2">
                  ({unpaid > 0 ? `미수금 ${formatKRW(unpaid)}` : `초과 ${formatKRW(-unpaid)}`})
                </span>
              )}
            </div>
          )}
        </div>}
        {isSpecial && form.flatAmount !== '' && form.actualAmount !== '' && unpaid !== 0
          && <p className="text-sm leading-[22px] text-muted-foreground">{unpaid > 0 ? `미수금 ${formatKRW(unpaid)}` : `초과금 ${formatKRW(-unpaid)}`}</p>}

        {/* 결제 금액 → 수단 → 결제일 순서로 확인하고, 메모만 추가 정보에 둔다. */}
        {showPaymentDetails && <>
        <div>
          <label htmlFor="payment-method" style={{ fontSize: 16, lineHeight: '26px', fontWeight: 600, color: TEXT_SECONDARY, display: 'block', marginBottom: 8 }}>결제 수단</label>
          <SelectField id="payment-method" value={form.paymentMethod || undefined}
            onChange={value => setForm(current => ({ ...current, paymentMethod: value || '' }))}
            placeholder="결제 수단 선택" itemClassName="min-h-11" allowClear options={methods.map(method => ({ value: method, label: method }))} />
        </div>
        <div>
          <label htmlFor="payment-date" style={{ fontSize: 16, lineHeight: '26px', fontWeight: 600, color: TEXT_SECONDARY, display: 'block', marginBottom: 8 }}>
            {isOnlineGroup ? '결제일' : '결제일'}
          </label>
          <Input id="payment-date"
            type="date"
            aria-label="결제일"
            value={form.paymentDate}
            onChange={set('paymentDate')}
          />
        </div>

        {isEdit && isOnlineGroup && <div>
          <label htmlFor="payment-edit-guest-name" style={{ fontSize: 16, lineHeight: '26px', fontWeight: 600, color: TEXT_SECONDARY, display: 'block', marginBottom: 8 }}>
            수강생 이름
          </label>
          <Input id="payment-edit-guest-name"
            type="text"
            value={form.note}
            onChange={set('note')}
            placeholder="수강생 이름"
          />
        </div>}

        {!(isEdit && isOnlineGroup) && <Collapsible open={additionalOpen} onOpenChange={setAdditionalOpen}>
          <CollapsibleTrigger asChild>
            <Button variant="ghost" className="min-h-11 w-full justify-between px-0 text-base">
              추가 정보<CaretDownIcon size={20} weight="bold" aria-hidden className={additionalOpen ? 'rotate-180' : ''} />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent role="region" aria-label="추가 정보" className="space-y-5 pt-3">
            {!(isEdit && isOnlineGroup) && <div>
              <label htmlFor="payment-note" style={{ fontSize: 16, lineHeight: '26px', fontWeight: 600, color: TEXT_SECONDARY, display: 'block', marginBottom: 8 }}>비고 (선택)</label>
              <Input id="payment-note" type="text" value={form.note} onChange={set('note')} placeholder="메모" />
            </div>}
          </CollapsibleContent>
        </Collapsible>}

        {/* 저장 버튼 */}
        </>}
        {isGroupCreate ? (
          <div className="fixed inset-x-0 z-40 border-t border-gray-200 bg-white px-5 py-3" style={{ bottom: ABOVE_BOTTOM_NAV }}><div className="mx-auto max-w-[440px] space-y-2">
            <Button
              block
              onClick={() => saveGroup(true)}
              disabled={saving}
            >
              {saving ? '저장 중...' : '저장하고 계속 입력'}
            </Button>
            <Button
              variant="outline"
              block
              onClick={() => saveGroup(false)}
              disabled={saving}
            >
              저장하고 닫기
            </Button>
            <p className="text-xs text-center" style={{ color: TEXT_INACTIVE, marginTop: 2 }}>
              다음 결제는 카드로 시작해요.
            </p>
          </div></div>
        ) : (
          <div className="fixed inset-x-0 z-40 border-t border-gray-200 bg-white px-5 py-3" style={{ bottom: ABOVE_BOTTOM_NAV }}><div className="mx-auto max-w-[440px]"><SubmitButton
            htmlType="submit"
            loading={saving}
            blockedReason={blockedReason}
            size="lg"
          >
            {isEdit ? '수정하기' : '결제 저장'}
          </SubmitButton></div></div>
        )}
        </>}
        </>)}

        {isEdit && (
          <Button
            variant="ghost"
            block
            onClick={() => setShowDeleteConfirm(true)}
            className="mt-1 text-destructive"
          >
            결제 내역 삭제
          </Button>
        )}
        </fieldset>
      </form>

      {!isEdit && <PaymentKindSheet open={choosingKind} onOpenChange={setChoosingKind} returnFocusRef={changeKindRef} onSelect={choosePaymentKind} />}

      {showDeleteConfirm && (
        <ConfirmDialog
          title="결제 내역을 삭제하시겠습니까?"
          message="삭제한 데이터는 복구할 수 없습니다."
          onConfirm={handleDelete}
          onCancel={() => setShowDeleteConfirm(false)}
          loading={deleting}
        />
      )}
      {leaveGuard.showLeaveConfirm && <ConfirmDialog title="작성 중인 내용을 두고 나갈까요?" message="저장하지 않은 변경 내용이 사라져요."
        confirmLabel="나가기" cancelLabel="계속 작성" danger={false} loading={saving || deleting}
        onConfirm={leaveGuard.confirmLeave} onCancel={leaveGuard.cancelLeave} />}
    </>
  );
}
