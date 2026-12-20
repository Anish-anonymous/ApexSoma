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
    <div class="space-y-2.5 rounded-xl border ${done ? 'border-mint/50 bg-mint/10' : 'border-borderc bg-obsidian/70'} p-3.5">
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0 flex-1">
          <div class="text-sm font-bold leading-snug text-white">${escapeHtml(presentation.name)}</div>
          <div class="mt-0.5 text-xs leading-relaxed text-slate-400">${escapeHtml(presentation.note)}${ex.homeSub && !substituted ? ` &bull; Home Sub: ${escapeHtml(ex.homeSub)}` : ''}</div>
        </div>
        <span class="shrink-0 whitespace-nowrap rounded-lg border border-skyc/25 bg-surface px-2.5 py-1 text-[11px] font-bold text-skyc">${escapeHtml(presentation.sets)}</span>
      </div>
      <div class="flex flex-wrap items-center gap-2 pt-0.5">
        <button type="button" data-ex="${escapeHtml(ex.id)}" aria-label="${escapeHtml(t(state.profile.language, done ? 'mark_incomplete' : 'mark_complete'))}: ${escapeHtml(presentation.name)}" aria-pressed="${done}" class="compact-btn inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-semibold ${done ? 'border-mint/50 bg-mint/15 text-mint' : 'border-borderc bg-surface/80 text-slate-200 hover:border-mint/40'}">${done ? `✓ ${escapeHtml(t(state.profile.language, 'done'))}` : escapeHtml(t(state.profile.language, 'mark_complete'))}</button>
        ${isGym && ex.homeSub ? `<button type="button" data-swap="${escapeHtml(ex.id)}" aria-label="${escapeHtml(t(state.profile.language, substituted ? 'use_gym' : 'use_home'))} ${escapeHtml(t(state.profile.language, 'for_exercise'))} ${escapeHtml(substituted ? presentation.name : ex.name)}" class="compact-btn inline-flex items-center whitespace-nowrap rounded-lg border border-skyc/30 bg-skyc/10 px-2.5 py-1.5 text-[11px] font-semibold text-skyc hover:border-skyc/60">${substituted ? t(state.profile.language, 'use_gym') : t(state.profile.language, 'use_home')}</button>` : ''}
        ${durationBased ? '' : `
          <div class="ml-auto flex items-center gap-1.5">
            <label class="sr-only" for="log-weight-${escapeHtml(ex.id)}">${escapeHtml(t(state.profile.language, 'load_for'))} ${escapeHtml(presentation.name)}</label>
            <input id="log-weight-${escapeHtml(ex.id)}" type="number" inputmode="decimal" min="0" max="${loadMax}" step="0.5" placeholder="${loadUnit}" value="${escapeHtml(displayedLoad)}" data-log-field="weight" data-log-ex="${escapeHtml(ex.id)}" class="h-9 w-16 rounded-lg border border-borderc bg-obsidian px-2 text-center text-xs text-white" />
            <label class="sr-only" for="log-reps-${escapeHtml(ex.id)}">${escapeHtml(t(state.profile.language, 'reps_for'))} ${escapeHtml(presentation.name)}</label>
            <input id="log-reps-${escapeHtml(ex.id)}" type="number" inputmode="numeric" min="0" max="1000" step="1" placeholder="${escapeHtml(t(state.profile.language, 'reps_placeholder'))}" value="${escapeHtml(log.reps ?? '')}" data-log-field="reps" data-log-ex="${escapeHtml(ex.id)}" class="h-9 w-16 rounded-lg border border-borderc bg-obsidian px-2 text-center text-xs text-white" />
          </div>
        `}
      </div>
    </div>
  `}).join('');
  const completionText = t(state.profile.language, 'exercise_completion', { done: doneCount, total: list.length });
  document.getElementById('workout-completion-text').textContent = completionText;
  const focusComp = document.getElementById('focus-completion-readout');
  if (focusComp) focusComp.textContent = completionText;
  const focusTitle = document.getElementById('focus-mode-title');
  if (focusTitle) focusTitle.textContent = `${day.day}: ${day.title}`;
}

function playRestCompleteCue(soundEnabled = true) {
  try { navigator.vibrate?.([120, 60, 180]); } catch (_) {}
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
    if (isRunning && remaining === 0) {
      clearInterval(restTimerInterval);
      restTimerInterval = null;
      restTimerEndsAt = 0;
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
    const env = ctx.state.workoutEnv === 'home' || ctx.state.profile.trainingPref === 'home_only' ? 'home' : 'gym';
    ctx.state.calendarLogs[today] = env;
    ctx.saveState();
    ctx.renderDashboard();
    ctx.renderCalendarAndScience();
    trackEvent('workout_logged', { env, goal: ctx.state.workoutGoal }, ctx.cloudSession.user?.id);
    ctx.toast('Workout logged for today.');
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
    restTimerInterval = setInterval(updateRestTimer, 250);
  });

  const focusOverlay = document.getElementById('modal-workout-focus');
  document.getElementById('btn-focus-mode-open')?.addEventListener('click', () => {
    if (!focusOverlay) return;
    focusOverlay.classList.remove('hidden');
    focusOverlay.classList.add('flex');
    updateRestTimer();
  });
  document.getElementById('btn-focus-mode-close')?.addEventListener('click', () => {
    if (!focusOverlay) return;
    focusOverlay.classList.add('hidden');
    focusOverlay.classList.remove('flex');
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
          c2d.drawImage(video, 0, 0, canvas.width, canvas.height);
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
