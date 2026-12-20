export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function getTodayStr(dateObj = new Date()) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function normalizeUsername(value) {
  const username = String(value ?? '').trim().toLowerCase();
  if (!/^[a-z0-9_]{3,20}$/.test(username)) {
    throw new Error('Username must be 3–20 characters using letters, numbers, or underscores.');
  }
  return username;
}

/**
 * Strict whitelist sanitizer for JSON backup imports.
 * Explicitly blocks privilege-escalation keys (role, googleUser, featureFlags,
 * announcement, customWorldFoods, oauthClientId, authUsers).
 */
export function sanitizeImportedState(raw, defaultState, todayStr = getTodayStr()) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Invalid backup JSON structure.');
  }
  const srcProf = raw.profile && typeof raw.profile === 'object' ? raw.profile : {};
  const isLegacyBackup = !Object.hasOwn(srcProf, 'sex') && Boolean(raw.habits && typeof raw.habits === 'object');
  const validSex = ['male', 'female'].includes(srcProf.sex) ? srcProf.sex : defaultState.profile.sex;
  const validBt = ['endomorph', 'mesomorph', 'ectomorph'].includes(srcProf.bodyType) ? srcProf.bodyType : defaultState.profile.bodyType;
  const validDiet = ['all', 'veg', 'egg', 'nonveg'].includes(srcProf.diet) ? srcProf.diet : 'all';
  const validPref = ['hybrid', 'gym_only', 'home_only'].includes(srcProf.trainingPref) ? srcProf.trainingPref : 'hybrid';
  const validUnits = ['metric', 'imperial'].includes(srcProf.unitSystem) ? srcProf.unitSystem : 'metric';
  const validLang = ['en', 'hi', 'es', 'fr', 'de', 'ar'].includes(srcProf.language) ? srcProf.language : 'en';

  const cleanLogs = {};
  if (raw.calendarLogs && typeof raw.calendarLogs === 'object') {
    for (const [k, v] of Object.entries(raw.calendarLogs)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(k) && k <= todayStr && ['gym', 'home', 'rest'].includes(v)) {
        cleanLogs[k] = v;
      }
    }
  }

  const cleanMeals = Array.isArray(raw.loggedMeals)
    ? raw.loggedMeals.slice(0, 100).map((m) => ({
        ...(typeof m?.id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(m.id) ? { id: m.id } : {}),
        name: String(m?.name || 'Meal').slice(0, 80),
        kcal: Math.max(0, Math.min(6000, Number(m?.kcal) || 0)),
        pro: Math.max(0, Math.min(400, Number(m?.pro) || 0)),
        carb: Math.max(0, Math.min(600, Number(m?.carb) || 0)),
        fat: Math.max(0, Math.min(300, Number(m?.fat) || 0)),
        date: /^\d{4}-\d{2}-\d{2}$/.test(m?.date || '') && m.date <= todayStr ? m.date : todayStr
      }))
    : [];
  const legacyMealSummaries = isLegacyBackup && Array.isArray(raw.mealHistory)
    ? raw.mealHistory.slice(-7)
      .filter((entry) => /^\d{4}-\d{2}-\d{2}$/.test(entry?.date || '') && entry.date <= todayStr)
      .filter((entry) => !cleanMeals.some((meal) => meal.date === entry.date))
      .map((entry) => ({
        name: 'Archived day summary',
        kcal: Math.max(0, Math.min(6000, Number(entry.kcal) || 0)),
        pro: Math.max(0, Math.min(400, Number(entry.pro) || 0)),
        carb: 0,
        fat: 0,
        date: entry.date
      }))
    : [];

  const cleanCheckins = Array.isArray(raw.checkins)
    ? raw.checkins.slice(0, 200).filter((c) => c && Number(c.weight) >= 30 && Number(c.weight) <= 300).map((c) => ({
        date: /^\d{4}-\d{2}-\d{2}$/.test(c.date || '') && c.date <= todayStr ? c.date : todayStr,
        weight: Number(c.weight),
        waist: c.waist && Number.isFinite(Number(c.waist))
          ? Math.max(45, Math.min(200, Number(c.waist) * (isLegacyBackup ? 2.54 : 1)))
          : null
      }))
    : [];
  const firstRecordedDate = [
    ...Object.keys(cleanLogs),
    ...cleanMeals.map((meal) => meal.date),
    ...cleanCheckins.map((checkin) => checkin.date)
  ].sort()[0];
  const firstActivityDate = /^\d{4}-\d{2}-\d{2}$/.test(raw.firstActivityDate || '')
    && raw.firstActivityDate <= todayStr
    ? raw.firstActivityDate
    : firstRecordedDate || defaultState.firstActivityDate || todayStr;

  const cleanNotif = raw.notifications && typeof raw.notifications === 'object' ? raw.notifications : {};
  const rawHabits = raw.dailyHabits && typeof raw.dailyHabits === 'object'
    ? raw.dailyHabits
    : raw.habits && typeof raw.habits === 'object' ? raw.habits : {};
  const rawProgress = raw.workoutProgress && typeof raw.workoutProgress === 'object' ? raw.workoutProgress : {};
  const cleanBooleanMap = (value) => Object.fromEntries(
    Object.entries(value && typeof value === 'object' ? value : {})
      .filter(([key, enabled]) => /^[a-z0-9_]{1,32}$/i.test(key) && enabled === true)
      .slice(0, 100)
  );
  const rawExerciseLogs = rawProgress.exerciseLogs || raw.exerciseLogs;
  const cleanExerciseLogs = Object.fromEntries(
    Object.entries(rawExerciseLogs && typeof rawExerciseLogs === 'object' ? rawExerciseLogs : {})
      .filter(([key, entry]) => /^[a-z0-9_]{1,32}$/i.test(key) && entry && typeof entry === 'object')
      .slice(0, 100)
      .map(([key, entry]) => [key, {
        weight: entry.weight !== null && entry.weight !== undefined && entry.weight !== '' && Number.isFinite(Number(entry.weight))
          ? Math.max(0, Math.min(500, Number(entry.weight)))
          : null,
        reps: entry.reps !== null && entry.reps !== undefined && entry.reps !== '' && Number.isFinite(Number(entry.reps))
          ? Math.max(0, Math.min(1000, Math.round(Number(entry.reps))))
          : null
      }])
  );

  return {
    ...defaultState,
    theme: raw.theme === 'light' ? 'light' : 'dark',
    onboardingDismissed: Boolean(raw.onboardingDismissed),
    tourCompleted: Boolean(rawProgress.tourCompleted ?? raw.tourCompleted),
    loggedWorkoutDayToday: (rawProgress.loggedWorkoutDayToday || raw.loggedWorkoutDayToday) && /^\d{4}-\d{2}-\d{2}$/.test((rawProgress.loggedWorkoutDayToday || raw.loggedWorkoutDayToday)?.date || '')
      ? { date: (rawProgress.loggedWorkoutDayToday || raw.loggedWorkoutDayToday).date, dayIndex: Math.max(0, Math.min(30, Number((rawProgress.loggedWorkoutDayToday || raw.loggedWorkoutDayToday).dayIndex) || 0)) }
      : null,
    dayType: raw.dayType === 'rest' ? 'rest' : 'training',
    eatingMode: ['standard', 'lowappetite', 'recovery'].includes(raw.eatingMode) ? raw.eatingMode : 'standard',
    workoutEnv: raw.workoutEnv === 'home' ? 'home' : 'gym',
    workoutGoal: ['recomp', 'hypertrophy', 'strength', 'athletic', 'isometric'].includes(raw.workoutGoal) ? raw.workoutGoal : 'recomp',
    activeWorkoutDay: Math.min(30, Math.max(0, Math.round(Number(raw.activeWorkoutDay) || 0))),
    profile: {
      name: String(srcProf.name || defaultState.profile.name).slice(0, 40),
      phone: String(srcProf.phone || '').replace(/[^0-9+() -]/g, '').trim().slice(0, 24),
      sex: validSex,
      age: Math.min(100, Math.max(16, Math.round(Number(srcProf.age) || defaultState.profile.age))),
      weight: Math.min(300, Math.max(30, Number(srcProf.weight) || defaultState.profile.weight)),
      height: Math.min(250, Math.max(100, Number(srcProf.height) || defaultState.profile.height)),
      targetWeight: Math.min(250, Math.max(30, Number(srcProf.targetWeight) || defaultState.profile.targetWeight)),
      bodyType: validBt,
      diet: validDiet,
      trainingPref: validPref,
      unitSystem: validUnits,
      language: validLang
    },
    loggedMeals: [...cleanMeals, ...legacyMealSummaries],
    checkins: cleanCheckins,
    calendarLogs: cleanLogs,
    firstActivityDate,
    dailyHabits: {
      water: rawHabits.water === true,
      steps: rawHabits.steps === true,
      proteinFirst: rawHabits.proteinFirst === true,
      sleep: rawHabits.sleep === true
    },
    habitsDate: /^\d{4}-\d{2}-\d{2}$/.test(raw.habitsDate || '') && raw.habitsDate <= todayStr
      ? raw.habitsDate
      : todayStr,
    workoutDate: /^\d{4}-\d{2}-\d{2}$/.test(rawProgress.workoutDate || raw.workoutDate || '')
      && (rawProgress.workoutDate || raw.workoutDate) <= todayStr
      ? rawProgress.workoutDate || raw.workoutDate
      : todayStr,
    exerciseLogs: cleanExerciseLogs,
    completedExercises: cleanBooleanMap(rawProgress.completedExercises || raw.completedExercises),
    swappedHomeSubs: cleanBooleanMap(rawProgress.swappedHomeSubs || raw.swappedHomeSubs),
    soundEnabled: raw.soundEnabled !== false && rawProgress.soundEnabled !== false,
    notifications: {
      ...defaultState.notifications,
      enabled: Boolean(cleanNotif.enabled ?? defaultState.notifications.enabled),
      officeDnd: Boolean(cleanNotif.officeDnd ?? defaultState.notifications.officeDnd),
      officeStart: /^\d{2}:\d{2}$/.test(cleanNotif.officeStart || '') ? cleanNotif.officeStart : '09:00',
      officeEnd: /^\d{2}:\d{2}$/.test(cleanNotif.officeEnd || '') ? cleanNotif.officeEnd : '18:00',
      sleepDnd: Boolean(cleanNotif.sleepDnd ?? defaultState.notifications.sleepDnd),
      sleepStart: /^\d{2}:\d{2}$/.test(cleanNotif.sleepStart || '') ? cleanNotif.sleepStart : '22:00',
      sleepEnd: /^\d{2}:\d{2}$/.test(cleanNotif.sleepEnd || '') ? cleanNotif.sleepEnd : '07:00'
    }
  };
}

/**
 * Validates and clamps a meal entry from custom forms or AI vision estimates.
 */
export function normalizeMealEntry(raw, todayStr = getTodayStr()) {
  const name = String(raw?.name || '').trim().slice(0, 80);
  const kcal = Math.round(Number(raw?.kcal));
  const pro = Math.round(Number(raw?.pro) || 0);
  const carb = Math.round(Number(raw?.carb) || 0);
  const fat = Math.round(Number(raw?.fat) || 0);
  if (!name || !Number.isFinite(kcal) || kcal < 0 || kcal > 6000
      || pro < 0 || pro > 400 || carb < 0 || carb > 600 || fat < 0 || fat > 300) {
    return null;
  }
  return { name, kcal, pro, carb, fat, date: todayStr };
}

/**
 * Re-encodes an uploaded image File through an offscreen canvas to strip EXIF/GPS metadata.
 */
export function stripExifToJpegBase64(file, maxDim = 640) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.onload = (ev) => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
        resolve({ dataUrl, base64: dataUrl.split(',')[1] });
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  });
}