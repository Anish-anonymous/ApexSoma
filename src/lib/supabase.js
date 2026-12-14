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

export async function sendEmailOtp(email) {
  if (!supabase) throw new Error('Connect Supabase in .env to send real Email OTP codes.');
  const { error } = await supabase.auth.signInWithOtp({ email });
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
    .select('username, display_name, role, body_type, sex, age, weight_kg, height_cm, target_weight_kg, unit_system, language')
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
      .select('username, display_name, sex, age, weight_kg, height_cm, target_weight_kg, body_type, diet, training_pref, unit_system, language')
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
      soundEnabled: state.soundEnabled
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
    .select('id, title, reward, description, created_at')
    .eq('active', true)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function fetchHallOfFame() {
  if (!supabase) return [];
  const { data, error } = await supabase.from('hall_of_fame')
    .select('id, display_name, username, category, credit, created_at')
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw error;
  return data || [];
}

export async function addHallOfFameEntry(entry) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.from('hall_of_fame')
    .insert(entry)
    .select('id, display_name, username, category, credit, created_at')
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

export async function fetchUserContestEntries(userId) {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('contest_entries')
    .select('id, contest_id, username, detail, created_at')
    .eq('user_id', userId);
  if (error) throw error;
  return data || [];
}

export async function submitContestEntry(entry) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase
    .from('contest_entries')
    .insert(entry)
    .select('id, contest_id, username, detail, created_at')
    .single();
  if (error) throw error;
  return data;
}

export async function fetchAdminData() {
  if (!supabase) throw new Error('Supabase is not configured.');
  const [contestsResult, entriesResult, announcementResult] = await Promise.all([
    supabase.from('contests').select('id, title, reward, description, active, created_at').order('created_at', { ascending: false }),
    supabase.from('contest_entries').select('id, contest_id, username, detail, created_at').order('created_at', { ascending: false }).limit(200),
    supabase.from('app_config').select('value').eq('key', 'announcement').maybeSingle()
  ]);
  return {
    contests: assertCloudResult(contestsResult) || [],
    entries: assertCloudResult(entriesResult) || [],
    announcement: assertCloudResult(announcementResult)?.value || { enabled: false, text: '' }
  };
}

export async function createContest(contest) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.from('contests')
    .insert(contest)
    .select('id, title, reward, description, active, created_at')
    .single();
  if (error) throw error;
  return data;
}

export async function setContestActive(contestId, active) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.from('contests').update({ active }).eq('id', contestId);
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
