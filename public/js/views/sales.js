// Host desk: a sales page for each show, and messages to fans.
import { html, $, $$, fmt, money, toast, busy, confirmBox, modal, dollarsToCents, centsToDollars } from '../ui.js';
import { toMs, tiersOf, GA, feePct, feeFor, stripeFeeEstimate, showLeft, heldFor, SOURCES } from '../logic.js';
import { empty, field } from './parts.js';
import { hostCard } from './team.js';
import { refCard } from './streetteam.js';
import { crewCard } from './crew.js';

const DAY = 86400e3;
const dayKey = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// how a ticket was sold, for the breakdown and the export
export function howSold(t) {
  if (t.type === 'vip') return 'Guest list';
  if (t.type === 'giveaway') return 'Giveaway';
  if (t.paper) return t.paidMethod === 'comp' ? 'Printed comps' : t.status === 'used' ? 'Printed, scanned in' : 'Printed, not scanned yet';
  if (t.door) return t.paidMethod === 'cash' ? 'At the door, cash' : t.paidMethod === 'free' ? 'At the door, free' : 'At the door, card';
  if (t.payAtDoor) return !t.paidAt ? 'Reserved, not paid yet' : t.paidMethod === 'cash' ? 'Reserved, paid cash' : 'Reserved, paid by card';
  return t.price > 0 ? 'Online' : 'Free RSVP';
}
const isCash = t => t.paidMethod === 'cash';
// what was actually collected for a ticket (an unpaid reservation has collected nothing yet)
// a printed ticket counts once it's scanned in (until then it may still be unsold at a shop or in someone's pocket)
const paidAmt = t => (t.payAtDoor && !t.paidAt) || (t.paper && t.status !== 'used') ? 0 : (t.price || 0);

// the money for one show: what came in, fees, costs, and what's left to split. Shared with the night-of sheet.
export function tally(ctx, show, tickets, secrets = {}) {
  const live = tickets.filter(t => t.status !== 'refunded' && t.status !== 'void');
  const card = live.filter(t => !isCash(t)).reduce((a, t) => a + paidAmt(t), 0);
  const cash = live.filter(isCash).reduce((a, t) => a + paidAmt(t), 0);
  const owed = live.filter(t => t.payAtDoor && !t.paidAt).reduce((a, t) => a + (t.due || 0), 0);
  // sales tax collected on top of the price: the seller's to file, kept out of the sales, fees and split
  const taxAmt = t => paidAmt(t) > 0 ? t.tax || 0 : 0;
  const taxCard = live.filter(t => !isCash(t)).reduce((a, t) => a + taxAmt(t), 0), taxCash = live.filter(isCash).reduce((a, t) => a + taxAmt(t), 0);
  const pct = feePct('ticket', ctx.feeBreak);
  const payments = {};
  // Stripe's card fee is on the whole payment, tax included
  for (const t of live) if (!isCash(t) && paidAmt(t) > 0) { const k = t.paymentIntent || t.sessionId || t.code; payments[k] = (payments[k] || 0) + paidAmt(t) + taxAmt(t); }
  const ndFee = feeFor(card, pct), stripeFee = Object.values(payments).reduce((a, v) => a + stripeFeeEstimate(v), 0);
  const net = Math.max(0, card - ndFee - stripeFee) + cash;
  const costs = secrets.costs || [], costTotal = costs.reduce((a, x) => a + (x.amount || 0), 0);
  const toSplit = Math.max(0, net - costTotal);
  const splits = secrets.splits || [];
  const owedTo = x => x.type === 'flat' ? x.amount || 0 : Math.round(toSplit * (x.amount || 0) / 100);
  const splitTotal = splits.reduce((a, x) => a + owedTo(x), 0);
  return { live, card, cash, owed, tax: taxCard + taxCash, taxCard, taxCash, pct, ndFee, stripeFee, net, costs, costTotal, toSplit, splits, owedTo, splitTotal, hostKeeps: Math.max(0, toSplit - splitTotal), paidAmt, isCash };
}

function csv(show, tickets) {
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Code', 'Ticket type', 'How sold', 'Paid', 'Sales tax', 'Regular price', 'Promo code', 'Early bird', 'Status', 'Name', 'Bought', 'Checked in']];
  for (const t of tickets) rows.push([t.code, t.tierName || (t.type === 'vip' ? 'Guest list' : 'General admission'), howSold(t), (paidAmt(t) / 100).toFixed(2), paidAmt(t) > 0 && t.tax ? (t.tax / 100).toFixed(2) : '', t.listPrice != null ? (t.listPrice / 100).toFixed(2) : '', t.promo || '', t.early ? 'Yes' : '', t.status, t.fanName || '', toMs(t.createdAt) ? new Date(toMs(t.createdAt)).toISOString() : '', toMs(t.usedAt) ? new Date(toMs(t.usedAt)).toISOString() : '']);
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
  const [tickets, secrets, views, waiting] = await Promise.all([ctx.api.ticketsForShow(cur.id), ctx.api.getSecrets(cur.id), ctx.api.countViews(cur.id), ctx.api.waitlistFor(cur.id).catch(() => [])]);
  const T = tally(ctx, cur, tickets, secrets), { live, card, cash, owed, pct, ndFee, stripeFee, net, tax } = T;
  const refunded = tickets.filter(t => t.status === 'refunded').length;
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
  // online sales by where the buyer came from (door, printed, comps and guest list don't count here)
  const online = live.filter(t => t.fanId && !t.door && !t.paper && t.type !== 'vip' && t.type !== 'giveaway' && t.paidMethod !== 'comp');
  const bySrc = {};
  for (const t of online) { const k = t.src || (t.ref === 'flyer' || t.ref === 'qr' ? 'flyer' : 'direct'); (bySrc[k] ||= { n: 0, rev: 0 }); bySrc[k].n++; bySrc[k].rev += paidAmt(t); }
  const srcRows = Object.entries(bySrc).map(([k, v]) => ({ name: SOURCES[k] || k, ...v })).sort((a, b) => b.n - a.n), srcTotal = online.length || 1;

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
  // payout splits (tracking only): what each act is owed out of what the host keeps
  const { splits, owedTo, splitTotal, toSplit, costTotal } = T;
  const splitPaid = splits.filter(x => x.paid).reduce((a, x) => a + owedTo(x), 0);
  // waitlist
  const wWaiting = waiting.filter(w => w.status === 'waiting'), wOffered = waiting.filter(w => w.status === 'offered' && w.until > now);
  const free = showLeft(cur, now), held = heldFor(cur, now);
  const pastShow = toMs(cur.startsAt) < now;
  const team = await hostCard(ctx, cur).catch(() => null);
  const street = await refCard(ctx, cur, live, paidAmt).catch(() => null);
  const crew = await crewCard(ctx, cur).catch(() => null);
  return {
    html: html`<div class="salesdesk">
      <div class="row between wrap">
        <label class="field grow"><span class="lbl">Show</span><select id="spick">${list.map(s => html`<option value="${s.id}" ${s.id === cur.id ? 'selected' : ''}>${fmt.date(s.startsAt)}: ${s.title}${s.status === 'cancelled' ? ' (cancelled)' : ''}</option>`)}</select></label>
        <span class="row"><a class="btn" href="#/sheet/${cur.id}">Night-of sheet</a><a class="btn ghost" href="#/print/${cur.id}">Print tickets</a><button class="btn ghost" id="csv" ${tickets.length ? '' : 'disabled'}>Download CSV</button></span>
      </div>
      <dl class="kpis">
        <div><dt>Tickets</dt><dd>${live.length}${cur.capacity ? html`<small> / ${cur.capacity}</small>` : ''}</dd>${cur.capacity ? html`<span class="hint">${pctOf(live.length, cur.capacity)}% sold</span>` : ''}</div>
        <div><dt>Card sales</dt><dd>${money(card)}</dd><span class="hint">online and at the door</span></div>
        <div><dt>Cash at the door</dt><dd>${money(cash)}</dd>${owed ? html`<span class="hint">${money(owed)} still to collect from reservations</span>` : ''}</div>
        <div><dt>You keep (estimate)</dt><dd>${money(net)}</dd><span class="hint">after fees, cash included</span></div>
        <div><dt>Checked in</dt><dd>${checked}</dd><span class="hint">${pctOf(checked, live.length)}% of tickets</span></div>
        <div><dt>Last 7 days</dt><dd>${last7}</dd><span class="hint">tickets${views ? `, ${views} page views` : ''}</span></div>
      </dl>
      <p class="hint">Fees are estimates: Nightdrive keeps ${pct}% of card sales (${money(ndFee)}) and Stripe about ${money(stripeFee)}. Cash has no fees. ${tax ? `Sales tax collected on top: ${money(tax)} (${money(T.taxCard)} by card, ${money(T.taxCash)} in cash). It isn’t in these totals; it’s yours to file. ` : ''}${refunded ? `${refunded} refunded ticket${refunded === 1 ? ' is' : 's are'} left out.` : ''}</p>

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

      <section class="srcbox"><h2 class="h2">Where buyers came from</h2>
        ${srcRows.length ? html`<div class="tblwrap"><table class="tbl"><thead><tr><th>Source</th><th class="num">Tickets</th><th class="num">Sales</th><th class="num">Share</th></tr></thead><tbody>
          ${srcRows.map(r => html`<tr><td>${r.name}</td><td class="num">${r.n}</td><td class="num">${money(r.rev)}</td><td class="num"><span class="srcbar" style="--w:${Math.round(r.n / srcTotal * 100)}%"></span>${Math.round(r.n / srcTotal * 100)}%</td></tr>`)}</tbody></table></div>`
          : html`<p class="muted">Online sales will show here by where buyers came from.</p>`}
        <p class="hint">Counts online sales. Tagged links are the most accurate; otherwise it goes by the site that sent them. Copy a link for each place you post:</p>
        <div class="srclinks">${['instagram', 'tiktok', 'facebook', 'x', 'email', 'text', 'flyer'].map(k => html`<button type="button" class="btn ghost sm" data-srclink="${k}">${SOURCES[k].replace(' or poster', '')}</button>`)}</div>
      </section>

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

      <div class="grid2 salesgrid">
        <section><h2 class="h2">Waitlist</h2>
          ${cur.waitlist === false ? html`<p class="muted">The waitlist is off for this show. <a href="#/dash?tab=shows&edit=${cur.id}">Turn it on</a> in the show’s settings.</p>`
          : !waiting.length ? html`<p class="muted">Nobody is waiting. Fans can join once the show sells out.</p>`
          : html`<p><b>${wWaiting.length}</b> waiting${wWaiting.length ? html` for ${wWaiting.reduce((a, w) => a + w.qty, 0)} tickets` : ''}${wOffered.length ? html`, <b>${wOffered.length}</b> offered a spot (${held} held)` : ''}.</p>
            ${!pastShow && wWaiting.length ? html`<form class="row wrap" id="offerForm">
              <label class="field sm"><span class="lbl">Offer to</span><select name="count">${[1, 2, 3, 5, 10, 20].filter(n => n <= Math.max(1, wWaiting.length)).map(n => html`<option value="${n}">next ${n === 1 ? 'person' : `${n} people`}</option>`)}</select></label>
              <label class="field sm"><span class="lbl">Hold for</span><select name="hours">${[2, 4, 12, 24].map(h => html`<option value="${h}" ${h === 4 ? 'selected' : ''}>${h} hours</option>`)}</select></label>
              <button class="btn">Offer spots</button></form>
              <p class="hint">${free == null ? 'This show has no ticket limit.' : free ? `${free} ticket${free === 1 ? '' : 's'} free right now.` : 'No tickets are free right now. Raise the total in the show’s settings, or wait for a refund, before offering spots.'} Offered tickets are held only for those fans until the time runs out.</p>` : ''}
            <div class="tblwrap"><table class="tbl"><thead><tr><th>#</th><th>Name</th><th class="num">Tickets</th><th>Status</th></tr></thead><tbody>
              ${waiting.map((w, i) => html`<tr><td>${i + 1}</td><td>${w.name || 'Fan'}</td><td class="num">${w.qty}</td><td>${w.status === 'offered' ? (w.until > now ? `Offered, until ${fmt.time(w.until)}` : 'Offer ran out') : w.status === 'expired' ? 'Offer ran out' : 'Waiting'}</td></tr>`)}</tbody></table></div>`}</section>
        <section><h2 class="h2">Payout splits</h2>
          ${splits.length ? html`<div class="tblwrap"><table class="tbl splits"><thead><tr><th>Act</th><th class="num">Share</th><th class="num">Owed</th><th>Paid</th></tr></thead><tbody>
              ${splits.map((x, i) => html`<tr><td>${x.name}</td><td class="num">${x.type === 'flat' ? 'Flat' : `${x.amount}%`}</td><td class="num">${money(owedTo(x))}</td>
                <td><label class="check sm"><input type="checkbox" data-paid="${i}" ${x.paid ? 'checked' : ''}> ${x.paid && x.paidAt ? fmt.date(x.paidAt) : x.paid ? 'Paid' : 'Not yet'}</label></td></tr>`)}</tbody>
              <tfoot><tr><td>Total</td><td></td><td class="num">${money(splitTotal)}</td><td>${money(splitPaid)} paid</td></tr></tfoot></table></div>
            <p class="hint">Percentages are of what you keep${costTotal ? ' after costs' : ''} (${money(toSplit)}). ${splitTotal > toSplit ? html`<b>That’s more than you keep.</b> ` : `You keep ${money(Math.max(0, toSplit - splitTotal))} after splits. `}Nightdrive doesn’t send this money: pay each act yourself, then tick it off.</p>`
            : html`<p class="muted">Track what each act on the bill is owed: a percent of what you keep, or a flat fee. Nightdrive doesn’t move the money; it keeps the tally.</p>`}
          <button class="btn ghost sm" id="editSplits">${splits.length ? 'Edit splits' : 'Set up splits'}</button></section>
      </div>
      ${(cur.sponsors || []).length ? html`<section class="card spstats" id="spStats" aria-live="polite"><h2 class="h2">Sponsors</h2><p class="muted small">Loading views and clicks…</p></section>` : ''}
      ${street ? street.html : ''}
      ${crew ? crew.html : ''}
      ${team ? team.html : ''}
    </div>`,
    wire(root) {
      $('#spick', root).onchange = e => ctx.go(`#/dash?tab=sales&show=${e.target.value}`);
      $('#csv', root).onclick = () => csv(cur, tickets);
      const reload = () => ctx.go(`#/dash?tab=sales&show=${cur.id}&r=${Date.now()}`);
      team?.wire(root, reload);
      street?.wire(root, reload);
      const sb = $('#spStats', root);
      if (sb) ctx.api.sponsorStats(cur.id).then(st => {
        sb.innerHTML = String(html`<h2 class="h2">Sponsors</h2>
          <p>Seen on <b>${st.views}</b> visit${st.views === 1 ? '' : 's'} to the show page and recap.</p>
          <div class="tblwrap"><table class="tbl"><thead><tr><th>Sponsor</th><th class="num">Clicks</th><th class="num">Click rate</th></tr></thead><tbody>
            ${st.clicks.map(x => html`<tr><td>${x.name}</td><td class="num">${x.clicks}</td><td class="num">${st.views ? `${Math.round(1000 * x.clicks / st.views) / 10}%` : '–'}</td></tr>`)}</tbody></table></div>
          <p class="hint">Counted on nightdrive.life, once per visit. Send these to your sponsors after the show. <a href="#/dash?tab=shows&edit=${cur.id}">Edit sponsors</a></p>`);
      }).catch(() => { sb.innerHTML = String(html`<h2 class="h2">Sponsors</h2><p class="muted">Couldn’t load the numbers right now.</p>`); });
      crew?.wire(root, reload);
      const of = $('#offerForm', root);
      if (of) of.onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
        const r = await ctx.api.offerWaitlist(cur.id, Number(of.count.value), Number(of.hours.value));
        toast(`Offered to ${r.offered} ${r.offered === 1 ? 'person' : 'people'}. They’ll get a notification.`, 'good'); reload(); }); };
      // copy a show link tagged with where it's posted
      $$('[data-srclink]', root).forEach(b => b.onclick = async () => {
        const url = `${location.origin}/show/${cur.id}?src=${b.dataset.srclink}`;
        try { await navigator.clipboard.writeText(url); toast(`Copied the ${b.textContent} link.`, 'good'); }
        catch { modal(html`<div class="stack"><p>Copy this link:</p><input readonly value="${url}" onfocus="this.select()"><button class="btn ghost" data-close>Done</button></div>`); }
      });
      $$('[data-paid]', root).forEach(cb => cb.onchange = async () => {
        const next = splits.map((x, i) => i === Number(cb.dataset.paid) ? { ...x, paid: cb.checked, paidAt: cb.checked ? Date.now() : 0 } : x);
        try { await ctx.api.setSplits(cur.id, next); reload(); } catch (e) { cb.checked = !cb.checked; toast(e.message, 'bad'); }
      });
      $('#editSplits', root).onclick = () => splitEditor(ctx, cur, splits, reload);
    },
  };
}

// Edit who's owed what. Suggests the acts from the set times and lineup.
function splitEditor(ctx, show, splits, done) {
  const names = [...new Set([...(show.setTimes || []).map(x => x.name), ...(show.otherArtists || []).map(x => x.name || x)].filter(Boolean))]
    .filter(n => n !== show.artistName && !splits.some(x => x.name === n));
  const row = (x = {}) => html`<div class="splitrow row">
    <input name="sName" placeholder="Act" maxlength="80" value="${x.name || ''}" aria-label="Act">
    <select name="sType" aria-label="Kind of share"><option value="pct" ${x.type !== 'flat' ? 'selected' : ''}>% of what you keep</option><option value="flat" ${x.type === 'flat' ? 'selected' : ''}>Flat fee ($)</option></select>
    <input name="sAmt" inputmode="decimal" value="${x.amount ? (x.type === 'flat' ? centsToDollars(x.amount) : x.amount) : ''}" aria-label="Amount" placeholder="0">
    <button type="button" class="btn ghost sm" data-rm aria-label="Remove">Remove</button></div>`;
  const m = modal(html`<form class="form" id="splitForm"><h2 class="h2 flush">Payout splits</h2>
    <p class="small muted">${show.title}. For your records: Nightdrive doesn’t send these payments.</p>
    <div id="sRows">${(splits.length ? splits : names.slice(0, 4).map(name => ({ name }))).map(row)}</div>
    <button type="button" class="btn ghost sm" id="sAdd">Add an act</button>
    <template id="sTpl">${row()}</template>
    <div class="row end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn">Save splits</button></div></form>`);
  const f = $('#splitForm', m), rows = $('#sRows', f);
  $('#sAdd', f).onclick = () => { if (rows.children.length < 20) rows.insertAdjacentHTML('beforeend', $('#sTpl', f).innerHTML); };
  rows.addEventListener('click', e => { if (e.target.closest('[data-rm]')) e.target.closest('.splitrow').remove(); });
  f.onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    const next = [...rows.querySelectorAll('.splitrow')].map(r => {
      const name = r.querySelector('[name=sName]').value.trim().slice(0, 80), type = r.querySelector('[name=sType]').value, raw = r.querySelector('[name=sAmt]').value;
      if (!name) return null;
      const amount = type === 'flat' ? dollarsToCents(raw) : Math.round(Number(raw) * 10) / 10;
      if (!(amount > 0) || (type === 'pct' && amount > 100)) throw new Error(`${name}: enter ${type === 'flat' ? 'a dollar amount' : 'a percent from 1 to 100'}.`);
      const had = splits.find(x => x.name === name);
      return { name, type, amount, paid: !!had?.paid, paidAt: had?.paidAt || 0 };
    }).filter(Boolean);
    if (next.filter(x => x.type === 'pct').reduce((a, x) => a + x.amount, 0) > 100) throw new Error('The percentages add up to more than 100%.');
    await ctx.api.setSplits(show.id, next);
    m.close();
    toast('Splits saved.', 'good'); done();
  }); };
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
