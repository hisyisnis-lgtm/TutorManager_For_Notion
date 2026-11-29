/** A catalog day is a calendar date, never an instant converted through UTC/KST. */
export function isSpecialClassDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

/** Only strip our own exact date prefix; an older free-form name stays intact. */
export function specialClassTopic(name, date = '') {
  if (typeof name !== 'string') return '';
  const text = name.trim();
  const prefix = isSpecialClassDate(date) ? `${date.replaceAll('-', '.')} · ` : '';
  return prefix && text.startsWith(prefix) ? text.slice(prefix.length).trim() : text;
}

export function specialClassTitle(topic, date) {
  if (!isSpecialClassDate(date)) return '';
  const name = specialClassTopic(topic, date);
  return name ? `${date.replaceAll('-', '.')} · ${name}` : '';
}
