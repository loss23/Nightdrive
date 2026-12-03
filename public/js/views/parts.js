// Pieces shared across views.
import { html, fmt, money, toast, busy, $ } from '../ui.js';
import { toMs } from '../logic.js';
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
export const hostHref = s => s.hostGroup ? `#/group/${s.hostGroup}` : `#/artist/${s.artistId}`;

export function stub(s, { dist = null, mine = false, hideArtist = false } = {}) {
  const left = s.capacity ? s.capacity - (s.sold || 0) : null;
  const status = s.status === 'cancelled' ? 'Cancelled' : left === 0 ? 'Sold out' : left != null && left <= Math.max(10, s.capacity * 0.1) ? `${left} left` : null;
  const past = toMs(s.startsAt) < Date.now() - 6 * 3600e3;
  return html`<a class="stub ${status === 'Sold out' || s.status === 'cancelled' || past ? 'dim' : ''}" href="#/show/${s.id}"><span class="sheen" aria-hidden="true"></span>
    <span class="tear" aria-hidden="true"><span class="tday">${fmt.day(s.startsAt)}</span><span class="tnum">${fmt.dnum(s.startsAt)}</span><span class="tmon">${fmt.mon(s.startsAt)}</span></span>
    <span class="sbody">
      ${hideArtist && !s.hostGroup ? '' : html`<span class="sartist">${hideArtist ? `Hosted by ${hostName(s)}` : hostName(s)}${s.hostGroup ? '' : rmpBadge(s.artistName)}</span>`}
      <span class="stitle">${s.title}</span>
      <span class="smeta">${fmt.time(s.startsAt)} at ${s.venue}${dist != null ? html`<span class="dist">${fmt.miles(dist)}</span>` : ''}</span>
      <span class="sfoot"><span class="price">${s.price ? money(s.price) : 'Free'}</span>${agesBadge(s.ages)}${status ? html`<span class="flag">${status}</span>` : ''}${mine ? html`<span class="flag ink">Your show</span>` : ''}${past ? html`<span class="flag">Past</span>` : ''}</span>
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

export const statusChip = st => html`<span class="chip ${st}">${{ confirmed: 'Confirmed', cancelled: 'Cancelled', held: 'Awaiting payment', expired: 'Expired', paid: 'Paid', shipped: 'Shipped', valid: 'Valid', used: 'Checked in', refunded: 'Refunded', completed: 'Done' }[st] || st}</span>`;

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
