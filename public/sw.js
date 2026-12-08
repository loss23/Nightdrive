// Nightdrive service worker: makes the site an installable app that opens instantly and works offline.
// - Pages: network first, so updates show right away; the saved copy is used when offline.
// - Scripts, styles, icons and fonts: their URLs change with their contents (stamp.sh), so a saved copy
//   is always right; served from the cache, fetched once.
// - Never touches the payment server, Firebase's data, Stripe, Meta or any other site's data: those always
//   go to the network.
// VERSION is rewritten by stamp.sh whenever the site changes; old caches are cleared on update.
const VERSION = 'f17cc27364';
const CACHE = `nightdrive-${VERSION}`;
const SHELL = ['./', './index.html', './manifest.webmanifest', './icons/nightdrive.svg', './icons/app.svg', './icons/app-192.png', './icons/app-512.png', './icons/favicon-32.png', './images/rmp-logo.jpg'];
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];
// Firebase's sign-in and database code (versioned URLs), so the app can open offline
const isFirebaseSdk = url => url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/');

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('nightdrive-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const same = url.origin === self.location.origin;
  const font = FONT_HOSTS.includes(url.hostname) || isFirebaseSdk(url);
  if (!same && !font) return; // APIs, Firebase, Stripe, Meta, images on other sites: straight to the network
  if (same && url.pathname.includes('/api/')) return;

  // the page itself: network first, saved copy when offline
  if (req.mode === 'navigate') {
    // shared links (/show/<id> …) are the same app with that page's preview tags: only the plain page is kept
    const plain = new URL('./', self.registration.scope).pathname, isPlain = url.pathname === plain || url.pathname === plain + 'index.html';
    e.respondWith(fetch(req).then(res => {
      if (isPlain && res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put('./index.html', copy)).catch(() => {}); }
      return res;
    }).catch(() => caches.match('./index.html').then(r => r || caches.match('./'))));
    return;
  }

  // everything else on this site, and Google Fonts: cache first, saved as it's used
  e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
    if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {}); }
    return res;
  })));
});

// Push notifications from the payment server (reminders, messages from artists, waitlist spots, giveaway wins).
self.addEventListener('push', e => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch { m = { body: e.data?.text() || '' }; }
  e.waitUntil(self.registration.showNotification(m.title || 'Nightdrive', {
    body: m.body || '', icon: './icons/app-192.png', badge: './icons/favicon-32.png',
    tag: m.tag || undefined, data: { url: m.url || './' },
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || './', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const open = list.find(c => c.url.startsWith(self.registration.scope));
    if (open) { open.navigate?.(url).catch(() => {}); return open.focus(); }
    return self.clients.openWindow(url);
  }));
});
