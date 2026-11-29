// Match the existing website payment limits while preserving unpaid/group records
// (zero) and fractional lesson hours, including the 1.5-hour one-day class.
const MONEY_LIMIT = 1_000_000_000;
const HOURS_LIMIT = 1000;
const AMOUNT = '실제 결제 금액';
const REFUND = '환불 금액';
const HOURS = '시간 회차';
const FIELDS = [AMOUNT, REFUND, HOURS];
const KIND = '결제 구분', SPECIAL_NAME = '특강명', SPECIAL_DATE = '특강일', FLAT_AMOUNT = '특강 금액';
const SPECIAL_TYPES = { [KIND]: 'select', [SPECIAL_NAME]: 'rich_text', [SPECIAL_DATE]: 'date', [FLAT_AMOUNT]: 'number' };
const RELATED_TYPES = { 타이틀: 'title', 전화번호: 'phone_number', 학생: 'relation', '수업 종류': 'relation', '할인 적용': 'relation' };
const SPECIAL_FIELDS = { ...SPECIAL_TYPES, ...RELATED_TYPES };
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const failure = (status, error) => ({ ok: false, status, error });
const invalidSpecial = () => failure(400, '특강 결제 정보를 확인해주세요.');
const notionId = /^[a-f0-9]{8}-?[a-f0-9]{4}-?[a-f0-9]{4}-?[a-f0-9]{4}-?[a-f0-9]{12}$/i;

function decoded(value) {
  let result = String(value);
  // Bound nested aliases as well as request bytes; repeatedly decoding an
  // attacker-controlled, deeply encoded key must not consume quadratic CPU.
  for (let depth = 0; depth < 8; depth += 1) {
    try {
      const next = decodeURIComponent(result);
      if (next === result) return result;
      result = next;
    } catch { return result; }
  }
  try { return decodeURIComponent(result) === result ? result : null; }
  catch { return result; }
}

function financialAliases(properties) {
  const aliases = new Map(FIELDS.map(name => [name, name]));
  for (const name of FIELDS) {
    const property = properties?.[name];
    if (!record(property) || property.type !== 'number' || typeof property.id !== 'string' || !property.id) return null;
    const id = decoded(property.id);
    if (id === null || aliases.has(id) && aliases.get(id) !== name) return null;
    aliases.set(id, name);
  }
  return aliases;
}

function specialAliases(currentProperties) {
  const aliases = new Map([...Object.keys(SPECIAL_FIELDS), ...FIELDS].map(name => [name, name]));
  for (const name of [...Object.keys(SPECIAL_FIELDS), ...FIELDS]) {
    const id = currentProperties?.[name]?.id;
    if (id === undefined) continue;
    if (typeof id !== 'string' || !id) return null;
    const key = decoded(id);
    if (key === null || aliases.has(key) && aliases.get(key) !== name) return null;
    aliases.set(key, name);
  }
  return aliases;
}

function textValue(value) {
  if (!Array.isArray(value) || value.length > 100) return null;
  let text = '';
  for (const item of value) {
    if (!record(item) || item.type !== undefined && item.type !== 'text') return null;
    const content = item.text?.content ?? item.plain_text;
    if (typeof content !== 'string') return null;
    text += content;
  }
  text = text.trim();
  return text.length <= 120 && !/[\u0000-\u001f\u007f]/.test(text) ? text : null;
}

function relationValue(value) {
  if (!Array.isArray(value) || value.length > 1) return null;
  if (value.some(item => !record(item) || typeof item.id !== 'string' || !notionId.test(item.id))) return null;
  return value.map(item => ({ id: item.id }));
}

function dayValue(value) {
  if (value === null) return null;
  if (!record(value) || typeof value.start !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.start)
    || value.end != null || value.time_zone != null || Object.keys(value).some(key => !['start', 'end', 'time_zone'].includes(key))) return undefined;
  const date = new Date(`${value.start}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value.start ? { start: value.start } : undefined;
}

function validSpecialProperty(name, property, aliases) {
  const type = SPECIAL_FIELDS[name];
  return record(property) && Object.hasOwn(property, type)
    && Object.keys(property).every(key => [type, 'type', 'id'].includes(key))
    && (property.type === undefined || property.type === type)
    && (property.id === undefined || typeof property.id === 'string' && aliases.get(decoded(property.id)) === name);
}

// Persisted metadata distinguishes special payments; a title never reclassifies a row.
function validateSpecialProperties(properties, currentProperties, { creating }) {
  const aliases = specialAliases(currentProperties);
  if (!aliases) return failure(502, '결제 DB의 속성 식별자를 확인할 수 없습니다.');
  const entries = new Map();
  for (const [key, value] of Object.entries(properties)) {
    const name = aliases.get(decoded(key));
    const byId = record(value) && typeof value.id === 'string' ? aliases.get(decoded(value.id)) : undefined;
    if (!Object.hasOwn(SPECIAL_FIELDS, name) && !Object.hasOwn(SPECIAL_FIELDS, byId)) continue;
    if (!name || byId && byId !== name || entries.has(name)) return invalidSpecial();
    entries.set(name, { key, value });
  }
  const currentSpecial = !creating && currentProperties?.[KIND]?.select?.name === '특강';
  const kindEntry = entries.get(KIND);
  let selected = creating ? null : currentProperties?.[KIND]?.select ?? null;
  if (kindEntry) {
    const property = kindEntry.value;
    if (!validSpecialProperty(KIND, property, aliases)) return invalidSpecial();
    selected = property.select;
    if (selected !== null && (!record(selected) || Object.keys(selected).some(key => key !== 'name')
      || !['일반', '특강'].includes(selected.name))) return invalidSpecial();
  }
  const special = selected?.name === '특강';
  if (!creating && special !== currentSpecial) return failure(400, '기존 결제의 구분은 변경할 수 없습니다.');
  if (!special) {
    if ([SPECIAL_NAME, SPECIAL_DATE, FLAT_AMOUNT].some(name => entries.has(name))) return invalidSpecial();
    return { ok: true, special: false, properties };
  }
  for (const [name, { value }] of entries) if (!validSpecialProperty(name, value, aliases)) return invalidSpecial();
  const valueOf = name => entries.has(name) ? entries.get(name).value[SPECIAL_FIELDS[name]]
    : creating ? null : currentProperties?.[name]?.[SPECIAL_FIELDS[name]] ?? null;
  const relationOf = name => relationValue(entries.has(name) ? valueOf(name) : valueOf(name) ?? []);
  const title = textValue(valueOf('타이틀')), requestedName = textValue(valueOf(SPECIAL_NAME));
  const students = relationOf('학생');
  const classes = relationOf('수업 종류'), discounts = relationOf('할인 적용');
  const oldClasses = creating ? [] : relationValue(currentProperties?.['수업 종류']?.relation ?? []);
  const sameTarget = !creating && oldClasses && classes && oldClasses.length === classes.length
    && oldClasses.every((item, index) => item.id.replaceAll('-', '').toLowerCase() === classes[index].id.replaceAll('-', '').toLowerCase());
  const flatAmount = valueOf(FLAT_AMOUNT), requestedDate = dayValue(valueOf(SPECIAL_DATE));
  const name = sameTarget ? textValue(currentProperties?.[SPECIAL_NAME]?.rich_text) : requestedName;
  const date = sameTarget ? dayValue(currentProperties?.[SPECIAL_DATE]?.date ?? null) : requestedDate;
  const phone = valueOf('전화번호');
  if (!title || !name || !requestedName || !students || !classes || !oldClasses
    || classes.length !== 1 && !(sameTarget && oldClasses.length === 0) || !discounts || discounts.length
    || !Number.isSafeInteger(flatAmount) || flatAmount < 0 || flatAmount > MONEY_LIMIT || date === undefined || requestedDate === undefined
    || phone !== null && (typeof phone !== 'string' || phone.length > 50)
    || !students.length && (typeof phone !== 'string' || !/^[+\d\s().-]+$/.test(phone) || !/^\d{10,15}$/.test(phone.replace(/\D/g, '')))) return invalidSpecial();
  const removed = new Set([...entries.values()].map(entry => entry.key));
  return { ok: true, special: true, specialTargetChanged: !sameTarget, properties: {
    ...Object.fromEntries(Object.entries(properties).filter(([key]) => !removed.has(key))),
    [KIND]: { select: { name: '특강' } }, [SPECIAL_NAME]: { rich_text: [{ text: { content: name } }] },
    [SPECIAL_DATE]: { date }, [FLAT_AMOUNT]: { number: flatAmount },
    타이틀: { title: [{ text: { content: title } }] }, 전화번호: { phone_number: typeof phone === 'string' && phone.trim() ? phone.trim() : null },
    학생: { relation: students }, '수업 종류': { relation: classes }, '할인 적용': { relation: [] },
  } };
}

/** Validate the complete financial tuple, never independent partial amounts. */
export function validatePaymentProperties(properties, currentProperties, { creating = false } = {}) {
  if (properties === undefined && !creating && currentProperties?.[KIND]?.select?.name === '특강') properties = {};
  if (!record(properties)) {
    return creating || properties !== undefined
      ? failure(400, '결제 속성을 확인해주세요.') : { ok: true, properties };
  }
  const special = validateSpecialProperties(properties, currentProperties, { creating });
  if (!special.ok) return special;
  properties = special.properties;
  const aliases = financialAliases(currentProperties);
  if (!aliases) return failure(502, '결제 DB의 금액·시간 속성을 확인할 수 없습니다.');
  const updates = new Map(), remove = new Set();
  for (const [key, property] of Object.entries(properties)) {
    const keyName = decoded(key);
    const propertyId = record(property) && typeof property.id === 'string' ? decoded(property.id) : undefined;
    if (keyName === null || propertyId === null) return failure(400, '결제 속성 식별자를 확인해주세요.');
    const field = aliases.get(keyName);
    const byId = aliases.get(propertyId);
    if (!field && !byId) continue;
    if (!field || byId && byId !== field || updates.has(field) || !record(property)
      || Object.keys(property).some(name => !['number', 'type', 'id'].includes(name))
      || !Object.hasOwn(property, 'number') || property.type !== undefined && property.type !== 'number'
      || property.id !== undefined && (typeof property.id !== 'string' || aliases.get(decoded(property.id)) !== field)) {
      return failure(400, '결제 금액·시간 속성이 중복되거나 올바르지 않습니다.');
    }
    updates.set(field, property.number);
    remove.add(key);
  }
  if (!creating && !updates.size && !special.special) return { ok: true, properties };
  if (creating && (!updates.has(AMOUNT) || !special.special && !updates.has(HOURS))) return failure(400, '실제 결제 금액과 결제 시간을 입력해주세요.');
  const values = Object.fromEntries(FIELDS.map(name => [name,
    updates.has(name) ? updates.get(name) : creating ? null : currentProperties[name].number]));
  if (special.special) {
    if (values[HOURS] != null && values[HOURS] !== 0) return failure(400, '특강 결제는 수업 시간을 충전할 수 없습니다.');
    values[HOURS] = 0;
  }
  for (const name of FIELDS) {
    const value = values[name];
    if (value === null) continue; // Notion's cleared number is equivalent to zero.
    const valid = typeof value === 'number' && Number.isFinite(value) && value >= 0
      && (name === HOURS ? value <= HOURS_LIMIT : Number.isSafeInteger(value) && value <= MONEY_LIMIT);
    if (!valid) return failure(400, name === HOURS
      ? '결제 시간은 0 이상 1,000 이하의 숫자로 입력해주세요.'
      : '결제·환불 금액은 0 이상 1,000,000,000 이하의 정수로 입력해주세요.');
  }
  if ((values[REFUND] ?? 0) > (values[AMOUNT] ?? 0)) return failure(400, '환불 금액이 실제 결제 금액보다 클 수 없습니다.');
  // Write the validated tuple together. Concurrent partial PATCHes must not leave
  // the amount from one snapshot paired with the refund from another snapshot.
  return { ok: true, special: special.special, specialTargetChanged: special.specialTargetChanged, properties: {
    ...Object.fromEntries(Object.entries(properties).filter(([key]) => !remove.has(key))),
    ...Object.fromEntries(FIELDS.map(name => [name, { number: values[name] }])),
  } };
}
