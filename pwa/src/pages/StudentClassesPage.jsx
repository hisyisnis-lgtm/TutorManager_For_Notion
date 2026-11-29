import { useState, useEffect, useCallback, useMemo } from 'react';
import { toast } from 'sonner';
import { useParams, useNavigate } from 'react-router-dom';
import { Button } from '../components/shadcn/button';
import { CalendarBlankIcon, PlusIcon } from '@phosphor-icons/react';
import PageHeader from '../components/layout/PageHeader.jsx';
import LoadingSpinner from '../components/ui/LoadingSpinner.jsx';
import ErrorMessage from '../components/ui/ErrorMessage.jsx';
import EmptyState from '../components/ui/EmptyState.jsx';
import ConfirmDialog from '../components/ui/ConfirmDialog.jsx';
import ClassCard from '../components/classes/ClassCard.jsx';
import SearchInput from '../components/ui/SearchInput.jsx';
import SelectField from '../components/ui/SelectField.jsx';
import { fetchAllLessonLogs, parseLessonLog } from '../api/lessonLogs.js';
import MonthRangeFilter, { yearsOf, filterByMonthRange } from '../components/ui/MonthRangeFilter.jsx';
import { getPage, deletePage } from '../api/notionClient.js';
import { parseStudent } from '../api/students.js';
import { fetchUpcomingClasses, fetchCompletedClasses, parseClass } from '../api/classes.js';
import { invalidateCache } from '../hooks/useCachedResource.js';
import { useData } from '../context/DataContext.jsx';
import { formatDateTime } from '../utils/dateUtils.js';
import { isSpecialClassType } from '../utils/classTypeKind.js';
import { TEXT_PRIMARY, BORDER_NEUTRAL, BG_CARD } from '../constants/theme.js';
import { ABOVE_BOTTOM_NAV, FAB_EXTRA_PB } from '../constants/styles.js';

/** 자체 하단 고정 바 높이 — 목록 마지막 카드가 가리지 않게 paddingBottom에 더한다 */
const ACTION_BAR_H = 76;
/** 플로팅 '수업 추가' 버튼(원형 56px) 몫의 **추가** 하단 여백 —
    하단탭 여유 96px은 전역 .page-container pb-24가 이미 준다(통째 152는 이중 패딩, 2026-08-31) */
const FAB_CLEARANCE = FAB_EXTRA_PB;

/**
 * 학생별 수업 관리 — 한 학생의 예정·완료 수업을 함께 보고 상세로 이동한다.
 * 학생 상세의 "수업 관리" 버튼으로 진입. 숙제의 StudentHomeworkPage와 같은 자리에 있는 화면.
 * 선택 삭제는 예정 수업에만 — 완료 수업은 사용 시간 회차·정산 이력이라 여기서 지우게 하지 않는다.
 */
export default function StudentClassesPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { studentNameMap, classTypeMap = {} } = useData();

  const [student, setStudent] = useState(null);
  const [upcoming, setUpcoming] = useState([]);
  const [completed, setCompleted] = useState([]);
  const [status, setStatus] = useState('all');
  const [search, setSearch] = useState('');
  const [logSearch, setLogSearch] = useState({ state: 'idle', logs: [] });
  // 날짜 필터 — "2026년 3월 ~ 2026년 8월" 범위. 값을 안 건드리면 데이터 전 구간이라
  // 기본이 곧 '전체'가 된다(별도 적용·해제 버튼 불필요 — 버튼·토글은 헤더 '선택'과 겹쳐 충돌했다).
  const [range, setRange] = useState({ sy: '', sm: '', ey: '', em: '' });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // 선택 삭제
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [studentPage, up, done] = await Promise.all([
        getPage(id),
        fetchUpcomingClasses(id),
        fetchCompletedClasses(id),
      ]);
      setStudent(parseStudent(studentPage));
      setUpcoming(up.map(parseClass));
      setCompleted(done.map(parseClass));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const queryActive = Boolean(search.trim());
  useEffect(() => {
    if (!queryActive) return;
    let current = true;
    setLogSearch({ state: 'loading', logs: [] });
    fetchAllLessonLogs(id).then(pages => {
      if (current) setLogSearch({ state: 'ready', logs: pages.map(parseLessonLog) });
    }).catch(() => {
      if (current) setLogSearch({ state: 'error', logs: [] });
    });
    return () => { current = false; };
  }, [id, queryActive]);

  const allClasses = useMemo(() => [
    ...[...upcoming].sort((a, b) => (a.datetime || '').localeCompare(b.datetime || '')),
    ...[...completed].sort((a, b) => (b.datetime || '').localeCompare(a.datetime || '')),
  ], [upcoming, completed]);
  const years = yearsOf(allClasses.map(c => c.datetime));
  const inRange = filterByMonthRange(allClasses, c => c.datetime, range, years);
  const upcomingIds = new Set(upcoming.map(c => c.id));
  const query = search.trim().toLocaleLowerCase();
  const matchingText = cls => {
    const texts = [classTypeMap[cls.classTypeId]?.title, cls.location, cls.locationMemo, cls.notes, cls.noteMemo,
      ...logSearch.logs.filter(log => log.classId === cls.id).flatMap(log => [log.content, log.homework, log.nextPrepare, log.memo])];
    return texts.find(text => text?.toLocaleLowerCase().includes(query)) || '';
  };
  const list = inRange.filter(cls => (selectMode ? upcomingIds.has(cls.id) : status === 'all' || (status === 'upcoming') === upcomingIds.has(cls.id)) && (!query || Boolean(matchingText(cls))));

  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedIds([]);
  };

  const toggleSelect = (classId) => {
    setSelectedIds((prev) =>
      prev.includes(classId) ? prev.filter((x) => x !== classId) : [...prev, classId]
    );
  };

  const handleDelete = async () => {
    setDeleting(true);
    // 하나가 실패해도 나머지는 지운다. 성공분만 목록에서 빼야 화면과 Notion이 어긋나지 않는다.
    const results = await Promise.allSettled(selectedIds.map((cid) => deletePage(cid)));
    const deleted = selectedIds.filter((_, i) => results[i].status === 'fulfilled');
    const failed = selectedIds.length - deleted.length;

    if (deleted.length) {
      setUpcoming((prev) => prev.filter((c) => !deleted.includes(c.id)));
      // 수업 목록·캘린더 캐시와 학생 상세의 예약된 시간이 옛 값으로 남지 않게.
      invalidateCache('classes:');
      invalidateCache(`student:detail:v3:${id}`);
    }
    setDeleting(false);
    setShowDeleteConfirm(false);
    exitSelectMode();

    if (failed) toast.error(`${deleted.length}개 삭제, ${failed}개 실패했어요. 실패한 수업은 다시 시도해주세요.`);
    else toast.success(`수업 ${deleted.length}개를 삭제했어요.`);
  };

  if (loading) return <><PageHeader title="수업" back /><LoadingSpinner /></>;
  if (error) return <><PageHeader title="수업" back /><ErrorMessage variant="page" message={error} onRetry={load} /></>;

  const canSelect = upcoming.length > 0;
  const filterActive = status !== 'all' || Object.values(range).some(Boolean);
  const allSelected = list.length > 0 && list.every((c) => selectedIds.includes(c.id));
  const showActionBar = selectMode && selectedIds.length > 0;

  const selectedTitles = upcoming
    .filter((c) => selectedIds.includes(c.id))
    .map((c) => (c.datetime ? formatDateTime(c.datetime) : '일시 미정'))
    .join('\n');

  return (
    <>
      <PageHeader
        title={`${student?.name ?? ''} 수업`}
        back
        action={
          canSelect ? (
            /* 선택·수업추가는 "필요할 때 찾는" 보조 액션 — 색으로 강조하지 않는다.
               브랜드 채움은 이 화면에서 삭제 버튼 하나만 쓴다(액센트 예산) */
            <Button
              variant="ghost"
              onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))}
            >
              {selectMode ? '취소' : '편집'}
            </Button>
          ) : null
        }
      />

      <div className="px-5 pt-5 pb-4 space-y-3">
        {selectMode ? <div className="flex min-h-11 items-center justify-between gap-3">
          <span className="text-sm text-muted-foreground"><span className="font-semibold tabular-nums">{selectedIds.length}</span>개 선택됨</span>
          <TextButton label={allSelected ? '전체 해제' : '전체 선택'} onClick={() => setSelectedIds(allSelected ? [] : list.map(cls => cls.id))} />
        </div> : <>
          <SearchInput placeholder="수업 내용·메모 검색" value={search} onChange={event => setSearch(event.target.value)} />
          <div className="grid grid-cols-[minmax(88px,0.7fr)_minmax(0,1.3fr)] gap-2">
            <SelectField value={status} onChange={setStatus} triggerClassName="h-11 border-0 bg-white text-sm font-semibold shadow-none" options={[{ value: 'all', label: '전체 상태' }, { value: 'upcoming', label: '예정' }, { value: 'completed', label: '완료' }]} />
            <MonthRangeFilter years={years} value={range} onChange={setRange} />
          </div>
          {queryActive && logSearch.state === 'loading' && <p role="status" className="text-xs text-muted-foreground">수업 일지 내용도 확인하고 있어요.</p>}
          {queryActive && logSearch.state === 'error' && <p role="status" className="text-xs text-muted-foreground">일지 내용을 불러오지 못했어요. 수업 정보에서 찾은 결과를 표시해요.</p>}
        </>}
      </div>

      {list.length === 0 ? (
        <EmptyState
          icon={<CalendarBlankIcon size={44} weight="thin" style={{ color: BORDER_NEUTRAL }} />}
          title={query ? `‘${search.trim()}’ 검색 결과가 없어요` : filterActive ? '조건에 맞는 수업이 없어요' : '수업이 없어요'}
          description={query ? '다른 검색어나 기간으로 찾아보세요.' : filterActive ? '상태나 기간을 바꿔 다시 확인해 보세요.' : '‘+’로 수업을 추가할 수 있어요.'}
        />
      ) : (
        <ul
          className="mx-5 overflow-hidden rounded-xl bg-white px-3"
          style={{
            // 고정 줄(zIndex 30·불투명)이 첫 카드의 브랜드 링·그림자를 덮어 "잘린" 것처럼 보였다.
            // 카드가 고정 줄의 페인트 영역 밖에서 시작하도록 목록 자체에 상단 여백을 준다.
            paddingTop: 0,
            // 액션바(76px, 하단탭 위 고정)가 마지막 카드를 안 가리게 — 하단탭 몫 96은 전역이 담당
            marginBottom: showActionBar ? ACTION_BAR_H + 16 : FAB_CLEARANCE,
          }}
        >
          {list.map((cls) => (
            <ClassCard
              key={cls.id}
              cls={cls}
              studentNameMap={studentNameMap}
              hideStudentName
              classTypeTitle={classTypeMap[cls.classTypeId]?.title}
              isSpecial={isSpecialClassType(classTypeMap[cls.classTypeId])}
              searchMatch={query ? matchingText(cls) : undefined}
              searchQuery={search.trim()}
              selectable={selectMode}
              selected={selectedIds.includes(cls.id)}
              onSelect={toggleSelect}
            />
          ))}
        </ul>
      )}

      {/* 수업 추가 플로팅 버튼 — 선택 모드에선 삭제 바와 겹치므로 숨긴다 */}
      {!selectMode && (
        <div
          style={{
            position: 'fixed', right: 16,
            bottom: `calc(${ABOVE_BOTTOM_NAV} + 16px)`,
            zIndex: 40,
          }}
        >
          <Button
            size="icon"
            aria-label="수업 추가"
            onClick={() => navigate(`/classes/new?studentId=${id}`)}
            className="h-14 w-14 rounded-full shadow-[shadow:var(--shadow-brand-button)]"
          >
            {/* 그냥 +는 speed-dial(누르면 버튼이 펼쳐지는) 것처럼 읽힌다 — 무엇이 추가되는지
                말해주는 아이콘으로. weight는 §19.3 기본값 fill */}
            <PlusIcon weight="bold" size={24} />
          </Button>
        </div>
      )}

      {/* 삭제 바 — 전역 BottomNav(zIndex 50) 바로 위. 오프셋은 ABOVE_BOTTOM_NAV 단일 출처 */}
      {showActionBar && (
        <div
          style={{
            position: 'fixed', left: 0, right: 0,
            bottom: ABOVE_BOTTOM_NAV,
            zIndex: 40,
            background: BG_CARD, boxShadow: 'var(--shadow-action-bar)',
            padding: '12px 16px calc(12px + env(safe-area-inset-bottom, 0px))',
          }}
        >
          <div style={{ maxWidth: 480, margin: '0 auto' }}>
            {/* 선택을 끝낸 뒤 유일하게 눌러야 할 버튼이라 채움으로 세운다.
                채움색은 PRIMARY — §16 단일 액센트 정책상 인터랙티브 면을 채우는 색은 이것뿐이다.
                (별도 danger 빨강을 새로 들이면 브랜드 예산 초과.) 파괴적이라는 신호는
                라벨과 확인창이 맡는다 */}
            <Button
              block
              size="lg"
              onClick={() => setShowDeleteConfirm(true)}
              className="text-[15px] font-bold shadow-[shadow:var(--shadow-brand-button)]"
            >
              {selectedIds.length}개 삭제
            </Button>
          </div>
        </div>
      )}

      {showDeleteConfirm && (
        <ConfirmDialog
          title={`수업 ${selectedIds.length}개를 삭제하시겠습니까?`}
          message={`삭제한 수업은 복구할 수 없습니다.\n\n${selectedTitles}`}
          confirmLabel={`${selectedIds.length}개 삭제`}
          onConfirm={handleDelete}
          onCancel={() => setShowDeleteConfirm(false)}
          loading={deleting}
        />
      )}
    </>
  );
}

/** 컨트롤 줄의 텍스트 버튼 — 테두리 없는 iOS 스타일 (히트영역은 .hit-40이 보장) */
function TextButton({ label, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="hit-40"
      style={{
        border: 'none', background: 'none', cursor: 'pointer', padding: 0,
        fontSize: 13, fontWeight: 600,
        color: TEXT_PRIMARY,
        WebkitTapHighlightColor: 'transparent',
      }}
    >
      {label}
    </button>
  );
}
