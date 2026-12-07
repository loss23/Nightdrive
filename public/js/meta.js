// Meta Pixel (browser side). Works with the Conversions API in the Worker: both send the same event IDs,
// so Meta counts each checkout and sale once.
// Two kinds of pixel: Nightdrive's own (metaPixelId in firebase-config.js, on every page) and an event
// coordinator's (added on their event pages, and carried to the thank-you page for the purchase).
// Nothing loads until there is a pixel.
import * as cfg from '../firebase-config.js';

const valid = id => /^\d{6,20}$/.test(String(id || ''));
const SITE = String(cfg.metaPixelId || '').trim();
// Opting out of ad measurement: the browser's Global Privacy Control signal, or the switch in
// My stuff → Account. Then no pixel loads and the server sends Meta nothing about this person.
export const gpc = () => navigator.globalPrivacyControl === true;
export const optedOut = () => { try { return gpc() || localStorage.getItem('nd_ads_off') === '1'; } catch { return gpc(); } };
export function setAdsOff(off) { try { off ? localStorage.setItem('nd_ads_off', '1') : localStorage.removeItem('nd_ads_off'); } catch { /* ignore */ } }
const OUT = optedOut();
export const on = valid(SITE) && !OUT;
const inited = new Set(); // coordinator pixels loaded so far
let active = []; // coordinator pixels for the page being shown
let loaded = false;

function load() {
  if (loaded) return;
  loaded = true;
  /* Meta's standard loader */
  !function (f, b, e, v, n, t, s) {
    if (f.fbq) return; n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); };
    if (!f._fbq) f._fbq = n; n.push = n; n.loaded = !0; n.version = '2.0'; n.queue = [];
    t = b.createElement(e); t.async = !0; t.src = v; s = b.getElementsByTagName(e)[0]; s.parentNode.insertBefore(t, s);
  }(window, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js');
}
if (on) { load(); window.fbq('init', SITE); }

const any = () => on || active.length > 0;
const fbq = (...a) => { try { window.fbq(...a); } catch { /* an ad blocker shouldn't break the page */ } };
// each event goes to Nightdrive's pixel and only the coordinator pixels of the page being shown
const send = (name, params, opts) => { if (on) fbq('trackSingle', SITE, name, params, opts); active.forEach(id => fbq('trackSingle', id, name, params, opts)); };
export function newPage() { active = []; }
const rid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
const cookie = n => (document.cookie.match(new RegExp('(?:^|; )' + n + '=([^;]*)')) || [])[1] || '';
const dollars = cents => Math.round(cents || 0) / 100;

// an event coordinator's own pixel, on their event pages
export function addPixel(id) {
  if (OUT) return;
  id = String(id || '').trim();
  if (!valid(id) || id === SITE || active.includes(id)) return;
  load();
  if (!inited.has(id)) { fbq('init', id); inited.add(id); }
  active.push(id);
  fbq('trackSingle', id, 'PageView');
}

// the ad-click id: Meta puts fbclid on links from ads; keep it as the _fbc cookie if the pixel hasn't yet
function fbc() {
  const have = cookie('_fbc');
  if (have) return decodeURIComponent(have);
  const id = new URLSearchParams(location.search).get('fbclid');
  if (!id) return '';
  const v = `fb.1.${Date.now()}.${id}`;
  try { document.cookie = `_fbc=${v}; path=/; max-age=${90 * 86400}; SameSite=Lax`; } catch { /* ignore */ }
  return v;
}

export function pageView() { if (on) fbq('trackSingle', SITE, 'PageView'); }
export function viewContent({ id, name, value = 0, type = 'product' }) {
  send('ViewContent', { content_ids: [String(id)], content_name: name, content_type: type, value: dollars(value), currency: 'USD' });
}
export function addToCart({ id, name, value = 0 }) {
  send('AddToCart', { content_ids: [String(id)], content_name: name, content_type: 'product', value: dollars(value), currency: 'USD' });
}

// wraps the api so every checkout and sign-up reports itself, wherever the button is
export function instrument(api) {
  const checkout = api.checkout, signUp = api.signUpEmail;
  api.checkout = async data => {
    if (OUT) return checkout({ ...data, meta: { optOut: true } }); // tells the server not to send Meta anything either
    if (!any()) return checkout(data);
    const eventId = `ic_${rid()}`;
    const r = await checkout.call(api, { ...data, meta: { eventId, fbp: decodeURIComponent(cookie('_fbp')), fbc: fbc(), url: location.href.slice(0, 300) } });
    if (r?.url && r.value) {
      send('InitiateCheckout', { value: dollars(r.value), currency: 'USD', content_ids: (r.contentIds || []).map(String), num_items: r.numItems, content_type: data.kind === 'booking' ? 'service' : 'product' }, { eventID: eventId });
      // remembered for the thank-you page, which fires the matching Purchase (to the same pixels)
      try { sessionStorage.setItem('nd_meta_buy', JSON.stringify({ kind: data.kind, value: r.value, ids: r.contentIds || [], n: r.numItems, pixels: [...active] })); } catch { /* ignore */ }
    }
    return r;
  };
  if (signUp) api.signUpEmail = async (...a) => { const r = await signUp.apply(api, a); if (on) fbq('trackSingle', SITE, 'CompleteRegistration'); return r; };
  return api;
}

// thank-you page: one Purchase per Stripe session, same event ID the Worker sends from the webhook
export function purchase(sid) {
  if (!sid || sid.includes('{')) return;
  let b = {};
  try { b = JSON.parse(sessionStorage.getItem('nd_meta_buy')) || {}; } catch { /* ignore */ }
  (b.pixels || []).forEach(addPixel);
  if (!any()) return;
  const key = `nd_meta_p_${sid}`;
  try { if (localStorage.getItem(key)) return; localStorage.setItem(key, '1'); sessionStorage.removeItem('nd_meta_buy'); } catch { /* ignore */ }
  send('Purchase', { value: dollars(b.value), currency: 'USD', content_ids: (b.ids || []).map(String), num_items: b.n, content_type: b.kind === 'booking' ? 'service' : 'product' }, { eventID: `purchase_${sid}` });
}
