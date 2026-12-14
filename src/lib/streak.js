import { getTodayStr } from './security.js';

/**
 * Computes true "Never Miss Twice" streak directly from calendarLogs.
 * - Logged 'gym', 'home', or explicit 'rest' days count as compliant (+1).
 * - An unlogged past day is a MISS (0 consecutive -> 1 consecutive miss allowed).
 * - Two consecutive unlogged missed days BREAK the streak cleanly.
 */
export function computeNeverMissTwiceStreak(calendarLogs = {}, todayStr = getTodayStr()) {
  const validDates = Object.keys(calendarLogs)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= todayStr && ['gym', 'home', 'rest'].includes(calendarLogs[d]))
    .sort();

  if (validDates.length === 0) {
    return { currentStreak: 0, consecutiveMisses: 0, activeDays: 0 };
  }

  const startDt = new Date(validDates[0] + 'T00:00:00');
  const todayDt = new Date(todayStr + 'T00:00:00');

  let streak = 0;
  let consecutiveMisses = 0;

  for (let cur = new Date(startDt); cur <= todayDt; cur.setDate(cur.getDate() + 1)) {
    const key = getTodayStr(cur);
    const status = calendarLogs[key];
    if (status === 'gym' || status === 'home' || status === 'rest') {
      streak += 1;
      consecutiveMisses = 0;
    } else if (key < todayStr) {
      // Only completed past days count as misses; today is still in progress
      consecutiveMisses += 1;
      if (consecutiveMisses >= 2) {
        streak = 0;
      }
    }
  }

  return { currentStreak: streak, consecutiveMisses, activeDays: validDates.length };
}
