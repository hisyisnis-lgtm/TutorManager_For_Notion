import { useState, useEffect, useCallback, useRef } from 'react';
import { captureAuthScope, isAuthScopeCurrent } from '../../api/authState.js';
import { toast } from 'sonner';
import { useNavigate } from 'react-router-dom';
import { CaretRightIcon } from '@phosphor-icons/react';
import { Button } from '../../components/shadcn/button';
import { peekCache, peekCacheSavedAt, writeCacheValue, trackRevalidation, pruneRevalidations } from '../../hooks/useCachedResource.js';
import { fetchMyClasses } from '../../api/bookingApi.js';
import { markViewed } from '../../utils/homeworkViewed.js';
import { DAY_KR, timeToMin, formatDuration, addMonths } from '../../utils/dateUtils.js';
import ClassCard, { LOCATION_LABEL } from './ClassCard.jsx';
import { KAKAO_CHANNEL_CHAT_URL } from '../../constants.js';
import './StudentApp.css';
import AppIcon from '../../components/ui/AppIcon.jsx';

function HwCard({ hw, primary, onMarkViewed }) {
  const navigate = useNavigate();
  const pending = hw.status === '미제출';
  const feedback = hw.status === '피드백완료';
  const fileCount = hw.submitFiles?.length ?? 0;
  return <button type="button" className={`student-homework-row ${pending ? 'student-homework-row--pending' : ''}`}
    onClick={() => { onMarkViewed?.(); navigate(`/personal/homework/${hw.id}`); }}>
    <span className="student-homework-row__copy">
      {pending && <span className="student-homework-row__status">미제출</span>}
      <span className="student-homework-row__heading">
        <span className="student-homework-row__title">{hw.title}</span>
        {!pending && <span className={feedback ? 'student-homework-row__status' : 'student-homework-row__meta'}>{feedback ? '새 피드백' : '제출 완료'}</span>}
        {!pending && <CaretRightIcon size={14} weight="bold" aria-hidden />}
      </span>
      <span className="student-homework-row__description">{pending ? hw.content : feedback ? '선생님의 새 피드백이 도착했어요' : '선생님이 확인하고 있어요'}{!pending && fileCount > 0 ? ` · 제출 파일 ${fileCount}개` : ''}</span>
    </span>
    {pending && <span className={`student-homework-row__action ${primary ? 'student-homework-row__action--primary' : ''}`}>숙제 확인</span>}
  </button>;
}

function NextClassSummary({ cls, todayStr, nowMin }) {
  if (!cls) return null;
  const start = timeToMin(cls.startTime);
  const end = start + cls.durationMin;
  const endTime = `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
  const ongoing = cls.date === todayStr && nowMin >= start && nowMin < end;
  const date = new Date(cls.date + 'T00:00:00Z');
  const when = cls.date === todayStr ? '오늘' : `${date.getUTCMonth() + 1}월 ${date.getUTCDate()}일 ${DAY_KR[date.getUTCDay()]}요일`;
  return <><h2 className="student-next-class__title">{ongoing ? '지금 수업 중이에요' : `${when} 수업이 있어요`}</h2>
    <p className="student-next-class__detail"><strong className="tabular-nums">{cls.startTime}–{endTime}</strong><span>· {[LOCATION_LABEL[cls.location] ?? cls.location, formatDuration(cls.durationMin)].filter(Boolean).join(' · ')}</span></p></>;
}

function EmptyHome({ onOpenGuide, onSwitchToHanul, homeworkEnabled }) {
  const items = [
    { label: '앱 이용 가이드', description: '수업 확인부터 숙제 제출까지', onClick: onOpenGuide },
    { label: '선생님께 문의', description: '수업·일정이 궁금할 때', href: KAKAO_CHANNEL_CHAT_URL },
    { label: '하늘하늘 소식', description: '수업 이야기와 중국어 학습 팁', onClick: onSwitchToHanul },
  ];
  return <div className="student-empty-home">
    <div className="student-empty-home__intro"><span className="student-empty-home__icon"><AppIcon name="calendar" size={22} /></span>
      <div><h2>수업 전, 가볍게 둘러봐요</h2><p>{homeworkEnabled ? '수업과 숙제가 등록되면' : '수업이 등록되면'}<br />이곳에서 바로 확인할 수 있어요.</p></div>
    </div>
    <div className="student-help-list">{items.map(({ label, description, href, onClick }) => {
      const Tag = href ? 'a' : 'button';
      return <Tag key={label} className="student-help-list__item" {...(href ? { href, target: '_blank', rel: 'noopener noreferrer' } : { type: 'button', onClick })}>
        <span><strong>{label}</strong><span>{description}</span></span><CaretRightIcon size={16} weight="bold" aria-hidden />
      </Tag>;
    })}</div>
  </div>;
}

// Start after authentication, alongside student information, without fetching twice.
export function useHomeUpcoming(studentToken, { enabled = true, refreshKey = 0, onUpcomingLoaded } = {}) {
  const callbackRef = useRef(onUpcomingLoaded);
  callbackRef.current = onUpcomingLoaded;
  const [upcoming, setUpcoming] = useState([]);
  const [upcomingLoading, setUpcomingLoading] = useState(true);
  // 캐시 없는 첫 방문에서 네트워크 실패를 "수업 없음" 빈 상태로 위장하지 않기
  const [upcomingError, setUpcomingError] = useState(false);
  const [upcomingRefreshing, setUpcomingRefreshing] = useState(false);
  const upcomingRequestId = useRef(0);
  const dataScope = useRef(studentToken);
  const upcomingLastSuccess = useRef(peekCacheSavedAt(`student:upcoming:${studentToken}`));

  const loadInitialData = useCallback(async () => {
    if (!enabled || !studentToken) return;
    const auth = captureAuthScope(`student:${studentToken}`);
    if (!isAuthScopeCurrent(auth)) return;
    if (dataScope.current !== studentToken) {
      dataScope.current = studentToken;
      upcomingLastSuccess.current = peekCacheSavedAt(`student:upcoming:${studentToken}`);
      setUpcoming([]);
      setUpcomingError(false);
      setUpcomingLoading(true);
    }
    const request = ++upcomingRequestId.current;
    const isCurrent = () => request === upcomingRequestId.current && isAuthScopeCurrent(auth);
    // 캐시 있으면 즉시 표시(홈 첫 화면 빠르게), 뒤에서 갱신. dot 판정(onUpcomingLoaded)은
    // 최신 데이터로만 — 옛 목록으로 새 수업 점을 잘못 띄우지 않게.
    const CK = `student:upcoming:${studentToken}`;
    const cached = peekCache(CK);
    if (cached) {
      setUpcoming(cached);
      setUpcomingLoading(false);
    } else if (!upcomingLastSuccess.current) {
      setUpcomingLoading(true);
    }
    setUpcomingRefreshing(true);
    try {
      const kst = new Date(Date.now() + 9 * 60 * 60 * 1000);
      const thisMonth = `${kst.getUTCFullYear()}-${String(kst.getUTCMonth() + 1).padStart(2, '0')}`;
      const today = `${thisMonth}-${String(kst.getUTCDate()).padStart(2, '0')}`;
      const nowMin = kst.getUTCHours() * 60 + kst.getUTCMinutes();
      const months = [thisMonth, addMonths(thisMonth, 1), addMonths(thisMonth, 2)];
      const completed = new Array(months.length);
      const upcomingFrom = lists => lists.flat().filter(c => !c.isCancelled && (
        c.date > today || (c.date === today && timeToMin(c.startTime) + c.durationMin > nowMin)
      )).sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
      const all = await trackRevalidation(async () => {
        const results = await Promise.allSettled(months.map(async (month, index) => {
          const classes = await fetchMyClasses(studentToken, month);
          if (!isCurrent()) return classes;
          writeCacheValue(`student:classes:${studentToken}:${month}`, classes, auth);
          completed[index] = classes;
          // A later month cannot be next until every earlier month is known.
          const prefix = [];
          for (const list of completed) {
            if (!list) break;
            prefix.push(list);
          }
          const knownUpcoming = upcomingFrom(prefix);
          if (knownUpcoming.length) {
            setUpcoming(knownUpcoming);
            setUpcomingLoading(false);
            setUpcomingError(false);
          }
          return classes;
        }));
        const failure = results.find(result => result.status === 'rejected');
        if (failure) throw failure.reason;
        return upcomingFrom(results.map(result => result.value));
      }, { key: CK, label: '다음 수업', lastSuccessAt: upcomingLastSuccess.current,
        retry: () => loadInitialData(), isCurrent });
      if (!isCurrent()) return;
      // Only the complete window updates counts, dots and the aggregate cache.
      setUpcoming(all);
      setUpcomingError(false);
      writeCacheValue(CK, all, auth);
      upcomingLastSuccess.current = Date.now();
      callbackRef.current?.(all);
    } catch {
      if (!isCurrent()) return;
      setUpcomingError(true);
    } finally {
      if (isCurrent()) { setUpcomingLoading(false); setUpcomingRefreshing(false); }
    }
  }, [studentToken, enabled]);

  useEffect(() => { loadInitialData(); return () => { upcomingRequestId.current += 1; pruneRevalidations(); }; }, [loadInitialData, refreshKey]);

  const sameScope = dataScope.current === studentToken;
  return { upcoming: sameScope ? upcoming : [], upcomingLoading: !sameScope || upcomingLoading,
    upcomingError: sameScope && upcomingError, upcomingRefreshing, upcomingLastSuccess, loadInitialData };
}

// ===== 홈 탭 =====
export default function HomeTab({ studentToken, studentLoaded, onUpcomingLoaded, hwAlerts,
  hwLoading = false, hwRefreshing = false, hwError = null, hwLastSuccessAt = null, onRetryHomework,
  homeworkEnabled = true, onSwitchToClasses, onOpenGuide, onSwitchToHanul, upcomingState }) {
  const nowKST = new Date(Date.now() + 9 * 60 * 60 * 1000);
  const todayStr = `${nowKST.getUTCFullYear()}-${String(nowKST.getUTCMonth() + 1).padStart(2, '0')}-${String(nowKST.getUTCDate()).padStart(2, '0')}`;
  const nowMin = nowKST.getUTCHours() * 60 + nowKST.getUTCMinutes();
  const localUpcoming = useHomeUpcoming(studentToken, { enabled: !upcomingState, onUpcomingLoaded });
  const { upcoming, upcomingLoading, upcomingError, upcomingRefreshing, upcomingLastSuccess, loadInitialData } = upcomingState ?? localUpcoming;

  // 잡혀 있는 수업은 결제 잔여와 무관하게 전부 보여준다.
  //
  // 이전에는 학생 '잔여 시간 회차'로 목록을 잘라냈지만 두 겹으로 틀렸다.
  // ① 단위 혼동: 그 값의 단위는 개수가 아니라 시간이라 개수로 slice하면 90분 수업 학생은
  //    3시간 남았을 때 3개가 보였고, 딱 맞게 결제한 학생(0시간)은 목록이 통째로 비었다.
  // ② 기준 자체가 부적합: 그 값은 완료분뿐 아니라 '예정' 수업까지 이미 차감한 뒤의 잔액이다.
  //    월별 결제(수강권 없음)라 강사가 몇 달치를 미리 잡아두면 음수가 되는 게 정상이고
  //    (2026-08-26 실측: 강세희 −9시간, 예약 5건), 이걸 초과로 보고 감추면 학생 화면에서
  //    실제로 잡혀 있는 수업이 사라진다. 결제 안내는 강사앱 '결제 안내 필요'가 맡는다.
  const visibleUpcoming = upcoming;

  const homework = [...(hwAlerts?.pending ?? []), ...(hwAlerts?.feedback ?? []), ...(hwAlerts?.submitted ?? [])];
  const firstPending = homework.find(hw => hw.status === '미제출')?.id;
  const emptyHome = studentLoaded && !upcomingLoading && !upcomingError && visibleUpcoming.length === 0
    && (!homeworkEnabled || (!hwLoading && !hwError && homework.length === 0));

  return <div className="student-home">
    <section data-coach="next-class" className="student-next-class" aria-label="다음 수업">
      {upcomingLoading ? <p role="status">수업을 불러오는 중이에요…</p>
        : visibleUpcoming.length > 0 ? <NextClassSummary cls={visibleUpcoming[0]} todayStr={todayStr} nowMin={nowMin} />
        : <p className="student-next-class__empty">{upcomingError ? '수업 정보를 확인해 주세요' : '아직 예약된 수업이 없어요'}</p>}
    </section>
    <div className="student-home__body">
      {upcomingError && <div role="status" className="student-inline-status"><p>수업 정보를 불러오지 못했어요</p>
        {upcomingLastSuccess.current && <p className="text-xs text-muted-foreground">마지막 확인 {new Date(upcomingLastSuccess.current).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}</p>}
        <Button variant="outline" disabled={upcomingRefreshing} onClick={loadInitialData}>수업 다시 시도</Button></div>}
      {emptyHome ? <EmptyHome onOpenGuide={onOpenGuide} onSwitchToHanul={onSwitchToHanul} homeworkEnabled={homeworkEnabled} /> : <>
        {studentLoaded && homeworkEnabled && <>
          <dl className="student-home__summary"><div><dt>미제출 숙제</dt><dd>{hwError ? '확인 필요' : `${hwAlerts?.pending?.length ?? 0}개`}</dd></div><div><dt>새 피드백</dt><dd>{hwError ? '확인 필요' : `${hwAlerts?.feedback?.length ?? 0}개`}</dd></div></dl>
          <section className="student-home__section" aria-label="숙제"><h2>숙제</h2>
            {hwLoading && <p role="status" className="text-sm text-muted-foreground">숙제를 불러오는 중이에요…</p>}
            {hwError && !hwLoading && <div role="status" className="student-inline-status"><p>{hwError}</p>
              {hwLastSuccessAt && <p className="text-xs text-muted-foreground">마지막 확인 {new Date(hwLastSuccessAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}</p>}
              <Button variant="outline" disabled={hwRefreshing} onClick={onRetryHomework}>숙제 다시 시도</Button></div>}
            {!hwLoading && !hwError && homework.length === 0 && <p className="text-sm text-muted-foreground">아직 받은 숙제가 없어요</p>}
            <div className="student-home__homework">{homework.map((hw, i) => <div key={hw.id} {...(i === 0 ? { 'data-coach': 'homework-card' } : {})}><HwCard hw={hw} primary={hw.id === firstPending}
              onMarkViewed={hw.status === '피드백완료' ? () => { markViewed(studentToken, hw.id); toast.success('보관함으로 이동됐어요'); } : undefined} /></div>)}</div>
          </section>
        </>}
        {!upcomingLoading && visibleUpcoming.length > 1 && <section className="student-home__section"><div className="student-section-heading"><h2>예약된 수업</h2><Button variant="ghost" className="px-0 text-[13px] text-muted-foreground" onClick={onSwitchToClasses}>전체 보기</Button></div>
          <div className="student-class-list">{visibleUpcoming.slice(1, 4).map(cls => <ClassCard key={cls.id} cls={cls} todayStr={todayStr} nowMin={nowMin} />)}</div>
        </section>}
      </>}
    </div>
  </div>;
}
