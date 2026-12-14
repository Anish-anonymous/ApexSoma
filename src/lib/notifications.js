function toMins(hhmm) {
  const [h, m] = String(hhmm || '00:00').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function isWithinWindow(nowMins, startStr, endStr) {
  const s = toMins(startStr);
  const e = toMins(endStr);
  if (s === e) return false;
  return s < e ? nowMins >= s && nowMins < e : nowMins >= s || nowMins < e;
}

export function getQuietStatus(notifConfig, now = new Date()) {
  if (!notifConfig?.enabled) return { quiet: true, reason: 'Reminders muted.' };
  const mins = now.getHours() * 60 + now.getMinutes();
  if (notifConfig.officeDnd && isWithinWindow(mins, notifConfig.officeStart, notifConfig.officeEnd)) {
    return { quiet: true, reason: `Office DND active (${notifConfig.officeStart}–${notifConfig.officeEnd}).` };
  }
  if (notifConfig.sleepDnd && isWithinWindow(mins, notifConfig.sleepStart, notifConfig.sleepEnd)) {
    return { quiet: true, reason: `Sleep Quiet Hours active (${notifConfig.sleepStart}–${notifConfig.sleepEnd}).` };
  }
  return { quiet: false, reason: 'Reminders active.' };
}

export async function fireSmartNotification(notifConfig, title, body) {
  const status = getQuietStatus(notifConfig);
  if (status.quiet) return { delivered: false, reason: status.reason };
  if (typeof Notification === 'undefined') return { delivered: false, reason: 'Notifications unsupported in this browser.' };

  if (Notification.permission === 'default') {
    await Notification.requestPermission();
  }
  if (Notification.permission !== 'granted') {
    return { delivered: false, reason: 'Notification permission denied.' };
  }
  const appBase = new URL(import.meta.env.BASE_URL, window.location.href);
  const icon = new URL('icons/icon-192.png', appBase).href;
  new Notification(title, { body, icon });
  return { delivered: true, reason: 'Delivered' };
}
