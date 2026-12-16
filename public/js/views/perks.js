// Local perks: deals from businesses near venues for people with tickets. #/perks lists the ones near you;
// #/perks/new is where a business (or a host, for their own show) offers one, and sees how often theirs was used.
// On a ticket, "Perks nearby" opens the list; "Use it" shows a live screen to hold up at the counter.
import { html, $, $$, fmt, toast, busy, confirmBox, modal, geocode } from '../ui.js';
import { perkFits, perkWindow, PERK_RADII, distanceMiles } from '../logic.js';
import { getLoc } from './discover.js';

const toMs = t => typeof t === 'number' ? t : t?.toMillis?.() ?? (t?.seconds ? t.seconds * 1000 : Date.parse(t));
let cache = null;
export async function livePerks(ctx) {
  if (!cache || cache.at < Date.now() - 5 * 60e3) cache = { at: Date.now(), list: await ctx.api.livePerks().catch(() => []) };
  return cache.list;
}
export const perksFor = (list, show) => list.filter(p => perkFits(p, show));
const whenText = p => p.when === 'before' ? 'Any day up to the show' : 'On the day of the show';
const card = (p, extra = '') => html`<li class="perk"><div class="perk-top"><b class="perk-biz" data-noi18n>${p.business}</b><span class="perk-deal" data-noi18n>${p.deal}</span></div>
  ${p.details ? html`<p class="small" data-noi18n>${p.details}</p>` : ''}
  <p class="small muted">${p.address ? html`<span data-noi18n>${p.address}</span> · ` : ''}${whenText(p)}${p.link ? html` · <a href="${p.link}" target="_blank" rel="noopener nofollow">Their site</a>` : ''}</p>${extra}</li>`;

// the list for one ticket (or a group of tickets to the same show)
export async function openForTicket(ctx, tickets, show) {
  const [list, uses] = await Promise.all([livePerks(ctx), ctx.api.myPerkUses().catch(() => [])]);
  const mine = perksFor(list, show), codes = tickets.map(t => t.code);
  const usedBy = p => uses.find(u => u.perkId === p.id && codes.includes(u.code));
  const nowOk = p => { const w = perkWindow(p, show.startsAt, new Date().getTimezoneOffset()); return Date.now() >= w.from && Date.now() <= w.to; };
  const d = modal(html`<div class="stack perkmodal"><h2 class="h2 flush">Perks nearby</h2><p class="muted">For people with tickets to <b>${show.title}</b>. Tap “Use it” at the counter and show them your screen.</p>
    ${mine.length ? html`<ul class="plain perks">${mine.map(p => card(p, html`<div class="row">${usedBy(p) ? html`<button class="btn ghost sm" data-use="${p.id}">Used ${fmt.time(usedBy(p).at)}: show it again</button>`
      : nowOk(p) ? html`<button class="btn sm" data-use="${p.id}">Use it</button>` : html`<span class="small muted">${p.when === 'before' ? 'This show is over.' : `Good on ${fmt.date(show.startsAt)}.`}</span>`}</div>`))}</ul>`
      : html`<p>No perks near this venue yet.</p>`}
    <p class="small"><a href="#/perks">See all perks near you</a></p></div>`, { wide: true });
  $$('[data-use]', d).forEach(b => b.onclick = async () => {
    const p = mine.find(x => x.id === b.dataset.use), used = usedBy(p);
    if (!used && !await confirmBox(`Use “${p.deal}” at ${p.business} now? It works once per ticket, so do this at the counter.`, 'Use it')) return;
    busy(b, async () => {
      // one ticket per use: the first one that hasn't used it
      const code = used?.code || codes.find(c => !uses.some(u => u.perkId === p.id && u.code === c)) || codes[0];
      const r = await ctx.api.usePerk(p.id, code);
      d.close?.();
      passScreen(p, show, code, r.usedAt);
    });
  });
}
// a full-screen pass that's hard to fake with a screenshot: a running clock and moving colors
export function passScreen(p, show, code, usedAt) {
  const el = document.createElement('div');
  el.className = 'perkpass'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', `Perk: ${p.deal}`);
  el.innerHTML = String(html`<div class="pp-inner">
    <p class="pp-brand">Nightdrive perk</p>
    <p class="pp-biz" data-noi18n>${p.business}</p>
    <p class="pp-deal" data-noi18n>${p.deal}</p>
    <p class="pp-clock" aria-live="off"></p>
    <p class="pp-meta">Used ${fmt.date(usedAt)}, ${fmt.time(usedAt)}<br>Ticket ${code} · <span data-noi18n>${show.title}</span></p>
    <button class="btn" type="button">Done</button></div>`);
  document.body.append(el);
  const clock = el.querySelector('.pp-clock');
  const tick = () => { clock.textContent = new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' }); };
  tick(); const iv = setInterval(tick, 1000);
  const close = () => { clearInterval(iv); el.remove(); };
  el.querySelector('button').onclick = close; el.querySelector('button').focus();
  document.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', esc); } });
}

// show page: a teaser of perks for ticket holders
export async function showSection(ctx, box, show) {
  const mine = perksFor(await livePerks(ctx), show);
  if (!mine.length || !box) return;
  box.innerHTML = String(html`<section class="perkbox" aria-labelledby="perkH"><h2 class="h2" id="perkH">Perks for ticket holders</h2>
    <ul class="plain perks">${mine.slice(0, 4).map(p => card(p))}</ul>
    <p class="small muted">With a ticket, open it in My stuff and tap “Perks nearby” to use one.</p></section>`);
}

// #/perks: perks near you
export async function page(ctx) {
  const list = await livePerks(ctx), loc = getLoc(ctx);
  if (ctx.stale()) return;
  const near = loc ? list.map(p => ({ p, d: p.lat != null ? distanceMiles(loc, p) : null })).filter(x => x.d == null ? (x.p.city || '').toLowerCase() === (loc.city || '').toLowerCase() : x.d <= Math.max(25, loc.radius || 25)).sort((a, b) => (a.d ?? 99) - (b.d ?? 99)).map(x => x.p) : list;
  ctx.main.innerHTML = String(html`<section class="page narrow perkpage">
    <h1 class="poster tight">Local perks</h1>
    <p class="lede">Deals from places near the venues, for people with tickets.${loc ? ` Near ${loc.city}.` : ''}</p>
    ${near.filter(p => !p.showId).length ? html`<ul class="plain perks">${near.filter(p => !p.showId).map(p => card(p, html`<p class="small muted">Within ${p.radius} mi of the venue</p>`))}</ul>` : html`<p class="muted">No perks near you yet.</p>`}
    <div class="card"><h2 class="h2 flush">Run a bar, shop or restaurant near a venue?</h2><p class="muted">Offer a deal to people going to shows nearby. It’s free. We check each one before it goes up.</p><a class="btn" href="#/perks/new">Offer a perk</a></div>
  </section>`);
}

// #/perks/new (?show=ID for a host's own show): offer a perk; your perks and how often they were used
export async function newPage(ctx, params) {
  if (!ctx.requireUser()) return;
  const [mine, show] = await Promise.all([ctx.api.myPerks().catch(() => []), params.show ? ctx.api.getShow(params.show).catch(() => null) : null]);
  if (ctx.stale()) return;
  const forShow = show && show.artistId === ctx.user.uid ? show : null;
  ctx.main.innerHTML = String(html`<section class="page narrow perknew">
    <a class="small" href="${forShow ? `#/show/${params.show}` : '#/perks'}">← Back</a>
    <h1 class="poster tight">${forShow ? 'Add a perk for your show' : 'Offer a perk'}</h1>
    <p class="lede">${forShow ? html`A deal for people with tickets to <b>${forShow.title}</b>, like money off merch or a drink special. It shows on their tickets right away.` : 'A deal for people with tickets to shows near your business. Ticket holders see it on their tickets and show their phone at your counter. We check each perk before it goes up.'}</p>
    <form id="pkf" class="card stack">
      <label class="field"><span class="lbl">Business</span><input name="business" maxlength="60" required placeholder="Corner Taqueria"></label>
      <label class="field"><span class="lbl">The deal</span><input name="deal" maxlength="80" required placeholder="10% off food before the show"></label>
      <label class="field"><span class="lbl">Details <span class="muted">(optional)</span></span><textarea name="details" maxlength="300" rows="2" placeholder="Dine in only. Not with other deals."></textarea></label>
      ${forShow ? '' : html`<label class="field"><span class="lbl">Address</span><input name="address" maxlength="160" required placeholder="Street, city"><span class="hint">Shows within the distance below get your perk.</span></label>
      <label class="field"><span class="lbl">For shows within</span><select name="radius">${PERK_RADII.map(r => html`<option value="${r}" ${r === 1 ? 'selected' : ''}>${r === 0.5 ? 'half a mile' : `${r} mile${r === 1 ? '' : 's'}`}</option>`)}</select></label>`}
      <fieldset class="gamts"><legend class="lbl">Good</legend><label class="gamt"><input type="radio" name="when" value="showday" checked><span>On show day</span></label><label class="gamt"><input type="radio" name="when" value="before"><span>Any day up to the show</span></label></fieldset>
      <label class="field"><span class="lbl">Ends <span class="muted">(optional)</span></span><input name="until" type="date"></label>
      <label class="field"><span class="lbl">Your website <span class="muted">(optional)</span></span><input name="link" type="url" maxlength="300" placeholder="https://"></label>
      ${forShow ? '' : html`<label class="field"><span class="lbl">How we can reach you</span><input name="contact" maxlength="120" required placeholder="Phone or email"><span class="hint">Only Nightdrive’s team sees this.</span></label>`}
      <button class="btn">${forShow ? 'Add perk' : 'Send for review'}</button>
    </form>
    ${mine.length ? html`<h2 class="h2" id="mine">Your perks</h2><ul class="plain perks">${mine.map(p => card(p, html`<div class="row between"><span class="small">${{ live: 'Live', pending: 'Waiting for review', off: 'Off' }[p.status]} · used ${p.uses || 0} time${p.uses === 1 ? '' : 's'}</span>${p.status !== 'off' ? html`<button class="linkish small" data-end="${p.id}">Turn off</button>` : ''}</div>`))}</ul>` : ''}
  </section>`);
  const f = $('#pkf');
  f.onsubmit = e => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const v = Object.fromEntries(new FormData(f));
      let geo = {};
      if (!forShow) {
        const g = await geocode(v.address);
        if (!g) throw new Error('Couldn’t find that address on the map. Check the spelling, with the city.');
        geo = { lat: g.lat, lng: g.lng, city: g.city || '' };
      }
      const until = v.until ? new Date(`${v.until}T23:59`).getTime() : null;
      const p = await ctx.api.submitPerk({ ...v, ...geo, radius: Number(v.radius || 1), until, ...(forShow ? { showId: params.show } : {}) });
      toast(p.status === 'live' ? 'Perk added. Ticket holders can see it now.' : 'Sent. We’ll let you know when it’s live.', 'good');
      ctx.go(forShow ? `#/show/${params.show}` : `#/perks/new?r=${Date.now()}#mine`);
    });
  };
  $$('[data-end]').forEach(b => b.onclick = async () => {
    if (!await confirmBox('Turn this perk off? Fans won’t see it anymore.', 'Turn off')) return;
    busy(b, async () => { await ctx.api.endPerk(b.dataset.end); toast('Turned off.', 'good'); ctx.go(`#/perks/new?r=${Date.now()}`); });
  });
}
