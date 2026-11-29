import { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Button } from '../components/shadcn/button';
import SearchInput from '../components/ui/SearchInput.jsx';
import PageHeader from '../components/layout/PageHeader.jsx';
import LoadingSpinner from '../components/ui/LoadingSpinner.jsx';
import ErrorMessage from '../components/ui/ErrorMessage.jsx';
import EmptyState from '../components/ui/EmptyState.jsx';
import LoadMoreButton from '../components/ui/LoadMoreButton.jsx';
import MonthRangeFilter, { yearsOf, filterByMonthRange } from '../components/ui/MonthRangeFilter.jsx';
import { fetchStudentHomework, parseHomework } from '../api/homework.js';
import { getPage } from '../api/notionClient.js';
import { parseStudent } from '../api/students.js';
import { ClipboardTextIcon, HourglassIcon, ChatTeardropTextIcon, CaretRightIcon, MagnifyingGlassIcon, PaperclipIcon } from '@phosphor-icons/react';
import { formatDateDot } from '../utils/dateUtils.js';
import { ABOVE_BOTTOM_NAV } from '../constants/styles.js';
import {
  STATUS_ERROR_TEXT,
  STATUS_INFO,
  STATUS_SUCCESS_DARK,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
  BORDER_NEUTRAL,
} from '../constants/theme.js';

/** 플로팅 '숙제 추가' 버튼(원형 56px) + 여백까지 비워둘 스크롤 하단 여백 */
// 전역 .page-container pb-24(96px)에 **더해지는** FAB 몫 — 통째 152를 넣으면 이중 패딩(2026-08-31)
const FAB_CLEARANCE = 88;
/** 섹션당 처음 보여줄 개수 */
const INITIAL = 3;
/** '더 보기' 한 번에 늘어나는 개수 */
const STEP = 5;

// 섹션 순서·아이콘·색. 상태값을 그대로 키로 쓴다(노션 '상태' select와 동일 문자열).
const SECTIONS = [
  { key: '미제출', icon: <ClipboardTextIcon size={20} weight="fill" />, color: STATUS_ERROR_TEXT },
  { key: '제출완료', icon: <HourglassIcon size={20} weight="fill" />, color: STATUS_INFO },
  { key: '피드백완료', icon: <ChatTeardropTextIcon size={20} weight="fill" />, color: STATUS_SUCCESS_DARK },
];

export default function StudentHomeworkPage() {
  const { id } = useParams();  // studentId
  const navigate = useNavigate();

  const [student, setStudent] = useState(null);
  const [homeworkList, setHomeworkList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // 검색 + 필터
  const [searchText, setSearchText] = useState('');
  // 날짜 범위 필터 — 수업·결제 목록과 같은 어법(components/ui/MonthRangeFilter).
  // 등록일(createdTime) 기준. 값을 안 건드리면 데이터 전 구간 = 전체.
  const [range, setRange] = useState({ sy: '', sm: '', ey: '', em: '' });
  // 섹션별로 몇 개까지 펼쳤는지. 피드백완료가 수십 건씩 쌓여 한 번에 다 그리면 화면이 끝없이 길어진다.
  const [limits, setLimits] = useState({ 미제출: INITIAL, 제출완료: INITIAL, 피드백완료: INITIAL });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [studentPage, hwData] = await Promise.all([
        getPage(id),
        fetchStudentHomework(id),
      ]);
      setStudent(parseStudent(studentPage));
      setHomeworkList(hwData.results.map(parseHomework));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const years = yearsOf(homeworkList.map((h) => h.createdTime));
  const inRange = filterByMonthRange(homeworkList, (h) => h.createdTime, range, years);
  const filteredList = searchText
    ? inRange.filter((h) => h.title.toLowerCase().includes(searchText.toLowerCase()))
    : inRange;

  const groups = {
    미제출: filteredList.filter((h) => h.status === '미제출'),
    제출완료: filteredList.filter((h) => h.status === '제출완료'),
    피드백완료: filteredList.filter((h) => h.status === '피드백완료'),
  };

  const studentName = student?.name?.replace(/^[\p{Emoji_Presentation}\p{Extended_Pictographic}]\s*/gu, '').trim() ?? '';


  if (loading) return <><PageHeader title="숙제" back /><LoadingSpinner /></>;
  if (error) return <><PageHeader title="숙제" back /><ErrorMessage variant="page" message={error} /></>;

  return (
    <>
      <PageHeader
        title={`${studentName} 숙제`}
        back
      />

      <div className="px-5 pt-5" style={{ paddingBottom: FAB_CLEARANCE }}>

        {/* 검색 + 날짜 범위 필터.
            상태(미제출·제출완료·피드백완료) Select는 뺐다 — 목록이 이미 상태별 섹션으로
            나뉘어 있어 중복이었다(2026-08-26). */}
        {(
          <div style={{ marginBottom: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <SearchInput
              placeholder="숙제 이름 검색"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
            />
            {(
              <MonthRangeFilter years={years} value={range} onChange={setRange} />
            )}
          </div>
        )}

        {/* 빈 상태 */}
        {homeworkList.length === 0 && (
          <EmptyState icon={<ClipboardTextIcon size={44} weight="thin" style={{ color: BORDER_NEUTRAL }} />} title="숙제가 없어요" description="아래 버튼으로 숙제를 등록해 보세요." />
        )}

        {/* 필터 결과 없음 */}
        {homeworkList.length > 0 && filteredList.length === 0 && (
          <EmptyState icon={<MagnifyingGlassIcon size={44} weight="thin" style={{ color: BORDER_NEUTRAL }} />} title="검색 결과가 없어요" />
        )}

        {SECTIONS.map(({ key }) => {
          const items = groups[key];
          if (!items.length) return null;
          const limit = limits[key];
          const rest = items.length - limit;
          return (
            <section key={key} className="mb-6"><h2 className="mb-3 text-lg font-semibold">{key === '제출완료' ? '피드백 대기' : key === '피드백완료' ? '피드백 완료' : key}</h2><div className="space-y-2">
              {items.slice(0, limit).map((hw) => (
                <HomeworkCard key={hw.id} hw={hw} onClick={() => navigate(`/homework/${hw.id}`)} />
              ))}
              {rest > 0 && (
                <LoadMoreButton onClick={() => setLimits((l) => ({ ...l, [key]: l[key] + STEP }))} />
              )}
            </div></section>
          );
        })}
      </div>

      <div className="fixed inset-x-0 z-40 border-t border-gray-200 bg-white px-5 py-3" style={{ bottom: ABOVE_BOTTOM_NAV }}><div className="mx-auto max-w-[440px]"><Button block size="lg" onClick={() => navigate('/homework/new?studentId=' + id)}>숙제 추가</Button></div></div>
    </>
  );
}

function HomeworkCard({ hw, onClick }) {
  const fileCount = hw.submitFiles?.length ?? 0;

  // 등록일은 제출·피드백 이후에도 계속 보여준다 — 제출일이 생기면 대체가 아니라 병기(2026-09-01 요청)
  const dateLabel = [
    hw.createdTime && `등록 ${formatDateDot(hw.createdTime)}`,
    hw.submitDate && `제출 ${formatDateDot(hw.submitDate)}`,
  ].filter(Boolean).join(' · ');

  return (
    <button type="button" onClick={onClick} className="block w-full rounded-xl bg-white px-4 py-3 text-left">
      <span className="flex items-start gap-3">
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold leading-[26px]" style={{ color: TEXT_PRIMARY }}>{hw.title}</span>
          {hw.content && <span className="mt-1 block text-sm leading-[22px]" style={{ color: TEXT_SECONDARY }}>{hw.content}</span>}
          <span className="mt-1 flex flex-wrap items-center gap-2 text-xs leading-[18px]" style={{ color: TEXT_SECONDARY }}>
            {dateLabel && <span>{dateLabel}</span>}
            {fileCount > 0 && <span className="inline-flex items-center gap-1"><PaperclipIcon size={12} weight="bold" />{fileCount}개</span>}
          </span>
        </span>
        <CaretRightIcon size={18} weight="bold" style={{ color: TEXT_SECONDARY, marginTop: 3 }} />
      </span>
    </button>
  );
}
