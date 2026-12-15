const CACHE_NAME = 'apexsoma-v6';
const appAsset = (path) => new URL(path, self.registration.scope).href;
const CORE_ASSETS = [
  appAsset('./'),
  appAsset('index.html'),
  appAsset('manifest.json'),
  appAsset('icons/icon-192.png'),
  appAsset('icons/icon-512.png'),
  appAsset('icons/logo-64.png')
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  // Never cache Supabase auth/API calls
  if (url.hostname.includes('supabase.co') || url.pathname.includes('/functions/')) return;

  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return res;
        })
        .catch(async () => (await caches.match(event.request)) || caches.match(appAsset('index.html')))
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cached) => {
      const networkFetch = fetch(event.request)
        .then((res) => {
          if (res && res.status === 200 && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});

self.addEventListener('push', (event) => {
  let data = { title: 'ApexSoma', body: 'Time for your daily anchor!' };
  if (event.data) {
    try {
      data = event.data.json();
    } catch (_) {
      data = { title: 'ApexSoma', body: event.data.text() || 'Time for your daily anchor!' };
    }
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'ApexSoma', {
      body: data.body || '',
      icon: appAsset('icons/icon-192.png'),
      badge: appAsset('icons/icon-192.png')
    })
  );
});
