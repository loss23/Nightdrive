// One search box for everything: shows, artists and DJs, venues, genres, cities, groups and studios.
// Everything it searches is already public, so it all happens in the browser, as you type.
import { html, $, $$, fmt, money, avatar, loader } from '../ui.js';
import { toMs, priceRange, placeSlug, venueKey } from '../logic.js';
import { kindLabel, profileHref } from './parts.js';

const RECENT = 'nd_search_recent';
const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9+]+/g, ' ').trim();
const recent = () => { try { return JSON.parse(localStorage.getItem(RECENT) || '[]'); } catch { return []; } };
const remember = q => { q = q.trim(); if (q.length < 2) return; try { localStorage.setItem(RECENT, JSON.stringify([q, ...recent().filter(x => x.toLowerCase() !== q.toLowerCase())].slice(0, 6))); } catch {} };

// one edit away (a typo), for longer words only
function near(a, b) {
  if (Math.abs(a.length - b.length) > 1 || a.length < 5) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}
// how well an item matches: every query word must be found in its name or its other words
function score(item, words) {
  let total = 0;
  for (const w of words) {
    let best = 0;
    for (const n of item.nameWords) { if (n === w) best = Math.max(best, 10); else if (n.startsWith(w)) best = Math.max(best, 7); else if (n.includes(w) && w.length > 2) best = Math.max(best, 3); else if (near(n.slice(0, w.length + 1), w) || near(n, w)) best = Math.max(best, 5); }
    if (!best) for (const n of item.words) { if (n === w || n.startsWith(w)) best = Math.max(best, 4); else if (n.includes(w) && w.length > 2) best = Math.max(best, 2); else if (near(n, w)) best = Math.max(best, 1); }
    if (!best) return 0;
    total += best;
  }
  if (item.nameNorm.startsWith(words.join(' '))) total += 8;
  return total + (item.boost || 0);
}

let cache = null;
async function buildIndex(ctx) {
  if (cache && Date.now() - cache.at < 120e3) return cache.items;
  const [shows, artists, venues, groups, studios] = await Promise.all([
    ctx.api.listUpcomingShows().catch(() => []), ctx.api.listArtists().catch(() => []), ctx.api.listVenues().catch(() => []),
    ctx.api.listGroups().catch(() => []), ctx.api.listStudios().catch(() => []),
  ]);
  const items = [], add = (type, o) => { const nameNorm = norm(o.name); items.push({ type, ...o, nameNorm, nameWords: nameNorm.split(' ').filter(Boolean), words: norm(o.extra).split(' ').filter(Boolean) }); };
  const now = Date.now();
  for (const s of shows) {
    const soon = Math.max(0, 4 - (toMs(s.startsAt) - now) / (7 * 86400e3));
    const [lo, hi] = priceRange(s);
    add('show', { id: s.id, name: s.title, href: `#/show/${s.id}`, extra: [s.artistName, s.hostName, s.venue, s.city, s.genre, ...(s.otherArtists || [])].join(' '), boost: soon,
      sub: `${fmt.date(s.startsAt)}, ${fmt.time(s.startsAt)} at ${s.venue}`, side: hi === 0 ? 'Free' : lo === hi ? money(lo) : `From ${money(lo)}`, when: toMs(s.startsAt), genre: s.genre });
  }
  for (const a of artists) {
    if (a.kind === 'media') continue;
    const next = shows.find(s => s.artistId === a.id);
    add('artist', { id: a.id, name: a.name, href: profileHref(a), extra: [a.genre, a.city, kindLabel(a), a.kind === 'dj' || a.dj ? 'dj' : '', a.kind === 'organizer' ? 'promoter events host coordinator' : ''].join(' '),
      sub: [kindLabel(a) || 'Artist', a.genre, a.city].filter(Boolean).join(', '), side: next ? `Next: ${fmt.date(next.startsAt)}` : '', photo: a.photoURL, boost: next ? 1 : 0, genre: a.genre });
  }
  const seen = new Set();
  for (const v of venues) {
    seen.add(v.id);
    const n = shows.filter(s => venueKey(s.venue, s.city) === v.id).length;
    add('venue', { id: v.id, name: v.name, href: `#/venue/${v.id}`, extra: [v.city, v.address].join(' '), sub: [v.address || v.city, n ? `${n} upcoming show${n === 1 ? '' : 's'}` : ''].filter(Boolean).join(', '), boost: n ? 1 : 0 });
  }
  // venues that only appear on shows (no page yet): point at their next show
  for (const s of shows) {
    const k = venueKey(s.venue, s.city);
    if (!s.venue || seen.has(k)) continue;
    seen.add(k);
    const n = shows.filter(x => venueKey(x.venue, x.city) === k).length;
    add('venue', { id: k, name: s.venue, href: `#/show/${s.id}`, extra: [s.city, s.address].join(' '), sub: [s.address || s.city, `${n} upcoming show${n === 1 ? '' : 's'}`].join(', ') });
  }
  const genres = new Map();
  for (const x of [...shows, ...artists]) if (x.genre) { const k = norm(x.genre); const g = genres.get(k) || { name: x.genre, shows: 0, artists: 0 }; if (x.startsAt) g.shows++; else g.artists++; genres.set(k, g); }
  for (const g of genres.values()) add('genre', { id: g.name, name: g.name, href: `#/?genre=${encodeURIComponent(g.name)}`, extra: '', sub: [g.shows ? `${g.shows} show${g.shows === 1 ? '' : 's'}` : '', g.artists ? `${g.artists} artist${g.artists === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ') });
  const cities = new Map();
  for (const x of [...shows, ...venues]) if (x.city) { const k = placeSlug(x.city); const c = cities.get(k) || { name: x.city, n: 0 }; if (x.startsAt) c.n++; cities.set(k, c); }
  for (const [k, c] of cities) add('city', { id: k, name: c.name, href: `#/city/${k}`, extra: '', sub: c.n ? `${c.n} upcoming show${c.n === 1 ? '' : 's'}` : 'City' });
  for (const g of groups) add('group', { id: g.id, name: g.name, href: `#/group/${g.id}`, extra: [g.city, g.about].join(' ').slice(0, 300), sub: g.city || 'Group', photo: g.photoURL });
  for (const s of studios) add('studio', { id: s.id, name: s.name, href: `#/studio/${s.id}`, extra: [s.city, s.address, 'recording studio rehearsal'].join(' '), sub: [s.city, 'Studio'].filter(Boolean).join(', '), photo: s.photoURL });
  cache = { at: Date.now(), items };
  return items;
}

const GROUPS = [['show', 'Shows'], ['artist', 'Artists and DJs'], ['venue', 'Venues'], ['genre', 'Genres'], ['city', 'Cities'], ['group', 'Groups'], ['studio', 'Studios']];
const ICON = { show: '🎟', artist: '♪', venue: '⌂', genre: '#', city: '◎', group: '✦', studio: '◉' };

export async function page(ctx, params) {
  let q = params.q || '';
  ctx.main.innerHTML = String(html`<section class="page searchpage">
    <form class="searchbar" id="sf" role="search"><label class="sr" for="sq">Search Nightdrive</label>
      <span class="sicon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg></span>
      <input id="sq" type="search" enterkeyhint="search" autocomplete="off" spellcheck="false" placeholder="Shows, artists, venues, genres" value="${q}">
      <button type="button" class="sclear" id="sclear" aria-label="Clear" ${q ? '' : 'hidden'}>×</button></form>
    <div id="sres" aria-live="polite"></div></section>`);
  $('#sres').innerHTML = loader('Getting everything ready');
  const items = await buildIndex(ctx);
  if (ctx.stale()) return;
  const input = $('#sq'), box = $('#sres');
  const genresTop = items.filter(i => i.type === 'genre').sort((a, b) => parseInt(b.sub) - parseInt(a.sub)).slice(0, 8);
  let top = null;
  const row = i => html`<li><a class="sitem" href="${i.href}" data-q="1">
    ${i.photo ? html`<img class="sav" src="${i.photo}" alt="" loading="lazy">` : i.type === 'artist' ? avatar(i.name, '', 'sm') : html`<span class="sglyph t-${i.type}" aria-hidden="true">${ICON[i.type]}</span>`}
    <span class="stext"><b>${i.name}</b><span class="small muted">${i.sub}</span></span>${i.side ? html`<span class="sside">${i.side}</span>` : ''}</a></li>`;
  const paint = () => {
    const words = norm(q).split(' ').filter(Boolean);
    $('#sclear').hidden = !q;
    if (!words.length) {
      top = null;
      const r = recent();
      box.innerHTML = String(html`${r.length ? html`<section class="sgroup"><div class="row between"><h2 class="lbl">Recent searches</h2><button class="linkish small" id="srclear">Clear</button></div>
          <div class="schips">${r.map(x => html`<button type="button" class="schip" data-try="${x}">${x}</button>`)}</div></section>` : ''}
        ${genresTop.length ? html`<section class="sgroup"><h2 class="lbl">Browse by genre</h2><div class="schips">${genresTop.map(g => html`<a class="schip" href="${g.href}">${g.name}</a>`)}</div></section>` : ''}
        <section class="sgroup"><h2 class="lbl">Try</h2><div class="schips">${['tonight', 'free', 'open mic', 'DJ', 'hip-hop'].map(x => html`<button type="button" class="schip" data-try="${x}">${x}</button>`)}</div></section>`);
      wire(); return;
    }
    // a few words mean something special
    const wantFree = words.includes('free'), wantTonight = words.includes('tonight') || words.includes('today');
    const plain = words.filter(w => !['free', 'tonight', 'today'].includes(w));
    const end = new Date(); if (end.getHours() >= 4) end.setDate(end.getDate() + 1); end.setHours(4, 0, 0, 0);
    let hits = items.map(i => {
      let s = plain.length ? score(i, plain) : (i.type === 'show' ? 1 : 0);
      if (s && i.type === 'show') { if (wantFree && i.side !== 'Free') s = 0; if (wantTonight && !(i.when < end.getTime())) s = 0; }
      else if ((wantFree || wantTonight) && i.type !== 'show' && !plain.length) s = 0;
      return { i, s };
    }).filter(x => x.s > 0).sort((a, b) => b.s - a.s || (a.i.when || 0) - (b.i.when || 0));
    const by = Object.fromEntries(GROUPS.map(([k]) => [k, hits.filter(h => h.i.type === k).map(h => h.i)]));
    top = hits[0]?.i || null;
    const order = [...GROUPS].sort((a, b) => (hits.findIndex(h => h.i.type === a[0]) + 1 || 999) - (hits.findIndex(h => h.i.type === b[0]) + 1 || 999));
    box.innerHTML = String(hits.length ? html`<p class="small muted scount">${hits.length} result${hits.length === 1 ? '' : 's'}</p>${order.filter(([k]) => by[k].length).map(([k, label]) => html`<section class="sgroup">
        <h2 class="lbl">${label} <span class="muted">${by[k].length}</span></h2>
        <ul class="plain slist" data-group="${k}">${by[k].slice(0, k === 'show' ? 8 : 5).map(row)}</ul>
        ${by[k].length > (k === 'show' ? 8 : 5) ? html`<button class="linkish small smore" data-more="${k}">Show all ${by[k].length}</button>` : ''}</section>`)}`
      : html`<div class="sempty"><p class="lede">Nothing matches “${q}”.</p><p class="muted">Try an artist’s name, a venue, a city or a genre like hip-hop or house.</p><a class="btn ghost" href="#/out">See what’s on tonight</a></div>`);
    $$('[data-more]', box).forEach(b => b.onclick = () => { const k = b.dataset.more; b.previousElementSibling.innerHTML = String(html`${by[k].map(row)}`); b.remove(); wire(); });
    wire();
  };
  const wire = () => {
    $$('[data-try]', box).forEach(b => b.onclick = () => { q = b.dataset.try; input.value = q; sync(); paint(); input.focus(); });
    $('#srclear', box)?.addEventListener('click', () => { localStorage.removeItem(RECENT); paint(); });
    $$('[data-q]', box).forEach(a => a.addEventListener('click', () => remember(q)));
  };
  const sync = () => history.replaceState(history.state, '', `#/search${q ? `?q=${encodeURIComponent(q)}` : ''}`);
  let t = 0;
  input.addEventListener('input', () => { q = input.value; clearTimeout(t); t = setTimeout(() => { sync(); paint(); }, 90); });
  $('#sclear').onclick = () => { q = ''; input.value = ''; sync(); paint(); input.focus(); };
  $('#sf').onsubmit = e => { e.preventDefault(); input.blur(); if (top) { remember(q); ctx.go(top.href); } };
  paint();
  input.focus({ preventScroll: true });
  if (q) input.setSelectionRange(q.length, q.length);
}
