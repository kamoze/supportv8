// SupportV8 offline support.
//
// Pages and data always come from the network when it is reachable, so a new
// release is seen on the next load. The cache is only a fallback for when the
// network is down. Build files under /_next/static/ carry a content hash in
// their name and never change, so those alone are served cache first.
const CACHE_NAME = 'supportv8-pwa-v2';
const STATIC_ASSETS = [
  '/',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/family-theme.js'
];
const OFFLINE_PAGE = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Offline</title><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="background:#090E15;color:#EAF1F8;font-family:system-ui,sans-serif;padding:2rem;text-align:center;"><h1>Offline</h1><p style="color:#8E9AA8;">Network unavailable. Please reconnect.</p></body></html>';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then(async (keys) => {
      const stale = keys.filter((key) => key !== CACHE_NAME);
      await Promise.all(stale.map((key) => caches.delete(key)));
      await self.clients.claim();
      // An earlier version served saved pages before the network. Tabs it was
      // controlling still show that saved copy, so load them again once.
      if (stale.length > 0) {
        const windows = await self.clients.matchAll({ type: 'window' });
        await Promise.all(windows.map((client) => client.navigate(client.url).catch(() => undefined)));
      }
    })
  );
});

function isImmutableBuildFile(url) {
  return url.pathname.startsWith('/_next/static/');
}

function store(request, response) {
  if (response && response.status === 200 && response.type === 'basic') {
    const clone = response.clone();
    caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => undefined);
  }
  return response;
}

function unavailable(request) {
  if (request.mode === 'navigate') {
    return new Response(OFFLINE_PAGE, {
      status: 503,
      statusText: 'Service Unavailable',
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }
  return new Response('Network unavailable', {
    status: 503,
    statusText: 'Service Unavailable',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

async function networkFirst(request) {
  try {
    return store(request, await fetch(request));
  } catch {
    const cached = await caches.match(request);
    if (cached) return cached;
    if (request.mode === 'navigate') {
      const rootCached = await caches.match('/');
      if (rootCached) return rootCached;
    }
    return unavailable(request);
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  try {
    return store(request, await fetch(request));
  } catch {
    return unavailable(request);
  }
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Dynamic API and chat streaming requests always bypass the worker.
  if (url.pathname.startsWith('/api/') || event.request.method !== 'GET') {
    return;
  }
  // Other origins (fonts, icon styles) are left to the browser.
  if (url.origin !== self.location.origin) {
    return;
  }

  event.respondWith(isImmutableBuildFile(url) ? cacheFirst(event.request) : networkFirst(event.request));
});
