// Fans: shows near me, and the show page with tickets.
import * as cal from './calendar.js';
import { html, $, $$, fmt, money, toast, busy, geocode, myLocation, mapsLink, esc, modal, spotifyInfo, spotifyPlayer, cityAutocomplete, placeFrom } from '../ui.js';
import { distanceMiles, toMs, MAX_TICKETS_PER_ORDER, doorPrice, tiersOf, tierLeft, saleState, isAnnounced, priceNow, earlyLeft, applyPromo, showLeft, myHold, WAITLIST_MAX_QTY, PASSPORT_PRESALE, sellerTax, taxOn, applyDeal, dealOf, nextStep, creditSplit } from '../logic.js';
import { setTimesBlock } from './settimes.js';
import { goingBox, inviteFriendsFlow, inviteBanner, interestedButton } from './friends.js';
import { stubList, followButton, empty, rmpBadge, groupBadges, agesBadge, hostName, hostHref, shareShow, liveCountdown, shortWhen } from './parts.js';
import { band as spotBand } from './spotlight.js';
import { refFor, sourceFor } from '../refs.js';
import { rideBox } from './rides.js';
import { hypeWall, plansBox } from './social.js';
import { linkVenue } from './places.js';
import { placeSlug } from '../logic.js';
import { showReviews } from './reviews.js';
import { giveawayCards } from './giveaways.js';
import { parallax } from '../cosmos.js';
import { isRmp } from '../brand.js';
import { viewContent, addPixel } from '../meta.js';
import { sponsorStrip, trackSponsorView } from './sponsors.js';

const LOC = 'bl_loc';
export const getLoc = ctx => {
  try { const l = JSON.parse(localStorage.getItem(LOC)); if (l?.lat != null) return l; } catch {}
  if (ctx.profile?.lat != null) return { lat: ctx.profile.lat, lng: ctx.profile.lng, city: ctx.profile.city || 'your area', radius: 25 };
  if (ctx.api.demo) return { lat: 41.8781, lng: -87.6298, city: 'Chicago', radius: 25 };
  return null;
};
export const setLoc = l => localStorage.setItem(LOC, JSON.stringify(l));

// The soonest upcoming RMP show (tagged with the RMP group, or by an RMP roster name).
export function nextRmpShow(shows) {
  const now = Date.now() - 3 * 3600e3;
  return shows.filter(s => s.status !== 'cancelled' && toMs(s.startsAt) > now && ((s.groups || []).includes('rmp') || s.hostGroup === 'rmp' || isRmp(s.artistName)))
    .sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt))[0] || null;
}
function countdown(t) {
  const days = Math.round((new Date(toMs(t)).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5);
  return days <= 0 ? 'Tonight' : days === 1 ? 'Tomorrow' : days < 7 ? `This ${fmt.day(t)}` : `In ${days} days`;
}
function rmpBanner(shows) {
  const s = nextRmpShow(shows);
  if (!s) return '';
  const left = showLeft(s);
  // the price a fan pays right now (early bird included), lowest across ticket types
  const now = Math.min(...tiersOf(s).map(t => priceNow(s, t).price));
  return html`<a class="rmpban" href="#/show/${s.id}" aria-label="Next RMP show: ${s.title}, ${fmt.date(s.startsAt)}. Get tickets">
    <span class="rb-art ${s.photoURL ? 'has-img' : ''}">${s.photoURL ? html`<img src="${s.photoURL}" alt="" loading="eager" decoding="async">`
      : html`<span class="rb-date"><span>${fmt.day(s.startsAt)}</span><b>${fmt.dnum(s.startsAt)}</b><span>${fmt.mon(s.startsAt)}</span></span>`}</span>
    <span class="rb-body">
      <span class="rb-kick"><img src="images/rmp-logo.jpg" alt="" width="22" height="22">Next RMP show<span class="rb-when">${countdown(s.startsAt)}</span></span>
      <span class="rb-title">${s.title}</span>
      <span class="rb-meta">${hostName(s)}, ${fmt.date(s.startsAt)} at ${fmt.time(s.startsAt)}</span>
      <span class="rb-meta">${s.venue}${s.city ? `, ${s.city}` : ''}${agesBadge(s.ages, 'sm')}</span>
      <span class="rb-cta"><span class="btn">${left === 0 ? 'See the show' : now > 0 ? `Get tickets${(s.tiers || []).length > 1 ? ' from' : ','} ${money(now)}` : 'Get free tickets'}</span>${left != null && left > 0 && left <= 25 ? html`<span class="rb-left">Only ${left} left</span>` : ''}</span>
    </span>
  </a>`;
}

// "Artists performing": the host (or group), artists on Nightdrive who accepted, and names of artists who
// aren't on Nightdrive. The host invites and removes performers here.
async function lineup(ctx, s, canEdit) {
  const box = $('#lineup');
  if (!box) return;
  const entries = await ctx.api.lineupForShow(s.id).catch(() => []);
  const accepted = entries.filter(l => l.status === 'accepted'), pending = entries.filter(l => l.status === 'invited'), declined = entries.filter(l => l.status === 'declined');
  const others = s.otherArtists || [];
  if (!canEdit && !accepted.length && !others.length) { box.remove(); return; }
  const host = s.hostGroup || s.hostKind === 'organizer' ? null : { id: s.artistId, name: s.artistName };
  const onBill = canEdit || accepted.some(l => l.artistId === ctx.user?.uid);
  box.innerHTML = String(html`<div class="row between"><h2 class="h2">Artists performing</h2>${onBill ? html`<a class="btn ghost sm" href="#/daysheet/${s.id}">Day sheet</a>` : ''}</div>
    <ul class="performers">
      ${host ? html`<li><a href="#/artist/${host.id}">${host.name}</a><span class="ptag">Host</span></li>` : ''}
      ${accepted.map(l => html`<li><a href="#/artist/${l.artistId}">${l.artistName}</a>${canEdit ? html`<button class="linkish" data-rml="${l.id}" aria-label="Remove ${l.artistName}">Remove</button>` : ''}</li>`)}
      ${others.map((n, i) => html`<li><span>${n}</span>${canEdit ? html`<button class="linkish" data-rmo="${i}" aria-label="Remove ${n}">Remove</button>` : ''}</li>`)}
      ${canEdit ? html`${pending.map(l => html`<li class="pending"><a href="#/artist/${l.artistId}">${l.artistName}</a><span class="ptag">Invited</span><button class="linkish" data-rml="${l.id}">Cancel invite</button></li>`)}
        ${declined.map(l => html`<li class="pending"><span>${l.artistName}</span><span class="ptag">Declined</span><button class="linkish" data-rml="${l.id}">Clear</button></li>`)}` : ''}
    </ul>
    ${canEdit ? html`<details class="lineupmore"><summary>Add an artist to the lineup</summary><div class="lineupadd">
      <form id="invArtist" class="row tight"><input name="q" list="artistOpts" placeholder="Invite an artist on Nightdrive" aria-label="Artist on Nightdrive" autocomplete="off"><datalist id="artistOpts"></datalist><button class="btn sm">Invite</button></form>
      <form id="addOther" class="row tight"><input name="n" maxlength="60" placeholder="Add an artist not on Nightdrive" aria-label="Artist not on Nightdrive"><button class="btn ghost sm">Add</button></form>
      <p class="hint">Artists on Nightdrive get an invitation in their Artist desk and show here once they accept.</p>
    </div></details>` : ''}`);
  if (!canEdit) return;
  const artists = (await ctx.api.listArtists()).filter(a => a.id !== s.artistId && a.kind !== 'organizer' && !entries.some(l => l.artistId === a.id));
  $('#artistOpts').innerHTML = String(html`${artists.map(a => html`<option value="${a.name}"></option>`)}`);
  const reload = () => lineup(ctx, { ...s }, canEdit);
  $('#invArtist').onsubmit = e => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const q = e.target.q.value.trim().toLowerCase();
      const a = artists.find(x => x.name.toLowerCase() === q) || (artists.filter(x => x.name.toLowerCase().includes(q)).length === 1 ? artists.find(x => x.name.toLowerCase().includes(q)) : null);
      if (!q) return;
      if (!a) throw new Error('Pick an artist from the list. For someone not on Nightdrive, use “Add an artist not on Nightdrive”.');
      await ctx.api.inviteToLineup(s, a);
      toast(`Invited ${a.name}. They’ll show here once they accept.`, 'good'); reload();
    });
  };
  $('#addOther').onsubmit = e => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const n = e.target.n.value.trim().slice(0, 60);
      if (!n) return;
      if (others.length >= 20) throw new Error('That’s the most names a show can list.');
      s.otherArtists = [...others, n];
      await ctx.api.setOtherArtists(s.id, s.otherArtists); reload();
    });
  };
  $$('[data-rml]', box).forEach(b => b.onclick = () => busy(b, async () => { await ctx.api.removeFromLineup(b.dataset.rml); reload(); }));
  $$('[data-rmo]', box).forEach(b => b.onclick = () => busy(b, async () => { s.otherArtists = others.filter((_, i) => i !== +b.dataset.rmo); await ctx.api.setOtherArtists(s.id, s.otherArtists); reload(); }));
}

export async function home(ctx, params) {
  const [shows, follows] = await Promise.all([ctx.api.listUpcomingShows(), ctx.api.myFollows()]);
  if (ctx.stale()) return;
  const followed = new Set(follows.map(f => f.artistId).filter(Boolean));
  const followedGroups = new Set(follows.map(f => f.groupId).filter(Boolean));
  const genres = [...new Set(shows.map(s => s.genre).filter(Boolean))].sort();
  const st = { when: params.when || 'all', genre: params.genre || '', following: params.following === '1' };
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
      <p class="tagline">By artists, for artists.</p>
      <p class="hero-sub" id="heroSub"></p>
      <form class="locbar" id="locForm" ${loc ? 'hidden' : ''}>
        <input name="q" placeholder="City or neighborhood" aria-label="City or neighborhood" value="${loc?.city && loc.city !== 'Your location' ? loc.city : ''}">
        <button class="btn">Search here</button>
        <button class="btn ghost" type="button" id="geo">Use my location</button>
      </form>
    </header>
    ${rmpBanner(shows)}
    <a class="btn tonightbtn" href="#/out"><span aria-hidden="true">✦</span> What to do tonight</a>
    <div id="forYou"></div>
    <div class="filters" role="group" aria-label="Filter shows">
      <div class="seg" role="radiogroup" aria-label="When">
        ${[['all', 'Any date'], ['week', 'Next 7 days'], ['weekend', 'This weekend']].map(([k, l]) => html`<button role="radio" aria-checked="${st.when === k}" data-when="${k}">${l}</button>`)}
      </div>
      <select id="radius" aria-label="Distance" ${loc ? '' : 'disabled'}>
        ${[10, 25, 50, 100, 0].map(r => html`<option value="${r}" ${(loc?.radius ?? 25) === r ? 'selected' : ''}>${r ? `Within ${r} mi` : 'Any distance'}</option>`)}
      </select>
      <select id="genre" aria-label="Genre"><option value="">All genres</option>${genres.map(g => html`<option ${g === st.genre ? 'selected' : ''}>${g}</option>`)}</select>
      ${ctx.user ? html`<label class="check"><input type="checkbox" id="fol" ${st.following ? 'checked' : ''}> Only who I follow</label>` : ''}
    </div>
    <div id="list"></div>
    <div id="spotBand"></div>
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
      if (st.following && !followed.has(s.artistId) && !followedGroups.has(s.hostGroup) && !(s.groups || []).some(g => followedGroups.has(g))) return false;
      if (loc && radius) { const m = distanceMiles(loc, s); if (m == null || m > radius) return false; }
      return true;
    });
    const sub = $('#heroSub');
    sub.textContent = list.length
      ? `${list.length} upcoming show${list.length === 1 ? '' : 's'}${loc && radius ? ` within ${radius} miles` : ''}${st.when === 'week' ? ' in the next 7 days' : st.when === 'weekend' ? ' this weekend' : ''}.`
      : '';
    $('#list').innerHTML = list.length
      ? String(stubList(list, { dist: s => loc ? distanceMiles(loc, s) : null, mine: s => s.artistId === ctx.user?.uid }))
      : String(empty(st.following ? 'No shows from artists or groups you follow match.' : 'No shows match.',
        html`<button class="btn ghost" id="widen">Show everything</button>`));
    $('#widen')?.addEventListener('click', () => { st.when = 'all'; st.genre = ''; st.following = false; if (loc) { loc.radius = 0; setLoc(loc); } home(ctx, {}); });
  };

  const useLoc = l => { loc = { ...l, radius: loc?.radius ?? 25 }; setLoc(loc); $('#cityBtn').textContent = loc.city; $('#locForm').hidden = true; $('#radius').disabled = false; draw(); };
  $('#cityBtn').onclick = () => { $('#locForm').hidden = !$('#locForm').hidden; if (!$('#locForm').hidden) $('#locForm input').focus(); };
  // picking a suggested city searches there right away
  cityAutocomplete($('#locForm [name=q]'), () => $('#locForm').requestSubmit());
  $('#locForm').onsubmit = e => {
    e.preventDefault();
    busy(e.submitter || $('#locForm .btn'), async () => {
      const g = await placeFrom(e.target.q);
      if (!g) throw new Error('Couldn’t find that place. Try a city name.');
      useLoc(g);
      // saved approximately (about a kilometer), as the Privacy Policy says
      if (ctx.user) ctx.api.saveUser({ city: g.city, lat: Math.round(g.lat * 100) / 100, lng: Math.round(g.lng * 100) / 100 }).catch(() => {});
    });
  };
  const saveApprox = g => { if (ctx.user && g?.lat != null) ctx.api.saveUser({ city: g.city || '', lat: Math.round(g.lat * 100) / 100, lng: Math.round(g.lng * 100) / 100 }).catch(() => {}); };
  $('#geo').onclick = e => busy(e.currentTarget, async () => { const g = await myLocation(); useLoc(g); saveApprox(g); });
  $$('[data-when]').forEach(b => b.onclick = () => { st.when = b.dataset.when; $$('[data-when]').forEach(x => x.setAttribute('aria-checked', String(x === b))); draw(); });
  $('#radius').onchange = e => { loc.radius = Number(e.target.value); setLoc(loc); draw(); if (ctx.user && loc.radius) ctx.api.saveUser({ radius: loc.radius }).catch(() => {}); };
  $('#genre').onchange = e => { st.genre = e.target.value; draw(); };
  $('#fol')?.addEventListener('change', e => { st.following = e.target.checked; draw(); });
  parallax($('.hero'));
  draw();
  forYou(ctx, $('#forYou'), shows, { followed, followedGroups, loc });
  spotBand(ctx, $('#spotBand'));
}

export async function show(ctx, params, id) {
  const s = await ctx.api.getShow(id);
  if (!s) throw new Error('This show doesn’t exist anymore.');
  const [artist, more, mine] = await Promise.all([ctx.api.getArtist(s.artistId), ctx.api.showsByArtist(s.artistId), ctx.api.myTickets()]);
  if (ctx.stale()) return;
  // sales tax: the seller's rate (the group's for a group show), added on top at checkout
  const tGroup = s.hostGroup ? await ctx.api.getGroup(s.hostGroup).catch(() => null) : null;
  const tPct = sellerTax(tGroup?.payoutsReady ? tGroup : artist, 'tickets');
  if (ctx.stale()) return;
  ctx.api.recordView(id);
  // an event coordinator's own Meta Pixel sees their event pages (and the sale, carried to the thank-you page)
  { const host = await ctx.api.getArtist(s.artistId).catch(() => null); if (ctx.stale()) return; if (host?.metaPixelId) addPixel(host.metaPixelId); }
  viewContent({ id, name: s.title, value: s.price || 0, type: 'product' });
  // waitlist holds count against what's left, except a hold for this person
  const left = showLeft(s, Date.now(), ctx.user?.uid || ''), hold = myHold(s, ctx.user?.uid);
  const past = toMs(s.startsAt) < Date.now() - 3 * 3600e3;
  const myT = mine.filter(t => t.showId === id && t.status !== 'refunded');
  // moved shows: tickets from before the move can be refunded until refundUntil
  const moved = !!s.rescheduledAt && s.status !== 'cancelled' && !past;
  const canRefund = moved && Date.now() < (s.refundUntil || 0) ? myT.filter(t => t.status === 'valid' && toMs(t.createdAt) <= s.rescheduledAt) : [];
  const own = ctx.user?.uid === s.artistId, canPics = own || ctx.isAdmin;
  // not announced yet: fans see when it will be, with a countdown
  if (!isAnnounced(s) && !own && !ctx.isAdmin) {
    ctx.main.innerHTML = String(html`<section class="page narrow soonpage"><p class="postedby">${hostName(s)}</p><h1 class="poster tight">Something’s coming</h1>
      <p class="lede">This show will be announced ${shortWhen(s.publishAt)}.</p><div class="countdown" id="cd" role="timer"></div>
      ${s.hostGroup ? '' : html`<p><span id="follow"></span></p><p class="small muted">Follow to see it in My stuff as soon as it’s out.</p>`}</section>`);
    liveCountdown($('#cd'), s.publishAt, () => ctx.go(`#/show/${id}?r=${Date.now()}`));
    if (artist && $('#follow')) followButton(ctx, artist, $('#follow'));
    return;
  }
  // ticket types, and whether tickets are on sale yet (presale, countdown)
  const tiers = tiersOf(s), custom = (s.tiers || []).length > 0, sale = saleState(s);
  const firstOpen = tiers.find(t => tierLeft(s, t) !== 0) || tiers[0];
  // a group's paid event sells only once the group's payout account is ready (its money never goes to a member)
  const waitingOnGroup = !!(s.hostGroup && s.price && !ctx.groupMap[s.hostGroup]?.payoutsReady);
  const allTypesOut = custom && tiers.every(t => tierLeft(s, t) === 0);
  const capLeft = s.maxPerPerson ? Math.max(0, s.maxPerPerson - myT.length) : MAX_TICKETS_PER_ORDER;
  const canBuy = !past && s.status !== 'cancelled' && left !== 0 && !allTypesOut && !waitingOnGroup && sale.state !== 'soon' && capLeft > 0;
  const maxQty0 = t => Math.max(1, Math.min(MAX_TICKETS_PER_ORDER, capLeft, left ?? 99, tierLeft(s, t) ?? 99));
  // pay at the door: walk-up price, and reservations paid at the door
  const door = custom ? firstOpen.doorPrice : doorPrice(s), reserve = !!s.payAtDoor && door > 0, advance = (custom ? firstOpen.price : s.price) > 0;
  // reservations paid at the door are one per person; when that's the only way in, the picker stops at 1
  const qtyFor = t => reserve && !advance ? 1 : maxQty0(t);
  const maxQty = qtyFor(firstOpen);
  const others = more.filter(x => x.id !== id && toMs(x.startsAt) > Date.now()).slice(0, 4);
  const loc = getLoc(ctx), dist = distanceMiles(loc, s);
  // early-bird: the price right now, and how it reads
  const pnow = t => priceNow(s, t);
  const priceLabel = t => { const p = pnow(t); return p.price ? (p.early ? html`${money(p.price)} <span class="chip early">Early bird</span> <s class="muted">${money(t.price)}</s>` : money(p.price)) : 'Free'; };
  const earlyTiers = tiers.filter(t => pnow(t).early);
  const anyPaid = tiers.some(t => t.price > 0) || (reserve && door > 0);

  ctx.main.innerHTML = String(html`<article class="page showpage">
    <div class="bigstub"><span class="sheen" aria-hidden="true"></span>
      <div class="tear big" aria-hidden="true"><span class="tday">${fmt.day(s.startsAt)}</span><span class="tnum">${fmt.dnum(s.startsAt)}</span><span class="tmon">${fmt.mon(s.startsAt)}</span></div>
      <div class="bigbody">
        ${s.hostGroup ? html`<a class="sartist" href="${hostHref(s)}">${hostName(s)}</a><span class="postedby">Group event</span>`
          : s.hostKind === 'organizer' ? html`<span class="postedby">Presented by</span> <a class="sartist" href="#/coordinator/${s.artistId}">${s.artistName}</a>${groupBadges(s.groups, ctx, s.artistName, true)}`
          : html`<a class="sartist" href="#/artist/${s.artistId}">${s.artistName}</a>${rmpBadge(s.artistName)}${groupBadges(s.groups, ctx, s.artistName, true)}`}
        <h1 class="poster tight">${s.title}</h1>
        ${s.tourId ? html`<p class="tourtag"><a href="#/tour/${s.tourId}">Part of ${s.tourName || 'a tour'}: see every date</a></p>` : ''}
        <div id="passBanner"></div>
        ${s.status === 'cancelled' ? html`<p class="alert">This show was cancelled. Anyone with a paid ticket was refunded.</p>` : ''}
        ${s.private ? html`<p class="privnote">${own ? 'Private show: it’s off the listings, so only people you send the link to can find it.' : 'Private show. You’re here because someone sent you the link.'}</p>` : ''}
        ${moved ? html`<div class="alert moved" id="movedNote"><b>New date.</b> This show moved from ${fmt.date(s.rescheduledFrom)}, ${fmt.time(s.rescheduledFrom)}. ${s.rescheduleNote || ''}
          ${canRefund.length ? html`<span class="row"><span>Tickets still work for the new date. Can’t make it? Get a refund until ${shortWhen(s.refundUntil)}.</span><button class="btn ghost sm" id="mvRefund">Get a refund</button></span>` : myT.length ? html`<span>Tickets still work for the new date.</span>` : ''}</div>` : ''}
        <dl class="facts">
          <div><dt>When</dt><dd>${fmt.date(s.startsAt)}${new Date(toMs(s.startsAt)).getFullYear() !== new Date().getFullYear() ? `, ${new Date(toMs(s.startsAt)).getFullYear()}` : ''}<br>${fmt.time(s.startsAt)}</dd></div>
          <div class="fwhere"><dt>Where</dt><dd><a href="${mapsLink(s)}" target="_blank" rel="noopener">${s.venue}</a>${s.address ? html` <span class="muted">${s.address}</span>` : ''}
            <span class="factlinks small"><a id="venueLink" hidden>Venue page</a>${s.city && placeSlug(s.city) ? html`<a href="#/city/${placeSlug(s.city)}">More in ${s.city}</a>` : ''}${dist != null ? html`<span class="muted">${fmt.miles(dist)} away</span>` : ''}</span></dd></div>
          <div><dt>Ages</dt><dd>${s.ages ? html`${agesBadge(s.ages)} <span class="muted">Bring ID</span>` : 'All ages'}</dd></div>
          <div><dt>Tickets</dt><dd>${custom ? html`${tiers.map(t => html`${t.name}: ${priceLabel(t)}${tierLeft(s, t) === 0 ? ' (sold out)' : ''}<br>`)}${left != null ? html`<span class="muted">${left ? `${left} of ${s.capacity} left` : 'Sold out'}</span>` : ''}` : html`${advance ? html`${priceLabel(tiers[0])}${s.doorPrice && s.doorPrice !== s.price ? ' in advance' : ' each'}` : reserve ? '' : 'Free with RSVP'}${s.doorPrice && s.doorPrice !== s.price ? html`${advance ? html`<br>` : ''}${money(s.doorPrice)} at the door` : ''}${reserve ? html`<br><span class="muted">Reserve now, pay at the door</span>` : ''}${left != null ? html`<br><span class="muted">${left ? `${left} of ${s.capacity} left` : 'Sold out'}</span>` : ''}`}${s.maxPerPerson ? html`<br><span class="muted">Limit ${s.maxPerPerson} per person</span>` : ''}</dd></div>
        </dl>
      </div>
    </div>
    <div class="cols">
      <div>
        ${s.photoURL ? html`<button class="showflyer" id="flyerBtn" aria-label="View the flyer full size"><img src="${s.photoURL}" alt="Flyer for ${s.title}" loading="lazy"></button>` : ''}
        ${s.desc ? html`<p class="prose" data-noi18n>${s.desc}</p>` : ''}
        ${setTimesBlock(s)}
        <section class="lineup" id="lineup" aria-label="Artists performing"></section>
        ${past ? '' : html`<div id="venueInfo"></div>`}
        ${sponsorStrip({ ...s, id })}
        <div id="plans"></div>
        <div id="rides"></div>
        <section class="hypebox" id="hypewall" aria-label="Hype wall"></section>
        <section class="gallery" id="gallery" aria-label="Pictures from this event"></section>
        <div id="tablesBox"></div>
        <div id="vendorsBox"></div>
        <div id="perksBox"></div>
        <section class="reviewsbox" id="reviews" aria-label="Reviews"></section>
        <div class="row actrow">
          <button class="btn ghost" id="shareShow">Share</button>
          ${!past && s.status !== 'cancelled' && !myT.length && !own ? html`<span id="keen"></span>` : ''}
          ${!past && s.status !== 'cancelled' ? html`<button class="btn ghost" id="inviteBtn">Invite friends</button>` : ''}
          ${!past && s.status !== 'cancelled' ? html`<button class="btn ghost" id="calBtn">Add to calendar</button>` : ''}
          ${past && s.status !== 'cancelled' ? html`<a class="btn" href="#/recap/${id}">See the recap</a>` : ''}
          ${s.hostGroup ? html`<a class="btn ghost" href="${hostHref(s)}">More from ${hostName(s)}</a>` : own ? '' : html`<span id="follow"></span>`}
          ${canPics && !own ? html`<button class="btn" id="picsBtn">Add pictures</button>` : ''}
          ${own ? html`<a class="btn ghost" href="#/dash?tab=shows&edit=${id}">Edit</a>${!past && s.status !== 'cancelled' ? html`<button class="btn ghost" type="button" id="moveBtn">Move date</button>` : ''}${!past && s.status !== 'cancelled' ? html`<a class="btn ghost" href="#/tables/${id}">Tables</a>` : ''}<a class="btn ghost" href="#/dash?tab=checkin&show=${id}">Check-in</a>` : ''}
        </div>
        ${s.hostGroup ? '' : (() => { const sp = spotifyInfo(artist?.spotify); return sp ? html`<h2 class="h2">Hear ${s.artistName} before the show</h2>${spotifyPlayer(sp, `${s.artistName} on Spotify`) || html`<a class="btn ghost" href="${sp.url}" target="_blank" rel="noopener">Listen on Spotify</a>`}` : ''; })()}
        ${others.length && !s.hostGroup ? html`<h2 class="h2">More from ${s.artistName}</h2><ul class="plain">${others.map(o => html`<li><a href="#/show/${o.id}">${fmt.date(o.startsAt)}: ${o.title}</a> <span class="muted">at ${o.venue}</span></li>`)}</ul>` : ''}
      </div>
      <aside class="buybox" aria-label="Tickets">
        ${myT.length ? html`<div class="have"><p>You have ${myT.length} ticket${myT.length > 1 ? 's' : ''}.</p>${!past ? html`<a class="btn" href="#/tonight?show=${id}">Show my ticket${myT.length > 1 ? 's' : ''}</a>` : ''}</div>` : ''}
        <div id="invBanner"></div>
        ${!past && s.status !== 'cancelled' ? (sale.state === 'soon' ? html`<div class="salecd"><p class="lbl">${sale.presaleAt ? 'Presale starts in' : 'Tickets on sale in'}</p><div class="countdown" id="cd" role="timer"></div><p class="small muted">${shortWhen(sale.at)}${sale.presaleAt ? html`<br>${s.presaleMode === 'code' ? 'For people with the presale code.' : s.presaleMode === 'passport' ? html`For regulars with ${PASSPORT_PRESALE}+ <a href="#/me?tab=passport">passport stamps</a>.` : `For people who follow ${hostName(s)}.`} General sale ${shortWhen(sale.onSaleAt)}.` : ''}</p></div>`
          : sale.state === 'presale' ? html`<div class="salecd presale"><p class="lbl">Presale now. General sale in</p><div class="countdown" id="cd" role="timer"></div><p class="small muted">${sale.mode === 'code' ? 'Enter the presale code to buy now.' : sale.mode === 'passport' ? html`For regulars with ${PASSPORT_PRESALE}+ <a href="#/me?tab=passport">passport stamps</a>.` : `For people who follow ${hostName(s)}.`}</p></div>`
          : html`<div class="salecd quiet"><p class="lbl">Starts in</p><div class="countdown sm" id="cd" role="timer"></div></div>`) : ''}
        ${hold && canBuy ? html`<p class="alert good">A spot opened up for you. ${hold.qty > 1 ? `${hold.qty} tickets are` : 'A ticket is'} held until ${fmt.time(hold.until)}.</p>` : ''}
        ${s.ages && canBuy ? html`<p class="agenote">${agesBadge(s.ages)} Photo ID needed at the door.</p>` : ''}
        ${canBuy ? html`<form id="buy">
            ${custom ? html`<fieldset class="tierpick"><legend class="lbl">Ticket type</legend>${tiers.map(t => { const tl = tierLeft(s, t); return html`<label class="tieropt ${tl === 0 ? 'out' : ''}"><input type="radio" name="tier" value="${t.id}" ${t.id === firstOpen.id ? 'checked' : ''} ${tl === 0 ? 'disabled' : ''}>
              <span class="tiername"><b>${t.name}</b>${t.desc ? html`<span class="small muted">${t.desc}</span>` : ''}</span><span class="tierprice">${pnow(t).price ? money(pnow(t).price) : 'Free'}${pnow(t).early ? html`<span class="small early">Early bird</span>` : ''}${tl === 0 ? html`<span class="small">Sold out</span>` : tl != null && tl <= 20 ? html`<span class="small">${tl} left</span>` : ''}</span></label>`; })}</fieldset>` : ''}
            ${s.locked && !own ? html`<label class="field"><span class="lbl">Password</span><input name="password" required autocomplete="off" placeholder="From the person who invited you"></label>` : ''}
            ${sale.state === 'presale' && sale.mode === 'code' ? html`<label class="field"><span class="lbl">Presale code</span><input name="presaleCode" required autocapitalize="characters" spellcheck="false" autocomplete="off"></label>` : ''}
            <label class="field" ${maxQty === 1 && reserve && !advance ? 'hidden' : ''}><span class="lbl">How many</span>
              <select name="qty">${Array.from({ length: maxQty }, (_, i) => html`<option>${i + 1}</option>`)}</select></label>
            ${earlyTiers.length ? html`<p class="small earlynote">Early-bird price${earlyTiers.length > 1 ? 's' : ''} now${(() => { const n = earlyTiers.map(t => earlyLeft(s, t)).filter(x => x != null); return n.length ? `, ${Math.min(...n)} left` : ''; })()}${toMs(s.earlyUntil) ? `, until ${shortWhen(s.earlyUntil)}` : ''}.</p>` : ''}
            ${anyPaid ? html`<details class="promobox" id="promoBox"><summary>Have a promo code?</summary>
              <div class="row"><input name="promoCode" autocapitalize="characters" spellcheck="false" autocomplete="off" aria-label="Promo code" maxlength="30"><button type="button" class="btn ghost sm" id="applyPromo">Apply</button></div>
              <p class="small" id="promoMsg" aria-live="polite"></p></details>` : ''}
            ${s.pwyc && (advance || !reserve) ? html`<label class="field pwyc"><span class="lbl">Pay what you can</span>
              <span class="moneyin"><span aria-hidden="true">$</span><input name="pay" type="number" inputmode="decimal" min="0" max="500" step="0.01" placeholder="${(pnow(firstOpen).price / 100).toFixed(0)}" aria-describedby="pwycHint"></span>
              <span class="hint" id="pwycHint"></span></label>` : ''}
            ${(advance || !reserve) && !s.noTransfers ? html`<div class="giftbox"><label class="check"><input type="checkbox" name="isGift" id="isGift"> This is a gift</label>
              <div id="giftFields" hidden>
                <label class="field"><span class="lbl">Their email (optional)</span><input name="giftEmail" type="email" maxlength="200" autocomplete="off" placeholder="friend@example.com">
                  <span class="hint">If you add it, only someone signed in with that email can claim it.</span></label>
                <label class="field"><span class="lbl">Note (optional)</span><input name="giftNote" maxlength="140" autocomplete="off" placeholder="Happy birthday. See you up front."></label>
                <p class="hint">After you pay, you get a link for each ticket to send them. The tickets stay yours until they claim them.</p>
              </div></div>` : ''}
            ${advance || !reserve ? html`<div class="credbox" id="credBox" hidden><label class="check"><input type="checkbox" name="useCredit" checked> Use my Nightdrive credit</label><span class="hint" id="credHint" aria-live="polite"></span></div>` : ''}
            ${advance || !reserve ? html`<p class="total" id="total">${advance ? money(pnow(firstOpen).price) : 'Free'}</p><p class="dealnote" id="dealNote" hidden></p><p class="stepnote" id="stepNote" hidden></p>
            <button class="btn wide" name="how" value="buy">${advance ? 'Buy tickets' : 'Get free tickets'}</button>` : ''}
            ${reserve ? html`<button class="btn ${advance ? 'ghost' : ''} wide" name="how" value="door" id="reserveBtn">Reserve 1, pay ${money(door)} at the door</button>
              <p class="small muted center">Pay cash or card when you arrive. One reservation per person${advance ? '; buy extras now' : ''}.</p>` : ''}
            <p class="small muted center agree">By ${advance ? 'buying' : 'getting tickets'}, you agree to the <a href="#/terms">Terms of Use</a>.</p>
          </form>`
        : html`<p class="muted">${past ? 'This show already happened.' : s.status === 'cancelled' ? 'Tickets aren’t available.' : waitingOnGroup ? `Tickets go on sale soon. ${hostName(s)} is finishing its payout setup.` : sale.state === 'soon' ? 'Check back when the countdown ends.' : capLeft <= 0 ? `You have the most tickets allowed per person (${s.maxPerPerson}).` : 'Sold out.'}</p>
          ${!past && s.status !== 'cancelled' && !waitingOnGroup && sale.state !== 'soon' && capLeft > 0 && s.waitlist !== false ? html`<div id="wait" class="waitbox"></div>` : ''}`}
        <div id="going" class="buygoing"></div>
        <div id="gives" class="buygives"></div>
      </aside>
    </div>
    ${canBuy ? html`<div class="buybar" id="buybar" hidden><span class="bb-what"><b id="bbPrice"></b><span>${s.title}</span></span><button class="btn" type="button" id="bbGo">${advance ? 'Get tickets' : 'Get free tickets'}</button></div>` : ''}
  </article>`);

  $('#shareShow').onclick = () => shareShow({ ...s, id });
  lineup(ctx, s, own && !past && s.status !== 'cancelled');
  const started = toMs(s.startsAt) <= Date.now(), fanPics = !canPics && myT.length > 0 && started && s.status !== 'cancelled' && Date.now() < toMs(s.startsAt) + 30 * 86400e3;
  gallery(ctx, s, canPics, fanPics).then(() => {
    if (params.pics) $('#gallery')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  $('#picsBtn')?.addEventListener('click', () => { const i = $('#addPics'); if (i) i.click(); else $('#gallery')?.scrollIntoView({ behavior: 'smooth' }); });
  $('#flyerBtn')?.addEventListener('click', () => modal(html`<img class="flyerbig" src="${s.photoURL}" alt="Flyer for ${s.title}"><div class="row end"><button class="btn ghost" data-close>Close</button></div>`, { wide: true }));
  if (artist && $('#follow')) followButton(ctx, artist, $('#follow'));
  if ($('#cd')) liveCountdown($('#cd'), sale.state === 'soon' ? sale.at : sale.state === 'presale' ? sale.until : s.startsAt, () => sale.state !== 'open' && ctx.go(`#/show/${id}?r=${Date.now()}`));
  giveawayCards(ctx, $('#gives'), { field: 'showId', id });
  if ($('#wait')) waitBox(ctx, $('#wait'), { ...s, id });
  goingBox(ctx, $('#going'), { ...s, id }, myT.length > 0);
  rideBox(ctx, $('#rides'), { ...s, id }, { hasTickets: myT.length > 0 });
  plansBox(ctx, $('#plans'), { ...s, id }, { hasTickets: myT.length > 0 });
  hypeWall(ctx, $('#hypewall'), { ...s, id }, { canPost: myT.length > 0, own });
  linkVenue(ctx, $('#venueLink'), s, $('#venueInfo'));
  trackSponsorView({ ...s, id });
  inviteBanner(ctx, $('#invBanner'), { ...s, id });
  interestedButton(ctx, $('#keen'), { ...s, id });
  $('#inviteBtn')?.addEventListener('click', e => busy(e.currentTarget, () => inviteFriendsFlow(ctx, { ...s, id })));
  $('#calBtn')?.addEventListener('click', () => cal.addShow({ ...s, id }));
  if (!past && s.status !== 'cancelled') import('./perks.js').then(m => m.showSection(ctx, $('#perksBox'), { ...s, id })).catch(() => {});
  if (!past) Promise.all([import('./vendors.js'), ctx.api.vendorCall(id)]).then(([m, call]) => { const box = $('#vendorsBox'); if (box && call) box.innerHTML = String(m.showSection({ ...s, id }, call)); }).catch(() => {});
  if (!past && s.status !== 'cancelled' && (s.tables || []).length) import('./tables.js').then(m => m.showSection(ctx, $('#tablesBox'), s, id)).catch(() => {});
  if (!past && s.status !== 'cancelled') import('./passes.js').then(m => m.showBanner(ctx, $('#passBanner'), id)).catch(() => {});
  // the host moves the date: everyone with a ticket is told and can get a refund
  const moveFlow = () => {
    const d0 = new Date(toMs(s.startsAt)), pad = n => String(n).padStart(2, '0');
    const d = modal(html`<form class="stack" id="mvF"><h2 class="h2 flush">Move ${s.title}</h2>
      <p class="muted">Now ${fmt.date(s.startsAt)}, ${fmt.time(s.startsAt)}.</p>
      <div class="grid2"><label class="field"><span class="lbl">New date</span><input name="date" type="date" required min="${fmt.ymd(Date.now())}" value="${fmt.ymd(d0)}"></label>
        <label class="field"><span class="lbl">Start time</span><input name="time" type="time" required value="${pad(d0.getHours())}:${pad(d0.getMinutes())}"></label></div>
      <label class="field"><span class="lbl">Note to ticket holders (optional)</span><textarea name="note" rows="2" maxlength="300" placeholder="The venue had a power outage. Same lineup, same doors."></textarea></label>
      <p class="hint">${s.sold ? `${s.sold} ticket${s.sold === 1 ? '' : 's'} sold. Everyone with one gets a notification, and their tickets work for the new date. ` : ''}Anyone who already has a ticket can get a full refund on this page for 14 days, or until an hour before the new start if that’s sooner. Refunds come out of your payouts.</p>
      <div class="row end"><button class="btn ghost" type="button" data-close>Keep the date</button><button class="btn">Move the show</button></div></form>`);
    $('#mvF', d).onsubmit = e => {
      e.preventDefault();
      busy(e.submitter, async () => {
        const f = e.target, at = new Date(`${f.date.value}T${f.time.value}`).getTime();
        const r = await ctx.api.rescheduleShow(id, at, f.note.value.trim());
        d.close(); toast(`Moved to ${shortWhen(r.startsAt)}.${r.told ? ` ${r.told} ticket holder${r.told === 1 ? ' was' : 's were'} told.` : ''}`, 'good');
        ctx.go(`#/show/${id}?r=${Date.now()}`);
      });
    };
  };
  $('#moveBtn')?.addEventListener('click', moveFlow);
  if (params.move && own && $('#moveBtn')) moveFlow();
  // a ticket holder who can't make the new date
  $('#mvRefund')?.addEventListener('click', () => {
    const amt = t => (t.paymentIntent || t.creditSpend) && t.price ? t.price + (t.tax || 0) : 0;
    const d = modal(html`<form class="stack" id="rfF"><h2 class="h2 flush">Refund after the date change</h2>
      <p class="muted">Pick the tickets you can’t use. Paid tickets go back to the card you used, usually within 5 to 10 days. Any part paid with Nightdrive credit comes back as credit right away. This can’t be undone.</p>
      <ul class="plain">${canRefund.map(t => html`<li><label class="check"><input type="checkbox" name="c" value="${t.code}" checked> <code>${t.code}</code> ${t.tierName || ''} <span class="muted">${amt(t) ? money(amt(t)) : 'free'}</span></label></li>`)}</ul>
      <div class="row end"><button class="btn ghost" type="button" data-close>Keep my tickets</button><button class="btn danger">Refund</button></div></form>`);
    $('#rfF', d).onsubmit = e => {
      e.preventDefault();
      const codes = [...e.target.querySelectorAll('[name=c]:checked')].map(x => x.value);
      if (!codes.length) return toast('Pick at least one ticket.');
      busy(e.submitter, async () => {
        let total = 0;
        for (const c of codes) total += (await ctx.api.refundMoved(c)).refunded;
        d.close(); toast(`${codes.length} ticket${codes.length === 1 ? '' : 's'} refunded${total ? `: ${money(total)} back to your card` : ''}.`, 'good');
        ctx.go(`#/show/${id}?r=${Date.now()}`);
      });
    };
  });
  showReviews(ctx, $('#reviews'), { ...s, id }, myT).then(() => { if (params.review) $('#reviews')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  const form = $('#buy');
  if (form) {
    const pick = () => custom ? tiers.find(t => t.id === form.tier.value) || firstOpen : firstOpen;
    let promo = null; // { code, label, type, amount } once a code checks out
    let credit = 0; // the buyer's Nightdrive credit, once loaded
    const redraw = () => {
      const t = pick(), max = qtyFor(t), q = Math.min(Number(form.qty.value), max);
      if (form.qty.options.length !== max) form.qty.innerHTML = Array.from({ length: max }, (_, i) => `<option${i + 1 === q ? ' selected' : ''}>${i + 1}</option>`).join('');
      const n = Number(form.qty.value), base = priceNow(s, t, Date.now(), n).price, min = promo ? applyPromo(base, promo) : applyDeal(base, s, n), dp = applyPromo(custom ? t.doorPrice : door, promo);
      // a group deal (not with a promo code) and the next price step
      const deal = dealOf(s), ns = nextStep(s, t);
      if ($('#dealNote')) { $('#dealNote').hidden = !deal || !!promo || !base; if (deal) $('#dealNote').textContent = n >= deal.qty ? `Group deal: ${deal.pct}% off each ticket.` : `Buy ${deal.qty} or more in one order and save ${deal.pct}% on each.`; }
      if ($('#stepNote')) { const soon = ns && (ns.left <= 25 || ns.left <= ns.at * 0.2); $('#stepNote').hidden = !soon; if (soon) $('#stepNote').textContent = `Price goes up to ${money(ns.price)} after ${ns.left} more ticket${ns.left === 1 ? '' : 's'}.`; }
      const pay = payCents(), unit = pay != null && pay >= min ? pay : min;
      if ($('#pwycHint')) { $('#pwycHint').textContent = pay != null && pay < min ? `The minimum is ${money(min)} a ticket.` : `The minimum is ${min ? money(min) : '$0'} a ticket. Paying more goes to the people putting on the show.`; $('#pwycHint').classList.toggle('bad', pay != null && pay < min); form.pay.placeholder = (min / 100).toFixed(min % 100 ? 2 : 0); }
      if ($('#total')) $('#total').innerHTML = unit ? `${unit < base ? `<s class="muted">${money(base * n)}</s> ` : ''}${money(unit * n)}${tPct ? ` <span class="taxnote">+ ${money(taxOn(unit, tPct) * n)} tax</span>` : ''}` : 'Free';
      // Nightdrive credit: how much of this order it pays
      const grand = unit * n + taxOn(unit, tPct) * n, cs = credit && grand ? creditSplit(grand, credit) : null, useCr = !!cs?.credit && form.useCredit?.checked;
      if ($('#credBox')) { $('#credBox').hidden = !cs?.credit; if (cs?.credit) $('#credHint').textContent = `You have ${money(credit)}. ${cs.card ? `It pays ${money(cs.credit)}; ${money(cs.card)} goes on your card.` : `It pays for all of this order.`}`; }
      const gift = form.isGift?.checked, btn = form.querySelector('button[value=buy]');
      if (btn) btn.textContent = gift ? (unit ? `Buy as a gift` : 'Get free tickets as a gift') : unit ? (useCr && !cs.card ? 'Get tickets with credit' : 'Buy tickets') : 'Get free tickets';
      if ($('#reserveBtn')) $('#reserveBtn').hidden = !!gift;
      if ($('#reserveBtn')) $('#reserveBtn').textContent = dp ? `Reserve 1, pay ${money(dp + taxOn(dp, tPct))} at the door${tPct ? ' with tax' : ''}` : 'Reserve for free';
    };
    const payCents = () => { const v = form.pay?.value.trim(); if (!v) return null; const n = Math.round(parseFloat(v) * 100); return Number.isFinite(n) ? n : null; };
    form.pay?.addEventListener('input', redraw);
    form.isGift?.addEventListener('change', () => { $('#giftFields').hidden = !form.isGift.checked; redraw(); });
    form.qty.onchange = redraw;
    // phones: a ticket bar while the ticket form is off screen
    const bar = $('#buybar');
    if (bar && 'IntersectionObserver' in window) {
      const io = new IntersectionObserver(([e]) => { bar.hidden = e.isIntersecting || !document.body.contains(form); if (!bar.hidden) $('#bbPrice').textContent = $('#total')?.textContent || 'Tickets'; if (!document.body.contains(form)) io.disconnect(); }, { rootMargin: '0px 0px -40px 0px' });
      io.observe(form);
      $('#bbGo').onclick = () => { form.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' }); setTimeout(() => form.querySelector('select,input,button')?.focus({ preventScroll: true }), 400); };
    }
    form.querySelectorAll('[name=tier]').forEach(r => r.onchange = redraw);
    form.useCredit?.addEventListener('change', redraw);
    redraw();
    if (ctx.user && $('#credBox')) ctx.api.myCredit().then(c => { if (form.isConnected) { credit = c.balance || 0; redraw(); } }).catch(() => {});
    const msg = (t, bad) => { const m = $('#promoMsg'); m.textContent = t; m.className = `small ${bad ? 'bad' : 'good'}`; };
    $('#applyPromo')?.addEventListener('click', e => {
      if (!form.promoCode.value.trim()) { promo = null; redraw(); return msg('Enter a code.', true); }
      if (!ctx.requireUser()) return;
      busy(e.currentTarget, async () => {
        try {
          const r = await ctx.api.promoQuote({ showId: id, promoCode: form.promoCode.value, qty: Number(form.qty.value), ...(custom ? { tier: pick().id } : {}) });
          promo = r; form.promoCode.value = r.code; msg(`${r.code}: ${r.label}`); redraw();
        } catch (err) { promo = null; redraw(); msg(err.message, true); }
      });
    });
    form.promoCode?.addEventListener('input', () => { if (promo && form.promoCode.value.trim().toUpperCase() !== promo.code) { promo = null; msg(''); redraw(); } });
    form.onsubmit = e => {
      e.preventDefault();
      if (!ctx.requireUser()) return;
      busy(e.submitter, async () => {
        const atDoor = e.submitter?.value === 'door';
        const gift = !atDoor && form.isGift?.checked ? { email: form.giftEmail.value.trim(), note: form.giftNote.value.trim() } : null;
        const pay = !atDoor ? payCents() : null;
        const r = await ctx.api.checkout({ kind: 'ticket', showId: id, qty: atDoor ? 1 : Number(form.qty.value), ...(custom ? { tier: pick().id } : {}), ...(form.presaleCode ? { presaleCode: form.presaleCode.value.trim() } : {}), ...(form.password ? { password: form.password.value.trim() } : {}), ...(sourceFor(id) ? { src: sourceFor(id) } : {}), ...(promo ? { promoCode: promo.code } : {}), ...(atDoor ? { payAtDoor: true } : {}), ...(pay != null ? { pay } : {}), ...(gift ? { gift } : {}), ...(refFor({ ...s, id }) ? { ref: refFor({ ...s, id }) } : {}), ...(!atDoor && credit && form.useCredit?.checked && !$('#credBox').hidden ? { useCredit: true } : {}) });
        if (r.credit && r.codes && gift) ctx.go(`#/paid?kind=ticket&id=${id}&gift=1`);
        else if (r.credit && r.codes) { toast(`Paid with credit. ${r.codes.length} ticket${r.codes.length > 1 ? 's' : ''} saved to My stuff.`, 'good'); ctx.go('#/me?tab=tickets'); }
        else if (r.free && gift) ctx.go(`#/paid?kind=ticket&id=${id}&gift=1`);
        else if (r.reserved) { toast(`Reserved. Pay ${money(r.due + (r.dueTax || 0))} at the door${r.dueTax ? ` (with tax)` : ``}; your ticket${r.codes.length > 1 ? 's are' : ' is'} in My stuff.`, 'good'); ctx.go('#/me?tab=tickets'); }
        else if (r.free) { toast(`You’re on the list. ${r.codes.length} ticket${r.codes.length > 1 ? 's' : ''} saved to My stuff.`, 'good'); ctx.go('#/me?tab=tickets'); }
        else location.href = r.url;
      });
    };
  }
}

// ---------- event pictures ----------
const MAX_PHOTOS = 30, FAN_PHOTOS = 6;
export async function photoDataUrl(file) {
  const { shrinkImage } = await import('../ui.js');
  for (const max of [1400, 1100, 860, 680]) {
    const blob = await shrinkImage(file, max, 0.8);
    const url = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(new Error('Couldn’t read that picture.')); r.readAsDataURL(blob); });
    if (url.length <= 340000) return url;
  }
  throw new Error(`${file.name} is too detailed to store. Try a smaller picture.`);
}

// "For you": up to four upcoming shows picked from who you follow, where your friends are going, artists
// you've seen before and the genres they play. Each says why it's there.
async function forYou(ctx, box, shows, { followed, followedGroups, loc }) {
  if (!box || !ctx.user) return;
  const [tickets, friends] = await Promise.all([ctx.api.myTickets().catch(() => []), ctx.api.friendsGoingAll().catch(() => [])]);
  if (ctx.stale() || !box.isConnected) return;
  const have = new Set(tickets.filter(t => t.status !== 'refunded').map(t => t.showId));
  const seen = new Map(tickets.map(t => [t.artistId, t.artistName]));
  const likedGenres = new Set(shows.filter(s => seen.has(s.artistId) || followed.has(s.artistId)).map(s => s.genre).filter(Boolean));
  const radius = loc ? Number(loc.radius ?? 25) : 0;
  const picks = shows.filter(s => !have.has(s.id) && s.artistId !== ctx.user.uid && s.status !== 'cancelled' && toMs(s.startsAt) > Date.now()
      && !(loc && radius && (distanceMiles(loc, s) ?? 1e9) > radius))
    .map(s => {
      const fr = friends.filter(g => g.showId === s.id), going = fr.filter(g => g.status !== 'interested');
      const followsHost = followed.has(s.artistId) || followedGroups.has(s.hostGroup) || (s.groups || []).some(g => followedGroups.has(g));
      const reasons = [];
      let score = 0;
      if (going.length) { score += 4 + going.length; reasons.push(`${going[0].name}${going.length > 1 ? ` and ${going.length - 1} more` : ''} ${going.length > 1 ? 'are' : 'is'} going`); }
      else if (fr.length) { score += 3; reasons.push(`${fr[0].name} is interested`); }
      if (followsHost) { score += 5; reasons.push(`You follow ${hostName(s)}`); }
      else if (seen.has(s.artistId)) { score += 3; reasons.push(`You’ve seen ${s.artistName} before`); }
      if (s.genre && likedGenres.has(s.genre)) { score += 1; if (!reasons.length) reasons.push(`More ${s.genre}`); }
      return { s, score, why: reasons[0] };
    })
    .filter(p => p.score > 0).sort((a, b) => b.score - a.score || toMs(a.s.startsAt) - toMs(b.s.startsAt)).slice(0, 4);
  if (!picks.length) return;
  box.innerHTML = String(html`<section class="foryou" aria-labelledby="fyH"><h2 class="h2" id="fyH">For you</h2>
    <ul class="fylist">${picks.map(({ s, why }) => html`<li><a class="fycard" href="#/show/${s.id}">
      <span class="fydate"><b>${fmt.dnum(s.startsAt)}</b>${fmt.mon(s.startsAt)}</span>
      <span class="fybody"><span class="fywhy">${why}</span><span class="fytitle">${s.title}</span><span class="small muted">${hostName(s)}, ${fmt.day(s.startsAt)} at ${s.venue}</span></span>
    </a></li>`)}</ul></section>`);
}

// Sold out: join the waitlist, or see where you stand.
async function waitBox(ctx, box, s) {
  const spot = ctx.user ? await ctx.api.myWaitSpot(s.id).catch(() => null) : null;
  const n = s.waitCount || 0;
  if (spot && spot.status === 'waiting') {
    box.innerHTML = String(html`<p><b>You’re on the waitlist</b> for ${spot.qty} ticket${spot.qty > 1 ? 's' : ''}.</p>
      <p class="small muted">If tickets free up, the host can offer you a spot. You’ll get a notification and see it here.</p>
      <button class="btn ghost sm" id="leaveWait">Leave the waitlist</button>`);
    $('#leaveWait', box).onclick = e => busy(e.target, async () => { await ctx.api.leaveWaitlist(s.id); toast('You left the waitlist.'); waitBox(ctx, box, { ...s, waitCount: Math.max(0, n - 1) }); });
    return;
  }
  box.innerHTML = String(html`<p><b>Join the waitlist</b>${n ? html` <span class="muted">${n} waiting</span>` : ''}</p>
    <form class="row" id="waitForm"><label class="field sm"><span class="lbl">Tickets</span><select name="qty">${Array.from({ length: WAITLIST_MAX_QTY }, (_, i) => html`<option>${i + 1}</option>`)}</select></label>
    <button class="btn">Join</button></form>
    <p class="small muted">${spot?.status === 'expired' ? 'The spot held for you ran out. You can join again.' : 'If a spot opens, it’s held for you for a few hours.'}</p>`);
  $('#waitForm', box).onsubmit = e => {
    e.preventDefault();
    if (!ctx.requireUser()) return;
    busy(e.submitter, async () => { await ctx.api.joinWaitlist(s.id, Number(e.target.qty.value)); toast('You’re on the waitlist.', 'good'); waitBox(ctx, box, { ...s, waitCount: n + 1 }); });
  };
}

async function gallery(ctx, show, own, fan = false) {
  const box = $('#gallery');
  if (!box) return;
  let photos = [], queue = [];
  try { photos = await ctx.api.listShowPhotos(show.id); } catch { photos = []; }
  if (own || fan) try { queue = await ctx.api.photoQueue(show.id, own); } catch { queue = []; }
  if (ctx.stale()) return;
  const credit = p => p.fanName ? `Photo by ${p.fanName}` : '';
  const mineCount = () => queue.length + photos.filter(p => p.fanId === ctx.user?.uid).length;
  const paint = () => {
    if (!photos.length && !own && !fan) { box.innerHTML = ''; return; }
    const canAdd = own ? photos.length < MAX_PHOTOS : fan && mineCount() < FAN_PHOTOS;
    box.innerHTML = String(html`<div class="gal-head"><h2 class="h2">Pictures</h2>
        ${canAdd ? html`<label class="btn ghost sm">${own ? 'Add pictures' : 'Add your pictures'}<input type="file" accept="image/*" multiple hidden id="addPics"></label>` : ''}</div>
      ${own && queue.length ? html`<div class="galq"><p class="lbl">From fans, waiting for your OK (${queue.length})</p>
        <ul class="gal">${queue.map((p, i) => html`<li><img src="${p.photo}" alt="${p.caption || `Picture from ${p.name}`}" loading="lazy" decoding="async">
          <span class="galby">${p.name}${p.caption ? html`: ${p.caption}` : ''}</span>
          <span class="galacts"><button class="btn sm" data-ok="${p.id}" aria-label="Approve picture ${i + 1} from ${p.name}">Approve</button><button class="btn ghost sm" data-no="${p.id}" aria-label="Remove picture ${i + 1} from ${p.name}">Remove</button></span></li>`)}</ul>
        <p class="hint">Approved pictures go on this page with the fan’s name. Removed ones are deleted.</p></div>` : ''}
      ${fan && queue.length ? html`<p class="note">${queue.length === 1 ? '1 of your pictures is' : `${queue.length} of your pictures are`} waiting for the host to approve.</p>` : ''}
      ${photos.length ? html`<ul class="gal">${photos.map((p, i) => html`<li><button class="gal-thumb" data-i="${i}" aria-label="Open picture ${i + 1} of ${photos.length}"><img src="${p.photo}" alt="${p.caption || credit(p) || `Picture ${i + 1} from ${show.title}`}" loading="lazy" decoding="async"></button>
          ${p.fanName ? html`<span class="galby">${p.fanName}</span>` : ''}
          ${own || (p.fanId && p.fanId === ctx.user?.uid) ? html`<button class="gal-del" data-del="${p.id}" aria-label="Delete picture ${i + 1}">Delete</button>` : ''}</li>`)}</ul>`
        : html`<p class="muted">${own ? 'Add flyers, behind-the-scenes shots or pictures from the night. Fans with tickets can add theirs too, once you approve them.' : 'Were you there? Add your pictures from the night. The host approves them before they show up here.'}</p>`}
      ${fan && !canAdd ? html`<p class="small muted">You’ve added the most pictures allowed (${FAN_PHOTOS}).</p>` : ''}`);
    $$('.gal-thumb', box).forEach(b => b.onclick = () => viewer(+b.dataset.i));
    $$('.gal-del', box).forEach(b => b.onclick = () => busy(b, async () => {
      await ctx.api.deleteShowPhoto(b.dataset.del);
      photos = photos.filter(p => p.id !== b.dataset.del); paint(); toast('Picture deleted.');
    }));
    $$('[data-ok],[data-no]', box).forEach(b => b.onclick = () => busy(b, async () => {
      const id = b.dataset.ok || b.dataset.no, ok = !!b.dataset.ok;
      await ctx.api.reviewShowPhoto(id, ok);
      const q = queue.find(x => x.id === id); queue = queue.filter(x => x.id !== id);
      if (ok && q) photos.push({ id, photo: q.photo, caption: q.caption, fanId: q.uid, fanName: q.name });
      paint(); toast(ok ? 'Approved. It’s on the show page.' : 'Removed.', ok ? 'good' : undefined);
    }));
    const input = $('#addPics', box);
    if (input) input.onchange = async () => {
      const room = own ? MAX_PHOTOS - photos.length : FAN_PHOTOS - mineCount();
      const files = [...input.files].filter(f => f.type.startsWith('image/')).slice(0, room);
      if (!files.length) return;
      const label = input.closest('label'); label.classList.add('wait');
      let added = 0;
      for (const f of files) {
        try {
          const url = await photoDataUrl(f);
          if (own) { const id = await ctx.api.addShowPhoto(show.id, url); photos.push({ id, photo: url, caption: '' }); }
          else { const r = await ctx.api.submitShowPhoto(show.id, url); queue.push({ id: r.id, photo: url, caption: '', uid: ctx.user.uid, name: ctx.user.name }); }
          added++;
        } catch (e) { toast(e.message, 'bad'); }
      }
      label.classList.remove('wait');
      paint();
      if (added) toast(own ? `${added} picture${added > 1 ? 's' : ''} added.` : `Sent to the host. ${added > 1 ? 'They show' : 'It shows'} up here once approved.`, 'good');
    };
  };
  const viewer = start => {
    let i = start;
    const d = modal(html`<figure class="lightbox"><img id="lbImg" alt=""><figcaption id="lbCap"></figcaption>
      <div class="row end"><button class="btn ghost sm" id="lbPrev">Previous</button><button class="btn ghost sm" id="lbNext">Next</button><button class="btn sm" data-close>Close</button></div></figure>`, { wide: true });
    const show1 = () => {
      const p = photos[i];
      $('#lbImg', d).src = p.photo; $('#lbImg', d).alt = p.caption || `Picture ${i + 1} from ${show.title}`;
      $('#lbCap', d).textContent = `${i + 1} of ${photos.length}${p.caption ? ': ' + p.caption : ''}${credit(p) ? ` (${credit(p)})` : ''}`;
    };
    const step = n => { i = (i + n + photos.length) % photos.length; show1(); };
    $('#lbPrev', d).onclick = () => step(-1); $('#lbNext', d).onclick = () => step(1);
    d.addEventListener('keydown', e => { if (e.key === 'ArrowLeft') step(-1); if (e.key === 'ArrowRight') step(1); });
    show1();
  };
  paint();
}
