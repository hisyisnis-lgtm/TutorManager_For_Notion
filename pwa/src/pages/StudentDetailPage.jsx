import { useState, useEffect, useRef, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { useParams, useNavigate } from 'react-router-dom';
import { stripEmoji } from '../utils/stringUtils.js';
import { Button } from '../components/shadcn/button';
import { Switch } from '../components/shadcn/switch';
import { CaretRightIcon, CaretDownIcon } from '@phosphor-icons/react';
import StudentDetailAvatar from '../components/students/StudentDetailAvatar.jsx';
import PageHeader from '../components/layout/PageHeader.jsx';
import LoadingSpinner from '../components/ui/LoadingSpinner.jsx';
import ErrorMessage from '../components/ui/ErrorMessage.jsx';
import { getPage } from '../api/notionClient.js';
import { swrLoad } from '../hooks/useCachedResource.js';
import { parseStudent } from '../api/students.js';
import { TEXT_PRIMARY, TEXT_SECONDARY } from '../constants/theme.js';
import { fetchUpcomingClasses, parseClass, bookedHoursOf } from '../api/classes.js';
import { fetchAllPayments, parsePayment, refundSessions, formatSessions, remainingSessionsOf, isSpecialPayment, isTimePayment, paymentDisplayAmount } from '../api/payments.js';
import { formatKRW } from '../utils/dateUtils.js';
import { useData } from '../context/DataContext.jsx';
import { getToken } from '../api/authUtils.js';
import { getStudentAppAccess, updateStudentAppAccess } from '../api/studentAppAccess.js';
import { getAuthRevision, subscribeAuthChanges } from '../api/authState.js';

export default function StudentDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { refresh: refreshAll } = useData();
  const authRevision = useSyncExternalStore(subscribeAuthChanges, getAuthRevision, () => 0);

  const [student, setStudent] = useState(null);
  const [studentAppAccess, setStudentAppAccess] = useState(null);
  const [payments, setPayments] = useState([]);
  const [remaining, setRemaining] = useState(0);
  const [bookedHours, setBookedHours] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  // 레벨·목표·메모와 설정은 "수업 준비할 때만" 읽는 참고 정보라 기본은 접어 둔다(§18-4).
  const [infoOpen, setInfoOpen] = useState(false);
  const resolvedAccess = studentAppAccess?.studentId === id && studentAppAccess.authRevision === authRevision
    ? studentAppAccess.access : null;
  const studentAppProvided = resolvedAccess
    ? resolvedAccess.allowed === true && resolvedAccess.sync?.ready === true && resolvedAccess.sync.homeworkEnabled === true
    : null;

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError(null);
      setStudent(null);
      try {
        // 학생 1명당 Notion 3회 왕복. 화면에 쓰는 만큼만(각 5건) 담는다.
        // 캐시 키에 v3 — 최근 수업 대신 예정 수업(예약된 시간)을 담게 되어 저장 형태가 달라졌다.
        await swrLoad(`student:detail:v3:${id}`, async () => {
          const [page, upcoming, allPayments] = await Promise.all([
            getPage(id),
            // 예약된 시간 합산에 쓰므로 목록 표시용이 아니라 예정 수업 전체를 받는다.
            fetchUpcomingClasses(id),
            // 잔여 시간 합산에 쓰므로 표시용 5건이 아니라 전체를 받는다.
            fetchAllPayments(id),
          ]);
          const st = parseStudent(page);
          const parsedPayments = allPayments.map(parsePayment);
          return {
            student: st,
            payments: parsedPayments.slice(0, 5),
            remaining: remainingSessionsOf(st, parsedPayments),
            bookedHours: bookedHoursOf(upcoming.map(parseClass)),
          };
        }, ({ student: st, payments: pay, remaining: rem, bookedHours: booked }) => {
          if (!active) return;
          setStudent(st);
          setPayments(pay);
          setRemaining(rem);
          setBookedHours(booked);
          setLoading(false);
        });
      } catch (e) {
        if (active) setError(e.message);
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => { active = false; };
  }, [id]);

  if (loading) return <><PageHeader title="학생 상세" back /><LoadingSpinner /></>;
  if (error) return <><PageHeader title="학생 상세" back /><ErrorMessage variant="page" message={error} /></>;
  if (!student) return null;

  const totalHours = remaining + bookedHours;

  return <>
    <PageHeader title="학생 상세" back action={<Button variant="ghost" className="px-2" onClick={() => navigate(`/students/${id}/edit`)}>수정</Button>} />
    <div className="px-5 pt-5 pb-8 space-y-6">
      <section className="text-center">
        <StudentDetailAvatar studentId={id} name={student.name} gender={student.gender} provided={studentAppProvided} accessRevision={resolvedAccess?.revision} />
        <h1 className="text-2xl font-semibold leading-9">{student.name}</h1>
        <p className="mt-0.5 text-sm leading-[22px] text-muted-foreground">{stripEmoji(student.status)}</p>
      </section>
      <dl className="grid grid-cols-3 gap-3 rounded-xl bg-white p-4 text-center">
        {[['예약 가능', remaining], ['예약된 수업', bookedHours], ['남은 수업', totalHours]].map(([label, value], index) => <div key={label}>
          <dt className="text-xs leading-[18px] text-muted-foreground">{label}</dt>
          <dd className={`mt-1 tabular-nums font-semibold leading-7 ${index === 0 ? 'text-[22px]' : 'text-lg text-muted-foreground'}`}>{formatSessions(value)}시간</dd>
        </div>)}
      </dl>
      <div className={`grid gap-2 ${studentAppProvided ? 'grid-cols-2' : 'grid-cols-1'}`}>
        <Button variant="outline" size="lg" onClick={() => navigate(`/students/${id}/classes`)}>수업 관리</Button>
        {studentAppProvided && <Button variant="outline" size="lg" onClick={() => navigate(`/students/${id}/homework`)}>숙제 관리</Button>}
      </div>
      <StudentAppAccess key={id} studentId={id} onResolved={access => setStudentAppAccess({ studentId: id, authRevision, access })} onChanged={refreshAll} />
      <section className="border-t border-border pt-2">
        <Disclosure open={infoOpen} onToggle={() => setInfoOpen(value => !value)} label="학생 정보" />
        <div className="reveal" data-open={infoOpen}><div><dl className="space-y-4 py-3">
          <InfoRow label="이름" value={student.name} />
          {student.gender && <InfoRow label="성별" value={student.gender === 'male' ? '남성' : '여성'} />}
          {student.phone && <InfoRow label="전화번호" value={<a href={`tel:${student.phone}`}>{student.phone}</a>} />}
          {student.email && <InfoRow label="이메일" value={<a className="break-all" href={`mailto:${student.email}`}>{student.email}</a>} />}
          {student.level && <InfoRow label="레벨" value={student.level} />}
          {student.goal && <InfoRow label="목표" value={student.goal} />}
          {student.memo && <InfoRow label="메모" value={student.memo} />}
        </dl></div></div>
      </section>
      <section>
        <div className="flex min-h-11 items-center justify-between gap-3">
          <h2 className="text-lg font-semibold leading-7">최근 결제</h2>
          <Button variant="ghost" onClick={() => navigate(`/students/${id}/payments`)}>더보기</Button>
        </div>
        <div className="divide-y divide-border">
          {payments.map(payment => <button key={payment.id} className="press flex min-h-[68px] w-full items-start gap-3 py-3 text-left" onClick={() => navigate(`/payments/${payment.id}`)}>
            <div className="min-w-0 flex-1">
              <p className="text-base font-semibold leading-[26px]">{isTimePayment(payment) ? `${formatSessions(payment.sessionCount)}시간 · ` : ''}{formatKRW(paymentDisplayAmount(payment))}</p>
              {isSpecialPayment(payment) && <p className="mt-1 text-sm leading-[22px] text-muted-foreground">{[payment.specialName || '특강', payment.specialDate ? `특강일 ${payment.specialDate.replaceAll('-', '.')}` : null].filter(Boolean).join(' · ')}</p>}
              <p className="mt-1 text-sm leading-[22px] text-muted-foreground">{[payment.paymentDate, payment.paymentMethod].filter(Boolean).join(' · ')}</p>
              <p className="mt-1 text-xs leading-[18px] text-muted-foreground">{stripEmoji(payment.paymentStatus)}</p>
              {payment.unpaid > 0 && <p className="mt-1 text-xs text-destructive">미수금 {formatKRW(payment.unpaid)}</p>}
              {payment.refundAmount > 0 && <p className="mt-1 text-xs text-muted-foreground">환불 −{formatKRW(payment.refundAmount)}{isTimePayment(payment) && refundSessions(payment) > 0 && ` · ${formatSessions(refundSessions(payment))}시간`}</p>}
            </div><CaretRightIcon className="mt-1.5 shrink-0" size={18} weight="bold" aria-hidden />
          </button>)}
          {!payments.length && <p className="py-5 text-center text-sm text-muted-foreground">결제 내역이 없어요</p>}
        </div>
      </section>
    </div>
  </>;
}

function StudentAppAccess({ studentId, onResolved, onChanged }) {
  const authRevision = useSyncExternalStore(subscribeAuthChanges, getAuthRevision, () => 0);
  const [access, setAccess] = useState(null);
  const [verified, setVerified] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const active = useRef(false);
  const updateController = useRef(null);
  const callbacks = useRef({ onResolved, onChanged });
  callbacks.current = { onResolved, onChanged };
  const busy = useRef(false);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; updateController.current?.abort(); };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const bearer = getToken();
    const current = () => active.current && !controller.signal.aborted && bearer === getToken() && authRevision === getAuthRevision();
    updateController.current?.abort(); busy.current = false; setSaving(false);
    setLoading(true); setError(''); setVerified(false); callbacks.current.onResolved?.(null);
    getStudentAppAccess(studentId, { signal: controller.signal })
      .then(result => { if (current()) { setAccess(result); setVerified(true); callbacks.current.onResolved?.(result); } })
      .catch(cause => {
        if (!current()) return;
        if (cause.currentAccess) { setAccess(cause.currentAccess); setVerified(true); callbacks.current.onResolved?.(cause.currentAccess); }
        setError(cause.message || '학생앱 제공 상태를 확인하지 못했어요.');
      })
      .finally(() => { if (current()) setLoading(false); });
    return () => controller.abort();
  }, [studentId, attempt, authRevision]);

  async function saveAccess(update) {
    if (!access || !verified || loading || busy.current) return;
    busy.current = true;
    const bearer = getToken();
    const controller = new AbortController();
    updateController.current = controller;
    setSaving(true); setError('');
    try {
      const result = await updateStudentAppAccess(studentId, update, { signal: controller.signal });
      if (!active.current || controller.signal.aborted || bearer !== getToken() || authRevision !== getAuthRevision()) return;
      setAccess(result); setVerified(true); callbacks.current.onResolved?.(result);
      if (result.sync.ready) {
        toast.success(result.allowed ? '학생앱과 숙제 관리를 켰어요.' : '학생앱과 숙제 관리를 껐어요.');
        await callbacks.current.onChanged?.();
      } else setError('숙제 관리 설정을 아직 확인하지 못했어요. 아래에서 변경 결과를 확인해 주세요.');
    } catch (cause) {
      if (!active.current || controller.signal.aborted || bearer !== getToken() || authRevision !== getAuthRevision()) return;
      if (cause.currentAccess) {
        setAccess(cause.currentAccess); setVerified(true); callbacks.current.onResolved?.(cause.currentAccess);
      } else { setVerified(false); callbacks.current.onResolved?.(null); }
      if (cause.status === 409) {
        setError('제공 상태를 다시 확인해야 해요. 최신 상태를 확인한 뒤 변경해 주세요.');
      } else setError(cause.message || '제공 상태를 변경하지 못했어요. 최신 상태를 다시 확인해 주세요.');
    } finally {
      busy.current = false;
      if (active.current && !controller.signal.aborted && bearer === getToken() && authRevision === getAuthRevision()) setSaving(false);
    }
  }

  function changeAccess(allowed) {
    if (!access || allowed === access.allowed || (allowed && !access.sync.ready)) return;
    saveAccess({ allowed, expectedRevision: access.revision });
  }

  const pending = access && ['processing', 'unknown'].includes(access.sync.state);
  const canRecover = verified && access && !access.sync.ready && (pending
    ? typeof access.sync.pendingAllowed === 'boolean' && Number.isSafeInteger(access.sync.expectedRevision)
    : ['failed', 'out_of_sync'].includes(access.sync.state));
  function recoverAccess() {
    if (!canRecover) return;
    saveAccess(pending ? { allowed: access.sync.pendingAllowed, expectedRevision: access.sync.expectedRevision }
      : { allowed: access.allowed, expectedRevision: access.revision });
  }

  return <section className="space-y-2">
    <div className="flex min-h-11 items-center justify-between gap-3">
      <label htmlFor={`student-app-provision-${studentId}`} className="flex min-h-11 flex-1 items-center text-base font-semibold" style={{ color: TEXT_PRIMARY }}>학생앱 제공</label>
      <Switch id={`student-app-provision-${studentId}`} aria-label="학생앱 제공" aria-describedby={`student-app-provision-${studentId}-description`} checked={access?.allowed === true} disabled={loading || saving || !verified || (!access?.sync.ready && !access?.allowed)} onCheckedChange={changeAccess} />
    </div>

    <p id={`student-app-provision-${studentId}-description`} className={loading || saving || !verified || !access?.sync.ready ? "text-sm min-h-5" : "sr-only"} role="status" style={{ color: TEXT_SECONDARY }}>{loading ? '제공 상태 확인 중…' : saving ? '변경 사항 저장 중…' : !verified ? '최신 상태 확인 필요' : !access?.sync.ready ? '숙제 관리 설정 확인 필요' : access?.allowed ? '제공 중' : '제공 안 함'}</p>
    {canRecover && <Button variant="outline" loading={saving} onClick={recoverAccess}>{pending ? '변경 결과 확인' : '설정 다시 시도'}</Button>}
    {error && <ErrorMessage message={error} onRetry={() => setAttempt(value => value + 1)} />}
  </section>;
}

function InfoRow({ label, value }) {
  return <div className="grid grid-cols-[88px_minmax(0,1fr)] gap-3 text-sm leading-[22px]"><dt className="text-muted-foreground">{label}</dt><dd className="break-words">{value}</dd></div>;
}

function Disclosure({ open, onToggle, label }) {
  return <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-h-11 w-full items-center justify-between gap-3 text-left">
    <span className="text-lg font-semibold leading-7">{label}</span><CaretDownIcon size={20} weight="bold" className="shrink-0 text-muted-foreground transition-transform" style={{ transform: open ? 'rotate(180deg)' : undefined }} aria-hidden />
  </button>;
}
