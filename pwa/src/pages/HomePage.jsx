import {
  useState,
  useEffect,
  useRef,
  useMemo } from 'react';
import { CaretRightIcon,
  CaretDownIcon,
  PlusIcon } from '@phosphor-icons/react';
import { Link,
  useNavigate } from 'react-router-dom';
import { useData } from '../context/DataContext.jsx';
import { queryPage,
  queryAll } from '../api/notionClient.js';
import { swrLoad } from '../hooks/useCachedResource.js';
import { captureAuthScope, isAuthScopeCurrent } from '../api/authState.js';
import { CLASSES_DB,
  parseClass } from '../api/classes.js';
import { attachLogInfo } from '../api/lessonLogs.js';
import { formatSessions } from '../api/payments.js';
import { isSpecialClassType } from '../utils/classTypeKind.js';
import { HOMEWORK_DB,
  parseHomework } from '../api/homework.js';
import { CONSULT_DB } from '../constants.js';
import { STATUS_ACTIVE } from '../api/students.js';
import { formatShort,
  formatTime,
  formatDuration,
  KST } from '../utils/dateUtils.js';
import PullToRefresh from '../components/ui/PullToRefresh.jsx';
import { Button } from '../components/shadcn/button';
import { getInstructorPhoto } from '../utils/instructorProfile.js';
import PendingClassCard from '../components/home/PendingClassCard.jsx';
import { usePendingClassState } from '../hooks/usePendingClassState.js';
import { PRIMARY, TEXT_PRIMARY, TEXT_SECONDARY, BG_SECTION_ALT } from '../constants/theme.js';
import AppIcon from '../components/ui/AppIcon.jsx';
import { getInstructorName } from './SettingsPage.jsx';
import './HomePage.css';

// 예정 수업을 며칠 앞까지 살필지. 과거 미결제 초과 수업은 날짜와 무관하게 포함한다
// (주 25건쯤 되는 수업 밀도에서 30일이면 queryAll 2페이지 안쪽).
const SHORTAGE_WINDOW_DAYS = 30;

// 결제 안내를 '결제가 필요해지는 날'로부터 며칠 전에 띄울지.
// 30일 창을 그대로 쓰면 9월 말 수업까지 미리 잡아둔 학생이 8월에 벌써 경고로 뜬다
// (2026-08-27 실측: 초과 9명 중 8명이 D-11 이상 남은 상태였다). 임박한 것만 남긴다.
const PAYMENT_DUE_LEAD_DAYS = 10;

function getKSTToday() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('ko-KR', {
    timeZone: KST, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (t) => parseInt(parts.find((p) => p.type === t)?.value ?? '0');
  return { year: get('year'), month: get('month') - 1, day: get('day') };
}

export default function HomePage() {
  const navigate = useNavigate();
  const { studentNameMap, classTypeMap = {}, students, studentsReady, remainingByStudent, refresh: refreshData } = useData();
  // loadShortage가 채우는 수업 인덱스.
  //  firstShortage: 학생별 '가장 이른 시간부족 수업' 일시 — 이미 결제한 시간을 넘긴 경우
  //  lastClass    : 학생별 '가장 늦은 예정 수업' 일시 — 언제까지 커버되는지 알려주는 용도
  const [classIndex, setClassIndex] = useState({ firstShortage: {}, lastClass: {} });
  const [shortageReady, setShortageReady] = useState(false);
  const [consultCount, setConsultCount] = useState(0);
  const [submittedHomework, setSubmittedHomework] = useState([]);
  const [homeworkReady, setHomeworkReady] = useState(false);
  const [homeworkError, setHomeworkError] = useState(false);
  const [todayClasses, setTodayClasses] = useState([]);
  const [todayLoading, setTodayLoading] = useState(true);
  const [todayLogsLoading, setTodayLogsLoading] = useState(true);
  const todayRequest = useRef(0);
  const [tomorrowPrepCount, setTomorrowPrepCount] = useState(0);
  // 로더 실패 시 빈 상태("오늘 수업 없음")로 위장하지 않도록 실패 배너 표시용
  const [loadFailed, setLoadFailed] = useState(false);
  const [instructorName, setInstructorName] = useState(getInstructorName);
  const [lowSessionOpen, setLowSessionOpen] = useState(false);

  // 결제 안내가 필요한 학생 — 성격이 다른 두 신호를 합친다.
  //  ① 초과: 이미 잡아둔 수업이 결제한 시간을 넘었다 (수업 formula '시간 회차 부족')
  //  ② 여유 없음: 잔여 0시간 이하 — 수업을 더 잡으려면 결제가 필요하다
  // ②를 빼면 "다음 수업도 안 잡힌 잔여 0시간" 학생을 통째로 놓친다(2026-08-25 실측 3명).
  const paymentDueRows = useMemo(() => {
    if (!shortageReady) return [];
    // '결제가 필요해지는 날' 기준 D-PAYMENT_DUE_LEAD_DAYS 안에 든 학생만 띄운다.
    //  ① 초과: 그 날 = 첫 '시간 회차 부족' 수업일
    //  ② 여유 없음: 그 날 = 마지막 예정 수업일 (그 뒤로는 수업을 못 잡으니 그때까지는 결제 필요)
    //     예정 수업이 아예 없으면 이미 끊긴 상태라 날짜를 오늘로 본다 = 항상 표시.
    const cutoff = Date.now() + PAYMENT_DUE_LEAD_DAYS * 24 * 60 * 60 * 1000;
    const withinLead = (iso) => !iso || new Date(iso).getTime() <= cutoff;

    const rows = [];
    for (const s of students) {
      if (s.status !== STATUS_ACTIVE) continue;
      const shortageAt = classIndex.firstShortage[s.id];
      const remaining = remainingByStudent[s.id];
      if (remaining == null) continue;
      if (shortageAt) {
        if (!withinLead(shortageAt)) continue;
        rows.push({ id: s.id, name: s.name, urgent: true, dueAt: shortageAt, reason: `${formatShort(shortageAt)} 수업부터 초과` });
      } else if (remaining <= 0) {
        const lastAt = classIndex.lastClass[s.id];
        if (!withinLead(lastAt)) continue;
        rows.push({
          id: s.id,
          name: s.name,
          urgent: false,
          dueAt: lastAt,
          reason: lastAt ? `잔여 ${formatSessions(remaining)}시간 · ${formatShort(lastAt)} 수업까지` : `잔여 ${formatSessions(remaining)}시간 · 다음 수업 없음`,
        });
      }
    }
    // 이미 넘긴 사람 먼저, 그다음 결제가 필요해지는 날이 이른 순.
    return rows.sort((a, b) => (b.urgent === true) - (a.urgent === true) || String(a.dueAt ?? '').localeCompare(String(b.dueAt ?? '')));
  }, [students, classIndex, remainingByStudent, shortageReady]);

  // 피드백 대기 숙제 가로 스크롤 (Embla 자유 스크롤 — 드래그·관성·끝 저항, 마우스+터치)

  const today = getKSTToday();
  const pad = n => String(n).padStart(2, '0');
  const todayStr = `${today.year}-${pad(today.month + 1)}-${pad(today.day)}`;
  const [unreadCount, setUnreadCount] = useState(() => {
    try {
      const notifications = JSON.parse(sessionStorage.getItem('ntfy_notifications') || '[]');
      const lastRead = parseInt(sessionStorage.getItem('ntfy_last_read') || '0', 10);
      return notifications.filter((n) => n.time > lastRead).length;
    } catch {
      return 0;
    }
  });

  const { state: pendingState } = usePendingClassState();

  // 결제 안내가 필요한 학생 찾기.
  //
  // ⚠️ 학생의 '잔여 시간 회차'로 판단하면 안 된다 — 강사가 앞으로의 수업을 미리 등록해두면
  //    아직 하지도 않은 수업까지 사용 시간으로 잡혀 잔여가 0이나 음수가 된다. 그래서 이 기준으로는
  //    수강중 21명 중 13명이 "부족"으로 뜨고(2026-08-25 실측) 경고가 신호 구실을 못 했다.
  //    수업 단위 formula '시간 회차 부족'은 그 수업 시점 기준이라 실제로 결제가 필요한 건만 잡힌다
  //    (같은 시점 실측 1건). 수업 캘린더가 쓰는 뱃지와 같은 출처다.
  const loadShortage = async () => {
    try {
      // ⚠️ '시간 회차 부족'은 서버 필터를 걸 수 없다 — Notion이
      //    "Unable to filter based on a formula of unknown type"으로 400을 준다(2026-08-25 확인).
      //    예정 수업은 SHORTAGE_WINDOW_DAYS치만 받고, 과거 초과는 체크박스로 함께 조회한다.
      //    수업이 시작된 뒤에도 결제 전까지 최초 초과일을 유지해야 한다.
      // 홈 로더 중 유일하게 queryAll(여러 페이지)이라 가장 무겁다 → 캐시 효과도 제일 크다.
      await swrLoad(`home:shortage:v2:${todayStr}`, async () => {
        const from = new Date();
        const to = new Date(from.getTime() + SHORTAGE_WINDOW_DAYS * 24 * 60 * 60 * 1000);
        const results = await queryAll(
          CLASSES_DB,
          {
            and: [
              { or: [
                { property: '수업 일시', date: { on_or_after: from.toISOString() } },
                { property: '회차부족_감지', checkbox: { equals: true } },
              ] },
              { property: '수업 일시', date: { on_or_before: to.toISOString() } },
              { property: '특이사항', select: { does_not_equal: '🚫 취소' } },
            ] },
          [{ property: '수업 일시', direction: 'ascending' }]
        );
        // 수업 일시 오름차순이므로, 처음 만난 부족 수업이 '가장 이른' 것이고
        // 마지막까지 덮어쓴 값이 '가장 늦은 예정 수업'이 된다.
        // 캐시에는 이 인덱스만 담는다(수업 수백 건 원본은 localStorage에 들어가지 않는다).
        const firstShortage = {};
        const lastClass = {};
        for (const cls of results.map(parseClass)) {
          for (const id of cls.studentIds ?? []) {
            if (cls.sessionShortage && !firstShortage[id]) firstShortage[id] = cls.datetime;
            if (new Date(cls.datetime).getTime() >= from.getTime()) lastClass[id] = cls.datetime;
          }
        }
        return { firstShortage, lastClass };
      }, (index) => { setClassIndex(index); setShortageReady(true); });
    } catch (e) {
      console.error('[홈] 잔여 시간 부족 수업 불러오기 오류', e); setLoadFailed(true);
    }
  };

  const loadSubmittedHomework = async () => {
    setHomeworkError(false);
    try {
      await swrLoad('home:submittedHw', async () => {
        const data = await queryPage(
          HOMEWORK_DB,
          { property: '제출 상태', select: { equals: '제출완료' } },
          [{ property: '제출일', direction: 'descending' }],
          undefined,
          20
        );
        return (data?.results ?? []).map(parseHomework);
      }, (items) => { setSubmittedHomework(items); setHomeworkReady(true); });
    } catch (e) {
      console.error('[홈] 제출된 숙제 불러오기 오류', e); setHomeworkError(true); setLoadFailed(true);
    }
  };

  const loadConsultCount = async () => {
    try {
      await swrLoad('home:consultCount', async () => {
        const data = await queryPage(
          CONSULT_DB,
          { property: '상태', select: { equals: '신청됨' } },
          undefined,
          undefined,
          100
        );
        return data?.results?.length ?? 0;
      }, setConsultCount);
    } catch (e) {
      console.error('[홈] 상담 수 불러오기 오류', e); setLoadFailed(true);
    }
  };

  const loadTodayClasses = async () => {
    const auth = captureAuthScope();
    const request = ++todayRequest.current;
    const path = window.location.hash || window.location.pathname;
    const isCurrent = () => request === todayRequest.current && isAuthScopeCurrent(auth)
      && path === (window.location.hash || window.location.pathname);
    setTodayLoading(true);
    try {
      // 키에 날짜를 넣어 날이 바뀌면 어제 캐시를 쓰지 않게 한다.
      await swrLoad(`home:today:v2:${todayStr}`, async () => {
        const data = await queryPage(
          CLASSES_DB,
          {
            and: [
              { property: '수업 일시', date: { on_or_after: `${todayStr}T00:00:00+09:00` } },
              { property: '수업 일시', date: { on_or_before: `${todayStr}T23:59:59+09:00` } },
              { property: '특이사항', select: { does_not_equal: '🚫 취소' } },
            ] },
          [{ property: '수업 일시', direction: 'ascending' }],
          undefined,
          20
        );
        const classes = (data?.results ?? []).map(parseClass);
        if (isCurrent()) {
          // 일정 요약은 일지 조회를 기다릴 필요가 없다. 마무리 카드는 확인 후 공개한다.
          setTodayClasses(classes);
          setTodayLoading(false);
          setTodayLogsLoading(true);
        }
        // 일지 '작성' 여부까지 붙인다 — relation 존재만으론 자동 생성된 빈 일지를 못 거른다(lessonLogs.js 주석).
        if (!isCurrent()) return classes;
        return attachLogInfo(classes);
      }, (list) => {
        if (!isCurrent()) return;
        setTodayClasses(list);
        setTodayLoading(false); // 캐시가 있으면 여기서 이미 화면이 찬다
        setTodayLogsLoading(false);
      });
    } catch (e) {
      if (isCurrent()) { console.error('[홈] 오늘 수업 불러오기 오류', e); setLoadFailed(true); }
    } finally {
      if (isCurrent()) setTodayLoading(false);
    }
  };

  const loadTomorrowPrep = async () => {
    try {
      const tmr = new Date(today.year, today.month, today.day + 1);
      const tomorrowStr = `${tmr.getFullYear()}-${pad(tmr.getMonth() + 1)}-${pad(tmr.getDate())}`;
      await swrLoad(`home:tomorrowPrep:${tomorrowStr}`, async () => {
        const data = await queryPage(
          CLASSES_DB,
          {
            and: [
              { property: '수업 일시', date: { on_or_after: `${tomorrowStr}T00:00:00+09:00` } },
              { property: '수업 일시', date: { on_or_before: `${tomorrowStr}T23:59:59+09:00` } },
              { property: '특이사항', select: { does_not_equal: '🚫 취소' } },
            ] },
          undefined,
          undefined,
          50
        );
        // 캐시에는 학생 수만 담는다 — 수업 원본을 통째로 넣을 이유가 없다.
        const ids = new Set();
        (data?.results ?? []).map(parseClass).forEach((c) => c.studentIds.forEach((id) => ids.add(id)));
        return ids.size;
      }, setTomorrowPrepCount);
    } catch (e) {
      console.error('[홈] 내일 수업 수 불러오기 오류', e); setLoadFailed(true);
    }
  };

  useEffect(() => {
    loadTodayClasses();
    loadConsultCount();
    loadSubmittedHomework();
    loadTomorrowPrep();
    loadShortage();
    return () => { todayRequest.current += 1; };
  }, []);

  // 설정/알림 페이지에서 돌아올 때 이름 및 뱃지 갱신 (마운트 시 1회)
  useEffect(() => {
    setInstructorName(getInstructorName());
    try {
      const notifications = JSON.parse(sessionStorage.getItem('ntfy_notifications') || '[]');
      const lastRead = parseInt(sessionStorage.getItem('ntfy_last_read') || '0', 10);
      setUnreadCount(notifications.filter((n) => n.time > lastRead).length);
    } catch {}
  }, []);

  const handleRefresh = async () => {
    setLoadFailed(false);
    await Promise.all([
      loadConsultCount(),
      loadSubmittedHomework(),
      loadTodayClasses(),
      loadTomorrowPrep(),
      loadShortage(),
      refreshData(),
    ]);
  };

  // 최근 완료된 수업 (오늘 종료된 수업) - 수업 마무리 카드용
  const nowMs = Date.now();
  // 앱 숙제는 VIP 학생 전용(정책 확정 2026-09-04) — 비VIP 수업은 일지만 쓰면 마무리다.
  // 이전엔 숙제까지 요구해서 비VIP 카드가 영영 안 사라지고 '모두 완료'로만 치워야 했다.
  const vipById = Object.fromEntries(students.map((s) => [s.id, !!s.vip]));
  const hwRequiredFor = (cls) => cls.studentIds.some((id) => vipById[id]);
  const recentlyCompleted = todayClasses.filter((cls) => {
    if (!cls.endTime) return false;
    if (new Date(cls.endTime).getTime() > nowMs) return false;
    const s = pendingState[cls.id] || {};
    if (s.dismissed) return false;
    const logDone = !!cls.writtenLogId; // 내용이 있는 일지만 '작성됨'
    const hwDone = !!s.hwDone || (cls.homeworkIds?.length ?? 0) > 0; // 서버(숙제 relation) 우선, 로컬은 보조
    if ((hwDone || !hwRequiredFor(cls)) && logDone) return false;
    return true;
  });
  const visiblePending = recentlyCompleted.slice(0, 5);
  const overflowCount = Math.max(0, recentlyCompleted.length - 5);

  // 오늘 수업 요약
  const totalMinutes = todayClasses.reduce((sum, cls) => sum + (parseInt(cls.duration) || 0), 0);

  const completedCount = todayClasses.filter(cls => cls.endTime && new Date(cls.endTime).getTime() <= nowMs).length;
  const remainingMinutes = todayClasses.filter(cls => !cls.endTime || new Date(cls.endTime).getTime() > nowMs).reduce((sum, cls) => sum + (parseInt(cls.duration) || 0), 0);
  const nextClass = todayClasses.find(cls => !cls.endTime || new Date(cls.endTime).getTime() > nowMs);
  const instructorPhoto = getInstructorPhoto();
  const hasTodayClasses = todayClasses.length > 0;
  const homeActions = [
    tomorrowPrepCount > 0 && { to: '/home/tomorrow-prep', label: '내일 수업 준비', count: tomorrowPrepCount + '명' },
    consultCount > 0 && { to: '/consult', label: '미확인 상담 신청', count: consultCount + '건' },
    { to: '/logs', label: '수업 일지' },
  ].filter(Boolean);

  return (
    <PullToRefresh onRefresh={handleRefresh}>
      <div data-instructor-home style={{ color: TEXT_PRIMARY }}>
        <div className="flex h-20 items-center gap-3 px-7 pt-2">
          <button type="button" onClick={() => navigate('/settings')} className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-label="강사 프로필 사진과 정보 수정">
            <span className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-gray-200">
              {instructorPhoto ? <img src={instructorPhoto} alt="" className="h-full w-full rounded-full object-cover" /> : <span className="absolute inset-0 overflow-hidden rounded-full"><img src="/icons/app/instructor-avatar-head.svg" width={17} height={17} alt="" aria-hidden="true" className="absolute" style={{ left: 15.5, top: 10 }} /><img src="/icons/app/instructor-avatar-shoulder.svg" width={36} height={27} alt="" aria-hidden="true" className="absolute" style={{ left: 6, top: 29 }} /></span>}
              <span className="absolute -bottom-0.5 -right-0.5 flex h-[17px] w-[17px] items-center justify-center rounded-full border border-gray-300 bg-white"><PlusIcon size={11} weight="bold" /></span>
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[17px] font-semibold leading-6" style={{ color: TEXT_PRIMARY }}>{instructorName ? instructorName + ' 강사님' : '강사님'}</span>
              <span className="flex items-center gap-1 text-xs leading-[18px]" style={{ color: TEXT_SECONDARY }}>
                오늘 수업 <strong className="font-semibold" style={{ color: TEXT_PRIMARY }}>{todayLoading ? '확인 중' : completedCount + '/' + todayClasses.length + '개 종료'}</strong>
              </span>
            </span>
          </button>
          <div className="-mr-2 flex shrink-0">
            <button type="button" onClick={() => { setUnreadCount(0); navigate('/notifications'); }} aria-label="알림" className="relative flex h-11 w-11 items-center justify-center" style={{ color: TEXT_SECONDARY }}>
              <AppIcon name="bell" size={24} tone="muted" />
              {unreadCount > 0 && <span className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full" style={{ background: PRIMARY }} />}
            </button>
            <button type="button" onClick={() => navigate('/settings')} aria-label="설정" className="flex h-11 w-11 items-center justify-center" style={{ color: TEXT_SECONDARY }}><AppIcon name="settings" size={24} tone="muted" /></button>
          </div>
        </div>

        <div className="px-7 pb-6 pt-2">
          <div className="h-1.5 overflow-hidden rounded-full bg-gray-200" role="progressbar" aria-label="오늘 수업 진행" aria-valuemin={0} aria-valuemax={todayClasses.length || 1} aria-valuenow={completedCount}>
            <div className="h-full rounded-full transition-[width] duration-200" style={{ background: PRIMARY, width: todayClasses.length ? (completedCount / todayClasses.length * 100) + '%' : '0%' }} />
          </div>
          <div className="mt-4 grid grid-cols-3 text-center">
            <div><p className="text-xs leading-[18px]" style={{ color: TEXT_SECONDARY }}>남은 수업 시간</p><p className="mt-0.5 text-base font-semibold tabular-nums">{todayLoading ? '—' : formatDuration(remainingMinutes)}</p></div>
            <div><p className="text-xs leading-[18px]" style={{ color: TEXT_SECONDARY }}>마무리 대기</p><p className="mt-0.5 text-base font-semibold tabular-nums">{todayLoading || todayLogsLoading || !studentsReady ? '—' : recentlyCompleted.length + '건'}</p></div>
            <div><p className="text-xs leading-[18px]" style={{ color: TEXT_SECONDARY }}>피드백 대기</p><p className="mt-0.5 text-base font-semibold tabular-nums">{homeworkReady ? submittedHomework.length + '건' : homeworkError ? '확인 필요' : '—'}</p></div>
          </div>
        </div>

        {loadFailed && <div className="mx-5 mb-5 flex items-center justify-between gap-3 rounded-xl bg-gray-100 px-4 py-3" role="alert">
          <p className="text-sm leading-[22px]" style={{ color: TEXT_SECONDARY }}>일부 정보를 불러오지 못했어요. 표시가 실제와 다를 수 있어요.</p>
          <Button variant="ghost" size="sm" className="shrink-0 px-1" onClick={handleRefresh}>다시 시도</Button>
        </div>}

        <section className="mx-3.5 rounded-[20px] px-3.5 pb-3 pt-2" aria-label="오늘 수업" style={hasTodayClasses ? { background: BG_SECTION_ALT } : undefined}>
          <div className="mb-1 flex min-h-11 items-center justify-between gap-3">
            <h2 className="text-lg font-semibold leading-7" style={{ color: TEXT_PRIMARY }}>오늘 수업</h2>
            <span className="text-xs leading-[18px] tabular-nums" style={{ color: TEXT_SECONDARY }}>{todayLoading ? '확인 중' : '총 ' + formatDuration(totalMinutes)}</span>
          </div>
          {todayLoading ? <div className="space-y-2 py-3" aria-label="오늘 수업 불러오는 중">{[0, 1, 2].map(i => <div key={i} className={`h-10 animate-pulse rounded-lg ${hasTodayClasses ? 'bg-gray-200' : 'bg-gray-100'}`} />)}</div> : todayClasses.length ? <ul className="space-y-1">
            {todayClasses.map(cls => {
              const names = cls.studentIds.map(id => studentNameMap[id]).filter(Boolean).map(n => n.replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}]\s*/gu, '').trim()).join(', ');
              const ended = cls.endTime && new Date(cls.endTime).getTime() <= nowMs;
              const active = cls.datetime && new Date(cls.datetime).getTime() <= nowMs && !ended;
              const status = ended ? '완료' : active ? '진행 중' : cls.id === nextClass?.id ? '다음 수업' : '예정';
              return <li key={cls.id}><Link to={'/classes/' + cls.id} className="flex min-h-12 items-center gap-3 rounded-lg py-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary" style={{ color: TEXT_PRIMARY }}>
                <span className="w-[104px] shrink-0 text-sm font-semibold tabular-nums">{formatTime(cls.datetime)}{cls.endTime ? '–' + formatTime(cls.endTime) : ''}</span>
                <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{isSpecialClassType(classTypeMap[cls.classTypeId]) ? cls.title || classTypeMap[cls.classTypeId].title : names || cls.title || (studentsReady ? '학생 미정' : '학생 정보 확인 중')}</span>
                <span className={`flex w-[104px] shrink-0 items-center justify-end gap-1 text-xs ${!ended && (active || cls.id === nextClass?.id) ? 'font-semibold' : ''}`} style={{ color: !ended && (active || cls.id === nextClass?.id) ? PRIMARY : TEXT_SECONDARY }}>
                  <span>{status}{ended && cls.duration ? ' · ' + formatDuration(parseInt(cls.duration)) : ''}</span><CaretRightIcon size={16} weight="bold" />
                </span>
              </Link></li>;
            })}
          </ul> : <div className="py-6 text-center"><p className="text-base font-semibold">{loadFailed ? '오늘 수업을 확인해 주세요' : '오늘 예정된 수업이 없어요'}</p><Button asChild variant="ghost" className="mt-2"><Link to="/classes">수업 캘린더 보기</Link></Button></div>}
        </section>

        <div className="mt-8 space-y-8 px-7 pb-6">
          {!todayLoading && !todayLogsLoading && studentsReady && recentlyCompleted.length > 0 && <section>
            <div className="mb-2 flex items-center justify-between"><h2 className="text-lg font-semibold leading-7" style={{ color: TEXT_PRIMARY }}>마무리할 일</h2><Link to="/home/pending" className="-my-2 flex min-h-11 items-center text-sm font-semibold" style={{ color: TEXT_SECONDARY }}>모두 보기{overflowCount > 0 ? ' +' + overflowCount : ''}</Link></div>
            <div className="space-y-1">
              {visiblePending.map(cls => {
                const names = cls.studentIds.map(id => studentNameMap[id]).filter(Boolean).map(n => n.replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}]\s*/gu, '').trim()).join(', ');
                const s = pendingState[cls.id] || {};
                return <PendingClassCard key={cls.id} cls={cls} studentName={isSpecialClassType(classTypeMap[cls.classTypeId]) ? cls.title || classTypeMap[cls.classTypeId].title : names} hwDone={!!s.hwDone || (cls.homeworkIds?.length ?? 0) > 0} hwRequired={hwRequiredFor(cls)} compact />;
              })}
            </div>
          </section>}

          {paymentDueRows.length > 0 && <section>
            <h2 className="text-lg font-semibold leading-7" style={{ color: TEXT_PRIMARY }}>
              <button type="button" onClick={() => setLowSessionOpen(v => !v)} aria-expanded={lowSessionOpen} className="flex min-h-11 w-full items-center justify-between gap-3 text-left">
                <span>결제 안내 필요</span><span className="flex items-center gap-2 text-sm font-normal leading-[22px] tabular-nums" style={{ color: TEXT_SECONDARY }}>{paymentDueRows.length}명<CaretDownIcon size={16} weight="bold" className={lowSessionOpen ? 'rotate-180' : ''} /></span>
              </button>
            </h2>
            <div className="reveal" data-open={lowSessionOpen}><div><div className="space-y-1 pt-1">
              {paymentDueRows.map(row => <Link key={row.id} to={'/students/' + row.id} className="block min-h-16 py-3">
                <span className="flex items-center justify-between gap-3"><span className="text-base font-semibold">{row.name}</span><CaretRightIcon size={16} weight="bold" style={{ color: TEXT_SECONDARY }} /></span>
                <span className="mt-1 block text-xs leading-[18px]" style={{ color: TEXT_SECONDARY }}>{row.reason}</span>
              </Link>)}
            </div></div></div>
          </section>}

          {submittedHomework.length > 0 && <section>
            <div className="mb-2 flex items-center justify-between"><h2 className="text-lg font-semibold leading-7" style={{ color: TEXT_PRIMARY }}>피드백 대기 숙제</h2><Link to="/homework" className="-my-2 flex min-h-11 items-center text-sm font-semibold" style={{ color: TEXT_SECONDARY }}>모두 보기</Link></div>
            <div className="space-y-1">{submittedHomework.slice(0, 3).map(hw => <Link key={hw.id} to={'/homework/' + hw.id} className="flex min-h-[72px] items-start gap-3 py-3">
              <AppIcon name="chat" size={24} tone="muted" className="mt-0.5" />
              <span className="min-w-0 flex-1"><span className="block break-keep text-[15px] font-semibold leading-[22px] [overflow-wrap:anywhere]">{hw.title}</span><span className="mt-1 block break-keep text-[13px] leading-5 [overflow-wrap:anywhere]" style={{ color: TEXT_SECONDARY }}>{hw.studentIds.map(id => studentNameMap[id]).filter(Boolean).join(', ') || '학생'}</span></span><CaretRightIcon size={16} weight="bold" className="shrink-0 self-center" style={{ color: TEXT_SECONDARY }} />
            </Link>)}</div>
          </section>}

          <section aria-label="빠른 이동">
            <h2 className="mb-2 text-lg font-semibold leading-7" style={{ color: TEXT_PRIMARY }}>수업 관리</h2>
            <div className="space-y-0">
              {homeActions.map(action => <Link key={action.to} to={action.to} className="flex min-h-14 items-center gap-3 py-3">
                <span className="min-w-0 flex-1 break-keep text-[15px] font-semibold leading-[22px]" style={{ color: TEXT_PRIMARY }}>{action.label}</span>
                {action.count && <span className="shrink-0 text-[13px] leading-5" style={{ color: TEXT_SECONDARY }}>{action.count}</span>}
                <CaretRightIcon size={16} weight="bold" className="shrink-0" style={{ color: TEXT_SECONDARY }} />
              </Link>)}
            </div>
          </section>
        </div>
      </div>
    </PullToRefresh>
  );
}
