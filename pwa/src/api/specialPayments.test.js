import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPayment, updatePayment, parsePayment, remainingSessionsOf, isTimePayment, paymentDisplayAmount } from './payments.js';
import { getDatabase, createPage, updatePage } from './notionClient.js';
import { validateSpecialPayment, specialPaymentSchemaReady } from '../utils/paymentKind.js';
import { checkSpecialClassSetup } from './specialClasses.js';

vi.mock('./notionClient.js', () => ({ queryPage: vi.fn(), queryAll: vi.fn(), getDatabase: vi.fn(), createPage: vi.fn(), updatePage: vi.fn() }));
vi.mock('./specialClasses.js', () => ({ checkSpecialClassSetup: vi.fn(() => Promise.resolve(true)) }));
const schema = () => ({ properties: {
  '결제 구분': { type: 'select', select: { options: [{ name: '특강' }] } },
  특강명: { type: 'rich_text' }, 특강일: { type: 'date' }, '특강 금액': { type: 'number' },
  ...Object.fromEntries(['결제 금액', '미수금', '유효 시간 회차', '결제 상태', '미입력 항목'].map(name => [name, { type: 'formula', formula: { expression: 'if(prop("결제 구분") == "특강", 0, 1)' } }])),
} });
const input = () => ({ paymentKind: 'special', specialName: '발음 특강 3회차', specialDate: '2026-12-05',
  guestName: '참가자', phone: '010-1234-5678', flatAmount: 40000, actualAmount: 30000,
  sessionCount: 8, classTypeId: 'old-class', discountEventId: 'old-discount', paymentMethod: '카드', paymentDate: '2026-11-26', note: '확인 메모' });
beforeEach(() => { vi.clearAllMocks(); checkSpecialClassSetup.mockResolvedValue(true); getDatabase.mockResolvedValue(schema()); createPage.mockResolvedValue({ id: 'new' }); updatePage.mockResolvedValue({}); });

describe('특강 결제 저장과 시간 장부', () => {
  it('원데이의 신규 0시간 저장을 막고 기존 일회성 결제의 금액 편집은 허용한다', async () => {
    const old = { ...input(), specialName: '🔥원데이클래스 (7만원)', specialDate: '', actualAmount: 70000, flatAmount: 70000 };
    await expect(createPayment(old)).rejects.toThrow('수업료 결제');
    expect(createPage).not.toHaveBeenCalled();
    await updatePayment('old', old);
    expect(updatePage).toHaveBeenCalledWith('old', expect.objectContaining({ '시간 회차': { number: 0 }, '실제 결제 금액': { number: 70000 } }));
  });
  it('새 이름의 폼 사전검증은 허용해도 결제 API는 실제 카탈로그 ID를 요구한다', async () => {
    const draft = { ...input(), classTypeId: '' };
    expect(validateSpecialPayment(draft, { allowNewSpecial: true })).toBeNull();
    await expect(createPayment(draft)).rejects.toThrow('결제 항목을 선택');
    expect(createPage).not.toHaveBeenCalled();
  });
  it('Notion이 구분 속성을 ID로 직렬화한 수식도 준비 상태로 인식한다', () => {
    const current = schema();
    current.properties['결제 구분'].id = 'kind%3E';
    for (const property of Object.values(current.properties)) if (property.type === 'formula') {
      property.formula.expression = 'if({{notion:block_property:kind%3E:database:workspace}} == "특강", 0, 1)';
    }
    expect(specialPaymentSchemaReady(current)).toBe(true);
    current.properties['결제 구분'].id = 'different';
    expect(specialPaymentSchemaReady(current)).toBe(false);
  });
  it('신규 참가자를 학생 등록 없이 연락처·특강 정보·고정0시간으로 저장한다', async () => {
    await createPayment(input());
    expect(checkSpecialClassSetup).toHaveBeenCalledWith({ includePaymentItems: true });
    const properties = createPage.mock.calls[0][1];
    expect(properties).toMatchObject({ 학생: { relation: [] }, '수업 종류': { relation: [{ id: 'old-class' }] }, '할인 적용': { relation: [] },
      '결제 구분': { select: { name: '특강' } }, '특강 금액': { number: 40000 }, '시간 회차': { number: 0 },
      전화번호: { phone_number: '010-1234-5678' }, '실제 결제 금액': { number: 30000 } });
    expect(properties.타이틀.title[0].text.content).toBe('참가자');
    expect(properties.메모.rich_text[0].text.content).toBe('확인 메모');
  });
  it('기존 학생도 연결하고 참가자 스냅샷과 전화번호를 보존하며 편집에서 관계를 해제할 수 있다', async () => {
    await createPayment({ ...input(), studentId: 'student' });
    expect(createPage.mock.calls[0][1].학생.relation).toEqual([{ id: 'student' }]);
    await updatePayment('payment', { ...input(), studentId: null });
    expect(updatePage).toHaveBeenCalledWith('payment', expect.objectContaining({ 학생: { relation: [] }, '시간 회차': { number: 0 }, '수업 종류': { relation: [{ id: 'old-class' }] } }));
  });
  it('스키마나 수식이 준비되지 않았다면 생성·편집 쓰기를 보내지 않는다', async () => {
    getDatabase.mockResolvedValue({ properties: {} });
    await expect(createPayment(input())).rejects.toThrow('일회성 결제 설정');
    await expect(updatePayment('payment', input())).rejects.toThrow('일회성 결제 설정');
    expect(createPage).not.toHaveBeenCalled(); expect(updatePage).not.toHaveBeenCalled();
  });
  it('결제 장부가 준비돼도 특강 목록 설정이 없으면 저장하지 않는다', async () => {
    checkSpecialClassSetup.mockResolvedValue(false);
    await expect(createPayment(input())).rejects.toThrow('일회성 결제 설정');
    expect(createPage).not.toHaveBeenCalled();
  });
  it('환불로 raw 수식이 음수여도 특강은 미수금과 유효시간을 올바르게 분리한다', () => {
    const p = parsePayment({ id: 'special', properties: {
      '결제 구분': { select: { name: '특강' } }, 특강명: { rich_text: [{ plain_text: '발음 특강' }] },
      '특강 금액': { number: 40000 }, 학생: { relation: [{ id: 'student' }] },
      '시간 회차': { number: 0 }, '실제 결제 금액': { number: 30000 }, '환불 금액': { number: 10000 },
      '결제 금액': { formula: { number: 0 } }, '미수금': { formula: { number: -30000 } }, '유효 시간 회차': { formula: { number: -1 } },
    } });
    expect(p).toMatchObject({ paymentKind: 'special', paymentAmount: 40000, unpaid: 10000, effectiveSessions: 0, sessionCount: 0 });
    expect(isTimePayment(p)).toBe(false); expect(paymentDisplayAmount(p)).toBe(40000);
    expect(remainingSessionsOf({ usedSessions: 2 }, [p, { sessionCount: 8, effectiveSessions: 8 }])).toBe(6);
  });
  it.each([
    [{ classTypeId: '' }, '결제 항목을 선택'], [{ phone: '' }, '연락처'], [{ phone: '-------' }, '연락처'], [{ flatAmount: 0.5 }, '결제 항목 금액'],
    [{ actualAmount: Infinity }, '실제 결제 금액'], [{ specialDate: '2026-02-30' }, '항목 일자'],
  ])('잘못된 특강 입력을 차단한다: %j', (patch, error) => {
    expect(validateSpecialPayment({ ...input(), ...patch })).toContain(error);
  });
});
