import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { UserIcon } from '@phosphor-icons/react';
import { cn } from '@/lib/utils';
import { getTeacherStudentAvatar } from '../../api/teacherStudentAvatar.js';
import { getStudentAppAccess } from '../../api/studentAppAccess.js';
import { getToken } from '../../api/authUtils.js';
import { getAuthRevision, subscribeAuthChanges } from '../../api/authState.js';
import { BG_AVATAR, TEXT_SECONDARY } from '../../constants/theme.js';
import { normalizeStudentGender } from '../../utils/studentGender.js';

/** 읽기 전용 학생 프로필. provided를 생략한 화면에서는 현재 제공 권한부터 확인한다. */
export default function StudentDetailAvatar({ studentId, name, gender = null, provided, accessRevision = null, className }) {
  const revision = useSyncExternalStore(subscribeAuthChanges, getAuthRevision, () => 0);
  const [photo, setPhoto] = useState(null);
  const currentUrl = useRef(null);
  const automatic = provided === undefined;

  useEffect(() => {
    let active = true, ticket = 0, controller, objectUrl;
    const release = () => {
      if (objectUrl && currentUrl.current === objectUrl) {
        URL.revokeObjectURL(objectUrl); currentUrl.current = null;
      }
      objectUrl = null;
    };
    const record = (url, loading = false) => ({ studentId, revision, accessRevision, provided, url, loading });
    const read = async () => {
      const bearer = getToken(), readTicket = ++ticket;
      controller?.abort();
      controller = new AbortController();
      const current = () => active && readTicket === ticket && !controller.signal.aborted
        && bearer === getToken() && revision === getAuthRevision();
      // 복귀 시에도 과거 사진은 즉시 버리고 현재 권한으로만 다시 읽는다.
      release();
      setPhoto(record(null, true));
      if (!bearer) { setPhoto(record(null)); return; }
      try {
        if (automatic) {
          const access = await getStudentAppAccess(studentId, { signal: controller.signal });
          if (!current()) return;
          if (access.allowed !== true || access.sync?.ready !== true || access.sync.homeworkEnabled !== true) {
            setPhoto(record(null)); return;
          }
        }
        const blob = await getTeacherStudentAvatar(studentId, { signal: controller.signal });
        if (!current()) return;
        objectUrl = blob ? URL.createObjectURL(blob) : null;
        currentUrl.current = objectUrl;
        setPhoto(record(objectUrl));
      } catch {
        if (!current()) return;
        release(); setPhoto(record(null));
      }
    };
    // 명시적인 null은 제공 상태 확인 중이다. 게스트나 확인되지 않은 권한으로 사진을 읽지 않는다.
    if (!studentId || !getToken() || (!automatic && provided !== true)) { setPhoto(null); return; }
    const visible = () => { if (document.visibilityState === 'visible') read(); };
    read();
    window.addEventListener('focus', visible);
    document.addEventListener('visibilitychange', visible);
    return () => {
      active = false; ticket++; controller?.abort(); release();
      window.removeEventListener('focus', visible);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [studentId, revision, automatic, provided, accessRevision]);

  const enabled = !!studentId && !!getToken() && (automatic || provided === true);
  const currentPhoto = enabled && photo?.studentId === studentId && photo.revision === revision
    && photo.accessRevision === accessRevision && photo.provided === provided ? photo : null;
  const src = currentPhoto?.url;
  const loading = enabled && (!currentPhoto || currentPhoto.loading);
  const fallbackGender = studentId ? normalizeStudentGender(gender) : null;
  return <div className={cn('mx-auto mb-3 flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-full', className)}
    style={{ backgroundColor: BG_AVATAR, color: TEXT_SECONDARY }} data-student-avatar-loading={loading ? 'true' : 'false'}>
    {src ? <img src={src} alt={`${name} 프로필`} className="size-full object-cover" onError={() => {
      if (currentUrl.current !== src) return;
      URL.revokeObjectURL(src); currentUrl.current = null;
      setPhoto(current => current?.url === src ? { ...current, url: null, loading: false } : current);
    }} /> : fallbackGender
      ? <img src={`${import.meta.env.BASE_URL}icons/student-avatar/${fallbackGender}.svg`} width={48} height={48} alt="" aria-hidden="true" className="size-12 shrink-0" draggable={false} />
      : <UserIcon size={49} weight="regular" aria-hidden />}
  </div>;
}
