// A promoter's bundle (#/bundle/<token>): the tickets a host handed them to sell. Send a buyer their ticket
// (it lands in the buyer's own account), mark ones sold for cash, and hand back the rest when they're done.
import { html, $, $$, fmt, money, toast, busy, confirmBox } from '../ui.js';
import { copyLink } from './print.js';

export async function page(ctx, params, tok) {
  if (!ctx.requireUser()) return;
  let b;
  try { b = await ctx.api.bundleView(tok); }
  catch (e) { ctx.main.innerHTML = String(html`<section class="page narrow"><h1 class="poster tight">Tickets to sell</h1><p class="note bad">${e.message}</p></section>`); return; }
  if (ctx.stale()) return;
  const draw = b => {
    const t = b.tally, cut = b.promoter.cut, past = b.show.startsAt < Date.now() - 6 * 3600e3 || b.show.status === 'cancelled';
    const open = b.items.filter(i => i.status === 'valid' && !i.sold);
    ctx.main.innerHTML = String(html`<section class="page narrow bundlepage">
      <p class="lbl">Tickets to sell for ${b.show.hostName}</p>
      <h1 class="poster tight">${b.show.title}</h1>
      <p class="muted">${fmt.date(b.show.startsAt)}, ${fmt.time(b.show.startsAt)} at ${b.show.venue}${b.show.city ? `, ${b.show.city}` : ''}${b.tierName ? ` · ${b.tierName}` : ''}</p>
      ${b.show.status === 'cancelled' ? html`<p class="note bad">This show was cancelled. Give back any money you took for these tickets.</p>` : ''}
      <div class="bstats">
        <div><b>${t.sold}</b><span>sold</span></div><div><b>${t.open}</b><span>left to sell</span></div>
        ${b.price ? html`<div><b>${money(t.cut)}</b><span>your cut</span></div><div><b>${money(t.owed)}</b><span>you owe the host</span></div>` : ''}
      </div>
      <p class="small muted">${b.kind === 'comp' || !b.price ? 'These are free tickets to hand out.' : `Sell them at ${money(b.price)} each. Your cut: ${cut.type === 'each' ? `${money(cut.value)} a ticket` : `${cut.value}% of what you sell`}.`}${b.settled ? ` The host recorded ${money(b.settled.amount)} from you on ${fmt.date(b.settled.at)}.` : ''}</p>
      <ul class="plain btickets">${b.items.map(i => html`<li class="${i.status !== 'valid' && !i.sold ? 'dim' : ''}">
        <div><code>${i.code}</code> ${i.status === 'used' ? html`<span class="chip used">Scanned in</span>` : i.status === 'void' ? html`<span class="chip void">Handed back</span>` : i.claimed ? html`<span class="chip valid">In ${i.buyer || 'the buyer'}’s account</span>` : i.sentId ? html`<span class="chip due">Sent${i.buyer ? ` to ${i.buyer}` : ''}, not claimed yet</span>` : i.sold ? html`<span class="chip valid">Sold${i.buyer ? `: ${i.buyer}` : ''}</span>` : html`<span class="chip">Not sold</span>`}</div>
        ${i.status === 'valid' && !past ? html`<div class="row">${i.sentId ? html`<button class="btn ghost sm" data-send="${i.code}">Copy link again</button>`
          : html`<button class="btn sm" data-send="${i.code}">Send to a buyer</button>${i.sold ? html`<button class="linkish small" data-unsold="${i.code}">Not sold after all</button>` : html`<button class="btn ghost sm" data-sold="${i.code}">Sold for cash</button>`}`}</div>` : ''}
      </li>`)}</ul>
      ${open.length && !past && !b.returnedAt ? html`<div class="card"><h2 class="h2 flush">Done selling?</h2><p class="muted">Hand back the ${open.length} you didn’t sell. They stop working and the host can sell those spots again.</p><button class="btn ghost" id="giveBack">Hand back ${open.length}</button></div>` : ''}
      <p class="small muted">A ticket you send gets a new code when the buyer claims it, so a screenshot of the old one won’t get in. For a cash sale with no account, show the buyer’s name at the door: it’s on the door list as yours.</p>
    </section>`);
    const ask = (title, cb) => {
      const d = document.createElement('dialog'); d.className = 'modal';
      d.innerHTML = String(html`<form method="dialog" class="stack"><h2 class="h2 flush">${title}</h2><label class="field"><span class="lbl">Buyer’s name (optional)</span><input name="buyer" maxlength="60" autocomplete="off"></label><div class="row"><button class="btn" value="ok">Continue</button><button class="btn ghost" value="cancel" formnovalidate>Cancel</button></div></form>`);
      document.body.append(d); d.showModal();
      d.addEventListener('close', () => { if (d.returnValue === 'ok') cb(d.querySelector('[name=buyer]').value.trim()); d.remove(); });
    };
    $$('[data-send]').forEach(btn => btn.onclick = () => {
      const code = btn.dataset.send, it = b.items.find(i => i.code === code);
      const go = buyer => busy(btn, async () => { const r = await ctx.api.bundleSend(tok, code, buyer); await copyLink(r.link, 'Ticket link copied. Send it to the buyer; it goes into their account when they open it.'); b = r; draw(b); });
      it.sentId ? go('') : ask('Send this ticket', go);
    });
    $$('[data-sold]').forEach(btn => btn.onclick = () => ask('Sold for cash', buyer => busy(btn, async () => { b = await ctx.api.bundleMark(tok, btn.dataset.sold, true, buyer); draw(b); toast('Marked sold.', 'good'); })));
    $$('[data-unsold]').forEach(btn => btn.onclick = () => busy(btn, async () => { b = await ctx.api.bundleMark(tok, btn.dataset.unsold, false); draw(b); }));
    $('#giveBack')?.addEventListener('click', async e => {
      if (!await confirmBox(`Hand back ${open.length} unsold ticket${open.length === 1 ? '' : 's'}? They stop working right away. This can’t be undone.`, 'Hand back', true)) return;
      busy(e.target, async () => { const r = await ctx.api.bundleReturn(tok); b = r; draw(b); toast(`${r.voided} handed back.`, 'good'); });
    });
  };
  draw(b);
}
