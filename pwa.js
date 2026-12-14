let deferredPrompt = null;

export function registerPWA(onInstallAvailable) {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      const baseUrl = new URL(import.meta.env.BASE_URL, window.location.href);
      navigator.serviceWorker.register(new URL('sw.js', baseUrl)).catch(() => {});
    });
  }
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    if (typeof onInstallAvailable === 'function') onInstallAvailable(true);
  });
}

export async function promptInstallPWA() {
  if (!deferredPrompt) return false;
  deferredPrompt.prompt();
  const { outcome } = await deferredPrompt.userChoice;
  deferredPrompt = null;
  return outcome === 'accepted';
}
