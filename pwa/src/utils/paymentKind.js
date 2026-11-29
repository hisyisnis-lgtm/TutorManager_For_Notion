export const isSpecialPayment = payment => payment?.paymentKind === 'special';
export const isTimePayment = payment => !isSpecialPayment(payment) && payment?.sessionCount > 0;
export const paymentDisplayAmount = payment => isSpecialPayment(payment)
  ? payment.flatAmount ?? 0 : isTimePayment(payment) ? payment.paymentAmount ?? 0 : payment?.actualAmount ?? 0;

const MONEY_LIMIT = 1_000_000_000;
export const isValidPaymentAmount = value => value !== '' && value !== null && value !== undefined
  && Number.isSafeInteger(Number(value)) && Number(value) >= 0 && Number(value) <= MONEY_LIMIT;
export const isValidSpecialPhone = value => typeof value === 'string'
  && /^\+?[\d\s()-]{7,30}$/.test(value.trim()) && /^\d{7,15}$/.test(value.replace(/\D/g, ''));
const decodedPropertyId = value => { try { return decodeURIComponent(value); } catch { return value; } };

// 공유 특강 API의 정적 안내만 결제 문맥에 맞춘다. 실제 항목 이름은 치환하지 않는다.
const PAYMENT_ITEM_ERRORS = new Map([
  ['특강 이름·날짜·금액을 확인해 주세요.', '결제 항목의 이름·일자·금액을 확인해 주세요.'],
  ['특강 목록의 연결 정보를 확인할 수 없어요. 다시 조회해 주세요.', '결제 항목의 연결 정보를 확인할 수 없어요. 다시 조회해 주세요.'],
  ['특강 목록 설정이 준비되지 않았어요. 수업 유형의 특강 선택값과 날짜 속성을 확인해 주세요.', '결제 항목 설정이 준비되지 않았어요. 설정을 확인해 주세요.'],
  ['같은 이름의 특강이 여러 개예요. 목록에서 직접 선택해 주세요.', '같은 이름의 결제 항목이 여러 개예요. 목록에서 직접 선택해 주세요.'],
  ['수정할 특강을 선택해 주세요.', '수정할 결제 항목을 선택해 주세요.'],
  ['수정할 수 있는 특강을 찾지 못했어요. 목록을 다시 확인해 주세요.', '수정할 수 있는 결제 항목을 찾지 못했어요. 목록을 다시 확인해 주세요.'],
  ['특강의 사용 상태는 이 화면에서 변경할 수 없어요.', '결제 항목의 사용 상태는 이 화면에서 변경할 수 없어요.'],
  ['특강은 일반 시간 충전 결제로 등록할 수 없습니다.', '결제 항목은 일반 시간 충전 결제로 등록할 수 없습니다.'],
  ['특강 정보를 확인한 뒤 다시 선택해주세요.', '결제 항목 정보를 확인한 뒤 다시 선택해 주세요.'],
  ['특강 정보가 변경되었어요. 특강을 다시 선택해주세요.', '결제 항목 정보가 변경되었어요. 결제 항목을 다시 선택해 주세요.'],
  ['특강 정보가 변경됐어요.', '결제 항목 정보가 변경됐어요.'],
  ['특강명·금액·일자를 확인해주세요.', '결제 항목명·금액·일자를 확인해 주세요.'],
  ['특강 목록 DB 설정이 준비되지 않았습니다.', '결제 항목 목록 설정이 준비되지 않았어요.'],
  ['특강 결제 DB 설정이 준비되지 않았습니다.', '일회성 결제 설정이 준비되지 않았어요.'],
  ['특강 결제 정보를 확인해주세요.', '일회성 결제 정보를 확인해 주세요.'],
  ['특강 결제는 수업 시간을 충전할 수 없습니다.', '일회성 결제는 수업 시간을 충전할 수 없습니다.'],
]);

export function paymentItemErrorMessage(message) {
  if (typeof message !== 'string') return message;
  const prefix = 'Notion API 오류: ';
  const source = message.startsWith(prefix) ? message.slice(prefix.length) : message;
  return PAYMENT_ITEM_ERRORS.get(source) ?? message;
}

export function validateSpecialPayment(form, { allowNewSpecial = false } = {}) {
  if ((!form.classTypeId && !allowNewSpecial) || !form.specialName?.trim()) return '결제 항목을 선택하거나 이름을 입력하세요.';
  if (!form.guestName?.trim()) return '참가자 이름을 입력하세요.';
  if (!form.studentId && !form.phone?.trim()) return '참가자 연락처를 입력하세요.';
  if (form.phone && !isValidSpecialPhone(form.phone)) return '연락처를 확인하세요.';
  if (!isValidPaymentAmount(form.flatAmount)) return '결제 항목 금액을 0 이상 1,000,000,000 이하의 정수로 입력하세요.';
  if (!isValidPaymentAmount(form.actualAmount)) return '실제 결제 금액을 0 이상 1,000,000,000 이하의 정수로 입력하세요.';
  if (form.specialName.trim().length > 200 || form.guestName.trim().length > 100) return '결제 항목명과 참가자 이름을 짧게 입력하세요.';
  if (form.specialDate && (!/^\d{4}-\d{2}-\d{2}$/.test(form.specialDate)
    || !Number.isFinite(Date.parse(form.specialDate)) || new Date(form.specialDate).toISOString().slice(0, 10) !== form.specialDate)) return '항목 일자를 확인하세요.';
  return null;
}

// The Worker performs the authoritative formula/alias checks again before writing.
export function specialPaymentSchemaReady(schema) {
  const p = schema?.properties;
  if (p?.['결제 구분']?.type !== 'select' || !p['결제 구분'].select?.options?.some(option => option.name === '특강')
    || p?.['특강명']?.type !== 'rich_text' || p?.['특강일']?.type !== 'date' || p?.['특강 금액']?.type !== 'number') return false;
  return ['결제 금액', '미수금', '유효 시간 회차', '결제 상태', '미입력 항목'].every(name => {
    const expression = p[name]?.formula?.expression;
    if (p[name]?.type !== 'formula' || typeof expression !== 'string' || !expression.includes('특강')) return false;
    // Notion can serialize the same formula using encoded property references.
    return expression.includes('결제 구분') || (typeof p['결제 구분'].id === 'string'
      && [...expression.matchAll(/\{\{notion:block_property:([^:}]+)(?::[^}]*)?\}\}/g)]
        .some(([, id]) => decodedPropertyId(id) === decodedPropertyId(p['결제 구분'].id)));
  });
}
