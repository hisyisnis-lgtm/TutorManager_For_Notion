import React, { useState, useEffect, useMemo, useRef } from 'react';
import { toast } from 'sonner';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Button } from '../components/shadcn/button';
import SearchInput from '../components/ui/SearchInput.jsx';
import SelectField from '../components/ui/SelectField.jsx';
import { useCachedResource } from '../hooks/useCachedResource.js';
import useClassMonthSchedule from '../hooks/useClassMonthSchedule.js';
import dayjs from 'dayjs';
import { CalendarBlankIcon, PlusIcon, CaretRightIcon } from '@phosphor-icons/react';
import { BORDER_NEUTRAL } from '../constants/theme.js';
import { FAB_EXTRA_PB } from '../constants/styles.js';
import PageHeader from '../components/layout/PageHeader.jsx';
import LoadingSpinner from '../components/ui/LoadingSpinner.jsx';
import ErrorMessage from '../components/ui/ErrorMessage.jsx';
import EmptyState from '../components/ui/EmptyState.jsx';
import LoadMoreButton from '../components/ui/LoadMoreButton.jsx';
import MonthCalendar from '../components/ui/MonthCalendar.jsx';
import { fetchClassesPage, parseClass } from '../api/classes.js';
import { formatTime, formatDuration, KST } from '../utils/dateUtils.js';
import { useData } from '../context/DataContext.jsx';
import PullToRefresh from '../components/ui/PullToRefresh.jsx';
import ClassCard from '../components/classes/ClassCard.jsx';
import ClassCancelledBadge from '../components/classes/ClassCancelledBadge.jsx';
import ClassKindSheet from '../components/classes/ClassKindChoice.jsx';
import MonthRangeFilter, { resolveMonthRange } from '../components/ui/MonthRangeFilter.jsx';
import { stripEmoji } from '../utils/stringUtils.js';
import { isSpecialClassType, isOneOffClassType } from '../utils/classTypeKind.js';
import { ABOVE_BOTTOM_NAV } from '../constants/styles.js';

function getKSTToday() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('ko-KR', {
    timeZone: KST, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const get = (t) => parseInt(parts.find((p) => p.type === t)?.value ?? '0');
  return { year: get('year'), month: get('month') - 1, day: get('day') };
}

function getClassDay(isoString) {
  const parts = new Intl.DateTimeFormat('ko-KR', {
    timeZone: KST, day: 'numeric',
  }).formatToParts(new Date(isoString));
  return parseInt(parts.find((p) => p.type === 'day')?.value ?? '0');
}

const PERIOD_TABS = [
  { key: 'upcoming', label: '예정' },
  { key: 'completed', label: '완료' },
];

function getDateRange(period) {
  if (period === 'completed') return { dateFrom: null, dateTo: null };
  // '예정' 탭: 현재 시각 이후 시작하는 수업만 (CLASS_DB 상태 formula의 "🔵예정" 정의와 동일).
  // getTodayStart()(오늘 00:00)를 쓰면 오늘 이미 끝난 수업도 포함되어 부정확함.
  return { dateFrom: new Date().toISOString(), dateTo: null };
}

export default function ClassesPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [choosingKind, setChoosingKind] = useState(location.state?.openClassKindChoice === true);
  const addClassRef = useRef(null);
  const consumedKindEntry = useRef(null);
  useEffect(() => {
    if (location.state?.openClassKindChoice !== true || consumedKindEntry.current === location.key) return;
    consumedKindEntry.current = location.key;
    setChoosingKind(true);
    const nextState = { ...location.state };
    delete nextState.openClassKindChoice;
    // 이번 진입 의도만 소비해 뒤로가기 때 같은 선택 시트가 자동으로 열리지 않게 한다.
    navigate({ pathname: location.pathname, search: location.search, hash: location.hash }, {
      replace: true, state: Object.keys(nextState).length ? nextState : null,
    });
  }, [location.key, location.pathname, location.search, location.hash, location.state, navigate]);
  const { studentNameMap, studentsReady, classTypeMap, classTypes } = useData();
  const [period, setPeriod] = useState('upcoming');
  const [search, setSearch] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  useEffect(() => {
    const timeout = setTimeout(() => setSearchTerm(search.trim()), 300);
    return () => clearTimeout(timeout);
  }, [search]);
  const matchingStudentIds = useMemo(() => searchTerm
    ? Object.entries(studentNameMap).filter(([, name]) => name.toLocaleLowerCase().includes(searchTerm.toLocaleLowerCase())).map(([id]) => id).sort()
    : undefined, [studentNameMap, searchTerm]);
  const awaitingStudents = Boolean(searchTerm) && studentsReady === false;
  const searchPending = search.trim() !== searchTerm;
  const [classTypeFilter, setClassTypeFilter] = useState('');
  // 날짜 범위 필터 (YYYY-MM-DD). 비어있으면 period 기본값 사용.
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const today = getKSTToday();
  const pad = (n) => String(n).padStart(2, '0');
  const todayStr = `${today.year}-${pad(today.month + 1)}-${pad(today.day)}`;
  // 다른 목록(학생별 수업·결제·수업 일지)과 같은 날짜 범위 필터를 쓴다.
  // 다만 여기 필터는 **서버 쿼리 조건**이라(dateFrom/dateTo → Notion filter) 로드된 데이터에서
  // 연도를 뽑을 수 없다 — 완료 탭 첫 페이지엔 최근 것만 있어 작년이 선택지에서 빠져 버린다.
  // 그래서 연도는 데이터가 아니라 **올해 기준 -2 ~ +1**로 만든다(서비스 시작 2025년 포함).
  const years = useMemo(
    () => Array.from({ length: 4 }, (_, i) => String(today.year - 2 + i)),
    [today.year]
  );
  // dateFrom/dateTo가 단일 출처 — 필터 UI는 그 값을 월 단위로 비춰 보여줄 뿐이다.
  // 안 건드린 기본 표시는 **올해 1~12월**. 전 구간(2024~2027)을 기본으로 두면 년 상자가 둘 다 떠서
  // 375px에서 글자가 잘린다. 다른 해는 시작 년을 바꾸는 순간 종료 년 상자가 따라 나온다.
  const curYear = String(today.year);
  const monthRange = dateFrom || dateTo
    ? { sy: dateFrom.slice(0, 4), sm: dateFrom.slice(5, 7), ey: dateTo.slice(0, 4), em: dateTo.slice(5, 7) }
    : { sy: curYear, sm: '01', ey: curYear, em: '12' };
  const setMonthRange = (r) => {
    const { sy, sm, ey, em } = resolveMonthRange(r, years);
    // 올해 전체를 고른 건 "필터 없음"이다 → 비워서 탭 기본값(예정=지금 이후)으로 되돌린다.
    // 여기서 안 비우면 12월에 잡은 내년 1월 수업이 예정 탭에서 사라진다.
    if (sy === curYear && sm === '01' && ey === curYear && em === '12') {
      setDateFrom(''); setDateTo('');
      return;
    }
    setDateFrom(`${sy}-${sm}-01`);
    setDateTo(dayjs(`${ey}-${em}-01`).endOf('month').format('YYYY-MM-DD'));
  };

  const [calYear, setCalYear] = useState(today.year);
  const [calMonth, setCalMonth] = useState(today.month);
  const [selectedDay, setSelectedDay] = useState(null);

  // ── 수업 목록: 필터 조합별로 첫 페이지를 캐시(기억+갱신) → 재방문 즉시 표시.
  //    "더 보기"로 받은 다음 페이지는 라이브로 이어붙인다(extra). 필터가 바뀌면 리셋.
  const listKey = awaitingStudents ? null : `classes:list:${JSON.stringify([period, dateFrom, dateTo, classTypeFilter, searchTerm, matchingStudentIds])}`;
  const currentListKey = useRef(listKey);
  currentListKey.current = listKey;
  const moreRequest = useRef(0);
  const buildRange = () => {
    const range = getDateRange(period);
    return {
      finalFrom: dateFrom ? `${dateFrom}T00:00:00+09:00` : range.dateFrom,
      finalTo: dateTo ? `${dateTo}T23:59:59+09:00` : range.dateTo,
      completedOnly: period === 'completed',
    };
  };
  const listRes = useCachedResource(listKey, async () => {
    const { finalFrom, finalTo, completedOnly } = buildRange();
    const data = await fetchClassesPage({
      dateFrom: finalFrom, dateTo: finalTo, cursor: null,
      completedOnly, classTypeId: classTypeFilter || undefined,
      matchingStudentIds,
    });
    return {
      classes: data.results.map(parseClass),
      hasMore: data.has_more,
      nextCursor: data.next_cursor,
    };
  });

  const [extra, setExtra] = useState([]);
  const [pageCursor, setPageCursor] = useState(undefined);
  const [pageHasMore, setPageHasMore] = useState(undefined);
  const [loadingMore, setLoadingMore] = useState(false);
  const [extraKey, setExtraKey] = useState(null);

  // 필터 조합(listKey)이 바뀌면 페이지네이션 이어붙임 상태를 초기화.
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

  const classes = useMemo(() => [...(listRes.data?.classes ?? []), ...(extraKey === listKey ? extra : [])], [listRes.data, extra, extraKey, listKey]);
  const hasMore = (extraKey === listKey ? pageHasMore : undefined) ?? listRes.data?.hasMore ?? false;
  const nextCursor = (extraKey === listKey ? pageCursor : undefined) ?? listRes.data?.nextCursor ?? null;
  const loading = awaitingStudents || searchPending || listRes.loading;
  const error = awaitingStudents || searchPending ? null : listRes.error;

  const loadMore = async () => {
    if (!nextCursor || loadingMore || !listKey || loading) return;
    const requestKey = listKey, request = ++moreRequest.current;
    const current = () => currentListKey.current === requestKey && moreRequest.current === request;
    setLoadingMore(true);
    try {
      const { finalFrom, finalTo, completedOnly } = buildRange();
      const data = await fetchClassesPage({
        dateFrom: finalFrom, dateTo: finalTo, cursor: nextCursor,
        completedOnly, classTypeId: classTypeFilter || undefined,
        matchingStudentIds,
      });
      if (!current()) return;
      setExtra((prev) => [...prev, ...data.results.map(parseClass)]);
      setPageHasMore(data.has_more);
      setPageCursor(data.next_cursor);
    } catch (e) {
      if (current()) toast.error(e.message);
    } finally {
      if (current()) setLoadingMore(false);
    }
  };

  // ── 월별 캘린더: 연-월별로 캐시. 같은 달 재방문 시 즉시 표시.
  //    queryAll: 자동 페이지네이션. 한 달 수업이 100건을 넘어도 월말까지 전부 가져온다.
  const mm = String(calMonth + 1).padStart(2, '0');
  const calRes = useClassMonthSchedule(`${calYear}-${mm}`, true);
  const calClasses = calRes.data ?? [];
  const calLoading = calRes.loading;

  const classCountMap = {};
  calClasses.forEach((cls) => {
    if (cls.datetime) {
      const day = getClassDay(cls.datetime);
      classCountMap[day] = (classCountMap[day] || 0) + 1;
    }
  });

  const selectedDayClasses = selectedDay
    ? calClasses.filter((cls) => cls.datetime && getClassDay(cls.datetime) === selectedDay)
    : [];

  const prevMonth = () => {
    setSelectedDay(null);
    if (calMonth === 0) { setCalYear((y) => y - 1); setCalMonth(11); }
    else setCalMonth((m) => m - 1);
  };
  const nextMonth = () => {
    setSelectedDay(null);
    if (calMonth === 11) { setCalYear((y) => y + 1); setCalMonth(0); }
    else setCalMonth((m) => m + 1);
  };
  const handleDayClick = (day) => {
    if (!classCountMap[day]) return;
    setSelectedDay((prev) => (prev === day ? null : day));
  };

  const filteredClasses = classes;

  const handleRefresh = async () => {
    moreRequest.current++;
    setLoadingMore(false);
    setExtra([]);
    setPageCursor(undefined);
    setPageHasMore(undefined);
    await Promise.all([listRes.refresh(), calRes.refresh()]);
  };

  return (
    <PullToRefresh onRefresh={handleRefresh}>
      <PageHeader title="수업 캘린더" />

      {/* 월별 캘린더 */}
      <div className="px-5 pt-5">
        <MonthCalendar year={calYear} month={calMonth + 1} todayStr={todayStr} classCountMap={classCountMap} selectedDay={selectedDay} onDayClick={handleDayClick} onPrevMonth={prevMonth} onNextMonth={nextMonth} loading={calLoading} onDeselect={() => setSelectedDay(null)} />
      </div>
      {selectedDay !== null && <div className="mx-5 mt-6 overflow-hidden rounded-xl bg-white px-4">
        {selectedDayClasses.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">선택한 날짜에는 수업이 없어요.</p> : <ul>{selectedDayClasses.map(cls => {
          const names = cls.studentIds.map(id => studentNameMap[id]).filter(Boolean).join(', ');
          const type = classTypeMap[cls.classTypeId]?.title;
          const title = isSpecialClassType(classTypeMap[cls.classTypeId]) ? cls.title || type : names || cls.title || '학생 미정';
          const isCancelled = !!cls.notes?.includes('취소');
          return <li key={cls.id} className="border-b border-border last:border-0"><Link to={`/classes/${cls.id}`} className="press flex min-h-[68px] items-start gap-3 py-3">
            <div className="min-w-0 flex-1"><div className="flex items-start justify-between gap-3"><p className={`min-w-0 text-base font-semibold leading-[26px] tabular-nums${isCancelled ? ' text-muted-foreground' : ''}`}><span className={isCancelled ? 'line-through decoration-1' : undefined}>{formatTime(cls.datetime)}{cls.endTime && `–${formatTime(cls.endTime)}`}</span> · {title}</p>{isCancelled && <ClassCancelledBadge />}</div><p className="mt-1 text-sm leading-[22px] text-muted-foreground">{[type, cls.location, cls.duration && formatDuration(parseInt(cls.duration)), !isCancelled && stripEmoji(cls.notes || cls.status)].filter(Boolean).join(' · ')}</p></div><CaretRightIcon size={18} weight="bold" className="mt-1 shrink-0 text-muted-foreground" aria-hidden />
          </Link></li>;
        })}</ul>}
      </div>}

      {/* 기간 필터 */}
      <div className="mt-6 flex border-b border-border px-5">
        {PERIOD_TABS.map(({ key, label }) => <button key={key} onClick={() => setPeriod(key)} aria-pressed={period === key} className={`relative flex h-[52px] flex-1 items-center justify-center text-sm ${period === key ? 'font-semibold text-foreground' : 'text-muted-foreground'}`}>{label}{period === key && <span className="absolute bottom-0 h-0.5 w-10 rounded-full bg-foreground" />}</button>)}
      </div>

      <div className="px-5 pt-4 pb-3 space-y-3">
        <SearchInput placeholder="학생 이름으로 검색" value={search} onChange={event => setSearch(event.target.value)} />
        <div className="grid grid-cols-[minmax(88px,0.7fr)_minmax(0,1.3fr)] gap-2">
          <SelectField aria-label="수업 종류 필터" value={classTypeFilter || undefined} onChange={value => setClassTypeFilter(value || '')} placeholder="전체" allowClear triggerClassName="h-11 border-0 bg-white text-sm font-semibold shadow-none" options={classTypes.filter(type => !isOneOffClassType(type) || isSpecialClassType(type)).map(type => ({ value: type.id, label: type.title }))} />
          <MonthRangeFilter years={years} value={monthRange} onChange={setMonthRange} />
        </div>
      </div>

      {loading && <LoadingSpinner />}
      {error && <ErrorMessage message={error} onRetry={listRes.refresh} />}

      {!loading && !error && (
        <>
          {filteredClasses.length === 0 ? (
            <EmptyState
              icon={<CalendarBlankIcon size={44} weight="thin" style={{ color: BORDER_NEUTRAL }} />}
              title={search.trim() ? `‘${search.trim()}’ 검색 결과가 없어요` : '수업이 없어요'}
              description={
                search.trim()
                  ? '다른 학생 이름이나 기간으로 찾아보세요.'
                  : '+ 수업 추가로 새 수업을 등록하세요.'
              }
            />
          ) : (
            <ul className="mx-5 mt-3 overflow-hidden rounded-xl bg-white px-3" style={{ marginBottom: hasMore ? 12 : FAB_EXTRA_PB }}>
              {filteredClasses.map((cls) => (
                <ClassCard key={cls.id} cls={cls} classTypeTitle={classTypeMap[cls.classTypeId]?.title} isSpecial={isSpecialClassType(classTypeMap[cls.classTypeId])} studentNameMap={studentNameMap} />
              ))}
            </ul>
          )}
          {hasMore && (
            <div className="px-5" style={{ paddingBottom: FAB_EXTRA_PB }}>
              <LoadMoreButton onClick={loadMore} loading={loadingMore} />
            </div>
          )}
        </>
      )}

      {/* 수업 추가 — 학생별 수업 관리·숙제 관리와 같은 원형 FAB(브랜드 채움).
          ⛔ 헤더 '+ 수업 추가' 채움 버튼으로 되돌리지 말 것(2026-08-27 사용자 지시) */}
      <div
        style={{
          position: 'fixed', right: 16,
          bottom: `calc(${ABOVE_BOTTOM_NAV} + 16px)`,
          zIndex: 40,
        }}
      >
          <Button
            ref={addClassRef}
            size="icon"
            aria-label="수업 추가"
            aria-haspopup="dialog"
            aria-expanded={choosingKind}
            onClick={() => setChoosingKind(true)}
            className="h-14 w-14 rounded-full shadow-[shadow:var(--shadow-brand-button)]"
          >
            <PlusIcon weight="bold" size={24} />
          </Button>
      </div>
      <ClassKindSheet open={choosingKind} onOpenChange={setChoosingKind} returnFocusRef={addClassRef} onSelect={classKind => {
        setChoosingKind(false);
        navigate('/classes/new', { state: { classKind } });
      }} />
    </PullToRefresh>
  );
}
