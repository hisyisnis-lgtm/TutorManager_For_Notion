import {
  useState } from 'react';
import { toast } from 'sonner';
import { useNavigate } from 'react-router-dom';

import { CheckIcon } from '@phosphor-icons/react';
import { Button } from '../shadcn/button';
import { createLessonLog, fetchLogsByClassIds } from '../../api/lessonLogs.js';
import { invalidateCache } from '../../hooks/useCachedResource.js';
import { formatTime,
  KST } from '../../utils/dateUtils.js';
import { TEXT_PRIMARY, TEXT_SECONDARY } from '../../constants/theme.js';

// hwRequired=false(비VIP·학생 없는 수업)면 숙제 버튼을 아예 내지 않는다 — 눌러봐야 출제 폼에서 막히는 막다른 길이었다.
export default function PendingClassCard({ cls, studentName, hwDone, hwRequired = true, compact = false }) {
  const navigate = useNavigate();
  const [creatingLog, setCreatingLog] = useState(false);

  // writtenLogId = 내용이 있는 일지, anyLogId = 자동 생성된 빈 일지 포함 아무 일지.
  // 쓴 일지가 있으면 그걸 열고(수정), 빈 일지만 있으면 그 빈 일지를 **편집 화면으로** 연다(새로 만들지 않음).
  const writtenLogId = cls.writtenLogId ?? null;
  const anyLogId = cls.anyLogId ?? cls.lessonLogIds?.[0] ?? null;
  const logDone = !!writtenLogId;

  const timeStr = cls.datetime
    ? new Date(cls.datetime).toLocaleTimeString('ko-KR', { timeZone: KST, hour: '2-digit', minute: '2-digit', hour12: false })
    : '';
  const endTimeStr = cls.endTime ? formatTime(cls.endTime) : '';

  const handleHwClick = () => {
    if (hwDone) return;
    // 완료 표시는 여기서 하지 않는다 — 클릭만 하고 저장 없이 나와도 '완료'로 남던 버그(2026-08-30).
    // fromClassId를 넘기면 HomeworkFormPage가 **저장 성공 시** markPendingHwDone으로 기록한다.
    const hwLink = cls.studentIds.length === 1
      ? `/homework/new?studentId=${cls.studentIds[0]}&fromClassId=${cls.id}`
      : `/homework/new?fromClassId=${cls.id}`;
    navigate(hwLink);
  };

  const handleLogClick = async () => {
    if (writtenLogId) {
      // 이미 쓴 일지는 **읽기 전용 상세**로. 편집은 거기서 '편집' 버튼으로.
      navigate(`/logs/${writtenLogId}`);
      return;
    }
    if (anyLogId) {
      // 자동 생성된 빈 일지 — 바로 편집 화면으로.
      navigate(`/logs/${anyLogId}/edit`);
      return;
    }
    setCreatingLog(true);
    try {
      // 캐시가 오래됐을 수 있다 — 자동화가 그새 빈 일지를 만들었으면 그걸 쓴다(같은 수업에 일지 2개 생기던 사고, 2026-09-04).
      const fresh = (await fetchLogsByClassIds([cls.id]))[cls.id];
      const existing = fresh?.writtenLogId ?? fresh?.anyLogId;
      if (existing) {
        navigate(fresh.writtenLogId ? `/logs/${existing}` : `/logs/${existing}/edit`);
        return;
      }
      const dateStr = cls.datetime
        ? new Date(cls.datetime).toLocaleDateString('ko-KR', { timeZone: KST, month: 'numeric', day: 'numeric' })
        : '';
      const created = await createLessonLog({
        title: `${studentName || ''} ${dateStr}`.trim(),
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

  const timeLabel = timeStr + (endTimeStr ? '–' + endTimeStr : '');

  if (compact) {
    const needsLog = !logDone;
    return (
      <div className="flex min-h-16 items-center gap-3 py-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-semibold leading-[22px]" style={{ color: TEXT_PRIMARY }}>{studentName || cls.title || '학생 미정'}</p>
          <p className="mt-1 text-xs leading-[18px] tabular-nums" style={{ color: TEXT_SECONDARY }}>{timeLabel}</p>
        </div>
        <Button variant="secondary" className="min-h-11 shrink-0 text-sm font-semibold" onClick={needsLog ? handleLogClick : handleHwClick} disabled={creatingLog}>
          {creatingLog ? '생성 중…' : needsLog ? '일지 작성' : '숙제 부여'}
        </Button>
      </div>
    );
  }

  return (
    <div className="py-4">
      <div className="mb-4 flex items-center justify-between gap-3">
        <p className="min-w-0 flex-1 text-base font-semibold" style={{ color: TEXT_PRIMARY }}>{studentName || cls.title || '학생 미정'}</p>
        <p className="shrink-0 text-sm tabular-nums" style={{ color: TEXT_SECONDARY }}>{timeLabel}</p>
      </div>
      <div className="flex items-center gap-2.5">
        {hwRequired && (hwDone ? (
          <span className="flex min-h-11 flex-1 items-center justify-center gap-1.5 text-sm" style={{ color: TEXT_SECONDARY }}><CheckIcon size={16} weight="bold" />숙제 부여 완료</span>
        ) : <Button variant="secondary" className="flex-1" onClick={handleHwClick}>숙제 부여</Button>)}
        <Button variant="secondary" className="flex-1" onClick={handleLogClick} loading={creatingLog}>{logDone ? '일지 수정' : '일지 작성'}</Button>
      </div>
    </div>
  );
}
