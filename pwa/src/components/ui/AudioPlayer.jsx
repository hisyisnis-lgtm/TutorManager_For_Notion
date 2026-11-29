import {
  useState,
  useRef,
  useEffect } from 'react';
import { PlayIcon,
  PauseIcon,
  TrashIcon,
  DownloadSimpleIcon } from '@phosphor-icons/react';
import {
  PRIMARY,
  PRIMARY_ALPHA_35,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
  TEXT_TERTIARY,
  TEXT_DISABLED,
  BORDER_NEUTRAL,
  STATUS_ERROR_TEXT,
  STATUS_ERROR,
  GRAY_200 } from '../../constants/theme.js';

/**
 * AudioPlayer — Notion 파일 URL용 오디오 플레이어
 * - url: 재생할 오디오 URL (Notion 임시 URL, 만료 가능)
 * - fileName: 표시할 파일명
 * - onGetFreshUrl: URL 만료 시 호출할 async 함수 → 새 URL 반환
 */
export default function AudioPlayer({ url, fileName, onGetFreshUrl, fetchInlineBlobUrl, onDelete, deleteDisabled, onDownload, neutral = false, plain = false }) {
  const [downloading, setDownloading] = useState(false);
  const handleDownload = async () => {
    if (!onDownload || downloading) return;
    setDownloading(true);
    try { await onDownload(); }
    catch (e) { console.warn('[AudioPlayer] 다운로드 실패:', e?.message); }
    finally { setDownloading(false); }
  };

  const audioRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [src, setSrc] = useState(url);
  const [hoverBar, setHoverBar] = useState(false);
  const pendingPlayRef = useRef(false);
  // onError 재시도 카운터 — fresh URL이 매번 달라지는 Notion 서명 URL 특성상
  // 제한 없이 재시도하면 (예: iOS Safari가 webm을 못 여는 경우) 무한 재조회 루프가 됨.
  const errorRetryRef = useRef(0);
  const resourceGeneration = useRef(0);
  const ownedBlobRef = useRef(null);

  useEffect(() => {
    resourceGeneration.current += 1;
    const audio = audioRef.current;
    setSrc(url);
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setError(null);
    setLoading(false);
    pendingPlayRef.current = false;
    errorRetryRef.current = 0;
    return () => {
      resourceGeneration.current += 1;
      pendingPlayRef.current = false;
      audio?.pause();
      audio?.removeAttribute('src');
      audio?.load();
      if (ownedBlobRef.current) URL.revokeObjectURL(ownedBlobRef.current);
      ownedBlobRef.current = null;
    };
  }, [url, fileName]);

  function formatTime(sec) {
    if (!isFinite(sec) || isNaN(sec)) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  const handlePlayPause = async () => {
    const audio = audioRef.current;
    if (!audio || (!src && !fetchInlineBlobUrl) || loading) return;
    const generation = resourceGeneration.current;

    if (playing) {
      audio.pause();
      return;
    }

    // 학생 파일은 외부 URL을 받지 않는다. 재생을 누른 파일만 인증 프록시로 가져온다.
    if (!src && fetchInlineBlobUrl) {
      setLoading(true);
      setError(null);
      try {
        const blobUrl = await fetchInlineBlobUrl();
        if (generation !== resourceGeneration.current) {
          if (blobUrl?.startsWith('blob:')) URL.revokeObjectURL(blobUrl);
          return;
        }
        if (!blobUrl?.startsWith('blob:')) throw new Error('오디오를 불러올 수 없어요.');
        ownedBlobRef.current = blobUrl;
        pendingPlayRef.current = true;
        setSrc(blobUrl);
      } catch (e) {
        if (generation === resourceGeneration.current) setError(e.message || '재생 실패. 다시 시도해주세요.');
      } finally {
        if (generation === resourceGeneration.current) setLoading(false);
      }
      return;
    }

    if (onGetFreshUrl && !fetchInlineBlobUrl) {
      setLoading(true);
      try {
        const freshUrl = await onGetFreshUrl();
        if (generation !== resourceGeneration.current) return;
        if (freshUrl && freshUrl !== src) {
          pendingPlayRef.current = true;
          setSrc(freshUrl);
          return;
        }
      } catch {
        // 재조회 실패해도 기존 URL로 시도
      } finally {
        if (generation === resourceGeneration.current) setLoading(false);
      }
    }

    if (generation !== resourceGeneration.current) return;
    try {
      await audio.play();
    } catch (e) {
      if (generation === resourceGeneration.current) setError('재생 실패: ' + e.message);
    }
  };

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !src) return;
    if (playing || pendingPlayRef.current) {
      const generation = resourceGeneration.current;
      pendingPlayRef.current = false;
      audio.load();
      audio.play().catch((e) => {
        if (generation === resourceGeneration.current) setError('재생 실패: ' + e.message);
      });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);

  const handleSeek = (e) => {
    const audio = audioRef.current;
    if (!audio || !duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / rect.width;
    audio.currentTime = ratio * duration;
  };

  const progress = duration > 0 ? currentTime / duration : 0;
  const displayName = fileName ? fileName.replace(/\.[^/.]+$/, '') : '';

  // 아이콘 크로스페이드: transform(not scale shorthand) + opacity + filter
  // scale shorthand는 크로스브라우저 이슈가 있어 transform: scale() 사용
  const iconTransition = 'opacity 250ms cubic-bezier(0.2,0,0,1), transform 250ms cubic-bezier(0.2,0,0,1), filter 250ms cubic-bezier(0.2,0,0,1)';

  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 12,
      background: plain ? 'transparent' : '#ffffff',
      borderRadius: plain ? 0 : 16,
      padding: plain ? '12px 0' : '12px 14px',
      boxShadow: plain ? 'none' : 'var(--shadow-border)',
    }}>
      <audio
        ref={audioRef}
        src={src}
        onTimeUpdate={() => setCurrentTime(audioRef.current?.currentTime ?? 0)}
        onDurationChange={() => setDuration(audioRef.current?.duration ?? 0)}
        onPlay={() => { setPlaying(true); errorRetryRef.current = 0; }}
        onPause={() => setPlaying(false)}
        onEnded={() => { setPlaying(false); setCurrentTime(0); }}
        onError={async () => {
          const generation = resourceGeneration.current;
          if (onGetFreshUrl && !fetchInlineBlobUrl && errorRetryRef.current < 1) {
            errorRetryRef.current += 1;
            try {
              setLoading(true);
              const freshUrl = await onGetFreshUrl();
              if (generation !== resourceGeneration.current) return;
              if (freshUrl) setSrc(freshUrl);
              else setError('URL이 만료되었습니다. 페이지를 새로고침해주세요.');
            } catch {
              if (generation === resourceGeneration.current) setError('재생 실패. 다시 시도해주세요.');
            } finally {
              if (generation === resourceGeneration.current) setLoading(false);
            }
          } else {
            // 새 URL로도 실패 = 만료가 아니라 재생 불가(코덱 미지원 등) — 다운로드 유도
            setError('재생할 수 없는 파일이에요. 다운로드해서 들어주세요.');
          }
        }}
        preload="metadata"
      />

      {/* 재생/정지 버튼 */}
      <button
        onClick={handlePlayPause}
        disabled={loading || (!src && !fetchInlineBlobUrl)}
        aria-label={playing ? '일시정지' : '재생'}
        style={{
          width: 44, height: 44, borderRadius: '50%',
          border: 'none', background: plain ? 'transparent' : (neutral ? TEXT_SECONDARY : PRIMARY),
          color: plain ? (neutral ? TEXT_SECONDARY : PRIMARY) : '#ffffff',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          cursor: loading || (!src && !fetchInlineBlobUrl) ? 'not-allowed' : 'pointer',
          opacity: loading || (!src && !fetchInlineBlobUrl) ? 0.5 : 1,
          flexShrink: 0,
          // transform 명시 (scale shorthand 대신)
          transition: 'transform 150ms ease-out, opacity 150ms ease-out',
          WebkitTapHighlightColor: 'transparent',
        }}
        onMouseDown={(e) => { e.currentTarget.style.transform = 'scale(0.96)'; }}
        onMouseUp={(e) => { e.currentTarget.style.transform = 'scale(1)'; }}
        onMouseLeave={(e) => { e.currentTarget.style.transform = 'scale(1)'; }}
        onTouchStart={(e) => { e.currentTarget.style.transform = 'scale(0.96)'; }}
        onTouchEnd={(e) => { e.currentTarget.style.transform = 'scale(1)'; }}
      >
        {/* 두 아이콘 DOM에 유지 — 레이아웃은 PlayIcon이 정의, PauseIcon은 absolute 오버레이 */}
        <div style={{ position: 'relative', width: 22, height: 22 }}>
          {/* PauseIcon — absolute 오버레이, 재생 중 표시 */}
          <div style={{
            position: 'absolute', inset: 0,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            opacity: playing ? 1 : 0,
            transform: playing ? 'scale(1)' : 'scale(0.25)',
            filter: playing ? 'blur(0px)' : 'blur(4px)',
            transition: iconTransition,
          }}>
            <PauseIcon size={22} weight="fill" aria-hidden />
          </div>
          {/* PlayIcon — 레이아웃 정의, 정지 중 표시 */}
          <div style={{
            width: '100%', height: '100%',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            opacity: playing ? 0 : (loading ? 0.4 : 1),
            transform: playing ? 'scale(0.25)' : 'scale(1)',
            filter: playing ? 'blur(4px)' : 'blur(0px)',
            transition: iconTransition,
          }}>
            <PlayIcon size={22} weight="fill" aria-hidden />
          </div>
        </div>
      </button>

      {/* 파일명 + 프로그레스바 + 시간 */}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
          {displayName && (
            <div style={{
              fontSize: 14, lineHeight: '22px', color: TEXT_PRIMARY, fontWeight: 400,
              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
              flex: 1, minWidth: 0,
            }}>
              {displayName}
            </div>
          )}
          <div className="tabular-nums" style={{ fontSize: 12, color: TEXT_TERTIARY, flexShrink: 0, marginLeft: 8 }}>
            {formatTime(currentTime)} / {formatTime(duration)}
          </div>
        </div>
        {error ? (
          <div style={{ fontSize: 11, color: STATUS_ERROR_TEXT }}>{error}</div>
        ) : (
          <div
            onClick={handleSeek}
            onMouseEnter={() => setHoverBar(true)}
            onMouseLeave={() => setHoverBar(false)}
            style={{
              height: hoverBar ? 6 : 4,
              background: GRAY_200,
              borderRadius: 4,
              cursor: 'pointer',
              position: 'relative',
              // height만 명시
              transition: 'height 150ms ease-out',
            }}
          >
            <div style={{
              height: '100%', width: `${progress * 100}%`,
              background: neutral ? TEXT_SECONDARY : PRIMARY, borderRadius: 4,
              transition: 'width 0.1s linear',
              position: 'relative',
            }}>
              {/* thumb: opacity 트랜지션으로 부드럽게 등장 */}
              <div style={{
                position: 'absolute', right: -5, top: '50%', transform: 'translateY(-50%)',
                width: 10, height: 10, borderRadius: '50%', background: neutral ? TEXT_SECONDARY : PRIMARY,
                boxShadow: neutral ? 'none' : `0 1px 4px ${PRIMARY_ALPHA_35}`,
                opacity: progress > 0 ? 1 : 0,
                transition: 'opacity 200ms ease-out',
              }} />
            </div>
          </div>
        )}
      </div>

      {/* 파일 조작은 문서·이미지 행과 같은 간격으로 묶어 열을 맞춘다. */}
      {(onDownload || onDelete) && <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
      {/* 다운로드 버튼 — 카드 36px, plain 44px 히트 영역 */}
      {onDownload && (
        <button
          type="button"
          onClick={handleDownload}
          disabled={downloading}
          aria-label="다운로드"
          style={{
            flexShrink: 0, background: 'none', border: 'none',
            cursor: downloading ? 'wait' : 'pointer',
            color: neutral ? TEXT_SECONDARY : PRIMARY,
            opacity: downloading ? 0.5 : 1,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            width: plain ? 44 : 36, height: plain ? 44 : 36, borderRadius: 8,
            WebkitTapHighlightColor: 'transparent',
          }}
        >
          <DownloadSimpleIcon size={20} weight="bold" />
        </button>
      )}

      {/* 삭제 버튼 — 카드 40px, plain 44px 히트 영역 */}
      {onDelete && (
        <button
          type="button"
          onClick={onDelete}
          disabled={deleteDisabled}
          aria-label="삭제"
          style={{
            flexShrink: 0, background: 'none', border: 'none',
            cursor: deleteDisabled ? 'not-allowed' : 'pointer',
            color: deleteDisabled ? BORDER_NEUTRAL : (neutral ? TEXT_TERTIARY : TEXT_DISABLED),
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            width: plain ? 44 : 40, height: plain ? 44 : 40, borderRadius: 8,
            transition: 'color 150ms ease-out',
            WebkitTapHighlightColor: 'transparent',
          }}
          onMouseEnter={(e) => { if (!deleteDisabled) e.currentTarget.style.color = neutral ? TEXT_SECONDARY : STATUS_ERROR; }}
          onMouseLeave={(e) => { e.currentTarget.style.color = deleteDisabled ? BORDER_NEUTRAL : (neutral ? TEXT_TERTIARY : TEXT_DISABLED); }}
        >
          <TrashIcon size={20} />
        </button>
      )}
      </div>}
    </div>
  );
}
