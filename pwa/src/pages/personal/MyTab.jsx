import '@fontsource/jua/korean-400.css';
import { CaretRightIcon } from '@phosphor-icons/react';
import { Button } from '../../components/shadcn/button.jsx';
import LoadingSpinner from '../../components/ui/LoadingSpinner.jsx';
import { getStageInfo, getPandaStorageKey } from '../../components/ui/PandaWidget.jsx';
import PandaMascot from '../../components/ui/PandaMascot.jsx';
import { getWearablePandaWardrobe, pandaEquippedToWardrobe } from '../../constants/pandaWardrobe.js';
import usePandaGame from '../../hooks/usePandaGame.js';
import { PANDA_GAME_THEME } from '../../constants/pandaGameTheme.js';
import { formatDuration } from '../../utils/dateUtils.js';
import { PRIMARY, TEXT_PRIMARY, TEXT_SECONDARY, BG_SECTION_ALT, BG_DARK } from '../../constants/theme.js';
import { KAKAO_CHANNEL_CHAT_URL, SITE_ORIGIN } from '../../constants.js';
import { isStudentAppScope } from '../../api/studentAppState.js';
import { StudentProfileAvatar } from './StudentProfilePhoto.jsx';
import './MyTab.css';

// 설정 패널 '피드백 남기기'와 같은 구글 폼(서비스 개선의견) — 별도 폼이 생기면 여기만 바꾼다
const FEEDBACK_URL = 'https://forms.gle/dCwXvZAdfG12AxoJ9';

function PandaEntryBanner({ studentToken, onOpenPanda, serverEnabled }) {
  const game = usePandaGame({ storageKey: getPandaStorageKey(studentToken), earnedTotal: 0, studentToken, serverEnabled });
  const { profile, loading } = game;
  const pending = game.hasProfile === false;
  const { idx } = getStageInfo(profile.fedTotal);
  const wardrobe = getWearablePandaWardrobe(pandaEquippedToWardrobe(profile.equipped), profile.fedTotal);
  return <Button variant="ghost" className="my-panda-card"
    style={{ '--my-panda-background': PANDA_GAME_THEME.forest, '--my-panda-title-font': PANDA_GAME_THEME.fontTitle, '--my-panda-dim-color': BG_DARK }}
    data-coach="panda" aria-label="랴오랴오 키우기 만나러 가기" type="button" onClick={onOpenPanda} aria-busy={loading || undefined}
  >
    <img className="my-panda-card__image" src="/panda/ui/liaoliao-my-forest-background.webp" alt="" aria-hidden="true" width="1200" height="400" draggable="false" />
    <span className="my-panda-card__dim" aria-hidden="true" />
    {!pending && <span className="my-panda-card__character" aria-hidden="true"><PandaMascot stage={idx} wardrobe={wardrobe} size={116} decorative ambient /></span>}
    <span className="my-panda-card__copy">
      <span className="my-panda-card__title">랴오랴오 키우기</span>
      <span className="my-panda-card__action">만나러 가기<CaretRightIcon size={16} weight="bold" aria-hidden="true" /></span>
    </span>
  </Button>;
}

// ===== MY 탭 =====
// 홈에 있던 '내 현황'(지표 + 팬더)을 이사시킨 개인 공간 (2026-08-31 하단탭 재편).
// 홈은 수업·숙제 흐름에 집중하고, 나에 대한 정보는 여기로 모은다.

export default function MyTab({ student, studentToken, onOpenPanda, serverEnabled, profilePhotoUrl, onOpenProfilePhoto }) {
  if (!student) return <LoadingSpinner />;
  const links = [
    { label: '선생님께 문의', description: '수업 변경·취소, 전화번호 변경 · 카카오톡', href: KAKAO_CHANNEL_CHAT_URL },
    { label: '피드백 남기기', description: '불편한 점이나 바라는 점을 들려주세요 · 외부 링크', href: FEEDBACK_URL },
    { label: '개인정보처리방침', description: '외부 링크', href: isStudentAppScope(studentToken) ? `${SITE_ORIGIN}/#/privacy` : '/#/privacy' },
    { label: '수업 동의서', href: '/personal/consent' },
  ];
  return <div className="space-y-4 px-5 pt-4">
    {onOpenProfilePhoto && <Button variant="ghost" className="min-h-14 w-full justify-start gap-3 px-0" onClick={onOpenProfilePhoto} aria-haspopup="dialog">
      <StudentProfileAvatar photoUrl={profilePhotoUrl} name={student.name} className="size-8" /><span className="flex-1 text-left">프로필 사진</span><CaretRightIcon size={16} weight="bold" aria-hidden />
    </Button>}
    <section className="rounded-xl p-4" aria-label="내 현황" style={{ background: BG_SECTION_ALT }}>
      <dl className="grid grid-cols-[2fr_1fr] items-center gap-3"><div><dt className="text-sm leading-[22px]" style={{ color: TEXT_SECONDARY }}>남은 수업 시간</dt><dd className="m-0 text-[32px] font-semibold leading-[44px] tabular-nums" style={{ color: PRIMARY }}>{Number.isFinite(student.remainingHours) ? formatDuration(student.remainingHours * 60) : '확인 필요'}</dd></div>
        <div><dt className="text-xs leading-[18px]" style={{ color: TEXT_SECONDARY }}>결제한 시간</dt><dd className="m-0 text-xl font-semibold leading-8 tabular-nums" style={{ color: TEXT_PRIMARY }}>{Number.isFinite(student.paidHours) ? formatDuration(student.paidHours * 60) : '확인 필요'}</dd></div></dl>
      <p className="mb-0 mt-3 text-sm leading-[22px]" style={{ color: TEXT_SECONDARY }}>남은 시간에는 예정된 수업이 포함돼요.</p>
    </section>
    <PandaEntryBanner key={studentToken} studentToken={studentToken} onOpenPanda={onOpenPanda} serverEnabled={serverEnabled} />
    <div className="student-help-list">{links.map(({ label, description, href }) => <a key={label} aria-label={label} href={href} target="_blank" rel="noopener noreferrer" className="student-help-list__item !min-h-[60px] !py-2">
      <span><strong>{label}</strong>{description && <span>{description}</span>}</span><CaretRightIcon size={16} weight="bold" aria-hidden />
    </a>)}</div>
  </div>;
}
