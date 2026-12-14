// Pieces shared across views.
import { html, raw, fmt, money, toast, busy, modal, $ } from '../ui.js';
import { toMs, FEES, FEE_KEYS, feePct, feeFor, stripeFeeEstimate, netEstimate, STRIPE_PCT, STRIPE_FIXED, priceRange, saleState, isAnnounced, taxRate, TAX_MAX } from '../logic.js';
import { isRmp } from '../brand.js';

// Groups (RMP and any an admin creates). app.js keeps this map current.
let GROUPS = {};
export const setGroupMap = m => { GROUPS = m || {}; };
// Badges are plain labels by default, since they often sit inside a card that is already a link
// (a link inside a link breaks the card apart on phones). Pass link = true where they stand alone.
export const groupBadges = (ids, _ctx, name = '', link = false) => html`${(ids || []).filter(g => GROUPS[g] && !(g === 'rmp' && isRmp(name)))
  .map(g => {
    const color = /^#[0-9a-f]{3,8}$/i.test(GROUPS[g].color || '') ? GROUPS[g].color : '#a875ff', title = GROUPS[g].fullName || GROUPS[g].name;
    return link ? html`<a class="grpbadge" href="#/group/${g}" style="--gc:${color}" title="${title}">${GROUPS[g].name}</a>`
      : html`<span class="grpbadge" style="--gc:${color}" title="${title}">${GROUPS[g].name}</span>`;
  })}`;
export const verifiedMark = a => a?.verified ? html`<span class="verified" title="Verified by Nightdrive" aria-label="Verified">✓</span>` : '';
export const inGroup = (a, g) => (a?.groups || []).includes(g);

// Name-based RMP badge (for artists not yet put in the RMP group). Same look as group badges;
// skipped for the RMP account itself, where it would just repeat the name.
const RMP_SELF = new Set(['rmp', 'remunerativemediaproductions']);
export const rmpBadge = name => isRmp(name) && !RMP_SELF.has(String(name || '').toLowerCase().replace(/[^a-z]/g, ''))
  ? html`<span class="grpbadge" style="--gc:#ff4fa3" title="Remunerative Media Productions artist">RMP</span>` : '';

// The ticket-stub card used for every show listing.
// Age badge for 18+ and 21+ shows (nothing for all ages).
export const agesBadge = (ages, cls = '') => ['18+', '21+'].includes(ages) ? html`<span class="ages ${cls}" title="${ages === '21+' ? '21 and over' : '18 and over'}. Bring ID.">${ages}</span>` : '';

// Who a show is billed as: the group hosting it, or the artist.
export const hostName = s => s.hostName || s.artistName;
export const hostHref = s => s.hostGroup ? `#/group/${s.hostGroup}` : s.hostKind === 'organizer' ? `#/coordinator/${s.artistId}` : `#/artist/${s.artistId}`;
export const profileHref = a => `#/${a?.kind === 'organizer' ? 'coordinator' : 'artist'}/${a.id}`;

export const shortWhen = ms => new Date(toMs(ms)).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(':00', '');
// A live countdown ("2d 4h 10m 5s") that stops when its element leaves the page; onDone runs when it reaches zero.
export function liveCountdown(el, target, onDone) {
  if (!el) return;
  const tick = () => {
    if (!el.isConnected) return clearInterval(t);
    let s = Math.max(0, Math.floor((toMs(target) - Date.now()) / 1000));
    if (!s) { clearInterval(t); el.innerHTML = ''; onDone?.(); return; }
    const parts = [[Math.floor(s / 86400), 'days'], [Math.floor(s / 3600) % 24, 'hours'], [Math.floor(s / 60) % 60, 'min'], [s % 60, 'sec']];
    const shown = parts[0][0] ? parts : parts.slice(1);
    el.innerHTML = String(html`${shown.map(([n, l]) => html`<span class="cdn"><b>${String(n).padStart(2, '0')}</b><span>${l}</span></span>`)}`);
    el.setAttribute('aria-label', shown.map(([n, l]) => `${n} ${l}`).join(', '));
  };
  const t = setInterval(tick, 1000);
  tick();
}

export function stub(s, { dist = null, mine = false, hideArtist = false } = {}) {
  const left = s.capacity ? s.capacity - (s.sold || 0) : null;
  const status = s.status === 'cancelled' ? 'Cancelled' : left === 0 ? 'Sold out' : left != null && left <= Math.max(10, s.capacity * 0.1) ? `${left} left` : null;
  const past = toMs(s.startsAt) < Date.now() - 6 * 3600e3;
  const [lo, hi] = priceRange(s), sale = saleState(s);
  const priceText = hi === 0 ? 'Free' : lo === hi ? money(lo) : lo === 0 ? `Free to ${money(hi)}` : `From ${money(lo)}`;
  const saleFlag = past || s.status === 'cancelled' ? '' : !isAnnounced(s) ? `Announced ${shortWhen(s.publishAt)}` : sale.state === 'soon' ? `${sale.presaleAt ? 'Presale' : 'On sale'} ${shortWhen(sale.at)}` : sale.state === 'presale' ? 'Presale now' : '';
  return html`<a class="stub ${status === 'Sold out' || s.status === 'cancelled' || past ? 'dim' : ''}" href="#/show/${s.id}"><span class="sheen" aria-hidden="true"></span>
    <span class="tear" aria-hidden="true"><span class="tday">${fmt.day(s.startsAt)}</span><span class="tnum">${fmt.dnum(s.startsAt)}</span><span class="tmon">${fmt.mon(s.startsAt)}</span></span>
    <span class="sbody">
      ${hideArtist && !s.hostGroup ? '' : html`<span class="sartist">${hideArtist ? `${hostName(s)} event` : hostName(s)}${s.hostGroup ? '' : rmpBadge(s.artistName)}</span>`}
      <span class="stitle">${s.title}</span>
      <span class="smeta">${fmt.time(s.startsAt)} at ${s.venue}${dist != null ? html`<span class="dist">${fmt.miles(dist)}</span>` : ''}</span>
      <span class="sfoot"><span class="price">${priceText}</span>${agesBadge(s.ages)}${saleFlag ? html`<span class="flag sale">${saleFlag}</span>` : ''}${status ? html`<span class="flag">${status}</span>` : ''}${mine ? html`<span class="flag ink">Your show</span>` : ''}${past ? html`<span class="flag">Past</span>` : ''}</span>
    </span>
  </a>`;
}

export function stubList(shows, opts = {}) {
  if (!shows.length) return '';
  // group by month; each stub already shows its own date
  const groups = [];
  for (const s of shows) {
    const key = new Date(toMs(s.startsAt)).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    if (groups.at(-1)?.key !== key) groups.push({ key, items: [] });
    groups.at(-1).items.push(s);
  }
  return html`${groups.map(g => html`<section class="daygroup"><h2 class="dayhead">${g.key}</h2><div class="stubs">${g.items.map(s => stub(s, { dist: opts.dist?.(s), mine: opts.mine?.(s), hideArtist: opts.hideArtist }))}</div></section>`)}`;
}

export async function followButton(ctx, artist, el) {
  const paint = async () => {
    const follows = ctx.user ? await ctx.api.myFollows() : [];
    const on = follows.some(f => f.artistId === artist.id);
    el.innerHTML = String(html`<button class="btn ${on ? 'ghost' : ''}" aria-pressed="${on}">${on ? 'Following' : 'Follow'}</button>`);
    $('button', el).onclick = e => {
      if (!ctx.requireUser()) return;
      busy(e.currentTarget, async () => {
        if (on) { await ctx.api.unfollow(artist.id); toast(`Unfollowed ${artist.name}`); }
        else { await ctx.api.follow(artist); toast(`Following ${artist.name}. Their shows now appear in My stuff.`); }
        await paint();
        el.dispatchEvent(new CustomEvent('follow-change'));
      });
    };
  };
  await paint();
}

export const field = (label, input, hint = '') => html`<label class="field"><span class="lbl">${label}</span>${input}${hint ? html`<span class="hint">${hint}</span>` : ''}</label>`;

export function tabs(list, active, base) {
  return html`<nav class="tabs" aria-label="Sections">${list.map(([k, l]) => html`<a href="${base}?tab=${k}" ${k === active ? html`aria-current="page"` : ''}>${l}</a>`)}</nav>`;
}

export const empty = (msg, action = '') => html`<div class="empty"><p>${msg}</p>${action}</div>`;

export const statusChip = st => html`<span class="chip ${st}">${{ confirmed: 'Confirmed', cancelled: 'Cancelled', held: 'Awaiting payment', expired: 'Expired', paid: 'Paid', shipped: 'Shipped', valid: 'Valid', used: 'Checked in', refunded: 'Refunded', void: 'Voided', completed: 'Done' }[st] || st}</span>`;

// Upload a photo into a hidden input next to the preview; resolves to URL on change.
export function photoInput(name, url) {
  return html`<div class="photo" data-photo>
    <img src="${url || ''}" alt="" ${url ? '' : 'hidden'}>
    <label class="btn ghost sm">${url ? 'Change photo' : 'Add photo'}<input type="file" accept="image/*" hidden></label>
    <input type="hidden" name="${name}" value="${url || ''}">
  </div>`;
}
export function wirePhotos(root, ctx) {
  root.querySelectorAll('[data-photo]').forEach(box => {
    const file = $('input[type=file]', box), hidden = $('input[type=hidden]', box), img = $('img', box);
    file.onchange = async () => {
      const { shrinkImage } = await import('../ui.js');
      try {
        const blob = await shrinkImage(file.files[0], 560, 0.78);
        const url = await ctx.api.upload(blob);
        hidden.value = url; img.src = url; img.hidden = false;
      } catch (e) { toast(e.message, 'bad'); }
    };
  });
}

// ---------- seller fees ----------
// What Nightdrive keeps on each kind of sale, any price break an admin gave this seller, and what the seller gets.
const FEE_WHAT = { ticket: 'Tickets', merch: 'Merch', booking: 'Studio deposits' };
const FEE_ONE = { ticket: 'ticket', merch: 'item', booking: 'deposit' };
const FEE_SAMPLE = { ticket: 2000, merch: 3000, booking: 5000 };
const pctText = p => `${Number(p.toFixed(2))}%`;
export const stripeText = `${STRIPE_PCT}% + ${STRIPE_FIXED}¢`;
const breakOn = brk => brk && (!brk.until || toMs(brk.until) > Date.now());
const breakFor = (kind, brk) => breakOn(brk) && feePct(kind, brk) < FEES[FEE_KEYS[kind]];
export const sellerPct = (kind, brk) => feePct(kind, brk);
const untilText = brk => (brk.until ? ` until ${new Date(toMs(brk.until)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : '');

// a full breakdown: for the payouts page and group payouts
// Sales tax rates a seller adds at checkout (tax: { tickets, merch }, in percent). merch: false for coordinators.
export function taxFields(tax = {}, { merch = true } = {}) {
  const box = (k, label) => html`<label class="field"><span class="lbl">${label}</span>
    <span class="pctin"><input name="tax_${k}" type="number" inputmode="decimal" min="0" max="${TAX_MAX}" step="0.001" value="${taxRate(tax?.[k]) || ''}" placeholder="0"><span aria-hidden="true">%</span></span></label>`;
  return html`<div class="taxfields">
    <div class="grid2">${box('tickets', 'Sales tax on tickets')}${merch ? box('merch', 'Sales tax on merch') : ''}</div>
    <p class="hint">Added on top of your prices at checkout, for online sales and at the door, and paid out to you with each sale. You file and pay it to your state and city. Leave it blank for no tax. Not sure of your rate? Your state’s department of revenue has a rate lookup, or ask your accountant.</p></div>`;
}
// reads taxFields back: { tickets, merch } with blanks as 0; throws on a bad number
export function readTax(form, { merch = true } = {}) {
  const one = (k, label) => {
    const v = String(form[`tax_${k}`]?.value ?? '').trim();
    if (!v) return 0;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > TAX_MAX) throw new Error(`${label} has to be between 0% and ${TAX_MAX}%.`);
    return taxRate(n);
  };
  return { tickets: one('tickets', 'Sales tax on tickets'), ...(merch ? { merch: one('merch', 'Sales tax on merch') } : {}) };
}

export function feeTable(kinds, brk) {
  return html`<div class="tblwrap"><table class="tbl fees"><thead><tr><th>Sale</th><th class="num">Nightdrive fee</th><th class="num">Example</th><th class="num">You get about</th></tr></thead><tbody>
    ${kinds.map(k => {
      const pct = feePct(k, brk), amt = FEE_SAMPLE[k];
      return html`<tr><td>${FEE_WHAT[k]}</td>
        <td class="num">${breakFor(k, brk) ? html`<s class="muted">${pctText(FEES[FEE_KEYS[k]])}</s> ` : ''}${pctText(pct)}</td>
        <td class="num">${money(amt)} ${FEE_ONE[k]}</td><td class="num">${money(netEstimate(amt, pct))}</td></tr>`;
    })}</tbody></table></div>
    <p class="hint">Stripe also takes its card fee from your share, usually ${stripeText} per payment in the US (<a href="https://stripe.com/pricing" target="_blank" rel="noopener">Stripe’s pricing</a>). The example assumes one item per payment. Free and guest list tickets have no fees, and Nightdrive’s fee is returned on refunds when a show is cancelled. Full details are in the <a href="#/terms#t-sellers">Terms</a>.</p>
    ${breakNote(kinds, brk)}`;
}
export function breakNote(kinds, brk) {
  const on = kinds.filter(k => breakFor(k, brk));
  if (!on.length) return '';
  return html`<p class="note good">Price break: ${on.map(k => `${FEE_WHAT[k].toLowerCase()} ${pctText(feePct(k, brk))}`).join(', ')} instead of the standard rate${untilText(brk)}.${brk.note ? ` ${brk.note.replace(/[.!?]?$/, ".")}` : ''}</p>`;
}
// a live line under a price field: <p data-net="ticket" data-pct="6" data-for="price">
export function feeHint(kind, brk, forName = 'price') {
  return html`<p class="hint feehint" data-net="${kind}" data-pct="${feePct(kind, brk)}" data-for="${forName}"></p>`;
}
export function wireFeeHints(root) {
  root.querySelectorAll('[data-net]').forEach(p => {
    const input = root.querySelector(`[name="${p.dataset.for}"]`), pct = Number(p.dataset.pct), kind = p.dataset.net;
    const draw = () => {
      const amt = Math.round((parseFloat(String(input?.value || '').replace(/[^0-9.]/g, '')) || 0) * 100);
      p.textContent = !amt ? (kind === 'ticket' ? `Free tickets have no fees. Paid tickets: Nightdrive keeps ${pctText(pct)}, Stripe about ${stripeText} per payment.` : `Nightdrive keeps ${pctText(pct)} of each sale; Stripe takes about ${stripeText} per payment.`)
        : `Nightdrive keeps ${pctText(pct)} (${money(feeFor(amt, pct))}) and Stripe about ${money(stripeFeeEstimate(amt))}, so you get about ${money(netEstimate(amt, pct))} when one ${FEE_ONE[kind]} is bought on its own.`;
    };
    input?.addEventListener('input', draw);
    draw();
  });
}

// Event coordinators get an events-only account: no merch, studio booking or starting groups.
// coordOnly: a coordinator who isn't also a studio, whose menus are trimmed to events, artists and shows.
export const isCoord = ctx => ctx.artist?.kind === 'organizer';
// what an artists/{uid} profile is: an artist, a DJ (kind 'dj', or an artist who also DJs) or an event coordinator
export const kindLabel = a => a?.kind === 'organizer' ? 'Event coordinator' : a?.kind === 'dj' ? 'DJ' : a?.dj ? 'Artist and DJ' : '';
export const isDj = a => a?.kind === 'dj' || !!a?.dj;
export const coordOnly = ctx => isCoord(ctx) && !ctx.studio;

// ---------- sharing by QR code ----------
// A QR code with the Nightdrive logo for flyers, merch tables and screens, plus copy, share and download.
// Shared links. On the live site they're real paths (/show/<id>), which the server answers with that page's
// title and image for link previews in chat apps; elsewhere (GitHub Pages, demo, local) they're #/ links.
const PRETTY = /^(show|artist|coordinator|media|group|tour|giveaway|epk|friend|venue|city|studio)\/[A-Za-z0-9_-]+$/;
const prettyHost = () => /(^|\.)nightdrive\.life$|\.workers\.dev$/.test(location.hostname);
export const appLink = path => prettyHost() && PRETTY.test(path) ? `${location.origin}/${path}` : `${location.origin}${location.pathname}#/${path}`;
export const showLink = id => appLink(`show/${id}`);
async function shareQr({ url, qrUrl = url, heading, title, sub = '', hint, text, file, embed = null, embeds = embed ? [embed] : [], more = [] }) {
  const { qrSvg } = await import('../qr.js');
  const svg = qrSvg(qrUrl, { logo: true, label: `QR code for ${title}` });
  const d = modal(html`<div class="sharebox">
    <h2 class="h2 flush">${heading}</h2>
    <p class="muted">${title}${sub ? html`<br>${sub}` : ''}</p>
    <div class="shareqr">${raw(svg)}</div>
    <p class="hint">${hint}</p>
    <label class="field"><span class="lbl">Link</span><input id="shareUrl" readonly value="${url}"></label>
    <div class="row wrap">
      <button class="btn" id="copyLink">Copy link</button>
      ${navigator.share ? html`<button class="btn ghost" id="nativeShare">Share…</button>` : ''}
      <button class="btn ghost" id="dlQr">Download QR code</button>
      ${more.map((m, i) => html`<button class="btn ghost" data-more="${i}">${m.label}</button>`)}
      ${embeds.map((e, i) => html`<button class="btn ghost" data-embed="${i}">${e.kind === 'studio' || e.kind === 'book' ? 'Add booking to a website' : 'Add tickets to a website'}</button>`)}
      <button class="btn ghost" data-close>Done</button>
    </div></div>`);
  d.querySelector('#shareUrl').onfocus = e => e.target.select();
  d.querySelector('#copyLink').onclick = async () => { try { await navigator.clipboard.writeText(url); toast('Link copied.', 'good'); } catch { d.querySelector('#shareUrl').select(); } };
  d.querySelectorAll('[data-more]').forEach(b => b.onclick = () => { d.close(); more[b.dataset.more].run(); });
  d.querySelectorAll('[data-embed]').forEach(b => b.onclick = () => { d.close(); embedBox({ ...embeds[b.dataset.embed], title }); });
  d.querySelector('#nativeShare')?.addEventListener('click', async () => { try { await navigator.share({ title, text, url }); } catch { /* cancelled */ } });
  d.querySelector('#dlQr').onclick = async () => {
    // a big PNG, ready to print: the code on white with room around it
    const img = new Image();
    img.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    await img.decode();
    const c = document.createElement('canvas'); c.width = c.height = 1200;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 1200, 1200); g.drawImage(img, 0, 0, 1200, 1200);
    URL.revokeObjectURL(img.src);
    const a = document.createElement('a');
    a.href = c.toDataURL('image/png');
    a.download = `${String(title).replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || file}-qr.png`;
    document.body.append(a); a.click(); a.remove();
  };
}
// Ticket and booking widgets for other websites (served by the Worker at /embed/<show|artist|studio|book>/<id>).
const EMBED_ORIGIN = () => prettyHost() ? location.origin : 'https://nightdrive.life';
export function embedBox({ kind, id, title }) {
  const o = EMBED_ORIGIN(), opts = { theme: 'dark', limit: 6 };
  const attrs = () => `data-${kind}="${id}"${opts.theme === 'light' ? ' data-theme="light"' : ''}${kind === 'artist' && opts.limit !== 6 ? ` data-limit="${opts.limit}"` : ''}`;
  const q = () => [opts.theme === 'light' ? 'theme=light' : '', kind === 'artist' && opts.limit !== 6 ? `limit=${opts.limit}` : ''].filter(Boolean).join('&');
  const src = () => `${o}/embed/${kind}/${id}${q() ? `?${q()}` : ''}`;
  const book = kind === 'book' || kind === 'studio';
  const link = kind === 'book' ? `${o}/artist/${id}?book=1` : `${o}/${kind}/${id}`;
  const btnText = kind === 'book' ? `Book ${title}` : kind === 'studio' ? 'Book a session' : 'Get tickets';
  const codes = () => ({
    widget: `<div class="nightdrive-tickets" ${attrs()}></div>\n<script async src="${o}/embed.js"></script>`,
    iframe: `<iframe src="${src()}" title="${kind === 'show' ? 'Tickets' : kind === 'studio' ? 'Book a session' : kind === 'book' ? 'Booking' : 'Upcoming shows'} on Nightdrive" style="width:100%;max-width:640px;height:${kind === 'show' ? 160 : kind === 'studio' ? 380 : kind === 'book' ? 280 : 460}px;border:0" loading="lazy"></iframe>`,
    button: `<a href="${link}" target="_blank" rel="noopener" style="display:inline-block;padding:12px 22px;border-radius:999px;background:linear-gradient(90deg,#ff4fa3,#a875ff);color:#1a0e26;font:800 16px system-ui,sans-serif;text-decoration:none">${btnText}</a>`,
  });
  const d = modal(html`<div class="embedbox">
    <h2 class="h2 flush">${book ? 'Add booking to a website' : 'Add tickets to a website'}</h2>
    <p class="muted">${kind === 'show' ? `A ticket box for ${title} for your own site, a venue’s site or a blog` : kind === 'studio' ? `${title}’s rooms and rates with a Book button, for your own website or link in bio` : kind === 'book' ? `A booking box for ${title} with your starting rate and what you take, for your own website, link in bio or a press page` : `${title}’s upcoming shows, each with a ticket button, for your own site, a venue’s site or a blog`}. It stays up to date, and ${kind === 'studio' ? 'booking and payment' : kind === 'book' ? 'requests come to your Desk' : 'buying'} happens on Nightdrive.</p>
    <div class="row wrap">
      <label class="field sm"><span class="lbl">Look</span><select id="emTheme"><option value="dark">Dark</option><option value="light">Light</option></select></label>
      ${kind === 'artist' ? html`<label class="field sm"><span class="lbl">Shows to list</span><select id="emLimit">${[3, 6, 10, 20].map(n => html`<option ${n === 6 ? 'selected' : ''}>${n}</option>`)}</select></label>` : ''}
    </div>
    ${prettyHost() ? html`<iframe id="emPrev" class="emprev" title="Preview" src="${src()}"></iframe>` : ''}
    <div class="emcode"><div class="row between"><b>Widget</b><button class="linkish small" data-copy="widget">Copy code</button></div>
      <p class="hint">Works on most sites. Paste it where the box should go; it sizes itself.</p><textarea readonly rows="3" id="em-widget"></textarea></div>
    <div class="emcode"><div class="row between"><b>Plain iframe</b><button class="linkish small" data-copy="iframe">Copy code</button></div>
      <p class="hint">For builders that don’t allow scripts (Squarespace, Wix and Google Sites take an embed block).</p><textarea readonly rows="3" id="em-iframe"></textarea></div>
    <div class="emcode"><div class="row between"><b>Button only</b><button class="linkish small" data-copy="button">Copy code</button></div>
      <p class="hint">A ${btnText} button that opens ${kind === 'show' ? 'the show' : kind === 'book' ? 'the booking form' : 'your page'} on Nightdrive. Or just use the link: <a href="${link}" target="_blank" rel="noopener">${link}</a></p><textarea readonly rows="3" id="em-button"></textarea></div>
    <div class="row end"><button class="btn" data-close>Done</button></div></div>`, { wide: true });
  const draw = () => {
    const c = codes();
    for (const k of Object.keys(c)) d.querySelector(`#em-${k}`).value = c[k];
    const f = d.querySelector('#emPrev'); if (f && f.src !== src()) f.src = src();
  };
  d.querySelector('#emTheme').onchange = e => { opts.theme = e.target.value; draw(); };
  d.querySelector('#emLimit')?.addEventListener('change', e => { opts.limit = Number(e.target.value); draw(); });
  d.querySelectorAll('textarea').forEach(t => t.onfocus = () => t.select());
  d.querySelectorAll('[data-copy]').forEach(b => b.onclick = async () => { const t = d.querySelector(`#em-${b.dataset.copy}`); try { await navigator.clipboard.writeText(t.value); toast('Code copied. Paste it into your site.', 'good'); } catch { t.select(); } });
  // the preview sizes itself like it would on a site
  const onMsg = e => { const f = d.querySelector('#emPrev'); if (f && e.source === f.contentWindow && e.data?.nightdrive === 'size') f.style.height = `${Math.min(900, e.data.h)}px`; };
  addEventListener('message', onMsg); d.addEventListener('close', () => removeEventListener('message', onMsg));
  draw();
}
export function shareShow(s) {
  const when = new Date(toMs(s.startsAt)).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return shareQr({ url: showLink(s.id), qrUrl: `${showLink(s.id)}?ref=qr`, heading: 'Share this show', title: s.title, sub: `${when}${s.venue ? `, ${s.venue}` : ''}`, text: `${s.title}, ${when}`, file: 'show', embed: { kind: 'show', id: s.id }, more: [{ label: 'Make a flyer', run: () => import('./promo.js').then(m => m.open(s)) }],
    hint: 'Point a phone camera at the code to open the show. Put it on flyers, posters or a screen at the venue.' });
}
export function shareTour(t, dates = 0) {
  return shareQr({ url: appLink(`tour/${t.id}`), heading: 'Share this tour', title: t.name, sub: `${t.artistName || ''}${dates ? `${t.artistName ? ', ' : ''}${dates} date${dates === 1 ? '' : 's'}` : ''}`, text: `${t.name} on Nightdrive`, file: 'tour',
    hint: 'Point a phone camera at the code to see every date and get tickets.' });
}
export function shareGroup(g) {
  return shareQr({ url: appLink(`group/${g.id}`), heading: 'Share this group', title: g.name, sub: g.fullName || '', text: `${g.name} on Nightdrive`, file: 'group',
    hint: 'Point a phone camera at the code to open the group page and follow. Put it on flyers, merch tables or the screen at your events.' });
}
export function shareGiveaway(g) {
  const prize = g.kind === 'tickets' ? `${g.qtyEach > 1 ? `${g.qtyEach} tickets` : 'a ticket'} to ${g.showTitle}` : g.itemName;
  const closes = new Date(toMs(g.endsAt)).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return shareQr({ url: appLink(`giveaway/${g.id}`), heading: 'Share this giveaway', title: `Win ${prize}`, sub: `From ${g.hostName || 'the host'}. Entries close ${closes}.`,
    text: `Win ${prize} from ${g.hostName || 'Nightdrive'}. Enter free:`, file: 'giveaway',
    hint: 'Point a phone camera at the code to open the giveaway and enter. Put it in your story, on flyers or on the screen at a show.' });
}
export function shareStudio(s, id) {
  return shareQr({ url: appLink(`studio/${id}`), heading: 'Share this studio', title: s.name, sub: [s.address || s.city, s.hoursLine].filter(Boolean).join(', '), text: `Book a session at ${s.name}`, file: 'studio',
    hint: 'Point a phone camera at the code to see the rooms and book a session. Put it on the front desk, business cards or flyers.', embed: { kind: 'studio', id } });
}
// artists, DJs and event coordinators (artists/{uid}); media creators use kind 'media'
export function shareProfile(a, id) {
  const media = a.kind === 'media', co = a.kind === 'organizer';
  const what = media ? 'media creator' : co ? 'event coordinator' : a.kind === 'dj' ? 'DJ' : 'artist';
  return shareQr({ url: appLink(`${media ? 'media' : co ? 'coordinator' : 'artist'}/${id}`), heading: `Share this ${what}`, title: a.name, sub: [a.genre, a.hood || a.city].filter(Boolean).join(', '),
    text: `${a.name} on Nightdrive`, file: 'profile', embeds: media ? [] : co ? [{ kind: 'artist', id }] : [{ kind: 'artist', id }, { kind: 'book', id }],
    hint: media ? 'Point a phone camera at the code to see their work. Put it on business cards or your camera bag.'
      : `Point a phone camera at the code to open the page and follow. Put it on merch tables, flyers or the screen during ${co ? 'your events' : 'your set'}.` });
}
