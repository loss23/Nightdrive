// Themes: a look each person picks for themselves (saved on this device). The page starts in the saved theme
// before anything draws (a small script in index.html); this module switches it and offers the picker.
export const THEMES = [
  { id: 'synthwave', name: 'Synthwave', note: 'Neon sunset over a starfield', swatch: ['#04030a', '#ff8a3d', '#ff4fa3', '#a875ff'] },
  { id: 'dark', name: 'Dark', note: 'Quiet and plain, easy on the eyes', swatch: ['#111317', '#1c1f26', '#e8eaf0', '#8b9cff'] },
  { id: 'light', name: 'Light', note: 'Bright, for daytime', swatch: ['#f7f6f3', '#ffffff', '#1c1826', '#6a3de0'] },
  { id: 'retro', name: 'Retro', note: 'Seventies poster: cream, orange and brown', swatch: ['#f3e6cc', '#e8742a', '#e2a72e', '#3b2416'] },
  { id: 'underground', name: 'Underground', note: 'Hand drawn and grimy, red on black', swatch: ['#0b0707', '#3a1418', '#e9e1d6', '#e0242f'] },
];
const KEY = 'nd_theme';
const FONTS = {
  retro: 'https://fonts.googleapis.com/css2?family=Shrikhand&family=DM+Serif+Display&display=swap',
  underground: 'https://fonts.googleapis.com/css2?family=Rock+Salt&family=Permanent+Marker&family=Patrick+Hand&display=swap',
};
const BAR = { synthwave: '#04030a', dark: '#111317', light: '#f7f6f3', retro: '#f3e6cc', underground: '#0b0707' };

export const currentTheme = () => document.documentElement.dataset.theme || 'synthwave';

function loadFonts(id) {
  const href = FONTS[id];
  if (!href || document.querySelector(`link[data-theme-font="${id}"]`)) return;
  const l = Object.assign(document.createElement('link'), { rel: 'stylesheet', href });
  l.dataset.themeFont = id;
  document.head.append(l);
}
// a grain tile for the underground look, drawn once
function grain() {
  if (document.documentElement.style.getPropertyValue('--noise')) return;
  const c = document.createElement('canvas'); c.width = c.height = 160;
  const x = c.getContext('2d'), img = x.createImageData(160, 160);
  for (let i = 0; i < img.data.length; i += 4) { const v = Math.random(); img.data[i] = 205; img.data[i + 1] = 26; img.data[i + 2] = 26; img.data[i + 3] = v > 0.55 ? (v - 0.55) * 300 : 0; }
  x.putImageData(img, 0, 0);
  document.documentElement.style.setProperty('--noise', `url(${c.toDataURL('image/png')})`);
}

// the wobbly-ink filter used on underground headlines
function rough() {
  if (document.getElementById('nd-rough')) return;
  document.body?.insertAdjacentHTML('beforeend', '<svg aria-hidden="true" width="0" height="0" style="position:absolute"><filter id="nd-rough"><feTurbulence type="fractalNoise" baseFrequency="0.045" numOctaves="2" seed="7"/><feDisplacementMap in="SourceGraphic" scale="4"/></filter></svg>');
}
export function applyTheme(id, save = true) {
  if (!THEMES.some(t => t.id === id)) id = 'synthwave';
  document.documentElement.dataset.theme = id;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', BAR[id]);
  loadFonts(id);
  if (id === 'underground') { grain(); rough(); }
  // each theme has its own version of the Nightdrive mark
  const mark = id === 'synthwave' ? 'icons/nightdrive.svg' : `icons/themes/${id}.svg`;
  const swap = () => document.querySelectorAll('img.nd-mark, .foot-id img').forEach(i => { if (!i.src.endsWith(mark)) i.src = mark; });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', swap, { once: true }); else swap();
  if (save) try { localStorage.setItem(KEY, id); } catch {}
  document.dispatchEvent(new CustomEvent('nd-theme', { detail: id }));
}
// Switching themes on purpose: the new look spreads out in a circle from where you picked it (or fades,
// where the browser can't do that). Nothing moves for people who prefer reduced motion.
export function switchTheme(id, from) {
  if (id === currentTheme()) return;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches, root = document.documentElement;
  if (still) return applyTheme(id);
  const r = from?.getBoundingClientRect?.(), x = r ? r.left + r.width / 2 : innerWidth / 2, y = r ? r.top + r.height / 2 : innerHeight / 2;
  root.style.setProperty('--tx', `${Math.round(x)}px`); root.style.setProperty('--ty', `${Math.round(y)}px`);
  root.style.setProperty('--tr', `${Math.ceil(Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)))}px`);
  if (document.startViewTransition) {
    root.classList.add('theme-vt');
    const vt = document.startViewTransition(() => applyTheme(id));
    vt.finished.finally(() => root.classList.remove('theme-vt'));
    return;
  }
  root.classList.add('theme-fade');
  applyTheme(id);
  setTimeout(() => root.classList.remove('theme-fade'), 520);
}
export function initTheme() {
  let id = 'synthwave';
  try { id = localStorage.getItem(KEY) || id; } catch {}
  applyTheme(id, false);
}

// The picker: one choice per theme with a little preview of its colours.
export function themePicker(name = 'theme') {
  const cur = currentTheme();
  return THEMES.map(t => `<label class="themeopt"><input type="radio" name="${name}" value="${t.id}" ${t.id === cur ? 'checked' : ''}>
    <span class="tswatch" aria-hidden="true">${t.swatch.map(c => `<i style="background:${c}"></i>`).join('')}</span>
    <span class="tname">${t.name}</span><span class="tnote">${t.note}</span></label>`).join('');
}
export function wireThemePicker(root, name = 'theme') {
  root.querySelectorAll(`input[name="${name}"]`).forEach(r => r.addEventListener('change', () => switchTheme(r.value, r.closest('label') || r)));
}
