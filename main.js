import './styles/main.css';
import { createIcons, icons } from 'lucide';
import { escapeHtml, getTodayStr, sanitizeImportedState } from './lib/security.js';
import { calcTargets, kgToLbs, lbsToKg, cmToIn, inToCm, formatHeight } from './lib/macros.js';
import { computeNeverMissTwiceStreak } from './lib/streak.js';
import { isCloudConfigured, signInWithGoogleOAuth, sendEmailOtp, verifyEmailOtp, signOutCloud, fetchVerifiedSession } from './lib/supabase.js';
import { initPoseLandmarker, evaluatePoseRep } from './lib/pose.js';
import { scanMealPhoto } from './lib/vision.js';
import { getQuietStatus, fireSmartNotification } from './lib/notifications.js';
import { registerPWA, promptInstallPWA } from './lib/pwa.js';
import { openAccessibleModal, closeAccessibleModal } from './lib/a11y.js';
import { t, TRANSLATIONS } from './i18n/translations.js';
import { WORLD_FOODS, GOAL_WORKOUT_PLANS, SCIENCE_CARDS } from './data/catalog.js';

const STORAGE_KEY = 'apexsoma_prod_state_v1';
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
let cloudSession = { user: null, profile: null, isAdmin: false };
let trackerMode = 'off';
let camStream = null;
let rafId = null;
let reps = 0;
let repDown = false;
let isoElapsed = 0;
let isoLastTs = 0;

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const restored = sanitizeImportedState(JSON.parse(raw), DEFAULT_STATE);
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(restored)); } catch (_) {}
      return restored;
    }
  } catch (_) {}
  return JSON.parse(JSON.stringify(DEFAULT_STATE));
}

function saveState() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (_) {}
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
    list.innerHTML = '<span class="text-slate-400">No meals logged yet today. App data is stored on this device.</span>';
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
  renderAuthAndAdmin();
  createIcons({ icons });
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
  });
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
  document.getElementById('lbl-weight').textContent = imp ? 'Weight (lbs)' : 'Weight (kg)';
  document.getElementById('lbl-target').textContent = imp ? 'Target (lbs)' : 'Target (kg)';
  document.getElementById('lbl-height').textContent = imp ? 'Height (in)' : 'Height (cm)';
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

document.getElementById('profile-form').addEventListener('submit', (e) => {
  e.preventDefault();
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
  saveState();
  closeAccessibleModal(profModal);
  renderAll();
  toast('Settings saved!');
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
      cloudSession = await fetchVerifiedSession();
      closeAccessibleModal(authModal);
      renderAuthAndAdmin();
      toast('Signed in via verified Email OTP!');
    }
  } catch (err) { toast(err.message); }
});
document.getElementById('btn-signout').addEventListener('click', async () => {
  await signOutCloud();
  cloudSession = { user: null, profile: null, isAdmin: false };
  renderAuthAndAdmin();
  closeAccessibleModal(authModal);
  toast('Signed out.');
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
  if (isCloudConfigured) {
    cloudSession = await fetchVerifiedSession();
  }
  renderAll();
})();
