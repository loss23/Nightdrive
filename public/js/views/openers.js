// Find an opener. Hosts post open slots on their shows (date, venue, pay); artists and DJs apply with a note,
// and the host sees their profile and press kit. An accepted act goes on the show's lineup.
import { html, $, $$, fmt, money, toast, busy, confirmBox, modal, dollarsToCents, centsToDollars, geocode } from '../ui.js';
import { toMs, distanceMiles } from '../logic.js';
import { field, empty } from './parts.js';

const payText = s => s.pay ? `${money(s.pay)}${s.payNote ? ` + ${s.payNote}` : ''}` : s.payNote || 'Pay: ask the host';
const appState = { pending: 'Applied', accepted: 'You got it', declined: 'Not this time' };
const getLoc = () => { try { return JSON.parse(localStorage.getItem('bl_loc')) || null; } catch { return null; } };

const hostHref = s => s.hostKind === 'venue' ? `#/venue/${s.venueId}` : `#/${s.hostKind === 'organizer' ? 'coordinator' : 'artist'}/${s.hostId}`;
const manageBase = s => s.hostKind === 'venue' ? `#/venue-desk?v=${s.venueId}&tab=gigs` : '#/dash?tab=openers';
export function slotCard(s, { app, own, canApply, dist }) {
  const when = toMs(s.startsAt);
  return html`<li class="slotcard ${s.status !== 'open' ? 'dim' : ''}">
    <div class="slotdate"><span>${fmt.day(when)}</span><b>${fmt.dnum(when)}</b><span>${fmt.mon(when)}</span></div>
    <div class="slotbody">
      <p class="slotpay">${payText(s)}${s.slotLength ? html`<span class="muted">, ${s.slotLength}-minute set</span>` : ''}</p>
      <h3 class="slottitle">${s.showId ? html`<a href="#/show/${s.showId}">${s.title}</a>` : s.title}</h3>
      <p class="small muted">${s.venue}${s.city ? `, ${s.city}` : ''}, ${fmt.time(when)}${dist != null ? `, ${fmt.miles(dist)} away` : ''}. Posted by <a href="${hostHref(s)}">${s.hostName || 'a host'}</a>.</p>
      ${s.genres ? html`<p class="small">Looking for: ${s.genres}</p>` : ''}
      ${s.details ? html`<p class="small prose">${s.details}</p>` : ''}
      <div class="row">
        ${own ? html`<a class="btn ghost sm" href="${manageBase(s)}&slot=${s.id}">${s.apps ? `See ${s.apps} application${s.apps === 1 ? '' : 's'}` : 'Manage'}</a>`
          : app ? html`<span class="chip ${app.status === 'accepted' ? 'valid' : ''}">${appState[app.status]}</span>${app.status === 'pending' ? html`<button class="linkish small" data-apply="${s.id}">Edit note</button>` : ''}`
          : s.status === 'open' ? (canApply ? html`<button class="btn sm" data-apply="${s.id}">Apply</button>` : html`<span class="small muted">Artists and DJs can apply.</span>`)
          : html`<span class="chip">${s.status === 'filled' ? 'Filled' : 'Closed'}</span>`}
        ${s.apps && !own ? html`<span class="small muted">${s.apps} applied</span>` : ''}
      </div>
    </div></li>`;
}

// #/openers: open slots, soonest first; nearby ones first when there's a location.
export async function page(ctx) {
  const slots = await ctx.api.openSlots();
  if (ctx.stale()) return;
  const loc = getLoc(), canApply = !!ctx.artist && ctx.artist.kind !== 'organizer';
  const apps = ctx.user ? Object.fromEntries(await Promise.all(slots.slice(0, 40).map(async s => [s.id, s.hostId === ctx.user.uid ? null : await ctx.api.myApp(s.id).catch(() => null)]))) : {};
  if (ctx.stale()) return;
  const withDist = slots.map(s => ({ s, dist: loc && s.lat != null ? distanceMiles(loc, s) : null }));
  const near = loc ? withDist.filter(x => x.dist == null || x.dist <= 60) : withDist, far = loc ? withDist.filter(x => !near.includes(x)) : [];
  ctx.main.innerHTML = String(html`<section class="page">
    <div class="deskhead"><h1 class="poster tight">Gigs</h1><div class="row wrap">${ctx.venues?.length ? html`<a class="btn" href="#/venue-desk?tab=gigs&new=1">Post a gig at your venue</a>` : ''}${ctx.artist ? html`<a class="btn ${ctx.venues?.length ? 'ghost' : ''}" href="#/dash?tab=openers&new=1">Post an open slot</a>` : ''}</div></div>
    <p class="lede">Venues and hosts post the date, the room and the pay. Artists and DJs apply with their press kit, and the venue or host picks who plays.</p>
    ${!ctx.artist && !ctx.venues?.length && ctx.user ? html`<p class="small muted">Run a venue? <a href="#/venues/new">Add your venue</a> to post gigs.</p>` : ''}
    ${!ctx.artist ? html`<p class="note">To apply, <a href="#/welcome?add=artist">add an artist profile</a>.</p>` : canApply && !ctx.artist.epk ? html`<p class="note">Hosts see your profile and <a href="#/dash?tab=epk">press kit</a> when you apply. Filling in your press kit helps.</p>` : ''}
    ${slots.length ? html`<ul class="slotlist">${near.map(({ s, dist }) => slotCard(s, { app: apps[s.id], own: s.hostId === ctx.user?.uid, canApply, dist }))}</ul>
      ${far.length ? html`<h2 class="h2">Farther away</h2><ul class="slotlist">${far.map(({ s, dist }) => slotCard(s, { app: apps[s.id], own: s.hostId === ctx.user?.uid, canApply, dist }))}</ul>` : ''}`
      : empty('No open slots right now. Check back soon.', ctx.artist ? html`<a class="btn ghost" href="#/dash?tab=openers&new=1">Post one</a>` : '')}
  </section>`);
  $$('[data-apply]').forEach(b => b.onclick = () => applyFlow(ctx, slots.find(s => s.id === b.dataset.apply), apps[b.dataset.apply]));
}

export function applyFlow(ctx, s, app, back = '#/openers') {
  if (!ctx.requireUser()) return;
  const d = modal(html`<form class="form" id="applyF"><h2 class="h2 flush">${s.hostKind === 'venue' ? 'Apply for this gig' : 'Apply to open'}</h2>
    <p class="muted">${s.title}, ${fmt.date(s.startsAt)} at ${s.venue}. ${payText(s)}.</p>
    <label class="field"><span class="lbl">Note to ${s.hostKind === 'venue' ? 'the venue' : 'the host'}</span><textarea name="msg" rows="4" maxlength="600" placeholder="Who you are, what your set is like, a song or video to check out.">${app?.message || ''}</textarea></label>
    <p class="hint">${ctx.artist.name}’s profile and press kit go with your application. The host gets a notification.</p>
    <div class="row end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn">${app ? 'Update application' : 'Send application'}</button></div></form>`);
  $('#applyF', d).onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    await ctx.api.applyOpener(s.id, e.target.msg.value); d.close(); toast(app ? 'Application updated.' : 'Application sent. You’ll get a notification when the host answers.', 'good');
    ctx.go(`${back}${back.includes('?') ? '&' : '?'}r=${Date.now()}`);
  }); };
}

// Desk tab: post slots and answer applications.
// venue: post gigs as that venue (from the venue desk) instead of slots on your own shows.
export async function deskTab(ctx, params, { venue = null, base = '#/dash?tab=openers' } = {}) {
  const [all, shows] = await Promise.all([ctx.api.mySlots(), venue ? [] : ctx.api.showsByArtist(ctx.user.uid)]);
  const mine = all.filter(s => venue ? s.hostKind === 'venue' && s.venueId === venue.id : s.hostKind !== 'venue');
  const now = Date.now();
  const W = venue ? { one: 'gig', post: 'Post a gig', posted: 'Gig posted. Artists and DJs can apply from the Gigs page.', yours: 'Your gigs', none: 'No gigs posted. Post one when you have a night to fill: a headliner, an opener, a DJ, a residency.' }
    : { one: 'slot', post: 'Post an open slot', posted: 'Slot posted. Artists can apply from the Gigs page.', yours: 'Your open slots', none: 'No open slots. Post one when you need an opener, a DJ for the changeover or a last-minute fill-in.' };
  const upcoming = shows.filter(s => s.status !== 'cancelled' && toMs(s.startsAt) > now).sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt));
  const editing = params.edit ? mine.find(s => s.id === params.edit) : params.new ? (venue ? { venue: venue.name, city: venue.city || '', lat: venue.lat, lng: venue.lng }
    : (() => { const sh = upcoming.find(x => x.id === params.show); return sh ? { showId: sh.id, title: sh.title, venue: sh.venue, city: sh.city || '', startsAt: toMs(sh.startsAt) - 3600e3, lat: sh.lat, lng: sh.lng } : {}; })()) : null;
  const open = params.slot ? mine.find(s => s.id === params.slot) : null;
  const apps = open ? await ctx.api.appsForSlot(open.id) : [];
  const live = mine.filter(s => toMs(s.startsAt) > now - 86400e3), old = mine.filter(s => !live.includes(s));
  const local = ms => { if (!ms) return ''; const d = new Date(ms); return new Date(d - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 16); };
  return {
    html: html`
      ${editing ? html`<form class="card form" id="slotForm"><h2 class="h2 flush">${editing.id ? `Edit ${W.one}` : W.post}</h2>
        <p class="muted">Artists and DJs see it on the Gigs page${venue ? ` and on ${venue.name}’s page` : ''}, and apply. You pick who plays.</p>
        ${venue ? '' : field('For which show', html`<select name="showId"><option value="">Not on Nightdrive yet</option>${upcoming.map(s => html`<option value="${s.id}" ${editing.showId === s.id ? 'selected' : ''}>${fmt.date(s.startsAt)}: ${s.title}</option>`)}</select>`, 'Pick a show and the act you accept goes on its lineup.')}
        ${field('Title', html`<input name="title" required maxlength="80" value="${editing.title || ''}" placeholder="${venue ? 'Friday night headliner' : 'Opener for Static Bloom release night'}">`)}
        <div class="grid2">
          ${field('Set starts', html`<input name="startsAt" type="datetime-local" required value="${local(editing.startsAt)}">`)}
          ${field('Set length (minutes)', html`<input name="slotLength" type="number" min="0" max="600" value="${editing.slotLength || ''}" placeholder="30">`)}
        </div>
        <div class="grid2">
          ${field('Venue', html`<input name="venue" required maxlength="80" value="${editing.venue || ''}" ${venue ? 'readonly' : ''}>`)}
          ${field('City', html`<input name="city" maxlength="80" value="${editing.city || ''}" ${venue ? 'readonly' : ''}>`)}
        </div>
        <div class="grid2">
          ${field('Pay ($)', html`<input name="pay" inputmode="decimal" value="${editing.pay ? centsToDollars(editing.pay) : ''}" placeholder="0">`)}
          ${field('Plus', html`<input name="payNote" maxlength="120" value="${editing.payNote || ''}" placeholder="drink tickets, 4 guest list spots">`)}
        </div>
        ${field('Looking for', html`<input name="genres" maxlength="120" value="${editing.genres || ''}" placeholder="R&B, neo-soul, a DJ for the changeover">`)}
        ${field('Details', html`<textarea name="details" rows="3" maxlength="1500" placeholder="Backline, load-in time, what you’d like applicants to send.">${editing.details || ''}</textarea>`)}
        <div class="row end"><a class="btn ghost" href="${base}">Cancel</a><button class="btn">${editing.id ? 'Save' : venue ? 'Post gig' : 'Post slot'}</button></div></form>`
      : html`<div class="row"><a class="btn" href="${base}&new=1">${W.post}</a><a class="btn ghost" href="#/openers">See the Gigs page</a></div>`}
      ${open ? html`<section class="card appsbox"><div class="row between wrap"><h2 class="h2 flush">${open.title}</h2><a class="linkish" href="${base}">Back to your ${W.one}s</a></div>
        <p class="muted">${fmt.date(open.startsAt)}, ${fmt.time(open.startsAt)} at ${open.venue}. ${payText(open)}. ${open.status === 'filled' ? html`<b>Filled by ${open.filledBy?.name}.</b>` : open.status === 'closed' ? 'Closed.' : 'Open.'}</p>
        ${apps.length ? html`<ul class="plain applist">${apps.map(a => html`<li>
          <div class="row between wrap"><span><a href="#/artist/${a.uid}"><b>${a.artistName}</b></a> <span class="small muted">${[a.genre, a.city].filter(Boolean).join(', ')}</span></span>
            <span class="row"><a class="btn ghost sm" href="#/epk/${a.uid}">Press kit</a>${a.status === 'pending' ? html`<button class="btn sm" data-ans="${a.uid}" data-ok="1">Accept</button><button class="btn ghost sm" data-ans="${a.uid}">Decline</button>` : html`<span class="chip ${a.status === 'accepted' ? 'valid' : ''}">${a.status === 'accepted' ? 'Accepted' : 'Declined'}</span>`}</span></div>
          ${a.message ? html`<p class="prose small">${a.message}</p>` : ''}</li>`)}</ul>` : html`<p class="muted">No applications yet. Share the Gigs page${venue ? ' or your venue page' : ''} with artists you’d like to hear from.</p>`}</section>` : ''}
      <h2 class="h2">${W.yours}</h2>
      ${live.length ? html`<div class="tblwrap"><table class="tbl"><thead><tr><th>When</th><th>${venue ? 'Gig' : 'Slot'}</th><th class="num">Applied</th><th>Status</th><th></th></tr></thead><tbody>
        ${live.map(s => html`<tr><td>${fmt.date(s.startsAt)}<br><span class="small muted">${fmt.time(s.startsAt)}</span></td><td>${s.title}<br><span class="small muted">${s.venue}</span></td><td class="num">${s.apps || 0}</td>
          <td><span class="chip ${s.status === 'open' ? 'valid' : ''}">${s.status === 'open' ? 'Open' : s.status === 'filled' ? `Filled: ${s.filledBy?.name || ''}` : 'Closed'}</span></td>
          <td class="acts"><a href="${base}&slot=${s.id}">Applications</a> <a href="${base}&edit=${s.id}">Edit</a> ${s.status === 'open' ? html`<button class="linkish" data-st="${s.id}" data-to="closed">Close</button>` : html`<button class="linkish" data-st="${s.id}" data-to="open">Reopen</button>`} <button class="linkish" data-del="${s.id}">Delete</button></td></tr>`)}</tbody></table></div>`
        : empty(W.none)}
      ${old.length ? html`<p class="small muted">${old.length} past ${W.one}${old.length === 1 ? '' : 's'} not shown.</p>` : ''}`,
    wire(root) {
      const reload = (extra = '') => ctx.go(`${base}${extra}&r=${Date.now()}`);
      const f = $('#slotForm', root);
      if (f) {
        // picking a show fills in its details
        if (f.showId) f.showId.onchange = () => { const sh = upcoming.find(x => x.id === f.showId.value); if (!sh) return; if (!f.title.value) f.title.value = `Opener for ${sh.title}`; f.venue.value = sh.venue; f.city.value = sh.city || ''; f.startsAt.value = local(toMs(sh.startsAt) - 3600e3); };
        f.onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
          const v = Object.fromEntries(new FormData(f)), startsAt = new Date(v.startsAt).getTime();
          if (!(startsAt > Date.now())) throw new Error('Pick a time in the future.');
          const sh = upcoming.find(x => x.id === v.showId);
          let geo = sh && sh.lat != null ? { lat: sh.lat, lng: sh.lng } : null;
          if (!geo && v.city.trim() && v.city.trim() !== editing.city) { const g = await geocode(`${v.venue}, ${v.city}`).catch(() => null) || await geocode(v.city).catch(() => null); if (g) geo = { lat: g.lat, lng: g.lng }; }
          const id = await ctx.api.saveSlot({ id: editing.id, showId: v.showId || '', title: v.title.trim(), startsAt, slotLength: parseInt(v.slotLength) || 0, venue: v.venue.trim(), city: v.city.trim(),
            pay: dollarsToCents(v.pay || '0'), payNote: v.payNote.trim(), genres: v.genres.trim(), details: v.details.trim(),
            ...(venue ? { hostName: venue.name.slice(0, 80), hostKind: 'venue', venueId: venue.id } : { hostName: (ctx.artist.name || '').slice(0, 80), hostKind: ctx.artist.kind === 'organizer' ? 'organizer' : '' }),
            ...(geo || (editing.lat != null ? { lat: editing.lat, lng: editing.lng } : {})) });
          toast(editing.id ? 'Saved.' : W.posted, 'good');
          reload(`&slot=${id}`);
        }); };
      }
      $$('[data-ans]', root).forEach(b => b.onclick = async () => {
        const ok = !!b.dataset.ok, a = apps.find(x => x.uid === b.dataset.ans);
        if (ok && !await confirmBox(`Give the ${W.one} to ${a.artistName}?${open.showId ? ' They’ll be added to the show’s lineup.' : ''} They get a notification.`, 'Accept')) return;
        busy(b, async () => { await ctx.api.answerOpener(open.id, a.uid, ok); toast(ok ? `${a.artistName} has the ${W.one}.` : 'Declined. They get a kind note.', 'good'); reload(`&slot=${open.id}`); });
      });
      $$('[data-st]', root).forEach(b => b.onclick = () => busy(b, async () => { await ctx.api.setSlotStatus(b.dataset.st, b.dataset.to); reload(); }));
      $$('[data-del]', root).forEach(b => b.onclick = async () => { if (!await confirmBox(`Delete this ${W.one}? Applications to it go too.`, 'Delete', true)) return; busy(b, async () => { await ctx.api.deleteSlot(b.dataset.del); reload(); }); });
    },
  };
}
