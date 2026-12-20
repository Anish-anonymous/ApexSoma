import { escapeHtml, getTodayStr } from '../lib/security.js';
import { kgToLbs, lbsToKg, cmToIn, inToCm } from '../lib/macros.js';
import { isCloudConfigured, submitContestEntry, uploadContestImage, uploadWinnerHofPhoto } from '../lib/supabase.js';
import { compressContestImage } from '../lib/media.js';
import { getBadgeMeta, sanitizeBadges } from '../lib/plan.js';
import { openAccessibleModal } from '../lib/a11y.js';
import { t, SCIENCE_CARDS_ES } from '../i18n/translations.js';
import { SCIENCE_CARDS } from '../data/catalog.js';
import { trackEvent } from '../lib/telemetry.js';

let progressChart = null;
let chartModulePromise = null;
let progressRenderVersion = 0;
let selectedContestCategory = 'all';

const CATEGORY_LABELS = {
  design: 'Designers',
  development: 'Developers',
  fitness: 'Fitness',
  community: 'Community'
};

function safeHttpUrl(url) {
  const raw = String(url || '').trim();
  return /^https?:\/\//i.test(raw) ? raw : '';
}

export function convertCheckinInputs(ctx, fromUnits, toUnits) {
  if (fromUnits === toUnits) return;
  const weight = document.getElementById('checkin-weight');
  const waist = document.getElementById('checkin-waist');
  if (weight.value !== '' && Number.isFinite(Number(weight.value))) {
    weight.value = fromUnits === 'metric' ? kgToLbs(weight.value) : lbsToKg(weight.value);
  }
  if (waist.value !== '' && Number.isFinite(Number(waist.value))) {
    waist.value = fromUnits === 'metric' ? cmToIn(waist.value) : inToCm(waist.value);
  }
  ctx.checkinInputUnits = toUnits;
}

export async function renderProgress(ctx) {
  const { state } = ctx;
  const history = document.getElementById('checkin-history');
  const sorted = [...state.checkins].sort((a, b) => a.date.localeCompare(b.date));
  const u = state.profile.unitSystem;
  convertCheckinInputs(ctx, ctx.checkinInputUnits, u);
  document.getElementById('checkin-weight-label').textContent = `${t(state.profile.language, 'checkin_weight')} (${u === 'imperial' ? 'lbs' : 'kg'})`;
  document.getElementById('checkin-waist-label').textContent = `${t(state.profile.language, 'checkin_waist')} (${u === 'imperial' ? 'in' : 'cm'})`;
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
    if (!chartModulePromise) {
      chartModulePromise = import('chart.js').then(({
        Chart, LineController, LineElement, PointElement, LinearScale, CategoryScale, Legend, Tooltip, Filler
      }) => {
        Chart.register(LineController, LineElement, PointElement, LinearScale, CategoryScale, Legend, Tooltip, Filler);
        return { default: Chart };
      });
    }
    const { default: Chart } = await chartModulePromise;
    if (renderVersion !== progressRenderVersion || canvas !== document.getElementById('progress-chart')) return;
    const todayStr = getTodayStr();
    const profileWeightKg = Number(state.profile.weight);
    const hasValidProfileWeight = Number.isFinite(profileWeightKg) && profileWeightKg >= 30 && profileWeightKg <= 300;
    const latestCheckin = sorted.length ? sorted[sorted.length - 1] : null;
    const profileDiffers = hasValidProfileWeight && (!latestCheckin || Math.abs(latestCheckin.weight - profileWeightKg) >= 0.05);
    const displaySeries = sorted.map((entry) => ({
      label: entry.date,
      weightKg: Number(entry.weight)
    }));
    if (profileDiffers) {
      displaySeries.push({
        label: latestCheckin?.date === todayStr ? `${todayStr} (profile)` : `${todayStr} (current)`,
        weightKg: profileWeightKg
      });
    }
    const lastWeight = displaySeries.length ? displaySeries[displaySeries.length - 1].weightKg : (hasValidProfileWeight ? profileWeightKg : 80);
    const labels = displaySeries.length ? displaySeries.map((entry) => entry.label) : [todayStr];
    const loggedWeights = displaySeries.length ? displaySeries.map((entry) => u === 'imperial' ? kgToLbs(entry.weightKg) : entry.weightKg) : [u === 'imperial' ? kgToLbs(lastWeight) : lastWeight];
    const projectedLabels = Array.from({ length: 12 }, (_, index) => t(state.profile.language, 'week_plus', { week: index + 1 }));
    const target = u === 'imperial' ? kgToLbs(state.profile.targetWeight) : state.profile.targetWeight;
    const start = u === 'imperial' ? kgToLbs(lastWeight) : lastWeight;
    const projection = Array.from({ length: 12 }, (_, index) => Number((start + ((target - start) * ((index + 1) / 12))).toFixed(1)));
    const chartLabels = [...labels, ...projectedLabels];
    const loggedData = [...loggedWeights, ...Array(12).fill(null)];
    const projectionData = [...Array(Math.max(0, labels.length - 1)).fill(null), start, ...projection];
    if (progressChart) progressChart.destroy();
    const chartCtx = canvas.getContext('2d');
    const makeGradient = (r, g, b) => {
      const grad = chartCtx.createLinearGradient(0, 0, 0, canvas.clientHeight || 240);
      grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.22)`);
      grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
      return grad;
    };
    const loggedFill = makeGradient(16, 185, 129);
    const projFill = makeGradient(249, 115, 22);
    const uLbl = u === 'imperial' ? 'lbs' : 'kg';
    const startIdx = 0;
    const goalIdx = chartLabels.length - 1;
    const startVal = loggedWeights[0];
    const milestonePinsPlugin = {
      id: 'milestonePins',
      afterDatasetsDraw(chart) {
        const { ctx: c, scales } = chart;
        const xScale = scales.x;
        const yScale = scales.y;
        if (!xScale || !yScale) return;
        const drawPin = (x, y, label, color, alignLeft = false) => {
          c.save();
          c.fillStyle = color;
          c.beginPath();
          c.arc(x, y, 4.5, 0, Math.PI * 2);
          c.fill();
          c.font = 'bold 10px Inter, system-ui, sans-serif';
          const textW = c.measureText(label).width;
          const bx = Math.max(4, Math.min(chart.width - textW - 12, alignLeft ? x - textW - 10 : x + 6));
          const by = Math.max(16, y - 16);
          c.fillStyle = 'rgba(15, 23, 42, 0.88)';
          c.fillRect(bx, by - 9, textW + 8, 15);
          c.strokeStyle = color;
          c.lineWidth = 1;
          c.strokeRect(bx, by - 9, textW + 8, 15);
          c.fillStyle = '#F8FAFC';
          c.fillText(label, bx + 4, by + 2);
          c.restore();
        };
        if (Number.isFinite(startVal)) {
          drawPin(xScale.getPixelForValue(startIdx), yScale.getPixelForValue(startVal), `Start: ${startVal} ${uLbl}`, '#10B981', false);
        }
        if (Number.isFinite(Number(target))) {
          drawPin(xScale.getPixelForValue(goalIdx), yScale.getPixelForValue(target), `Goal: ${target} ${uLbl}`, '#F97316', true);
        }
      }
    };
    progressChart = new Chart(canvas, {
      type: 'line',
      data: {
        labels: chartLabels,
        datasets: [
          {
            label: t(state.profile.language, 'chart_logged_weight'),
            data: loggedData,
            borderColor: '#10B981',
            backgroundColor: loggedFill,
            fill: true,
            tension: 0.3,
            pointRadius: 3.5,
            pointBackgroundColor: '#10B981',
            spanGaps: false
          },
          {
            label: t(state.profile.language, 'chart_projection'),
            data: projectionData,
            borderColor: '#F97316',
            backgroundColor: projFill,
            fill: true,
            tension: 0.2,
            borderDash: [5, 5],
            pointRadius: 0,
            spanGaps: false
          },
          { label: t(state.profile.language, 'chart_target'), data: Array(chartLabels.length).fill(target), borderColor: '#94A3B8', borderDash: [2, 4], pointRadius: 0, fill: false }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: { x: { ticks: { color: '#94A3B8', maxTicksLimit: 8 } }, y: { ticks: { color: '#94A3B8' } } },
        plugins: { legend: { labels: { color: '#CBD5E1' } } }
      },
      plugins: [milestonePinsPlugin]
    });
  } catch (err) {
    ctx.toast(`Progress chart could not load: ${err instanceof Error ? err.message : 'Unexpected error'}`);
  }
}

export function renderCalendarAndScience(ctx) {
  const { state } = ctx;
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
    html += `<button type="button" data-caldate="${key}" aria-label="${escapeHtml(`${fullDate}: ${badge || 'Not logged'}`)}" class="cal-day-btn flex h-11 flex-col items-center justify-center rounded-xl border text-xs font-bold ${cls}"><span>${d}</span><span class="text-[9px]">${badge}</span></button>`;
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

export function renderContests(ctx) {
  const container = document.getElementById('contests-list');
  if (!container) return;
  const card = document.getElementById('community-challenges-card');
  const contests = ctx.activeContests || [];
  card?.classList.toggle('hidden', Boolean(ctx.previewCommunityAsGuest) || !contests.length);
  if (!isCloudConfigured) {
    container.innerHTML = '<p class="text-xs text-slate-400">Connect Supabase to load challenges.</p>';
    return;
  }
  if (!contests.length) {
    container.innerHTML = '<p class="text-xs text-slate-400">No active challenges right now.</p>';
    return;
  }

  document.querySelectorAll('#contest-category-filter [data-contest-cat]').forEach((btn) => {
    const active = btn.dataset.contestCat === selectedContestCategory;
    btn.classList.toggle('active', active);
    btn.classList.toggle('text-white', active);
    btn.classList.toggle('text-slate-300', !active);
    btn.setAttribute('aria-pressed', String(active));
  });

  const filtered = contests.filter((contest) =>
    selectedContestCategory === 'all' || (contest.category || 'community') === selectedContestCategory);

  if (!filtered.length) {
    container.innerHTML = '<p class="text-xs text-slate-400">No active contests in this category right now.</p>';
    return;
  }

  const hofByEntryId = new Map(
    (ctx.hallOfFameEntries || []).filter((item) => item.contest_entry_id).map((item) => [item.contest_entry_id, item])
  );

  container.innerHTML = filtered.map((contest) => {
    const myEntry = ctx.myContestEntries.find((entry) => entry.contest_id === contest.id);
    const catSlug = CATEGORY_LABELS[contest.category] ? contest.category : 'community';
    const catLabel = CATEGORY_LABELS[catSlug];
    const attachmentUrl = safeHttpUrl(myEntry?.attachment_url);
    const statusLabel = myEntry ? (myEntry.status || 'pending').toUpperCase() : 'OPEN';
    const isWinner = myEntry?.status === 'winner';
    const winnerHof = myEntry ? hofByEntryId.get(myEntry.id) : null;
    const hasWinnerPhoto = Boolean(safeHttpUrl(winnerHof?.photo_url));

    return `
      <article class="rounded-xl border ${isWinner ? 'border-mint/50 bg-mint/10' : 'border-borderc bg-obsidian/60'} p-4 space-y-2.5">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="rounded-full border border-skyc/40 bg-skyc/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-skyc">${escapeHtml(catLabel)}</span>
              <h3 class="font-bold text-white">${escapeHtml(contest.title)}</h3>
            </div>
            <p class="mt-1 text-xs text-slate-300">${escapeHtml(contest.description)}</p>
            <p class="mt-2 text-xs font-semibold text-mint">${escapeHtml(contest.reward)}</p>
          </div>
          <span class="rounded-lg border ${isWinner ? 'border-mint/50 text-mint' : 'border-borderc text-slate-400'} px-2 py-1 text-[10px] font-bold">${escapeHtml(statusLabel)}</span>
        </div>
        ${!ctx.cloudSession.user ? `
          <div class="pt-1">
            <button type="button" data-contest-signin class="rounded-lg bg-ember px-4 py-2 text-xs font-bold text-white">Sign in with Email to Enter</button>
          </div>
        ` : (!myEntry ? `
          <form data-contest-entry="${escapeHtml(contest.id)}" class="mt-2 space-y-2">
            <div class="flex flex-col gap-2 sm:flex-row">
              <input name="detail" maxlength="500" required placeholder="Share your submission summary, portfolio, Figma or repo URL (max 500 chars)" aria-label="Challenge entry" class="min-w-0 flex-1 rounded-lg border border-borderc bg-surface px-3 py-2 text-xs text-white" />
              <button type="submit" class="rounded-lg bg-ember px-4 py-2 text-xs font-bold text-white">Join contest</button>
            </div>
            <label class="inline-flex cursor-pointer flex-wrap items-center gap-2 rounded-lg border border-borderc bg-surface/60 px-3 py-1.5 text-[11px] text-slate-300">
              <span>Attach work preview (optional image, max 3 MB)</span>
              <input name="attachment" type="file" accept="image/png,image/jpeg,image/webp" class="max-w-full text-[11px] text-slate-400" />
            </label>
          </form>
        ` : `
          <div class="rounded-lg border border-borderc bg-surface/60 p-3 text-xs text-slate-300 space-y-2">
            <p class="break-words"><strong class="text-white">Your submission:</strong> ${escapeHtml(myEntry.detail)}</p>
            ${attachmentUrl ? `<a href="${escapeHtml(attachmentUrl)}" target="_blank" rel="noopener noreferrer" class="inline-block font-semibold text-skyc hover:underline">View uploaded attachment &rarr;</a>` : ''}
            ${isWinner ? `
              <div class="rounded-lg border border-mint/40 bg-mint/10 p-2.5 space-y-1.5">
                <p class="font-bold text-mint">${hasWinnerPhoto ? 'Winner! Your Hall of Fame portrait is live below.' : 'Congrats — you were selected! Upload your Hall of Fame portrait photo:'}</p>
                <label class="inline-flex cursor-pointer flex-wrap items-center gap-2 rounded-lg bg-mint px-3 py-1.5 text-[11px] font-bold text-obsidian">
                  <span>${hasWinnerPhoto ? 'Replace Hall of Fame photo' : 'Upload portrait photo'}</span>
                  <input type="file" accept="image/png,image/jpeg,image/webp" data-winner-portrait="${escapeHtml(myEntry.id)}" class="sr-only" />
                </label>
              </div>
            ` : ''}
          </div>
        `)}
      </article>
    `;
  }).join('');
}

export function renderHallOfFame(ctx) {
  const container = document.getElementById('hall-of-fame-list');
  if (!container) return;
  const card = document.getElementById('community-hof-card');
  const entries = ctx.hallOfFameEntries || [];
  card?.classList.toggle('hidden', Boolean(ctx.previewCommunityAsGuest) || !entries.length);
  if (!isCloudConfigured) {
    container.innerHTML = '<p class="text-xs text-slate-400">Connect Supabase to load community recognitions.</p>';
    return;
  }
  container.innerHTML = entries.length ? entries.map((entry) => {
    const photoUrl = safeHttpUrl(entry.photo_url);
    const initial = escapeHtml((entry.display_name || entry.username || 'A').trim().charAt(0).toUpperCase() || 'A');
    const badgeHtml = sanitizeBadges(entry.badges).map((slug) => {
      const meta = getBadgeMeta(slug);
      return meta ? `<span class="rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${meta.tone}">${escapeHtml(meta.label)}</span>` : '';
    }).join('');
    return `
      <article class="flex items-start gap-3 rounded-xl border border-borderc bg-obsidian/60 p-4">
        ${photoUrl
          ? `<img src="${escapeHtml(photoUrl)}" alt="${escapeHtml(entry.display_name)}" width="48" height="48" loading="lazy" class="h-12 w-12 shrink-0 rounded-full border border-borderc object-cover" />`
          : `<div aria-hidden="true" class="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-borderc bg-surface text-sm font-extrabold text-skyc">${initial}</div>`
        }
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <h3 class="font-bold text-white">${escapeHtml(entry.display_name)}</h3>
            <span class="text-xs font-semibold text-skyc">@${escapeHtml(entry.username)}</span>
          </div>
          ${badgeHtml ? `<div class="mt-1 flex flex-wrap gap-1">${badgeHtml}</div>` : ''}
          <p class="mt-1 text-xs font-semibold text-amberc">${escapeHtml(entry.category)}</p>
          <p class="mt-1 break-words text-xs text-slate-300">${escapeHtml(entry.credit)}</p>
        </div>
      </article>
    `;
  }).join('') : '<p class="text-xs text-slate-400">No community recognitions have been added yet.</p>';
}

export function initProgressView(ctx) {
  document.getElementById('checkin-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!ctx.requireActivePlan('save body check-ins', e.currentTarget)) return;
    const units = ctx.state.profile.unitSystem;
    const rawWeight = Number(document.getElementById('checkin-weight').value);
    const rawWaist = Number(document.getElementById('checkin-waist').value);
    if (!Number.isFinite(rawWeight) || rawWeight <= 0 || (rawWaist && !Number.isFinite(rawWaist))) {
      ctx.toast('Enter valid check-in measurements.');
      return;
    }
    const weight = units === 'imperial' ? lbsToKg(rawWeight) : rawWeight;
    const waist = rawWaist ? (units === 'imperial' ? inToCm(rawWaist) : rawWaist) : null;
    if (weight < 30 || weight > 300 || (waist !== null && (waist < 45 || waist > 200))) {
      ctx.toast('Check-in values are outside the supported range.');
      return;
    }
    const date = getTodayStr();
    const checkin = { date, weight, waist };
    ctx.state.checkins = [...ctx.state.checkins.filter((entry) => entry.date !== date), checkin].sort((a, b) => a.date.localeCompare(b.date));
    ctx.state.profile.weight = weight;
    ctx.saveState();
    ctx.renderDashboard();
    void renderProgress(ctx);
    trackEvent('checkin_saved', {}, ctx.cloudSession.user?.id);
    ctx.toast("Today's check-in saved.");
  });

  document.getElementById('calendar-grid').addEventListener('click', (e) => {
    const btn = e.target.closest('.cal-day-btn');
    if (!btn) return;
    if (!ctx.requireActivePlan('log calendar days', btn)) return;
    const key = btn.dataset.caldate;
    const today = getTodayStr();
    if (key !== today) {
      ctx.toast('Only today can be logged to keep Never Miss Twice streaks fair.');
      return;
    }
    const order = ['gym', 'home', 'rest'];
    const next = order[(order.indexOf(ctx.state.calendarLogs[key] || '') + 1) % order.length];
    ctx.state.calendarLogs[key] = next;
    ctx.saveState();
    ctx.renderDashboard();
    renderCalendarAndScience(ctx);
  });

  document.getElementById('contest-category-filter')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-contest-cat]');
    if (!btn) return;
    selectedContestCategory = btn.dataset.contestCat || 'all';
    renderContests(ctx);
  });

  document.getElementById('contests-list').addEventListener('click', (e) => {
    const signInBtn = e.target.closest('[data-contest-signin]');
    if (!signInBtn) return;
    openAccessibleModal(document.getElementById('modal-auth'), signInBtn);
  });

  document.getElementById('contests-list').addEventListener('change', async (e) => {
    const input = e.target.closest('[data-winner-portrait]');
    if (!input) return;
    const file = input.files?.[0];
    if (!file || !ctx.cloudSession.user) return;
    const entryId = input.dataset.winnerPortrait;
    try {
      ctx.toast('Compressing & uploading Hall of Fame photo...');
      const compressed = await compressContestImage(file, 900);
      const url = await uploadContestImage('winners', ctx.cloudSession.user.id, compressed);
      await uploadWinnerHofPhoto(entryId, url);
      await Promise.all([ctx.loadHallOfFame(), ctx.loadContests()]);
      ctx.toast('Hall of Fame photo updated!');
    } catch (err) {
      ctx.toast(`Could not upload portrait: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    } finally {
      input.value = '';
    }
  });

  document.getElementById('contests-list').addEventListener('submit', async (e) => {
    const form = e.target.closest('form[data-contest-entry]');
    if (!form) return;
    e.preventDefault();
    if (!ctx.cloudSession.user) {
      ctx.toast('Sign in before joining a challenge.');
      openAccessibleModal(document.getElementById('modal-auth'), document.getElementById('btn-profile-open'));
      return;
    }
    const detail = new FormData(form).get('detail')?.toString().trim() || '';
    if (!detail || detail.length > 500) {
      ctx.toast('Write a challenge entry of 1–500 characters.');
      return;
    }
    const fileInput = form.elements.attachment;
    const attachmentFile = fileInput?.files?.[0] || null;
    try {
      let attachmentUrl = null;
      if (attachmentFile) {
        ctx.toast('Uploading preview image...');
        const compressed = await compressContestImage(attachmentFile, 1200);
        attachmentUrl = await uploadContestImage('entries', ctx.cloudSession.user.id, compressed);
      }
      const entry = await submitContestEntry({
        contest_id: form.dataset.contestEntry,
        user_id: ctx.cloudSession.user.id,
        username: ctx.cloudSession.profile.username,
        detail,
        ...(attachmentUrl ? { attachment_url: attachmentUrl } : {})
      });
      ctx.myContestEntries.push(entry);
      renderContests(ctx);
      ctx.toast('Contest entry submitted.');
    } catch (err) {
      ctx.toast(`Could not submit entry: ${err instanceof Error ? err.message : 'Unexpected error'}`);
    }
  });
}