// Community: one place for everything that isn't a show, an artist or a studio.
import { html } from '../ui.js';
import { coordOnly } from './parts.js';

export const COMMUNITY_PATHS = ['/community', '/spotlight', '/groups', '/group', '/giveaways', '/giveaway', '/media', '/forum', '/post', '/openers', '/cities', '/city', '/venue'];

export async function page(ctx) {
  const co = coordOnly(ctx);
  const items = [
    ['#/spotlight', 'Spotlight', 'Pictures and reviews from shows that just happened.'],
    ['#/giveaways', 'Giveaways', ctx.openGives ? `${ctx.openGives} open now. Free to enter.` : 'Win tickets and merch. Free to enter.', ctx.openGives],
    ['#/groups', 'Groups', 'Crews, collectives and labels putting on shows together.'],
    ['#/media', 'Photographers and videographers', 'Book someone to shoot your show or make your video.'],
    ...(co ? [] : [['#/forum', 'Forum', 'Ask questions, find people to work with, talk shop.']]),
    ...(ctx.artist ? [['#/openers', 'Gigs', 'Opening slots that need filling, and artists looking for one.']] : []),
    ['#/cities', 'Cities and venues', 'Shows, venues and local scenes by city.'],
    ['#/perks', 'Local perks', 'Deals from places near the venues, for people with tickets.'],
  ];
  ctx.main.innerHTML = String(html`<section class="page">
    <h1 class="poster tight">Community</h1>
    <p class="lede">The people and places around the shows.</p>
    <ul class="hub">${items.map(([h, t, d, n]) => html`<li><a href="${h}"><b>${t}${n ? html`<span class="navdot gold">${n}</span>` : ''}</b><span class="muted">${d}</span></a></li>`)}</ul>
  </section>`);
}
