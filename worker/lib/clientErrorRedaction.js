import { sanitizePath } from './security.js';

// Apply before truncating: a long credential must not lose the marker that
// identifies it, and diagnostics must not echo account secrets to notifications.
export function redactClientError(value) {
  return sanitizePath(String(value || ''))
    .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '[authorization redacted]')
    .replace(/\b(?:set-cookie|cookie)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\r\n]+)/gi, 'Cookie: [redacted]')
    .replace(/\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}(?:\.[A-Za-z0-9_-]{20,})?\b/g, '[redacted]')
    .replace(/((?:password|passwordConfirm|authorization|csrf(?:Token)?|access[_-]?token|refresh[_-]?token|auth[_-]?token|studentToken|token|secret|session(?:[_-]?token)?|jwt[_-]?secret|notion[_-]?token)\s*["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;&"'<>}]+)/gi, '$1[redacted]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/\b01[016789][- .]?\d{3,4}[- .]?\d{4}\b/g, '[phone]');
}
