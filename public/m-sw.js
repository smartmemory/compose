// Compose mobile service worker — minimal app-shell.
// Pages come from the computer and fall back to the last saved one when it cannot be reached.
// Cache-first for /assets/* (their names change with their content), network only for /api/*.
// Icons and the manifest keep their name, so they come from the computer like the pages.
// The name changed with this rule, so a phone drops the pages an older Compose saved for good.
const CACHE = 'compose-mobile-pages-fresh';
const SAVED_PAGES = 'compose-mobile-v1';
const SHELL = ['/m', '/manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then(async (keys) => {
      await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
      // Compose up to 0.7.3 answered with the page it had saved, so a window opened after the update shows the old page,
      // or nothing when its scripts are gone. Load it again, once. Not awaited: the new page waits for this step to end.
      if (!keys.includes(SAVED_PAGES)) return;
      for (const win of await self.clients.matchAll({ type: 'window' })) win.navigate(win.url.split('#')[0]).catch(() => {}); // with a # it would only jump, not load
    })
  );
});

function keep(req, res) {
  if (res && res.status === 200 && res.type === 'basic') {
    const copy = res.clone();
    caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
  }
  return res;
}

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
    // The mark tells the page that nothing answered, as opposed to a server that answered 503.
    e.respondWith(fetch(req).catch(() => new Response('', { status: 503, headers: { 'x-compose-unreached': '1' } })));
    return;
  }

  if (req.mode === 'navigate') {
    e.respondWith(freshPage(req, url));
    return;
  }

  if (!url.pathname.startsWith('/assets/')) {
    e.respondWith(fetch(req).then((res) => keep(req, res)).catch(() => caches.match(req).then((saved) => saved || Response.error())));
    return;
  }

  e.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => keep(req, res));
    })
  );
});
