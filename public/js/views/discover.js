// Fans: shows near me, and the show page with tickets.
import { html, $, $$, fmt, money, toast, busy, geocode, myLocation, icsFile, mapsLink, esc, modal, spotifyInfo, spotifyPlayer } from '../ui.js';
import { distanceMiles, toMs, MAX_TICKETS_PER_ORDER } from '../logic.js';
import { stubList, followButton, empty, rmpBadge, groupBadges } from './parts.js';
import { orbitMap, wireOrbit } from './orbit.js';
import { parallax } from '../cosmos.js';
import { isRmp } from '../brand.js';

const LOC = 'bl_loc';
const getLoc = ctx => {
  try { const l = JSON.parse(localStorage.getItem(LOC)); if (l?.lat != null) return l; } catch {}
  if (ctx.profile?.lat != null) return { lat: ctx.profile.lat, lng: ctx.profile.lng, city: ctx.profile.city || 'your area', radius: 25 };
  if (ctx.api.demo) return { lat: 41.8781, lng: -87.6298, city: 'Chicago', radius: 25 };
  return null;
};
const setLoc = l => localStorage.setItem(LOC, JSON.stringify(l));

// The soonest upcoming RMP show (tagged with the RMP group, or by an RMP roster name).
export function nextRmpShow(shows) {
  const now = Date.now() - 3 * 3600e3;
  return shows.filter(s => s.status !== 'cancelled' && toMs(s.startsAt) > now && ((s.groups || []).includes('rmp') || isRmp(s.artistName)))
    .sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt))[0] || null;
}
function countdown(t) {
  const days = Math.round((new Date(toMs(t)).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5);
  return days <= 0 ? 'Tonight' : days === 1 ? 'Tomorrow' : days < 7 ? `This ${fmt.day(t)}` : `In ${days} days`;
}
function rmpBanner(shows) {
  const s = nextRmpShow(shows);
  if (!s) return '';
  const left = s.capacity ? Math.max(0, s.capacity - (s.sold || 0)) : null;
  return html`<a class="rmpban" href="#/show/${s.id}" aria-label="Next RMP show: ${s.title}, ${fmt.date(s.startsAt)}. Get tickets">
    <span class="rb-art ${s.photoURL ? 'has-img' : ''}">${s.photoURL ? html`<img src="${s.photoURL}" alt="" loading="eager" decoding="async">`
      : html`<span class="rb-date"><span>${fmt.mon(s.startsAt)}</span><b>${fmt.dnum(s.startsAt)}</b><span>${fmt.day(s.startsAt)}</span></span>`}</span>
    <span class="rb-body">
      <span class="rb-kick"><img src="images/rmp-logo.jpg" alt="" width="22" height="22">Next RMP show<span class="rb-when">${countdown(s.startsAt)}</span></span>
      <span class="rb-title">${s.title}</span>
      <span class="rb-meta">${s.artistName}, ${fmt.date(s.startsAt)} at ${fmt.time(s.startsAt)}</span>
      <span class="rb-meta">${s.venue}${s.city ? `, ${s.city}` : ''}</span>
      <span class="rb-cta"><span class="btn">${left === 0 ? 'See the show' : s.price ? `Get tickets, ${money(s.price)}` : 'Get free tickets'}</span>${left != null && left > 0 && left <= 25 ? html`<span class="rb-left">Only ${left} left</span>` : ''}</span>
    </span>
  </a>`;
}

export async function home(ctx, params) {
  const [shows, follows] = await Promise.all([ctx.api.listUpcomingShows(), ctx.api.myFollows()]);
  if (ctx.stale()) return;
  const followed = new Set(follows.map(f => f.artistId));
  const genres = [...new Set(shows.map(s => s.genre).filter(Boolean))].sort();
  let savedView = 'list'; try { savedView = localStorage.getItem('bl_view') || 'list'; } catch {}
  const st = { when: params.when || 'all', genre: params.genre || '', following: params.following === '1', view: params.view || savedView };
  let loc = getLoc(ctx);

  ctx.main.innerHTML = String(html`<section class="page">
    <header class="hero" data-parallax>
      <div class="scene" aria-hidden="true">
        <span class="nebula" data-depth="8"></span>
        <span class="planet" data-depth="26"><span class="planet-ring"></span></span>
        <span class="moon" data-depth="40"></span>
        <span class="sun" data-depth="12"></span>
        <span class="floor"></span>
      </div>
      <h1 class="poster">Shows near <button class="city" id="cityBtn" aria-label="Change location">${loc?.city || 'you'}</button></h1>
      <p class="hero-sub" id="heroSub"></p>
      <form class="locbar" id="locForm" ${loc ? 'hidden' : ''}>
        <input name="q" placeholder="City or neighborhood" aria-label="City or neighborhood" value="${loc?.city && loc.city !== 'Your location' ? loc.city : ''}">
        <button class="btn">Search here</button>
        <button class="btn ghost" type="button" id="geo">Use my location</button>
      </form>
    </header>
    ${rmpBanner(shows)}
    <div class="filters" role="group" aria-label="Filter shows">
      <div class="seg" role="radiogroup" aria-label="When">
        ${[['all', 'Any date'], ['week', 'Next 7 days'], ['weekend', 'This weekend']].map(([k, l]) => html`<button role="radio" aria-checked="${st.when === k}" data-when="${k}">${l}</button>`)}
      </div>
      <select id="radius" aria-label="Distance" ${loc ? '' : 'disabled'}>
        ${[10, 25, 50, 100, 0].map(r => html`<option value="${r}" ${(loc?.radius ?? 25) === r ? 'selected' : ''}>${r ? `Within ${r} mi` : 'Any distance'}</option>`)}
      </select>
      <select id="genre" aria-label="Genre"><option value="">All genres</option>${genres.map(g => html`<option ${g === st.genre ? 'selected' : ''}>${g}</option>`)}</select>
      ${ctx.user ? html`<label class="check"><input type="checkbox" id="fol" ${st.following ? 'checked' : ''}> Only artists I follow</label>` : ''}
      <div class="seg viewseg" role="radiogroup" aria-label="View">
        ${[['list', 'List'], ['orbit', 'Orbit map']].map(([k, l]) => html`<button role="radio" aria-checked="${st.view === k}" data-view="${k}">${l}</button>`)}
      </div>
    </div>
    <div id="list"></div>
  </section>`);

  const draw = () => {
    const now = Date.now(), d = new Date();
    const toFri = d.getDay() === 6 ? -1 : d.getDay() === 0 ? -2 : 5 - d.getDay();
    const sat = new Date(d); sat.setDate(d.getDate() + toFri); sat.setHours(17, 0, 0, 0); // weekend starts Friday 5pm
    const sun = new Date(sat); sun.setDate(sat.getDate() + 2); sun.setHours(23, 59, 0, 0);
    const radius = loc ? Number(loc.radius ?? 25) : 0;
    const list = shows.filter(s => {
      const t = toMs(s.startsAt);
      if (st.when === 'week' && t > now + 7 * 86400e3) return false;
      if (st.when === 'weekend' && (t < Math.min(sat, now) || t > sun)) return false;
      if (st.genre && s.genre !== st.genre) return false;
      if (st.following && !followed.has(s.artistId)) return false;
      if (loc && radius) { const m = distanceMiles(loc, s); if (m == null || m > radius) return false; }
      return true;
    });
    const sub = $('#heroSub');
    sub.textContent = list.length
      ? `${list.length} upcoming show${list.length === 1 ? '' : 's'}${loc && radius ? ` within ${radius} miles` : ''}${st.when === 'week' ? ' in the next 7 days' : st.when === 'weekend' ? ' this weekend' : ''}.`
      : '';
    if (st.view === 'orbit' && list.length) {
      if (!loc) {
        $('#list').innerHTML = String(empty('The orbit map needs a starting point. Search a city or use your location above.', html`<button class="btn" id="needLoc">Set location</button>`));
        $('#needLoc').onclick = () => { $('#locForm').hidden = false; $('#locForm input').focus(); };
        return;
      }
      const o = orbitMap(list, loc, { radius, followed });
      $('#list').innerHTML = String(o.html);
      wireOrbit($('#list'), o.placed);
      return;
    }
    $('#list').innerHTML = list.length
      ? String(stubList(list, { dist: s => loc ? distanceMiles(loc, s) : null, mine: s => s.artistId === ctx.user?.uid }))
      : String(empty(st.following ? 'None of the artists you follow have shows that match. Try a wider distance or any date.' : 'No shows match. Try a wider distance or a different date.',
        html`<button class="btn ghost" id="widen">Show everything</button>`));
    $('#widen')?.addEventListener('click', () => { st.when = 'all'; st.genre = ''; st.following = false; if (loc) { loc.radius = 0; setLoc(loc); } home(ctx, {}); });
  };

  const useLoc = l => { loc = { ...l, radius: loc?.radius ?? 25 }; setLoc(loc); $('#cityBtn').textContent = loc.city; $('#locForm').hidden = true; $('#radius').disabled = false; draw(); };
  $('#cityBtn').onclick = () => { $('#locForm').hidden = !$('#locForm').hidden; if (!$('#locForm').hidden) $('#locForm input').focus(); };
  $('#locForm').onsubmit = e => {
    e.preventDefault();
    busy(e.submitter || $('#locForm .btn'), async () => {
      const g = await geocode(e.target.q.value);
      if (!g) throw new Error('Couldn’t find that place. Try a city name.');
      useLoc(g);
      if (ctx.user) ctx.api.saveUser({ city: g.city, lat: g.lat, lng: g.lng }).catch(() => {});
    });
  };
  $('#geo').onclick = e => busy(e.currentTarget, async () => useLoc(await myLocation()));
  $$('[data-when]').forEach(b => b.onclick = () => { st.when = b.dataset.when; $$('[data-when]').forEach(x => x.setAttribute('aria-checked', String(x === b))); draw(); });
  $('#radius').onchange = e => { loc.radius = Number(e.target.value); setLoc(loc); draw(); };
  $('#genre').onchange = e => { st.genre = e.target.value; draw(); };
  $('#fol')?.addEventListener('change', e => { st.following = e.target.checked; draw(); });
  $$('[data-view]').forEach(b => b.onclick = () => {
    st.view = b.dataset.view;
    try { localStorage.setItem('bl_view', st.view); } catch {}
    $$('[data-view]').forEach(x => x.setAttribute('aria-checked', String(x === b)));
    draw();
  });
  parallax($('.hero'));
  draw();
}

export async function show(ctx, params, id) {
  const s = await ctx.api.getShow(id);
  if (!s) throw new Error('This show doesn’t exist anymore.');
  const [artist, more, mine] = await Promise.all([ctx.api.getArtist(s.artistId), ctx.api.showsByArtist(s.artistId), ctx.api.myTickets()]);
  if (ctx.stale()) return;
  ctx.api.recordView(id);
  const left = s.capacity ? Math.max(0, s.capacity - (s.sold || 0)) : null;
  const past = toMs(s.startsAt) < Date.now() - 3 * 3600e3;
  const myT = mine.filter(t => t.showId === id && t.status !== 'refunded');
  const own = ctx.user?.uid === s.artistId, canPics = own || ctx.isAdmin;
  const canBuy = !past && s.status !== 'cancelled' && left !== 0;
  const maxQty = Math.min(MAX_TICKETS_PER_ORDER, left ?? MAX_TICKETS_PER_ORDER);
  const others = more.filter(x => x.id !== id && toMs(x.startsAt) > Date.now()).slice(0, 4);
  const loc = getLoc(ctx), dist = distanceMiles(loc, s);

  ctx.main.innerHTML = String(html`<article class="page showpage">
    <div class="bigstub"><span class="sheen" aria-hidden="true"></span>
      <div class="tear big" aria-hidden="true"><span class="tday">${fmt.day(s.startsAt)}</span><span class="tnum">${fmt.dnum(s.startsAt)}</span><span class="tmon">${fmt.mon(s.startsAt)}</span></div>
      <div class="bigbody">
        <a class="sartist" href="#/artist/${s.artistId}">${s.artistName}</a>${rmpBadge(s.artistName)}${groupBadges(s.groups, ctx, s.artistName)}
        <h1 class="poster tight">${s.title}</h1>
        ${s.status === 'cancelled' ? html`<p class="alert">This show was cancelled. Anyone with a paid ticket was refunded.</p>` : ''}
        <dl class="facts">
          <div><dt>When</dt><dd>${fmt.long(s.startsAt)}, ${fmt.time(s.startsAt)}</dd></div>
          <div><dt>Where</dt><dd><a href="${mapsLink(s)}" target="_blank" rel="noopener">${s.venue}</a>${s.address ? html`<br><span class="muted">${s.address}</span>` : ''}${dist != null ? html`<br><span class="muted">${fmt.miles(dist)} from ${loc.city}</span>` : ''}</dd></div>
          <div><dt>Tickets</dt><dd>${s.price ? money(s.price) + ' each' : 'Free with RSVP'}${left != null ? html`<br><span class="muted">${left ? `${left} of ${s.capacity} left` : 'Sold out'}</span>` : ''}</dd></div>
        </dl>
      </div>
    </div>
    <div class="cols">
      <div>
        ${s.photoURL ? html`<button class="showflyer" id="flyerBtn" aria-label="View the flyer full size"><img src="${s.photoURL}" alt="Flyer for ${s.title}" loading="lazy"></button>` : ''}
        ${s.desc ? html`<p class="prose">${s.desc}</p>` : ''}
        <section class="gallery" id="gallery" aria-label="Pictures from this event"></section>
        <div class="row">
          <button class="btn ghost" id="ics">Add to calendar</button>
          <span id="follow"></span>
          ${canPics ? html`<button class="btn" id="picsBtn">Add pictures</button>` : ''}
          ${own ? html`<a class="btn ghost" href="#/dash?tab=guests&show=${id}">Guest list</a><a class="btn ghost" href="#/dash?tab=shows&edit=${id}">Edit show</a><a class="btn ghost" href="#/dash?tab=checkin&show=${id}">Check people in</a>` : ''}
        </div>
        ${(() => { const sp = spotifyInfo(artist?.spotify); return sp ? html`<h2 class="h2">Hear ${s.artistName} before the show</h2>${spotifyPlayer(sp, `${s.artistName} on Spotify`) || html`<a class="btn ghost" href="${sp.url}" target="_blank" rel="noopener">Listen on Spotify</a>`}` : ''; })()}
        ${others.length ? html`<h2 class="h2">More from ${s.artistName}</h2><ul class="plain">${others.map(o => html`<li><a href="#/show/${o.id}">${fmt.date(o.startsAt)}: ${o.title}</a> <span class="muted">at ${o.venue}</span></li>`)}</ul>` : ''}
      </div>
      <aside class="buybox" aria-label="Tickets">
        ${myT.length ? html`<p class="have">You have ${myT.length} ticket${myT.length > 1 ? 's' : ''}. <a href="#/me?tab=tickets">See ${myT.length > 1 ? 'them' : 'it'}</a></p>` : ''}
        ${canBuy ? html`<form id="buy">
            <label class="field"><span class="lbl">How many</span>
              <select name="qty">${Array.from({ length: maxQty }, (_, i) => html`<option>${i + 1}</option>`)}</select></label>
            <p class="total" id="total">${s.price ? money(s.price) : 'Free'}</p>
            <button class="btn wide">${s.price ? 'Buy tickets' : 'Get free tickets'}</button>
            ${s.price ? html`<p class="hint">You’ll pay on Stripe’s secure checkout page.</p>` : ''}
          </form>`
        : html`<p class="muted">${past ? 'This show already happened.' : s.status === 'cancelled' ? 'Tickets aren’t available.' : 'Sold out.'}</p>`}
      </aside>
    </div>
  </article>`);

  $('#ics').onclick = () => icsFile(s);
  gallery(ctx, s, canPics).then(() => {
    if (params.pics) $('#gallery')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  $('#picsBtn')?.addEventListener('click', () => { const i = $('#addPics'); if (i) i.click(); else $('#gallery')?.scrollIntoView({ behavior: 'smooth' }); });
  $('#flyerBtn')?.addEventListener('click', () => modal(html`<img class="flyerbig" src="${s.photoURL}" alt="Flyer for ${s.title}"><div class="row end"><button class="btn ghost" data-close>Close</button></div>`, { wide: true }));
  if (artist) followButton(ctx, artist, $('#follow'));
  const form = $('#buy');
  if (form) {
    form.qty.onchange = () => { $('#total').textContent = s.price ? money(s.price * form.qty.value) : 'Free'; };
    form.onsubmit = e => {
      e.preventDefault();
      if (!ctx.requireUser()) return;
      busy(e.submitter, async () => {
        const r = await ctx.api.checkout({ kind: 'ticket', showId: id, qty: Number(form.qty.value) });
        if (r.free) { toast(`You’re on the list. ${r.codes.length} ticket${r.codes.length > 1 ? 's' : ''} saved to My stuff.`, 'good'); ctx.go('#/me?tab=tickets'); }
        else location.href = r.url;
      });
    };
  }
}

// ---------- event pictures ----------
const MAX_PHOTOS = 30;
async function photoDataUrl(file) {
  const { shrinkImage } = await import('../ui.js');
  for (const max of [1400, 1100, 860, 680]) {
    const blob = await shrinkImage(file, max, 0.8);
    const url = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(new Error('Couldn’t read that picture.')); r.readAsDataURL(blob); });
    if (url.length <= 340000) return url;
  }
  throw new Error(`${file.name} is too detailed to store. Try a smaller picture.`);
}

async function gallery(ctx, show, own) {
  const box = $('#gallery');
  if (!box) return;
  let photos = [];
  try { photos = await ctx.api.listShowPhotos(show.id); } catch { photos = []; }
  if (ctx.stale()) return;
  const paint = () => {
    if (!photos.length && !own) { box.innerHTML = ''; return; }
    box.innerHTML = String(html`<div class="gal-head"><h2 class="h2">Pictures</h2>
        ${own ? html`<label class="btn ghost sm" ${photos.length >= MAX_PHOTOS ? 'hidden' : ''}>Add pictures<input type="file" accept="image/*" multiple hidden id="addPics"></label>` : ''}</div>
      ${photos.length ? html`<ul class="gal">${photos.map((p, i) => html`<li><button class="gal-thumb" data-i="${i}" aria-label="Open picture ${i + 1} of ${photos.length}"><img src="${p.photo}" alt="${p.caption || `Picture ${i + 1} from ${show.title}`}" loading="lazy" decoding="async"></button>
          ${own ? html`<button class="gal-del" data-del="${p.id}" aria-label="Delete picture ${i + 1}">Delete</button>` : ''}</li>`)}</ul>`
        : html`<p class="muted">Add flyers, behind-the-scenes shots or pictures from the night. Fans see them here.</p>`}`);
    $$('.gal-thumb', box).forEach(b => b.onclick = () => viewer(+b.dataset.i));
    $$('.gal-del', box).forEach(b => b.onclick = () => busy(b, async () => {
      await ctx.api.deleteShowPhoto(b.dataset.del);
      photos = photos.filter(p => p.id !== b.dataset.del); paint(); toast('Picture deleted.');
    }));
    const input = $('#addPics', box);
    if (input) input.onchange = async () => {
      const files = [...input.files].filter(f => f.type.startsWith('image/')).slice(0, MAX_PHOTOS - photos.length);
      if (!files.length) return;
      const label = input.closest('label'); label.classList.add('wait');
      let added = 0;
      for (const f of files) {
        try {
          const url = await photoDataUrl(f);
          const id = await ctx.api.addShowPhoto(show.id, url);
          photos.push({ id, photo: url, caption: '' }); added++;
        } catch (e) { toast(e.message, 'bad'); }
      }
      label.classList.remove('wait');
      paint();
      if (added) toast(`${added} picture${added > 1 ? 's' : ''} added.`, 'good');
    };
  };
  const viewer = start => {
    let i = start;
    const d = modal(html`<figure class="lightbox"><img id="lbImg" alt=""><figcaption id="lbCap"></figcaption>
      <div class="row end"><button class="btn ghost sm" id="lbPrev">Previous</button><button class="btn ghost sm" id="lbNext">Next</button><button class="btn sm" data-close>Close</button></div></figure>`, { wide: true });
    const show1 = () => {
      const p = photos[i];
      $('#lbImg', d).src = p.photo; $('#lbImg', d).alt = p.caption || `Picture ${i + 1} from ${show.title}`;
      $('#lbCap', d).textContent = `${i + 1} of ${photos.length}${p.caption ? ': ' + p.caption : ''}`;
    };
    const step = n => { i = (i + n + photos.length) % photos.length; show1(); };
    $('#lbPrev', d).onclick = () => step(-1); $('#lbNext', d).onclick = () => step(1);
    d.addEventListener('keydown', e => { if (e.key === 'ArrowLeft') step(-1); if (e.key === 'ArrowRight') step(1); });
    show1();
  };
  paint();
}
