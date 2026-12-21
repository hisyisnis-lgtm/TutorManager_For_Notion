import { queryPage, queryAll, createPage, updatePage, getDatabase } from './notionClient.js';
import { isOneDayClassName, ONE_DAY_PAYMENT_GUIDE } from '../utils/classTypeKind.js';
import { validateSpecialPayment, specialPaymentSchemaReady } from '../utils/paymentKind.js';
import { checkSpecialClassSetup } from './specialClasses.js';
export { isSpecialPayment, isTimePayment, paymentDisplayAmount } from '../utils/paymentKind.js';
import {
  getTitle,
  getRichText,
  getSelect,
  getNumber,
  getDate,
  getRelationId,
  getRelationIds,
  getFormulaNumber,
  getFormulaString,
  getRollupNumber,
} from '../utils/notionProp.js';

export const PAYMENTS_DB = '314838fa-f2a6-8154-935b-edd3d2fbea83';

// 03_data/notion_schema/수강료_결제_내역.json의 안정적인 property ID.
// 잔여 시간 원장에만 적용하며 결제 화면의 전체 속성 조회는 유지한다.
const LEDGER_PROPERTIES = ['k%3EA%3E', '%7C~~v', 'CmmQ'];

export async function checkSpecialPaymentSetup() {
  const [schema, catalogReady] = await Promise.all([getDatabase(PAYMENTS_DB), checkSpecialClassSetup({ includePaymentItems: true })]);
  return catalogReady && specialPaymentSchemaReady(schema);
}

async function specialProperties(form) {
  const error = validateSpecialPayment(form);
  if (error) throw new Error(error);
  if (!await checkSpecialPaymentSetup()) throw new Error('일회성 결제 설정을 확인한 뒤 저장해 주세요.');
  return {
    타이틀: { title: [{ text: { content: form.guestName.trim() } }] },
    학생: { relation: form.studentId ? [{ id: form.studentId }] : [] },
    '수업 종류': { relation: [{ id: form.classTypeId }] }, '할인 적용': { relation: [] },
    '결제 구분': { select: { name: '특강' } },
    특강명: { rich_text: [{ text: { content: form.specialName.trim() } }] },
    특강일: { date: form.specialDate ? { start: form.specialDate } : null },
    '특강 금액': { number: Number(form.flatAmount) },
    '시간 회차': { number: 0 }, '실제 결제 금액': { number: Number(form.actualAmount) },
    전화번호: { phone_number: form.phone?.trim() || null },
    메모: { rich_text: form.note ? [{ text: { content: form.note } }] : [] },
  };
}

export const PAYMENT_METHODS = [
  '카드',
  '계좌이체(현영O)',
  '계좌이체(현영X)',
  '현금(현영O)',
  '현금(현영X)',
];

export async function fetchPaymentsPage(opts = {}) {
  const { studentId, classTypeId, cursor, search, matchingStudentIds = [] } = opts;
  const filters = [];
  if (studentId) filters.push({ property: '학생', relation: { contains: studentId } });
  if (classTypeId) filters.push({ property: '수업 종류', relation: { contains: classTypeId } });
  const term = typeof search === 'string' ? search.trim() : '';
  if (term) {
    const ids = [...new Set(matchingStudentIds)];
    const tooMany = () => new Error('같은 이름의 학생이 많아요. 이름을 더 구체적으로 입력해 주세요.');
    if (ids.length > 99) throw tooMany();
    const schema = await getDatabase(PAYMENTS_DB);
    const alternatives = [{ property: '타이틀', title: { contains: term } }];
    if (schema?.properties?.['특강명']?.type === 'rich_text') alternatives.push({ property: '특강명', rich_text: { contains: term } });
    alternatives.push(...ids.map(id => ({ property: '학생', relation: { contains: id } })));
    if (alternatives.length > 100) throw tooMany();
    filters.push({ or: alternatives });
  }
  const filter = filters.length > 1 ? { and: filters } : filters.length === 1 ? filters[0] : undefined;

  return queryPage(
    PAYMENTS_DB,
    filter,
    [{ property: '결제일', direction: 'descending' }],
    cursor
  );
}

export async function createPayment({
  note,
  guestName,   // 학생앱 미등록자(온라인그룹수업 등) 수강생 이름 → 타이틀
  phone,       // 학생 없는 결제의 연락처 (선택)
  studentId,
  classTypeId,
  discountEventId,
  sessionCount,
  actualAmount,
  paymentMethod,
  paymentDate,
  paymentKind,
  specialName,
  specialDate,
  flatAmount,
}) {
  if (paymentKind === 'special') {
    if (isOneDayClassName(specialName)) throw new Error(ONE_DAY_PAYMENT_GUIDE);
    const properties = await specialProperties({ studentId, classTypeId, guestName, phone, specialName, specialDate, flatAmount, actualAmount, note });
    if (paymentMethod) properties['결제수단'] = { select: { name: paymentMethod } };
    if (paymentDate) properties['결제일'] = { date: { start: paymentDate } };
    return createPage(PAYMENTS_DB, properties);
  }
  // 학생 연결 결제는 타이틀=비고(note), 학생 없는 결제는 타이틀=수강생 이름(guestName)
  const title = studentId ? (note || '') : (guestName || '');
  const properties = {
    타이틀: { title: [{ text: { content: title } }] },
    '수업 종류': { relation: [{ id: classTypeId }] },
    '시간 회차': { number: sessionCount },
    '실제 결제 금액': { number: actualAmount },
  };

  if (studentId) {
    properties['학생'] = { relation: [{ id: studentId }] };
  } else if (note) {
    // 학생 없는 결제: 비고는 메모 필드로 (타이틀은 이름이 차지)
    properties['메모'] = { rich_text: [{ text: { content: note } }] };
  }
  if (!studentId && phone?.trim()) {
    properties['전화번호'] = { phone_number: phone.trim() };
  }
  if (discountEventId) {
    properties['할인 적용'] = { relation: [{ id: discountEventId }] };
  }
  if (paymentMethod) {
    properties['결제수단'] = { select: { name: paymentMethod } };
  }
  if (paymentDate) {
    properties['결제일'] = { date: { start: paymentDate } };
  }

  return createPage(PAYMENTS_DB, properties);
}

export async function updatePayment(pageId, {
  studentId,
  classTypeId,
  discountEventId,
  sessionCount,
  actualAmount,
  paymentMethod,
  paymentDate,
  note,
  refundAmount,
  refundDate,
  refundReason,
  paymentKind,
  specialName,
  specialDate,
  flatAmount,
  guestName,
  phone,
}) {
  const properties = paymentKind === 'special'
    ? await specialProperties({ studentId, classTypeId, guestName, phone, specialName, specialDate, flatAmount, actualAmount, note }) : {};
  if (paymentKind !== 'special') {
  if (studentId) properties['학생'] = { relation: [{ id: studentId }] };
  if (classTypeId) properties['수업 종류'] = { relation: [{ id: classTypeId }] };
  if (discountEventId !== undefined) {
    properties['할인 적용'] = discountEventId ? { relation: [{ id: discountEventId }] } : { relation: [] };
  }
  if (sessionCount !== undefined) properties['시간 회차'] = { number: sessionCount };
  if (actualAmount !== undefined) properties['실제 결제 금액'] = { number: actualAmount };
  }
  if (paymentMethod !== undefined) {
    properties['결제수단'] = paymentMethod ? { select: { name: paymentMethod } } : { select: null };
  }
  if (paymentDate !== undefined) {
    properties['결제일'] = paymentDate ? { date: { start: paymentDate } } : { date: null };
  }
  if (note !== undefined && paymentKind !== 'special') properties['타이틀'] = { title: [{ text: { content: note } }] };
  if (refundAmount !== undefined) properties['환불 금액'] = { number: refundAmount };
  if (refundDate !== undefined) properties['환불일'] = refundDate ? { date: { start: refundDate } } : { date: null };
  if (refundReason !== undefined) {
    properties['환불 사유'] = refundReason ? { rich_text: [{ text: { content: refundReason } }] } : { rich_text: [] };
  }

  return updatePage(pageId, properties);
}

export function parsePayment(page) {
  const p = page.properties;
  const special = getSelect(p['결제 구분']) === '특강';
  const flatAmount = getNumber(p['특강 금액']);
  const actualAmount = getNumber(p['실제 결제 금액']);
  const sessionCount = getNumber(p['시간 회차']);
  const specialStatus = actualAmount > flatAmount ? '⚠️초과금' : actualAmount === flatAmount ? '🟢완료' : actualAmount === 0 ? '🔴미결제' : '🔴미완료';
  return {
    id: page.id,
    note: getTitle(p['타이틀']),
    paymentKind: special ? 'special' : 'regular',
    specialName: getRichText(p['특강명']),
    specialDate: getDate(p['특강일']),
    flatAmount,
    guestName: getTitle(p['타이틀']),
    studentIds: getRelationIds(p['학생']),
    classTypeId: getRelationId(p['수업 종류']),
    discountEventId: getRelationId(p['할인 적용']),
    unitPrice: typeof p['결제 당시 단가']?.number === 'number' ? p['결제 당시 단가'].number : getRollupNumber(p['시간당 단가']),
    discountRate: typeof p['결제 당시 할인율']?.number === 'number' ? p['결제 당시 할인율'].number : getRollupNumber(p['적용 할인율(%)']),
    websiteOrderItemId: getRichText(p['웹 주문 항목 ID']),
    paymentSource: getSelect(p['결제 출처']) || getRichText(p['결제 출처']),
    sessionCount: special ? 0 : sessionCount,
    actualAmount,
    paymentAmount: special ? flatAmount : getFormulaNumber(p['결제 금액']),
    unpaid: special ? flatAmount - actualAmount : getFormulaNumber(p['미수금']),
    paymentStatus: special ? specialStatus : getFormulaString(p['결제 상태']),
    paymentMethod: getSelect(p['결제수단']),
    paymentDate: getDate(p['결제일']),
    memo: getRichText(p['메모']),
    phone: p['전화번호']?.phone_number ?? '',
    // 환불분이 차감된 시간. 학생 DB의 '결제 시간 회차 합계' 롤업은 이 값을 합산하도록
    // 돼 있지만 환불 후에도 갱신되지 않아(아래 remainingSessionsOf 주석 참고) 앱이 직접 합산한다.
    effectiveSessions: special || sessionCount === 0 ? 0 : getFormulaNumber(p['유효 시간 회차']),
    refundAmount: getNumber(p['환불 금액']),
    refundDate: getDate(p['환불일']),
    refundReason: getRichText(p['환불 사유']),
  };
}

/** 전체 페이지를 읽는다. ledgerOnly는 master 잔여 시간 계산의 응답 속성만 줄인다. */
export async function fetchAllPayments(studentId, { ledgerOnly = false } = {}) {
  const pages = await queryAll(
    PAYMENTS_DB,
    studentId ? { property: '학생', relation: { contains: studentId } } : undefined,
    [{ property: '결제일', direction: 'descending' }],
    ledgerOnly ? { filterProperties: LEDGER_PROPERTIES } : undefined,
  );
  if (ledgerOnly) {
    for (const page of pages) {
      const studentRelation = page?.properties?.['학생']?.relation;
      const effective = page?.properties?.['유효 시간 회차']?.formula?.number;
      const hours = page?.properties?.['시간 회차']?.number;
      // 누락된 속성을 parsePayment의 fallback 0으로 확정하지 않는다.
      if (!Array.isArray(studentRelation) || studentRelation.some(student => typeof student?.id !== 'string' || !student.id)
        || typeof effective !== 'number' || !Number.isFinite(effective)
        || typeof hours !== 'number' || !Number.isFinite(hours) || hours < 0) {
        throw new Error('결제 유효 시간 원장을 확인하지 못했어요. 다시 조회해 주세요.');
      }
    }
  }
  return pages;
}

/**
 * 학생의 잔여 시간 회차 — Notion '잔여 시간 회차' formula를 쓰지 않고 앱에서 계산한다.
 *
 * Notion 학생 DB의 '결제 시간 회차 합계'는 결제.'유효 시간 회차'(환불 차감 포함)를 sum하는
 * rollup인데, **결제 행이 연결된 시점의 값에 고정되고 이후 환불을 반영하지 않는다**.
 * 2026-08-25 검증: 새 학생·새 결제(4회차)를 만들면 롤업 4 → 10만원(2회차) 환불 후에도 롤업 4.
 * 결제 페이지의 '유효 시간 회차'는 2로 정확히 계산되므로, 그 값을 직접 합산한다.
 * (Notion UI는 실시간 계산이라 0을 보여주지만 공개 API는 굳은 값을 반환 — 앱은 API를 쓴다.)
 * 롤업 재정의·수식 재저장·관계 재연결 모두 효과 없었고, formula에서 다른 formula를 참조할 수
 * 없어 Notion 안에서는 우회로가 없다.
 */
export function remainingSessionsOf(student, payments) {
  const paid = payments.reduce((sum, p) => sum + (p.paymentKind === 'special' || p.sessionCount === 0 ? 0 : p.effectiveSessions ?? 0), 0);
  return paid - (student?.usedSessions ?? 0);
}

export function paymentStatusColor(status) {
  if (!status) return { bg: 'bg-gray-100', text: 'text-gray-500' };
  if (status.includes('🟢')) return { bg: 'bg-green-100', text: 'text-green-700' };
  if (status.includes('🔴')) return { bg: 'bg-red-100', text: 'text-red-600' };
  if (status.includes('⬛')) return { bg: 'bg-gray-100', text: 'text-gray-600' };
  if (status.includes('⚠️')) return { bg: 'bg-amber-100', text: 'text-amber-700' };
  return { bg: 'bg-gray-100', text: 'text-gray-500' };
}

/** 결제 예정 금액 클라이언트 계산 (실시간 미리보기용) */
export function calcPaymentAmount(sessionCount, unitPrice, discountRate) {
  return Math.round(sessionCount * unitPrice * (1 - (discountRate || 0) / 100));
}

/**
 * 결제 폼 제출 검증 — 통과 시 null, 실패 시 에러 문구 반환.
 * 온라인그룹수업은 결제 시간 개념이 없어(0으로 저장) 시간 검증을 건너뛴다.
 * (이전 버그: 그룹수업 편집 시 시간 검증에 걸려 저장 자체가 불가능했음)
 * @param {{ classTypeId, sessionCount, actualAmount, studentId }} form
 * @param {{ isOnlineGroup:boolean, isEdit:boolean }} ctx
 */
export function validatePaymentForm(form, { isOnlineGroup, isEdit, allowNewSpecial = false }) {
  if (form.paymentKind === 'special') return validateSpecialPayment(form, { allowNewSpecial });
  if (!form.classTypeId) return '수업 종류를 선택하세요.';
  if (!isOnlineGroup) {
    if (!form.sessionCount || isNaN(parseFloat(form.sessionCount))) return '결제 시간을 입력하세요.';
    if (parseFloat(form.sessionCount) <= 0) return '결제 시간은 0보다 커야 합니다.';
  }
  if (form.actualAmount === '' || isNaN(parseFloat(form.actualAmount))) return '실제 결제 금액을 입력하세요.';
  if (parseFloat(form.actualAmount) < 0) return '결제 금액은 0 이상이어야 합니다.';
  if (!isEdit && !form.studentId) return '학생을 선택하세요.';
  return null;
}

/**
 * 환불 후 이 결제에 남는 유효 시간 — Notion '유효 시간 회차' formula와 같은 식(표시용).
 *
 * 환불 정책(동의서 §3): 진행한 수업은 **정가(시간당 단가)** 로 계산해 빼고 나머지를 돌려준다.
 * 그래서 "받은 돈 − 돌려준 돈 = 진행한 시간 × 정가" → 유효 시간 = (실제 결제 금액 − 환불 금액) ÷ 시간당 단가.
 * ⚠️ 이전 식(환불 금액 ÷ 할인 단가)은 할인 결제에서 소수 시간이 예약 가능으로 남는 오류가 있었다(2026-09-04 교체).
 *    예) 10% 할인 10h 45만원, 4h 진행 → 환불 25만원 → 옛 식 5.56h 차감(0.44h 잔존) / 새 식 유효 4h(정확).
 * 가드: 단가 0(학생 없는 결제)·환불 없음 → 시간 회차 그대로. 초과 결제는 시간 회차를 넘지 않게 cap, 음수는 0.
 */
export function effectiveSessionsAfterRefund({ sessionCount, actualAmount, refundAmount, unitPrice } = {}) {
  const total = sessionCount || 0;
  if (!unitPrice || !refundAmount) return total;
  return Math.max(0, Math.min(total, ((actualAmount || 0) - refundAmount) / unitPrice));
}

/** 환불로 줄어드는 시간 = 시간 회차 − 환불 후 유효 시간. 표시용(카드·상세·미리보기). */
export function refundSessions(p = {}) {
  const total = p.sessionCount || 0;
  return Math.max(0, total - effectiveSessionsAfterRefund(p));
}

/** 시간 표시용 숫자 포맷 — 정수면 정수, 소수면 소수점 2자리까지(불필요한 0 제거). 단위(시간)는 호출부가 붙인다 */
export function formatSessions(n) {
  const r = Math.round((n || 0) * 100) / 100;
  return Number.isInteger(r) ? String(r) : String(parseFloat(r.toFixed(2)));
}

/** 환산 시간이 정수로 딱 떨어지는지 (소수면 false → 경고 표시용) */
export function isWholeSession(n) {
  return Math.abs((n || 0) - Math.round(n || 0)) < 1e-9;
}
