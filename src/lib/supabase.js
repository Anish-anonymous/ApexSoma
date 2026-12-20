import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || '';
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

export const isCloudConfigured = Boolean(
  SUPABASE_URL && SUPABASE_ANON_KEY && !SUPABASE_URL.includes('YOUR_PROJECT_ID')
);

export const supabase = isCloudConfigured
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    })
  : null;

export async function signInWithGoogleOAuth() {
  if (!supabase) throw new Error('Connect Supabase in .env to enable Google OAuth 2.0.');
  const redirectTo = new URL(import.meta.env.BASE_URL, window.location.origin).href;
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo }
  });
  if (error) throw error;
}

export async function sendEmailOtp(email, metadata = {}) {
  if (!supabase) throw new Error('Connect Supabase in .env to send real Email OTP codes.');
  const cleanName = String(metadata.full_name || '').trim().slice(0, 40);
  const cleanPhone = String(metadata.phone_number || '').replace(/[^0-9+() -]/g, '').trim().slice(0, 24);
  const data = {};
  if (cleanName) {
    data.full_name = cleanName;
    data.name = cleanName;
  }
  if (cleanPhone) data.phone_number = cleanPhone;
  const { error } = await supabase.auth.signInWithOtp({
    email,
    ...(Object.keys(data).length ? { options: { data } } : {})
  });
  if (error) throw error;
}

export async function verifyEmailOtp(email, token) {
  if (!supabase) throw new Error('Connect Supabase in .env to verify Email OTP.');
  const { data, error } = await supabase.auth.verifyOtp({ email, token, type: 'email' });
  if (error) throw error;
  return data;
}

export async function signOutCloud() {
  if (!supabase) return;
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

/**
 * Fetches the authenticated user's profile & server-managed role ('user' | 'admin').
 * Admin status is NEVER read from localStorage or hardcoded emails.
 */
export async function fetchVerifiedSession() {
  if (!supabase) return { user: null, profile: null, isAdmin: false };
  const { data: { session }, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  if (!session?.user) return { user: null, profile: null, isAdmin: false };

  const { data: profile, error } = await supabase
    .from('profiles')
    .select('username, display_name, phone, role, trial_started_at, trial_ends_at, pro_until, badges, body_type, sex, age, weight_kg, height_cm, target_weight_kg, unit_system, language')
    .eq('id', session.user.id)
    .maybeSingle();
  if (error) throw error;

  return {
    user: session.user,
    profile: profile || null,
    isAdmin: profile?.role === 'admin'
  };
}

function assertCloudResult(result) {
  if (result.error) throw result.error;
  return result.data;
}

async function fetchAllRows(query) {
  const rows = [];
  for (let start = 0; ; start += 1000) {
    const page = assertCloudResult(await query.range(start, start + 999)) || [];
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

export async function loadCloudState(userId) {
  if (!supabase) throw new Error('Supabase is not configured.');

  const [profileResult, preferencesResult, meals, calendar, checkins] = await Promise.all([
    supabase.from('profiles')
      .select('username, display_name, phone, sex, age, weight_kg, height_cm, target_weight_kg, body_type, diet, training_pref, unit_system, language')
      .eq('id', userId)
      .maybeSingle(),
    supabase.from('user_preferences')
      .select('workout_goal, workout_env, active_workout_day, day_type, eating_mode, notifications, daily_habits, habits_date, workout_progress')
      .eq('user_id', userId)
      .maybeSingle(),
    fetchAllRows(supabase.from('meal_logs')
      .select('id, log_date, name, kcal, protein_g, carbs_g, fat_g')
      .eq('user_id', userId)
      .order('log_date', { ascending: true })
      .order('id', { ascending: true })),
    fetchAllRows(supabase.from('calendar_logs')
      .select('log_date, status')
      .eq('user_id', userId)
      .order('log_date', { ascending: true })),
    fetchAllRows(supabase.from('body_checkins')
      .select('log_date, weight_kg, waist_cm')
      .eq('user_id', userId)
      .order('log_date', { ascending: true }))
  ]);

  return {
    profile: assertCloudResult(profileResult),
    preferences: assertCloudResult(preferencesResult),
    meals,
    calendar,
    checkins
  };
}

export async function saveCloudState(userId, username, state, today) {
  if (!supabase) throw new Error('Supabase is not configured.');

  const profile = state.profile;
  assertCloudResult(await supabase.from('profiles').upsert({
    id: userId,
    username,
    display_name: profile.name,
    phone: String(profile.phone || '').replace(/[^0-9+() -]/g, '').trim().slice(0, 24) || null,
    sex: profile.sex,
    age: profile.age,
    weight_kg: profile.weight,
    height_cm: profile.height,
    target_weight_kg: profile.targetWeight,
    body_type: profile.bodyType,
    diet: profile.diet,
    training_pref: profile.trainingPref,
    unit_system: profile.unitSystem,
    language: profile.language
  }, { onConflict: 'id' }));

  assertCloudResult(await supabase.from('user_preferences').upsert({
    user_id: userId,
    workout_goal: state.workoutGoal,
    workout_env: state.workoutEnv,
    active_workout_day: state.activeWorkoutDay,
    day_type: state.dayType,
    eating_mode: state.eatingMode,
    notifications: state.notifications,
    daily_habits: state.dailyHabits,
    habits_date: state.habitsDate || null,
    workout_progress: {
      exerciseLogs: state.exerciseLogs,
      completedExercises: state.completedExercises,
      swappedHomeSubs: state.swappedHomeSubs,
      workoutDate: state.workoutDate,
      firstActivityDate: state.firstActivityDate,
      soundEnabled: state.soundEnabled,
      onboardingDismissed: Boolean(state.onboardingDismissed),
      tourCompleted: Boolean(state.tourCompleted),
      loggedWorkoutDayToday: state.loggedWorkoutDayToday || null
    }
  }, { onConflict: 'user_id' }));

  const mealRows = state.loggedMeals.map((meal) => ({
    id: meal.id,
    user_id: userId,
    log_date: meal.date,
    name: meal.name,
    kcal: meal.kcal,
    protein_g: meal.pro,
    carbs_g: meal.carb,
    fat_g: meal.fat
  }));
  if (mealRows.length) {
    for (let start = 0; start < mealRows.length; start += 100) {
      assertCloudResult(await supabase.from('meal_logs').upsert(mealRows.slice(start, start + 100), { onConflict: 'id' }));
    }
  }

  const currentMealIds = new Set(mealRows.map((meal) => meal.id));
  const existingMealRows = await fetchAllRows(
    supabase.from('meal_logs').select('id').eq('user_id', userId).order('id', { ascending: true })
  );
  const removedMealIds = existingMealRows
    .map((meal) => meal.id)
    .filter((id) => !currentMealIds.has(id));
  for (let start = 0; start < removedMealIds.length; start += 100) {
    assertCloudResult(await supabase.from('meal_logs').delete().eq('user_id', userId).in('id', removedMealIds.slice(start, start + 100)));
  }

  const checkinRows = state.checkins.map((checkin) => ({
    user_id: userId,
    log_date: checkin.date,
    weight_kg: checkin.weight,
    waist_cm: checkin.waist || null
  }));
  for (let start = 0; start < checkinRows.length; start += 100) {
    assertCloudResult(await supabase.from('body_checkins')
      .upsert(checkinRows.slice(start, start + 100), { onConflict: 'user_id,log_date' }));
  }

  const todayStatus = state.calendarLogs[today];
  if (todayStatus) {
    assertCloudResult(await supabase.from('calendar_logs').upsert({
      user_id: userId,
      log_date: today,
      status: todayStatus
    }, { onConflict: 'user_id,log_date' }));
  }
}

export async function checkUsernameAvailable(username) {
  if (!supabase) return true;
  const { data, error } = await supabase.rpc('is_username_available', { p_username: username });
  if (error) throw error;
  return Boolean(data);
}

export async function updateCloudUsername(userId, username) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase
    .from('profiles')
    .update({ username })
    .eq('id', userId)
    .select('username')
    .single();
  if (error?.code === '23505') throw new Error('That username is already taken.');
  if (error) throw error;
  return data.username;
}

export async function fetchActiveContests() {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('contests')
    .select('id, title, category, reward, description, created_at, starts_at, ends_at')
    .eq('active', true)
    .order('created_at', { ascending: false });
  if (error) throw error;
  const now = Date.now();
  return (data || []).filter((contest) =>
    (!contest.starts_at || Date.parse(contest.starts_at) <= now)
    && (!contest.ends_at || Date.parse(contest.ends_at) > now));
}

export async function fetchHallOfFame() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('hall_of_fame')
    .select('id, display_name, username, category, credit, photo_url, badges, user_id, contest_entry_id, created_at, updated_at, updated_by')
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw error;
  return data || [];
}

export async function fetchGlobalFoods() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('global_foods')
    .select('id, name, cuisine, kcal, protein_g, carbs_g, fat_g, credited_username, created_at')
    .order('name', { ascending: true });
  if (error) throw error;
  return data || [];
}

async function fetchAdminGlobalFoods() {
  const { data, error } = await supabase.from('global_foods')
    .select('id, name, cuisine, kcal, protein_g, carbs_g, fat_g, credited_username, created_at, updated_at, updated_by')
    .order('name', { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function fetchAdminManagementReady() {
  if (!supabase) return false;
  const { data, error } = await supabase.from('app_config')
    .select('value')
    .eq('key', 'admin_management_schema')
    .maybeSingle();
  if (error) throw error;
  return Number(data?.value?.version) >= 1;
}

export async function saveGlobalFood(food) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = food.id
    ? await supabase.from('global_foods').update(food).eq('id', food.id).select().single()
    : await supabase.from('global_foods').insert(food).select().single();
  if (error) throw error;
  return data;
}

export async function saveGlobalFoodsBulk(foods) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const existing = foods.filter((food) => Boolean(food.id));
  const created = foods.filter((food) => !food.id);
  for (let start = 0; start < existing.length; start += 100) {
    const { error } = await supabase.from('global_foods').upsert(existing.slice(start, start + 100), { onConflict: 'id' });
    if (error) throw error;
  }
  for (let start = 0; start < created.length; start += 100) {
    const { error } = await supabase.from('global_foods').insert(created.slice(start, start + 100));
    if (error) throw error;
  }
}

export async function deleteGlobalFood(foodId) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.from('global_foods').delete().eq('id', foodId);
  if (error) throw error;
}

export async function fetchWorkoutTemplates() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('workout_templates')
    .select('id, goal, day_index, title, focus, gym_exercises, home_exercises, active, created_at, updated_at, updated_by')
    .order('goal', { ascending: true })
    .order('day_index', { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function saveWorkoutTemplate(template) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const query = supabase.from('workout_templates');
  const operation = template.id
    ? query.update(template).eq('id', template.id)
    : query.upsert(template, { onConflict: 'goal,day_index' });
  const { data, error } = await operation
    .select('id, goal, day_index, title, focus, gym_exercises, home_exercises, active, created_at, updated_at, updated_by')
    .single();
  if (error) throw error;
  return data;
}

export async function saveWorkoutTemplatesBulk(templates) {
  if (!supabase) throw new Error('Supabase is not configured.');
  for (let start = 0; start < templates.length; start += 100) {
    const { error } = await supabase.from('workout_templates')
      .upsert(templates.slice(start, start + 100), { onConflict: 'goal,day_index' });
    if (error) throw error;
  }
}

export async function deleteWorkoutTemplate(templateId) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.from('workout_templates').delete().eq('id', templateId);
  if (error) throw error;
}

export async function addHallOfFameEntry(entry) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.from('hall_of_fame')
    .insert(entry)
    .select('id, display_name, username, category, credit, photo_url, badges, user_id, contest_entry_id, created_at, updated_at, updated_by')
    .single();
  if (error) throw error;
  return data;
}

export async function fetchAnnouncement() {
  if (!supabase) return { enabled: false, text: '' };
  const { data, error } = await supabase.from('app_config').select('value').eq('key', 'announcement').maybeSingle();
  if (error) throw error;
  return data?.value || { enabled: false, text: '' };
}

export async function fetchFeatureFlags() {
  const defaults = { aiCamera: true, photoMeals: true, maintenance: false };
  if (!supabase) return defaults;
  const { data, error } = await supabase.from('app_config').select('value').eq('key', 'feature_flags').maybeSingle();
  if (error) throw error;
  return { ...defaults, ...(data?.value || {}) };
}

export async function saveFeatureFlags(flags) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const clean = {
    aiCamera: Boolean(flags?.aiCamera),
    photoMeals: Boolean(flags?.photoMeals),
    maintenance: Boolean(flags?.maintenance)
  };
  const { error } = await supabase.from('app_config').upsert({
    key: 'feature_flags',
    value: clean
  }, { onConflict: 'key' });
  if (error) throw error;
  return clean;
}

export async function fetchUserContestEntries(userId) {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('contest_entries')
    .select('id, contest_id, username, detail, attachment_url, reward_summary, status, created_at')
    .eq('user_id', userId);
  if (error) throw error;
  return data || [];
}

export async function submitContestEntry(entry) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase
    .from('contest_entries')
    .insert(entry)
    .select('id, contest_id, username, detail, attachment_url, reward_summary, status, created_at')
    .single();
  if (error) throw error;
  return data;
}

export async function fetchAdminData() {
  if (!supabase) throw new Error('Supabase is not configured.');
  if (!await fetchAdminManagementReady()) {
    throw new Error('Apply the admin_management migration before using the expanded admin console.');
  }
  const [contests, entries, recognitions, foods, templates, announcementResult, flagsResult, pricingResult, proRequestsResult, promoCodesResult] = await Promise.all([
    fetchAllRows(supabase.from('contests')
      .select('id, title, category, reward, description, active, starts_at, ends_at, created_at, updated_at, updated_by')
      .order('created_at', { ascending: false })),
    fetchAllRows(supabase.from('contest_entries')
      .select('id, contest_id, user_id, username, detail, attachment_url, reward_summary, status, created_at, updated_at, updated_by')
      .order('created_at', { ascending: false })),
    fetchHallOfFame(),
    fetchAdminGlobalFoods(),
    fetchWorkoutTemplates(),
    supabase.from('app_config').select('value').eq('key', 'announcement').maybeSingle(),
    supabase.from('app_config').select('value').eq('key', 'feature_flags').maybeSingle(),
    supabase.from('app_config').select('value').eq('key', 'pricing').maybeSingle(),
    supabase.from('pro_requests')
      .select('id, user_id, username, plan_choice, note, status, created_at, updated_at, updated_by')
      .order('created_at', { ascending: false })
      .limit(100),
    supabase.from('promo_codes')
      .select('code, pro_days, grant_badges, max_uses, used_count, expires_at, active, created_at')
      .order('created_at', { ascending: false })
      .limit(100)
  ]);
  const actorIds = [...new Set([
    ...contests.map((contest) => contest.updated_by),
    ...entries.map((entry) => entry.updated_by),
    ...recognitions.map((entry) => entry.updated_by),
    ...foods.map((food) => food.updated_by),
    ...templates.map((template) => template.updated_by)
  ].filter(Boolean))];
  const actorsResult = actorIds.length
    ? await supabase.from('profiles').select('id, username').in('id', actorIds)
    : { data: [], error: null };
  const actors = assertCloudResult(actorsResult) || [];
  return {
    contests,
    entries,
    recognitions,
    foods,
    templates,
    actors: Object.fromEntries(actors.map((actor) => [actor.id, actor.username])),
    announcement: assertCloudResult(announcementResult)?.value || { enabled: false, text: '' },
    featureFlags: { aiCamera: true, photoMeals: true, maintenance: false, ...(assertCloudResult(flagsResult)?.value || {}) },
    pricing: { monthlyLabel: '$2.99 / mo (₹199 / mo)', annualLabel: '$29.99 / yr (₹1,999 / yr)', trialDays: 7, ...(assertCloudResult(pricingResult)?.value || {}) },
    proRequests: proRequestsResult.error ? [] : (proRequestsResult.data || []),
    promoCodes: promoCodesResult.error ? [] : (promoCodesResult.data || [])
  };
}

export async function createContest(contest) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.from('contests')
    .insert(contest)
    .select('id, title, category, reward, description, active, starts_at, ends_at, created_at, updated_at, updated_by')
    .single();
  if (error) throw error;
  return data;
}

export async function updateContest(contestId, contest) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.from('contests')
    .update(contest)
    .eq('id', contestId)
    .select('id, title, category, reward, description, active, starts_at, ends_at, created_at, updated_at, updated_by')
    .single();
  if (error) throw error;
  return data;
}

export async function deleteContest(contestId) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.from('contests').delete().eq('id', contestId);
  if (error) throw error;
}

export async function setContestActive(contestId, active) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.from('contests').update({ active }).eq('id', contestId);
  if (error) throw error;
}

export async function updateContestEntryStatus(entryId, status) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.from('contest_entries').update({ status }).eq('id', entryId);
  if (error) throw error;
}

export async function updateHallOfFameEntry(entryId, entry) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.from('hall_of_fame')
    .update(entry)
    .eq('id', entryId)
    .select('id, display_name, username, category, credit, photo_url, badges, user_id, contest_entry_id, created_at, updated_at, updated_by')
    .single();
  if (error) throw error;
  return data;
}

export async function deleteHallOfFameEntry(entryId) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.from('hall_of_fame').delete().eq('id', entryId);
  if (error) throw error;
}

export async function saveAnnouncement(announcement) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.from('app_config').upsert({
    key: 'announcement',
    value: announcement
  }, { onConflict: 'key' });
  if (error) throw error;
}

export async function fetchRecentAnalyticsSummary() {
  if (!supabase) return { totals: [], details: {}, recent: [] };
  const since = new Date(Date.now() - 7 * 86400_000).toISOString();
  const { data, error } = await supabase
    .from('analytics_events')
    .select('event_name, props, created_at')
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(1000);
  if (error) return { totals: [], details: {}, recent: [] };
  const counts = {};
  const details = {};
  for (const row of data || []) {
    counts[row.event_name] = (counts[row.event_name] || 0) + 1;
    if (row.props && typeof row.props === 'object') {
      const entries = Object.entries(row.props).slice(0, 3);
      if (entries.length) {
        const key = entries.map(([k, v]) => `${k}: ${v}`).join(', ');
        if (!details[row.event_name]) details[row.event_name] = {};
        details[row.event_name][key] = (details[row.event_name][key] || 0) + 1;
      }
    }
  }
  return {
    totals: Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 8),
    details,
    recent: (data || []).slice(0, 15)
  };
}

export async function uploadContestImage(scope, ownerId, { blob, ext, contentType }) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const folder = ['entries', 'winners', 'hof'].includes(scope) ? scope : 'entries';
  const safeOwner = String(ownerId || 'shared').replace(/[^A-Za-z0-9_-]/g, '');
  const randomId = globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const path = `${folder}/${safeOwner}/${randomId}.${ext === 'webp' ? 'webp' : 'jpg'}`;
  const { error } = await supabase.storage.from('contest-media').upload(path, blob, {
    contentType: contentType || 'image/jpeg',
    upsert: true
  });
  if (error) throw error;
  const { data } = supabase.storage.from('contest-media').getPublicUrl(path);
  return data.publicUrl;
}

export async function uploadWinnerHofPhoto(contestEntryId, photoUrl) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.rpc('upload_winner_hof_photo', {
    p_contest_entry_id: contestEntryId,
    p_photo_url: photoUrl
  });
  if (error) throw error;
  return data;
}

export async function fetchPricingConfig() {
  const defaults = { monthlyLabel: '$2.99 / mo (₹199 / mo)', annualLabel: '$29.99 / yr (₹1,999 / yr)', trialDays: 7 };
  if (!supabase) return defaults;
  const { data, error } = await supabase.from('app_config').select('value').eq('key', 'pricing').maybeSingle();
  if (error) return defaults;
  return { ...defaults, ...(data?.value || {}) };
}

export async function savePricingConfig(pricing) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const clean = {
    monthlyLabel: String(pricing?.monthlyLabel || '$2.99 / mo (₹199 / mo)').trim().slice(0, 80),
    annualLabel: String(pricing?.annualLabel || '$29.99 / yr (₹1,999 / yr)').trim().slice(0, 80),
    trialDays: 7
  };
  const { error } = await supabase.from('app_config').upsert({ key: 'pricing', value: clean }, { onConflict: 'key' });
  if (error) throw error;
  return clean;
}

export async function submitProRequest({ userId, username, planChoice, note }) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.from('pro_requests').insert({
    user_id: userId,
    username,
    plan_choice: planChoice === 'annual' ? 'annual' : 'monthly',
    note: String(note || '').trim().slice(0, 160),
    status: 'pending'
  }).select('id, user_id, username, plan_choice, note, status, created_at').single();
  if (error?.code === '23505') throw new Error('You already have a pending Pro activation request.');
  if (error) throw error;
  return data;
}

export async function fetchUserProRequests(userId) {
  if (!supabase || !userId) return [];
  const { data, error } = await supabase.from('pro_requests')
    .select('id, plan_choice, note, status, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(5);
  if (error) return [];
  return data || [];
}

export async function updateProRequestStatus(requestId, status) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.from('pro_requests').update({ status }).eq('id', requestId);
  if (error) throw error;
}

export async function redeemPromoCode(code) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.rpc('redeem_promo_code', {
    p_code: String(code || '').trim().toUpperCase()
  });
  if (error) throw error;
  return data;
}

export async function createPromoCode({ code, proDays, grantBadges, maxUses, expiresAt }) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.from('promo_codes').insert({
    code: String(code || '').trim().toUpperCase(),
    pro_days: Math.max(0, Math.min(3650, Number(proDays) || 0)),
    grant_badges: Array.isArray(grantBadges) ? grantBadges : [],
    max_uses: Math.max(1, Math.min(10000, Number(maxUses) || 1)),
    expires_at: expiresAt || null
  }).select('code, pro_days, grant_badges, max_uses, used_count, expires_at, active, created_at').single();
  if (error) throw error;
  return data;
}

export async function togglePromoCode(code, active) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.from('promo_codes').update({ active: Boolean(active) }).eq('code', code);
  if (error) throw error;
}

export async function deletePromoCode(code) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.from('promo_codes').delete().eq('code', code);
  if (error) throw error;
}

export async function adminGrantReward({ targetUserId = null, proDays = 0, badges = [], contestEntryId = null, hofPayload = null, proRequestId = null }) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.rpc('admin_grant_reward', {
    p_target_user_id: targetUserId,
    p_pro_days: Math.max(0, Math.min(3650, Math.floor(Number(proDays) || 0))),
    p_badges: Array.isArray(badges) ? badges : [],
    p_contest_entry_id: contestEntryId,
    p_hof_payload: hofPayload,
    p_pro_request_id: proRequestId
  });
  if (error) throw error;
  return data;
}

export async function searchAdminProfiles(query = '') {
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('admin_find_profiles', { p_query: String(query || '') });
  if (error) throw error;
  return data || [];
}