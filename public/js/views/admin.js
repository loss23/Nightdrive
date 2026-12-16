// Admin desk: groups (like RMP), who's in them, verified artists, other admins, and forum moderation.
import { html, $, $$, fmt, money, toast, busy, avatar, confirmBox, modal, shrinkImage, timeAgo } from '../ui.js';
import { field, tabs, empty, groupBadges, verifiedMark, inGroup, stripeText } from './parts.js';
import { FEES, FEE_KEYS, feePct, toMs } from '../logic.js';

const slug = s => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);

// The modal admins use on an artist (from the admin desk or the artist's own page).
export function groupsModal(ctx, a, done) {
  if (!ctx.groups.length) { toast('Create a group in Admin first.'); ctx.go('#/admin?tab=groups'); return; }
  const d = modal(html`<h2 class="h2">${a.name}</h2>
    <form id="gm" class="form">
      <fieldset class="field"><legend class="lbl">Groups</legend>
        <div class="checks">${ctx.groups.map(g => html`<label class="check"><input type="checkbox" name="g" value="${g.id}" ${inGroup(a, g.id) ? 'checked' : ''}> ${g.name}${g.fullName ? html` <span class="muted">${g.fullName}</span>` : ''}</label>`)}</div>
      </fieldset>
      <label class="check"><input type="checkbox" name="verified" ${a.verified ? 'checked' : ''}> Verified artist (shows a check mark by their name)</label>
      <div class="row end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn">Save</button></div>
    </form>`);
  $('#gm', d).onsubmit = e => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const groups = $$('[name=g]:checked', d).map(x => x.value), verified = $('[name=verified]', d).checked;
      const same = JSON.stringify([...groups].sort()) === JSON.stringify([...(a.groups || [])].sort());
      if (!same) await ctx.api.setArtistGroups(a.id, groups);
      if (verified !== !!a.verified) await ctx.api.setArtistVerified(a.id, verified);
      d.close(); toast(`Saved ${a.name}.`, 'good'); done?.();
    });
  };
}

// Ban dialog, used from the admin desk, artist pages and the forum.
export function banModal(ctx, { uid = '', name = '', isArtist = false }, done) {
  const d = modal(html`<form method="dialog" id="banf"><h2 class="h2">Ban ${name || 'this account'}</h2>
    <p class="muted">They won’t be able to post, buy, sell, scan tickets or change anything, and their email is blocked from new sign-ups. You can lift the ban later in Admin, Bans.</p>
    ${field('Reason (they’ll see this)', html`<textarea name="reason" rows="3" maxlength="500" placeholder="For example: listing fake shows"></textarea>`)}
    ${isArtist ? html`<label class="check"><input type="checkbox" name="hide" checked> Hide their artist page and their shows from the site</label>
      <p class="hint">Fans who already bought tickets can still open those shows. Shows with sales aren’t cancelled; ask the artist or contact buyers if a show won’t happen.</p>` : ''}
    <div class="row end"><button class="btn ghost" type="button" data-close>Cancel</button><button class="btn danger">Ban</button></div></form>`);
  $('#banf', d).onsubmit = e => {
    e.preventDefault();
    busy(e.submitter, async () => {
      await ctx.api.banUser({ uid, reason: e.target.reason.value.trim(), hide: !!e.target.hide?.checked });
      d.close(); toast(`${name || 'The account'} is banned.`, 'good'); done?.();
    });
  };
}

export async function page(ctx, params) {
  if (!ctx.requireUser()) return;
  if (!ctx.isAdmin) return claim(ctx);
  const tab = params.tab || 'members';
  ctx.main.innerHTML = String(html`<section class="page">
    <div class="deskhead"><h1 class="poster tight">Admin</h1></div>
    ${tabs([['members', 'Members'], ['groups', 'Groups'], ['artists', 'Artists'], ['admins', 'Admins'], ['forum', 'Forum'], ['fees', 'Fees'], ['gifts', 'Gift cards'], ['news', 'Announcements'], ['perks', 'Perks'], ['bans', 'Bans']], tab, '#/admin')}
    <div id="pane"><p class="muted">Loading…</p></div>
  </section>`);
  const pane = $('#pane');
  await ({ members: membersTab, groups: groupsTab, artists: artistsTab, admins: adminsTab, forum: forumTab, fees: feesTab, gifts: giftsTab, news: newsTab, perks: perksTab, bans: bansTab }[tab] || membersTab)(ctx, pane, params);
}

function claim(ctx) {
  ctx.main.innerHTML = String(html`<section class="page narrow">
    <h1 class="poster tight">Admin</h1>
    <div class="card"><p class="muted">Only for emails on the admin list.</p>
      <div class="row"><button class="btn" id="claim">Turn on admin</button></div></div>
  </section>`);
  $('#claim').onclick = e => busy(e.target, async () => {
    await ctx.api.claimAdmin(); await ctx.refresh();
    toast('You’re an admin now.', 'good'); ctx.go('#/admin?tab=groups&r=1');
  });
}

async function groupsTab(ctx, pane, params) {
  // editing a group happens on its own Manage page (shared with the group's admins)
  if (params.edit) { ctx.go(`#/group/${params.edit}/manage${params.payouts ? `?tab=profile&payouts=${params.payouts}` : ''}`); return; }
  const [groups, artists] = await Promise.all([ctx.api.listGroups(), ctx.api.listArtists()]);
  if (ctx.stale()) return;
  const count = g => artists.filter(a => inGroup(a, g)).length;
  const editing = params.edit ? groups.find(g => g.id === params.edit) : params.new ? {} : null;
  const orders = editing?.id ? await ctx.api.groupOrders(editing.id).catch(() => []) : [];
  pane.innerHTML = String(html`
    ${editing ? html`<form class="card form" id="gform">
        <h2 class="h2">${editing.id ? `Edit ${editing.name}` : 'New group'}</h2>
        <div class="grid2">
          ${field('Short name', html`<input name="name" required maxlength="40" value="${editing.name || ''}" placeholder="RMP">`, 'Shown on badges and filters.')}
          ${field('Full name (optional)', html`<input name="fullName" maxlength="120" value="${editing.fullName || ''}" placeholder="Remunerative Media Productions">`)}
        </div>
        ${field('About (optional)', html`<textarea name="description" rows="3" maxlength="1500">${editing.description || ''}</textarea>`)}
        <div class="grid2">
          ${field('Website (optional)', html`<input name="site" type="url" maxlength="300" value="${editing.site || ''}" placeholder="https://…">`)}
          ${field('Badge color', html`<input name="color" type="color" value="${editing.color || '#a875ff'}">`)}
        </div>
        ${field('Logo (optional)', html`<input name="logo" type="file" accept="image/*">`, editing.logoURL ? 'Leave empty to keep the current logo.' : '')}
        ${editing.id ? html`<div class="paybox" id="gpay"><b>Payouts for ${editing.name}</b>
          <p class="muted" id="gpayText">${editing.payoutsReady ? `Tickets for ${editing.name} shows and ${editing.name} merch are paid into the group’s own account.` : `Not set up. ${editing.name} shows and merch are paid to the member who posts them.`}</p>
          <div class="row"><button type="button" class="btn ${editing.payoutsReady ? 'ghost' : ''} sm" id="gpayGo">${editing.payoutsReady ? 'Open Stripe dashboard' : 'Set up payouts'}</button>${params.payouts ? html`<button type="button" class="btn ghost sm" id="gpayCheck">Check status</button>` : ''}</div>
        </div>` : ''}
        <details class="shopconnect" ${editing.shopify?.domain || params.shop ? 'open' : ''}><summary>Shopify store (optional)</summary>
          <p class="muted">Show the group’s Shopify products on its page (and the RMP site, for RMP). Checkout, shipping and returns happen on Shopify.</p>
          <div class="grid2">
            ${field('Store address', html`<input name="sdomain" value="${editing.shopify?.domain || ''}" placeholder="your-store.myshopify.com" autocapitalize="off" spellcheck="false">`)}
            ${field('Public Storefront access token', html`<input name="stoken" value="${editing.shopify?.token || ''}" autocomplete="off" spellcheck="false">`, 'From Shopify’s Headless channel. Never an Admin token (shpat_…).')}
          </div>
          ${field('Collection (optional)', html`<input name="scollection" value="${editing.shopify?.collection || ''}" placeholder="merch" autocapitalize="off" spellcheck="false">`)}
        </details>
        <div class="row end"><a class="btn ghost" href="#/admin?tab=groups">Cancel</a><button class="btn">${editing.id ? 'Save group' : 'Create group'}</button></div>
      </form>`
    : html`<div class="row"><a class="btn" href="#/admin?tab=groups&new=1">New group</a></div>`}
    ${editing?.id ? html`<section class="card gorders"><h2 class="h2 flush">${editing.name} merch orders (${orders.length})</h2>
      ${orders.length ? html`<div class="tblwrap"><table class="tbl"><thead><tr><th>Order</th><th>Items</th><th>Ship to</th><th>Status</th><th></th></tr></thead><tbody>
        ${orders.map(o => html`<tr><td>${fmt.date(o.createdAt)}<br><span class="small muted">${o.fanName || o.email || 'Fan'}</span></td>
          <td>${o.lines.map(l => `${l.qty} × ${l.name}${l.size ? ` (${l.size})` : ''}`).join(', ')}</td>
          <td>${o.shipping ? html`${o.shipping.name}<br><span class="small muted">${[o.shipping.address?.line1, o.shipping.address?.city, o.shipping.address?.state, o.shipping.address?.postal_code].filter(Boolean).join(', ')}</span>` : html`<span class="muted">Not given</span>`}</td>
          <td>${o.status === 'shipped' ? html`Shipped${o.tracking ? html`<br><span class="small muted">${o.tracking}</span>` : ''}` : 'Paid, to ship'}</td>
          <td class="acts">${o.status === 'paid' ? html`<button class="linkish" data-gship="${o.id}">Mark shipped</button>` : ''}</td></tr>`)}
      </tbody></table></div>` : html`<p class="muted">No orders yet. Paid orders for ${editing.name} merch show here, with the shipping address.</p>`}</section>` : ''}
    ${groups.length ? html`<ul class="grouplist">${groups.map(g => html`<li class="card">
        ${g.logoURL ? html`<img class="glogo" src="${g.logoURL}" alt="">` : html`<span class="glogo dot" style="--gc:${g.color || '#a875ff'}"></span>`}
        <div><b>${g.name}</b>${g.fullName ? html` <span class="muted">${g.fullName}</span>` : ''}<br><span class="small muted">${count(g.id)} artist${count(g.id) === 1 ? '' : 's'}</span></div>
        <div class="acts"><a href="#/group/${g.id}">View</a> <a href="#/admin?tab=artists&group=${g.id}">Members</a> <a href="#/group/${g.id}/manage">Manage</a> <button class="linkish" data-delg="${g.id}">Delete</button></div>
      </li>`)}</ul>` : empty('No groups yet. Create one, then add artists to it from the Artists tab.')}`);
  const gpayCheck = async () => {
    const st = await ctx.api.payoutInfo({ groupId: editing.id });
    $('#gpayText').textContent = st.ready ? `Payouts are on. ${editing.name} shows and merch are paid into the group’s own account.`
      : st.hasAccount ? 'Stripe is still checking the details, or more information is needed. Continue setup to finish.' : 'Not set up yet.';
    if (st.ready) { $('#gpayGo').textContent = 'Open Stripe dashboard'; $('#gpayGo').classList.add('ghost'); }
    return st;
  };
  $('#gpayGo')?.addEventListener('click', e => busy(e.currentTarget, async () => {
    if (!editing.payoutsReady && !await confirmBox(`Set up a Stripe payout account for ${editing.name}? You’ll enter the group’s business and bank details on Stripe. Once it’s ready, all ${editing.name} ticket and merch sales are paid into it.`, 'Continue to Stripe')) return;
    const r = await ctx.api.startPayouts({ groupId: editing.id });
    location.href = r.url;
  }));
  $('#gpayCheck')?.addEventListener('click', e => busy(e.currentTarget, gpayCheck));
  if (params.payouts && editing?.id) gpayCheck().catch(() => {});
  $('#gform')?.addEventListener('submit', e => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const f = e.target, v = Object.fromEntries(new FormData(f));
      const id = editing.id || slug(v.name);
      if (id.length < 2) throw new Error('Use a name with at least two letters or numbers.');
      if (!editing.id && groups.some(g => g.id === id)) throw new Error('A group with that name already exists.');
      if (v.site && !/^https?:\/\//.test(v.site)) throw new Error('The website needs to start with https://');
      const g = { name: v.name.trim(), fullName: v.fullName.trim(), description: v.description.trim(), site: v.site.trim(), color: v.color };
      const { cleanDomain, checkSettings, testStore } = await import('../shopify.js');
      const shopify = { domain: cleanDomain(v.sdomain), token: v.stoken.trim(), collection: v.scollection.trim().toLowerCase() };
      if (shopify.domain || shopify.token) {
        const bad = checkSettings(shopify);
        if (bad) throw new Error(bad);
        const t = await testStore(shopify).catch(err => { throw new Error(`Couldn’t reach the Shopify store: ${err.message}`); });
        toast(`Connected to ${t.name}.`, 'good');
      }
      g.shopify = shopify.domain ? shopify : { domain: '', token: '', collection: '' };
      if (f.logo.files[0]) g.logoURL = await ctx.api.upload(await shrinkImage(f.logo.files[0], 400, 0.85));
      await ctx.api.saveGroup(id, g); await ctx.refresh();
      toast(editing.id ? 'Group saved.' : `Created ${g.name}. Now add artists to it.`, 'good');
      ctx.go(editing.id ? '#/admin?tab=groups' : `#/admin?tab=artists&group=${id}`);
    });
  });
  $$('[data-gship]', pane).forEach(b => b.onclick = () => {
    const d = modal(html`<form method="dialog" id="gshipf"><h2 class="h2">Mark shipped</h2>${field('Tracking number (optional)', html`<input name="tracking" maxlength="200">`, 'The fan sees this in My stuff.')}
      <div class="row end"><button class="btn ghost" type="button" data-close>Back</button><button class="btn">Mark shipped</button></div></form>`);
    $('#gshipf', d).onsubmit = async e => { e.preventDefault(); await ctx.api.markShipped(b.dataset.gship, e.target.tracking.value.trim()); d.close(); toast('Marked shipped.', 'good'); ctx.go(`#/admin?tab=groups&edit=${editing.id}&r=${Date.now()}`); };
  });
  $$('[data-delg]', pane).forEach(b => b.onclick = async () => {
    const g = groups.find(x => x.id === b.dataset.delg);
    if (!await confirmBox(`Delete the ${g.name} group? Artists keep their profiles; the badge just stops showing.`, 'Delete group', true)) return;
    busy(b, async () => { await ctx.api.deleteGroup(g.id); await ctx.refresh(); toast('Group deleted.'); ctx.go('#/admin?tab=groups&r=' + Date.now()); });
  });
}

async function artistsTab(ctx, pane, params) {
  const artists = (await ctx.api.listArtists()).sort((a, b) => a.name.localeCompare(b.name));
  if (ctx.stale()) return;
  let pick = params.group || '', q = '';
  pane.innerHTML = String(html`<div class="filters">
      <input class="search" id="aq" type="search" placeholder="Find an artist" aria-label="Find an artist">
      <select id="ag" aria-label="Group"><option value="">All artists</option>${ctx.groups.map(g => html`<option value="${g.id}" ${pick === g.id ? 'selected' : ''}>In ${g.name}</option>`)}</select>
    </div>
    <div class="tblwrap"><table class="tbl"><thead><tr><th>Artist</th><th>Groups</th><th>Verified</th><th></th></tr></thead><tbody id="arows"></tbody></table></div>`);
  const draw = () => {
    const hits = artists.filter(a => (!q || [a.name, a.genre, a.city].join(' ').toLowerCase().includes(q)));
    $('#arows').innerHTML = hits.length ? String(html`${hits.map(a => html`<tr>
      <td><a class="who" href="#/artist/${a.id}">${avatar(a.name, a.photoURL)}<span>${a.name}${verifiedMark(a)}<br><span class="small muted">${[a.genre, a.city].filter(Boolean).join(', ')}</span></span></a></td>
      <td>${pick && ctx.groupMap[pick] ? html`<label class="check"><input type="checkbox" data-quick="${a.id}" ${inGroup(a, pick) ? 'checked' : ''}> ${ctx.groupMap[pick].name}</label>` : (a.groups || []).length ? groupBadges(a.groups) : html`<span class="muted">None</span>`}</td>
      <td>${a.verified ? 'Yes' : html`<span class="muted">No</span>`}</td>
      <td class="acts"><button class="linkish" data-edit="${a.id}">Change</button>${a.id !== ctx.user.uid ? html` <button class="linkish" data-ban="${a.id}">Ban</button>` : ''}</td></tr>`)}`)
      : String(html`<tr><td colspan="4" class="muted">No artists match.</td></tr>`);
    $$('[data-edit]', pane).forEach(b => b.onclick = () => groupsModal(ctx, artists.find(a => a.id === b.dataset.edit), () => ctx.go(`#/admin?tab=artists&group=${pick}&r=${Date.now()}`)));
    $$('[data-ban]', pane).forEach(b => b.onclick = () => { const a = artists.find(x => x.id === b.dataset.ban); banModal(ctx, { uid: a.id, name: a.name, isArtist: true }, () => ctx.go('#/admin?tab=bans')); });
    $$('[data-quick]', pane).forEach(c => c.onchange = async () => {
      const a = artists.find(x => x.id === c.dataset.quick);
      const groups = c.checked ? [...new Set([...(a.groups || []), pick])] : (a.groups || []).filter(g => g !== pick);
      c.disabled = true;
      try { await ctx.api.setArtistGroups(a.id, groups); a.groups = groups; toast(`${a.name} ${c.checked ? 'added to' : 'removed from'} ${ctx.groupMap[pick].name}.`, 'good'); }
      catch (err) { c.checked = !c.checked; toast(err.message, 'bad'); }
      c.disabled = false;
    });
  };
  $('#aq').oninput = e => { q = e.target.value.trim().toLowerCase(); draw(); };
  $('#ag').onchange = e => { pick = e.target.value; ctx.go(`#/admin?tab=artists&group=${pick}`); };
  draw();
}

async function adminsTab(ctx, pane) {
  const [admins, artists] = await Promise.all([ctx.api.listAdmins(), ctx.api.listArtists()]);
  if (ctx.stale()) return;
  const ids = new Set(admins.map(a => a.id));
  pane.innerHTML = String(html`<ul class="plain adminlist">${admins.map(a => html`<li class="card row between">
      <span>${avatar(a.name || a.email)}<b>${a.name || a.email || a.id}</b>${a.email ? html` <span class="muted">${a.email}</span>` : ''}${a.id === ctx.user.uid ? html` <span class="chip">You</span>` : ''}</span>
      ${a.id !== ctx.user.uid ? html`<button class="btn ghost sm" data-rm="${a.id}">Remove admin</button>` : ''}</li>`)}</ul>
    <form class="card form" id="addAdm"><h2 class="h2">Add an admin</h2>
      ${field('Artist', html`<select name="who" required><option value="">Choose an artist</option>${artists.filter(a => !ids.has(a.id)).sort((a, b) => a.name.localeCompare(b.name)).map(a => html`<option value="${a.id}">${a.name}</option>`)}</select>`)}
      <div class="row end"><button class="btn">Make admin</button></div></form>`);
  $('#addAdm').onsubmit = e => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const a = artists.find(x => x.id === e.target.who.value); if (!a) return;
      if (!await confirmBox(`Make ${a.name} an admin? They’ll be able to change groups and moderate the forum.`, 'Make admin')) return;
      await ctx.api.addAdmin(a.id, a.name); toast(`${a.name} is an admin now.`, 'good'); ctx.go('#/admin?tab=admins&r=' + Date.now());
    });
  };
  $$('[data-rm]', pane).forEach(b => b.onclick = async () => {
    if (!await confirmBox('Remove this person’s admin access?', 'Remove admin', true)) return;
    busy(b, async () => { await ctx.api.removeAdmin(b.dataset.rm); ctx.go('#/admin?tab=admins&r=' + Date.now()); });
  });
}

async function forumTab(ctx, pane) {
  const posts = await ctx.api.listPosts();
  if (ctx.stale()) return;
  pane.innerHTML = String(posts.length ? html`<div class="tblwrap"><table class="tbl"><thead><tr><th>Post</th><th>By</th><th class="num">Replies</th><th></th></tr></thead><tbody>
      ${posts.map(p => html`<tr><td><a href="#/post/${p.id}">${p.title}</a>${p.pinned ? html` <span class="chip vip">Pinned</span>` : ''}${p.status === 'closed' ? html` <span class="chip used">Done</span>` : ''}<br><span class="small muted">${timeAgo(p.createdAt)}</span></td>
        <td>${p.authorName || 'Someone'}</td><td class="num">${p.replyCount || 0}</td>
        <td class="acts"><button class="linkish" data-pin="${p.id}">${p.pinned ? 'Unpin' : 'Pin'}</button> <button class="linkish" data-close="${p.id}">${p.status === 'closed' ? 'Reopen' : 'Close'}</button> <button class="linkish" data-delp="${p.id}">Delete</button></td></tr>`)}
    </tbody></table></div>` : empty('No forum posts yet.'));
  const reload = () => ctx.go('#/admin?tab=forum&r=' + Date.now());
  const find = id => posts.find(p => p.id === id);
  $$('[data-pin]', pane).forEach(b => b.onclick = () => busy(b, async () => { const p = find(b.dataset.pin); await ctx.api.setPostFlags(p.id, { pinned: !p.pinned, status: p.status || 'open' }); reload(); }));
  $$('button[data-close]', pane).forEach(b => b.onclick = () => busy(b, async () => { const p = find(b.dataset.close); await ctx.api.setPostFlags(p.id, { pinned: !!p.pinned, status: p.status === 'closed' ? 'open' : 'closed' }); reload(); }));
  $$('[data-delp]', pane).forEach(b => b.onclick = async () => {
    if (!await confirmBox('Delete this post and its replies?', 'Delete post', true)) return;
    busy(b, async () => { await ctx.api.deletePost(b.dataset.delp); reload(); });
  });
}

// ---------- price breaks on seller fees ----------
const FEE_LABEL = { ticketPct: 'Tickets', merchPct: 'Merch', bookingPct: 'Deposits' };
async function feesTab(ctx, pane, params) {
  const [breaks, artists, studios, groups] = await Promise.all([ctx.api.listFeeBreaks(), ctx.api.listArtists(), ctx.api.listStudios(), ctx.api.listGroups()]);
  if (ctx.stale()) return;
  const now = Date.now(), byKey = Object.fromEntries(breaks.map(b => [b.id, b]));
  const ed = params.edit ? (byKey[params.edit] || { id: params.edit }) : null;
  const sellers = [
    ['Artists', artists.map(a => [a.id, a.name])],
    ['Studios', studios.map(s => [s.id, s.name])],
    ['Groups', groups.map(g => [`group_${g.id}`, g.name])],
  ];
  const nameOf = key => sellers.flatMap(([, l]) => l).find(([k]) => k === key)?.[1] || byKey[key]?.sellerName || key;
  const rate = (b, k) => {
    const std = FEES[k], v = b[k];
    return v == null ? html`<span class="muted">${std}%</span>` : html`<s class="muted">${std}%</s> <b>${v}%</b>`;
  };
  const ended = b => b.until && toMs(b.until) < now;
  pane.innerHTML = String(html`
    <form class="card form" id="feeForm"><h2 class="h2 flush">${ed && byKey[ed.id] ? `Price break for ${nameOf(ed.id)}` : 'Give a price break'}</h2>
      <p class="muted">Lower what Nightdrive keeps from one seller’s sales. Leave a box empty to keep the standard rate. Standard: tickets ${FEES.ticketPct}%, merch ${FEES.merchPct}%, studio deposits ${FEES.bookingPct}%. Stripe’s card fee (about ${stripeText}) isn’t ours to change. The new rate applies to checkouts that start after you save.</p>
      ${field('Seller', html`<select name="key" required><option value="">Choose a seller…</option>${sellers.map(([label, list]) => list.length ? html`<optgroup label="${label}">${list.map(([k, n]) => html`<option value="${k}" ${ed?.id === k ? 'selected' : ''}>${n}</option>`)}</optgroup>` : '')}</select>`)}
      <div class="grid3">
        ${Object.entries(FEE_LABEL).map(([k, l]) => field(`${l} (%)`, html`<input name="${k}" type="number" min="0" max="${FEES[k]}" step="0.1" value="${ed?.[k] ?? ''}" placeholder="${FEES[k]}">`))}
      </div>
      <div class="grid2">
        ${field('Ends (optional)', html`<input name="until" type="date" value="${ed?.until ? new Date(toMs(ed.until)).toISOString().slice(0, 10) : ''}">`, 'Back to standard rates after this day. Leave empty for no end date.')}
        ${field('Note (the seller sees this)', html`<input name="note" maxlength="200" value="${ed?.note || ''}" placeholder="Launch promo, first 3 months">`)}
      </div>
      <div class="row end">${ed ? html`<a class="btn ghost" href="#/admin?tab=fees">Cancel</a>` : ''}<button class="btn">Save price break</button></div>
    </form>
    <h2 class="h2">Price breaks (${breaks.length})</h2>
    ${breaks.length ? html`<div class="tblwrap"><table class="tbl"><thead><tr><th>Seller</th><th class="num">Tickets</th><th class="num">Merch</th><th class="num">Deposits</th><th>Ends</th><th>Note</th><th></th></tr></thead><tbody>
      ${breaks.sort((a, b) => nameOf(a.id).localeCompare(nameOf(b.id))).map(b => html`<tr class="${ended(b) ? 'muted' : ''}">
        <td><b>${nameOf(b.id)}</b><br><span class="small muted">${b.kind === 'group' ? 'Group' : b.kind === 'studio' ? 'Studio' : 'Artist'}</span></td>
        <td class="num">${rate(b, 'ticketPct')}</td><td class="num">${rate(b, 'merchPct')}</td><td class="num">${rate(b, 'bookingPct')}</td>
        <td>${b.until ? html`${fmt.date(b.until)}${ended(b) ? html` <span class="chip">Ended</span>` : ''}` : html`<span class="muted">No end</span>`}</td>
        <td class="small">${b.note || ''}</td>
        <td class="acts"><a href="#/admin?tab=fees&edit=${b.id}">Edit</a> <button class="linkish" data-feeoff="${b.id}">Remove</button></td></tr>`)}
    </tbody></table></div>` : empty('No price breaks. Every seller pays the standard rates.')}`);
  $('#feeForm').onsubmit = e => {
    e.preventDefault();
    const f = e.target, data = { key: f.key.value, until: f.until.value || null, note: f.note.value.trim() };
    for (const k of Object.keys(FEE_LABEL)) data[k] = f[k].value === '' ? null : Number(f[k].value);
    busy(e.submitter, async () => {
      const r = await ctx.api.setFees(data);
      toast(r.cleared ? `${nameOf(data.key)} is back on standard rates.` : `Price break saved for ${nameOf(data.key)}.`, 'good');
      ctx.go('#/admin?tab=fees&r=' + Date.now());
    });
  };
  $$('[data-feeoff]').forEach(b => b.onclick = async () => {
    if (!await confirmBox(`Put ${nameOf(b.dataset.feeoff)} back on standard rates?`, 'Remove price break', true)) return;
    busy(b, async () => { await ctx.api.setFees({ key: b.dataset.feeoff }); toast('Price break removed.', 'good'); ctx.go('#/admin?tab=fees&r=' + Date.now()); });
  });
}

async function bansTab(ctx, pane) {
  const bans = await ctx.api.listBans();
  if (ctx.stale()) return;
  pane.innerHTML = String(html`
    <form class="card form" id="banEmail"><h2 class="h2 flush">Ban by email</h2>
      <p class="muted">For fans or anyone without an artist page. Ban artists from the Artists tab or their page.</p>
      <div class="grid2">${field('Email', html`<input name="email" type="email" required maxlength="200">`)}${field('Reason (they’ll see this)', html`<input name="reason" maxlength="500">`)}</div>
      <div class="row end"><button class="btn danger">Ban</button></div></form>
    <h2 class="h2">Banned (${bans.length})</h2>
    ${bans.length ? html`<ul class="plain doorlist">${bans.map(b => html`<li class="card row between">
      <span><b>${b.name || b.email || b.uid}</b>${b.email && b.name ? html` <span class="muted">${b.email}</span>` : ''}<br><span class="small muted">${b.reason ? `${b.reason}. ` : ''}Banned ${timeAgo(b.at)}${b.hidden ? '. Profile hidden.' : '.'}</span></span>
      <button class="btn ghost sm" data-unban="${b.id}">Lift ban</button></li>`)}</ul>` : empty('No one is banned.')}`);
  $('#banEmail').onsubmit = e => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const email = e.target.email.value.trim();
      if (!await confirmBox(`Ban ${email}? Any account with this email loses access, and new sign-ups with it are blocked.`, 'Ban', true)) return;
      await ctx.api.banUser({ email, reason: e.target.reason.value.trim() });
      toast(`${email} is banned.`, 'good'); ctx.go('#/admin?tab=bans&r=' + Date.now());
    });
  };
  $$('[data-unban]', pane).forEach(b => b.onclick = async () => {
    if (!await confirmBox('Lift this ban? They’ll be able to use Nightdrive again, and a hidden profile comes back.', 'Lift ban')) return;
    busy(b, async () => { await ctx.api.unbanUser(b.dataset.unban); toast('Ban lifted.', 'good'); ctx.go('#/admin?tab=bans&r=' + Date.now()); });
  });
}

// Everyone with an account: fans, artists, studios. Comes from the payment server (admins only).
async function membersTab(ctx, pane, params) {
  const { members, accountsOk } = await ctx.api.listMembers();
  if (ctx.stale()) return;
  const kinds = [['all', 'Everyone'], ['fans', 'Fans'], ['artists', 'Artists'], ['studios', 'Studios'], ['admins', 'Admins'], ['banned', 'Banned'], ['new', 'Didn’t finish sign-up']];
  const isFan = m => !m.artist && !m.studio && (m.roles || []).includes('fan');
  const test = { all: () => true, fans: isFan, artists: m => !!m.artist, studios: m => !!m.studio, admins: m => !!m.admin, banned: m => !!m.banned, new: m => !m.artist && !m.studio && !(m.roles || []).length };
  const count = k => members.filter(test[k]).length;
  let kind = test[params.kind] ? params.kind : 'all', q = '';
  const day = 864e5, d7 = members.filter(m => m.joinedAt && m.joinedAt > Date.now() - 7 * day).length;
  pane.innerHTML = String(html`
    <dl class="kpis"><div><dt>Members</dt><dd>${members.length}</dd></div><div><dt>Artists</dt><dd>${count('artists')}</dd></div>
      <div><dt>Fans</dt><dd>${count('fans')}</dd></div><div><dt>Joined this week</dt><dd>${d7}</dd></div></dl>
    ${accountsOk ? '' : html`<p class="note">Showing members who finished sign-up. To include every account (and sign-in dates), the server’s Google account needs permission to read Firebase Authentication users.</p>`}
    <div class="filters">
      <input class="search" id="mq" type="search" placeholder="Search name, email or city" aria-label="Search members">
      <select id="mk" aria-label="Show">${kinds.map(([k, l]) => html`<option value="${k}" ${k === kind ? 'selected' : ''}>${l} (${count(k)})</option>`)}</select>
    </div>
    <div class="tblwrap"><table class="tbl"><thead><tr><th>Member</th><th>Is</th><th>Joined</th><th>Last sign-in</th><th></th></tr></thead><tbody id="mrows"></tbody></table></div>
    <p class="small muted" id="mcount"></p>`);
  const tags = m => [m.admin && html`<span class="chip vip">Admin</span>`, m.artist && html`<span class="chip">Artist</span>`, m.studio && html`<span class="chip">Studio</span>`,
    isFan(m) && html`<span class="chip">Fan</span>`, m.banned && html`<span class="chip used">Banned</span>`, test.new(m) && html`<span class="chip">No profile yet</span>`].filter(Boolean);
  const draw = () => {
    const s = q.toLowerCase();
    const rows = members.filter(test[kind]).filter(m => !s || [m.name, m.email, m.city, m.artist, m.studio].join(' ').toLowerCase().includes(s));
    $('#mcount', pane).textContent = `${rows.length} of ${members.length} shown`;
    $('#mrows', pane).innerHTML = rows.length ? String(html`${rows.slice(0, 300).map(m => html`<tr>
      <td><span class="who">${avatar(m.name || m.email)}<span><b>${m.name || 'No name'}</b>${m.email ? html`<br><span class="small muted">${m.email}${m.emailVerified === false ? ' (not verified)' : ''}</span>` : ''}${m.city ? html`<br><span class="small muted">${m.city}</span>` : ''}</span></span></td>
      <td>${tags(m)}${m.providers?.length ? html`<br><span class="small muted">${m.providers.join(', ')}</span>` : ''}</td>
      <td>${m.joinedAt ? fmt.date(m.joinedAt) : html`<span class="muted">Unknown</span>`}</td>
      <td>${m.lastSignIn ? timeAgo(m.lastSignIn) : html`<span class="muted">Unknown</span>`}</td>
      <td class="acts">${m.artist ? html`<a href="#/artist/${m.uid}">Artist page</a> ` : ''}${m.studio ? html`<a href="#/studio/${m.uid}">Studio</a> ` : ''}${m.artist || m.studio ? html`<a href="#/admin?tab=fees&edit=${m.uid}">Fees</a> ` : ''}
        ${m.uid === ctx.user.uid ? '' : m.banned ? html`<button class="linkish" data-unban="${m.banned}">Lift ban</button>` : html`<button class="linkish" data-mban="${m.uid}">Ban</button>`}</td></tr>`)}`)
      : String(html`<tr><td colspan="5" class="muted">No members match.</td></tr>`);
    $$('[data-mban]', pane).forEach(b => b.onclick = () => { const m = members.find(x => x.uid === b.dataset.mban); banModal(ctx, { uid: m.uid, name: m.name || m.email, isArtist: !!m.artist }, () => ctx.go(`#/admin?tab=members&kind=${kind}&r=${Date.now()}`)); });
    $$('[data-unban]', pane).forEach(b => b.onclick = async () => {
      if (!await confirmBox('Lift this ban?', 'Lift ban')) return;
      busy(b, async () => { await ctx.api.unbanUser(b.dataset.unban); toast('Ban lifted.', 'good'); ctx.go(`#/admin?tab=members&kind=${kind}&r=${Date.now()}`); });
    });
  };
  if (!pane.isConnected) return; // the page was redrawn while members loaded
  $('#mq', pane).oninput = e => { q = e.target.value.trim(); draw(); };
  $('#mk', pane).onchange = e => { kind = e.target.value; draw(); };
  draw();
}

// Gift cards: Nightdrive sells them on its own Stripe account and pays sellers when credit is spent.
// The site's balance has to cover those payments, so this shows what's outstanding next to what's available.
async function giftsTab(ctx, pane) {
  const KIND = { giveaway: 'Giveaway', sold: 'Sold in person' }, METHOD = { cash: 'cash', card: 'card', other: 'other' };
  const draw = (g, batches) => {
    pane.innerHTML = String(html`<section class="card form">
      <h2 class="h2 flush">Gift cards</h2>
      <p class="muted">People buy Nightdrive credit from Nightdrive and spend it on tickets to any show. When credit is spent, Nightdrive keeps its usual fee and sends the rest to the seller from the site’s Stripe balance.</p>
      <p><b>${g.on ? 'On sale.' : 'Not on sale.'}</b> ${g.on ? 'Anyone can buy gift cards on the Gift cards page.' : 'Codes already sold can still be added and spent.'}</p>
      <div class="row"><button class="btn ${g.on ? 'ghost' : ''}" id="gToggle">${g.on ? 'Stop selling gift cards' : 'Start selling gift cards'}</button></div>
    </section>
    <form class="card form stack" id="gMake">
      <h2 class="h2 flush">Make gift cards</h2>
      <p class="muted">For giveaways, or to sell in person at a show or a market. You get the codes to print or hand out. These work even when online sales are off.</p>
      <fieldset class="gamts"><legend class="lbl">What they’re for</legend>
        <label class="gamt"><input type="radio" name="kind" value="giveaway" checked><span>Giveaway</span></label>
        <label class="gamt"><input type="radio" name="kind" value="sold"><span>Sold in person</span></label></fieldset>
      <div class="grid2">
        <label class="field"><span class="lbl">Each card is worth ($)</span><input name="amount" type="number" inputmode="numeric" min="5" max="500" step="1" value="25" required></label>
        <label class="field"><span class="lbl">How many</span><input name="qty" type="number" inputmode="numeric" min="1" max="100" value="1" required></label>
      </div>
      <div class="grid2" id="gSoldBox" hidden>
        <label class="field"><span class="lbl">Price each ($)</span><input name="soldFor" type="number" inputmode="decimal" min="0" step="0.01" placeholder="Same as the card"><span class="hint">Lower for a deal, like $20 for a $25 card.</span></label>
        <label class="field"><span class="lbl">Paid with</span><select name="method"><option value="cash">Cash</option><option value="card">Card reader</option><option value="other">Something else</option></select></label>
      </div>
      <label class="field"><span class="lbl">Label (only admins see it)</span><input name="label" maxlength="60" placeholder="Holiday market, radio giveaway…"></label>
      <div class="grid2">
        <label class="field"><span class="lbl">For (optional, printed on the card)</span><input name="toName" maxlength="60" placeholder="A winner’s name"></label>
        <label class="field"><span class="lbl">Note (optional, printed on the card)</span><input name="note" maxlength="140" placeholder="Thanks for coming out."></label>
      </div>
      <p class="small muted" id="gCost"></p>
      <button class="btn" id="gMakeBtn">Make gift cards</button>
    </form>
    ${batches.length ? html`<section class="card"><h2 class="h2 flush">Gift cards made by admins</h2>
      <ul class="plain gbatches">${batches.map(b => html`<li>
        <div><b>${b.qty} × ${money(b.amount)}</b> · ${KIND[b.kind]}${b.kind === 'sold' ? html` for ${money(b.soldFor || 0)} each, ${METHOD[b.method] || 'other'}` : ''}${b.label ? html` · ${b.label}` : ''}
          <br><span class="small muted">${fmt.date(b.at)}${b.byName ? `, by ${b.byName}` : ''}. ${b.used} added to someone’s credit${b.void ? `, ${b.void} cancelled` : ''}.</span></div>
        <div class="row"><a class="btn sm" href="#/gift-cards/print?batch=${b.id}">Print</a><button class="btn ghost sm" type="button" data-codes="${b.id}">Codes</button></div>
        <div class="gb-codes" id="codes-${b.id}" hidden></div></li>`)}</ul></section>` : ''}
    <section class="card">
      <h2 class="h2 flush">Money held for credit</h2>
      <ul class="plain kv">
        <li><span>Gift cards sold online</span><b>${money(g.sold)} (${g.cards})</b></li>
        <li><span>Given away by admins</span><b>${money(g.given || 0)}</b></li>
        <li><span>Sold in person (worth / collected)</span><b>${money(g.inPerson || 0)} / ${money(g.collected || 0)}</b></li>
        <li><span>Not added to anyone’s credit yet</span><b>${money(g.unredeemed)}</b></li>
        <li><span>Credit people have now</span><b>${money(g.balances)}</b></li>
        <li><span>Owed to sellers, waiting</span><b class="${g.waiting.length ? 'bad' : ''}">${money(g.waiting.reduce((a, w) => a + w.owed, 0))}</b></li>
        <li><span>Site’s available Stripe balance</span><b>${g.available == null ? 'Unknown' : money(g.available)}</b></li>
      </ul>
      <p class="small muted">Credit that hasn’t been spent yet (${money(g.unredeemed + g.balances)}) will be paid out to sellers later. Cards made here have no online payment behind them: when they’re spent, sellers are paid from the site’s Stripe balance, so money collected in person has to get there too. With automatic daily payouts, the balance may not cover those payments. In Stripe, you can keep a minimum balance under Settings, Payouts.</p>
      ${g.waiting.length ? html`<h3 class="h3">Waiting to be paid</h3><ul class="plain">${g.waiting.map(w => html`<li><b>${money(w.owed)}</b> · ${w.title || 'Tickets'} <span class="small muted">${fmt.date(w.at)}, tried ${w.tries}×${w.error ? `: ${w.error}` : ''}</span></li>`)}</ul>
        <div class="row"><button class="btn" id="gRetry">Try these payments again</button></div>` : ''}
    </section>`);
    const reload = async () => draw(await ctx.api.giftAdmin(), await ctx.api.giftBatches());
    $('#gToggle').onclick = e => busy(e.currentTarget, async () => { await ctx.api.setGiftCards(!g.on); await reload(); toast(g.on ? 'Gift cards are off sale.' : 'Gift cards are on sale.', 'good'); });
    $('#gRetry')?.addEventListener('click', e => busy(e.currentTarget, async () => { const n = await ctx.api.retryCredit(); await reload(); toast(n.waiting.length ? `${n.waiting.length} still waiting.` : 'All paid.', n.waiting.length ? 'bad' : 'good'); }));
    const f = $('#gMake');
    const sum = () => {
      const sold = f.kind.value === 'sold', amt = Math.round(Number(f.amount.value) * 100) || 0, n = Math.round(Number(f.qty.value)) || 0;
      $('#gSoldBox').hidden = !sold;
      const price = sold ? (f.soldFor.value === '' ? amt : Math.round(Number(f.soldFor.value) * 100)) : 0;
      $('#gCost').textContent = n && amt ? `${n} card${n === 1 ? '' : 's'}, ${money(n * amt)} of credit in all.${sold ? ` You collect ${money(n * price)}.` : ' Nightdrive covers what’s spent.'}` : '';
      $('#gMakeBtn').textContent = n > 1 ? `Make ${n} gift cards` : 'Make gift card';
    };
    f.addEventListener('input', sum); f.addEventListener('change', sum); sum();
    f.onsubmit = e => {
      e.preventDefault();
      const sold = f.kind.value === 'sold', amount = Math.round(Number(f.amount.value) * 100);
      busy(e.submitter, async () => {
        const b = await ctx.api.makeGiftCards({ amount, qty: Number(f.qty.value), kind: f.kind.value, label: f.label.value, toName: f.toName.value, note: f.note.value,
          ...(sold ? { soldFor: f.soldFor.value === '' ? amount : Math.round(Number(f.soldFor.value) * 100), method: f.method.value } : {}) });
        toast(`${b.qty} gift card${b.qty === 1 ? '' : 's'} made.`, 'good');
        ctx.go(`#/gift-cards/print?batch=${b.id}`);
      });
    };
    $$('[data-codes]').forEach(btn => btn.onclick = () => busy(btn, async () => {
      const box = $(`#codes-${btn.dataset.codes}`);
      if (!box.hidden) { box.hidden = true; return; }
      const b = await ctx.api.giftBatch(btn.dataset.codes);
      box.innerHTML = String(html`<ul class="plain">${b.cards.map(c => html`<li class="row between"><code>${c.code}</code><span class="row">${c.status === 'redeemed' ? html`<span class="chip used">Added</span>` : c.status === 'void' ? html`<span class="chip cancelled">Cancelled</span>` : html`<span class="chip valid">Not used</span><button class="linkish small" type="button" data-cp="${c.code}">Copy</button><button class="linkish small" type="button" data-void="${c.code}">Cancel</button>`}</span></li>`)}</ul>`);
      box.hidden = false;
      $$('[data-cp]', box).forEach(x => x.onclick = () => navigator.clipboard.writeText(x.dataset.cp).then(() => toast('Code copied.', 'good'), () => toast(x.dataset.cp)));
      $$('[data-void]', box).forEach(x => x.onclick = async () => {
        if (!await confirmBox(`Cancel ${x.dataset.void}? It stops working right away. Only do this for a card nobody has.`, 'Cancel this card')) return;
        busy(x, async () => { await ctx.api.voidGift(x.dataset.void); toast('Cancelled.', 'good'); await reload(); });
      });
    }));
  };
  draw(await ctx.api.giftAdmin(), await ctx.api.giftBatches());
}

// Announcements: a banner across the site, an item in Updates and (if asked) a push notification, for everyone,
// fans, hosts or one city.
async function newsTab(ctx, pane) {
  const AUD = { all: 'Everyone', fans: 'Fans', hosts: 'Hosts (artists, coordinators, venues, studios, media)', city: 'One city' };
  const draw = list => {
    pane.innerHTML = String(html`<form class="card form stack" id="annF">
      <h2 class="h2 flush">Send an announcement</h2>
      <p class="muted">It shows as a banner at the top of the site and in My stuff, under Updates. People can close the banner.</p>
      <label class="field"><span class="lbl">Title</span><input name="title" maxlength="80" required placeholder="Gift cards are here"></label>
      <label class="field"><span class="lbl">Message <span class="muted">(optional)</span></span><textarea name="body" maxlength="300" rows="3" placeholder="Good for any show on Nightdrive."></textarea></label>
      <label class="field"><span class="lbl">Link <span class="muted">(optional)</span></span><input name="link" maxlength="300" placeholder="#/gift-cards or https://…"><span class="hint">A Nightdrive page (starts with #/) or a full web address.</span></label>
      <fieldset class="gamts"><legend class="lbl">Who it’s for</legend>${Object.entries(AUD).map(([k, n], i) => html`<label class="gamt"><input type="radio" name="aud" value="${k}" ${i ? '' : 'checked'}><span>${n.split(' (')[0]}</span></label>`)}</fieldset>
      <label class="field" id="cityF" hidden><span class="lbl">City</span><input name="city" maxlength="60" placeholder="Huntsville"><span class="hint">People who’ve been to shows there in the last year, hosts based there, and anyone who picked it on the Shows page.</span></label>
      <div class="grid2"><label class="check"><input type="checkbox" name="banner" checked> Show a banner</label>
        <label class="field"><span class="lbl">Banner stays up for (days)</span><input name="days" type="number" min="1" max="60" value="7"></label></div>
      <label class="check"><input type="checkbox" name="push"> Also send a notification to their phones</label>
      <p class="hint">Only to people who turned notifications on and didn’t turn off news from Nightdrive. Use it for big things.</p>
      <p class="lbl">Preview</p><div id="annPrev" class="annprev"></div>
      <button class="btn">Send announcement</button>
    </form>
    <section class="card"><h2 class="h2 flush">Sent</h2>${list.length ? html`<ul class="plain gbatches">${list.map(a => html`<li><div><b>${a.title}</b> <span class="chip">${AUD[a.aud]?.split(' (')[0]}${a.city ? `: ${a.city}` : ''}</span> ${a.off ? html`<span class="chip void">Ended</span>` : a.banner && a.until > Date.now() ? html`<span class="chip valid">Banner up until ${fmt.date(a.until)}</span>` : ''}
        <br><span class="small muted">${fmt.date(a.at)}${a.byName ? `, by ${a.byName}` : ''}${a.push ? `. Notification to ${a.sentTo} ${a.sentTo === 1 ? 'person' : 'people'}` : ''}.</span></div>
        ${!a.off ? html`<div class="row"><button class="btn ghost sm" data-end="${a.id}">End it</button></div>` : ''}</li>`)}</ul>` : html`<p class="muted">Nothing sent yet.</p>`}</section>`);
    const f = $('#annF');
    const prev = () => {
      $('#cityF').hidden = f.aud.value !== 'city';
      $('#annPrev').innerHTML = String(html`<div class="annbar"><span class="ann-txt"><b>${f.title.value || 'Your title'}</b>${f.body.value ? html` <span class="ann-body">${f.body.value}</span>` : ''}</span>${f.link.value ? html`<span class="btn sm">See more</span>` : ''}<span class="ann-x" aria-hidden="true">×</span></div>`);
    };
    f.addEventListener('input', prev); f.addEventListener('change', prev); prev();
    f.onsubmit = async e => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(f));
      const who = v.aud === 'city' ? `people in ${v.city || 'that city'}` : AUD[v.aud].split(' (')[0].toLowerCase();
      if (!await confirmBox(`Send “${v.title}” to ${who}?${v.push ? ' Their phones get a notification.' : ''}`, 'Send')) return;
      busy(e.submitter, async () => {
        const a = await ctx.api.sendAnnouncement({ title: v.title, body: v.body, link: v.link, aud: v.aud, city: v.city, banner: f.banner.checked, days: Number(v.days), push: f.push.checked });
        toast(a.push ? `Sent. Notification to ${a.sentTo} ${a.sentTo === 1 ? 'person' : 'people'}.` : 'Sent.', 'good');
        draw(await ctx.api.announcements());
      });
    };
    $$('[data-end]').forEach(b => b.onclick = () => busy(b, async () => { await ctx.api.endAnnouncement(b.dataset.end); toast('Ended. The banner is down.', 'good'); draw(await ctx.api.announcements()); }));
  };
  draw(await ctx.api.announcements());
}

// Local perks: approve what businesses send in, see how often each was used, turn any off.
async function perksTab(ctx, pane) {
  const draw = list => {
    const pending = list.filter(p => p.status === 'pending'), live = list.filter(p => p.status === 'live'), off = list.filter(p => p.status === 'off');
    const row = p => html`<li><div><b>${p.business}</b>: ${p.deal}${p.showId ? html` <span class="chip">One show</span>` : ''}
      <br><span class="small muted">${p.address || p.city || ''}${p.radius && !p.showId ? `, within ${p.radius} mi` : ''} · ${p.when === 'before' ? 'any day up to the show' : 'show day'} · used ${p.uses || 0}× · from ${p.byName || 'someone'}${p.contact ? `, ${p.contact}` : ''}</span>
      ${p.details ? html`<br><span class="small">${p.details}</span>` : ''}</div>
      <div class="row">${p.status !== 'live' ? html`<button class="btn sm" data-pk="${p.id}" data-st="live">${p.status === 'pending' ? 'Approve' : 'Turn back on'}</button>` : ''}${p.status !== 'off' ? html`<button class="btn ghost sm" data-pk="${p.id}" data-st="off">${p.status === 'pending' ? 'Turn down' : 'Turn off'}</button>` : ''}</div></li>`;
    pane.innerHTML = String(html`<section class="card"><div class="row between"><h2 class="h2 flush">Local perks</h2><a class="btn sm" href="#/perks/new">Add a perk</a></div>
      <p class="muted">Deals from places near venues for people with tickets. Perks from businesses wait here for approval; yours go live right away.</p></section>
      <section class="card"><h2 class="h2 flush">Waiting for review (${pending.length})</h2>${pending.length ? html`<ul class="plain gbatches">${pending.map(row)}</ul>` : html`<p class="muted">Nothing to review.</p>`}</section>
      <section class="card"><h2 class="h2 flush">Live (${live.length})</h2>${live.length ? html`<ul class="plain gbatches">${live.map(row)}</ul>` : html`<p class="muted">No perks are live.</p>`}</section>
      ${off.length ? html`<section class="card"><h2 class="h2 flush">Off (${off.length})</h2><ul class="plain gbatches">${off.map(row)}</ul></section>` : ''}`);
    $$('[data-pk]').forEach(b => b.onclick = () => busy(b, async () => { await ctx.api.reviewPerk(b.dataset.pk, b.dataset.st); toast(b.dataset.st === 'live' ? 'It’s live.' : 'Turned off.', 'good'); draw(await ctx.api.perksAdmin()); }));
  };
  draw(await ctx.api.perksAdmin());
}
