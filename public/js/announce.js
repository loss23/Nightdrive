// Announcements from Nightdrive's admins: a banner across the site and an item in My stuff > Updates, for everyone,
// fans, hosts or one city. Banners can be closed; closed ones stay closed on this device.
import { html, $ } from './ui.js';

const GONE = 'nd_ann_closed';
const closed = () => { try { return new Set(JSON.parse(localStorage.getItem(GONE) || '[]')); } catch { return new Set(); } };
const isHost = ctx => !!(ctx.artist || ctx.studio || ctx.creator || ctx.venues?.length);
const myCity = ctx => { try { return (JSON.parse(localStorage.getItem('bl_loc'))?.city || ctx.profile?.city || '').toLowerCase(); } catch { return (ctx.profile?.city || '').toLowerCase(); } };
export function forMe(a, ctx) {
  if (a.aud === 'fans') return !!ctx.user && !isHost(ctx);
  if (a.aud === 'hosts') return isHost(ctx);
  if (a.aud === 'city') return !!a.city && myCity(ctx).split(',')[0].trim() === a.city.toLowerCase();
  return true;
}
let cache = null;
export async function list(ctx) {
  if (!cache || cache.at < Date.now() - 5 * 60e3) cache = { at: Date.now(), list: await ctx.api.announcements().catch(() => []) };
  return cache.list.filter(a => forMe(a, ctx));
}
// as Updates entries (same shape as messages from artists)
export async function asUpdates(ctx) {
  return (await list(ctx)).filter(a => !a.off || a.at > Date.now() - 30 * 86400e3)
    .map(a => ({ id: `ann_${a.id}`, title: a.title, body: a.body, at: a.at, fromName: 'Nightdrive', fromNightdrive: true, link: a.link || '' }));
}
const href = l => !l ? '' : l.startsWith('/#/') ? l.slice(1) : l;
export async function renderBar(ctx) {
  const bar = $('#ann-bar');
  if (!bar) return;
  const gone = closed();
  const a = (await list(ctx)).find(x => x.banner && !x.off && x.until > Date.now() && !gone.has(x.id));
  if (!a) { bar.hidden = true; bar.innerHTML = ''; return; }
  bar.hidden = false;
  bar.innerHTML = String(html`<div class="annbar" role="region" aria-label="Announcement"><span class="ann-txt"><b>${a.title}</b>${a.body ? html` <span class="ann-body">${a.body}</span>` : ''}</span>
    ${a.link ? html`<a class="btn sm" href="${href(a.link)}" ${a.link.startsWith('https') ? 'target="_blank" rel="noopener"' : ''}>See more</a>` : ''}<button class="ann-x" type="button" aria-label="Close announcement">×</button></div>`);
  bar.querySelector('.ann-x').onclick = () => { gone.add(a.id); try { localStorage.setItem(GONE, JSON.stringify([...gone].slice(-50))); } catch {} bar.hidden = true; };
}
export const bust = () => { cache = null; };
