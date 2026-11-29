import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildSpecialClassSchemaPlan, buildSpecialPaymentSchemaPlan, checkSpecialClassSchema, checkSpecialPaymentSchema } from './specialPaymentSchema.js';

const snapshot = () => JSON.parse(readFileSync(new URL('../../03_data/notion_schema/수강료_결제_내역.json', import.meta.url), 'utf8'));
function prepared(schema = snapshot()) {
  const plan = buildSpecialPaymentSchemaPlan(schema);
  for (const [name, value] of Object.entries(plan.patch.properties)) {
    const type = Object.keys(value)[0];
    schema.properties[name] = { ...schema.properties[name], type, ...value };
  }
  return schema;
}

describe('special payment schema contract', () => {
  it('plans four additive fields and preserves every legacy formula byte-for-byte in ELSE', () => {
    const schema = snapshot(), original = structuredClone(schema), plan = buildSpecialPaymentSchemaPlan(schema);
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
    const schema = snapshot();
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
    const reference = id => `{{notion:block_property:${id}:00000000-0000-0000-0000-000000000000:14eff8a8-21f5-4252-9b05-cf83dd5e2581}}`;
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
  const catalog = () => JSON.parse(readFileSync(new URL('../../03_data/notion_schema/수업_유형_설정.json', import.meta.url), 'utf8'));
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
