// Read-only readiness check shared with the teacher UI. No Notion writes/eval.
export const SPECIAL_CLASS_SCHEDULE_CONDITION = 'prop("수업 유형").some(current.prop("수업 유형") == "특강")';
const CLASS_DB = '314838faf2a681bc8b67d9e1c8fb7ecb';
const CATALOG_DB = '314838faf2a681c3b4e4da87c48f9b43';
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const propertiesOf = schema => record(schema?.properties) ? schema.properties : record(schema) ? schema : {};
const idOf = value => typeof value === 'string' ? value.replaceAll('-', '').toLowerCase() : '';
const decoded = value => { try { return decodeURIComponent(value); } catch { return value; } };

function compact(expression) {
  if (typeof expression !== 'string') return '';
  let result = '', quoted = false, escaped = false;
  for (const character of expression) {
    if (quoted) {
      result += character;
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') quoted = false;
    } else if (character === '"') { quoted = true; result += character; }
    else if (!/\s/.test(character)) result += character;
  }
  return quoted ? '' : result;
}

function outerIf(expression) {
  const source = compact(expression);
  if (!source.startsWith('if(') || !source.endsWith(')')) return null;
  let depth = 0, quoted = false, escaped = false, start = 3;
  const args = [];
  for (let index = 3; index < source.length - 1; index++) {
    const character = source[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') quoted = false;
    } else if (character === '"') quoted = true;
    else if (character === '(') depth++;
    else if (character === ')') { if (--depth < 0) return null; }
    else if (character === ',' && depth === 0) { args.push(source.slice(start, index)); start = index + 1; }
  }
  args.push(source.slice(start, -1));
  return !quoted && depth === 0 && args.length === 3 && args.every(Boolean) ? args : null;
}

function matchingReference(reference, property) {
  if (reference === 'prop("수업 유형")') return true;
  const match = /^\{\{notion:block_property:([^:}]+)(?::[^}]*)?\}\}$/.exec(reference);
  return !!match && typeof property?.id === 'string' && decoded(match[1]) === decoded(property.id);
}

function specialZeroBranch(expression, relation, category) {
  const args = outerIf(expression);
  if (!args || args[1] !== '0') return false;
  const reference = '(?:prop\\("수업 유형"\\)|\\{\\{notion:block_property:[^{}]+\\}\\})';
  const condition = new RegExp(`^(${reference})\\.some\\(current\\.(${reference})=="특강"\\)$`).exec(args[0]);
  return !!condition && matchingReference(condition[1], relation) && matchingReference(condition[2], category);
}

/** Accept actual database schemas or the corresponding saved schema properties. */
export function checkSpecialClassScheduleSchema(calendarSchema, catalogSchema) {
  const calendar = propertiesOf(calendarSchema), catalog = propertiesOf(catalogSchema), errors = [];
  const relation = calendar['수업 유형'], category = catalog['수업 유형'], hours = calendar['시간 회차'];
  if (calendarSchema?.id !== undefined && idOf(calendarSchema.id) !== CLASS_DB) errors.push('calendar_database_id');
  if (catalogSchema?.id !== undefined && idOf(catalogSchema.id) !== CATALOG_DB) errors.push('catalog_database_id');
  if (!['relation', 'single_property', 'dual_property'].includes(relation?.type)) errors.push('property_type:수업 유형:relation');
  if (idOf(relation?.relation?.database_id ?? relation?.database_id) !== CATALOG_DB) errors.push('relation_target:수업 유형');
  if (calendar['수업 시간(분)']?.type !== 'select') errors.push('property_type:수업 시간(분):select');
  if (category?.type !== 'select') errors.push('property_type:catalog:수업 유형:select');
  const options = category?.select?.options ?? category?.options;
  if (!Array.isArray(options) || !options.some(option => option?.name === '특강')) errors.push('select_options:catalog:수업 유형');
  if (hours?.type !== 'formula' || !specialZeroBranch(hours?.formula?.expression ?? hours?.expression, relation, category)) {
    errors.push('formula_branch:시간 회차');
  }
  return { ok: errors.length === 0, errors };
}
