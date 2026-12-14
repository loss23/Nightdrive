// Multi-show passes: one price for several of a host's shows. The pass page (#/pass/<id>), the host's pass manager
// (on the desk's Shows tab), the pass card in My stuff (one QR for every show), and a banner on each show's page.
import { html, $, $$, fmt, money, toast, busy, modal, raw, dollarsToCents, centsToDollars, confirmBox } from '../ui.js';
import { toMs, sellerTax, taxOn } from '../logic.js';
import { qrSvg, ticketPayload } from '../qr.js';
import { field, empty, shortWhen } from './parts.js';

const showLine = s => html`<li class="passshow"><span class="pdate">${fmt.date(s.startsAt)}</span><span class="pwhat"><a href="#/show/${s.id}">${s.title}</a><span class="small muted">${fmt.time(s.startsAt)} at ${s.venue}</span></span></li>`;

export async function page(ctx, params, id) {
  const p = await ctx.api.getPass(id);
  if (!p) throw new Error('That pass doesn’t exist anymore.');
  const shows = (await Promise.all(p.showIds.map(x => ctx.api.getShow(x)))).filter(Boolean).sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt));
  const seller = p.hostGroup ? await ctx.api.getGroup(p.hostGroup).catch(() => null) : await ctx.api.getArtist(p.hostId).catch(() => null);
  if (ctx.stale()) return;
  const tPct = sellerTax(seller, 'tickets'), left = p.qty ? Math.max(0, p.qty - (p.sold || 0)) : null;
  const started = p.firstAt < Date.now(), cancelled = shows.some(s => s.status === 'cancelled');
  const canBuy = p.on && !started && !cancelled && left !== 0;
  const save = p.separate > p.price ? p.separate - p.price : 0;
  ctx.main.innerHTML = String(html`<section class="page narrow passpage">
    <a class="small" href="${p.hostGroup ? `#/group/${p.hostGroup}` : `#/artist/${p.hostId}`}">${p.hostName}</a>
    <h1 class="poster tight">${p.name}</h1>
    <p class="lede">${shows.length} shows, one pass${save ? html`. <span class="save">Save ${money(save)}</span> on buying them one by one` : ''}.</p>
    ${p.desc ? html`<p>${p.desc}</p>` : ''}
    <ol class="plain passlist">${shows.map(showLine)}</ol>
    <section class="card buybox">
      ${canBuy ? html`<form id="pbuy" class="stack">
        <label class="field"><span class="lbl">How many passes</span><select name="qty">${[1, 2, 3, 4].filter(n => left == null || n <= left).map(n => html`<option>${n}</option>`)}</select></label>
        <p class="total" id="ptotal"></p>
        <button class="btn wide">Buy pass</button>
        <p class="small muted center">Each pass gets you into every show above. One QR code works at each door. ${left != null && left <= 20 ? `${left} left.` : ''}</p>
        <p class="small muted center agree">By buying, you agree to the <a href="#/terms">Terms of Use</a>.</p></form>`
      : html`<p class="muted">${cancelled ? 'A show on this pass was cancelled, so it isn’t on sale.' : started ? 'The first show already started, so this pass isn’t on sale anymore. Tickets for the rest are on each show’s page.' : left === 0 ? 'Sold out.' : 'This pass isn’t on sale right now.'}</p>`}
    </section>
  </section>`);
  const f = $('#pbuy');
  if (f) {
    const draw = () => { const n = Number(f.qty.value); $('#ptotal').innerHTML = `${money(p.price * n)}${tPct ? ` <span class="taxnote">+ ${money(taxOn(p.price, tPct) * n)} tax</span>` : ''}`; };
    f.qty.onchange = draw; draw();
    f.onsubmit = e => { e.preventDefault(); if (!ctx.requireUser()) return; busy(e.submitter, async () => { location.href = (await ctx.api.passCheckout(id, Number(f.qty.value))).url; }); };
  }
}

// On a show's page: the passes that include it.
export async function showBanner(ctx, el, showId) {
  if (!el) return;
  const list = (await ctx.api.passesForShow(showId).catch(() => [])).filter(p => p.on && p.firstAt > Date.now());
  if (!list.length) return;
  el.innerHTML = String(html`${list.map(p => html`<a class="passbanner" href="#/pass/${p.id}"><b>${p.name}</b><span>Part of a ${p.showIds.length}-show pass, ${money(p.price)}${p.separate > p.price ? `, save ${money(p.separate - p.price)}` : ''}</span></a>`)}`);
}

// In My stuff: the passes someone holds, each with one QR for every show.
export async function myPassesBand(ctx, el) {
  if (!el) return;
  const passes = (await ctx.api.myPasses().catch(() => [])).filter(p => p.shows.some(s => s.startsAt > Date.now() - 6 * 3600e3 && s.status === 'valid'));
  if (!passes.length) return;
  el.innerHTML = String(html`<section class="mypasses"><h2 class="h2">Passes</h2>${passes.map(p => html`<article class="card passcard">
    <div class="pc-qr"><button class="qrbtn passqr" data-pass="${p.code}" aria-label="Show the QR code for ${p.passName} bigger">${raw(qrSvg(ticketPayload(p.code)))}</button><code>${p.code}</code></div>
    <div><a class="h3" href="#/pass/${p.passId}">${p.passName}</a><p class="small muted">One code for every show. Show it at each door.</p>
      <ul class="plain small">${p.shows.map(s => html`<li><a href="#/show/${s.id}">${fmt.date(s.startsAt)}: ${s.title}</a> <span class="chip ${s.status === 'used' ? 'valid' : ''}">${s.cancelled ? 'Cancelled, refunded' : s.status === 'used' ? 'Went' : s.status === 'refunded' ? 'Refunded' : s.startsAt < Date.now() - 6 * 3600e3 ? 'Missed' : 'Coming up'}</span></li>`)}</ul></div>
  </article>`)}</section>`);
  $$('[data-pass]', el).forEach(b => b.onclick = () => {
    const p = passes.find(x => x.code === b.dataset.pass);
    modal(html`<div class="qrbig"><p class="muted">${p.passName}<br>Works once at each show on the pass.</p>${raw(qrSvg(ticketPayload(p.code)))}
      <p><code class="bigcode">${p.code}</code></p><p class="hint">Turn your brightness up for the scanner.</p><button class="btn ghost" data-close>Done</button></div>`);
  });
}

// On the desk: the host's passes, and a form to make or change one.
export async function manager(ctx, el) {
  if (!el) return;
  const [passes, shows] = await Promise.all([ctx.api.passesByHost(ctx.user.uid), ctx.api.showsByArtist(ctx.user.uid)]);
  const upcoming = shows.filter(s => s.status !== 'cancelled' && toMs(s.startsAt) > Date.now()).sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt));
  const showName = id => shows.find(s => s.id === id);
  el.innerHTML = String(html`<section class="passmgr"><div class="row between"><h2 class="h2">Multi-show passes</h2>${upcoming.length >= 2 ? html`<button class="btn ghost sm" id="newPass">New pass</button>` : ''}</div>
    ${passes.length ? html`<ul class="plain passrows">${passes.sort((a, b) => b.firstAt - a.firstAt).map(p => html`<li class="card"><div><a href="#/pass/${p.id}"><b>${p.name}</b></a> <span class="chip ${p.on && p.firstAt > Date.now() ? 'valid' : ''}">${!p.on ? 'Off' : p.firstAt < Date.now() ? 'Started' : 'On sale'}</span>
        <p class="small muted">${money(p.price)} for ${p.showIds.length} shows (${p.showIds.map(x => showName(x)?.title).filter(Boolean).join(', ')}). ${p.sold || 0} sold${p.qty ? ` of ${p.qty}` : ''}.</p></div>
        ${p.firstAt > Date.now() ? html`<button class="btn ghost sm" data-edit="${p.id}">Edit</button>` : ''}</li>`)}</ul>`
      : html`<p class="muted">${upcoming.length >= 2 ? 'Sell one pass for several of your shows: a tour, a residency or a month of nights. Each pass holds a spot at every show, and one QR code gets them in at each door.' : 'Once you have two or more upcoming shows, you can sell a pass for them.'}</p>`}</section>`);
  const form = p => {
    const groups = [...new Set(upcoming.map(s => s.hostGroup || ''))];
    const d = modal(html`<form class="stack" id="passF"><h2 class="h2 flush">${p ? 'Edit pass' : 'New pass'}</h2>
      ${field('Name', html`<input name="name" required maxlength="80" value="${p?.name || ''}" placeholder="Spring residency pass">`)}
      ${field('Price for the pass', html`<span class="pmoney"><span aria-hidden="true">$</span><input name="price" inputmode="decimal" required value="${p ? centsToDollars(p.price) : ''}" aria-label="Price in dollars"></span>`, 'Nightdrive’s ticket fee applies to the pass price, and your sales tax rate for tickets is added on top.')}
      <fieldset class="pickshows"><legend class="lbl">Shows on the pass</legend>
        ${groups.length > 1 ? html`<p class="small muted">Your own shows and a group’s shows can’t share a pass.</p>` : ''}
        ${upcoming.map(s => html`<label class="check"><input type="checkbox" name="s" value="${s.id}" data-g="${s.hostGroup || ''}" ${p?.showIds.includes(s.id) ? 'checked' : ''} ${p?.sold && p.showIds.includes(s.id) ? 'disabled' : ''}> ${fmt.date(s.startsAt)}: ${s.title}${s.hostGroup ? html` <span class="muted">(${s.hostName})</span>` : ''}</label>`)}
        ${p?.sold ? html`<p class="small muted">Passes are sold, so shows can be added but not taken off.</p>` : ''}</fieldset>
      ${field('How many passes (optional)', html`<input name="qty" type="number" min="0" max="100000" value="${p?.qty || ''}" placeholder="No limit">`, 'Each pass also takes a spot at every show on it.')}
      ${field('About it (optional)', html`<textarea name="desc" rows="2" maxlength="1000">${p?.desc || ''}</textarea>`)}
      <label class="check"><input type="checkbox" name="on" ${!p || p.on ? 'checked' : ''}> On sale</label>
      <div class="row end"><button class="btn ghost" type="button" data-close>Cancel</button><button class="btn">${p ? 'Save pass' : 'Make pass'}</button></div></form>`);
    $('#passF', d).onsubmit = e => {
      e.preventDefault();
      const f = e.target, picked = [...f.querySelectorAll('[name=s]:checked')];
      busy(e.submitter, async () => {
        if (picked.length < 2) throw new Error('Pick at least two shows.');
        const g = new Set(picked.map(x => x.dataset.g));
        if (g.size > 1) throw new Error('Your own shows and a group’s shows can’t share a pass.');
        const price = dollarsToCents(f.price.value);
        if (!(price >= 100)) throw new Error('Enter the pass price, like 40.');
        await ctx.api.savePass({ id: p?.id || '', name: f.name.value, desc: f.desc.value, price, showIds: picked.map(x => x.value), qty: Number(f.qty.value) || 0, hostGroup: [...g][0], on: f.on.checked });
        d.close(); toast(p ? 'Pass saved.' : 'Pass made. Share its page to sell it.', 'good');
        manager(ctx, el);
      });
    };
  };
  $('#newPass', el)?.addEventListener('click', () => form(null));
  $$('[data-edit]', el).forEach(b => b.onclick = () => form(passes.find(p => p.id === b.dataset.edit)));
}
