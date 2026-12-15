// NEXORA service worker. The build (vite.config.ts) puts the version and the file list in place of the
// two markers below. It caches only the application itself. Player data in IndexedDB and localStorage and
// the market cache are never touched here; ESI and image requests go straight to the network.
const VERSION = '__NEXORA_VERSION__';
const FILES = __NEXORA_FILES__;
const PREFIX = 'nexora-app-';
const CACHE = PREFIX + VERSION;
const scope = new URL(self.registration.scope);
const INDEX = new URL('./', scope).href;

self.addEventListener('install', (event) => {
  // Everything or nothing: a half-filled cache would break the offline start.
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(new URL(f, scope).href, { cache: 'reload' })))));
  // No skipWaiting here: the page asks for it after the player agrees, see the message handler.
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
  if (event.data?.type === 'VERSION') event.source?.postMessage({ type: 'VERSION', version: VERSION });
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  if (req.mode === 'navigate') {
    // The page itself: the cached copy of this version, so that page and files always match.
    // A newer page arrives with the next version of this worker.
    event.respondWith(caches.match(INDEX, { cacheName: CACHE, ignoreVary: true }).then((hit) => hit ?? fetch(req)));
    return;
  }
  // Vary is ignored: the cache holds only this version's own files, and a server's "Vary: Origin" would
  // otherwise miss every module the page imports later.
  event.respondWith(caches.match(req, { cacheName: CACHE, ignoreSearch: true, ignoreVary: true }).then((hit) => hit ?? fetch(req)));
});
