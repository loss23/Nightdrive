// Host desk: a sales page for each show, and messages to fans.
import { html, $, fmt, money, toast, busy, confirmBox } from '../ui.js';
import { toMs, tiersOf, GA, feePct, feeFor, stripeFeeEstimate } from '../logic.js';
import { empty, field } from './parts.js';

const DAY = 86400e3;
const dayKey = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// how a ticket was sold, for the breakdown and the export
export function howSold(t) {
  if (t.type === 'vip') return 'Guest list';
  if (t.type === 'giveaway') return 'Giveaway';
  if (t.door) return t.paidMethod === 'cash' ? 'At the door, cash' : t.paidMethod === 'free' ? 'At the door, free' : 'At the door, card';
  if (t.payAtDoor) return !t.paidAt ? 'Reserved, not paid yet' : t.paidMethod === 'cash' ? 'Reserved, paid cash' : 'Reserved, paid by card';
  return t.price > 0 ? 'Online' : 'Free RSVP';
}
const isCash = t => t.paidMethod === 'cash';
// what was actually collected for a ticket (an unpaid reservation has collected nothing yet)
const paidAmt = t => t.payAtDoor && !t.paidAt ? 0 : (t.price || 0);

function csv(show, tickets) {
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Code', 'Ticket type', 'How sold', 'Paid', 'Regular price', 'Promo code', 'Early bird', 'Status', 'Name', 'Bought', 'Checked in']];
  for (const t of tickets) rows.push([t.code, t.tierName || (t.type === 'vip' ? 'Guest list' : 'General admission'), howSold(t), (paidAmt(t) / 100).toFixed(2), t.listPrice != null ? (t.listPrice / 100).toFixed(2) : '', t.promo || '', t.early ? 'Yes' : '', t.status, t.fanName || '', toMs(t.createdAt) ? new Date(toMs(t.createdAt)).toISOString() : '', toMs(t.usedAt) ? new Date(toMs(t.usedAt)).toISOString() : '']);
  const blob = new Blob([rows.map(r => r.map(q).join(',')).join('\n')], { type: 'text/csv' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `${show.title.replace(/[^\w-]+/g, '-').slice(0, 40)}-sales.csv` });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export async function salesTab(ctx, params) {
  const list = (await ctx.api.showsByArtist(ctx.user.uid)).sort((a, b) => toMs(b.startsAt) - toMs(a.startsAt));
  if (!list.length) return { html: empty('Sales show up here once you add a show.', html`<a class="btn" href="#/dash?tab=shows&new=1">Add a show</a>`) };
  const now = Date.now();
  const next = list.filter(s => toMs(s.startsAt) > now - 6 * 3600e3 && s.status !== 'cancelled').sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt))[0];
  const cur = list.find(s => s.id === params.show) || next || list[0];
  const [tickets, secrets, views] = await Promise.all([ctx.api.ticketsForShow(cur.id), ctx.api.getSecrets(cur.id), ctx.api.countViews(cur.id)]);
  const live = tickets.filter(t => t.status !== 'refunded');
  const refunded = tickets.length - live.length;
  const card = live.filter(t => !isCash(t)).reduce((a, t) => a + paidAmt(t), 0);
  const cash = live.filter(isCash).reduce((a, t) => a + paidAmt(t), 0);
  const owed = live.filter(t => t.payAtDoor && !t.paidAt).reduce((a, t) => a + (t.due || 0), 0);
  // estimated fees: Nightdrive's share of card sales, and Stripe's card fee per payment
  const pct = feePct('ticket', ctx.feeBreak);
  const payments = {};
  for (const t of live) if (!isCash(t) && paidAmt(t) > 0) { const k = t.paymentIntent || t.sessionId || t.code; payments[k] = (payments[k] || 0) + paidAmt(t); }
  const ndFee = feeFor(card, pct), stripeFee = Object.values(payments).reduce((a, v) => a + stripeFeeEstimate(v), 0);
  const net = Math.max(0, card - ndFee - stripeFee) + cash;
  const checked = live.filter(t => t.status === 'used').length;

  // by ticket type
  const custom = (cur.tiers || []).length > 0;
  const typeRows = tiersOf(cur).map(tier => {
    const ts = live.filter(t => custom ? t.tier === tier.id : !t.type);
    return { name: tier.name, n: ts.length, of: tier.qty, rev: ts.reduce((a, t) => a + paidAmt(t), 0) };
  });
  const extras = live.filter(t => custom ? !t.tier : !!t.type);
  if (extras.length) typeRows.push({ name: 'Guest list and giveaways', n: extras.length, of: 0, rev: 0 });

  // how tickets were sold
  const how = {};
  for (const t of live) { const k = howSold(t); (how[k] ||= { n: 0, rev: 0 }); how[k].n++; how[k].rev += paidAmt(t); }

  // promo codes and early bird
  const promos = {};
  for (const t of live) if (t.promo) { (promos[t.promo] ||= { n: 0, rev: 0, off: 0 }); promos[t.promo].n++; promos[t.promo].rev += paidAmt(t); promos[t.promo].off += Math.max(0, (t.listPrice ?? t.price) - t.price); }
  for (const p of secrets.promos || []) promos[p.code] ||= { n: 0, rev: 0, off: 0 };
  const early = live.filter(t => t.early);

  // sales by day, for the last 30 days of sales (door sales on show night count too)
  const sold = live.filter(t => toMs(t.createdAt));
  const last = Math.min(now, Math.max(...sold.map(t => toMs(t.createdAt)), toMs(cur.startsAt)));
  const first = Math.max(last - 29 * DAY, Math.min(...sold.map(t => toMs(t.createdAt)), last));
  const days = [];
  for (let d = new Date(first); d.getTime() <= last + 1; d.setDate(d.getDate() + 1)) days.push({ key: dayKey(d.getTime()), label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), n: 0 });
  const idx = Object.fromEntries(days.map((d, i) => [d.key, i]));
  for (const t of sold) { const i = idx[dayKey(toMs(t.createdAt))]; if (i != null) days[i].n++; }
  const peak = Math.max(1, ...days.map(d => d.n));
  const last7 = days.slice(-7).reduce((a, d) => a + d.n, 0);

  const pctOf = (a, b) => b ? Math.round(100 * a / b) : 0;
  return {
    html: html`<div class="salesdesk">
      <div class="row between wrap">
        <label class="field grow"><span class="lbl">Show</span><select id="spick">${list.map(s => html`<option value="${s.id}" ${s.id === cur.id ? 'selected' : ''}>${fmt.date(s.startsAt)}: ${s.title}${s.status === 'cancelled' ? ' (cancelled)' : ''}</option>`)}</select></label>
        <button class="btn ghost" id="csv" ${tickets.length ? '' : 'disabled'}>Download CSV</button>
      </div>
      <dl class="kpis">
        <div><dt>Tickets</dt><dd>${live.length}${cur.capacity ? html`<small> / ${cur.capacity}</small>` : ''}</dd>${cur.capacity ? html`<span class="hint">${pctOf(live.length, cur.capacity)}% sold</span>` : ''}</div>
        <div><dt>Card sales</dt><dd>${money(card)}</dd><span class="hint">online and at the door</span></div>
        <div><dt>Cash at the door</dt><dd>${money(cash)}</dd>${owed ? html`<span class="hint">${money(owed)} still to collect from reservations</span>` : ''}</div>
        <div><dt>You keep (estimate)</dt><dd>${money(net)}</dd><span class="hint">after fees, cash included</span></div>
        <div><dt>Checked in</dt><dd>${checked}</dd><span class="hint">${pctOf(checked, live.length)}% of tickets</span></div>
        <div><dt>Last 7 days</dt><dd>${last7}</dd><span class="hint">tickets${views ? `, ${views} page views` : ''}</span></div>
      </dl>
      <p class="hint">Fees are estimates: Nightdrive keeps ${pct}% of card sales (${money(ndFee)}) and Stripe about ${money(stripeFee)}. Cash has no fees. ${refunded ? `${refunded} refunded ticket${refunded === 1 ? ' is' : 's are'} left out.` : ''}</p>

      <h2 class="h2">Sales by day</h2>
      ${sold.length ? html`<div class="daybars" role="img" aria-label="Tickets sold each day, ${days[0].label} to ${days.at(-1).label}. Most in one day: ${peak}.">
          ${days.map(d => html`<div class="dbar" title="${d.label}: ${d.n} ticket${d.n === 1 ? '' : 's'}"><span style="height:${Math.round(100 * d.n / peak)}%"></span></div>`)}
        </div>
        <div class="daylabels"><span>${days[0].label}</span><span>Most in a day: ${peak}</span><span>${days.at(-1).label}</span></div>` : html`<p class="muted">No tickets yet.</p>`}

      <div class="grid2 salesgrid">
        <section><h2 class="h2">By ticket type</h2>
          <div class="tblwrap"><table class="tbl"><thead><tr><th>Type</th><th class="num">Sold</th><th class="num">Sales</th></tr></thead><tbody>
            ${typeRows.map(r => html`<tr><td>${r.name}</td><td class="num">${r.n}${r.of ? ` / ${r.of}` : ''}</td><td class="num">${money(r.rev)}</td></tr>`)}</tbody></table></div></section>
        <section><h2 class="h2">How they sold</h2>
          <div class="tblwrap"><table class="tbl"><thead><tr><th>Channel</th><th class="num">Tickets</th><th class="num">Collected</th></tr></thead><tbody>
            ${Object.entries(how).sort((a, b) => b[1].n - a[1].n).map(([k, v]) => html`<tr><td>${k}</td><td class="num">${v.n}</td><td class="num">${money(v.rev)}</td></tr>`)}
            ${!live.length ? html`<tr><td colspan="3" class="muted">Nothing yet.</td></tr>` : ''}</tbody></table></div></section>
      </div>

      <div class="grid2 salesgrid">
        <section><h2 class="h2">Promo codes</h2>
          ${Object.keys(promos).length ? html`<div class="tblwrap"><table class="tbl"><thead><tr><th>Code</th><th class="num">Tickets</th><th class="num">Sales</th><th class="num">Discounts</th></tr></thead><tbody>
            ${Object.entries(promos).sort((a, b) => b[1].n - a[1].n).map(([k, v]) => html`<tr><td><code>${k}</code></td><td class="num">${v.n}</td><td class="num">${money(v.rev)}</td><td class="num">${money(v.off)}</td></tr>`)}</tbody></table></div>`
            : html`<p class="muted">No promo codes. <a href="#/dash?tab=shows&edit=${cur.id}">Add one</a> in the show’s settings.</p>`}</section>
        <section><h2 class="h2">Early bird</h2>
          ${early.length || tiersOf(cur).some(t => t.earlyPrice) ? html`<p><b>${early.length}</b> ticket${early.length === 1 ? '' : 's'} at the early-bird price, ${money(early.reduce((a, t) => a + paidAmt(t), 0))} in sales.</p>
            ${tiersOf(cur).filter(t => t.earlyPrice).map(t => html`<p class="small muted">${t.name}: ${money(t.earlyPrice)} instead of ${money(t.price)}${t.earlyQty ? `, ${Math.max(0, t.earlyQty - ((cur.earlySold || {})[t.id] || 0))} of ${t.earlyQty} left` : ''}${toMs(cur.earlyUntil) ? `, until ${fmt.date(cur.earlyUntil)}` : ''}.</p>`)}`
            : html`<p class="muted">No early-bird price. <a href="#/dash?tab=shows&edit=${cur.id}">Set one</a> to reward fans who buy early.</p>`}</section>
      </div>
    </div>`,
    wire(root) {
      $('#spick', root).onchange = e => ctx.go(`#/dash?tab=sales&show=${e.target.value}`);
      $('#csv', root).onclick = () => csv(cur, tickets);
    },
  };
}

// group: send as the group (its admins), to its followers or ticket holders of its events
export async function messagesTab(ctx, params = {}, group = null) {
  const [list, sentAll] = await Promise.all([group ? ctx.api.showsByGroup(group.id) : ctx.api.showsByArtist(ctx.user.uid), ctx.api.sentMessages().catch(() => [])]);
  const sent = sentAll.filter(m => group ? m.groupId === group.id : !m.groupId);
  const back = group ? `#/group/${group.id}/manage?tab=messages` : '#/dash?tab=messages';
  const now = Date.now();
  const up = list.filter(s => s.status !== 'cancelled' && toMs(s.startsAt) > now - 2 * DAY && (s.sold || 0) > 0).sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt));
  return {
    html: html`<form class="card form" id="msgForm">
        <h2 class="h2 flush">Message ${group ? `${group.name}’s fans` : 'your fans'}</h2>
        <p class="muted">Send an update to everyone with a ticket to ${group ? 'a group event' : 'a show'} (a set time, a venue change, what to bring) or to everyone who follows ${group ? group.name : 'you'}. Fans see it in My stuff under Updates${group ? `, from ${group.name}` : ''}.</p>
        ${field('Send to', html`<select name="to">${up.map(s => html`<option value="show:${s.id}">Ticket holders: ${s.title} (${fmt.date(s.startsAt)})</option>`)}<option value="followers">Everyone who follows ${group ? group.name : 'you'}</option></select>`)}
        ${field('Subject', html`<input name="title" required maxlength="100" placeholder="Doors moved to 7 PM">`)}
        ${field('Message', html`<textarea name="body" required rows="5" maxlength="2000"></textarea>`, 'Up to 10 messages a day. Don’t put anything private here, like a password or a home address.')}
        <div class="row end"><button class="btn">Send</button></div>
      </form>
      <h2 class="h2">Sent</h2>
      ${sent.length ? html`<ul class="plain msglist">${sent.map(m => html`<li class="card msg"><div class="row between"><b>${m.title}</b><span class="small muted">${fmt.date(m.at)}, ${fmt.time(m.at)}</span></div>
          <p class="small muted">${m.audience === 'tickets' ? `Ticket holders: ${m.showTitle}` : 'Followers'}, ${m.count} ${m.count === 1 ? 'person' : 'people'}</p><p class="prose">${m.body}</p></li>`)}</ul>`
        : html`<p class="muted">Nothing sent yet.</p>`}`,
    wire(root) {
      const f = $('#msgForm', root);
      f.onsubmit = e => {
        e.preventDefault();
        const v = Object.fromEntries(new FormData(f));
        const show = v.to.startsWith('show:') ? list.find(s => s.id === v.to.slice(5)) : null;
        busy(e.submitter, async () => {
          if (!await confirmBox(show ? `Send “${v.title.trim()}” to everyone with a ticket to ${show.title}?` : `Send “${v.title.trim()}” to everyone who follows ${group ? group.name : 'you'}?`, 'Send')) return;
          const r = await ctx.api.messageFans({ audience: show ? 'tickets' : 'followers', showId: show?.id || '', title: v.title, body: v.body, ...(group ? { groupId: group.id } : {}) });
          toast(`Sent to ${r.sent} ${r.sent === 1 ? 'person' : 'people'}.`, 'good');
          ctx.go(`${back}&r=${Date.now()}`);
        });
      };
    },
  };
}

// A group's events, from the show records anyone on the team can see. Each event's full ticket-by-ticket
// sales page is on the desk of the member who made it.
export async function groupSalesTab(ctx, params, g) {
  const list = (await ctx.api.showsByGroup(g.id)).sort((a, b) => toMs(b.startsAt) - toMs(a.startsAt));
  if (!list.length) return { html: empty(`No ${g.name} events yet. Members pick “Hosted by ${g.name}” when they add a show.`) };
  const live = list.filter(s => s.status !== 'cancelled');
  const sum = k => live.reduce((a, s) => a + (s[k] || 0), 0);
  const now = Date.now();
  return {
    html: html`<dl class="kpis">
        <div><dt>Events</dt><dd>${live.length}</dd><span class="hint">${live.filter(s => toMs(s.startsAt) > now - 6 * 3600e3).length} upcoming</span></div>
        <div><dt>Tickets</dt><dd>${sum('sold')}</dd></div>
        <div><dt>Card sales</dt><dd>${money(sum('gross'))}</dd><span class="hint">paid into the group account</span></div>
        <div><dt>Cash at the door</dt><dd>${money(sum('doorCash'))}</dd></div>
        <div><dt>Checked in</dt><dd>${sum('checkedIn')}</dd></div>
      </dl>
      <p class="hint">Before fees. Each event’s full sales page, with promo codes and a CSV export, is on the Sales tab of the member who added it.</p>
      <div class="tblwrap"><table class="tbl"><thead><tr><th>Date</th><th>Event</th><th class="num">Sold</th><th class="num">Card sales</th><th class="num">Cash</th><th class="num">Checked in</th><th></th></tr></thead><tbody>
        ${list.map(s => { const types = tiersOf(s).filter(t => (s.tierSold || {})[t.id]).map(t => `${t.name} ${(s.tierSold || {})[t.id]}`); const early = Object.values(s.earlySold || {}).reduce((a, n) => a + n, 0);
          return html`<tr class="${toMs(s.startsAt) < now - 6 * 3600e3 ? 'past' : ''}"><td>${fmt.date(s.startsAt)}</td><td><a href="#/show/${s.id}">${s.title}</a>${s.status === 'cancelled' ? html` <span class="chip cancelled">Cancelled</span>` : ''}<br><span class="small muted">${s.artistName}${types.length ? `. ${types.join(', ')}` : ''}${early ? `. ${early} early bird` : ''}</span></td>
          <td class="num">${s.sold || 0}${s.capacity ? ` / ${s.capacity}` : ''}</td><td class="num">${money(s.gross || 0)}</td><td class="num">${money(s.doorCash || 0)}</td><td class="num">${s.checkedIn || 0}</td>
          <td>${s.artistId === ctx.user.uid ? html`<a href="#/dash?tab=sales&show=${s.id}">Full sales</a>` : ''}</td></tr>`; })}</tbody></table></div>`,
  };
}
