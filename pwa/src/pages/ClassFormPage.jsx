import { useState, useEffect, useRef, useMemo } from 'react';
import { Navigate, useLocation, useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { stripEmoji } from '../utils/stringUtils.js';
import { Button } from '../components/shadcn/button';
import { Input } from '../components/shadcn/input';
import { Textarea } from '../components/shadcn/textarea';
import SelectField from '../components/ui/SelectField.jsx';
import ClassDatePickerField from '../components/classes/ClassDatePickerField.jsx';
import PageHeader from '../components/layout/PageHeader.jsx';
import SubmitButton from '../components/ui/SubmitButton.jsx';
import SelectCheck from '../components/ui/SelectCheck.jsx';
import LoadingSpinner from '../components/ui/LoadingSpinner.jsx';
import SpecialClassPicker from '../components/payments/SpecialClassPicker.jsx';
import { resolveSpecialClass } from '../api/specialClasses.js';
import { isSpecialClassDate, specialClassTitle, specialClassTopic } from '../utils/specialClassIdentity.js';
import { checkSpecialScheduleSetup } from '../api/specialClassSchedules.js';
import { getPage, deletePage } from '../api/notionClient.js';
import { invalidateCache } from '../hooks/useCachedResource.js';
import ConfirmDialog from '../components/ui/ConfirmDialog.jsx';
import useUnsavedChanges from '../hooks/useUnsavedChanges.js';
import {
  parseClass,
  createClass,
  updateClass,
  bulkCreateClasses,
  DURATION_OPTIONS,
  NOTES_OPTIONS,
  LOCATION_OPTIONS,
} from '../api/classes.js';
import { toDatetimeLocal, toNotionDate, DAY_KR, toISOLocalKST } from '../utils/dateUtils.js';
import { generateRecurringDates } from '../utils/recurringDates.js';
import { isOnlineGroupTitle, isFreeConsultTitle, isFixedPriceTitle, isOneDayClassName, oneDayOptionLabel, isSpecialClassType, isOneOffClassType } from '../utils/classTypeKind.js';
import { useData } from '../context/DataContext.jsx';
import { formatSessions } from '../api/payments.js';
import { fetchTimeSlotsForTeacher, checkConflict } from '../api/bookingApi.js';
import { TEXT_PRIMARY, TEXT_INACTIVE } from '../constants/theme.js';

// JS getDay(): 0=일,1=월,2=화,3=수,4=목,5=금,6=토
const DAY_JS = [0, 1, 2, 3, 4, 5, 6];

// 수업 시작 시각 분(分) 옵션 — 5분 단위
const MINUTE_OPTIONS = ['00', '05', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55'];
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function startTimeOf(datetime) {
  const time = datetime.slice(11);
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : '08:00';
}

/** 날짜를 "M/D(요일)" 형태로 표시 */
function formatDateLabel(date) {
  const day = toDatetimeLocal(date.toISOString()).slice(0, 10);
  const [, month, dayOfMonth] = day.split('-');
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
  return `${Number(month)}/${Number(dayOfMonth)}(${DAY_KR[weekday]})`;
}

export default function ClassFormPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { students, classTypes, remainingByStudent, refresh: refreshAll } = useData();
  const isEdit = Boolean(id);
  // 학생별 수업 관리(StudentClassesPage)의 수업 추가 버튼이 학생을 물고 온다.
  // 편집 모드에서는 무시 — 그때 학생은 기존 수업에서 읽어온다.
  const presetStudentId = isEdit ? null : searchParams.get('studentId');
  // 목록의 선택 시트에서 결정한 경로를 한 번만 초기화한다. 학생 문맥은 일반 수업으로 바로 진입한다.
  const [initialClassKind] = useState(() => isEdit ? ''
    : ['regular', 'special'].includes(location.state?.classKind) ? location.state.classKind
    : presetStudentId ? 'regular' : '');

  const [studentSearch, setStudentSearch] = useState('');
  const [specialMode, setSpecialMode] = useState(initialClassKind === 'special');
  const [specialPending, setSpecialPending] = useState(false);
  const [resolvedSpecial, setResolvedSpecial] = useState(null);
  const [specialSetup, setSpecialSetup] = useState('idle');
  const [setupAttempt, setSetupAttempt] = useState(0);
  const submitting = useRef(false);
  const selectedStudentRef = useRef(null);

  // 반복/단일 선택 ('' = 미선택, 'single' = 단일, 'recur' = 반복). 반복 가능 유형에서 일시 입력 전에 선택.
  const [recurMode, setRecurMode] = useState('');
  const recurring = recurMode === 'recur';

  // 공통 폼
  const [form, setForm] = useState({
    studentIds: presetStudentId ? [presetStudentId] : [],
    classTypeId: '',
    duration: '60',
    notes: '',
    noteMemo: '',         // 특이사항 상세 메모 (rich_text)
    location: '강남사무실',
    locationMemo: '',
    guestName: '',        // 무료상담 상담자 이름 (노션 제목)
    guestPhone: '',       // 무료상담 전화번호 (D-1 카카오 알림용)
    specialName: '',
    specialDate: '',
    roster: '',
    // 일회성
    datetime: '',
    // 반복
    recurDays: [],        // JS 요일 숫자 배열 (0=일 ~ 6=토)
    recurTime: '10:00',
    recurStartDate: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Seoul' }),
    recurEndDate: '',
  });
  const initialForm = useRef(isEdit ? null : JSON.stringify({ form, recurMode }));

  const [availableSlots, setAvailableSlots] = useState(null); // null=미조회
  const [busyIntervals, setBusyIntervals] = useState([]); // 당일 수업 구간 (클라이언트 충돌 계산용)

  const datePart = form.datetime.slice(0, 10);
  const selectedDate = DATE_PATTERN.test(datePart) ? datePart : '';
  const selectedHour = form.datetime ? form.datetime.slice(11, 13) : '';
  const selectedMin  = form.datetime ? form.datetime.slice(14, 16) : '00';

  // 날짜 변경 시 가용 슬롯 조회 (일회성만)
  useEffect(() => {
    if (!selectedDate || recurring) { setAvailableSlots(null); setBusyIntervals([]); return; }
    let cancelled = false;
    fetchTimeSlotsForTeacher(selectedDate, isEdit ? id : '')
      .then(data => {
        if (!cancelled) {
          setAvailableSlots(data.available ?? data);
          setBusyIntervals(data.busyIntervals ?? []);
        }
      })
      .catch(() => { if (!cancelled) { setAvailableSlots(null); setBusyIntervals([]); } });
    return () => { cancelled = true; };
  }, [selectedDate, isEdit, id, recurring]);

  // 수업 시간별 충돌 여부를 클라이언트에서 즉시 계산 (API 호출 없음)
  const availableDurations = useMemo(() => {
    if (recurring || !selectedDate || !selectedHour || !selectedMin) return null;
    const startMin = parseInt(selectedHour) * 60 + parseInt(selectedMin);
    return new Set(
      ['30', ...DURATION_OPTIONS].filter(d => {
        const dur = parseInt(d);
        const endMin = startMin + dur;
        return !busyIntervals.some(({ startMin: cs, dur: cd }) =>
          startMin < cs + cd + 30 && endMin > cs - 30
        );
      })
    );
  }, [selectedDate, selectedHour, selectedMin, recurring, busyIntervals]);

  /** (startMin, durationMin) 조합이 busyIntervals와 충돌하지 않는지 */
  const noConflict = (startMin, durationMin) => {
    const endMin = startMin + durationMin;
    return !busyIntervals.some(({ startMin: cs, dur: cd }) =>
      startMin < cs + cd + 30 && endMin > cs - 30
    );
  };

  /** 해당 시(HH)에 어떤 수업 시간으로든 시작 가능한 슬롯이 있는지 */
  const isHourAvailable = (h) => {
    if (availableSlots === null) return true; // 아직 미조회
    return MINUTE_OPTIONS.some(min => {
      const startMin = parseInt(h) * 60 + parseInt(min);
      return displayDurationOptions.some(d => noConflict(startMin, parseInt(d)));
    });
  };
  /** 선택된 시+분 조합에서 어떤 수업 시간이든 가능한지 */
  const isMinAvailable = (min) => {
    if (availableSlots === null || !selectedHour) return true;
    const startMin = parseInt(selectedHour) * 60 + parseInt(min);
    return displayDurationOptions.some(d => noConflict(startMin, parseInt(d)));
  };
  /** 해당 수업 시간이 선택된 시작 시각에서 가능한지 */
  const isDurationAvailable = (d) => {
    if (!availableDurations) return true;
    return availableDurations.has(d);
  };

  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [error, setError] = useState(null);
  // 충돌 확인 팝업 상태 — { kind: 'single' | 'recurring', payload?, items?, message }
  const [pendingSubmit, setPendingSubmit] = useState(null);
  const isDirty = !loading && initialForm.current !== null
    && JSON.stringify({ form, recurMode }) !== initialForm.current;
  const leaveGuard = useUnsavedChanges(isDirty || specialPending || saving || deleting);

  // 편집 모드: 선택된 학생 항목 스크롤
  useEffect(() => {
    if (!loading && students.length > 0 && selectedStudentRef.current) {
      selectedStudentRef.current.scrollIntoView({ block: 'nearest' });
    }
  }, [loading, students]);

  useEffect(() => {
    if (!isEdit) return;
    const load = async () => {
      try {
        const page = await getPage(id);
        const cls = parseClass(page);
        setForm((f) => {
          const loaded = {
          ...f,
          studentIds: cls.studentIds,
          classTypeId: cls.classTypeId || '',
          datetime: toDatetimeLocal(cls.datetime),
          duration: cls.duration || '60',
          notes: cls.notes || '',
          noteMemo: cls.noteMemo || '',
          location: cls.location || '강남사무실',
          locationMemo: cls.locationMemo || '',
          guestName: cls.title || '',
          guestPhone: cls.phone || '',
          specialName: cls.title || '',
          specialDate: toDatetimeLocal(cls.datetime).slice(0, 10),
          roster: cls.roster || '',
          };
          initialForm.current = JSON.stringify({ form: loaded, recurMode: '' });
          return loaded;
        });
      } catch (e) {
        setError(e.message);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [id, isEdit]);

  const toggleStudent = (studentId) => {
    if (isSpecial && presetStudentId === studentId) return;
    setForm((f) => ({
      ...f,
      studentIds: f.studentIds.includes(studentId)
        ? f.studentIds.filter((sid) => sid !== studentId)
        : [...f.studentIds, studentId],
    }));
  };



  const toggleDay = (day) => {
    setForm((f) => ({
      ...f,
      recurDays: f.recurDays.includes(day)
        ? f.recurDays.filter((d) => d !== day)
        : [...f.recurDays, day],
    }));
  };

  // 선택 학생의 잔여 시간 최솟값
  const selectedStudents = students.filter((s) => form.studentIds.includes(s.id));
  const remainingReady = selectedStudents.length > 0 && selectedStudents.every((s) => remainingByStudent[s.id] != null);
  const minRemaining =
    selectedStudents.length > 0
      ? Math.min(...selectedStudents.map((s) => remainingByStudent[s.id] ?? 0))
      : 0;

  // 수업 유형별 분기
  const selectedClassType = classTypes.find(ct => ct.id === form.classTypeId);
  const isSpecial = specialMode || isSpecialClassType(selectedClassType);
  useEffect(() => {
    if (!isSpecial) return;
    let current = true;
    setSpecialSetup('checking');
    checkSpecialScheduleSetup().then(ready => {
      if (current) setSpecialSetup(ready ? 'ready' : 'unavailable');
    }).catch(() => { if (current) setSpecialSetup('unavailable'); });
    return () => { current = false; };
  }, [isSpecial, setupAttempt]);
  // 무료상담: 신규 방문자 대상이라 학생 선택 없이 이름/전화번호 입력 허용
  const isFreeConsult = !isSpecial && isFreeConsultTitle(selectedClassType?.title);
  // 원데이클래스: 기존 등록된 학생만 선택 가능 (일반 수업과 동일)
  const isOneDayClass = !isSpecial && isFixedPriceTitle(selectedClassType?.title);
  // 온라인그룹수업: 학생앱 미등록자 대상. 학생 선택 없이 제목(이름)만 입력해 일정 생성 (전화번호·D-1 알림 없음)
  const isOnlineGroup = !isSpecial && isOnlineGroupTitle(selectedClassType?.title);

  // 학생 고정 모드 — 학생별 수업 관리에서 `?studentId=`를 물고 들어온 경우.
  // 이 화면은 사실상 "○○ 학생 수업 추가" 페이지이므로:
  //   ① 학생을 붙일 수 없는 유형(무료상담·온라인그룹수업)은 아예 목록에서 뺀다
  //   ② 학생 선택 단계를 건너뛴다 — 단 2:1은 상대 학생을 골라야 해서 남긴다
  const studentLocked = Boolean(presetStudentId);
  const needsSecondStudent = selectedClassType?.classType === '2:1';
  const visibleClassTypes = classTypes.filter(ct => !isOneOffClassType(ct)
    && (!studentLocked || (!isOnlineGroupTitle(ct.title) && !isFreeConsultTitle(ct.title))));
  // 학생 없이 제목만으로 진행 가능한 유형 (무료상담·온라인그룹수업)
  const isGuestType = isFreeConsult || isOnlineGroup || isSpecial;
  // 30/60/90분 짧은 시간 옵션을 쓰는 체험성 수업
  const hasShortDuration = isFreeConsult || isOneDayClass;

  const displayDurationOptions = hasShortDuration ? ['30', '60', '90'] : DURATION_OPTIONS;

  // 체험성 수업은 일회성이라 반복 등록 비활성화. 온라인그룹수업은 학생 없이도 매주 반복 등록 허용
  const canRecur = !isSpecial && !hasShortDuration && (form.studentIds.length > 0 || isOnlineGroup) && Boolean(form.classTypeId);

  // 단계별 표시 조건
  // 수업 유형 단계 통과 여부와 "학생 섹션을 그릴지"는 다른 문제다.
  // (학생 고정 모드에서 섹션을 건너뛰려고 showStudent를 false로 두었더니 그 뒤 단계까지
  //  같이 막혔던 버그 — 일시/시간 조건은 typeChosen을 본다)
  const specialTopic = specialClassTopic(form.specialName, form.specialDate);
  const specialTitle = form.classTypeId ? form.specialName || selectedClassType?.title || ''
    : specialClassTitle(specialTopic, form.specialDate);
  const typeChosen = isSpecial ? isSpecialClassDate(form.specialDate) && Boolean(form.specialName.trim() || form.classTypeId) && !specialPending : Boolean(form.classTypeId);
  // 학생 고정 모드에서 1인 유형이면 고를 것이 없으므로 ② 학생 섹션을 통째로 건너뛴다.
  const showStudent = typeChosen && (isSpecial || !(studentLocked && !needsSecondStudent));
  // 무료상담·온라인그룹수업은 학생 선택 없어도 이름(제목) 입력으로 진행, 원데이클래스는 학생 선택 필수
  const studentDone = isGuestType || form.studentIds.length > 0;
  // 반복/단일 선택 섹션: 반복 가능 유형(일반 학생수업·온라인그룹수업)에서만, 선행(학생/수업종류) 완료 후. 편집·일회성 제외.
  const showRecurChoice = !isEdit && canRecur && studentDone;
  // 반복 선택이 필요없으면(일회성·편집) 바로 일시. 필요하면 단일/반복을 골라야 일시 표시.
  const recurChosen = !showRecurChoice || recurMode !== '';
  const showDatetime = typeChosen && studentDone && recurChosen;
  const datetimeDone = recurring ? Boolean(form.recurTime) : Boolean(form.datetime);
  const showDuration = showDatetime && datetimeDone;
  const sessionsPerLesson = parseInt(form.duration) / 60;
  const maxCount = Math.floor(minRemaining / sessionsPerLesson);
  const recurDates = recurring
    ? generateRecurringDates(form.recurStartDate, form.recurEndDate, form.recurDays, form.recurTime)
    : [];
  const recurCount = recurDates.length;

  // 비활성 사유 — handleSubmit의 검사 순서를 그대로 따라간다(반복 등록 분기 포함).
  const blockedReason =
    isSpecial && !isSpecialClassDate(form.specialDate) ? '특강 날짜를 선택하세요.'
    : isSpecial && specialPending ? '특강 이름 입력을 마치거나 목록에서 선택하세요.'
    : isSpecial && !typeChosen ? '특강을 선택하거나 이름을 입력하세요.'
    : isSpecial && specialSetup !== 'ready' ? '특강 일정 설정을 확인해 주세요.'
    : (!form.studentIds.length && !isGuestType) ? '학생을 최소 한 명 선택하세요.'
    : (isFreeConsult && !form.studentIds.length && !form.guestName.trim()) ? '이름을 입력하거나 학생을 선택하세요.'
    : !typeChosen ? '수업 유형을 선택하세요.'
    : recurring
      ? (!form.recurDays.length ? '요일을 최소 하나 선택하세요.'
        : !form.recurEndDate ? '종료일을 입력하세요.'
        : form.recurEndDate < form.recurStartDate ? '종료일은 시작일 이후여야 합니다.'
        : recurCount <= 0 ? '선택한 날짜 범위에 해당 요일 수업이 없습니다.'
        : null)
      : null;

  // 제목 기본값 = 학생 이름 (2:1이면 "이름1, 이름2" — sync_class_titles.mjs와 같은 형식).
  // 비워두면 자동화(30분 주기)가 채울 때까지 상태 formula가 '미입력'으로 보이므로
  // 등록 시점에 즉시 채운다. 자동화는 Notion에서 직접 만든 수업의 안전망으로 유지.
  const autoClassTitle = () => form.studentIds
    .map((sid) => stripEmoji(students.find((st) => st.id === sid)?.name || ''))
    .filter(Boolean)
    .join(', ');

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting.current) return;
    if (isSpecial && !isSpecialClassDate(form.specialDate)) {
      setError('특강 날짜를 선택하세요.');
      return;
    }
    if (isSpecial && (specialPending || !typeChosen || specialSetup !== 'ready')) {
      setError(specialPending ? '특강 이름 입력을 마치거나 목록에서 선택하세요.' : !typeChosen ? '특강을 선택하거나 이름을 입력하세요.' : '특강 일정 설정을 확인해 주세요.');
      return;
    }
    if (!form.studentIds.length && !isGuestType) {
      setError('학생을 최소 한 명 선택하세요.');
      return;
    }
    if (isFreeConsult && !form.studentIds.length && !form.guestName.trim()) {
      setError('이름을 입력하거나 학생을 선택하세요.');
      return;
    }
    if (!typeChosen) {
      setError('수업 유형을 선택하세요.');
      return;
    }

    submitting.current = true;
    setSaving(true);
    setError(null);

    try {
      if (recurring && !isSpecial) {
        // 반복 수업 일괄 등록
        if (!form.recurDays.length) {
          setError('요일을 최소 하나 선택하세요.');
          setSaving(false);
          return;
        }
        if (!form.recurEndDate) {
          setError('종료일을 입력하세요.');
          setSaving(false);
          return;
        }
        if (form.recurEndDate < form.recurStartDate) {
          setError('종료일은 시작일 이후여야 합니다.');
          setSaving(false);
          return;
        }
        if (recurCount <= 0) {
          setError('선택한 날짜 범위에 해당 요일 수업이 없습니다.');
          setSaving(false);
          return;
        }
        // 강사용 폼: 잔여 시간 초과해도 등록 가능 (경고는 UI에서 표시)
        const items = recurDates.map((date) => ({
          studentIds: form.studentIds,
          classTypeId: form.classTypeId,
          datetime: toISOLocalKST(date),
          duration: form.duration,
          notes: form.notes || null,
          location: form.location || null,
          locationMemo: form.locationMemo || '',
          noteMemo: form.noteMemo || '',
          title: (isOnlineGroup ? '온라인그룹수업' : form.guestName.trim()) || autoClassTitle() || undefined,
        }));
        // 반복 수업 충돌 검사 — 충돌 있어도 확인 팝업 후 진행
        const conflicts = [];
        let checkFailedCount = 0;
        for (const date of recurDates) {
          const [dateStr, timeStr] = toDatetimeLocal(date.toISOString()).split('T');
          const result = await checkConflict(dateStr, timeStr, parseInt(form.duration));
          if (result.conflict) conflicts.push(`${dateStr} ${timeStr} (기존 수업 ${result.conflictTime} 근접)`);
          if (result.checkFailed) checkFailedCount += 1;
        }
        if (conflicts.length > 0 || checkFailedCount > 0) {
          const parts = [];
          if (conflicts.length > 0) parts.push(`다음 ${conflicts.length}개 수업이 기존 수업과 30분 이내 겹칩니다:\n${conflicts.join('\n')}`);
          if (checkFailedCount > 0) parts.push(`${checkFailedCount}개 날짜는 네트워크 문제로 충돌 확인에 실패했어요 (겹침 여부 알 수 없음).`);
          setPendingSubmit({
            kind: 'recurring',
            items,
            message: `${parts.join('\n\n')}\n\n그래도 등록하시겠습니까?`,
          });
          setSaving(false);
          return;
        }
        await bulkCreateClasses(items);
      } else {
        // 일회성 수업 등록/수정
        if (!form.datetime) {
          setError('수업 일시를 입력하세요.');
          setSaving(false);
          return;
        }
        const payload = {
          studentIds: form.studentIds,
          classTypeId: form.classTypeId,
          datetime: toNotionDate(form.datetime),
          duration: form.duration,
          notes: form.notes || null,
          location: form.location || null,
          locationMemo: form.locationMemo || '',
          noteMemo: form.noteMemo || '',
          // 자동 제목은 **생성 시에만** — 수정 때 넣으면 강사가 Notion에서 바꾼 제목을 덮어쓴다
          title: isSpecial ? form.specialName.trim() || selectedClassType?.title : (isOnlineGroup ? '온라인그룹수업' : form.guestName.trim()) || (isEdit ? undefined : autoClassTitle()) || undefined,
          phone: isFreeConsult ? form.guestPhone : undefined,
          ...(isSpecial ? { roster: form.roster } : {}),
        };
        // 일회성 수업 충돌 검사 — 충돌 있어도 확인 팝업 후 진행
        const [dateStr, timeStr] = form.datetime.split('T');
        const conflictRes = await checkConflict(dateStr, timeStr.slice(0, 5), parseInt(form.duration), isEdit ? id : '');
        if (conflictRes.conflict || conflictRes.checkFailed) {
          setPendingSubmit({
            kind: 'single',
            payload,
            message: conflictRes.conflict
              ? `기존 수업(${conflictRes.conflictTime})과 30분 이내 겹칩니다.\n\n그래도 등록하시겠습니까?`
              : '네트워크 문제로 기존 수업과의 겹침 확인에 실패했어요.\n\n확인 없이 등록하시겠습니까?',
          });
          setSaving(false);
          return;
        }
        await saveSingle(payload);
      }
      refreshAll();
      invalidateCache('class');
      invalidateCache('pending');
      leaveGuard.markSaved();
      navigate(-1);
    } catch (e) {
      setError(e.message);
      // 반복 등록 부분 실패 — 이미 생성된 수업이 목록에 바로 보이도록 캐시 무효화
      if (e.createdCount > 0) {
        invalidateCache('class');
        invalidateCache('pending');
      }
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  // Resolve a new catalogue entry only after the teacher accepts any time conflict.
  // Retain its ID when saving the schedule fails, so a retry reuses the same entry.
  const saveSingle = async payload => {
    if (isSpecial && !payload.classTypeId) {
      const { item } = await resolveSpecialClass({ name: specialClassTopic(payload.title, form.specialDate), date: form.specialDate, amount: 0, itemKind: '특강' });
      payload = { ...payload, classTypeId: item.id, title: item.name };
      setForm(current => ({ ...current, classTypeId: item.id, specialName: item.name, specialDate: item.date || current.specialDate }));
      setResolvedSpecial(item);
      refreshAll();
    }
    return isEdit ? updateClass(id, payload) : createClass(payload);
  };

  const proceedSave = async () => {
    if (!pendingSubmit || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    setError(null);
    try {
      if (pendingSubmit.kind === 'recurring') {
        await bulkCreateClasses(pendingSubmit.items);
      } else {
        await saveSingle(pendingSubmit.payload);
      }
      refreshAll();
      invalidateCache('class');
      invalidateCache('pending');
      leaveGuard.markSaved();
      navigate(-1);
    } catch (e) {
      setError(e.message);
      setPendingSubmit(null);
      setSaving(false);
    } finally {
      submitting.current = false;
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await deletePage(id);
      invalidateCache('class');
      invalidateCache('pending');
      // 지운 수업의 상세로 돌아가지 않는다(LessonLogFormPage와 같은 이유, 2026-09-07).
      leaveGuard.markSaved();
      navigate('/classes', { replace: true });
    } catch (e) {
      setError(e.message);
      setShowDeleteConfirm(false);
      setDeleting(false);
    }
  };

  // 학생별 수업 관리에서 넘어온 경우 누구의 수업을 만드는지 헤더에서 바로 보이게 한다.
  // (② 학생 섹션은 수업 유형 선택 후에야 펼쳐져서 그 전엔 프리셋이 안 보인다)
  const presetStudent = presetStudentId ? students.find((s) => s.id === presetStudentId) : null;
  const headerTitle = isEdit
    ? '수업 편집'
    : presetStudent ? `${presetStudent.name} 수업 추가` : isSpecial ? '특강 추가' : '수업 추가';

  if (!isEdit && !initialClassKind) return <Navigate to="/classes" replace state={{ ...location.state, openClassKindChoice: true }} />;
  if (loading) return <><PageHeader title="수업 편집" back /><LoadingSpinner /></>;

  return (
    <>
      <PageHeader title={headerTitle} back />

      <form onSubmit={handleSubmit} className="px-5 pt-5 pb-8 space-y-5">
        <fieldset disabled={saving || deleting} className="min-w-0 space-y-5">
        {error && <p role="alert" className="text-sm leading-[22px] text-destructive">{error}</p>}

        {/* 특강은 날짜를 정한 뒤 해당 회차의 주제를 선택하거나 입력한다. */}
        {!isSpecial && <div>
          <label htmlFor="class-type" style={{ fontSize: 16, lineHeight: '26px', fontWeight: 600, color: TEXT_PRIMARY, display: 'block', marginBottom: 8 }}>
            수업 유형
          </label>
          <SelectField id="class-type" itemClassName="min-h-11"
            value={form.classTypeId || undefined}
            onChange={(value) => {
              setSpecialMode(false);
              setSpecialPending(false);
              setResolvedSpecial(null);
              const ct = classTypes.find(c => c.id === value);
              const isShortDur = isFreeConsultTitle(ct?.title) || isFixedPriceTitle(ct?.title);
              // 온라인그룹수업은 ② 학생 선택 섹션을 통째로 건너뛴다. 그전에 고른(또는
              // ?studentId=로 미리 채워진) 학생이 남아 있으면 화면에 안 보이는 채로 수업에
              // 붙어버리므로 여기서 비운다.
              const clearsStudents = isOnlineGroupTitle(ct?.title);
              setForm((f) => ({
                ...f,
                classTypeId: value,
                specialName: '',
                roster: '',
                duration: isOneDayClassName(ct?.title) ? String(ct.duration || 60)
                  : isShortDur ? '30' : (f.duration === '30' ? '60' : f.duration),
                ...(clearsStudents ? { studentIds: [] } : null),
              }));
              setRecurMode(''); // 수업 종류 바뀌면 반복/단일 선택 초기화
            }}
            placeholder="선택하세요"
            options={visibleClassTypes.map((ct) => ({
              value: ct.id,
              label: isOneDayClassName(ct.title) ? oneDayOptionLabel(ct)
                : ct.unitPrice > 0 && !isFixedPriceTitle(ct.title) && !isOnlineGroupTitle(ct.title)
                ? `${ct.title} (시간당 ${ct.unitPrice.toLocaleString('ko-KR')}원)`
                : ct.title,
            }))}
          />
        </div>}

        {isSpecial && <>
          <div className="space-y-2">
            <span className="block text-base font-semibold leading-[26px]">특강 날짜</span>
            <ClassDatePickerField label="특강 날짜" value={form.specialDate} disabled={saving}
              onChange={date => {
                if (date === form.specialDate) return;
                setSpecialMode(true);
                setResolvedSpecial(null);
                setSpecialPending(false);
                setError(null);
                setForm(current => ({ ...current, specialDate: date, classTypeId: '',
                  specialName: specialClassTopic(current.specialName, current.specialDate),
                  datetime: date ? `${date}T${startTimeOf(current.datetime)}` : '' }));
              }} />
          </div>
          {isSpecialClassDate(form.specialDate) && <>
          <SpecialClassPicker value={form.classTypeId} legacyName={form.specialName || selectedClassType?.title || ''}
            draftName={!form.classTypeId ? form.specialName : ''} resolvedItem={resolvedSpecial} saveContext="수업"
            catalogKind="특강" catalogDate={form.specialDate}
            onPendingChange={setSpecialPending} onChange={item => {
              setSpecialMode(true);
              setResolvedSpecial(item.id ? item : null);
              setForm(current => ({ ...current, classTypeId: item.id || '', specialName: item.id ? item.name : item.topic || item.name }));
              setSpecialPending(false);
              setError(null);
            }} />
          {specialTitle && !specialPending && <p className="break-words text-sm leading-[22px] text-muted-foreground">
            <span className="mr-2">등록 이름 ·</span><span className="font-semibold">{specialTitle}</span>
          </p>}
          </>}
          {specialSetup !== 'ready' && <div role="status" className="flex items-center justify-between gap-3 text-sm leading-[22px] text-muted-foreground">
            <span>{specialSetup === 'checking' ? '특강 일정 설정을 확인하고 있어요.' : '특강 일정 설정을 확인한 뒤 저장할 수 있어요.'}</span>
            {specialSetup === 'unavailable' && <Button type="button" variant="ghost" className="min-h-11 shrink-0" onClick={() => setSetupAttempt(value => value + 1)}>다시 확인</Button>}
          </div>}
        </>}

        {/* ② 학생 선택 — 수업 유형 선택 후 표시 (온라인그룹수업은 학생/이름 입력 없이 건너뜀) */}
        {showStudent && !isOnlineGroup && (
          <div style={{ animation: 'fadeSlideUp 0.35s ease both' }}>
            {/* 무료상담: 상담자 이름 + 전화번호(D-1 알림용) */}
            {isFreeConsult && (
              <div style={{ marginBottom: 20 }}>
                <label htmlFor="class-guest-name" style={{ fontSize: 16, lineHeight: '26px', fontWeight: 600, color: TEXT_PRIMARY, display: 'block', marginBottom: 8 }}>
                  이름
                </label>
                <Input id="class-guest-name"
                  placeholder="이름을 입력하세요 (노션 수업 제목)"
                  value={form.guestName}
                  onChange={(e) => setForm((f) => ({ ...f, guestName: e.target.value }))}
                  style={{ marginBottom: 12 }}
                />
                <label htmlFor="class-guest-phone" style={{ fontSize: 16, lineHeight: '26px', fontWeight: 600, color: TEXT_PRIMARY, display: 'block', marginBottom: 8 }}>
                  전화번호 <span style={{ fontSize: 12, color: TEXT_INACTIVE, fontWeight: 400 }}>(D-1 카카오 알림톡 발송용)</span>
                </label>
                <Input
                  id="class-guest-phone"
                  aria-label="전화번호"
                  placeholder="01012345678"
                  type="tel"
                  value={form.guestPhone}
                  onChange={(e) => setForm((f) => ({ ...f, guestPhone: e.target.value.replace(/\D/g, '') }))}
                  maxLength={11}
                />
              </div>
            )}
            {!isOnlineGroup && (<>
            <span style={{ fontSize: 16, lineHeight: '26px', fontWeight: 600, color: TEXT_PRIMARY, display: 'block', marginBottom: 8 }}>
              {studentLocked && !isSpecial
                ? '함께 수업할 학생 한 명 더 선택'
                : <>학생 선택 {isFreeConsult || isSpecial ? <span style={{ fontWeight: 400, color: TEXT_INACTIVE }}>(선택 사항)</span> : '(2:1 수업 시 두 명 선택)'}</>}
            </span>
            <Input
              type="text"
              aria-label="학생 이름 검색"
              placeholder="학생 이름 검색..."
              value={studentSearch}
              onChange={(e) => setStudentSearch(e.target.value)}
              style={{ marginBottom: 8 }}
            />
            <div className="space-y-2 max-h-60 overflow-y-auto px-2 py-2 -mx-2">
              {students
                .filter((s) => s.name.includes(studentSearch))
                .map((s) => {
                  const isSelected = form.studentIds.includes(s.id);
                  const isFirstSelected = isSelected && form.studentIds[0] === s.id;
                  return (
                    <label
                      key={s.id}
                      ref={isFirstSelected ? selectedStudentRef : null}
                      className="flex items-center gap-3 p-3 rounded-xl cursor-pointer bg-white"
                      style={{
                        boxShadow: isSelected ? 'var(--shadow-border-selected)' : 'var(--shadow-border)',
                        transitionProperty: 'box-shadow',
                        transitionDuration: '150ms',
                        transitionTimingFunction: 'var(--ease-out)',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleStudent(s.id)}
                        className="sr-only select-check-input"
                      />
                      <SelectCheck selected={isSelected} />
                      <span className="text-sm font-semibold text-gray-800">{s.name}</span>
                      <span className="text-xs text-gray-500 ml-auto">{stripEmoji(s.status)}</span>
                      {recurring && isSelected && (
                        <span className="text-xs text-brand-600 font-semibold">
                          {remainingByStudent[s.id] == null ? '예약 가능 시간 확인 중' : `예약 가능 ${formatSessions(remainingByStudent[s.id])}시간`}
                        </span>
                      )}
                    </label>
                  );
                })}
              {students.filter((s) => s.name.includes(studentSearch)).length === 0 && (
                <p className="text-sm text-gray-400 text-center py-3">검색 결과 없음</p>
              )}
            </div>
            </>)}
            {isSpecial && <label className="mt-5 block space-y-2">
              <span className="block text-base font-semibold leading-[26px]">미등록 참가자 (선택)</span>
              <Textarea placeholder="참가자 이름을 입력하세요" value={form.roster}
                onChange={event => setForm(current => ({ ...current, roster: event.target.value }))}
                maxLength={2000} autoSize={{ minRows: 2, maxRows: 6 }} />
            </label>}
          </div>
        )}

        {/* 반복/단일 선택 — 일시 입력 전. 학생수업: 학생 선택 후 / 온라인그룹수업: 수업 종류 후 */}
        {showRecurChoice && (
          <div style={{ animation: 'fadeSlideUp 0.35s ease both' }}>
            <span style={{ fontSize: 16, lineHeight: '26px', fontWeight: 600, color: TEXT_PRIMARY, display: 'block', marginBottom: 8 }}>
              수업 등록 방식
            </span>
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="수업 등록 방식">
              <button
                type="button"
                onClick={() => setRecurMode('single')}
                aria-pressed={recurMode === 'single'}
                className={`seg-option py-3 rounded-xl text-sm font-semibold ${
                  recurMode === 'single' ? 'seg-on-neutral' : 'seg-off'
                }`}
              >
                단일 수업
              </button>
              <button
                type="button"
                onClick={() => setRecurMode('recur')}
                aria-pressed={recurMode === 'recur'}
                className={`seg-option py-3 rounded-xl text-sm font-semibold ${
                  recurMode === 'recur' ? 'seg-on-neutral' : 'seg-off'
                }`}
              >
                반복 수업
              </button>
            </div>
          </div>
        )}

        {/* ③ 일시(단일) 또는 요일·기간·시각(반복) — 등록 방식 선택 후 표시 */}
        {showDatetime && !recurring && (
          <div style={{ animation: 'fadeSlideUp 0.35s ease both' }}>
            <span style={{ fontSize: 16, lineHeight: '26px', fontWeight: 600, color: TEXT_PRIMARY, display: 'block', marginBottom: 8 }}>
              {isSpecial ? '수업 시작 시각' : '수업 일시'}
            </span>
            <div className="flex gap-2">
              {!isSpecial && <Input
                type="date"
                aria-label="수업 일자"
                value={form.datetime ? form.datetime.slice(0, 10) : ''}
                onChange={(e) => {
                  const date = e.target.value;
                  setForm((f) => ({ ...f, datetime: date ? `${date}T${startTimeOf(f.datetime)}` : '' }));
                }}
                style={{ flex: 1 }}
              />}
              <SelectField
                aria-label="수업 시작 시"
                value={selectedHour || undefined}
                disabled={!selectedDate}
                onChange={(h) => {
                  setForm((f) => {
                    const date = f.datetime.slice(0, 10);
                    if (!DATE_PATTERN.test(date) || !/^(?:[01]\d|2[0-3])$/.test(h)) return f;
                    return { ...f, datetime: `${date}T${h}:${startTimeOf(f.datetime).slice(3)}` };
                  });
                }}
                className="w-20"
                placeholder="시"
                options={Array.from({ length: 17 }, (_, i) => i + 6).map((h) => {
                  const hStr = String(h).padStart(2, '0');
                  return { value: hStr, label: h + '시' + (isHourAvailable(hStr) ? '' : ' ⚠') };
                })}
              />
              <SelectField
                aria-label="수업 시작 분"
                value={form.datetime ? selectedMin : undefined}
                disabled={!selectedDate}
                onChange={(min) => {
                  setForm((f) => {
                    const date = f.datetime.slice(0, 10);
                    if (!DATE_PATTERN.test(date) || !MINUTE_OPTIONS.includes(min)) return f;
                    return { ...f, datetime: `${date}T${startTimeOf(f.datetime).slice(0, 2)}:${min}` };
                  });
                }}
                className="w-[92px]"
                placeholder="분"
                options={MINUTE_OPTIONS.map((min) => ({
                  value: min,
                  label: min + '분' + (isMinAvailable(min) ? '' : ' ⚠'),
                }))}
              />
            </div>
          </div>
        )}

        {/* ③-반복: 요일 → 기간 → 시작 시각 */}
        {showDatetime && recurring && (
          <div style={{ animation: 'fadeSlideUp 0.35s ease both' }} className="space-y-4">
            <div>
              <span style={{ fontSize: 16, lineHeight: '26px', fontWeight: 600, color: TEXT_PRIMARY, display: 'block', marginBottom: 8 }}>
                수업 요일 (복수 선택 가능)
              </span>
              <div className="grid grid-cols-7 gap-1.5" role="group" aria-label="수업 요일">
                {DAY_KR.map((label, i) => {
                  const day = DAY_JS[i];
                  const active = form.recurDays.includes(day);
                  return (
                    <button
                      key={day}
                      aria-pressed={active}
                      type="button"
                      onClick={() => toggleDay(day)}
                      className={`seg-option py-3 rounded-xl text-sm font-semibold ${
                        active ? 'seg-on-neutral' : 'seg-off'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="min-w-0">
                <label htmlFor="class-recur-start" style={{ fontSize: 16, lineHeight: '26px', fontWeight: 600, color: TEXT_PRIMARY, display: 'block', marginBottom: 8 }}>시작일</label>
                <Input id="class-recur-start" type="date" value={form.recurStartDate} onChange={(e) => setForm((f) => ({ ...f, recurStartDate: e.target.value }))} style={{ width: '100%' }} />
              </div>
              <div className="min-w-0">
                <label htmlFor="class-recur-end" style={{ fontSize: 16, lineHeight: '26px', fontWeight: 600, color: TEXT_PRIMARY, display: 'block', marginBottom: 8 }}>종료일</label>
                <Input id="class-recur-end" type="date" value={form.recurEndDate} min={form.recurStartDate} onChange={(e) => setForm((f) => ({ ...f, recurEndDate: e.target.value }))} style={{ width: '100%' }} />
              </div>
            </div>

            <div>
              <span style={{ fontSize: 16, lineHeight: '26px', fontWeight: 600, color: TEXT_PRIMARY, display: 'block', marginBottom: 8 }}>
                수업 시작 시각
              </span>
              <div className="flex gap-2">
                <SelectField
                  aria-label="반복 수업 시작 시"
                  value={form.recurTime ? form.recurTime.slice(0, 2) : undefined}
                  onChange={(h) => {
                    const min = form.recurTime ? form.recurTime.slice(3, 5) : '00';
                    setForm((f) => ({ ...f, recurTime: `${h}:${min}` }));
                  }}
                  className="flex-1"
                  placeholder="시"
                  options={Array.from({ length: 17 }, (_, i) => i + 6).map((h) => ({
                    value: String(h).padStart(2, '0'),
                    label: h + '시',
                  }))}
                />
                <SelectField
                  aria-label="반복 수업 시작 분"
                  value={form.recurTime ? form.recurTime.slice(3, 5) : undefined}
                  onChange={(min) => {
                    const hour = form.recurTime ? form.recurTime.slice(0, 2) : '10';
                    setForm((f) => ({ ...f, recurTime: `${hour}:${min}` }));
                  }}
                  className="flex-1"
                  placeholder="분"
                  options={MINUTE_OPTIONS.map((min) => ({ value: min, label: min + '분' }))}
                />
              </div>
            </div>
          </div>
        )}

        {/* ④ 수업 시간 — 일시 입력 후 표시 */}
        {showDuration && (
          <div style={{ animation: 'fadeSlideUp 0.35s ease both' }}>
            <span style={{ fontSize: 16, lineHeight: '26px', fontWeight: 600, color: TEXT_PRIMARY, display: 'block', marginBottom: 8 }}>
              수업 시간
            </span>
            <div className="grid grid-cols-5 gap-2" role="group" aria-label="수업 시간">
              {displayDurationOptions.map((d) => {
                const conflict = !recurring && !isDurationAvailable(d);
                return (
                  <button
                    key={d}
                    aria-pressed={form.duration === d}
                    type="button"
                    onClick={() => setForm((f) => ({ ...f, duration: d }))}
                    className={`seg-option py-3 rounded-xl text-sm font-semibold ${
                      form.duration === d
                        ? 'seg-on-neutral'
                        : conflict
                        ? 'border-yellow-300 bg-yellow-50 text-yellow-700'
                        : 'seg-off'
                    }`}
                  >
                    {d}분
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* ⑤ 등록 예정 수업 수 — 반복 수업, 시간 입력 후 표시 */}
        {showDuration && recurring && (
          <div style={{ animation: 'fadeSlideUp 0.35s ease both' }}>
                {/* 등록 예정 수업 수 안내 */}
                {(() => {
                  // 온라인그룹수업은 학생(잔여 시간) 개념이 없어 시간 초과 판정에서 제외
                  const overLimit = !isOnlineGroup && remainingReady && recurCount > 0 && recurCount * sessionsPerLesson > minRemaining;
                  const boxColor = !form.recurEndDate || recurCount === 0 || (!isOnlineGroup && !remainingReady) ? 'bg-gray-50 text-gray-500' : overLimit ? 'bg-yellow-50 text-yellow-700' : 'bg-brand-50 text-brand-600';
                  const datePreview = recurDates.length > 0 && (
                    <div className="mt-2 text-xs text-brand-600 space-y-0.5">
                      {recurDates.slice(0, 5).map((d, i) => <div key={i}>{formatDateLabel(d)} {form.recurTime}</div>)}
                      {recurDates.length > 5 && <div className="text-blue-400">... 외 {recurDates.length - 5}개</div>}
                    </div>
                  );
                  return (
                    <div className={`p-3 rounded-xl text-sm ${boxColor}`}>
                      {isOnlineGroup ? (
                        !form.recurEndDate ? '종료일을 선택하면 등록 예정 수업 수가 표시됩니다.'
                        : recurCount === 0 ? '선택한 날짜 범위에 해당 요일 수업이 없습니다.'
                        : (<><span className="font-semibold">수업 {recurCount}개</span> 등록 예정{datePreview}</>)
                      )
                        : selectedStudents.length === 0 ? '학생을 선택하면 등록 가능한 수업 수가 표시됩니다.'
                        : !form.recurEndDate ? '종료일을 선택하면 등록 예정 수업 수가 표시됩니다.'
                        : recurCount === 0 ? '선택한 날짜 범위에 해당 요일 수업이 없습니다.'
                        : !remainingReady ? '예약 가능 시간을 확인하고 있어요.'
                        : overLimit ? (<>범위 내 수업 <span className="font-semibold">{recurCount}개</span>{' '}({formatSessions(recurCount * sessionsPerLesson)}시간) — 잔여 {formatSessions(minRemaining)}시간 초과 (등록은 가능)</>)
                        : (<>잔여 {formatSessions(minRemaining)}시간 충분 →{' '}<span className="font-semibold">수업 {recurCount}개</span> 등록 예정{datePreview}</>)
                      }
                    </div>
                  );
                })()}
          </div>
        )}

        {/* ⑥ 수업 장소 — 일시 입력 후 표시 */}
        {showDuration && (
          <div style={{ animation: 'fadeSlideUp 0.35s ease both' }}>
            <span style={{ fontSize: 16, lineHeight: '26px', fontWeight: 600, color: TEXT_PRIMARY, display: 'block', marginBottom: 8 }}>
              수업 장소
            </span>
            <div className="grid grid-cols-2 gap-2">
              {LOCATION_OPTIONS.map((loc) => (
                <button
                  key={loc}
                  aria-pressed={form.location === loc}
                  type="button"
                  onClick={() => setForm((f) => ({
                    ...f,
                    location: loc,
                    // 카페/외부 장소가 아닌 옵션 선택 시 메모 자동 리셋
                    locationMemo: loc?.includes('카페') ? f.locationMemo : '',
                  }))}
                  className={`seg-option py-3 rounded-xl text-sm font-semibold ${
                    form.location === loc
                      ? 'seg-on-neutral'
                      : 'seg-off'
                  }`}
                >
                  {loc}
                </button>
              ))}
            </div>
            {form.location?.includes('카페') && (
              <div style={{ animation: 'fadeSlideUp 0.25s ease both', marginTop: 8 }}>
                <Input
                  type="text"
                  placeholder="상세 장소 (예: 스타벅스 강남역점)"
                  aria-label="수업 장소 상세"
                  value={form.locationMemo}
                  onChange={(e) => setForm((f) => ({ ...f, locationMemo: e.target.value }))}
                />
              </div>
            )}
          </div>
        )}

        {/* ⑦ 특이사항 — 일시 입력 후 표시 */}
        {showDuration && (
          <div style={{ animation: 'fadeSlideUp 0.35s ease both' }}>
            <span style={{ fontSize: 16, lineHeight: '26px', fontWeight: 600, color: TEXT_PRIMARY, display: 'block', marginBottom: 8 }}>
              특이사항 (선택)
            </span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setForm((f) => ({ ...f, notes: '' }))}
                aria-pressed={!form.notes}
                className={`seg-option py-3 rounded-xl text-sm font-semibold ${
                  !form.notes
                    ? 'seg-on-neutral'
                    : 'seg-off'
                }`}
              >
                없음
              </button>
              {NOTES_OPTIONS.map((n) => (
                <button
                  key={n}
                  aria-pressed={form.notes === n}
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, notes: n }))}
                  className={`seg-option py-3 rounded-xl text-sm font-semibold ${
                    form.notes === n
                      ? 'seg-on-neutral'
                      : 'seg-off'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* ⑧ 메모 — 특이사항 상세 내용 (자유 텍스트) */}
        {showDuration && (
          <div style={{ animation: 'fadeSlideUp 0.35s ease both' }}>
            <label htmlFor="class-note" style={{ fontSize: 16, lineHeight: '26px', fontWeight: 600, color: TEXT_PRIMARY, display: 'block', marginBottom: 8 }}>
              메모 (선택)
            </label>
            <Textarea id="class-note"
              placeholder="특이사항 상세 내용을 입력하세요 (예: 결석 사유, 보강 일정, 학생 요청사항 등)"
              value={form.noteMemo}
              onChange={(e) => setForm((f) => ({ ...f, noteMemo: e.target.value }))}
              autoSize={{ minRows: 2, maxRows: 6 }}
            />
          </div>
        )}

        {showDuration && (
          <SubmitButton
            htmlType="submit"
            loading={saving}
            blockedReason={blockedReason}
            style={{ marginTop: 8, animation: 'fadeSlideUp 0.35s ease both' }}
          >
            {saving
              ? '저장 중...'
              : recurring
              ? `수업 ${recurCount}개 일괄 등록`
              : isEdit
              ? '수정하기'
              : '수업 추가'}
          </SubmitButton>
        )}

        {isEdit && (
          <Button
            variant="destructiveOutline"
            block
            onClick={() => setShowDeleteConfirm(true)}
            className="mt-1"
          >
            수업 삭제
          </Button>
        )}
        </fieldset>
      </form>

      {showDeleteConfirm && (
        <ConfirmDialog
          title="수업을 삭제하시겠습니까?"
          message="삭제한 데이터는 복구할 수 없습니다."
          onConfirm={handleDelete}
          onCancel={() => setShowDeleteConfirm(false)}
          loading={deleting}
        />
      )}

      {pendingSubmit && (
        <ConfirmDialog
          title="기존 수업과 시간이 겹칩니다"
          message={pendingSubmit.message}
          confirmLabel="그대로 등록"
          cancelLabel="시간 조정"
          danger={false}
          onConfirm={proceedSave}
          onCancel={() => setPendingSubmit(null)}
          loading={saving}
        />
      )}
      {leaveGuard.showLeaveConfirm && <ConfirmDialog title="작성 중인 내용을 두고 나갈까요?" message="저장하지 않은 변경 내용이 사라져요."
        confirmLabel="나가기" cancelLabel="계속 작성" danger={false} loading={saving || deleting}
        onConfirm={leaveGuard.confirmLeave} onCancel={leaveGuard.cancelLeave} />}
    </>
  );
}
