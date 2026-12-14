import './styles/main.css';
import { createIcons, icons } from 'lucide';
import { escapeHtml, getTodayStr, normalizeUsername, sanitizeImportedState } from './lib/security.js';
import { calcTargets, kgToLbs, lbsToKg, cmToIn, inToCm, formatHeight } from './lib/macros.js';
import { computeNeverMissTwiceStreak } from './lib/streak.js';
import {
  isCloudConfigured, signInWithGoogleOAuth, sendEmailOtp, verifyEmailOtp, signOutCloud,
  fetchVerifiedSession, loadCloudState, saveCloudState, fetchActiveContests,
  fetchAnnouncement, fetchUserContestEntries, submitContestEntry, fetchAdminData,
  createContest, setContestActive, saveAnnouncement, updateCloudUsername
} from './lib/supabase.js';
import { initPoseLandmarker, evaluatePoseRep } from './lib/pose.js';
import { scanMealPhoto } from './lib/vision.js';
import { getQuietStatus, fireSmartNotification } from './lib/notifications.js';
import { registerPWA, promptInstallPWA } from './lib/pwa.js';
import { openAccessibleModal, closeAccessibleModal } from './lib/a11y.js';
import { t, TRANSLATIONS } from './i18n/translations.js';
import { WORLD_FOODS, GOAL_WORKOUT_PLANS, SCIENCE_CARDS } from './data/catalog.js';

const STORAGE_KEY = 'apexsoma_prod_state_v1';
const GUEST_STORAGE_KEY = STORAGE_KEY;
const NOW = new Date();

const DEFAULT_STATE = {
  theme: 'dark',
  dayType: 'training',
  eatingMode: 'standard',
  workoutEnv: 'gym',
  workoutGoal: 'recomp',
  activeWorkoutDay: 0,
  calYear: NOW.getFullYear(),
  calMonth: NOW.getMonth(),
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
  }
};

let state = loadState();
let activeStorageKey = GUEST_STORAGE_KEY;
let cloudSession = { user: null, profile: null, isAdmin: false };
let cloudSyncQueue = Promise.resolve();
let activeContests = [];
let myContestEntries = [];
let adminData = null;
let trackerMode = 'off';
let camStream = null;
let rafId = null;
let reps = 0;
let repDown = false;
let isoElapsed = 0;
let isoLastTs = 0;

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
  txt.textContent = msg;
  el.classList.remove('hidden');
  el.classList.add('flex');
  setTimeout(() => { el.classList.add('hidden'); el.classList.remove('flex'); }, 2800);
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
}

function renderNutrition() {
  const sel = document.getElementById('world-food-select');
  sel.innerHTML = WORLD_FOODS.map((f, i) =>
    `<option value="${i}">${escapeHtml(`[${f.cuisine}] ${f.name} (${f.kcal} kcal, ${f.pro}g P)`)}</option>`
  ).join('');

  const list = document.getElementById('logged-meals-list');
  const todayMeals = state.loggedMeals
    .map((meal, index) => ({ meal, index }))
    .filter(({ meal }) => meal.date === getTodayStr());
  if (!todayMeals.length) {
    list.innerHTML = `<span class="text-slate-400">No meals logged yet today. ${cloudSession.user ? 'Your account syncs meals across devices.' : 'Guest data stays on this device.'}</span>`;
    return;
  }
  list.innerHTML = todayMeals.map(({ meal: m, index }) => `
    <span class="inline-flex items-center gap-1.5 rounded-lg border border-borderc bg-surface px-2.5 py-1 text-xs">
      <span>${escapeHtml(m.name)} (${Number(m.kcal)} kcal, ${Number(m.pro)}g P)</span>
      <button type="button" data-rm-meal="${index}" class="text-rosec font-bold">&times;</button>
    </span>
  `).join('');
}

function renderWorkouts() {
  const plan = GOAL_WORKOUT_PLANS[state.workoutGoal] || GOAL_WORKOUT_PLANS.recomp;
  const day = plan[state.activeWorkoutDay] || plan[0];
  const isGym = state.workoutEnv === 'gym' && state.profile.trainingPref !== 'home_only';
  const list = isGym ? day.gym : day.home;
  document.getElementById('active-workout-title').textContent = `${day.day}: ${day.title}`;
  document.getElementById('active-workout-focus').textContent = day.focus;
  document.getElementById('exercise-list').innerHTML = list.map((ex) => `
    <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-borderc bg-obsidian/70 p-3.5">
      <div>
        <div class="text-sm font-bold text-white">${escapeHtml(ex.name)}</div>
        <div class="text-xs text-slate-400">${escapeHtml(ex.note)}${ex.homeSub ? ` &bull; Home Sub: ${escapeHtml(ex.homeSub)}` : ''}</div>
      </div>
      <span class="rounded-lg bg-surface px-2.5 py-1 text-xs font-semibold text-skyc">${escapeHtml(ex.sets)}</span>
    </div>
  `).join('');
}

function renderCalendarAndScience() {
  const year = state.calYear;
  const month = state.calMonth;
  const todayStr = getTodayStr();
  const names = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  document.getElementById('cal-month-label').textContent = `${names[month]} ${year}`;

  const firstDay = new Date(year, month, 1).getDay();
  const days = new Date(year, month + 1, 0).getDate();
  let html = '';
  for (let b = 0; b < firstDay; b++) html += '<div class="h-10"></div>';
  for (let d = 1; d <= days; d++) {
    const key = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const isToday = key === todayStr;
    const st = state.calendarLogs[key] || '';
    const badge = st ? st.toUpperCase() : (key < todayStr ? 'MISS' : '');
    const cls = st === 'gym' ? 'border-ember bg-ember/20 text-white'
      : st === 'home' ? 'border-skyc bg-skyc/20 text-white'
      : st === 'rest' ? 'border-mint bg-mint/15 text-white'
      : isToday ? 'border-ember ring-2 ring-ember/50 text-white' : 'border-borderc bg-obsidian/60 text-slate-500';
    html += `<button type="button" data-caldate="${key}" class="cal-day-btn flex h-11 flex-col items-center justify-center rounded-xl border text-xs font-bold ${cls}"><span>${d}</span><span class="text-[9px]">${badge}</span></button>`;
  }
  document.getElementById('calendar-grid').innerHTML = html;

  const cards = SCIENCE_CARDS[state.profile.bodyType] || SCIENCE_CARDS.endomorph;
  document.getElementById('science-cards-grid').innerHTML = cards.map((c) => `
    <div class="glass-card rounded-2xl p-4 space-y-2 text-xs">
      <div class="font-bold text-white">${escapeHtml(c.title)}</div>
      <p class="text-slate-300 leading-relaxed">${escapeHtml(c.body)}</p>
      <a href="${escapeHtml(c.url)}" target="_blank" rel="noopener noreferrer" class="inline-block font-semibold text-skyc hover:underline">Source: ${escapeHtml(c.label)} &rarr;</a>
    </div>
  `).join('');
}

function renderAuthAndAdmin() {
  const badge = document.getElementById('auth-status-label');
  const adminBtn = document.getElementById('nav-admin-btn');
  if (cloudSession.user) {
    badge.textContent = cloudSession.profile?.username ? `@${cloudSession.profile.username}` : 'Synced';
  } else {
    badge.textContent = t(state.profile.language, 'btn_signin');
  }
  adminBtn.classList.toggle('hidden', !cloudSession.isAdmin);
}

function renderAll() {
  applyTheme();
  applyI18n();
  renderDashboard();
  renderNutrition();
  renderWorkouts();
  renderCalendarAndScience();
  renderContests();
  renderAnnouncement();
  renderAuthAndAdmin();
  createIcons({ icons });
}

function renderContests() {
  const container = document.getElementById('contests-list');
  if (!container) return;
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

function renderAdminConsole() {
  if (!adminData) return;
  const contests = document.getElementById('admin-contests-list');
  contests.innerHTML = adminData.contests.length ? adminData.contests.map((contest) => `
    <article class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-borderc bg-obsidian/60 p-3">
      <div>
        <strong class="text-white">${escapeHtml(contest.title)}</strong>
        <span class="ml-2">${contest.active ? 'Open' : 'Closed'}</span>
      </div>
      <button type="button" data-contest-toggle="${escapeHtml(contest.id)}" data-active="${contest.active ? 'true' : 'false'}" class="rounded-lg border border-borderc px-3 py-1.5">${contest.active ? 'Close entries' : 'Reopen entries'}</button>
    </article>
  `).join('') : '<p>No challenges have been created.</p>';

  const contestNames = new Map(adminData.contests.map((contest) => [contest.id, contest.title]));
  const entries = document.getElementById('admin-contest-entries');
  entries.innerHTML = adminData.entries.length ? adminData.entries.map((entry) => `
    <article class="rounded-xl border border-borderc bg-obsidian/60 p-3">
      <div class="font-semibold text-white">${escapeHtml(contestNames.get(entry.contest_id) || 'Challenge')} · @${escapeHtml(entry.username)}</div>
      <p class="mt-1 whitespace-pre-wrap">${escapeHtml(entry.detail)}</p>
    </article>
  `).join('') : '<p>No entries have been submitted.</p>';

  const announcementForm = document.getElementById('admin-announcement-form');
  announcementForm.elements.enabled.checked = Boolean(adminData.announcement.enabled);
  announcementForm.elements.text.value = adminData.announcement.text || '';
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
    ? { loggedMeals: [], calendarLogs: {} }
    : localState;
  const baseSettings = (preferCloudSettings || (!cachedState && !localProfileChanged)) ? {
    ...localState,
    profile: mapCloudProfile(cloud.profile, localState.profile),
    ...(cloud.preferences ? {
      workoutGoal: cloud.preferences.workout_goal,
      workoutEnv: cloud.preferences.workout_env,
      activeWorkoutDay: Number(cloud.preferences.active_workout_day) || 0,
      dayType: cloud.preferences.day_type,
      eatingMode: cloud.preferences.eating_mode,
      notifications: { ...DEFAULT_STATE.notifications, ...(cloud.preferences.notifications || {}) }
    } : {})
  } : localState;

  state = {
    ...baseSettings,
    loggedMeals: mergeMealRows(cloud.meals, localRecords.loggedMeals),
    calendarLogs: { ...cloudCalendar, ...localState.calendarLogs }
  };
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
    document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === target));
    if (target === 'admin') void loadAdminConsole();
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

document.getElementById('admin-contest-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!cloudSession.isAdmin) return;
  const form = e.currentTarget;
  const values = new FormData(form);
  const title = String(values.get('title') || '').trim();
  const reward = String(values.get('reward') || '').trim();
  const description = String(values.get('description') || '').trim();
  if (!title || title.length > 80 || !reward || reward.length > 100 || !description || description.length > 500) {
    toast('Enter a title, reward, and description within the indicated limits.');
    return;
  }
  try {
    await createContest({
      title,
      reward,
      description,
      active: form.elements.active.checked
    });
    form.reset();
    await Promise.all([loadAdminConsole(), loadContests()]);
    toast('Challenge published.');
  } catch (err) {
    toast(`Could not publish challenge: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
});

document.getElementById('admin-contests-list').addEventListener('click', async (e) => {
  const button = e.target.closest('[data-contest-toggle]');
  if (!button || !cloudSession.isAdmin) return;
  try {
    await setContestActive(button.dataset.contestToggle, button.dataset.active !== 'true');
    await Promise.all([loadAdminConsole(), loadContests()]);
    toast('Challenge status updated.');
  } catch (err) {
    toast(`Could not update challenge: ${err instanceof Error ? err.message : 'Unexpected error'}`);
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
  try {
    await saveAnnouncement(announcement);
    renderAnnouncement(announcement);
    await loadAdminConsole();
    toast('Announcement saved.');
  } catch (err) {
    toast(`Could not save announcement: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
});

// Log World Dish (works for guests locally)
document.getElementById('btn-log-world-food').addEventListener('click', () => {
  const idx = Number(document.getElementById('world-food-select').value) || 0;
  const dish = WORLD_FOODS[idx];
  if (!dish) return;
  state.loggedMeals.push({ name: dish.name, kcal: dish.kcal, pro: dish.pro, carb: dish.carb, fat: dish.fat, date: getTodayStr() });
  saveState();
  renderDashboard();
  renderNutrition();
  toast(`Logged ${dish.name}`);
});

document.getElementById('logged-meals-list').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-rm-meal]');
  if (!btn) return;
  state.loggedMeals.splice(Number(btn.dataset.rmMeal), 1);
  saveState();
  renderDashboard();
  renderNutrition();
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
      statusEl.textContent = `AI Estimate (${res.estimate.confidence}): ${res.estimate.name} — ${res.estimate.kcal} kcal, ${res.estimate.pro}g P`;
      state.loggedMeals.push({ ...res.estimate, date: getTodayStr() });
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
      const loop = () => {
        if (trackerMode !== 'camera') return;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const result = landmarker.detectForVideo(video, performance.now());
        const lm = result?.landmarks?.[0];
        if (lm) {
          const evalRes = evaluatePoseRep(lm, 'squats');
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
function populateProfileInputs() {
  const imp = state.profile.unitSystem === 'imperial';
  const usernameInput = document.getElementById('prof-username');
  const emailInput = document.getElementById('account-email');
  const accountHelp = document.getElementById('account-details-help');
  document.getElementById('lbl-weight').textContent = imp ? 'Weight (lbs)' : 'Weight (kg)';
  document.getElementById('lbl-target').textContent = imp ? 'Target (lbs)' : 'Target (kg)';
  document.getElementById('lbl-height').textContent = imp ? 'Height (in)' : 'Height (cm)';
  usernameInput.value = cloudSession.profile?.username || '';
  usernameInput.disabled = !cloudSession.user;
  usernameInput.required = Boolean(cloudSession.user);
  emailInput.value = cloudSession.user?.email || '';
  emailInput.placeholder = cloudSession.user ? '' : 'Sign in to view your email';
  accountHelp.textContent = cloudSession.user
    ? 'Your username is public on challenge entries. Use 3–20 letters, numbers, or underscores.'
    : 'Sign in to edit your account username. Display name and fitness settings are available below.';
  document.getElementById('prof-name').value = state.profile.name;
  document.getElementById('prof-sex').value = state.profile.sex;
  document.getElementById('prof-age').value = state.profile.age;
  document.getElementById('prof-weight').value = imp ? kgToLbs(state.profile.weight) : state.profile.weight;
  document.getElementById('prof-target').value = imp ? kgToLbs(state.profile.targetWeight) : state.profile.targetWeight;
  document.getElementById('prof-height').value = imp ? cmToIn(state.profile.height) : state.profile.height;
  document.getElementById('prof-bodytype').value = state.profile.bodyType;
  document.getElementById('prof-units').value = state.profile.unitSystem;
  document.getElementById('prof-lang').value = state.profile.language;
}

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

  const prevImp = state.profile.unitSystem === 'imperial';
  const nextUnits = document.getElementById('prof-units').value;
  const rawW = Number(document.getElementById('prof-weight').value) || 80;
  const rawT = Number(document.getElementById('prof-target').value) || 72;
  const rawH = Number(document.getElementById('prof-height').value) || 175;

  state.profile.name = document.getElementById('prof-name').value.trim().slice(0, 40) || 'Athlete';
  state.profile.sex = document.getElementById('prof-sex').value;
  state.profile.age = Math.max(16, Math.min(100, Number(document.getElementById('prof-age').value) || 25));
  state.profile.weight = prevImp ? lbsToKg(rawW) : rawW;
  state.profile.targetWeight = prevImp ? lbsToKg(rawT) : rawT;
  state.profile.height = prevImp ? inToCm(rawH) : rawH;
  state.profile.bodyType = document.getElementById('prof-bodytype').value;
  state.profile.unitSystem = nextUnits;
  state.profile.language = document.getElementById('prof-lang').value;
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
});

// Cloud Auth Modal (Real Supabase Google OAuth + Email OTP)
const authModal = document.getElementById('modal-auth');
document.getElementById('btn-auth-open').addEventListener('click', (e) => openAccessibleModal(authModal, e.currentTarget));
document.getElementById('btn-auth-close').addEventListener('click', () => closeAccessibleModal(authModal));
document.getElementById('btn-google-oauth').addEventListener('click', async () => {
  try { await signInWithGoogleOAuth(); } catch (err) { toast(err.message); }
});
document.getElementById('otp-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('otp-email').value.trim();
  const code = document.getElementById('otp-code').value.trim();
  try {
    if (!code) {
      await sendEmailOtp(email);
      document.getElementById('otp-code').classList.remove('hidden');
      toast('6-digit OTP sent to your email!');
    } else {
      await verifyEmailOtp(email, code);
      await activateCloudSession(await fetchVerifiedSession());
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
[profModal, authModal].forEach((m) => {
  m.addEventListener('click', (e) => { if (e.target === m) closeAccessibleModal(m); });
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') [profModal, authModal].forEach(closeAccessibleModal);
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
    }
    await Promise.all([loadContests(), loadAnnouncement()]);
    renderAll();
  } catch (err) {
    toast(`Cloud account could not be loaded: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    renderAll();
  }
})();
