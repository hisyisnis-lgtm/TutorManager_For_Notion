import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '../components/shadcn/button';
import { useCachedResource } from '../hooks/useCachedResource.js';
import PageHeader from '../components/layout/PageHeader.jsx';
import LoadingSpinner from '../components/ui/LoadingSpinner.jsx';
import ErrorMessage from '../components/ui/ErrorMessage.jsx';
import EmptyState from '../components/ui/EmptyState.jsx';
import PullToRefresh from '../components/ui/PullToRefresh.jsx';
import SectionHeading from '../components/ui/SectionHeading.jsx';
import ConfirmDialog from '../components/ui/ConfirmDialog.jsx';
import { TEXT_TERTIARY } from '../constants/theme.js';
import { queryAll } from '../api/notionClient.js';
import { CONSULT_DB } from '../constants.js';
import { parseConsult, acknowledgeConsult, closeConsult } from '../api/consults.js';
import { useData } from '../context/DataContext.jsx';
import { KST } from '../utils/dateUtils.js';
import { ClipboardTextIcon } from '@phosphor-icons/react';

function formatKST(iso) {
  if (!iso) return '';
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('ko-KR', {
      timeZone: KST,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(new Date(iso)).map(({ type, value }) => [type, value]));
    return `${parts.year}.${parts.month}.${parts.day} ${parts.hour}:${parts.minute}`;
  } catch { return ''; }
}

function ConsultCard({ consult: c, studentName, onConfirm, onClose, busy, primary }) {
  const isPending = c.status === '신청됨';
  const isOpen = !c.studentId && ['확인됨', '연락중', '확정'].includes(c.status);
  const subtitle = [c.level, c.days.length ? `희망 요일 ${c.days.join('·')}` : '', c.time, formatKST(c.appliedAt)].filter(Boolean).join(' · ');
  return <article className="rounded-xl bg-card px-3 pb-3 pt-3">
    <div className="flex items-start gap-3">
      <div className="min-w-0 flex-1"><p className="break-words text-base font-semibold leading-[26px]">{c.name}{c.phone ? ` · ${c.phone}` : ''}</p>
        {subtitle && <p className="mt-0.5 break-words text-sm leading-[22px] text-muted-foreground">{subtitle}</p>}
      </div>
      <span className="shrink-0 rounded-md bg-muted px-2 py-1 text-xs font-semibold leading-[18px] text-muted-foreground">{c.status}</span>
    </div>
    {c.content && <div className="mt-3 space-y-1.5"><h3 className="text-base font-semibold leading-[26px]">상담 내용</h3><p className="whitespace-pre-wrap break-words text-base leading-[26px]">{c.content}</p></div>}
    {c.studentId && <Link to={`/students/${c.studentId}`} className="mt-2 flex min-h-11 items-center justify-between gap-3 text-sm font-semibold text-foreground"><span>학생 연결됨{studentName ? ` · ${studentName}` : ''}</span><img src={`${import.meta.env.BASE_URL}icons/app/chevron-right.svg`} width={24} height={24} alt="" aria-hidden="true" /></Link>}
    {isPending && <Button loading={busy} onClick={() => onConfirm(c.id)} variant={primary ? 'default' : 'secondary'} block size="lg" className="mt-3 text-base">확인하기</Button>}
    {isOpen && <Button loading={busy} variant="outline" onClick={() => onClose(c)} block size="lg" className="mt-3 text-base">불발 처리</Button>}
  </article>;
}

const RECENT_DAYS = 30;

export default function ConsultManagePage() {
  const { studentNameMap } = useData();
  // 상담 신청 목록 캐시(기억+갱신). 상태 변경 후 refresh()로 즉시 최신화.
  const consultsRes = useCachedResource('consult:all:v2', async () => {
    const results = await queryAll(
      CONSULT_DB,
      undefined,
      [{ timestamp: 'created_time', direction: 'descending' }],
    );
    return results.map(parseConsult);
  });
  const consults = consultsRes.data ?? [];
  const loading = consultsRes.loading;
  const [busyId, setBusyId] = useState(null);
  const [closing, setClosing] = useState(null); // 불발 처리 확인 대상

  const run = async (id, fn, failMsg) => {
    setBusyId(id);
    try {
      await fn();
      await consultsRes.refresh();
    } catch (e) {
      toast.error(`${failMsg}: ${e.message}`);
    } finally {
      setBusyId(null);
    }
  };
  const handleConfirm = (id) => run(id, () => acknowledgeConsult(id), '처리 실패');
  const handleClose = async () => {
    const c = closing;
    setClosing(null);
    await run(c.id, () => closeConsult(c.id), '불발 처리 실패');
  };

  const recentCutoff = Date.now() - RECENT_DAYS * 24 * 60 * 60 * 1000;
  const pending = consults.filter((c) => c.status === '신청됨');
  // 열린 상담 = 학생 연결 전이고 아직 닫지 않은 것. 오래됐어도 보인다 — 닫아야 목록에서 빠진다.
  const open = consults.filter((c) => !c.studentId && ['확인됨', '연락중', '확정'].includes(c.status));
  const closed = consults.filter((c) => (c.studentId || c.status === '완료' || c.status === '불발')
    && new Date(c.appliedAt).getTime() > recentCutoff);

  const section = (title, list, extraClass = '') => list.length > 0 && (
    <section className={extraClass}>
      <SectionHeading style={{ marginBottom: 12, fontSize: 20, lineHeight: '32px' }}>{title}</SectionHeading>
      <ul className="space-y-3">
        {list.map((c, index) => (
          <li key={c.id}>
            <ConsultCard
              consult={c}
              studentName={c.studentId ? studentNameMap[c.studentId] : ''}
              onConfirm={handleConfirm}
              onClose={setClosing}
              busy={busyId === c.id}
              primary={c.status === '신청됨' && index === 0}
            />
          </li>
        ))}
      </ul>
    </section>
  );

  return (
    <PullToRefresh onRefresh={consultsRes.refresh}>
      <PageHeader title="무료상담 신청" back />
      <div className="px-5 pt-5 pb-8">
        {loading || (consultsRes.refreshing && consultsRes.data === undefined) ? (
          <LoadingSpinner />
        ) : consultsRes.error ? (
          <ErrorMessage message={consultsRes.error} onRetry={consultsRes.refresh} />
        ) : consults.length === 0 ? (
          <EmptyState icon={<ClipboardTextIcon />} title="아직 무료상담 신청이 없습니다" />
        ) : (
          <>
            {section(<>미확인&nbsp;<span className="tabular-nums text-foreground">{pending.length}</span>건</>, pending)}
            {section(<>진행 중&nbsp;<span className="tabular-nums">{open.length}</span>건</>, open, pending.length > 0 ? 'mt-6' : '')}
            {section(`최근 ${RECENT_DAYS}일 마감`, closed, (pending.length + open.length) > 0 ? 'mt-6' : '')}
            <p className="text-xs mt-6 text-center" style={{ color: TEXT_TERTIARY }}>
              학생을 등록하면 같은 전화번호의 상담이 자동으로 연결돼요
            </p>
          </>
        )}
      </div>
      {closing && (
        <ConfirmDialog
          title="불발로 처리하시겠습니까?"
          message={`${closing.name}님 상담을 닫습니다. 나중에 학생으로 등록하면 다시 연결됩니다.`}
          confirmLabel="불발 처리"
          cancelLabel="취소"
          danger={false}
          onConfirm={handleClose}
          onCancel={() => setClosing(null)}
        />
      )}
    </PullToRefresh>
  );
}
