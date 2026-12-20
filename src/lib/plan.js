/**
 * Domain helpers for 7-day email trials, Pro subscriptions, contest categories, and member badges.
 */

export const ALLOWED_BADGES = ['developer', 'designer', 'contributor', 'founder'];

export const CONTEST_CATEGORIES = ['design', 'development', 'fitness', 'community'];

const BADGE_META = {
  developer: {
    id: 'developer',
    label: 'Developer',
    tone: 'border-skyc/50 bg-skyc/15 text-skyc'
  },
  designer: {
    id: 'designer',
    label: 'Designer',
    tone: 'border-ember/50 bg-ember/15 text-ember'
  },
  contributor: {
    id: 'contributor',
    label: 'Contributor',
    tone: 'border-mint/50 bg-mint/15 text-mint'
  },
  founder: {
    id: 'founder',
    label: 'Founder',
    tone: 'border-amberc/50 bg-amberc/15 text-amberc'
  }
};

export function canonicalizeEmail(email) {
  const raw = String(email || '').trim().toLowerCase();
  const atIndex = raw.lastIndexOf('@');
  if (atIndex <= 0) return raw;
  let local = raw.slice(0, atIndex);
  const domain = raw.slice(atIndex + 1);
  const plusIndex = local.indexOf('+');
  if (plusIndex >= 0) local = local.slice(0, plusIndex);
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    local = local.replace(/\./g, '');
  }
  return `${local}@${domain}`;
}

export function sanitizeBadges(input) {
  if (!Array.isArray(input)) return [];
  const seen = new Set();
  const out = [];
  for (const item of input) {
    const slug = String(item || '').trim().toLowerCase();
    if (ALLOWED_BADGES.includes(slug) && !seen.has(slug)) {
      seen.add(slug);
      out.push(slug);
    }
  }
  return out;
}

export function getBadgeMeta(badge) {
  const slug = String(badge || '').trim().toLowerCase();
  return Object.hasOwn(BADGE_META, slug) ? BADGE_META[slug] : null;
}

export function resolvePlanState(cloudSession, nowMs = Date.now()) {
  if (!cloudSession?.user) {
    return {
      status: 'guest',
      daysLeft: 0,
      expiresAt: null,
      badges: [],
      canWriteLogs: false,
      canUseAi: false,
      canSubmitContests: false,
      canExportBackup: true
    };
  }

  const profile = cloudSession.profile || {};
  const badges = sanitizeBadges(profile.badges);
  const proMs = profile.pro_until ? Date.parse(profile.pro_until) : NaN;
  const trialMs = profile.trial_ends_at ? Date.parse(profile.trial_ends_at) : NaN;
  const isProActive = Boolean(cloudSession.isAdmin) || (Number.isFinite(proMs) && proMs > nowMs);
  const isTrialActive = !isProActive && Number.isFinite(trialMs) && trialMs > nowMs;

  let status = 'expired';
  let daysLeft = 0;
  let expiresAt = profile.pro_until || profile.trial_ends_at || null;

  if (isProActive) {
    status = 'pro';
    expiresAt = Number.isFinite(proMs) ? profile.pro_until : null;
    daysLeft = Number.isFinite(proMs) ? Math.max(1, Math.ceil((proMs - nowMs) / 86400_000)) : 3650;
  } else if (isTrialActive) {
    status = 'trial';
    expiresAt = profile.trial_ends_at;
    daysLeft = Math.max(1, Math.ceil((trialMs - nowMs) / 86400_000));
  }

  const canWrite = status === 'pro' || status === 'trial';
  return {
    status,
    daysLeft,
    expiresAt,
    badges,
    canWriteLogs: canWrite,
    canUseAi: canWrite,
    canSubmitContests: true,
    canExportBackup: true
  };
}

export function formatGrantSummary(proDays, badges = []) {
  const parts = [];
  const days = Math.max(0, Math.floor(Number(proDays) || 0));
  if (days >= 365) parts.push(`${days === 365 ? '1 year' : `${days}d`} Pro`);
  else if (days >= 180 && days % 30 === 0) parts.push(`${days / 30} months Pro`);
  else if (days === 30) parts.push('1 month Pro');
  else if (days > 0) parts.push(`${days}d Pro`);

  for (const slug of sanitizeBadges(badges)) {
    const meta = getBadgeMeta(slug);
    if (meta) parts.push(`${meta.label} badge`);
  }
  return parts.length ? parts.join(' + ') : 'Recognition only';
}