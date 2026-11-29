import { describe, expect, it } from 'vitest';
import { isSpecialClassDate, specialClassTitle, specialClassTopic } from './specialClassIdentity.js';

describe('dated special class identity', () => {
  it.each(['2026-12-05', '2028-02-29'])('accepts a real calendar day %s', date => {
    expect(isSpecialClassDate(date)).toBe(true);
  });
  it.each(['', null, '2026-02-29', '2026-02-30', '2026-13-01', '2026-12-05T00:00:00Z'])('rejects %j', date => {
    expect(isSpecialClassDate(date)).toBe(false);
    expect(specialClassTitle('발음 집중', date)).toBe('');
  });
  it('creates one date prefix and gives an editable topic back', () => {
    const title = specialClassTitle(' 발음 집중 ', '2026-12-05');
    expect(title).toBe('2026.12.05 · 발음 집중');
    expect(specialClassTitle(title, '2026-12-05')).toBe(title);
    expect(specialClassTopic(title, '2026-12-05')).toBe('발음 집중');
  });
  it('does not guess at dates embedded in legacy free-form names', () => {
    expect(specialClassTopic('12월 5일 발음 집중', '2026-12-05')).toBe('12월 5일 발음 집중');
    expect(specialClassTopic('2026.12.05 · 발음 집중', '2026-12-06')).toBe('2026.12.05 · 발음 집중');
    expect(specialClassTopic('발음 집중')).toBe('발음 집중');
    expect(specialClassTitle(' ', '2026-12-05')).toBe('');
  });
});
