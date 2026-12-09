// "What to do tonight": shows happening tonight near you, which friends are out, quick filters, a pick for
// people who can't decide, and places to eat or drink around each venue. Falls back to the next few nights.
import { html, $, $$, fmt, money, avatar, mapsLink } from '../ui.js';
import { toMs, distanceMiles, priceRange, saleState, showLeft } from '../logic.js';
import { agesBadge, empty } from './parts.js';
import { getLoc } from './discover.js';
import { acceptedIds } from './friends.js';

// Tonight runs until 4 AM. A show counts while it's on (started up to 3 hours ago).
function tonightWindow(now = Date.now()) {
  const d = new Date(now), end = new Date(d);
  if (d.getHours() >= 4) end.setDate(end.getDate() + 1);
  end.setHours(4, 0, 0, 0);
  return { from: now - 3 * 3600e3, to: end.getTime() };
}
const near = (box, s, mi = 12) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${box} near ${[s.venue, s.address].filter(Boolean).join(', ')}`)}`;
const isOpenMic = s => /open mic|beat battle|jam/i.test(`${s.title} ${s.genre || ''}`);
const isDj = s => /dj|house|techno|club|dance/i.test(`${s.title} ${s.genre || ''} ${s.artistKind || ''}`);
const FILTERS = [['all', 'Everything'], ['free', 'Free'], ['cheap', 'Under $15'], ['soon', 'Starting soon'], ['late', 'Late night'], ['mic', 'Open mics'], ['dance', 'DJs and dancing']];

function whenLabel(s, now) {
  const t = toMs(s.startsAt), mins = Math.round((t - now) / 60e3);
  if (mins <= 0) return { text: 'On now', hot: true };
  if (mins < 60) return { text: `Starts in ${mins} min`, hot: true };
  if (mins < 180) return { text: `Starts in ${Math.floor(mins / 60)} hr${mins % 60 >= 15 ? ` ${mins % 60} min` : ''}`, hot: false };
  return { text: `Starts ${fmt.time(t)}`, hot: false };
}

export async function page(ctx, params) {
  const [shows, going, fl] = await Promise.all([
    ctx.api.listUpcomingShows(),
    ctx.user ? ctx.api.friendsGoingAll().catch(() => []) : [],
    ctx.user ? ctx.api.friendships().catch(() => []) : [],
  ]);
  if (ctx.stale()) return;
  const loc = getLoc(ctx), radius = loc ? Number(loc.radius || 25) || 50 : 0, now = Date.now(), win = tonightWindow(now);
  const nearby = shows.filter(s => s.status !== 'cancelled' && (!loc || !radius || (distanceMiles(loc, s) ?? 0) <= Math.max(radius, 25)));
  const tonight = nearby.filter(s => { const t = toMs(s.startsAt); return t >= win.from && t < win.to; }).sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt));
  const later = nearby.filter(s => toMs(s.startsAt) >= win.to && toMs(s.startsAt) < win.to + 3 * 86400e3).slice(0, 4);
  const friendsOut = ctx.user ? going.filter(g => g.status !== 'interested' && toMs(g.startsAt) >= win.from && toMs(g.startsAt) < win.to) : [];
  const friendsAt = id => friendsOut.filter(g => g.showId === id).map(g => g.name || 'A friend');
  const hasFriends = ctx.user && acceptedIds(fl, ctx.user.uid).length > 0;
  const lo = s => priceRange(s)[0];
  const match = (s, f) => f === 'free' ? priceRange(s)[1] === 0 : f === 'cheap' ? lo(s) < 1500 : f === 'soon' ? toMs(s.startsAt) - now < 2 * 3600e3
    : f === 'late' ? new Date(toMs(s.startsAt)).getHours() >= 21 || new Date(toMs(s.startsAt)).getHours() < 4 : f === 'mic' ? isOpenMic(s) : f === 'dance' ? isDj(s) : true;
  const counts = Object.fromEntries(FILTERS.map(([k]) => [k, tonight.filter(s => match(s, k)).length]));
  let filter = FILTERS.some(([k]) => k === params.f) ? params.f : 'all', picked = params.pick || '';

  const card = s => {
    const w = whenLabel(s, now), d = loc ? distanceMiles(loc, s) : null, [p0, p1] = priceRange(s), sale = saleState(s), left = showLeft(s, now);
    const friends = friendsAt(s.id), soldOut = left === 0;
    return html`<li class="outcard ${s.id === picked ? 'picked' : ''}" id="out-${s.id}">
      ${s.id === picked ? html`<p class="outpick">Tonight’s pick for you</p>` : ''}
      <div class="outtop"><span class="outwhen ${w.hot ? 'hot' : ''}">${w.text}</span><span class="outprice">${p1 === 0 ? 'Free' : p0 === p1 ? money(p0) : `From ${money(p0)}`}</span></div>
      <a class="outtitle" href="#/show/${s.id}">${s.title}</a>
      <p class="outwho">${s.hostName || s.artistName}${s.genre ? html` <span class="muted">· ${s.genre}</span>` : ''}</p>
      <p class="small muted">${s.venue}${d != null ? `, ${d < 10 ? d.toFixed(1) : Math.round(d)} mi` : ''} ${agesBadge(s.ages)}</p>
      ${friends.length ? html`<p class="outfriends"><span class="avs">${friends.slice(0, 3).map(n => avatar(n, '', 'sm'))}</span>${friends.slice(0, 2).join(' and ')}${friends.length > 2 ? ` and ${friends.length - 2} more` : ''} ${friends.length === 1 ? 'is' : 'are'} going</p>` : ''}
      ${soldOut ? html`<p class="small"><span class="flag">Sold out</span></p>` : left != null && left <= 15 ? html`<p class="small outleft">Only ${left} left</p>` : ''}
      <div class="outacts">
        <a class="btn sm" href="#/show/${s.id}">${soldOut ? 'See the show' : sale.state === 'open' ? (p1 === 0 ? 'Get free tickets' : 'Get tickets') : 'See the show'}</a>
        <a class="btn ghost sm" href="${mapsLink(s)}" target="_blank" rel="noopener">Directions</a>
      </div>
      <p class="outnear small">Before or after: <a href="${near('restaurants', s)}" target="_blank" rel="noopener">food</a>, <a href="${near('bars', s)}" target="_blank" rel="noopener">drinks</a>, <a href="${near('late night food', s)}" target="_blank" rel="noopener">late-night eats</a>, <a href="${near('parking', s)}" target="_blank" rel="noopener">parking</a> near ${s.venue}</p>
    </li>`;
  };

  const paint = () => {
    const list = tonight.filter(s => match(s, filter));
    ctx.main.innerHTML = String(html`<section class="page outpage">
      <header class="outhead">
        <p class="lbl">${fmt.long(now)}${loc ? `, near ${loc.city}` : ''}</p>
        <h1 class="poster tight">What to do tonight</h1>
        <p class="lede">${tonight.length ? `${tonight.length} thing${tonight.length === 1 ? '' : 's'} happening tonight${loc ? ` within ${Math.max(radius, 25)} miles` : ''}${friendsOut.length ? `, and ${new Set(friendsOut.map(g => g.uid)).size === 1 ? 'a friend is' : `${new Set(friendsOut.map(g => g.uid)).size} friends are`} going out` : ''}.` : 'Nothing listed on Nightdrive for tonight yet.'}</p>
        ${tonight.length > 1 ? html`<button class="btn" id="pickOne">${picked ? 'Pick another' : 'Pick one for me'}</button>` : ''}
        ${!loc ? html`<p class="small muted"><a href="#/">Set your city</a> to see what’s near you.</p>` : ''}
      </header>
      ${tonight.length ? html`<div class="outfilters" role="radiogroup" aria-label="Filter tonight">${FILTERS.filter(([k]) => k === 'all' || counts[k]).map(([k, l]) => html`<button role="radio" aria-checked="${filter === k}" data-f="${k}">${l}${k !== 'all' ? html` <span class="n">${counts[k]}</span>` : ''}</button>`)}</div>
        <ul class="plain outlist">${list.map(card)}</ul>` : ''}
      ${friendsOut.length ? '' : ctx.user && tonight.length && !hasFriends ? html`<p class="small muted outnote"><a href="#/me?tab=friends">Add friends</a> to see who’s going out tonight.</p>` : ''}
      ${!tonight.length ? html`${later.length ? html`<h2 class="h2">Coming up in the next few nights</h2><ul class="plain outlist">${later.map(card)}</ul>`
        : empty('Nothing coming up nearby in the next few nights.', html`<a class="btn" href="#/">See every show</a>`)}` : later.length ? html`<h2 class="h2">If not tonight</h2>
        <ul class="plain outmini">${later.map(s => html`<li><a href="#/show/${s.id}"><b>${s.title}</b></a><span class="small muted">${fmt.date(s.startsAt)}, ${fmt.time(s.startsAt)} at ${s.venue}</span></li>`)}</ul>` : ''}
      <section class="outmore"><h2 class="h2">More ideas</h2>
        <ul class="plain outideas">
          ${ctx.user && tonight.length ? html`<li><b>Bring someone.</b> Open a show and tap Invite friends, or Make a plan to pick a spot to meet first.</li>` : ''}
          <li><b>Gift a ticket.</b> Treat a friend: tick “This is a gift” when you buy and send them the link.</li>
          <li><b>Find a room to play.</b> Artists can <a href="#/studios">book a studio session</a> or <a href="#/openers">look for open spots on a bill</a>.</li>
          ${loc ? html`<li><b>Out and about.</b> <a href="${`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`live music near ${loc.city}`)}`}" target="_blank" rel="noopener">Live music</a>, <a href="${`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`late night food near ${loc.city}`)}`}" target="_blank" rel="noopener">late-night food</a> and <a href="${`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`bars near ${loc.city}`)}`}" target="_blank" rel="noopener">bars</a> near ${loc.city} on Google Maps.</li>` : ''}
        </ul></section>
    </section>`);
    $$('[data-f]').forEach(b => b.onclick = () => { filter = b.dataset.f; picked = ''; paint(); });
    $('#pickOne')?.addEventListener('click', () => {
      const pool = tonight.filter(s => match(s, filter) && showLeft(s, Date.now()) !== 0);
      if (!pool.length) return;
      // friends going first, then something starting in the next few hours, then anything
      const withFriends = pool.filter(s => friendsAt(s.id).length), soon = pool.filter(s => toMs(s.startsAt) - Date.now() < 4 * 3600e3 && toMs(s.startsAt) > Date.now() - 3600e3);
      const from = withFriends.length ? withFriends : soon.length ? soon : pool;
      let next = from[Math.floor(Math.random() * from.length)];
      if (next.id === picked && from.length > 1) next = from.find(s => s.id !== picked);
      picked = next.id; paint();
      document.getElementById(`out-${picked}`)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
    });
  };
  paint();
}
