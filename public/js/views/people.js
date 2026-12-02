// Artists directory, artist page (follow, shows, merch) and the merch cart.
import { html, $, $$, money, toast, busy, avatar, confirmBox, spotifyInfo, spotifyPlayer } from '../ui.js';
import { toMs } from '../logic.js';
import { stubList, followButton, empty, rmpBadge, groupBadges, verifiedMark, inGroup } from './parts.js';
import { groupsModal } from './admin.js';
import { isRmp, RMP } from '../brand.js';

export async function list(ctx, params) {
  const artists = await ctx.api.listArtists();
  if (ctx.stale()) return;
  const groupsList = ctx.groups.length ? ctx.groups : [{ id: 'rmp', name: 'RMP' }];
  let pick = params.group || (params.rmp === '1' ? 'rmp' : '');
  const member = (a, g) => inGroup(a, g) || (g === 'rmp' && isRmp(a.name));
  ctx.main.innerHTML = String(html`<section class="page">
    <h1 class="poster">Artists</h1>
    <div class="filters">
      <input class="search" id="q" type="search" placeholder="Search by name, genre or neighborhood" aria-label="Search artists" value="${params.q || ''}">
      <div class="seg" role="radiogroup" aria-label="Which artists">
        <button role="radio" aria-checked="${!pick}" data-grp="">Everyone</button>${groupsList.map(g => html`<button role="radio" aria-checked="${pick === g.id}" data-grp="${g.id}">${g.name}${g.id === 'rmp' ? ' roster' : ''}</button>`)}
      </div>
    </div>
    <ul class="roster" id="roster"></ul>
  </section>`);
  const draw = () => {
    const q = $('#q').value.trim().toLowerCase();
    const hits = artists.filter(a => (!pick || member(a, pick)) && (!q || [a.name, a.genre, a.hood, a.city].join(' ').toLowerCase().includes(q)))
      .sort((a, b) => member(b, 'rmp') - member(a, 'rmp') || !!b.verified - !!a.verified);
    $('#roster').innerHTML = hits.length ? String(html`${hits.map(a => html`<li><a href="#/artist/${a.id}" class="${member(a, 'rmp') ? 'is-rmp' : ''}">${avatar(a.name, a.photoURL)}<span><b>${a.name}${verifiedMark(a)}${rmpBadge(a.name)}${groupBadges(a.groups, ctx, a.name)}</b><span class="muted">${[a.genre, a.hood || a.city].filter(Boolean).join(', ')}</span></span></a></li>`)}`)
      : String(html`<li class="empty">${pick && pick !== 'rmp' ? html`No artists are in this group yet.` : pick ? html`No RMP artists have Nightdrive profiles yet. Roster artists sign up as artists using the same name as on <a href="${RMP.site}#artists" target="_blank" rel="noopener">the RMP site</a>.` : `No artists match “${q}”.`}</li>`);
  };
  $('#q').oninput = draw;
  $$('[data-grp]').forEach(b => b.onclick = () => { pick = b.dataset.grp; $$('[data-grp]').forEach(x => x.setAttribute('aria-checked', String(x === b))); draw(); });
  draw();
}

export async function artist(ctx, params, id) {
  const a = await ctx.api.getArtist(id);
  if (!a) throw new Error('This artist doesn’t have a profile.');
  const [shows, merch, followers] = await Promise.all([ctx.api.showsByArtist(id), ctx.api.listMerch(id), ctx.api.followerCount(id)]);
  if (ctx.stale()) return;
  const upcoming = shows.filter(s => toMs(s.startsAt) > Date.now() - 6 * 3600e3 && s.status !== 'cancelled');
  const played = shows.filter(s => toMs(s.startsAt) <= Date.now() - 6 * 3600e3).length;
  const forSale = merch.filter(m => m.active !== false);
  const own = ctx.user?.uid === id;

  ctx.main.innerHTML = String(html`<section class="page">
    <header class="profile">
      ${avatar(a.name, a.photoURL, 'xl')}
      <div>
        <h1 class="poster tight">${a.name}${verifiedMark(a)}</h1>
        <p class="muted">${[a.genre, a.hood || a.city].filter(Boolean).join(', ')}${groupBadges(a.groups, ctx, a.name)}${isRmp(a.name) ? html` <a class="rmpbadge lg" href="${RMP.site}#artists" target="_blank" rel="noopener" title="See ${a.name} on the RMP site">RMP artist</a>` : ''}</p>
        <p class="counts"><span id="fc">${followers}</span> followers, ${upcoming.length} upcoming show${upcoming.length === 1 ? '' : 's'}, ${played} played</p>
        <div class="row"><span id="follow"></span>${own ? html`<a class="btn ghost" href="#/dash?tab=profile">Edit profile</a>` : ''}${ctx.isAdmin ? html`<button class="btn ghost" id="adminGroups">Groups and verified</button>` : ''}</div>
      </div>
    </header>
    ${a.bio ? html`<p class="prose">${a.bio}</p>` : ''}
    ${(() => { const sp = spotifyInfo(a.spotify); return sp ? html`<section class="listen" aria-label="Listen to ${a.name}">${spotifyPlayer(sp, `${a.name} on Spotify`)}<a class="btn ghost spotify-btn" href="${sp.url}" target="_blank" rel="noopener">Listen on Spotify</a></section>` : ''; })()}
    ${a.links ? html`<p class="links">${a.links.split(/[\s,]+/).filter(l => /^https?:\/\//.test(l)).map(l => html`<a href="${l}" target="_blank" rel="noopener">${new URL(l).hostname.replace('www.', '')}</a>`)}</p>` : ''}
    <h2 class="h2">Upcoming shows</h2>
    ${upcoming.length ? stubList(upcoming) : empty(own ? 'You have no upcoming shows.' : `${a.name} has no shows on the calendar right now. Follow to see new ones in My stuff.`, own ? html`<a class="btn" href="#/dash?tab=shows&new=1">Add a show</a>` : '')}
    <h2 class="h2">Merch</h2>
    ${forSale.length ? html`<div class="merch">${forSale.map(m => {
      const out = m.stock != null && m.stock !== '' && Number(m.stock) <= 0;
      return html`<form class="item" data-id="${m.id}">
        <div class="pic">${m.photoURL ? html`<img src="${m.photoURL}" alt="" loading="lazy">` : html`<span aria-hidden="true">${m.name.slice(0, 1)}</span>`}</div>
        <b>${m.name}</b><span class="price">${money(m.price)}</span>
        ${m.desc ? html`<span class="muted small">${m.desc}</span>` : ''}
        ${out ? html`<span class="flag">Sold out</span>` : html`<div class="row tight">
          ${m.sizes?.length ? html`<select name="size" aria-label="Size" required><option value="">Size</option>${m.sizes.map(z => html`<option>${z}</option>`)}</select>` : ''}
          <button class="btn sm">Add to cart</button></div>`}
      </form>`;
    })}</div>` : empty(own ? 'Add merch from your Artist desk.' : 'No merch for sale yet.')}
  </section>`);

  followButton(ctx, a, $('#follow'));
  $('#adminGroups')?.addEventListener('click', () => groupsModal(ctx, a, () => ctx.go(`#/artist/${id}?r=${Date.now()}`)));
  $('#follow').addEventListener('follow-change', async () => { $('#fc').textContent = await ctx.api.followerCount(id); });
  $$('.item').forEach(f => f.onsubmit = async e => {
    e.preventDefault();
    const m = forSale.find(x => x.id === f.dataset.id), size = f.size?.value || null;
    let cart = getCart();
    if (cart.artistId && cart.artistId !== id && cart.items.length) {
      if (!await confirmBox(`Your cart has merch from another artist. Checkout is one artist at a time. Start a new cart with ${a.name}?`, 'Start new cart')) return;
      cart = { artistId: id, items: [] };
    }
    cart.artistId = id;
    const line = cart.items.find(l => l.merchId === m.id && l.size === size);
    if (line) line.qty++; else cart.items.push({ merchId: m.id, size, qty: 1 });
    setCart(cart);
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
window.addEventListener('hashchange', () => { if (!location.hash.startsWith('#/artist/') && !location.hash.startsWith('#/cart')) $('#cartlink')?.remove(); });

export async function cart(ctx) {
  $('#cartlink')?.remove();
  const c = getCart();
  const merch = Object.fromEntries((await Promise.all(c.items.map(l => ctx.api.getMerch(l.merchId)))).filter(Boolean).map(m => [m.id, m]));
  const a = c.artistId ? await ctx.api.getArtist(c.artistId) : null;
  if (ctx.stale()) return;
  c.items = c.items.filter(l => merch[l.merchId]);
  const total = c.items.reduce((s, l) => s + merch[l.merchId].price * l.qty, 0);
  ctx.main.innerHTML = String(html`<section class="page narrow">
    <h1 class="poster">Cart</h1>
    ${c.items.length ? html`<p class="muted">Merch from <a href="#/artist/${c.artistId}">${a?.name || 'this artist'}</a></p>
      <table class="tbl"><thead><tr><th>Item</th><th>Qty</th><th class="num">Price</th><th></th></tr></thead><tbody>
      ${c.items.map((l, i) => html`<tr><td>${merch[l.merchId].name}${l.size ? html` <span class="muted">(${l.size})</span>` : ''}</td>
        <td><input class="qty" type="number" min="1" max="20" value="${l.qty}" data-i="${i}" aria-label="Quantity"></td>
        <td class="num">${money(merch[l.merchId].price * l.qty)}</td><td><button class="linkish" data-rm="${i}">Remove</button></td></tr>`)}
      </tbody><tfoot><tr><th colspan="2">Total before shipping</th><th class="num">${money(total)}</th><th></th></tr></tfoot></table>
      <div class="row end"><button class="btn" id="pay">Check out</button></div>
      <p class="hint">You’ll enter your shipping address on Stripe’s secure checkout page. ${a?.name || 'The artist'} ships your order.</p>`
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
