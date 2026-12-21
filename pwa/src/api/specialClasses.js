import { queryAll, getPage, createPage, updatePage, getDatabase } from './notionClient.js';
import { CLASS_TYPES_DB } from './classTypes.js';
import { getAuthRevision } from './authState.js';
import { ONE_OFF_CLASS_KINDS, isOneDayClassName, ONE_DAY_PAYMENT_GUIDE } from '../utils/classTypeKind.js';
import { isSpecialClassDate, specialClassTitle, specialClassTopic } from '../utils/specialClassIdentity.js';

const TYPES = { 타이틀: 'title', '수업 유형': 'select', '1인 단가': 'number', '시간(분)': 'number', 특강일: 'date' };
const compactId = value => String(value || '').replaceAll('-', '').toLowerCase();
const activePage = page => page?.archived !== true && page?.in_trash !== true;
const titleOf = property => (property?.title || []).map(part => part.plain_text ?? part.text?.content ?? '').join('');
const invalid = () => new Error('특강 이름·날짜·금액을 확인해 주세요.');
const pendingResolutions = new Map();

export const normalizeSpecialClassName = name => name.normalize('NFKC').toLowerCase().replace(/\s/g, '');

function assertCurrentRevision(revision) {
  if (revision === getAuthRevision()) return;
  const error = new Error('인증 상태가 바뀌었습니다. 다시 로그인해 주세요.');
  error.status = 401;
  throw error;
}

function validatedValues({ name, date = '', amount, itemKind = '특강' }, { requireDate = false, canonicalize = false } = {}) {
  if (!ONE_OFF_CLASS_KINDS.includes(itemKind)) throw new Error('항목 종류를 선택해 주세요.');
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 120
    || date !== '' && !isSpecialClassDate(date) || requireDate && itemKind === '특강' && !isSpecialClassDate(date)
    || !Number.isSafeInteger(amount) || amount < 0 || amount > 1_000_000_000) throw invalid();
  // 조회와 기존 항목의 금액 수정은 허용하되, 신규·이름 변경·재선택에는 시간 상품을 쓰지 않는다.
  if (canonicalize && isOneDayClassName(name)) throw new Error(ONE_DAY_PAYMENT_GUIDE);
  const title = canonicalize && itemKind === '특강' ? specialClassTitle(name, date) || name.trim() : name.trim();
  if (title.length > 120) throw invalid();
  return { name: title, date, amount, itemKind };
}
function assertInput(input, allowed) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).some(key => !allowed.includes(key))) throw invalid();
}
function belongsToCatalog(page) {
  return compactId(page?.parent?.database_id) === compactId(CLASS_TYPES_DB)
    && ONE_OFF_CLASS_KINDS.includes(page?.properties?.['수업 유형']?.select?.name);
}
function toSpecialClass(page) {
  if (!page?.id || !belongsToCatalog(page)) throw new Error('특강 목록의 연결 정보를 확인할 수 없어요. 다시 조회해 주세요.');
  const properties = page.properties;
  const values = validatedValues({ name: titleOf(properties['타이틀']),
    date: properties['특강일']?.date?.start ?? '', amount: properties['1인 단가']?.number,
    itemKind: properties['수업 유형']?.select?.name });
  return { id: page.id, ...values, topic: values.itemKind === '특강' ? specialClassTopic(values.name, values.date) : values.name,
    active: activePage(page) };
}
function valuesToProperties(values) {
  return { 타이틀: { title: [{ text: { content: values.name } }] },
    '1인 단가': { number: values.amount }, 특강일: { date: values.date ? { start: values.date } : null } };
}

/** Inspect actual database metadata; do not infer readiness from existing rows. */
export async function checkSpecialClassSetup({ includePaymentItems = false } = {}) {
  const schema = await getDatabase(CLASS_TYPES_DB), properties = schema?.properties || {};
  return Object.entries(TYPES).every(([name, type]) => properties[name]?.type === type)
    && Array.isArray(properties['수업 유형']?.select?.options)
    && (includePaymentItems ? ONE_OFF_CLASS_KINDS : ['특강']).every(kind => properties['수업 유형'].select.options.some(option => option.name === kind));
}
async function ensureSetup(options) {
  if (!await checkSpecialClassSetup(options)) {
    const error = new Error('특강 목록 설정이 준비되지 않았어요. 수업 유형의 특강 선택값과 날짜 속성을 확인해 주세요.');
    error.code = 'special_class_setup_required';
    throw error;
  }
}

export async function listSpecialClasses({ includePaymentItems = false } = {}) {
  await ensureSetup({ includePaymentItems });
  const kinds = includePaymentItems ? ONE_OFF_CLASS_KINDS : ['특강'];
  const filter = includePaymentItems ? { or: kinds.map(kind => ({ property: '수업 유형', select: { equals: kind } })) }
    : { property: '수업 유형', select: { equals: '특강' } };
  const pages = await queryAll(CLASS_TYPES_DB, filter, [
    { property: '특강일', direction: 'descending' }, { property: '타이틀', direction: 'ascending' },
  ]);
  return pages.filter(page => activePage(page) && kinds.includes(page?.properties?.['수업 유형']?.select?.name)).map(toSpecialClass);
}

export async function createSpecialClass(input) {
  assertInput(input, ['name', 'date', 'amount', 'itemKind']);
  const values = validatedValues(input, { requireDate: true, canonicalize: true });
  const revision = getAuthRevision();
  await ensureSetup({ includePaymentItems: values.itemKind !== '특강' });
  assertCurrentRevision(revision);
  const page = await createPage(CLASS_TYPES_DB, { ...valuesToProperties(values),
    '수업 유형': { select: { name: values.itemKind } }, '시간(분)': { number: 0 } });
  assertCurrentRevision(revision);
  const result = toSpecialClass(page);
  if (result.itemKind !== values.itemKind) throw new Error('항목 종류가 일치하지 않아요. 목록을 다시 확인해 주세요.');
  return result;
}

/** Resolve from a fresh catalog; retain no completed result or failed write. */
export async function resolveSpecialClass(input) {
  assertInput(input, ['name', 'date', 'amount', 'itemKind']);
  const values = validatedValues(input, { requireDate: true, canonicalize: true }), revision = getAuthRevision();
  const dated = values.itemKind === '특강';
  const name = normalizeSpecialClassName(dated ? specialClassTopic(values.name, values.date) : values.name);
  const key = JSON.stringify([revision, values.itemKind, dated ? values.date : '', name]);
  if (pendingResolutions.has(key)) return pendingResolutions.get(key);
  const pending = (async () => {
    const matches = (await listSpecialClasses({ includePaymentItems: values.itemKind !== '특강' }))
      .filter(item => item.itemKind === values.itemKind && (!dated || item.date === values.date)
        && normalizeSpecialClassName(dated ? item.topic : item.name) === name);
    assertCurrentRevision(revision);
    if (matches.length > 1) {
      const error = new Error('같은 날짜와 이름의 특강이 여러 개예요. 목록에서 직접 선택해 주세요.');
      error.code = 'special_class_name_ambiguous';
      throw error;
    }
    if (matches.length === 1) return { item: matches[0], created: false };
    const item = await createSpecialClass(values);
    assertCurrentRevision(revision);
    return { item, created: true };
  })().finally(() => {
    if (pendingResolutions.get(key) === pending) pendingResolutions.delete(key);
  });
  pendingResolutions.set(key, pending);
  return pending;
}

export async function updateSpecialClass(id, input) {
  assertInput(input, ['name', 'date', 'amount', 'active', 'itemKind']);
  if (typeof id !== 'string' || !id.trim()) throw new Error('수정할 특강을 선택해 주세요.');
  const revision = getAuthRevision();
  await ensureSetup();
  const page = await getPage(id);
  if (!belongsToCatalog(page) || !activePage(page)) throw new Error('수정할 수 있는 특강을 찾지 못했어요. 목록을 다시 확인해 주세요.');
  const current = toSpecialClass(page);
  if (Object.hasOwn(input, 'active') && input.active !== current.active) throw new Error('특강의 사용 상태는 이 화면에서 변경할 수 없어요.');
  const nextDate = Object.hasOwn(input, 'date') ? input.date : current.date;
  const nextKind = Object.hasOwn(input, 'itemKind') ? input.itemKind : current.itemKind;
  const nextName = Object.hasOwn(input, 'name') ? input.name : current.name;
  const nextTopic = nextKind === '특강' ? specialClassTopic(specialClassTopic(nextName, nextDate), current.date) : nextName;
  const changedIdentity = nextKind !== current.itemKind || nextDate !== current.date || nextTopic !== current.topic;
  const values = validatedValues({ name: changedIdentity ? nextTopic : current.name,
    date: nextDate,
    amount: Object.hasOwn(input, 'amount') ? input.amount : current.amount,
    itemKind: nextKind }, { requireDate: Boolean(current.date) || current.itemKind !== '특강', canonicalize: changedIdentity });
  if (values.itemKind !== '특강') await ensureSetup({ includePaymentItems: true });
  assertCurrentRevision(revision);
  const properties = valuesToProperties(values);
  if (Object.hasOwn(input, 'itemKind')) properties['수업 유형'] = { select: { name: values.itemKind } };
  const updated = await updatePage(id, properties);
  assertCurrentRevision(revision);
  return toSpecialClass(updated);
}
