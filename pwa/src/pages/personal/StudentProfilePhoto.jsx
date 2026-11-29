import { useCallback, useEffect, useRef, useState } from 'react';
import { PlusIcon } from '@phosphor-icons/react';
import { toast } from 'sonner';
import { Button } from '../../components/shadcn/button';
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '../../components/shadcn/dialog';
import { captureAuthScope, isAuthScopeCurrent } from '../../api/authState.js';
import {
  deleteStudentProfilePhoto, getStudentProfilePhoto, prepareStudentProfilePhoto, saveStudentProfilePhoto,
} from '../../api/studentProfilePhoto.js';
import { cn } from '@/lib/utils';

function usePhotoUrl(photo) {
  const [preview, setPreview] = useState(null);

  useEffect(() => {
    if (!photo) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(photo);
    setPreview({ photo, url });
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  return photo && preview?.photo === photo ? preview.url : null;
}

export function useStudentProfilePhoto(scope, { enabled = true } = {}) {
  const [state, setState] = useState({ scope, photo: undefined, error: '' });
  const read = useRef(null);
  const write = useRef(null);

  const refresh = useCallback(async () => {
    if (!enabled || !scope || read.current || write.current) return;
    const auth = captureAuthScope(`student:${scope}`);
    if (!isAuthScopeCurrent(auth)) return;
    const request = new AbortController();
    read.current = request;
    const isCurrent = () => read.current === request && isAuthScopeCurrent(auth);
    setState(previous => ({
      scope, photo: previous.scope === scope ? previous.photo : undefined, error: '',
    }));
    try {
      const photo = await getStudentProfilePhoto(scope, request.signal);
      if (isCurrent()) setState({ scope, photo, error: '' });
    } catch (error) {
      if (isCurrent() && error.name !== 'AbortError') {
        setState(previous => ({ ...previous, error: '프로필 사진을 불러오지 못했어요.' }));
      }
    } finally {
      if (read.current === request) read.current = null;
    }
  }, [scope, enabled]);

  useEffect(() => {
    if (!enabled || !scope) return;
    const refreshVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    refresh();
    window.addEventListener('focus', refreshVisible);
    document.addEventListener('visibilitychange', refreshVisible);
    return () => {
      read.current?.abort();
      write.current?.abort();
      read.current = null;
      write.current = null;
      window.removeEventListener('focus', refreshVisible);
      document.removeEventListener('visibilitychange', refreshVisible);
    };
  }, [scope, enabled, refresh]);

  const save = async photo => {
    if (!enabled || !scope || write.current) return false;
    const auth = captureAuthScope(`student:${scope}`);
    if (!isAuthScopeCurrent(auth)) return false;
    read.current?.abort();
    read.current = null;
    const request = new AbortController();
    write.current = request;
    try {
      if (photo) await saveStudentProfilePhoto(scope, photo, request.signal);
      else await deleteStudentProfilePhoto(scope, request.signal);
      if (write.current !== request || !isAuthScopeCurrent(auth)) return false;
      setState({ scope, photo, error: '' });
      return true;
    } finally {
      if (write.current === request) write.current = null;
    }
  };

  const photo = enabled && state.scope === scope ? state.photo : undefined;
  const error = enabled && state.scope === scope ? state.error : '';
  return { photo, photoUrl: usePhotoUrl(photo), error, refresh, save };
}

export function StudentProfileAvatar({ photoUrl, name, className, editable = false }) {
  const initial = Array.from(name?.trim() || '')[0];
  return (
    <span className={cn('relative inline-flex size-11 shrink-0 items-center justify-center', className)} aria-hidden="true">
      <span className={cn('flex size-full items-center justify-center overflow-hidden rounded-full font-semibold', editable ? 'bg-white text-foreground' : 'bg-secondary text-secondary-foreground')}>
        {photoUrl
          ? <img src={photoUrl} alt="" className="size-full object-cover" />
          : initial || '—'}
      </span>
      {editable && (
        <span className="absolute bottom-0 right-0 flex size-[18px] items-center justify-center rounded-full border border-background bg-primary text-primary-foreground">
          <PlusIcon size={12} weight="bold" />
        </span>
      )}
    </span>
  );
}

export default function StudentProfilePhoto({ profile, name, onClose, onCloseAutoFocus }) {
  const input = useRef(null);
  const preparation = useRef(0);
  const savingRef = useRef(false);
  const [draft, setDraft] = useState(undefined);
  const [preparing, setPreparing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const draftUrl = usePhotoUrl(draft);
  const hasDraft = draft !== undefined;
  const photoUrl = hasDraft ? draftUrl : profile.photoUrl;

  useEffect(() => () => { preparation.current += 1; }, []);

  async function choosePhoto(event) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file || savingRef.current) return;
    const request = ++preparation.current;
    setPreparing(true);
    setFormError('');
    try {
      const photo = await prepareStudentProfilePhoto(file);
      if (request === preparation.current) setDraft(photo);
    } catch (error) {
      if (request === preparation.current) setFormError(error.message || '사진을 준비하지 못했어요.');
    } finally {
      if (request === preparation.current) setPreparing(false);
    }
  }

  async function commitPhoto() {
    if (!hasDraft || preparing || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setFormError('');
    try {
      if (!await profile.save(draft)) return;
      toast.success(draft ? '프로필 사진을 저장했어요.' : '프로필 사진을 삭제했어요.');
      onClose();
    } catch (error) {
      if (error.name !== 'AbortError') setFormError(error.message || '변경사항을 저장하지 못했어요.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !savingRef.current) onClose(); }}>
      <DialogContent
        showClose={false}
        className="max-h-[calc(100dvh-2rem)] max-w-sm overflow-y-auto"
        onCloseAutoFocus={onCloseAutoFocus}
        onEscapeKeyDown={event => { if (savingRef.current) event.preventDefault(); }}
        onPointerDownOutside={event => { if (savingRef.current) event.preventDefault(); }}
      >
        <DialogHeader>
          <DialogTitle>프로필 사진</DialogTitle>
          <DialogDescription>홈페이지 마이페이지와 학생앱에 같은 사진이 표시돼요.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col items-center gap-3 py-2">
          <StudentProfileAvatar photoUrl={photoUrl} name={name} className="size-24 text-2xl" />
          {profile.photo === undefined && !profile.error && (
            <p role="status" className="text-sm text-muted-foreground">프로필 사진을 확인하고 있어요.</p>
          )}
          {draft === null && <p role="status" className="text-sm text-muted-foreground">저장하면 사진이 삭제돼요.</p>}
          {draft && <p role="status" className="sr-only">선택한 사진을 저장할 수 있어요.</p>}
        </div>
        {profile.error && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="alert" className="text-sm text-destructive">{profile.error}</p>
            <Button variant="outline" onClick={profile.refresh}>다시 시도</Button>
          </div>
        )}
        {profile.photo !== undefined && (
          <div className="grid grid-cols-2 gap-2">
            <input
              ref={input}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              aria-label="프로필 사진 파일"
              className="hidden"
              onChange={choosePhoto}
            />
            <Button
              variant="outline"
              className={!profile.photo || draft === null ? 'col-span-2' : undefined}
              loading={preparing}
              disabled={saving}
              onClick={() => input.current?.click()}
            >
              {profile.photo ? '사진 변경' : '사진 선택'}
            </Button>
            {profile.photo && draft !== null && (
              <Button variant="destructiveOutline" disabled={preparing || saving} onClick={() => {
                setDraft(null);
                setFormError('');
              }}>사진 삭제</Button>
            )}
          </div>
        )}
        {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
        <div className="grid grid-cols-2 gap-2">
          <DialogClose asChild>
            <Button variant="outline" disabled={saving}>취소</Button>
          </DialogClose>
          <Button disabled={!hasDraft || preparing} loading={saving} onClick={commitPhoto}>저장</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
