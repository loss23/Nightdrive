// #/venue-desk: for people who run a venue. Post gigs artists and DJs apply for, answer date requests,
// and keep an eye on what's coming up in the room. Someone can run more than one venue (?v=<id>).
import { html, $, fmt } from '../ui.js';
import { toMs } from '../logic.js';
import { empty, stubList } from './parts.js';
import { deskTab } from './openers.js';
import { requestsHtml, wireRequests } from './places.js';

const TABS = [['overview', 'Overview'], ['gigs', 'Gigs'], ['requests', 'Date requests']];

export async function page(ctx, params) {
  if (!ctx.requireUser()) return;
  const venues = ctx.venues || [];
  if (!venues.length) {
    ctx.main.innerHTML = String(html`<section class="page narrow"><h1 class="poster tight">Venue desk</h1>
      <p class="lede">Run a bar, club, gallery, coffee shop or any room with live music? Add your venue to post gigs for artists and DJs, take date requests and list your shows.</p>
      <a class="btn" href="#/venues/new?first=1">Add your venue</a></section>`);
    return;
  }
  const v = venues.find(x => x.id === params.v) || venues[0];
  const tab = TABS.some(([k]) => k === params.tab) ? params.tab : 'overview';
  const base = `#/venue-desk?v=${v.id}`;
  const [reqs, shows, slots] = await Promise.all([ctx.api.venueRequests(v.id).catch(() => []), ctx.api.listUpcomingShows().catch(() => []), ctx.api.mySlots().catch(() => [])]);
  if (ctx.stale()) return;
  const pending = reqs.filter(r => r.status === 'pending');
  const gigs = slots.filter(s => s.hostKind === 'venue' && s.venueId === v.id && s.startsAt > Date.now() - 86400e3);
  const openGigs = gigs.filter(s => s.status === 'open'), apps = openGigs.reduce((n, s) => n + (s.apps || 0), 0);
  const here = shows.filter(s => s.status !== 'cancelled' && (s.venueId === v.id || (String(s.venue || '').trim().toLowerCase() === v.name.trim().toLowerCase() && String(s.city || '').trim().toLowerCase() === String(v.city || '').trim().toLowerCase())))
    .sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt));
  let body = '', wire = () => {};
  if (tab === 'gigs') {
    const t = await deskTab(ctx, params, { venue: v, base: `${base}&tab=gigs` });
    if (ctx.stale()) return;
    body = t.html; wire = t.wire;
  } else if (tab === 'requests') {
    body = reqs.length ? requestsHtml(reqs, { title: false })
      : empty(v.bookable ? 'No date requests yet. Artists and event coordinators can ask for a date from your venue page.' : 'Date requests are turned off for this venue.', html`<a class="btn ghost" href="#/venues/new?edit=${v.id}">${v.bookable ? 'Edit your page' : 'Turn them on'}</a>`);
    wire = root => wireRequests(ctx, root, reqs, () => ctx.go(`${base}&tab=requests&r=${Date.now()}`));
  } else {
    body = html`<div class="vdstats">
        <a class="vdstat" href="${base}&tab=gigs"><b>${openGigs.length}</b><span>open gig${openGigs.length === 1 ? '' : 's'}</span></a>
        <a class="vdstat" href="${base}&tab=gigs"><b>${apps}</b><span>application${apps === 1 ? '' : 's'}</span></a>
        <a class="vdstat ${pending.length ? 'hot' : ''}" href="${base}&tab=requests"><b>${pending.length}</b><span>new date request${pending.length === 1 ? '' : 's'}</span></a>
        <a class="vdstat" href="#/venue/${v.id}"><b>${here.length}</b><span>upcoming show${here.length === 1 ? '' : 's'}</span></a></div>
      <div class="row wrap vdacts"><a class="btn" href="${base}&tab=gigs&new=1">Post a gig</a><a class="btn ghost" href="#/venue/${v.id}">See your page</a><a class="btn ghost" href="#/venues/new?edit=${v.id}">Edit page</a></div>
      ${openGigs.length ? html`<h2 class="h2">Open gigs</h2><ul class="plain vdgigs">${openGigs.map(s => html`<li><a href="${base}&tab=gigs&slot=${s.id}"><b>${s.title}</b><span class="small muted">${fmt.date(s.startsAt)}, ${fmt.time(s.startsAt)}</span></a><span class="chip ${s.apps ? 'valid' : ''}">${s.apps || 0} applied</span></li>`)}</ul>` : ''}
      <h2 class="h2">Coming up here</h2>
      ${here.length ? html`${stubList(here.slice(0, 8), {})}
        <h2 class="h2">Print tickets</h2><p class="muted">Selling at the bar or the box office? Print paper tickets for any show here. They scan at the door like phone tickets, and the host sees them.</p>
        <ul class="plain vdprint">${here.slice(0, 8).map(s => html`<li><span><b>${s.title}</b> <span class="small muted">${fmt.date(s.startsAt)}</span></span><a class="btn ghost sm" href="#/print/${s.id}">Print tickets</a></li>`)}</ul>` : html`<p class="muted">No shows listed here yet. When artists and coordinators post shows at ${v.name}, they show up on your page and here.</p>`}`;
  }
  ctx.main.innerHTML = String(html`<section class="page">
    <div class="deskhead"><div><p class="lbl">Venue desk</p><h1 class="poster tight">${v.name}</h1><p class="muted">${[v.address || v.city, v.capacity ? `capacity ${v.capacity}` : ''].filter(Boolean).join(', ')}</p></div>
      ${venues.length > 1 ? html`<label class="field vdpick"><span class="lbl">Venue</span><select id="vdPick">${venues.map(x => html`<option value="${x.id}" ${x.id === v.id ? 'selected' : ''}>${x.name}</option>`)}</select></label>` : html`<a class="btn ghost sm" href="#/venues/new">Add another venue</a>`}</div>
    <nav class="tabs" aria-label="Sections">${TABS.map(([k, l]) => html`<a href="${base}&tab=${k}" ${k === tab ? html`aria-current="page"` : ''}>${l}${k === 'requests' && pending.length ? html` <span class="navdot">${pending.length}</span>` : ''}</a>`)}</nav>
    <div id="vdBody">${body}</div></section>`);
  wire($('#vdBody'));
  $('#vdPick')?.addEventListener('change', e => ctx.go(`#/venue-desk?v=${e.target.value}&tab=${tab}`));
}
