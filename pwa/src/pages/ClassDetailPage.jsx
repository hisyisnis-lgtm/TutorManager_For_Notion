import {
  useParams,
  useNavigate,
  Link } from 'react-router-dom';
import { useCachedResource } from '../hooks/useCachedResource.js';
import { Button } from '../components/shadcn/button';
import { CaretRightIcon } from '@phosphor-icons/react';
import PageHeader from '../components/layout/PageHeader.jsx';
import LoadingSpinner from '../components/ui/LoadingSpinner.jsx';
import ErrorMessage from '../components/ui/ErrorMessage.jsx';
import Badge from '../components/ui/Badge.jsx';
import ClassCancelledBadge from '../components/classes/ClassCancelledBadge.jsx';
import { getPage, queryPage } from '../api/notionClient.js';
import { parseLessonLog, isEmpty, fetchLogsByClassIds } from '../api/lessonLogs.js';
import LessonLogBody from '../components/lessonLogs/LessonLogBody.jsx';
import StudentDetailAvatar from '../components/students/StudentDetailAvatar.jsx';
import { formatDuration, formatDateTime, formatTime } from '../utils/dateUtils.js';
import { parseClass,
  notesColor,
  CLASSES_DB } from '../api/classes.js';
import { useData } from '../context/DataContext.jsx';
import { stripEmoji } from '../utils/stringUtils.js';
import { isOnlineGroupTitle, isSpecialClassType } from '../utils/classTypeKind.js';
import {
  TEXT_PRIMARY,
  TEXT_SECONDARY } from '../constants/theme.js';

function Row({ label, value }) {
  if (value === null || value === undefined || value === '' ) return null;
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '5px 0' }}>
      <span style={{ fontSize: 14, color: TEXT_SECONDARY, flexShrink: 0 }}>{label}</span>
      <span style={{ fontSize: 14, color: TEXT_PRIMARY, fontWeight: 400, textAlign: 'right', wordBreak: 'break-word' }}>{value}</span>
    </div>
  );
}

/**
 * 이 수업의 **직전 수업 일지**를 학생별로 가져온다 — 내일 수업 준비 화면과 같은 자료.
 * (내일 것만 보던 걸 아무 수업에서나 볼 수 있게 한 것뿐이라, 카드 본문은 LessonLogBody 공용.)
 * 2:1 수업은 학생마다 직전 일지가 다르므로 학생 수만큼 만든다.
 */
async function loadPrepSlides(cls) {
  // 학생별로 병렬 — 2:1 수업에서 순서대로 기다리면 왕복이 두 배가 된다.
  const slides = await Promise.all((cls.studentIds ?? []).map(async (sid) => {
    try {
      const prev = await queryPage(
        CLASSES_DB,
        {
          and: [
            { property: '학생', relation: { contains: sid } },
            // 이 수업 '이전'이 기준이다 — 완료된 수업을 열어봐도 그때의 준비 내용이 나온다.
            { property: '수업 일시', date: { before: cls.datetime } },
            // ⛔ '일지가 붙은 수업'으로 좁히지 않는다 — 수업 완료 시 빈 일지가 자동 생성되므로
            //    이 조건은 내용 유무를 못 가리고, 진짜 직전 수업을 건너뛰어 날짜가 틀어진다(2026-08-27).
            { property: '특이사항', select: { does_not_equal: '🚫 취소' } },
          ],
        },
        [{ property: '수업 일시', direction: 'descending' }],
        undefined,
        1
      );
      const page = (prev?.results ?? [])[0];
      if (!page) return null;
      const prevClass = parseClass(page);
      const logId = prevClass.lessonLogIds?.[0];
      // 일지가 없어도 '직전 수업이 언제였는지'는 알려준다 — 날짜가 맞아야 카드를 믿는다.
      // 학생 이름은 캐시에 넣지 않는다 — 이름이 바뀌면 옛 이름이 남는다. 렌더에서 map으로 푼다.
      return {
        studentId: sid,
        prevClassDate: prevClass.datetime,
        log: logId ? parseLessonLog(await getPage(logId)) : null,
      };
    } catch (e) {
      // 준비 자료가 없다고 수업 상세 자체가 막히면 안 된다 — 조용히 건너뛴다.
      console.error('[수업 상세] 직전 일지 로드 오류', sid, e);
      return null;
    }
  }));
  return slides.filter(Boolean);
}

export default function ClassDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { studentNameMap, classTypeMap, students = [] } = useData();
  // 수업 정보 + 수업 준비를 **한 캐시에 함께** 담는다.
  //  - 따로 두면 정보가 먼저 뜨고 준비 카드만 몇 초 뒤 튀어나온다(2026-08-27 지적).
  //  - 한 덩어리면 재방문 때 localStorage에서 **둘 다 즉시** 그려진다(로딩 없음).
  // 편집 후 ClassFormPage가 invalidateCache('class')를 부르므로 이 키도 함께 비워진다.
  const res = useCachedResource(`class:full:v2:${id}`, async () => {
    const parsed = parseClass(await getPage(id));
    // 이 수업의 일지 — 쓴 일지(writtenLogId)와 빈 일지(anyLogId)를 구분해 '작성됨/미작성'을 정확히 낸다.
    const [logs, prep] = await Promise.all([fetchLogsByClassIds([id]), loadPrepSlides(parsed)]);
    return { cls: parsed, prep, logInfo: logs[id] ?? null };
  });
  const cls = res.data?.cls ?? null;
  const prep = res.data?.prep ?? [];
  const logInfo = res.data?.logInfo ?? null;
  const loading = res.loading;
  const error = res.error;

  if (loading) return <><PageHeader title="수업 상세" back /><LoadingSpinner /></>;
  if (error || !cls) return <><PageHeader title="수업 상세" back /><ErrorMessage variant="page" message={error || '불러올 수 없습니다'} /></>;

  const studentNames = cls.studentIds.map((sid) => studentNameMap[sid]).filter(Boolean).join(', ');
  const ct = classTypeMap[cls.classTypeId];
  const isGroup = isOnlineGroupTitle(ct?.title);
  const isSpecial = isSpecialClassType(ct);
  const dt = cls.datetime ? `${formatDateTime(cls.datetime)}${cls.endTime ? `–${formatTime(cls.endTime)}` : ''}` : '';
  const nc = notesColor(cls.notes);
  const isCancelled = !!cls.notes?.includes('취소');
  const locationText = [cls.location, cls.locationMemo].filter(Boolean).join(' · ');
  const linkedParticipants = cls.studentIds.map(studentId => {
    const student = students.find(item => item.id === studentId);
    return { studentId, name: stripEmoji(studentNameMap[studentId] || student?.name || '학생'), gender: student?.gender };
  });
  // 명단의 이름은 학생 ID가 아니다. 같은 이름의 등록 학생 사진에 연결하지 않는다.
  const guests = (isGroup || isSpecial) ? (cls.roster || '').split(/[,\n]+/).map(name => name.trim()).filter(Boolean).map((name, i) => ({ key: 'guest:' + i, name })) : [];
  const participants = [...linkedParticipants, ...guests];
  const showClassTitle = isGroup || isSpecial || participants.length === 0;

  return <>
    <PageHeader title="수업 상세" back action={<Button variant="ghost" className="px-2" onClick={() => navigate(`/classes/${id}/edit`)}>편집</Button>} />
    <div className="px-5 pt-5 pb-8 space-y-6">
      <section className="text-center">
        {showClassTitle && <h1 className="mb-4 text-xl font-semibold leading-8">{cls.title || ct?.title || '수업'}</h1>}
        {participants.length > 0 && <div className="mb-1 flex flex-wrap justify-center gap-x-5 gap-y-4">
          {participants.map(participant => <div key={participant.studentId || participant.key} className="min-w-0 flex-1 basis-[88px] max-w-[175px]">
            <StudentDetailAvatar studentId={participant.studentId} name={participant.name} gender={participant.gender} />
            <h1 className="break-words text-xl font-semibold leading-8">{participant.name}</h1>
          </div>)}
        </div>}
        <p className={`text-sm leading-[22px] text-muted-foreground${isCancelled ? ' line-through decoration-1' : ''}`}>{dt}</p>
        <div className={isCancelled ? 'mt-2' : 'mt-1'}>{isCancelled ? <ClassCancelledBadge /> : <p className="text-[13px] leading-5 text-muted-foreground">{stripEmoji(cls.status)}</p>}</div>
      </section>
      <section className="text-sm leading-[22px]">
        <Row label="수업 유형" value={ct?.title} />
        <Row label="수업 시간" value={cls.duration ? formatDuration(parseInt(cls.duration)) : null} />
        <Row label="장소" value={locationText} />
        <Row label="특이사항" value={cls.notes && !isCancelled ? <Badge label={stripEmoji(cls.notes)} bg={nc?.bg || 'bg-gray-100'} text={nc?.text || 'text-gray-500'} /> : null} />
        {cls.noteMemo && <div className="pt-3"><p className="text-muted-foreground">메모</p><p className="mt-1 whitespace-pre-wrap">{cls.noteMemo}</p></div>}
        <Row label="전화번호" value={cls.phone} />
      </section>
      {(logInfo?.writtenLogId || (!isCancelled && logInfo?.anyLogId)) && <section>
        <h2 className="mb-3 text-lg font-semibold leading-7">수업 일지</h2>
        <Link to={logInfo.writtenLogId ? `/logs/${logInfo.writtenLogId}` : `/logs/${logInfo.anyLogId}/edit`} className="press flex min-h-[68px] items-start gap-3 rounded-xl bg-white p-4">
          <span className="min-w-0 flex-1"><span className="block text-base font-semibold leading-[26px]">{studentNames || '수업'} 일지</span><span className="mt-1 block text-sm leading-[22px] text-muted-foreground">{logInfo.writtenLogId ? '작성한 수업 내용을 확인해요.' : '수업 후 작성할 내용을 확인해요.'}</span></span>
          <CaretRightIcon size={18} weight="bold" className="mt-1 shrink-0" />
        </Link>
      </section>}
      {prep.map(slide => <section key={slide.studentId}>
        <h2 className="mb-3 text-lg font-semibold leading-7">직전 수업 일지{prep.length > 1 && studentNameMap[slide.studentId] ? ` · ${stripEmoji(studentNameMap[slide.studentId])}` : ''}</h2>
        <p className="mb-4 text-sm leading-[22px] text-muted-foreground">{new Date(slide.prevClassDate).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'short' })}</p>
        {!slide.log || isEmpty(slide.log) ? <p className="py-5 text-center text-sm text-muted-foreground">직전 수업 일지가 아직 작성되지 않았어요.</p> : <LessonLogBody log={slide.log} />}
      </section>)}
      {cls.studentIds.map(sid => <Button key={sid} type="button" variant="outline" block size="lg" onClick={() => navigate(`/students/${sid}/classes`)}>{cls.studentIds.length > 1 && studentNameMap[sid] ? `${stripEmoji(studentNameMap[sid])} 수업 관리` : '학생 수업 관리'}</Button>)}
    </div>
  </>;
}
