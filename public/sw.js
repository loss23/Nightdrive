// Nightdrive service worker: makes the site an installable app that opens instantly and works offline.
// - Pages: network first, so updates show right away; the saved copy is used when offline.
// - Scripts, styles, icons and fonts: their URLs change with their contents (stamp.sh), so a saved copy
//   is always right; served from the cache, fetched once.
// - Never touches the payment server, Firebase's data, Stripe, Meta or any other site's data: those always
//   go to the network.
// VERSION is rewritten by stamp.sh whenever the site changes; old caches are cleared on update.
const VERSION = '00f0192d99';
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
    e.respondWith(fetch(req).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put('./index.html', copy)).catch(() => {});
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
