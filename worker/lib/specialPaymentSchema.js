// Pure schema inspection shared by the Worker authority guard and the preparation CLI.
// Blank/일반 kinds retain their complete existing formula, including website snapshots.
export const SPECIAL_PAYMENT_FIELDS = Object.freeze({
  kind: '결제 구분', name: '특강명', date: '특강일', amount: '특강 금액',
});
// These catalog kinds use the existing flat-price payment ledger. Only 특강
// represents a lesson; the other kinds must never enter a schedule or hours plan.
export const ONE_OFF_CATALOG_KINDS = Object.freeze(['특강', '교재·자료', '행사', '기타']);
export const isOneOffCatalogKind = value => ONE_OFF_CATALOG_KINDS.includes(value);

// Match the product itself, not separately sold items like "원데이클래스 교재".
// Strip 1:1, dates and prices without consuming the 원 in "1:1 원데이".
export function isOneDayClassName(value) {
  const name = String(value ?? '').normalize('NFKC')
    .replace(/[\s\p{P}\p{S}\p{Cf}\uFE0F]/gu, '')
    .replace(/\d+(?:만원?|원(?!데이)|시간|분|회차?|년|월|일)?/g, '');
  return /^원데이(?:클[래레라]스)?(?:수업료?|수강료|수업비|수강비)?(?:결제)?$/.test(name);
}
export const ONE_DAY_PAYMENT_GUIDE = '원데이클래스는 수업료 결제에서 등록해 주세요. 결제하면 수업 1시간이 충전돼요.';

const BASE_TYPES = Object.freeze({
  타이틀: 'title', 학생: 'relation', '수업 종류': 'relation', 전화번호: 'phone_number',
  메모: 'rich_text', '시간 회차': 'number', '실제 결제 금액': 'number',
  '환불 금액': 'number', 결제일: 'date',
});
const NEW_TYPES = Object.freeze({ '결제 구분': 'select', 특강명: 'rich_text', 특강일: 'date', '특강 금액': 'number' });
const CLASS_TYPES = Object.freeze({ 타이틀: 'title', '수업 유형': 'select', '1인 단가': 'number', '시간(분)': 'number' });
const CONDITION = 'prop("결제 구분") == "특강"';
const FLAT_AMOUNT = 'prop("특강 금액")';
const UNPAID = 'prop("특강 금액") - prop("실제 결제 금액")';
const STATUS = 'if(prop("실제 결제 금액") > prop("특강 금액"), ("⚠️초과금 → " + format(prop("실제 결제 금액") - prop("특강 금액"))) + "원", if(prop("실제 결제 금액") == prop("특강 금액"), "🟢완료", if(prop("실제 결제 금액") == 0, "🔴미결제", "🔴미완료")))';
// Notion empty(number) also considers 0 empty. Required numeric presence is checked
// by the write guard so a legitimately free special payment is not marked missing.
const MISSING = 'if(empty(prop("특강명")), "🔴특강명 ", "") + if(empty(prop("타이틀")), "🔴참가자명 ", "") + if(empty(prop("결제일")), "🔴결제일 ", "")';
const FORMULAS = Object.freeze({
  '결제 금액': FLAT_AMOUNT, 미수금: UNPAID, '유효 시간 회차': '0',
  '결제 상태': STATUS, '미입력 항목': MISSING,
});
const OPTIONAL_FORMULAS = Object.freeze({ '1인 결제 금액': FLAT_AMOUNT, '시간 회차 금액': FLAT_AMOUNT, '1인 미수금': UNPAID });
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const propertiesOf = schema => record(schema?.properties) ? schema.properties : record(schema) ? schema : {};
const expressionOf = property => property?.formula?.expression ?? property?.expression;
const typeMatches = (property, type) => property?.type === type || type === 'relation' && property?.type === 'dual_property';
const optionsOf = property => {
  const options = property?.select?.options ?? property?.options;
  return Array.isArray(options) ? options : [];
};
const decodedId = value => {
  try { return decodeURIComponent(String(value)); } catch { return String(value); }
};
function resolvedExpression(property, properties) {
  const expression = expressionOf(property);
  if (typeof expression !== 'string') return expression;
  const names = new Map(Object.entries(properties).filter(([, value]) => typeof value?.id === 'string')
    .map(([name, value]) => [decodedId(value.id), name]));
  // Some Notion formula responses use internal property references instead of
  // prop("name"). Resolve only known IDs for inspection, never change the stored ELSE.
  return expression.replace(/\{\{notion:block_property:([^:}]+)(?::[^}]*)?\}\}/g,
    (reference, id) => names.has(decodedId(id)) ? `prop(${JSON.stringify(names.get(decodedId(id)))})` : reference);
}

// Remove whitespace only outside string literals: spaces in property names and
// status copy are significant. Never evaluate an untrusted formula as JavaScript.
function compact(expression) {
  if (typeof expression !== 'string') return '';
  let result = '', quoted = false, escaped = false;
  for (const char of expression) {
    if (quoted) {
      result += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') { quoted = true; result += char; }
    else if (!/\s/.test(char)) result += char;
  }
  return quoted ? '' : result;
}

function outerIf(expression) {
  const source = compact(expression);
  if (!source.startsWith('if(') || !source.endsWith(')')) return null;
  const args = []; let depth = 0, quoted = false, escaped = false, start = 3;
  for (let index = 3; index < source.length - 1; index += 1) {
    const char = source[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === '(') depth += 1;
    else if (char === ')') { if (--depth < 0) return null; }
    else if (char === ',' && depth === 0) { args.push(source.slice(start, index)); start = index + 1; }
  }
  args.push(source.slice(start, -1));
  return depth === 0 && !quoted && args.length === 3 && args.every(Boolean) ? args : null;
}
function hasBranch(property, branch, properties) {
  const args = outerIf(resolvedExpression(property, properties));
  return !!args && args[0] === compact(CONDITION) && args[1] === compact(branch);
}
const allFormulas = properties => ({ ...FORMULAS,
  ...Object.fromEntries(Object.entries(OPTIONAL_FORMULAS).filter(([name]) => Object.hasOwn(properties, name))),
});

/** Accept an actual Notion database, a saved schema snapshot, or its properties. */
export function checkSpecialPaymentSchema(schemaOrProperties) {
  const properties = propertiesOf(schemaOrProperties), errors = [];
  for (const [name, type] of Object.entries({ ...BASE_TYPES, ...NEW_TYPES })) {
    if (!typeMatches(properties[name], type)) errors.push(`property_type:${name}:${type}`);
  }
  const optionNames = optionsOf(properties['결제 구분']).map(option => option?.name);
  if (!optionNames.includes('일반') || !optionNames.includes('특강')) errors.push('select_options:결제 구분');
  for (const [name, branch] of Object.entries(allFormulas(properties))) {
    if (properties[name]?.type !== 'formula' || !hasBranch(properties[name], branch, properties)) errors.push(`formula_branch:${name}`);
  }
  return { ok: errors.length === 0, errors };
}

/** Build a reviewable additive PATCH; never changes schema or any payment row. */
export function buildSpecialPaymentSchemaPlan(schemaOrProperties) {
  const properties = propertiesOf(schemaOrProperties), patch = {}, propertyChanges = [], formulaChanges = [], blockers = [];
  for (const [name, type] of Object.entries(BASE_TYPES)) {
    if (!typeMatches(properties[name], type)) blockers.push(`existing_property_type:${name}:${type}`);
  }
  for (const [name, type] of Object.entries(NEW_TYPES)) {
    const current = properties[name];
    if (current && !typeMatches(current, type)) { blockers.push(`existing_property_type:${name}:${type}`); continue; }
    if (!current) {
      patch[name] = type === 'select' ? { select: { options: [{ name: '일반', color: 'default' }, { name: '특강', color: 'default' }] } }
        : type === 'number' ? { number: { format: 'won' } } : { [type]: {} };
      propertyChanges.push({ name, action: 'add', type });
    } else if (type === 'select') {
      const options = optionsOf(current), names = options.map(option => option?.name);
      const missing = ['일반', '특강'].filter(option => !names.includes(option));
      if (missing.length) {
        patch[name] = { select: { options: [...options.map(option => ({ name: option.name,
          ...(option.id ? { id: option.id } : {}), ...(option.color ? { color: option.color } : {}) })),
        ...missing.map(option => ({ name: option, color: 'default' }))] } };
        propertyChanges.push({ name, action: 'add_options', options: missing });
      }
    }
  }
  for (const [name, branch] of Object.entries(allFormulas(properties))) {
    const current = properties[name], before = expressionOf(current);
    if (current?.type !== 'formula' || typeof before !== 'string' || !before.trim()) {
      blockers.push(`existing_formula_missing:${name}`); continue;
    }
    if (hasBranch(current, branch, properties)) continue;
    // An existing special branch cannot safely be nested again: its legacy ELSE
    // may already have been changed. Require review instead of guessing a repair.
    if (compact(resolvedExpression(current, properties)).includes('prop("결제 구분")')) { blockers.push(`special_formula_requires_review:${name}`); continue; }
    const after = `if(${CONDITION}, ${branch}, ${before})`;
    patch[name] = { formula: { expression: after } };
    formulaChanges.push({ name, before, after });
  }
  const projected = { ...properties };
  for (const [name, change] of Object.entries(patch)) {
    const type = NEW_TYPES[name] || 'formula';
    projected[name] = { ...properties[name], type, ...change };
    // A snapshot's top-level options/expression must not override the new schema.
    if (type === 'select') projected[name].options = change.select.options;
    if (type === 'formula') projected[name].expression = change.formula.expression;
  }
  return { version: 1, ready: checkSpecialPaymentSchema(properties).ok,
    readyAfterApply: !blockers.length && checkSpecialPaymentSchema(projected).ok,
    blockers, propertyChanges, formulaChanges, patch: { properties: patch } };
}

/** Catalog rows reuse the existing class-type page ID; no separate ID field/DB. */
export function checkSpecialClassSchema(schemaOrProperties, { includePaymentItems = false } = {}) {
  const properties = propertiesOf(schemaOrProperties), errors = [];
  for (const [name, type] of Object.entries({ ...CLASS_TYPES, 특강일: 'date' })) {
    if (!typeMatches(properties[name], type)) errors.push(`property_type:${name}:${type}`);
  }
  const names = optionsOf(properties['수업 유형']).map(option => option?.name);
  if ((includePaymentItems ? ONE_OFF_CATALOG_KINDS : ['특강']).some(name => !names.includes(name))) errors.push('select_options:수업 유형');
  return { ok: errors.length === 0, errors };
}

export function buildSpecialClassSchemaPlan(schemaOrProperties) {
  const properties = propertiesOf(schemaOrProperties), patch = {}, propertyChanges = [], blockers = [];
  for (const [name, type] of Object.entries(CLASS_TYPES)) {
    if (!typeMatches(properties[name], type)) blockers.push(`existing_property_type:${name}:${type}`);
  }
  if (typeMatches(properties['수업 유형'], 'select')) {
    const options = optionsOf(properties['수업 유형']);
    const missing = ONE_OFF_CATALOG_KINDS.filter(name => !options.some(option => option?.name === name));
    if (missing.length) {
      patch['수업 유형'] = { select: { options: [...options.map(option => ({ name: option.name,
        ...(option.id ? { id: option.id } : {}), ...(option.color ? { color: option.color } : {}) })),
      ...missing.map(name => ({ name, color: 'default' }))] } };
      propertyChanges.push({ name: '수업 유형', action: 'add_options', options: missing });
    }
  }
  if (!properties['특강일']) {
    patch['특강일'] = { date: {} }; propertyChanges.push({ name: '특강일', action: 'add', type: 'date' });
  } else if (!typeMatches(properties['특강일'], 'date')) blockers.push('existing_property_type:특강일:date');
  const projected = { ...properties };
  for (const [name, definition] of Object.entries(patch)) {
    projected[name] = { ...properties[name], type: name === '수업 유형' ? 'select' : 'date', ...definition };
  }
  return { version: 1, ready: checkSpecialClassSchema(properties, { includePaymentItems: true }).ok,
    readyAfterApply: !blockers.length && checkSpecialClassSchema(projected, { includePaymentItems: true }).ok,
    blockers, propertyChanges, formulaChanges: [], patch: { properties: patch } };
}
