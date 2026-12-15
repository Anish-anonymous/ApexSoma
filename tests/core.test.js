import { describe, it, expect } from 'vitest';
import { escapeHtml, normalizeMealEntry, normalizeUsername, sanitizeImportedState } from '../src/lib/security.js';
import { calcTargets, kgToLbs, lbsToKg } from '../src/lib/macros.js';
import { computeNeverMissTwiceStreak } from '../src/lib/streak.js';
import { evaluatePoseRep } from '../src/lib/pose.js';
import { getExercisePresentation, isDurationExercise } from '../src/views/workouts.js';
import { TRANSLATIONS } from '../src/i18n/translations.js';
import { GOAL_WORKOUT_PLANS } from '../src/data/catalog.js';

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

  it('starts missed-day history at the first saved activity, not the start of the month', () => {
    const clean = sanitizeImportedState({
      calendarLogs: { '2026-11-26': 'gym' },
      loggedMeals: [{ name: 'Lunch', kcal: 500, date: '2026-11-24' }],
      firstActivityDate: '2099-01-01'
    }, BASE_DEFAULT, '2026-12-02');

    expect(clean.firstActivityDate).toBe('2026-11-24');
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

  it('sanitizes daily habits, workout logs, and legacy inch check-ins', () => {
    const clean = sanitizeImportedState({
      dailyHabits: { water: true, unknown: true },
      habits: { water: true },
      habitsDate: '2026-12-02',
      workoutProgress: {
        exerciseLogs: { r1_1: { weight: 45, reps: 8 }, 'bad key': { weight: 20, reps: 10 } },
        completedExercises: { r1_1: true, r1_2: 'yes' }
      },
      checkins: [{ date: '2026-12-02', weight: 77, waist: 40 }],
      mealHistory: [{ date: '2026-12-01', kcal: 1800, pro: 120 }]
    }, BASE_DEFAULT, '2026-12-02');

    expect(clean.dailyHabits).toEqual({ water: true, steps: false, proteinFirst: false, sleep: false });
    expect(clean.exerciseLogs).toEqual({ r1_1: { weight: 45, reps: 8 } });
    expect(clean.completedExercises).toEqual({ r1_1: true });
    expect(clean.checkins[0].waist).toBeCloseTo(101.6);
    expect(clean.loggedMeals).toContainEqual({
      name: 'Archived day summary', kcal: 1800, pro: 120, carb: 0, fat: 0, date: '2026-12-01'
    });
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

  it('does not lower calorie targets for low-appetite or reset modes', () => {
    const profile = { weight: 70, height: 170, age: 28, sex: 'male', bodyType: 'endomorph' };
    const standard = calcTargets(profile, 'training', 'standard');
    expect(calcTargets(profile, 'training', 'lowappetite').kcal).toBe(standard.kcal);
    expect(calcTargets(profile, 'training', 'recovery').kcal).toBe(standard.kcal);
  });
});

describe('Workout plans', () => {
  it('provides four selectable days with gym and home options for every goal', () => {
    for (const plan of Object.values(GOAL_WORKOUT_PLANS)) {
      expect(plan).toHaveLength(4);
      for (const day of plan) {
        expect(day.gym.length).toBeGreaterThan(0);
        expect(day.home.length).toBeGreaterThan(0);
      }
    }
  });
});

describe('Pose landmark visibility & i18n coverage', () => {
  it('ignores low-visibility landmarks in evaluatePoseRep', () => {
    const lowVis = Array.from({ length: 30 }, () => ({ x: 0.5, y: 0.5, visibility: 0.2 }));
    expect(evaluatePoseRep(lowVis, 'squats')).toBeNull();
    expect(evaluatePoseRep(lowVis, 'upper')).toBeNull();

    const goodSq = Array.from({ length: 30 }, () => ({ x: 0.5, y: 0.5, visibility: 0.9 }));
    goodSq[23] = { x: 0, y: 1, visibility: 0.9 };
    goodSq[25] = { x: 0, y: 0, visibility: 0.9 };
    goodSq[27] = { x: 0, y: -1, visibility: 0.9 };
    expect(evaluatePoseRep(goodSq, 'squats')?.isUp).toBe(true);
  });

  it('includes complete translation key parity across all 6 supported locales', () => {
    const enKeys = Object.keys(TRANSLATIONS.en).filter((k) => k !== 'rtl');
    for (const [locale, dict] of Object.entries(TRANSLATIONS)) {
      for (const key of enKeys) {
        expect(dict[key], `${locale} missing ${key}`).toBeTruthy();
      }
    }
  });

  it('normalizes meal entries and resolves home workout cues', () => {
    expect(normalizeMealEntry({ name: '  Oats  ', kcal: 420.4, pro: 32, carb: 56, fat: 7 }, '2026-12-15'))
      .toEqual({ name: 'Oats', kcal: 420, pro: 32, carb: 56, fat: 7, date: '2026-12-15' });
    expect(normalizeMealEntry({ name: '', kcal: 200 }, '2026-12-15')).toBeNull();
    expect(normalizeMealEntry({ name: 'Bad', kcal: -5 }, '2026-12-15')).toBeNull();

    const day1 = GOAL_WORKOUT_PLANS.recomp[0];
    const pres = getExercisePresentation(day1.gym[0], true, day1.home);
    expect(pres.name).toBe('Decline Pushups');
    expect(pres.note).toBe('Feet on chair for upper chest');
    expect(pres.sets).toBe('4 x 12');
    expect(isDurationExercise(day1.gym[3], day1.gym[3].sets)).toBe(true);
    expect(isDurationExercise(day1.gym[0], day1.gym[0].sets)).toBe(false);
  });
});
