import { escapeHtml, getTodayStr, normalizeMealEntry } from '../lib/security.js';
import { scanMealPhoto } from '../lib/vision.js';
import { openAccessibleModal, closeAccessibleModal } from '../lib/a11y.js';
import { t } from '../i18n/translations.js';
import { trackEvent } from '../lib/telemetry.js';

let editingMealIndex = null;
let selectedPortion = 1;

function scaleMeal(meal, multiplier = selectedPortion) {
  const m = Number(multiplier) || 1;
  const label = m === 1 ? meal.name : `${meal.name} (${m}x)`;
  return {
    name: label.slice(0, 80),
    kcal: Math.round((Number(meal.kcal) || 0) * m),
    pro: Math.round((Number(meal.pro) || 0) * m),
    carb: Math.round((Number(meal.carb) || 0) * m),
    fat: Math.round((Number(meal.fat) || 0) * m),
    date: getTodayStr()
  };
}

function getYesterdayStr() {
  const dt = new Date();
  dt.setDate(dt.getDate() - 1);
  return getTodayStr(dt);
}

export function renderNutrition(ctx) {
  const { state, globalFoods, cloudSession } = ctx;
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

  const today = getTodayStr();
  const yesterday = getYesterdayStr();
  const yesterdayMeals = state.loggedMeals.filter((meal) => meal.date === yesterday);

  const frequentWrap = document.getElementById('frequent-meals-wrap');
  const frequentBar = document.getElementById('frequent-meals-bar');
  if (frequentWrap && frequentBar) {
    const counts = new Map();
    for (const m of state.loggedMeals) {
      const baseName = String(m.name || '').replace(/\s*\(\d+(?:\.\d+)?x\)\s*$/i, '').trim();
      const key = baseName.toLowerCase();
      if (!key) continue;
      const prev = counts.get(key) || { count: 0, meal: { ...m, name: baseName } };
      prev.count += 1;
      prev.meal = { ...m, name: baseName };
      counts.set(key, prev);
    }
    const topFrequent = [...counts.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 4)
      .map((entry) => entry.meal);
    ctx._frequentMeals = topFrequent;
    if (topFrequent.length) {
      frequentBar.innerHTML = topFrequent.map((m, idx) =>
        `<button type="button" data-quick-freq="${idx}" class="compact-btn rounded-full border border-ember/40 bg-ember/10 px-3 py-1 text-xs font-semibold text-white hover:bg-ember/20">+ ${escapeHtml(m.name)} <span class="text-slate-300">(${Math.round(Number(m.kcal) * selectedPortion)})</span></button>`
      ).join('');
      frequentWrap.classList.remove('hidden');
    } else {
      frequentWrap.classList.add('hidden');
      frequentBar.innerHTML = '';
    }
  }

  const recentBar = document.getElementById('recent-meals-bar');
  if (recentBar) {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 7);
    const cutoffKey = getTodayStr(cutoff);
    const uniqueRecent = [];
    const seenNames = new Set();
    for (let i = state.loggedMeals.length - 1; i >= 0; i--) {
      const m = state.loggedMeals[i];
      if (m.date < today && m.date >= cutoffKey && !seenNames.has(m.name.toLowerCase())) {
        seenNames.add(m.name.toLowerCase());
        uniqueRecent.push(m);
        if (uniqueRecent.length >= 4) break;
      }
    }
    const copyBtn = yesterdayMeals.length
      ? `<button type="button" id="btn-copy-yesterday" class="rounded-lg border border-mint/40 bg-mint/10 px-2.5 py-1.5 text-xs font-semibold text-mint">${escapeHtml(t(state.profile.language, 'copy_yesterday', { count: yesterdayMeals.length }))}</button>`
      : '';
    const chips = uniqueRecent.map((m, idx) =>
      `<button type="button" data-quick-recent="${idx}" class="rounded-lg border border-borderc bg-obsidian px-2.5 py-1.5 text-xs text-slate-200 hover:border-ember">+ ${escapeHtml(m.name)} (${Number(m.kcal)} kcal)</button>`
    ).join('');
    recentBar.innerHTML = copyBtn || chips
      ? `${copyBtn}${chips}`
      : `<span class="text-xs text-slate-400">${escapeHtml(t(state.profile.language, 'no_previous_meals'))}</span>`;
    ctx._recentUniqueMeals = uniqueRecent;
  }

    const list = document.getElementById('logged-meals-list');
  const todayMeals = state.loggedMeals
    .map((meal, index) => ({ meal, index }))
    .filter(({ meal }) => meal.date === today);
  list.innerHTML = todayMeals.length ? todayMeals.map(({ meal: m, index }) => `
    <span class="inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-borderc bg-surface px-2.5 py-1 text-xs">
      <span>${escapeHtml(m.name)} (${Number(m.kcal)} kcal · P ${Number(m.pro)}g · C ${Number(m.carb)}g · F ${Number(m.fat)}g)</span>
      <button type="button" data-edit-meal="${index}" class="rounded px-2 py-1 font-semibold text-skyc">Edit</button>
      <button type="button" data-rm-meal="${index}" aria-label="Remove ${escapeHtml(m.name)}" class="rounded px-2 py-1 text-rosec font-bold">&times;</button>
    </span>
  `).join('') : `<span class="text-slate-400">${escapeHtml(t(state.profile.language, 'no_meals_today'))} ${escapeHtml(t(state.profile.language, cloudSession.user ? 'synced_meals' : 'guest_meals'))}</span>`;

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

export function initNutritionView(ctx) {
  document.getElementById('btn-log-world-food').addEventListener('click', (e) => {
    if (!ctx.requireActivePlan('log meals', e.currentTarget)) return;
    const selectedValue = document.getElementById('world-food-select').value;
    if (selectedValue === '') {
      ctx.toast('Choose a matching meal before logging.');
      return;
    }
    const dish = ctx.globalFoods[Number(selectedValue)];
    if (!dish) return;
    const scaled = scaleMeal(dish);
    ctx.state.loggedMeals.push(scaled);
    ctx.saveState();
    ctx.renderDashboard();
    renderNutrition(ctx);
    trackEvent('meal_logged', { source: 'catalog', portion: selectedPortion }, ctx.cloudSession.user?.id);
    ctx.toast(`Logged ${scaled.name}`);
  });

  document.getElementById('portion-multiplier-group')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-portion]');
    if (!btn) return;
    selectedPortion = Number(btn.dataset.portion) || 1;
    document.querySelectorAll('#portion-multiplier-group [data-portion]').forEach((b) => {
      const active = Number(b.dataset.portion) === selectedPortion;
      b.setAttribute('aria-pressed', String(active));
      b.classList.toggle('bg-ember', active);
      b.classList.toggle('text-white', active);
      b.classList.toggle('font-bold', active);
      b.classList.toggle('text-slate-300', !active);
    });
    renderNutrition(ctx);
  });

  document.getElementById('frequent-meals-bar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-quick-freq]');
    if (!btn) return;
    if (!ctx.requireActivePlan('log meals', btn)) return;
    const meal = ctx._frequentMeals?.[Number(btn.dataset.quickFreq)];
    if (!meal) return;
    const scaled = scaleMeal(meal);
    ctx.state.loggedMeals.push(scaled);
    ctx.saveState();
    ctx.renderDashboard();
    renderNutrition(ctx);
    trackEvent('meal_logged', { source: 'frequent_chip', portion: selectedPortion }, ctx.cloudSession.user?.id);
    ctx.toast(`Logged ${scaled.name}`);
  });

  document.getElementById('recent-meals-bar')?.addEventListener('click', (e) => {
    if (e.target.closest('#btn-copy-yesterday')) {
      if (!ctx.requireActivePlan('copy yesterday meals', e.target.closest('#btn-copy-yesterday'))) return;
      const yesterday = getYesterdayStr();
      const yMeals = ctx.state.loggedMeals.filter((m) => m.date === yesterday);
      if (!yMeals.length) return;
      const today = getTodayStr();
      yMeals.forEach((m) => ctx.state.loggedMeals.push({ name: m.name, kcal: m.kcal, pro: m.pro, carb: m.carb, fat: m.fat, date: today }));
      ctx.saveState();
      ctx.renderDashboard();
      renderNutrition(ctx);
      trackEvent('meal_logged', { source: 'copy_yesterday', count: yMeals.length }, ctx.cloudSession.user?.id);
      ctx.toast(t(ctx.state.profile.language, 'copied_yesterday_toast', { count: yMeals.length }));
      return;
    }
    const recentBtn = e.target.closest('[data-quick-recent]');
    if (!recentBtn) return;
    if (!ctx.requireActivePlan('log meals', recentBtn)) return;
    const meal = ctx._recentUniqueMeals?.[Number(recentBtn.dataset.quickRecent)];
    if (!meal) return;
    const scaled = scaleMeal(meal);
    ctx.state.loggedMeals.push(scaled);
    ctx.saveState();
    ctx.renderDashboard();
    renderNutrition(ctx);
    trackEvent('meal_logged', { source: 'recent_chip', portion: selectedPortion }, ctx.cloudSession.user?.id);
    ctx.toast(`Logged ${scaled.name}`);
  });

  document.getElementById('logged-meals-list').addEventListener('click', (e) => {
    const edit = e.target.closest('[data-edit-meal]');
    if (edit) {
      if (!ctx.requireActivePlan('edit logged meals', edit)) return;
      editingMealIndex = Number(edit.dataset.editMeal);
      const meal = ctx.state.loggedMeals[editingMealIndex];
      if (!meal) return;
      const hintEl = document.getElementById('meal-edit-hint');
      if (hintEl) { hintEl.textContent = ''; hintEl.classList.add('hidden'); }
      const form = document.getElementById('meal-edit-form');
      for (const field of ['name', 'kcal', 'pro', 'carb', 'fat']) form.elements[field].value = meal[field] ?? '';
      openAccessibleModal(document.getElementById('modal-meal-edit'), edit);
      return;
    }
    const btn = e.target.closest('[data-rm-meal]');
    if (!btn) return;
    if (!ctx.requireActivePlan('remove logged meals', btn)) return;
    ctx.state.loggedMeals.splice(Number(btn.dataset.rmMeal), 1);
    ctx.saveState();
    ctx.renderDashboard();
    renderNutrition(ctx);
  });

  document.getElementById('btn-clear-meals').addEventListener('click', (e) => {
    if (!ctx.requireActivePlan('clear meals', e.currentTarget)) return;
    const today = getTodayStr();
    const clearedMeals = ctx.state.loggedMeals.filter((meal) => meal.date === today);
    if (!clearedMeals.length) return;
    ctx.state.loggedMeals = ctx.state.loggedMeals.filter((meal) => meal.date !== today);
    ctx.saveState();
    ctx.renderDashboard();
    renderNutrition(ctx);
    ctx.toastWithAction("Today's meals cleared.", 'Undo', () => {
      ctx.state.loggedMeals.push(...clearedMeals);
      ctx.saveState();
      ctx.renderDashboard();
      renderNutrition(ctx);
    });
  });

  document.getElementById('meal-edit-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const values = new FormData(e.currentTarget);
    const isNewAiDraft = editingMealIndex === -1;
    const targetDate = isNewAiDraft ? getTodayStr() : ctx.state.loggedMeals[editingMealIndex]?.date;
    if (!isNewAiDraft && (editingMealIndex === null || !ctx.state.loggedMeals[editingMealIndex])) return;
    const parsed = normalizeMealEntry({
      name: values.get('name'),
      kcal: values.get('kcal'),
      pro: values.get('pro'),
      carb: values.get('carb'),
      fat: values.get('fat')
    }, targetDate);
    if (!parsed) {
      ctx.toast('Enter a meal name and valid nutrition values within the displayed limits.');
      return;
    }
    if (isNewAiDraft) {
      ctx.state.loggedMeals.push(parsed);
      trackEvent('meal_logged', { source: 'photo_scan' }, ctx.cloudSession.user?.id);
    } else {
      ctx.state.loggedMeals[editingMealIndex] = { ...ctx.state.loggedMeals[editingMealIndex], ...parsed };
    }
    editingMealIndex = null;
    const hintEl = document.getElementById('meal-edit-hint');
    if (hintEl) { hintEl.textContent = ''; hintEl.classList.add('hidden'); }
    ctx.saveState();
    ctx.renderDashboard();
    renderNutrition(ctx);
    closeAccessibleModal(document.getElementById('modal-meal-edit'));
    ctx.toast(isNewAiDraft ? `Logged ${parsed.name}.` : 'Meal updated.');
  });

  document.getElementById('btn-meal-edit-close').addEventListener('click', () => {
    editingMealIndex = null;
    closeAccessibleModal(document.getElementById('modal-meal-edit'));
  });

  document.getElementById('food-search').addEventListener('input', () => renderNutrition(ctx));
  document.getElementById('food-cuisine-filter').addEventListener('change', () => renderNutrition(ctx));

  document.getElementById('custom-meal-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!ctx.requireActivePlan('log custom meals', e.currentTarget)) return;
    const values = new FormData(e.currentTarget);
    const parsed = normalizeMealEntry({
      name: values.get('name'),
      kcal: values.get('kcal'),
      pro: values.get('pro'),
      carb: values.get('carb'),
      fat: values.get('fat')
    }, getTodayStr());
    if (!parsed) {
      ctx.toast('Enter a meal name and valid nutrition values within the displayed limits.');
      return;
    }
    ctx.state.loggedMeals.push(parsed);
    e.currentTarget.reset();
    ctx.saveState();
    ctx.renderDashboard();
    renderNutrition(ctx);
    trackEvent('meal_logged', { source: 'custom' }, ctx.cloudSession.user?.id);
    ctx.toast(`Logged ${parsed.name}.`);
  });

  document.getElementById('food-photo-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!ctx.requireActivePlan('scan meal photos', e.target)) {
      e.target.value = '';
      return;
    }
    const statusEl = document.getElementById('photo-scan-status');
    if (ctx.featureFlags && ctx.featureFlags.photoMeals === false) {
      statusEl.textContent = t(ctx.state.profile.language, 'feature_disabled_scan');
      e.target.value = '';
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      statusEl.textContent = 'Photo is too large (10 MB maximum). Choose a smaller image.';
      e.target.value = '';
      return;
    }
    statusEl.textContent = 'Stripping EXIF metadata & scanning...';
    const radarEl = document.getElementById('photo-scan-radar');
    radarEl?.classList.remove('hidden');
    try {
      const res = await scanMealPhoto(file);
      const img = document.getElementById('food-photo-preview');
      img.src = res.previewUrl;
      img.classList.remove('hidden');
      if (res.mode === 'ai' && res.estimate) {
        const est = normalizeMealEntry(res.estimate, getTodayStr()) || {
          name: 'Estimated Meal', kcal: 0, pro: 0, carb: 0, fat: 0, date: getTodayStr()
        };
        const conf = ['low', 'medium', 'high'].includes(res.estimate.confidence) ? res.estimate.confidence : 'medium';
        const portionNote = String(res.estimate.portion_note || '').trim();
        statusEl.textContent = `AI Estimate (${conf}): ${est.name} — ${est.kcal} kcal, ${est.pro}g P${portionNote ? ` (${portionNote})` : ''}`;
        editingMealIndex = -1;
        const form = document.getElementById('meal-edit-form');
        for (const field of ['name', 'kcal', 'pro', 'carb', 'fat']) form.elements[field].value = est[field] ?? '';
        const hintEl = document.getElementById('meal-edit-hint');
        if (hintEl) {
          hintEl.textContent = `${t(ctx.state.profile.language, 'meal_scan_review')} (${conf})${portionNote ? ` · ${portionNote}` : ''}`;
          hintEl.classList.remove('hidden');
        }
        openAccessibleModal(document.getElementById('modal-meal-edit'), document.getElementById('food-photo-input').parentElement);
        trackEvent('meal_scan_ok', { confidence: conf }, ctx.cloudSession.user?.id);
      } else {
        if (res.code === 'PLAN_EXPIRED') ctx.openUpgradeModal(document.getElementById('food-photo-input').parentElement);
        statusEl.textContent = res.message;
        trackEvent('meal_scan_failed', { reason: res.code === 'PLAN_EXPIRED' ? 'plan_expired' : 'manual_fallback' }, ctx.cloudSession.user?.id);
      }
    } catch (err) {
      statusEl.textContent = `Photo scan failed: ${err instanceof Error ? err.message : 'Unexpected error'}`;
      trackEvent('meal_scan_failed', { reason: 'exception' }, ctx.cloudSession.user?.id);
    } finally {
      radarEl?.classList.add('hidden');
      e.target.value = '';
    }
  });
}