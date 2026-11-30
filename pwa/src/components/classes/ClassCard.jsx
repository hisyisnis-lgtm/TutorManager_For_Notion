import { useState } from 'react';
import { toast } from 'sonner';
import { useNavigate } from 'react-router-dom';
import { WarningCircleIcon } from '@phosphor-icons/react';
import SelectCheck from '../ui/SelectCheck.jsx';
import ClassCancelledBadge from './ClassCancelledBadge.jsx';
import { createLessonLog, fetchLogsByClassIds } from '../../api/lessonLogs.js';
import { invalidateCache } from '../../hooks/useCachedResource.js';
import { formatDateNoYear, formatTime, formatDuration, toDatetimeLocal } from '../../utils/dateUtils.js';
import { stripEmoji } from '../../utils/stringUtils.js';
import { specialClassTopic } from '../../utils/specialClassIdentity.js';

/**
 * 수업 카드 — ClassesPage(전체 수업)·StudentClassesPage(학생별 수업) 공용.
 * 탭하면 수업 상세(/classes/:id)로, 완료된 수업은 카드 하단에서 일지 작성/보기로 간다.
 * selectable이면 탭이 이동 대신 선택 토글이 되고, 일지 버튼은 숨긴다(선택 중 오탭 방지).
 */
export default function ClassCard({
  cls, studentNameMap, hideStudentName = false,
  selectable = false, selected = false, onSelect, searchMatch, searchQuery, classTypeTitle, isSpecial = false,
}) {
  const navigate = useNavigate();
  const now = new Date();
  const isOngoing = !cls.notes?.includes('취소')
    && cls.datetime && cls.endTime
    && now >= new Date(cls.datetime)
    && now < new Date(cls.endTime);
  const isCancelled = !!cls.notes?.includes('취소');
  const statusLabel = isOngoing ? '수업중' : stripEmoji(cls.status);
  const studentNames = cls.studentIds.map((id) => studentNameMap[id] || '(알 수 없음)').join(', ');
  const specialDate = isSpecial && cls.datetime ? cls.specialDate || toDatetimeLocal(cls.datetime).slice(0, 10) : '';
  const specialTitle = isSpecial ? specialClassTopic(cls.title || classTypeTitle || '특강', specialDate) : '';
  const typeTitle = isSpecial ? specialClassTopic(classTypeTitle, specialDate) : classTypeTitle;
  const detailTitle = isSpecial && typeTitle === specialTitle ? '' : typeTitle;
  const isCompleted = cls.datetime && new Date(cls.datetime) <= new Date();
  // '일지가 있다'(relation)와 '일지를 썼다'(rollup '일지 작성')는 다르다 — 자동화가 빈 일지를 먼저 만들어 둔다.
  const logWritten = !!cls.logWritten;
  const [creatingLog, setCreatingLog] = useState(false);

  const handleLogClick = async (e) => {
    e.stopPropagation();
    setCreatingLog(true);
    try {
      // 목록 캐시는 오래됐을 수 있다 — 어느 일지를 열지는 서버에서 확인한다(쓴 일지 → 상세, 빈 일지 → 편집, 없음 → 생성).
      // 같은 수업에 일지가 2개 생기던 사고(2026-09-04)의 재발 방지.
      const info = (await fetchLogsByClassIds([cls.id]))[cls.id];
      if (info?.writtenLogId) { navigate(`/logs/${info.writtenLogId}`); return; }
      if (info?.anyLogId) { navigate(`/logs/${info.anyLogId}/edit`); return; }
      const names = cls.studentIds.map((id) => studentNameMap[id]).filter(Boolean).join(', ');
      const dateStr = cls.datetime
        ? new Date(cls.datetime).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric' })
        : '';
      const created = await createLessonLog({
        title: `${names} ${dateStr}`.trim(),
        classId: cls.id,
        studentIds: cls.studentIds,
      });
      invalidateCache('lessonLogs');
      navigate(`/logs/${created.id}/edit`);
    } catch (e) {
      toast.error(`일지 생성 실패: ${e.message}`);
      setCreatingLog(false);
    }
  };

  return (
    <li className="border-b border-border last:border-b-0">
      <button type="button" className="press flex min-h-[78px] w-full items-start gap-3 py-3 text-left" onClick={() => selectable ? onSelect?.(cls.id) : navigate(`/classes/${cls.id}`)} aria-pressed={selectable ? selected : undefined}>
        {selectable && <span className="mt-1 shrink-0"><SelectCheck selected={selected} /></span>}
        <span className="min-w-0 flex-1">
          <span className="flex items-start justify-between gap-3">
            <span className={`min-w-0 text-base font-semibold leading-[26px] tabular-nums${isCancelled ? ' text-muted-foreground' : ''}`}><span className={isCancelled ? 'line-through decoration-1' : undefined}>{cls.datetime ? formatDateNoYear(cls.datetime) : '일시 미정'}</span>{isSpecial ? ` · ${specialTitle}` : !hideStudentName && ` · ${studentNames || cls.title || '학생 미정'}`}</span>
            {isCancelled && <ClassCancelledBadge />}
          </span>
          <span className="mt-1 flex items-center justify-between gap-3 text-sm leading-[22px] tabular-nums">
            <span className={isCancelled ? 'text-muted-foreground line-through decoration-1' : undefined}>{cls.datetime && formatTime(cls.datetime)}{cls.endTime && `–${formatTime(cls.endTime)}`}</span>
            {!isCancelled && <span className="shrink-0 text-xs text-muted-foreground">{statusLabel}</span>}
          </span>
          <span className="mt-1 block text-[13px] leading-5 text-muted-foreground">{[detailTitle, cls.duration && formatDuration(parseInt(cls.duration)), cls.location, cls.locationMemo].filter(Boolean).join(' · ')}</span>
          {searchMatch && <span className="mt-2 block text-sm leading-[22px] text-muted-foreground"><MatchText text={searchMatch} query={searchQuery} /></span>}
          {(cls.sessionShortage || cls.conflictDetected || cls.notes && !isCancelled) && <span className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {cls.sessionShortage && <span>결제 필요</span>}
            {cls.conflictDetected && <span className="inline-flex items-center gap-1"><WarningCircleIcon size={14} weight="bold" />시간 충돌</span>}
            {cls.notes && !isCancelled && <span>{stripEmoji(cls.notes)}</span>}
          </span>}
        </span>
      </button>
      {isCompleted && !isCancelled && !selectable && !hideStudentName && <div className="flex justify-end pb-2">
        <button type="button" onClick={handleLogClick} disabled={creatingLog} className="min-h-11 rounded-lg px-3 text-sm font-semibold text-muted-foreground press">{creatingLog ? '여는 중…' : logWritten ? '일지 보기' : '일지 작성'}</button>
      </div>}
    </li>
  );
}

function MatchText({ text, query }) {
  if (!query) return text;
  const index = text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());
  if (index < 0) return text;
  const start = Math.max(0, index - 20), end = Math.min(text.length, index + query.length + 50);
  return <>{start > 0 && '…'}{text.slice(start, index)}<strong className="font-semibold text-foreground">{text.slice(index, index + query.length)}</strong>{text.slice(index + query.length, end)}{end < text.length && '…'}</>;
}
