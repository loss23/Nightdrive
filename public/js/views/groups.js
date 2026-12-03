// Public group page, e.g. #/group/rmp: who's in it and their upcoming shows.
import { html, $, avatar } from '../ui.js';
import { toMs } from '../logic.js';
import { stubList, empty, verifiedMark } from './parts.js';
import { merchSection, wireMerch } from './people.js';

export async function page(ctx, params, id) {
  const g = await ctx.api.getGroup(id);
  if (!g) throw new Error('This group doesn’t exist.');
  const [members, merch] = await Promise.all([ctx.api.groupMembers(id), ctx.api.groupMerch(id).catch(() => [])]);
  const forSale = merch.filter(m => m.active !== false);
  const shop = g.shopify?.domain && g.shopify?.token ? g.shopify : null;
  const member = !!ctx.artist && (ctx.artist.groups || []).includes(id);
  const shows = (await Promise.all(members.map(m => ctx.api.showsByArtist(m.id)))).flat()
    .filter(s => toMs(s.startsAt) > Date.now() - 6 * 3600e3 && s.status !== 'cancelled').sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt));
  if (ctx.stale()) return;
  const safeColor = /^#[0-9a-f]{3,8}$/i.test(g.color || '') ? g.color : '#a875ff';
  ctx.main.innerHTML = String(html`<section class="page grouppage" style="--gc:${safeColor}">
    <header class="profile">
      ${g.logoURL ? html`<img class="glogo xl" src="${g.logoURL}" alt="${g.name} logo">` : html`<span class="glogo dot xl"></span>`}
      <div><h1 class="poster tight">${g.name}</h1>
        ${g.fullName ? html`<p class="muted">${g.fullName}</p>` : ''}
        <p class="counts">${members.length} artist${members.length === 1 ? '' : 's'}, ${shows.length} upcoming show${shows.length === 1 ? '' : 's'}</p>
        <div class="row">${g.site ? html`<a class="btn ghost" href="${g.site}" target="_blank" rel="noopener">Visit the ${g.name} site</a>` : ''}${ctx.isAdmin ? html`<a class="btn ghost" href="#/admin?tab=artists&group=${id}">Manage members</a>` : ''}</div>
      </div>
    </header>
    ${g.description ? html`<p class="prose">${g.description}</p>` : ''}
    <h2 class="h2">Artists</h2>
    ${members.length ? html`<ul class="roster">${members.map(a => html`<li><a href="#/artist/${a.id}">${avatar(a.name, a.photoURL)}<span><b>${a.name}${verifiedMark(a)}</b><span class="muted">${[a.genre, a.hood || a.city].filter(Boolean).join(', ')}</span></span></a></li>`)}</ul>` : empty('No artists in this group yet.')}
    <h2 class="h2">Upcoming shows</h2>
    ${shows.length ? stubList(shows) : empty('No upcoming shows from this group.')}
    ${merchSection({ items: forSale, shop, own: member || ctx.isAdmin,
      ownHint: html`${member ? html`<a class="btn" href="#/dash?tab=merch&new=1">List merch for ${g.name}</a>` : ''}${ctx.isAdmin ? html`<a class="btn ghost" href="#/admin?tab=groups&edit=${id}">Connect a Shopify store</a>` : ''}` })}
  </section>`);
  wireMerch(ctx, { items: forSale, shop, name: g.name });
}
