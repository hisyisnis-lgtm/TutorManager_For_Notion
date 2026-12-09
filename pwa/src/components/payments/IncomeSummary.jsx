import {
  useState,
  useMemo,
  forwardRef,
  useImperativeHandle } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '../shadcn/dialog';
import { useCachedResource } from '../../hooks/useCachedResource.js';
import { useData } from '../../context/DataContext.jsx';
import { queryAll } from '../../api/notionClient.js';
import { CLASSES_DB,
  parseClass } from '../../api/classes.js';
import { PAYMENTS_DB, parsePayment, isSpecialPayment } from '../../api/payments.js';
import { formatKRW, formatManwon,
  getMonthStart,
  getMonthEnd,
  getTodayStart } from '../../utils/dateUtils.js';
import { stripEmoji } from '../../utils/stringUtils.js';
import { BG_SECTION_ALT, TEXT_PRIMARY, TEXT_SECONDARY, TEXT_TERTIARY } from '../../constants/theme.js';
import { calculatePaymentForecast, FORECAST_DAY_MS,
  FORECAST_LESSON_HISTORY_DAYS, FORECAST_PAYMENT_HISTORY_DAYS } from './paymentForecast.js';

const netPaid = (p) => (p.actualAmount || 0) - (p.refundAmount || 0);
const EMPTY_FORECAST = [];

/**
 * 수입 현황 카드 + 예상 결제 수익 상세 모달.
 * 결제 탭(PaymentsPage)에서 사용. 마운트 시 자체적으로 데이터를 로드하고,
 * ref.reload()로 외부(PullToRefresh)에서 새로고침을 트리거할 수 있다.
 */
const IncomeSummary = forwardRef(function IncomeSummary({ paymentsResource } = {}, ref) {
  const {
    studentNameMap, classTypeMap, students, remainingByStudent, studentsReady, classTypesReady, paymentsReady, refreshError,
  } = useData();

  // 이번 달 결제 요약 — 캐시(기억+갱신).
  const ownMonthRes = useCachedResource(paymentsResource ? null : 'payments:monthSummary', async () => {
    const monthStart = getMonthStart();
    const monthEnd = getMonthEnd();
    // 월 단위 집계는 queryAll 필수 — queryPage 단발 100건은 결제 100건 초과 월에 매출 과소 표시
    const results = await queryAll(PAYMENTS_DB, { and: [
      { property: '결제일', date: { on_or_after: monthStart } },
      { property: '결제일', date: { on_or_before: monthEnd } },
    ] });
    return (results ?? []).map(parsePayment);
  });
  // 차트의 최근 6개월 조회가 이번 달도 포함하므로 같은 응답을 월 합계에 재사용한다.
  const monthRes = paymentsResource ?? ownMonthRes;
  const monthStart = Date.parse(getMonthStart());
  const nextMonthStart = Date.parse(getMonthEnd()) + 1000;
  const todayStart = getTodayStart();
  const today = Date.parse(todayStart);
  const [year, month] = todayStart.slice(0, 7).split('-').map(Number);
  const forecastEnd = Date.UTC(year, month + 1, 1, -9);
  const monthPayments = paymentsResource ? (monthRes.data ?? []).filter((payment) => {
    if (!payment.paymentDate) return false;
    const paymentDate = /^\d{4}-\d{2}-\d{2}$/.test(payment.paymentDate)
      ? `${payment.paymentDate}T00:00:00+09:00` : payment.paymentDate;
    const timestamp = Date.parse(paymentDate);
    return timestamp >= monthStart && timestamp < nextMonthStart;
  }) : monthRes.data ?? [];
  const monthLoading = monthRes.loading || (monthRes.data == null && !monthRes.error);
  const monthError = monthRes.data == null && !!monthRes.error;

  const hasActiveStudents = students.some((student) => student.status === '🟢 수강중');
  const forecastReady = studentsReady && classTypesReady && (!hasActiveStudents || paymentsReady);
  // 계산 결과 대신 입력을 캐시해 학생 상태·수업 유형 변경도 최신 데이터로 다시 분류한다.
  // 학생을 먼저 확인하면 유형 조회와 예측 입력 조회를 함께 진행할 수 있다.
  const forecastRes = useCachedResource(studentsReady && hasActiveStudents
    ? `payments:forecastInputs:v2:${todayStart.slice(0, 10)}` : null, async () => {
    const [paymentsData, futureClassData] = await Promise.all([
      queryAll(PAYMENTS_DB, {
        property: '결제일', date: { on_or_after: new Date(today - FORECAST_PAYMENT_HISTORY_DAYS * FORECAST_DAY_MS).toISOString() },
      }),
      queryAll(CLASSES_DB, {
        property: '수업 일시', date: { on_or_after: new Date(today - FORECAST_LESSON_HISTORY_DAYS * FORECAST_DAY_MS).toISOString() },
      }),
    ]);
    return {
      payments: paymentsData.map(parsePayment),
      classes: futureClassData.map(parseClass),
    };
  });

  const forecastError = (!forecastReady && !!refreshError) || (hasActiveStudents && !forecastRes.data && !!forecastRes.error);
  const showForecastLoading = !forecastError && (!forecastReady || (hasActiveStudents && !forecastRes.data));
  const forecastBreakdown = useMemo(() => {
    if (!forecastReady || !hasActiveStudents || !forecastRes.data) return EMPTY_FORECAST;
    return calculatePaymentForecast({
      students, classTypeMap, remainingByStudent, ...forecastRes.data, today, nextMonth: nextMonthStart, end: forecastEnd,
    });
  }, [forecastReady, hasActiveStudents, forecastRes.data, students, classTypeMap, remainingByStudent, today, nextMonthStart, forecastEnd]);
  const forecastThisMonth = forecastBreakdown.reduce((sum, row) => row.bucket === 'thisMonth' ? sum + row.expectedAmount : sum, 0);
  const forecastNextMonth = forecastBreakdown.reduce((sum, row) => row.bucket === 'nextMonth' ? sum + row.expectedAmount : sum, 0);
  const showThisMonthLoading = showForecastLoading || monthLoading;
  const [breakdownModalOpen, setBreakdownModalOpen] = useState(false);
  const [breakdownBucket, setBreakdownBucket] = useState(null); // 'thisMonth' | 'nextMonth'

  // PullToRefresh 등 외부에서 새로고침 트리거
  useImperativeHandle(ref, () => ({
    reload: () => Promise.all([...(paymentsResource ? [] : [monthRes.refresh()]), forecastRes.refresh()]),
  }));

  const confirmedAmount = monthPayments.reduce((sum, payment) => sum + netPaid(payment), 0);
  const forecastRows = forecastBreakdown.filter(entry => entry.bucket === breakdownBucket);
  const forecastAmount = breakdownBucket === 'thisMonth' ? forecastThisMonth : forecastNextMonth;
  const modalTotal = breakdownBucket === 'thisMonth' ? confirmedAmount + forecastAmount : forecastAmount;
  const openBreakdown = bucket => { setBreakdownBucket(bucket); setBreakdownModalOpen(true); };
  const summary = [
    { label: '이번 달 결제 수입', value: monthLoading ? '확인 중…' : monthError ? '확인 실패 · 새로고침' : formatManwon(confirmedAmount), disabled: monthLoading || monthError, bucket: 'thisMonth' },
    { label: '예상 이번 달', value: showThisMonthLoading ? '확인 중…' : forecastError || monthError ? '계산 실패 · 새로고침' : formatManwon(confirmedAmount + forecastThisMonth), disabled: showThisMonthLoading || monthError, bucket: 'thisMonth' },
    { label: '예상 다음 달', value: showForecastLoading ? '확인 중…' : forecastError ? '계산 실패 · 새로고침' : formatManwon(forecastNextMonth), disabled: showForecastLoading, bucket: 'nextMonth' },
  ];

  return <>
    <section className="mx-5 mt-6 grid grid-cols-3 gap-2 rounded-xl bg-white px-3 py-4" aria-label="수입 현황">
      {summary.map((item, index) => <button key={item.label} type="button" disabled={item.disabled} onClick={() => openBreakdown(item.bucket)} className="flex min-h-[72px] min-w-0 flex-col items-center justify-center gap-2 text-center">
        <span className="text-xs leading-[18px]" style={{ color: TEXT_TERTIARY }}>{item.label}</span>
        <span className={'break-keep font-semibold leading-7 tabular-nums ' + (index ? 'text-lg' : 'text-2xl')} style={{ color: index ? TEXT_SECONDARY : TEXT_PRIMARY }}>{item.value}</span>
      </button>)}
    </section>

    <Dialog open={breakdownModalOpen} onOpenChange={setBreakdownModalOpen}>
      <DialogContent className="flex max-h-[85dvh] w-[92vw] max-w-[480px] flex-col gap-5 overflow-hidden bg-white p-6">
        <DialogHeader className="shrink-0">
          <DialogTitle>{breakdownBucket === 'thisMonth' ? '예상 이번 달 상세' : '예상 다음 달 상세'}</DialogTitle>
          <DialogDescription className="sr-only">예상 결제 수익의 학생별 내역입니다.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className={'mb-6 grid gap-2 rounded-xl px-3 py-4 text-center ' + (breakdownBucket === 'thisMonth' ? 'grid-cols-3' : 'grid-cols-1')} style={{ background: BG_SECTION_ALT }}>
            <div><p className="text-xs leading-[18px]" style={{ color: TEXT_SECONDARY }}>{breakdownBucket === 'thisMonth' ? '이번 달 총 예상' : '다음 달 예상'}</p><p className="mt-2 text-xl font-semibold tabular-nums">{formatManwon(modalTotal)}</p></div>
            {breakdownBucket === 'thisMonth' && <><div><p className="text-xs leading-[18px]" style={{ color: TEXT_SECONDARY }}>확정 결제</p><p className="mt-2 text-base font-semibold tabular-nums">{formatManwon(confirmedAmount)}</p></div><div><p className="text-xs leading-[18px]" style={{ color: TEXT_SECONDARY }}>예상 추가</p><p className="mt-2 text-base font-semibold tabular-nums">+{formatManwon(forecastAmount)}</p></div></>}
          </div>
          {breakdownBucket === 'thisMonth' && <section className="mb-6">
            <h3 className="mb-2 text-lg font-semibold">확정 결제 · {monthPayments.length}건</h3>
            {monthPayments.length ? <div className="divide-y divide-gray-200">{[...monthPayments].filter(payment => payment.paymentDate).sort((a, b) => (b.paymentDate || '').localeCompare(a.paymentDate || '')).map(payment => {
              const names = payment.studentIds?.map(id => studentNameMap[id]).filter(Boolean).join(', ') || payment.guestName || payment.note || '학생 없음';
              const special = isSpecialPayment(payment);
              const classTitle = stripEmoji(special ? payment.specialName || '결제 항목' : classTypeMap[payment.classTypeId]?.title || '');
              return <div key={payment.id} className="py-3">
                <div className="flex items-start justify-between gap-3"><p className="min-w-0 text-base font-semibold">{stripEmoji(names)}</p><span className="shrink-0 text-sm font-semibold tabular-nums">{formatKRW(netPaid(payment))}</span></div>
                <p className="mt-1 text-xs leading-[18px]" style={{ color: TEXT_SECONDARY }}>결제일 {payment.paymentDate?.replaceAll('-', '.')}{classTitle ? ' · ' + classTitle : ''}</p>
                {special && payment.specialDate && <p className="mt-1 text-xs leading-[18px]" style={{ color: TEXT_SECONDARY }}>항목 일자 {payment.specialDate.replaceAll('-', '.')}</p>}
              </div>;
            })}</div> : <p className="py-4 text-center text-sm" style={{ color: TEXT_SECONDARY }}>확정된 결제가 없어요</p>}
          </section>}
          <section>
            <h3 className="mb-2 text-lg font-semibold">예상 추가 · {forecastRows.length}건</h3>
            {forecastRows.length ? <div className="divide-y divide-gray-200">{forecastRows.map(entry => <div key={entry.studentId + '-' + entry.expectedDateRaw} className="py-3">
              <div className="flex items-start justify-between gap-3"><p className="min-w-0 text-base font-semibold">{entry.studentName}</p><span className="shrink-0 text-sm font-semibold tabular-nums">{formatKRW(entry.expectedAmount)}</span></div>
              <p className="mt-1 text-xs leading-[18px]" style={{ color: TEXT_SECONDARY }}>예상일 {entry.expectedStr}{entry.basis ? ' · ' + entry.basis : ''}</p>
            </div>)}</div> : <p className="py-4 text-center text-sm" style={{ color: TEXT_SECONDARY }}>예상되는 결제가 없어요</p>}
          </section>
        </div>
      </DialogContent>
    </Dialog>
  </>;
});

export default IncomeSummary;
