import { useState, useEffect, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import { Button } from '../components/shadcn/button';
import { Card, CardContent } from '../components/shadcn/card';
import PageHeader from '../components/layout/PageHeader.jsx';
import LoadingSpinner from '../components/ui/LoadingSpinner.jsx';
import ErrorMessage from '../components/ui/ErrorMessage.jsx';
import EmptyState from '../components/ui/EmptyState.jsx';
import LessonLogBody from '../components/lessonLogs/LessonLogBody.jsx';
import StudentDetailAvatar from '../components/students/StudentDetailAvatar.jsx';
import { getPage } from '../api/notionClient.js';
import { parseLessonLog } from '../api/lessonLogs.js';
import { parseClass } from '../api/classes.js';
import { formatDateTime, formatTime } from '../utils/dateUtils.js';
import { useData } from '../context/DataContext.jsx';

/**
 * 수업 일지 상세 — **읽기 전용**. 편집은 카드 안 '편집' 버튼으로 `/logs/:id/edit`에 들어간다.
 * 목록·수업 카드에서 바로 편집 화면으로 던지면 읽으려고 눌렀다가 입력폼을 만나게 된다
 * (ClassDetailPage·PaymentDetailPage와 같은 판단, 2026-08-26).
 * 본문은 내일수업준비 카드와 같은 컴포넌트(LessonLogBody)를 쓴다.
 */
export default function LessonLogDetailPage() {
  const { id } = useParams();
  const { studentNameMap, students = [] } = useData();

  const [log, setLog] = useState(null);
  const [cls, setCls] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const parsed = parseLessonLog(await getPage(id));
      setLog(parsed);
      // 일지에 연결된 수업이 있으면 일시를 함께 보여준다(언제 수업의 일지인지가 먼저 궁금하다).
      if (parsed.classId) {
        try {
          setCls(parseClass(await getPage(parsed.classId)));
        } catch {
          // 수업이 지워졌을 수 있다 — 일지 본문은 그대로 보여준다.
        }
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  if (loading) return <><PageHeader title="수업 일지" back /><LoadingSpinner /></>;
  if (error) return <><PageHeader title="수업 일지" back /><ErrorMessage variant="page" message={error} onRetry={load} /></>;
  if (!log) return null;
  // 뒤로가기로 지운 일지에 다시 들어올 수 있다(Notion은 휴지통 페이지도 200) — 멀쩡한 일지처럼 그리지 않는다.
  if (log.deleted) return <><PageHeader title="수업 일지" back /><EmptyState title="삭제된 일지예요" description="이 일지는 휴지통으로 옮겨졌어요." /></>;

  const participants = log.studentIds.map(studentId => {
    const student = students.find(item => item.id === studentId);
    return { studentId, name: studentNameMap[studentId] || student?.name || '학생', gender: student?.gender };
  });

  return (
    <>
      <PageHeader title="수업 일지" back action={<Link to={`/logs/${id}/edit`}><Button variant="ghost">편집</Button></Link>} />

      <div className="px-5 pt-5 pb-8">
        <div className="mb-4 text-center">
          {participants.length ? <div className="flex flex-wrap justify-center gap-x-5 gap-y-4">
            {participants.map(participant => <div key={participant.studentId} className="min-w-0 flex-1 basis-[88px] max-w-[175px]">
              <StudentDetailAvatar studentId={participant.studentId} name={participant.name} gender={participant.gender} />
              <h1 className="break-words text-xl font-semibold leading-8">{participant.name}</h1>
            </div>)}
          </div> : <h1 className="text-xl font-semibold leading-8">{log.title || '수업 일지'}</h1>}
          {cls?.datetime && <p className="mt-1 text-sm leading-[22px] text-muted-foreground tabular-nums">{formatDateTime(cls.datetime)}{cls.endTime && `–${formatTime(cls.endTime)}`}</p>}
        </div>
        <Card className="border-0 shadow-none"><CardContent className="p-4">
          <LessonLogBody log={log} />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
