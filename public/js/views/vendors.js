// Vendors at a show. The host's page (#/vendors/:showId): open applications, set booth types and fees, review
// applications. The vendor's page (#/vendor/:showId): the host's call, the booths, apply, and pay once accepted.
import { html, $, $$, fmt, money, toast, busy, confirmBox, modal, dollarsToCents, centsToDollars } from '../ui.js';
import { VENDOR_CATS } from '../logic.js';

const CAT = Object.fromEntries(VENDOR_CATS);
const STATUS = { pending: ['New', ''], accepted: ['Accepted', 'valid'], paid: ['Paid', 'valid'], waitlist: ['Waitlist', 'due'], declined: ['Declined', 'void'], cancelled: ['Withdrew', 'void'] };
const chip = st => { const [t, c] = STATUS[st] || [st, '']; return html`<span class="chip ${c}">${t}</span>`; };
const localInput = ms => { if (!ms) return ''; const d = new Date(ms); return new Date(d.getTime() - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 16); };

// ---------- host ----------
export async function page(ctx, params, showId) {
  if (!ctx.requireUser()) return;
  let data;
  try { data = await ctx.api.vendorApps(showId); }
  catch (e) { ctx.main.innerHTML = String(html`<section class="page narrow"><h1 class="poster tight">Vendors</h1><p class="note bad">${e.message}</p></section>`); return; }
  if (ctx.stale()) return;
  const { show, call, apps, taken } = data;
  const booths = call?.booths?.length ? call.booths : [{ id: 'b1', name: 'Table', fee: 2500, count: 6, details: '' }, { id: 'b2', name: 'Food truck', fee: 0, count: 2, details: '' }];
  const boothRow = (b, i) => html`<div class="boothrow" data-row="${i}">
    <input name="bName" maxlength="40" value="${b.name}" aria-label="Booth name" placeholder="Table, food truck…" required>
    <label class="bcell"><span class="bl">Fee ($0 = free)</span><span class="pmoney"><span aria-hidden="true">$</span><input name="bFee" inputmode="decimal" value="${centsToDollars(b.fee) || '0'}" aria-label="Booth fee in dollars"></span></label>
    <label class="bcell"><span class="bl">Spots</span><input name="bCount" type="number" min="1" max="200" value="${b.count}" aria-label="How many spots"></label>
    <input name="bDetails" maxlength="200" value="${b.details || ''}" aria-label="Details" placeholder="Size, power, what’s included">
    <input type="hidden" name="bId" value="${b.id}">
    <button type="button" class="linkish small" data-rm="${i}" aria-label="Remove this booth">Remove</button></div>`;
  const groups = ['pending', 'accepted', 'paid', 'waitlist', 'declined', 'cancelled'].map(st => [st, apps.filter(a => a.status === st)]).filter(([, l]) => l.length);
  ctx.main.innerHTML = String(html`<section class="page vendorhost">
    <a class="small" href="#/dash?tab=shows">← Back</a>
    <h1 class="poster tight">Vendors</h1>
    <p class="muted"><b>${show.title}</b>, ${fmt.date(show.startsAt)} at ${show.venue}</p>
    <form id="vc" class="card stack">
      <label class="check"><input type="checkbox" name="open" ${!call || call.open ? 'checked' : ''}> Taking vendor applications</label>
      <p class="hint">When this is on, the show page says vendors are wanted and links to the application. ${call ? html`<a href="#/vendor/${show.id}">See what vendors see</a>` : ''}</p>
      <fieldset class="booths"><legend class="lbl">Booths</legend>
        <div class="boothhead" aria-hidden="true"><span>Kind</span><span>Fee</span><span>Spots</span><span>Details</span><span></span></div>
        <div id="boothRows">${booths.map(boothRow)}</div>
        <button type="button" class="btn ghost sm" id="addBooth">Add a kind of booth</button></fieldset>
      <label class="check"><input type="checkbox" name="payOnline" ${!call || call.payOnline !== false ? 'checked' : ''}> Vendors pay booth fees online once accepted</label>
      <p class="hint">Paid to your payout account like ticket sales, with the same Nightdrive fee. Turn this off to collect fees yourself.</p>
      <label class="field"><span class="lbl">Applications close <span class="muted">(optional)</span></span><input name="deadline" type="datetime-local" value="${localInput(call?.deadline)}"></label>
      <label class="field"><span class="lbl">Note for vendors <span class="muted">(optional)</span></span><textarea name="note" maxlength="600" rows="3" placeholder="Load-in time, what to bring, rules about sound or power">${call?.note || ''}</textarea></label>
      <button class="btn">${call ? 'Save' : 'Open vendor applications'}</button>
    </form>
    <p class="small">Want to give ticket holders a deal, like money off merch? <a href="#/perks/new?show=${show.id}">Add a perk for this show</a>.</p>
    <h2 class="h2">Applications</h2>
    ${call ? html`<p class="small muted">${call.booths.map(b => `${b.name}: ${taken[b.id] || 0} of ${b.count} taken`).join(' · ')}</p>` : ''}
    ${groups.length ? groups.map(([st, l]) => html`<h3 class="h3">${STATUS[st][0]} (${l.length})</h3><ul class="plain vapps">${l.map(a => html`<li class="card">
      <div class="row between"><b>${a.name}</b>${chip(a.status)}</div>
      <p class="small muted">${CAT[a.category] || a.category} · ${a.boothName}${a.fee ? `, ${money(a.fee)}` : ''} · applied ${fmt.date(a.createdAt)}</p>
      ${a.about ? html`<p>${a.about}</p>` : ''}
      <p class="small">Contact: <b>${a.contact}</b>${a.link ? html` · <a href="${a.link}" target="_blank" rel="noopener nofollow">Their link</a>` : ''}${a.needs ? html`<br>Needs: ${a.needs}` : ''}</p>
      ${a.note ? html`<p class="small muted">Your note: “${a.note}”</p>` : ''}
      ${a.status !== 'cancelled' && a.status !== 'paid' ? html`<div class="row">${a.status !== 'accepted' ? html`<button class="btn sm" data-dec="${a.id}" data-st="accepted">Accept</button>` : ''}${a.status !== 'waitlist' ? html`<button class="btn ghost sm" data-dec="${a.id}" data-st="waitlist">Waitlist</button>` : ''}${a.status !== 'declined' ? html`<button class="btn ghost sm" data-dec="${a.id}" data-st="declined">Decline</button>` : ''}</div>` : ''}
    </li>`)}</ul>`) : html`<p class="muted">No applications yet.${call?.open ? ' Share the show page; vendors apply from there.' : ''}</p>`}
  </section>`);

  const f = $('#vc');
  let n = booths.length;
  $('#addBooth').onclick = () => { $('#boothRows').insertAdjacentHTML('beforeend', String(boothRow({ id: `b${Date.now().toString(36).slice(-5)}`, name: '', fee: 0, count: 1 }, n++))); wireRm(); };
  const wireRm = () => $$('[data-rm]', f).forEach(b => b.onclick = () => b.closest('.boothrow').remove());
  wireRm();
  f.onsubmit = e => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const rows = $$('.boothrow', f).map(r => ({ id: r.querySelector('[name=bId]').value, name: r.querySelector('[name=bName]').value.trim(), fee: dollarsToCents(r.querySelector('[name=bFee]').value || '0') || 0, count: Number(r.querySelector('[name=bCount]').value), details: r.querySelector('[name=bDetails]').value.trim() }));
      const dl = f.deadline.value ? new Date(f.deadline.value).getTime() : null;
      await ctx.api.saveVendorCall({ showId: show.id, open: f.open.checked, booths: rows, deadline: dl, note: f.note.value, payOnline: f.payOnline.checked });
      toast('Vendor settings saved.', 'good');
      ctx.go(`#/vendors/${show.id}?r=${Date.now()}`);
    });
  };
  $$('[data-dec]').forEach(btn => btn.onclick = () => {
    const st = btn.dataset.st, a = apps.find(x => x.id === btn.dataset.dec);
    const d = modal(html`<form class="stack" id="df"><h2 class="h2 flush">${st === 'accepted' ? 'Accept' : st === 'waitlist' ? 'Waitlist' : 'Decline'} ${a.name}</h2>
      ${st === 'accepted' && a.fee && call?.payOnline !== false ? html`<p class="muted">They’ll be asked to pay the ${money(a.fee)} booth fee online to hold their spot.</p>` : ''}
      <label class="field"><span class="lbl">Note to them (optional)</span><textarea name="note" maxlength="400" rows="3" placeholder="${st === 'accepted' ? 'Your spot, load-in time…' : 'A kind word or what to try next time'}"></textarea></label>
      <div class="row"><button class="btn">${st === 'accepted' ? 'Accept' : st === 'waitlist' ? 'Put on waitlist' : 'Decline'}</button></div></form>`);
    $('#df', d).onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => { await ctx.api.decideVendor(a.id, st, e.target.note.value); d.close?.(); toast(`${a.name}: ${STATUS[st][0].toLowerCase()}.`, 'good'); ctx.go(`#/vendors/${show.id}?r=${Date.now()}`); }); };
  });
}

// ---------- vendor ----------
export async function apply(ctx, params, showId) {
  const [show, call, mine] = await Promise.all([ctx.api.getShow(showId), ctx.api.vendorCall(showId), ctx.user ? ctx.api.myVendorApp(showId).catch(() => null) : null]);
  if (ctx.stale()) return;
  if (!show || !call) { ctx.main.innerHTML = String(html`<section class="page narrow"><h1 class="poster tight">Vendors</h1><p>This show isn’t taking vendors.</p></section>`); return; }
  const startsAt = typeof show.startsAt === 'number' ? show.startsAt : show.startsAt?.toMillis?.() ?? Date.parse(show.startsAt);
  const open = call.open && (!call.deadline || call.deadline > Date.now()) && startsAt > Date.now() && show.status !== 'cancelled';
  const left = b => Math.max(0, b.count - ((call.taken || {})[b.id] || 0));
  const live = mine && !['cancelled', 'declined'].includes(mine.status) ? mine : null;
  ctx.main.innerHTML = String(html`<section class="page narrow vendorapply">
    <a class="small" href="#/show/${showId}">← ${show.title}</a>
    <h1 class="poster tight">Sell at this show</h1>
    <p class="muted">${fmt.date(startsAt)}, ${fmt.time(startsAt)} at ${show.venue}${show.city ? `, ${show.city}` : ''}. Hosted by ${show.hostName || show.artistName}.</p>
    ${params.paid ? html`<p class="note good">Payment received. Your booth is held.</p>` : ''}
    ${call.note ? html`<div class="card"><p class="lbl">From the host</p><p data-noi18n>${call.note}</p></div>` : ''}
    <ul class="plain boothlist">${call.booths.map(b => html`<li><div><b>${b.name}</b> ${b.details ? html`<span class="small muted" data-noi18n>${b.details}</span>` : ''}</div><span>${b.fee ? money(b.fee) : 'Free'} · ${left(b) ? `${left(b)} left` : 'Full'}</span></li>`)}</ul>
    ${call.deadline && open ? html`<p class="small muted">Applications close ${fmt.date(call.deadline)}, ${fmt.time(call.deadline)}.</p>` : ''}
    ${live ? html`<div class="card stack"><div class="row between"><b>Your application: ${live.name}</b>${chip(live.status)}</div>
        <p class="small muted">${live.boothName}${live.fee ? `, ${money(live.fee)}` : ''}</p>
        ${live.note ? html`<p>From the host: “<span data-noi18n>${live.note}</span>”</p>` : ''}
        ${live.status === 'pending' ? html`<p class="muted">The host will look at it soon. You’ll get a notification.</p>` : ''}
        ${live.status === 'waitlist' ? html`<p class="muted">You’re on the waitlist. If a spot opens, the host can accept you.</p>` : ''}
        ${live.status === 'accepted' && live.fee && live.payOnline !== false ? html`<button class="btn" id="payBooth">Pay ${money(live.fee)} to hold your spot</button>` : live.status === 'accepted' ? html`<p class="note good">You’re in.${live.fee ? ` Pay the ${money(live.fee)} booth fee to the host as they ask.` : ''}</p>` : ''}
        ${live.status === 'paid' ? html`<p class="note good">You’re in and paid. See you there.</p>` : ''}
        ${live.status !== 'paid' ? html`<button class="linkish small" id="withdraw">Withdraw my application</button>` : ''}</div>`
      : !open ? html`<p class="note">Vendor applications for this show are closed.</p>`
      : html`<form id="va" class="card stack">
        <h2 class="h2 flush">Apply for a booth</h2>
        <label class="field"><span class="lbl">Booth</span><select name="boothId" required>${call.booths.map(b => html`<option value="${b.id}" ${left(b) ? '' : 'disabled'}>${b.name}, ${b.fee ? money(b.fee) : 'free'}${left(b) ? '' : ' (full)'}</option>`)}</select></label>
        <label class="field"><span class="lbl">Business or stall name</span><input name="name" maxlength="60" required></label>
        <label class="field"><span class="lbl">What you sell</span><select name="category" required>${VENDOR_CATS.map(([k, n]) => html`<option value="${k}">${n}</option>`)}</select></label>
        <label class="field"><span class="lbl">About it</span><textarea name="about" maxlength="600" rows="3" placeholder="What you’ll have, prices, anything the host should know"></textarea></label>
        <label class="field"><span class="lbl">A link to your work <span class="muted">(optional)</span></span><input name="link" type="url" maxlength="300" placeholder="https://instagram.com/…"></label>
        <label class="field"><span class="lbl">How the host can reach you</span><input name="contact" maxlength="120" required placeholder="Phone, email or @handle"><span class="hint">Only the host sees this.</span></label>
        <label class="field"><span class="lbl">What you need <span class="muted">(optional)</span></span><input name="needs" maxlength="200" placeholder="Power, a table, space for a truck"></label>
        <button class="btn">Send application</button></form>`}
  </section>`);
  $('#va')?.addEventListener('submit', e => {
    e.preventDefault();
    if (!ctx.requireUser()) return;
    const v = Object.fromEntries(new FormData(e.target));
    busy(e.submitter, async () => { await ctx.api.applyVendor({ showId, ...v }); toast('Application sent. The host gets a notification.', 'good'); ctx.go(`#/vendor/${showId}?r=${Date.now()}`); });
  });
  $('#payBooth')?.addEventListener('click', e => busy(e.target, async () => { const r = await ctx.api.vendorCheckout(live.id); location.href = r.url; }));
  $('#withdraw')?.addEventListener('click', async e => {
    if (!await confirmBox('Withdraw your application? You can apply again while applications are open.', 'Withdraw')) return;
    busy(e.target, async () => { await ctx.api.withdrawVendor(live.id); toast('Withdrawn.', 'good'); ctx.go(`#/vendor/${showId}?r=${Date.now()}`); });
  });
}

// on the show page: vendors wanted, and who's selling
export function showSection(s, call) {
  if (!call) return '';
  const open = call.open && (!call.deadline || call.deadline > Date.now()) && s.status !== 'cancelled';
  const listed = call.listed || [];
  if (!open && !listed.length) return '';
  return html`<section class="vendorbox" aria-labelledby="vendH"><h2 class="h2" id="vendH">${listed.length ? 'Vendors' : 'Vendors wanted'}</h2>
    ${listed.length ? html`<ul class="plain vlist">${listed.map(v => html`<li><b data-noi18n>${v.name}</b> <span class="small muted">${CAT[v.category] || ''}</span>${v.link ? html` <a class="small" href="${v.link}" target="_blank" rel="noopener nofollow">See their work</a>` : ''}</li>`)}</ul>` : ''}
    ${open ? html`<p class="small">${listed.length ? 'Booths are still open.' : 'Food, art, clothing, records: the host is taking applications for booths.'} <a href="#/vendor/${s.id}">Apply to sell here</a></p>` : ''}
  </section>`;
}
