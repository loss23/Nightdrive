// Printed tickets (#/print/<showId>): the host, a co-host or the venue prints paper tickets to sell by hand,
// leave at a shop, or give out as comps. Each one is a real ticket with its own code, so it holds a spot and
// scans at the door like any other (the first scan wins). Unscanned ones can be voided to free their spots.
// Printing costs the host's ticket fee rate on the printed price, paid by card first; the tickets are made once the
// payment lands (?paid=<order>). Comps and free tickets print free, right away.
import { html, raw, $, $$, fmt, money, toast, busy, confirmBox, dollarsToCents, centsToDollars, modal } from '../ui.js';
// copy a link, or show it to copy by hand where the clipboard isn't allowed
export async function copyLink(url, msg = 'Link copied.') {
  try { await navigator.clipboard.writeText(url); toast(msg, 'good'); }
  catch { const d = modal(html`<div class="stack"><p>Copy this link:</p><input readonly value="${url}" class="linkbox"></div>`); const i = d.querySelector('input'); i.focus(); i.select(); }
}
import { qrSvg, ticketPayload } from '../qr.js';
import { printFee, feeFor, PRINT_MIN } from '../logic.js';

const FORMATS = {
  sheet: { name: 'Letter paper, 10 per page', hint: 'Any home or office printer. Cut on the lines.', page: 'size: letter; margin: 0.25in;' },
  stock: { name: 'Ticket stock, 5.5 × 2 in', hint: 'Perforated ticket paper or a ticket printer. One ticket per page.', page: 'size: 5.5in 2in; margin: 0;' },
  roll: { name: 'Receipt printer, 80 mm', hint: 'A thermal receipt printer at the bar or door. Black only.', page: 'size: 80mm 118mm; margin: 0;' },
};
const pad = n => String(n).padStart(3, '0');
const titleSize = t => (t.length > 34 ? 's' : t.length > 20 ? 'm' : 'l');

// one ticket. it = { code, no } (a sample for the preview); b = what's printed on it
function ticket(show, b, it, { ink = false, fmt: f = 'sheet' } = {}) {
  const d = new Date(show.startsAt);
  const day = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const year = d.getFullYear(), time = fmt.time(show.startsAt);
  const price = b.kind === 'comp' ? 'Comp' : b.price ? money(b.price) : 'Free';
  const qr = raw(qrSvg(ticketPayload(it.code), { dark: f === 'roll' ? '#000' : '#120826', mono: f === 'roll' || ink, label: `Ticket ${it.code}` }));
  return html`<article class="ptk ${ink ? 'ink' : ''} ptk-${f}">
    <div class="ptk-band" aria-hidden="true"><span>Admit one</span></div>
    <div class="ptk-main">
      <p class="ptk-host">${show.hostName}<span class="ptk-brand">Nightdrive</span></p>
      <h3 class="ptk-title t-${titleSize(show.title)}">${show.title}</h3>
      <p class="ptk-when"><b>${day}</b> ${year} · ${time}</p>
      <p class="ptk-where">${show.venue}${show.city ? `, ${show.city}` : ''}</p>
      <p class="ptk-meta"><span class="ptk-price">${price}</span>${b.tierName ? html`<span>${b.tierName}</span>` : ''}${show.ages ? html`<span>${show.ages}</span>` : html`<span>All ages</span>`}</p>
    </div>
    <div class="ptk-stub">
      <div class="ptk-qr">${qr}</div>
      <code class="ptk-code">${it.code}</code>
      <span class="ptk-no">No. ${pad(it.no)}</span>
    </div>
    <p class="ptk-fine">Good for one entry. The first scan gets in, so keep it to yourself.</p>
  </article>`;
}

export async function page(ctx, params, id) {
  if (!ctx.requireUser()) return;
  let data;
  try { data = await ctx.api.paperBatches(id); }
  catch (e) { throw new Error(/host|venue|permission/i.test(e.message) ? 'Only the show’s host, its co-hosts and the venue can print tickets for it.' : e.message); }
  if (ctx.stale()) return;
  const { show, batches, role } = data;
  const past = show.startsAt < Date.now() - 6 * 3600e3, off = past || show.status === 'cancelled';
  const tiers = show.tiers.length ? show.tiers : [{ id: '', name: '', price: show.price }];
  const back = role === 'venue' ? '#/venue-desk' : role === 'manager' ? `#/helping?show=${id}` : `#/dash?tab=sales&show=${id}`;
  const st = { fmt: localStorage.getItem('nd_print_fmt') || 'sheet', ink: localStorage.getItem('nd_print_ink') === '1' };
  if (!FORMATS[st.fmt]) st.fmt = 'sheet';

  ctx.main.innerHTML = String(html`<section class="page printdesk">
    <div class="noprint">
      <a class="small" href="${back}">← Back</a>
      <h1 class="poster tight">Print tickets</h1>
      <p class="muted"><b>${show.title}</b>, ${fmt.date(show.startsAt)} at ${show.venue}</p>
      <div id="paidBox" aria-live="polite"></div>
      ${off ? html`<p class="note">${show.status === 'cancelled' ? 'This show was cancelled.' : 'This show already happened.'} You can look back at what was printed, but not print more.</p>` : ''}
      <div class="printgrid">
        <form id="pf" class="card stack" ${off ? 'hidden' : ''}>
          ${show.tiers.length ? html`<label class="field"><span class="lbl">Ticket type</span>
            <select name="tier">${show.tiers.map(t => html`<option value="${t.id}" data-price="${t.price}">${t.name}, ${t.price ? money(t.price) : 'free'}</option>`)}</select></label>` : ''}
          <fieldset class="pkind"><legend class="lbl">These are</legend>
            <label><input type="radio" name="kind" value="sell" checked><span>Tickets to sell</span></label>
            <label><input type="radio" name="kind" value="comp"><span>Comps, free</span></label></fieldset>
          <label class="field" id="priceF"><span class="lbl">Price printed on the ticket</span>
            <span class="pmoney"><span aria-hidden="true">$</span><input name="price" inputmode="decimal" aria-label="Price in dollars" value="${centsToDollars(tiers[0].price || 0)}"></span>
            <span class="hint">Whoever sells them keeps the money. Nightdrive takes no cut of those sales.</span></label>
          <label class="field"><span class="lbl">How many</span><input name="qty" type="number" min="1" max="400" value="${Math.min(20, show.left ?? 20) || 1}" required>
            <span class="hint">${show.left != null ? `${show.left} spot${show.left === 1 ? '' : 's'} left. ` : ''}Printed tickets hold spots right away. Void the ones you don’t sell.</span></label>
          <fieldset class="bundleset"><label class="check"><input type="checkbox" name="toPromoter"> Give them to a promoter instead of printing</label>
            <div id="promoBox" hidden>
              <p class="hint">They get a private link with the tickets. They send each buyer a ticket that lands in the buyer’s account, or mark ones they sold for cash, and hand back the rest. You settle up with them after.</p>
              <label class="field"><span class="lbl">Promoter</span><input name="pName" maxlength="60" placeholder="Their name or crew"></label>
              <div class="grid2"><label class="field"><span class="lbl">Their cut</span><select name="cutType"><option value="pct">Percent of what they sell</option><option value="each">Dollars per ticket sold</option></select></label>
                <label class="field"><span class="lbl" id="cutLbl">Percent</span><input name="cut" inputmode="decimal" value="10" aria-labelledby="cutLbl"></label></div>
            </div></fieldset>
          <label class="field" id="labelF"><span class="lbl">Where they’re going <span class="muted">(optional)</span></span><input name="label" maxlength="60" placeholder="Like Vinyl Underground, or street team">
            <span class="hint">Shows up at the door when one is scanned, so you know where it came from.</span></label>
          <label class="field" id="fmtF"><span class="lbl">Paper</span><select name="fmt">${Object.entries(FORMATS).map(([k, f]) => html`<option value="${k}" ${k === st.fmt ? 'selected' : ''}>${f.name}</option>`)}</select>
            <span class="hint" id="fmtHint">${FORMATS[st.fmt].hint}</span></label>
          <label class="check" id="inkF"><input type="checkbox" name="ink" ${st.ink ? 'checked' : ''}> Save ink (no color band)</label>
          <p class="small muted" id="feeLine"></p>
          <button class="btn" type="submit" id="go">Print tickets</button>
        </form>
        <div class="printprev"><p class="lbl">Preview</p><div id="prev"></div>
          <p class="small muted">Each ticket gets its own code. Scan one at the door like any phone ticket; a copy of one that’s already been scanned won’t get in.</p></div>
      </div>

      <h2 class="h2">Printed and bundled so far</h2>
      ${batches.length ? html`<ul class="plain batches">${batches.map(b => {
        const live = b.items.filter(i => i.status !== 'void').length, open = b.items.filter(i => i.status === 'valid').length;
        if (b.promoter) { const t = b.tally, cut = b.promoter.cut; return html`<li class="batch bundle">
          <div><b>${b.qty} ${b.kind === 'comp' ? 'comp' : b.price ? `× ${money(b.price)}` : 'free'}${b.tierName ? `, ${b.tierName}` : ''}</b> <span class="chip">Promoter: ${b.promoter.name}</span>
            <p class="small muted">${fmt.date(b.createdAt)}. Their cut: ${cut.type === 'each' ? `${money(cut.value)} a ticket` : `${cut.value}%`}.${b.promoterUid ? '' : ' Link not opened yet.'}${b.returnedAt ? ' They handed back the rest.' : ''}</p>
            <p class="small"><span class="chip valid">${t.sold} sold</span> ${t.open ? html`<span class="chip">${t.open} with the promoter</span>` : ''} ${b.voided ? html`<span class="chip void">${b.voided} handed back or voided</span>` : ''}</p>
            ${b.price ? html`<p class="small">${money(t.gross)} sold, ${money(t.cut)} their cut, <b>${money(t.owed)} owed to you</b>.${b.settled ? html` <span class="chip valid">Settled: ${money(b.settled.amount)}${b.settled.note ? `, ${b.settled.note}` : ''}</span>` : ''}</p>` : ''}</div>
          <div class="row"><button class="btn ghost sm" data-blink="${b.bundleLink}">Copy promoter link</button>${b.price ? html`<button class="btn ghost sm" data-settle="${b.id}" data-owed="${t.owed}">${b.settled ? 'Change settlement' : 'Settle up'}</button>` : ''}
            <button class="linkish small" data-relink="${b.id}">New link</button>${t.open && (role !== 'venue' || b.by === ctx.user.uid) ? html` <button class="linkish small danger" data-void="${b.id}" data-n="${t.open}">Void ${t.open} unsold</button>` : ''}</div>
        </li>`; }
        return html`<li class="batch">
          <div><b>${b.qty} ${b.kind === 'comp' ? 'comp' : b.price ? `× ${money(b.price)}` : 'free'}${b.tierName ? `, ${b.tierName}` : ''}</b>${b.label ? html` <span class="chip">${b.label}</span>` : ''}
            <p class="small muted">Nos. ${pad(b.items[0].no)}–${pad(b.items.at(-1).no)}, ${fmt.date(b.createdAt)}${b.by !== ctx.user.uid && b.byName ? `, printed by ${b.byName}${b.byRole === 'venue' ? ' (venue)' : ''}` : ''}</p>
            <p class="small"><span class="chip valid">${b.scanned} scanned in</span> ${open ? html`<span class="chip">${open} not scanned</span>` : ''} ${b.voided ? html`<span class="chip void">${b.voided} voided</span>` : ''}</p></div>
          <div class="row">${live ? html`<button class="btn ghost sm" data-again="${b.id}">Print again</button>` : ''}${open && (role !== 'venue' || b.by === ctx.user.uid) ? html`<button class="btn ghost sm danger" data-void="${b.id}" data-n="${open}">Void ${open} unscanned</button>` : ''}</div>
        </li>`; })}</ul>` : html`<p class="muted">Nothing printed for this show yet.</p>`}
    </div>
    <div id="out" class="ptk-out" aria-hidden="true"></div>
  </section>`);

  const f = $('#pf');
  const curBatch = () => {
    const tier = f.tier ? tiers.find(t => t.id === f.tier.value) : tiers[0];
    const kind = f.kind.value;
    return { kind, price: kind === 'comp' ? 0 : dollarsToCents(f.price.value) || 0, tierName: tier.name || '' };
  };
  const paint = () => {
    st.fmt = f.fmt.value; st.ink = f.ink.checked;
    try { localStorage.setItem('nd_print_fmt', st.fmt); localStorage.setItem('nd_print_ink', st.ink ? '1' : '0'); } catch {}
    $('#fmtHint').textContent = FORMATS[st.fmt].hint;
    $('#priceF').hidden = f.kind.value === 'comp';
    const promo = f.toPromoter.checked;
    $('#promoBox').hidden = !promo; $('#labelF').hidden = promo; $('#fmtF').hidden = promo; $('#inkF').hidden = promo;
    $('#cutLbl').textContent = f.cutType.value === 'each' ? 'Dollars per ticket' : 'Percent';
    const qty = Math.max(1, Math.min(400, Number(f.qty.value) || 1));
    const b = curBatch(), pct = show.printPct, fee = printFee(qty, b.price, pct);
    $('#go').textContent = promo ? (fee ? `Pay ${money(fee)} and make a bundle of ${qty}` : `Make a bundle of ${qty}`) : fee ? `Pay ${money(fee)} and print ${qty}` : `Print ${qty} ticket${qty === 1 ? '' : 's'}`;
    $('#feeLine').textContent = fee
      ? `Printing costs ${pct}% of the printed price, the same as Nightdrive’s fee on ticket sales: ${money(feeFor(b.price, pct))} a ticket${qty * feeFor(b.price, pct) < PRINT_MIN ? `, or ${money(PRINT_MIN)} for this print because card payments have a minimum` : ''}. Paid by card. Printing the same tickets again is free.`
      : b.kind === 'comp' ? 'Comps print free.' : !b.price ? 'Free tickets print free.' : 'Your ticket fee is set to 0%, so printing is free.';
    $('#prev').className = `prevbox prev-${st.fmt}`;
    $('#prev').innerHTML = String(ticket(show, curBatch(), { code: 'ND7K-4QXP', no: batches.reduce((m, b) => Math.max(m, b.items.at(-1).no), 0) + 1 }, st));
  };
  f.addEventListener('input', paint);
  f.tier?.addEventListener('change', () => { f.price.value = centsToDollars(Number(f.tier.selectedOptions[0].dataset.price) || 0); paint(); });
  paint();

  // print: lay the tickets out for the chosen paper, set the page size, open the print dialog
  const printOut = (b, items) => {
    const out = $('#out');
    const tks = items.map(it => ticket(show, b, it, st));
    out.className = `ptk-out out-${st.fmt}`;
    out.innerHTML = st.fmt === 'sheet'
      ? Array.from({ length: Math.ceil(tks.length / 10) }, (_, p) => String(html`<div class="ptk-page">${tks.slice(p * 10, p * 10 + 10)}</div>`)).join('')
      : tks.map(String).join('');
    let ps = $('#ptkPage');
    if (!ps) { ps = Object.assign(document.createElement('style'), { id: 'ptkPage' }); document.head.append(ps); }
    ps.textContent = `@media print { @page { ${FORMATS[st.fmt].page} } }`;
    document.documentElement.classList.add('printing-tickets');
    const done = () => { document.documentElement.classList.remove('printing-tickets'); };
    window.addEventListener('afterprint', done, { once: true });
    // give the fonts a moment, then print
    (document.fonts?.ready || Promise.resolve()).then(() => setTimeout(() => window.print(), 60));
  };
  window.addEventListener('hashchange', () => { $('#ptkPage')?.remove(); document.documentElement.classList.remove('printing-tickets'); }, { once: true });

  f.onsubmit = e => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const qty = Number(f.qty.value), b = curBatch();
      if (!(qty >= 1 && qty <= 400)) throw new Error('Print between 1 and 400 tickets at a time.');
      if (b.kind === 'sell' && f.price.value.trim() && !(dollarsToCents(f.price.value) >= 0)) throw new Error('Enter the price, like 15.');
      const promo = f.toPromoter.checked;
      if (promo && !f.pName.value.trim()) throw new Error('Say who the promoter is.');
      const cutV = f.cutType.value === 'each' ? dollarsToCents(f.cut.value || '0') : Math.round(Number(f.cut.value) || 0);
      const r = await ctx.api.printTickets({ showId: id, qty, tier: f.tier?.value || '', kind: b.kind, face: b.kind === 'comp' ? 0 : b.price, label: promo ? '' : f.label.value.trim(),
        ...(promo ? { promoter: { name: f.pName.value.trim(), cut: { type: f.cutType.value, value: cutV } } } : {}) });
      if (r.url) location.href = r.url;
      else ctx.go(`#/print/${id}?paid=${r.orderId}${promo ? '&bundle=1' : ''}`);
    });
  };

  // back from paying: wait for the payment to land, then offer to print
  if (params.paid) {
    const box = $('#paidBox'), oid = params.paid;
    box.innerHTML = String(html`<p class="note">Making your tickets…</p>`);
    let o = null;
    for (let i = 0; i < 20 && !ctx.stale(); i++) {
      try { o = await ctx.api.paperOrder(oid); } catch (e) { box.innerHTML = String(html`<p class="note bad">${e.message}</p>`); return; }
      if (o.status !== 'pending' && o.status !== 'expired') break;
      await new Promise(r => setTimeout(r, 1500));
    }
    if (ctx.stale() || !o) return;
    if (o.status === 'done' && params.bundle) {
      const b = (await ctx.api.paperBatches(id)).batches.find(x => x.id === oid);
      if (ctx.stale()) return;
      box.innerHTML = String(html`<div class="note good paidnote"><span><b>The bundle of ${o.qty} is ready.</b>${o.fee ? ` You paid ${money(o.fee)}.` : ''} Send ${b?.promoter?.name || 'the promoter'} their link.</span><button class="btn sm" data-blink="${b?.bundleLink || ''}">Copy promoter link</button></div>`);
      wireLinks();
    } else if (o.status === 'done') {
      box.innerHTML = String(html`<div class="note good paidnote"><span><b>${o.qty} ticket${o.qty === 1 ? ' is' : 's are'} ready.</b>${o.fee ? ` You paid ${money(o.fee)}.` : ''}</span><button class="btn sm" id="printNow">Print them now</button></div>`);
      const b = (await ctx.api.paperBatches(id)).batches.find(x => x.id === oid);
      if (ctx.stale()) return;
      $('#printNow').onclick = () => { printOut(b, b.items); window.addEventListener('afterprint', () => ctx.go(`#/print/${id}`), { once: true }); };
    } else if (o.status === 'refunded' || o.status === 'failed') {
      box.innerHTML = String(html`<p class="note bad">Your tickets weren’t made. ${o.reason} ${o.status === 'refunded' ? 'Your payment was refunded.' : 'Contact Nightdrive for a refund.'}</p>`);
    } else {
      box.innerHTML = String(html`<p class="note">Your payment is still going through. This page will show your tickets under “Printed so far” once it does. <a href="#/print/${id}?paid=${oid}&r=${Date.now()}">Check again</a></p>`);
    }
  }
  function wireLinks() {
    $$('[data-blink]').forEach(btn => btn.onclick = () => copyLink(btn.dataset.blink, 'Promoter link copied. Send it to them; the first person to open it becomes the promoter.'));
  }
  wireLinks();
  $$('[data-relink]').forEach(btn => btn.onclick = async () => {
    if (!await confirmBox('Make a new promoter link? The old one stops working, and whoever opens the new one first becomes the promoter.', 'New link')) return;
    busy(btn, async () => { const r = await ctx.api.bundleRelink(btn.dataset.relink); await copyLink(r.link, 'New link copied.'); ctx.go(`#/print/${id}?r=${Date.now()}`); });
  });
  $$('[data-settle]').forEach(btn => btn.onclick = () => {
    const d = modal(html`<form class="stack" id="stf"><h2 class="h2 flush">Settle up</h2><p class="muted">They owe you ${money(Number(btn.dataset.owed))} for what they sold, after their cut. Record what you got.</p>
      <label class="field"><span class="lbl">You got ($)</span><input name="amt" inputmode="decimal" value="${centsToDollars(Number(btn.dataset.owed))}" required></label>
      <label class="field"><span class="lbl">How (optional)</span><input name="note" maxlength="140" placeholder="Cash, Venmo, Cash App…"></label>
      <div class="row"><button class="btn">Save</button></div></form>`);
    $('#stf', d).onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => { await ctx.api.bundleSettle(btn.dataset.settle, dollarsToCents(e.target.amt.value), e.target.note.value); d.close?.(); toast('Settlement saved.', 'good'); ctx.go(`#/print/${id}?r=${Date.now()}`); }); };
  });
  $$('[data-again]').forEach(btn => btn.onclick = () => {
    const b = batches.find(x => x.id === btn.dataset.again);
    printOut(b, b.items.filter(i => i.status !== 'void'));
  });
  $$('[data-void]').forEach(btn => btn.onclick = () => busy(btn, async () => {
    const n = Number(btn.dataset.n);
    if (!await confirmBox(`Void ${n} unscanned ticket${n === 1 ? '' : 's'}? ${n === 1 ? 'It' : 'They'} won’t get in at the door, and the spots open back up. Tickets already scanned aren’t affected. This can’t be undone.`, `Void ${n}`, true)) return;
    const r = await ctx.api.voidPaper(btn.dataset.void);
    toast(`${r.voided} ticket${r.voided === 1 ? '' : 's'} voided.`, 'good');
    ctx.go(`#/print/${id}?r=${Date.now()}`);
  }));
}
