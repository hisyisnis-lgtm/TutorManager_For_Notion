import {
  useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowSquareOutIcon, CaretRightIcon, PlusIcon } from '@phosphor-icons/react';
import { toast } from 'sonner';
import { Button } from '../components/shadcn/button';
import { Input } from '../components/shadcn/input';
import PageHeader from '../components/layout/PageHeader.jsx';
import ConfirmDialog from '../components/ui/ConfirmDialog.jsx';
import { getInstructorPhoto, saveInstructorPhoto, deleteInstructorPhoto } from '../utils/instructorProfile.js';
import { logoutTeacher } from '../api/authUtils.js';
import { getNtfyTopic, saveNtfyTopic } from '../api/ntfy.js';
import { TEXT_SECONDARY,
  TEXT_TERTIARY,
  STATUS_ERROR_BORDER,
  STATUS_ERROR_TEXT } from '../constants/theme.js';

const STORAGE_KEY = 'instructor_name';
const CONSENT_URL = 'https://tiantianchinese.com/consent/';

const SHARE_LINKS = [
  { key: 'intro', label: '홈페이지', path: 'https://tiantianchinese.com/' },
  { key: 'lessons', label: '수업 안내', path: 'https://tiantianchinese.com/lessons/' },
  { key: 'pricing', label: '수강료', path: 'https://tiantianchinese.com/pricing/' },
  { key: 'consent', label: '수업 동의서', path: CONSENT_URL },
];

// 이름 미설정이면 빈 문자열 — 호출부가 "<이름> 강사님"으로 조립하므로
// 여기서 '강사님'을 폴백으로 주면 "강사님 강사님"이 된다.
export function getInstructorName() {
  return localStorage.getItem(STORAGE_KEY) || '';
}

export default function SettingsPage() {
  const [logoutSaving, setLogoutSaving] = useState(false);
  const [photo, setPhoto] = useState(getInstructorPhoto);
  const [photoSaving, setPhotoSaving] = useState(false);
  const photoInputRef = useRef(null);
  const photoRequestRef = useRef(0);
  const [name, setName] = useState(() => localStorage.getItem(STORAGE_KEY) || '');
  const [topic, setTopic] = useState(getNtfyTopic);
  const [topicError, setTopicError] = useState('');
  const topicInputRef = useRef(null);
  const [saved, setSaved] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');
  const [copyErrorKey, setCopyErrorKey] = useState('');
  const copyRequestRef = useRef(0);
  const copyTimerRef = useRef(null);
  const [updating, setUpdating] = useState(false);

  useEffect(() => () => {
    photoRequestRef.current += 1;
    copyRequestRef.current += 1;
    clearTimeout(copyTimerRef.current);
  }, []);

  async function copyLink(key, path) {
    const request = ++copyRequestRef.current;
    clearTimeout(copyTimerRef.current);
    setCopiedKey('');
    setCopyErrorKey('');
    try {
      const url = new URL(path, window.location.origin).href;
      await navigator.clipboard.writeText(url);
      if (request !== copyRequestRef.current) return;
      setCopiedKey(key);
      copyTimerRef.current = setTimeout(() => setCopiedKey(''), 2000);
    } catch {
      if (request !== copyRequestRef.current) return;
      setCopyErrorKey(key);
    }
  }

  const handleUpdate = async () => {
    setUpdating(true);
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map(k => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(registrations.map(r => r.unregister()));
      }
    } finally {
      window.location.reload();
    }
  };

  const handleSave = () => {
    try {
      setTopic(saveNtfyTopic(topic));
      setTopicError('');
    } catch (error) {
      setTopicError(error?.message || '알림 코드를 저장하지 못했어요. 다시 시도해 주세요.');
      setSaved(false);
      topicInputRef.current?.focus();
      return;
    }
    const trimmedName = name.trim();
    if (trimmedName) {
      localStorage.setItem(STORAGE_KEY, trimmedName);
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }

    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const choosePhoto = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || photoSaving) return;
    const request = ++photoRequestRef.current;
    setPhotoSaving(true);
    try {
      const value = await saveInstructorPhoto(file);
      if (request !== photoRequestRef.current) return;
      setPhoto(value);
      toast.success('프로필 사진을 저장했어요');
    } catch (error) {
      if (request === photoRequestRef.current && error.name !== 'AbortError') toast.error(error.message || '사진을 저장하지 못했어요');
    } finally {
      if (request === photoRequestRef.current) setPhotoSaving(false);
    }
  };

  return (
    <>
      <PageHeader title="설정" back />
      <div className="px-5 pt-5 space-y-6">
        <div className="flex flex-col items-center gap-3 pb-1">
          <input ref={photoInputRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={choosePhoto} className="sr-only" aria-label="강사 프로필 사진 선택" disabled={photoSaving} />
          <button type="button" onClick={() => photoInputRef.current?.click()} disabled={photoSaving} aria-label={photo ? '프로필 사진 변경' : '프로필 사진 등록'} className="relative flex h-12 w-12 items-center justify-center rounded-full bg-gray-200">
            {photo ? <img src={photo} alt="강사 프로필" className="h-full w-full rounded-full object-cover" /> : <span className="absolute inset-0 overflow-hidden rounded-full"><img src="/icons/app/instructor-avatar-head.svg" width={17} height={17} alt="" aria-hidden="true" className="absolute" style={{ left: 15.5, top: 10 }} /><img src="/icons/app/instructor-avatar-shoulder.svg" width={36} height={27} alt="" aria-hidden="true" className="absolute" style={{ left: 6, top: 29 }} /></span>}
            <span className="absolute bottom-0 right-0 flex h-5 w-5 items-center justify-center rounded-full border border-gray-300 bg-white"><PlusIcon size={12} weight="bold" /></span>
          </button>
          <div className="flex gap-1">
            <Button variant="ghost" onClick={() => photoInputRef.current?.click()} loading={photoSaving}>{photo ? '사진 변경' : '사진 등록'}</Button>
            {photo && <Button variant="ghost" disabled={photoSaving} onClick={() => {
              try { deleteInstructorPhoto(); setPhoto(''); toast.success('프로필 사진을 삭제했어요'); }
              catch { toast.error('사진을 삭제하지 못했어요. 다시 시도해 주세요.'); }
            }}>사진 삭제</Button>}
          </div>
        </div>
        <div>
          <label htmlFor="instructor-name" style={{ fontSize: 14, fontWeight: 600, color: TEXT_SECONDARY, display: 'block', marginBottom: 6 }}>강사 이름</label>
          <Input
            id="instructor-name"
            type="text"
            value={name}
            onChange={(e) => { setName(e.target.value); setSaved(false); }}
            placeholder="강사 이름 입력"
            maxLength={20}
          />
          <p className="text-xs text-gray-500 mt-1.5">홈 화면 인사말에 표시됩니다.</p>
        </div>

        <div>
          <label htmlFor="ntfy-topic" style={{ fontSize: 14, fontWeight: 600, color: TEXT_SECONDARY, display: 'block', marginBottom: 6 }}>ntfy 알림 코드</label>
          <Input
            ref={topicInputRef}
            id="ntfy-topic"
            type="text"
            value={topic}
            onChange={(e) => { setTopic(e.target.value); setTopicError(''); setSaved(false); }}
            placeholder="ntfy 앱에서 구독한 토픽 코드"
            maxLength={128}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-invalid={Boolean(topicError)}
            aria-describedby={`ntfy-topic-help${topicError ? ' ntfy-topic-error' : ''}`}
          />
          <div id="ntfy-topic-help" className="text-xs mt-1.5 space-y-1" style={{ color: TEXT_TERTIARY }}>
            <p>ntfy 앱에서 구독한 토픽 코드를 입력하면 같은 알림을 앱 알림함에서 볼 수 있어요.</p>
            <p>공개 토픽 코드를 아는 사람은 내용을 읽을 수 있으니 공유에 주의해 주세요. 비워서 저장하면 연결이 해제돼요.</p>
          </div>
          {topicError && <p id="ntfy-topic-error" role="alert" className="text-xs mt-1.5" style={{ color: STATUS_ERROR_TEXT }}>{topicError}</p>}
          <Button asChild variant="link" className="mt-1 px-0">
            <Link to="/notifications">알림함 보기</Link>
          </Button>
        </div>

        <div>
          <span style={{ fontSize: 14, fontWeight: 600, color: TEXT_SECONDARY, display: 'block', marginBottom: 6 }}>수업 설정</span>
          <Link
            to="/notices"
            className="press flex items-center gap-2 bg-white shadow-border rounded-2xl pl-3 pr-2.5 py-2.5 active:bg-gray-50 transition-[background-color] duration-150 ease-out mb-2"
            style={{ minHeight: 52, textDecoration: 'none' }}
          >
            <div className="flex-1 min-w-0">
              <p className="text-sm" style={{ color: TEXT_SECONDARY, margin: 0 }}>공지</p>
              <p className="text-xs mt-0.5" style={{ color: TEXT_TERTIARY, margin: 0 }}>학생 앱 공지 탭에 올릴 내용을 관리해요</p>
            </div>
            <CaretRightIcon size={16} weight="bold" style={{ color: TEXT_TERTIARY, flexShrink: 0 }} />
          </Link>
          {/* 하단 탭에서 '숙제'에 자리를 내주고 여기로 내려온 화면. 라우트(/bookings)는 그대로다. */}
          <Link
            to="/bookings"
            className="press flex items-center gap-2 bg-white shadow-border rounded-2xl pl-3 pr-2.5 py-2.5 active:bg-gray-50 transition-[background-color] duration-150 ease-out"
            style={{ minHeight: 52, textDecoration: 'none' }}
          >
            <div className="flex-1 min-w-0">
              <p className="text-sm" style={{ color: TEXT_SECONDARY, margin: 0 }}>휴무·불가 시간</p>
              <p className="text-xs mt-0.5" style={{ color: TEXT_TERTIARY, margin: 0 }}>휴무일·차단 시간대를 관리해요</p>
            </div>
            <CaretRightIcon size={16} weight="bold" style={{ color: TEXT_TERTIARY, flexShrink: 0 }} />
          </Link>
        </div>

        <div>
          <span style={{ fontSize: 14, fontWeight: 600, color: TEXT_SECONDARY, display: 'block', marginBottom: 6 }}>공유 링크</span>
          <a href={CONSENT_URL} className="inline-flex items-center min-h-[44px] text-sm underline mb-2">수업 동의서 원문 확인</a>
          <div className="space-y-2">
            {SHARE_LINKS.map(({ key, label, path }) => (
              <div key={key} className="bg-white shadow-border rounded-2xl px-3 py-2.5">
                <div className="flex items-center gap-2">
                  <div className="flex-1 min-w-0">
                    <p className="text-xs text-gray-500 mb-0.5">{label}</p>
                    <p className="text-xs text-gray-600 font-mono truncate">{new URL(path, window.location.origin).href}</p>
                  </div>
                  <Button
                    variant="outline"
                    onClick={() => copyLink(key, path)}
                    className="press shrink-0 text-xs px-3"
                  >
                    {copiedKey === key ? '복사됨' : '복사'}
                  </Button>
                </div>
                {copyErrorKey === key && (
                  <div className="mt-2 space-y-2">
                    <p id={`share-copy-error-${key}`} role="alert" className="text-xs" style={{ color: STATUS_ERROR_TEXT }}>링크를 복사하지 못했어요. 아래 주소를 선택해 직접 복사해 주세요.</p>
                    <Input
                      aria-label={`${label} 링크 직접 복사`}
                      aria-describedby={`share-copy-error-${key}`}
                      readOnly
                      value={new URL(path, window.location.origin).href}
                      onFocus={(event) => event.target.select()}
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        <Button asChild variant="outline" block className="press justify-between">
          <a href="https://tiantianchinese.com/admin/" target="_blank" rel="noopener noreferrer" aria-label="홈페이지 관리 (새 탭에서 열림)">
            <span>홈페이지 관리</span>
            <ArrowSquareOutIcon size={20} aria-hidden="true" />
          </a>
        </Button>

        <Link to="/reviews-manage" className="flex min-h-11 items-center justify-between rounded-xl px-4 py-3 text-sm font-semibold"
          style={{ color: TEXT_SECONDARY, boxShadow: 'var(--shadow-border)' }}>
          수업·활동 후기 관리
          <CaretRightIcon size={20} aria-hidden="true" />
        </Link>

        <Button
          block
          onClick={handleSave}
        >
          {saved ? '저장됨' : '저장'}
        </Button>

        <Button
          variant="outline"
          block
          onClick={handleUpdate}
          loading={updating}
        >
          업데이트 (강력 새로고침)
        </Button>

        <Button
          variant="destructiveOutline"
          block
          onClick={() => setConfirmLogout(true)}
          style={{ borderColor: STATUS_ERROR_BORDER }}
        >
          로그아웃
        </Button>

        <p className="text-center text-xs pt-4" style={{ color: TEXT_TERTIARY }}>v{__APP_VERSION__}</p>
      </div>

      {confirmLogout && (
        <ConfirmDialog
          title="로그아웃"
          message="로그아웃하면 다시 비밀번호를 입력해야 합니다."
          confirmLabel="로그아웃"
          // Revoke only this teacher session; lesson and payment records stay intact.
          danger={false}
          loading={logoutSaving}
          onConfirm={async () => {
            setLogoutSaving(true);
            try { await logoutTeacher(); }
            catch (error) { toast.error(error.message || '로그아웃하지 못했어요. 잠시 후 다시 시도해주세요.'); }
            finally { setLogoutSaving(false); }
          }}
          onCancel={() => setConfirmLogout(false)}
        />
      )}
    </>
  );
}
