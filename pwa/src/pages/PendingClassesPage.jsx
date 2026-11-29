import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useData } from '../context/DataContext.jsx';
import { useCachedResource } from '../hooks/useCachedResource.js';
import { queryPage } from '../api/notionClient.js';
import { CLASSES_DB, parseClass } from '../api/classes.js';
import { attachLogInfo } from '../api/lessonLogs.js';
import PageHeader from '../components/layout/PageHeader.jsx';
import LoadingSpinner from '../components/ui/LoadingSpinner.jsx';
import PullToRefresh from '../components/ui/PullToRefresh.jsx';
import PendingClassCard from '../components/home/PendingClassCard.jsx';
import { usePendingClassState } from '../hooks/usePendingClassState.js';

import { KST } from '../utils/dateUtils.js';

function getKSTToday() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('ko-KR', {
    timeZone: KST, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const get = (t) => parseInt(parts.find((p) => p.type === t)?.value ?? '0');
  return { year: get('year'), month: get('month') - 1, day: get('day') };
}

export default function PendingClassesPage() {
  const navigate = useNavigate();
  const { studentNameMap, students } = useData();
  const { state: pendingState } = usePendingClassState();

  const today = getKSTToday();
  const pad = (n) => String(n).padStart(2, '0');
  const todayStr = `${today.year}-${pad(today.month + 1)}-${pad(today.day)}`;

  // 오늘 수업 목록 캐시(당일 키). 재방문 즉시 표시.
  const todayRes = useCachedResource(`pending:today:v2:${todayStr}`, async () => {
    const data = await queryPage(
      CLASSES_DB,
      {
        and: [
          { property: '수업 일시', date: { on_or_after: `${todayStr}T00:00:00+09:00` } },
          { property: '수업 일시', date: { on_or_before: `${todayStr}T23:59:59+09:00` } },
          { property: '특이사항', select: { does_not_equal: '🚫 취소' } },
        ],
      },
      [{ property: '수업 일시', direction: 'ascending' }],
      undefined,
      50,
    );
    return attachLogInfo((data?.results ?? []).map(parseClass));
  });
  const todayClasses = todayRes.data ?? [];
  const loading = todayRes.loading;

  const nowMs = Date.now();
  // HomePage와 같은 규칙 — 비VIP 수업은 일지만으로 마무리(앱 숙제 = VIP 전용, 2026-09-04).
  const vipById = Object.fromEntries(students.map((s) => [s.id, !!s.vip]));
  const hwRequiredFor = (cls) => cls.studentIds.some((id) => vipById[id]);
  const pending = todayClasses.filter((cls) => {
    if (!cls.endTime) return false;
    if (new Date(cls.endTime).getTime() > nowMs) return false;
    const s = pendingState[cls.id] || {};
    if (s.dismissed) return false;
    const logDone = !!cls.writtenLogId; // 내용이 있는 일지만 '작성됨'
    const hwDone = !!s.hwDone || (cls.homeworkIds?.length ?? 0) > 0; // 서버(숙제 relation) 우선, 로컬은 보조
    if ((hwDone || !hwRequiredFor(cls)) && logDone) return false;
    return true;
  });

  useEffect(() => {
    // 최신 데이터가 확정된 뒤(캐시 갱신 완료)에만 홈으로 — 옛 캐시가 비었다고 성급히 넘기지 않게.
    if (!loading && !todayRes.refreshing && pending.length === 0) navigate('/home', { replace: true });
  }, [loading, todayRes.refreshing, pending.length, navigate]);

  return (
    <PullToRefresh onRefresh={todayRes.refresh}>
      <PageHeader title="수업 마무리" back />
      {loading ? (
        <div className="px-4 pt-8"><LoadingSpinner /></div>
      ) : (
        <div className="mx-5 mt-5 divide-y divide-gray-200 rounded-xl bg-white px-4">
          {pending.map((cls) => {
            const names = cls.studentIds
              .map((id) => studentNameMap[id])
              .filter(Boolean)
              .map((n) => n.replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}]\s*/gu, '').trim())
              .join(', ');
            const s = pendingState[cls.id] || {};
            return (
              <PendingClassCard
                key={cls.id}
                cls={cls}
                studentName={names}
                hwDone={!!s.hwDone || (cls.homeworkIds?.length ?? 0) > 0}
                hwRequired={hwRequiredFor(cls)}
              />
            );
          })}
        </div>
      )}
    </PullToRefresh>
  );
}
