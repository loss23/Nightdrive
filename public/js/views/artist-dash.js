// Artist desk: shows (with guest lists and door check-in per show), stats, merch + orders, studio sessions, profile.
import { lookEditor, wireLookEditor, readLook } from '../ticketlook.js';
import { html, $, $$, fmt, money, toast, busy, geocode, confirmBox, modal, dollarsToCents, centsToDollars, esc, spotifyInfo, spotifyPlayer, cityAutocomplete } from '../ui.js';
import { toMs, hourLabel, normalizeCode, FEES, MAX_TIERS, MAX_TICKETS_PER_ORDER, MAX_PROMOS, normPromo, PASSPORT_PRESALE, fanStats, cleanLook, seriesRule, seriesDates, ruleText, zonedMs, shiftShow, SERIES_MAX, SERIES_AHEAD } from '../logic.js';
import { tabs, empty, field, statusChip, photoInput, wirePhotos, feeHint, wireFeeHints, sellerPct, breakNote, shareShow, shareProfile } from './parts.js';
import { scanPanel, doorTab } from './door.js';
import { deskTab as giveDesk } from './giveaways.js';
import { salesTab, messagesTab } from './sales.js';
import { setTimesEditor, wireSetTimes, readSetTimes } from './settimes.js';
import { deskTab as epkDesk } from './epk.js';
import { tourForm } from './tour.js';
import { deskTab as openersDesk } from './openers.js';
import { deskTab as bookingsDesk } from './booking.js';
import { sponsorEditor, wireSponsors, readSponsors } from './sponsors.js';

const TABS = [['shows', 'Shows'], ['door', 'Door'], ['sales', 'Sales'], ['stats', 'Stats'], ['data', 'Tracking'], ['messages', 'Messages'], ['bookings', 'Bookings'], ['openers', 'Openers'], ['merch', 'Merch'], ['giveaways', 'Giveaways'], ['sessions', 'Sessions'], ['profile', 'Profile'], ['epk', 'Press kit']];
// The tabs above sit in a few sections, so the desk shows five headings, not twelve.
// Each section opens on its first tab; the rest show as small tabs under it. Old ?tab= links still work.
const SECTIONS = [['Shows', ['shows', 'door', 'openers', 'giveaways']], ['Sales', ['sales', 'stats', 'data']], ['Inbox', ['messages', 'bookings', 'sessions']], ['Merch', ['merch']], ['Profile', ['profile', 'epk']]];
const CO_SECTIONS = [['Events', ['shows', 'door', 'openers', 'giveaways']], ['Sales', ['sales', 'stats', 'data']], ['Messages', ['messages']], ['Profile', ['profile']]];
function sectionTabs(co, tab) {
  const names = Object.fromEntries(co ? CO_TABS : TABS);
  const secs = co ? CO_SECTIONS : SECTIONS;
  const on = secs.find(([, ks]) => ks.includes(tab)) || secs[0];
  return html`<nav class="tabs" aria-label="Sections">${secs.map(([l, ks]) => html`<a href="#/dash?tab=${ks[0]}" ${ks === on[1] ? html`aria-current="page"` : ''}>${l}</a>`)}</nav>
    ${on[1].length > 1 ? html`<nav class="subtabs" aria-label="${on[0]}">${on[1].map(k => html`<a href="#/dash?tab=${k}" ${k === tab ? html`aria-current="page"` : ''}>${names[k]}</a>`)}</nav>` : ''}`;
}
// event coordinators: the desk is about events; no studio sessions tab
const CO_TABS = [['shows', 'Events'], ['door', 'Door'], ['sales', 'Sales'], ['stats', 'Stats'], ['messages', 'Messages'], ['openers', 'Openers'], ['giveaways', 'Giveaways'], ['data', 'Tracking'], ['profile', 'Profile']];
const W = ctx => isCoordinator(ctx.artist) ? { show: 'event', Show: 'Event', shows: 'events', Shows: 'Events', addShow: 'Add an event' } : { show: 'show', Show: 'Show', shows: 'shows', Shows: 'Shows', addShow: 'Add a show' };

export async function dash(ctx, params) {
  if (!ctx.requireUser()) return;
  if (!ctx.artist) { ctx.go('#/welcome?add=artist'); return; }
  // coordinators' desk is events only: merch and studio sessions are artist tools
  const tab = isCoordinator(ctx.artist) && ['merch', 'sessions', 'epk'].includes(params.tab) ? 'shows' : params.tab || 'shows';
  const view = { stats, shows, guests, checkin, door: doorTab, merch, sessions, profile, data: salesData, giveaways: giveDesk, sales: salesTab, messages: messagesTab, epk: epkDesk, openers: openersDesk, bookings: bookingsDesk }[tab] || shows;
  const body = await view(ctx, params);
  if (ctx.stale()) return;
  const a = ctx.artist;
  ctx.main.innerHTML = String(html`<section class="page">
    <div class="deskhead"><h1 class="poster tight">${a.name}</h1>${isCoordinator(a) ? html`<span class="chip">Event coordinator</span>` : ''}<a class="linkish" href="#/${isCoordinator(a) ? 'coordinator' : 'artist'}/${ctx.user.uid}">Public page</a><button class="btn ghost sm" id="shareMe">Share by QR code</button></div>
    ${!a.payoutsReady ? html`<p class="note">To sell tickets and merch, <a href="#/payouts">set up payouts</a>.</p>` : ''}
    ${['guests', 'checkin'].includes(tab) ? html`<a class="linkish back" href="#/dash?tab=door${params.show ? `&show=${params.show}` : ''}">Back to the door page</a>` : sectionTabs(isCoordinator(a), tab)}
    <div id="tab">${body.html}</div>
  </section>`);
  $('#shareMe').onclick = () => shareProfile(a, ctx.user.uid);
  body.wire?.(ctx.main);
}

// ---------- stats ----------
async function stats(ctx) {
  const uid = ctx.user.uid;
  const [all, followers, orders, tix] = await Promise.all([ctx.api.showsByArtist(uid), ctx.api.followerCount(uid), ctx.api.ordersForArtist(), ctx.api.ticketsForArtist().catch(() => [])]);
  const F = fanStats(tix, all);
  const views = await Promise.all(all.map(s => ctx.api.countViews(s.id)));
  all.forEach((s, i) => { s.views = views[i]; });
  const now = Date.now();
  const live = all.filter(s => s.status !== 'cancelled');
  const past = live.filter(s => toMs(s.startsAt) < now - 6 * 3600e3), up = live.filter(s => !past.includes(s));
  const sold = live.reduce((a, s) => a + (s.sold || 0), 0), gross = live.reduce((a, s) => a + (s.gross || 0), 0);
  const merchGross = orders.reduce((a, o) => a + o.total, 0);
  const pastSold = past.reduce((a, s) => a + (s.sold || 0), 0), pastIn = past.reduce((a, s) => a + (s.checkedIn || 0), 0);
  const toShip = orders.filter(o => o.status === 'paid').length;
  const rows = [...up, ...past.reverse()];
  return { html: html`
    <dl class="kpis">
      <div><dt>Followers</dt><dd>${followers}</dd></div>
      <div><dt>Tickets sold</dt><dd>${sold}</dd></div>
      <div><dt>Ticket sales</dt><dd>${money(gross)}</dd></div>
      ${isCoordinator(ctx.artist) ? '' : html`<div><dt>Merch sales</dt><dd>${money(merchGross)}</dd></div>`}
      <div><dt>Showed up</dt><dd>${fmt.pct(pastIn, pastSold)}</dd><span class="hint">of ticket holders at past ${W(ctx).shows}</span></div>
    </dl>
    <p class="hint">Sales are before fees: Nightdrive keeps ${sellerPct('ticket', ctx.feeBreak)}% of tickets${isCoordinator(ctx.artist) ? '' : html` and ${sellerPct('merch', ctx.feeBreak)}% of merch`}, and Stripe charges its card fee (<a href="#/payouts">fee details</a>). ${toShip ? html`<a href="#/dash?tab=merch">${toShip} merch order${toShip > 1 ? 's' : ''} to ship.</a>` : ''}</p>
    <h2 class="h2">By ${W(ctx).show}</h2>
    ${rows.length ? html`<div class="tblwrap"><table class="tbl stats"><thead><tr><th>Date</th><th>${W(ctx).Show}</th><th class="num">Page views</th><th>Tickets sold</th><th class="num">Checked in</th><th class="num">Sales</th></tr></thead><tbody>
      ${rows.map(s => {
        const pct = s.capacity ? Math.min(100, Math.round(100 * (s.sold || 0) / s.capacity)) : null;
        const isPast = past.includes(s);
        return html`<tr class="${isPast ? 'past' : ''}"><td>${fmt.date(s.startsAt)}</td><td><a href="#/show/${s.id}">${s.title}</a><br><span class="small muted">${s.venue}${s.tourId ? html`, <a class="muted" href="#/tour/${s.tourId}">tour</a>` : ''}</span></td>
        <td class="num">${s.views ?? '—'}</td>
        <td><span class="bar" style="--p:${pct ?? 0}%"><span>${s.sold || 0}${s.capacity ? ` / ${s.capacity}` : ''}</span></span>${pct != null ? html`<span class="small muted">${pct}% sold${s.views ? `, ${fmt.pct((s.sold || 0) - (s.comps || 0), s.views)} of viewers bought` : ''}</span>` : ''}${s.comps ? html`<span class="small vipnote">${s.comps} on the guest list</span>` : ''}</td>
        <td class="num">${isPast || s.checkedIn ? `${s.checkedIn || 0}${s.sold ? ` (${fmt.pct(s.checkedIn || 0, s.sold)})` : ''}` : '—'}</td><td class="num">${money(s.gross || 0)}</td></tr>`;
      })}</tbody></table></div>` : empty(`Stats show up once you add ${isCoordinator(ctx.artist) ? 'an event' : 'a show'}.`, html`<a class="btn" href="#/dash?tab=shows&new=1">${W(ctx).addShow}</a>`)}
    ${F.total ? html`<h2 class="h2">Where ticket buyers came from</h2>
      <div class="tblwrap"><table class="tbl srctbl"><thead><tr><th>From</th><th class="num">Tickets</th><th></th><th class="num">Sales</th></tr></thead><tbody>
        ${F.sources.map(x => html`<tr><td>${x.name}</td><td class="num">${x.n}</td><td class="srcbar"><span style="width:${Math.max(2, Math.round(100 * x.n / F.sources[0].n))}%"></span><span class="small muted">${fmt.pct(x.n, F.total)}</span></td><td class="num">${money(x.rev)}</td></tr>`)}</tbody></table></div>
      <p class="hint">The QR code in a show’s Share box and the one on flyers you make are counted on their own. Give promoters their own <a href="#/dash?tab=sales">street team links</a> to see who sells.</p>
      <div class="grid2 salesgrid">
        <section><h2 class="h2">Repeat fans</h2>
          <p><b>${F.repeat.length}</b> of ${F.fans} fan${F.fans === 1 ? '' : 's'} (${fmt.pct(F.repeat.length, F.fans)}) got tickets to more than one of your ${W(ctx).shows}.</p>
          ${F.repeat.length ? html`<ul class="plain tally">${F.repeat.slice(0, 8).map(f => html`<li><span>${f.name}</span><span class="muted">${f.shows} ${W(ctx).shows}${f.came ? `, came to ${f.came}` : ''}</span></li>`)}</ul>
            <p class="hint">Reward them with a <a href="#/dash?tab=shows">passport presale</a> or a guest list spot.</p>` : html`<p class="muted">Nobody yet. It takes a second ${W(ctx).show}.</p>`}</section>
        <section><h2 class="h2">Where you draw</h2>
          ${F.cities.length ? html`<div class="tblwrap"><table class="tbl"><thead><tr><th>City</th><th class="num">${W(ctx).Shows}</th><th class="num">Came out, average</th></tr></thead><tbody>
            ${F.cities.map(c => html`<tr><td>${c.city}</td><td class="num">${c.shows}</td><td class="num">${Math.round(c.avg)}</td></tr>`)}</tbody></table></div>
            ${F.cities.length > 1 ? html`<p class="hint">Your best room is <b>${F.cities[0].city}</b>: about ${Math.round(F.cities[0].avg)} people a ${W(ctx).show}. Play there next, or take that crowd on the road.</p>` : html`<p class="hint">Play a second city to compare.</p>`}`
          : html`<p class="muted">Shows up after your first ${W(ctx).show}.</p>`}</section>
      </div>` : ''}
  ` };
}

// ---------- shows ----------
async function shows(ctx, params) {
  const co = isCoordinator(ctx.artist), w = W(ctx);
  // coordinators aren't booked to perform, so no invitations; they see each event's lineup instead
  if (params.tour) return tourForm(ctx, params);
  const [list, invites] = await Promise.all([ctx.api.showsByArtist(ctx.user.uid), co ? [] : ctx.api.myLineupInvites(ctx.user.uid)]);
  const now = Date.now();
  const openInv = invites.filter(i => toMs(i.startsAt) > now - 6 * 3600e3).sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt));
  const up = list.filter(s => toMs(s.startsAt) >= now - 6 * 3600e3), past = list.filter(s => !up.includes(s)).reverse();
  const lineups = co ? Object.fromEntries(await Promise.all(up.map(async s => [s.id, (await ctx.api.lineupForShow(s.id).catch(() => [])).filter(l => l.status === 'accepted').length + (s.otherArtists || []).length]))) : {};
  let editing = params.edit ? list.find(s => s.id === params.edit) : params.new ? prefill(params) : null;
  // #/dash?tab=shows&edit=<id>&photo=https://… puts a flyer into the edit form
  const editLook = editing?.id ? await ctx.api.ticketLook(editing.id).catch(() => null) : null;
  if (params.edit && editing && /^https:\/\/\S+$/.test(params.photo || '')) editing = { ...editing, photoURL: params.photo.slice(0, 600), flyerFromLink: true };
  const row = s => html`<tr><td>${fmt.date(s.startsAt)}<br><span class="small muted">${fmt.time(s.startsAt)}</span></td><td><a href="#/show/${s.id}">${s.title}</a>${s.seriesId ? html` <span class="chip">Repeats</span>` : ''}<br><span class="small muted">${s.venue}</span></td>
    ${co && up.includes(s) ? html`<td><a href="#/show/${s.id}#lineup">${lineups[s.id] ? `${lineups[s.id]} artist${lineups[s.id] === 1 ? '' : 's'}` : 'Book artists'}</a></td>` : co ? html`<td></td>` : ''}<td class="num">${s.price ? money(s.price) : 'Free'}</td><td class="num">${s.sold || 0}${s.capacity ? ` / ${s.capacity}` : ''}</td><td>${s.status === 'cancelled' ? statusChip('cancelled') : ''}</td>
    <td class="acts"><button class="linkish" data-share="${s.id}">Share</button> <a href="#/dash?tab=sales&show=${s.id}">Sales</a> <a href="#/show/${s.id}?pics=1">Pictures</a>${s.status !== 'cancelled' && up.includes(s) ? html` <a href="#/dash?tab=door&show=${s.id}">Door</a> <a href="#/vendors/${s.id}">Vendors</a> <a href="#/dash?tab=shows&edit=${s.id}">Edit</a> <button class="linkish" data-cancel="${s.id}">${s.sold ? 'Cancel' : 'Delete'}</button>` : ''}</td></tr>`;
  // event coordinators: one card per event, built for phones (and fine on a desk)
  const evCard = s => {
    const d = new Date(toMs(s.startsAt)), cancelled = s.status === 'cancelled';
    const pct = s.capacity ? Math.min(100, Math.round(100 * (s.sold || 0) / s.capacity)) : 0;
    const n = lineups[s.id] || 0;
    return html`<li class="card evcard ${cancelled ? 'is-cancelled' : ''}">
      <div class="evtop">
        <div class="evdate" aria-hidden="true"><b>${d.getDate()}</b><span>${d.toLocaleDateString('en-US', { month: 'short' })}</span></div>
        <div class="evname"><a href="#/show/${s.id}">${s.title}</a><span class="small muted">${d.toLocaleDateString('en-US', { weekday: 'short' })} ${fmt.time(s.startsAt)}, ${s.venue}</span></div>
        ${cancelled ? statusChip('cancelled') : ''}
      </div>
      ${s.capacity && !cancelled ? html`<div class="evmeter" role="img" aria-label="${pct}% sold"><span style="width:${pct}%"></span></div>` : ''}
      <div class="evstats">
        <span><b>${s.sold || 0}</b>${s.capacity ? ` of ${s.capacity}` : ''} sold</span>
        <span><b>${s.price || s.gross ? money(s.gross || 0) : 'Free'}</b>${s.price || s.gross ? ' in sales' : ''}${s.doorCash ? html`, <b>${money(s.doorCash)}</b> cash` : ''}</span>
        <a href="#/show/${s.id}#lineup">${n ? `${n} artist${n === 1 ? '' : 's'}` : 'Book artists'}</a>
      </div>
      ${cancelled ? '' : html`<div class="evacts">
        <a class="btn sm" href="#/dash?tab=door&show=${s.id}">Door</a>
        <a class="btn ghost sm" href="#/dash?tab=sales&show=${s.id}">Sales</a>
        <button class="btn ghost sm" data-share="${s.id}">Share</button>
        <a class="btn ghost sm" href="#/dash?tab=shows&edit=${s.id}">Edit</a>
        <span class="evmore"><a class="linkish small" href="#/show/${s.id}?pics=1">Pictures</a><button class="linkish small" data-cancel="${s.id}">${s.sold ? 'Cancel event' : 'Delete'}</button></span>
      </div>`}
    </li>`;
  };
  return {
    html: html`
      ${openInv.length && !editing ? html`<section class="card invites"><h2 class="h2 flush">Invitations to perform (${openInv.length})</h2>
        <ul class="plain">${openInv.map(i => html`<li class="row between"><span><b>${i.hostName}</b> invited you to <a href="#/show/${i.showId}">${i.showTitle}</a><br><span class="small muted">${fmt.date(i.startsAt)}, ${fmt.time(i.startsAt)}</span></span>
          <span class="row"><button class="btn sm" data-acc="${i.id}">Accept</button><button class="btn ghost sm" data-dec="${i.id}">Decline</button></span></li>`)}</ul></section>` : ''}
      ${editing ? showForm(editing, ctx, editLook) : html`<div class="row"><a class="btn" href="#/dash?tab=shows&new=1">${w.addShow}</a><a class="btn ghost" href="#/dash?tab=shows&tour=new">Add a tour</a></div>`}
      <h2 class="h2">Upcoming${co ? ' events' : ''}</h2>
      ${co ? (up.length ? html`<ul class="evlist">${up.map(evCard)}</ul>` : empty('No upcoming events.', html`<a class="btn" href="#/dash?tab=shows&new=1">Add an event</a>`))
        : up.length ? html`<div class="tblwrap"><table class="tbl showtbl"><thead><tr><th>When</th><th>${w.Show}</th><th class="num">Price</th><th class="num">Sold</th><th></th><th></th></tr></thead><tbody>${up.map(row)}</tbody></table></div>` : empty('No upcoming shows.')}
      ${past.length ? html`<h2 class="h2">Past${co ? ' events' : ''}</h2>${co ? html`<ul class="plain evpast">${past.map(s => html`<li><a href="#/show/${s.id}">${s.title}</a><span class="small muted">${fmt.date(s.startsAt)}, ${s.sold || 0} ticket${s.sold === 1 ? '' : 's'}${s.status === 'cancelled' ? ', cancelled' : ''}</span><button class="linkish small" data-share="${s.id}">Share</button></li>`)}</ul>` : html`<div class="tblwrap"><table class="tbl showtbl"><tbody>${past.map(row)}</tbody></table></div>`}` : ''}
      <div id="passMgr"></div>`,
    wire(root) {
      $$('[data-acc],[data-dec]', root).forEach(b => b.onclick = () => busy(b, async () => {
        const accept = !!b.dataset.acc;
        await ctx.api.respondLineup(b.dataset.acc || b.dataset.dec, accept ? 'accepted' : 'declined');
        await ctx.refresh();
        toast(accept ? 'You’re on the lineup. The show is on your page now.' : 'Invitation declined.', accept ? 'good' : undefined);
        ctx.go('#/dash?tab=shows&r=' + Date.now());
      }));
      wireShowForm(ctx, editing, root);
      import('./passes.js').then(m => m.manager(ctx, $('#passMgr', root))).catch(() => {});
      $$('[data-share]', root).forEach(b => b.onclick = () => shareShow(list.find(x => x.id === b.dataset.share)));
      $$('[data-cancel]', root).forEach(b => b.onclick = async () => {
        const s = list.find(x => x.id === b.dataset.cancel);
        if (!s.sold) {
          if (!await confirmBox(`Delete “${s.title}”? No tickets have been sold.`, `Delete ${w.show}`, true)) return;
          return busy(b, async () => { await ctx.api.deleteShow(s.id); toast(`${w.Show} deleted.`); ctx.go('#/dash?tab=shows&keep=1'); });
        }
        if (!await confirmBox(`Cancel “${s.title}”? All ${s.sold} ticket holders get a full refund, and the ${w.show} stays listed as cancelled.`, `Cancel ${w.show} and refund`, true)) return;
        busy(b, async () => { const r = await ctx.api.cancelShow(s.id); toast(`${w.Show} cancelled. ${r.refundedPayments} payment${r.refundedPayments === 1 ? '' : 's'} refunded.`); ctx.go('#/dash?tab=shows&keep=1'); });
      });
    },
  };
}

// A link like #/dash?tab=shows&new=1&title=…&date=2027-01-01&time=20:00&venue=…&address=…&price=10&capacity=0&desc=…&photo=https://…
// opens the new-show form already filled in.
function prefill(p) {
  const out = {};
  if (p.title) out.title = p.title.slice(0, 80);
  if (p.venue) out.venue = p.venue.slice(0, 80);
  if (p.address) out.address = p.address.slice(0, 200);
  if (p.desc) out.desc = p.desc.slice(0, 2000);
  if (p.genre) out.genre = p.genre.slice(0, 60);
  if (p.price) out.price = dollarsToCents(p.price);
  if (p.capacity) out.capacity = parseInt(p.capacity) || 0;
  if (/^https:\/\/\S+$/.test(p.photo || '')) out.photoURL = p.photo.slice(0, 600);
  if (/^\d{4}-\d{2}-\d{2}$/.test(p.date || '')) {
    const t = /^\d{2}:\d{2}$/.test(p.time || '') ? p.time : '20:00';
    const ms = new Date(`${p.date}T${t}`).getTime();
    if (ms > Date.now()) out.startsAt = ms;
  }
  return out;
}

function showForm(s, ctx, look = null) {
  const d = s.startsAt ? new Date(toMs(s.startsAt)) : null;
  return html`<form class="card form" id="showForm">
    <h2 class="h2">${s.id ? `Edit ${W(ctx).show}` : `New ${W(ctx).show}`}</h2>
    ${!s.id && s.title ? html`<p class="note">This form was filled in from a link. Check the details, then press Add show.</p>` : ''}
    ${s.flyerFromLink ? html`<p class="note">A flyer was added from a link. Press Save changes to keep it.</p>` : ''}
    ${photoInput('photoURL', s.photoURL)}<p class="hint flyer-hint">Flyer (optional): shown on the show page.</p>
    ${field(isCoordinator(ctx.artist) ? 'Event name' : 'Show title', html`<input name="title" required maxlength="80" value="${s.title || ''}" placeholder="${isCoordinator(ctx.artist) ? 'Friday Night Showcase' : 'Release night'}">`)}${isCoordinator(ctx.artist) && !s.id ? html`<p class="hint">After you add the event, open it to book artists for the lineup.</p>` : ''}
    ${(() => { const mine = (ctx.artist.groups || []).filter(g => ctx.groupMap[g]); return mine.length ? field('Hosted by', html`<select name="hostGroup">
        <option value="">${ctx.artist.name} (you)</option>${mine.map(g => html`<option value="${g}" ${s.hostGroup === g ? 'selected' : ''}>${ctx.groupMap[g].name}${ctx.groupMap[g].fullName ? ` (${ctx.groupMap[g].fullName})` : ''}</option>`)}</select>`,
        'Group shows appear under the group’s name, and every ticket sale is paid into the group’s payout account. Until the group sets up payouts, its paid shows can’t sell tickets (free shows can).') : ''; })()}
    <div class="grid2">
      ${field('Date', html`<input name="date" type="date" required value="${d ? fmt.ymd(d) : ''}" min="${fmt.ymd(Date.now())}" ${s.id && s.sold ? 'readonly' : ''}>`)}
      ${field('Start time', html`<input name="time" type="time" required value="${d ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : '20:00'}" ${s.id && s.sold ? 'readonly' : ''}>`, s.id && s.sold ? html`Tickets are sold, so the date is locked here. <a href="#/show/${s.id}?move=1">Move the date</a> to tell ticket holders and offer refunds.` : '')}
    </div>
    ${!s.id ? html`<fieldset class="repeatset"><legend class="lbl">Repeat</legend>
      <select name="repeat" aria-label="Repeat"><option value="">Doesn’t repeat</option><option value="week">Every week</option><option value="2week">Every other week</option><option value="month-nth" data-label="month-nth">Every month on the same weekday</option><option value="month-day" data-label="month-day">Every month on the same date</option></select>
      <div id="repeatBox" hidden>
        <div class="row wrap repeatends" role="radiogroup" aria-label="Ends">
          <label class="check"><input type="radio" name="ends" value="count" checked> After <input name="endCount" type="number" min="2" max="${SERIES_MAX}" value="6" aria-label="Number of dates"> dates</label>
          <label class="check"><input type="radio" name="ends" value="until"> On <input name="endUntil" type="date" aria-label="Last date"></label>
          <label class="check"><input type="radio" name="ends" value="never"> Keep going</label>
        </div>
        <p class="small muted" id="repeatList" aria-live="polite"></p>
        <p class="hint">Each date gets its own show page and tickets, with everything you set here. “Keep going” keeps the next ${SERIES_AHEAD} dates listed and adds more as they come up. You can change any date on its own later.</p>
      </div></fieldset>` : s.seriesId ? html`<fieldset class="repeatset"><legend class="lbl">Repeating show</legend>
      <p class="small" id="seriesWhat">One date of a repeating show.</p>
      <label class="check"><input type="checkbox" name="applyLater" checked> Also make these changes to the later dates (not their dates or times)</label>
      <p class="hint">Dates that already sold tickets keep their ticket types and prices.</p>
      <div class="row" id="seriesStopRow" hidden><button type="button" class="btn ghost sm" id="seriesStop">Stop repeating</button></div></fieldset>` : ''}
    ${field('Venue', html`<input name="venue" required maxlength="80" value="${s.venue || ''}">`)}
    ${field('Venue address', html`<input name="address" maxlength="200" value="${s.address || ''}" placeholder="Street, city">`, 'Used to show your show to fans nearby.')}
    <fieldset class="card doorset"><legend class="lbl">Tickets</legend>
      <label class="check"><input type="checkbox" name="useTiers" id="useTiers" ${(s.tiers || []).length ? 'checked' : ''}> Sell different ticket types (VIP, floor seating, standing…)</label>
      <div id="oneTier" ${(s.tiers || []).length ? 'hidden' : ''}>${field('Ticket price ($)', html`<input name="price" inputmode="decimal" value="${centsToDollars(s.price)}" placeholder="0 for free">`, 'Leave at 0 for a free RSVP show.')}
        <div class="grid2">
          ${field('Early-bird price ($)', html`<input name="earlyPrice" inputmode="decimal" value="${s.earlyPrice ? centsToDollars(s.earlyPrice) : ''}" placeholder="None">`, 'Optional: a lower price for the first tickets sold.')}
          ${field('Early-bird tickets', html`<input name="earlyQty" type="number" min="0" value="${s.earlyQty || ''}" placeholder="No limit">`, 'How many sell at the early-bird price.')}
        </div>
        <details class="steps" ${(s.priceSteps || []).length ? 'open' : ''}><summary>Price goes up as tickets sell</summary>
          <p class="hint">Raise the price after a number of tickets sell, like $10 for the first 50, then $15. Buyers see “price goes up soon” as a step gets close.</p>
          ${[0, 1, 2].map(i => { const st = (s.priceSteps || [])[i] || {}; return html`<div class="grid2 steprow">
            ${field(i ? '' : 'After this many sold', html`<input name="step_after_${i}" type="number" min="1" value="${st.after || ''}" placeholder="${[50, 100, 150][i]}" aria-label="Step ${i + 1}: after this many tickets sold">`)}
            ${field(i ? '' : 'The price becomes ($)', html`<input name="step_price_${i}" inputmode="decimal" value="${st.price ? centsToDollars(st.price) : ''}" placeholder="${[15, 20, 25][i]}" aria-label="Step ${i + 1}: new price in dollars">`)}</div>`; })}
        </details></div>
      <div id="tierBox" ${(s.tiers || []).length ? '' : 'hidden'}>
        <div id="tierRows">${(s.tiers || []).map(tierRow)}</div>
        <button type="button" class="btn ghost sm" id="addTier">Add a ticket type</button>
        <p class="hint">Each type can have its own price and its own number of tickets. A price of 0 makes a free type. An early-bird price is a lower price for that type’s first tickets.</p>
      </div>
      ${field('Early-bird pricing ends', html`<input name="earlyUntil" type="datetime-local" value="${localInput(s.earlyUntil)}">`, 'Optional. Early-bird prices also end when their tickets run out. They don’t apply at the door.')}
      <div class="grid2">
        ${field('Total tickets', html`<input name="capacity" type="number" min="0" value="${s.capacity || ''}" placeholder="No limit">`, 'Stops all sales at this number, across every type.')}
        ${field('Limit per person', html`<input name="maxPerPerson" type="number" min="0" max="50" value="${s.maxPerPerson || ''}" placeholder="No limit">`, `One order can have up to ${MAX_TICKETS_PER_ORDER}.`)}
      </div>
      <fieldset class="privrow"><legend class="lbl">Who can find it</legend>
        <label class="check"><input type="checkbox" name="private" ${s.private ? 'checked' : ''}> Private: leave it off Nightdrive’s listings, search and your page. Only people you send the link to can open it.</label>
        <div id="pwBox" ${s.private ? '' : 'hidden'}>${field('Password to get tickets (optional)', html`<input name="password" maxlength="60" autocomplete="off" placeholder="None">`, 'Share it with the people you invite. Anyone with the link can still see the show’s page.')}</div></fieldset>
      <fieldset class="dealrow"><legend class="lbl">Group deal <span class="muted">(optional)</span></legend>
        <span>Buy</span><input name="dealQty" type="number" min="2" max="20" value="${s.groupDeal?.qty || ''}" placeholder="4" aria-label="Tickets in one order">
        <span>or more in one order, save</span><input name="dealPct" type="number" min="1" max="50" value="${s.groupDeal?.pct || ''}" placeholder="10" aria-label="Percent off"><span>% on each.</span>
        <p class="hint">Applied at checkout on its own. It doesn’t stack with promo codes.</p></fieldset>
      <label class="check"><input type="checkbox" name="pwyc" ${s.pwyc ? 'checked' : ''}> Pay what you can</label>
      <p class="hint">The ticket price becomes the minimum, and fans can choose to pay more when they buy online. Door prices stay as they are.</p>
      <label class="check"><input type="checkbox" name="transfers" ${s.noTransfers ? '' : 'checked'}> Let fans send their tickets to friends</label>
      <p class="hint">A sent ticket gets a new code, so the old one stops working at the door. Turning this off also turns off buying tickets as gifts.</p>
      <label class="check"><input type="checkbox" name="waitlist" ${s.waitlist === false ? '' : 'checked'}> Waitlist when it sells out</label>
      <p class="hint">Fans can join a list once it’s sold out. When tickets free up, offer them from the Sales tab.</p>
      ${feeHint('ticket', ctx.feeBreak)}
    </fieldset>
    <div class="card">${setTimesEditor(s)}</div>
    ${lookEditor(look)}
    ${sponsorEditor(s)}
    <fieldset class="card doorset"><legend class="lbl">Promo codes</legend>
      <div id="promoRows"></div>
      <button type="button" class="btn ghost sm" id="addPromo">Add a promo code</button>
      <p class="hint">Fans type a code when they buy. Take a percent or a dollar amount off each ticket; 100% off gives free tickets. Only you can see your codes.</p>
    </fieldset>
    <fieldset class="card doorset"><legend class="lbl">Announcement and sales</legend>
      <div class="grid2">
        ${field('Announce on', html`<input name="publishAt" type="datetime-local" value="${localInput(s.publishAt)}">`, 'Leave blank to list it now. Until then it’s hidden from fans.')}
        ${field('General sale starts', html`<input name="onSaleAt" type="datetime-local" value="${localInput(s.onSaleAt)}">`, 'Leave blank to sell right away. Fans see a countdown.')}
        ${field('Presale starts', html`<input name="presaleAt" type="datetime-local" value="${localInput(s.presaleAt)}">`, 'Optional: early access before general sale.')}
        ${field('Presale is for', html`<select name="presaleMode"><option value="followers" ${s.presaleMode !== 'code' ? 'selected' : ''}>People who follow you</option><option value="code" ${s.presaleMode === 'code' ? 'selected' : ''}>People with a code</option><option value="passport" ${s.presaleMode === 'passport' ? 'selected' : ''}>Regulars (${PASSPORT_PRESALE}+ passport stamps)</option></select>`, 'Fans get a passport stamp for every show they’re checked in to, on any Nightdrive show.')}
      </div>
      <div id="codeBox" ${s.presaleMode === 'code' ? '' : 'hidden'}>${field('Presale code', html`<input name="presaleCode" maxlength="30" autocapitalize="characters" spellcheck="false" placeholder="NOVA2027">`, 'Share it with your fans. Only you can see it here.')}</div>
    </fieldset>
    <fieldset class="card doorset"><legend class="lbl">At the door</legend>
      ${field('Door price ($)', html`<input name="doorPrice" inputmode="decimal" value="${s.doorPrice ? centsToDollars(s.doorPrice) : ''}" placeholder="Same as ticket price">`, 'What walk-ups pay. Your door team can sell tickets at the door, in cash or by card. With ticket types, each type’s own door price is used.')}
      <label class="check"><input type="checkbox" name="payAtDoor" ${s.payAtDoor ? 'checked' : ''}> Let fans reserve now and pay at the door</label>
      <p class="hint">Reservations hold a spot (they count toward capacity). The door team collects the door price when they scan the ticket. Cash taken at the door has no Nightdrive fee; card payments at the door have the usual ticket fee.</p>
    </fieldset>
    <div class="grid2">
      ${field('Genre', html`<input name="genre" maxlength="60" value="${s.genre ?? ctx.artist.genre ?? ''}">`)}
      ${field('Age requirement', html`<select name="ages">${[['', 'All ages'], ['18+', '18 and over'], ['21+', '21 and over']].map(([k, l]) => html`<option value="${k}" ${(s.ages || '') === k ? 'selected' : ''}>${l}</option>`)}</select>`, 'Fans see this before they buy.')}
    </div>
    ${field('Details for fans', html`<textarea name="desc" rows="3" maxlength="2000">${s.desc || ''}</textarea>`, 'Doors time, openers, anything fans should know.')}
    <div class="row end"><a class="btn ghost" href="#/dash?tab=shows">Close</a><button class="btn">${s.id ? 'Save changes' : isCoordinator(ctx.artist) ? 'Add event' : 'Add show'}</button></div>
  </form>`;
}
// one ticket type in the show form
function tierRow(t = {}) {
  return html`<div class="tierrow" data-id="${t.id || ''}">
    <label class="field"><span class="lbl">Type</span><input name="t_name" maxlength="40" value="${t.name || ''}" placeholder="VIP"></label>
    <label class="field"><span class="lbl">Price ($)</span><input name="t_price" inputmode="decimal" value="${t.price ? centsToDollars(t.price) : ''}" placeholder="0"></label>
    <label class="field"><span class="lbl">How many</span><input name="t_qty" type="number" min="0" value="${t.qty || ''}" placeholder="No limit"></label>
    <label class="field"><span class="lbl">At the door ($)</span><input name="t_door" inputmode="decimal" value="${t.doorPrice ? centsToDollars(t.doorPrice) : ''}" placeholder="Same"></label>
    <label class="field"><span class="lbl">Early bird ($)</span><input name="t_early" inputmode="decimal" value="${t.earlyPrice ? centsToDollars(t.earlyPrice) : ''}" placeholder="None"></label>
    <label class="field"><span class="lbl">Early-bird tickets</span><input name="t_eqty" type="number" min="0" value="${t.earlyQty || ''}" placeholder="No limit"></label>
    <label class="field wide"><span class="lbl">What it includes</span><input name="t_desc" maxlength="120" value="${t.desc || ''}" placeholder="Early entry, balcony seats"></label>
    <button type="button" class="linkish" data-rmtier aria-label="Remove this ticket type">Remove</button>
  </div>`;
}
// one promo code in the show form
function promoRow(p = {}, used = 0) {
  const until = p.until ? fmt.ymd(new Date(p.until)) : '';
  return html`<div class="tierrow promorow">
    <label class="field"><span class="lbl">Code</span><input name="p_code" maxlength="30" autocapitalize="characters" spellcheck="false" value="${p.code || ''}" placeholder="FRIENDS10"></label>
    <label class="field"><span class="lbl">Discount</span><select name="p_type"><option value="pct" ${p.type !== 'off' ? 'selected' : ''}>Percent off</option><option value="off" ${p.type === 'off' ? 'selected' : ''}>Dollars off each ticket</option></select></label>
    <label class="field"><span class="lbl">Amount</span><input name="p_amount" inputmode="decimal" value="${p.amount ? (p.type === 'off' ? centsToDollars(p.amount) : p.amount) : ''}" placeholder="10"></label>
    <label class="field"><span class="lbl">Uses</span><input name="p_max" type="number" min="0" value="${p.max || ''}" placeholder="No limit"></label>
    <label class="field"><span class="lbl">Last day</span><input name="p_until" type="date" value="${until}"></label>
    <span class="small muted promoused">${used ? `Used ${used}` : ''}</span>
    <button type="button" class="linkish" data-rmtier aria-label="Remove this promo code">Remove</button>
  </div>`;
}
function readPromos(f) {
  const rows = $$('.promorow', f).map(r => {
    const code = normPromo($('[name=p_code]', r).value);
    if (!code) return null;
    if (code.length < 3) throw new Error(`Promo code ${code}: use at least 3 letters or numbers.`);
    const type = $('[name=p_type]', r).value === 'off' ? 'off' : 'pct';
    const raw = $('[name=p_amount]', r).value.trim();
    const amount = type === 'pct' ? Math.round(Number(raw)) : dollarsToCents(raw);
    if (type === 'pct' && !(amount >= 1 && amount <= 100)) throw new Error(`Promo code ${code}: enter a percent from 1 to 100.`);
    if (type === 'off' && !(amount >= 50)) throw new Error(`Promo code ${code}: enter a dollar amount of at least $0.50.`);
    const d = $('[name=p_until]', r).value;
    return { code, type, amount, max: Math.max(0, parseInt($('[name=p_max]', r).value) || 0), until: d ? new Date(`${d}T23:59:59`).getTime() : 0 };
  }).filter(Boolean);
  if (new Set(rows.map(p => p.code)).size !== rows.length) throw new Error('Each promo code has to be different.');
  return rows;
}
const localInput = ms => { ms = toMs(ms); if (!ms) return ''; const d = new Date(ms); return `${fmt.ymd(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const fromLocal = v => v ? new Date(v).getTime() || 0 : 0;
function readTiers(f) {
  const rows = $$('.tierrow', f).map((r, i) => {
    const name = $('[name=t_name]', r).value.trim();
    if (!name) return null;
    const price = dollarsToCents($('[name=t_price]', r).value), door = $('[name=t_door]', r).value.trim() ? dollarsToCents($('[name=t_door]', r).value) : 0;
    if (price && price < 100) throw new Error(`${name}: paid tickets must be at least $1.`);
    if (door && door < 100) throw new Error(`${name}: the door price must be at least $1.`);
    const id = r.dataset.id || `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 16) || 't'}-${Math.random().toString(36).slice(2, 6)}`;
    const earlyPrice = dollarsToCents($('[name=t_early]', r).value);
    if (earlyPrice && (earlyPrice < 100 || earlyPrice >= price)) throw new Error(`${name}: the early-bird price has to be at least $1 and less than the regular price.`);
    return { id, name, price, qty: Math.max(0, parseInt($('[name=t_qty]', r).value) || 0), doorPrice: door, desc: $('[name=t_desc]', r).value.trim(), earlyPrice, earlyQty: earlyPrice ? Math.max(0, parseInt($('[name=t_eqty]', r).value) || 0) : 0 };
  }).filter(Boolean);
  if (new Set(rows.map(t => t.name.toLowerCase())).size !== rows.length) throw new Error('Give each ticket type a different name.');
  return rows;
}
function wireShowForm(ctx, s, root) {
  const f = $('#showForm', root);
  if (!f) return;
  f.scrollIntoView({ block: 'start' });
  wirePhotos(root, ctx);
  wireFeeHints(f);
  wireRepeat(ctx, s, f);
  wireLookEditor(f, () => { const t = f.date.value ? new Date(`${f.date.value}T${f.time?.value || '20:00'}`).getTime() : Date.now() + 7 * 86400e3; return { title: f.title.value.trim(), artist: ctx.artist.name, venue: f.venue.value.trim(), startsAt: Number.isFinite(t) ? t : Date.now() }; });
  const addRow = () => { if ($$('.tierrow', f).length >= MAX_TIERS) return toast(`Up to ${MAX_TIERS} ticket types.`); $('#tierRows', f).insertAdjacentHTML('beforeend', String(tierRow())); };
  $('#useTiers', f).onchange = e => { $('#tierBox', f).hidden = !e.target.checked; $('#oneTier', f).hidden = e.target.checked; if (e.target.checked && !$$('.tierrow', f).length) { addRow(); addRow(); } };
  $('#addTier', f).onclick = addRow;
  $('#tierRows', f).addEventListener('click', e => { if (e.target.matches('[data-rmtier]')) e.target.closest('.tierrow').remove(); });
  f.presaleMode.onchange = () => { $('#codeBox', f).hidden = f.presaleMode.value !== 'code'; };
  let hadPromos = false;
  const addPromo = (p, used) => { if ($$('.promorow', f).length >= MAX_PROMOS) return toast(`Up to ${MAX_PROMOS} promo codes.`); $('#promoRows', f).insertAdjacentHTML('beforeend', String(promoRow(p, used))); };
  $('#addPromo', f).onclick = () => addPromo();
  wireSetTimes(f);
  f.private?.addEventListener('change', () => { $('#pwBox', f).hidden = !f.private.checked; });
  wireSponsors(f);
  $('#promoRows', f).addEventListener('click', e => { if (e.target.matches('[data-rmtier]')) e.target.closest('.promorow').remove(); });
  if (s.id) ctx.api.getSecrets(s.id).then(sec => {
    if (sec.presaleCode && !f.presaleCode.value) f.presaleCode.value = sec.presaleCode;
    if (sec.password && !f.password.value) f.password.value = sec.password;
    hadPromos = !!(sec.promos || []).length;
    (sec.promos || []).forEach(p => addPromo(p, (sec.promoUsed || {})[p.code] || 0));
  });
  f.onsubmit = e => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const v = Object.fromEntries(new FormData(f));
      const tiers = v.useTiers === 'on' ? readTiers(f) : [];
      if (v.useTiers === 'on' && !tiers.length) throw new Error('Add at least one ticket type, or turn off ticket types.');
      const price = tiers.length ? Math.min(...tiers.map(t => t.price)) : dollarsToCents(v.price);
      if (!tiers.length && price && price < 100) throw new Error('Paid tickets must be at least $1.');
      const doorPrice = v.doorPrice?.trim() ? dollarsToCents(v.doorPrice) : 0;
      if (doorPrice && doorPrice < 100) throw new Error('The door price must be at least $1.');
      const payAtDoor = v.payAtDoor === 'on';
      if (payAtDoor && !tiers.length && !(doorPrice || price)) throw new Error('Set a ticket or door price to take reservations paid at the door.');
      const startsAt = new Date(`${v.date}T${v.time}`).getTime();
      // with tickets sold, the date only changes through Move date (which tells ticket holders and offers refunds)
      if (s.id && s.sold && Math.abs(startsAt - toMs(s.startsAt)) >= 60e3) throw new Error('Tickets are sold, so use Move date on the show page to change the date. Ticket holders are told and can get a refund.');
      if (!(startsAt > Date.now()) && !(s.id && s.sold)) throw new Error('Pick a date and time in the future.');
      const publishAt = fromLocal(v.publishAt), onSaleAt = fromLocal(v.onSaleAt), presaleAt = fromLocal(v.presaleAt);
      if ([publishAt, onSaleAt, presaleAt].some(t => t && t >= startsAt)) throw new Error('Announcement and sale times have to be before the show starts.');
      if (presaleAt && !onSaleAt) throw new Error('Set when general sale starts, so the presale has an end.');
      if (presaleAt && presaleAt >= onSaleAt) throw new Error('The presale has to start before general sale.');
      if (publishAt && publishAt > (presaleAt || onSaleAt || publishAt)) throw new Error('Announce the show before tickets go on sale.');
      const presaleMode = presaleAt && ['code', 'passport'].includes(v.presaleMode) ? v.presaleMode : 'followers';
      const presaleCode = (v.presaleCode || '').trim();
      if (presaleAt && presaleMode === 'code' && !presaleCode) throw new Error('Enter the presale code.');
      const maxPerPerson = Math.max(0, Math.min(50, parseInt(v.maxPerPerson) || 0));
      const earlyPrice = tiers.length ? 0 : dollarsToCents(v.earlyPrice || '');
      if (earlyPrice && (earlyPrice < 100 || earlyPrice >= price)) throw new Error('The early-bird price has to be at least $1 and less than the ticket price.');
      // price steps (one-price shows): after N sold, the price becomes X; each step higher than the last
      const priceSteps = tiers.length ? [] : [0, 1, 2].map(i => ({ after: parseInt(v[`step_after_${i}`]) || 0, price: dollarsToCents(v[`step_price_${i}`] || '') })).filter(x => x.after || x.price);
      for (const st of priceSteps) if (!(st.after > 0) || !(st.price >= 100) || st.price > 100000) throw new Error('Each price step needs a number of tickets and a price of at least $1.');
      priceSteps.sort((a, b) => a.after - b.after);
      if (priceSteps.some((st, i) => st.price <= (i ? priceSteps[i - 1].price : price))) throw new Error('Each price step has to be higher than the one before it.');
      // group deal: buy N or more in one order, save X%
      const dq = parseInt(v.dealQty) || 0, dp = parseInt(v.dealPct) || 0;
      if ((dq || dp) && !(dq >= 2 && dq <= 20 && dp >= 1 && dp <= 50)) throw new Error('A group deal needs 2 to 20 tickets and 1% to 50% off.');
      const groupDeal = dq && dp ? { qty: dq, pct: dp } : null;
      const isPrivate = v.private === 'on', password = isPrivate ? (v.password || '').trim().slice(0, 60) : '';
      const earlyUntil = fromLocal(v.earlyUntil);
      if (earlyUntil && earlyUntil >= startsAt) throw new Error('Early-bird pricing has to end before the show starts.');
      const promos = readPromos(f), sponsors = readSponsors(f);
      if (readLook(f)) cleanLook(readLook(f));
      const data = { id: s.id, hostKind: isCoordinator(ctx.artist) ? 'organizer' : '', title: v.title.trim(), venue: v.venue.trim(), address: v.address.trim(), price, capacity: parseInt(v.capacity) || 0, genre: v.genre.trim(), ages: ['18+', '21+'].includes(v.ages) ? v.ages : '', hostGroup: (ctx.artist.groups || []).includes(v.hostGroup) && ctx.groupMap[v.hostGroup] ? v.hostGroup : '', hostName: (ctx.artist.groups || []).includes(v.hostGroup) && ctx.groupMap[v.hostGroup] ? ctx.groupMap[v.hostGroup].name.slice(0, 80) : '', desc: v.desc.trim(), photoURL: v.photoURL || '', startsAt, artistName: ctx.artist.name, doorPrice, payAtDoor, tiers, maxPerPerson, publishAt, onSaleAt, presaleAt, presaleMode,
        earlyPrice, earlyQty: earlyPrice ? Math.max(0, parseInt(v.earlyQty) || 0) : 0, earlyUntil, priceSteps, groupDeal, private: isPrivate, locked: !!password, noTransfers: v.transfers !== 'on', pwyc: v.pwyc === 'on', waitlist: v.waitlist === 'on', setTimes: readSetTimes(f, startsAt), sponsors };
      if (data.address && data.address !== s.address) {
        const g = await geocode(data.address);
        if (g) Object.assign(data, { lat: g.lat, lng: g.lng, city: g.city });
        else toast('Couldn’t place that address on the map, so the show won’t appear in “near me” searches. Check the spelling.', 'bad');
      } else if (!data.address) Object.assign(data, { lat: null, lng: null, city: '' });
      // a repeating show: one show per date, each with the same codes and ticket design
      if (!s.id && v.repeat) {
        const made = await makeSeries(ctx, f, v, data, { presaleCode: presaleAt && presaleMode === 'code' ? presaleCode : '', password, promos, look: readLook(f) });
        toast(`${made.count} dates added. ${made.rule}.`, 'good');
        ctx.go(`#/show/${made.firstId}`);
        return;
      }
      const id = await ctx.api.saveShow(data);
      if (s.seriesId && v.applyLater === 'on') await applyToLater(ctx, s, data, { look: readLook(f), promos, password, presaleCode: presaleAt && presaleMode === 'code' ? presaleCode : null });
      if (presaleAt && presaleMode === 'code') await ctx.api.setPresaleCode(id, presaleCode);
      if (password || s.locked) await ctx.api.setShowPassword(id, password);
      if (promos.length || hadPromos) await ctx.api.setPromos(id, promos);
      const look = readLook(f);
      if (look || s.id) await ctx.api.saveTicketLook(id, look);
      toast(s.id ? 'Show updated.' : 'Show added. Fans who follow you will see it in My stuff.', 'good');
      if (price && !ctx.artist.payoutsReady) toast('Set up payouts before fans can buy tickets.');
      ctx.go(`#/show/${id}`);
    });
  };
}

// ---------- VIP guest list ----------
const inviteLink = id => `${location.origin}${location.pathname}#/vip/${id}`;
async function guests(ctx, params) {
  const list = (await ctx.api.showsByArtist(ctx.user.uid)).filter(s => s.status !== 'cancelled' && toMs(s.startsAt) > Date.now() - 6 * 3600e3);
  const cur = list.find(s => s.id === params.show) || list[0];
  if (!cur) return { html: empty('Guest lists are made per show. Add a show first.', html`<a class="btn" href="#/dash?tab=shows&new=1">Add a show</a>`) };
  const [invites, tickets] = await Promise.all([ctx.api.listInvites(cur.id), ctx.api.ticketsForShow(cur.id)]);
  const vips = tickets.filter(t => t.type === 'vip').sort((a, b) => toMs(a.createdAt) - toMs(b.createdAt));
  const left = cur.capacity ? Math.max(0, cur.capacity - (cur.sold || 0)) : null;
  return {
    html: html`<div class="guestdesk">
      <label class="field"><span class="lbl">Show</span><select id="gpick">${list.map(s => html`<option value="${s.id}" ${s.id === cur.id ? 'selected' : ''}>${fmt.date(s.startsAt)}: ${s.title}</option>`)}</select></label>
      <form class="card form vipform" id="vipForm">
        <h2 class="h2">New guest list link</h2>
        <p class="muted">Anyone who opens the link and signs in gets free VIP tickets, until the link’s spots run out. Lock it to one email for a personal invite.</p>
        ${field('Who it’s for', html`<input name="label" maxlength="80" placeholder="Opening act crew, Press, Mom" required>`, 'Shows on the pass and at the door.')}
        <div class="grid3">
          ${field('Spots on this link', html`<input name="maxGuests" type="number" min="1" max="500" value="1" required>`, 'How many people can claim it.')}
          ${field('Tickets per person', html`<select name="perGuest">${[1, 2, 3, 4].map(n => html`<option value="${n}">${n === 1 ? '1 ticket' : n === 2 ? '2 tickets (+1)' : `${n} tickets (+${n - 1})`}</option>`)}</select>`)}
          ${field('Only this email (optional)', html`<input name="email" type="email" maxlength="200" placeholder="name@example.com">`, 'Leave blank to let anyone with the link claim.')}
        </div>
        ${left != null ? html`<p class="hint">${left} of ${cur.capacity} spots left, guest list included.</p>` : ''}
        <div class="row end"><button class="btn">Create link</button></div>
      </form>
      <h2 class="h2">Links for this show</h2>
      ${invites.length ? html`<ul class="invites">${invites.map(i => html`<li class="invite ${i.active === false ? 'paused' : ''}" data-id="${i.id}">
          <div class="inv-head"><b>${i.label || 'Guest list'}</b>
            <span class="muted small">${i.claimed || 0} of ${i.maxGuests} claimed, ${i.perGuest > 1 ? `${i.perGuest} tickets each` : '1 ticket each'}${i.email ? `, only ${i.email}` : ''}</span>
            ${i.active === false ? html`<span class="chip">Paused</span>` : (i.claimed || 0) >= i.maxGuests ? html`<span class="chip used">Full</span>` : html`<span class="chip vip">Live</span>`}</div>
          <div class="inv-link"><input readonly value="${inviteLink(i.id)}" aria-label="Guest list link for ${i.label || 'guests'}"><button class="btn sm" type="button" data-copy="${i.id}">Copy link</button></div>
          <div class="inv-acts"><button class="linkish" type="button" data-toggle="${i.id}">${i.active === false ? 'Resume link' : 'Pause link'}</button><button class="linkish" type="button" data-del="${i.id}">Delete link</button></div>
        </li>`)}</ul>` : empty('No guest list links yet. Create one above and share it by text or DM.')}
      <h2 class="h2">On the guest list (${vips.length})</h2>
      ${vips.length ? html`<div class="tblwrap"><table class="tbl"><thead><tr><th>Guest</th><th>Link</th><th>Code</th><th>Status</th></tr></thead><tbody>
        ${vips.map(t => html`<tr><td>${t.fanName || 'Guest'}</td><td class="muted">${t.inviteLabel || ''}</td><td><code>${t.code}</code></td><td>${statusChip(t.status)}</td></tr>`)}</tbody></table></div>` : html`<p class="muted">Nobody has claimed a spot yet.</p>`}
    </div>`,
    wire(root) {
      $('#gpick', root).onchange = e => ctx.go(`#/dash?tab=guests&show=${e.target.value}`);
      const copy = async id => {
        const input = $(`[data-id="${id}"] input`, root);
        try { await navigator.clipboard.writeText(inviteLink(id)); toast('Link copied. Send it to your guests.', 'good'); }
        catch { input.select(); toast('Press Ctrl+C (or ⌘C) to copy the selected link.'); }
      };
      $('#vipForm', root).onsubmit = e => {
        e.preventDefault();
        busy(e.submitter, async () => {
          const f = e.target;
          const maxGuests = Math.min(500, Math.max(1, parseInt(f.maxGuests.value) || 1));
          const email = f.email.value.trim().toLowerCase();
          const id = await ctx.api.saveInvite({ showId: cur.id, showTitle: cur.title.slice(0, 120), label: f.label.value.trim(), maxGuests, perGuest: +f.perGuest.value, active: true, ...(email ? { email } : {}) });
          try { await navigator.clipboard.writeText(inviteLink(id)); toast('Link created and copied.', 'good'); } catch { toast('Link created. Copy it from the list below.', 'good'); }
          ctx.go(`#/dash?tab=guests&show=${cur.id}&keep=1`);
        });
      };
      $$('[data-copy]', root).forEach(b => b.onclick = () => copy(b.dataset.copy));
      $$('[data-toggle]', root).forEach(b => b.onclick = () => busy(b, async () => {
        const inv = invites.find(i => i.id === b.dataset.toggle);
        const { id, claimed, createdAt, ...rest } = inv;
        await ctx.api.saveInvite({ ...rest, id, active: inv.active === false });
        ctx.go(`#/dash?tab=guests&show=${cur.id}&keep=1`);
      }));
      $$('[data-del]', root).forEach(b => b.onclick = async () => {
        const inv = invites.find(i => i.id === b.dataset.del);
        if (!await confirmBox(`Delete the “${inv.label || 'guest list'}” link? Guests who already claimed keep their tickets; nobody else can use the link.`, 'Delete link', true)) return;
        busy(b, async () => { await ctx.api.deleteInvite(inv.id); ctx.go(`#/dash?tab=guests&show=${cur.id}&keep=1`); });
      });
    },
  };
}

// ---------- door check-in ----------
async function checkin(ctx, params) {
  const list = (await ctx.api.showsByArtist(ctx.user.uid)).filter(s => s.status !== 'cancelled' && toMs(s.startsAt) > Date.now() - 24 * 3600e3).sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt));
  const cur = list.find(s => s.id === params.show) || list[0];
  if (!cur) return { html: empty('Check-in opens for shows happening today or later.', html`<a class="btn" href="#/dash?tab=shows&new=1">Add a show</a>`) };
  const panel = scanPanel(ctx, { shows: list, cur, base: '#/dash?tab=checkin', tickets: await ctx.api.ticketsForShow(cur.id) });
  return { html: html`${panel.html}<p class="hint center"><a href="#/dash?tab=door&show=${cur.id}">Door page</a>: see every ticket and invite door staff.</p>`, wire: panel.wire };
}

// ---------- merch ----------
async function merch(ctx, params) {
  const [items, orders] = await Promise.all([ctx.api.listMerch(ctx.user.uid), ctx.api.ordersForArtist()]);
  const editing = params.edit ? items.find(m => m.id === params.edit) : params.new ? {} : null;
  const toShip = orders.filter(o => o.status === 'paid').sort((a, b) => toMs(a.createdAt) - toMs(b.createdAt));
  const shipped = orders.filter(o => o.status === 'shipped').sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
  const addr = a => [a?.line1, a?.line2, [a?.city, a?.state].filter(Boolean).join(', '), a?.postal_code].filter(Boolean).join(', ');
  const sh = ctx.artist.shopify || {};
  return {
    html: html`
      <details class="card shopconnect" ${sh.domain ? '' : params.shopify ? 'open' : ''}>
        <summary><b>Shopify store</b><span class="muted small">${sh.domain ? `Connected: ${sh.domain}` : 'Sell your Shopify products on your artist page'}</span></summary>
        <form class="form" id="shopForm">
          <p class="muted">Your Shopify products show in the Merch section of your page, and fans check out on Shopify. Nightdrive takes no fee on Shopify sales. While a store is connected, the merch you add below stays saved but is hidden from your page.</p>
          <ol class="steps small muted">
            <li>In Shopify admin, add the <b>Headless</b> sales channel (free).</li>
            <li>Create a storefront, then copy its <b>public</b> Storefront access token. Never paste a private or Admin token here.</li>
            <li>Make sure the products you want to sell are available to the Headless channel.</li>
          </ol>
          <div class="grid2">
            ${field('Store address', html`<input name="domain" value="${sh.domain || ''}" placeholder="your-store.myshopify.com" autocapitalize="off" spellcheck="false">`)}
            ${field('Public Storefront access token', html`<input name="token" value="${sh.token || ''}" autocomplete="off" spellcheck="false">`)}
          </div>
          ${field('Collection (optional)', html`<input name="collection" value="${sh.collection || ''}" placeholder="merch" autocapitalize="off" spellcheck="false">`, 'Only show one collection. Use its handle, the last part of its web address.')}
          <div class="row end">${sh.domain ? html`<button type="button" class="btn ghost" id="shopOff">Disconnect</button>` : ''}<button type="button" class="btn ghost" id="shopTest">Test connection</button><button class="btn">Save</button></div>
          <p id="shopMsg" class="small" aria-live="polite"></p>
        </form>
      </details>
      <h2 class="h2">Orders to ship (${toShip.length})</h2>
      ${toShip.length ? html`<div class="tblwrap"><table class="tbl"><thead><tr><th>Ordered</th><th>Ship to</th><th>Items</th><th class="num">Total</th><th></th></tr></thead><tbody>
        ${toShip.map(o => html`<tr><td>${fmt.date(o.createdAt)}</td><td>${o.shipping?.name || o.fanName}<br><span class="small muted">${addr(o.shipping?.address)}</span></td>
          <td>${o.lines.map(l => `${l.qty}× ${l.name}${l.size ? ` (${l.size})` : ''}`).join(', ')}</td><td class="num">${money(o.total)}${o.tax ? html`<br><span class="small muted">+ ${money(o.tax)} tax</span>` : ''}</td>
          <td><button class="btn sm" data-ship="${o.id}">Mark shipped</button></td></tr>`)}</tbody></table></div>` : empty('Nothing to ship right now.')}
      <h2 class="h2">Items</h2>
      ${editing ? merchForm(editing, ctx) : html`<div class="row"><a class="btn" href="#/dash?tab=merch&new=1">Add an item</a></div>`}
      ${items.length ? html`<div class="tblwrap"><table class="tbl"><thead><tr><th>Item</th><th class="num">Price</th><th class="num">In stock</th><th class="num">Sold</th><th></th></tr></thead><tbody>
        ${items.map(m => html`<tr><td>${m.name}${m.sizes?.length ? html`<br><span class="small muted">Sizes: ${m.sizes.join(', ')}</span>` : ''}${m.active === false ? html` <span class="chip">Hidden</span>` : ''}</td><td class="num">${money(m.price)}</td>
          <td class="num">${m.stock ?? 'No limit'}</td><td class="num">${m.sold || 0}</td><td class="acts"><a href="#/dash?tab=merch&edit=${m.id}">Edit</a> <button class="linkish" data-del="${m.id}">Delete</button></td></tr>`)}</tbody></table></div>` : ''}
      ${shipped.length ? html`<details><summary>Shipped orders (${shipped.length})</summary><ul class="plain">${shipped.map(o => html`<li>${fmt.date(o.createdAt)}: ${o.shipping?.name || o.fanName}, ${money(o.total)} ${o.tracking ? html`<span class="muted">${o.tracking}</span>` : ''}</li>`)}</ul></details>` : ''}`,
    wire(root) {
      wirePhotos(root, ctx);
      const sf = $('#shopForm', root);
      const read = async () => {
        const { cleanDomain, checkSettings } = await import('../shopify.js');
        const cfg = { domain: cleanDomain(sf.domain.value), token: sf.token.value.trim(), collection: sf.collection.value.trim().toLowerCase().replace(/[^a-z0-9-]/g, '') };
        const err = checkSettings(cfg); if (err) throw new Error(err);
        return cfg;
      };
      const test = async cfg => {
        const { testStore } = await import('../shopify.js');
        const r = await testStore(cfg);
        $('#shopMsg', root).textContent = `Connected to ${r.name}.${r.hasProducts ? '' : ' No products are available to the Headless channel yet.'}`;
        return r;
      };
      $('#shopTest', root).onclick = e => busy(e.currentTarget, async () => { $('#shopMsg', root).textContent = ''; await test(await read()); });
      sf.onsubmit = e => {
        e.preventDefault();
        busy(e.submitter, async () => {
          const cfg = await read();
          await test(cfg);
          await ctx.api.saveArtist({ shopify: cfg }); await ctx.refresh();
          toast('Shopify connected. Your products are on your page.', 'good');
          ctx.go('#/dash?tab=merch&r=' + Date.now());
        });
      };
      $('#shopOff', root)?.addEventListener('click', async e => {
        if (!await confirmBox('Disconnect your Shopify store? Its products will stop showing on your page.', 'Disconnect', true)) return;
        busy(e.target, async () => { await ctx.api.saveArtist({ shopify: { domain: '', token: '', collection: '' } }); await ctx.refresh(); ctx.go('#/dash?tab=merch&r=' + Date.now()); });
      });
      const f = $('#merchForm', root);
      if (f) wireFeeHints(f);
      if (f) f.onsubmit = e => {
        e.preventDefault();
        busy(e.submitter, async () => {
          const v = Object.fromEntries(new FormData(f));
          const price = dollarsToCents(v.price);
          if (price < 50) throw new Error('Price must be at least $0.50.');
          await ctx.api.saveMerch({ id: editing.id, name: v.name.trim(), price, desc: v.desc.trim(), photoURL: v.photoURL || '',
            sizes: v.sizes.split(',').map(x => x.trim()).filter(Boolean).slice(0, 10), stock: v.stock === '' ? null : Math.max(0, parseInt(v.stock) || 0), active: f.active.checked,
            groupId: (ctx.artist.groups || []).includes(v.groupId) && ctx.groupMap[v.groupId] ? v.groupId : '', groupName: (ctx.artist.groups || []).includes(v.groupId) && ctx.groupMap[v.groupId] ? ctx.groupMap[v.groupId].name.slice(0, 80) : '' });
          toast(editing.id ? 'Item saved.' : 'Item added to your page.', 'good');
          ctx.go('#/dash?tab=merch');
        });
      };
      $$('[data-del]', root).forEach(b => b.onclick = async () => {
        if (await confirmBox('Delete this item? Past orders keep their details.', 'Delete item', true)) busy(b, async () => { await ctx.api.deleteMerch(b.dataset.del); ctx.go('#/dash?tab=merch&keep=1'); });
      });
      $$('[data-ship]', root).forEach(b => b.onclick = () => {
        const d = modal(html`<form method="dialog" id="shipf"><h2 class="h2">Mark shipped</h2>${field('Tracking number (optional)', html`<input name="tracking" maxlength="200">`, 'The fan sees this in My stuff.')}
          <div class="row end"><button class="btn ghost" type="button" data-close>Back</button><button class="btn">Mark shipped</button></div></form>`);
        $('#shipf', d).onsubmit = async e => { e.preventDefault(); await ctx.api.markShipped(b.dataset.ship, e.target.tracking.value.trim()); d.close(); toast('Marked shipped.'); ctx.go('#/dash?tab=merch&keep=1'); };
      });
    },
  };
}
function merchForm(m, ctx) {
  const mine = (ctx.artist.groups || []).filter(g => ctx.groupMap[g]);
  return html`<form class="card form" id="merchForm">
    <h3 class="h3">${m.id ? 'Edit item' : 'New item'}</h3>
    ${photoInput('photoURL', m.photoURL)}
    ${field('Name', html`<input name="name" required maxlength="80" value="${m.name || ''}">`)}
    ${mine.length ? field('Listed for', html`<select name="groupId"><option value="">${ctx.artist.name} (you)</option>${mine.map(g => html`<option value="${g}" ${m.groupId === g ? 'selected' : ''}>${ctx.groupMap[g].name}</option>`)}</select>`,
      'Group merch shows on the group’s page (and the RMP site for RMP). Every sale is paid into the group’s payout account; until the group sets up payouts, it can’t be bought.') : ''}
    <div class="grid2">
      ${field('Price ($)', html`<input name="price" required inputmode="decimal" value="${centsToDollars(m.price)}">`)}
      ${field('In stock', html`<input name="stock" type="number" min="0" value="${m.stock ?? ''}" placeholder="Blank = no limit">`)}
    </div>
    ${feeHint('merch', ctx.feeBreak)}
    ${field('Sizes', html`<input name="sizes" value="${(m.sizes || []).join(', ')}" placeholder="S, M, L, XL">`, 'Separate with commas. Leave blank if there are no sizes.')}
    ${field('Description', html`<input name="desc" maxlength="1000" value="${m.desc || ''}">`)}
    <label class="check"><input type="checkbox" name="active" ${m.active === false ? '' : 'checked'}> Show it for sale</label>
    <div class="row end"><a class="btn ghost" href="#/dash?tab=merch">Close</a><button class="btn">${m.id ? 'Save item' : 'Add item'}</button></div>
  </form>`;
}

// ---------- studio sessions the artist booked ----------
async function sessions(ctx) {
  const list = (await ctx.api.bookingsAsArtist()).sort((a, b) => (a.date + String(a.start).padStart(2, '0')).localeCompare(b.date + String(b.start).padStart(2, '0')));
  const today = fmt.ymd(Date.now());
  const up = list.filter(b => b.date >= today && b.status !== 'cancelled'), rest = list.filter(b => !up.includes(b)).reverse();
  const row = b => html`<tr><td>${fmt.dayOf(b.date)}<br><span class="small muted">${hourLabel(b.start)}–${hourLabel(b.start + b.hours)}</span></td>
    <td><a href="#/studio/${b.studioId}">${b.studioName}</a><br><span class="small muted">${b.roomName}</span></td>
    <td class="num">${money(b.deposit)}<br><span class="small muted">${money(b.balanceDue)} due at studio</span></td><td>${statusChip(b.status)}${b.refunded === 'full' ? html`<br><span class="small muted">Deposit refunded</span>` : ''}</td>
    <td class="acts">${['confirmed', 'held'].includes(b.status) && b.date >= today ? html`<button class="linkish" data-cx="${b.id}">Cancel</button>` : ''}</td></tr>`;
  return {
    html: html`<div class="row"><a class="btn" href="#/studios">Book a studio</a></div>
      <h2 class="h2">Upcoming sessions</h2>
      ${up.length ? html`<div class="tblwrap"><table class="tbl"><thead><tr><th>When</th><th>Studio</th><th class="num">Deposit</th><th>Status</th><th></th></tr></thead><tbody>${up.map(row)}</tbody></table></div>` : empty('No sessions booked.')}
      ${rest.length ? html`<h2 class="h2">Past and cancelled</h2><div class="tblwrap"><table class="tbl"><tbody>${rest.map(row)}</tbody></table></div>` : ''}`,
    wire(root) {
      $$('[data-cx]', root).forEach(b => b.onclick = async () => {
        const bk = list.find(x => x.id === b.dataset.cx);
        const startMs = new Date(bk.date + 'T00:00:00').getTime() + bk.start * 3600e3;
        const refund = startMs - Date.now() >= 48 * 3600e3;
        if (!await confirmBox(refund ? `Cancel this session? Your ${money(bk.deposit)} deposit will be refunded.` : `Cancel this session? It’s less than 48 hours away, so the ${money(bk.deposit)} deposit isn’t refunded.`, 'Cancel session', true)) return;
        busy(b, async () => { const r = await ctx.api.cancelBooking(bk.id); toast(r.refunded === 'full' ? 'Session cancelled. Deposit refunded.' : 'Session cancelled.'); ctx.go('#/dash?tab=sessions&keep=1'); });
      });
    },
  };
}

// ---------- sales data (artists, DJs, hosts and coordinators) ----------
// Their own Meta Pixel + Conversions API, a webhook to send each sale wherever they want, and a CSV download.
const HOOK_EVENTS = [['ticket.purchased', 'Tickets are sold or claimed', 'Online, free RSVPs, pay-at-the-door reservations, door sales and giveaway wins'],
  ['ticket.checked_in', 'A ticket is scanned at the door'], ['ticket.transferred', 'A fan sends a ticket to a friend', 'With the old and new ticket codes'],
  ['event.sold_out', 'An event sells out', 'Once per event'], ['event.cancelled', 'An event is cancelled'], ['waitlist.joined', 'Someone joins a waitlist'],
  ['review.posted', 'Someone reviews an event'], ['merch.purchased', 'Merch is bought', 'Items, sizes and amount']];
const HOOK_FIELDS = [['buyer_name', 'Buyer’s name'], ['buyer_email', 'Buyer’s email', 'When they gave one at checkout'],
  ['buyer_id', 'Buyer ID', 'The same ID every time the same fan buys from you, so you can spot repeat buyers without their email'],
  ['ticket_details', 'Each ticket', 'Code, ticket type, price paid, early bird, promo code, guest list'],
  ['source', 'Where the sale came from', 'Online, door cash or card, free, giveaway; plus the street team link, QR code, flyer or ticket widget'],
  ['event_details', 'Event details', 'Address, ages, prices, ticket types, lineup, set times and sponsors'],
  ['event_totals', 'Running event totals', 'Sold, capacity, sales, door cash, checked in, waitlist']];
const SAMPLE = JSON.stringify({ id: 'evt_3f9c1a…', type: 'ticket.purchased', created: '2026-12-12T02:14:09.000Z', attempt: 1, data: {
  event: { id: 'sh9', title: 'Lakeside Showcase: December', starts_at: '2026-12-13T02:00:00.000Z', venue: 'Thalia Hall', city: 'Chicago', url: 'https://nightdrive.life/#/show/sh9',
    details: { host: 'Lakeside Nights', address: '1807 S Allport St', ages: '21+', price: 15, door_price: 20, capacity: 220, ticket_types: [], lineup: ['Lakeside Nights', 'Kilo Varsity'], set_times: [{ name: 'Kilo Varsity', starts_at: '2026-12-13T03:00:00.000Z', ends_at: null }], sponsors: [{ name: 'Lakeside Cold Brew', credit: 'Presented by' }] } },
  order: { session_id: 'cs_live_…', quantity: 2, amount: 30, currency: 'usd', channel: 'online', ticket_codes: ['K7Q2-9XPD', 'M3TR-6HVB'] },
  buyer: { id: 'byr_8c1d0e2f4a6b8c0d2e4f', name: 'Jay Park', email: 'jay@example.com' },
  tickets: [{ code: 'K7Q2-9XPD', type: 'paid', tier: 'General admission', price: 15, early_bird: false, promo_code: '', status: 'valid' }, { code: 'M3TR-6HVB', type: 'paid', tier: 'General admission', price: 15, early_bird: false, promo_code: '', status: 'valid' }],
  source: { channel: 'online', ref: 'qr', ref_name: 'QR code' },
  totals: { tickets_sold: 63, capacity: 220, gross: 945, door_cash: 0, checked_in: 0, waitlist: 0 } } }, null, 2);

async function salesData(ctx) {
  if (!ctx.artist) return { html: empty('Set up your profile to send your sales to your own tools.') };
  const i = (await ctx.api.myIntegrations()) || {};
  const evOn = new Set(i.webhookEvents || ['ticket.purchased']), fiOn = new Set(i.webhookFields || ['event_totals']);
  const last = i.lastDelivery;
  return {
    html: html`<form class="form intform" id="intForm">
      <section class="card">
      <h2 class="h2 flush">Meta Pixel and Conversions API</h2>
      <p class="muted">Send your ${W(ctx).shows}’ page views, checkouts and ticket sales to your own Meta ads account. Each sale is sent from the browser and from Nightdrive’s server, and Meta counts it once.</p>
      ${field('Pixel ID', html`<input name="metaPixelId" inputmode="numeric" maxlength="20" value="${i.metaPixelId || ''}" placeholder="1234567890123456">`, 'In Meta Events Manager: Data sources, then your pixel (dataset). The ID is the long number.')}
      ${field('Conversions API access token', html`<input name="metaToken" type="password" autocomplete="off" spellcheck="false" placeholder="${i.hasMetaToken ? 'Saved. Paste a new one to replace it.' : 'Paste the token'}">`, 'In Events Manager: your dataset, Settings, Conversions API, Generate access token. After you save, only Nightdrive’s server can read it.')}
      ${i.hasMetaToken ? html`<label class="check"><input type="checkbox" name="clearToken"> Remove the saved token</label>` : ''}
      ${field('Test event code (optional)', html`<input name="metaTestCode" maxlength="40" value="${i.metaTestCode || ''}" placeholder="TEST12345">`, 'From Events Manager, Test events, while you check that sales arrive. Remove it afterwards.')}

      </section>
      <section class="card">
      <h2 class="h2 flush">Send sales data to your own tools</h2>
      <p class="muted">Nightdrive posts each update to a web address you choose, as it happens: a Zapier or Make “Catch hook”, Google Sheets through Apps Script, or your own server.</p>
      ${field('Web address', html`<input name="webhookUrl" type="url" inputmode="url" maxlength="500" value="${i.webhookUrl || ''}" placeholder="https://hooks.zapier.com/hooks/catch/…">`, 'Must start with https://. Leave empty to turn this off.')}
      <fieldset class="checks hookopts"><legend>Send an update when</legend>${HOOK_EVENTS.map(([k, l, d]) => html`<label class="check"><input type="checkbox" name="ev" value="${k}" ${evOn.has(k) ? 'checked' : ''}> <span>${l} <code class="small">${k}</code>${d ? html`<br><span class="small muted">${d}</span>` : ''}</span></label>`)}</fieldset>
      <fieldset class="checks hookopts"><legend>Include</legend>${HOOK_FIELDS.map(([k, l, d]) => html`<label class="check"><input type="checkbox" name="fi" value="${k}" ${fiOn.has(k) ? 'checked' : ''}> <span>${l}${d ? html`<br><span class="small muted">${d}</span>` : ''}</span></label>`)}
        <p class="hint">Buyer details are personal information: include them only if you need them, and look after them under your own privacy policy.</p></fieldset>
      ${i.webhookSecret ? html`<div class="field"><span class="lbl">Signing secret</span><div class="row tight"><code class="secret" id="secret">${i.webhookSecret}</code><button type="button" class="btn ghost sm" id="copySecret">Copy</button></div>
        <p class="hint">Each update carries an X-Nightdrive-Signature header. Use this secret to check that it came from Nightdrive (details below).</p>
        <label class="check"><input type="checkbox" name="rotate"> Make a new secret when I save</label></div>` : ''}
      ${last ? html`<p class="small ${last.ok ? 'muted' : 'bad'}">Last update: ${last.type}, ${fmt.date(last.at)} ${fmt.time(last.at)}, ${last.ok ? `delivered (${last.status})` : last.status ? `your address answered ${last.status}` : 'couldn’t reach your address'}.</p>` : ''}
      <div class="row end wrap"><label class="field sm grow"><span class="lbl">Test update</span><select id="testType">${HOOK_EVENTS.map(([k, l]) => html`<option value="${k}">${l}</option>`)}</select></label>
        <button type="button" class="btn ghost" id="testHook" ${i.webhookUrl ? '' : 'disabled'}>Send a test</button><button class="btn">Save</button></div>
      </section>
    </form>
    ${i.webhookUrl ? html`<section class="card" id="hookLogBox"><h2 class="h2 flush">Recent updates</h2><p class="muted small">Loading…</p></section>` : ''}
    <details class="card howto"><summary>What an update looks like</summary>
      <p>Each update is a POST with a JSON body like this (fields you didn’t choose are left out):</p>
      <pre class="code">${SAMPLE}</pre>
      <p>To check it’s from Nightdrive: the X-Nightdrive-Signature header looks like <code>t=1765505649,v1=…</code>. Compute an HMAC-SHA256 of <code>t</code>, a dot and the raw body, using your signing secret. It should match <code>v1</code>. Ignore updates whose <code>t</code> is more than a few minutes old.</p>
      <p>Headers also carry <code>X-Nightdrive-Event</code>, <code>X-Nightdrive-Delivery</code> (the update’s id) and <code>X-Nightdrive-Attempt</code>.</p>
      <p>Answer with any 2xx status within 4 seconds. If your address is down or answers with an error, Nightdrive tries again after 5 minutes, 30 minutes, 2 hours and 12 hours, with the same <code>id</code>, so you can ignore repeats. You can also resend any recent update by hand.</p>
    </details>
    <div class="card howto"><h2 class="h2 flush">Download your sales</h2>
      <p class="muted">Every ticket for your ${W(ctx).shows} as a spreadsheet file (CSV): event, date, ticket code, buyer, price, status and when it was bought.</p>
      <button type="button" class="btn ghost" id="csv">Download sales (CSV)</button></div>`,
    wire(root) {
      const f = $('#intForm', root);
      const box = $('#hookLogBox', root);
      const loadLog = () => box && ctx.api.hookLog().then(({ items }) => {
        box.innerHTML = String(html`<h2 class="h2 flush">Recent updates</h2>
          ${items.length ? html`<div class="tblwrap"><table class="tbl hooklog"><thead><tr><th>When</th><th>Update</th><th>Result</th><th></th></tr></thead><tbody>
            ${items.map(x => html`<tr><td>${fmt.date(x.at)} ${fmt.time(x.at)}</td><td><code>${x.type}</code>${x.data?.test ? ' (test)' : ''}${x.data?.event?.title ? html`<br><span class="small muted">${x.data.event.title}</span>` : ''}</td>
              <td class="${x.ok ? '' : 'bad'}">${x.ok ? `Delivered (${x.status})` : x.status ? `Answered ${x.status}` : 'Couldn’t reach'}${x.tries > 1 ? html`<br><span class="small muted">${x.tries} tries</span>` : ''}${!x.ok && x.next ? html`<br><span class="small muted">Trying again ${fmt.time(x.next)}</span>` : ''}</td>
              <td class="acts"><button type="button" class="linkish" data-view="${x.id}">View</button> <button type="button" class="linkish" data-resend="${x.id}">Resend</button></td></tr>`)}</tbody></table></div>
            <pre class="code" id="hookView" hidden></pre>
            <p class="hint">The last 25 updates. Buyer details in them are kept only as long as they’re in this list.</p>`
          : html`<p class="muted">Nothing sent yet. Send a test, or wait for a sale.</p>`}`);
        $$('[data-view]', box).forEach(b => b.onclick = () => { const it = items.find(x => x.id === b.dataset.view), v = $('#hookView', box); v.hidden = false; v.textContent = JSON.stringify({ id: it.id, type: it.type, created: it.created, data: it.data }, null, 2); });
        $$('[data-resend]', box).forEach(b => b.onclick = () => busy(b, async () => { const r = await ctx.api.resendHook(b.dataset.resend); toast(r.ok ? `Resent. Your address answered ${r.status}.` : r.status ? `Your address answered ${r.status}.` : 'Couldn’t reach your address.', r.ok ? 'good' : 'bad'); loadLog(); }));
      }).catch(() => { box.innerHTML = String(html`<h2 class="h2 flush">Recent updates</h2><p class="muted">Couldn’t load them right now.</p>`); });
      loadLog();
      $('#copySecret', root)?.addEventListener('click', async () => { try { await navigator.clipboard.writeText($('#secret', root).textContent); toast('Secret copied.', 'good'); } catch { /* ignore */ } });
      f.onsubmit = e => {
        e.preventDefault();
        busy(e.submitter, async () => {
          const fd = new FormData(f);
          const r = await ctx.api.saveIntegrations({
            metaPixelId: f.metaPixelId.value.trim(), metaToken: f.clearToken?.checked ? null : f.metaToken.value.trim(), metaTestCode: f.metaTestCode.value.trim(),
            webhookUrl: f.webhookUrl.value.trim(), webhookEvents: fd.getAll('ev'), webhookFields: fd.getAll('fi'), rotateSecret: !!f.rotate?.checked,
          });
          await ctx.refresh();
          toast(r.webhookSecret && !i.webhookSecret ? 'Saved. Copy your signing secret below to check updates.' : 'Saved.', 'good');
          ctx.go('#/dash?tab=data&keep=1&r=' + Date.now());
        });
      };
      $('#testHook', root).onclick = e => busy(e.currentTarget, async () => {
        const r = await ctx.api.testIntegration($('#testType', root).value);
        loadLog();
        toast(r.ok ? `Test delivered. Your address answered ${r.status}.` : r.status ? `Your address answered ${r.status}. Check it’s set to accept POST requests.` : 'Couldn’t reach that address. Check it’s right and public.', r.ok ? 'good' : 'bad');
      });
      $('#csv', root).onclick = e => busy(e.currentTarget, async () => {
        const list = await ctx.api.showsByArtist(ctx.user.uid);
        const per = await Promise.all(list.map(async s => [s, await ctx.api.ticketsForShow(s.id).catch(() => [])]));
        const q = v => { const t = String(v ?? ''); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
        const iso = v => (v ? new Date(toMs(v)).toISOString() : '');
        const rows = [['Event', 'Event date', 'Venue', 'Ticket code', 'Buyer', 'Type', 'Price', 'Status', 'Bought at', 'Checked in at']];
        for (const [s, ts] of per) for (const t of ts) rows.push([s.title, iso(s.startsAt), s.venue, t.code || t.id, t.fanName, t.type === 'vip' ? 'Guest list' : 'Paid', ((t.price || 0) / 100).toFixed(2), t.status, iso(t.createdAt), iso(t.usedAt)]);
        if (rows.length === 1) throw new Error('No tickets sold yet.');
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([rows.map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv' }));
        a.download = `${ctx.artist.name.replace(/[^\w-]+/g, '-')}-sales-${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.append(a); a.click(); a.remove();
        toast(`Downloaded ${rows.length - 1} ticket${rows.length === 2 ? '' : 's'}.`, 'good');
      });
    },
  };
}

// ---------- profile ----------
async function profile(ctx) {
  const a = ctx.artist;
  return {
    html: html`${artistForm(a, 'Save profile')}<p class="hint">Registered as ${a.kind === 'organizer' ? 'an event coordinator' : a.kind === 'dj' ? 'a DJ' : a.dj ? 'an artist and DJ' : 'an artist'}. <a href="#/me?tab=account">Change what you’re registered as</a></p>`,
    wire: root => wireArtistForm(ctx, root, () => { toast('Profile saved.', 'good'); ctx.go('#/dash?tab=profile&keep=1'); }),
  };
}

export const isCoordinator = a => a?.kind === 'organizer';
export function artistForm(a = {}, cta = 'Save') {
  const co = isCoordinator(a), dj = a.kind === 'dj';
  return html`<form class="card form" id="artistForm">
    <input type="hidden" name="kind" value="${co ? 'organizer' : dj ? 'dj' : 'artist'}"><input type="hidden" name="dj" value="${a.dj || dj ? '1' : ''}">
    ${photoInput('photoURL', a.photoURL)}
    ${field(co ? 'Your name or company' : dj ? 'DJ name' : 'Artist or band name', html`<input name="name" required maxlength="80" value="${a.name || ''}">`)}
    <div class="grid2">
      ${field(co ? 'Kinds of events' : dj ? 'Sound' : 'Genre', html`<input name="genre" maxlength="60" value="${a.genre || ''}" placeholder="${co ? 'Concerts, showcases, open mics…' : dj ? 'House, amapiano, open format…' : 'Hip-hop, indie rock…'}">`)}
      ${field('Neighborhood or city', html`<input name="hood" maxlength="80" value="${a.hood || a.city || ''}">`)}
    </div>
    ${field('Bio', html`<textarea name="bio" rows="4" maxlength="1500">${a.bio || ''}</textarea>`)}
    ${co ? html`<input type="hidden" name="spotify" value="${a.spotify || ''}">` : html`    ${field('Spotify', html`<input name="spotify" id="spotifyIn" inputmode="url" maxlength="200" value="${a.spotify || ''}" placeholder="https://open.spotify.com/artist/…">`, 'In Spotify, open your artist page → ⋯ → Share → Copy link to artist. Album, track and playlist links work too.')}
    <div id="spotifyPreview">${spotifyPlayer(spotifyInfo(a.spotify), `${a.name || 'Artist'} on Spotify`)}</div>`}
    ${field(dj ? 'Mixes and links' : 'Other links', html`<input name="links" maxlength="600" value="${a.links || ''}" placeholder="${co ? 'https://instagram.com/yourevents https://yoursite.com' : dj ? 'https://mixcloud.com/you https://soundcloud.com/you' : 'https://instagram.com/you https://soundcloud.com/you'}">`, dj ? 'Mixcloud, SoundCloud, YouTube or Twitch. Separate with spaces.' : 'Separate with spaces.')}
    <div class="row end"><button class="btn">${cta}</button></div>
  </form>`;
}
export function wireArtistForm(ctx, root, done) {
  // suggest cities while typing; the field keeps just the text
  cityAutocomplete($('[name=hood]', root), c => { $('[name=hood]', root).value = c.city; });
  wirePhotos(root, ctx);
  const f = $('#artistForm', root);
  // live preview of the Spotify player as soon as a valid link is pasted
  if (f.spotify.type !== 'hidden') f.spotify.oninput = () => {
    const sp = spotifyInfo(f.spotify.value);
    $('#spotifyPreview', root).innerHTML = String(sp ? (spotifyPlayer(sp, 'Spotify preview') || html`<p class="hint">Spotify user profiles can’t play on the page. Fans will get a Listen on Spotify button.</p>`) : '');
  };
  f.onsubmit = e => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const v = Object.fromEntries(new FormData(f));
      const sp = v.spotify.trim() ? spotifyInfo(v.spotify) : null;
      if (v.spotify.trim() && !sp) throw new Error('That isn’t a Spotify link. Copy it from Spotify: Share → Copy link.');
      await ctx.api.saveArtist({ name: v.name.trim(), genre: v.genre.trim(), hood: v.hood.trim(), city: v.hood.trim(), bio: v.bio.trim(), links: v.links.trim(), spotify: sp ? sp.url : '', photoURL: v.photoURL || '', kind: ['organizer', 'dj'].includes(v.kind) ? v.kind : 'artist', dj: v.dj === '1' });
      await ctx.refresh();
      done();
    });
  };
}

// ---------- repeating shows ----------
const tzHere = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };
function repeatEnds(f) {
  const kind = f.ends?.value || 'count';
  if (kind === 'count') return { kind, count: Math.max(2, Math.min(SERIES_MAX, parseInt(f.endCount.value) || 0)) };
  if (kind === 'until') return { kind, until: f.endUntil.value || '' };
  return { kind: 'never' };
}
const seriesOpts = ends => ends.kind === 'count' ? { count: ends.count } : ends.kind === 'until' ? { until: ends.until } : {};
function wireRepeat(ctx, s, f) {
  if (!s.id && f.repeat) {
    const paint = () => {
      const on = !!f.repeat.value, ymd = f.date.value;
      $('#repeatBox', f).hidden = !on;
      // name the monthly choices after the picked date: "on the 2nd Friday", "on the 15th"
      for (const o of f.repeat.options) if (o.dataset.label && ymd) o.textContent = ruleText(seriesRule(o.value, ymd));
      if (!on || !ymd) { $('#repeatList', f).textContent = ''; return; }
      const rule = seriesRule(f.repeat.value, ymd), ends = repeatEnds(f);
      if (ends.kind === 'until' && !ends.until) { $('#repeatList', f).textContent = 'Pick the last date.'; return; }
      const dates = seriesDates(ymd, rule, seriesOpts(ends));
      const day = x => new Date(`${x}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
      $('#repeatList', f).textContent = dates.length < 2 ? 'That gives just one date. Pick a later end.'
        : `${ruleText(rule)}: ${dates.slice(0, 4).map(day).join(', ')}${dates.length > 4 ? `, and ${dates.length - 4} more` : ''}${ends.kind === 'never' ? ', and on' : ''}.`;
    };
    ['repeat', 'date', 'endCount', 'endUntil'].forEach(n => f[n]?.addEventListener('input', paint));
    $$('[name=ends]', f).forEach(r => r.addEventListener('change', paint));
    f.repeat.addEventListener('change', paint);
    paint();
  }
  if (s.seriesId) ctx.api.getSeries(s.seriesId).then(se => {
    if (!se || !$('#seriesWhat', f)) return;
    $('#seriesWhat', f).textContent = `${ruleText(se.rule)}${se.ends?.kind === 'never' ? (se.status === 'on' ? ', with new dates added as they come up' : ', stopped') : ''}. This is date ${s.seriesN || '?'}.`;
    if (se.ends?.kind === 'never' && se.status === 'on') {
      $('#seriesStopRow', f).hidden = false;
      $('#seriesStop', f).onclick = async e => {
        if (!await confirmBox('Stop adding new dates? The dates already listed stay, and you can cancel any of them on its own.', 'Stop repeating')) return;
        busy(e.currentTarget, async () => { await ctx.api.saveSeries({ id: se.id, status: 'off' }); toast('No new dates will be added.', 'good'); $('#seriesStopRow', f).hidden = true; });
      };
    }
  }).catch(() => {});
}
async function makeSeries(ctx, f, v, data, { presaleCode, password, promos, look }) {
  const tz = tzHere(), rule = seriesRule(v.repeat, v.date), ends = repeatEnds(f);
  if (ends.kind === 'until' && !ends.until) throw new Error('Pick the last date for the repeating show.');
  const dates = seriesDates(v.date, rule, seriesOpts(ends));
  if (dates.length < 2) throw new Error('That repeat gives just one date. Pick a later end.');
  const seriesId = await ctx.api.saveSeries({ rule, time: v.time, tz, ends, status: 'on', made: dates.length });
  let firstId = null;
  for (const [i, ymd] of dates.entries()) {
    const one = { ...shiftShow(data, zonedMs(ymd, v.time, tz)), seriesId, seriesN: i + 1 };
    const id = await ctx.api.saveShow(one);
    firstId ||= id;
    if (presaleCode) await ctx.api.setPresaleCode(id, presaleCode);
    if (password) await ctx.api.setShowPassword(id, password);
    if (promos.length) await ctx.api.setPromos(id, promos);
    if (look) await ctx.api.saveTicketLook(id, look);
  }
  return { firstId, count: dates.length, rule: ruleText(rule) };
}
// edit one date, carry the changes to the later ones (each keeps its own date and time, moved with it)
async function applyToLater(ctx, s, data, { look, promos, password, presaleCode }) {
  const later = (await ctx.api.showsByArtist(ctx.artist.id || ctx.user.uid)).filter(x => x.seriesId === s.seriesId && x.id !== s.id && toMs(x.startsAt) > toMs(s.startsAt) && x.status !== 'cancelled');
  for (const x of later) {
    const moved = shiftShow(data, toMs(x.startsAt));
    // dates with tickets sold keep their ticket types and prices
    if (x.sold) for (const k of ['tiers', 'price', 'earlyPrice', 'earlyQty', 'priceSteps']) delete moved[k];
    await ctx.api.saveShow({ ...moved, id: x.id, seriesId: s.seriesId, seriesN: x.seriesN || 0 });
    if (presaleCode != null) await ctx.api.setPresaleCode(x.id, presaleCode);
    await ctx.api.setShowPassword(x.id, password);
    await ctx.api.setPromos(x.id, promos);
    await ctx.api.saveTicketLook(x.id, look);
  }
  if (later.length) toast(`${later.length} later date${later.length === 1 ? '' : 's'} updated too.`, 'good');
}
