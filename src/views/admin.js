import { escapeHtml } from '../lib/security.js';
import {
  fetchAdminData, fetchRecentAnalyticsSummary, addHallOfFameEntry,
  createContest, updateContest, deleteContest, setContestActive,
  updateContestEntryStatus, updateHallOfFameEntry, deleteHallOfFameEntry,
  saveGlobalFood, saveGlobalFoodsBulk, deleteGlobalFood,
  saveWorkoutTemplate, saveWorkoutTemplatesBulk, deleteWorkoutTemplate,
  saveAnnouncement, saveFeatureFlags, savePricingConfig,
  adminGrantReward, updateProRequestStatus, createPromoCode,
  togglePromoCode, deletePromoCode, searchAdminProfiles, uploadContestImage
} from '../lib/supabase.js';
import { compressContestImage } from '../lib/media.js';
import { CONTEST_CATEGORIES, formatGrantSummary, getBadgeMeta, sanitizeBadges } from '../lib/plan.js';
import { openAccessibleModal, closeAccessibleModal } from '../lib/a11y.js';
import { WORLD_FOODS, GOAL_WORKOUT_PLANS } from '../data/catalog.js';
import { renderContests, renderHallOfFame } from './progress.js';

function safeHttpUrl(url) {
  const raw = String(url || '').trim();
  return /^https?:\/\//i.test(raw) ? raw : '';
}

function getCheckedBadges(form) {
  return sanitizeBadges([...form.querySelectorAll('input[name="badges"]:checked')].map((el) => el.value));
}

function setCheckedBadges(form, badges) {
  const active = new Set(sanitizeBadges(badges));
  form.querySelectorAll('input[name="badges"]').forEach((el) => {
    el.checked = active.has(el.value);
  });
}

const ADMIN_ENTRY_PAGE_SIZE = 20;
let adminData = null;
let analyticsSummary = { totals: [], details: {}, recent: [] };
let editingContestId = null;
let editingHallOfFameId = null;
let editingFoodId = null;
let editingWorkoutTemplateId = null;
let adminEntryPage = 0;

export function resetAdminState() {
  adminData = null;
  analyticsSummary = { totals: [], details: {}, recent: [] };
  editingContestId = null;
  editingHallOfFameId = null;
  editingFoodId = null;
  editingWorkoutTemplateId = null;
  adminEntryPage = 0;

  for (const id of [
    'admin-contests-list', 'admin-contest-entries', 'admin-hof-list',
    'admin-pro-requests-list', 'admin-promo-list', 'admin-food-list',
    'admin-workout-list', 'admin-usage-summary'
  ]) {
    const el = document.getElementById(id);
    if (el) el.innerHTML = '';
  }
  for (const id of ['admin-kpi-challenges', 'admin-kpi-pending', 'admin-kpi-recognitions']) {
    const el = document.getElementById(id);
    if (el) el.textContent = '0';
  }
  const annKpi = document.getElementById('admin-kpi-announcement');
  if (annKpi) annKpi.textContent = 'Off';
  const reqCount = document.getElementById('admin-pending-requests-count');
  if (reqCount) reqCount.textContent = '0 pending';
  const scanHealth = document.getElementById('admin-scan-health');
  if (scanHealth) scanHealth.textContent = '';
  const userSelect = document.getElementById('admin-user-select');
  if (userSelect) userSelect.innerHTML = '<option value="">Search or load users above...</option>';
  const userSearch = document.getElementById('admin-user-search');
  if (userSearch) userSearch.value = '';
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
    const attachUrl = safeHttpUrl(entry.attachment_url);
    return `
      <article class="rounded-xl border ${status === 'winner' ? 'border-mint/40 bg-mint/10' : 'border-borderc bg-obsidian/60'} p-3 space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="font-semibold text-white">${escapeHtml(contestNames.get(entry.contest_id) || 'Challenge')} · @${escapeHtml(entry.username)}</div>
          <div class="flex flex-wrap items-center gap-1.5">
            <select data-entry-status="${escapeHtml(entry.id)}" aria-label="Entry status for @${escapeHtml(entry.username)}" class="rounded-lg border border-borderc bg-obsidian px-2 py-1 text-[10px] text-white">
              ${['pending', 'verified', 'winner', 'flagged'].map((value) => `<option value="${value}"${value === status ? ' selected' : ''}>${value[0].toUpperCase()}${value.slice(1)}</option>`).join('')}
            </select>
            <button type="button" data-entry-approve-winner="${escapeHtml(entry.id)}" class="rounded-lg bg-mint px-2.5 py-1 text-[10px] font-bold text-obsidian">${status === 'winner' ? 'Edit Reward' : 'Approve Winner'}</button>
          </div>
        </div>
        <p class="mt-1 break-words whitespace-pre-wrap">${escapeHtml(entry.detail)}</p>
        ${attachUrl ? `<a href="${escapeHtml(attachUrl)}" target="_blank" rel="noopener noreferrer" class="inline-block text-[11px] font-semibold text-skyc hover:underline">View submitted image &rarr;</a>` : ''}
        <p class="mt-1 text-[10px] text-slate-400">${escapeHtml(adminAuditLine(entry))}</p>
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
  const totals = Array.isArray(analyticsSummary) ? analyticsSummary : (analyticsSummary?.totals || []);
  const details = Array.isArray(analyticsSummary) ? {} : (analyticsSummary?.details || {});
  const recent = Array.isArray(analyticsSummary) ? [] : (analyticsSummary?.recent || []);
  if (usageEl) {
    usageEl.innerHTML = totals.length
      ? totals.map(([name, count]) => `<span class="rounded-lg border border-borderc bg-obsidian/60 px-2.5 py-1 text-[11px] text-slate-300"><strong class="text-white">${Number(count)}</strong> ${escapeHtml(name)}</span>`).join('')
      : '<span class="text-[11px] text-slate-400">No usage events recorded in the past 7 days yet.</span>';
  }
  const detailsEl = document.getElementById('admin-usage-details-body');
  if (detailsEl) {
    const breakdownHtml = Object.entries(details).map(([evt, map]) => {
      const items = Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, 6)
        .map(([k, c]) => `<span class="rounded-md border border-borderc bg-surface/70 px-2 py-0.5 text-[10px] text-slate-300">${escapeHtml(k)}: <strong class="text-white">${Number(c)}</strong></span>`).join('');
      return `<div class="space-y-1"><div class="text-[10px] font-bold uppercase tracking-wide text-skyc">${escapeHtml(evt)}</div><div class="flex flex-wrap gap-1">${items}</div></div>`;
    }).join('');
    const recentHtml = recent.map((row) => {
      const pText = row.props && Object.keys(row.props).length
        ? Object.entries(row.props).slice(0, 3).map(([k, v]) => `${k}=${v}`).join(', ')
        : '—';
      const ts = row.created_at ? new Date(row.created_at).toLocaleString() : '';
      return `<div class="flex flex-wrap items-center justify-between gap-2 border-b border-borderc/60 py-1 text-[10px]"><span class="font-semibold text-white">${escapeHtml(row.event_name)}</span><span class="text-slate-300">${escapeHtml(pText)}</span><span class="text-slate-500">${escapeHtml(ts)}</span></div>`;
    }).join('');
    detailsEl.innerHTML = (breakdownHtml || recentHtml)
      ? `${breakdownHtml ? `<div class="space-y-2">${breakdownHtml}</div>` : ''}${recentHtml ? `<div class="mt-3 space-y-0.5 border-t border-borderc pt-2"><div class="mb-1 text-[10px] font-bold uppercase tracking-wide text-slate-400">Latest ${recent.length} events</div>${recentHtml}</div>` : ''}`
      : '<p class="text-[11px] text-slate-400">No detailed events recorded yet.</p>';
  }
  const scanHealthEl = document.getElementById('admin-scan-health');
  if (scanHealthEl) {
    const map = Object.fromEntries(totals);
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
          <span class="mr-1.5 rounded-full border border-skyc/40 bg-skyc/10 px-2 py-0.5 text-[10px] font-bold uppercase text-skyc">${escapeHtml(contest.category || 'community')}</span>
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

  document.getElementById('admin-hof-list').innerHTML = adminData.recognitions.length ? adminData.recognitions.map((entry) => {
    const badgesHtml = sanitizeBadges(entry.badges).map((slug) => {
      const meta = getBadgeMeta(slug);
      return meta ? `<span class="rounded-full border px-2 py-0.5 text-[10px] font-bold ${meta.tone}">${escapeHtml(meta.label)}</span>` : '';
    }).join('');
    return `
    <article class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-borderc bg-obsidian/60 p-3">
      <div>
        <div class="flex flex-wrap items-center gap-1.5">
          <strong class="text-white">${escapeHtml(entry.display_name)} · @${escapeHtml(entry.username)}</strong>
          ${badgesHtml}
          ${entry.photo_url ? '<span class="text-[10px] text-mint">· Portrait set</span>' : ''}
        </div>
        <p class="mt-1">${escapeHtml(entry.category)} · ${escapeHtml(entry.credit)}</p>
        <p class="mt-1 text-[10px] text-slate-400">${escapeHtml(adminAuditLine(entry))}</p>
      </div>
      <div class="flex gap-1.5">
        <button type="button" data-hof-edit="${escapeHtml(entry.id)}" class="rounded-lg border border-borderc px-2.5 py-1.5">Edit</button>
        <button type="button" data-hof-delete="${escapeHtml(entry.id)}" class="rounded-lg border border-rosec/40 px-2.5 py-1.5 text-rosec">Delete</button>
      </div>
    </article>
  `;
  }).join('') : '<p>No recognitions have been published.</p>';

  const proRequests = adminData.proRequests || [];
  const pendingReqs = proRequests.filter((r) => r.status === 'pending').length;
  const countBadge = document.getElementById('admin-pending-requests-count');
  if (countBadge) countBadge.textContent = `${pendingReqs} pending`;
  const reqListEl = document.getElementById('admin-pro-requests-list');
  if (reqListEl) {
    reqListEl.innerHTML = proRequests.length ? proRequests.map((req) => `
      <article class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-borderc bg-obsidian/60 p-3">
        <div>
          <strong class="text-white">@${escapeHtml(req.username)}</strong>
          <span class="ml-2 rounded-full border border-borderc px-2 py-0.5 text-[10px] uppercase">${escapeHtml(req.plan_choice)} · ${escapeHtml(req.status)}</span>
          ${req.note ? `<p class="mt-1 text-[11px] text-slate-300">${escapeHtml(req.note)}</p>` : ''}
          <p class="mt-1 text-[10px] text-slate-400">${escapeHtml(formatAdminDate(req.created_at))}</p>
        </div>
        ${req.status === 'pending' ? `
          <div class="flex flex-wrap gap-1.5">
            <button type="button" data-req-approve="${escapeHtml(req.id)}" data-req-days="30" class="rounded-lg bg-mint px-2.5 py-1.5 text-[10px] font-bold text-obsidian">+ 1m Pro</button>
            <button type="button" data-req-approve="${escapeHtml(req.id)}" data-req-days="180" class="rounded-lg border border-mint/40 px-2.5 py-1.5 text-[10px] font-bold text-mint">+ 6m Pro</button>
            <button type="button" data-req-approve="${escapeHtml(req.id)}" data-req-days="365" class="rounded-lg border border-skyc/40 px-2.5 py-1.5 text-[10px] font-bold text-skyc">+ 1y Pro</button>
            <button type="button" data-req-dismiss="${escapeHtml(req.id)}" class="rounded-lg border border-rosec/40 px-2.5 py-1.5 text-[10px] text-rosec">Dismiss</button>
          </div>
        ` : ''}
      </article>
    `).join('') : '<p>No manual Pro requests yet.</p>';
  }

  const promoListEl = document.getElementById('admin-promo-list');
  const promos = adminData.promoCodes || [];
  if (promoListEl) {
    promoListEl.innerHTML = promos.length ? promos.map((promo) => `
      <article class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-borderc bg-obsidian/60 p-3">
        <div>
          <strong class="font-mono text-white">${escapeHtml(promo.code)}</strong>
          <span class="ml-2 text-[10px] text-mint">${escapeHtml(formatGrantSummary(promo.pro_days, promo.grant_badges))}</span>
          <span class="ml-2 text-[10px] text-slate-400">${Number(promo.used_count)} / ${Number(promo.max_uses)} used · ${promo.active ? 'Active' : 'Paused'}</span>
        </div>
        <div class="flex gap-1.5">
          <button type="button" data-promo-toggle="${escapeHtml(promo.code)}" data-active="${promo.active ? 'true' : 'false'}" class="rounded-lg border border-borderc px-2.5 py-1.5">${promo.active ? 'Pause' : 'Activate'}</button>
          <button type="button" data-promo-delete="${escapeHtml(promo.code)}" class="rounded-lg border border-rosec/40 px-2.5 py-1.5 text-rosec">Delete</button>
        </div>
      </article>
    `).join('') : '<p>No promo codes created yet.</p>';
  }

  const pricingForm = document.getElementById('admin-pricing-form');
  if (pricingForm && adminData.pricing) {
    pricingForm.elements.monthlyLabel.value = adminData.pricing.monthlyLabel || '';
    pricingForm.elements.annualLabel.value = adminData.pricing.annualLabel || '';
  }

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
    form.elements.photo_url.value = '';
    setCheckedBadges(form, []);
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
    const rawCat = String(values.get('category') || 'community');
    const category = CONTEST_CATEGORIES.includes(rawCat) ? rawCat : 'community';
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
    const contest = { title, category, reward, description, active: form.elements.active.checked, starts_at: startsAt, ends_at: endsAt };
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
      if (form.elements.category) form.elements.category.value = CONTEST_CATEGORIES.includes(contest.category) ? contest.category : 'community';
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

  document.getElementById('admin-contest-entries').addEventListener('click', (e) => {
    if (!ctx.cloudSession.isAdmin) return;
    const approveBtn = e.target.closest('[data-entry-approve-winner]');
    if (!approveBtn) return;
    const entry = adminData?.entries.find((item) => item.id === approveBtn.dataset.entryApproveWinner);
    if (!entry) return;
    const contest = adminData?.contests.find((c) => c.id === entry.contest_id);
    const modal = document.getElementById('modal-winner-grant');
    const form = document.getElementById('admin-winner-grant-form');
    form.reset();
    form.elements.contest_entry_id.value = entry.id;
    form.elements.target_user_id.value = entry.user_id || '';
    form.elements.display_name.value = entry.username;
    form.elements.username.value = `@${entry.username}`;
    form.elements.category.value = contest?.title ? contest.title.slice(0, 50) : 'Contest Winner';
    form.elements.credit.value = (entry.detail || '').slice(0, 200);
    form.elements.pro_days.value = String(entry.reward_summary?.pro_days ?? 365);
    setCheckedBadges(form, entry.reward_summary?.badges || (contest?.category === 'design' ? ['designer', 'developer'] : ['developer']));
    openAccessibleModal(modal, approveBtn);
  });

  document.getElementById('btn-winner-grant-close')?.addEventListener('click', () => {
    closeAccessibleModal(document.getElementById('modal-winner-grant'));
  });
  document.getElementById('modal-winner-grant')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeAccessibleModal(e.currentTarget);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const m = document.getElementById('modal-winner-grant');
      if (m && !m.classList.contains('hidden')) closeAccessibleModal(m);
    }
  });

  document.getElementById('admin-winner-grant-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!ctx.cloudSession.isAdmin) return;
    const form = e.currentTarget;
    const values = new FormData(form);
    const proDays = Number(values.get('pro_days') || 0);
    const badges = getCheckedBadges(form);
    const entryId = String(values.get('contest_entry_id') || '');
    const targetUserId = String(values.get('target_user_id') || '') || null;
    const photoFile = form.elements.photo?.files?.[0] || null;
    try {
      let photoUrl = null;
      if (photoFile) {
        ctx.toast('Uploading winner portrait...');
        const compressed = await compressContestImage(photoFile, 900);
        photoUrl = await uploadContestImage('hof', targetUserId || entryId, compressed);
      }
      await adminGrantReward({
        targetUserId,
        proDays,
        badges,
        contestEntryId: entryId,
        hofPayload: {
          display_name: String(values.get('display_name') || '').trim(),
          username: String(values.get('username') || '').trim(),
          category: String(values.get('category') || '').trim(),
          credit: String(values.get('credit') || '').trim(),
          ...(photoUrl ? { photo_url: photoUrl } : {})
        }
      });
      closeAccessibleModal(document.getElementById('modal-winner-grant'));
      await Promise.all([loadAdminConsole(ctx), ctx.loadHallOfFame(), ctx.loadContests(), ctx.refreshPlanSession?.()]);
      ctx.toast('Winner approved, rewards granted & published to Hall of Fame!');
    } catch (err) {
      ctx.toast(`Could not approve winner: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    }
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
    const form = e.currentTarget;
    const values = new FormData(form);
    const displayName = String(values.get('display_name') || '').trim().slice(0, 80);
    const username = String(values.get('username') || '').trim().replace(/^@/, '').toLowerCase();
    const category = String(values.get('category') || '').trim().slice(0, 50);
    const credit = String(values.get('credit') || '').trim().slice(0, 200);
    const badges = getCheckedBadges(form);
    if (!displayName || !/^[a-z0-9_]{3,20}$/.test(username) || !category || !credit) {
      ctx.toast('Enter a display name, valid username, category, and contribution.');
      return;
    }
    const isEditing = Boolean(editingHallOfFameId);
    if (!window.confirm(isEditing ? 'Save this recognition?' : 'Publish this recognition?')) return;
    const photoFile = form.elements.photo?.files?.[0] || null;
    try {
      let photoUrl = safeHttpUrl(values.get('photo_url')) || null;
      if (photoFile) {
        ctx.toast('Uploading portrait photo...');
        const compressed = await compressContestImage(photoFile, 900);
        photoUrl = await uploadContestImage('hof', username, compressed);
      }
      const entry = { display_name: displayName, username, category, credit, badges, ...(photoUrl ? { photo_url: photoUrl } : {}) };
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
      form.elements.photo_url.value = entry.photo_url || '';
      setCheckedBadges(form, entry.badges || []);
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
    const enabled = e.currentTarget.checked;
    ctx.setGuestPreview?.(enabled);
    if (!ctx.setGuestPreview) {
      ctx.previewCommunityAsGuest = enabled;
      renderContests(ctx);
      renderHallOfFame(ctx);
    }
  });

  document.getElementById('admin-pro-requests-list')?.addEventListener('click', async (e) => {
    if (!ctx.cloudSession.isAdmin) return;
    const approve = e.target.closest('[data-req-approve]');
    if (approve) {
      const req = adminData?.proRequests?.find((r) => r.id === approve.dataset.reqApprove);
      const days = Number(approve.dataset.reqDays || 30);
      if (!req || !window.confirm(`Grant ${days} days Pro to @${req.username}?`)) return;
      try {
        await adminGrantReward({ targetUserId: req.user_id, proDays: days, badges: [], proRequestId: req.id });
        await Promise.all([loadAdminConsole(ctx), ctx.refreshPlanSession?.()]);
        ctx.toast(`Approved @${req.username} for ${days}d Pro.`);
      } catch (err) {
        ctx.toast(`Could not approve request: ${err instanceof Error ? err.message : 'Unexpected error'}`);
      }
      return;
    }
    const dismiss = e.target.closest('[data-req-dismiss]');
    if (!dismiss) return;
    try {
      await updateProRequestStatus(dismiss.dataset.reqDismiss, 'dismissed');
      await loadAdminConsole(ctx);
      ctx.toast('Request dismissed.');
    } catch (err) {
      ctx.toast(`Could not dismiss request: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    }
  });

  const populateUserSearch = async () => {
    if (!ctx.cloudSession.isAdmin) return;
    const q = document.getElementById('admin-user-search')?.value || '';
    try {
      const users = await searchAdminProfiles(q);
      const select = document.getElementById('admin-user-select');
      if (!select) return;
      select.innerHTML = users.length
        ? users.map((u) => `<option value="${escapeHtml(u.id)}">@${escapeHtml(u.username)} — ${escapeHtml(u.display_name || 'Athlete')}${u.phone ? ` · ${escapeHtml(u.phone)}` : ''} (${u.pro_until && Date.parse(u.pro_until) > Date.now() ? `Pro until ${new Date(u.pro_until).toLocaleDateString()}` : 'Trial/Free'}${(u.badges || []).length ? ` · ${u.badges.join(', ')}` : ''})</option>`).join('')
        : '<option value="">No matching users found</option>';
    } catch (err) {
      ctx.toast(`User search failed: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    }
  };
  document.getElementById('admin-user-search-btn')?.addEventListener('click', populateUserSearch);
  document.getElementById('admin-grant-hof-toggle')?.addEventListener('change', (e) => {
    document.getElementById('admin-grant-hof-fields')?.classList.toggle('hidden', !e.currentTarget.checked);
  });

  document.getElementById('admin-direct-grant-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!ctx.cloudSession.isAdmin) return;
    const form = e.currentTarget;
    const values = new FormData(form);
    const targetUserId = String(values.get('target_user_id') || '');
    const proDays = Number(values.get('pro_days') || 0);
    const badges = getCheckedBadges(form);
    const addToHof = Boolean(form.elements.add_to_hof?.checked);
    if (!targetUserId) { ctx.toast('Select a user first using Find user.'); return; }
    if (proDays === 0 && !badges.length && !addToHof) { ctx.toast('Choose Pro duration, a badge, or Hall of Fame.'); return; }
    try {
      let photoUrl = null;
      const photoFile = addToHof ? form.elements.photo?.files?.[0] : null;
      if (photoFile) {
        ctx.toast('Uploading portrait...');
        const compressed = await compressContestImage(photoFile, 900);
        photoUrl = await uploadContestImage('hof', targetUserId, compressed);
      }
      await adminGrantReward({
        targetUserId,
        proDays,
        badges,
        ...(addToHof ? {
          hofPayload: {
            category: String(values.get('hof_category') || 'Community Contributor').trim(),
            credit: String(values.get('hof_credit') || 'Recognized contributor').trim(),
            ...(photoUrl ? { photo_url: photoUrl } : {})
          }
        } : {})
      });
      form.reset();
      document.getElementById('admin-grant-hof-fields')?.classList.add('hidden');
      await Promise.all([loadAdminConsole(ctx), ctx.loadHallOfFame(), populateUserSearch(), ctx.refreshPlanSession?.()]);
      ctx.toast('Reward granted.');
    } catch (err) {
      ctx.toast(`Could not grant reward: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    }
  });

  document.getElementById('admin-promo-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!ctx.cloudSession.isAdmin) return;
    const form = e.currentTarget;
    const values = new FormData(form);
    const code = String(values.get('code') || '').trim().toUpperCase();
    const proDays = Number(values.get('pro_days') || 0);
    const maxUses = Number(values.get('max_uses') || 1);
    const expiresAt = scheduleInputToIso(String(values.get('expires_at') || ''));
    const grantBadges = getCheckedBadges(form);
    try {
      await createPromoCode({ code, proDays, grantBadges, maxUses, expiresAt });
      form.reset();
      await loadAdminConsole(ctx);
      ctx.toast(`Promo code ${code} created.`);
    } catch (err) {
      ctx.toast(`Could not create promo code: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    }
  });

  document.getElementById('admin-promo-list')?.addEventListener('click', async (e) => {
    if (!ctx.cloudSession.isAdmin) return;
    const toggle = e.target.closest('[data-promo-toggle]');
    if (toggle) {
      const code = toggle.dataset.promoToggle;
      const nextActive = toggle.dataset.active !== 'true';
      try {
        await togglePromoCode(code, nextActive);
        await loadAdminConsole(ctx);
        ctx.toast(`Promo code ${code} ${nextActive ? 'activated' : 'paused'}.`);
      } catch (err) {
        ctx.toast(`Could not update code: ${err instanceof Error ? err.message : 'Unexpected error'}`);
      }
      return;
    }
    const del = e.target.closest('[data-promo-delete]');
    if (!del) return;
    const code = del.dataset.promoDelete;
    if (!window.confirm(`Delete promo code ${code}?`)) return;
    try {
      await deletePromoCode(code);
      await loadAdminConsole(ctx);
      ctx.toast(`Promo code ${code} deleted.`);
    } catch (err) {
      ctx.toast(`Could not delete code: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    }
  });

  document.getElementById('admin-pricing-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!ctx.cloudSession.isAdmin) return;
    const values = new FormData(e.currentTarget);
    try {
      const saved = await savePricingConfig({
        monthlyLabel: String(values.get('monthlyLabel') || ''),
        annualLabel: String(values.get('annualLabel') || '')
      });
      ctx.pricing = saved;
      await loadAdminConsole(ctx);
      ctx.toast('Pricing labels updated.');
    } catch (err) {
      ctx.toast(`Could not save pricing labels: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    }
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