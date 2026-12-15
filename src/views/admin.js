import { escapeHtml } from '../lib/security.js';
import {
  fetchAdminData, fetchRecentAnalyticsSummary, addHallOfFameEntry,
  createContest, updateContest, deleteContest, setContestActive,
  updateContestEntryStatus, updateHallOfFameEntry, deleteHallOfFameEntry,
  saveGlobalFood, saveGlobalFoodsBulk, deleteGlobalFood,
  saveWorkoutTemplate, saveWorkoutTemplatesBulk, deleteWorkoutTemplate,
  saveAnnouncement, saveFeatureFlags
} from '../lib/supabase.js';
import { WORLD_FOODS, GOAL_WORKOUT_PLANS } from '../data/catalog.js';
import { renderContests, renderHallOfFame } from './progress.js';

const ADMIN_ENTRY_PAGE_SIZE = 20;
let adminData = null;
let analyticsSummary = [];
let editingContestId = null;
let editingHallOfFameId = null;
let editingFoodId = null;
let editingWorkoutTemplateId = null;
let adminEntryPage = 0;

export function resetAdminState() {
  adminData = null;
  analyticsSummary = [];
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
  return `Created ${formatAdminDate(item.created_at)} · updated ${formatAdminDate(item.updated_at)} · updated by ${updatedBy}`;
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

function updateAdminCharacterCounters(root) {
  root.querySelectorAll('[data-char-counter-target]').forEach((input) => {
    const counter = input.parentElement.querySelector('[data-char-counter]');
    const limit = Number(input.dataset.charCounterLimit) || input.maxLength;
    const length = input.name === 'username' ? input.value.replace(/^@/, '').length : input.value.length;
    counter.textContent = `${length} / ${limit}`;
    counter.setAttribute('aria-label', `${length} of ${limit} characters`);
  });
}

function renderAnnouncementPreview() {
  const form = document.getElementById('admin-announcement-form');
  const preview = document.getElementById('admin-announcement-preview');
  const text = form.elements.text.value.trim();
  preview.textContent = text || 'Your announcement preview appears here.';
  preview.classList.toggle('opacity-50', !form.elements.enabled.checked);
}

export function renderAdminConsole() {
  if (!adminData) return;
  const now = Date.now();
  document.getElementById('admin-kpi-challenges').textContent = String(adminData.contests.filter((c) => isContestOpenNow(c, now)).length);
  document.getElementById('admin-kpi-pending').textContent = String(adminData.entries.filter((e) => (e.status || 'pending') === 'pending').length);
  document.getElementById('admin-kpi-recognitions').textContent = String(adminData.recognitions.length);
  document.getElementById('admin-kpi-announcement').textContent = adminData.announcement.enabled ? 'Live' : 'Off';

  const usageEl = document.getElementById('admin-usage-summary');
  if (usageEl) {
    usageEl.innerHTML = analyticsSummary.length
      ? analyticsSummary.map(([name, count]) => `<span class="rounded-lg border border-borderc bg-obsidian/60 px-2.5 py-1 text-[11px] text-slate-300"><strong class="text-white">${Number(count)}</strong> ${escapeHtml(name)}</span>`).join('')
      : '<span class="text-[11px] text-slate-400">No usage events recorded in the past 7 days yet.</span>';
  }
  const scanHealthEl = document.getElementById('admin-scan-health');
  if (scanHealthEl) {
    const map = Object.fromEntries(analyticsSummary);
    const ok = Number(map.meal_scan_ok || 0);
    const fail = Number(map.meal_scan_failed || 0);
    const total = ok + fail;
    scanHealthEl.textContent = total
      ? `AI Meal Scans (7d): ${ok} succeeded · ${fail} fallback/failed (${Math.round((ok / total) * 100)}% success)`
      : 'AI Meal Scans (7d): no scans recorded yet.';
  }
  const flagsForm = document.getElementById('admin-flags-form');
  if (flagsForm && adminData.featureFlags) {
    flagsForm.elements.photoMeals.checked = adminData.featureFlags.photoMeals !== false;
    flagsForm.elements.aiCamera.checked = adminData.featureFlags.aiCamera !== false;
    flagsForm.elements.maintenance.checked = Boolean(adminData.featureFlags.maintenance);
  }

  document.getElementById('admin-contests-list').innerHTML = adminData.contests.length ? adminData.contests.map((contest) => `
    <article class="rounded-xl border border-borderc bg-obsidian/60 p-3">
      <div class="flex flex-wrap items-start justify-between gap-2">
        <div>
          <strong class="text-white">${escapeHtml(contest.title)}</strong>
          <span class="ml-2">${isContestOpenNow(contest, now) ? 'Open' : contest.active ? 'Scheduled / closed' : 'Archived'}</span>
          <span class="ml-2 rounded-full border border-borderc px-2 py-0.5 text-[10px]">${adminData.entries.filter((e) => e.contest_id === contest.id).length} entries</span>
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

export async function loadAdminConsole(ctx) {
  if (!ctx.cloudSession.isAdmin) return;
  try {
    const [data, summary] = await Promise.all([fetchAdminData(), fetchRecentAnalyticsSummary()]);
    adminData = data;
    analyticsSummary = summary;
    renderAdminConsole();
  } catch (err) {
    ctx.toast(`Could not load admin data: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
}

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

export function initAdminView(ctx) {
  const applyAdminSubtab = (selected) => {
    document.querySelectorAll('#admin-subtabs [data-admin-subtab]').forEach((btn) => {
      const active = btn.dataset.adminSubtab === selected;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    document.querySelectorAll('#tab-admin [data-admin-panel]').forEach((panel) => {
      const show = selected === 'all' || panel.dataset.adminPanel === selected;
      panel.classList.toggle('hidden', !show);
    });
  };
  document.getElementById('admin-subtabs')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-admin-subtab]');
    if (!btn) return;
    applyAdminSubtab(btn.dataset.adminSubtab);
  });
  applyAdminSubtab('overview');

  document.getElementById('admin-flags-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!ctx.cloudSession.isAdmin) return;
    const f = e.currentTarget.elements;
    const nextFlags = {
      photoMeals: f.photoMeals.checked,
      aiCamera: f.aiCamera.checked,
      maintenance: f.maintenance.checked
    };
    if (!window.confirm('Apply these live feature flags for all users?')) return;
    try {
      const saved = await saveFeatureFlags(nextFlags);
      ctx.featureFlags = saved;
      ctx.renderFeatureFlags?.(saved);
      await loadAdminConsole(ctx);
      ctx.toast('Feature flags updated.');
    } catch (err) {
      ctx.toast(`Could not save feature flags: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    }
  });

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

  const resetContestEditor = () => {
    editingContestId = null;
    const form = document.getElementById('admin-contest-form');
    form.reset();
    updateAdminCharacterCounters(form);
    document.getElementById('admin-contest-submit').textContent = 'Publish challenge';
    document.getElementById('admin-contest-cancel-edit').classList.add('hidden');
  };

  const resetHallOfFameEditor = () => {
    editingHallOfFameId = null;
    const form = document.getElementById('admin-hof-form');
    form.reset();
    updateAdminCharacterCounters(form);
    document.getElementById('admin-hof-submit').textContent = 'Publish recognition';
    document.getElementById('admin-hof-cancel-edit').classList.add('hidden');
  };

  const resetFoodEditor = () => {
    editingFoodId = null;
    const form = document.getElementById('admin-food-form');
    form.reset();
    updateAdminCharacterCounters(form);
    document.getElementById('admin-food-submit').textContent = 'Add food';
    document.getElementById('admin-food-cancel-edit').classList.add('hidden');
  };

  const resetWorkoutEditor = () => {
    editingWorkoutTemplateId = null;
    const form = document.getElementById('admin-workout-form');
    form.reset();
    updateAdminCharacterCounters(form);
    document.getElementById('admin-workout-submit').textContent = 'Save template';
    document.getElementById('admin-workout-cancel-edit').classList.add('hidden');
  };

  const validateFoodRecord = (food) => {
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
      name, cuisine, kcal, protein_g: protein, carbs_g: carbs, fat_g: fat,
      credited_username: String(food.credited_username || ctx.cloudSession.profile?.username || '').trim() || null
    };
  };

  const validateWorkoutTemplate = (template) => {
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
    const gym = template.gym_exercises.map(ctx.sanitizeWorkoutExercise);
    const home = template.home_exercises.map(ctx.sanitizeWorkoutExercise);
    const ids = [...gym, ...home].map((exercise) => exercise.id);
    if (new Set(ids).size !== ids.length) throw new Error('Exercise IDs must be unique within each workout template.');
    const id = template.id ? String(template.id) : undefined;
    if (id && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
      throw new Error('Workout template IDs must be valid UUIDs.');
    }
    return {
      ...(id ? { id } : {}),
      goal, day_index: dayIndex, title, focus, gym_exercises: gym, home_exercises: home, active: template.active !== false
    };
  };

  document.getElementById('admin-contest-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!ctx.cloudSession.isAdmin) return;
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
      ctx.toast('Enter a title, reward, and description within the indicated limits.');
      return;
    }
    if ((startsAtInput && !startsAt) || (endsAtInput && !endsAt) || (startsAt && endsAt && Date.parse(startsAt) >= Date.parse(endsAt))) {
      ctx.toast('Choose a valid challenge schedule with the end after the start.');
      return;
    }
    const contest = { title, reward, description, active: form.elements.active.checked, starts_at: startsAt, ends_at: endsAt };
    const isEditing = Boolean(editingContestId);
    if (!window.confirm(isEditing ? 'Save these challenge changes?' : 'Publish this challenge to all users?')) return;
    try {
      if (editingContestId) await updateContest(editingContestId, contest);
      else await createContest(contest);
      resetContestEditor();
      await Promise.all([loadAdminConsole(ctx), ctx.loadContests()]);
      ctx.toast(isEditing ? 'Challenge updated.' : 'Challenge published.');
    } catch (err) {
      ctx.toast(`Could not save challenge: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    }
  });

  document.getElementById('admin-contests-list').addEventListener('click', async (e) => {
    if (!ctx.cloudSession.isAdmin) return;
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
        await Promise.all([loadAdminConsole(ctx), ctx.loadContests()]);
        ctx.toast('Challenge and its entries deleted.');
      } catch (err) {
        ctx.toast(`Could not delete challenge: ${err instanceof Error ? err.message : 'Unexpected error'}`);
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
      await Promise.all([loadAdminConsole(ctx), ctx.loadContests()]);
      ctx.toast('Challenge status updated.');
    } catch (err) {
      ctx.toast(`Could not update challenge: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    }
  });

  document.getElementById('admin-contest-cancel-edit').addEventListener('click', resetContestEditor);
  document.getElementById('admin-entry-challenge').addEventListener('change', () => { adminEntryPage = 0; renderAdminEntries(); });
  document.getElementById('admin-entry-status').addEventListener('change', () => { adminEntryPage = 0; renderAdminEntries(); });
  document.getElementById('admin-entry-search').addEventListener('input', () => { adminEntryPage = 0; renderAdminEntries(); });
  document.getElementById('admin-entries-prev').addEventListener('click', () => { adminEntryPage = Math.max(0, adminEntryPage - 1); renderAdminEntries(); });
  document.getElementById('admin-entries-next').addEventListener('click', () => { adminEntryPage += 1; renderAdminEntries(); });
  document.getElementById('admin-entries-export').addEventListener('click', () => {
    if (!ctx.cloudSession.isAdmin || !adminData) return;
    const rows = getFilteredAdminEntries();
    const contestNames = new Map(adminData.contests.map((c) => [c.id, c.title]));
    const quote = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [
      ['Challenge', 'Username', 'Status', 'Entry', 'Created at', 'Updated at', 'Updated by'].map(quote).join(','),
      ...rows.map((entry) => [
        contestNames.get(entry.contest_id) || 'Challenge', `@${entry.username}`,
        entry.status || 'pending', entry.detail, entry.created_at, entry.updated_at, entry.updated_by
      ].map(quote).join(','))
    ].join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'apexsoma-challenge-entries.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  document.getElementById('admin-contest-entries').addEventListener('change', async (e) => {
    const select = e.target.closest('[data-entry-status]');
    if (!select || !ctx.cloudSession.isAdmin) return;
    try {
      await updateContestEntryStatus(select.dataset.entryStatus, select.value);
      await loadAdminConsole(ctx);
      ctx.toast('Entry status updated.');
    } catch (err) {
      ctx.toast(`Could not update entry status: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    }
  });

  document.getElementById('admin-announcement-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!ctx.cloudSession.isAdmin) return;
    const form = e.currentTarget;
    const announcement = { enabled: form.elements.enabled.checked, text: form.elements.text.value.trim().slice(0, 500) };
    if (announcement.enabled && !announcement.text) {
      ctx.toast('Enter announcement text before enabling the banner.');
      return;
    }
    if (!window.confirm(announcement.enabled ? 'Publish this announcement to all users?' : 'Turn off the announcement for all users?')) return;
    try {
      await saveAnnouncement(announcement);
      ctx.renderAnnouncement(announcement);
      await loadAdminConsole(ctx);
      ctx.toast('Announcement saved.');
    } catch (err) {
      ctx.toast(`Could not save announcement: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    }
  });

  document.getElementById('admin-announcement-form').elements.text.addEventListener('input', renderAnnouncementPreview);
  document.getElementById('admin-announcement-form').elements.enabled.addEventListener('change', renderAnnouncementPreview);
  document.getElementById('admin-announcement-clear').addEventListener('click', async () => {
    if (!ctx.cloudSession.isAdmin) return;
    try {
      const announcement = { enabled: false, text: '' };
      await saveAnnouncement(announcement);
      const form = document.getElementById('admin-announcement-form');
      form.elements.enabled.checked = false;
      form.elements.text.value = '';
      document.getElementById('admin-kpi-announcement').textContent = 'Off';
      updateAdminCharacterCounters(form);
      renderAnnouncementPreview();
      ctx.renderAnnouncement(announcement);
      await loadAdminConsole(ctx);
      ctx.toast('Announcement cleared and hidden.');
    } catch (err) {
      ctx.toast(`Could not clear announcement: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    }
  });

  document.getElementById('admin-hof-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!ctx.cloudSession.isAdmin) return;
    const values = new FormData(e.currentTarget);
    const displayName = String(values.get('display_name') || '').trim().slice(0, 80);
    const username = String(values.get('username') || '').trim().replace(/^@/, '').toLowerCase();
    const category = String(values.get('category') || '').trim().slice(0, 50);
    const credit = String(values.get('credit') || '').trim().slice(0, 200);
    if (!displayName || !/^[a-z0-9_]{3,20}$/.test(username) || !category || !credit) {
      ctx.toast('Enter a display name, valid username, category, and contribution.');
      return;
    }
    const entry = { display_name: displayName, username, category, credit };
    const isEditing = Boolean(editingHallOfFameId);
    if (!window.confirm(isEditing ? 'Save this recognition?' : 'Publish this recognition?')) return;
    try {
      if (editingHallOfFameId) await updateHallOfFameEntry(editingHallOfFameId, entry);
      else await addHallOfFameEntry(entry);
      resetHallOfFameEditor();
      await Promise.all([ctx.loadHallOfFame(), loadAdminConsole(ctx)]);
      ctx.toast(isEditing ? 'Community recognition updated.' : 'Community recognition published.');
    } catch (err) {
      ctx.toast(`Could not save recognition: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    }
  });

  document.getElementById('admin-hof-list').addEventListener('click', async (e) => {
    if (!ctx.cloudSession.isAdmin) return;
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
      await Promise.all([ctx.loadHallOfFame(), loadAdminConsole(ctx)]);
      ctx.toast('Community recognition deleted.');
    } catch (err) {
      ctx.toast(`Could not delete recognition: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    }
  });

  document.getElementById('admin-hof-cancel-edit').addEventListener('click', resetHallOfFameEditor);
  document.getElementById('admin-guest-preview').addEventListener('change', (e) => {
    ctx.previewCommunityAsGuest = e.currentTarget.checked;
    renderContests(ctx);
    renderHallOfFame(ctx);
  });

  document.getElementById('admin-food-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!ctx.cloudSession.isAdmin) return;
    const values = new FormData(e.currentTarget);
    try {
      const food = validateFoodRecord({
        id: editingFoodId,
        name: values.get('name'), cuisine: values.get('cuisine'),
        kcal: values.get('kcal'), protein_g: values.get('protein_g'),
        carbs_g: values.get('carbs_g'), fat_g: values.get('fat_g')
      });
      const isEditing = Boolean(editingFoodId);
      if (!window.confirm(isEditing ? 'Save these food database changes for all users?' : 'Publish this food for all users?')) return;
      await saveGlobalFood(food);
      resetFoodEditor();
      await Promise.all([loadAdminConsole(ctx), ctx.loadRemoteCatalogs()]);
      ctx.toast(isEditing ? 'Food updated.' : 'Food added.');
    } catch (err) {
      ctx.toast(`Could not save food: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    }
  });

  document.getElementById('admin-food-list').addEventListener('click', async (e) => {
    if (!ctx.cloudSession.isAdmin) return;
    const edit = e.target.closest('[data-food-edit]');
    if (edit) {
      const food = adminData?.foods.find((item) => item.id === edit.dataset.foodEdit);
      if (!food) return;
      const form = document.getElementById('admin-food-form');
      editingFoodId = food.id;
      for (const [field, value] of Object.entries({
        name: food.name, cuisine: food.cuisine, kcal: food.kcal, protein_g: food.protein_g, carbs_g: food.carbs_g, fat_g: food.fat_g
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
      await Promise.all([loadAdminConsole(ctx), ctx.loadRemoteCatalogs()]);
      ctx.toast('Food removed from the catalog.');
    } catch (err) {
      ctx.toast(`Could not remove food: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    }
  });

  document.getElementById('admin-food-cancel-edit').addEventListener('click', resetFoodEditor);
  document.getElementById('admin-food-search')?.addEventListener('input', renderAdminFoodList);

  const importFoodRows = async (rawFoods) => {
    if (!Array.isArray(rawFoods) || !rawFoods.length || rawFoods.length > 500) {
      throw new Error('Import a JSON array containing 1–500 foods.');
    }
    const current = new Map((adminData?.foods || []).map((food) => [`${food.name.toLowerCase()}|${food.cuisine.toLowerCase()}`, food.id]));
    const foods = rawFoods.map((item) => validateFoodRecord({
      ...item,
      id: item.id || current.get(`${String(item.name || '').trim().toLowerCase()}|${String(item.cuisine || '').trim().toLowerCase()}`)
    }));
    if (!window.confirm(`Import ${foods.length} food records into the shared catalog?`)) return;
    await saveGlobalFoodsBulk(foods);
    await Promise.all([loadAdminConsole(ctx), ctx.loadRemoteCatalogs()]);
  };

  document.getElementById('admin-food-import').addEventListener('click', async () => {
    if (!ctx.cloudSession.isAdmin) return;
    try {
      await importFoodRows(JSON.parse(document.getElementById('admin-food-json').value));
      ctx.toast('Food JSON imported.');
    } catch (err) {
      ctx.toast(`Could not import foods: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    }
  });

  document.getElementById('admin-food-seed').addEventListener('click', async () => {
    if (!ctx.cloudSession.isAdmin) return;
    try {
      await importFoodRows(WORLD_FOODS);
      ctx.toast('Starter foods imported.');
    } catch (err) {
      ctx.toast(`Could not import starter foods: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    }
  });

  document.getElementById('admin-workout-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!ctx.cloudSession.isAdmin) return;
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
      await Promise.all([loadAdminConsole(ctx), ctx.loadRemoteCatalogs()]);
      ctx.toast(isEditing ? 'Workout template updated.' : 'Workout template saved.');
    } catch (err) {
      ctx.toast(`Could not save workout template: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    }
  });

  document.getElementById('admin-workout-list').addEventListener('click', async (e) => {
    if (!ctx.cloudSession.isAdmin) return;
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
      await Promise.all([loadAdminConsole(ctx), ctx.loadRemoteCatalogs()]);
      ctx.toast('Workout template deleted.');
    } catch (err) {
      ctx.toast(`Could not delete workout template: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    }
  });

  document.getElementById('admin-workout-cancel-edit').addEventListener('click', resetWorkoutEditor);

  const importWorkoutRows = async (rawTemplates) => {
    if (!Array.isArray(rawTemplates) || !rawTemplates.length || rawTemplates.length > 100) {
      throw new Error('Import a JSON array containing 1–100 workout templates.');
    }
    const templates = rawTemplates.map((template) => validateWorkoutTemplate(template));
    const keys = new Set(templates.map((item) => `${item.goal}:${item.day_index}`));
    if (keys.size !== templates.length) throw new Error('Only one template per goal and day can be imported.');
    if (!window.confirm(`Import ${templates.length} workout templates for users?`)) return;
    await saveWorkoutTemplatesBulk(templates);
    await Promise.all([loadAdminConsole(ctx), ctx.loadRemoteCatalogs()]);
  };

  document.getElementById('admin-workout-import').addEventListener('click', async () => {
    if (!ctx.cloudSession.isAdmin) return;
    try {
      await importWorkoutRows(JSON.parse(document.getElementById('admin-workout-json').value));
      ctx.toast('Workout JSON imported.');
    } catch (err) {
      ctx.toast(`Could not import workout templates: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    }
  });

  document.getElementById('admin-workout-seed').addEventListener('click', async () => {
    if (!ctx.cloudSession.isAdmin) return;
    try {
      const templates = Object.entries(GOAL_WORKOUT_PLANS).flatMap(([goal, days]) => days.map((day, dayIndex) => ({
        goal, day_index: dayIndex, title: day.title, focus: day.focus, gym_exercises: day.gym, home_exercises: day.home, active: true
      })));
      await importWorkoutRows(templates);
      ctx.toast('Current workout plans imported.');
    } catch (err) {
      ctx.toast(`Could not import current plans: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    }
  });
}
