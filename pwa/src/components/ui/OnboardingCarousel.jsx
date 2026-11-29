import { useCallback, useEffect, useRef, useState } from 'react';
import { CaretLeftIcon } from '@phosphor-icons/react';
import { Button } from '../shadcn/button.jsx';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../shadcn/dialog.jsx';
import { ONBOARDING_KEY } from '../../constants/studentOnboarding.js';
import { BG_CARD, BG_SECTION_ALT, BORDER_DEFAULT, PRIMARY, TEXT_PRIMARY, TEXT_SECONDARY } from '../../constants/theme.js';

export { ONBOARDING_KEY } from '../../constants/studentOnboarding.js';

const asset = name => `${import.meta.env.BASE_URL}icons/onboarding/${name}`;
const SLIDES = [
  { id: 'welcome', tag: '하늘하늘중국어', title: '수업과 숙제를\n한곳에서 확인해요', desc: '다음 수업부터 제출할 숙제까지,\n학생앱에서 바로 확인할 수 있어요.' },
  { id: 'classes', tag: '수업 일정', title: '다음 수업을\n미리 확인해요', desc: '수업 시간과 장소를 확인하고,\n지난 수업과 남은 시간도 살펴봐요.' },
  { id: 'homework', tag: '숙제', title: '숙제를 제출하고\n피드백을 받아요', desc: '홈에서 숙제 내용을 확인하고 파일을 올려요.\n선생님의 피드백도 여기서 볼 수 있어요.' },
  { id: 'panda', tag: '랴오랴오 키우기', title: '랴오랴오를\n알부터 키워요', desc: '수업, 숙제 제출, 피드백 확인으로\n먹이를 모아 랴오랴오에게 줄 수 있어요.' },
];

function PreviewIcon({ name, size = 24 }) {
  return <img src={asset(name + '.svg')} width={size} height={size} alt="" aria-hidden="true" className="shrink-0" />;
}

function PreviewRow({ icon, label, title, meta }) {
  return <div className="flex min-h-[88px] items-center gap-3 rounded-xl px-4 py-2.5" style={{ background: BG_CARD }}>
    <PreviewIcon name={icon} />
    <div className="min-w-0">
      <p className="text-[13px] font-semibold leading-5" style={{ color: TEXT_SECONDARY }}>{label}</p>
      <p className="text-[17px] font-semibold leading-[26px]" style={{ color: TEXT_PRIMARY }}>{title}</p>
      <p className="text-[13px] leading-5" style={{ color: TEXT_SECONDARY }}>{meta}</p>
    </div>
  </div>;
}

function PandaPreview() {
  const eggLayers = [
    ['02', '18.88% 7.33% 5.28% 7.6%'], ['04', '18.88% 20.77% 7.62% 7.6%'],
    ['06', '32.4% 61.48% 51.58% 18%'], ['08', '63.17% 25.95% 24.81% 58.74%'],
    ['010', '56.76% 56.8% 13.71% 7.75%'],
  ];
  return <div className="relative h-[280px] overflow-hidden rounded-2xl">
    <img src={asset('forest.png')} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full object-cover" />
    <span className="absolute left-3.5 top-3.5 rounded-lg px-3 py-1 text-[13px] font-semibold leading-5" style={{ background: BG_CARD }}>알 단계</span>
    <div className="absolute left-1/2 top-[70px] h-[156px] w-[114.495px] -translate-x-1/2" aria-hidden="true">
      {eggLayers.map(([name, inset]) => <img key={name} src={asset(`egg-${name}.svg`)} alt="" className="absolute" style={{ inset, width: `calc(100% - ${inset.split(' ')[1]} - ${inset.split(' ')[3]})`, height: `calc(100% - ${inset.split(' ')[0]} - ${inset.split(' ')[2]})` }} />)}
    </div>
  </div>;
}

function SlidePreview({ id, showHomework }) {
  if (id === 'panda') return <PandaPreview />;
  return <div className="min-h-[280px] rounded-[14px] p-4" style={{ background: BG_SECTION_ALT }}>
    <div className="mb-4 flex h-9 items-center gap-3">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center"><PreviewIcon name={id === 'welcome' ? 'brand' : id === 'classes' ? 'calendar' : 'assignment'} size={id === 'welcome' ? 21.818 : 24} /></span>
      <p className="text-base font-semibold leading-[26px]" style={{ color: TEXT_PRIMARY }}>{id === 'welcome' ? '학생앱 미리보기' : id === 'classes' ? '2026년 11월' : '숙제 상세'}</p>
    </div>
    {id === 'welcome' && <div className="grid gap-2">
      <PreviewRow icon="calendar" label="다음 수업" title="오늘 19:00–20:00" meta="Zoom · 1시간" />
      {showHomework && <PreviewRow icon="assignment" label="숙제" title="3성 성조 변화" meta="미제출" />}
    </div>}
    {id === 'classes' && <>
      <div className="mb-1 grid grid-cols-7 text-center text-xs leading-5" style={{ color: TEXT_SECONDARY }}>{['일', '월', '화', '수', '목', '금', '토'].map(day => <span key={day}>{day}</span>)}</div>
      <div className="mb-7 grid grid-cols-7 text-center text-sm font-semibold leading-8">{[1, 2, 3, 4, 5, 6, 7].map(day => <span key={day} className="relative mx-auto h-8 w-8 rounded-lg" style={{ background: day === 3 ? PRIMARY : 'transparent', color: day === 3 ? BG_CARD : TEXT_PRIMARY }}>{day}{day === 5 && <span className="absolute -bottom-2 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full" style={{ background: TEXT_SECONDARY }} />}</span>)}</div>
      <div className="rounded-xl px-4 py-3" style={{ background: BG_CARD }}>
        <p className="text-[13px] font-semibold leading-5" style={{ color: TEXT_SECONDARY }}>예정된 수업</p>
        <p className="mt-1 text-[17px] font-semibold leading-[26px]">11.03 화 · 19:00–20:00</p>
        <p className="mt-1 text-[13px] leading-5" style={{ color: TEXT_SECONDARY }}>Zoom · 1시간</p>
      </div>
    </>}
    {id === 'homework' && <div className="rounded-xl p-4" style={{ background: BG_CARD }}>
      <span className="inline-flex rounded-md px-2 py-1 text-xs font-semibold" style={{ background: BG_SECTION_ALT, color: PRIMARY }}>미제출</span>
      <p className="mt-2 text-[17px] font-semibold leading-[26px]">3성 성조 변화</p>
      <p className="mt-1 text-[13px] leading-5" style={{ color: TEXT_SECONDARY }}>인사 문장을 두 번 읽어 주세요.</p>
      <div className="mt-4 flex items-center gap-3 border-t pt-4" style={{ borderColor: BORDER_DEFAULT }}>
        <PreviewIcon name="audio" /><div><p className="text-sm font-semibold leading-[22px]">인사 연습.m4a</p><p className="text-xs leading-[18px]" style={{ color: TEXT_SECONDARY }}>제출할 파일</p></div>
      </div>
    </div>}
  </div>;
}

export default function OnboardingCarousel({ onDone, showHomework = true }) {
  const [slides] = useState(() => showHomework ? SLIDES : SLIDES.filter(slide => slide.id !== 'homework').map(slide => slide.id === 'welcome'
    ? { ...slide, title: '수업 일정을\n한곳에서 확인해요', desc: '다음 수업과 남은 시간을\n학생앱에서 바로 확인할 수 있어요.' }
    : slide.id === 'panda' ? { ...slide, desc: '수업으로 모은 먹이를 주며\n작은 알부터 함께 키워요.' } : slide));
  const [current, setCurrent] = useState(0);
  const touchStartX = useRef(null);
  const slide = slides[current];
  const last = current === slides.length - 1;
  const finish = useCallback(() => {
    try { localStorage.setItem(ONBOARDING_KEY, '1'); } catch { /* The guide must remain dismissible when storage is blocked. */ }
    onDone();
  }, [onDone]);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, []);

  return <Dialog open onOpenChange={open => { if (!open) finish(); }}>
    <DialogContent showClose={false} className="left-1/2 top-0 z-[1000] flex h-[100dvh] w-full max-w-[480px] -translate-x-1/2 translate-y-0 flex-col gap-0 overflow-hidden rounded-none bg-card p-0 shadow-none"
      style={{ paddingTop: 'env(safe-area-inset-top)' }}
      onPointerDownOutside={event => event.preventDefault()}
      onTouchStart={event => { touchStartX.current = event.touches[0].clientX; }}
      onTouchEnd={event => { if (touchStartX.current == null) return; const distance = touchStartX.current - event.changedTouches[0].clientX; if (distance > 60 && !last) setCurrent(current + 1); else if (distance < -60 && current > 0) setCurrent(current - 1); touchStartX.current = null; }}>
      <div className="grid h-14 shrink-0 grid-cols-[1fr_auto_1fr] items-center px-3">
        <div>{current > 0 && <Button variant="ghost" size="icon" aria-label="이전 안내" onClick={() => setCurrent(current - 1)}><CaretLeftIcon size={20} weight="bold" /></Button>}</div>
        <DialogTitle className="text-[15px] font-semibold leading-6">처음 이용 안내</DialogTitle>
        <div className="flex justify-end">{!last && <Button variant="ghost" onClick={finish} style={{ color: TEXT_SECONDARY }}>건너뛰기</Button>}</div>
      </div>
      <DialogDescription className="sr-only">학생앱의 처음 이용 안내를 확인해 보세요.</DialogDescription>
      <div className="flex h-11 shrink-0 items-center gap-6 px-6">
        <div className="grid flex-1 gap-2" style={{ gridTemplateColumns: `repeat(${slides.length}, minmax(0, 1fr))` }}>
          {slides.map((item, index) => <button key={item.id} type="button" className="flex h-11 items-center" aria-label={`${index + 1}번째 슬라이드`} aria-pressed={index === current} onClick={() => setCurrent(index)}>
            <span className="h-1 w-full rounded-sm" style={{ background: index === current ? PRIMARY : BORDER_DEFAULT }} />
          </button>)}
        </div>
        <p className="shrink-0 text-[13px] font-semibold leading-[22px]" style={{ color: TEXT_SECONDARY }}><span style={{ color: PRIMARY }}>{current + 1}</span> / {slides.length}</p>
      </div>
      <div key={slide.id} className="min-h-0 flex-1 overflow-y-auto px-6 pb-6 pt-4">
        <p className="text-sm font-semibold leading-[22px]" style={{ color: TEXT_SECONDARY }}>{slide.tag}</p>
        <h2 className="mb-2 mt-2 whitespace-pre-line text-[32px] font-semibold leading-[44px] tracking-[-0.6px]" style={{ color: TEXT_PRIMARY }}>{slide.title}</h2>
        <p className="mb-6 whitespace-pre-line text-base leading-[26px]" style={{ color: TEXT_PRIMARY }}>{slide.desc}</p>
        <SlidePreview id={slide.id} showHomework={showHomework} />
      </div>
      <div className="shrink-0 px-6 pt-[22px]" style={{ paddingBottom: 'calc(22px + env(safe-area-inset-bottom))' }}>
        <Button block size="lg" className="text-base" onClick={() => last ? finish() : setCurrent(current + 1)}>{last ? '시작하기' : '다음'}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
