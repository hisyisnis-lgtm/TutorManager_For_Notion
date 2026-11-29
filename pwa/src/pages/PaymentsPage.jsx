import React, { useState, useEffect, useMemo, useRef } from 'react';
import { toast } from 'sonner';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '../components/shadcn/button';
import SearchInput from '../components/ui/SearchInput.jsx';
import AppIcon from '../components/ui/AppIcon.jsx';
import SelectField from '../components/ui/SelectField.jsx';
import { useCachedResource } from '../hooks/useCachedResource.js';
import { ReceiptIcon, PlusIcon } from '@phosphor-icons/react';
import PageHeader from '../components/layout/PageHeader.jsx';
import LoadingSpinner from '../components/ui/LoadingSpinner.jsx';
import ErrorMessage from '../components/ui/ErrorMessage.jsx';
import EmptyState from '../components/ui/EmptyState.jsx';
import LoadMoreButton from '../components/ui/LoadMoreButton.jsx';
import { fetchPaymentsPage, parsePayment, PAYMENTS_DB } from '../api/payments.js';
import PaymentCard from '../components/payments/PaymentCard.jsx';
import PaymentKindSheet from '../components/payments/PaymentKindChoice.jsx';
import { queryAll } from '../api/notionClient.js';
import { KST } from '../utils/dateUtils.js';
import { stripEmoji } from '../utils/stringUtils.js';
import { useData } from '../context/DataContext.jsx';
import PullToRefresh from '../components/ui/PullToRefresh.jsx';
import PaymentTrendChart from '../components/payments/PaymentTrendChart.jsx';
import IncomeSummary from '../components/payments/IncomeSummary.jsx';
import { BORDER_NEUTRAL } from '../constants/theme.js';
import { ABOVE_BOTTOM_NAV, FAB_EXTRA_PB } from '../constants/styles.js';

export default function PaymentsPage() {
  const navigate = useNavigate();
  const [choosingKind, setChoosingKind] = useState(false);
  const addPaymentRef = useRef(null);
  const { students, studentsReady, classTypes, studentNameMap, classTypeMap } = useData();
  const [nameInput, setNameInput] = useState('');
  const [searchText, setSearchText] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [studentFilter, setStudentFilter] = useState('');
  const [classTypeFilter, setClassTypeFilter] = useState('');
  const incomeRef = useRef(null);
  useEffect(() => {
    const timeout = setTimeout(() => setSearchText(studentFilter ? '' : nameInput.trim()), 300);
    return () => clearTimeout(timeout);
  }, [nameInput, studentFilter]);
  const search = studentFilter ? '' : searchText;
  const matchingStudentIds = useMemo(() => search
    ? students.filter(student => student.name.toLocaleLowerCase().includes(search.toLocaleLowerCase())).map(student => student.id).sort()
    : [], [students, search]);
  const awaitingStudents = !!search && studentsReady === false;

  // 결제 목록: 필터 조합별 첫 페이지 캐시(기억+갱신) + "더 보기" 라이브 이어붙임.
  const listKey = awaitingStudents ? null : `payments:list:search:${JSON.stringify([studentFilter, classTypeFilter, search, matchingStudentIds])}`;
  const currentListKey = useRef(listKey);
  currentListKey.current = listKey;
  const moreRequest = useRef(0);
  const listRes = useCachedResource(listKey, async () => {
    const data = await fetchPaymentsPage({
      studentId: studentFilter || undefined,
      classTypeId: classTypeFilter || undefined,
      search: search || undefined,
      matchingStudentIds,
      cursor: null,
    });
    return {
      payments: data.results.map(parsePayment),
      hasMore: data.has_more,
      nextCursor: data.next_cursor,
    };
  });

  const [extra, setExtra] = useState([]);
  const [pageCursor, setPageCursor] = useState(undefined);
  const [pageHasMore, setPageHasMore] = useState(undefined);
  const [loadingMore, setLoadingMore] = useState(false);
  const [extraKey, setExtraKey] = useState(null);

  useEffect(() => {
    const requests = moreRequest;
    requests.current++;
    setExtra([]);
    setExtraKey(listKey);
    setPageCursor(undefined);
    setPageHasMore(undefined);
    setLoadingMore(false);
    return () => { requests.current++; };
  }, [listKey]);

  const payments = useMemo(() => [...(listRes.data?.payments ?? []), ...(extraKey === listKey ? extra : [])], [listRes.data, extra, extraKey, listKey]);
  const hasMore = (extraKey === listKey ? pageHasMore : undefined) ?? listRes.data?.hasMore ?? false;
  const nextCursor = (extraKey === listKey ? pageCursor : undefined) ?? listRes.data?.nextCursor ?? null;
  const loading = awaitingStudents || listRes.loading;
  const error = awaitingStudents ? null : listRes.error;

  const loadMore = async () => {
    if (!nextCursor || loadingMore || !listKey) return;
    const requestKey = listKey, request = ++moreRequest.current;
    const current = () => currentListKey.current === requestKey && moreRequest.current === request;
    setLoadingMore(true);
    try {
      const data = await fetchPaymentsPage({
        studentId: studentFilter || undefined,
        classTypeId: classTypeFilter || undefined,
        search: search || undefined,
        matchingStudentIds,
        cursor: nextCursor,
      });
      if (!current()) return;
      setExtra((prev) => [...prev, ...data.results.map(parsePayment)]);
      setPageHasMore(data.has_more);
      setPageCursor(data.next_cursor);
    } catch (e) {
      if (current()) toast.error(e.message);
    } finally {
      if (current()) setLoadingMore(false);
    }
  };

  // 차트용 최근 6개월 결제 — 캐시(학생 필터와 무관, client-side에서 필터 적용).
  const trendRes = useCachedResource('payments:trend', async () => {
    const todayKstStr = new Date().toLocaleDateString('en-CA', { timeZone: KST });
    const [y, m] = todayKstStr.split('-').map(Number);
    // 5개월 전 1일 KST → on_or_after
    const start = new Date(y, m - 1 - 5, 1);
    const startStr = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-01T00:00:00+09:00`;
    const results = await queryAll(
      PAYMENTS_DB,
      { property: '결제일', date: { on_or_after: startStr } },
      [{ property: '결제일', direction: 'descending' }],
    );
    return results.map(parsePayment);
  });
  const trendPayments = trendRes.data ?? [];
  const trendLoading = trendRes.loading;

  const sortByDate = (arr) =>
    [...arr].sort((a, b) => {
      if (!a.paymentDate && !b.paymentDate) return 0;
      if (!a.paymentDate) return 1;
      if (!b.paymentDate) return -1;
      return b.paymentDate.localeCompare(a.paymentDate);
    });

  const filtered = sortByDate(payments);

  const handleRefresh = async () => {
    moreRequest.current++;
    setLoadingMore(false);
    setExtra([]);
    setPageCursor(undefined);
    setPageHasMore(undefined);
    await Promise.all([listRes.refresh(), trendRes.refresh(), incomeRef.current?.reload()]);
  };

  return (
    <PullToRefresh onRefresh={handleRefresh}>
      <PageHeader title="결제 내역" back action={<Button asChild variant="ghost" size="icon" aria-label="설정"><Link to="/settings"><AppIcon name="settings" size={24} tone="muted" /></Link></Button>} />

      {/* 수입 현황 (이번 달 결제 수입 · 예상 수익) */}
      <IncomeSummary ref={incomeRef} paymentsResource={trendRes} />

      {/* 최근 6개월 결제 추이 */}
      <div className="px-5 pt-6">
        <PaymentTrendChart
          payments={trendPayments}
          studentFilter={studentFilter}
          loading={trendLoading}
        />
      </div>


      <div className="px-5 pt-6 space-y-3">
        {/* 이름·결제 항목명 직접 검색과 기존 학생 선택을 함께 제공한다. */}
        <div className="relative" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setSearchFocused(false); }}>
          <SearchInput
            placeholder="이름·결제 항목명 검색"
            value={nameInput}
            onFocus={() => setSearchFocused(true)}
            onKeyDown={event => { if (event.key === 'Escape') setSearchFocused(false); }}
            onChange={(e) => {
              setNameInput(e.target.value);
              setStudentFilter('');
              if (!e.target.value.trim()) setSearchText('');
            }}
          />
          {searchFocused && nameInput.trim() && !studentFilter && (
            (() => {
              const suggestions = students.filter((s) => s.name.toLocaleLowerCase().includes(nameInput.trim().toLocaleLowerCase()));
              return suggestions.length > 0 ? (
                <div className="absolute top-full left-0 right-0 z-10 bg-white rounded-xl shadow-[shadow:var(--shadow-modal)] mt-1 overflow-hidden">
                  {suggestions.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => { setNameInput(s.name); setSearchText(''); setStudentFilter(s.id); setSearchFocused(false); }}
                      className="w-full flex min-h-11 items-center justify-between px-4 py-2.5 text-sm text-gray-800 hover:bg-gray-50 active:bg-gray-100"
                    >
                      <span className="font-semibold">{s.name}</span>
                      <span className="text-xs text-gray-500">{stripEmoji(s.status)}</span>
                    </button>
                  ))}
                </div>
              ) : null;
            })()
          )}
        </div>

        {/* 수업 종류 필터 */}
        <SelectField
          value={classTypeFilter || undefined}
          onChange={(v) => setClassTypeFilter(v || '')}
          placeholder="수업 종류 전체"
          allowClear
          options={classTypes.map((ct) => ({ value: ct.id, label: ct.title }))}
        />
      </div>

      {loading && <LoadingSpinner />}
      {error && <ErrorMessage message={error} onRetry={listRes.refresh} />}

      {!loading && !error && (
        <>
          {filtered.length === 0 ? (
            <EmptyState icon={<ReceiptIcon size={44} weight="thin" style={{ color: BORDER_NEUTRAL }} />} title={search || studentFilter ? '검색 결과가 없어요' : '결제 내역이 없습니다'} description={search || studentFilter ? '다른 이름이나 결제 항목명으로 검색해 보세요.' : undefined} />
          ) : (
            <ul className="mx-5 mt-6 rounded-xl bg-white" style={{ marginBottom: hasMore ? 12 : FAB_EXTRA_PB }}>
              {filtered.map((p) => (
                <PaymentCard
                  key={p.id}
                  payment={p}
                  studentNameMap={studentNameMap}
                  classTypeMap={classTypeMap}
                />
              ))}
            </ul>
          )}
          {hasMore && (
            <div className="px-4" style={{ paddingBottom: FAB_EXTRA_PB }}>
              <LoadMoreButton onClick={loadMore} loading={loadingMore} />
            </div>
          )}
        </>
      )}

      {/* 결제 추가 — 수업 캘린더·숙제 관리와 같은 원형 FAB(브랜드 채움).
          ⛔ 헤더 '+ 결제 입력' 채움 버튼으로 되돌리지 말 것(2026-08-27 사용자 지시) */}
      <div
        style={{
          position: 'fixed', right: 16,
          bottom: `calc(${ABOVE_BOTTOM_NAV} + 16px)`,
          zIndex: 40,
        }}
      >
          <Button
            ref={addPaymentRef}
            size="icon"
            aria-label="결제 추가"
            aria-haspopup="dialog"
            aria-expanded={choosingKind}
            onClick={() => setChoosingKind(true)}
            className="h-14 w-14 rounded-full shadow-[shadow:var(--shadow-brand-button)]"
          >
            {/* 2026-08-27 사용자 선택. ⛔ 영수증(그냥 '문서'로 읽힘)·₩(하단탭 결제와 겹침) 재제안 금지.
                phosphor엔 CalendarPlus 같은 '돈+plus' 아이콘이 없어 결제 수단으로 뜻을 세운다. */}
            <PlusIcon weight="bold" size={24} />
          </Button>
      </div>
      <PaymentKindSheet open={choosingKind} onOpenChange={setChoosingKind} returnFocusRef={addPaymentRef} onSelect={paymentKind => {
        setChoosingKind(false);
        navigate('/payments/new', { state: { paymentKind } });
      }} />
    </PullToRefresh>
  );
}
