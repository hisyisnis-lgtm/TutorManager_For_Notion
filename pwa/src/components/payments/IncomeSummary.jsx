import {
  useState,
  useEffect,
  forwardRef,
  useImperativeHandle } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '../shadcn/dialog';
import { useCachedResource } from '../../hooks/useCachedResource.js';
import { useData } from '../../context/DataContext.jsx';
import { queryPage,
  queryAll } from '../../api/notionClient.js';
import { CLASSES_DB,
  parseClass } from '../../api/classes.js';
import { PAYMENTS_DB,
  parsePayment,
  isSpecialPayment,
  isTimePayment } from '../../api/payments.js';
import { formatKRW, formatManwon,
  getMonthStart,
  getMonthEnd,
  getTodayStart,
  KST } from '../../utils/dateUtils.js';
import { stripEmoji } from '../../utils/stringUtils.js';
import { isFixedPriceTitle } from '../../utils/classTypeKind.js';
import { BG_SECTION_ALT, TEXT_PRIMARY, TEXT_SECONDARY, TEXT_TERTIARY } from '../../constants/theme.js';

// 순 결제액(매출) = 실제 결제 − 환불. 확정 매출 집계에만 사용.
// ⚠️ forecast(예상 수익)의 기준액(lastPayment.actualAmount)에는 적용하지 않음 — 다음 정기결제 예측 왜곡 방지.
const netPaid = (p) => (p.actualAmount || 0) - (p.refundAmount || 0);

const DAY_MS = 24 * 60 * 60 * 1000;
// 결제 이력이 1건뿐이거나 간격을 못 잡을 때의 폴백 가정: 주 1회 1.5시간.
// 시간당 단가는 고정값(예전 50,000)을 쓰지 않고 **그 학생의 마지막 결제 단가**(2:1·할인·인상 반영)를 쓴다(2026-09-04).
const ASSUMED_WEEKLY_HOURS = 1.5;
const FALLBACK_HOURLY_RATE = 50000; // 단가를 알 수 없는 결제(수업 종류 미연결)에만
// 미리 결제(짧은 간격)는 평균에서 제외하는 기준 — 20일 이하 간격은 미리결제로 보고 제외
const MIN_INTERVAL_DAYS = 20;

// 결제 금액 ÷ (주당 시간 × 시간당 단가) = 몇 주치인지 → 다음 결제까지의 간격(ms)
function estimateIntervalByAmount(amount, hourlyRate) {
  const rate = hourlyRate > 0 ? hourlyRate : FALLBACK_HOURLY_RATE;
  const weeks = amount / (rate * ASSUMED_WEEKLY_HOURS);
  return weeks * 7 * DAY_MS;
}

/**
 * 수입 현황 카드 + 예상 결제 수익 상세 모달.
 * 결제 탭(PaymentsPage)에서 사용. 마운트 시 자체적으로 데이터를 로드하고,
 * ref.reload()로 외부(PullToRefresh)에서 새로고침을 트리거할 수 있다.
 */
const IncomeSummary = forwardRef(function IncomeSummary({ paymentsResource } = {}, ref) {
  const { studentNameMap, classTypeMap, students, classTypes, studentsReady, classTypesReady } = useData();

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
  const monthPayments = paymentsResource ? (monthRes.data ?? []).filter((payment) => {
    if (!payment.paymentDate) return false;
    const paymentDate = /^\d{4}-\d{2}-\d{2}$/.test(payment.paymentDate)
      ? `${payment.paymentDate}T00:00:00+09:00` : payment.paymentDate;
    const timestamp = Date.parse(paymentDate);
    return timestamp >= monthStart && timestamp < nextMonthStart;
  }) : monthRes.data ?? [];
  const monthLoading = monthRes.loading || (monthRes.data == null && !monthRes.error);
  const monthError = monthRes.data == null && !!monthRes.error;

  const forecastReady = studentsReady && classTypesReady;
  const hasActiveStudents = students.some((student) => student.status === '🟢 수강중');
  // 계산 결과 대신 입력을 캐시해 학생 상태·수업 유형 변경도 최신 데이터로 다시 분류한다.
  // 학생을 먼저 확인하면 유형 조회와 예측 입력 조회를 함께 진행할 수 있다.
  const forecastRes = useCachedResource(studentsReady && hasActiveStudents
    ? `payments:forecastInputs:v1:${getTodayStart().slice(0, 10)}` : null, async () => {
    const [paymentsData, futureClassData] = await Promise.all([
      queryPage(PAYMENTS_DB, undefined, [{ property: '결제일', direction: 'descending' }], undefined, 100),
      queryPage(CLASSES_DB, { and: [
        { property: '수업 일시', date: { on_or_after: getTodayStart() } },
        { property: '특이사항', select: { does_not_equal: '🚫 취소' } },
      ] }, [{ property: '수업 일시', direction: 'ascending' }], undefined, 100),
    ]);
    return {
      payments: (paymentsData?.results ?? []).map(parsePayment),
      futureClasses: (futureClassData?.results ?? []).map(parseClass),
    };
  });

  const [forecastThisMonth, setForecastThisMonth] = useState(0);
  const [forecastNextMonth, setForecastNextMonth] = useState(0);
  const [forecastLoading, setForecastLoading] = useState(true);
  const showForecastLoading = !forecastReady || forecastLoading;
  const showThisMonthLoading = showForecastLoading || monthLoading;
  const [forecastError, setForecastError] = useState(false); // 실패를 ₩0 정상값처럼 표시하지 않기
  const [forecastBreakdown, setForecastBreakdown] = useState([]); // 학생별 예상 상세
  const [breakdownModalOpen, setBreakdownModalOpen] = useState(false);
  const [breakdownBucket, setBreakdownBucket] = useState(null); // 'thisMonth' | 'nextMonth'

  /**
   * 예상 결제 수익 계산 (이번 달·다음 달)
   * - 학생별 마지막 결제 금액을 다음 결제 금액으로 가정
   * - 반복 결제 간격(intervalMs) 추정:
   *   1) 결제 2건+ → 과거 결제 간격 중 20일 초과만 평균 (미리 몰아서 결제한 짧은 간격 제외)
   *      └ 20일 초과 간격이 하나도 없으면(항상 미리 몰아서 결제) 예상에서 제외 (시간부족 뱃지 있으면 예외)
   *   2) 결제 1건 → 금액 기반 간격 (주당 75,000원 기준, 결제액만큼 수업기간이 늘어난다는 가정)
   * - 첫 예상일: 시간부족(sessionShortage) 뱃지가 있으면 그 수업일, 없으면 마지막 결제일 + 간격
   * - 첫 예상일부터 intervalMs씩 반복(occurrence) 투영 → 이번 달·다음 달 구간에 떨어지는 결제를 모두 가산
   *   (월납 학생이 이번 달·다음 달 양쪽에 반영됨 — 학생당 한 주기만 보던 한계 해소)
   * - 이번 달에 이미 정기 결제한 학생은 이번 달 occurrence 제외 (confirmed와 이중 계산 방지)
   */
  const loadForecast = () => {
    setForecastLoading(true);
    try {
      const activeStudents = students.filter((s) => s.status === '🟢 수강중');
      if (activeStudents.length === 0) {
        setForecastThisMonth(0);
        setForecastNextMonth(0);
        setForecastBreakdown([]);
        setForecastError(false);
        return;
      }
      const { payments, futureClasses } = forecastRes.data;

      // 학생별 결제 이력 (paymentDate desc 유지) — 원데이클래스 결제는 정기 결제 추정에서 제외
      const paymentsByStudent = new Map();
      for (const pmt of payments) {
        if (!pmt.paymentDate || !isTimePayment(pmt)) continue;
        const ct = classTypeMap[pmt.classTypeId];
        if (isFixedPriceTitle(ct?.title)) continue; // 일회성·체험 결제 제외
        for (const sid of pmt.studentIds) {
          if (!paymentsByStudent.has(sid)) paymentsByStudent.set(sid, []);
          paymentsByStudent.get(sid).push(pmt);
        }
      }

      // 학생별 미래 수업 (datetime asc 유지)
      const futureClassesByStudent = new Map();
      for (const cls of futureClasses) {
        if (!cls.datetime) continue;
        for (const sid of cls.studentIds) {
          if (!futureClassesByStudent.has(sid)) futureClassesByStudent.set(sid, []);
          futureClassesByStudent.get(sid).push(cls);
        }
      }

      const todayKstStr = new Date().toLocaleDateString('en-CA', { timeZone: KST });
      const [tyStr, tmStr] = todayKstStr.split('-');
      const thisYear = parseInt(tyStr, 10);
      const thisMonth = parseInt(tmStr, 10) - 1; // 0-indexed

      // 이번 달에 이미 정기 결제한 학생 — 이번 달 예상(forecast)에서 제외 (원데이클래스 결제는 제외 판단에서 빼고 정기 결제만)
      const paidThisMonthIds = new Set();
      for (const pmt of payments) {
        if (!pmt.paymentDate || !isTimePayment(pmt)) continue;
        const ct = classTypeMap[pmt.classTypeId];
        if (isFixedPriceTitle(ct?.title)) continue;
        const py = parseInt(new Date(pmt.paymentDate).toLocaleString('en-CA', { timeZone: KST, year: 'numeric' }), 10);
        const pm = parseInt(new Date(pmt.paymentDate).toLocaleString('en-CA', { timeZone: KST, month: '2-digit' }), 10) - 1;
        if (py === thisYear && pm === thisMonth) {
          pmt.studentIds.forEach((sid) => paidThisMonthIds.add(sid));
        }
      }

      let thisMonthTotal = 0;
      let nextMonthTotal = 0;

      // 모달용 학생별 상세 (이번 달/다음 달 카운트된 항목만, 예상일 asc)
      const breakdownEntries = [];

      for (const student of activeStudents) {
        const studentPayments = paymentsByStudent.get(student.id) ?? [];
        if (studentPayments.length === 0) continue;          // 결제 이력 없음
        const lastPayment = studentPayments[0];
        const expectedAmount = lastPayment.actualAmount || 0;
        // 학생이 실제로 내는 시간당 금액(할인 반영). 폴백 간격 추정에만 쓴다.
        const paidHourlyRate = (lastPayment.unitPrice || 0) * (1 - (lastPayment.discountRate || 0) / 100);
        if (expectedAmount <= 0) continue;                    // 마지막 결제 금액 0
        if (!lastPayment.paymentDate) continue;               // 결제일 없음
        const lastPaymentDate = new Date(lastPayment.paymentDate);
        const lastPaymentStr = lastPaymentDate.toLocaleDateString('ko-KR', { timeZone: KST });

        const studentFuture = futureClassesByStudent.get(student.id) ?? [];
        const firstShortage = studentFuture.find((c) => c.sessionShortage);

        // 1) 반복 결제 간격(intervalMs) 추정
        let intervalMs = null;
        let basis;
        if (studentPayments.length >= 2) {
          // 연속 결제 간격 중 20일 초과만 모아서 평균 (미리 몰아서 결제한 짧은 간격 제외)
          const longIntervals = [];
          for (let i = 0; i < studentPayments.length - 1; i++) {
            const cur = studentPayments[i].paymentDate;
            const prev = studentPayments[i + 1].paymentDate;
            if (!cur || !prev) continue;
            const days = (new Date(cur).getTime() - new Date(prev).getTime()) / DAY_MS;
            if (days > MIN_INTERVAL_DAYS) longIntervals.push(days);
          }
          if (longIntervals.length > 0) {
            const avgDays = longIntervals.reduce((s, d) => s + d, 0) / longIntervals.length;
            intervalMs = avgDays * DAY_MS;
            basis = `평균간격(${Math.round(avgDays)}일·${longIntervals.length}건)`;
          }
        } else {
          // 결제 1건 → 금액 기반 간격 (결제액만큼 수업기간이 늘어난다는 가정)
          intervalMs = estimateIntervalByAmount(expectedAmount, paidHourlyRate);
          basis = `금액기반(${Math.round(intervalMs / DAY_MS)}일·주${ASSUMED_WEEKLY_HOURS}h 가정)`;
        }

        // 추정 간격을 못 구함 (결제 2건+인데 20일 초과 간격이 하나도 없음 = 항상 미리 몰아서 결제)
        if (intervalMs == null) {
          if (firstShortage) {
            // 시간부족 날짜는 있으니 반복용 간격만 금액 기반으로 폴백
            intervalMs = estimateIntervalByAmount(expectedAmount, paidHourlyRate);
            basis = `금액기반(간격부적합·${Math.round(intervalMs / DAY_MS)}일·주${ASSUMED_WEEKLY_HOURS}h 가정)`;
          } else {
            continue; // 간격이 20일 이하로만 관측 — 정기 결제로 보기 어려움
          }
        }

        // 안전장치: 간격 하한 7일 (러너웨이 루프 방지)
        if (intervalMs < 7 * DAY_MS) intervalMs = 7 * DAY_MS;

        // 첫 예상일: 시간부족 뱃지가 있으면 그 수업일, 없으면 마지막결제 + 간격
        let firstDate;
        if (firstShortage) {
          firstDate = new Date(firstShortage.datetime);
          basis = `시간부족(${firstShortage.datetime.slice(0, 10)})`;
        } else {
          firstDate = new Date(lastPaymentDate.getTime() + intervalMs);
        }

        // 2) 이번 달·다음 달 구간에 떨어지는 결제를 반복(occurrence)으로 모두 가산
        //    → 월납 학생이 이번 달·다음 달 양쪽에 반영됨 (한 주기만 보던 한계 해소)
        const thisMonthIdx = thisYear * 12 + thisMonth; // 다음 달 = thisMonthIdx + 1
        let occ = firstDate;
        for (let guard = 0; guard < 60; guard++) {
          const oy = parseInt(occ.toLocaleString('en-CA', { timeZone: KST, year: 'numeric' }), 10);
          const om = parseInt(occ.toLocaleString('en-CA', { timeZone: KST, month: '2-digit' }), 10) - 1;
          const occIdx = oy * 12 + om;

          if (occIdx > thisMonthIdx + 1) break; // 다음 달 이후 → 종료

          if (occIdx === thisMonthIdx || occIdx === thisMonthIdx + 1) {
            const occStr = occ.toLocaleDateString('ko-KR', { timeZone: KST });
            const isThisMonth = occIdx === thisMonthIdx;
            if (isThisMonth && paidThisMonthIds.has(student.id)) {
              // 이번 달에 이미 정기 결제함 → confirmed에 이미 포함 → forecast 이중 계산 방지(가산하지 않음)
            } else {
              if (isThisMonth) thisMonthTotal += expectedAmount;
              else nextMonthTotal += expectedAmount;
              breakdownEntries.push({
                studentId: student.id,
                studentName: student.name,
                lastPaymentStr,
                expectedDateRaw: occ.toISOString(),
                expectedStr: occStr,
                expectedAmount,
                basis,
                bucket: isThisMonth ? 'thisMonth' : 'nextMonth' });
            }
          }
          occ = new Date(occ.getTime() + intervalMs);
        }
      }

      breakdownEntries.sort((a, b) => a.expectedDateRaw.localeCompare(b.expectedDateRaw));

      setForecastThisMonth(thisMonthTotal);
      setForecastNextMonth(nextMonthTotal);
      setForecastBreakdown(breakdownEntries);
      setForecastError(false);
    } catch (e) {
      console.error('[결제] 예상 결제 수익 계산 오류', e);
      setForecastError(true);
    } finally {
      setForecastLoading(false);
    }
  };

  // 유형 확인 전에는 체험·원데이 결제를 정기 결제로 오분류하지 않는다.
  useEffect(() => {
    if (!forecastReady) return;
    if (!hasActiveStudents || forecastRes.data) {
      loadForecast();
    } else if (forecastRes.error) {
      setForecastError(true);
      setForecastLoading(false);
    } else {
      setForecastLoading(true);
    }
  }, [students, classTypes, forecastReady, hasActiveStudents, forecastRes.data, forecastRes.error]); // eslint-disable-line react-hooks/exhaustive-deps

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
            <h3 className="mb-2 text-lg font-semibold">예상 추가 · {forecastRows.length}명</h3>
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
