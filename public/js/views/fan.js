// "My stuff": your tickets, who you follow, merch orders, and links to your desks. Plus the after-payment page.
import { asUpdates } from '../announce.js';
import { loadLooks, lookAttrs } from '../ticketlook.js';
import { LANGS, currentLang, setLang } from '../i18n.js';
import * as split from './split.js';
import * as cal from './calendar.js';
import { html, $, $$, fmt, money, avatar, toast, modal, raw, busy, confirmBox, mapsLink } from '../ui.js';
import { themePicker, wireThemePicker } from '../theme.js';
import { pushState, enablePush, disablePush } from '../push.js';
import { friendsTab, syncGoing } from './friends.js';
import { qrSvg, ticketPayload } from '../qr.js';
import { toMs, passport, PASSPORT_LEVELS, PASSPORT_PRESALE } from '../logic.js';
import { stubList, tabs, empty, statusChip, kindLabel } from './parts.js';
import { purchase, gpc, optedOut, setAdsOff } from '../meta.js';
import { rolePicker, wireRoles } from './account.js';
import { installButton } from '../install.js';

export async function me(ctx, params) {
  if (!ctx.requireUser()) return;
  const tab = ['tickets', 'passport', 'updates', 'friends', 'following', 'merch', 'account'].includes(params.tab) ? params.tab : 'tickets';
  const [follows, tickets, orders, upcoming, messages, waits, friendList, invs, myGoing] = await Promise.all([ctx.api.myFollows(), ctx.api.myTickets(), ctx.api.myOrders(), ctx.api.listUpcomingShows(), Promise.all([ctx.api.myMessages().catch(() => []), asUpdates(ctx).catch(() => [])]).then(([m, n]) => [...m, ...n].sort((x, y) => y.at - x.at)), ctx.api.myWaitlist().catch(() => []), ctx.api.friendships().catch(() => []), ctx.api.myInvites().catch(() => []), ctx.api.myGoing().catch(() => [])]);
  const seenKey = `nd_msgs_seen_${ctx.user.uid}`, seen = Number(localStorage.getItem(seenKey)) || 0;
  const unread = messages.filter(m => m.at > seen).length;
  if (ctx.stale()) return;
  const fset = new Set(follows.map(f => f.artistId));
  const fromFollowed = upcoming.filter(s => fset.has(s.artistId));
  const liveT = tickets.filter(t => toMs(t.startsAt) > Date.now() - 6 * 3600e3 && t.status !== 'refunded');

  let body, looks = {}, perkCount = () => 0, openPerks = null, ticketGroups = [];
  if (tab === 'tickets') {
    const byShow = {};
    for (const t of tickets.sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt))) (byShow[t.showId] ||= []).push(t);
    const groups = Object.values(byShow);
    ticketGroups = groups;
    const up = groups.filter(g => toMs(g[0].startsAt) > Date.now() - 6 * 3600e3), past = groups.filter(g => !up.includes(g));
    // the host's ticket design, if they made one
    looks = await loadLooks(ctx, [...up, ...past.slice(0, 12)].map(g => g[0].showId));
    // perks from places near the venue
    const pk = await import('./perks.js'), perkList = await pk.livePerks(ctx).catch(() => []), showById = new Map(upcoming.map(x => [x.id, x]));
    perkCount = g => { const sh = showById.get(g[0].showId); return sh ? pk.perksFor(perkList, sh).length : 0; };
    openPerks = g => pk.openForTicket(ctx, g.filter(t => t.status === 'valid' || t.status === 'used'), showById.get(g[0].showId));
    const card = g => { const lk = lookAttrs(looks[g[0].showId]); return html`<article class="ticket ${lk.cls} ${g.every(t => t.status !== 'valid') ? 'dim' : ''} ${g.some(t => t.type === 'vip') && !lk.cls ? 'is-vip' : ''}" style="${lk.style}"><span class="sheen" aria-hidden="true"></span>
      <div class="tear" aria-hidden="true"><span class="tday">${fmt.day(g[0].startsAt)}</span><span class="tnum">${fmt.dnum(g[0].startsAt)}</span><span class="tmon">${fmt.mon(g[0].startsAt)}</span></div>
      <div class="sbody"><span class="sartist">${g[0].artistName}</span><a class="stitle" href="#/show/${g[0].showId}">${g[0].showTitle}</a>
        <span class="smeta">${fmt.time(g[0].startsAt)} at ${g[0].venue}</span>
        <ul class="codes">${g.map(t => html`<li><button class="qrbtn" data-code="${t.code}" data-st="${t.status}" aria-label="Show QR code for ticket ${t.code}">${raw(qrSvg(ticketPayload(t.code)))}</button><span><code>${t.code}</code> ${statusChip(t.status)}${t.transferId ? html`<span class="chip due">${t.gift ? 'Gift, waiting to be claimed' : 'Sent, waiting for your friend'}</span>` : ''}${t.transferredFrom ? html`<span class="chip">${t.gifted ? 'A gift from' : 'From'} ${t.transferredFrom}</span>` : ''}${t.type === 'vip' ? html`<span class="chip vip">Guest list</span>` : ''}${t.tierName ? html`<span class="chip">${t.tierName}</span>` : ''}${t.type === 'giveaway' ? html`<span class="chip">Won in a giveaway</span>` : ''}${t.due && !t.paidAt && t.status === 'valid' ? html`<span class="chip due">Pay ${money(t.due)} at the door</span>` : ''}
          ${t.status === 'valid' && !t.door && toMs(t.startsAt) > Date.now() - 3 * 3600e3 ? html`<span class="tkacts">${t.transferId ? html`<button class="linkish small" data-link="${t.transferId}">Copy link</button><button class="linkish small" data-untransfer="${t.transferId}">Cancel sending</button>` : html`<button class="linkish small" data-send="${t.code}">Send to a friend</button>`}</span>` : ''}</span></li>`)}</ul>
        ${toMs(g[0].startsAt) > Date.now() - 6 * 3600e3 && perkCount(g) && g.some(t => t.status === 'valid') ? html`<button class="btn ghost sm perkbtn" data-perks="${g[0].showId}">Perks nearby (${perkCount(g)})</button>` : ''}
        ${toMs(g[0].startsAt) < Date.now() && toMs(g[0].startsAt) > Date.now() - 60 * 86400e3 && g.some(t => t.status !== 'refunded') ? html`<span class="row"><a class="btn ghost sm" href="#/recap/${g[0].showId}">The recap</a><a class="btn ghost sm" href="#/show/${g[0].showId}?review=1">Rate this show</a></span>` : html`<span class="hint">Tap a code at the door.</span>`}</div></article>`; };
    const offers = waits.filter(w => w.status === 'offered' && w.until > Date.now()), waiting = waits.filter(w => w.status === 'waiting');
    const waitBand = waits.length ? html`<section class="card waitband" aria-label="Waitlists">${offers.map(w => html`<p><b>A spot opened up:</b> <a href="#/show/${w.showId}">${w.showTitle}</a>. Held for you until ${fmt.time(w.until)}. <a class="btn sm" href="#/show/${w.showId}">Get ${w.qty > 1 ? 'tickets' : 'the ticket'}</a></p>`)}
      ${waiting.length ? html`<p class="small muted">On the waitlist for ${waiting.map((w, k) => html`${k ? ', ' : ''}<a href="#/show/${w.showId}">${w.showTitle}</a>`)}.</p>` : ''}</section>` : '';
    const nudge = up.length ? html`<div id="pushNudge"></div>` : '';
    const haveT = new Set(tickets.filter(t => t.status !== 'refunded').map(t => t.showId));
    const saved = myGoing.filter(g => g.status === 'interested' && toMs(g.startsAt) > Date.now() - 6 * 3600e3 && !haveT.has(g.showId)).sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt));
    const savedBand = saved.length ? html`<section class="savedshows"><h2 class="h2">Saved shows</h2><ul class="plain">${saved.map(g => html`<li class="row between wrap"><span><a href="#/show/${g.showId}"><b>${g.showTitle}</b></a><br><span class="small muted">${fmt.date(g.startsAt)}${g.venue ? ` at ${g.venue}` : ''}</span></span><span class="row"><a class="btn sm" href="#/show/${g.showId}">Get tickets</a><button class="btn ghost sm" data-unsave="${g.showId}">Remove</button></span></li>`)}</ul></section>` : '';
    // December and January: a link to the year in review
    const yr = new Date().getMonth() === 11 ? new Date().getFullYear() : new Date().getMonth() === 0 ? new Date().getFullYear() - 1 : 0;
    const yearBand = yr && tickets.some(t => t.status === 'used' && new Date(toMs(t.startsAt)).getFullYear() === yr) ? html`<a class="yearband" href="#/year?y=${yr}"><b>Your ${yr} on Nightdrive</b><span>The shows, the artists, the venues. See it and share it.</span></a>` : '';
    body = html`${waitBand}${nudge}${yearBand}<div id="myPasses"></div><div class="row end calrow"><a class="btn ghost sm" href="#/gift-cards">Gift cards</a><button class="btn ghost sm" data-mycal>Put my shows on my calendar</button></div>${tickets.length ? html`${up.length ? html`<div class="tickets">${up.map(card)}</div>` : empty('No upcoming tickets.')}
      ${past.length ? html`<h2 class="h2">Past</h2><div class="tickets">${past.map(card)}</div>` : ''}`
      : empty('You don’t have any tickets yet.', html`<a class="btn" href="#/">Find a show</a>`)}${savedBand}`;
  }
  if (tab === 'passport') body = passportTab(tickets);
  if (tab === 'updates') {
    body = messages.length ? html`<ul class="plain msglist">${messages.map(m => html`<li class="card msg ${m.at > seen ? 'new' : ''}">
        <div class="row between"><b>${m.title}</b><span class="small muted">${fmt.date(m.at)}, ${fmt.time(m.at)}</span></div>
        <p class="small muted">${m.fromNightdrive ? html`From <b>Nightdrive</b>` : html`From <a href="${m.groupId ? `#/group/${m.groupId}` : `#/artist/${m.fromId}`}">${m.fromName}</a>${m.showId ? html`, about <a href="#/show/${m.showId}">${m.showTitle}</a>` : ''}`}</p>
        <p class="prose">${m.body}</p>${m.link ? html`<p><a class="btn ghost sm" href="${m.link.startsWith('/#/') ? m.link.slice(1) : m.link}">See more</a></p>` : ''}</li>`)}</ul>`
      : empty('No updates yet. Artists and hosts can send news here, like set times or venue changes, to people with tickets and followers.');
    if (messages.length) localStorage.setItem(seenKey, String(messages[0].at));
  }
  if (tab === 'following') body = follows.length ? html`<div class="row end calrow"><button class="btn ghost sm" data-mycal>Put their shows on my calendar</button></div><ul class="roster">${follows.filter(f => f.groupId).map(f => html`<li><a href="#/group/${f.groupId}">${avatar(f.groupName)}<span><b>${f.groupName}</b><span class="muted">Group</span></span></a></li>`)}${follows.filter(f => f.artistId).map(f => html`<li><a href="#/artist/${f.artistId}">${avatar(f.artistName)}<span><b>${f.artistName}</b><span class="muted">${fromFollowed.filter(s => s.artistId === f.artistId).length} upcoming</span></span></a></li>`)}</ul>`
    : empty('You aren’t following anyone yet.', html`<a class="btn" href="#/artists">Find artists</a>`);
  let fwire = null;
  if (tab === 'friends') { const ft = await friendsTab(ctx); if (ctx.stale()) return; body = ft.html; fwire = ft.wire; }
  const friendAsks = friendList.filter(f => f.status === 'pending' && f.from !== ctx.user.uid).length + invs.filter(i => i.status === 'new' && toMs(i.startsAt) > Date.now()).length;
  if (tab === 'merch') body = orders.length ? html`<table class="tbl"><thead><tr><th>Date</th><th>Artist</th><th>Items</th><th class="num">Total</th><th>Status</th></tr></thead><tbody>
      ${orders.sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt)).map(o => html`<tr><td>${fmt.date(o.createdAt)}</td><td><a href="#/artist/${o.artistId}">${o.artistName}</a></td>
        <td>${o.lines.map(l => `${l.qty}× ${l.name}${l.size ? ` (${l.size})` : ''}`).join(', ')}</td><td class="num">${money(o.total + (o.tax || 0))}${o.tax ? html`<br><span class="small muted">incl. ${money(o.tax)} tax</span>` : ''}</td>
        <td>${statusChip(o.status)}${o.tracking ? html`<br><span class="small muted">${o.tracking}</span>` : ''}</td></tr>`)}</tbody></table>`
    : empty('No merch orders yet.');

  if (tab === 'account') {
    const co = ctx.artist?.kind === 'organizer';
    body = html`<section class="card" aria-labelledby="lookH"><h2 class="h2 flush" id="lookH">Theme</h2>
        <p class="muted">How Nightdrive looks on this device. You can also change it at the bottom of any page.</p>
        <div class="themes" role="radiogroup" aria-labelledby="lookH">${raw(themePicker('look'))}</div></section>
      <section class="card" aria-labelledby="langH"><h2 class="h2 flush" id="langH">Language</h2>
        <p class="muted">Nightdrive in English or Spanish, for fans and for hosts’ tools. What people write themselves stays as they wrote it.</p>
        <div class="row langpick" data-noi18n>${LANGS.map(([k, n]) => html`<button type="button" class="btn ${k === currentLang() ? '' : 'ghost'} sm" data-lang="${k}" lang="${k}" aria-pressed="${k === currentLang()}">${n}</button>`)}</div></section>
      <p class="small"><a href="#/bookings">Booking requests</a>: artists you’ve asked to book, and their answers.</p>
      <section class="card" aria-labelledby="pushH" id="pushCard"><h2 class="h2 flush" id="pushH">Notifications</h2>
        <p class="muted">Show reminders the day before, messages from artists you follow, waitlist spots and giveaway wins, on this device.</p>
        <div id="pushBody"><p class="small muted">Checking…</p></div></section>
      <form class="card form" id="roles">
        <h2 class="h2 flush">Registered as</h2>
        <p class="muted">Pick any. Turning one off takes that profile off the site; it’s kept, so turning it back on brings it back.</p>
        ${rolePicker(new Set(ctx.roles))}
        <div class="row end"><button class="btn">Save</button></div>
      </form>
      ${ctx.artist || ctx.studio || ctx.creator ? html`<div class="card acct-links"><h2 class="h2 flush">Edit your profiles</h2><ul class="plain linklist">
        ${ctx.artist ? html`<li><a href="#/dash?tab=profile">${kindLabel(ctx.artist) || 'Artist'} profile: ${ctx.artist.name}</a></li>` : ''}
        ${ctx.creator ? html`<li><a href="#/media-desk?tab=profile">Media profile: ${ctx.creator.name}</a></li>` : ''}
        ${ctx.studio ? html`<li><a href="#/studio-dash?tab=profile">Studio profile: ${ctx.studio.name}</a></li>` : ''}
        ${ctx.artist || ctx.studio ? html`<li><a href="#/payouts">Payouts and fees</a></li>` : ''}</ul></div>` : ''}
      <div class="card acct-links"><h2 class="h2 flush">Ad measurement</h2>
        ${gpc() ? html`<p class="muted">Off. Your browser sends the Global Privacy Control signal, so Nightdrive doesn’t share your activity with Meta for ads.</p>`
          : html`<label class="check"><input type="checkbox" id="adsOn" ${optedOut() ? '' : 'checked'}> Let Nightdrive share my activity with Meta to measure ads</label>
        <p class="hint">When this is off, no Meta pixel loads and our server sends Meta nothing about your purchases. <a href="#/privacy?s=ads">Learn more</a></p>`}
      </div>
      <div class="card acct-links" id="appCard" hidden><h2 class="h2 flush">Get the app</h2><p class="muted">Put Nightdrive on your home screen. It opens like an app, and your tickets work even without signal.</p><button class="btn" id="appInstall">Install the app</button></div>
      <div class="card acct-links danger-zone"><h2 class="h2 flush">Delete account</h2>
        <p class="muted">Removes your sign-in, your profiles, shows nobody bought tickets to, merch, rooms and who you follow. Past ticket, order and booking records stay, without your name, for taxes and refunds. This can’t be undone.</p>
        <button class="btn danger" id="delAcct">Delete my account</button></div>`;
  }

  ctx.main.innerHTML = String(html`<section class="page">
    <div class="deskhead"><h1 class="poster tight">My stuff</h1>
      <div class="row">${ctx.soonTickets.length ? html`<a class="btn sm" href="#/tonight">Show my ticket</a>` : ''}${ctx.doorTeams.length ? html`<a class="btn ghost sm" href="#/scan">Scan tickets</a>` : ''}${ctx.showTeams.length ? html`<a class="btn ghost sm" href="#/helping">Team shows</a>` : ''}${ctx.studio && ctx.artist ? html`<a class="btn ghost sm" href="#/studio-dash">Studio desk</a>` : ''}${ctx.creator && (ctx.artist || ctx.studio) ? html`<a class="btn ghost sm" href="#/media-desk">Media desk</a>` : ''}${ctx.isAdmin ? html`<a class="btn ghost sm" href="#/admin">Admin</a>` : ''}<span id="splitLink"></span><button class="btn ghost sm" id="signout">Sign out</button></div></div>
    ${(() => { const mine = ctx.groups.filter(g => (ctx.artist?.groups || []).includes(g.id) || (g.admins || []).includes(ctx.user.uid));
      return ctx.artist && (ctx.artist.kind !== 'organizer' || mine.length) ? html`<p class="mygroups"><span class="muted">Your groups:</span> ${mine.map(g => html`<a class="pill" href="#/group/${g.id}${(g.admins || []).includes(ctx.user.uid) ? '/manage' : ''}">${g.name}${(g.admins || []).includes(ctx.user.uid) ? ' (manage)' : ''}</a>`)}${ctx.artist.kind === 'organizer' ? '' : html`<a class="pill" href="#/groups/new">+ Start a group</a>`}</p>` : ''; })()}
    ${tabs([['tickets', `Tickets (${liveT.length})`], ['passport', `Passport (${passport(tickets).count})`], ['updates', unread ? `Updates (${unread} new)` : 'Updates'], ['friends', friendAsks ? `Friends (${friendAsks} new)` : 'Friends'], ['following', `Following (${follows.length})`], ...(ctx.artist?.kind === 'organizer' && !ctx.studio && !orders.length && tab !== 'merch' ? [] : [['merch', `Orders (${orders.length})`]]), ['account', 'Account']], tab, '#/me')}
    ${body}
  </section>`);
  $('#signout').onclick = async () => { await ctx.api.signOut(); ctx.go('#/'); };
  $$('[data-mycal]').forEach(b => b.onclick = () => cal.mine(ctx, b));
  split.link(ctx, $('#splitLink'));
  fwire?.(ctx.main);
  $$('[data-unsave]').forEach(b => b.onclick = () => busy(b, async () => { await ctx.api.setGoing({ id: b.dataset.unsave }, false, []); b.closest('li').remove(); if (!$('.savedshows li')) $('.savedshows')?.remove(); }));
  syncGoing(ctx, friendList).catch(() => {});
  const nb = $('#pushNudge');
  if (nb && !localStorage.getItem('nd_push_nudged')) pushState().then(st => {
    if (st !== 'off') return;
    nb.innerHTML = String(html`<div class="card row between wrap pushnudge"><span>Get a reminder the day before your show, and hear about set time changes.</span>
      <span class="row"><button class="btn sm" id="nudgeOn">Turn on notifications</button><button class="btn ghost sm" id="nudgeNo">Not now</button></span></div>`);
    $('#nudgeOn').onclick = e => busy(e.target, async () => { await enablePush(); toast('Notifications are on.', 'good'); nb.remove(); });
    $('#nudgeNo').onclick = () => { localStorage.setItem('nd_push_nudged', '1'); nb.remove(); };
  }).catch(() => {});
  if (tab === 'account') { $$('[data-lang]').forEach(b => b.onclick = () => setLang(b.dataset.lang)); pushCard(ctx, $('#pushBody')); wireThemePicker(ctx.main, 'look'); $('#adsOn')?.addEventListener('change', e => { setAdsOff(!e.target.checked); toast(e.target.checked ? 'Ad measurement is on.' : 'Ad measurement is off.', 'good'); setTimeout(() => location.reload(), 600); }); wireRoles(ctx, $('#roles'), true); $('#delAcct').onclick = () => deleteFlow(ctx); const card = $('#appCard'); installButton($('#appInstall')); const paint = () => { card.hidden = $('#appInstall').hidden; }; paint(); document.addEventListener('nd-installable', paint); }
  const claimLink = id => `${location.origin}${location.pathname}#/claim/${id}`;
  $$('[data-send]').forEach(b => b.onclick = () => sendFlow(ctx, tickets.find(t => t.code === b.dataset.send), claimLink));
  $$('[data-link]').forEach(b => b.onclick = () => copyLink(claimLink(b.dataset.link)));
  $$('[data-untransfer]').forEach(b => b.onclick = async () => {
    if (!await confirmBox('Cancel sending this ticket? The link stops working and the ticket stays yours.', 'Cancel sending')) return;
    busy(b, async () => { await ctx.api.cancelTransfer(b.dataset.untransfer); toast('The ticket is still yours.', 'good'); ctx.go(`#/me?tab=tickets&r=${Date.now()}`); });
  });
  if (unread && tab === 'tickets') toast(`${unread} new update${unread === 1 ? '' : 's'} in Updates.`);
  if (tab === 'tickets') import('./passes.js').then(m => m.myPassesBand(ctx, $('#myPasses'))).catch(() => {});
  $$('[data-perks]').forEach(b => b.onclick = () => { const g = ticketGroups.find(x => x[0].showId === b.dataset.perks); if (g && openPerks) openPerks(g); });
  $$('.qrbtn').forEach(b => b.onclick = () => {
    const t = tickets.find(x => x.code === b.dataset.code);
    const lk = lookAttrs(looks[t.showId]);
    modal(html`<div class="qrbig">
      ${lk.cls ? html`<div class="tkband ${lk.cls}" style="${lk.style}"><span class="sartist">${t.artistName}</span><b>${t.showTitle}</b><span>${fmt.date(t.startsAt)}, ${fmt.time(t.startsAt)}</span></div>` : html`<p class="muted">${t.artistName}: ${t.showTitle}<br>${fmt.date(t.startsAt)}, ${fmt.time(t.startsAt)}</p>`}
      ${raw(qrSvg(ticketPayload(t.code)))}
      <p><code class="bigcode">${t.code}</code> ${statusChip(t.status)}${t.type === 'vip' ? html` <span class="chip vip">VIP guest list</span>` : ''} ${t.due && !t.paidAt && t.status === 'valid' ? html`<span class="chip due">Pay ${money(t.due)} at the door</span>` : ''}</p>
      <p class="hint">Turn your brightness up for the scanner.</p>
      <button class="btn ghost" data-close>Done</button></div>`);
  });
}

// Show passport: a stamp for every show you were checked in to
const INKS = ['var(--magenta)', 'var(--gold)', '#7fe7ff', '#a875ff', '#c6ff5e'];
function passportTab(tickets) {
  const p = passport(tickets), n = p.count;
  const pct = p.next ? Math.round(((n - (p.level?.[0] || 0)) / (p.next[0] - (p.level?.[0] || 0))) * 100) : 100;
  const tilt = i => ((i * 37) % 13) - 6;
  return html`<section class="passport">
    <div class="ppcover"><div><p class="lbl">Show passport</p><p class="ppcount"><b>${n}</b> ${n === 1 ? 'stamp' : 'stamps'}</p>
      <p class="muted">${p.level ? html`<b class="pplevel">${p.level[1]}.</b> ${p.level[2]}` : 'Get checked in at any Nightdrive show to collect your first stamp.'}</p></div>
      ${p.next ? html`<div class="ppnext"><p class="small">${p.next[0] - n} more to <b>${p.next[1]}</b></p><div class="ppbar" role="progressbar" aria-valuemin="0" aria-valuemax="${p.next[0]}" aria-valuenow="${n}"><span style="width:${pct}%"></span></div></div>` : html`<p class="small">Every milestone reached.</p>`}</div>
    ${p.presale ? html`<p class="note">You’re in for passport presales: shows that offer one let you buy before general sale.</p>`
      : html`<p class="small muted">At ${PASSPORT_PRESALE} stamps you get into passport presales, early tickets for shows that offer them.</p>`}
    ${n ? html`<ol class="stamps">${p.stamps.map((s, i) => html`<li><a class="stamp" href="#/show/${s.showId}" style="--ink:${INKS[i % INKS.length]};--tilt:${tilt(i)}deg">
      <span class="svenue">${s.venue || 'Live'}</span><span class="sdate">${fmt.mon(s.startsAt)} ${fmt.dnum(s.startsAt)}</span><span class="syear">${new Date(s.startsAt).getFullYear()}</span><span class="sart">${s.artist}</span></a></li>`)}</ol>`
      : empty('No stamps yet. Your ticket gets stamped when it’s scanned at the door.', html`<a class="btn" href="#/">Find a show</a>`)}
    <div class="ppgrid">
      <section><h2 class="h2">Milestones</h2><ul class="plain milestones">${PASSPORT_LEVELS.map(([k, name, what]) => html`<li class="${n >= k ? 'got' : ''}"><span class="mk">${k}</span><span><b>${name}</b><br><span class="small muted">${what}</span></span></li>`)}</ul></section>
      ${n ? html`<section><h2 class="h2">Most seen</h2><ul class="plain tally">${p.artists.slice(0, 5).map(([a, k]) => html`<li><span>${a}</span><span class="muted">${k}×</span></li>`)}</ul>
        <h2 class="h2">Rooms</h2><ul class="plain tally">${p.venues.slice(0, 5).map(([v, k]) => html`<li><span>${v}</span><span class="muted">${k}×</span></li>`)}</ul></section>` : ''}
    </div></section>`;
}

// Stripe sends people back here after paying.
export async function paid(ctx, params) {
  const { kind, id, sid } = params;
  purchase(sid);
  let msg = 'Payment received.', next = '#/me';
  if (kind === 'ticket') { msg = 'You’re going. Your tickets are in My stuff.'; next = '#/me?tab=tickets'; }
  if (kind === 'door') { msg = 'Paid. Show this screen at the door and head in.'; next = `#/show/${id}`; }
  if (kind === 'table') { msg = 'Your table is booked. Everyone in your party has a ticket in My stuff; send them theirs or bring them in together.'; next = '#/me?tab=tickets'; }
  if (kind === 'pass') { msg = 'You have the pass. Its QR code is in My stuff, and it works at every show on it.'; next = '#/me?tab=tickets'; }
  if (kind === 'merch') { localStorage.removeItem('bl_cart'); msg = 'Order placed. The artist will ship it to the address you entered.'; next = '#/me?tab=merch'; }
  if (kind === 'booking') {
    msg = 'Deposit paid. Your session is booked.'; next = '#/dash?tab=sessions';
    // the webhook usually lands within a second or two
    for (let i = 0; i < 6; i++) {
      const b = await ctx.api.getBooking(id).catch(() => null);
      if (b?.status === 'confirmed') { msg = `Booked: ${b.roomName} at ${b.studioName}, ${fmt.dayOf(b.date)}. Pay the ${money(b.balanceDue)} balance at the studio.`; break; }
      if (b?.status === 'cancelled') { msg = 'That time was taken before your payment finished, so your deposit was refunded.'; break; }
      await new Promise(r => setTimeout(r, 1200));
    }
  }
  if (kind === 'ticket' && params.gift) return giftDone(ctx, id);
  if (ctx.stale()) return;
  ctx.main.innerHTML = String(html`<section class="page narrow done"><h1 class="poster">Thanks</h1><p class="lede">${msg}</p><a class="btn" href="${next}">Continue</a></section>`);
  toast('Payment complete', 'good');
}

// After buying a gift: one claim link per ticket, ready to send. The payment webhook makes them, so wait a moment.
async function giftDone(ctx, showId) {
  let gifts = [];
  for (let i = 0; i < 8 && !gifts.length; i++) {
    gifts = (await ctx.api.myTickets().catch(() => [])).filter(t => t.showId === showId && t.gift && t.transferId && t.status === 'valid');
    if (!gifts.length) await new Promise(r => setTimeout(r, 1000));
  }
  if (ctx.stale()) return;
  const link = id => `${location.origin}${location.pathname}#/claim/${id}`, t0 = gifts[0];
  ctx.main.innerHTML = String(html`<section class="page narrow done giftdone"><h1 class="poster">Gift ready</h1>
    ${gifts.length ? html`<p class="lede">Send ${gifts.length > 1 ? 'these links' : 'this link'} to the person you’re treating. ${gifts.length > 1 ? 'Each link is one ticket.' : ''} The ticket${gifts.length > 1 ? 's stay' : ' stays'} yours until claimed, and you can find ${gifts.length > 1 ? 'them' : 'it'} in My stuff anytime.</p>
      <ul class="plain giftlinks">${gifts.map((g, i) => html`<li><span class="lbl">${gifts.length > 1 ? `Ticket ${i + 1}` : 'Claim link'}${g.tierName ? `, ${g.tierName}` : ''}</span>
        <div class="inv-link"><input readonly value="${link(g.transferId)}" aria-label="Claim link for ticket ${i + 1}"><button class="btn sm" type="button" data-cp="${g.transferId}">Copy</button>${navigator.share ? html`<button class="btn ghost sm" type="button" data-sh="${g.transferId}">Share</button>` : ''}</div></li>`)}</ul>`
      : html`<p class="lede">Your payment went through. The gift links are still being made; they’ll be on your tickets in My stuff in a minute, under “Copy link”.</p>`}
    <a class="btn" href="#/me?tab=tickets">Go to My stuff</a></section>`);
  $$('[data-cp]').forEach(b => b.onclick = () => copyLink(link(b.dataset.cp)));
  $$('[data-sh]').forEach(b => b.onclick = () => navigator.share({ title: `A ticket for ${t0.showTitle}`, text: `I got you a ticket for ${t0.showTitle}. Claim it on Nightdrive:`, url: link(b.dataset.sh) }).catch(() => {}));
  toast('Payment complete', 'good');
}

// Type DELETE to confirm; the server explains anything that has to happen first (refunds, sessions, group owners).
function deleteFlow(ctx) {
  const d = modal(html`<form id="delf" class="form">
    <h2 class="h2 flush">Delete your account?</h2>
    <p>Your sign-in, profiles and listings are removed for good. If you sell on Nightdrive, your Stripe account stays yours; close it with Stripe if you want.</p>
    <label class="field"><span>Type DELETE to confirm</span><input name="c" autocomplete="off" autocapitalize="characters" required></label>
    <p class="alert" id="delErr" hidden></p>
    <div class="row end"><button type="button" class="btn ghost" data-close>Keep my account</button><button class="btn danger" id="delGo" disabled>Delete account</button></div>
  </form>`);
  const f = $('#delf', d), go = $('#delGo', d), err = $('#delErr', d);
  f.c.oninput = () => { go.disabled = f.c.value.trim().toUpperCase() !== 'DELETE'; };
  f.onsubmit = e => {
    e.preventDefault();
    err.hidden = true;
    busy(go, async () => {
      try { await ctx.api.deleteAccount(f.c.value.trim()); }
      catch (x) { err.textContent = x.message; err.hidden = false; return; }
      d.close();
      await ctx.refresh();
      toast('Your account was deleted.', 'good');
      ctx.go('#/');
    });
  };
}

async function copyLink(link) {
  try { await navigator.clipboard.writeText(link); toast('Link copied.', 'good'); } catch { toast(link); }
}

// Send a ticket: make a claim link (optionally only for one email), then share it.
function sendFlow(ctx, t, claimLink) {
  const d = modal(html`<form id="sendf" class="form">
    <h2 class="h2 flush">Send this ticket to a friend</h2>
    <p class="muted">${t.showTitle}, ${fmt.date(t.startsAt)}${t.tierName ? `, ${t.tierName}` : ''}</p>
    <label class="field"><span class="lbl">Their email (optional)</span><input name="email" type="email" maxlength="200" placeholder="friend@example.com" autocomplete="off">
      <span class="hint">If you add it, only someone signed in with that email can claim the ticket.</span></label>
    <p class="hint">You get a link to send them. Your ticket keeps working until they claim it; then it moves to their account with a new code.</p>
    <div class="row end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn">Make the link</button></div>
  </form>`);
  const f = $('#sendf', d);
  f.onsubmit = e => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const r = await ctx.api.transferTicket(t.code, f.email.value.trim());
      const link = claimLink(r.id);
      f.innerHTML = String(html`<h2 class="h2 flush">Send them this link</h2>
        <p class="muted">${r.toEmail ? `Only ${r.toEmail} can claim it.` : 'Whoever opens it first and signs in gets the ticket.'}</p>
        <div class="inv-link"><input readonly value="${link}" aria-label="Transfer link"><button class="btn sm" type="button" id="cp">Copy</button></div>
        <div class="row end">${navigator.share ? html`<button type="button" class="btn ghost" id="sh">Share</button>` : ''}<button type="button" class="btn" id="done">Done</button></div>`);
      $('#cp', f).onclick = () => copyLink(link);
      $('#sh', f)?.addEventListener('click', () => navigator.share({ title: `Ticket: ${t.showTitle}`, text: `Here’s your ticket for ${t.showTitle}. Claim it on Nightdrive:`, url: link }).catch(() => {}));
      $('#done', f).onclick = () => { d.close(); ctx.go(`#/me?tab=tickets&r=${Date.now()}`); };
    });
  };
}

// The page a transfer link opens.
export async function claim(ctx, params, id) {
  const tr = ctx.user ? await ctx.api.getTransfer(id) : null;
  if (ctx.stale()) return;
  const page = inner => { ctx.main.innerHTML = String(html`<section class="page narrow vipwrap">${inner}</section>`); };
  if (!ctx.user) {
    page(html`<h1 class="poster tight">Someone sent you a ticket</h1><p class="lede">Sign in or create a free account to claim it. It’ll be in My stuff with a QR code for the door.</p><button class="btn" id="signin">Sign in to claim</button>`);
    $('#signin').onclick = () => { sessionStorage.setItem('bl_after', location.hash); ctx.go('#/signin'); };
    return;
  }
  if (!tr) { page(html`<h1 class="poster tight">Link not found</h1><p class="lede">This ticket link doesn’t work. Ask your friend to send it again.</p><a class="btn" href="#/">Find a show</a>`); return; }
  const closed = tr.status === 'claimed' ? (tr.toUid === ctx.user.uid ? 'You already claimed this ticket.' : 'Someone already claimed this ticket.') : tr.status === 'cancelled' ? 'Your friend cancelled sending this ticket.' : tr.fromUid === ctx.user.uid ? 'This is your own ticket link. Send it to a friend.' : '';
  page(html`<article class="vippass"><span class="sheen" aria-hidden="true"></span>
      <p class="vip-kicker">${tr.gift ? (tr.fromName ? `A gift from ${tr.fromName}` : 'Someone got you a ticket') : tr.fromName ? `${tr.fromName} sent you a ticket` : 'You were sent a ticket'}</p>
      <h1 class="vip-title">${tr.showTitle}</h1><p class="vip-artist">${tr.artistName}</p>
      ${tr.gift && tr.note ? html`<blockquote class="giftnote">${tr.note}</blockquote>` : ''}
      <dl class="vip-facts"><div><dt>When</dt><dd>${fmt.long(tr.startsAt)}, ${fmt.time(tr.startsAt)}</dd></div><div><dt>Where</dt><dd>${tr.venue}</dd></div>
        ${tr.tierName ? html`<div><dt>Ticket</dt><dd>${tr.tierName}</dd></div>` : ''}${tr.due ? html`<div><dt>At the door</dt><dd>Pay ${money(tr.due)} when you arrive</dd></div>` : ''}</dl>
      <div class="vip-foot" id="foot">${closed ? html`<p class="alert">${closed}</p>${tr.status === 'claimed' && tr.toUid === ctx.user.uid ? html`<a class="btn wide" href="#/me?tab=tickets">See my tickets</a>` : ''}` : html`<button class="btn wide gold" id="claimBtn">Claim ticket</button>`}</div>
    </article>`);
  $('#claimBtn')?.addEventListener('click', e => busy(e.currentTarget, async () => {
    try { await ctx.api.claimTransfer(id); toast('The ticket is yours. It’s in My stuff.', 'good'); ctx.go('#/me?tab=tickets'); }
    catch (err) { $('#foot').insertAdjacentHTML('afterbegin', String(html`<p class="alert">${err.message}</p>`)); }
  }));
}

// Notifications on this device: on/off, the day-before reminders, and a test.
async function pushCard(ctx, box) {
  if (!box) return;
  const [state, prefs] = await Promise.all([pushState().catch(() => 'unsupported'), ctx.api.pushPrefs().catch(() => ({}))]);
  const say = {
    unsupported: 'This browser can’t show notifications.',
    'ios-install': 'On iPhone and iPad, add Nightdrive to your home screen first (Share, then Add to Home Screen). Then open it from there and turn notifications on.',
    blocked: 'Notifications are blocked for this site. Allow them in your browser’s site settings, then come back.',
  }[state];
  box.innerHTML = String(say ? html`<p class="small">${say}</p>` : html`
    <label class="check"><input type="checkbox" id="pushOn" ${state === 'on' ? 'checked' : ''}> Notifications on this device</label>
    ${state === 'on' ? html`<label class="check"><input type="checkbox" id="pushRemind" ${prefs.reminders === false ? '' : 'checked'}> Remind me the day before a show</label>
      <label class="check"><input type="checkbox" id="pushWeekend" ${prefs.weekend === false ? '' : 'checked'}> This weekend near you: shows near me, every Thursday</label>
      <label class="check"><input type="checkbox" id="pushNews" ${prefs.news === false ? '' : 'checked'}> News from Nightdrive: new features and big local announcements, now and then</label>
      ${prefs.weekend !== false && ctx.profile?.lat == null ? html`<p class="hint">Set your city on the <a href="#/">Shows page</a> so we know what’s near you.</p>` : ''}
      <button class="btn ghost sm" id="pushTest">Send a test</button>` : ''}`);
  $('#pushOn', box)?.addEventListener('change', async e => {
    e.target.disabled = true;
    try { await (e.target.checked ? enablePush() : disablePush()); toast(e.target.checked ? 'Notifications are on.' : 'Notifications are off on this device.', 'good'); }
    catch (err) { toast(err.message, 'bad'); }
    pushCard(ctx, box);
  });
  $('#pushRemind', box)?.addEventListener('change', e => ctx.api.setPushReminders(e.target.checked).then(() => toast(e.target.checked ? 'Reminders are on.' : 'Reminders are off.', 'good')).catch(err => toast(err.message, 'bad')));
  $('#pushNews', box)?.addEventListener('change', e => ctx.api.setPushNews(e.target.checked).then(() => toast(e.target.checked ? 'You’ll get news from Nightdrive.' : 'News from Nightdrive is off.', 'good')).catch(err => toast(err.message, 'bad')));
  $('#pushWeekend', box)?.addEventListener('change', e => ctx.api.setPushWeekend(e.target.checked).then(() => toast(e.target.checked ? 'You’ll get the weekend picks on Thursdays.' : 'Weekend picks are off.', 'good')).catch(err => toast(err.message, 'bad')));
  $('#pushTest', box)?.addEventListener('click', e => busy(e.target, async () => { const r = await ctx.api.testPush(); toast(r.demo ? 'In the live app, a notification would pop up now.' : 'Sent. It should pop up in a moment.', 'good'); }));
}
