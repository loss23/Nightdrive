// Earnings split (#/payout-split): what share of the site's own earnings (the fees it keeps on every sale) is paid
// to RMP's payout account; the rest stays in the site's account. Only the emails in the SPLIT_OWNERS Worker
// setting can open it; the server checks every call.
import { html, $, toast, busy, fmt } from '../ui.js';
import { money } from '../logic.js';

// My stuff asks the server whether to show the link
export async function link(ctx, el) {
  if (!el || !ctx.user) return;
  const r = await ctx.api.splitAccess().catch(() => ({ allowed: false }));
  if (r.allowed && el.isConnected) el.innerHTML = String(html`<a class="btn ghost sm" href="#/payout-split">Earnings split</a>`);
}

export async function page(ctx) {
  if (!ctx.requireUser()) return;
  let d;
  try { d = await ctx.api.getSplit(); }
  catch {
    if (ctx.stale()) return;
    ctx.main.innerHTML = String(html`<section class="page narrow"><h1 class="poster tight">Earnings split</h1><p class="lede">This page isn’t available on your account.</p><a class="btn ghost" href="#/me">Back to My stuff</a></section>`);
    return;
  }
  if (ctx.stale()) return;
  const t = d.totals, g = d.groupName;
  ctx.main.innerHTML = String(html`<section class="page narrow splitpage">
    <h1 class="poster tight">Earnings split</h1>
    <p class="lede">The site’s earnings are the fees it keeps on every sale, from every seller. This is how they’re divided between you (the site’s account) and ${g}’s payout account.</p>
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

    <h2 class="h2">${g}’s share so far</h2>
    ${t ? html`<div class="kpis splitkpis">
        <div><span class="lbl">Site earnings</span><b>${money(t.earned)}</b><span class="small muted">since ${fmt.date(d.started)}</span></div>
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
