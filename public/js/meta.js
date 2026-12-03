// Meta Pixel (browser side). Works with the Conversions API in the Worker: both send the same event IDs,
// so Meta counts each checkout and sale once. Does nothing until metaPixelId is set in firebase-config.js.
import * as cfg from '../firebase-config.js';

const PIXEL = String(cfg.metaPixelId || '').trim();
export const on = /^\d{6,20}$/.test(PIXEL);

if (on) {
  /* Meta's standard loader */
  !function (f, b, e, v, n, t, s) {
    if (f.fbq) return; n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); };
    if (!f._fbq) f._fbq = n; n.push = n; n.loaded = !0; n.version = '2.0'; n.queue = [];
    t = b.createElement(e); t.async = !0; t.src = v; s = b.getElementsByTagName(e)[0]; s.parentNode.insertBefore(t, s);
  }(window, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js');
  window.fbq('init', PIXEL);
}

const fbq = (...a) => { if (on) try { window.fbq(...a); } catch { /* an ad blocker shouldn't break the page */ } };
const rid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
const cookie = n => (document.cookie.match(new RegExp('(?:^|; )' + n + '=([^;]*)')) || [])[1] || '';
const dollars = cents => Math.round(cents || 0) / 100;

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

export function pageView() { fbq('track', 'PageView'); }
export function viewContent({ id, name, value = 0, type = 'product' }) {
  fbq('track', 'ViewContent', { content_ids: [String(id)], content_name: name, content_type: type, value: dollars(value), currency: 'USD' });
}
export function addToCart({ id, name, value = 0 }) {
  fbq('track', 'AddToCart', { content_ids: [String(id)], content_name: name, content_type: 'product', value: dollars(value), currency: 'USD' });
}

// wraps the api so every checkout and sign-up reports itself, wherever the button is
export function instrument(api) {
  if (!on) return api;
  const checkout = api.checkout, signUp = api.signUpEmail;
  api.checkout = async data => {
    const eventId = `ic_${rid()}`;
    const r = await checkout({ ...data, meta: { eventId, fbp: decodeURIComponent(cookie('_fbp')), fbc: fbc(), url: location.href.slice(0, 300) } });
    if (r?.url && r.value) {
      fbq('track', 'InitiateCheckout', { value: dollars(r.value), currency: 'USD', content_ids: (r.contentIds || []).map(String), num_items: r.numItems, content_type: data.kind === 'booking' ? 'service' : 'product' }, { eventID: eventId });
      // remembered for the thank-you page, which fires the matching Purchase
      try { sessionStorage.setItem('nd_meta_buy', JSON.stringify({ kind: data.kind, value: r.value, ids: r.contentIds || [], n: r.numItems })); } catch { /* ignore */ }
    }
    return r;
  };
  if (signUp) api.signUpEmail = async (...a) => { const r = await signUp(...a); fbq('track', 'CompleteRegistration'); return r; };
  return api;
}

// thank-you page: one Purchase per Stripe session, same event ID the Worker sends from the webhook
export function purchase(sid) {
  if (!on || !sid || sid.includes('{')) return;
  const key = `nd_meta_p_${sid}`;
  try { if (localStorage.getItem(key)) return; localStorage.setItem(key, '1'); } catch { /* ignore */ }
  let b = {};
  try { b = JSON.parse(sessionStorage.getItem('nd_meta_buy')) || {}; sessionStorage.removeItem('nd_meta_buy'); } catch { /* ignore */ }
  fbq('track', 'Purchase', { value: dollars(b.value), currency: 'USD', content_ids: (b.ids || []).map(String), num_items: b.n, content_type: b.kind === 'booking' ? 'service' : 'product' }, { eventID: `purchase_${sid}` });
}
