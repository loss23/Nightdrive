// Earnings split (#/payout-split): what share of the site's own earnings (the fees it keeps on every sale) is paid
// to RMP's payout account; the rest stays in the site's account. Only the emails in the SPLIT_OWNERS Worker
// setting can open it; the server checks every call.
import { html, $, $$, toast, busy, fmt } from '../ui.js';

const PERIODS = [['month', 'This month'], ['last', 'Last month'], ['30', '30 days'], ['year', 'This year'], ['all', 'All time']];
import { money } from '../logic.js';

// My stuff asks the server whether to show the link
export async function link(ctx, el) {
  if (!el || !ctx.user) return;
  const r = await ctx.api.splitAccess().catch(() => ({ allowed: false }));
  if (r.allowed && el.isConnected) el.innerHTML = String(html`<a class="btn ghost sm" href="#/payout-split">Earnings</a>`);
}

export async function page(ctx) {
  if (!ctx.requireUser()) return;
  let d;
  try { d = await ctx.api.getSplit(); }
  catch {
    if (ctx.stale()) return;
    ctx.main.innerHTML = String(html`<section class="page narrow"><h1 class="poster tight">Earnings</h1><p class="lede">This page isn’t available on your account.</p><a class="btn ghost" href="#/me">Back to My stuff</a></section>`);
    return;
  }
  if (ctx.stale()) return;
  const t = d.totals, g = d.groupName;
  ctx.main.innerHTML = String(html`<section class="page narrow splitpage">
    <h1 class="poster tight">Earnings</h1>
    <p class="lede">What the site earns: the fees it keeps on every sale, from every seller.</p>
    <section class="earnbox" aria-labelledby="earnH">
      <div class="row between wrap"><h2 class="h2 flush" id="earnH">Estimated earnings</h2>
        <div class="seg" role="radiogroup" aria-label="Period">${PERIODS.map(([k, l]) => html`<button type="button" role="radio" data-period="${k}" aria-checked="${k === 'month'}">${l}</button>`)}</div></div>
      <div id="earnBody"></div>
      <p class="hint">A rough estimate from Nightdrive’s own sales records: each card sale times the site’s fee for it. Cash at the door, free tickets and refunds aren’t counted. Stripe’s own numbers can differ a little.</p>
    </section>
    <h2 class="h2">Split with ${g}</h2>
    <p class="muted">How the site’s earnings are divided between you (the site’s account) and ${g}’s payout account.</p>
    ${d.payoutReady ? '' : html`<p class="alert">${g}’s payout account isn’t set up yet. Its share adds up and is sent once the account is ready.</p>`}
    <form id="splitF" class="card splitrow">
      <div class="splitbar" aria-hidden="true"><span class="sb-group"></span><span class="sb-site"></span></div>
      <div class="splitnums">
        <label class="field sm"><span class="lbl">${g}’s account</span><span class="pctin"><input name="pct" type="number" min="0" max="100" step="0.5" value="${d.pct}" inputmode="decimal" required>%</span></label>
        <input type="range" min="0" max="100" step="0.5" value="${d.pct}" aria-label="${g}’s share of the site’s earnings" id="pctRange">
        <p class="siteout"><span class="lbl">Your account</span><b id="sitePct"></b></p>
      </div>
      <p class="small muted" id="example"></p>
      <div class="row end"><button class="btn">Save split</button></div>
    </form>
    <p class="hint">A new percentage applies to sales from the moment you save it. Once a day, ${g}’s share is sent from the site’s available Stripe balance to ${g}’s payout account; refunds take their share back out before the next payment.</p>

    <h3 class="h3">${g}’s share so far</h3>
    ${t ? html`<div class="kpis splitkpis">
        <div><span class="lbl">${g}’s share</span><b>${money(t.owed)}</b></div>
        <div><span class="lbl">Sent to ${g}</span><b>${money(t.paid)}</b></div>
        <div><span class="lbl">Waiting</span><b>${money(Math.max(0, t.due))}</b>${t.due < 0 ? html`<span class="small muted">${money(-t.due)} ahead after refunds</span>` : ''}</div>
      </div>
      <p class="small muted">Last checked ${fmt.date(t.lastRun)} at ${fmt.time(t.lastRun)}.${t.error ? html` <span class="warn">${t.error}</span>` : ''}</p>`
      : html`<p class="muted">${d.started ? 'Nothing checked yet. It runs once a day, or send it now.' : `Nothing yet. Set ${g}’s share above to start.`}</p>`}
    ${d.started ? html`<div class="row"><button class="btn ghost" id="sendNow">Check and send now</button></div>` : ''}

    ${d.transfers.length ? html`<h2 class="h2">Payments to ${g}</h2><ul class="plain splitlog">${d.transfers.map(x => html`<li class="row between wrap"><span>${fmt.date(x.at)}, ${fmt.time(x.at)}</span><b>${money(x.amount)}</b><span class="small ${x.status === 'failed' ? 'warn' : 'muted'}">${x.status === 'paid' ? 'Sent' : x.status === 'failed' ? `Didn’t go through: ${x.error || ''}` : 'Sending'}</span></li>`)}</ul>` : ''}
    ${d.log.length ? html`<h2 class="h2">Changes</h2><ul class="plain splitlog">${d.log.map(e => html`<li><span class="muted small">${fmt.date(e.from)}, ${fmt.time(e.from)}</span> ${g} <b>${e.pct}%</b>, you <b>${Math.round((100 - e.pct) * 10) / 10}%</b> <span class="muted small">${e.by || ''}</span></li>`)}</ul>` : ''}
  </section>`);

  // the estimate, for the chosen period
  const KIND = { ticket: 'Tickets', door: 'Door sales (card)', merch: 'Merch', booking: 'Studio bookings', print: 'Printed tickets' };
  const startOf = k => { const n = new Date(); if (k === 'month') return new Date(n.getFullYear(), n.getMonth(), 1).getTime(); if (k === 'last') return new Date(n.getFullYear(), n.getMonth() - 1, 1).getTime(); if (k === '30') return Date.now() - 30 * 86400e3; if (k === 'year') return new Date(n.getFullYear(), 0, 1).getTime(); return 0; };
  const endOf = k => k === 'last' ? new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime() : Infinity;
  const sum = (list, f) => list.reduce((a, e) => a + f(e), 0);
  const group = (list, key) => Object.entries(list.reduce((m, e) => { const x = (m[key(e)] ||= { n: 0, a: 0, f: 0 }); x.n++; x.a += e.a; x.f += e.f; return m; }, {})).sort((x, y) => y[1].f - x[1].f);
  const showEarnings = period => {
    const from = startOf(period), to = endOf(period), list = d.earnings.filter(e => e.c >= from && e.c < to);
    const total = sum(list, e => e.f), sales = sum(list, e => e.a);
    const months = Array.from({ length: 12 }, (_, i) => { const dt = new Date(new Date().getFullYear(), new Date().getMonth() - 11 + i, 1); const end = new Date(dt.getFullYear(), dt.getMonth() + 1, 1).getTime(); return { label: dt.toLocaleDateString(undefined, { month: 'short' }), f: sum(d.earnings.filter(e => e.c >= dt.getTime() && e.c < end), e => e.f) }; });
    const top = Math.max(1, ...months.map(m => m.f));
    $('#earnBody').innerHTML = String(html`<div class="kpis splitkpis">
        <div><span class="lbl">Site earned</span><b>${money(total)}</b></div>
        <div><span class="lbl">From sales of</span><b>${money(sales)}</b></div>
        <div><span class="lbl">Sales</span><b>${list.length}</b></div>
        <div><span class="lbl">${g}’s ${d.pct}%</span><b>${money(Math.round(total * d.pct / 100))}</b></div>
      </div>
      <div class="earnchart" role="img" aria-label="Site earnings by month, last 12 months">${months.map(m => html`<div class="ec-col" title="${m.label}: ${money(m.f)}"><span class="ec-val">${m.f ? money(m.f) : ''}</span><span class="ec-bar" style="height:${Math.round(m.f / top * 100)}%"></span><span class="ec-lbl">${m.label}</span></div>`)}</div>
      ${list.length ? html`<div class="earngrid">
        <div><h3 class="h3">By kind</h3><table class="tbl"><thead><tr><th>Kind</th><th class="num">Sales</th><th class="num">Site earned</th></tr></thead><tbody>${group(list, e => e.k).map(([k, x]) => html`<tr><td>${KIND[k] || k}</td><td class="num">${x.n}</td><td class="num">${money(x.f)}</td></tr>`)}</tbody></table></div>
        <div><h3 class="h3">By seller</h3><table class="tbl"><thead><tr><th>Seller</th><th class="num">Sales</th><th class="num">Site earned</th></tr></thead><tbody>${group(list, e => e.who).slice(0, 10).map(([w, x]) => html`<tr><td>${w}</td><td class="num">${x.n}</td><td class="num">${money(x.f)}</td></tr>`)}</tbody></table></div>
      </div>
      <details class="earnlist"><summary>Every sale (${list.length})</summary>
        <table class="tbl"><thead><tr><th>Date</th><th>Seller</th><th>Kind</th><th class="num">Sale</th><th class="num">Site earned</th></tr></thead><tbody>${list.slice(0, 200).map(e => html`<tr><td>${fmt.date(e.c)}</td><td>${e.who}</td><td>${KIND[e.k] || e.k}</td><td class="num">${money(e.a)}</td><td class="num">${money(e.f)}</td></tr>`)}</tbody></table>
        ${list.length > 200 ? html`<p class="small muted">Showing the latest 200. The download has all of them.</p>` : ''}
      </details>
      <button type="button" class="btn ghost sm" id="earnCsv">Download as a spreadsheet (CSV)</button>` : html`<p class="muted">No sales in this period.</p>`}`);
    $('#earnCsv')?.addEventListener('click', () => {
      const q = v => `"${String(v).replace(/"/g, '""')}"`;
      const rows = [['Date', 'Seller', 'Kind', 'Sale', 'Site earned (estimate)'], ...list.map(e => [new Date(e.c).toISOString().slice(0, 10), e.who, KIND[e.k] || e.k, (e.a / 100).toFixed(2), (e.f / 100).toFixed(2)])];
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([rows.map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv' }));
      a.download = `nightdrive-earnings-${period}.csv`; a.click();
    });
  };
  $$('[data-period]').forEach(b => b.onclick = () => { $$('[data-period]').forEach(x => x.setAttribute('aria-checked', String(x === b))); showEarnings(b.dataset.period); });
  showEarnings('month');

  const inp = $('[name=pct]'), rng = $('#pctRange');
  const draw = () => {
    const p = Math.max(0, Math.min(100, Number(inp.value) || 0));
    $('.sb-group').style.width = `${p}%`; $('.sb-site').style.width = `${100 - p}%`;
    $('#sitePct').textContent = `${Math.round((100 - p) * 10) / 10}%`;
    $('#example').textContent = `For every ${money(10000)} the site earns: ${g} gets ${money(Math.round(10000 * p / 100))} and you keep ${money(10000 - Math.round(10000 * p / 100))}.`;
    rng.value = p;
  };
  inp.oninput = draw; rng.oninput = () => { inp.value = rng.value; draw(); }; draw();
  $('#splitF').onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => { await ctx.api.setSplit({ pct: Number(inp.value) }); toast('Split saved. It applies to sales from now on.', 'good'); ctx.go(`#/payout-split?r=${Date.now()}`); }); };
  $('#sendNow')?.addEventListener('click', e => busy(e.currentTarget, async () => {
    const r = await ctx.api.sendSplitNow();
    toast(r.transfer ? `Sent ${money(r.transfer.amount)} to ${g}.` : r.error || `Nothing to send right now.`, r.transfer ? 'good' : '');
    ctx.go(`#/payout-split?r=${Date.now()}`);
  }));
}
