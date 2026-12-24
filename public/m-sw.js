// Compose mobile service worker — minimal app-shell.
// Pages come from the computer and fall back to the last saved one when it cannot be reached.
// Cache-first for static assets (their names change with their content), network only for /api/*.
// The name changed with this rule, so a phone drops the pages an older Compose saved for good.
const CACHE = 'compose-mobile-pages-fresh';
const SHELL = ['/m', '/manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

function freshPage(req, url) {
  return fetch(req).then((res) => {
    if (res && res.status === 200 && res.type === 'basic' && (url.pathname === '/m' || url.pathname.startsWith('/m/'))) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put('/m', copy)).catch(() => {});
    }
    return res;
  }).catch(() => caches.match('/m').then((saved) => saved || Response.error()));
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws/')) {
    e.respondWith(fetch(req).catch(() => new Response('', { status: 503 })));
    return;
  }

  if (req.mode === 'navigate') {
    e.respondWith(freshPage(req, url));
    return;
  }

  e.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => caches.match('/m'));
    })
  );
});
