// App-shell cache for server mode; standalone mode also caches its packaged
// seed-data assets so the installed PWA can search after the first load.
// API responses and Gemini responses are never cached.
const SHELL_CACHE = 'tracuu-shell-v2';
const DATA_CACHE = 'tracuu-standalone-data-v1';
const scopeUrl = new URL(self.registration.scope);
const shellAsset = (path) => new URL(path, scopeUrl).toString();
const SHELL_ASSETS = [
  shellAsset('./'),
  shellAsset('./manifest.webmanifest'),
  shellAsset('./icon.svg'),
  shellAsset('./apple-touch-icon.png'),
  shellAsset('./icons/icon-192x192.png'),
  shellAsset('./icons/icon-512x512.png'),
  shellAsset('./icons/icon-maskable-192x192.png'),
  shellAsset('./icons/icon-maskable-512x512.png'),
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_ASSETS)).catch(() => undefined));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((key) => key !== SHELL_CACHE && key !== DATA_CACHE).map((key) => caches.delete(key))
  )));
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/api/') || url.pathname.endsWith('/admin')) return;

  if (url.pathname.includes('/standalone-data/')) {
    event.respondWith(caches.open(DATA_CACHE).then(async (cache) => {
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) cache.put(request, response.clone()).catch(() => undefined);
      return response;
    }));
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(async () => (await caches.match(shellAsset('./'))) || Response.error()));
    return;
  }

  const isStaticAsset = url.pathname.includes('/icons/') || url.pathname.includes('/assets/') ||
    url.pathname.endsWith('/manifest.webmanifest') || url.pathname.endsWith('/icon.svg') ||
    url.pathname.endsWith('/apple-touch-icon.png');
  if (isStaticAsset) {
    event.respondWith(caches.match(request).then((cached) => cached || fetch(request).then((response) => {
      if (response.ok && response.type === 'basic') {
        caches.open(SHELL_CACHE).then((cache) => cache.put(request, response.clone())).catch(() => undefined);
      }
      return response;
    })));
  }
});
