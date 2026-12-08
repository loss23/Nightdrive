// Public group page, e.g. #/group/rmp: who's in it and their upcoming shows.
import * as cal from './calendar.js';
import { html, $, avatar, busy, toast, confirmBox } from '../ui.js';
import { toMs, isAnnounced } from '../logic.js';
import { stubList, empty, verifiedMark, shareGroup } from './parts.js';
import { giveawayCards } from './giveaways.js';
import { profileReviews } from './reviews.js';
import { merchSection, wireMerch } from './people.js';
import { isGroupAdmin } from './groupmanage.js';


// #/groups: every group
export async function list(ctx) {
  const groups = ctx.groups.filter(g => !g.hidden);
  const [counts, creators] = await Promise.all([Promise.all(groups.map(g => ctx.api.groupMembers(g.id).then(m => m.length).catch(() => null))), ctx.api.listCreators().catch(() => [])]);
  if (ctx.stale()) return;
  const media = new Set(creators.filter(c => c.groupId).map(c => c.groupId));
  ctx.main.innerHTML = String(html`<section class="page">
    <div class="deskhead"><h1 class="poster tight">Groups</h1>${ctx.artist && ctx.artist.kind !== 'organizer' ? html`<a class="btn ghost" href="#/groups/new">Start a group</a>` : ''}</div>
    <p class="lede">Crews, labels and collectives on Nightdrive. Follow one to see all of its shows.</p>
    ${groups.length ? html`<ul class="groupdir">${groups.map((g, i) => { const color = /^#[0-9a-f]{3,8}$/i.test(g.color || '') ? g.color : '#a875ff'; return html`<li><a class="card grouprow" href="#/group/${g.id}" style="--gc:${color}">
        ${g.logoURL ? html`<img class="glogo" src="${g.logoURL}" alt="">` : html`<span class="glogo dot"></span>`}
        <span class="gtext"><b>${g.name}</b>${g.fullName ? html`<span class="muted">${g.fullName}</span>` : ''}
          ${g.description ? html`<span class="small">${g.description.length > 140 ? g.description.slice(0, 137).trimEnd() + '…' : g.description}</span>` : ''}
          <span class="small muted">${counts[i] != null ? `${counts[i]} artist${counts[i] === 1 ? '' : 's'}` : ''}${media.has(g.id) ? ', offers media services' : ''}</span></span></a></li>`; })}</ul>`
      : empty('No groups yet.', ctx.artist && ctx.artist.kind !== 'organizer' ? html`<a class="btn" href="#/groups/new">Start one</a>` : '')}
  </section>`);
}

export async function page(ctx, params, id) {
  const g = await ctx.api.getGroup(id);
  if (!g) throw new Error('This group doesn’t exist.');
  const [members, merch, fans, follows, mediaProfile] = await Promise.all([ctx.api.groupMembers(id), ctx.api.groupMerch(id).catch(() => []),
    ctx.api.groupFollowerCount(id).catch(() => 0), ctx.user ? ctx.api.myFollows().catch(() => []) : [], ctx.api.getCreator(`g_${id}`).catch(() => null)]);
  let following = follows.some(f => f.groupId === id);
  const forSale = merch.filter(m => m.active !== false);
  const shop = g.shopify?.domain && g.shopify?.token ? g.shopify : null;
  const member = !!ctx.artist && (ctx.artist.groups || []).includes(id);
  const own = await ctx.api.showsByGroup(id).catch(() => []);
  const seen = new Set();
  const shows = [...own, ...(await Promise.all(members.map(m => ctx.api.showsByArtist(m.id)))).flat()].filter(s => !seen.has(s.id) && seen.add(s.id))
    .filter(s => isAnnounced(s) || s.artistId === ctx.user?.uid)
    .filter(s => toMs(s.startsAt) > Date.now() - 6 * 3600e3 && s.status !== 'cancelled').sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt));
  if (ctx.stale()) return;
  const safeColor = /^#[0-9a-f]{3,8}$/i.test(g.color || '') ? g.color : '#a875ff';
  ctx.main.innerHTML = String(html`<section class="page grouppage" style="--gc:${safeColor}">
    <header class="profile">
      ${g.logoURL ? html`<img class="glogo xl" src="${g.logoURL}" alt="${g.name} logo">` : html`<span class="glogo dot xl"></span>`}
      <div><h1 class="poster tight">${g.name}</h1>
        ${g.fullName ? html`<p class="muted">${g.fullName}</p>` : ''}
        <ul class="astats"><li><b id="gfans">${fans}</b> <span id="gfansL">fan${fans === 1 ? '' : 's'}</span></li><li><b>${members.length}</b> artist${members.length === 1 ? '' : 's'}</li><li><b>${shows.length}</b> upcoming show${shows.length === 1 ? '' : 's'}</li></ul>
        <div class="row"><button class="btn" id="gfollow" hidden></button><button class="btn ghost" id="gshare">Share</button>${mediaProfile && !mediaProfile.retired ? html`<a class="btn ghost" href="#/media/g_${id}">Media services</a>` : ''}${isGroupAdmin(ctx, g) ? html`<a class="btn ghost" href="#/group/${id}/manage">Manage</a>` : ''}${g.site ? html`<a class="btn ghost" href="${g.site.replace(/^https?:\/\/loss23\.github\.io\/RMPro\/?/i, 'https://remmed.io/')}" target="_blank" rel="noopener">Visit the ${g.name} site</a>` : ''}
          ${member && ctx.artist && g.ownerId !== ctx.user?.uid ? html`<button class="btn ghost" id="leaveG">Leave group</button>` : ''}</div>
      </div>
    </header>
    ${g.description ? html`<p class="prose">${g.description}</p>` : ''}
    <div id="gives" class="givestrip"></div>
    <h2 class="h2">Artists</h2>
    ${members.length ? html`<ul class="roster">${members.map(a => html`<li><a href="#/artist/${a.id}">${avatar(a.name, a.photoURL)}<span><b>${a.name}${verifiedMark(a)}</b><span class="muted">${[a.genre, a.hood || a.city].filter(Boolean).join(', ')}</span></span></a></li>`)}</ul>` : empty('No artists in this group yet.')}
    <div class="row between wrap"><h2 class="h2">Upcoming shows</h2><button class="linkish small" id="calFollow">Add their shows to my calendar</button></div>
    ${shows.length ? stubList(shows) : empty('No upcoming shows from this group.')}
    ${forSale.length && !g.payoutsReady ? html`<p class="note">${g.name} merch on Nightdrive goes on sale once the group finishes setting up payouts.</p>` : ''}
    ${merchSection({ items: forSale, shop, own: member || ctx.isAdmin,
      ownHint: html`${member ? html`<a class="btn" href="#/dash?tab=merch&new=1">List merch for ${g.name}</a>` : ''}${ctx.isAdmin ? html`<a class="btn ghost" href="#/admin?tab=groups&edit=${id}">Connect a Shopify store</a>` : ''}` })}
    <section class="reviewsbox" id="reviews" aria-label="Reviews"></section>
  </section>`);
  wireMerch(ctx, { items: forSale, shop, name: g.name });
  $('#gshare').onclick = () => shareGroup({ ...g, id });
  $('#calFollow')?.addEventListener('click', () => cal.follow('group', id, g.name));
  giveawayCards(ctx, $('#gives'), { showIds: shows.filter(s => s.hostGroup === id).map(s => s.id) });
  profileReviews(ctx, $('#reviews'), id, 'hostGroup');
  // fans follow groups like artists; group shows then show up for them
  const fb = $('#gfollow');
  const drawFollow = () => { fb.hidden = false; fb.textContent = following ? 'Following' : `Follow ${g.name}`; fb.classList.toggle('ghost', following); fb.setAttribute('aria-pressed', String(following)); };
  drawFollow();
  fb.onclick = () => {
    if (!ctx.requireUser()) return;
    busy(fb, async () => {
      if (following) await ctx.api.unfollowGroup(id); else await ctx.api.followGroup(g);
      following = !following;
      const n = await ctx.api.groupFollowerCount(id);
      $('#gfans').textContent = n; $('#gfansL').textContent = n === 1 ? 'fan' : 'fans';
      if (following) toast(`You’ll see ${g.name} shows in My stuff and on the home page.`, 'good');
    }).then(drawFollow);
  };
  $('#leaveG')?.addEventListener('click', async e => {
    if (!await confirmBox(`Leave ${g.name}? Your shows stop showing on the group page.`, 'Leave group', true)) return;
    busy(e.target, async () => {
      if ((g.admins || []).includes(ctx.user.uid)) await ctx.api.setGroupAdmins(id, g.admins.filter(x => x !== ctx.user.uid));
      await ctx.api.leaveGroup(id); await ctx.refresh(); toast(`You left ${g.name}.`); ctx.go(`#/group/${id}?r=${Date.now()}`);
    });
  });
}
