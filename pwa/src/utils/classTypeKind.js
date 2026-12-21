// 수업 유형 이름 판정 — Notion '수업 유형' 제목 문자열 매칭의 단일 출처.
// Notion에서 유형 이름이 바뀌면 여기 한 곳만 고친다 (이전엔 5개 파일에 같은 includes가 산재해
// 이름 변경 시 조용히 동시 파손되는 구조였음). title은 undefined/null 허용.

import { isOneDayClassName } from '../../../worker/lib/specialPaymentSchema.js';
export { isOneDayClassName, ONE_DAY_PAYMENT_GUIDE } from '../../../worker/lib/specialPaymentSchema.js';

export const isOnlineGroupTitle = (title) => !!title?.includes('온라인그룹수업');

export const isSpecialClassType = (classType) => classType?.classType === '특강';

/** 수업 시간 충전과 예약에 노출하지 않는 일회성 결제 항목 종류. */
export const ONE_OFF_CLASS_KINDS = ['특강', '교재·자료', '행사', '기타'];
export const isOneOffClassType = (classType) => ONE_OFF_CLASS_KINDS.includes(classType?.classType);

export const isFreeConsultTitle = (title) => !!title?.includes('무료상담');

// 원데이는 가격별로 별도 ID를 쓴다. 기존 제목과 영수증은 바꾸지 않고 선택지에서만 가격을 통일한다.
export function oneDayOptionLabel({ title, duration = 60, unitPrice }) {
  const name = title.replace(/\s*\(\d+만원\)$/, '');
  const price = Math.round(unitPrice * duration / 60);
  return `${name} · ${price.toLocaleString('ko-KR')}원 · ${duration}분`;
}

// 고정 가격 상품 — 시간당 단가와 수업 길이로 총액을 계산한다.
export const isFixedPriceTitle = (title) =>
  isOneDayClassName(title) || !!(title?.includes('원데이클래스') || title?.includes('체험수업'));
