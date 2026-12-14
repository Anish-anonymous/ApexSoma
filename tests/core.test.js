import { describe, it, expect } from 'vitest';
import { escapeHtml, normalizeUsername, sanitizeImportedState } from '../src/lib/security.js';
import { calcTargets, kgToLbs, lbsToKg } from '../src/lib/macros.js';
import { computeNeverMissTwiceStreak } from '../src/lib/streak.js';

const BASE_DEFAULT = {
  theme: 'dark', dayType: 'training', eatingMode: 'standard', workoutEnv: 'gym', workoutGoal: 'recomp',
  profile: { name: 'Athlete', sex: 'male', age: 25, weight: 80, height: 175, targetWeight: 72, bodyType: 'endomorph', diet: 'all', trainingPref: 'hybrid', unitSystem: 'metric', language: 'en' },
  loggedMeals: [], checkins: [], calendarLogs: {},
  notifications: { enabled: true, officeDnd: true, officeStart: '09:00', officeEnd: '18:00', sleepDnd: true, sleepStart: '22:00', sleepEnd: '07:00' }
};

describe('Security & Privilege-Escalation Prevention', () => {
  it('normalizes valid account usernames and rejects invalid ones', () => {
    expect(normalizeUsername('  Apex_User7  ')).toBe('apex_user7');
    expect(() => normalizeUsername('ab')).toThrow('Username must be 3–20 characters');
    expect(() => normalizeUsername('not valid')).toThrow('Username must be 3–20 characters');
  });

  it('strips admin/role/featureFlags/customWorldFoods on JSON import', () => {
    const malicious = {
      role: 'admin',
      googleUser: { email: 'attacker@evil.com' },
      featureFlags: { maintenance: true },
      customWorldFoods: [{ name: '<script>alert(1)</script>' }],
      calendarLogs: { '2099-01-01': 'gym', '2026-11-20': 'home' },
      profile: { name: 'Alex', age: 12, sex: 'female', weight: 65, height: 165, targetWeight: 60 }
    };
    const clean = sanitizeImportedState(malicious, BASE_DEFAULT, '2026-12-02');
    expect(clean.role).toBeUndefined();
    expect(clean.googleUser).toBeUndefined();
    expect(clean.featureFlags).toBeUndefined();
    expect(clean.customWorldFoods).toBeUndefined();
    expect(clean.calendarLogs['2099-01-01']).toBeUndefined();
    expect(clean.calendarLogs['2026-11-20']).toBe('home');
    expect(clean.profile.age).toBe(16); // clamped to 16+ policy
  });

  it('keeps nutrition totals scoped to a valid log date', () => {
    const clean = sanitizeImportedState({
      loggedMeals: [
        { name: 'Today', kcal: 500, date: '2026-12-02' },
        { name: 'Future', kcal: 700, date: '2099-01-01' },
        { name: 'Legacy backup', kcal: 300 }
      ]
    }, BASE_DEFAULT, '2026-12-02');
    expect(clean.loggedMeals.map((meal) => meal.date)).toEqual([
      '2026-12-02',
      '2026-12-02',
      '2026-12-02'
    ]);
  });

  it('retains cloud meal IDs and workout selections in local state', () => {
    const id = 'a58c3f91-9810-4dd1-9cb6-5db80cbf779e';
    const clean = sanitizeImportedState({
      workoutGoal: 'strength',
      workoutEnv: 'home',
      activeWorkoutDay: 2,
      loggedMeals: [{ id, name: 'Lunch', kcal: 500, date: '2026-12-02' }]
    }, BASE_DEFAULT, '2026-12-02');
    expect(clean.workoutGoal).toBe('strength');
    expect(clean.workoutEnv).toBe('home');
    expect(clean.activeWorkoutDay).toBe(2);
    expect(clean.loggedMeals[0].id).toBe(id);
  });

  it('escapes HTML and XSS vectors cleanly', () => {
    expect(escapeHtml('<img src=x onerror=alert(1)>')).toBe('&lt;img src=x onerror=alert(1)&gt;');
  });
});

describe('Never Miss Twice Streak Algorithm', () => {
  it('survives 1 missed day but resets on 2 consecutive missed days', () => {
    const oneMiss = computeNeverMissTwiceStreak({
      '2026-11-28': 'gym',
      '2026-11-30': 'home',
      '2026-12-01': 'rest'
    }, '2026-12-02');
    expect(oneMiss.currentStreak).toBe(3);

    const twoMisses = computeNeverMissTwiceStreak({
      '2026-11-27': 'gym',
      '2026-11-30': 'home',
      '2026-12-01': 'gym'
    }, '2026-12-02');
    expect(twoMisses.currentStreak).toBe(2); // 11-28 & 11-29 missed -> reset before 11-30
  });
});

describe('Mifflin-St Jeor Sex-Aware Macros & Imperial Conversion', () => {
  it('calculates distinct BMR for male (+5) vs female (-161)', () => {
    const m = calcTargets({ weight: 70, height: 170, age: 28, sex: 'male', bodyType: 'mesomorph' });
    const f = calcTargets({ weight: 70, height: 170, age: 28, sex: 'female', bodyType: 'mesomorph' });
    expect(m.bmr - f.bmr).toBe(166);
  });

  it('round-trips kg and lbs cleanly', () => {
    expect(lbsToKg(kgToLbs(80))).toBeCloseTo(80, 0);
  });
});
