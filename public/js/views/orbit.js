// Orbit map: shows around you as planets, by direction and distance. North is up.
import { html, fmt, money, $, $$ } from '../ui.js';
import { distanceMiles, toMs } from '../logic.js';

const C = 300, INNER = 34, OUTER = 270;
// square-root scale so a cluster of nearby shows doesn't pile up at the center
const radiusFor = (d, max) => INNER + Math.sqrt(Math.min(1, d / max)) * (OUTER - INNER);
const niceMax = d => [2, 5, 10, 25, 50, 100, 250, 500, 1000, 2500].find(n => n >= d) || Math.ceil(d / 1000) * 1000;

function bearing(a, b) {
  const dx = (b.lng - a.lng) * Math.cos(a.lat * Math.PI / 180), dy = b.lat - a.lat;
  return Math.atan2(dx, dy);
}

export function orbitMap(shows, loc, { radius = 0, followed = new Set() } = {}) {
  const now = Date.now();
  const placed = [], unplaced = [];
  for (const s of shows) {
    const d = distanceMiles(loc, s);
    if (d == null) unplaced.push(s); else placed.push({ s, d, a: bearing(loc, s) });
  }
  const max = radius || niceMax(Math.max(1, ...placed.map(p => p.d)));
  // spread shows at the same venue around the spot
  const seen = new Map();
  for (const p of placed) {
    const key = `${p.s.lat?.toFixed(3)},${p.s.lng?.toFixed(3)}`;
    const n = seen.get(key) || 0; seen.set(key, n + 1);
    p.a += n * 0.22; p.r = radiusFor(p.d, max) + n * 4;
    p.x = C + p.r * Math.sin(p.a); p.y = C - p.r * Math.cos(p.a);
    const days = (toMs(p.s.startsAt) - now) / 86400e3;
    p.when = days < 2 ? 'soon' : days < 7 ? 'week' : 'later';
    p.size = p.when === 'soon' ? 9 : p.when === 'week' ? 7.5 : 6;
  }
  const rings = [0.25, 0.5, 0.75, 1].map(k => ({ r: radiusFor(max * k, max), label: fmt.miles(max * k) }));
  const sold = s => s.capacity && (s.sold || 0) >= s.capacity;

  const markup = html`<div class="orbit" data-orbit>
    <svg viewBox="0 0 600 600" role="group" aria-label="Map of shows around ${loc.city || 'you'}, north at the top">
      <defs>
        <radialGradient id="o-core-soon"><stop offset="0" stop-color="#fff"/><stop offset=".45" stop-color="#FF2FD0"/><stop offset="1" stop-color="#7a0f6a"/></radialGradient>
        <radialGradient id="o-core-week"><stop offset="0" stop-color="#fff"/><stop offset=".45" stop-color="#FF8A3D"/><stop offset="1" stop-color="#7a3410"/></radialGradient>
        <radialGradient id="o-core-later"><stop offset="0" stop-color="#fff"/><stop offset=".45" stop-color="#2DE2FF"/><stop offset="1" stop-color="#0d4a66"/></radialGradient>
        <linearGradient id="o-sweep" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#2DE2FF" stop-opacity="0"/><stop offset="1" stop-color="#2DE2FF" stop-opacity=".28"/></linearGradient>
      </defs>
      ${rings.map(g => html`<circle class="ring" cx="${C}" cy="${C}" r="${g.r.toFixed(1)}"/><text class="ringlabel" x="${C + 6}" y="${(C - g.r + 14).toFixed(1)}">${g.label}</text>`)}
      <line class="axis" x1="${C}" y1="${C - OUTER - 6}" x2="${C}" y2="${C + OUTER + 6}"/><line class="axis" x1="${C - OUTER - 6}" y1="${C}" x2="${C + OUTER + 6}" y2="${C}"/>
      ${[['N', C, 18], ['S', C, 592], ['E', 590, C + 5], ['W', 10, C + 5]].map(([t, x, y]) => html`<text class="compass" x="${x}" y="${y}">${t}</text>`)}
      <g class="sweep"><path d="M${C} ${C} L${C + OUTER} ${C} A${OUTER} ${OUTER} 0 0 0 ${(C + OUTER * Math.cos(-0.5)).toFixed(1)} ${(C + OUTER * Math.sin(-0.5)).toFixed(1)} Z" fill="url(#o-sweep)"/></g>
      <g class="you"><circle class="you-pulse" cx="${C}" cy="${C}" r="10"/><circle class="you-dot" cx="${C}" cy="${C}" r="5"/><text class="you-label" x="${C}" y="${C + 24}">You</text></g>
      ${placed.map((p, i) => html`<a class="orb ${p.when} ${sold(p.s) ? 'sold' : ''}" href="#/show/${p.s.id}" data-i="${i}"
          aria-label="${p.s.artistName}: ${p.s.title}, ${fmt.date(p.s.startsAt)}, ${fmt.miles(p.d)} away">
          <circle class="halo" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${(p.size * 2.4).toFixed(1)}"/>
          <circle class="core" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${p.size}" fill="url(#o-core-${p.when})"/>
          ${followed.has(p.s.artistId) ? html`<ellipse class="saturn" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" rx="${(p.size * 2).toFixed(1)}" ry="${(p.size * 0.7).toFixed(1)}" transform="rotate(-18 ${p.x.toFixed(1)} ${p.y.toFixed(1)})"/>` : ''}
        </a>`)}
    </svg>
    <div class="orbit-tip" role="status" hidden></div>
    <ul class="legend">
      <li><span class="key soon"></span>Next 2 days</li><li><span class="key week"></span>This week</li><li><span class="key later"></span>Later</li>
      <li><span class="key followed"></span>Artist you follow</li>
    </ul>
    ${unplaced.length ? html`<p class="hint">${unplaced.length} show${unplaced.length > 1 ? 's' : ''} without an address on the map ${unplaced.length > 1 ? 'are' : 'is'} in the list view.</p>` : ''}
    ${!placed.length ? html`<p class="orbit-empty">No shows in range. Widen the distance or pick another date.</p>` : ''}
  </div>`;
  return { html: markup, placed };
}

export function wireOrbit(root, placed) {
  const box = $('[data-orbit]', root);
  if (!box) return;
  const tip = $('.orbit-tip', box);
  const show = el => {
    const p = placed[+el.dataset.i], s = p?.s;
    if (!s) return;
    tip.innerHTML = String(html`<b>${s.title}</b><span>${s.artistName}</span><span>${fmt.date(s.startsAt)}, ${fmt.time(s.startsAt)}</span><span>${s.venue}, ${fmt.miles(p.d)}</span><span class="price">${s.price ? money(s.price) : 'Free'}</span>`);
    const br = box.getBoundingClientRect(), r = el.getBoundingClientRect();
    tip.hidden = false;
    const x = r.left + r.width / 2 - br.left, y = r.top - br.top;
    tip.style.left = Math.min(br.width - tip.offsetWidth - 8, Math.max(8, x - tip.offsetWidth / 2)) + 'px';
    tip.style.top = Math.max(8, y - tip.offsetHeight - 10) + 'px';
  };
  const hide = () => { tip.hidden = true; };
  $$('.orb', box).forEach(el => {
    el.addEventListener('pointerenter', () => show(el));
    el.addEventListener('focus', () => show(el));
    el.addEventListener('pointerleave', hide);
    el.addEventListener('blur', hide);
  });
}
