import './styles/main.css';
import { createIcons, icons } from 'lucide';
import { escapeHtml, getTodayStr, normalizeUsername, sanitizeImportedState } from './lib/security.js';
import { calcTargets, kgToLbs, lbsToKg, cmToIn, inToCm, formatHeight } from './lib/macros.js';
import { computeNeverMissTwiceStreak } from './lib/streak.js';
import {
  isCloudConfigured, supabase, signInWithGoogleOAuth, sendEmailOtp, verifyEmailOtp, signOutCloud,
  fetchVerifiedSession, loadCloudState, saveCloudState, fetchActiveContests,
  fetchAnnouncement, fetchUserContestEntries, submitContestEntry, fetchAdminData,
  fetchHallOfFame, addHallOfFameEntry,
  createContest, updateContest, deleteContest, setContestActive,
  updateContestEntryStatus, updateHallOfFameEntry, deleteHallOfFameEntry,
  fetchGlobalFoods, saveGlobalFood, saveGlobalFoodsBulk, deleteGlobalFood,
  fetchWorkoutTemplates, saveWorkoutTemplate, saveWorkoutTemplatesBulk, deleteWorkoutTemplate, fetchAdminManagementReady,
  saveAnnouncement, updateCloudUsername
} from './lib/supabase.js';
import { initPoseLandmarker, evaluatePoseRep } from './lib/pose.js';
import { scanMealPhoto } from './lib/vision.js';
import { getQuietStatus, fireSmartNotification } from './lib/notifications.js';
import { registerPWA, promptInstallPWA } from './lib/pwa.js';
import { openAccessibleModal, closeAccessibleModal } from './lib/a11y.js';
import { t, TRANSLATIONS, SCIENCE_CARDS_ES } from './i18n/translations.js';
import { WORLD_FOODS, GOAL_WORKOUT_PLANS, SCIENCE_CARDS } from './data/catalog.js';

const STORAGE_KEY = 'apexsoma_prod_state_v1';
const GUEST_STORAGE_KEY = STORAGE_KEY;
const NOW = new Date();
let globalFoods = WORLD_FOODS;
let workoutPlans = GOAL_WORKOUT_PLANS;
let toastTimeout = null;

const DEFAULT_STATE = {
  theme: 'dark',
  dayType: 'training',
  eatingMode: 'standard',
  workoutEnv: 'gym',
  workoutGoal: 'recomp',
  activeWorkoutDay: 0,
  calYear: NOW.getFullYear(),
  calMonth: NOW.getMonth(),
  firstActivityDate: getTodayStr(NOW),
  profile: {
    name: 'Athlete',
    sex: 'male',
    age: 25,
    weight: 80.0,
    height: 175,
    targetWeight: 72.0,
    bodyType: 'endomorph',
    diet: 'all',
    trainingPref: 'hybrid',
    unitSystem: 'metric',
    language: 'en'
  },
  loggedMeals: [],
  checkins: [],
  calendarLogs: {},
  notifications: {
    enabled: true,
    officeDnd: true, officeStart: '09:00', officeEnd: '18:00',
    sleepDnd: true, sleepStart: '22:00', sleepEnd: '07:00'
  },
  dailyHabits: { water: false, steps: false, proteinFirst: false, sleep: false },
  habitsDate: getTodayStr(NOW),
  workoutDate: getTodayStr(NOW),
  exerciseLogs: {},
  completedExercises: {},
  swappedHomeSubs: {},
  soundEnabled: true
};

let state = loadState();
let progressChart = null;
let chartModulePromise = null;
let progressRenderVersion = 0;
let activeStorageKey = GUEST_STORAGE_KEY;
let cloudSession = { user: null, profile: null, isAdmin: false };
let profileInputUnits = state.profile.unitSystem;
let checkinInputUnits = state.profile.unitSystem;
let emailCodeSent = false;
let cloudSyncQueue = Promise.resolve();
let activeContests = [];
let myContestEntries = [];
let hallOfFameEntries = [];
let editingMealIndex = null;
let adminData = null;
let editingContestId = null;
let editingHallOfFameId = null;
let editingFoodId = null;
let editingWorkoutTemplateId = null;
let adminEntryPage = 0;
let previewCommunityAsGuest = false;
const ADMIN_ENTRY_PAGE_SIZE = 20;
let trackerMode = 'off';
let camStream = null;
let rafId = null;
let reps = 0;
let repDown = false;
let isoElapsed = 0;
let isoLastTs = 0;
let restTimerInterval = null;
let restTimerEndsAt = 0;
let restTimerSeconds = 60;

function resetDailyHabitsIfNeeded() {
  const today = getTodayStr();
  if (state.habitsDate !== today) {
    state.habitsDate = today;
    state.dailyHabits = { water: false, steps: false, proteinFirst: false, sleep: false };
  }
  if (state.workoutDate !== today) {
    state.workoutDate = today;
    state.completedExercises = {};
  }
}

resetDailyHabitsIfNeeded();

function loadStoredState(storageKey) {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    const restored = sanitizeImportedState(JSON.parse(raw), DEFAULT_STATE);
    localStorage.setItem(storageKey, JSON.stringify(restored));
    return restored;
  } catch (_) {}
  return null;
}

function loadState(storageKey = GUEST_STORAGE_KEY) {
  return loadStoredState(storageKey) || JSON.parse(JSON.stringify(DEFAULT_STATE));
}

function createUuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  if (!globalThis.crypto?.getRandomValues) throw new Error('Secure random IDs are unavailable in this browser.');
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function saveState() {
  resetDailyHabitsIfNeeded();
  if (cloudSession.user) {
    state.loggedMeals.forEach((meal) => { if (!meal.id) meal.id = createUuid(); });
  }
  try { localStorage.setItem(activeStorageKey, JSON.stringify(state)); } catch (_) {}
  if (!cloudSession.user) return true;

  const userId = cloudSession.user.id;
  const accountStorageKey = activeStorageKey;
  const revision = `${Date.now()}-${Math.random()}`;
  localStorage.setItem(`${accountStorageKey}:pending`, revision);
  const snapshot = JSON.parse(JSON.stringify(state));
  const username = cloudSession.profile?.username;
  cloudSyncQueue = cloudSyncQueue.then(async () => {
    if (!username) throw new Error('Your verified profile is not available for cloud sync.');
    await saveCloudState(userId, username, snapshot, getTodayStr());
    if (localStorage.getItem(`${accountStorageKey}:pending`) === revision) {
      localStorage.removeItem(`${accountStorageKey}:pending`);
    }
    return true;
  }).catch((err) => {
    toast(`Cloud sync failed: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    return false;
  });
  return cloudSyncQueue;
}

function toast(msg) {
  const el = document.getElementById('toast');
  const txt = document.getElementById('toast-msg');
  if (!el || !txt) return;
  txt.textContent = localizeToast(msg);
  document.getElementById('toast-action')?.classList.add('hidden');
  el.classList.remove('hidden');
  el.classList.add('flex');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => { el.classList.add('hidden'); el.classList.remove('flex'); }, 3200);
}

function toastWithAction(msg, label, onAction) {
  const el = document.getElementById('toast');
  const txt = document.getElementById('toast-msg');
  const action = document.getElementById('toast-action');
  if (!el || !txt || !action) return;
  txt.textContent = localizeToast(msg);
  action.textContent = label === 'Undo' ? t(state.profile.language, 'undo') : label;
  action.classList.remove('hidden');
  action.onclick = () => {
    clearTimeout(toastTimeout);
    action.classList.add('hidden');
    onAction();
    el.classList.add('hidden');
    el.classList.remove('flex');
  };
  el.classList.remove('hidden');
  el.classList.add('flex');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    el.classList.add('hidden');
    el.classList.remove('flex');
    action.classList.add('hidden');
  }, 5000);
}

function localizeToast(message) {
  if (state.profile.language !== 'es') return message;
  const exact = {
    'Rest timer complete.': 'Temporizador de descanso finalizado.',
    'Meal updated.': 'Comida actualizada.',
    "Today's meals cleared.": 'Se borraron las comidas de hoy.',
    "Today's check-in saved.": 'Medidas de hoy guardadas.',
    'Workout logged for today.': 'Entrenamiento de hoy registrado.',
    'Account details and settings saved!': '¡Datos de la cuenta y ajustes guardados!',
    '6-digit OTP sent to your email!': '¡Código de 6 dígitos enviado a tu correo!',
    'Signed in via verified Email OTP!': '¡Sesión iniciada con el código verificado!',
    'Signed out.': 'Sesión cerrada.',
    'Choose a matching meal before logging.': t('es', 'no_matching_meal_log'),
    'Enter valid check-in measurements.': 'Introduce medidas válidas.',
    'Check-in values are outside the supported range.': 'Las medidas están fuera del rango permitido.',
    'Enter a valid load or rep count.': 'Introduce una carga o cantidad de repeticiones válida.',
    'Undo': 'Deshacer'
  };
  if (exact[message]) return exact[message];
  if (message.startsWith('Logged ')) return `Registrado: ${message.slice(7)}`;
  if (message.startsWith('Enter a meal name')) return 'Introduce un nombre de comida y valores nutricionales válidos.';
  if (message.startsWith('Enter valid check-in')) return 'Introduce medidas válidas.';
  return message;
}

function applyTheme() {
  const isLight = state.theme === 'light';
  document.documentElement.classList.toggle('light', isLight);
  document.documentElement.classList.toggle('dark', !isLight);
}

function applyI18n() {
  const lang = state.profile.language || 'en';
  const dict = TRANSLATIONS[lang] || TRANSLATIONS.en;
  document.documentElement.lang = lang;
  document.documentElement.dir = dict.rtl ? 'rtl' : 'ltr';
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    el.textContent = t(lang, key, { name: state.profile.name || 'Athlete' });
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    el.setAttribute('placeholder', t(lang, el.getAttribute('data-i18n-placeholder')));
  });
  document.querySelectorAll('[data-i18n-aria-label]').forEach((el) => {
    el.setAttribute('aria-label', t(lang, el.getAttribute('data-i18n-aria-label')));
  });
}

function renderDashboard() {
  const u = state.profile.unitSystem;
  const uLbl = u === 'imperial' ? 'lbs' : 'kg';
  const wDisp = u === 'imperial' ? kgToLbs(state.profile.weight) : state.profile.weight.toFixed(1);
  const tDisp = u === 'imperial' ? kgToLbs(state.profile.targetWeight) : state.profile.targetWeight.toFixed(1);
  const { currentStreak } = computeNeverMissTwiceStreak(state.calendarLogs);

  document.getElementById('stat-current-weight').textContent = `${wDisp} ${uLbl}`;
  document.getElementById('stat-target-weight').textContent = `${tDisp} ${uLbl}`;
  document.getElementById('stat-height-badge').textContent = formatHeight(state.profile.height, u);
  document.getElementById('stat-streak').textContent = `${currentStreak}d`;

  const targets = calcTargets(state.profile, state.dayType, state.eatingMode);
  const today = getTodayStr();
  const logged = state.loggedMeals.filter((m) => m.date === today).reduce((a, m) => ({
    kcal: a.kcal + (Number(m.kcal) || 0),
    pro: a.pro + (Number(m.pro) || 0),
    carb: a.carb + (Number(m.carb) || 0),
    fat: a.fat + (Number(m.fat) || 0)
  }), { kcal: 0, pro: 0, carb: 0, fat: 0 });

  document.getElementById('dash-kcal').textContent = `${logged.kcal} / ${targets.kcal} kcal`;
  document.getElementById('dash-pro').textContent = `${logged.pro} / ${targets.pro}g`;
  document.getElementById('dash-carb').textContent = `${logged.carb} / ${targets.carb}g`;
  document.getElementById('dash-fat').textContent = `${logged.fat} / ${targets.fat}g`;

  document.querySelectorAll('#day-type-toggle [data-daytype]').forEach((button) => {
    button.classList.toggle('bg-ember', button.dataset.daytype === state.dayType);
    button.classList.toggle('text-white', button.dataset.daytype === state.dayType);
    button.classList.toggle('text-slate-400', button.dataset.daytype !== state.dayType);
  });
  document.querySelectorAll('#eating-mode-cards [data-mode]').forEach((button) => {
    const active = button.dataset.mode === state.eatingMode;
    button.classList.toggle('border-ember', active);
    button.classList.toggle('border-borderc', !active);
    button.classList.toggle('bg-ember/10', active);
  });
  const completedHabits = Object.values(state.dailyHabits).filter(Boolean).length;
  document.getElementById('habit-score').textContent = `${completedHabits} / 4`;
  const guidanceKey = {
    standard: 'standard_guidance',
    lowappetite: 'low_appetite_guidance',
    recovery: 'recovery_guidance'
  }[state.eatingMode] || 'standard_guidance';
  document.getElementById('adaptive-mode-guidance').textContent = t(state.profile.language, guidanceKey);
  document.querySelectorAll('#daily-habits-grid [data-habit]').forEach((button) => {
    const done = Boolean(state.dailyHabits[button.dataset.habit]);
    button.setAttribute('aria-pressed', String(done));
    button.querySelector('.habit-state').textContent = done ? '✓' : '○';
    button.classList.toggle('border-mint/50', done);
    button.classList.toggle('bg-mint/15', done);
    button.classList.toggle('border-borderc', !done);
  });
}

function sanitizeWorkoutExercise(exercise) {
  if (!exercise || typeof exercise !== 'object'
      || !/^[a-zA-Z0-9_-]{1,60}$/.test(String(exercise.id || ''))
      || !String(exercise.name || '').trim()
      || !String(exercise.sets || '').trim()
      || !String(exercise.note || '').trim()) {
    throw new Error('Workout templates need exercise id, name, sets, and coaching note fields.');
  }
  return {
    id: String(exercise.id).slice(0, 60),
    name: String(exercise.name).trim().slice(0, 100),
    sets: String(exercise.sets).trim().slice(0, 60),
    note: String(exercise.note).trim().slice(0, 240),
    ...(exercise.homeSub ? { homeSub: String(exercise.homeSub).trim().slice(0, 120) } : {}),
    ...(exercise.homeNote ? { homeNote: String(exercise.homeNote).trim().slice(0, 240) } : {}),
    ...(exercise.homeSets ? { homeSets: String(exercise.homeSets).trim().slice(0, 60) } : {}),
    ...(exercise.type === 'duration' ? { type: 'duration' } : {})
  };
}

function applyWorkoutTemplates(templates) {
  const updatedPlans = Object.fromEntries(
    Object.entries(GOAL_WORKOUT_PLANS).map(([goal, days]) => [goal, [...days]])
  );
  for (const template of templates) {
    if (!Object.hasOwn(GOAL_WORKOUT_PLANS, template.goal)
        || !Number.isInteger(template.day_index) || template.day_index < 0 || template.day_index > 30) continue;
    const days = [...(updatedPlans[template.goal] || [])];
    if (!template.active) {
      days[template.day_index] = null;
      updatedPlans[template.goal] = days;
      continue;
    }
    if (!Array.isArray(template.gym_exercises) || !Array.isArray(template.home_exercises)) {
      throw new Error(`Workout template "${template.title}" has invalid exercise lists.`);
    }
    const gym = template.gym_exercises.map(sanitizeWorkoutExercise);
    const home = template.home_exercises.map(sanitizeWorkoutExercise);
    days[template.day_index] = {
      day: `Day ${template.day_index + 1}`,
      title: String(template.title || '').slice(0, 100),
      focus: String(template.focus || '').slice(0, 240),
      gym,
      home
    };
    updatedPlans[template.goal] = days;
  }
  for (const goal of Object.keys(updatedPlans)) {
    updatedPlans[goal] = updatedPlans[goal].filter(Boolean);
  }
  workoutPlans = updatedPlans;
}

async function loadRemoteCatalogs() {
  if (!isCloudConfigured) return;
  try {
    const foods = await fetchGlobalFoods();
    globalFoods = foods.length
      ? foods.map((food) => ({
          id: food.id,
          name: food.name,
          cuisine: food.cuisine,
          kcal: Number(food.kcal),
          pro: Number(food.protein_g),
          carb: Number(food.carbs_g),
          fat: Number(food.fat_g)
        }))
      : WORLD_FOODS;
    if (await fetchAdminManagementReady()) {
      const templates = await fetchWorkoutTemplates();
      if (templates.length) applyWorkoutTemplates(templates);
      else workoutPlans = GOAL_WORKOUT_PLANS;
    }
    renderNutrition();
    renderWorkouts();
  } catch (err) {
    toast(`Catalog data could not be loaded: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
}

function renderNutrition() {
  const sel = document.getElementById('world-food-select');
  const search = document.getElementById('food-search')?.value.trim().toLowerCase() || '';
  const cuisineFilter = document.getElementById('food-cuisine-filter');
  const selectedCuisine = cuisineFilter?.value || 'all';
  if (cuisineFilter) {
    const cuisines = [...new Set(globalFoods.map((food) => food.cuisine))].sort();
    cuisineFilter.innerHTML = `<option value="all">${escapeHtml(t(state.profile.language, 'all_cuisines'))}</option>${cuisines.map((cuisine) =>
      `<option value="${escapeHtml(cuisine)}">${escapeHtml(cuisine)}</option>`
    ).join('')}`;
    cuisineFilter.value = cuisines.includes(selectedCuisine) ? selectedCuisine : 'all';
  }
  const previousSelection = sel.value;
  const visibleFoods = globalFoods
    .map((food, index) => ({ food, index }))
    .filter(({ food }) => (selectedCuisine === 'all' || food.cuisine === selectedCuisine)
      && (!search || `${food.name} ${food.cuisine}`.toLowerCase().includes(search)));
  sel.innerHTML = visibleFoods.map(({ food, index }) =>
    `<option value="${index}">${escapeHtml(`[${food.cuisine}] ${food.name} (${food.kcal} kcal, ${food.pro}g P)`)}</option>`
  ).join('');
  if (visibleFoods.some(({ index }) => String(index) === previousSelection)) sel.value = previousSelection;
  if (!visibleFoods.length) sel.innerHTML = `<option value="">${escapeHtml(t(state.profile.language, 'no_meal_matches'))}</option>`;

  const list = document.getElementById('logged-meals-list');
  const todayMeals = state.loggedMeals
    .map((meal, index) => ({ meal, index }))
    .filter(({ meal }) => meal.date === getTodayStr());
  list.innerHTML = todayMeals.length ? todayMeals.map(({ meal: m, index }) => `
    <span class="inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-borderc bg-surface px-2.5 py-1 text-xs">
      <span>${escapeHtml(m.name)} (${Number(m.kcal)} kcal · P ${Number(m.pro)}g · C ${Number(m.carb)}g · F ${Number(m.fat)}g)</span>
      <button type="button" data-edit-meal="${index}" class="font-semibold text-skyc">Edit</button>
      <button type="button" data-rm-meal="${index}" aria-label="Remove ${escapeHtml(m.name)}" class="text-rosec font-bold">&times;</button>
    </span>
  `).join('') : `<span class="text-slate-400">${escapeHtml(t(state.profile.language, 'no_meals_today'))} ${escapeHtml(t(state.profile.language, cloudSession.user ? 'synced_meals' : 'guest_meals'))}</span>`;

  const today = getTodayStr();
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 7);
  const cutoffKey = getTodayStr(cutoff);
  const archived = state.loggedMeals.filter((meal) => meal.date < today && meal.date >= cutoffKey);
  const historyEl = document.getElementById('meal-history-strip');
  if (historyEl) {
    const byDate = archived.reduce((days, meal) => {
      days[meal.date] = (days[meal.date] || 0) + (Number(meal.kcal) || 0);
      return days;
    }, {});
    historyEl.textContent = Object.keys(byDate).sort().reverse().map((date) => `${date}: ${byDate[date]} kcal`).join(' · ')
      || t(state.profile.language, 'no_previous_meals');
  }
}

function getExercisePresentation(exercise, substituted, homeList = []) {
  if (!substituted || !exercise.homeSub) {
    return { name: exercise.name, note: exercise.note, sets: exercise.sets };
  }
  const match = exercise.homeSub.match(/^(.+?)\s*\(([^()]*)\)\s*$/);
  const subName = (match ? match[1] : exercise.homeSub).trim();
  const matchedHome = homeList.find((item) => item.name.trim().toLowerCase() === subName.toLowerCase());
  return {
    name: subName,
    note: exercise.homeNote || matchedHome?.note || 'Use a stable setup and controlled movement.',
    sets: exercise.homeSets || (match ? match[2] : matchedHome?.sets || exercise.sets)
  };
}

function isDurationExercise(exercise, sets) {
  return exercise.type === 'duration' || /\b\d+(?:\.\d+)?\s*min(?:ute)?s?\b/i.test(sets);
}

function renderWorkouts() {
  const plan = workoutPlans[state.workoutGoal] || workoutPlans.recomp;
  if (!plan.length) {
    document.getElementById('workout-day-selector').innerHTML = '';
    document.getElementById('active-workout-title').textContent = 'Workout';
    document.getElementById('active-workout-focus').textContent = 'No active workout days are configured for this goal.';
    document.getElementById('exercise-list').innerHTML = '<p class="text-xs text-slate-400">No active workout days are available right now.</p>';
    document.getElementById('workout-completion-text').textContent = t(state.profile.language, 'exercise_completion', { done: 0, total: 0 });
    return;
  }
  if (!plan[state.activeWorkoutDay]) state.activeWorkoutDay = 0;
  const day = plan[state.activeWorkoutDay] || plan[0];
  const isGym = state.workoutEnv === 'gym' && state.profile.trainingPref !== 'home_only';
  const list = isGym ? day.gym : day.home;
  document.getElementById('workout-day-selector').innerHTML = plan.map((item, index) => `
    <button type="button" data-wday="${index}" aria-pressed="${index === state.activeWorkoutDay}"
      class="rounded-lg border px-3 py-2 text-xs font-semibold ${index === state.activeWorkoutDay ? 'border-ember bg-ember/15 text-white' : 'border-borderc bg-obsidian/60 text-slate-300'}">
      ${escapeHtml(item.day)} · ${escapeHtml(item.title)}
    </button>
  `).join('');
  document.getElementById('active-workout-title').textContent = `${day.day}: ${day.title}`;
  document.getElementById('active-workout-focus').textContent = day.focus;
  let doneCount = 0;
  document.getElementById('exercise-list').innerHTML = list.map((ex) => {
    const done = Boolean(state.completedExercises[ex.id]);
    const substituted = isGym && ex.homeSub && state.swappedHomeSubs[ex.id];
    const presentation = getExercisePresentation(ex, substituted, day.home);
    const durationBased = isDurationExercise(ex, presentation.sets);
    if (done) doneCount += 1;
    const log = state.exerciseLogs[ex.id] || {};
    const displayedLoad = log.weight === null || log.weight === undefined
      ? ''
      : state.profile.unitSystem === 'imperial' ? kgToLbs(log.weight) : log.weight;
    const loadUnit = state.profile.unitSystem === 'imperial' ? 'lbs' : 'kg';
    const loadMax = state.profile.unitSystem === 'imperial' ? 1100 : 500;
    return `
    <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border ${done ? 'border-mint/50 bg-mint/10' : 'border-borderc bg-obsidian/70'} p-3.5">
      <div>
        <div class="flex items-center gap-2">
          <button type="button" data-ex="${escapeHtml(ex.id)}" aria-label="${escapeHtml(t(state.profile.language, done ? 'mark_incomplete' : 'mark_complete'))}: ${escapeHtml(presentation.name)}" aria-pressed="${done}" class="rounded border border-borderc px-2 py-1 text-xs ${done ? 'text-mint' : 'text-slate-300'}">${done ? t(state.profile.language, 'done') : t(state.profile.language, 'mark_complete')}</button>
          <span class="text-sm font-bold text-white">${escapeHtml(presentation.name)}</span>
        </div>
        <div class="text-xs text-slate-400">${escapeHtml(presentation.note)}${ex.homeSub && !substituted ? ` &bull; Home Sub: ${escapeHtml(ex.homeSub)}` : ''}</div>
      </div>
      <div class="flex flex-wrap items-center gap-1.5">
        ${isGym && ex.homeSub ? `<button type="button" data-swap="${escapeHtml(ex.id)}" aria-label="${escapeHtml(t(state.profile.language, substituted ? 'use_gym' : 'use_home'))} ${escapeHtml(t(state.profile.language, 'for_exercise'))} ${escapeHtml(substituted ? presentation.name : ex.name)}" class="rounded-lg border border-borderc px-2 py-1 text-[10px] font-semibold text-skyc">${substituted ? t(state.profile.language, 'use_gym') : t(state.profile.language, 'use_home')}</button>` : ''}
        ${durationBased ? '' : `
          <label class="sr-only" for="log-weight-${escapeHtml(ex.id)}">${escapeHtml(t(state.profile.language, 'load_for'))} ${escapeHtml(presentation.name)}</label>
          <input id="log-weight-${escapeHtml(ex.id)}" type="number" inputmode="decimal" min="0" max="${loadMax}" step="0.5" placeholder="${loadUnit}" value="${escapeHtml(displayedLoad)}" data-log-field="weight" data-log-ex="${escapeHtml(ex.id)}" class="w-16 rounded-lg border border-borderc bg-obsidian px-2 py-1 text-center text-xs text-white" />
          <label class="sr-only" for="log-reps-${escapeHtml(ex.id)}">${escapeHtml(t(state.profile.language, 'reps_for'))} ${escapeHtml(presentation.name)}</label>
          <input id="log-reps-${escapeHtml(ex.id)}" type="number" inputmode="numeric" min="0" max="1000" step="1" placeholder="${escapeHtml(t(state.profile.language, 'reps_placeholder'))}" value="${escapeHtml(log.reps ?? '')}" data-log-field="reps" data-log-ex="${escapeHtml(ex.id)}" class="w-16 rounded-lg border border-borderc bg-obsidian px-2 py-1 text-center text-xs text-white" />
        `}
        <span class="rounded-lg bg-surface px-2.5 py-1 text-xs font-semibold text-skyc">${escapeHtml(presentation.sets)}</span>
      </div>
    </div>
  `}).join('');
  document.getElementById('workout-completion-text').textContent = t(state.profile.language, 'exercise_completion', { done: doneCount, total: list.length });
}

function convertCheckinInputs(fromUnits, toUnits) {
  if (fromUnits === toUnits) return;
  const weight = document.getElementById('checkin-weight');
  const waist = document.getElementById('checkin-waist');
  if (weight.value !== '' && Number.isFinite(Number(weight.value))) {
    weight.value = fromUnits === 'metric' ? kgToLbs(weight.value) : lbsToKg(weight.value);
  }
  if (waist.value !== '' && Number.isFinite(Number(waist.value))) {
    waist.value = fromUnits === 'metric' ? cmToIn(waist.value) : inToCm(waist.value);
  }
  checkinInputUnits = toUnits;
}

async function renderProgress() {
  const history = document.getElementById('checkin-history');
  const sorted = [...state.checkins].sort((a, b) => a.date.localeCompare(b.date));
  const u = state.profile.unitSystem;
  convertCheckinInputs(checkinInputUnits, u);
  const weightLabel = `${t(state.profile.language, 'checkin_weight')} (${u === 'imperial' ? 'lbs' : 'kg'})`;
  const waistLabel = `${t(state.profile.language, 'checkin_waist')} (${u === 'imperial' ? 'in' : 'cm'})`;
  document.getElementById('checkin-weight-label').textContent = weightLabel;
  document.getElementById('checkin-waist-label').textContent = waistLabel;
  document.getElementById('checkin-weight').min = u === 'imperial' ? '66' : '30';
  document.getElementById('checkin-weight').max = u === 'imperial' ? '661' : '300';
  document.getElementById('checkin-waist').min = u === 'imperial' ? '18' : '45';
  document.getElementById('checkin-waist').max = u === 'imperial' ? '79' : '200';
  document.getElementById('checkin-weight').step = '0.1';
  document.getElementById('checkin-waist').step = '0.1';
  history.innerHTML = sorted.length ? sorted.slice(-12).reverse().map((entry) => {
    const weight = u === 'imperial' ? kgToLbs(entry.weight) : Number(entry.weight).toFixed(1);
    const waist = entry.waist ? (u === 'imperial' ? (entry.waist / 2.54).toFixed(1) : Number(entry.waist).toFixed(1)) : null;
    return `<div class="flex justify-between rounded-lg bg-obsidian/60 px-3 py-2"><span>${escapeHtml(entry.date)}</span><strong>${weight} ${u === 'imperial' ? 'lbs' : 'kg'}${waist ? ` · ${waist} ${u === 'imperial' ? 'in' : 'cm'} waist` : ''}</strong></div>`;
  }).join('') : `<p class="text-slate-400">${escapeHtml(t(state.profile.language, 'no_checkins'))}</p>`;

  const canvas = document.getElementById('progress-chart');
  if (!canvas) return;
  const renderVersion = ++progressRenderVersion;
  try {
    if (!chartModulePromise) chartModulePromise = import('chart.js/auto');
    const { default: Chart } = await chartModulePromise;
    if (renderVersion !== progressRenderVersion || canvas !== document.getElementById('progress-chart')) return;
  const lastWeight = sorted.length ? sorted[sorted.length - 1].weight : state.profile.weight;
  const labels = sorted.length ? sorted.map((entry) => entry.date) : [getTodayStr()];
  const loggedWeights = sorted.length ? sorted.map((entry) => u === 'imperial' ? kgToLbs(entry.weight) : entry.weight) : [u === 'imperial' ? kgToLbs(lastWeight) : lastWeight];
  const projectedLabels = Array.from({ length: 12 }, (_, index) =>
    t(state.profile.language, 'week_plus', { week: index + 1 }));
  const target = u === 'imperial' ? kgToLbs(state.profile.targetWeight) : state.profile.targetWeight;
  const start = u === 'imperial' ? kgToLbs(lastWeight) : lastWeight;
  const projection = Array.from({ length: 12 }, (_, index) => Number((start + ((target - start) * ((index + 1) / 12))).toFixed(1)));
  const chartLabels = [...labels, ...projectedLabels];
  const loggedData = [...loggedWeights, ...Array(12).fill(null)];
  const projectionData = [...Array(Math.max(0, labels.length - 1)).fill(null), start, ...projection];
  if (progressChart) progressChart.destroy();
  progressChart = new Chart(canvas, {
    type: 'line',
    data: {
      labels: chartLabels,
      datasets: [
        { label: t(state.profile.language, 'chart_logged_weight'), data: loggedData, borderColor: '#10B981', backgroundColor: '#10B981', pointRadius: 3, spanGaps: false },
        { label: t(state.profile.language, 'chart_projection'), data: projectionData, borderColor: '#F97316', borderDash: [5, 5], pointRadius: 0, spanGaps: false },
        { label: t(state.profile.language, 'chart_target'), data: Array(chartLabels.length).fill(target), borderColor: '#94A3B8', borderDash: [2, 4], pointRadius: 0 }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: { x: { ticks: { color: '#94A3B8', maxTicksLimit: 8 } }, y: { ticks: { color: '#94A3B8' } } },
      plugins: { legend: { labels: { color: '#CBD5E1' } } }
    }
  });
  } catch (err) {
    toast(`Progress chart could not load: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
}

function renderCalendarAndScience() {
  const year = state.calYear;
  const month = state.calMonth;
  const todayStr = getTodayStr();
  const lang = state.profile.language || 'en';
  const locale = { en: 'en-US', es: 'es-ES', hi: 'hi-IN', fr: 'fr-FR', de: 'de-DE', ar: 'ar' }[lang] || 'en-US';
  const monthName = new Intl.DateTimeFormat(locale, { month: 'long' }).format(new Date(year, month, 1));
  document.getElementById('cal-month-label').textContent = `${monthName} ${year}`;

  const firstDay = new Date(year, month, 1).getDay();
  const days = new Date(year, month + 1, 0).getDate();
  document.getElementById('calendar-weekdays').innerHTML = Array.from({ length: 7 }, (_, index) =>
    new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(new Date(2023, 0, index + 1)))
    .map((day) => `<span class="py-1 text-center text-[10px] font-semibold text-slate-400">${escapeHtml(day)}</span>`)
    .join('');
  let html = '';
  for (let b = 0; b < firstDay; b++) html += '<div class="h-10"></div>';
  for (let d = 1; d <= days; d++) {
    const key = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const isToday = key === todayStr;
    const st = state.calendarLogs[key] || '';
      const badge = st ? t(state.profile.language, `calendar_${st}`)
        : (key < todayStr && key >= (state.firstActivityDate || todayStr) ? t(state.profile.language, 'calendar_missed') : '');
    const cls = st === 'gym' ? 'border-ember bg-ember/20 text-white'
      : st === 'home' ? 'border-skyc bg-skyc/20 text-white'
      : st === 'rest' ? 'border-mint bg-mint/15 text-white'
      : isToday ? 'border-ember ring-2 ring-ember/50 text-white' : 'border-borderc bg-obsidian/60 text-slate-500';
    const fullDate = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(year, month, d));
    const statusLabel = badge || 'Not logged';
    html += `<button type="button" data-caldate="${key}" aria-label="${escapeHtml(`${fullDate}: ${statusLabel}`)}" class="cal-day-btn flex h-11 flex-col items-center justify-center rounded-xl border text-xs font-bold ${cls}"><span>${d}</span><span class="text-[9px]">${badge}</span></button>`;
  }
  document.getElementById('calendar-grid').innerHTML = html;

  const bodyTypeCards = SCIENCE_CARDS[state.profile.bodyType] || SCIENCE_CARDS.endomorph;
  const difference = Number(state.profile.targetWeight) - Number(state.profile.weight);
  const direction = difference < -0.5 ? 'cut' : difference > 0.5 ? 'surplus' : 'maintain';
  let cards = bodyTypeCards;
  if (direction !== 'surplus') {
    cards = bodyTypeCards.filter((card) => !/surplus|hardgainer/i.test(`${card.title} ${card.body}`));
  }
  if (direction !== 'surplus' && cards.length < 3) {
    cards = [...cards, ...SCIENCE_CARDS.endomorph.filter((card) => !cards.includes(card))].slice(0, 3);
  }
  document.getElementById('science-cards-grid').innerHTML = cards.map((card) => {
    const localized = state.profile.language === 'es' ? SCIENCE_CARDS_ES[card.title] : null;
    return `
      <div class="glass-card rounded-2xl p-4 space-y-2 text-xs">
        <div class="font-bold text-white">${escapeHtml(localized?.title || card.title)}</div>
        <p class="text-slate-300 leading-relaxed">${escapeHtml(localized?.body || card.body)}</p>
        <a href="${escapeHtml(card.url)}" target="_blank" rel="noopener noreferrer" class="inline-block font-semibold text-skyc hover:underline">${escapeHtml(t(state.profile.language, 'source'))}: ${escapeHtml(card.label)} &rarr;</a>
      </div>
    `;
  }).join('');
}

function renderAuthAndAdmin() {
  const badge = document.getElementById('auth-status-label');
  const adminBtn = document.getElementById('nav-admin-btn');
  const adminNavGroup = document.getElementById('admin-nav-group');
  document.getElementById('account-role-badge').classList.toggle('hidden', !cloudSession.isAdmin);
  const signOutButton = document.getElementById('btn-signout');
  const otpForm = document.getElementById('otp-form');
  const googleButton = document.getElementById('btn-google-oauth');
  document.getElementById('auth-modal-title').textContent = t(state.profile.language, cloudSession.user ? 'auth_account' : 'auth_title');
  document.getElementById('auth-modal-description').textContent = cloudSession.user
    ? t(state.profile.language, 'auth_account_description')
    : t(state.profile.language, 'auth_description');
  signOutButton.classList.toggle('hidden', !cloudSession.user);
  otpForm.classList.toggle('hidden', Boolean(cloudSession.user));
  googleButton.classList.toggle('hidden', Boolean(cloudSession.user));
  if (cloudSession.user) {
    badge.textContent = cloudSession.profile?.username ? `@${cloudSession.profile.username}` : 'Synced';
  } else {
    badge.textContent = t(state.profile.language, 'btn_signin');
  }
  const syncCopy = document.getElementById('hero-sync-copy');
  if (syncCopy) {
    syncCopy.textContent = t(state.profile.language, cloudSession.user ? 'sync_copy_signed_in' : 'sync_copy');
  }
  adminBtn.classList.toggle('hidden', !cloudSession.isAdmin);
  adminNavGroup.classList.toggle('hidden', !cloudSession.isAdmin);
}

function renderAll() {
  applyTheme();
  applyI18n();
  renderDashboard();
  renderNutrition();
  renderWorkouts();
  if (!document.getElementById('tab-science').classList.contains('hidden')) renderProgress();
  renderCalendarAndScience();
  renderContests();
  renderHallOfFame();
  renderAnnouncement();
  renderAuthAndAdmin();
  createIcons({ icons });
}

function renderContests() {
  const container = document.getElementById('contests-list');
  if (!container) return;
  const card = document.getElementById('community-challenges-card');
  card?.classList.toggle('hidden', previewCommunityAsGuest || !cloudSession.user || !activeContests.length);
  if (!isCloudConfigured) {
    container.innerHTML = '<p class="text-xs text-slate-400">Connect Supabase to load challenges.</p>';
    return;
  }
  if (!activeContests.length) {
    container.innerHTML = '<p class="text-xs text-slate-400">No active challenges right now.</p>';
    return;
  }
  container.innerHTML = activeContests.map((contest) => {
    const entered = myContestEntries.some((entry) => entry.contest_id === contest.id);
    return `
      <article class="rounded-xl border border-borderc bg-obsidian/60 p-4">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 class="font-bold text-white">${escapeHtml(contest.title)}</h3>
            <p class="mt-1 text-xs text-slate-300">${escapeHtml(contest.description)}</p>
            <p class="mt-2 text-xs font-semibold text-mint">${escapeHtml(contest.reward)}</p>
          </div>
          <span class="rounded-lg border border-borderc px-2 py-1 text-[10px] text-slate-400">${entered ? 'Entry submitted' : 'Open'}</span>
        </div>
        ${entered ? '' : `
          <form data-contest-entry="${escapeHtml(contest.id)}" class="mt-3 flex flex-col gap-2 sm:flex-row">
            <input name="detail" maxlength="500" required placeholder="Share your challenge entry (max 500 characters)" aria-label="Challenge entry" class="min-w-0 flex-1 rounded-lg border border-borderc bg-surface px-3 py-2 text-xs text-white" />
            <button type="submit" class="rounded-lg bg-ember px-4 py-2 text-xs font-bold text-white">Join challenge</button>
          </form>
        `}
      </article>
    `;
  }).join('');
}

function renderAnnouncement(value) {
  const banner = document.getElementById('announcement-banner');
  if (!banner) return;
  const announcement = value || { enabled: false, text: '' };
  banner.textContent = announcement.text || '';
  banner.classList.toggle('hidden', !announcement.enabled || !announcement.text);
}

async function loadContests() {
  if (!isCloudConfigured) {
    activeContests = [];
    myContestEntries = [];
    renderContests();
    return;
  }
  try {
    const [contests, entries] = await Promise.all([
      fetchActiveContests(),
      cloudSession.user ? fetchUserContestEntries(cloudSession.user.id) : Promise.resolve([])
    ]);
    activeContests = contests;
    myContestEntries = entries;
    renderContests();
  } catch (err) {
    toast(`Could not load challenges: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
}

async function loadAnnouncement() {
  if (!isCloudConfigured) return;
  try {
    renderAnnouncement(await fetchAnnouncement());
  } catch (err) {
    toast(`Could not load announcement: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
}

function renderHallOfFame() {
  const container = document.getElementById('hall-of-fame-list');
  if (!container) return;
  const card = document.getElementById('community-hof-card');
  card?.classList.toggle('hidden', previewCommunityAsGuest || !cloudSession.user || !hallOfFameEntries.length);
  if (!isCloudConfigured) {
    container.innerHTML = '<p class="text-xs text-slate-400">Connect Supabase to load community recognitions.</p>';
    return;
  }
  container.innerHTML = hallOfFameEntries.length ? hallOfFameEntries.map((entry) => `
    <article class="rounded-xl border border-borderc bg-obsidian/60 p-4">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <h3 class="font-bold text-white">${escapeHtml(entry.display_name)}</h3>
        <span class="text-xs font-semibold text-skyc">@${escapeHtml(entry.username)}</span>
      </div>
      <p class="mt-1 text-xs font-semibold text-amberc">${escapeHtml(entry.category)}</p>
      <p class="mt-1 text-xs text-slate-300">${escapeHtml(entry.credit)}</p>
    </article>
  `).join('') : '<p class="text-xs text-slate-400">No community recognitions have been added yet.</p>';
}

async function loadHallOfFame() {
  if (!isCloudConfigured) {
    hallOfFameEntries = [];
    renderHallOfFame();
    return;
  }
  try {
    hallOfFameEntries = await fetchHallOfFame();
    renderHallOfFame();
  } catch (err) {
    toast(`Could not load community recognitions: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
}

function isContestOpenNow(contest, now = Date.now()) {
  return Boolean(contest.active)
    && (!contest.starts_at || Date.parse(contest.starts_at) <= now)
    && (!contest.ends_at || Date.parse(contest.ends_at) > now);
}

function formatAdminDate(value) {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? date.toLocaleString() : 'Not set';
}

function adminAuditLine(item) {
  const updatedBy = item.updated_by
    ? `@${adminData?.actors?.[item.updated_by] || item.updated_by.slice(0, 8)}`
    : 'system';
  const actor = ` · updated by ${updatedBy}`;
  return `Created ${formatAdminDate(item.created_at)} · updated ${formatAdminDate(item.updated_at)}${actor}`;
}

function getFilteredAdminEntries() {
  if (!adminData) return [];
  const challengeId = document.getElementById('admin-entry-challenge').value;
  const status = document.getElementById('admin-entry-status').value;
  const search = document.getElementById('admin-entry-search').value.trim().replace(/^@/, '').toLowerCase();
  return adminData.entries.filter((entry) =>
    (challengeId === 'all' || entry.contest_id === challengeId)
    && (status === 'all' || (entry.status || 'pending') === status)
    && (!search || entry.username.toLowerCase().includes(search)));
}

function renderAdminEntries() {
  if (!adminData) return;
  const challengeFilter = document.getElementById('admin-entry-challenge');
  const selectedChallenge = challengeFilter.value || 'all';
  challengeFilter.innerHTML = `<option value="all">All challenges</option>${adminData.contests.map((contest) =>
    `<option value="${escapeHtml(contest.id)}">${escapeHtml(contest.title)}</option>`).join('')}`;
  challengeFilter.value = adminData.contests.some((contest) => contest.id === selectedChallenge) ? selectedChallenge : 'all';

  const filtered = getFilteredAdminEntries();
  const pageCount = Math.max(1, Math.ceil(filtered.length / ADMIN_ENTRY_PAGE_SIZE));
  adminEntryPage = Math.min(adminEntryPage, pageCount - 1);
  const pageEntries = filtered.slice(adminEntryPage * ADMIN_ENTRY_PAGE_SIZE, (adminEntryPage + 1) * ADMIN_ENTRY_PAGE_SIZE);
  const contestNames = new Map(adminData.contests.map((contest) => [contest.id, contest.title]));
  document.getElementById('admin-contest-entries').innerHTML = pageEntries.length ? pageEntries.map((entry) => {
    const status = ['pending', 'verified', 'winner', 'flagged'].includes(entry.status) ? entry.status : 'pending';
    return `
      <article class="rounded-xl border border-borderc bg-obsidian/60 p-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="font-semibold text-white">${escapeHtml(contestNames.get(entry.contest_id) || 'Challenge')} · @${escapeHtml(entry.username)}</div>
          <select data-entry-status="${escapeHtml(entry.id)}" aria-label="Entry status for @${escapeHtml(entry.username)}" class="rounded-lg border border-borderc bg-obsidian px-2 py-1 text-[10px] text-white">
            ${['pending', 'verified', 'winner', 'flagged'].map((value) => `<option value="${value}"${value === status ? ' selected' : ''}>${value[0].toUpperCase()}${value.slice(1)}</option>`).join('')}
          </select>
        </div>
        <p class="mt-1 whitespace-pre-wrap">${escapeHtml(entry.detail)}</p>
        <p class="mt-2 text-[10px] text-slate-400">${escapeHtml(adminAuditLine(entry))}</p>
      </article>
    `;
  }).join('') : '<p>No entries match these filters.</p>';
  document.getElementById('admin-entries-page').textContent = `Page ${adminEntryPage + 1} of ${pageCount}`;
  document.getElementById('admin-entries-prev').disabled = adminEntryPage === 0;
  document.getElementById('admin-entries-next').disabled = adminEntryPage >= pageCount - 1;
}

function renderAdminFoodList() {
  if (!adminData) return;
  const search = document.getElementById('admin-food-search')?.value.trim().toLowerCase() || '';
  const visibleFoods = adminData.foods.filter((food) =>
    !search || `${food.name} ${food.cuisine}`.toLowerCase().includes(search));
  document.getElementById('admin-food-list').innerHTML = visibleFoods.length ? visibleFoods.map((food) => `
    <article class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-borderc bg-obsidian/60 p-3">
      <div>
        <strong class="text-white">${escapeHtml(food.name)}</strong>
        <p>${escapeHtml(food.cuisine)} · ${Number(food.kcal)} kcal · P ${Number(food.protein_g)}g · C ${Number(food.carbs_g)}g · F ${Number(food.fat_g)}g</p>
        <p class="mt-1 text-[10px] text-slate-400">${escapeHtml(adminAuditLine(food))}</p>
      </div>
      <div class="flex gap-1.5">
        <button type="button" data-food-edit="${escapeHtml(food.id)}" class="rounded-lg border border-borderc px-2.5 py-1.5">Edit</button>
        <button type="button" data-food-delete="${escapeHtml(food.id)}" class="rounded-lg border border-rosec/40 px-2.5 py-1.5 text-rosec">Delete</button>
      </div>
    </article>
  `).join('') : (adminData.foods.length
    ? '<p>No published foods match this filter.</p>'
    : '<p>No foods are published. Use JSON import or add a food above.</p>');
}

function renderAdminConsole() {
  if (!adminData) return;
  const now = Date.now();
  const activeChallengeCount = adminData.contests.filter((contest) => isContestOpenNow(contest, now)).length;
  const pendingCount = adminData.entries.filter((entry) => (entry.status || 'pending') === 'pending').length;
  document.getElementById('admin-kpi-challenges').textContent = String(activeChallengeCount);
  document.getElementById('admin-kpi-pending').textContent = String(pendingCount);
  document.getElementById('admin-kpi-recognitions').textContent = String(adminData.recognitions.length);
  document.getElementById('admin-kpi-announcement').textContent = adminData.announcement.enabled ? 'Live' : 'Off';

  const contests = document.getElementById('admin-contests-list');
  contests.innerHTML = adminData.contests.length ? adminData.contests.map((contest) => `
    <article class="rounded-xl border border-borderc bg-obsidian/60 p-3">
      <div class="flex flex-wrap items-start justify-between gap-2">
        <div>
          <strong class="text-white">${escapeHtml(contest.title)}</strong>
          <span class="ml-2">${isContestOpenNow(contest, now) ? 'Open' : contest.active ? 'Scheduled / closed' : 'Archived'}</span>
          <span class="ml-2 rounded-full border border-borderc px-2 py-0.5 text-[10px]">${adminData.entries.filter((entry) => entry.contest_id === contest.id).length} entries</span>
          <p class="mt-1 text-[10px] text-slate-400">${escapeHtml(contest.reward)} · ${escapeHtml(adminAuditLine(contest))}</p>
          <p class="mt-1 text-[10px] text-slate-400">Starts ${escapeHtml(formatAdminDate(contest.starts_at))} · ends ${escapeHtml(formatAdminDate(contest.ends_at))}</p>
        </div>
        <div class="flex flex-wrap gap-1.5">
          <button type="button" data-contest-edit="${escapeHtml(contest.id)}" class="rounded-lg border border-borderc px-2.5 py-1.5">Edit</button>
          <button type="button" data-contest-toggle="${escapeHtml(contest.id)}" data-active="${contest.active ? 'true' : 'false'}" class="rounded-lg border border-borderc px-2.5 py-1.5">${contest.active ? 'Archive' : 'Reopen entries'}</button>
          <button type="button" data-contest-delete="${escapeHtml(contest.id)}" class="rounded-lg border border-rosec/40 px-2.5 py-1.5 text-rosec">Delete</button>
        </div>
      </div>
    </article>
  `).join('') : '<p>No challenges have been created.</p>';

  renderAdminEntries();
  document.getElementById('admin-hof-list').innerHTML = adminData.recognitions.length ? adminData.recognitions.map((entry) => `
    <article class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-borderc bg-obsidian/60 p-3">
      <div>
        <strong class="text-white">${escapeHtml(entry.display_name)} · @${escapeHtml(entry.username)}</strong>
        <p class="mt-1">${escapeHtml(entry.category)} · ${escapeHtml(entry.credit)}</p>
        <p class="mt-1 text-[10px] text-slate-400">${escapeHtml(adminAuditLine(entry))}</p>
      </div>
      <div class="flex gap-1.5">
        <button type="button" data-hof-edit="${escapeHtml(entry.id)}" class="rounded-lg border border-borderc px-2.5 py-1.5">Edit</button>
        <button type="button" data-hof-delete="${escapeHtml(entry.id)}" class="rounded-lg border border-rosec/40 px-2.5 py-1.5 text-rosec">Delete</button>
      </div>
    </article>
  `).join('') : '<p>No recognitions have been published.</p>';

  renderAdminFoodList();

  document.getElementById('admin-workout-list').innerHTML = adminData.templates.length ? adminData.templates.map((template) => `
    <article class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-borderc bg-obsidian/60 p-3">
      <div>
        <strong class="text-white">${escapeHtml(template.goal)} · Day ${Number(template.day_index) + 1}: ${escapeHtml(template.title)}</strong>
        <p>${template.active ? 'Available to users' : 'Hidden from users'} · ${template.gym_exercises.length} gym / ${template.home_exercises.length} home exercises</p>
        <p class="mt-1 text-[10px] text-slate-400">${escapeHtml(adminAuditLine(template))}</p>
      </div>
      <div class="flex gap-1.5">
        <button type="button" data-workout-edit="${escapeHtml(template.id)}" class="rounded-lg border border-borderc px-2.5 py-1.5">Edit</button>
        <button type="button" data-workout-delete="${escapeHtml(template.id)}" class="rounded-lg border border-rosec/40 px-2.5 py-1.5 text-rosec">Delete</button>
      </div>
    </article>
  `).join('') : '<p>No workout templates have been imported; the bundled plans remain active.</p>';

  const announcementForm = document.getElementById('admin-announcement-form');
  announcementForm.elements.enabled.checked = Boolean(adminData.announcement.enabled);
  announcementForm.elements.text.value = adminData.announcement.text || '';
  updateAdminCharacterCounters(document.getElementById('tab-admin'));
  renderAnnouncementPreview();
}

function updateAdminCharacterCounters(root) {
  root.querySelectorAll('[data-char-counter-target]').forEach((input) => {
    const counter = input.parentElement.querySelector('[data-char-counter]');
    const limit = Number(input.dataset.charCounterLimit) || input.maxLength;
    const length = input.name === 'username' ? input.value.replace(/^@/, '').length : input.value.length;
    counter.textContent = `${length} / ${limit}`;
    counter.setAttribute('aria-label', `${length} of ${limit} characters`);
  });
}

function initializeAdminCharacterCounters() {
  const inputs = document.querySelectorAll('#tab-admin .admin-field input[maxlength], #tab-admin .admin-field textarea[maxlength]');
  inputs.forEach((input) => {
    input.dataset.charCounterTarget = 'true';
    if (input.name === 'username') input.dataset.charCounterLimit = '20';
    const counter = document.createElement('span');
    counter.dataset.charCounter = 'true';
    counter.className = 'admin-char-counter';
    counter.setAttribute('aria-live', 'polite');
    input.parentElement.append(counter);
    input.addEventListener('input', () => updateAdminCharacterCounters(input.form));
  });
  updateAdminCharacterCounters(document.getElementById('tab-admin'));
}

initializeAdminCharacterCounters();

function renderAnnouncementPreview() {
  const form = document.getElementById('admin-announcement-form');
  const preview = document.getElementById('admin-announcement-preview');
  const text = form.elements.text.value.trim();
  preview.textContent = text || 'Your announcement preview appears here.';
  preview.classList.toggle('opacity-50', !form.elements.enabled.checked);
}

function downloadAdminEntriesCsv() {
  const rows = getFilteredAdminEntries();
  const contestNames = new Map(adminData.contests.map((contest) => [contest.id, contest.title]));
  const quote = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const csv = [
    ['Challenge', 'Username', 'Status', 'Entry', 'Created at', 'Updated at', 'Updated by'].map(quote).join(','),
    ...rows.map((entry) => [
      contestNames.get(entry.contest_id) || 'Challenge',
      `@${entry.username}`,
      entry.status || 'pending',
      entry.detail,
      entry.created_at,
      entry.updated_at,
      entry.updated_by
    ].map(quote).join(','))
  ].join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'apexsoma-challenge-entries.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function loadAdminConsole() {
  if (!cloudSession.isAdmin) return;
  try {
    adminData = await fetchAdminData();
    renderAdminConsole();
  } catch (err) {
    toast(`Could not load admin data: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
}

function mergeMealRows(cloudMeals, localMeals) {
  const mealsById = new Map();
  for (const meal of cloudMeals) {
    mealsById.set(meal.id, {
      id: meal.id,
      name: meal.name,
      kcal: Number(meal.kcal) || 0,
      pro: Number(meal.protein_g) || 0,
      carb: Number(meal.carbs_g) || 0,
      fat: Number(meal.fat_g) || 0,
      date: meal.log_date
    });
  }
  for (const meal of localMeals) {
    if (!meal.id) meal.id = createUuid();
    mealsById.set(meal.id, meal);
  }
  return [...mealsById.values()];
}

function mapCloudProfile(profile, fallback) {
  if (!profile) return fallback;
  return {
    ...fallback,
    name: profile.display_name || fallback.name,
    sex: profile.sex,
    age: Number(profile.age),
    weight: Number(profile.weight_kg),
    height: Number(profile.height_cm),
    targetWeight: Number(profile.target_weight_kg),
    bodyType: profile.body_type,
    diet: profile.diet,
    trainingPref: profile.training_pref,
    unitSystem: profile.unit_system,
    language: profile.language
  };
}

async function activateCloudSession(session) {
  if (!session.user) {
    cloudSession = session;
    return;
  }
  if (!session.profile?.username) throw new Error('Your Supabase profile is missing. Please try signing in again.');

  const accountStorageKey = `${STORAGE_KEY}:${session.user.id}`;
  const cachedState = loadStoredState(accountStorageKey);
  const localState = cachedState || JSON.parse(JSON.stringify(state));
  localState.loggedMeals.forEach((meal) => { if (!meal.id) meal.id = createUuid(); });
  const hasPendingChanges = localStorage.getItem(`${accountStorageKey}:pending`) !== null;
  const cloud = await loadCloudState(session.user.id);
  const preferCloudSettings = Boolean(cloud.preferences) && !hasPendingChanges;
  const localProfileChanged = JSON.stringify(localState.profile) !== JSON.stringify(DEFAULT_STATE.profile);
  const cloudCalendar = Object.fromEntries(cloud.calendar.map((entry) => [entry.log_date, entry.status]));
  const localRecords = cachedState && !hasPendingChanges
    ? { loggedMeals: [], calendarLogs: {}, checkins: [] }
    : localState;
  const workoutProgress = cloud.preferences?.workout_progress || {};
  const safeActivity = sanitizeImportedState({
    ...localState,
    dailyHabits: cloud.preferences?.daily_habits || localState.dailyHabits,
    habitsDate: cloud.preferences?.habits_date || localState.habitsDate,
    workoutDate: workoutProgress.workoutDate || localState.workoutDate,
    firstActivityDate: workoutProgress.firstActivityDate || localState.firstActivityDate,
    workoutProgress
  }, DEFAULT_STATE);
  const baseSettings = (preferCloudSettings || (!cachedState && !localProfileChanged)) ? {
    ...localState,
    profile: mapCloudProfile(cloud.profile, localState.profile),
    ...(cloud.preferences ? {
      workoutGoal: cloud.preferences.workout_goal,
      workoutEnv: cloud.preferences.workout_env,
      activeWorkoutDay: Number(cloud.preferences.active_workout_day) || 0,
      dayType: cloud.preferences.day_type,
      eatingMode: cloud.preferences.eating_mode,
      notifications: { ...DEFAULT_STATE.notifications, ...(cloud.preferences.notifications || {}) },
      dailyHabits: safeActivity.dailyHabits,
      habitsDate: safeActivity.habitsDate,
      workoutDate: safeActivity.workoutDate,
      exerciseLogs: safeActivity.exerciseLogs,
      completedExercises: safeActivity.completedExercises,
      swappedHomeSubs: safeActivity.swappedHomeSubs,
      soundEnabled: safeActivity.soundEnabled
    } : {})
  } : localState;

  const cloudCheckins = cloud.checkins.map((entry) => ({
    date: entry.log_date,
    weight: Number(entry.weight_kg),
    waist: entry.waist_cm ? Number(entry.waist_cm) : null
  }));
  const recordedActivityDates = [
    ...cloud.calendar.map((entry) => entry.log_date),
    ...cloud.meals.map((entry) => entry.log_date),
    ...cloud.checkins.map((entry) => entry.log_date),
    ...localRecords.loggedMeals.map((entry) => entry.date),
    ...localRecords.checkins.map((entry) => entry.date),
    ...Object.keys(localRecords.calendarLogs)
  ].filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= getTodayStr()).sort();
  const firstActivityDate = recordedActivityDates[0] && recordedActivityDates[0] < safeActivity.firstActivityDate
    ? recordedActivityDates[0]
    : safeActivity.firstActivityDate;
  const checkinsByDate = new Map(cloudCheckins.map((entry) => [entry.date, entry]));
  for (const entry of localRecords.checkins) checkinsByDate.set(entry.date, entry);
  state = {
    ...baseSettings,
    firstActivityDate,
    loggedMeals: mergeMealRows(cloud.meals, localRecords.loggedMeals),
    calendarLogs: { ...cloudCalendar, ...localRecords.calendarLogs },
    checkins: [...checkinsByDate.values()].sort((a, b) => a.date.localeCompare(b.date))
  };
  resetDailyHabitsIfNeeded();
  activeStorageKey = accountStorageKey;
  cloudSession = session;
  saveState();
  renderAll();
  await loadContests();
}

// Navigation
document.querySelectorAll('[data-tab]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.tab;
    if (target === 'admin' && !cloudSession.isAdmin) return;
    ['dashboard', 'nutrition', 'workouts', 'science', 'admin'].forEach((id) => {
      const sec = document.getElementById(`tab-${id}`);
      if (sec) sec.classList.toggle('hidden', id !== target);
    });
    document.querySelectorAll('[data-tab]').forEach((b) => {
      const active = b.dataset.tab === target;
      b.classList.toggle('active', active);
      if (active) b.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    });
    if (target === 'admin') void loadAdminConsole();
    if (target === 'science') renderProgress();
  });
});

document.getElementById('contests-list').addEventListener('submit', async (e) => {
  const form = e.target.closest('form[data-contest-entry]');
  if (!form) return;
  e.preventDefault();
  if (!cloudSession.user) {
    toast('Sign in before joining a challenge.');
    openAccessibleModal(authModal, document.getElementById('btn-auth-open'));
    return;
  }
  const detail = new FormData(form).get('detail')?.toString().trim() || '';
  if (!detail || detail.length > 500) {
    toast('Write a challenge entry of 1–500 characters.');
    return;
  }
  try {
    const entry = await submitContestEntry({
      contest_id: form.dataset.contestEntry,
      user_id: cloudSession.user.id,
      username: cloudSession.profile.username,
      detail
    });
    myContestEntries.push(entry);
    renderContests();
    toast('Challenge entry submitted.');
  } catch (err) {
    toast(`Could not submit entry: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
});

function scheduleInputToIso(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function isoToScheduleInput(value) {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function resetContestEditor() {
  editingContestId = null;
  const form = document.getElementById('admin-contest-form');
  form.reset();
  updateAdminCharacterCounters(form);
  document.getElementById('admin-contest-submit').textContent = 'Publish challenge';
  document.getElementById('admin-contest-cancel-edit').classList.add('hidden');
}

function resetHallOfFameEditor() {
  editingHallOfFameId = null;
  const form = document.getElementById('admin-hof-form');
  form.reset();
  updateAdminCharacterCounters(form);
  document.getElementById('admin-hof-submit').textContent = 'Publish recognition';
  document.getElementById('admin-hof-cancel-edit').classList.add('hidden');
}

document.getElementById('admin-contest-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!cloudSession.isAdmin) return;
  const form = e.currentTarget;
  const values = new FormData(form);
  const title = String(values.get('title') || '').trim();
  const reward = String(values.get('reward') || '').trim();
  const description = String(values.get('description') || '').trim();
  const startsAtInput = String(values.get('starts_at') || '');
  const endsAtInput = String(values.get('ends_at') || '');
  const startsAt = scheduleInputToIso(startsAtInput);
  const endsAt = scheduleInputToIso(endsAtInput);
  if (!title || title.length > 80 || !reward || reward.length > 100 || !description || description.length > 500) {
    toast('Enter a title, reward, and description within the indicated limits.');
    return;
  }
  if ((startsAtInput && !startsAt) || (endsAtInput && !endsAt)
      || (startsAt && endsAt && Date.parse(startsAt) >= Date.parse(endsAt))) {
    toast('Choose a valid challenge schedule with the end after the start.');
    return;
  }
  const contest = {
    title,
    reward,
    description,
    active: form.elements.active.checked,
    starts_at: startsAt,
    ends_at: endsAt
  };
  const isEditing = Boolean(editingContestId);
  if (!window.confirm(isEditing ? 'Save these challenge changes?' : 'Publish this challenge to all users?')) return;
  try {
    if (editingContestId) await updateContest(editingContestId, contest);
    else await createContest(contest);
    resetContestEditor();
    await Promise.all([loadAdminConsole(), loadContests()]);
    toast(isEditing ? 'Challenge updated.' : 'Challenge published.');
  } catch (err) {
    toast(`Could not save challenge: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
});

document.getElementById('admin-contests-list').addEventListener('click', async (e) => {
  if (!cloudSession.isAdmin) return;
  const editButton = e.target.closest('[data-contest-edit]');
  if (editButton) {
    const contest = adminData?.contests.find((item) => item.id === editButton.dataset.contestEdit);
    if (!contest) return;
    const form = document.getElementById('admin-contest-form');
    editingContestId = contest.id;
    form.elements.title.value = contest.title;
    form.elements.reward.value = contest.reward;
    form.elements.description.value = contest.description;
    form.elements.starts_at.value = isoToScheduleInput(contest.starts_at);
    form.elements.ends_at.value = isoToScheduleInput(contest.ends_at);
    form.elements.active.checked = contest.active;
    updateAdminCharacterCounters(form);
    document.getElementById('admin-contest-submit').textContent = 'Save challenge';
    document.getElementById('admin-contest-cancel-edit').classList.remove('hidden');
    form.elements.title.focus();
    return;
  }
  const deleteButton = e.target.closest('[data-contest-delete]');
  if (deleteButton) {
    const contest = adminData?.contests.find((item) => item.id === deleteButton.dataset.contestDelete);
    if (!contest || !window.confirm(`Delete "${contest.title}" and all of its entries?`)) return;
    try {
      await deleteContest(contest.id);
      if (editingContestId === contest.id) resetContestEditor();
      await Promise.all([loadAdminConsole(), loadContests()]);
      toast('Challenge and its entries deleted.');
    } catch (err) {
      toast(`Could not delete challenge: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    }
    return;
  }
  const button = e.target.closest('[data-contest-toggle]');
  if (!button) return;
  const contest = adminData?.contests.find((item) => item.id === button.dataset.contestToggle);
  if (!contest) return;
  if (button.dataset.active === 'true' && !window.confirm(`Archive "${contest.title}" and close entries?`)) return;
  try {
    await setContestActive(button.dataset.contestToggle, button.dataset.active !== 'true');
    await Promise.all([loadAdminConsole(), loadContests()]);
    toast('Challenge status updated.');
  } catch (err) {
    toast(`Could not update challenge: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
});

document.getElementById('admin-contest-cancel-edit').addEventListener('click', resetContestEditor);

document.getElementById('admin-entry-challenge').addEventListener('change', () => {
  adminEntryPage = 0;
  renderAdminEntries();
});
document.getElementById('admin-entry-status').addEventListener('change', () => {
  adminEntryPage = 0;
  renderAdminEntries();
});
document.getElementById('admin-entry-search').addEventListener('input', () => {
  adminEntryPage = 0;
  renderAdminEntries();
});
document.getElementById('admin-entries-prev').addEventListener('click', () => {
  adminEntryPage = Math.max(0, adminEntryPage - 1);
  renderAdminEntries();
});
document.getElementById('admin-entries-next').addEventListener('click', () => {
  adminEntryPage += 1;
  renderAdminEntries();
});
document.getElementById('admin-entries-export').addEventListener('click', () => {
  if (!cloudSession.isAdmin || !adminData) return;
  downloadAdminEntriesCsv();
});
document.getElementById('admin-contest-entries').addEventListener('change', async (e) => {
  const select = e.target.closest('[data-entry-status]');
  if (!select || !cloudSession.isAdmin) return;
  try {
    await updateContestEntryStatus(select.dataset.entryStatus, select.value);
    await loadAdminConsole();
    toast('Entry status updated.');
  } catch (err) {
    toast(`Could not update entry status: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
});

document.getElementById('admin-announcement-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!cloudSession.isAdmin) return;
  const form = e.currentTarget;
  const announcement = {
    enabled: form.elements.enabled.checked,
    text: form.elements.text.value.trim().slice(0, 500)
  };
  if (announcement.enabled && !announcement.text) {
    toast('Enter announcement text before enabling the banner.');
    return;
  }
  if (!window.confirm(announcement.enabled ? 'Publish this announcement to all users?' : 'Turn off the announcement for all users?')) return;
  try {
    await saveAnnouncement(announcement);
    renderAnnouncement(announcement);
    await loadAdminConsole();
    toast('Announcement saved.');
  } catch (err) {
    toast(`Could not save announcement: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
});

document.getElementById('admin-announcement-form').elements.text.addEventListener('input', renderAnnouncementPreview);
document.getElementById('admin-announcement-form').elements.enabled.addEventListener('change', renderAnnouncementPreview);
document.getElementById('admin-announcement-clear').addEventListener('click', async () => {
  if (!cloudSession.isAdmin) return;
  try {
    const announcement = { enabled: false, text: '' };
    await saveAnnouncement(announcement);
    const form = document.getElementById('admin-announcement-form');
    form.elements.enabled.checked = false;
    form.elements.text.value = '';
    document.getElementById('admin-kpi-announcement').textContent = 'Off';
    updateAdminCharacterCounters(form);
    renderAnnouncementPreview();
    renderAnnouncement(announcement);
    await loadAdminConsole();
    toast('Announcement cleared and hidden.');
  } catch (err) {
    toast(`Could not clear announcement: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
});

document.getElementById('admin-hof-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!cloudSession.isAdmin) return;
  const form = e.currentTarget;
  const values = new FormData(form);
  const displayName = String(values.get('display_name') || '').trim().slice(0, 80);
  const username = String(values.get('username') || '').trim().replace(/^@/, '').toLowerCase();
  const category = String(values.get('category') || '').trim().slice(0, 50);
  const credit = String(values.get('credit') || '').trim().slice(0, 200);
  if (!displayName || !/^[a-z0-9_]{3,20}$/.test(username) || !category || !credit) {
    toast('Enter a display name, valid username, category, and contribution.');
    return;
  }
  const entry = {
      display_name: displayName,
      username,
      category,
      credit
  };
  const isEditing = Boolean(editingHallOfFameId);
  if (!window.confirm(isEditing ? 'Save this recognition?' : 'Publish this recognition?')) return;
  try {
    if (editingHallOfFameId) await updateHallOfFameEntry(editingHallOfFameId, entry);
    else await addHallOfFameEntry(entry);
    resetHallOfFameEditor();
    await Promise.all([loadHallOfFame(), loadAdminConsole()]);
    toast(isEditing ? 'Community recognition updated.' : 'Community recognition published.');
  } catch (err) {
    toast(`Could not save recognition: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
});

document.getElementById('admin-hof-list').addEventListener('click', async (e) => {
  if (!cloudSession.isAdmin) return;
  const editButton = e.target.closest('[data-hof-edit]');
  if (editButton) {
    const entry = adminData?.recognitions.find((item) => item.id === editButton.dataset.hofEdit);
    if (!entry) return;
    const form = document.getElementById('admin-hof-form');
    editingHallOfFameId = entry.id;
    form.elements.display_name.value = entry.display_name;
    form.elements.username.value = `@${entry.username}`;
    form.elements.category.value = entry.category;
    form.elements.credit.value = entry.credit;
    updateAdminCharacterCounters(form);
    document.getElementById('admin-hof-submit').textContent = 'Save recognition';
    document.getElementById('admin-hof-cancel-edit').classList.remove('hidden');
    form.elements.display_name.focus();
    return;
  }
  const deleteButton = e.target.closest('[data-hof-delete]');
  if (!deleteButton) return;
  const entry = adminData?.recognitions.find((item) => item.id === deleteButton.dataset.hofDelete);
  if (!entry || !window.confirm(`Delete the recognition for ${entry.display_name}?`)) return;
  try {
    await deleteHallOfFameEntry(entry.id);
    if (editingHallOfFameId === entry.id) resetHallOfFameEditor();
    await Promise.all([loadHallOfFame(), loadAdminConsole()]);
    toast('Community recognition deleted.');
  } catch (err) {
    toast(`Could not delete recognition: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
});

document.getElementById('admin-hof-cancel-edit').addEventListener('click', resetHallOfFameEditor);
document.getElementById('admin-guest-preview').addEventListener('change', (e) => {
  previewCommunityAsGuest = e.currentTarget.checked;
  renderContests();
  renderHallOfFame();
});

function validateFoodRecord(food) {
  const name = String(food.name || '').trim().slice(0, 120);
  const cuisine = String(food.cuisine || '').trim().slice(0, 60);
  const kcal = Number(food.kcal);
  const protein = Number(food.protein_g ?? food.pro);
  const carbs = Number(food.carbs_g ?? food.carb);
  const fat = Number(food.fat_g ?? food.fat);
  if (!name || !cuisine || !Number.isInteger(kcal) || kcal < 0 || kcal > 6000
      || !Number.isInteger(protein) || protein < 0 || protein > 400
      || !Number.isInteger(carbs) || carbs < 0 || carbs > 600
      || !Number.isInteger(fat) || fat < 0 || fat > 300) {
    throw new Error('Each food needs a name, cuisine, and whole-number macros within the supported ranges.');
  }
  const id = food.id ? String(food.id) : undefined;
  if (id && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    throw new Error('Food IDs must be valid UUIDs.');
  }
  return {
    ...(id ? { id } : {}),
    name,
    cuisine,
    kcal,
    protein_g: protein,
    carbs_g: carbs,
    fat_g: fat,
    credited_username: String(food.credited_username || cloudSession.profile?.username || '').trim() || null
  };
}

function validateWorkoutTemplate(template) {
  const goals = Object.keys(GOAL_WORKOUT_PLANS);
  const goal = String(template.goal || '');
  const dayIndex = Number(template.day_index);
  const title = String(template.title || '').trim().slice(0, 100);
  const focus = String(template.focus || '').trim().slice(0, 240);
  if (!goals.includes(goal) || !Number.isInteger(dayIndex) || dayIndex < 0 || dayIndex > 3 || !title) {
    throw new Error('Choose a valid training goal, day 1–4, and workout title.');
  }
  if (!Array.isArray(template.gym_exercises) || !Array.isArray(template.home_exercises)
      || !template.gym_exercises.length || !template.home_exercises.length
      || template.gym_exercises.length > 40 || template.home_exercises.length > 40) {
    throw new Error('Gym and home exercise lists must each contain 1–40 exercises.');
  }
  const gym = template.gym_exercises.map(sanitizeWorkoutExercise);
  const home = template.home_exercises.map(sanitizeWorkoutExercise);
  const ids = [...gym, ...home].map((exercise) => exercise.id);
  if (new Set(ids).size !== ids.length) {
    throw new Error('Exercise IDs must be unique within each workout template.');
  }
  const id = template.id ? String(template.id) : undefined;
  if (id && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    throw new Error('Workout template IDs must be valid UUIDs.');
  }
  return {
    ...(id ? { id } : {}),
    goal,
    day_index: dayIndex,
    title,
    focus,
    gym_exercises: gym,
    home_exercises: home,
    active: template.active !== false
  };
}

function resetFoodEditor() {
  editingFoodId = null;
  const form = document.getElementById('admin-food-form');
  form.reset();
  updateAdminCharacterCounters(form);
  document.getElementById('admin-food-submit').textContent = 'Add food';
  document.getElementById('admin-food-cancel-edit').classList.add('hidden');
}

function resetWorkoutEditor() {
  editingWorkoutTemplateId = null;
  const form = document.getElementById('admin-workout-form');
  form.reset();
  updateAdminCharacterCounters(form);
  document.getElementById('admin-workout-submit').textContent = 'Save template';
  document.getElementById('admin-workout-cancel-edit').classList.add('hidden');
}

document.getElementById('admin-food-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!cloudSession.isAdmin) return;
  const values = new FormData(e.currentTarget);
  try {
    const food = validateFoodRecord({
      id: editingFoodId,
      name: values.get('name'),
      cuisine: values.get('cuisine'),
      kcal: values.get('kcal'),
      protein_g: values.get('protein_g'),
      carbs_g: values.get('carbs_g'),
      fat_g: values.get('fat_g')
    });
    const isEditing = Boolean(editingFoodId);
    if (!window.confirm(isEditing ? 'Save these food database changes for all users?' : 'Publish this food for all users?')) return;
    await saveGlobalFood(food);
    resetFoodEditor();
    await Promise.all([loadAdminConsole(), loadRemoteCatalogs()]);
    toast(isEditing ? 'Food updated.' : 'Food added.');
  } catch (err) {
    toast(`Could not save food: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
});

document.getElementById('admin-food-list').addEventListener('click', async (e) => {
  if (!cloudSession.isAdmin) return;
  const edit = e.target.closest('[data-food-edit]');
  if (edit) {
    const food = adminData?.foods.find((item) => item.id === edit.dataset.foodEdit);
    if (!food) return;
    const form = document.getElementById('admin-food-form');
    editingFoodId = food.id;
    for (const [field, value] of Object.entries({
      name: food.name, cuisine: food.cuisine, kcal: food.kcal, protein_g: food.protein_g,
      carbs_g: food.carbs_g, fat_g: food.fat_g
    })) form.elements[field].value = value;
    updateAdminCharacterCounters(form);
    document.getElementById('admin-food-submit').textContent = 'Save food';
    document.getElementById('admin-food-cancel-edit').classList.remove('hidden');
    form.elements.name.focus();
    return;
  }
  const remove = e.target.closest('[data-food-delete]');
  if (!remove) return;
  const food = adminData?.foods.find((item) => item.id === remove.dataset.foodDelete);
  if (!food || !window.confirm(`Remove "${food.name}" from the catalog for all users?`)) return;
  try {
    await deleteGlobalFood(food.id);
    if (editingFoodId === food.id) resetFoodEditor();
    await Promise.all([loadAdminConsole(), loadRemoteCatalogs()]);
    toast('Food removed from the catalog.');
  } catch (err) {
    toast(`Could not remove food: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
});

document.getElementById('admin-food-cancel-edit').addEventListener('click', resetFoodEditor);
document.getElementById('admin-food-search')?.addEventListener('input', renderAdminFoodList);

async function importFoodRows(rawFoods) {
  if (!Array.isArray(rawFoods) || !rawFoods.length || rawFoods.length > 500) {
    throw new Error('Import a JSON array containing 1–500 foods.');
  }
  const current = new Map((adminData?.foods || []).map((food) =>
    [`${food.name.toLowerCase()}|${food.cuisine.toLowerCase()}`, food.id]));
  const foods = rawFoods.map((item) => validateFoodRecord({
    ...item,
    id: item.id || current.get(`${String(item.name || '').trim().toLowerCase()}|${String(item.cuisine || '').trim().toLowerCase()}`)
  }));
  if (!window.confirm(`Import ${foods.length} food records into the shared catalog?`)) return;
  await saveGlobalFoodsBulk(foods);
  await Promise.all([loadAdminConsole(), loadRemoteCatalogs()]);
}

document.getElementById('admin-food-import').addEventListener('click', async () => {
  if (!cloudSession.isAdmin) return;
  try {
    await importFoodRows(JSON.parse(document.getElementById('admin-food-json').value));
    toast('Food JSON imported.');
  } catch (err) {
    toast(`Could not import foods: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
});

document.getElementById('admin-food-seed').addEventListener('click', async () => {
  if (!cloudSession.isAdmin) return;
  try {
    await importFoodRows(WORLD_FOODS);
    toast('Starter foods imported.');
  } catch (err) {
    toast(`Could not import starter foods: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
});

document.getElementById('admin-workout-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!cloudSession.isAdmin) return;
  const form = e.currentTarget;
  const values = new FormData(form);
  try {
    const template = validateWorkoutTemplate({
      id: editingWorkoutTemplateId,
      goal: values.get('goal'),
      day_index: Number(values.get('day_index')),
      title: values.get('title'),
      focus: values.get('focus'),
      gym_exercises: JSON.parse(String(values.get('gym_exercises') || '')),
      home_exercises: JSON.parse(String(values.get('home_exercises') || '')),
      active: form.elements.active.checked
    });
    const isEditing = Boolean(editingWorkoutTemplateId);
    if (!window.confirm(isEditing ? 'Save this workout template for users?' : 'Publish this workout template for users?')) return;
    await saveWorkoutTemplate(template);
    resetWorkoutEditor();
    await Promise.all([loadAdminConsole(), loadRemoteCatalogs()]);
    toast(isEditing ? 'Workout template updated.' : 'Workout template saved.');
  } catch (err) {
    toast(`Could not save workout template: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
});

document.getElementById('admin-workout-list').addEventListener('click', async (e) => {
  if (!cloudSession.isAdmin) return;
  const edit = e.target.closest('[data-workout-edit]');
  if (edit) {
    const template = adminData?.templates.find((item) => item.id === edit.dataset.workoutEdit);
    if (!template) return;
    const form = document.getElementById('admin-workout-form');
    editingWorkoutTemplateId = template.id;
    form.elements.goal.value = template.goal;
    form.elements.day_index.value = String(template.day_index);
    form.elements.title.value = template.title;
    form.elements.focus.value = template.focus;
    form.elements.gym_exercises.value = JSON.stringify(template.gym_exercises, null, 2);
    form.elements.home_exercises.value = JSON.stringify(template.home_exercises, null, 2);
    form.elements.active.checked = template.active;
    updateAdminCharacterCounters(form);
    document.getElementById('admin-workout-submit').textContent = 'Save template';
    document.getElementById('admin-workout-cancel-edit').classList.remove('hidden');
    form.elements.title.focus();
    return;
  }
  const remove = e.target.closest('[data-workout-delete]');
  if (!remove) return;
  const template = adminData?.templates.find((item) => item.id === remove.dataset.workoutDelete);
  if (!template || !window.confirm(`Delete "${template.title}" for ${template.goal}? Users will fall back to the bundled plan for this day.`)) return;
  try {
    await deleteWorkoutTemplate(template.id);
    if (editingWorkoutTemplateId === template.id) resetWorkoutEditor();
    await Promise.all([loadAdminConsole(), loadRemoteCatalogs()]);
    toast('Workout template deleted.');
  } catch (err) {
    toast(`Could not delete workout template: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
});

document.getElementById('admin-workout-cancel-edit').addEventListener('click', resetWorkoutEditor);

async function importWorkoutRows(rawTemplates) {
  if (!Array.isArray(rawTemplates) || !rawTemplates.length || rawTemplates.length > 100) {
    throw new Error('Import a JSON array containing 1–100 workout templates.');
  }
  const templates = rawTemplates.map((template) => validateWorkoutTemplate(template));
  const keys = new Set(templates.map((item) => `${item.goal}:${item.day_index}`));
  if (keys.size !== templates.length) throw new Error('Only one template per goal and day can be imported.');
  if (!window.confirm(`Import ${templates.length} workout templates for users?`)) return;
  await saveWorkoutTemplatesBulk(templates);
  await Promise.all([loadAdminConsole(), loadRemoteCatalogs()]);
}

document.getElementById('admin-workout-import').addEventListener('click', async () => {
  if (!cloudSession.isAdmin) return;
  try {
    await importWorkoutRows(JSON.parse(document.getElementById('admin-workout-json').value));
    toast('Workout JSON imported.');
  } catch (err) {
    toast(`Could not import workout templates: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
});

document.getElementById('admin-workout-seed').addEventListener('click', async () => {
  if (!cloudSession.isAdmin) return;
  try {
    const templates = Object.entries(GOAL_WORKOUT_PLANS).flatMap(([goal, days]) => days.map((day, dayIndex) => ({
      goal,
      day_index: dayIndex,
      title: day.title,
      focus: day.focus,
      gym_exercises: day.gym,
      home_exercises: day.home,
      active: true
    })));
    await importWorkoutRows(templates);
    toast('Current workout plans imported.');
  } catch (err) {
    toast(`Could not import current plans: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
});

// Log World Dish (works for guests locally)
document.getElementById('btn-log-world-food').addEventListener('click', () => {
  const selectedValue = document.getElementById('world-food-select').value;
  if (selectedValue === '') {
    toast('Choose a matching meal before logging.');
    return;
  }
  const idx = Number(selectedValue);
  const dish = globalFoods[idx];
  if (!dish) return;
  state.loggedMeals.push({ name: dish.name, kcal: dish.kcal, pro: dish.pro, carb: dish.carb, fat: dish.fat, date: getTodayStr() });
  saveState();
  renderDashboard();
  renderNutrition();
  toast(`Logged ${dish.name}`);
});

document.getElementById('logged-meals-list').addEventListener('click', (e) => {
  const edit = e.target.closest('[data-edit-meal]');
  if (edit) {
    editingMealIndex = Number(edit.dataset.editMeal);
    const meal = state.loggedMeals[editingMealIndex];
    if (!meal) return;
    const form = document.getElementById('meal-edit-form');
    for (const field of ['name', 'kcal', 'pro', 'carb', 'fat']) form.elements[field].value = meal[field] ?? '';
    openAccessibleModal(document.getElementById('modal-meal-edit'), edit);
    return;
  }
  const btn = e.target.closest('[data-rm-meal]');
  if (!btn) return;
  state.loggedMeals.splice(Number(btn.dataset.rmMeal), 1);
  saveState();
  renderDashboard();
  renderNutrition();
});

document.getElementById('btn-clear-meals').addEventListener('click', () => {
  const today = getTodayStr();
  const clearedMeals = state.loggedMeals.filter((meal) => meal.date === today);
  if (!clearedMeals.length) return;
  state.loggedMeals = state.loggedMeals.filter((meal) => meal.date !== today);
  saveState();
  renderDashboard();
  renderNutrition();
  toastWithAction("Today's meals cleared.", 'Undo', () => {
    state.loggedMeals.push(...clearedMeals);
    saveState();
    renderDashboard();
    renderNutrition();
  });
});

document.getElementById('meal-edit-form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (editingMealIndex === null || !state.loggedMeals[editingMealIndex]) return;
  const values = new FormData(e.currentTarget);
  const name = String(values.get('name') || '').trim().slice(0, 80);
  const kcal = Number(values.get('kcal'));
  const pro = Number(values.get('pro')) || 0;
  const carb = Number(values.get('carb')) || 0;
  const fat = Number(values.get('fat')) || 0;
  if (!name || !Number.isFinite(kcal) || kcal < 0 || kcal > 6000 || pro < 0 || pro > 400 || carb < 0 || carb > 600 || fat < 0 || fat > 300) {
    toast('Enter a meal name and valid nutrition values within the displayed limits.');
    return;
  }
  state.loggedMeals[editingMealIndex] = { ...state.loggedMeals[editingMealIndex], name, kcal, pro, carb, fat };
  editingMealIndex = null;
  saveState();
  renderDashboard();
  renderNutrition();
  closeAccessibleModal(document.getElementById('modal-meal-edit'));
  toast('Meal updated.');
});

document.getElementById('btn-meal-edit-close').addEventListener('click', () => {
  editingMealIndex = null;
  closeAccessibleModal(document.getElementById('modal-meal-edit'));
});

document.getElementById('food-search').addEventListener('input', renderNutrition);
document.getElementById('food-cuisine-filter').addEventListener('change', renderNutrition);

document.getElementById('custom-meal-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const values = new FormData(e.currentTarget);
  const name = String(values.get('name') || '').trim().slice(0, 80);
  const kcal = Number(values.get('kcal'));
  const pro = Number(values.get('pro')) || 0;
  const carb = Number(values.get('carb')) || 0;
  const fat = Number(values.get('fat')) || 0;
  if (!name || !Number.isFinite(kcal) || kcal < 0 || kcal > 6000 || pro < 0 || pro > 400 || carb < 0 || carb > 600 || fat < 0 || fat > 300) {
    toast('Enter a meal name and valid nutrition values within the displayed limits.');
    return;
  }
  state.loggedMeals.push({ name, kcal, pro, carb, fat, date: getTodayStr() });
  e.currentTarget.reset();
  saveState();
  renderDashboard();
  renderNutrition();
  toast(`Logged ${name}.`);
});

document.getElementById('day-type-toggle').addEventListener('click', (e) => {
  const button = e.target.closest('[data-daytype]');
  if (!button) return;
  state.dayType = button.dataset.daytype;
  saveState();
  renderDashboard();
});

document.getElementById('eating-mode-cards').addEventListener('click', (e) => {
  const button = e.target.closest('[data-mode]');
  if (!button) return;
  state.eatingMode = button.dataset.mode;
  saveState();
  renderDashboard();
});

document.getElementById('daily-habits-grid').addEventListener('click', (e) => {
  const button = e.target.closest('[data-habit]');
  if (!button) return;
  const key = button.dataset.habit;
  if (!Object.hasOwn(state.dailyHabits, key)) return;
  state.dailyHabits[key] = !state.dailyHabits[key];
  saveState();
  renderDashboard();
});

document.getElementById('checkin-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const units = state.profile.unitSystem;
  const rawWeight = Number(document.getElementById('checkin-weight').value);
  const rawWaist = Number(document.getElementById('checkin-waist').value);
  if (!Number.isFinite(rawWeight) || rawWeight <= 0 || (rawWaist && !Number.isFinite(rawWaist))) {
    toast('Enter valid check-in measurements.');
    return;
  }
  const weight = units === 'imperial' ? lbsToKg(rawWeight) : rawWeight;
  const waist = rawWaist ? (units === 'imperial' ? inToCm(rawWaist) : rawWaist) : null;
  if (weight < 30 || weight > 300 || (waist !== null && (waist < 45 || waist > 200))) {
    toast('Check-in values are outside the supported range.');
    return;
  }
  const date = getTodayStr();
  const checkin = { date, weight, waist };
  state.checkins = [...state.checkins.filter((entry) => entry.date !== date), checkin].sort((a, b) => a.date.localeCompare(b.date));
  state.profile.weight = weight;
  saveState();
  renderDashboard();
  renderProgress();
  toast("Today's check-in saved.");
});

// Meal Photo Scan (Real Edge Function Proxy + Honest Manual Fallback)
document.getElementById('food-photo-input').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const statusEl = document.getElementById('photo-scan-status');
  if (file.size > 10 * 1024 * 1024) {
    statusEl.textContent = 'Photo is too large (10 MB maximum). Choose a smaller image.';
    e.target.value = '';
    return;
  }
  statusEl.textContent = 'Stripping EXIF metadata & scanning...';
  try {
    const res = await scanMealPhoto(file);
    const img = document.getElementById('food-photo-preview');
    img.src = res.previewUrl;
    img.classList.remove('hidden');
    if (res.mode === 'ai' && res.estimate) {
      const est = {
        name: String(res.estimate.name || 'Estimated Meal').trim().slice(0, 80) || 'Estimated Meal',
        kcal: Math.max(0, Math.min(6000, Math.round(Number(res.estimate.kcal) || 0))),
        pro: Math.max(0, Math.min(400, Math.round(Number(res.estimate.pro) || 0))),
        carb: Math.max(0, Math.min(600, Math.round(Number(res.estimate.carb) || 0))),
        fat: Math.max(0, Math.min(300, Math.round(Number(res.estimate.fat) || 0))),
        date: getTodayStr()
      };
      const conf = ['low', 'medium', 'high'].includes(res.estimate.confidence) ? res.estimate.confidence : 'medium';
      statusEl.textContent = `AI Estimate (${conf}): ${est.name} — ${est.kcal} kcal, ${est.pro}g P`;
      state.loggedMeals.push(est);
      saveState();
      renderDashboard();
      renderNutrition();
    } else {
      statusEl.textContent = res.message;
    }
  } catch (err) {
    statusEl.textContent = `Photo scan failed: ${err instanceof Error ? err.message : 'Unexpected error'}`;
  } finally {
    e.target.value = '';
  }
});

// Calendar Logging (Today only — past/future locked; missed days stay unlogged so Never Miss Twice works accurately)
document.getElementById('calendar-grid').addEventListener('click', (e) => {
  const btn = e.target.closest('.cal-day-btn');
  if (!btn) return;
  const key = btn.dataset.caldate;
  const today = getTodayStr();
  if (key !== today) {
    toast('Only today can be logged to keep Never Miss Twice streaks fair.');
    return;
  }
  const order = ['gym', 'home', 'rest'];
  const next = order[(order.indexOf(state.calendarLogs[key] || '') + 1) % order.length];
  state.calendarLogs[key] = next;
  saveState();
  renderDashboard();
  renderCalendarAndScience();
});

// Workout Goal & Env switches
document.getElementById('workout-goal-select').addEventListener('change', (e) => {
  state.workoutGoal = e.target.value;
  state.activeWorkoutDay = 0;
  saveState();
  renderWorkouts();
});

document.getElementById('workout-day-selector').addEventListener('click', (e) => {
  const button = e.target.closest('[data-wday]');
  if (!button) return;
  state.activeWorkoutDay = Number(button.dataset.wday);
  saveState();
  renderWorkouts();
});

document.getElementById('exercise-list').addEventListener('click', (e) => {
  const toggle = e.target.closest('[data-ex]');
  if (toggle) {
    const id = toggle.dataset.ex;
    state.completedExercises[id] = !state.completedExercises[id];
    saveState();
    renderWorkouts();
    return;
  }
  const swap = e.target.closest('[data-swap]');
  if (swap) {
    const id = swap.dataset.swap;
    state.swappedHomeSubs[id] = !state.swappedHomeSubs[id];
    saveState();
    renderWorkouts();
  }
});

document.getElementById('exercise-list').addEventListener('change', (e) => {
  const input = e.target.closest('[data-log-field][data-log-ex]');
  if (!input) return;
  const rawValue = input.value === '' ? null : Number(input.value);
  const value = rawValue !== null && input.dataset.logField === 'weight' && state.profile.unitSystem === 'imperial'
    ? lbsToKg(rawValue)
    : rawValue;
  if (rawValue !== null && (!Number.isFinite(value) || value < 0 || value > (input.dataset.logField === 'weight' ? 500 : 1000))) {
    toast('Enter a valid load or rep count.');
    input.value = '';
    return;
  }
  const id = input.dataset.logEx;
  state.exerciseLogs[id] = { ...state.exerciseLogs[id], [input.dataset.logField]: value };
  saveState();
});

document.getElementById('btn-finish-workout').addEventListener('click', () => {
  const today = getTodayStr();
  state.calendarLogs[today] = state.workoutEnv === 'home' || state.profile.trainingPref === 'home_only' ? 'home' : 'gym';
  saveState();
  renderDashboard();
  renderCalendarAndScience();
  toast('Workout logged for today.');
});

function updateRestTimer() {
  const isRunning = Boolean(restTimerInterval && restTimerEndsAt);
  const remaining = isRunning
    ? Math.max(0, Math.ceil((restTimerEndsAt - Date.now()) / 1000))
    : restTimerSeconds;
  restTimerSeconds = remaining;
  document.getElementById('timer-display').textContent = `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`;
  if (isRunning && remaining === 0) {
    clearInterval(restTimerInterval);
    restTimerInterval = null;
    restTimerEndsAt = 0;
    document.getElementById('btn-timer-toggle').textContent = t(state.profile.language, 'timer_start');
    toast('Rest timer complete.');
  }
}

document.getElementById('rest-timer').addEventListener('click', (e) => {
  const preset = e.target.closest('[data-sec]');
  if (preset) {
    clearInterval(restTimerInterval);
    restTimerInterval = null;
    restTimerEndsAt = 0;
    restTimerSeconds = Number(preset.dataset.sec);
    document.getElementById('btn-timer-toggle').textContent = t(state.profile.language, 'timer_start');
    updateRestTimer();
    return;
  }
  if (e.target.closest('#btn-timer-reset')) {
    clearInterval(restTimerInterval);
    restTimerInterval = null;
    restTimerEndsAt = 0;
    restTimerSeconds = 60;
    document.getElementById('btn-timer-toggle').textContent = t(state.profile.language, 'timer_start');
    updateRestTimer();
    return;
  }
  if (!e.target.closest('#btn-timer-toggle')) return;
  if (restTimerInterval) {
    clearInterval(restTimerInterval);
    restTimerInterval = null;
    restTimerSeconds = Math.max(0, Math.ceil((restTimerEndsAt - Date.now()) / 1000));
    restTimerEndsAt = 0;
    document.getElementById('btn-timer-toggle').textContent = t(state.profile.language, 'timer_resume');
    return;
  }
  if (restTimerSeconds <= 0) restTimerSeconds = 60;
  restTimerEndsAt = Date.now() + restTimerSeconds * 1000;
  document.getElementById('btn-timer-toggle').textContent = t(state.profile.language, 'timer_pause');
  restTimerInterval = setInterval(updateRestTimer, 250);
});

document.getElementById('btn-env-toggle').addEventListener('click', () => {
  state.workoutEnv = state.workoutEnv === 'gym' ? 'home' : 'gym';
  saveState();
  renderWorkouts();
  toast(`Switched to ${state.workoutEnv === 'gym' ? 'Gym' : 'Home Only'} mode`);
});

// MediaPipe Pose / Guided Sim / Iso Hold Tracker
async function stopTracker() {
  if (rafId) cancelAnimationFrame(rafId);
  rafId = null;
  if (camStream) { camStream.getTracks().forEach((tr) => tr.stop()); camStream = null; }
}

document.getElementById('tracker-mode-switch').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-tmode]');
  if (!btn) return;
  trackerMode = btn.dataset.tmode;
  await stopTracker();
  const panel = document.getElementById('tracker-panel');
  const statusEl = document.getElementById('tracker-status');
  if (trackerMode === 'off') { panel.classList.add('hidden'); return; }
  panel.classList.remove('hidden');
  reps = 0; isoElapsed = 0; isoLastTs = 0;

  const canvas = document.getElementById('tracker-canvas');
  const ctx = canvas.getContext('2d');
  const video = document.getElementById('tracker-video');

  if (trackerMode === 'camera') {
    statusEl.textContent = 'Loading MediaPipe Pose...';
    try {
      const landmarker = await initPoseLandmarker();
      camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
      video.srcObject = camStream;
      await video.play();
      statusEl.textContent = 'MediaPipe Pose Active';
      const activeDayTitle = `${document.getElementById('active-workout-title')?.textContent || ''} ${document.getElementById('active-workout-focus')?.textContent || ''}`;
      const poseExerciseType = /\b(leg|squat|glute|lower)\b/i.test(activeDayTitle) ? 'squats' : 'upper';
      const loop = () => {
        if (trackerMode !== 'camera') return;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const result = landmarker.detectForVideo(video, performance.now());
        const lm = result?.landmarks?.[0];
        if (lm) {
          const evalRes = evaluatePoseRep(lm, poseExerciseType);
          if (evalRes?.isDown) repDown = true;
          if (evalRes?.isUp && repDown) { repDown = false; reps++; }
          document.getElementById('tracker-metric').textContent = `Reps: ${reps}`;
        }
        rafId = requestAnimationFrame(loop);
      };
      rafId = requestAnimationFrame(loop);
    } catch (_) {
      statusEl.textContent = 'Camera/WebGPU unavailable — use Guided Sim or Iso Hold';
    }
  } else if (trackerMode === 'iso') {
    statusEl.textContent = 'Isometric Hold — Breathe Steadily';
    const loop = () => {
      if (trackerMode !== 'iso') return;
      const now = Date.now();
      if (isoLastTs) isoElapsed += (now - isoLastTs) / 1000;
      isoLastTs = now;
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const r = 34 + ((Math.sin(isoElapsed * 1.4) + 1) / 2) * 14;
      ctx.strokeStyle = '#10B981'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(160, 90, r, 0, Math.PI * 2); ctx.stroke();
      document.getElementById('tracker-metric').textContent = `Hold: ${Math.floor(isoElapsed)}s`;
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
  }
});

// Profile Modal (with true Metric/Imperial input conversion & Sex field)
const profModal = document.getElementById('modal-profile');
const sosModal = document.getElementById('modal-sos');
document.getElementById('btn-sos-open').addEventListener('click', (e) => openAccessibleModal(sosModal, e.currentTarget));
document.getElementById('btn-sos-close').addEventListener('click', () => closeAccessibleModal(sosModal));
document.getElementById('btn-sos-done').addEventListener('click', () => closeAccessibleModal(sosModal));
function populateProfileInputs() {
  const imp = state.profile.unitSystem === 'imperial';
  profileInputUnits = state.profile.unitSystem;
  updateProfileUnitLabels(profileInputUnits);
  document.getElementById('account-role-badge').classList.toggle('hidden', !cloudSession.isAdmin);
  const usernameInput = document.getElementById('prof-username');
  const emailInput = document.getElementById('account-email');
  const accountHelp = document.getElementById('account-details-help');
  usernameInput.value = cloudSession.profile?.username || '';
  usernameInput.disabled = !cloudSession.user;
  usernameInput.required = Boolean(cloudSession.user);
  emailInput.value = cloudSession.user?.email || '';
  emailInput.placeholder = cloudSession.user ? '' : t(state.profile.language, 'email_signin_hint');
  accountHelp.textContent = cloudSession.user
    ? t(state.profile.language, 'username_help_signed_in')
    : t(state.profile.language, 'username_help_signed_out');
  document.getElementById('prof-name').value = state.profile.name;
  document.getElementById('prof-sex').value = state.profile.sex;
  document.getElementById('prof-age').value = state.profile.age;
  document.getElementById('prof-weight').value = imp ? kgToLbs(state.profile.weight) : state.profile.weight;
  document.getElementById('prof-target').value = imp ? kgToLbs(state.profile.targetWeight) : state.profile.targetWeight;
  document.getElementById('prof-height').value = imp ? cmToIn(state.profile.height) : state.profile.height;
  document.getElementById('prof-bodytype').value = state.profile.bodyType;
  document.getElementById('prof-units').value = state.profile.unitSystem;
  document.getElementById('prof-lang').value = state.profile.language;
  document.getElementById('notif-enabled').checked = state.notifications.enabled;
  document.getElementById('notif-office-enabled').checked = state.notifications.officeDnd;
  document.getElementById('notif-sleep-enabled').checked = state.notifications.sleepDnd;
  document.getElementById('notif-office-start').value = state.notifications.officeStart;
  document.getElementById('notif-office-end').value = state.notifications.officeEnd;
  document.getElementById('notif-sleep-start').value = state.notifications.sleepStart;
  document.getElementById('notif-sleep-end').value = state.notifications.sleepEnd;
}

function updateProfileUnitLabels(units) {
  const imperial = units === 'imperial';
  const lang = state.profile.language;
  document.getElementById('lbl-weight').textContent = t(lang, imperial ? 'weight_imperial' : 'weight_metric');
  document.getElementById('lbl-target').textContent = t(lang, imperial ? 'target_imperial' : 'target_metric');
  document.getElementById('lbl-height').textContent = t(lang, imperial ? 'height_imperial' : 'height_metric');
  document.getElementById('prof-height').step = '0.1';
}

document.getElementById('prof-units').addEventListener('change', (event) => {
  const nextUnits = event.currentTarget.value;
  if (nextUnits === profileInputUnits) return;
  const fromImperial = profileInputUnits === 'imperial';
  for (const id of ['prof-weight', 'prof-target']) {
    const input = document.getElementById(id);
    if (input.value !== '' && Number.isFinite(Number(input.value))) {
      input.value = fromImperial ? lbsToKg(input.value) : kgToLbs(input.value);
    }
  }
  const height = document.getElementById('prof-height');
  if (height.value !== '' && Number.isFinite(Number(height.value))) {
    height.value = fromImperial ? inToCm(height.value) : cmToIn(height.value);
  }
  profileInputUnits = nextUnits;
  updateProfileUnitLabels(nextUnits);
});

document.getElementById('btn-profile-open').addEventListener('click', (e) => {
  populateProfileInputs();
  openAccessibleModal(profModal, e.currentTarget);
});
document.getElementById('btn-profile-close').addEventListener('click', () => closeAccessibleModal(profModal));
document.getElementById('btn-theme-toggle').addEventListener('click', () => {
  state.theme = state.theme === 'light' ? 'dark' : 'light';
  saveState();
  applyTheme();
});
document.getElementById('btn-test-notif').addEventListener('click', async () => {
  const res = await fireSmartNotification(state.notifications, 'ApexSoma', 'Time for your daily protein anchor!');
  toast(res.delivered ? 'Notification sent!' : `Silenced: ${res.reason}`);
});

document.getElementById('profile-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (cloudSession.user) {
    let username;
    try {
      username = normalizeUsername(document.getElementById('prof-username').value);
      if (username !== cloudSession.profile.username) {
        await cloudSyncQueue;
        await updateCloudUsername(cloudSession.user.id, username);
        cloudSession.profile.username = username;
        renderAuthAndAdmin();
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update your username.');
      return;
    }
  }

  const nextUnits = document.getElementById('prof-units').value;
  const inputIsImperial = profileInputUnits === 'imperial';
  const rawW = Number(document.getElementById('prof-weight').value) || (inputIsImperial ? kgToLbs(80) : 80);
  const rawT = Number(document.getElementById('prof-target').value) || (inputIsImperial ? kgToLbs(72) : 72);
  const rawH = Number(document.getElementById('prof-height').value) || (inputIsImperial ? cmToIn(175) : 175);

  state.profile.name = document.getElementById('prof-name').value.trim().slice(0, 40) || 'Athlete';
  state.profile.sex = document.getElementById('prof-sex').value;
  state.profile.age = Math.max(16, Math.min(100, Number(document.getElementById('prof-age').value) || 25));
  state.profile.weight = inputIsImperial ? lbsToKg(rawW) : rawW;
  state.profile.targetWeight = inputIsImperial ? lbsToKg(rawT) : rawT;
  state.profile.height = inputIsImperial ? inToCm(rawH) : rawH;
  state.profile.bodyType = document.getElementById('prof-bodytype').value;
  convertCheckinInputs(checkinInputUnits, nextUnits);
  state.profile.unitSystem = nextUnits;
  state.profile.language = document.getElementById('prof-lang').value;
  state.notifications = {
    enabled: document.getElementById('notif-enabled').checked,
    officeDnd: document.getElementById('notif-office-enabled').checked,
    officeStart: document.getElementById('notif-office-start').value || '09:00',
    officeEnd: document.getElementById('notif-office-end').value || '18:00',
    sleepDnd: document.getElementById('notif-sleep-enabled').checked,
    sleepStart: document.getElementById('notif-sleep-start').value || '22:00',
    sleepEnd: document.getElementById('notif-sleep-end').value || '07:00'
  };
  if (!await saveState()) return;
  closeAccessibleModal(profModal);
  renderAll();
  toast('Account details and settings saved!');
});

// Whitelisted Export / Import Backup
document.getElementById('btn-export-json').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = 'apexsoma-backup.json'; a.click();
  URL.revokeObjectURL(url);
});
document.getElementById('input-import-json').addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (ev) => {
    try {
      state = sanitizeImportedState(JSON.parse(ev.target.result), DEFAULT_STATE);
      state.loggedMeals.forEach((meal) => { delete meal.id; });
      saveState();
      renderAll();
      toast('Backup imported safely (whitelisted fields only).');
    } catch (_) {
      toast('Invalid backup file.');
    }
  };
  reader.readAsText(file);
  e.target.value = '';
});

// Cloud Auth Modal (Real Supabase Google OAuth + Email OTP)
const authModal = document.getElementById('modal-auth');
document.getElementById('btn-auth-open').addEventListener('click', (e) => {
  renderAuthAndAdmin();
  openAccessibleModal(authModal, e.currentTarget);
});
document.getElementById('btn-auth-close').addEventListener('click', () => closeAccessibleModal(authModal));
document.getElementById('btn-google-oauth').addEventListener('click', async () => {
  try { await signInWithGoogleOAuth(); } catch (err) { toast(err.message); }
});
document.getElementById('otp-email').addEventListener('input', () => {
  if (!emailCodeSent) return;
  emailCodeSent = false;
  document.getElementById('otp-code').value = '';
  document.getElementById('otp-code').classList.add('hidden');
  document.getElementById('btn-otp-submit').textContent = t(state.profile.language, 'send_login_code');
});
document.getElementById('otp-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('otp-email').value.trim();
  const code = document.getElementById('otp-code').value.trim();
  try {
    if (!emailCodeSent) {
      await sendEmailOtp(email);
      emailCodeSent = true;
      document.getElementById('otp-code').classList.remove('hidden');
      document.getElementById('otp-code').setAttribute('required', '');
      document.getElementById('btn-otp-submit').textContent = t(state.profile.language, 'verify_code');
      document.getElementById('otp-code').focus();
      toast('6-digit OTP sent to your email!');
    } else {
      await verifyEmailOtp(email, code);
      await activateCloudSession(await fetchVerifiedSession());
      emailCodeSent = false;
      closeAccessibleModal(authModal);
      await loadAdminConsole();
      toast('Signed in via verified Email OTP!');
    }
  } catch (err) { toast(err.message); }
});
document.getElementById('btn-signout').addEventListener('click', async () => {
  try {
    await cloudSyncQueue;
    await signOutCloud();
    cloudSession = { user: null, profile: null, isAdmin: false };
    emailCodeSent = false;
    document.getElementById('otp-code').value = '';
    document.getElementById('otp-code').classList.add('hidden');
    document.getElementById('otp-code').removeAttribute('required');
    document.getElementById('btn-otp-submit').textContent = t(state.profile.language, 'send_login_code');
    activeStorageKey = GUEST_STORAGE_KEY;
    state = loadState(GUEST_STORAGE_KEY);
    myContestEntries = [];
    adminData = null;
    renderAll();
    await loadContests();
    closeAccessibleModal(authModal);
    toast('Signed out.');
  } catch (err) {
    toast(`Could not sign out: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
});

// Global Escape & Backdrop Close
[profModal, authModal, sosModal].forEach((m) => {
  m.addEventListener('click', (e) => { if (e.target === m) closeAccessibleModal(m); });
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') [profModal, authModal, sosModal].forEach(closeAccessibleModal);
});

// Boot PWA + Supabase Verified Session
registerPWA((canInstall) => {
  const btn = document.getElementById('btn-install-pwa');
  if (btn && canInstall) btn.classList.remove('hidden');
});
document.getElementById('btn-install-pwa').addEventListener('click', async () => {
  const accepted = await promptInstallPWA();
  if (accepted) document.getElementById('btn-install-pwa').classList.add('hidden');
});

(async () => {
  try {
    if (isCloudConfigured) {
      await activateCloudSession(await fetchVerifiedSession());
      await loadAdminConsole();
      supabase?.auth.onAuthStateChange(async (event, session) => {
        if (event === 'SIGNED_OUT' && cloudSession.user) {
          cloudSession = { user: null, profile: null, isAdmin: false };
          activeStorageKey = GUEST_STORAGE_KEY;
          state = loadState(GUEST_STORAGE_KEY);
          myContestEntries = [];
          adminData = null;
          renderAll();
          await loadContests();
        } else if (event === 'SIGNED_IN' && session?.user && session.user.id !== cloudSession.user?.id) {
          await activateCloudSession(await fetchVerifiedSession());
          await loadAdminConsole();
        }
      });
    }
    await Promise.all([loadContests(), loadAnnouncement(), loadHallOfFame(), loadRemoteCatalogs()]);
    renderAll();
  } catch (err) {
    toast(`Cloud account could not be loaded: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    renderAll();
  }
})();
