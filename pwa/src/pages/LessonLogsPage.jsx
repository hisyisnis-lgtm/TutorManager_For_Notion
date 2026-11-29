import React, { useState, useMemo } from 'react';
import { Link } from 'react-router-dom';
import SearchInput from '../components/ui/SearchInput.jsx';
import { NotebookIcon, CaretRightIcon } from '@phosphor-icons/react';
import PageHeader from '../components/layout/PageHeader.jsx';
import LoadingSpinner from '../components/ui/LoadingSpinner.jsx';
import ErrorMessage from '../components/ui/ErrorMessage.jsx';
import EmptyState from '../components/ui/EmptyState.jsx';
import LoadMoreButton from '../components/ui/LoadMoreButton.jsx';
import { fetchAllLessonLogs, parseLessonLog, isEmpty } from '../api/lessonLogs.js';
import MonthRangeFilter, { yearsOf, filterByMonthRange } from '../components/ui/MonthRangeFilter.jsx';
import { useData } from '../context/DataContext.jsx';
import { useCachedResource } from '../hooks/useCachedResource.js';
import PullToRefresh from '../components/ui/PullToRefresh.jsx';
import { BORDER_NEUTRAL } from '../constants/theme.js';

/** 한 번에 그릴 일지 수. '더 보기'를 누를 때마다 이만큼씩 늘린다 */
const PAGE = 20;

export default function LessonLogsPage() {
  const { studentNameMap } = useData();
  const [search, setSearch] = useState('');

  // 날짜 범위 필터가 "불러온 것만" 거르면 거짓말이 되므로 전량을 받는다.
  // 대신 화면에는 PAGE개씩만 그린다(469건을 한 번에 그리면 느리다).
  const res = useCachedResource('lessonLogs:all', async () => ({
    logs: (await fetchAllLessonLogs()).map(parseLessonLog),
  }));
  const logs = useMemo(() => res.data?.logs ?? [], [res.data]);
  const [range, setRange] = useState({ sy: '', sm: '', ey: '', em: '' });
  const [limit, setLimit] = useState(PAGE);

  const loading = res.loading;
  const error = res.error;

  const handleRefresh = async () => {
    setLimit(PAGE);
    await res.refresh();
  };

  // 수업일 기준(rollup). 늦게 쓴 일지가 엉뚱한 달에 나오던 문제 해소(2026-09-04). 수업 미연결 일지는 생성 시각.
  const dateOf = (l) => l.classDate || l.createdTime;
  const sorted = [...logs].sort((a, b) => (dateOf(b) || '').localeCompare(dateOf(a) || ''));
  const years = yearsOf(sorted.map(dateOf));
  const inRange = filterByMonthRange(sorted, dateOf, range, years);
  const filteredLogs = inRange.filter((log) => {
    if (!search.trim()) return true;
    const names = log.studentIds.map((sid) => studentNameMap[sid] || '').join(' ');
    return names.toLowerCase().includes(search.trim().toLowerCase());
  });

  return (
    <PullToRefresh onRefresh={handleRefresh}>
      <PageHeader title="수업 일지" back />

      {/* 학생 검색 */}
      <div className="px-5 pt-4">
        <SearchInput
          placeholder="학생 이름으로 검색"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {/* 날짜 범위 필터 — 일지 DB엔 날짜 속성이 없어 **생성 시각** 기준이다(목록 정렬과 같은 기준) */}
      {years.length > 0 && (
        <div className="px-5 pt-3">
          <MonthRangeFilter years={years} value={range} onChange={setRange} />
        </div>
      )}

      {loading && <LoadingSpinner />}
      {error && <ErrorMessage message={error} onRetry={res.refresh} />}

      {!loading && !error && (
        <>
          {filteredLogs.length === 0 ? (
            <EmptyState
              icon={<NotebookIcon size={44} weight="thin" style={{ color: BORDER_NEUTRAL }} />}
              title="수업 일지가 없습니다"
              description="수업 완료 후 자동으로 빈 일지가 생성됩니다."
            />
          ) : (
            // 하단 여유는 전역 .page-container pb-24가 담당 — 여기서 또 주면 이중 패딩
            <ul className={`mx-5 mt-5 rounded-xl bg-white px-3 ${filteredLogs.length > limit ? 'pb-3' : ''}`}>
              {filteredLogs.slice(0, limit).map((log) => (
                <LogCard key={log.id} log={log} studentNameMap={studentNameMap} />
              ))}
            </ul>
          )}
          {filteredLogs.length > limit && (
            <div className="px-5">
              <LoadMoreButton onClick={() => setLimit((n) => n + PAGE)} />
            </div>
          )}
        </>
      )}
    </PullToRefresh>
  );
}

function LogCard({ log, studentNameMap }) {
  const empty = isEmpty(log);
  const studentNames = log.studentIds.map(id => studentNameMap[id] || '(알 수 없음)').join(', ');
  return <li className="border-b border-border last:border-b-0">
    <Link to={`/logs/${log.id}`} className="press flex min-h-[68px] items-start gap-3 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-base font-semibold leading-[26px]">{log.title || studentNames || '수업 일지'}</p>
        <p className="mt-1 text-sm leading-[22px] text-muted-foreground">{log.content || '내용 없음'} · {empty ? '작성 필요' : '작성 완료'}{log.engagement && ` · 참여도 ${log.engagement}`}</p>
      </div><CaretRightIcon size={18} weight="bold" className="mt-1 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  </li>;
}
