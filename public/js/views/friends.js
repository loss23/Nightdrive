// Friends: share your friend link (or its QR code); whoever opens it and accepts becomes your friend. You can
// also ask an artist from their page. Friends can see which shows you've marked as going (only friends).
import { html, $, $$, fmt, toast, busy, confirmBox, avatar, modal } from '../ui.js';
import { toMs } from '../logic.js';
import { empty, appLink } from './parts.js';
import { feedSection, plansSection } from './social.js';

export const friendLink = token => appLink(`friend/${token}`);
const other = (f, me) => f.members.find(m => m !== me);
const nameOf = (f, uid) => f.names?.[uid] || 'Nightdrive user';
export const acceptedIds = (list, me) => list.filter(f => f.status === 'accepted').map(f => other(f, me));

// keeps every "going" marker of mine visible to exactly my current friends
export async function syncGoing(ctx, friends) {
  const ids = acceptedIds(friends ?? await ctx.api.friendships(), ctx.user.uid).sort();
  const mine = await ctx.api.myGoing().catch(() => []);
  await Promise.all(mine.filter(g => [...(g.viewers || [])].sort().join() !== ids.join()).map(g => ctx.api.updateGoingViewers(g.id, ids).catch(() => {})));
  // rides I posted follow my friend list too
  const rides = await ctx.api.myRides().catch(() => []);
  await Promise.all(rides.filter(r => [...(r.viewers || [])].sort().join() !== ids.join()).map(r => ctx.api.updateRideViewers(r.id, ids).catch(() => {})));
  return ids;
}

async function shareFriendLink(ctx) {
  const token = await ctx.api.myFriendLink();
  const url = friendLink(token);
  const { qrSvg } = await import('../qr.js');
  const { modal, raw } = await import('../ui.js');
  const d = modal(html`<div class="sharebox"><h2 class="h2 flush">Add friends</h2>
    <p class="muted">Anyone who opens your link (or scans the code) and accepts becomes your friend. Send it only to people you know.</p>
    <div class="shareqr">${raw(qrSvg(url, { logo: true, label: 'Your friend code' }))}</div>
    <label class="field"><span class="lbl">Your friend link</span><input id="fl" readonly value="${url}"></label>
    <div class="row wrap"><button class="btn" id="flCopy">Copy link</button>${navigator.share ? html`<button class="btn ghost" id="flShare">Share</button>` : ''}<button class="btn ghost" data-close>Done</button></div></div>`);
  $('#flCopy', d).onclick = async () => { try { await navigator.clipboard.writeText(url); toast('Link copied.', 'good'); } catch { $('#fl', d).select(); } };
  $('#flShare', d)?.addEventListener('click', () => navigator.share({ title: 'Be my friend on Nightdrive', text: `${ctx.user.name || 'A friend'} wants to be friends on Nightdrive, so you can see which shows each other is going to.`, url }).catch(() => {}));
}

// My stuff → Friends
export async function friendsTab(ctx) {
  const me = ctx.user.uid;
  const [list, going, invAll, plans] = await Promise.all([ctx.api.friendships(), ctx.api.friendsGoingAll().catch(() => []), ctx.api.myInvites().catch(() => []), ctx.api.myPlans().catch(() => [])]);
  const feed = await feedSection(ctx, acceptedIds(list, me), going);
  const invites = invAll.filter(i => toMs(i.startsAt) > Date.now() - 6 * 3600e3);
  const friends = list.filter(f => f.status === 'accepted').sort((a, b) => nameOf(a, other(a, me)).localeCompare(nameOf(b, other(b, me))));
  const incoming = list.filter(f => f.status === 'pending' && f.from !== me), sent = list.filter(f => f.status === 'pending' && f.from === me);
  const now = Date.now();
  const soon = going.filter(g => toMs(g.startsAt) > now - 6 * 3600e3).sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt));
  const byShow = [];
  for (const g of soon) { let row = byShow.find(r => r.showId === g.showId); if (!row) byShow.push(row = { ...g, who: [] }); row.who.push(g.name || 'A friend'); }
  const nextFor = uid => soon.find(g => g.uid === uid);
  return {
    html: html`<div class="friends">
      <div class="card row between wrap friendcta"><span><b>Add friends</b><br><span class="small muted">Share your link or QR code. Friends see the shows you mark as going.</span></span><button class="btn" id="addFriends">Share my friend link</button></div>
      ${invites.length ? html`<section><h2 class="h2">Invites</h2><ul class="plain invlist">${invites.map(i => html`<li class="${i.status === 'new' ? 'new' : ''}">
        <span class="grow"><b>${i.fromName}</b> invited you to <a href="#/show/${i.showId}">${i.showTitle}</a><br><span class="small muted">${fmt.date(i.startsAt)}${i.venue ? ` at ${i.venue}` : ''}</span>${i.note ? html`<br><span class="small">“${i.note}”</span>` : ''}</span>
        <span class="row"><a class="btn sm" href="#/show/${i.showId}">See the show</a><button class="btn ghost sm" data-dismiss="${i.id}">Dismiss</button></span></li>`)}</ul></section>` : ''}
      ${incoming.length ? html`<section><h2 class="h2">Friend requests</h2><ul class="plain friendlist">${incoming.map(f => html`<li>${avatar(nameOf(f, f.from))}<span class="grow"><b>${nameOf(f, f.from)}</b><span class="small muted"> wants to be friends</span></span>
        <span class="row"><button class="btn sm" data-accept="${f.id}">Accept</button><button class="btn ghost sm" data-drop="${f.id}" data-what="decline">Decline</button></span></li>`)}</ul></section>` : ''}
      ${plansSection(plans, me)}
      ${feed}
      ${byShow.length ? html`<section><h2 class="h2">Friends going</h2><ul class="plain friendgoing">${byShow.map(r => html`<li><a href="#/show/${r.showId}"><b>${r.showTitle}</b></a><span class="small muted">${fmt.date(r.startsAt)}${r.venue ? ` at ${r.venue}` : ''}</span><span class="small">${r.who.slice(0, 3).join(', ')}${r.who.length > 3 ? ` and ${r.who.length - 3} more` : ''} ${r.who.length === 1 ? 'is' : 'are'} going</span></li>`)}</ul></section>` : ''}
      <section><h2 class="h2">Friends${friends.length ? ` (${friends.length})` : ''}</h2>
        ${friends.length ? html`<ul class="plain friendlist">${friends.map(f => { const u = other(f, me), n = nextFor(u); return html`<li>${avatar(nameOf(f, u))}<span class="grow"><b>${nameOf(f, u)}</b>${n ? html`<span class="small muted"> going to <a href="#/show/${n.showId}">${n.showTitle}</a>, ${fmt.date(n.startsAt)}</span>` : ''}</span>
          <button class="linkish small" data-drop="${f.id}" data-what="remove">Remove</button></li>`; })}</ul>`
        : empty('No friends yet. Share your friend link with people you go to shows with.')}</section>
      ${sent.length ? html`<section><h2 class="h2">Waiting for an answer</h2><ul class="plain friendlist">${sent.map(f => html`<li>${avatar(nameOf(f, other(f, me)))}<span class="grow">${nameOf(f, other(f, me))}</span><button class="linkish small" data-drop="${f.id}" data-what="cancel">Cancel</button></li>`)}</ul></section>` : ''}
    </div>`,
    wire(root) {
      const reload = () => ctx.go(`#/me?tab=friends&r=${Date.now()}`);
      $('#addFriends', root).onclick = e => busy(e.target, () => shareFriendLink(ctx));
      $$('[data-dismiss]', root).forEach(b => b.onclick = () => busy(b, async () => { await ctx.api.dismissInvite(b.dataset.dismiss); b.closest('li').remove(); }));
      $$('[data-accept]', root).forEach(b => b.onclick = () => busy(b, async () => {
        const f = list.find(x => x.id === b.dataset.accept);
        await ctx.api.acceptFriend(f.id, f.names || {});
        await syncGoing(ctx, list.map(x => x.id === f.id ? { ...x, status: 'accepted' } : x));
        toast(`You and ${nameOf(f, f.from)} are friends.`, 'good'); reload();
      }));
      $$('[data-drop]', root).forEach(b => b.onclick = async () => {
        const f = list.find(x => x.id === b.dataset.drop), n = nameOf(f, other(f, me)), what = b.dataset.what;
        if (what === 'remove' && !await confirmBox(`Remove ${n} as a friend? They won’t see your shows anymore.`, 'Remove', true)) return;
        busy(b, async () => { await ctx.api.removeFriend(f.id); await syncGoing(ctx, list.filter(x => x.id !== f.id)); toast(what === 'remove' ? `Removed ${n}.` : what === 'decline' ? 'Request declined.' : 'Request cancelled.'); reload(); });
      });
    },
  };
}

// #/friend/:token: someone opened a friend link.
export async function page(ctx, params, token) {
  const link = await ctx.api.getFriendLink(token);
  if (ctx.stale()) return;
  const box = body => { ctx.main.innerHTML = String(html`<section class="page narrow friendland">${body}</section>`); };
  if (!link) return box(html`<h1 class="poster tight">Friend link</h1>${empty('This friend link doesn’t work anymore. Ask for a new one.')}`);
  if (ctx.user?.uid === link.uid) return box(html`<h1 class="poster tight">That’s your link</h1><p class="lede">Send it to friends. When they open it and accept, you’re friends.</p><a class="btn" href="#/me?tab=friends">Your friends</a>`);
  const list = ctx.user ? await ctx.api.friendships() : [];
  const had = list.find(f => f.members.includes(link.uid));
  box(html`<div class="friendcard">${avatar(link.name, '', 'xl')}
    <h1 class="poster tight">${link.name}</h1>
    ${had?.status === 'accepted' ? html`<p class="lede">You’re already friends.</p><a class="btn" href="#/me?tab=friends">Your friends</a>`
      : html`<p class="lede">wants to be friends on Nightdrive.</p><p class="muted">Friends see which shows each other is going to. You can remove a friend any time.</p>
        <div class="row center"><button class="btn" id="acceptLink">${ctx.user ? 'Accept' : 'Sign in to accept'}</button><a class="btn ghost" href="#/">Not now</a></div>`}</div>`);
  $('#acceptLink')?.addEventListener('click', e => {
    if (!ctx.requireUser()) return;
    busy(e.target, async () => {
      if (had) await ctx.api.removeFriend(had.id).catch(() => {});
      await ctx.api.requestFriend(link.uid, link.name, token);
      await syncGoing(ctx).catch(() => {});
      toast(`You and ${link.name} are friends.`, 'good');
      ctx.go('#/me?tab=friends');
    });
  });
}

// Show page: which friends are going or interested, and a switch to tell friends I'm going.
const who = list => html`<b>${list.slice(0, 2).map(g => g.name).join(' and ')}</b>${list.length > 2 ? ` and ${list.length - 2} more` : ''}`;
export async function goingBox(ctx, box, show, hasTickets) {
  if (!box || !ctx.user) return;
  const [friends, list, mine] = await Promise.all([ctx.api.friendsGoing(show.id).catch(() => []), ctx.api.friendships().catch(() => []), ctx.api.myGoing().catch(() => [])]);
  const ids = acceptedIds(list, ctx.user.uid), my = mine.find(g => g.showId === show.id), on = !!my && my.status !== 'interested';
  const going = friends.filter(g => g.status !== 'interested'), keen = friends.filter(g => g.status === 'interested');
  const past = toMs(show.startsAt) < Date.now() - 6 * 3600e3;
  if (!friends.length && !(hasTickets && !past)) { box.innerHTML = ''; return; }
  box.innerHTML = String(html`<div class="goingbox">
    ${friends.length ? html`<p class="goingwho"><span class="avs">${friends.slice(0, 4).map(g => avatar(g.name, '', 'sm'))}</span><span>${going.length ? html`${who(going)} ${going.length === 1 ? 'is' : 'are'} going.` : ''}${going.length && keen.length ? ' ' : ''}${keen.length ? html`${who(keen)} ${keen.length === 1 ? 'is' : 'are'} interested.` : ''}</span></p>` : ''}
    ${past || !hasTickets ? '' : ids.length ? html`<label class="check sm"><input type="checkbox" id="goingOn" ${on ? 'checked' : ''}> Let my friends see I’m going</label>`
      : html`<p class="small muted"><a href="#/me?tab=friends">Add friends</a> to see who else is going.</p>`}
  </div>`);
  $('#goingOn', box)?.addEventListener('change', async e => {
    e.target.disabled = true;
    try { await ctx.api.setGoing(show, e.target.checked, ids, 'going'); toast(e.target.checked ? `${ids.length === 1 ? 'Your friend' : `Your ${ids.length} friends`} can see you’re going.` : 'Friends won’t see this show.', 'good'); }
    catch (err) { e.target.checked = !e.target.checked; toast(err.message, 'bad'); }
    e.target.disabled = false;
  });
}

// Show page: save a show as interested (a reminder when tickets run low or two days before; friends see it).
export async function interestedButton(ctx, el, show) {
  if (!el) return;
  const mine = ctx.user ? await ctx.api.myGoing().catch(() => []) : [];
  let on = mine.some(g => g.showId === show.id && g.status === 'interested');
  const paint = () => { el.innerHTML = String(html`<button class="btn ghost ${on ? 'on' : ''}" id="keenBtn" aria-pressed="${on}">${on ? '★ Interested' : '☆ Interested'}</button>`);
    $('#keenBtn', el).onclick = e => { if (!ctx.requireUser()) return; busy(e.currentTarget, async () => {
      const ids = acceptedIds(await ctx.api.friendships().catch(() => []), ctx.user.uid);
      await ctx.api.setGoing(show, !on, ids, 'interested'); on = !on; paint();
      toast(on ? 'Saved. We’ll remind you if tickets run low or the day gets close.' : 'Removed from your saved shows.', 'good');
    }); }; };
  paint();
}

// Artist pages: ask to be friends.
export async function friendButton(ctx, el, { uid, name }) {
  if (!el || !ctx.user || ctx.user.uid === uid) return;
  const list = await ctx.api.friendships().catch(() => []);
  const f = list.find(x => x.members.includes(uid));
  const paint = st => { el.innerHTML = String(st === 'accepted' ? html`<span class="btn ghost" aria-disabled="true">Friends</span>` : st === 'sent' ? html`<span class="btn ghost" aria-disabled="true">Friend request sent</span>` : st === 'incoming' ? html`<a class="btn ghost" href="#/me?tab=friends">Answer friend request</a>` : html`<button class="btn ghost" id="addFriend">Add friend</button>`); };
  paint(!f ? '' : f.status === 'accepted' ? 'accepted' : f.from === ctx.user.uid ? 'sent' : 'incoming');
  $('#addFriend', el)?.addEventListener('click', e => busy(e.target, async () => { await ctx.api.requestFriend(uid, name); toast(`Friend request sent to ${name}.`, 'good'); paint('sent'); }));
}

// Show page: invite friends. Friends already invited to this show are marked.
export async function inviteFriendsFlow(ctx, show) {
  if (!ctx.requireUser()) return;
  const me = ctx.user.uid;
  const [list, sent] = await Promise.all([ctx.api.friendships(), ctx.api.sentInvites(show.id).catch(() => [])]);
  const friends = list.filter(f => f.status === 'accepted').map(f => ({ uid: other(f, me), name: nameOf(f, other(f, me)) })).sort((a, b) => a.name.localeCompare(b.name));
  const already = new Set(sent.map(i => i.to));
  if (!friends.length) {
    modal(html`<h2 class="h2 flush">Invite friends</h2><p class="muted">You don’t have friends on Nightdrive yet. Share your friend link, and once they accept you can invite them to shows.</p>
      <div class="row end"><button class="btn ghost" data-close>Close</button><a class="btn" href="#/me?tab=friends">Add friends</a></div>`);
    return;
  }
  const d = modal(html`<form class="form invitef" id="invForm"><h2 class="h2 flush">Invite friends</h2>
    <p class="muted">${show.title}, ${fmt.date(show.startsAt)} at ${show.venue}. They get a notification and see it in Nightdrive.</p>
    <div class="row between"><span class="lbl">Friends</span><button type="button" class="linkish small" id="invAll">Select all</button></div>
    <ul class="plain invpick">${friends.map(f => html`<li><label class="check"><input type="checkbox" name="to" value="${f.uid}">${avatar(f.name, '', 'sm')} ${f.name}${already.has(f.uid) ? html` <span class="small muted">invited</span>` : ''}</label></li>`)}</ul>
    <label class="field"><span class="lbl">Note (optional)</span><input name="note" maxlength="200" placeholder="Come with us, we’re getting there at 8"></label>
    <div class="row end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn" id="invSend" disabled>Send invites</button></div></form>`);
  const f = $('#invForm', d), send = $('#invSend', d);
  const count = () => { const n = $$('[name=to]:checked', f).length; send.disabled = !n; send.textContent = n ? `Send ${n} invite${n > 1 ? 's' : ''}` : 'Send invites'; };
  f.addEventListener('change', count);
  $('#invAll', d).onclick = () => { const boxes = $$('[name=to]', f), all = boxes.every(b => b.checked); boxes.forEach(b => { b.checked = !all; }); count(); };
  f.onsubmit = e => { e.preventDefault(); busy(send, async () => {
    const r = await ctx.api.inviteFriends(show.id, $$('[name=to]:checked', f).map(b => b.value), f.note.value);
    d.close(); toast(`Invited ${r.sent} friend${r.sent === 1 ? '' : 's'}.`, 'good');
  }); };
}

// Show page: invites I got for this show.
export async function inviteBanner(ctx, box, show) {
  if (!box || !ctx.user) return;
  const mine = (await ctx.api.myInvites().catch(() => [])).filter(i => i.showId === show.id);
  if (!mine.length) return;
  const names = [...new Set(mine.map(i => i.fromName))];
  box.innerHTML = String(html`<div class="invbanner"><p><b>${names.slice(0, 2).join(' and ')}${names.length > 2 ? ` and ${names.length - 2} more` : ''}</b> invited you.</p>
    ${mine.filter(i => i.note).slice(0, 2).map(i => html`<p class="small">“${i.note}”${names.length > 1 ? html` <span class="muted">${i.fromName}</span>` : ''}</p>`)}</div>`);
  mine.filter(i => i.status === 'new').forEach(i => ctx.api.markInvite(i.id, 'seen').catch(() => {}));
}
