import { useEffect, useState } from 'react';
import { useStudentAppContext } from '../context/StudentAppContext.jsx';
import { fetchConsentTerms } from '../api/consent.js';
import { KAKAO_CHANNEL_CHAT_URL } from '../constants.js';
import PageHeader from '../components/layout/PageHeader.jsx';
import LoadingSpinner from '../components/ui/LoadingSpinner.jsx';
import { Button } from '../components/shadcn/button';
import { BG_APP, BG_CARD, TEXT_PRIMARY, TEXT_SECONDARY } from '../constants/theme.js';

function Section({ title, children }) {
  return <section className="space-y-1.5"><h2 className="text-base font-semibold leading-[26px]">{title}</h2>{children}</section>;
}
function Paragraphs({ items }) {
  return <div className="text-base leading-[26px]">{items.map((item, index) => <p key={index} className="break-words">{item}</p>)}</div>;
}

export function AuthenticatedConsentPage() {
  const studentToken = useStudentAppContext()?.scope;
  const [terms, setTerms] = useState(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    setTerms(null); setError(false);
    fetchConsentTerms(studentToken, request.signal).then(data => {
      if (!request.signal.aborted) setTerms(data);
    }).catch(() => { if (!request.signal.aborted) setError(true); });
    return () => request.abort();
  }, [studentToken, attempt]);

  return <div className="mx-auto min-h-[100dvh] max-w-lg" style={{ background: BG_APP, color: TEXT_PRIMARY }}>
    <PageHeader title="수업 동의서" back />
    {!terms ? <main className="px-5 py-5">
      {error ? <div role="alert" className="space-y-4">
        <h2 className="text-xl font-semibold">동의서를 불러오지 못했어요</h2>
        <p className="text-base leading-[26px]" style={{ color: TEXT_SECONDARY }}>연결 상태를 확인하고 다시 시도해 주세요. 계속 열리지 않으면 선생님께 문의해 주세요.</p>
        <Button onClick={() => setAttempt(n => n + 1)}>다시 시도</Button>
        <Button asChild variant="outline"><a href={KAKAO_CHANNEL_CHAT_URL} target="_blank" rel="noopener noreferrer">선생님께 문의</a></Button>
      </div> : <LoadingSpinner />}
    </main> : <>
      <main className="space-y-6 px-5 pb-8 pt-5">
        <div className="space-y-1 rounded-xl px-4 py-3.5" style={{ background: BG_CARD }}>
          <p className="text-sm leading-[22px]" style={{ color: TEXT_SECONDARY }}>하늘하늘 중국어 · 수강 전 필수 확인 사항</p>
          <h2 className="text-2xl font-semibold leading-9">수업 동의서</h2>
          <p className="text-base leading-[26px]" style={{ color: TEXT_SECONDARY }}>본 동의서는 「하늘하늘 중국어」와 수강생 간의 원활한 수업 진행 및 분쟁 예방을 위해 작성되었습니다. 아래 내용을 충분히 확인하신 후, 하단 버튼을 통해 동의 확인을 완료해 주세요.</p>
        </div>
        <Section title="1. 수업 형태 및 운영 방식">
          <Paragraphs items={[
            '성인 대상 중국어 회화·발음 교정 중심 수업입니다.',
            '1:1 또는 2:1 소규모 수업으로 진행됩니다. 3인 이상 그룹 수업은 별도 상담 후 진행합니다.',
            '수업 장소는 서울 서초구 서초4동 사평대로56길 4, 유빌딩 3층 302호이며, 대면 수업이 어려운 경우 Zoom 비대면 수업도 동일한 조건으로 진행 가능합니다.',
          ]} />
          <p className="pt-4 text-base leading-[26px]">[하늘하늘중국어]의 모든 수업은 수강생 개개인에게 최적화된 1:1 맞춤 커리큘럼으로 진행됩니다. 단기간에 목표하신 실력 향상을 이루기 위해서는 안정적인 수업 진행 외에도 안내해 드리는 가이드와 녹음 과제, 피드백 적용이 반드시 동반되어야 합니다. 잦은 수업 시간 변경/취소 및 가이드 이행이 원활하지 않을 경우 기대하시는 성과 도달이 지연될 수 있음을 안내해 드립니다.</p>
        </Section>
        <Section title="2. 수업 예약 및 취소">
          <Paragraphs items={[
            '수업은 사전 예약제로 운영됩니다.',
            '일정 변경 및 취소는 수업 시작 24시간 전까지 가능합니다.',
            '수업 시작 24시간 이내 취소 또는 무단 결석 시, 해당 수업은 수업 완료(소진) 처리됩니다.',
            '지각으로 인해 늦게 시작하더라도, 수업은 예정된 정규 시간에 종료되며 보강이나 시간 연장은 불가합니다. (15분 이상 지각 시 당일 취소로 간주되어 1회 차감됩니다.)',
            '수강 기간 홀딩(일시 정지): 질병, 장기 출장 등 유사시, 전체 수강 기간 중 단 1회에 한하여 최대 14일간 수강 기간을 홀딩할 수 있습니다.',
            terms.teacherCancellation,
          ]} />
        </Section>
        <Section title="3. 환불 규정">
          <div className="space-y-4 text-base leading-[26px]">
            <div><h3 className="font-semibold">수업 시작 전</h3><p>{terms.refundBefore}</p></div>
            <div><h3 className="font-semibold">수업 시작 후</h3><Paragraphs items={terms.refundAfter} /></div>
            <Paragraphs items={terms.refundNotes} />
          </div>
        </Section>
        <Section title="4. 수업 자료 및 유의사항">
          <Paragraphs items={[
            '수업 중 녹음·녹화는 사전 동의 없이 불가합니다.',
            '수업 자료 및 피드백 자료는 개인 학습 목적으로만 활용 가능하며, 무단 배포 또는 상업적 사용을 금합니다.',
            '개인 사정으로 인한 학습 효과 미달성은 환불 사유가 되지 않습니다.',
          ]} />
        </Section>
        <section className="space-y-4">
          <div className="space-y-1.5"><h2 className="text-base font-semibold leading-[26px]">위 내용을 모두 확인하셨나요?</h2><p className="text-base leading-[26px]">아래 버튼을 눌러 동의 확인을 완료해 주세요.</p></div>
          <Button asChild block size="lg" className="text-base"><a href={terms.confirmationUrl} target="_blank" rel="noopener noreferrer">동의 확인 완료하기</a></Button>
          <p className="text-base leading-[26px]">문의 사항이 있으시면 채널톡으로 편하게 연락주세요.</p>
          <Button asChild block variant="ghost" size="lg"><a href={KAKAO_CHANNEL_CHAT_URL} target="_blank" rel="noopener noreferrer">채널톡 문의</a></Button>
        </section>
        <footer className="space-y-2 pt-2 text-sm leading-[22px]" style={{ color: TEXT_SECONDARY }}>
          <h2 className="text-base font-semibold leading-[26px]" style={{ color: TEXT_PRIMARY }}>하늘하늘중국어</h2>
          <p>대표 : 최하늘<br />사업자등록번호 : 747-15-01965<br />이메일 : tiantianchinese_@naver.com</p>
          <p>Copyright © 2025 하늘하늘중국어. All rights reserved.</p>
        </footer>
      </main>
    </>}
  </div>;
}

export default function ConsentPage() {
  const officialUrl = 'https://tiantianchinese.com/consent/';
  useEffect(() => { location.replace(officialUrl); }, []);
  return <main className="mx-auto max-w-lg space-y-6 px-5 py-12">
    <img src="/logo/logo-red.png" alt="하늘하늘 중국어" className="h-6 w-auto" />
    <h1 className="text-xl font-semibold">수업 동의서로 이동합니다</h1>
    <Button asChild block><a href={officialUrl}>수업 동의서 열기</a></Button>
  </main>;
}
