import './styles/main.css';
import { escapeHtml, getTodayStr, normalizeUsername, sanitizeImportedState } from './lib/security.js';
import { getBadgeMeta, resolvePlanState } from './lib/plan.js';
import { calcTargets, kgToLbs, lbsToKg, cmToIn, inToCm, formatHeight } from './lib/macros.js';
import { computeNeverMissTwiceStreak } from './lib/streak.js';
import {
  isCloudConfigured, supabase, signInWithGoogleOAuth, sendEmailOtp, verifyEmailOtp, signOutCloud,
  fetchVerifiedSession, loadCloudState, saveCloudState, fetchActiveContests,
  fetchAnnouncement, fetchFeatureFlags, fetchUserContestEntries, fetchHallOfFame,
  fetchGlobalFoods, fetchWorkoutTemplates, fetchAdminManagementReady, updateCloudUsername,
  checkUsernameAvailable, fetchPricingConfig, fetchUserProRequests, submitProRequest, redeemPromoCode
} from './lib/supabase.js';
import { fireSmartNotification } from './lib/notifications.js';
import { registerPWA, promptInstallPWA } from './lib/pwa.js';
import { openAccessibleModal, closeAccessibleModal } from './lib/a11y.js';
import { t, TRANSLATIONS } from './i18n/translations.js';
import { WORLD_FOODS, GOAL_WORKOUT_PLANS } from './data/catalog.js';
import { trackEvent } from './lib/telemetry.js';
import { renderNutrition, initNutritionView } from './views/nutrition.js';
import { renderWorkouts, initWorkoutsView, stopWorkoutTracker } from './views/workouts.js';
import {
  convertCheckinInputs, renderProgress, renderCalendarAndScience,
  renderContests, renderHallOfFame, initProgressView
} from './views/progress.js';

let adminModulePromise = null;
let adminViewInitialized = false;

async function ensureAdminView() {
  if (!adminModulePromise) adminModulePromise = import('./views/admin.js');
  const mod = await adminModulePromise;
  if (!adminViewInitialized) {
    mod.initAdminView(ctx);
    adminViewInitialized = true;
  }
  return mod;
}

async function loadAdminIfAuthorized() {
  if (!ctx.cloudSession.isAdmin) return;
  const mod = await ensureAdminView();
  await mod.loadAdminConsole(ctx);
}

function resetAdminModuleState() {
  if (adminModulePromise) void adminModulePromise.then((mod) => mod.resetAdminState());
}

const STORAGE_KEY = 'apexsoma_prod_state_v1';
const GUEST_STORAGE_KEY = STORAGE_KEY;
const NOW = new Date();
let toastTimeout = null;

const DEFAULT_STATE = {
  theme: 'dark',
  onboardingDismissed: false,
  tourCompleted: false,
  loggedWorkoutDayToday: null,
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
    phone: '',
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

let activeStorageKey = GUEST_STORAGE_KEY;
let cloudSyncQueue = Promise.resolve();
let profileInputUnits = 'metric';
let emailCodeSent = false;

const ctx = {
  state: loadState(),
  globalFoods: WORLD_FOODS,
  workoutPlans: GOAL_WORKOUT_PLANS,
  cloudSession: { user: null, profile: null, isAdmin: false },
  checkinInputUnits: 'metric',
  activeContests: [],
  myContestEntries: [],
  hallOfFameEntries: [],
  featureFlags: { aiCamera: true, photoMeals: true, maintenance: false },
  pricing: { monthlyLabel: '$2.99 / mo (₹199 / mo)', annualLabel: '$29.99 / yr (₹1,999 / yr)', trialDays: 7 },
  proRequests: [],
  previewCommunityAsGuest: false,
  saveState,
  toast,
  toastWithAction,
  renderDashboard,
  renderCalendarAndScience: () => renderCalendarAndScience(ctx),
  renderAnnouncement,
  renderFeatureFlags,
  getPlanState,
  requireActivePlan,
  openUpgradeModal,
  refreshPlanSession,
  loadContests,
  loadHallOfFame,
  loadRemoteCatalogs,
  sanitizeWorkoutExercise,
  setGuestPreview
};

profileInputUnits = ctx.state.profile.unitSystem;
ctx.checkinInputUnits = ctx.state.profile.unitSystem;

function resetDailyHabitsIfNeeded() {
  const today = getTodayStr();
  if (ctx.state.habitsDate !== today) {
    ctx.state.habitsDate = today;
    ctx.state.dailyHabits = { water: false, steps: false, proteinFirst: false, sleep: false };
  }
  if (ctx.state.workoutDate !== today) {
    ctx.state.workoutDate = today;
    ctx.state.completedExercises = {};
  }
}

resetDailyHabitsIfNeeded();

function saveState() {
  resetDailyHabitsIfNeeded();
  if (ctx.cloudSession.user) {
    ctx.state.loggedMeals.forEach((meal) => { if (!meal.id) meal.id = createUuid(); });
  }
  try { localStorage.setItem(activeStorageKey, JSON.stringify(ctx.state)); } catch (_) {}
  if (!ctx.cloudSession.user) return true;
  if (!getPlanState().canWriteLogs) return true;

  const userId = ctx.cloudSession.user.id;
  const accountStorageKey = activeStorageKey;
  const revision = `${Date.now()}-${Math.random()}`;
  localStorage.setItem(`${accountStorageKey}:pending`, revision);
  const snapshot = JSON.parse(JSON.stringify(ctx.state));
  const username = ctx.cloudSession.profile?.username;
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

function localizeToast(message) {
  if (ctx.state.profile.language !== 'es') return message;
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
  return message;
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
  action.textContent = label === 'Undo' ? t(ctx.state.profile.language, 'undo') : label;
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

function applyTheme() {
  const isLight = ctx.state.theme === 'light';
  document.documentElement.classList.toggle('light', isLight);
  document.documentElement.classList.toggle('dark', !isLight);
  document.getElementById('theme-icon-sun')?.classList.toggle('hidden', isLight);
  document.getElementById('theme-icon-moon')?.classList.toggle('hidden', !isLight);
  const label = document.getElementById('theme-toggle-label');
  if (label) label.textContent = isLight ? 'Dark Mode' : 'Light Mode';
  document.getElementById('btn-theme-toggle')?.setAttribute('aria-label', isLight ? 'Switch to dark mode' : 'Switch to light mode');
}

function applyI18n() {
  const lang = ctx.state.profile.language || 'en';
  const dict = TRANSLATIONS[lang] || TRANSLATIONS.en;
  document.documentElement.lang = lang;
  document.documentElement.dir = dict.rtl ? 'rtl' : 'ltr';
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(lang, el.getAttribute('data-i18n'), { name: ctx.state.profile.name || 'Athlete' });
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    el.setAttribute('placeholder', t(lang, el.getAttribute('data-i18n-placeholder')));
  });
  document.querySelectorAll('[data-i18n-aria-label]').forEach((el) => {
    el.setAttribute('aria-label', t(lang, el.getAttribute('data-i18n-aria-label')));
  });
}

function getPlanState() {
  return resolvePlanState(ctx.cloudSession);
}

function renderBadgeChipsHtml(badges) {
  return (badges || []).map((slug) => {
    const meta = getBadgeMeta(slug);
    return meta
      ? `<span class="rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${meta.tone}">${escapeHtml(meta.label)}</span>`
      : '';
  }).join('');
}

const DISMISSED_PLAN_KEY = 'apexsoma_dismissed_plan_strip';
const DISMISSED_ANNOUNCEMENT_KEY = 'apexsoma_dismissed_announcement';

function getSessionFlag(key) {
  try { return sessionStorage.getItem(key) || ''; } catch (_) { return ''; }
}
function setSessionFlag(key, value) {
  try { sessionStorage.setItem(key, value); } catch (_) {}
}

function renderPlanStatus() {
  const plan = getPlanState();
  const lang = ctx.state.profile.language || 'en';
  const pill = document.getElementById('header-plan-pill');
  const strip = document.getElementById('plan-status-strip');
  const stripCopy = document.getElementById('plan-strip-copy');
  const upgradeBtn = document.getElementById('btn-open-upgrade');
  const dismissBtn = document.getElementById('btn-dismiss-plan-strip');
  const accSummary = document.getElementById('account-plan-summary');
  const accBadges = document.getElementById('account-badges-list');

  const isExpired = plan.status === 'expired';
  const dismissedStrip = !isExpired && getSessionFlag(DISMISSED_PLAN_KEY) === '1';
  if (strip) {
    strip.classList.toggle('hidden', Boolean((ctx.cloudSession.isAdmin && plan.status === 'pro') || dismissedStrip));
  }
  dismissBtn?.classList.toggle('hidden', isExpired);

  if (pill) {
    if (plan.status === 'pro') {
      pill.textContent = ctx.cloudSession.isAdmin ? 'Admin Pro' : t(lang, 'plan_pro_pill');
      pill.className = 'rounded-full border border-mint/40 bg-mint/15 px-2.5 py-1 text-[11px] font-bold text-mint';
    } else if (plan.status === 'trial') {
      pill.textContent = t(lang, 'plan_trial_pill', { days: plan.daysLeft });
      pill.className = 'rounded-full border border-skyc/40 bg-skyc/10 px-2.5 py-1 text-[11px] font-bold text-skyc';
    } else if (plan.status === 'expired') {
      pill.textContent = t(lang, 'plan_expired_pill');
      pill.className = 'rounded-full border border-rosec/40 bg-rosec/15 px-2.5 py-1 text-[11px] font-bold text-rosec';
    } else {
      pill.textContent = t(lang, 'plan_guest_pill');
      pill.className = 'rounded-full border border-skyc/40 bg-skyc/10 px-2.5 py-1 text-[11px] font-bold text-skyc';
    }
  }
  if (stripCopy) {
    if (plan.status === 'pro') {
      const dateStr = plan.expiresAt ? new Date(plan.expiresAt).toLocaleDateString() : 'Active';
      stripCopy.textContent = ctx.cloudSession.isAdmin
        ? 'Admin privileges active.'
        : `Pro plan active until ${dateStr}. Full tracking & AI tools unlocked.`;
    } else if (plan.status === 'trial') {
      stripCopy.textContent = `7-day free trial active (${plan.daysLeft}d remaining).`;
    } else if (plan.status === 'expired') {
      stripCopy.textContent = '7-day trial ended — history, JSON export & contests stay open. Upgrade for tracking & AI.';
    } else {
      stripCopy.textContent = 'Sign in with email for a free 7-day trial of nutrition, workout & AI scan tools.';
    }
  }
  if (upgradeBtn) {
    upgradeBtn.classList.toggle('hidden', ctx.cloudSession.isAdmin && plan.status === 'pro');
    upgradeBtn.textContent = plan.status === 'guest' ? 'Start 7d Trial' : (plan.status === 'pro' ? 'Redeem Code' : t(lang, 'upgrade_cta'));
  }
  if (accSummary) {
    accSummary.textContent = plan.status === 'pro'
      ? (plan.expiresAt ? `Pro until ${new Date(plan.expiresAt).toLocaleDateString()}` : 'Pro Active')
      : plan.status === 'trial'
        ? `7d Trial · ${plan.daysLeft}d left`
        : plan.status === 'expired'
          ? 'Trial Expired'
          : 'Guest';
  }
  if (accBadges) {
    const html = renderBadgeChipsHtml(plan.badges);
    accBadges.innerHTML = html;
    accBadges.classList.toggle('hidden', !html);
  }
}

function openUpgradeModal(triggerEl = null) {
  const plan = getPlanState();
  const statusEl = document.getElementById('upgrade-status-copy');
  const mPrice = document.getElementById('upgrade-price-monthly');
  const aPrice = document.getElementById('upgrade-price-annual');
  if (mPrice) mPrice.textContent = ctx.pricing?.monthlyLabel || '$2.99 / mo (₹199 / mo)';
  if (aPrice) aPrice.textContent = ctx.pricing?.annualLabel || '$29.99 / yr (₹1,999 / yr)';
  if (statusEl) {
    statusEl.textContent = plan.status === 'expired'
      ? 'Your 7-day email trial has expired. Redeem a winner/promo code or request manual Pro activation below. Read-only history, JSON Backup Export, and Contests stay open.'
      : plan.status === 'pro'
        ? `Your Pro access is active${plan.expiresAt ? ` until ${new Date(plan.expiresAt).toLocaleDateString()}` : ''}. Redeem another code below to extend or add badges.`
        : `You have ${plan.daysLeft} day(s) left in your 7-day email trial.`;
  }
  const reqStatusEl = document.getElementById('pro-request-status');
  const latestReq = ctx.proRequests?.[0];
  if (reqStatusEl) {
    if (latestReq?.status === 'pending') {
      reqStatusEl.textContent = `Request pending (${latestReq.plan_choice === 'annual' ? 'Annual Pro' : 'Monthly Pro'}) — waiting for admin approval.`;
      reqStatusEl.classList.remove('hidden');
    } else if (latestReq?.status === 'approved') {
      reqStatusEl.textContent = 'Your latest Pro activation request was approved.';
      reqStatusEl.classList.remove('hidden');
    } else {
      reqStatusEl.classList.add('hidden');
    }
  }
  openAccessibleModal(document.getElementById('modal-upgrade'), triggerEl);
}

function requireActivePlan(actionLabel = 'continue', triggerEl = null) {
  const plan = getPlanState();
  if (plan.status === 'guest') {
    toast(`Sign in with email to start your 7-day free trial and ${actionLabel}.`);
    openAccessibleModal(document.getElementById('modal-auth'), triggerEl || document.getElementById('btn-profile-open'));
    return false;
  }
  if (!plan.canWriteLogs) {
    toast(`Your 7-day trial ended. Upgrade or redeem a code to ${actionLabel}.`);
    openUpgradeModal(triggerEl || document.getElementById('btn-open-upgrade'));
    return false;
  }
  return true;
}

async function refreshPlanSession() {
  if (!isCloudConfigured) return;
  const fresh = await fetchVerifiedSession();
  ctx.cloudSession = fresh;
  ctx.proRequests = fresh.user ? await fetchUserProRequests(fresh.user.id) : [];
  renderAuthAndAdmin();
}

let prevHabitCount = 0;

function triggerMiniConfetti(anchorEl, colors = ['#10B981', '#38BDF8', '#F97316', '#FBBF24']) {
  const rect = anchorEl?.getBoundingClientRect?.();
  if (!rect) return;
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  for (let i = 0; i < 12; i += 1) {
    const angle = (Math.PI * 2 * i) / 12 + (Math.random() - 0.5) * 0.35;
    const dist = 36 + Math.random() * 44;
    const dot = document.createElement('span');
    dot.className = 'apex-confetti-piece';
    dot.style.left = `${cx}px`;
    dot.style.top = `${cy}px`;
    dot.style.backgroundColor = colors[i % colors.length];
    dot.style.setProperty('--tx', `${Math.cos(angle) * dist}px`);
    dot.style.setProperty('--ty', `${Math.sin(angle) * dist - 18}px`);
    document.body.appendChild(dot);
    setTimeout(() => dot.remove(), 950);
  }
}

function renderDashboard() {
  const { state } = ctx;
  const u = state.profile.unitSystem;
  const uLbl = u === 'imperial' ? 'lbs' : 'kg';
  const wDisp = u === 'imperial' ? kgToLbs(state.profile.weight) : state.profile.weight.toFixed(1);
  const tDisp = u === 'imperial' ? kgToLbs(state.profile.targetWeight) : state.profile.targetWeight.toFixed(1);
  const { currentStreak } = computeNeverMissTwiceStreak(state.calendarLogs);

  document.getElementById('stat-current-weight').textContent = `${wDisp} ${uLbl}`;
  document.getElementById('stat-target-weight').textContent = `${tDisp} ${uLbl}`;
  document.getElementById('stat-height-badge').textContent = formatHeight(state.profile.height, u);
  document.getElementById('stat-streak').textContent = `${currentStreak}d`;
  const flameEl = document.getElementById('stat-streak-flame');
  flameEl?.classList.toggle('streak-flame-active', currentStreak > 0 && currentStreak < 3);
  flameEl?.classList.toggle('streak-milestone-flame', currentStreak >= 3);
  if ([3, 7, 14, 30].includes(currentStreak) && getSessionFlag('apexsoma_milestone_shown') !== String(currentStreak)) {
    setSessionFlag('apexsoma_milestone_shown', String(currentStreak));
    if (flameEl) triggerMiniConfetti(flameEl, ['#F97316', '#FBBF24', '#FB7185']);
    toast(`🔥 ${currentStreak}-day Never Miss Twice milestone!`);
  }

  const onboardCard = document.getElementById('onboarding-card');
  if (onboardCard) {
    const isFreshUser = !state.onboardingDismissed
      && state.loggedMeals.length === 0
      && state.checkins.length === 0
      && Object.keys(state.calendarLogs).length === 0;
    onboardCard.classList.toggle('hidden', !isFreshUser);
    if (isFreshUser) {
      document.getElementById('onboard-bodytype').value = state.profile.bodyType;
      document.getElementById('onboard-weight-lbl').textContent = t(state.profile.language, u === 'imperial' ? 'weight_imperial' : 'weight_metric');
      document.getElementById('onboard-target-lbl').textContent = t(state.profile.language, u === 'imperial' ? 'target_imperial' : 'target_metric');
      document.getElementById('onboard-weight').value = wDisp;
      document.getElementById('onboard-target').value = tDisp;
    }
  }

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
  const kcalBar = document.getElementById('dash-kcal-bar');
  const proBar = document.getElementById('dash-pro-bar');
  const carbBar = document.getElementById('dash-carb-bar');
  const fatBar = document.getElementById('dash-fat-bar');
  const kcalPct = targets.kcal > 0 ? Math.min(100, Math.round((logged.kcal / targets.kcal) * 100)) : 0;
  if (kcalBar && targets.kcal > 0) kcalBar.style.width = `${kcalPct}%`;
  if (proBar && targets.pro > 0) proBar.style.width = `${Math.min(100, Math.round((logged.pro / targets.pro) * 100))}%`;
  if (carbBar && targets.carb > 0) carbBar.style.width = `${Math.min(100, Math.round((logged.carb / targets.carb) * 100))}%`;
  if (fatBar && targets.fat > 0) fatBar.style.width = `${Math.min(100, Math.round((logged.fat / targets.fat) * 100))}%`;
  const kcalRing = document.getElementById('dash-kcal-ring');
  const kcalPctEl = document.getElementById('dash-kcal-pct');
  if (kcalRing) {
    const circ = 263.89;
    kcalRing.style.strokeDashoffset = String((circ * (1 - kcalPct / 100)).toFixed(2));
    kcalRing.setAttribute('stroke', kcalPct >= 95 ? '#10B981' : '#F97316');
  }
  if (kcalPctEl) kcalPctEl.textContent = `${kcalPct}%`;

  const wPlan = ctx.workoutPlans[state.workoutGoal] || ctx.workoutPlans.recomp || [];
  const activeDay = wPlan[state.activeWorkoutDay] || wPlan[0];
  const wTitleEl = document.getElementById('dash-workout-title');
  const wMetaEl = document.getElementById('dash-workout-meta');
  if (activeDay && wTitleEl && wMetaEl) {
    const isGym = state.workoutEnv === 'gym' && state.profile.trainingPref !== 'home_only';
    const exCount = (isGym ? activeDay.gym : activeDay.home)?.length || 0;
    wTitleEl.textContent = `${activeDay.day}: ${activeDay.title}`;
    wMetaEl.textContent = `${activeDay.focus} · ${exCount} exercises · ${isGym ? 'Gym' : 'Home'}`;
  }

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
  const habitScoreEl = document.getElementById('habit-score');
  habitScoreEl.textContent = `${completedHabits} / 4`;
  const allHabitsDone = completedHabits === 4;
  habitScoreEl.className = allHabitsDone
    ? 'rounded-full border border-mint/60 bg-mint/15 px-2.5 py-0.5 text-xs font-extrabold text-mint shadow-glowMint'
    : 'text-xs font-semibold text-mint';
  if (allHabitsDone && prevHabitCount < 4) {
    habitScoreEl.classList.add('animate-bounce');
    setTimeout(() => habitScoreEl.classList.remove('animate-bounce'), 1800);
    triggerMiniConfetti(habitScoreEl);
  }
  prevHabitCount = completedHabits;
  const guidanceKey = { standard: 'standard_guidance', lowappetite: 'low_appetite_guidance', recovery: 'recovery_guidance' }[state.eatingMode] || 'standard_guidance';
  document.getElementById('adaptive-mode-guidance').textContent = t(state.profile.language, guidanceKey);

  const quickWrap = document.getElementById('adaptive-quick-meals');
  if (quickWrap) {
    if (state.eatingMode === 'lowappetite' || state.eatingMode === 'recovery') {
      const lightDishes = [...ctx.globalFoods].sort((a, b) => a.kcal - b.kcal).slice(0, 2);
      ctx._adaptiveQuickDishes = lightDishes;
      quickWrap.innerHTML = lightDishes.map((dish, idx) =>
        `<button type="button" data-adaptive-meal="${idx}" class="rounded-lg border border-mint/40 bg-mint/10 px-2.5 py-1.5 text-xs font-semibold text-mint">+ ${escapeHtml(dish.name)} (${Number(dish.kcal)} kcal)</button>`
      ).join('');
      quickWrap.classList.toggle('hidden', !lightDishes.length);
    } else {
      quickWrap.classList.add('hidden');
      quickWrap.innerHTML = '';
    }
  }

  document.querySelectorAll('#daily-habits-grid [data-habit]').forEach((button) => {
    const done = Boolean(state.dailyHabits[button.dataset.habit]);
    button.setAttribute('aria-pressed', String(done));
    button.querySelector('.habit-state').textContent = done ? '✓' : '○';
    button.classList.toggle('border-mint/50', done);
    button.classList.toggle('bg-mint/15', done);
    button.classList.toggle('border-borderc', !done);
  });
}

function renderDashboardContestBanner() {
  const banner = document.getElementById('dash-contest-banner');
  if (!banner) return;
  const contests = ctx.activeContests || [];
  banner.classList.toggle('hidden', !contests.length);
  if (!contests.length) return;
  const first = contests[0];
  const titleEl = document.getElementById('dash-contest-title');
  const subEl = document.getElementById('dash-contest-subtitle');
  if (titleEl) {
    titleEl.textContent = contests.length > 1
      ? `${first.title} (+${contests.length - 1} more open)`
      : first.title;
  }
  if (subEl) subEl.textContent = first.reward || 'Open to contributors — view prizes & Hall of Fame.';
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
  const updatedPlans = Object.fromEntries(Object.entries(GOAL_WORKOUT_PLANS).map(([goal, days]) => [goal, [...days]]));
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
    days[template.day_index] = {
      day: `Day ${template.day_index + 1}`,
      title: String(template.title || '').slice(0, 100),
      focus: String(template.focus || '').slice(0, 240),
      gym: template.gym_exercises.map(sanitizeWorkoutExercise),
      home: template.home_exercises.map(sanitizeWorkoutExercise)
    };
    updatedPlans[template.goal] = days;
  }
  for (const goal of Object.keys(updatedPlans)) updatedPlans[goal] = updatedPlans[goal].filter(Boolean);
  ctx.workoutPlans = updatedPlans;
}

async function loadRemoteCatalogs() {
  if (!isCloudConfigured) return;
  try {
    const foods = await fetchGlobalFoods();
    ctx.globalFoods = foods.length
      ? foods.map((f) => ({ id: f.id, name: f.name, cuisine: f.cuisine, kcal: Number(f.kcal), pro: Number(f.protein_g), carb: Number(f.carbs_g), fat: Number(f.fat_g) }))
      : WORLD_FOODS;
    if (await fetchAdminManagementReady()) {
      const templates = await fetchWorkoutTemplates();
      if (templates.length) applyWorkoutTemplates(templates);
      else ctx.workoutPlans = GOAL_WORKOUT_PLANS;
    }
    renderNutrition(ctx);
    renderWorkouts(ctx);
  } catch (err) {
    toast(`Catalog data could not be loaded: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
}

let currentAnnouncementText = '';

function renderAnnouncement(value) {
  const banner = document.getElementById('announcement-banner');
  const textEl = document.getElementById('announcement-banner-text');
  if (!banner) return;
  const announcement = value || { enabled: false, text: '' };
  currentAnnouncementText = String(announcement.text || '').trim();
  if (textEl) textEl.textContent = currentAnnouncementText;
  const dismissed = currentAnnouncementText && getSessionFlag(DISMISSED_ANNOUNCEMENT_KEY) === currentAnnouncementText;
  banner.classList.toggle('hidden', !announcement.enabled || !currentAnnouncementText || Boolean(dismissed));
}

function renderFeatureFlags(flags = ctx.featureFlags) {
  ctx.featureFlags = { aiCamera: true, photoMeals: true, maintenance: false, ...(flags || {}) };
  document.getElementById('maintenance-banner')?.classList.toggle('hidden', !ctx.featureFlags.maintenance);
}

async function loadContests() {
  if (!isCloudConfigured) { ctx.activeContests = []; ctx.myContestEntries = []; renderContests(ctx); return; }
  try {
    const [contests, entries] = await Promise.all([
      fetchActiveContests(),
      ctx.cloudSession.user ? fetchUserContestEntries(ctx.cloudSession.user.id) : Promise.resolve([])
    ]);
    ctx.activeContests = contests;
    ctx.myContestEntries = entries;
    renderContests(ctx);
    renderDashboardContestBanner();
  } catch (err) {
    toast(`Could not load challenges: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
}

async function loadAnnouncement() {
  if (!isCloudConfigured) return;
  try {
    const [announcement, flags, pricing] = await Promise.all([fetchAnnouncement(), fetchFeatureFlags(), fetchPricingConfig()]);
    renderAnnouncement(announcement);
    renderFeatureFlags(flags);
    ctx.pricing = pricing;
  } catch (err) {
    toast(`Could not load announcement: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
}

async function loadHallOfFame() {
  if (!isCloudConfigured) { ctx.hallOfFameEntries = []; renderHallOfFame(ctx); return; }
  try {
    ctx.hallOfFameEntries = await fetchHallOfFame();
    renderHallOfFame(ctx);
  } catch (err) {
    toast(`Could not load community recognitions: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
}

function renderAuthAndAdmin() {
  const adminBtn = document.getElementById('nav-admin-btn');
  const mobileAdminBtn = document.getElementById('mobile-nav-admin-btn');
  const authDot = document.getElementById('header-auth-dot');
  const settingsAuthBtn = document.getElementById('btn-settings-auth');
  const signedIn = Boolean(ctx.cloudSession.user);
  const showAdmin = Boolean(ctx.cloudSession.isAdmin) && !ctx.previewCommunityAsGuest;
  document.getElementById('account-role-badge').classList.toggle('hidden', !ctx.cloudSession.isAdmin);
  document.getElementById('auth-modal-title').textContent = t(ctx.state.profile.language, signedIn ? 'auth_account' : 'auth_title');
  document.getElementById('auth-modal-description').textContent = signedIn
    ? t(ctx.state.profile.language, 'auth_account_description')
    : t(ctx.state.profile.language, 'auth_description');
  document.getElementById('btn-signout').classList.toggle('hidden', !signedIn);
  document.getElementById('otp-form').classList.toggle('hidden', signedIn);
  document.getElementById('btn-google-oauth').classList.toggle('hidden', signedIn);
  authDot?.classList.toggle('hidden', !signedIn);
  if (settingsAuthBtn) {
    if (signedIn) {
      const handle = ctx.cloudSession.profile?.username ? `@${ctx.cloudSession.profile.username}` : '';
      settingsAuthBtn.textContent = handle ? `${t(ctx.state.profile.language, 'sign_out')} (${handle})` : t(ctx.state.profile.language, 'sign_out');
      settingsAuthBtn.className = 'flex-1 rounded-lg border border-rosec/40 bg-rosec/10 px-3 py-2 text-[11px] font-bold text-rose-300';
    } else {
      settingsAuthBtn.textContent = t(ctx.state.profile.language, 'btn_signin');
      settingsAuthBtn.className = 'flex-1 rounded-lg bg-ember px-3 py-2 text-[11px] font-bold text-white';
    }
  }
  const syncCopy = document.getElementById('hero-sync-copy');
  if (syncCopy) syncCopy.textContent = t(ctx.state.profile.language, signedIn ? 'sync_copy_signed_in' : 'sync_copy');
  adminBtn?.classList.toggle('hidden', !showAdmin);
  mobileAdminBtn?.classList.toggle('hidden', !showAdmin);
  document.getElementById('guest-preview-banner')?.classList.toggle('hidden', !ctx.previewCommunityAsGuest);
  renderPlanStatus();
}

function setGuestPreview(enabled) {
  ctx.previewCommunityAsGuest = Boolean(enabled);
  const checkbox = document.getElementById('admin-guest-preview');
  if (checkbox) checkbox.checked = ctx.previewCommunityAsGuest;
  renderContests(ctx);
  renderHallOfFame(ctx);
  renderAuthAndAdmin();
  if (ctx.previewCommunityAsGuest) {
    switchTab('dashboard');
    toast('Guest Preview active — viewing as a visitor.');
  } else if (ctx.cloudSession.isAdmin) {
    switchTab('admin');
    toast('Exited Guest Preview.');
  }
}

function renderAll() {
  applyTheme();
  applyI18n();
  renderDashboard();
  renderNutrition(ctx);
  renderWorkouts(ctx);
  if (!document.getElementById('tab-science').classList.contains('hidden')) void renderProgress(ctx);
  renderCalendarAndScience(ctx);
  renderContests(ctx);
  renderHallOfFame(ctx);
  renderAnnouncement();
  renderAuthAndAdmin();
}

function mergeMealRows(cloudMeals, localMeals) {
  const mealsById = new Map();
  for (const meal of cloudMeals) {
    mealsById.set(meal.id, {
      id: meal.id, name: meal.name, kcal: Number(meal.kcal) || 0,
      pro: Number(meal.protein_g) || 0, carb: Number(meal.carbs_g) || 0, fat: Number(meal.fat_g) || 0, date: meal.log_date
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
    phone: profile.phone || fallback.phone || '',
    sex: profile.sex, age: Number(profile.age),
    weight: Number(profile.weight_kg), height: Number(profile.height_cm), targetWeight: Number(profile.target_weight_kg),
    bodyType: profile.body_type, diet: profile.diet, trainingPref: profile.training_pref,
    unitSystem: profile.unit_system, language: profile.language
  };
}

async function activateCloudSession(session) {
  if (!session.user) { ctx.cloudSession = session; return; }
  if (!session.profile?.username) throw new Error('Your Supabase profile is missing. Please try signing in again.');
  const accountStorageKey = `${STORAGE_KEY}:${session.user.id}`;
  const cachedState = loadStoredState(accountStorageKey);
  const localState = cachedState || JSON.parse(JSON.stringify(ctx.state));
  localState.loggedMeals.forEach((meal) => { if (!meal.id) meal.id = createUuid(); });
  const hasPendingChanges = localStorage.getItem(`${accountStorageKey}:pending`) !== null;
  const cloud = await loadCloudState(session.user.id);
  const preferCloudSettings = Boolean(cloud.preferences) && !hasPendingChanges;
  const localProfileChanged = JSON.stringify(localState.profile) !== JSON.stringify(DEFAULT_STATE.profile);
  const cloudCalendar = Object.fromEntries(cloud.calendar.map((entry) => [entry.log_date, entry.status]));
  const localRecords = cachedState && !hasPendingChanges ? { loggedMeals: [], calendarLogs: {}, checkins: [] } : localState;
  const wp = cloud.preferences?.workout_progress || {};
  const safeActivity = sanitizeImportedState({
    ...localState,
    dailyHabits: cloud.preferences?.daily_habits || localState.dailyHabits,
    habitsDate: cloud.preferences?.habits_date || localState.habitsDate,
    workoutDate: wp.workoutDate || localState.workoutDate,
    firstActivityDate: wp.firstActivityDate || localState.firstActivityDate,
    onboardingDismissed: Boolean(wp.onboardingDismissed || localState.onboardingDismissed),
    tourCompleted: Boolean(wp.tourCompleted || localState.tourCompleted),
    loggedWorkoutDayToday: wp.loggedWorkoutDayToday || localState.loggedWorkoutDayToday || null,
    workoutProgress: wp
  }, DEFAULT_STATE);
  const baseSettings = (preferCloudSettings || (!cachedState && !localProfileChanged)) ? {
    ...localState,
    profile: mapCloudProfile(cloud.profile, localState.profile),
    ...(cloud.preferences ? {
      workoutGoal: cloud.preferences.workout_goal, workoutEnv: cloud.preferences.workout_env,
      activeWorkoutDay: Number(cloud.preferences.active_workout_day) || 0,
      dayType: cloud.preferences.day_type, eatingMode: cloud.preferences.eating_mode,
      notifications: { ...DEFAULT_STATE.notifications, ...(cloud.preferences.notifications || {}) },
      dailyHabits: safeActivity.dailyHabits, habitsDate: safeActivity.habitsDate, workoutDate: safeActivity.workoutDate,
      exerciseLogs: safeActivity.exerciseLogs, completedExercises: safeActivity.completedExercises,
      swappedHomeSubs: safeActivity.swappedHomeSubs, soundEnabled: safeActivity.soundEnabled,
      onboardingDismissed: safeActivity.onboardingDismissed,
      tourCompleted: safeActivity.tourCompleted,
      loggedWorkoutDayToday: safeActivity.loggedWorkoutDayToday
    } : {})
  } : localState;

  const cloudCheckins = cloud.checkins.map((entry) => ({
    date: entry.log_date, weight: Number(entry.weight_kg), waist: entry.waist_cm ? Number(entry.waist_cm) : null
  }));
  const recordedDates = [
    ...cloud.calendar.map((e) => e.log_date), ...cloud.meals.map((e) => e.log_date),
    ...cloud.checkins.map((e) => e.log_date), ...localRecords.loggedMeals.map((e) => e.date),
    ...localRecords.checkins.map((e) => e.date), ...Object.keys(localRecords.calendarLogs)
  ].filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= getTodayStr()).sort();
  const firstActivityDate = recordedDates[0] && recordedDates[0] < safeActivity.firstActivityDate
    ? recordedDates[0] : safeActivity.firstActivityDate;
  const checkinsByDate = new Map(cloudCheckins.map((e) => [e.date, e]));
  for (const entry of localRecords.checkins) checkinsByDate.set(entry.date, entry);
  ctx.state = {
    ...baseSettings,
    firstActivityDate,
    loggedMeals: mergeMealRows(cloud.meals, localRecords.loggedMeals),
    calendarLogs: { ...cloudCalendar, ...localRecords.calendarLogs },
    checkins: [...checkinsByDate.values()].sort((a, b) => a.date.localeCompare(b.date))
  };
  resetDailyHabitsIfNeeded();
  activeStorageKey = accountStorageKey;
  ctx.cloudSession = session;
  ctx.proRequests = session.user ? await fetchUserProRequests(session.user.id) : [];
  saveState();
  renderAll();
  await loadContests();
  maybeOpenFirstLoginSetup();
}

function switchTab(target) {
  const next = target === 'admin' && !ctx.cloudSession.isAdmin ? 'dashboard' : target;
  if (next !== 'workouts') void stopWorkoutTracker();
  ['dashboard', 'nutrition', 'workouts', 'science', 'admin'].forEach((id) => {
    document.getElementById(`tab-${id}`)?.classList.toggle('hidden', id !== next);
  });
  document.querySelectorAll('[data-tab]').forEach((b) => {
    const active = b.dataset.tab === next;
    b.classList.toggle('active', active);
    b.setAttribute('aria-current', active ? 'page' : 'false');
    if (active) b.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  });
  trackEvent('tab_viewed', { tab: next }, ctx.cloudSession.user?.id);
  if (next === 'admin') void loadAdminIfAuthorized();
  if (next === 'science') void renderProgress(ctx);
}

// Navigation (shared by desktop header & mobile bottom bar)
document.querySelectorAll('[data-tab]').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

document.getElementById('btn-dash-log-meal')?.addEventListener('click', () => {
  document.querySelector('[data-tab="nutrition"]')?.click();
});
document.getElementById('btn-quick-scan-meal')?.addEventListener('click', () => {
  document.querySelector('[data-tab="nutrition"]')?.click();
  setTimeout(() => document.getElementById('food-photo-input')?.click(), 60);
});
document.getElementById('btn-quick-start-workout')?.addEventListener('click', () => {
  document.querySelector('[data-tab="workouts"]')?.click();
});
document.getElementById('btn-dash-open-workout')?.addEventListener('click', () => {
  document.querySelector('[data-tab="workouts"]')?.click();
});
document.getElementById('btn-quick-water')?.addEventListener('click', (e) => {
  if (!requireActivePlan('track hydration', e.currentTarget)) return;
  ctx.state.dailyHabits.water = true;
  saveState();
  renderDashboard();
  toast('Hydration anchor checked (+250ml logged)!');
});
document.getElementById('btn-dash-open-contests')?.addEventListener('click', () => {
  document.querySelector('[data-tab="science"]')?.click();
  setTimeout(() => document.getElementById('community-challenges-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
});

// Dashboard interactions + 15s First-Run Onboarding + 1-Tap Adaptive Meal Shortcuts
document.getElementById('onboarding-form')?.addEventListener('submit', (e) => {
  e.preventDefault();
  if (!requireActivePlan('save personalized targets', e.currentTarget)) return;
  const imp = ctx.state.profile.unitSystem === 'imperial';
  const rawW = Number(document.getElementById('onboard-weight').value);
  const rawT = Number(document.getElementById('onboard-target').value);
  const wKg = imp ? lbsToKg(rawW) : rawW;
  const tKg = imp ? lbsToKg(rawT) : rawT;
  if (!Number.isFinite(wKg) || wKg < 30 || wKg > 300 || !Number.isFinite(tKg) || tKg < 30 || tKg > 250) {
    toast('Enter valid current and target weights.');
    return;
  }
  ctx.state.profile.bodyType = document.getElementById('onboard-bodytype').value;
  ctx.state.profile.weight = wKg;
  ctx.state.profile.targetWeight = tKg;
  ctx.state.onboardingDismissed = true;
  saveState();
  renderDashboard();
  trackEvent('onboarding_completed', { bodyType: ctx.state.profile.bodyType }, ctx.cloudSession.user?.id);
  toast(t(ctx.state.profile.language, 'onboard_saved'));
});

document.getElementById('btn-onboard-skip')?.addEventListener('click', () => {
  ctx.state.onboardingDismissed = true;
  saveState();
  renderDashboard();
});

document.getElementById('adaptive-quick-meals')?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-adaptive-meal]');
  if (!btn) return;
  if (!requireActivePlan('log meals', btn)) return;
  const dish = ctx._adaptiveQuickDishes?.[Number(btn.dataset.adaptiveMeal)];
  if (!dish) return;
  ctx.state.loggedMeals.push({ name: dish.name, kcal: dish.kcal, pro: dish.pro, carb: dish.carb, fat: dish.fat, date: getTodayStr() });
  saveState();
  renderDashboard();
  renderNutrition(ctx);
  trackEvent('meal_logged', { source: 'adaptive_quick' }, ctx.cloudSession.user?.id);
  toast(`Logged ${dish.name}`);
});

document.getElementById('day-type-toggle').addEventListener('click', (e) => {
  const button = e.target.closest('[data-daytype]');
  if (!button) return;
  if (!requireActivePlan('change training day mode', button)) return;
  ctx.state.dayType = button.dataset.daytype;
  saveState();
  renderDashboard();
});

document.getElementById('eating-mode-cards').addEventListener('click', (e) => {
  const button = e.target.closest('[data-mode]');
  if (!button) return;
  if (!requireActivePlan('switch eating mode', button)) return;
  ctx.state.eatingMode = button.dataset.mode;
  saveState();
  renderDashboard();
});

document.getElementById('daily-habits-grid').addEventListener('click', (e) => {
  const button = e.target.closest('[data-habit]');
  if (!button) return;
  if (!requireActivePlan('track daily habits', button)) return;
  const key = button.dataset.habit;
  if (!Object.hasOwn(ctx.state.dailyHabits, key)) return;
  ctx.state.dailyHabits[key] = !ctx.state.dailyHabits[key];
  saveState();
  renderDashboard();
});

// Initialize feature view controllers
initNutritionView(ctx);
initWorkoutsView(ctx);
initProgressView(ctx);

// Profile, SOS & Auth Modals
const profModal = document.getElementById('modal-profile');
const sosModal = document.getElementById('modal-sos');
const authModal = document.getElementById('modal-auth');
const upgradeModal = document.getElementById('modal-upgrade');
const firstLoginModal = document.getElementById('modal-first-login');

let setupInputUnits = 'metric';
let setupUsernameAvailable = null;
let profUsernameAvailable = null;
let profUsernameTimer = null;
let setupUsernameTimer = null;
let profCheckSeq = 0;
let setupCheckSeq = 0;

function bindUsernameAvailabilityChecker(inputId, statusId, getSeq, setSeq, onResult) {
  const input = document.getElementById(inputId);
  const statusEl = document.getElementById(statusId);
  if (!input || !statusEl) return;
  input.addEventListener('input', () => {
    const raw = input.value.trim().replace(/^@/, '');
    const currentSeq = getSeq() + 1;
    setSeq(currentSeq);
    if (!raw) {
      statusEl.textContent = '3–20 letters, numbers, or underscores.';
      statusEl.className = 'mt-1 text-[11px] text-slate-400';
      onResult?.(null);
      return;
    }
    if (!/^[A-Za-z0-9_]{3,20}$/.test(raw)) {
      statusEl.textContent = 'Use 3–20 letters, numbers, or underscores only.';
      statusEl.className = 'mt-1 text-[11px] text-rosec';
      onResult?.(false);
      return;
    }
    const clean = raw.toLowerCase();
    if (ctx.cloudSession.profile?.username && clean === ctx.cloudSession.profile.username.toLowerCase()) {
      statusEl.textContent = `✓ @${clean} is your current username.`;
      statusEl.className = 'mt-1 text-[11px] text-mint font-semibold';
      onResult?.(true);
      return;
    }
    statusEl.textContent = 'Checking availability...';
    statusEl.className = 'mt-1 text-[11px] text-skyc';
    statusEl.classList.remove('hidden');
    const timer = inputId === 'setup-username' ? setupUsernameTimer : profUsernameTimer;
    clearTimeout(timer);
    const nextTimer = setTimeout(async () => {
      try {
        const available = await checkUsernameAvailable(clean);
        if (currentSeq !== getSeq()) return;
        statusEl.textContent = available ? `✓ @${clean} is available` : `✕ @${clean} is already taken`;
        statusEl.className = `mt-1 text-[11px] font-semibold ${available ? 'text-mint' : 'text-rosec'}`;
        onResult?.(available);
      } catch (_) {
        if (currentSeq !== getSeq()) return;
        statusEl.textContent = 'Could not check availability right now.';
        statusEl.className = 'mt-1 text-[11px] text-slate-400';
        onResult?.(null);
      }
    }, 350);
    if (inputId === 'setup-username') setupUsernameTimer = nextTimer;
    else profUsernameTimer = nextTimer;
  });
}

bindUsernameAvailabilityChecker(
  'setup-username', 'setup-username-status',
  () => setupCheckSeq, (v) => { setupCheckSeq = v; },
  (avail) => { setupUsernameAvailable = avail; }
);
bindUsernameAvailabilityChecker(
  'prof-username', 'prof-username-status',
  () => profCheckSeq, (v) => { profCheckSeq = v; },
  (avail) => { profUsernameAvailable = avail; }
);

function updateSetupUnitLabels(units) {
  const imp = units === 'imperial';
  const wLbl = document.getElementById('setup-weight-lbl');
  const hLbl = document.getElementById('setup-height-lbl');
  const tLbl = document.getElementById('setup-target-lbl');
  if (wLbl) wLbl.textContent = imp ? 'Weight (lbs)' : 'Weight (kg)';
  if (hLbl) hLbl.textContent = imp ? 'Height (in)' : 'Height (cm)';
  if (tLbl) tLbl.textContent = imp ? 'Target (lbs)' : 'Target (kg)';
}

let sosTimerInterval = null;
let sosSecondsLeft = 15;
let pendingFirstLoginAfterSos = false;

function clearSosTimer() {
  if (sosTimerInterval) {
    clearInterval(sosTimerInterval);
    sosTimerInterval = null;
  }
}

function closeSosModal() {
  clearSosTimer();
  closeAccessibleModal(sosModal);
  if (pendingFirstLoginAfterSos) {
    pendingFirstLoginAfterSos = false;
    maybeOpenFirstLoginSetup();
  }
}

function openSosModal(autoClose = false, triggerEl = null) {
  if (!sosModal) return;
  clearSosTimer();
  const countdownEl = document.getElementById('sos-countdown');
  const barEl = document.getElementById('sos-progress-bar');
  if (autoClose) {
    sosSecondsLeft = 15;
    if (countdownEl) { countdownEl.textContent = `${sosSecondsLeft}s`; countdownEl.classList.remove('hidden'); }
    if (barEl) { barEl.parentElement?.classList.remove('hidden'); barEl.style.width = '100%'; }
    sosTimerInterval = setInterval(() => {
      sosSecondsLeft -= 1;
      if (countdownEl) countdownEl.textContent = `${Math.max(0, sosSecondsLeft)}s`;
      if (barEl) barEl.style.width = `${Math.max(0, (sosSecondsLeft / 15) * 100)}%`;
      if (sosSecondsLeft <= 0) closeSosModal();
    }, 1000);
  } else {
    countdownEl?.classList.add('hidden');
    barEl?.parentElement?.classList.add('hidden');
  }
  openAccessibleModal(sosModal, triggerEl || document.getElementById('btn-profile-open'));
}

function maybeOpenFirstLoginSetup() {
  if (!firstLoginModal || !ctx.cloudSession.user || !ctx.cloudSession.profile) return;
  const s = ctx.state;
  const isFresh = !s.onboardingDismissed && s.loggedMeals.length === 0 && s.checkins.length === 0;
  if (!isFresh) return;
  if (sosModal && !sosModal.classList.contains('hidden')) {
    pendingFirstLoginAfterSos = true;
    return;
  }
  const imp = s.profile.unitSystem === 'imperial';
  setupInputUnits = s.profile.unitSystem;
  setupUsernameAvailable = true;
  document.getElementById('setup-username').value = ctx.cloudSession.profile.username || '';
  const st = document.getElementById('setup-username-status');
  if (st) {
    st.textContent = ctx.cloudSession.profile.username
      ? `Current handle: @${ctx.cloudSession.profile.username} (edit to choose a custom one)`
      : '3–20 letters, numbers, or underscores.';
    st.className = 'mt-1 text-[11px] text-slate-400';
  }
  document.getElementById('setup-name').value = s.profile.name || '';
  const setupPhoneEl = document.getElementById('setup-phone');
  if (setupPhoneEl) setupPhoneEl.value = s.profile.phone || ctx.cloudSession.user?.user_metadata?.phone_number || '';
  document.getElementById('setup-sex').value = s.profile.sex || 'male';
  document.getElementById('setup-age').value = s.profile.age || 25;
  document.getElementById('setup-bodytype').value = s.profile.bodyType || 'endomorph';
  document.getElementById('setup-units').value = setupInputUnits;
  document.getElementById('setup-weight').value = imp ? kgToLbs(s.profile.weight) : s.profile.weight;
  document.getElementById('setup-height').value = imp ? cmToIn(s.profile.height) : s.profile.height;
  document.getElementById('setup-target').value = imp ? kgToLbs(s.profile.targetWeight) : s.profile.targetWeight;
  document.getElementById('setup-training-pref').value = s.profile.trainingPref || 'hybrid';
  updateSetupUnitLabels(setupInputUnits);
  openAccessibleModal(firstLoginModal, document.getElementById('btn-profile-open'));
}

document.getElementById('setup-units')?.addEventListener('change', (e) => {
  const nextUnits = e.currentTarget.value;
  if (nextUnits === setupInputUnits) return;
  const fromImp = setupInputUnits === 'imperial';
  for (const id of ['setup-weight', 'setup-target']) {
    const inp = document.getElementById(id);
    if (inp?.value !== '' && Number.isFinite(Number(inp.value))) {
      inp.value = fromImp ? lbsToKg(inp.value) : kgToLbs(inp.value);
    }
  }
  const hInp = document.getElementById('setup-height');
  if (hInp?.value !== '' && Number.isFinite(Number(hInp.value))) {
    hInp.value = fromImp ? inToCm(hInp.value) : cmToIn(hInp.value);
  }
  setupInputUnits = nextUnits;
  updateSetupUnitLabels(nextUnits);
});

const skipFirstLogin = () => {
  ctx.state.onboardingDismissed = true;
  saveState();
  closeAccessibleModal(firstLoginModal);
  renderDashboard();
  maybeStartFirstSignupTour();
};
document.getElementById('btn-first-login-skip')?.addEventListener('click', skipFirstLogin);
document.getElementById('btn-first-login-skip-x')?.addEventListener('click', skipFirstLogin);

document.getElementById('first-login-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!ctx.cloudSession.user) return;
  let username;
  try {
    username = normalizeUsername(document.getElementById('setup-username').value);
    if (username !== ctx.cloudSession.profile.username) {
      if (setupUsernameAvailable === false) {
        toast(`@${username} is already taken. Choose another username.`);
        return;
      }
      const available = await checkUsernameAvailable(username);
      if (!available) {
        const st = document.getElementById('setup-username-status');
        if (st) { st.textContent = `✕ @${username} is already taken`; st.className = 'mt-1 text-[11px] font-semibold text-rosec'; }
        toast(`@${username} is already taken. Choose another username.`);
        return;
      }
      await cloudSyncQueue;
      await updateCloudUsername(ctx.cloudSession.user.id, username);
      ctx.cloudSession.profile.username = username;
    }
  } catch (err) {
    toast(err instanceof Error ? err.message : 'Please choose a valid username.');
    return;
  }

  const imp = setupInputUnits === 'imperial';
  const wKg = imp ? lbsToKg(Number(document.getElementById('setup-weight').value)) : Number(document.getElementById('setup-weight').value);
  const hCm = imp ? inToCm(Number(document.getElementById('setup-height').value)) : Number(document.getElementById('setup-height').value);
  const tKg = imp ? lbsToKg(Number(document.getElementById('setup-target').value)) : Number(document.getElementById('setup-target').value);
  if (!Number.isFinite(wKg) || wKg < 30 || wKg > 300 || !Number.isFinite(hCm) || hCm < 100 || hCm > 250 || !Number.isFinite(tKg) || tKg < 30 || tKg > 250) {
    toast('Enter valid weight, height, and target weight values.');
    return;
  }

  ctx.state.profile.name = document.getElementById('setup-name').value.trim().slice(0, 40) || 'Athlete';
  const setupPhoneVal = document.getElementById('setup-phone')?.value || '';
  ctx.state.profile.phone = setupPhoneVal.replace(/[^0-9+() -]/g, '').trim().slice(0, 24);
  ctx.state.profile.sex = document.getElementById('setup-sex').value;
  ctx.state.profile.age = Math.max(16, Math.min(100, Number(document.getElementById('setup-age').value) || 25));
  ctx.state.profile.bodyType = document.getElementById('setup-bodytype').value;
  ctx.state.profile.unitSystem = document.getElementById('setup-units').value;
  ctx.state.profile.weight = wKg;
  ctx.state.profile.height = hCm;
  ctx.state.profile.targetWeight = tKg;
  ctx.state.profile.trainingPref = document.getElementById('setup-training-pref').value;
  if (ctx.state.profile.trainingPref === 'home_only') ctx.state.workoutEnv = 'home';
  else if (ctx.state.profile.trainingPref === 'gym_only') ctx.state.workoutEnv = 'gym';
  ctx.state.onboardingDismissed = true;
  saveState();
  closeAccessibleModal(firstLoginModal);
  renderAll();
  trackEvent('onboarding_completed', { bodyType: ctx.state.profile.bodyType, source: 'first_login' }, ctx.cloudSession.user?.id);
  toast(`Welcome to ApexSoma, @${username}!`);
  maybeStartFirstSignupTour();
});

const TOUR_STEPS = [
  {
    tab: 'dashboard',
    title: "Today's HUD & Quick Actions",
    body: 'Track daily calories, protein, hydration, and your adaptive eating mode in one glance. Use the quick buttons to scan meals, open today’s workout, or check off water.'
  },
  {
    tab: 'nutrition',
    title: 'Nutrition & AI Meal Scan',
    body: 'Search global dishes, tap quick repeats, or snap a meal photo to estimate macros automatically. EXIF/GPS metadata is stripped on your device before scanning.'
  },
  {
    tab: 'workouts',
    title: 'Workouts, Form Guides & Posture Camera',
    body: 'Tap "How to do" on any exercise for step-by-step form cues & video links. Use the mirrored Posture Camera, Hold Timer, Rest Timer, or Focus Mode while training. Days rotate automatically for daily lifters.'
  },
  {
    tab: 'science',
    title: 'Progress, Contests & Settings',
    body: 'Your progress chart automatically reflects your current weight and check-ins. Join open contests for Pro rewards & Hall of Fame badges, and manage sign-in, units, or SOS anytime inside Settings.'
  }
];
const tourModal = document.getElementById('modal-tour');
let tourIndex = 0;

function renderTourStep() {
  const step = TOUR_STEPS[tourIndex];
  if (!step) return;
  switchTab(step.tab);
  document.getElementById('tour-step-badge').textContent = `Step ${tourIndex + 1} of ${TOUR_STEPS.length}`;
  document.getElementById('tour-title').textContent = step.title;
  document.getElementById('tour-body').textContent = step.body;
  document.getElementById('btn-tour-prev').disabled = tourIndex === 0;
  document.getElementById('btn-tour-next').textContent = tourIndex === TOUR_STEPS.length - 1 ? 'Start using ApexSoma' : 'Next';
  document.getElementById('tour-dots').innerHTML = TOUR_STEPS.map((_, idx) =>
    `<span class="h-1.5 rounded-full transition-all ${idx === tourIndex ? 'w-5 bg-ember' : 'w-1.5 bg-slate-600'}"></span>`
  ).join('');
}

function finishTour() {
  ctx.state.tourCompleted = true;
  saveState();
  closeAccessibleModal(tourModal);
  switchTab('dashboard');
}

function maybeStartFirstSignupTour() {
  if (!tourModal || !ctx.cloudSession.user || ctx.state.tourCompleted) return;
  tourIndex = 0;
  renderTourStep();
  openAccessibleModal(tourModal, document.getElementById('btn-profile-open'));
}

document.getElementById('btn-tour-skip')?.addEventListener('click', finishTour);
document.getElementById('btn-tour-prev')?.addEventListener('click', () => {
  if (tourIndex > 0) { tourIndex -= 1; renderTourStep(); }
});
document.getElementById('btn-tour-next')?.addEventListener('click', () => {
  if (tourIndex < TOUR_STEPS.length - 1) { tourIndex += 1; renderTourStep(); }
  else finishTour();
});
document.getElementById('btn-exit-guest-preview')?.addEventListener('click', () => setGuestPreview(false));
document.getElementById('btn-dismiss-plan-strip')?.addEventListener('click', () => {
  setSessionFlag(DISMISSED_PLAN_KEY, '1');
  document.getElementById('plan-status-strip')?.classList.add('hidden');
});
document.getElementById('btn-dismiss-announcement')?.addEventListener('click', () => {
  if (currentAnnouncementText) setSessionFlag(DISMISSED_ANNOUNCEMENT_KEY, currentAnnouncementText);
  document.getElementById('announcement-banner')?.classList.add('hidden');
});

document.getElementById('upgrade-plan-cards')?.addEventListener('click', (e) => {
  const card = e.target.closest('[data-select-plan]');
  if (!card) return;
  const choice = card.dataset.selectPlan === 'monthly' ? 'monthly' : 'annual';
  document.querySelectorAll('#upgrade-plan-cards [data-select-plan]').forEach((btn) => {
    const active = btn.dataset.selectPlan === choice;
    btn.classList.toggle('border-ember', active && choice === 'monthly');
    btn.classList.toggle('bg-ember/10', active && choice === 'monthly');
    btn.classList.toggle('border-mint', active && choice === 'annual');
    btn.classList.toggle('bg-mint/10', active && choice === 'annual');
    btn.classList.toggle('border-borderc', !active);
    btn.classList.toggle('bg-obsidian/60', !active);
  });
  const formSelect = document.querySelector('#pro-request-form select[name="plan_choice"]');
  if (formSelect) formSelect.value = choice;
  document.getElementById('pro-request-form')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});

document.getElementById('header-plan-pill')?.addEventListener('click', (e) => {
  if (getPlanState().status === 'guest') openAccessibleModal(authModal, e.currentTarget);
  else openUpgradeModal(e.currentTarget);
});
document.getElementById('btn-open-upgrade')?.addEventListener('click', (e) => {
  if (getPlanState().status === 'guest') openAccessibleModal(authModal, e.currentTarget);
  else openUpgradeModal(e.currentTarget);
});
document.getElementById('btn-profile-upgrade')?.addEventListener('click', (e) => {
  closeAccessibleModal(profModal);
  if (getPlanState().status === 'guest') openAccessibleModal(authModal, e.currentTarget);
  else openUpgradeModal(e.currentTarget);
});
document.getElementById('btn-upgrade-close')?.addEventListener('click', () => closeAccessibleModal(upgradeModal));

document.getElementById('promo-redeem-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!ctx.cloudSession.user) {
    closeAccessibleModal(upgradeModal);
    openAccessibleModal(authModal, document.getElementById('btn-profile-open'));
    return;
  }
  const input = document.getElementById('promo-code-input');
  const code = String(input?.value || '').trim().toUpperCase();
  if (!code) return;
  try {
    const res = await redeemPromoCode(code);
    input.value = '';
    await refreshPlanSession();
    openUpgradeModal();
    toast(`Code ${res.code} redeemed!`);
  } catch (err) {
    toast(err instanceof Error ? err.message : 'Could not redeem code.');
  }
});

document.getElementById('pro-request-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!ctx.cloudSession.user) {
    closeAccessibleModal(upgradeModal);
    openAccessibleModal(authModal, document.getElementById('btn-profile-open'));
    return;
  }
  const values = new FormData(e.currentTarget);
  try {
    await submitProRequest({
      userId: ctx.cloudSession.user.id,
      username: ctx.cloudSession.profile?.username || 'athlete',
      planChoice: String(values.get('plan_choice') || 'monthly'),
      note: String(values.get('note') || '')
    });
    e.currentTarget.reset();
    await refreshPlanSession();
    openUpgradeModal();
    toast('Pro activation request submitted.');
  } catch (err) {
    toast(err instanceof Error ? err.message : 'Could not submit request.');
  }
});

document.getElementById('btn-sos-open')?.addEventListener('click', (e) => {
  closeAccessibleModal(profModal);
  openSosModal(false, e.currentTarget);
});
document.getElementById('btn-sos-close')?.addEventListener('click', closeSosModal);
document.getElementById('btn-sos-done')?.addEventListener('click', closeSosModal);

function updateProfileUnitLabels(units) {
  const imperial = units === 'imperial';
  const lang = ctx.state.profile.language;
  document.getElementById('lbl-weight').textContent = t(lang, imperial ? 'weight_imperial' : 'weight_metric');
  document.getElementById('lbl-target').textContent = t(lang, imperial ? 'target_imperial' : 'target_metric');
  document.getElementById('lbl-height').textContent = t(lang, imperial ? 'height_imperial' : 'height_metric');
  document.getElementById('prof-height').step = '0.1';
}

function populateProfileInputs() {
  const { state, cloudSession } = ctx;
  const imp = state.profile.unitSystem === 'imperial';
  profileInputUnits = state.profile.unitSystem;
  updateProfileUnitLabels(profileInputUnits);
  document.getElementById('account-role-badge').classList.toggle('hidden', !cloudSession.isAdmin);
  const usernameInput = document.getElementById('prof-username');
  const emailInput = document.getElementById('account-email');
  usernameInput.value = cloudSession.profile?.username || '';
  usernameInput.disabled = !cloudSession.user;
  usernameInput.required = Boolean(cloudSession.user);
  emailInput.value = cloudSession.user?.email || '';
  emailInput.placeholder = cloudSession.user ? '' : t(state.profile.language, 'email_signin_hint');
  document.getElementById('account-details-help').textContent = cloudSession.user
    ? t(state.profile.language, 'username_help_signed_in')
    : t(state.profile.language, 'username_help_signed_out');
  const profUserStatus = document.getElementById('prof-username-status');
  if (profUserStatus) { profUserStatus.textContent = ''; profUserStatus.classList.add('hidden'); }
  profUsernameAvailable = true;
  document.getElementById('prof-name').value = state.profile.name;
  const profPhoneEl = document.getElementById('prof-phone');
  if (profPhoneEl) profPhoneEl.value = state.profile.phone || '';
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
  ctx.state.theme = ctx.state.theme === 'light' ? 'dark' : 'light';
  saveState();
  applyTheme();
});
document.getElementById('btn-test-notif').addEventListener('click', async () => {
  const res = await fireSmartNotification(ctx.state.notifications, 'ApexSoma', 'Time for your daily protein anchor!');
  toast(res.delivered ? 'Notification sent!' : `Silenced: ${res.reason}`);
});

document.getElementById('profile-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (ctx.cloudSession.user) {
    try {
      const username = normalizeUsername(document.getElementById('prof-username').value);
      if (username !== ctx.cloudSession.profile.username) {
        if (profUsernameAvailable === false) {
          toast(`@${username} is already taken. Choose another username.`);
          return;
        }
        const available = await checkUsernameAvailable(username);
        if (!available) {
          const st = document.getElementById('prof-username-status');
          if (st) { st.textContent = `✕ @${username} is already taken`; st.className = 'mt-1 text-[11px] font-semibold text-rosec'; }
          toast(`@${username} is already taken. Choose another username.`);
          return;
        }
        await cloudSyncQueue;
        await updateCloudUsername(ctx.cloudSession.user.id, username);
        ctx.cloudSession.profile.username = username;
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
  const wKg = inputIsImperial ? lbsToKg(rawW) : rawW;
  const tKg = inputIsImperial ? lbsToKg(rawT) : rawT;
  const hCm = inputIsImperial ? inToCm(rawH) : rawH;
  if (!Number.isFinite(wKg) || wKg < 30 || wKg > 300 || !Number.isFinite(hCm) || hCm < 100 || hCm > 250 || !Number.isFinite(tKg) || tKg < 30 || tKg > 250) {
    toast('Enter valid weight, height, and target weight values.');
    return;
  }
  ctx.state.profile.name = document.getElementById('prof-name').value.trim().slice(0, 40) || 'Athlete';
  const profPhoneVal = document.getElementById('prof-phone')?.value || '';
  ctx.state.profile.phone = profPhoneVal.replace(/[^0-9+() -]/g, '').trim().slice(0, 24);
  ctx.state.profile.sex = document.getElementById('prof-sex').value;
  ctx.state.profile.age = Math.max(16, Math.min(100, Number(document.getElementById('prof-age').value) || 25));
  ctx.state.profile.weight = wKg;
  ctx.state.profile.targetWeight = tKg;
  ctx.state.profile.height = hCm;
  ctx.state.profile.bodyType = document.getElementById('prof-bodytype').value;
  convertCheckinInputs(ctx, ctx.checkinInputUnits, nextUnits);
  ctx.state.profile.unitSystem = nextUnits;
  ctx.state.profile.language = document.getElementById('prof-lang').value;
  ctx.state.notifications = {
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

document.getElementById('btn-export-json').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(ctx.state, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = 'apexsoma-backup.json'; a.click();
  URL.revokeObjectURL(url);
});
document.getElementById('input-import-json').addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (ev) => {
    try {
      ctx.state = sanitizeImportedState(JSON.parse(ev.target.result), DEFAULT_STATE);
      ctx.state.loggedMeals.forEach((meal) => { delete meal.id; });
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

document.getElementById('btn-settings-auth')?.addEventListener('click', async (e) => {
  if (ctx.cloudSession.user) {
    closeAccessibleModal(profModal);
    document.getElementById('btn-signout')?.click();
  } else {
    closeAccessibleModal(profModal);
    renderAuthAndAdmin();
    openAccessibleModal(authModal, e.currentTarget);
  }
});
document.getElementById('btn-auth-close').addEventListener('click', () => closeAccessibleModal(authModal));
document.getElementById('btn-google-oauth').addEventListener('click', async () => {
  try { await signInWithGoogleOAuth(); } catch (err) { toast(err.message); }
});
document.getElementById('otp-email').addEventListener('input', () => {
  if (!emailCodeSent) return;
  emailCodeSent = false;
  document.getElementById('otp-optional-fields')?.classList.remove('hidden');
  document.getElementById('otp-code').value = '';
  document.getElementById('otp-code').classList.add('hidden');
  document.getElementById('otp-code').removeAttribute('required');
  document.getElementById('btn-otp-submit').textContent = t(ctx.state.profile.language, 'send_login_code');
});
document.getElementById('otp-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('otp-email').value.trim();
  const code = document.getElementById('otp-code').value.trim();
  const fullName = document.getElementById('otp-name')?.value.trim() || '';
  const phoneNumber = document.getElementById('otp-phone')?.value.trim() || '';
  try {
    if (!emailCodeSent) {
      await sendEmailOtp(email, { full_name: fullName, phone_number: phoneNumber });
      emailCodeSent = true;
      document.getElementById('otp-optional-fields')?.classList.add('hidden');
      document.getElementById('otp-code').classList.remove('hidden');
      document.getElementById('otp-code').setAttribute('required', '');
      document.getElementById('btn-otp-submit').textContent = t(ctx.state.profile.language, 'verify_code');
      document.getElementById('otp-code').focus();
      toast('6-digit OTP sent to your email!');
    } else {
      await verifyEmailOtp(email, code);
      await activateCloudSession(await fetchVerifiedSession());
      emailCodeSent = false;
      document.getElementById('otp-optional-fields')?.classList.remove('hidden');
      const nEl = document.getElementById('otp-name');
      const pEl = document.getElementById('otp-phone');
      if (nEl) nEl.value = '';
      if (pEl) pEl.value = '';
      closeAccessibleModal(authModal);
      await loadAdminIfAuthorized();
      toast('Signed in via verified Email OTP!');
    }
  } catch (err) { toast(err.message); }
});
document.getElementById('btn-signout').addEventListener('click', async () => {
  try {
    await cloudSyncQueue;
    await signOutCloud();
    ctx.cloudSession = { user: null, profile: null, isAdmin: false };
    ctx.proRequests = [];
    emailCodeSent = false;
    document.getElementById('otp-optional-fields')?.classList.remove('hidden');
    const nEl = document.getElementById('otp-name');
    const pEl = document.getElementById('otp-phone');
    if (nEl) nEl.value = '';
    if (pEl) pEl.value = '';
    document.getElementById('otp-code').value = '';
    document.getElementById('otp-code').classList.add('hidden');
    document.getElementById('otp-code').removeAttribute('required');
    document.getElementById('btn-otp-submit').textContent = t(ctx.state.profile.language, 'send_login_code');
    activeStorageKey = GUEST_STORAGE_KEY;
    ctx.state = loadState(GUEST_STORAGE_KEY);
    ctx.myContestEntries = [];
    resetAdminModuleState();
    document.getElementById('tab-admin')?.classList.add('hidden');
    switchTab('dashboard');
    renderAll();
    await loadContests();
    closeAccessibleModal(authModal);
    toast('Signed out.');
  } catch (err) {
    toast(`Could not sign out: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
});

[profModal, authModal, upgradeModal, firstLoginModal].filter(Boolean).forEach((m) => {
  m.addEventListener('click', (e) => { if (e.target === m) closeAccessibleModal(m); });
});
sosModal?.addEventListener('click', (e) => {
  if (e.target === sosModal) closeSosModal();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (sosModal && !sosModal.classList.contains('hidden')) closeSosModal();
    [profModal, authModal, upgradeModal, firstLoginModal].filter(Boolean).forEach(closeAccessibleModal);
  }
});

// Display Gentle Reset (SOS) message for 15 seconds on every app open
openSosModal(true, null);

registerPWA((canInstall) => {
  const btn = document.getElementById('btn-install-pwa');
  if (btn && canInstall) btn.classList.remove('hidden');
  const banner = document.getElementById('pwa-install-banner');
  if (banner && canInstall && getSessionFlag('apexsoma_dismissed_pwa_banner') !== '1') {
    banner.classList.remove('hidden');
    banner.classList.add('flex');
  }
});
document.getElementById('btn-install-pwa').addEventListener('click', async () => {
  if (await promptInstallPWA()) {
    document.getElementById('btn-install-pwa').classList.add('hidden');
    document.getElementById('pwa-install-banner')?.classList.add('hidden');
  }
});
document.getElementById('btn-pwa-banner-install')?.addEventListener('click', async () => {
  if (await promptInstallPWA()) {
    document.getElementById('btn-install-pwa')?.classList.add('hidden');
    const banner = document.getElementById('pwa-install-banner');
    banner?.classList.add('hidden');
    banner?.classList.remove('flex');
  }
});
document.getElementById('btn-pwa-banner-dismiss')?.addEventListener('click', () => {
  setSessionFlag('apexsoma_dismissed_pwa_banner', '1');
  const banner = document.getElementById('pwa-install-banner');
  banner?.classList.add('hidden');
  banner?.classList.remove('flex');
});

function updateOfflineIndicator() {
  const pill = document.getElementById('offline-status-pill');
  if (!pill) return;
  pill.classList.toggle('hidden', navigator.onLine !== false);
}
window.addEventListener('online', updateOfflineIndicator);
window.addEventListener('offline', updateOfflineIndicator);
updateOfflineIndicator();

(async () => {
  try {
    if (isCloudConfigured) {
      await activateCloudSession(await fetchVerifiedSession());
      await loadAdminIfAuthorized();
      supabase?.auth.onAuthStateChange(async (event, session) => {
        if (event === 'SIGNED_OUT' && ctx.cloudSession.user) {
          ctx.cloudSession = { user: null, profile: null, isAdmin: false };
          ctx.proRequests = [];
          activeStorageKey = GUEST_STORAGE_KEY;
          ctx.state = loadState(GUEST_STORAGE_KEY);
          ctx.myContestEntries = [];
          resetAdminModuleState();
          document.getElementById('tab-admin')?.classList.add('hidden');
          switchTab('dashboard');
          renderAll();
          await loadContests();
        } else if (event === 'SIGNED_IN' && session?.user && session.user.id !== ctx.cloudSession.user?.id) {
          await activateCloudSession(await fetchVerifiedSession());
          await loadAdminIfAuthorized();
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