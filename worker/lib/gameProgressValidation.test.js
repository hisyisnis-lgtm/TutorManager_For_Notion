import { describe, expect, it } from 'vitest';
import { parseFinderProfile, parseIncomingFinderProfile } from './finderDb.js';
import { freshFinderProfile, recordFinderResult, resetFinderProgress } from '../tests/fixtures/finder-client-store.js';

const result = (id, mode, at, options = {}) => ({
  id, mode, completedAt: at, reason: 'complete', completedStages: mode === 'normal' ? 16 : 4,
  elapsedMs: 90_000, answers: [{ hanzi: '妈', tone: 1, correct: true, assisted: false }], ...options,
});
const progressed = () => recordFinderResult(freshFinderProfile(), result('normal-1', 'normal', '2024-02-29T12:00:00Z'));

describe('post-office incoming numeric and calendar consistency', () => {
  it('accepts actual offline, multi-day, trimmed-history and reset profiles without stripping data', () => {
    let profile = freshFinderProfile();
    for (let i = 0; i < 205; i++) {
      const at = new Date(Date.UTC(2024, 1, 29) + i * 86400000).toISOString();
      profile = recordFinderResult(profile, result(`run-${i}`, i % 2 ? 'normal' : 'review', at));
    }
    expect(profile.runs).toHaveLength(200);
    expect(parseIncomingFinderProfile(profile)).toEqual(profile);
    const reset = resetFinderProgress(profile);
    expect(parseIncomingFinderProfile(reset)).toEqual(reset);
  });

  it.each([
    profile => ({ ...profile, level: profile.level + 1 }),
    profile => ({ ...profile, rank: 0 }),
    profile => ({ ...profile, lastPlayedDay: '2026-02-31' }),
    profile => ({ ...profile, daily: { ...profile.daily, day: '2100-02-29' } }),
    profile => ({ ...profile, daily: { ...profile.daily, correct: profile.totals.correct + 1 } }),
    profile => ({ ...profile, runs: [{ ...profile.runs[0], completedAt: '2026-02-31T12:00:00Z' }] }),
    profile => ({ ...profile, runs: [{ ...profile.runs[0], xp: profile.runs[0].xp + 1 }] }),
    profile => ({ ...profile, runs: [{ ...profile.runs[0], mode: 'review', completedStages: 16 }] }),
    profile => ({ ...profile, runs: [...profile.runs, profile.runs[0]] }),
  ])('rejects impossible snapshot relations and dates without mutating the input', change => {
    const profile = change(progressed());
    const serialized = JSON.stringify(profile);
    expect(parseIncomingFinderProfile(profile)).toBeNull();
    expect(JSON.stringify(profile)).toBe(serialized);
  });

  it('keeps legacy profiles readable while requiring a valid replacement on a new save', () => {
    const legacy = { ...progressed(), level: 50, lastPlayedDay: '2026-02-31' };
    expect(parseFinderProfile(legacy)).toEqual(legacy);
    expect(parseIncomingFinderProfile(legacy)).toBeNull();
    expect(parseIncomingFinderProfile(progressed())).toEqual(progressed());
  });
});
