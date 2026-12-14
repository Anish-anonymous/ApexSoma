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
  const validSex = ['male', 'female'].includes(srcProf.sex) ? srcProf.sex : defaultState.profile.sex;
  const validBt = ['endomorph', 'mesomorph', 'ectomorph'].includes(srcProf.bodyType) ? srcProf.bodyType : defaultState.profile.bodyType;
  const validDiet = ['all', 'veg', 'egg', 'nonveg'].includes(srcProf.diet) ? srcProf.diet : 'all';
  const validPref = ['hybrid', 'home_only'].includes(srcProf.trainingPref) ? srcProf.trainingPref : 'hybrid';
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

  const cleanCheckins = Array.isArray(raw.checkins)
    ? raw.checkins.slice(0, 200).filter((c) => c && Number(c.weight) >= 30 && Number(c.weight) <= 300).map((c) => ({
        date: String(c.date || todayStr).slice(0, 20),
        weight: Number(c.weight),
        waist: c.waist ? Math.max(18, Math.min(80, Number(c.waist))) : null
      }))
    : [];

  const cleanNotif = raw.notifications && typeof raw.notifications === 'object' ? raw.notifications : {};

  return {
    ...defaultState,
    theme: raw.theme === 'light' ? 'light' : 'dark',
    dayType: raw.dayType === 'rest' ? 'rest' : 'training',
    eatingMode: ['standard', 'lowappetite', 'recovery'].includes(raw.eatingMode) ? raw.eatingMode : 'standard',
    workoutEnv: raw.workoutEnv === 'home' ? 'home' : 'gym',
    workoutGoal: ['recomp', 'hypertrophy', 'strength', 'athletic', 'isometric'].includes(raw.workoutGoal) ? raw.workoutGoal : 'recomp',
    activeWorkoutDay: Math.min(30, Math.max(0, Math.round(Number(raw.activeWorkoutDay) || 0))),
    profile: {
      name: String(srcProf.name || defaultState.profile.name).slice(0, 40),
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
    loggedMeals: cleanMeals,
    checkins: cleanCheckins,
    calendarLogs: cleanLogs,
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
