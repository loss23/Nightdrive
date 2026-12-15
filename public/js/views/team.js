// Show teams: a host adds co-hosts by link. Roles:
//   manager (co-host): sales, door, edit the show's details, message ticket holders
//   sales: sees sales only
//   door: checks tickets in
import { html, $, $$, fmt, money, toast, busy, confirmBox, modal, timeAgo } from '../ui.js';
import { toMs } from '../logic.js';
import { empty, field, appLink } from './parts.js';

export const ROLES = {
  manager: { name: 'Co-host', what: 'Sees sales, works the door, edits the show’s details and messages ticket holders.' },
  sales: { name: 'Sales', what: 'Sees how many tickets have sold and what came in. Can’t change anything.' },
  door: { name: 'Door', what: 'Checks tickets in at the door. Can’t see sales.' },
};

// #/team/:token: someone opened a team link.
export async function join(ctx, params, token) {
  let inv = null;
  if (ctx.user) inv = await ctx.api.getTeamInvite(token).catch(() => null);
  if (ctx.stale()) return;
  const expired = inv && inv.expiresAt < Date.now(), role = inv && ROLES[inv.role];
  ctx.main.innerHTML = String(html`<section class="page narrow">
    <h1 class="poster tight">Join a show’s team</h1>
    <div class="card doorjoin">
      ${!ctx.user ? html`<p>You’ve been invited to help run a show. Sign in to join.</p><div class="row"><a class="btn" href="#/signin" id="si">Sign in to join</a></div>`
      : !inv ? html`<p>This team link doesn’t work anymore. It may have been used already. Ask the host for a new one.</p>`
      : expired ? html`<p>This team link has expired. Ask ${inv.hostName || 'the host'} for a new one.</p>`
      : inv.artistId === ctx.user.uid ? html`<p>This is your own show’s team link. Send it to the person you want to add.</p>`
      : html`<p><b>${inv.hostName || 'The host'}</b> wants you on the team for <b>${inv.showTitle}</b> as <b>${role.name.toLowerCase()}</b>.</p>
          <p class="muted">${role.what}</p>
          <div class="row"><button class="btn" id="joinTeam">Join the team</button></div>`}
    </div></section>`);
  $('#si')?.addEventListener('click', () => { try { sessionStorage.setItem('bl_after', `#/team/${token}`); } catch {} });
  $('#joinTeam')?.addEventListener('click', e => busy(e.currentTarget, async () => {
    const r = await ctx.api.joinTeam(token);
    await ctx.refresh();
    toast(`You’re on the team for ${inv.showTitle}.`, 'good');
    ctx.go(`#/helping?show=${r.showId}`);
  }));
}

// #/helping: shows you help run.
export async function page(ctx, params) {
  if (!ctx.requireUser()) return;
  const teams = await ctx.api.myShowTeams(ctx.user.uid);
  const rows = (await Promise.all(teams.map(async t => { const show = await ctx.api.getShow(t.id).catch(() => null); return show ? { show, role: t.members?.[ctx.user.uid]?.role } : null; }))).filter(Boolean)
    .sort((a, b) => toMs(a.show.startsAt) - toMs(b.show.startsAt));
  if (ctx.stale()) return;
  const now = Date.now(), upcoming = rows.filter(r => toMs(r.show.startsAt) > now - 12 * 3600e3);
  const cur = upcoming.find(r => r.show.id === params.show) || rows.find(r => r.show.id === params.show) || upcoming[0];
  if (!cur) {
    ctx.main.innerHTML = String(html`<section class="page narrow"><h1 class="poster tight">Shows you help run</h1>
      ${empty('You’re not on any show’s team. When a host sends you a team link, the show shows up here.')}</section>`);
    return;
  }
  const { show, role } = cur, canSales = role === 'manager' || role === 'sales', canDoor = role === 'manager' || role === 'door', canEdit = role === 'manager';
  const sales = canSales ? await ctx.api.teamSales(show.id).catch(() => null) : null;
  if (ctx.stale()) return;
  ctx.main.innerHTML = String(html`<section class="page">
    <div class="deskhead"><h1 class="poster tight">Shows you help run</h1></div>
    ${upcoming.length > 1 ? html`<nav class="tabs" aria-label="Shows">${upcoming.map(r => html`<a href="#/helping?show=${r.show.id}" ${r.show.id === show.id ? html`aria-current="page"` : ''}>${fmt.date(r.show.startsAt)}: ${r.show.title}</a>`)}</nav>` : ''}
    <div class="card teamshow">
      <div class="row between wrap"><div><h2 class="h2 flush"><a href="#/show/${show.id}">${show.title}</a></h2>
        <p class="muted">${fmt.date(show.startsAt)}, ${fmt.time(show.startsAt)} at ${show.venue}. Hosted by ${show.artistName || 'the host'}.</p></div>
        <span class="chip valid">${ROLES[role]?.name || 'Team'}</span></div>
      <p class="small muted">${ROLES[role]?.what || ''}</p>
      <div class="row wrap">
        ${canDoor ? html`<a class="btn" href="#/scan?show=${show.id}">Scan tickets</a>` : ''}
        ${canEdit ? html`<button class="btn ghost" id="editShow">Edit details</button><button class="btn ghost" id="msgFans">Message ticket holders</button>` : ''}
        ${canEdit && ctx.artist ? html`<a class="btn ghost" href="#/print/${show.id}">Print tickets</a>` : ''}
        <a class="btn ghost" href="#/daysheet/${show.id}">Day sheet</a>
        <button class="linkish small" id="leave">Leave this team</button>
      </div>
    </div>
    ${sales ? html`<dl class="kpis">
        <div><dt>Tickets</dt><dd>${sales.sold}${sales.capacity ? html`<small> / ${sales.capacity}</small>` : ''}</dd></div>
        <div><dt>Ticket sales</dt><dd>${money(sales.gross)}</dd></div>
        <div><dt>Checked in</dt><dd>${sales.checkedIn}</dd></div></dl>
      <h2 class="h2">Latest tickets</h2>
      ${sales.recent.length ? html`<ul class="plain teamlist">${sales.recent.map(t => html`<li><span>${t.name || 'Guest'}${t.tier ? html` <span class="small muted">${t.tier}</span>` : ''}</span><span class="small muted">${t.status === 'used' ? 'In, ' : ''}${t.at ? timeAgo(t.at) : ''}</span></li>`)}</ul>` : html`<p class="muted">No tickets yet.</p>`}` : ''}
  </section>`);
  $('#leave').onclick = async e => { if (!await confirmBox(`Leave the team for ${show.title}?`, 'Leave')) return; busy(e.target, async () => { await ctx.api.leaveTeam(show.id); await ctx.refresh(); ctx.go(`#/helping?r=${Date.now()}`); }); };
  $('#editShow')?.addEventListener('click', () => editFlow(ctx, show));
  $('#msgFans')?.addEventListener('click', () => messageFlow(ctx, show));
}

function editFlow(ctx, show) {
  const d = modal(html`<form class="form" id="teamEdit"><h2 class="h2 flush">Edit show details</h2>
    <p class="muted">Ticket prices, dates and capacity stay with the host.</p>
    ${field('Title', html`<input name="title" required maxlength="80" value="${show.title || ''}">`)}
    <div class="grid2">${field('Venue', html`<input name="venue" required maxlength="80" value="${show.venue || ''}">`)}${field('Address', html`<input name="address" maxlength="200" value="${show.address || ''}">`)}</div>
    ${field('About the show', html`<textarea name="desc" rows="5" maxlength="2000">${show.desc || ''}</textarea>`)}
    <div class="row end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn">Save</button></div></form>`);
  $('#teamEdit', d).onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    const f = e.target;
    await ctx.api.updateShowDetails(show.id, { title: f.title.value.trim(), venue: f.venue.value.trim(), address: f.address.value.trim(), desc: f.desc.value.trim() });
    d.close(); toast('Show details saved.', 'good'); ctx.go(`#/helping?show=${show.id}&r=${Date.now()}`);
  }); };
}

function messageFlow(ctx, show) {
  const d = modal(html`<form class="form" id="teamMsg"><h2 class="h2 flush">Message ticket holders</h2>
    <p class="muted">Goes to everyone with a ticket to ${show.title}, from ${show.artistName || 'the host'}.</p>
    ${field('Subject', html`<input name="title" required maxlength="100" placeholder="Doors move to 8pm">`)}
    ${field('Message', html`<textarea name="body" required rows="5" maxlength="2000"></textarea>`)}
    <div class="row end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn">Send</button></div></form>`);
  $('#teamMsg', d).onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    const r = await ctx.api.messageFans({ showId: show.id, audience: 'tickets', title: e.target.title.value.trim(), body: e.target.body.value.trim() });
    d.close(); toast(`Sent${r?.sent != null ? ` to ${r.sent} ${r.sent === 1 ? 'person' : 'people'}` : ''}.`, 'good');
  }); };
}

// Host side, on the Sales tab: who's on this show's team, and links to add people.
export async function hostCard(ctx, show) {
  const [team, invites] = await Promise.all([ctx.api.showTeam(show.id), ctx.api.teamInvitesFor(show.id).catch(() => [])]);
  const members = Object.entries(team?.members || {}).map(([uid, m]) => ({ uid, ...m }));
  return {
    html: html`<section class="card teamcard"><h2 class="h2 flush">Team</h2>
      <p class="muted">Add a co-host, someone to watch sales, or door help for this show. Each link works once, for a week.</p>
      ${members.length ? html`<ul class="plain teamlist">${members.map(m => html`<li><span><b>${m.name}</b></span>
        <span class="row"><select data-role="${m.uid}" aria-label="Role for ${m.name}">${Object.entries(ROLES).map(([k, r]) => html`<option value="${k}" ${m.role === k ? 'selected' : ''}>${r.name}</option>`)}</select>
        <button class="linkish small" data-rm="${m.uid}">Remove</button></span></li>`)}</ul>` : ''}
      <div class="row wrap">${Object.entries(ROLES).map(([k, r]) => html`<button class="btn ghost sm" data-inv="${k}" title="${r.what}">Add ${r.name.toLowerCase()}</button>`)}</div>
      ${invites.length ? html`<p class="small muted">${invites.length} unused link${invites.length === 1 ? '' : 's'}: ${invites.map(i => html`<span class="nowrap">${ROLES[i.role]?.name} <button class="linkish small" data-copy="${i.id}">Copy</button> <button class="linkish small" data-cancel="${i.id}">Cancel</button></span> `)}</p>` : ''}
    </section>`,
    wire(root, reload) {
      const copy = async token => { const url = appLink(`team/${token}`); try { await navigator.clipboard.writeText(url); toast('Team link copied. Send it to the person you’re adding.', 'good'); } catch { modal(html`<div class="form"><h2 class="h2 flush">Team link</h2><input readonly value="${url}" onclick="this.select()"><div class="row end"><button class="btn" data-close>Done</button></div></div>`); } };
      $$('[data-inv]', root).forEach(b => b.onclick = () => busy(b, async () => { const { token } = await ctx.api.createTeamInvite(show.id, b.dataset.inv); await copy(token); reload(); }));
      $$('[data-copy]', root).forEach(b => b.onclick = () => copy(b.dataset.copy));
      $$('[data-cancel]', root).forEach(b => b.onclick = () => busy(b, async () => { await ctx.api.deleteTeamInvite(b.dataset.cancel); reload(); }));
      $$('[data-role]', root).forEach(sel => sel.onchange = () => busy(sel, async () => { await ctx.api.removeTeamMember(show.id, sel.dataset.role, sel.value); toast('Role changed.', 'good'); }));
      $$('[data-rm]', root).forEach(b => b.onclick = async () => { const m = members.find(x => x.uid === b.dataset.rm); if (!await confirmBox(`Remove ${m.name} from this show’s team?`, 'Remove', true)) return; busy(b, async () => { await ctx.api.removeTeamMember(show.id, m.uid); reload(); }); });
    },
  };
}
