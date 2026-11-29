// 수업 유형 이름 판정 — 그룹결제·무료상담·고정가격 분기의 근거 predicate.
import { describe, it, expect } from 'vitest';
import { isOnlineGroupTitle, isFreeConsultTitle, isFixedPriceTitle, isSpecialClassType, isOneOffClassType, ONE_OFF_CLASS_KINDS } from './classTypeKind.js';

describe('classTypeKind predicates', () => {
  it('isOnlineGroupTitle', () => {
    expect(isOnlineGroupTitle('온라인그룹수업')).toBe(true);
    expect(isOnlineGroupTitle('온라인그룹수업 (수요반)')).toBe(true);
    expect(isOnlineGroupTitle('1:1 정규수업')).toBe(false);
  });
  it('isFreeConsultTitle', () => {
    expect(isFreeConsultTitle('무료상담')).toBe(true);
    expect(isFreeConsultTitle('정규수업')).toBe(false);
  });
  it('isFixedPriceTitle — 원데이클래스·체험수업', () => {
    expect(isFixedPriceTitle('원데이클래스')).toBe(true);
    expect(isFixedPriceTitle('체험수업')).toBe(true);
    expect(isFixedPriceTitle('온라인그룹수업')).toBe(false);
  });
  it('null/undefined 안전 (선택 전)', () => {
    expect(isOnlineGroupTitle(undefined)).toBe(false);
    expect(isFreeConsultTitle(null)).toBe(false);
    expect(isFixedPriceTitle(undefined)).toBe(false);
  });
  it('일회성 4종을 시간 충전·예약 종류에서 구분한다', () => {
    expect(ONE_OFF_CLASS_KINDS).toEqual(['특강', '교재·자료', '행사', '기타']);
    for (const classType of ONE_OFF_CLASS_KINDS) expect(isOneOffClassType({ classType })).toBe(true);
    for (const classType of ['1:1', '2:1', '그룹', '특강 수업', '교재', '']) expect(isOneOffClassType({ classType })).toBe(false);
  });
  it('실제 특강 일정 판정은 다른 일회성 3종으로 확장하지 않는다', () => {
    expect(isSpecialClassType({ classType: '특강' })).toBe(true);
    for (const classType of ['교재·자료', '행사', '기타', '1:1', '그룹']) expect(isSpecialClassType({ classType })).toBe(false);
  });
  it('제목으로 종류를 추정하거나 비어 있는 값을 일회성으로 취급하지 않는다', () => {
    for (const value of [undefined, null, {}, '특강', { title: '여행 특강', classType: '1:1' }]) {
      expect(isSpecialClassType(value)).toBe(false);
      expect(isOneOffClassType(value)).toBe(false);
    }
  });
});
