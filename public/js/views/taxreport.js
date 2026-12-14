// Sales tax report (#/tax-report, ?group=<id> for a group, ?year=): tax collected each month on tickets and merch,
// with card and cash apart, for filing. Paid, unrefunded sales only. Downloadable as a spreadsheet (CSV).
import { html, $, money } from '../ui.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const d2 = c => (c / 100).toFixed(2);

export async function page(ctx, params) {
  if (!ctx.requireUser()) return;
  const gid = params.group || '', thisYear = new Date().getFullYear();
  const year = Number(params.year) || thisYear;
  const r = await ctx.api.taxReport(year, gid);
  if (ctx.stale()) return;
  const sum = (k, f) => r.months.reduce((a, m) => a + m[k][f], 0);
  const tot = { tTaxed: sum('tickets', 'taxed'), tTax: sum('tickets', 'tax'), tCard: sum('tickets', 'taxCard'), tCash: sum('tickets', 'taxCash'), mTaxed: sum('merch', 'taxed'), mTax: sum('merch', 'tax'), untaxed: sum('tickets', 'untaxed') + sum('merch', 'untaxed') };
  const back = gid ? `#/group/${gid}/manage` : '#/payouts';
  const rateLine = [r.rates.tickets ? `${r.rates.tickets}% on tickets` : '', r.rates.merch ? `${r.rates.merch}% on merch` : ''].filter(Boolean).join(' and ');
  const live = r.months.filter(m => m.tickets.n || m.merch.n);
  const nowMonth = year === thisYear ? new Date().getMonth() : 11;

  ctx.main.innerHTML = String(html`<section class="page taxrep">
    <a class="small noprint" href="${back}">← Back</a>
    <h1 class="poster tight">Sales tax report</h1>
    <p class="muted">${r.seller}, ${year}. ${rateLine ? `Your rate now: ${rateLine}.` : html`No sales tax rate is set. <a href="${back}${gid ? '' : '#tax'}">Set one</a>.`}</p>
    <div class="row noprint taxrep-tools">
      <label class="field inline"><span class="lbl">Year</span><select id="yr">${Array.from({ length: 4 }, (_, i) => thisYear - i).map(y => html`<option ${y === year ? 'selected' : ''}>${y}</option>`)}</select></label>
      <button class="btn ghost sm" id="csv">Download spreadsheet (CSV)</button>
      <button class="btn ghost sm" id="prt">Print</button>
    </div>
    <dl class="kpis">
      <div><dt>Tax collected</dt><dd>${money(tot.tTax + tot.mTax)}</dd></div>
      <div><dt>On tickets</dt><dd>${money(tot.tTax)}</dd>${tot.tCash ? html`<span class="hint">${money(tot.tCash)} of it in cash</span>` : ''}</div>
      <div><dt>On merch</dt><dd>${money(tot.mTax)}</dd></div>
      <div><dt>Taxed sales</dt><dd>${money(tot.tTaxed + tot.mTaxed)}</dd>${tot.untaxed ? html`<span class="hint">+ ${money(tot.untaxed)} not taxed</span>` : ''}</div>
    </dl>
    <div class="tblwrap"><table class="tbl taxtbl">
      <thead><tr><th>Month</th><th class="num">Ticket sales taxed</th><th class="num">Tax on tickets</th><th class="num">by card</th><th class="num">in cash</th><th class="num">Merch sales taxed</th><th class="num">Tax on merch</th><th class="num">Total tax</th></tr></thead>
      <tbody>${r.months.slice(0, nowMonth + 1).map((m, i) => {
        const t = m.tickets, x = m.merch, empty = !t.n && !x.n;
        return html`<tr class="${empty ? 'nosales' : ''}"><td>${MONTHS[i]}</td><td class="num">${money(t.taxed)}</td><td class="num">${money(t.tax)}</td><td class="num">${money(t.taxCard)}</td><td class="num">${money(t.taxCash)}</td>
          <td class="num">${money(x.taxed)}</td><td class="num">${money(x.tax)}</td><td class="num"><b>${money(t.tax + x.tax)}</b></td></tr>`; })}</tbody>
      <tfoot><tr class="taxyear"><td>All of ${year}</td><td class="num" data-label="Ticket sales taxed">${money(tot.tTaxed)}</td><td class="num" data-label="Tax on tickets">${money(tot.tTax)}</td><td class="num" data-label="by card">${money(tot.tCard)}</td><td class="num" data-label="in cash">${money(tot.tCash)}</td><td class="num" data-label="Merch sales taxed">${money(tot.mTaxed)}</td><td class="num" data-label="Tax on merch">${money(tot.mTax)}</td><td class="num" data-label="Total tax"><b>${money(tot.tTax + tot.mTax)}</b></td></tr></tfoot>
    </table></div>
    ${!live.length ? html`<p class="muted">No paid sales in ${year} yet.</p>` : html`<p class="small muted phoneonly">Months with no sales are left out here.</p>`}
    <p class="hint">Counts paid sales that weren’t refunded, by the day they were paid${gid ? ', for shows the group hosts and the group’s merch' : ', for your own shows and merch (a group’s shows and merch are in the group’s report)'}. Tax in cash was collected at the door, so it’s in your cash, not your payouts. Nightdrive doesn’t file or pay sales tax; check your filing with your state and city or an accountant.</p>
  </section>`);

  $('#yr').onchange = e => ctx.go(`#/tax-report?${gid ? `group=${gid}&` : ''}year=${e.target.value}`);
  $('#prt').onclick = () => window.print();
  $('#csv').onclick = () => {
    const rows = [['Month', 'Ticket sales taxed', 'Ticket sales untaxed', 'Tax on tickets', 'Ticket tax by card', 'Ticket tax in cash', 'Merch sales taxed', 'Merch sales untaxed', 'Tax on merch', 'Total tax']];
    r.months.forEach((m, i) => rows.push([`${MONTHS[i]} ${year}`, d2(m.tickets.taxed), d2(m.tickets.untaxed), d2(m.tickets.tax), d2(m.tickets.taxCard), d2(m.tickets.taxCash), d2(m.merch.taxed), d2(m.merch.untaxed), d2(m.merch.tax), d2(m.tickets.tax + m.merch.tax)]));
    rows.push([`Total ${year}`, d2(tot.tTaxed), d2(sum('tickets', 'untaxed')), d2(tot.tTax), d2(tot.tCard), d2(tot.tCash), d2(tot.mTaxed), d2(sum('merch', 'untaxed')), d2(tot.mTax), d2(tot.tTax + tot.mTax)]);
    const blob = new Blob([rows.map(x => x.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n')], { type: 'text/csv' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `${(r.seller || 'nightdrive').replace(/[^\w-]+/g, '-')}-sales-tax-${year}.csv` });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
}
