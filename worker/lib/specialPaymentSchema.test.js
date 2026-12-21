import { describe, expect, it } from 'vitest';
import { buildSpecialClassSchemaPlan, buildSpecialPaymentSchemaPlan, checkSpecialClassSchema, checkSpecialPaymentSchema, isOneDayClassName } from './specialPaymentSchema.js';

describe('원데이클래스 상품명 판정', () => {
  it.each([
    '원데이', '🔥원데이클래스', '원 데이 클레스', '1:1 원데이', '원데이 수업',
    '원데이클래스 수강료', '원데이 수업료', '원데이클래스 결제', '원데이 클라스 수업비 5만 원',
    '2026.12.01 · 원데이클래스', '2026년 12월 1일 원데이 클래스 60분',
    '원데이클래스 5만/7만', '원데이클래스 7만원', '7만 원 원데이클래스',
    '원데이클래스 (₩50,000 · 1시간)', '７０，０００원 원데이클래스', '원\u200b데이클래스',
  ])('가격·날짜·표기 차이를 무시한다 (%s)', name => {
    expect(isOneDayClassName(name)).toBe(true);
  });
  it.each([undefined, '', '원데이클래스 교재', '중국어 원데이 특강', '2026.12.01 · 원데이 여행 회화', '원데이클래스 행사비', '체험수업'])(
    '별도의 상품은 유지한다 (%s)', name => {
      expect(isOneDayClassName(name)).toBe(false);
    });
});

// Synthetic snapshots model the schema before the special-payment fields were added.
const formula = expression => ({ type: 'formula', expression });
const paymentSnapshot = () => ({ properties: {
  타이틀: { type: 'title' },
  학생: { type: 'dual_property' },
  '수업 종류': { type: 'dual_property' },
  전화번호: { type: 'phone_number' },
  메모: { type: 'rich_text' },
  '시간 회차': { type: 'number' },
  '실제 결제 금액': { type: 'number', id: 'A%5C~%5D' },
  '환불 금액': { type: 'number' },
  결제일: { type: 'date' },
  '결제 금액': formula('prop("시간당 단가") * prop("시간 회차")'),
  미수금: formula('prop("결제 금액") - prop("실제 결제 금액")'),
  '유효 시간 회차': formula('if(prop("환불 금액") > 0,\n  0, prop("시간 회차"))'),
  '결제 상태': formula('if(prop("미수금") == 0, "완료", "미완료 (잔액 확인)")'),
  '미입력 항목': formula('if(empty(prop("학생")), "학생, ", "") + if(empty(prop("결제일")), "결제일", "")'),
  '1인 결제 금액': formula('prop("결제 금액")'),
  '시간 회차 금액': formula('prop("시간당 단가")'),
  '1인 미수금': formula('prop("1인 결제 금액") - prop("실제 결제 금액")'),
} });

function prepared(schema = paymentSnapshot()) {
  const plan = buildSpecialPaymentSchemaPlan(schema);
  for (const [name, value] of Object.entries(plan.patch.properties)) {
    const type = Object.keys(value)[0];
    schema.properties[name] = { ...schema.properties[name], type, ...value };
  }
  return schema;
}

describe('special payment schema contract', () => {
  it('plans four additive fields and preserves every legacy formula byte-for-byte in ELSE', () => {
    const schema = paymentSnapshot(), original = structuredClone(schema), plan = buildSpecialPaymentSchemaPlan(schema);
    expect(plan.ready).toBe(false); expect(plan.readyAfterApply).toBe(true); expect(plan.blockers).toEqual([]);
    expect(plan.propertyChanges).toHaveLength(4); expect(plan.formulaChanges).toHaveLength(8);
    for (const change of plan.formulaChanges) expect(change.after.endsWith(`, ${change.before})`)).toBe(true);
    expect(schema).toEqual(original);
    expect(plan.patch.properties['유효 시간 회차'].formula.expression).toMatch(/^if\(prop\("결제 구분"\) == "특강", 0, /);
  });
  it('accepts actual schemas, snapshots, and properties, and is idempotent', () => {
    const schema = prepared();
    expect(checkSpecialPaymentSchema(schema)).toEqual({ ok: true, errors: [] });
    expect(checkSpecialPaymentSchema(schema.properties).ok).toBe(true);
    const local = structuredClone(schema);
    for (const property of Object.values(local.properties)) if (property.formula) {
      property.expression = property.formula.expression; delete property.formula;
    }
    expect(checkSpecialPaymentSchema(local).ok).toBe(true);
    expect(buildSpecialPaymentSchemaPlan(schema).patch.properties).toEqual({});
  });
  it('preserves website snapshot references and existing select choices', () => {
    const schema = paymentSnapshot();
    schema.properties['결제 금액'].expression = 'if(empty(prop("결제 당시 단가")), prop("시간당 단가"), prop("결제 당시 단가")) * prop("시간 회차")';
    schema.properties['결제 구분'] = { type: 'select', select: { options: [{ id: 'old', name: '다른 기존 구분', color: 'blue' }] } };
    const plan = buildSpecialPaymentSchemaPlan(schema);
    expect(plan.formulaChanges.find(change => change.name === '결제 금액').after).toContain(schema.properties['결제 금액'].expression);
    expect(plan.patch.properties['결제 구분'].select.options[0]).toEqual({ id: 'old', name: '다른 기존 구분', color: 'blue' });
  });
  it('recognizes Notion internal property-ID references without rewriting legacy expressions', () => {
    const schema = prepared(); schema.properties['결제 구분'].id = 'kind%3Aid';
    for (const property of Object.values(schema.properties)) if (property.formula) {
      property.formula.expression = property.formula.expression.replaceAll('prop("결제 구분")', '{{notion:block_property:kind%3Aid:database:page}}');
    }
    expect(checkSpecialPaymentSchema(schema).ok).toBe(true);
    expect(buildSpecialPaymentSchemaPlan(schema).patch.properties).toEqual({});
    schema.properties['결제 구분'].select.options = null;
    expect(checkSpecialPaymentSchema(schema).ok).toBe(false);
  });
  it('accepts the actual Notion canonical grouping of the special overpayment status', () => {
    const schema = prepared();
    schema.properties['결제 구분'].id = 'L%3E%5Ce'; schema.properties['특강 금액'].id = 'kXQ%40';
    const reference = id => `{{notion:block_property:${id}:00000000-0000-0000-0000-000000000000:00000000-0000-4000-8000-000000000001}}`;
    const kind = reference('L%3E%5Ce'), actual = reference('A%5C~%5D'), flat = reference('kXQ%40');
    schema.properties['결제 상태'].formula.expression = `if(${kind} == "특강", if(${actual} > ${flat}, ("⚠️초과금 → " + format(${actual} - ${flat})) + "원", if(${actual} == ${flat}, "🟢완료", if(${actual} == 0, "🔴미결제", "🔴미완료"))), "기존 상태 수식 보존")`;
    expect(checkSpecialPaymentSchema(schema)).toEqual({ ok: true, errors: [] });
    expect(buildSpecialPaymentSchemaPlan(schema).patch.properties['결제 상태']).toBeUndefined();
  });
  it('fails closed for wrong types, absent core formulas, and unsafe existing special branches', () => {
    const schema = prepared();
    schema.properties['특강 금액'].type = 'rich_text';
    delete schema.properties['결제 상태'];
    schema.properties['유효 시간 회차'].formula.expression = 'if(prop("결제 구분") == "특강", -1, 3)';
    const result = checkSpecialPaymentSchema(schema), plan = buildSpecialPaymentSchemaPlan(schema);
    expect(result.ok).toBe(false);
    expect(result.errors).toContain('formula_branch:유효 시간 회차');
    expect(plan.readyAfterApply).toBe(false);
    expect(plan.blockers).toContain('special_formula_requires_review:유효 시간 회차');
    expect(plan.patch.properties['유효 시간 회차']).toBeUndefined();
  });
  it('does not mistake a string containing the condition or nested branch for the authority guard', () => {
    const schema = prepared();
    schema.properties['유효 시간 회차'].formula.expression = 'if(true, 0, if(prop("결제 구분") == "특강", 0, 1))';
    expect(checkSpecialPaymentSchema(schema).ok).toBe(false);
    schema.properties['유효 시간 회차'].formula.expression = 'if(prop("결제 구분") == "특강", 1 - 1, 3)';
    expect(checkSpecialPaymentSchema(schema).ok).toBe(false);
  });
});

describe('special class catalog schema contract', () => {
  const catalog = () => ({ properties: {
    타이틀: { type: 'title' },
    '1인 단가': { type: 'number' },
    '시간(분)': { type: 'number' },
    '수업 유형': { type: 'select', options: [
      { id: 'one-on-one', name: '1:1', color: 'blue' },
      { id: 'two-on-one', name: '2:1', color: 'green' },
      { id: 'group', name: '그룹', color: 'purple' },
    ] },
  } });
  it('adds a special option and date while preserving every existing option', () => {
    const schema = catalog(), original = structuredClone(schema), plan = buildSpecialClassSchemaPlan(schema);
    expect(plan.ready).toBe(false); expect(plan.readyAfterApply).toBe(true); expect(plan.blockers).toEqual([]);
    expect(plan.propertyChanges).toHaveLength(2); expect(plan.formulaChanges).toEqual([]);
    expect(plan.patch.properties['수업 유형'].select.options.slice(0, -4)).toEqual(schema.properties['수업 유형'].options);
    expect(plan.patch.properties['수업 유형'].select.options.slice(-4).map(option => option.name)).toEqual(['특강', '교재·자료', '행사', '기타']);
    expect(plan.patch.properties['특강일']).toEqual({ date: {} }); expect(schema).toEqual(original);
    for (const [name, value] of Object.entries(plan.patch.properties)) schema.properties[name] = {
      ...schema.properties[name], type: Object.keys(value)[0], ...value,
    };
    expect(checkSpecialClassSchema(schema)).toEqual({ ok: true, errors: [] });
    expect(checkSpecialClassSchema(schema.properties).ok).toBe(true);
    expect(buildSpecialClassSchemaPlan(schema).patch.properties).toEqual({});
  });
  it('accepts an actual select schema and keeps option IDs without duplicating special', () => {
    const schema = catalog();
    schema.properties['수업 유형'] = { type: 'select', select: { options: [{ id: 'ordinary', name: '1:1', color: 'blue' }, { id: 'special', name: '특강', color: 'default' }] } };
    const plan = buildSpecialClassSchemaPlan(schema);
    expect(plan.patch.properties['수업 유형'].select.options.slice(0, 2)).toEqual(schema.properties['수업 유형'].select.options);
    expect(plan.patch.properties['수업 유형'].select.options.slice(2).map(option => option.name)).toEqual(['교재·자료', '행사', '기타']);
    expect(plan.propertyChanges).toEqual([{ name: '수업 유형', action: 'add_options', options: ['교재·자료', '행사', '기타'] }, { name: '특강일', action: 'add', type: 'date' }]);
  });
  it('keeps the legacy special setup usable while flat-price setup requires all four kinds', () => {
    const schema = catalog();
    schema.properties['수업 유형'] = { type: 'select', select: { options: [{ name: '특강' }] } };
    schema.properties['특강일'] = { type: 'date' };
    expect(checkSpecialClassSchema(schema).ok).toBe(true);
    expect(checkSpecialClassSchema(schema, { includePaymentItems: true }).ok).toBe(false);
    const plan = buildSpecialClassSchemaPlan(schema);
    expect(plan.ready).toBe(false);
    expect(plan.patch.properties).not.toHaveProperty('특강일');
    expect(plan.formulaChanges).toEqual([]);
  });
  it('blocks wrong existing property types instead of converting them or creating a new database', () => {
    const schema = catalog(); schema.properties['1인 단가'].type = 'rich_text'; schema.properties['특강일'] = { type: 'number' };
    expect(checkSpecialClassSchema(schema).ok).toBe(false);
    const plan = buildSpecialClassSchemaPlan(schema);
    expect(plan.readyAfterApply).toBe(false);
    expect(plan.blockers).toContain('existing_property_type:1인 단가:number');
    expect(plan.blockers).toContain('existing_property_type:특강일:date');
    expect(plan.patch.properties['1인 단가']).toBeUndefined(); expect(plan.patch.properties['특강일']).toBeUndefined();
  });
});
