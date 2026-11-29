import { CaretRightIcon } from '@phosphor-icons/react';
import SectionHeading from '../../components/ui/SectionHeading.jsx';

// ===== 하늘하늘 탭 =====
// 브랜드 링크 허브 — 지금은 SNS 채널, 나중에 교재·단어장 구매 링크나 게임 링크가 들어올 자리.
// 새 링크는 SECTIONS에 항목만 추가하면 된다 (섹션 단위로도 확장 가능).

const SECTIONS = [
  {
    heading: '하늘하늘 소식',
    links: [
      {
        label: '블로그',
        desc: '수업 이야기와 학습 팁',
        href: 'https://blog.naver.com/tiantian_chinese/224100509217',
      },
      {
        label: '인스타그램',
        desc: '@tiantian_laoshi',
        href: 'https://www.instagram.com/tiantian_laoshi?utm_source=ig_web_button_share_sheet&igsh=ZDNlZDc0MzIxNw==',
      },
      {
        label: '유튜브',
        desc: '@tiantian_chinese',
        href: 'https://www.youtube.com/@tiantian_chinese',
      },
    ],
  },
  // 예: { heading: '학습 자료', links: [{ label: '교재 구매', ... }] }
];

export default function HanulTab() {
  return <div className="px-5 pt-5">{SECTIONS.map(({ heading, links }) => <section key={heading} className="mb-6"><SectionHeading>{heading}</SectionHeading>
    <div className="student-help-list">{links.map(({ label, desc, href }) => <a key={label} href={href} target="_blank" rel="noopener noreferrer" className="student-help-list__item !min-h-[60px] !py-2"><span><strong>{label}</strong><span>{desc} · 외부 링크</span></span><CaretRightIcon size={16} weight="bold" aria-hidden /></a>)}</div>
  </section>)}</div>;
}
