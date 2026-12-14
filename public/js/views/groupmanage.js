// Group pages for everyone: start a group, manage it (profile, members and admins, join links, orders),
// and join with a link. Group admins are listed on the group (admins[]); the owner is always one.
// Site admins can manage every group.
import { html, $, $$, fmt, toast, busy, avatar, confirmBox, modal, shrinkImage, timeAgo } from '../ui.js';
import { toMs } from '../logic.js';
import { field, tabs, empty, feeTable, taxFields, readTax } from './parts.js';
import { groupSalesTab, messagesTab } from './sales.js';
import { groupMediaTab } from './media.js';

export const isGroupAdmin = (ctx, g) => !!ctx.user && (ctx.isAdmin || (g?.admins || []).includes(ctx.user.uid));
const joinLink = (gid, token) => `${location.origin}${location.pathname}#/join/${gid}/${token}`;

// #/groups/new
export async function create(ctx) {
  if (!ctx.requireUser()) return;
  if (!ctx.artist) {
    ctx.main.innerHTML = String(html`<section class="page narrow"><h1 class="poster tight">Start a group</h1>
      ${empty('Groups are started by artists. Add an artist profile first.', html`<a class="btn" href="#/welcome?add=artist">Add an artist profile</a>`)}</section>`);
    return;
  }
  ctx.main.innerHTML = String(html`<section class="page narrow">
    <h1 class="poster tight">Start a group</h1>
    <p class="lede">A group is a crew, label, collective or band. It gets its own page with members, shows, merch and fans.</p>
    <form class="card form" id="newg">
      <div class="grid2">
        ${field('Name', html`<input name="name" required maxlength="40" placeholder="Southside Crew">`, 'Shown on badges and the group page.')}
        ${field('Full name (optional)', html`<input name="fullName" maxlength="120" placeholder="Southside Music Collective">`)}
      </div>
      ${field('About (optional)', html`<textarea name="description" rows="3" maxlength="1500"></textarea>`)}
      ${field('Badge color', html`<input name="color" type="color" value="#a875ff">`)}
      <div class="row end"><a class="btn ghost" href="#/artists">Cancel</a><button class="btn">Start group</button></div>
    </form>
  </section>`);
  $('#newg').onsubmit = e => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const v = Object.fromEntries(new FormData(e.target));
      const { groupId } = await ctx.api.createGroup({ name: v.name.trim(), fullName: v.fullName.trim(), description: v.description.trim(), color: v.color });
      await ctx.refresh();
      toast(`${v.name.trim()} is ready. Invite your members next.`, 'good');
      ctx.go(`#/group/${groupId}/manage?tab=members`);
    });
  };
}

// #/join/:gid/:token
export async function join(ctx, params, gid, token) {
  const g = await ctx.api.getGroup(gid);
  let inv = null;
  if (ctx.user && g) { try { inv = await ctx.api.getGroupInvite(gid, token); } catch { inv = null; } }
  if (ctx.stale()) return;
  const member = (ctx.artist?.groups || []).includes(gid);
  const expired = inv && toMs(inv.expiresAt) < Date.now();
  ctx.main.innerHTML = String(html`<section class="page narrow">
    <h1 class="poster tight">Join ${g?.name || 'a group'}</h1>
    <div class="card doorjoin">
      ${!g ? html`<p>This group doesn’t exist anymore.</p>`
      : member ? html`<p>You’re already in <b>${g.name}</b>.</p><div class="row"><a class="btn" href="#/group/${gid}">Go to the group</a></div>`
      : !ctx.user ? html`<p>You’ve been invited to join <b>${g.name}</b> on Nightdrive. Sign in to join.</p><div class="row"><a class="btn" href="#/signin" id="si">Sign in to join</a></div>`
      : !ctx.artist ? html`<p>Groups are for artists. Add an artist profile, then open this link again.</p><div class="row"><a class="btn" href="#/welcome?add=artist" id="si">Add an artist profile</a></div>`
      : !inv ? html`<p>This join link doesn’t work anymore. Ask ${g.name} for a new one.</p>`
      : expired ? html`<p>This join link has expired. Ask ${g.name} for a new one.</p>`
      : html`<p>You’ve been invited to join <b>${g.name}</b>${g.fullName ? ` (${g.fullName})` : ''}.</p>
          <p class="muted">Your profile and shows will show on the group page, and you can list shows and merch for the group. You can leave any time.</p>
          <div class="row"><button class="btn" id="joinG">Join ${g.name}</button></div>`}
    </div>
  </section>`);
  $('#si')?.addEventListener('click', () => { try { sessionStorage.setItem('bl_after', `#/join/${gid}/${token}`); } catch {} });
  $('#joinG')?.addEventListener('click', e => busy(e.currentTarget, async () => {
    await ctx.api.joinGroup(gid, token);
    await ctx.refresh();
    toast(`You’re in ${g.name}.`, 'good');
    ctx.go(`#/group/${gid}`);
  }));
}

// #/group/:id/manage
export async function manage(ctx, params, id) {
  if (!ctx.requireUser()) return;
  const g = await ctx.api.getGroup(id);
  if (!g) throw new Error('This group doesn’t exist.');
  if (!isGroupAdmin(ctx, g)) throw new Error(`Only ${g.name}’s admins can manage it.`);
  const tab = ['profile', 'members', 'orders', 'sales', 'messages', 'media'].includes(params.tab) ? params.tab : 'profile';
  ctx.main.innerHTML = String(html`<section class="page">
    <div class="deskhead"><h1 class="poster tight">${g.name}</h1><a class="linkish" href="#/group/${id}">Group page</a></div>
    ${tabs([['profile', 'Profile'], ['members', 'Members'], ['sales', 'Sales'], ['messages', 'Messages'], ['media', 'Media'], ['orders', 'Orders']], tab, `#/group/${id}/manage`)}
    <div id="gpane"><p class="muted">Loading…</p></div>
  </section>`);
  const pane = $('#gpane');
  const view = (fn) => async () => { const r = await fn(ctx, params, g); if (ctx.stale()) return; pane.innerHTML = String(r.html); r.wire?.(pane); };
  await ({ profile: profileTab, members: membersTab, orders: ordersTab, sales: view(groupSalesTab), messages: view(messagesTab), media: view(groupMediaTab) }[tab])(ctx, pane, g, params);
}

export const canManagePayouts = (ctx, g) => !!ctx.user && (ctx.isAdmin || g.ownerId === ctx.user.uid || (g.payoutManagers || []).includes(ctx.user.uid));
async function profileTab(ctx, pane, g, params) {
  // any price break an admin gave this group, for the fee table
  const brk = await ctx.api.feeBreak(`group_${g.id}`).catch(() => null);
  // only the owner, people with the payouts role and site admins can change the payout account
  const canPay = canManagePayouts(ctx, g);
  const ownerName = g.ownerId ? ((await ctx.api.getArtist(g.ownerId).catch(() => null))?.name || 'the group’s owner') : 'Nightdrive’s admins';
  const fans = await ctx.api.groupFollowerCount(g.id).catch(() => 0);
  pane.innerHTML = String(html`
    <dl class="kpis gkpis"><div><dt>Fans</dt><dd>${fans}</dd><span class="hint">people following ${g.name}</span></div>
      <div><dt>Payouts</dt><dd class="small-dd">${g.payoutsReady ? 'On' : 'Off'}</dd></div></dl>
    <form class="card form" id="gform">
      <div class="grid2">
        ${field('Name', html`<input name="name" required maxlength="40" value="${g.name || ''}">`, 'Shown on badges and filters.')}
        ${field('Full name (optional)', html`<input name="fullName" maxlength="120" value="${g.fullName || ''}">`)}
      </div>
      ${field('About (optional)', html`<textarea name="description" rows="3" maxlength="1500">${g.description || ''}</textarea>`)}
      <div class="grid2">
        ${field('Website (optional)', html`<input name="site" type="url" maxlength="300" value="${g.site || ''}" placeholder="https://…">`)}
        ${field('Badge color', html`<input name="color" type="color" value="${g.color || '#a875ff'}">`)}
      </div>
      ${field('Logo (optional)', html`<input name="logo" type="file" accept="image/*">`, g.logoURL ? 'Leave empty to keep the current logo.' : '')}
      <div class="paybox" id="gpay"><b>Payouts</b>
        <p class="muted" id="gpayText">${g.payoutsReady ? `All ${g.name} ticket and merch sales are paid into the group’s own account.` : `Not set up. ${g.name} events and merch can’t be sold until the group’s payout account is ready.`}</p>
        ${canPay ? html`<div class="row"><button type="button" class="btn ${g.payoutsReady ? 'ghost' : ''} sm" id="gpayGo">${g.payoutsReady ? 'Open Stripe dashboard' : 'Set up payouts'}</button>${params.payouts ? html`<button type="button" class="btn ghost sm" id="gpayCheck">Check status</button>` : ''}</div>` : html`<p class="small muted">Only ${ownerName} and people with the payouts role can change the payout account.</p>`}
        <details class="feebox"><summary>Fees on group sales</summary>${feeTable(['ticket', 'merch'], brk)}</details>
      </div>
      <div class="paybox"><b>Sales tax</b>${taxFields(g.tax)}<a class="small" href="#/tax-report?group=${g.id}">See the group’s sales tax report</a></div>
      <details class="shopconnect" ${g.shopify?.domain || params.shop ? 'open' : ''}><summary>Shopify store (optional)</summary>
        <p class="muted">Show the group’s Shopify products on its page${g.id === 'rmp' ? ' and the RMP site' : ''}. Checkout, shipping and returns happen on Shopify.</p>
        <div class="grid2">
          ${field('Store address', html`<input name="sdomain" value="${g.shopify?.domain || ''}" placeholder="your-store.myshopify.com" autocapitalize="off" spellcheck="false">`)}
          ${field('Public Storefront access token', html`<input name="stoken" value="${g.shopify?.token || ''}" autocomplete="off" spellcheck="false">`, 'From Shopify’s Headless channel. Never an Admin token (shpat_…).')}
        </div>
        ${field('Collection (optional)', html`<input name="scollection" value="${g.shopify?.collection || ''}" placeholder="merch" autocapitalize="off" spellcheck="false">`)}
      </details>
      <div class="row end">${g.ownerId === ctx.user.uid || ctx.isAdmin ? html`<button type="button" class="btn danger" id="delG">Delete group</button>` : ''}<button class="btn">Save</button></div>
    </form>`);
  const check = async () => {
    const st = await ctx.api.payoutInfo({ groupId: g.id });
    $('#gpayText').textContent = st.ready ? `Payouts are on. ${g.name} shows and merch are paid into the group’s own account.`
      : st.hasAccount ? 'Stripe is still checking the details, or more information is needed. Continue setup to finish.' : 'Not set up yet.';
    if (st.ready) { $('#gpayGo').textContent = 'Open Stripe dashboard'; $('#gpayGo').classList.add('ghost'); }
  };
  if ($('#gpayGo')) $('#gpayGo').onclick = e => busy(e.currentTarget, async () => {
    if (!g.payoutsReady && !await confirmBox(`Set up a Stripe payout account for ${g.name}? You’ll enter the group’s business and bank details on Stripe. Once it’s ready, all ${g.name} ticket and merch sales are paid into it.`, 'Continue to Stripe')) return;
    location.href = (await ctx.api.startPayouts({ groupId: g.id })).url;
  });
  $('#gpayCheck')?.addEventListener('click', e => busy(e.currentTarget, check));
  if (params.payouts) check().catch(() => {});
  $('#delG')?.addEventListener('click', async e => {
    if (!await confirmBox(`Delete ${g.name}? Members keep their profiles and shows; the group page and badge go away.`, 'Delete group', true)) return;
    busy(e.target, async () => { await ctx.api.deleteGroup(g.id); await ctx.refresh(); toast('Group deleted.'); ctx.go('#/artists'); });
  });
  $('#gform').onsubmit = e => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const f = e.target, v = Object.fromEntries(new FormData(f));
      if (v.site && !/^https?:\/\//.test(v.site)) throw new Error('The website needs to start with https://');
      const upd = { name: v.name.trim(), fullName: v.fullName.trim(), description: v.description.trim(), site: v.site.trim(), color: v.color, tax: readTax(f) };
      const { cleanDomain, checkSettings, testStore } = await import('../shopify.js');
      const shopify = { domain: cleanDomain(v.sdomain), token: v.stoken.trim(), collection: v.scollection.trim().toLowerCase() };
      if (shopify.domain || shopify.token) {
        const bad = checkSettings(shopify);
        if (bad) throw new Error(bad);
        const t = await testStore(shopify).catch(err => { throw new Error(`Couldn’t reach the Shopify store: ${err.message}`); });
        toast(`Connected to ${t.name}.`, 'good');
      }
      upd.shopify = shopify.domain ? shopify : { domain: '', token: '', collection: '' };
      if (f.logo.files[0]) upd.logoURL = await ctx.api.upload(await shrinkImage(f.logo.files[0], 400, 0.85));
      await ctx.api.saveGroup(g.id, upd); await ctx.refresh();
      toast('Group saved.', 'good');
      ctx.go(`#/group/${g.id}/manage?r=${Date.now()}`);
    });
  };
}

async function membersTab(ctx, pane, g, params) {
  const [members, invites] = await Promise.all([ctx.api.groupMembers(g.id), ctx.api.listGroupInvites(g.id).catch(() => [])]);
  const admins = g.admins || [];
  const live = invites.filter(i => toMs(i.expiresAt) > Date.now() && !(i.maxUses === 1 && i.uses >= 1));
  const pm = g.payoutManagers || [], canAssign = g.ownerId === ctx.user.uid || ctx.isAdmin;
  const role = a => [a.id === g.ownerId ? 'Owner' : admins.includes(a.id) ? 'Admin' : 'Member', pm.includes(a.id) ? 'manages payouts' : ''].filter(Boolean).join(', ');
  pane.innerHTML = String(html`
    <form class="card form" id="invForm">
      <h2 class="h2 flush">Invite artists</h2>
      <p class="muted">Send a join link. Artists who open it and sign in join ${g.name}.</p>
      <div class="grid2">
        ${field('Who can use it', html`<select name="maxUses"><option value="1">One artist</option><option value="0">Anyone with the link</option></select>`)}
        ${field('Link works for', html`<select name="days"><option value="1">1 day</option><option value="7" selected>7 days</option><option value="30">30 days</option></select>`)}
      </div>
      ${field('Label (optional)', html`<input name="label" maxlength="60" placeholder="For our new producer">`)}
      <div class="row end"><button class="btn">Make join link</button></div>
      <div id="newLink"></div>
    </form>
    ${live.length ? html`<h3 class="h3">Open join links (${live.length})</h3><ul class="plain doorlist">${live.map(i => html`<li class="card row between">
        <span><b>${i.label || (i.maxUses === 1 ? 'One artist' : 'Anyone with the link')}</b><br><span class="small muted">${i.maxUses === 1 ? 'Not used yet' : `${i.uses || 0} joined`}. Expires ${fmt.date(i.expiresAt)}.</span></span>
        <span class="row"><button class="btn ghost sm" data-copy="${i.id}">Copy link</button><button class="btn ghost sm" data-off="${i.id}">Turn off</button></span></li>`)}</ul>` : ''}
    <h2 class="h2">Members (${members.length})</h2>
    <ul class="plain doorlist">${members.map(a => html`<li class="card row between">
      <span class="who">${avatar(a.name, a.photoURL)}<span><b><a href="#/artist/${a.id}">${a.name}</a></b><br><span class="small muted">${role(a)}</span></span></span>
      <span class="row">${canAssign && a.id !== g.ownerId ? html`<button class="btn ghost sm" data-pay="${a.id}" aria-pressed="${pm.includes(a.id)}">${pm.includes(a.id) ? 'Remove payouts role' : 'Give payouts role'}</button>` : ''}${a.id === g.ownerId ? ''
        : admins.includes(a.id) ? html`<button class="btn ghost sm" data-unadmin="${a.id}">Remove admin</button>`
        : html`<button class="btn ghost sm" data-admin="${a.id}">Make admin</button>`}
        ${a.id !== g.ownerId ? html`<button class="btn ghost sm" data-kick="${a.id}">${a.id === ctx.user.uid ? 'Leave' : 'Remove'}</button>` : ''}</span></li>`)}</ul>`);
  const reload = () => ctx.go(`#/group/${g.id}/manage?tab=members&r=${Date.now()}`);
  $$('[data-pay]', pane).forEach(b => b.onclick = () => busy(b, async () => {
    const on = pm.includes(b.dataset.pay), who = members.find(m => m.id === b.dataset.pay)?.name || 'They';
    if (!on && !await confirmBox(`Let ${who} set up and change ${g.name}’s payout account? They’ll be able to choose where the group’s ticket and merch money goes.`, 'Give payouts role')) return;
    await ctx.api.setPayoutManagers(g.id, on ? pm.filter(x => x !== b.dataset.pay) : [...pm, b.dataset.pay]);
    toast(on ? 'Payouts role removed.' : `${who} can now manage payouts.`, 'good'); reload();
  }));
  const share = async token => {
    const url = joinLink(g.id, token);
    if (navigator.share) { try { await navigator.share({ title: `Join ${g.name} on Nightdrive`, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    try { await navigator.clipboard.writeText(url); toast('Link copied.', 'good'); } catch { prompt('Copy this link:', url); }
  };
  $('#invForm').onsubmit = e => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const v = Object.fromEntries(new FormData(e.target));
      const { token } = await ctx.api.createGroupInvite({ groupId: g.id, maxUses: Number(v.maxUses), days: Number(v.days), label: v.label.trim() });
      $('#newLink').innerHTML = String(html`<div class="newlink"><code>${joinLink(g.id, token)}</code><button type="button" class="btn sm" id="shareNew">${navigator.share ? 'Share link' : 'Copy link'}</button></div>`);
      $('#shareNew').onclick = () => share(token);
      await share(token);
    });
  };
  $$('[data-copy]').forEach(b => b.onclick = () => share(b.dataset.copy));
  $$('[data-off]').forEach(b => b.onclick = () => busy(b, async () => { await ctx.api.deleteGroupInvite(g.id, b.dataset.off); reload(); }));
  $$('[data-admin]').forEach(b => b.onclick = () => busy(b, async () => { await ctx.api.setGroupAdmins(g.id, [...new Set([...admins, b.dataset.admin])]); await ctx.refresh(); reload(); }));
  $$('[data-unadmin]').forEach(b => b.onclick = () => busy(b, async () => { await ctx.api.setGroupAdmins(g.id, admins.filter(x => x !== b.dataset.unadmin)); await ctx.refresh(); reload(); }));
  $$('[data-kick]').forEach(b => b.onclick = async () => {
    const a = members.find(x => x.id === b.dataset.kick), self = a.id === ctx.user.uid;
    if (!await confirmBox(self ? `Leave ${g.name}?` : `Remove ${a.name} from ${g.name}? Their shows stop showing on the group page.`, self ? 'Leave' : 'Remove', true)) return;
    busy(b, async () => {
      if (admins.includes(a.id)) await ctx.api.setGroupAdmins(g.id, admins.filter(x => x !== a.id));
      if (self) await ctx.api.leaveGroup(g.id); else await ctx.api.setArtistGroups(a.id, (a.groups || []).filter(x => x !== g.id));
      await ctx.refresh();
      if (self) ctx.go(`#/group/${g.id}`); else reload();
    });
  });
}

async function ordersTab(ctx, pane, g) {
  const orders = await ctx.api.groupOrders(g.id).catch(() => []);
  pane.innerHTML = String(orders.length ? html`<div class="tblwrap"><table class="tbl"><thead><tr><th>Order</th><th>Items</th><th>Ship to</th><th>Status</th><th></th></tr></thead><tbody>
      ${orders.map(o => html`<tr><td>${fmt.date(o.createdAt)}<br><span class="small muted">${o.fanName || o.email || 'Fan'}</span></td>
        <td>${o.lines.map(l => `${l.qty} × ${l.name}${l.size ? ` (${l.size})` : ''}`).join(', ')}</td>
        <td>${o.shipping ? html`${o.shipping.name}<br><span class="small muted">${[o.shipping.address?.line1, o.shipping.address?.city, o.shipping.address?.state, o.shipping.address?.postal_code].filter(Boolean).join(', ')}</span>` : html`<span class="muted">Not given</span>`}</td>
        <td>${o.status === 'shipped' ? html`Shipped${o.tracking ? html`<br><span class="small muted">${o.tracking}</span>` : ''}` : o.status === 'handed' ? 'Sold at the door' : 'Paid, to ship'}</td>
        <td class="acts">${o.status === 'paid' ? html`<button class="linkish" data-gship="${o.id}">Mark shipped</button>` : ''}</td></tr>`)}
    </tbody></table></div>` : empty(`No orders yet. Paid orders for ${g.name} merch show here, with the shipping address.`));
  $$('[data-gship]').forEach(b => b.onclick = () => {
    const d = modal(html`<form method="dialog" id="gshipf"><h2 class="h2">Mark shipped</h2>${field('Tracking number (optional)', html`<input name="tracking" maxlength="200">`, 'The fan sees this in My stuff.')}
      <div class="row end"><button class="btn ghost" type="button" data-close>Back</button><button class="btn">Mark shipped</button></div></form>`);
    $('#gshipf', d).onsubmit = async e => { e.preventDefault(); await ctx.api.markShipped(b.dataset.gship, e.target.tracking.value.trim()); d.close(); toast('Marked shipped.', 'good'); ctx.go(`#/group/${g.id}/manage?tab=orders&r=${Date.now()}`); };
  });
}
