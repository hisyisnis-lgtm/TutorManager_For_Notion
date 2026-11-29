import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Button } from '../components/shadcn/button';
import { Textarea } from '../components/shadcn/textarea';
import PageHeader from '../components/layout/PageHeader.jsx';
import SubmitButton from '../components/ui/SubmitButton.jsx';
import LoadingSpinner from '../components/ui/LoadingSpinner.jsx';
import ErrorMessage from '../components/ui/ErrorMessage.jsx';
import { getPage, deletePage } from '../api/notionClient.js';
import { invalidateCache } from '../hooks/useCachedResource.js';
import useUnsavedChanges from '../hooks/useUnsavedChanges.js';
import ConfirmDialog from '../components/ui/ConfirmDialog.jsx';
import StudentDetailAvatar from '../components/students/StudentDetailAvatar.jsx';
import { parseLessonLog, updateLessonLog, ENGAGEMENT_OPTIONS } from '../api/lessonLogs.js';
import { useData } from '../context/DataContext.jsx';
import { TEXT_PRIMARY } from '../constants/theme.js';

const LABEL_STYLE = { fontSize: 16, lineHeight: '26px', color: TEXT_PRIMARY, display: 'block', marginBottom: 8, fontWeight: 600 };

export default function LessonLogFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { studentNameMap, students = [] } = useData();

  const [log, setLog] = useState(null);
  const [form, setForm] = useState({
    content: '',
    homework: '',
    nextPrepare: '',
    engagement: '',
    memo: '',
  });
  // 저장 버튼 비활성 판정용 원본 스냅샷 — 바뀐 게 없으면 저장할 이유가 없다.
  const [initial, setInitial] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [error, setError] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [loadedId, setLoadedId] = useState(null);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setError(null);
    setLoadedId(null);
    setLog(null);
    setInitial(null);
    setShowDeleteConfirm(false);
    const load = async () => {
      try {
        const page = await getPage(id);
        if (cancelled) return;
        const parsed = parseLessonLog(page);
        setLog(parsed);
        const loaded = {
          content: parsed.content,
          homework: parsed.homework,
          nextPrepare: parsed.nextPrepare,
          engagement: parsed.engagement || '',
          memo: parsed.memo,
        };
        setForm(loaded);
        setInitial(loaded);
        setLoadedId(id);
      } catch (e) {
        if (!cancelled) setLoadError(e.message || '수업 일지를 불러오지 못했어요.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [id, loadAttempt]);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const canEdit = !loading && loadedId === id && initial !== null;
  const isDirty = canEdit && JSON.stringify(form) !== JSON.stringify(initial);
  const leaveGuard = useUnsavedChanges(isDirty);
  const blockedReason = !isDirty ? '변경된 내용이 없어요.' : null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canEdit || !isDirty || saving || deleting) return;
    setSaving(true);
    setError(null);
    try {
      await updateLessonLog(id, form);
      invalidateCache('lessonLogs');
      invalidateCache('class'); // 수업 상세의 일지 연결 정보도 stale 방지
      leaveGuard.markSaved();
      navigate(-1);
    } catch (e) {
      setError(e.message);
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!canEdit || saving || deleting) return;
    setDeleting(true);
    try {
      await deletePage(id);
      invalidateCache('lessonLogs');
      invalidateCache('class');
      leaveGuard.markSaved();
      // navigate(-1)은 방금 지운 일지의 상세로 돌아간다 — Notion은 휴지통 페이지도 GET에 그대로 내려줘
      // "안 지워진 것"처럼 보였다(2026-09-07). 지운 것의 화면으로 돌아가지 말고 목록으로.
      navigate('/logs', { replace: true });
    } catch (e) {
      setError(e.message);
      setShowDeleteConfirm(false);
      setDeleting(false);
    }
  };

  if (loading) return <><PageHeader title="수업 일지" back /><LoadingSpinner /></>;
  if (!canEdit) return (
    <>
      <PageHeader title="수업 일지" back />
      <ErrorMessage variant="page"
        message={loadError || '수업 일지를 불러오지 못했어요.'}
        onRetry={() => setLoadAttempt((attempt) => attempt + 1)}
      />
    </>
  );

  const participants = (log?.studentIds || []).map(studentId => {
    const student = students.find(item => item.id === studentId);
    return { studentId, name: studentNameMap[studentId] || student?.name || '학생', gender: student?.gender };
  });

  return (
    <>
      <PageHeader title="수업 일지 편집" back />

      <form onSubmit={handleSubmit} className="px-5 pt-5 pb-8 space-y-5">
        {participants.length > 0 && (
          <div className="pb-1 text-center">
            <div className="flex flex-wrap justify-center gap-x-5 gap-y-4">
              {participants.map(participant => <div key={participant.studentId} className="min-w-0 flex-1 basis-[88px] max-w-[175px]">
                <StudentDetailAvatar studentId={participant.studentId} name={participant.name} gender={participant.gender} />
                <h1 className="break-words text-xl font-semibold leading-8">{participant.name}</h1>
              </div>)}
            </div>
            <p className="mt-1 text-sm text-muted-foreground">수업 일지</p>
          </div>
        )}

        {error && <p role="alert" className="text-sm leading-[22px] text-destructive">{error}</p>}

        <div>
          <label htmlFor="lesson-content" style={LABEL_STYLE}>오늘 내용</label>
          <Textarea id="lesson-content"
            disabled={saving || deleting}
            value={form.content}
            onChange={set('content')}
            rows={4}
            placeholder="이번 수업에서 다룬 내용을 입력하세요"
          />
        </div>

        <div>
          <label htmlFor="lesson-homework" style={LABEL_STYLE}>숙제</label>
          <Textarea id="lesson-homework"
            disabled={saving || deleting}
            value={form.homework}
            onChange={set('homework')}
            rows={3}
            placeholder="내준 숙제를 입력하세요"
          />
        </div>

        <div>
          <label htmlFor="lesson-next-prepare" style={LABEL_STYLE}>다음 수업 준비</label>
          <Textarea id="lesson-next-prepare"
            disabled={saving || deleting}
            value={form.nextPrepare}
            onChange={set('nextPrepare')}
            rows={3}
            placeholder="다음 수업 계획을 입력하세요"
          />
        </div>

        <div>
          <span style={LABEL_STYLE}>학생 참여도</span>
          <div className="grid grid-cols-3 gap-2" role="group" aria-label="학생 참여도">
            <button
              type="button"
              disabled={saving || deleting}
              onClick={() => setForm((f) => ({ ...f, engagement: '' }))}
              aria-pressed={!form.engagement}
              className={`seg-option py-3 rounded-xl text-sm font-semibold ${
                !form.engagement ? 'seg-on-neutral' : 'seg-off'
              }`}
            >
              미선택
            </button>
            {ENGAGEMENT_OPTIONS.map((opt) => (
              <button
                key={opt}
                aria-pressed={form.engagement === opt}
                type="button"
                disabled={saving || deleting}
                onClick={() => setForm((f) => ({ ...f, engagement: opt }))}
                className={`seg-option py-3 rounded-xl text-sm font-semibold ${
                  form.engagement === opt
                    ? 'seg-on-neutral'
                    : 'seg-off'
                }`}
              >
                {opt}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label htmlFor="lesson-memo" style={LABEL_STYLE}>메모 (특이사항)</label>
          <Textarea id="lesson-memo"
            disabled={saving || deleting}
            value={form.memo}
            onChange={set('memo')}
            rows={2}
            placeholder="특이사항이 있으면 입력하세요"
          />
        </div>

        <SubmitButton htmlType="submit" loading={saving} blockedReason={blockedReason} style={{ marginTop: 8 }}>
          저장하기
        </SubmitButton>

        <Button
          variant="ghost"
          block
          disabled={saving || deleting}
          onClick={() => setShowDeleteConfirm(true)}
          className="mt-1 min-h-11 text-destructive"
        >
          수업 일지 삭제
        </Button>
      </form>

      {showDeleteConfirm && (
        <ConfirmDialog
          title="수업 일지를 삭제하시겠습니까?"
          message="삭제한 데이터는 복구할 수 없습니다."
          onConfirm={handleDelete}
          onCancel={() => setShowDeleteConfirm(false)}
          loading={deleting}
        />
      )}
      {leaveGuard.showLeaveConfirm && (
        <ConfirmDialog
          title="작성 중인 내용을 두고 나갈까요?"
          message="저장하지 않은 변경 내용이 사라져요."
          confirmLabel="나가기"
          cancelLabel="계속 작성"
          onConfirm={leaveGuard.confirmLeave}
          onCancel={leaveGuard.cancelLeave}
          loading={saving || deleting}
        />
      )}
    </>
  );
}
