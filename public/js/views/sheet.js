// Night-of sheet (#/sheet/<showId>): the host's settlement for one show. Who came in, what came in and how,
// fees and costs, the cash drawer, and what each act is owed. Printable, and each act on the lineup can be sent its line.
// Nothing here moves money: costs, the drawer count and splits are the host's own records.
import { html, $, $$, fmt, money, toast, busy, modal, dollarsToCents, centsToDollars } from '../ui.js';
import { toMs } from '../logic.js';
import { tally, howSold } from './sales.js';
import { field } from './parts.js';

export async function page(ctx, params, id) {
  if (!ctx.requireUser()) return;
  const show = await ctx.api.getShow(id);
  if (!show) throw new Error('This show doesn’t exist.');
  if (show.artistId !== ctx.user.uid) throw new Error('Only the show’s host can see its night-of sheet.');
  const [tickets, secrets, orders] = await Promise.all([ctx.api.ticketsForShow(id), ctx.api.getSecrets(id),
    // merch sold at the door this night (the host's own orders; a group's go through its admins)
    (show.artistId === ctx.user?.uid ? ctx.api.ordersForArtist() : Promise.resolve([])).catch(() => [])]);
  if (ctx.stale()) return;
  const T = tally(ctx, show, tickets, secrets), { live } = T;
  const after = toMs(show.startsAt) < Date.now();
  const used = live.filter(t => t.status === 'used');
  const count = f => live.filter(f).length;
  const head = [
    ['Tickets out', live.length, show.capacity ? `of ${show.capacity}` : ''],
    ['Came in', used.length, live.length ? `${Math.round(100 * used.length / live.length)}%` : ''],
    ...(after ? [['No-shows', live.length - used.length, '']] : []),
    ['Walk-ups', count(t => t.door), 'sold at the door'],
    ['Guest list', count(t => t.type === 'vip'), ''],
    ['Giveaways', count(t => t.type === 'giveaway'), ''],
  ];
  const how = {};
  for (const t of live) { const k = howSold(t); (how[k] ||= { n: 0, rev: 0 }); how[k].n++; how[k].rev += T.paidAmt(t); }
  const collected = T.card + T.cash;
  const dm = orders.filter(o => o.door && o.showId === id && o.status === 'handed');
  const M = { n: dm.reduce((a, o) => a + o.lines.reduce((b, l) => b + l.qty, 0), 0), card: dm.filter(o => o.paidMethod !== 'cash').reduce((a, o) => a + o.total, 0), cash: dm.filter(o => o.paidMethod === 'cash').reduce((a, o) => a + o.total, 0),
    taxCash: dm.filter(o => o.paidMethod === 'cash').reduce((a, o) => a + (o.tax || 0), 0), tax: dm.reduce((a, o) => a + (o.tax || 0), 0) };
  const items = {};
  for (const o of dm) for (const l of o.lines) { const k = l.size ? `${l.name} (${l.size})` : l.name; (items[k] ||= { n: 0, rev: 0 }); items[k].n += l.qty; items[k].rev += l.unit * l.qty; }
  const drawer = secrets.drawer || {};
  const cashCosts = T.costs.filter(x => x.cash).reduce((a, x) => a + (x.amount || 0), 0);
  // cash sales tax goes in the drawer too
  const expected = (drawer.float || 0) + T.cash + T.taxCash + M.cash + M.taxCash - cashCosts;
  const diff = drawer.counted != null && drawer.counted !== '' ? drawer.counted - expected : null;
  const when = `${fmt.date(show.startsAt)}, ${fmt.time(show.startsAt)}`;
  document.title = `Night-of sheet: ${show.title} | Nightdrive`;
  const costRow = (x = {}) => html`<div class="costrow row">
    <input name="cName" placeholder="Venue rent, sound, security…" maxlength="60" value="${x.name || ''}" aria-label="What it was for">
    <input name="cAmt" inputmode="decimal" placeholder="0.00" value="${x.amount ? centsToDollars(x.amount) : ''}" aria-label="Amount in dollars">
    <label class="check sm"><input type="checkbox" name="cCash" ${x.cash ? 'checked' : ''}> From the cash</label>
    <button type="button" class="btn ghost sm" data-rm aria-label="Remove">Remove</button></div>`;

  ctx.main.innerHTML = String(html`<section class="page sheet">
    <p class="small noprint"><a href="#/dash?tab=sales&show=${id}">Back to sales</a></p>
    <div class="row between wrap sheethead">
      <div><p class="lbl">Night-of sheet</p><h1 class="poster tight">${show.title}</h1><p class="muted">${when}${show.venue ? ` at ${show.venue}` : ''}${show.city ? `, ${show.city}` : ''}</p></div>
      <div class="row noprint"><button class="btn ghost" id="print">Print or save PDF</button><button class="btn" id="send" ${T.splits.length ? '' : 'disabled'}>Send to the lineup</button></div>
    </div>
    ${!after ? html`<p class="note noprint">The show hasn’t happened yet, so this is a running count. Check back after the doors close.</p>` : ''}

    <h2 class="h2">The door</h2>
    <dl class="kpis sheetkpis">${head.map(([l, n, sub]) => html`<div><dt>${l}</dt><dd>${n}</dd>${sub ? html`<span class="hint">${sub}</span>` : ''}</div>`)}</dl>

    <div class="grid2 sheetgrid">
      <section><h2 class="h2">Money in</h2>
        <table class="tbl"><thead><tr><th>How</th><th class="num">Tickets</th><th class="num">Collected</th></tr></thead><tbody>
          ${Object.entries(how).sort((a, b) => b[1].rev - a[1].rev || b[1].n - a[1].n).map(([k, v]) => html`<tr><td>${k}</td><td class="num">${v.n}</td><td class="num">${money(v.rev)}</td></tr>`)}
          ${!live.length ? html`<tr><td colspan="3" class="muted">No tickets yet.</td></tr>` : ''}</tbody>
          <tfoot><tr><td>Total</td><td class="num">${live.length}</td><td class="num">${money(collected)}</td></tr></tfoot></table>
        <p class="small muted">${money(T.card)} by card, ${money(T.cash)} in cash.${T.owed ? ` ${money(T.owed)} in reservations was never paid.` : ''}${T.tax ? ` Plus ${money(T.tax)} sales tax collected (${money(T.taxCash)} of it in cash), set aside to file.` : ''}</p></section>

      <section><h2 class="h2">Fees and costs</h2>
        <table class="tbl"><tbody>
          <tr><td>Nightdrive (${T.pct}% of card)</td><td class="num">${money(T.ndFee)}</td></tr>
          <tr><td>Card processing (about)</td><td class="num">${money(T.stripeFee)}</td></tr>
          ${T.costs.map(x => html`<tr><td>${x.name}${x.cash ? html` <span class="chip">cash</span>` : ''}</td><td class="num">${money(x.amount)}</td></tr>`)}</tbody>
          <tfoot><tr><td>Left after fees and costs</td><td class="num">${money(T.toSplit)}</td></tr></tfoot></table>
        <details class="noprint pmgroup" ${T.costs.length ? '' : 'open'}><summary>${T.costs.length ? 'Edit costs' : 'Add costs'}</summary>
          <form id="costF"><p class="small muted">What the night cost: the room, sound, a door person, flyers. Tick “From the cash” for anything paid out of the door money.</p>
            <div id="cRows">${(T.costs.length ? T.costs : [{}]).map(costRow)}</div>
            <template id="cTpl">${costRow()}</template>
            <div class="row"><button type="button" class="btn ghost sm" id="cAdd">Add a cost</button><button class="btn sm">Save costs</button></div></form></details></section>
    </div>

    <div class="grid2 sheetgrid">
      ${M.n ? html`<section><h2 class="h2">Merch at the door</h2>
        <table class="tbl"><thead><tr><th>Item</th><th class="num">Sold</th><th class="num">Sales</th></tr></thead><tbody>
          ${Object.entries(items).sort((a, b) => b[1].rev - a[1].rev).map(([k, v]) => html`<tr><td>${k}</td><td class="num">${v.n}</td><td class="num">${money(v.rev)}</td></tr>`)}</tbody>
          <tfoot><tr><td>Total</td><td class="num">${M.n}</td><td class="num">${money(M.card + M.cash)}</td></tr></tfoot></table>
        <p class="small muted">${money(M.card)} by card, ${money(M.cash)} in cash.${M.tax ? ` Plus ${money(M.tax)} sales tax.` : ''} Card merch sales have Nightdrive’s merch fee and Stripe’s card fee; they’re not in the ticket totals above.</p></section>` : ''}

      <section><h2 class="h2">Cash drawer</h2>
        <table class="tbl"><tbody>
          <tr><td>Starting cash</td><td class="num">${money(drawer.float || 0)}</td></tr>
          <tr><td>Cash taken at the door</td><td class="num">+ ${money(T.cash)}</td></tr>
          ${T.taxCash ? html`<tr><td>Sales tax taken in cash</td><td class="num">+ ${money(T.taxCash)}</td></tr>` : ''}
          ${M.cash ? html`<tr><td>Merch sold for cash${M.taxCash ? ', with tax' : ''}</td><td class="num">+ ${money(M.cash + M.taxCash)}</td></tr>` : ''}
          ${cashCosts ? html`<tr><td>Costs paid in cash</td><td class="num">− ${money(cashCosts)}</td></tr>` : ''}</tbody>
          <tfoot><tr><td>Should be in the drawer</td><td class="num">${money(expected)}</td></tr>
          ${diff != null ? html`<tr class="${diff === 0 ? 'ok' : 'off'}"><td>Counted</td><td class="num">${money(drawer.counted)} <span class="small">(${diff === 0 ? 'right on' : diff > 0 ? `${money(diff)} over` : `${money(-diff)} short`})</span></td></tr>` : ''}</tfoot></table>
        <form class="row wrap noprint drawerf" id="drawF">
          ${field('Starting cash', html`<input name="float" inputmode="decimal" placeholder="0.00" value="${drawer.float ? centsToDollars(drawer.float) : ''}">`)}
          ${field('Counted at close', html`<input name="counted" inputmode="decimal" placeholder="0.00" value="${drawer.counted != null && drawer.counted !== '' ? centsToDollars(drawer.counted) : ''}">`)}
          <button class="btn ghost sm">Save count</button></form></section>

      <section><h2 class="h2">Who’s owed what</h2>
        ${T.splits.length ? html`<table class="tbl"><thead><tr><th>Act</th><th class="num">Share</th><th class="num">Owed</th><th>Paid</th></tr></thead><tbody>
            ${T.splits.map(x => html`<tr><td>${x.name}</td><td class="num">${x.type === 'flat' ? 'Flat' : `${x.amount}%`}</td><td class="num">${money(T.owedTo(x))}</td><td>${x.paid ? (x.paidAt ? fmt.date(x.paidAt) : 'Paid') : 'Not yet'}</td></tr>`)}
            <tr><td>${show.hostName || show.artistName} (host)</td><td class="num"></td><td class="num">${money(T.hostKeeps)}</td><td></td></tr></tbody>
            <tfoot><tr><td>Total</td><td></td><td class="num">${money(T.splitTotal + T.hostKeeps)}</td><td></td></tr></tfoot></table>
          ${T.splitTotal > T.toSplit ? html`<p class="alert">The splits add up to more than what’s left (${money(T.toSplit)}).</p>` : ''}
          <p class="small muted noprint">Percentages are of what’s left after fees and costs. <a href="#/dash?tab=sales&show=${id}">Edit splits or mark them paid</a> on the sales page.</p>`
          : html`<p class="muted">No splits yet. <a href="#/dash?tab=sales&show=${id}">Set them up</a> on the sales page: a percent of what’s left, or a flat fee per act.</p>`}</section>
    </div>
    <p class="small muted sheetfoot">Fees are estimates. Nightdrive doesn’t move this money: it’s a record for you and the lineup. Printed ${fmt.date(Date.now())}.</p>
  </section>`);

  const reload = () => ctx.go(`#/sheet/${id}?r=${Date.now()}`);
  $('#print').onclick = () => window.print();
  const cf = $('#costF'), rows = $('#cRows');
  $('#cAdd').onclick = () => { if (rows.children.length < 20) rows.insertAdjacentHTML('beforeend', $('#cTpl').innerHTML); };
  rows.addEventListener('click', e => { if (e.target.closest('[data-rm]')) e.target.closest('.costrow').remove(); });
  cf.onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    const costs = $$('.costrow', rows).map(r => {
      const name = $('[name=cName]', r).value.trim().slice(0, 60), raw = $('[name=cAmt]', r).value.trim();
      if (!name && !raw) return null;
      const amount = dollarsToCents(raw);
      if (!name) throw new Error('Say what each cost was for.');
      if (!(amount > 0)) throw new Error(`${name}: enter the amount.`);
      return { name, amount, cash: $('[name=cCash]', r).checked };
    }).filter(Boolean);
    await ctx.api.setSheet(id, { costs });
    toast('Costs saved.', 'good'); reload();
  }); };
  $('#drawF').onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    const f = e.target, c = f.counted.value.trim();
    await ctx.api.setSheet(id, { drawer: { float: dollarsToCents(f.float.value) || 0, counted: c === '' ? '' : dollarsToCents(c) || 0 } });
    toast('Drawer saved.', 'good'); reload();
  }); };
  $('#send').onclick = () => sendFlow(ctx, { ...show, id }, T);
}

function sendFlow(ctx, show, T) {
  const d = modal(html`<form class="form" id="sendF"><h2 class="h2 flush">Send to the lineup</h2>
    <p class="muted">Each act gets only its own line: what it’s owed and whether it’s paid, in My stuff under Updates.</p>
    <ul class="plain small">${T.splits.map(x => html`<li>${x.name}: ${money(T.owedTo(x))}${x.paid ? ', paid' : ''}</li>`)}</ul>
    ${field('Note (optional)', html`<textarea name="note" rows="3" maxlength="600" placeholder="Thanks for a great night. Cash at the bar, Venmo for the rest by Friday."></textarea>`)}
    <p class="hint">Only acts on the show’s lineup with a Nightdrive account get it. Match the names in your splits to the lineup.</p>
    <div class="row end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn">Send</button></div></form>`);
  $('#sendF', d).onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    const r = await ctx.api.sendSheet({ showId: show.id, note: e.target.note.value, lines: T.splits.map(x => ({ name: x.name, amount: T.owedTo(x), paid: !!x.paid })) });
    d.close();
    toast(r.sent ? `Sent to ${r.sent} act${r.sent === 1 ? '' : 's'}.${r.missing.length ? ` Not on the lineup: ${r.missing.join(', ')}.` : ''}` : `Nobody matched the lineup: ${r.missing.join(', ')}. Invite them to the show first.`, r.sent ? 'good' : 'bad');
  }); };
}
