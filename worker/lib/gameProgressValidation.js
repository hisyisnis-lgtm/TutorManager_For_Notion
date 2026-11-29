// Offline progress is a personal backup, not proof of a verified game result.
// These rules reject impossible values without imposing a lifetime XP/score cap.
export const GAME_FREEZE_CAP = 2;

export function isCalendarDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isCalendarTimestamp(value) {
  return typeof value === 'string' && isCalendarDay(value.slice(0, 10)) && Number.isFinite(Date.parse(value));
}

// Match toneFinderStore.recordFinderResult, including retained history after the
// oldest runs are trimmed. Inputs have already passed the structural schema.
export function validIncomingFinderProgress(profile) {
  if (profile.level !== Math.floor(profile.xp / 100) + 1
    || profile.rank !== (profile.bestStage >= 16 ? 2 : profile.bestStage >= 8 ? 1 : 0)
    || (profile.lastPlayedDay === null ? profile.streak !== 0 : profile.streak === 0)
    || [profile.lastPlayedDay, profile.daily.day].some(value => value !== null && !isCalendarDay(value))
    || [profile.resetAt, profile.discardedResultThrough].some(value => value !== null && !isCalendarTimestamp(value))
    || profile.daily.correct > profile.totals.correct || profile.daily.mistakes > profile.totals.mistakes
    || profile.daily.bestStage > profile.bestStage) return false;

  let xp = 0, correct = 0, mistakes = 0, normalRuns = 0, reviewRuns = 0;
  const ids = new Set();
  for (const run of profile.runs) {
    const normal = run.mode === 'normal';
    const stages = normal ? 16 : 4;
    const complete = run.reason === 'complete' && run.completedStages === stages;
    const perfect = complete && run.mistakes === 0 && run.hints === 0;
    const expectedXp = normal
      ? run.completedStages * 8 + run.correct * 2 + (perfect ? 20 : 0)
      : run.correct + (complete ? 15 : 0);
    if (ids.has(run.id) || !['complete', 'timeout'].includes(run.reason) || run.completedStages > stages
      || !isCalendarTimestamp(run.completedAt) || !Number.isSafeInteger(expectedXp) || run.xp !== expectedXp) return false;
    ids.add(run.id);
    xp += run.xp; correct += run.correct; mistakes += run.mistakes;
    if (normal) normalRuns += 1; else reviewRuns += 1;
  }
  if (!Number.isSafeInteger(xp) || !Number.isSafeInteger(correct) || !Number.isSafeInteger(mistakes)
    || xp > profile.xp || correct > profile.totals.correct || mistakes > profile.totals.mistakes
    || normalRuns > profile.totals.normalRuns || reviewRuns > profile.totals.reviewRuns) return false;
  return Object.values(profile.mistakes).every(record => isCalendarTimestamp(record.lastAt));
}
