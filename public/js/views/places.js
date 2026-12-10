// Venue pages and city pages.
//   #/city/<slug>   upcoming shows, venues and artists in a city
//   #/cities        every city with upcoming shows
//   #/venue/<id>    a venue: details, upcoming shows, recent shows, and "Ask for a date" for artists
//   #/venues/new    add a venue page (anyone signed in; the person who adds it manages it)
import { html, $, $$, fmt, toast, busy, confirmBox, modal, mapsLink, geocode } from '../ui.js';
import { toMs, placeSlug, venueKey } from '../logic.js';
import { stubList, empty, field, photoInput, wirePhotos, agesBadge } from './parts.js';
import { slotCard, applyFlow } from './openers.js';

const cityName = (slug, shows = [], venues = []) => shows.find(s => placeSlug(s.city) === slug)?.city || venues.find(v => v.citySlug === slug)?.city
  || slug.split('-').map(w => w ? w[0].toUpperCase() + w.slice(1) : '').join(' ');
const FAN = [['parking', 'Parking', 'Free lot behind the building; street parking after 6'], ['entrance', 'How to get in', 'Side door on Holmes Ave; line forms on the left'], ['access', 'Accessibility', 'Step-free entrance, accessible restroom, seating on request'], ['bags', 'Bags and what to bring', 'Small bags only, no outside drinks, cards and cash at the bar']];
// the "getting there" box, on a venue page and on each show there
export const gettingThere = (v, { title = 'Getting there', compact = false } = {}) => {
  const have = FAN.filter(([k]) => v[k]);
  if (!have.length) return '';
  return html`<section class="card getthere${compact ? ' compact' : ''}"><h2 class="h2 flush">${title}</h2><dl>
    ${have.map(([k, l]) => html`<div><dt>${l}</dt><dd class="prose">${v[k]}</dd></div>`)}</dl>
    ${v.address ? html`<p class="small"><a href="${mapsLink({ venue: v.name, address: v.address, city: v.city })}" target="_blank" rel="noopener">Directions to ${v.name}</a></p>` : ''}</section>`;
};
const atVenue = (v, s) => s.venueId === v.id || (placeSlug(s.venue) === placeSlug(v.name) && (!v.citySlug || placeSlug(s.city) === v.citySlug));

// #/cities
export async function cities(ctx) {
  const shows = await ctx.api.listUpcomingShows();
  if (ctx.stale()) return;
  const by = {};
  for (const s of shows) { const k = placeSlug(s.city); if (k) (by[k] ||= { name: s.city, n: 0 }).n++; }
  const list = Object.entries(by).sort((a, b) => b[1].n - a[1].n || a[1].name.localeCompare(b[1].name));
  ctx.main.innerHTML = String(html`<section class="page">
    <h1 class="poster tight">Cities</h1>
    <p class="lede">Every city with shows coming up on Nightdrive.</p>
    ${list.length ? html`<ul class="citylist">${list.map(([k, c]) => html`<li><a href="#/city/${k}"><b>${c.name}</b><span class="muted">${c.n} show${c.n === 1 ? '' : 's'}</span></a></li>`)}</ul>`
      : empty('No upcoming shows yet.')}
  </section>`);
}

// #/city/<slug>
export async function city(ctx, params, slug) {
  slug = placeSlug(slug);
  const [shows, venues, artists] = await Promise.all([ctx.api.listUpcomingShows(), ctx.api.venuesInCity(slug).catch(() => []), ctx.api.listArtists().catch(() => [])]);
  if (ctx.stale()) return;
  const here = shows.filter(s => placeSlug(s.city) === slug).sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt));
  const name = cityName(slug, here, venues);
  const local = artists.filter(a => placeSlug(a.city) === slug && a.kind !== 'organizer' && a.kind !== 'media').slice(0, 24);
  const coords = artists.filter(a => placeSlug(a.city) === slug && a.kind === 'organizer').slice(0, 12);
  const weekend = here.filter(s => { const d = new Date(toMs(s.startsAt)).getDay(), t = toMs(s.startsAt); return t - Date.now() < 7 * 86400e3 && [5, 6, 0].includes(d); });
  document.title = `Shows in ${name} | Nightdrive`;
  ctx.main.innerHTML = String(html`<section class="page">
    <p class="small"><a href="#/cities">All cities</a></p>
    <h1 class="poster tight">Shows in ${name}</h1>
    <p class="lede">${here.length ? `${here.length} upcoming show${here.length === 1 ? '' : 's'}${weekend.length ? `, ${weekend.length} this weekend` : ''}.` : `No upcoming shows in ${name} yet.`} Local venues and independent artists, all in one place.</p>
    ${here.length ? html`<div id="cityShows">${stubList(here, { mine: s => s.artistId === ctx.user?.uid })}</div>` : empty('Nothing on the calendar yet. Follow local artists to hear first.', html`<a class="btn ghost" href="#/artists">Find artists</a>`)}
    <h2 class="h2">Venues</h2>
    ${venues.length ? html`<ul class="venuelist">${venues.map(v => html`<li><a class="venuecard" href="#/venue/${v.id}">
      ${v.photoURL ? html`<img src="${v.photoURL}" alt="" loading="lazy">` : html`<span class="vmono">${v.name.slice(0, 1)}</span>`}
      <span><b>${v.name}</b><span class="small muted">${[v.capacity ? `Capacity ${v.capacity}` : '', v.ages].filter(Boolean).join(', ') || v.address || ''}</span>
      <span class="small">${here.filter(s => atVenue(v, s)).length ? `${here.filter(s => atVenue(v, s)).length} upcoming` : ''}${v.bookable ? html` <span class="chip valid">Booking</span>` : ''}</span></span></a></li>`)}</ul>`
      : html`<p class="muted">No venue pages in ${name} yet.</p>`}
    <p class="small">Run a venue in ${name}? <a href="#/venues/new?city=${encodeURIComponent(name)}">Add its page</a> so artists can ask for dates.</p>
    ${local.length ? html`<h2 class="h2">Artists from ${name}</h2><ul class="chipcloud">${local.map(a => html`<li><a class="chip" href="#/artist/${a.id}">${a.name}</a></li>`)}</ul>` : ''}
    ${coords.length ? html`<h2 class="h2">Who puts on shows</h2><ul class="chipcloud">${coords.map(a => html`<li><a class="chip" href="#/coordinator/${a.id}">${a.name}</a></li>`)}</ul>` : ''}
  </section>`);
}

// #/venue/<id>
export async function venue(ctx, params, id) {
  const v = await ctx.api.getVenue(id);
  if (!v) throw new Error('This venue page doesn’t exist.');
  const shows = await ctx.api.listUpcomingShows();
  const own = ctx.user?.uid === v.ownerId;
  const reqs = own ? await ctx.api.venueRequests(id).catch(() => []) : [];
  const sent = ctx.user && !own ? (await ctx.api.myVenueRequests().catch(() => [])).filter(r => r.venueId === id) : [];
  const gigs = (await ctx.api.openSlots().catch(() => [])).filter(s => s.hostKind === 'venue' && s.venueId === id);
  const gigApps = ctx.user && !own ? Object.fromEntries(await Promise.all(gigs.map(async s => [s.id, await ctx.api.myApp(s.id).catch(() => null)]))) : {};
  if (ctx.stale()) return;
  const upcoming = shows.filter(s => atVenue(v, s)).sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt));
  const canAsk = !own && v.bookable && ctx.artist;
  const pending = reqs.filter(r => r.status === 'pending');
  document.title = `${v.name} | Nightdrive`;
  ctx.main.innerHTML = String(html`<section class="page">
    <p class="small">${v.citySlug ? html`<a href="#/city/${v.citySlug}">Shows in ${v.city}</a>` : ''}</p>
    <div class="venuehero">${v.photoURL ? html`<img src="${v.photoURL}" alt="${v.name}">` : ''}
      <div><h1 class="poster tight">${v.name}</h1>
        <p class="muted">${v.address ? html`<a href="${mapsLink({ venue: v.name, address: v.address, city: v.city })}" target="_blank" rel="noopener">${v.address}</a>` : v.city}${agesBadge(v.ages)}</p>
        <div class="row wrap">${canAsk ? html`<button class="btn" id="askDate">Ask for a date</button>` : ''}${own ? html`<a class="btn" href="#/venue-desk?v=${v.id}">Venue desk</a><a class="btn ghost" href="#/venues/new?edit=${v.id}">Edit page</a>` : ''}</div>
        ${v.bookable && !ctx.artist && !own ? html`<p class="small muted">Artists and event coordinators can ask for a date here.</p>` : ''}</div></div>
    ${own && reqs.length ? requestsHtml(reqs) : ''}
    ${gigs.length ? html`<section class="venuegigs"><div class="row between wrap"><h2 class="h2 flush">Gigs open here</h2><a class="small" href="#/openers">All gigs</a></div>
      <ul class="slotlist">${gigs.map(s => slotCard(s, { app: gigApps[s.id], own, canApply: !!ctx.artist && ctx.artist.kind !== 'organizer' }))}</ul></section>` : own ? html`<p class="note">Got a night to fill? <a href="#/venue-desk?v=${v.id}&tab=gigs&new=1">Post a gig</a> and artists and DJs can apply.</p>` : ''}
    ${sent.length ? html`<p class="note">You asked for ${sent.map(r => fmt.date(r.date)).join(', ')}. ${sent.some(r => r.status === 'accepted') ? 'They said yes to at least one, check your notifications.' : 'They’ll get back to you.'}</p>` : ''}
    <div class="venuegrid">
      <div>
        ${v.about ? html`<p class="prose">${v.about}</p>` : ''}
        ${gettingThere(v)}
        <h2 class="h2">Upcoming shows</h2>
        ${upcoming.length ? stubList(upcoming, { mine: s => s.artistId === ctx.user?.uid }) : html`<p class="muted">Nothing on the calendar here yet.</p>`}
      </div>
      <aside class="card venuefacts"><dl>
        ${v.capacity ? html`<div><dt>Capacity</dt><dd>${v.capacity}</dd></div>` : ''}
        ${v.ages ? html`<div><dt>Ages</dt><dd>${v.ages === 'all' ? 'All ages' : v.ages}</dd></div>` : ''}
        ${v.backline ? html`<div><dt>Backline and sound</dt><dd class="prose">${v.backline}</dd></div>` : ''}
        ${v.rules ? html`<div><dt>House rules</dt><dd class="prose">${v.rules}</dd></div>` : ''}
        ${v.contact ? html`<div><dt>Booking contact</dt><dd>${v.contact}</dd></div>` : ''}
      </dl></aside>
    </div>
  </section>`);
  $('#askDate')?.addEventListener('click', () => askFlow(ctx, v));
  wireRequests(ctx, ctx.main, reqs, () => ctx.go(`#/venue/${v.id}?r=${Date.now()}`));
  $$('[data-apply]').forEach(b => b.onclick = () => applyFlow(ctx, gigs.find(s => s.id === b.dataset.apply), gigApps[b.dataset.apply], `#/venue/${v.id}`));
}

// Date requests from artists and coordinators (venue page and venue desk)
export const requestsHtml = (reqs, { title = true } = {}) => {
  const pending = reqs.filter(r => r.status === 'pending');
  return html`<section class="card" id="reqs">${title ? html`<h2 class="h2 flush">Date requests${pending.length ? ` (${pending.length} new)` : ''}</h2>` : ''}
    <ul class="plain reqlist">${reqs.map(r => html`<li><div class="row between wrap"><span><b>${fmt.date(r.date)}</b>: <a href="#/${r.fromKind === 'organizer' ? 'coordinator' : 'artist'}/${r.fromUid}">${r.fromName}</a>
      <a class="small" href="#/epk/${r.fromUid}">Press kit</a></span>
      ${r.status === 'pending' ? html`<span class="row"><button class="btn sm" data-yes="${r.id}">Interested</button><button class="btn ghost sm" data-no="${r.id}">Can’t do it</button></span>` : html`<span class="chip ${r.status === 'accepted' ? 'valid' : ''}">${r.status === 'accepted' ? 'You said yes' : 'Declined'}</span>`}</div>
      ${r.note ? html`<p class="small prose">${r.note}</p>` : ''}</li>`)}</ul></section>`;
};
export function wireRequests(ctx, root, reqs, reload) {
  $$('[data-yes],[data-no]', root).forEach(b => b.onclick = () => {
    const yes = !!b.dataset.yes, r = reqs.find(x => x.id === (b.dataset.yes || b.dataset.no));
    const d = modal(html`<form class="form" id="ansF"><h2 class="h2 flush">${yes ? 'Tell them you’re interested' : 'Turn down this date'}</h2>
      <p class="muted">${r.fromName}, ${fmt.date(r.date)}. They get a notification.</p>
      ${field('Message (optional)', html`<textarea name="reply" rows="3" maxlength="400" placeholder="${yes ? 'Email us at … to lock it in.' : 'We’re booked that night. Try the 14th?'}"></textarea>`)}
      <div class="row end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn">${yes ? 'Send' : 'Decline'}</button></div></form>`);
    $('#ansF', d).onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => { await ctx.api.answerVenueRequest(r.id, yes, e.target.reply.value.trim()); d.close(); toast('Sent.', 'good'); reload(); }); };
  });
}

function askFlow(ctx, v) {
  const d = modal(html`<form class="form" id="askF"><h2 class="h2 flush">Ask ${v.name} for a date</h2>
    <p class="muted">They see your profile and press kit, and get a notification.</p>
    ${field('Date', html`<input name="date" type="date" required min="${new Date(Date.now() + 86400e3).toISOString().slice(0, 10)}">`)}
    ${field('About the show', html`<textarea name="note" rows="4" maxlength="600" placeholder="Who’s on the bill, how many people you usually draw, what you need from the room."></textarea>`)}
    <div class="row end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn">Send request</button></div></form>`);
  $('#askF', d).onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    const [y, m, day] = e.target.date.value.split('-').map(Number);
    await ctx.api.requestVenueDate(v.id, new Date(y, m - 1, day, 20).getTime(), e.target.note.value.trim());
    d.close(); toast(`Sent. ${v.name} gets a notification.`, 'good'); ctx.go(`#/venue/${v.id}?r=${Date.now()}`);
  }); };
}

// #/venues/new (and ?edit=<id>)
export async function form(ctx, params) {
  if (!ctx.requireUser()) return;
  const v = params.edit ? await ctx.api.getVenue(params.edit) : null;
  if (v && v.ownerId !== ctx.user.uid) throw new Error('Only the person who manages this venue page can edit it.');
  if (ctx.stale()) return;
  const x = v || { city: params.city || '', bookable: true };
  ctx.main.innerHTML = String(html`<section class="page narrow">
    <h1 class="poster tight">${v ? 'Edit venue page' : params.first ? 'Your venue' : 'Add a venue'}</h1>
    <p class="lede">${v ? '' : 'A page for your room: details artists need, your upcoming shows, gigs artists can apply for, and a way for artists and coordinators to ask for dates.'}</p>
    <form class="form card" id="vF">
      ${field('Venue name', html`<input name="name" required maxlength="80" value="${x.name || ''}" ${v ? 'readonly' : ''}>`, v ? 'To change the name, ask us through Contact.' : '')}
      <div class="grid2">${field('City', html`<input name="city" required maxlength="60" value="${x.city || ''}" ${v ? 'readonly' : ''}>`)}${field('Street address', html`<input name="address" maxlength="160" value="${x.address || ''}">`)}</div>
      ${photoInput('photoURL', x.photoURL)}
      <div class="grid2">${field('Capacity', html`<input name="capacity" type="number" min="0" max="100000" value="${x.capacity || ''}">`)}
        ${field('Ages', html`<select name="ages">${[['', 'Varies'], ['all', 'All ages'], ['18+', '18+'], ['21+', '21+']].map(([k, l]) => html`<option value="${k}" ${x.ages === k ? 'selected' : ''}>${l}</option>`)}</select>`)}</div>
      ${field('About', html`<textarea name="about" rows="4" maxlength="1500">${x.about || ''}</textarea>`)}
      ${field('Backline and sound', html`<textarea name="backline" rows="3" maxlength="600" placeholder="PA, mics, drum kit, DJ booth, stage size">${x.backline || ''}</textarea>`)}
      ${field('House rules', html`<textarea name="rules" rows="2" maxlength="600" placeholder="Load-in, curfew, guest list, merch split">${x.rules || ''}</textarea>`)}
      <fieldset class="checks"><legend class="lbl">For people coming to shows</legend>
        <p class="hint">Shown on this page and on every show here.</p>
        ${FAN.map(([k, l, ph]) => field(l, html`<textarea name="${k}" rows="2" maxlength="400" placeholder="${ph}">${x[k] || ''}</textarea>`))}</fieldset>
      ${field('Booking contact', html`<input name="contact" maxlength="120" value="${x.contact || ''}" placeholder="booking@yourvenue.com or @yourvenue">`, 'Shown on the page.')}
      <label class="check"><input type="checkbox" name="bookable" ${x.bookable !== false ? 'checked' : ''}> Let artists and event coordinators ask for dates</label>
      <p class="hint">Add a page only for a venue you run or book for. Pages can be removed if they’re not.</p>
      <div class="row end">${v ? html`<button type="button" class="btn ghost" id="vDel">Delete page</button>` : ''}<a class="btn ghost" href="${v ? `#/venue/${v.id}` : '#/'}">Cancel</a><button class="btn">${v ? 'Save' : 'Add venue'}</button></div>
    </form></section>`);
  wirePhotos(ctx.main, ctx);
  $('#vF').onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    const f = Object.fromEntries(new FormData(e.target));
    const id = v ? v.id : venueKey(f.name, f.city);
    if (!id) throw new Error('Add a name and a city.');
    if (!v && await ctx.api.getVenue(id).catch(() => null)) throw new Error(`${f.name.trim()} in ${f.city.trim()} already has a page. If it’s yours, contact us to take it over.`);
    let geo = v && v.address === f.address.trim() && v.lat != null ? { lat: v.lat, lng: v.lng } : null;
    if (!geo) { const g = await geocode([f.address, f.city].filter(Boolean).join(', ')).catch(() => null) || await geocode(f.city).catch(() => null); if (g) geo = { lat: g.lat, lng: g.lng }; }
    await ctx.api.saveVenue({ id, isNew: !v, name: f.name.trim(), city: f.city.trim(), citySlug: placeSlug(f.city), address: f.address.trim(), photoURL: f.photoURL || '',
      capacity: parseInt(f.capacity) || 0, ages: f.ages, about: f.about.trim(), backline: f.backline.trim(), rules: f.rules.trim(), contact: f.contact.trim(), ...Object.fromEntries(FAN.map(([k]) => [k, f[k].trim()])), bookable: !!f.bookable, ...(geo || {}) });
    if (!v) await ctx.refresh();
    toast(v ? 'Saved.' : 'Your venue page is up. Post your first gig from your venue desk.', 'good'); ctx.go(v ? `#/venue/${id}` : `#/venue-desk?v=${id}`);
  }); };
  $('#vDel')?.addEventListener('click', async e => { if (!await confirmBox(`Delete the page for ${v.name}? Date requests go with it.`, 'Delete', true)) return; busy(e.target, async () => { await ctx.api.deleteVenue(v.id); ctx.go(`#/city/${v.citySlug}`); }); });
}

// show page: link the venue name to its page, if it has one
export async function linkVenue(ctx, el, s, box) {
  if (!el) return;
  const id = s.venueId || venueKey(s.venue, s.city), v = id && await ctx.api.getVenue(id).catch(() => null);
  if (v && el.isConnected) { el.href = `#/venue/${v.id}`; el.hidden = false; }
  if (v && box?.isConnected) box.innerHTML = String(gettingThere(v, { compact: true }));
}
