import { escapeHtml, getTodayStr } from '../lib/security.js';
import { kgToLbs, lbsToKg } from '../lib/macros.js';
import { initPoseLandmarker, evaluatePoseRep } from '../lib/pose.js';
import { t } from '../i18n/translations.js';
import { trackEvent } from '../lib/telemetry.js';

let trackerMode = 'off';
let camStream = null;
let rafId = null;
let reps = 0;
let repDown = false;
let isoElapsed = 0;
let isoLastTs = 0;
let isoPaused = false;
let restTimerInterval = null;
let restTimerEndsAt = 0;
let restTimerSeconds = 60;
let wakeLockSentinel = null;

async function requestWakeLock() {
  try {
    if (!('wakeLock' in navigator) || wakeLockSentinel) return;
    wakeLockSentinel = await navigator.wakeLock.request('screen');
    wakeLockSentinel.addEventListener('release', () => { wakeLockSentinel = null; });
  } catch (_) {
    wakeLockSentinel = null;
  }
}

async function releaseWakeLock() {
  try {
    if (wakeLockSentinel) {
      await wakeLockSentinel.release();
      wakeLockSentinel = null;
    }
  } catch (_) {
    wakeLockSentinel = null;
  }
}

export function getExercisePresentation(exercise, substituted, homeList = []) {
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

export function isDurationExercise(exercise, sets) {
  return exercise.type === 'duration' || /\b\d+(?:\.\d+)?\s*min(?:ute)?s?\b/i.test(sets);
}

const expandedGuides = new Set();

export function getExerciseGuide(name, fallbackNote = '') {
  const n = String(name || '').toLowerCase();
  if (/incline.*(press|bench)|decline.*push/.test(n)) {
    return {
      setup: 'Keep shoulder blades pulled back and down with feet planted firmly.',
      form: 'Lower with control until elbows reach ~45° from your torso, then press up smoothly.',
      tip: 'Exhale on the press; stop short of bouncing at the bottom.'
    };
  }
  if (/bench press|pushup|push-up/.test(n)) {
    return {
      setup: 'Brace your core and keep wrists stacked directly over elbows.',
      form: 'Lower your chest steadily under control, pause briefly, and press back up.',
      tip: 'Keep hips level — avoid sagging or flaring elbows wide.'
    };
  }
  if (/pulldown|chin-up|pull-up|dead hang|grip hang/.test(n)) {
    return {
      setup: 'Grip the bar or anchor just outside shoulder width and depress your shoulders.',
      form: 'Pull elbows down toward your sides while keeping your chest tall and ribs down.',
      tip: 'Pause at full stretch or hold with steady breathing — no shrugging.'
    };
  }
  if (/row/.test(n)) {
    return {
      setup: 'Keep a flat, braced back and neck neutral before starting the pull.',
      form: 'Drive elbows back and squeeze shoulder blades together for 1 second at peak.',
      tip: 'Control the return slowly; avoid jerking with momentum.'
    };
  }
  if (/squat|step-up|lunge/.test(n)) {
    return {
      setup: 'Stand tall with core braced and weight balanced across the whole foot.',
      form: 'Sit hips back and down, tracking knees over toes to a controlled depth, then drive up.',
      tip: 'Inhale on the way down; exhale as you stand.'
    };
  }
  if (/deadlift|rdl|hinge|swing|glute bridge/.test(n)) {
    return {
      setup: 'Keep the load close to your body with shoulders packed and spine neutral.',
      form: 'Push hips back (or drive hips up for bridges) until you feel hamstring/glute tension.',
      tip: 'Squeeze glutes at the top without overarching your lower back.'
    };
  }
  if (/plank|dead ?bug|pallof|crunch|wall sit/.test(n)) {
    return {
      setup: 'Tuck your pelvis slightly and brace your abs as if preparing for a light cough.',
      form: 'Hold or move slowly while keeping your lower back neutral and hips steady.',
      tip: 'Take slow, rhythmic breaths — never hold your breath.'
    };
  }
  if (/shoulder press|pike/.test(n)) {
    return {
      setup: 'Brace your core and squeeze glutes to protect your lower back.',
      form: 'Press overhead in a slight arc, finishing with biceps close to your ears.',
      tip: 'Lower gently under control; avoid excessive arching.'
    };
  }
  if (/lateral raise|face pull|y-t-w|rotation/.test(n)) {
    return {
      setup: 'Use a light, controllable load and keep shoulders down away from your ears.',
      form: 'Lead smoothly through the target joint with a brief pause at peak contraction.',
      tip: 'Keep reps strict — momentum reduces muscle tension.'
    };
  }
  if (/curl|tricep|extension/.test(n)) {
    return {
      setup: 'Pin your upper arms steady at your sides or overhead.',
      form: 'Bend and extend smoothly through a full comfortable range without swinging.',
      tip: 'Use a 2-second lowering phase for better control.'
    };
  }
  if (/carry|suitcase/.test(n)) {
    return {
      setup: 'Stand tall, pack your shoulders down, and brace your midsection evenly.',
      form: 'Walk with short, controlled steps without leaning to either side.',
      tip: 'Breathe calmly while maintaining grip and posture.'
    };
  }
  if (/calf/.test(n)) {
    return {
      setup: 'Keep knees nearly straight and hold a stable support if needed.',
      form: 'Press through the balls of your feet, pause 1 second at the top, and lower slowly.',
      tip: 'Avoid bouncing at the bottom stretch.'
    };
  }
  if (/walk|march|bike|rowing|shadowbox/.test(n)) {
    return {
      setup: 'Start with a relaxed posture — shoulders down, head tall.',
      form: 'Keep a steady, repeatable rhythm at a comfortable conversational pace (Zone 2).',
      tip: 'If you gasp for air, slow the pace slightly.'
    };
  }
  return {
    setup: 'Set up on a stable surface with core gently braced and shoulders packed.',
    form: fallbackNote || 'Move through a comfortable, controlled range on every rep.',
    tip: 'Exhale on effort and pause briefly at peak contraction.'
  };
}

export function renderWorkouts(ctx) {
  const { state, workoutPlans } = ctx;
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
  document.getElementById('workout-day-selector').innerHTML = plan.map((item, index) => {
    const loggedToday = state.loggedWorkoutDayToday?.date === getTodayStr() && Number(state.loggedWorkoutDayToday?.dayIndex) === index;
    return `
    <button type="button" data-wday="${index}" aria-pressed="${index === state.activeWorkoutDay}"
      class="rounded-lg border px-3 py-2 text-xs font-semibold ${index === state.activeWorkoutDay ? 'border-ember bg-ember/15 text-white' : 'border-borderc bg-obsidian/60 text-slate-300'}">
      ${escapeHtml(item.day)} · ${escapeHtml(item.title)}${loggedToday ? ' <span class="ml-1 text-mint">✓ Today</span>' : ''}
    </button>
  `;
  }).join('');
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
    const guideOpen = expandedGuides.has(ex.id);
    const guide = getExerciseGuide(presentation.name, presentation.note);
    const videoUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(`${presentation.name} proper form`)}`;
    return `
    <div class="space-y-2.5 rounded-xl border ${done ? 'border-mint/50 bg-mint/10' : 'border-borderc bg-obsidian/70'} p-3.5">
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0 flex-1">
          <div class="text-sm font-bold leading-snug text-white">${escapeHtml(presentation.name)}</div>
          <div class="mt-0.5 text-xs leading-relaxed text-slate-400">${escapeHtml(presentation.note)}${ex.homeSub && !substituted ? ` &bull; Home Sub: ${escapeHtml(ex.homeSub)}` : ''}</div>
        </div>
        <span class="shrink-0 whitespace-nowrap rounded-lg border border-skyc/25 bg-surface px-2.5 py-1 text-[11px] font-bold text-skyc">${escapeHtml(presentation.sets)}</span>
      </div>
      <div class="flex flex-wrap items-center gap-2 pt-0.5">
        <button type="button" data-ex="${escapeHtml(ex.id)}" aria-label="${escapeHtml(t(state.profile.language, done ? 'mark_incomplete' : 'mark_complete'))}: ${escapeHtml(presentation.name)}" aria-pressed="${done}" class="compact-btn inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-semibold ${done ? 'border-mint/50 bg-mint/15 text-mint' : 'border-borderc bg-surface/80 text-slate-200 hover:border-mint/40'}">${done ? `✓ ${escapeHtml(t(state.profile.language, 'done'))}` : escapeHtml(t(state.profile.language, 'mark_complete'))}</button>
        <button type="button" data-guide="${escapeHtml(ex.id)}" aria-expanded="${guideOpen}" class="compact-btn inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-borderc bg-surface/60 px-2.5 py-1.5 text-[11px] font-semibold text-slate-300 hover:border-skyc/40 hover:text-skyc">${guideOpen ? 'Hide guide ▴' : 'How to do ▾'}</button>
        ${isGym && ex.homeSub ? `<button type="button" data-swap="${escapeHtml(ex.id)}" aria-label="${escapeHtml(t(state.profile.language, substituted ? 'use_gym' : 'use_home'))} ${escapeHtml(t(state.profile.language, 'for_exercise'))} ${escapeHtml(substituted ? presentation.name : ex.name)}" class="compact-btn inline-flex items-center whitespace-nowrap rounded-lg border border-skyc/30 bg-skyc/10 px-2.5 py-1.5 text-[11px] font-semibold text-skyc hover:border-skyc/60">${substituted ? t(state.profile.language, 'use_gym') : t(state.profile.language, 'use_home')}</button>` : ''}
      </div>
      ${durationBased ? '' : `
        <div class="grid grid-cols-2 gap-2 pt-0.5">
          <label class="flex items-center gap-1.5 rounded-lg border border-borderc bg-obsidian/80 px-2.5 py-1 text-[11px] text-slate-400">
            <span class="shrink-0 uppercase">${loadUnit}</span>
            <input id="log-weight-${escapeHtml(ex.id)}" type="number" inputmode="decimal" min="0" max="${loadMax}" step="0.5" placeholder="0" aria-label="${escapeHtml(t(state.profile.language, 'load_for'))} ${escapeHtml(presentation.name)}" value="${escapeHtml(displayedLoad)}" data-log-field="weight" data-log-ex="${escapeHtml(ex.id)}" class="h-7 min-w-0 flex-1 bg-transparent text-right font-mono text-xs text-white focus:outline-none" />
          </label>
          <label class="flex items-center gap-1.5 rounded-lg border border-borderc bg-obsidian/80 px-2.5 py-1 text-[11px] text-slate-400">
            <span class="shrink-0 uppercase">${escapeHtml(t(state.profile.language, 'reps_placeholder'))}</span>
            <input id="log-reps-${escapeHtml(ex.id)}" type="number" inputmode="numeric" min="0" max="1000" step="1" placeholder="0" aria-label="${escapeHtml(t(state.profile.language, 'reps_for'))} ${escapeHtml(presentation.name)}" value="${escapeHtml(log.reps ?? '')}" data-log-field="reps" data-log-ex="${escapeHtml(ex.id)}" class="h-7 min-w-0 flex-1 bg-transparent text-right font-mono text-xs text-white focus:outline-none" />
          </label>
        </div>
      `}
      ${guideOpen ? `
        <div class="rounded-xl border border-skyc/25 bg-surface/60 p-3 text-xs text-slate-300 space-y-1.5">
          <div><strong class="text-white">Setup:</strong> ${escapeHtml(guide.setup)}</div>
          <div><strong class="text-white">Execution:</strong> ${escapeHtml(guide.form)}</div>
          <div><strong class="text-white">Tip:</strong> ${escapeHtml(guide.tip)}</div>
          <a href="${escapeHtml(videoUrl)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 pt-1 font-semibold text-skyc hover:underline">Watch form video &#8599;</a>
        </div>
      ` : ''}
    </div>
  `}).join('');
  const completionText = t(state.profile.language, 'exercise_completion', { done: doneCount, total: list.length });
  document.getElementById('workout-completion-text').textContent = completionText;
  const focusComp = document.getElementById('focus-completion-readout');
  if (focusComp) focusComp.textContent = completionText;
  const focusTitle = document.getElementById('focus-mode-title');
  if (focusTitle) focusTitle.textContent = `${day.day}: ${day.title}`;
  renderFocusExerciseCard(ctx, list, day.home, isGym);
}

let focusExIndex = 0;

function renderFocusExerciseCard(ctx, list = null, homeList = [], isGym = true) {
  const nameEl = document.getElementById('focus-exercise-name');
  if (!nameEl) return;
  const { state, workoutPlans } = ctx;
  if (!list) {
    const plan = workoutPlans[state.workoutGoal] || workoutPlans.recomp || [];
    const day = plan[state.activeWorkoutDay] || plan[0];
    if (!day) return;
    isGym = state.workoutEnv === 'gym' && state.profile.trainingPref !== 'home_only';
    list = isGym ? day.gym : day.home;
    homeList = day.home;
  }
  if (!list.length) return;
  if (focusExIndex >= list.length) focusExIndex = 0;
  if (focusExIndex < 0) focusExIndex = list.length - 1;
  const ex = list[focusExIndex];
  const done = Boolean(state.completedExercises[ex.id]);
  const substituted = isGym && ex.homeSub && state.swappedHomeSubs[ex.id];
  const pres = getExercisePresentation(ex, substituted, homeList);
  nameEl.textContent = pres.name;
  const setsEl = document.getElementById('focus-exercise-sets');
  if (setsEl) setsEl.textContent = `${pres.sets} · ${focusExIndex + 1}/${list.length}`;
  const noteEl = document.getElementById('focus-exercise-note');
  if (noteEl) noteEl.textContent = pres.note;
  const doneBtn = document.getElementById('btn-focus-done');
  if (doneBtn) {
    doneBtn.textContent = done ? '✓ Done' : 'Mark Done';
    doneBtn.className = done
      ? 'rounded-xl border border-mint/50 bg-mint/15 px-3.5 py-2 text-xs font-bold text-mint'
      : 'rounded-xl bg-mint px-3.5 py-2 text-xs font-bold text-obsidian';
    doneBtn.dataset.focusEx = ex.id;
  }
}

function playRestCompleteCue(soundEnabled = true) {
  try { navigator.vibrate?.([100, 50, 100]); } catch (_) {}
  if (!soundEnabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ac = new AudioCtx();
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = 'sine';
    osc.frequency.value = 880;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start();
    osc.stop(ac.currentTime + 0.18);
  } catch (_) {}
}

async function stopTracker() {
  if (rafId) cancelAnimationFrame(rafId);
  rafId = null;
  if (camStream) { camStream.getTracks().forEach((tr) => tr.stop()); camStream = null; }
}

function setIsoPaused(paused) {
  isoPaused = paused;
  isoLastTs = paused ? 0 : Date.now();
  const btn = document.getElementById('btn-iso-toggle');
  if (btn) btn.textContent = paused ? 'Resume' : 'Pause';
  const statusEl = document.getElementById('tracker-status');
  if (trackerMode === 'iso' && statusEl) {
    statusEl.textContent = paused ? 'Hold Paused' : 'Isometric Hold — Breathe Steadily';
  }
}

export async function stopWorkoutTracker() {
  if (trackerMode === 'iso') {
    setIsoPaused(true);
    return;
  }
  if (trackerMode === 'camera') {
    trackerMode = 'off';
    await stopTracker();
    document.getElementById('tracker-panel')?.classList.add('hidden');
  }
}

export function initWorkoutsView(ctx) {
  function updateRestTimer() {
    const isRunning = Boolean(restTimerInterval && restTimerEndsAt);
    const remaining = isRunning
      ? Math.max(0, Math.ceil((restTimerEndsAt - Date.now()) / 1000))
      : restTimerSeconds;
    restTimerSeconds = remaining;
    const formattedTime = `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`;
    document.getElementById('timer-display').textContent = formattedTime;
    const focusDisplay = document.getElementById('focus-timer-display');
    if (focusDisplay) focusDisplay.textContent = formattedTime;
    const bannerEl = document.getElementById('rest-timer-banner');
    const bannerDisplay = document.getElementById('rest-banner-display');
    const focusOpen = focusOverlay && !focusOverlay.classList.contains('hidden');
    if (bannerDisplay) bannerDisplay.textContent = formattedTime;
    if (bannerEl) {
      const showBanner = isRunning && !focusOpen;
      bannerEl.classList.toggle('hidden', !showBanner);
      bannerEl.classList.toggle('flex', showBanner);
    }
    if (isRunning && remaining === 0) {
      clearInterval(restTimerInterval);
      restTimerInterval = null;
      restTimerEndsAt = 0;
      if (!focusOpen) void releaseWakeLock();
      document.getElementById('btn-timer-toggle').textContent = t(ctx.state.profile.language, 'timer_start');
      const focusToggle = document.getElementById('btn-focus-timer-toggle');
      if (focusToggle) focusToggle.textContent = 'Start Rest';
      playRestCompleteCue(ctx.state.soundEnabled !== false);
      ctx.toast('Rest timer complete.');
    }
  }

  document.getElementById('workout-goal-select').addEventListener('change', (e) => {
    ctx.state.workoutGoal = e.target.value;
    ctx.state.activeWorkoutDay = 0;
    ctx.saveState();
    renderWorkouts(ctx);
  });

  document.getElementById('workout-day-selector').addEventListener('click', (e) => {
    const button = e.target.closest('[data-wday]');
    if (!button) return;
    ctx.state.activeWorkoutDay = Number(button.dataset.wday);
    ctx.saveState();
    renderWorkouts(ctx);
  });

  document.getElementById('exercise-list').addEventListener('click', (e) => {
    const toggle = e.target.closest('[data-ex]');
    if (toggle) {
      if (!ctx.requireActivePlan('track exercises', toggle)) return;
      const id = toggle.dataset.ex;
      ctx.state.completedExercises[id] = !ctx.state.completedExercises[id];
      ctx.saveState();
      renderWorkouts(ctx);
      return;
    }
    const guideBtn = e.target.closest('[data-guide]');
    if (guideBtn) {
      const id = guideBtn.dataset.guide;
      if (expandedGuides.has(id)) expandedGuides.delete(id);
      else expandedGuides.add(id);
      renderWorkouts(ctx);
      return;
    }
    const swap = e.target.closest('[data-swap]');
    if (swap) {
      const id = swap.dataset.swap;
      ctx.state.swappedHomeSubs[id] = !ctx.state.swappedHomeSubs[id];
      ctx.saveState();
      renderWorkouts(ctx);
    }
  });

  document.getElementById('exercise-list').addEventListener('change', (e) => {
    const input = e.target.closest('[data-log-field][data-log-ex]');
    if (!input) return;
    if (!ctx.requireActivePlan('save workout weights and reps', input)) return;
    const rawValue = input.value === '' ? null : Number(input.value);
    const value = rawValue !== null && input.dataset.logField === 'weight' && ctx.state.profile.unitSystem === 'imperial'
      ? lbsToKg(rawValue)
      : rawValue;
    if (rawValue !== null && (!Number.isFinite(value) || value < 0 || value > (input.dataset.logField === 'weight' ? 500 : 1000))) {
      ctx.toast('Enter a valid load or rep count.');
      input.value = '';
      return;
    }
    const id = input.dataset.logEx;
    ctx.state.exerciseLogs[id] = { ...ctx.state.exerciseLogs[id], [input.dataset.logField]: value };
    ctx.saveState();
  });

  document.getElementById('btn-finish-workout').addEventListener('click', (e) => {
    if (!ctx.requireActivePlan('log completed workouts', e.currentTarget)) return;
    const today = getTodayStr();
    const prev = ctx.state.loggedWorkoutDayToday;
    const activeDayIdx = Number(ctx.state.activeWorkoutDay) || 0;
    const plan = ctx.workoutPlans[ctx.state.workoutGoal] || ctx.workoutPlans.recomp || [];
    if (prev?.date === today && Number(prev.dayIndex) === activeDayIdx) {
      ctx.toast(`Day ${activeDayIdx + 1} is already logged today. Rotate to the next day for daily training.`);
      return;
    }
    if (prev?.date === today && Number(prev.dayIndex) !== activeDayIdx) {
      if (!window.confirm(`You already logged Day ${Number(prev.dayIndex) + 1} today. Log Day ${activeDayIdx + 1} as an extra session?`)) return;
    }
    const env = ctx.state.workoutEnv === 'home' || ctx.state.profile.trainingPref === 'home_only' ? 'home' : 'gym';
    ctx.state.calendarLogs[today] = env;
    ctx.state.loggedWorkoutDayToday = { date: today, dayIndex: activeDayIdx };
    const nextIdx = plan.length > 1 ? (activeDayIdx + 1) % plan.length : activeDayIdx;
    ctx.state.activeWorkoutDay = nextIdx;
    ctx.saveState();
    ctx.renderDashboard();
    ctx.renderCalendarAndScience();
    renderWorkouts(ctx);
    trackEvent('workout_logged', { env, goal: ctx.state.workoutGoal, day: activeDayIdx + 1 }, ctx.cloudSession.user?.id);
    ctx.toast(`Day ${activeDayIdx + 1} logged! Next up: Day ${nextIdx + 1}.`);
  });

  document.getElementById('rest-timer').addEventListener('click', (e) => {
    const preset = e.target.closest('[data-sec]');
    if (preset) {
      if (trackerMode === 'iso' && !isoPaused) setIsoPaused(true);
      clearInterval(restTimerInterval);
      restTimerInterval = null;
      restTimerEndsAt = 0;
      restTimerSeconds = Number(preset.dataset.sec);
      document.getElementById('btn-timer-toggle').textContent = t(ctx.state.profile.language, 'timer_start');
      updateRestTimer();
      return;
    }
    if (e.target.closest('#btn-timer-reset')) {
      clearInterval(restTimerInterval);
      restTimerInterval = null;
      restTimerEndsAt = 0;
      restTimerSeconds = 60;
      document.getElementById('btn-timer-toggle').textContent = t(ctx.state.profile.language, 'timer_start');
      updateRestTimer();
      return;
    }
    if (!e.target.closest('#btn-timer-toggle')) return;
    if (restTimerInterval) {
      clearInterval(restTimerInterval);
      restTimerInterval = null;
      restTimerSeconds = Math.max(0, Math.ceil((restTimerEndsAt - Date.now()) / 1000));
      restTimerEndsAt = 0;
      document.getElementById('btn-timer-toggle').textContent = t(ctx.state.profile.language, 'timer_resume');
      return;
    }
    if (trackerMode === 'iso' && !isoPaused) setIsoPaused(true);
    if (restTimerSeconds <= 0) restTimerSeconds = 60;
    restTimerEndsAt = Date.now() + restTimerSeconds * 1000;
    document.getElementById('btn-timer-toggle').textContent = t(ctx.state.profile.language, 'timer_pause');
    const focusToggle = document.getElementById('btn-focus-timer-toggle');
    if (focusToggle) focusToggle.textContent = 'Pause';
    void requestWakeLock();
    restTimerInterval = setInterval(updateRestTimer, 250);
    updateRestTimer();
  });

  document.getElementById('btn-rest-banner-pause')?.addEventListener('click', () => {
    document.getElementById('btn-timer-toggle')?.click();
    updateRestTimer();
  });
  document.getElementById('btn-rest-banner-expand')?.addEventListener('click', () => {
    document.getElementById('btn-focus-mode-open')?.click();
  });

  const focusOverlay = document.getElementById('modal-workout-focus');
  document.getElementById('btn-focus-mode-open')?.addEventListener('click', () => {
    if (!focusOverlay) return;
    const plan = ctx.workoutPlans[ctx.state.workoutGoal] || ctx.workoutPlans.recomp || [];
    const day = plan[ctx.state.activeWorkoutDay] || plan[0];
    const list = day ? (ctx.state.workoutEnv === 'gym' && ctx.state.profile.trainingPref !== 'home_only' ? day.gym : day.home) : [];
    const firstUndone = list.findIndex((ex) => !ctx.state.completedExercises[ex.id]);
    focusExIndex = firstUndone >= 0 ? firstUndone : 0;
    focusOverlay.classList.remove('hidden');
    focusOverlay.classList.add('flex');
    void requestWakeLock();
    renderFocusExerciseCard(ctx);
    updateRestTimer();
  });
  document.getElementById('btn-focus-prev')?.addEventListener('click', () => {
    focusExIndex -= 1;
    renderFocusExerciseCard(ctx);
  });
  document.getElementById('btn-focus-next')?.addEventListener('click', () => {
    focusExIndex += 1;
    renderFocusExerciseCard(ctx);
  });
  document.getElementById('btn-focus-done')?.addEventListener('click', (e) => {
    if (!ctx.requireActivePlan('track exercises', e.currentTarget)) return;
    const exId = e.currentTarget.dataset.focusEx;
    if (!exId) return;
    ctx.state.completedExercises[exId] = !ctx.state.completedExercises[exId];
    ctx.saveState();
    renderWorkouts(ctx);
  });
  document.getElementById('btn-focus-mode-close')?.addEventListener('click', () => {
    if (!focusOverlay) return;
    focusOverlay.classList.add('hidden');
    focusOverlay.classList.remove('flex');
    if (!restTimerInterval) void releaseWakeLock();
    updateRestTimer();
  });
  document.addEventListener('visibilitychange', () => {
    const focusOpen = focusOverlay && !focusOverlay.classList.contains('hidden');
    if (document.visibilityState === 'visible' && (focusOpen || restTimerInterval)) void requestWakeLock();
  });
  focusOverlay?.addEventListener('click', (e) => {
    const preset = e.target.closest('[data-focus-sec]');
    if (preset) {
      if (trackerMode === 'iso' && !isoPaused) setIsoPaused(true);
      clearInterval(restTimerInterval);
      restTimerInterval = null;
      restTimerEndsAt = 0;
      restTimerSeconds = Number(preset.dataset.focusSec);
      const focusToggle = document.getElementById('btn-focus-timer-toggle');
      if (focusToggle) focusToggle.textContent = 'Start Rest';
      document.getElementById('btn-timer-toggle').textContent = t(ctx.state.profile.language, 'timer_start');
      updateRestTimer();
      return;
    }
    if (e.target.closest('#btn-focus-timer-reset')) {
      clearInterval(restTimerInterval);
      restTimerInterval = null;
      restTimerEndsAt = 0;
      restTimerSeconds = 60;
      const focusToggle = document.getElementById('btn-focus-timer-toggle');
      if (focusToggle) focusToggle.textContent = 'Start Rest';
      document.getElementById('btn-timer-toggle').textContent = t(ctx.state.profile.language, 'timer_start');
      updateRestTimer();
      return;
    }
    if (e.target.closest('#btn-focus-timer-toggle')) {
      document.getElementById('btn-timer-toggle')?.click();
      const focusToggle = document.getElementById('btn-focus-timer-toggle');
      if (focusToggle) focusToggle.textContent = restTimerInterval ? 'Pause' : 'Resume';
    }
  });

  document.getElementById('btn-env-toggle').addEventListener('click', () => {
    ctx.state.workoutEnv = ctx.state.workoutEnv === 'gym' ? 'home' : 'gym';
    ctx.saveState();
    renderWorkouts(ctx);
    ctx.toast(`Switched to ${ctx.state.workoutEnv === 'gym' ? 'Gym' : 'Home Only'} mode`);
  });

  document.getElementById('tracker-mode-switch').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-tmode]');
    if (!btn) return;
    trackerMode = btn.dataset.tmode;
    await stopTracker();
    document.querySelectorAll('#tracker-mode-switch [data-tmode]').forEach((b) => {
      const active = b.dataset.tmode === trackerMode;
      b.classList.toggle('bg-surface', active);
      b.classList.toggle('ring-1', active);
      b.classList.toggle('ring-borderc', active);
    });
    const panel = document.getElementById('tracker-panel');
    const isoControls = document.getElementById('iso-timer-controls');
    const statusEl = document.getElementById('tracker-status');
    if (trackerMode === 'off') {
      panel.classList.add('hidden');
      isoControls?.classList.add('hidden');
      isoPaused = false;
      return;
    }
    panel.classList.remove('hidden');
    isoControls?.classList.toggle('hidden', trackerMode !== 'iso');
    reps = 0; isoElapsed = 0; isoLastTs = 0; isoPaused = false;

    const canvas = document.getElementById('tracker-canvas');
    const c2d = canvas.getContext('2d');
    const video = document.getElementById('tracker-video');

    if (trackerMode === 'camera') {
      if (!ctx.requireActivePlan('use Posture Camera', btn)) {
        trackerMode = 'off';
        panel.classList.add('hidden');
        return;
      }
      if (ctx.featureFlags && ctx.featureFlags.aiCamera === false) {
        statusEl.textContent = t(ctx.state.profile.language, 'feature_disabled_camera');
        return;
      }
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
          c2d.save();
          c2d.scale(-1, 1);
          c2d.drawImage(video, -canvas.width, 0, canvas.width, canvas.height);
          c2d.restore();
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
      setIsoPaused(false);
      const loop = () => {
        if (trackerMode !== 'iso') return;
        const now = Date.now();
        if (!isoPaused) {
          if (isoLastTs) isoElapsed += (now - isoLastTs) / 1000;
          isoLastTs = now;
        }
        c2d.fillStyle = '#0F172A';
        c2d.fillRect(0, 0, canvas.width, canvas.height);
        const r = 34 + ((Math.sin(isoElapsed * 1.4) + 1) / 2) * 14;
        c2d.strokeStyle = isoPaused ? '#F59E0B' : '#10B981'; c2d.lineWidth = 3;
        c2d.beginPath(); c2d.arc(160, 90, r, 0, Math.PI * 2); c2d.stroke();
        document.getElementById('tracker-metric').textContent = `Hold: ${Math.floor(isoElapsed)}s${isoPaused ? ' (Paused)' : ''}`;
        rafId = requestAnimationFrame(loop);
      };
      rafId = requestAnimationFrame(loop);
    }
  });

  document.getElementById('btn-iso-toggle')?.addEventListener('click', () => {
    if (trackerMode !== 'iso') return;
    setIsoPaused(!isoPaused);
  });
  document.getElementById('btn-iso-reset')?.addEventListener('click', () => {
    if (trackerMode !== 'iso') return;
    isoElapsed = 0;
    isoLastTs = isoPaused ? 0 : Date.now();
    document.getElementById('tracker-metric').textContent = `Hold: 0s${isoPaused ? ' (Paused)' : ''}`;
  });
  document.getElementById('tracker-canvas')?.addEventListener('click', () => {
    if (trackerMode === 'iso') setIsoPaused(!isoPaused);
  });
}