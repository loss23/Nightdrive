// Artists directory, artist page (follow, shows, merch) and the merch cart.
import * as cal from './calendar.js';
import { html, $, $$, money, toast, busy, avatar, confirmBox, spotifyInfo, spotifyPlayer } from '../ui.js';
import { toMs, isAnnounced, sellerTax, taxOn } from '../logic.js';
import { giveawayCards } from './giveaways.js';
import { friendButton } from './friends.js';
import { bookButton } from './booking.js';
import { profileReviews } from './reviews.js';
import { stubList, followButton, empty, rmpBadge, groupBadges, verifiedMark, inGroup, isCoord, kindLabel, isDj, shareProfile } from './parts.js';
import { groupsModal, banModal } from './admin.js';
import { isRmp, RMP } from '../brand.js';
import { addToCart } from '../meta.js';

export async function list(ctx, params) {
  const artists = await ctx.api.listArtists();
  if (ctx.stale()) return;
  const groupsList = ctx.groups.length ? ctx.groups : [{ id: 'rmp', name: 'RMP' }];
  let pick = params.dj === '1' ? 'dj' : params.group || (params.rmp === '1' ? 'rmp' : '');
  const member = (a, g) => g === 'dj' ? isDj(a) : inGroup(a, g) || (g === 'rmp' && isRmp(a.name));
  ctx.main.innerHTML = String(html`<section class="page">
    <div class="deskhead"><h1 class="poster tight">Artists</h1>${ctx.artist && !isCoord(ctx) ? html`<a class="btn ghost" href="#/groups/new">Start a group</a>` : ''}</div>
    <p class="lede">Local and independent artists and DJs. Follow the ones you like to see their shows first. Looking for who puts on shows? See <a href="#/coordinators">event coordinators</a>. Need photos or video? See <a href="#/media">media creators</a>.</p>
    <div class="filters">
      <input class="search" id="q" type="search" placeholder="Search by name, genre or neighborhood" aria-label="Search artists" value="${params.q || ''}">
      <div class="seg" role="radiogroup" aria-label="Which artists">
        <button role="radio" aria-checked="${!pick}" data-grp="">Everyone</button><button role="radio" aria-checked="${pick === 'dj'}" data-grp="dj">DJs</button>${groupsList.map(g => html`<button role="radio" aria-checked="${pick === g.id}" data-grp="${g.id}">${g.name}${g.id === 'rmp' ? ' roster' : ''}</button>`)}
      </div>
    </div>
    <ul class="roster" id="roster"></ul>
  </section>`);
  const draw = () => {
    const q = $('#q').value.trim().toLowerCase();
    const hits = artists.filter(a => a.kind !== 'organizer' && (!pick || member(a, pick)) && (!q || [a.name, a.genre, a.hood, a.city].join(' ').toLowerCase().includes(q)))
      .sort((a, b) => member(b, 'rmp') - member(a, 'rmp') || !!b.verified - !!a.verified);
    $('#roster').innerHTML = hits.length ? String(html`${hits.map(a => html`<li><a href="#/artist/${a.id}" class="${member(a, 'rmp') ? 'is-rmp' : ''}">${avatar(a.name, a.photoURL)}<span><b>${a.name}${verifiedMark(a)}${rmpBadge(a.name)}${groupBadges(a.groups, ctx, a.name)}</b><span class="muted">${[kindLabel(a), a.genre, a.hood || a.city].filter(Boolean).join(', ')}</span></span></a></li>`)}`)
      : String(html`<li class="empty">${pick === 'dj' ? 'No DJs match.' : pick && pick !== 'rmp' ? html`No artists are in this group yet.` : pick ? html`No RMP artists have Nightdrive profiles yet. Roster artists sign up as artists using the same name as on <a href="${RMP.site}#artists" target="_blank" rel="noopener">the RMP site</a>.` : `No artists match “${q}”.`}</li>`);
  };
  $('#q').oninput = draw;
  $$('[data-grp]').forEach(b => b.onclick = () => { pick = b.dataset.grp; $$('[data-grp]').forEach(x => x.setAttribute('aria-checked', String(x === b))); draw(); });
  draw();
}

const LINK_NAMES = { 'instagram.com': 'Instagram', 'youtube.com': 'YouTube', 'youtu.be': 'YouTube', 'tiktok.com': 'TikTok', 'soundcloud.com': 'SoundCloud',
  'bandcamp.com': 'Bandcamp', 'music.apple.com': 'Apple Music', 'x.com': 'X', 'twitter.com': 'X', 'facebook.com': 'Facebook', 'open.spotify.com': 'Spotify', 'linktr.ee': 'Linktree' };
const linkName = u => { const h = u.hostname.replace(/^www\./, ''); return LINK_NAMES[h] || LINK_NAMES[h.split('.').slice(-2).join('.')] || h; };

// Products from the artist's Shopify store. Cart and checkout happen on Shopify.
async function shopifyMerch(cfg, a /* { name } */) {
  const { loadProducts, storeCart, shopMoney, checkSettings } = await import('../shopify.js');
  const box = $('#shopMerch'), panel = $('#shopCart');
  if (!box) return;
  if (checkSettings(cfg)) { box.innerHTML = String(html`<p class="muted">The store isn’t set up correctly.</p>`); return; }
  const cart = storeCart(cfg);
  let products;
  try { products = await loadProducts(cfg); }
  catch { box.innerHTML = String(html`<p class="muted">The store couldn’t load right now. <a href="https://${cfg.domain}" target="_blank" rel="noopener">Visit ${a.name}’s store</a></p>`); return; }
  if (!products.length) { box.innerHTML = String(html`<p class="muted">No products in the store yet.</p>`); return; }
  const drawCart = () => {
    const c = cart.get();
    if (!c?.totalQuantity) { panel.hidden = true; return; }
    panel.hidden = false;
    panel.innerHTML = String(html`<div class="sc-head"><b>Your ${a.name} cart</b><span class="muted small">${c.totalQuantity} item${c.totalQuantity === 1 ? '' : 's'}, ${shopMoney(c.cost.subtotalAmount)}</span></div>
      <ul class="plain sc-lines">${c.lines.nodes.map(l => html`<li><span>${l.merchandise.product.title}${l.merchandise.title !== 'Default Title' ? html` <span class="muted">${l.merchandise.title}</span>` : ''}</span>
        <span class="qty"><button class="btn ghost sm" data-q="${l.id}" data-n="${l.quantity - 1}" aria-label="One fewer">−</button><b>${l.quantity}</b><button class="btn ghost sm" data-q="${l.id}" data-n="${l.quantity + 1}" aria-label="One more">+</button></span></li>`)}</ul>
      ${/^https:\/\//.test(c.checkoutUrl) ? html`<a class="btn wide" href="${c.checkoutUrl}">Check out on Shopify</a>` : ''}
      <p class="small muted center">Shipping and returns are handled by ${a.name}’s store.</p>`);
    panel.querySelectorAll('[data-q]').forEach(b => b.onclick = () => change(() => cart.setQty(b.dataset.q, Number(b.dataset.n))));
  };
  const change = async work => { try { await work(); } catch (e) { toast(e.message || 'The cart couldn’t be updated.', 'bad'); } drawCart(); };
  box.innerHTML = String(html`<div class="merch">${products.map(p => {
    const vs = p.variants.nodes, first = vs.find(v => v.availableForSale) || vs[0];
    return html`<form class="item shopitem" data-p="${p.id}">
      <div class="pic ${p.featuredImage ? '' : 'noimg'}">${p.featuredImage ? html`<img src="${p.featuredImage.url}" alt="${p.featuredImage.altText || ''}" loading="lazy">` : html`<span aria-hidden="true">${p.title.slice(0, 1)}</span>`}</div>
      <span class="iname"><b>${p.title}</b><span class="price">${shopMoney(first.price)}</span></span>
      <div class="row tight">${vs.length > 1 ? html`<select name="v" aria-label="Option for ${p.title}">${vs.map(v => html`<option value="${v.id}" ${v.id === first.id ? 'selected' : ''} ${v.availableForSale ? '' : 'disabled'}>${v.title}${v.availableForSale ? '' : ' (sold out)'}</option>`)}</select>` : html`<input type="hidden" name="v" value="${first.id}">`}
        <button class="btn sm" ${vs.some(v => v.availableForSale) ? '' : 'disabled'}>${vs.some(v => v.availableForSale) ? 'Add to cart' : 'Sold out'}</button></div>
    </form>`;
  })}</div><p class="small muted shopnote">Sold through ${a.name}’s Shopify store.</p>`);
  box.querySelectorAll('.shopitem').forEach(f => {
    const p = products.find(x => x.id === f.dataset.p);
    f.v.onchange = () => { const v = p.variants.nodes.find(x => x.id === f.v.value); f.querySelector('.price').textContent = shopMoney(v.price); };
    f.onsubmit = e => { e.preventDefault(); const btn = f.querySelector('button'); btn.disabled = true;
      change(async () => { await cart.add(f.v.value); toast(`Added ${p.title}.`, 'good'); }).finally(() => { btn.disabled = false; panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }); };
  });
  await cart.restore(); drawCart();
}

// ---------- event coordinators ----------
export async function coordinators(ctx) {
  const list = (await ctx.api.listArtists()).filter(a => a.kind === 'organizer').sort((a, b) => !!b.verified - !!a.verified || a.name.localeCompare(b.name));
  if (ctx.stale()) return;
  ctx.main.innerHTML = String(html`<section class="page">
    <h1 class="poster tight">Event coordinators</h1>
    <p class="lede">The people and companies putting on shows. Follow them to see their events first.</p>
    <div class="filters"><input class="search" id="q" type="search" placeholder="Search by name, kind of event or city" aria-label="Search event coordinators"></div>
    <ul class="roster" id="roster"></ul>
  </section>`);
  const draw = () => {
    const q = $('#q').value.trim().toLowerCase();
    const hits = list.filter(a => !q || [a.name, a.genre, a.hood, a.city].join(' ').toLowerCase().includes(q));
    $('#roster').innerHTML = hits.length ? String(html`${hits.map(a => html`<li><a href="#/coordinator/${a.id}">${avatar(a.name, a.photoURL)}<span><b>${a.name}${verifiedMark(a)}</b><span class="muted small">${[a.genre, a.hood || a.city].filter(Boolean).join(', ')}</span></span></a></li>`)}`)
      : String(html`<li class="empty">${list.length ? 'No one matches that search.' : 'No event coordinators on Nightdrive yet.'}</li>`);
  };
  $('#q').oninput = draw;
  draw();
}

// A coordinator's public page: their events and the artists they book, not music.
export async function coordinator(ctx, params, id) {
  const a = await ctx.api.getArtist(id);
  if (!a) throw new Error('This event coordinator doesn’t have a profile.');
  if (a.kind !== 'organizer') return artist(ctx, params, id);
  if ((a.hidden || a.retired) && !ctx.isAdmin && ctx.user?.uid !== id) throw new Error('This page isn’t available.');
  const [shows, followers] = await Promise.all([ctx.api.showsByArtist(id), ctx.api.followerCount(id)]);
  const now = Date.now();
  const live = shows.filter(s => s.status !== 'cancelled' && !s.hidden && (isAnnounced(s) || ctx.user?.uid === id));
  const upcoming = live.filter(s => toMs(s.startsAt) > now - 6 * 3600e3);
  const past = live.filter(s => !upcoming.includes(s)).reverse();
  // everyone they've booked, newest events first
  const lineups = await Promise.all([...upcoming, ...past.slice(0, 12)].map(s => ctx.api.lineupForShow(s.id).catch(() => [])));
  if (ctx.stale()) return;
  const booked = new Map();
  lineups.flat().filter(l => l.status === 'accepted').forEach(l => booked.set(l.artistId, l.artistName));
  const otherNames = [...new Set([...upcoming, ...past.slice(0, 12)].flatMap(s => s.otherArtists || []))];
  const own = ctx.user?.uid === id;
  const links = String(a.links || '').split(/[\s,]+/).filter(l => /^https?:\/\//.test(l)).map(l => { try { return new URL(l); } catch { return null; } }).filter(Boolean);
  const stat = (n, one, many) => html`<li><b>${n}</b> ${n === 1 ? one : many}</li>`;
  ctx.main.innerHTML = String(html`<section class="page artistpage coordpage">
    <header class="profile">
      ${avatar(a.name, a.photoURL, 'xl')}
      <div>
        <h1 class="poster tight">${a.name}${verifiedMark(a)}</h1>
        <p class="ameta">${['Event coordinator', a.genre, a.hood || a.city].filter(Boolean).join(', ')}${groupBadges(a.groups, ctx, a.name, true)}</p>
        <ul class="astats"><li><b id="fc">${followers}</b> follower${followers === 1 ? '' : 's'}</li>${stat(upcoming.length, 'upcoming event', 'upcoming events')}${past.length ? stat(past.length, 'past event', 'past events') : ''}</ul>
        <div class="row profacts"><span id="follow"></span><button class="btn ghost" id="shareArtist">Share</button>${own ? html`<a class="btn ghost" href="#/dash?tab=profile">Edit profile</a>` : ''}${ctx.isAdmin ? html`<button class="btn ghost" id="adminGroups">Groups</button>${!own ? html`<button class="btn ghost" id="adminBan">Ban</button>` : ''}` : ''}</div>
      </div>
    </header>

    ${a.bio || links.length ? html`<section class="about" aria-label="About ${a.name}">
      ${a.bio ? html`<p class="prose" data-noi18n>${a.bio}</p>` : ''}
      ${links.length ? html`<p class="links">${links.map(u => html`<a class="pill" href="${u.href}" target="_blank" rel="noopener">${linkName(u)}</a>`)}</p>` : ''}
    </section>` : own ? html`<p class="note">Add a bio and links in <a href="#/dash?tab=profile">your profile</a>.</p>` : ''}

    <div id="gives" class="givestrip"></div>
    <h2 class="h2">Upcoming events</h2>
    ${upcoming.length ? stubList(upcoming, { hideArtist: true })
      : empty(own ? 'You have no upcoming events.' : 'No events on the calendar right now.', own ? html`<a class="btn" href="#/dash?tab=shows&new=1">Add an event</a>` : '')}

    ${booked.size || otherNames.length ? html`<h2 class="h2">Artists they’ve booked</h2>
      <p class="links">${[...booked].map(([aid, n]) => html`<a class="pill" href="#/artist/${aid}">${n}</a>`)}${otherNames.map(n => html`<span class="pill">${n}</span>`)}</p>` : ''}

    <section class="reviewsbox" id="reviews" aria-label="Reviews"></section>
    ${past.length ? html`<h2 class="h2">Past events</h2><ul class="plain pastlist">${past.slice(0, 8).map(s => html`<li><a href="#/show/${s.id}">${s.title}</a> <span class="muted small">${new Date(toMs(s.startsAt)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}, ${s.venue}</span></li>`)}</ul>` : ''}

  </section>`);
  $('#adminBan')?.addEventListener('click', () => banModal(ctx, { uid: a.id, name: a.name, isArtist: true }, () => ctx.go('#/admin?tab=bans')));
  $('#shareArtist').onclick = () => shareProfile(a, id);
  followButton(ctx, a, $('#follow'));
  giveawayCards(ctx, $('#gives'), { field: 'hostId', id });
  profileReviews(ctx, $('#reviews'), id);
  $('#adminGroups')?.addEventListener('click', () => groupsModal(ctx, a, () => ctx.go(`#/coordinator/${id}?r=${Date.now()}`)));
  $('#follow').addEventListener('follow-change', async () => { $('#fc').textContent = await ctx.api.followerCount(id); });
}

export async function artist(ctx, params, id) {
  const a = await ctx.api.getArtist(id);
  if (!a) throw new Error('This artist doesn’t have a profile.');
  if (a.kind === 'organizer') return coordinator(ctx, params, id);
  if (a.hidden && !ctx.isAdmin) throw new Error('This artist page isn’t available.');
  const [shows, merch, followers, gigs] = await Promise.all([ctx.api.showsByArtist(id), ctx.api.listMerch(id), ctx.api.followerCount(id), ctx.api.performingAt(id).catch(() => [])]);
  // shows this artist is on the lineup for (another artist or group hosts them)
  const guestShows = (await Promise.all(gigs.filter(l => toMs(l.startsAt) > Date.now() - 6 * 3600e3).map(l => ctx.api.getShow(l.showId).catch(() => null))))
    .filter(x => x && x.status !== 'cancelled' && isAnnounced(x)).sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt));
  if (ctx.stale()) return;
  const upcoming = shows.filter(s => toMs(s.startsAt) > Date.now() - 6 * 3600e3 && s.status !== 'cancelled' && (isAnnounced(s) || ctx.user?.uid === id));
  const played = shows.filter(s => toMs(s.startsAt) <= Date.now() - 6 * 3600e3).length;
  const forSale = merch.filter(m => m.active !== false);
  const own = ctx.user?.uid === id;

  const sp = spotifyInfo(a.spotify);
  const shop = a.shopify?.domain && a.shopify?.token ? a.shopify : null;
  const links = String(a.links || '').split(/[\s,]+/).filter(l => /^https?:\/\//.test(l)).map(l => { try { return new URL(l); } catch { return null; } }).filter(Boolean);
  const stat = (n, one, many) => html`<li><b>${n}</b> ${n === 1 ? one : many}</li>`;
  ctx.main.innerHTML = String(html`<section class="page artistpage">
    <header class="profile">
      ${avatar(a.name, a.photoURL, 'xl')}
      <div>
        <h1 class="poster tight">${a.name}${verifiedMark(a)}</h1>
        <p class="ameta">${[kindLabel(a), a.genre, a.hood || a.city].filter(Boolean).join(', ')}${groupBadges(a.groups, ctx, a.name, true)}${isRmp(a.name) ? html`<a class="rmpbadge" href="${RMP.site}#artists" target="_blank" rel="noopener" title="See ${a.name} on the RMP site">RMP</a>` : ''}</p>
        <ul class="astats"><li><b id="fc">${followers}</b> follower${followers === 1 ? '' : 's'}</li>${stat(upcoming.length, 'upcoming show', 'upcoming shows')}${played ? stat(played, 'show played', 'shows played') : ''}</ul>
        <div class="row profacts"><span id="bookBtn"></span><span id="follow"></span><button class="btn ghost" id="shareArtist">Share</button><a class="btn ghost" href="#/epk/${id}">Press kit</a><span id="friendBtn"></span>${own ? html`<a class="btn ghost" href="#/dash?tab=profile">Edit profile</a>` : ''}${ctx.isAdmin ? html`<button class="btn ghost" id="adminGroups">Groups</button>${!own ? html`<button class="btn ghost" id="adminBan">Ban</button>` : ''}` : ''}</div>
      </div>
    </header>

    ${a.bio || links.length || sp ? html`<section class="about" aria-label="About ${a.name}">
      ${a.bio ? html`<p class="prose" data-noi18n>${a.bio}</p>` : ''}
      ${links.length ? html`<p class="links">${links.map(u => html`<a class="pill" href="${u.href}" target="_blank" rel="noopener">${linkName(u)}</a>`)}</p>` : ''}
      ${sp ? html`<div class="listen">${spotifyPlayer(sp, `${a.name} on Spotify`)}</div>` : ''}
    </section>` : own ? html`<p class="note">Add a bio, links and your Spotify in <a href="#/dash?tab=profile">your profile</a>.</p>` : ''}

    <div class="row between wrap"><h2 class="h2">Shows</h2><button class="linkish small" id="calFollow">Add their shows to my calendar</button></div>
    ${guestShows.length ? html`<h3 class="h3 subhead">Also performing at</h3>${stubList(guestShows)}${upcoming.length ? html`<h3 class="h3 subhead">Hosting</h3>` : ''}` : ''}
    ${upcoming.length ? stubList(upcoming, { hideArtist: true })
      : guestShows.length ? '' : empty(own ? 'You have no upcoming shows.' : 'No shows on the calendar right now.', own ? html`<a class="btn" href="#/dash?tab=shows&new=1">Add a show</a>` : '')}

    <section class="givesec" aria-label="Giveaways"><h2 class="h2">Giveaways</h2><div id="gives" class="givestrip"></div></section>
    ${merchSection({ items: forSale, shop, own, ownHint: html`<a class="btn" href="#/dash?tab=merch">Add merch</a>` })}
    <section class="reviewsbox" id="reviews" aria-label="Reviews"></section>
  </section>`);

  wireMerch(ctx, { items: forSale, shop, name: a.name });
  $('#adminBan')?.addEventListener('click', () => banModal(ctx, { uid: a.id, name: a.name, isArtist: true }, () => ctx.go('#/admin?tab=bans')));
  $('#shareArtist').onclick = () => shareProfile(a, id);
  followButton(ctx, a, $('#follow'));
  giveawayCards(ctx, $('#gives'), { field: 'hostId', id });
  friendButton(ctx, $('#friendBtn'), { uid: id, name: a.name });
  $('#calFollow')?.addEventListener('click', () => cal.follow('artist', id, a.name));
  if (a.kind !== 'organizer' && a.kind !== 'media') bookButton(ctx, $('#bookBtn'), a, id, params.book === '1');
  profileReviews(ctx, $('#reviews'), id);
  $('#adminGroups')?.addEventListener('click', () => groupsModal(ctx, a, () => ctx.go(`#/artist/${id}?r=${Date.now()}`)));
  $('#follow').addEventListener('follow-change', async () => { $('#fc').textContent = await ctx.api.followerCount(id); });
}

// ---------- merch, shared by artist pages and group pages ----------
// items: Nightdrive merch; shop: { domain, token, collection } for a Shopify store (its products replace the
// Nightdrive items when connected). Each Nightdrive item is sold by its own artistId.
export function merchSection({ items = [], shop = null, own = false, ownHint = '', title = 'Merch' }) {
  if (!items.length && !shop && !own) return '';
  return html`<h2 class="h2">${title}</h2>
    ${shop ? html`<div class="shopmerch" id="shopMerch"><p class="muted">Loading the store…</p></div>
      <aside class="shopcart card" id="shopCart" hidden aria-label="Shopify cart"></aside>` : ''}
    ${items.length && !shop ? html`<div class="merch">${items.map(m => {
      const out = m.stock != null && m.stock !== '' && Number(m.stock) <= 0;
      return html`<form class="item" data-id="${m.id}">
        <div class="pic ${m.photoURL ? '' : 'noimg'}">${m.photoURL ? html`<img src="${m.photoURL}" alt="" loading="lazy">` : html`<span aria-hidden="true">${m.name.slice(0, 1)}</span>`}</div>
        <span class="iname"><b>${m.name}</b><span class="price">${money(m.price)}</span></span>
        ${m.desc ? html`<span class="muted small">${m.desc}</span>` : ''}
        ${out ? html`<span class="flag">Sold out</span>` : html`<div class="row tight">
          ${m.sizes?.length ? html`<select name="size" aria-label="Size" required><option value="">Size</option>${m.sizes.map(z => html`<option>${z}</option>`)}</select>` : ''}
          <button class="btn sm">Add to cart</button></div>`}
      </form>`;
    })}</div>` : own && !shop ? empty('Nothing for sale yet.', ownHint) : ''}`;
}
export function wireMerch(ctx, { items = [], shop = null, name = '' }) {
  if (shop) shopifyMerch(shop, { name });
  $$('.item[data-id]').forEach(f => f.onsubmit = async e => {
    e.preventDefault();
    // one seller per cart: an artist, or a group (whose merch can come from several members)
    const m = items.find(x => x.id === f.dataset.id), size = f.size?.value || null, seller = m.groupId ? `group:${m.groupId}` : m.artistId;
    let cart = getCart();
    if (cart.artistId && cart.artistId !== seller && cart.items.length) {
      if (!await confirmBox('Your cart has merch from another seller. Checkout is one seller at a time. Start a new cart?', 'Start new cart')) return;
      cart = { artistId: seller, items: [] };
    }
    cart.artistId = seller;
    const line = cart.items.find(l => l.merchId === m.id && l.size === size);
    if (line) line.qty++; else cart.items.push({ merchId: m.id, size, qty: 1 });
    setCart(cart);
    addToCart({ id: m.id, name: m.name, value: m.price });
    toast(`Added ${m.name}${size ? ` (${size})` : ''}.`, 'good');
    drawCartLink();
  });
  drawCartLink();
}

const CART = 'bl_cart';
const getCart = () => { try { return JSON.parse(localStorage.getItem(CART)) || { items: [] }; } catch { return { items: [] }; } };
const setCart = c => localStorage.setItem(CART, JSON.stringify(c));
function drawCartLink() {
  const n = getCart().items.reduce((a, l) => a + l.qty, 0);
  let el = $('#cartlink');
  if (!n) { el?.remove(); return; }
  if (!el) { el = document.createElement('a'); el.id = 'cartlink'; el.href = '#/cart'; el.className = 'cartlink'; document.body.append(el); }
  el.textContent = `Cart (${n})`;
}
window.addEventListener('hashchange', () => { if (!/^#\/(artist|group|cart)/.test(location.hash)) $('#cartlink')?.remove(); });

export async function cart(ctx) {
  $('#cartlink')?.remove();
  const c = getCart();
  const merch = Object.fromEntries((await Promise.all(c.items.map(l => ctx.api.getMerch(l.merchId)))).filter(Boolean).map(m => [m.id, m]));
  const gid = String(c.artistId || '').startsWith('group:') ? c.artistId.slice(6) : null;
  const a = gid ? await ctx.api.getGroup(gid) : c.artistId ? await ctx.api.getArtist(c.artistId) : null;
  if (ctx.stale()) return;
  c.items = c.items.filter(l => merch[l.merchId]);
  const total = c.items.reduce((s, l) => s + merch[l.merchId].price * l.qty, 0);
  // sales tax at the seller's rate, added at checkout (the same rounding the server uses)
  const tPct = sellerTax(a, 'merch'), tax = taxOn(total, tPct);
  ctx.main.innerHTML = String(html`<section class="page narrow">
    <h1 class="poster">Cart</h1>
    ${c.items.length ? html`<p class="muted">Merch from <a href="${gid ? `#/group/${gid}` : `#/artist/${c.artistId}`}">${a?.name || 'this seller'}</a></p>
      <table class="tbl"><thead><tr><th>Item</th><th>Qty</th><th class="num">Price</th><th></th></tr></thead><tbody>
      ${c.items.map((l, i) => html`<tr><td>${merch[l.merchId].name}${l.size ? html` <span class="muted">(${l.size})</span>` : ''}</td>
        <td><input class="qty" type="number" min="1" max="20" value="${l.qty}" data-i="${i}" aria-label="Quantity"></td>
        <td class="num">${money(merch[l.merchId].price * l.qty)}</td><td><button class="linkish" data-rm="${i}">Remove</button></td></tr>`)}
      </tbody><tfoot>${tax ? html`<tr><td colspan="2">Subtotal</td><td class="num">${money(total)}</td><td></td></tr>
        <tr><td colspan="2">Sales tax (${tPct}%)</td><td class="num">${money(tax)}</td><td></td></tr>` : ''}
        <tr><th colspan="2">Total before shipping</th><th class="num">${money(total + tax)}</th><th></th></tr></tfoot></table>
      <div class="row end"><button class="btn" id="pay">Check out</button></div>
      <p class="small muted agree" style="text-align:right">By checking out, you agree to the <a href="#/terms">Terms of Use</a>.</p>
      <p class="hint">You’ll add your shipping address at checkout.</p>`
    : empty('Your cart is empty.', html`<a class="btn" href="#/artists">Browse artists</a>`)}
  </section>`);
  $$('[data-rm]').forEach(b => b.onclick = () => { c.items.splice(+b.dataset.rm, 1); setCart(c); cart(ctx); });
  $$('.qty').forEach(q => q.onchange = () => { c.items[+q.dataset.i].qty = Math.max(1, Math.min(20, parseInt(q.value) || 1)); setCart(c); cart(ctx); });
  $('#pay')?.addEventListener('click', e => {
    if (!ctx.requireUser()) return;
    busy(e.currentTarget, async () => {
      const r = await ctx.api.checkout({ kind: 'merch', items: c.items });
      location.href = r.url; // cart clears once payment goes through (see fan.paid)
    });
  });
}
