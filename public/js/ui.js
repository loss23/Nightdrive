// Small UI helpers shared by every view.
import { toMs, money } from './logic.js';
import { locale } from './i18n.js';
export { money };

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ESC[c]);
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = s => new Raw(String(s ?? ''));
// links and pictures that came from other people: only web links (and, for pictures, image data) get through,
// so a stored "javascript:" link can't run anything when someone clicks it
export const webUrl = u => (/^https?:\/\/[^\s"'<>]+$/i.test(String(u || '').trim()) ? String(u).trim() : '');
export const imgUrl = u => (/^data:image\/(png|jpe?g|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(String(u || '')) || webUrl(u) ? String(u) : '');
const part = v => v == null || v === false ? '' : v instanceof Raw ? v.s : Array.isArray(v) ? v.map(part).join('') : esc(v);
// html`...` escapes every interpolated value unless it is itself html`` / raw()
export const html = (strings, ...vals) => new Raw(strings.reduce((a, s, i) => a + s + (i < vals.length ? part(vals[i]) : ''), ''));

// The loading screen: a sun sinking on a neon road while the night gets ready. It waits a beat before
// showing, so quick pages never flash it.
export const LOAD_LINES = ['Tuning in', 'Warming up the amps', 'Checking the guest list', 'Finding the venue'];
export const loader = (msg = '') => `<div class="ndload" role="status"><div class="ndl-scene" aria-hidden="true"><span class="ndl-sun"></span><span class="ndl-road"></span></div>
  <p class="ndl-msg" aria-hidden="true">${(msg ? [msg] : LOAD_LINES).map((l, i) => `<span style="--i:${i}">${esc(l)}</span>`).join('')}</p><span class="sr">${esc(msg || 'Loading')}</span></div>`;

export function toast(msg, kind = '') {
  let box = $('#toasts');
  if (!box) { box = document.createElement('div'); box.id = 'toasts'; box.setAttribute('role', 'status'); document.body.append(box); }
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.textContent = msg;
  box.append(t);
  setTimeout(() => t.remove(), 4200);
}

export function modal(content, { wide = false } = {}) {
  const d = document.createElement('dialog');
  d.className = 'modal' + (wide ? ' wide' : '');
  d.innerHTML = String(content);
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
  d.showModal();
  return d;
}

export function confirmBox(message, yes = 'Confirm', danger = false) {
  return new Promise(res => {
    const d = modal(html`<p class="lede">${message}</p><div class="row end"><button class="btn ghost" data-close>Keep it</button><button class="btn ${danger ? 'danger' : ''}" id="yes">${yes}</button></div>`);
    let ok = false;
    $('#yes', d).onclick = () => { ok = true; d.close(); };
    d.addEventListener('close', () => res(ok));
  });
}

const DAY = { weekday: 'short' }, MON = { month: 'short' };
export const fmt = {
  day: t => new Date(toMs(t)).toLocaleDateString(locale(), DAY),
  mon: t => new Date(toMs(t)).toLocaleDateString(locale(), MON),
  dnum: t => new Date(toMs(t)).getDate(),
  date: t => new Date(toMs(t)).toLocaleDateString(locale(), { weekday: 'short', month: 'short', day: 'numeric' }),
  long: t => new Date(toMs(t)).toLocaleDateString(locale(), { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }),
  time: t => new Date(toMs(t)).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' }),
  ymd: d => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; },
  dayOf: ymd => new Date(ymd + 'T12:00:00').toLocaleDateString(locale(), { weekday: 'short', month: 'short', day: 'numeric' }),
  miles: m => m == null ? '' : m < 1 ? 'under a mile' : `${m < 10 ? m.toFixed(1) : Math.round(m)} mi`,
  pct: (a, b) => b ? Math.round(100 * a / b) + '%' : '—',
};

export const dollarsToCents = v => Math.round(parseFloat(String(v).replace(/[^0-9.]/g, '')) * 100) || 0;
export const centsToDollars = c => c ? (c / 100).toFixed(2).replace(/\.00$/, '') : '';

// Address → coordinates using OpenStreetMap's free geocoder.
export async function geocode(q) {
  q = String(q || '').trim();
  if (!q) return null;
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&addressdetails=1&q=${encodeURIComponent(q)}`, { headers: { Accept: 'application/json' } });
    const [hit] = await r.json();
    if (!hit) return null;
    const a = hit.address || {};
    return { lat: +hit.lat, lng: +hit.lon, city: String(a.city || a.town || a.village || a.suburb || a.county || q.split(',').slice(-2)[0] || '').trim().slice(0, 80), label: hit.display_name };
  } catch { return null; }
}

export function myLocation() {
  return new Promise((res, rej) => {
    if (!navigator.geolocation) return rej(new Error('Your browser can’t share location. Type a city instead.'));
    navigator.geolocation.getCurrentPosition(p => res({ lat: p.coords.latitude, lng: p.coords.longitude, city: 'Your location' }),
      () => rej(new Error('Location is blocked. Type a city instead.')), { timeout: 10000, maximumAge: 600000 });
  });
}

// Shrinks a photo before upload so pages stay fast.
export function shrinkImage(file, max = 1200, quality = 0.85) {
  return new Promise((res, rej) => {
    if (!file?.type?.startsWith('image/')) return rej(new Error('Choose an image file.'));
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      c.toBlob(b => b ? res(b) : rej(new Error('Couldn’t read that image.')), 'image/jpeg', quality);
      URL.revokeObjectURL(img.src);
    };
    img.onerror = () => rej(new Error('Couldn’t read that image.'));
    img.src = URL.createObjectURL(file);
  });
}

export const mapsLink = s => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([s.venue, s.address, s.city].filter(Boolean).join(', '))}`;

export function avatar(name, url, cls = '') {
  if (url) return html`<img class="av ${cls}" src="${url}" alt="" loading="lazy">`;
  const ini = String(name || '?').trim().split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
  return html`<span class="av ${cls}" aria-hidden="true">${ini}</span>`;
}

export const busy = async (btn, fn) => {
  const label = btn.innerHTML;
  btn.disabled = true; btn.classList.add('wait');
  try { return await fn(); } catch (e) { toast(e.message || 'Something went wrong.', 'bad'); } finally { btn.disabled = false; btn.classList.remove('wait'); btn.innerHTML = label; }
};

// Spotify: turns a share link into an embeddable player address.
// Artist, album, track, playlist, episode and show links can play on the page; user profiles can only be linked.
export function spotifyInfo(link) {
  const m = String(link || '').trim().match(/^https:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(artist|album|track|playlist|episode|show|user)\/([A-Za-z0-9._-]+)/);
  if (!m) return null;
  const [, type, id] = m;
  return {
    type, id,
    url: `https://open.spotify.com/${type}/${id}`,
    embed: type === 'user' ? null : `https://open.spotify.com/embed/${type}/${id}?utm_source=generator&theme=0`,
    height: type === 'track' || type === 'episode' ? 152 : 352,
  };
}
export const spotifyPlayer = (sp, title) => sp?.embed
  ? html`<iframe class="spotify" title="${title}" src="${sp.embed}" height="${sp.height}" loading="lazy" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"></iframe>`
  : '';

export function timeAgo(t) {
  const ms = Date.now() - toMs(t);
  if (!t || ms < 60e3) return 'just now';
  const m = Math.round(ms / 60e3), h = Math.round(ms / 3600e3), d = Math.round(ms / 86400e3);
  if (m < 60) return `${m} min ago`;
  if (h < 24) return `${h} hr ago`;
  if (d < 30) return `${d} day${d === 1 ? '' : 's'} ago`;
  return fmt.date(t);
}

// City suggestions while typing a location (Open-Meteo's free place search: no key, works from the browser).
// Picking one sets input.picked = { lat, lng, city, label }, so callers can skip a separate lookup.
const cityCache = new Map();
async function searchCities(q, signal) {
  const key = q.toLowerCase();
  if (cityCache.has(key)) return cityCache.get(key);
  const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=en&format=json`, { signal });
  const j = await r.json();
  const out = (j.results || []).filter(x => x.latitude != null).map(x => {
    const region = [x.admin1, x.country_code === 'US' ? '' : x.country].filter(Boolean).join(', ');
    return { lat: x.latitude, lng: x.longitude, city: x.name, label: region ? `${x.name}, ${region}` : x.name, sub: x.country_code === 'US' ? 'United States' : '' };
  });
  cityCache.set(key, out);
  return out;
}
let cityBoxes = 0;
export function cityAutocomplete(input, onPick) {
  if (!input || input.dataset.cityac) return;
  input.dataset.cityac = '1';
  const id = `cityopts${++cityBoxes}`;
  const wrap = document.createElement('div');
  wrap.className = 'cityac';
  input.parentNode.insertBefore(wrap, input);
  wrap.appendChild(input);
  const list = document.createElement('ul');
  list.className = 'cityac-list'; list.id = id; list.setAttribute('role', 'listbox'); list.hidden = true;
  wrap.appendChild(list);
  Object.assign(input, { autocomplete: 'off' });
  input.setAttribute('role', 'combobox'); input.setAttribute('aria-autocomplete', 'list'); input.setAttribute('aria-controls', id); input.setAttribute('aria-expanded', 'false');
  let items = [], active = -1, timer = 0, ctrl = null;
  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); active = -1; };
  const draw = () => {
    if (!items.length) return close();
    list.innerHTML = items.map((c, i) => `<li role="option" id="${id}-${i}" aria-selected="${i === active}" data-i="${i}"><b>${esc(c.city)}</b><span>${esc(c.label.slice(c.city.length).replace(/^, /, ''))}</span></li>`).join('');
    list.hidden = false; input.setAttribute('aria-expanded', 'true');
    if (active >= 0) input.setAttribute('aria-activedescendant', `${id}-${active}`); else input.removeAttribute('aria-activedescendant');
  };
  const pick = i => {
    const c = items[i]; if (!c) return;
    input.value = c.label; input.picked = c; close();
    onPick?.(c);
  };
  input.addEventListener('input', () => {
    input.picked = null;
    clearTimeout(timer); ctrl?.abort();
    const q = input.value.trim();
    if (q.length < 2) { items = []; return close(); }
    timer = setTimeout(async () => {
      ctrl = new AbortController();
      try { items = await searchCities(q.split(',')[0].trim(), ctrl.signal); active = -1; if (input.value.trim() === q) draw(); }
      catch (e) { if (e.name !== 'AbortError') { items = []; close(); } }
    }, 220);
  });
  input.addEventListener('keydown', e => {
    if (list.hidden) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % items.length; draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = (active - 1 + items.length) % items.length; draw(); }
    else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); pick(active); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
  });
  list.addEventListener('pointerdown', e => { const li = e.target.closest('li'); if (li) { e.preventDefault(); pick(+li.dataset.i); } });
  input.addEventListener('blur', () => setTimeout(close, 120));
}
// A picked suggestion if the text still matches it, otherwise a normal lookup.
export async function placeFrom(input) {
  const p = input?.picked;
  if (p && input.value.trim() === p.label) return { lat: p.lat, lng: p.lng, city: p.city, label: p.label };
  return geocode(input?.value);
}
