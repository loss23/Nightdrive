// Fans and friends together: the hype wall on a show page, meetup plans with friends, and the friends feed.
import { html, $, $$, fmt, toast, busy, confirmBox, modal, avatar, timeAgo } from '../ui.js';
import { toMs } from '../logic.js';
import { field, empty } from './parts.js';
import { acceptedIds } from './friends.js';

const REACTS = [['fire', '🔥', 'Fire'], ['heart', '❤️', 'Love'], ['hands', '🙌', 'Hype'], ['lol', '😂', 'Funny']];
const localInput = ms => { if (!ms) return ''; const d = new Date(ms); return new Date(d - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 16); };
const fromLocal = v => v ? new Date(v).getTime() || null : null;

// ---------- hype wall ----------
// Ticket holders and the host post short messages before and during the night; anyone signed in reacts.
export async function hypeWall(ctx, box, show, { canPost = false, own = false } = {}) {
  if (!box) return;
  let posts = await ctx.api.hypeFor(show.id).catch(() => []);
  if (ctx.stale()) return;
  const start = toMs(show.startsAt), open = show.status !== 'cancelled' && Date.now() < start + 12 * 3600e3;
  const me = ctx.user?.uid, SHOWN = 12;
  let all = false;
  const paint = () => {
    if (!posts.length && !(open && (canPost || own))) { box.innerHTML = ''; return; }
    const list = all ? posts : posts.slice(0, SHOWN);
    box.innerHTML = String(html`<div class="hype"><div class="row between wrap"><h2 class="h2 flush">Hype wall</h2>${posts.length ? html`<span class="small muted">${posts.length} post${posts.length === 1 ? '' : 's'}</span>` : ''}</div>
      ${open && (canPost || own) ? html`<form class="hypeform" id="hypeF"><label class="sr" for="hypeT">Post to everyone going</label>
        <input id="hypeT" name="t" maxlength="200" autocomplete="off" placeholder="${own ? 'Say something to everyone coming' : Date.now() < start ? 'Who else is coming? What do you want to hear?' : 'How’s it going in there?'}">
        <button class="btn sm">Post</button></form>
        <p class="hint">Everyone can see the wall. ${own ? 'You can delete any post.' : 'Be nice; the host can delete posts.'}</p>`
        : open && !ctx.user ? html`<p class="small muted">People with tickets can post here.</p>` : open ? html`<p class="small muted">Get a ticket to post on the wall. Anyone can react.</p>` : ''}
      ${posts.length ? html`<ul class="plain hypelist">${list.map(p => html`<li class="${p.host ? 'host' : ''}">
        <div class="hypehead">${avatar(p.name, '', 'sm')}<b>${p.name}</b>${p.host ? html`<span class="chip">Host</span>` : ''}<span class="small muted">${timeAgo(p.at)}</span>
          ${me && (p.uid === me || own) ? html`<button class="linkish small hypedel" data-hdel="${p.id}" aria-label="Delete ${p.name}’s post">Delete</button>` : ''}</div>
        <p class="hypetext" data-noi18n>${p.text}</p>
        <div class="reacts" role="group" aria-label="Reactions">${REACTS.map(([k, e, label]) => { const n = (p.reacts?.[k] || []).length, on = !!me && (p.reacts?.[k] || []).includes(me);
          return html`<button class="react ${on ? 'on' : ''}" data-hid="${p.id}" data-r="${k}" aria-pressed="${on}" aria-label="${label}${n ? `, ${n}` : ''}"><span aria-hidden="true">${e}</span>${n ? html`<span>${n}</span>` : ''}</button>`; })}</div></li>`)}</ul>
        ${posts.length > SHOWN && !all ? html`<button class="btn ghost sm" id="hypeMore">Show all ${posts.length}</button>` : ''}`
        : html`<p class="muted">Nothing yet. Start it off.</p>`}</div>`);
    $('#hypeMore', box)?.addEventListener('click', () => { all = true; paint(); });
    $('#hypeF', box)?.addEventListener('submit', e => {
      e.preventDefault();
      const t = e.target.t.value.trim();
      if (!t) return;
      busy(e.submitter, async () => {
        const r = await ctx.api.postHype(show.id, t);
        posts.unshift({ id: r.id, showId: show.id, uid: me, name: ctx.user.name || 'You', host: own, text: t, reacts: {}, at: Date.now() });
        paint(); toast('Posted.', 'good');
      });
    });
    $$('.react', box).forEach(b => b.onclick = () => {
      if (!ctx.requireUser()) return;
      const p = posts.find(x => x.id === b.dataset.hid), k = b.dataset.r, list = p.reacts?.[k] || [], on = list.includes(me);
      p.reacts = { ...(p.reacts || {}), [k]: on ? list.filter(u => u !== me) : [...list, me] }; paint();
      ctx.api.reactHype(p.id, k).catch(err => { p.reacts[k] = list; paint(); toast(err.message, 'bad'); });
    });
    $$('[data-hdel]', box).forEach(b => b.onclick = async () => {
      if (!await confirmBox('Delete this post?', 'Delete', true)) return;
      busy(b, async () => { await ctx.api.deleteHype(b.dataset.hdel); posts = posts.filter(p => p.id !== b.dataset.hdel); paint(); });
    });
  };
  paint();
}

// ---------- meetup plans ----------
const planWhen = p => p.meetAt ? `${fmt.date(p.meetAt)}, ${fmt.time(p.meetAt)}` : '';
async function friendList(ctx) {
  const me = ctx.user.uid, list = await ctx.api.friendships().catch(() => []);
  return list.filter(f => f.status === 'accepted').map(f => { const u = f.members.find(m => m !== me); return { uid: u, name: f.names?.[u] || 'Friend' }; }).sort((a, b) => a.name.localeCompare(b.name));
}
function planForm(ctx, show, friends, plan, done) {
  const taken = new Set([...(plan?.members || []), ...(plan?.invited || [])]);
  const pick = friends.filter(f => !taken.has(f.uid));
  const d = modal(html`<form class="form" id="planF"><h2 class="h2 flush">${plan ? 'Edit the plan' : 'Make a plan'}</h2>
    <p class="muted">${show.showTitle || show.title}, ${fmt.date(show.startsAt)}${show.venue ? ` at ${show.venue}` : ''}. Only the friends you invite can see it.</p>
    ${field('Where to meet', html`<input name="place" maxlength="80" value="${plan?.place || ''}" placeholder="Out front, or the taco place next door">`)}
    ${field('When', html`<input name="meetAt" type="datetime-local" value="${localInput(plan ? plan.meetAt : toMs(show.startsAt) - 3600e3)}">`)}
    ${field('Note', html`<input name="note" maxlength="200" value="${plan?.note || ''}" placeholder="First round’s on me">`)}
    ${pick.length ? html`<fieldset class="invpickf"><legend class="lbl">${plan ? 'Invite more friends' : 'Invite friends'}</legend><ul class="plain invpick">${pick.map(f => html`<li><label class="check"><input type="checkbox" name="to" value="${f.uid}">${avatar(f.name, '', 'sm')} ${f.name}</label></li>`)}</ul></fieldset>`
      : plan ? '' : html`<p class="alert">Add friends first. Share your friend link from My stuff, then come back.</p>`}
    <div class="row end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn" ${!plan && !pick.length ? 'disabled' : ''}>${plan ? 'Save' : 'Send the plan'}</button></div></form>`);
  $('#planF', d).onsubmit = e => {
    e.preventDefault();
    const f = e.target, invite = $$('[name=to]:checked', f).map(x => x.value);
    if (!plan && !invite.length) { toast('Pick at least one friend.', 'bad'); return; }
    busy(e.submitter, async () => {
      const data = { place: f.place.value, note: f.note.value, meetAt: fromLocal(f.meetAt.value), ...(invite.length ? { invite } : {}) };
      const r = plan ? await ctx.api.updatePlan({ id: plan.id, ...data }) : await ctx.api.createPlan({ showId: show.id, ...data });
      d.close(); toast(plan ? 'Plan saved.' : `Plan sent to ${invite.length} friend${invite.length === 1 ? '' : 's'}.`, 'good');
      done(plan ? plan.id : r.id);
    });
  };
}

// Show page: my plans for this show, invites to answer, and a button to start one.
export async function plansBox(ctx, box, show, { hasTickets = false } = {}) {
  if (!box || !ctx.user) return;
  const past = toMs(show.startsAt) < Date.now() - 3 * 3600e3;
  const [plans, fl] = await Promise.all([ctx.api.myPlans().catch(() => []), ctx.api.friendships().catch(() => [])]);
  const mine = plans.filter(p => p.showId === show.id), friends = acceptedIds(fl, ctx.user.uid).length;
  if (past || show.status === 'cancelled' || (!mine.length && !(hasTickets && friends))) { box.innerHTML = ''; return; }
  const me = ctx.user.uid;
  box.innerHTML = String(html`<section class="plansbox"><div class="row between wrap"><div><h3 class="rideh">Plans with friends</h3>
      <p class="small muted">Pick a spot to meet and see who’s in. Only the friends you invite see it.</p></div>
      ${hasTickets && friends ? html`<button class="btn ghost sm" id="planNew">Make a plan</button>` : ''}</div>
    ${mine.length ? html`<ul class="plain planlist">${mine.map(p => { const inv = !p.members.includes(me); return html`<li class="${inv ? 'inv' : ''}">
      <a href="#/plan/${p.id}" class="planlink"><b>${inv ? `${p.ownerName} invited you` : p.place || 'Your plan'}</b>
        <span class="small muted">${[p.place && inv ? p.place : '', planWhen(p), `${p.members.length} in`].filter(Boolean).join(', ')}</span></a>
      ${inv ? html`<span class="row"><button class="btn sm" data-pjoin="${p.id}">I’m in</button><button class="btn ghost sm" data-ppass="${p.id}">Pass</button></span>` : html`<a class="btn ghost sm" href="#/plan/${p.id}">Open</a>`}</li>`; })}</ul>` : ''}</section>`);
  const reload = () => plansBox(ctx, box, show, { hasTickets });
  $('#planNew', box)?.addEventListener('click', e => busy(e.currentTarget, async () => planForm(ctx, show, await friendList(ctx), null, id => ctx.go(`#/plan/${id}`))));
  $$('[data-pjoin]', box).forEach(b => b.onclick = () => busy(b, async () => { await ctx.api.answerPlan(b.dataset.pjoin, true); toast('You’re in.', 'good'); ctx.go(`#/plan/${b.dataset.pjoin}`); }));
  $$('[data-ppass]', box).forEach(b => b.onclick = () => busy(b, async () => { await ctx.api.answerPlan(b.dataset.ppass, false); reload(); }));
}

// #/plan/:id: the plan, who's in, and the chat.
let planTimer = null;
export async function planPage(ctx, params, id) {
  clearInterval(planTimer);
  if (!ctx.user) { ctx.main.innerHTML = String(html`<section class="page narrow"><h1 class="poster tight">A plan with friends</h1><p class="lede">Sign in to see it.</p><button class="btn" id="si">Sign in</button></section>`); $('#si').onclick = () => { sessionStorage.setItem('bl_after', location.hash); ctx.go('#/signin'); }; return; }
  const p = await ctx.api.getPlan(id);
  if (ctx.stale()) return;
  if (!p) { ctx.main.innerHTML = String(html`<section class="page narrow"><h1 class="poster tight">Plan not found</h1>${empty('This plan ended, or you left it.', html`<a class="btn" href="#/me?tab=friends">Your friends</a>`)}</section>`); return; }
  const me = ctx.user.uid, member = p.members.includes(me), owner = p.ownerId === me;
  const msgs = member ? await ctx.api.planMsgs(id).catch(() => []) : [];
  if (ctx.stale()) return;
  const name = u => u === me ? 'You' : p.names?.[u] || 'Friend';
  ctx.main.innerHTML = String(html`<section class="page narrow planpage">
    <p class="lbl"><a href="#/show/${p.showId}">${p.showTitle}</a>, ${fmt.date(p.startsAt)}${p.venue ? ` at ${p.venue}` : ''}</p>
    <h1 class="poster tight">${p.place || 'Meet up'}</h1>
    <dl class="planfacts">${p.meetAt ? html`<div><dt>When</dt><dd>${planWhen(p)}</dd></div>` : ''}<div><dt>Show starts</dt><dd>${fmt.time(p.startsAt)}</dd></div>${p.note ? html`<div><dt>Note</dt><dd>${p.note}</dd></div>` : ''}</dl>
    <div class="planwho"><p class="lbl">In (${p.members.length})</p><ul class="plain avrow">${p.members.map(u => html`<li>${avatar(name(u), '', 'sm')} ${name(u)}${u === p.ownerId ? html` <span class="small muted">made the plan</span>` : ''}</li>`)}</ul>
      ${p.invited.length ? html`<p class="lbl">Invited</p><ul class="plain avrow muted">${p.invited.map(u => html`<li>${avatar(name(u), '', 'sm')} ${name(u)}</li>`)}</ul>` : ''}</div>
    <div class="row wrap">${member ? html`${owner ? html`<button class="btn ghost sm" id="pEdit">Edit or invite more</button>` : ''}<button class="btn ghost sm" id="pLeave">Leave the plan</button>`
      : html`<button class="btn" id="pJoin">I’m in</button><button class="btn ghost" id="pPass">Pass</button>`}<a class="btn ghost sm" href="#/show/${p.showId}">See the show</a></div>
    ${member ? html`<section class="planchat" aria-label="Chat"><h2 class="h2">Chat</h2>
      <ol class="plain msgs" id="msgs" aria-live="polite">${msgs.length ? msgs.map(m => html`<li class="${m.uid === me ? 'me' : ''}"><span class="small muted">${name(m.uid)}, ${timeAgo(m.at)}</span><p>${m.text}</p></li>`) : html`<li class="small muted none">Say hi. Only people in the plan see this.</li>`}</ol>
      <form class="chatform" id="chatF"><label class="sr" for="chatT">Message</label><input id="chatT" name="t" maxlength="500" autocomplete="off" placeholder="Running 10 late"><button class="btn sm">Send</button></form></section>`
      : html`<p class="muted">Join to see the chat.</p>`}
  </section>`);
  const reload = () => ctx.go(`#/plan/${id}?r=${Date.now()}`);
  $('#pJoin')?.addEventListener('click', e => busy(e.currentTarget, async () => { await ctx.api.answerPlan(id, true); toast('You’re in.', 'good'); reload(); }));
  $('#pPass')?.addEventListener('click', e => busy(e.currentTarget, async () => { await ctx.api.answerPlan(id, false); toast('Passed.'); ctx.go(`#/show/${p.showId}`); }));
  $('#pLeave')?.addEventListener('click', async e => { if (!await confirmBox(p.members.length === 1 ? 'Leave and end this plan? Its chat is deleted.' : 'Leave this plan?', 'Leave', true)) return; busy(e.target, async () => { await ctx.api.answerPlan(id, false); toast('You left the plan.'); ctx.go(`#/show/${p.showId}`); }); });
  $('#pEdit')?.addEventListener('click', e => busy(e.currentTarget, async () => planForm(ctx, { id: p.showId, showTitle: p.showTitle, startsAt: p.startsAt, venue: p.venue }, await friendList(ctx), p, reload)));
  const list = $('#msgs'), scroll = () => { if (list) list.scrollTop = list.scrollHeight; };
  scroll();
  let count = msgs.length;
  const refresh = async () => {
    if (!document.body.contains(list)) { clearInterval(planTimer); return; }
    const m = await ctx.api.planMsgs(id).catch(() => null);
    if (!m || m.length === count) return;
    count = m.length;
    list.innerHTML = String(html`${m.map(x => html`<li class="${x.uid === me ? 'me' : ''}"><span class="small muted">${name(x.uid)}, ${timeAgo(x.at)}</span><p>${x.text}</p></li>`)}`);
    scroll();
  };
  if (member) planTimer = setInterval(refresh, 8000);
  $('#chatF')?.addEventListener('submit', e => {
    e.preventDefault();
    const t = e.target.t.value.trim();
    if (!t) return;
    busy(e.submitter, async () => { await ctx.api.planMsg(id, t); e.target.t.value = ''; await refresh(); });
  });
}

// My stuff → Friends: upcoming plans and invites
export function plansSection(plans, me) {
  const soon = plans.filter(p => p.startsAt > Date.now() - 3 * 3600e3);
  if (!soon.length) return '';
  return html`<section><h2 class="h2">Plans</h2><ul class="plain planlist">${soon.map(p => { const inv = !p.members.includes(me); return html`<li class="${inv ? 'inv' : ''}">
    <a href="#/plan/${p.id}" class="planlink"><b>${p.showTitle}</b><span class="small muted">${inv ? `${p.ownerName} invited you. ` : ''}${[p.place, planWhen(p) || fmt.date(p.startsAt), `${p.members.length} in`].filter(Boolean).join(', ')}</span>
    ${p.lastMsg && !inv ? html`<span class="small">${p.lastMsg}</span>` : ''}</a><a class="btn ${inv ? '' : 'ghost'} sm" href="#/plan/${p.id}">${inv ? 'Answer' : 'Open'}</a></li>`; })}</ul></section>`;
}

// ---------- friends feed ----------
// Built from things friends already share: going and interested markers (friends only), plus their public
// reviews, approved pictures and hype posts.
export async function feedSection(ctx, ids, going) {
  if (!ids.length) return '';
  const f = await ctx.api.friendsFeed(ids).catch(() => ({ reviews: [], photos: [], hype: [] }));
  const now = Date.now(), items = [];
  for (const g of going) {
    const past = toMs(g.startsAt) < now - 6 * 3600e3;
    if (g.status === 'interested' && past) continue;
    items.push({ at: g.at || 0, name: g.name, showId: g.showId, what: past ? html`went to <a href="#/show/${g.showId}">${g.showTitle}</a>` : g.status === 'interested' ? html`is interested in <a href="#/show/${g.showId}">${g.showTitle}</a>` : html`is going to <a href="#/show/${g.showId}">${g.showTitle}</a>`, sub: past ? '' : fmt.date(g.startsAt), when: past ? toMs(g.startsAt) : g.at });
  }
  for (const r of f.reviews) items.push({ at: r.at, name: r.name, what: html`rated <a href="#/show/${r.showId}?review=1">${r.showTitle}</a> <span class="stars" aria-label="${r.rating} out of 5 stars">${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}</span>`, quote: r.text });
  const photos = f.photos.sort((a, b) => toMs(b.at) - toMs(a.at)).slice(0, 8);
  for (const p of photos) items.push({ at: toMs(p.at), name: p.fanName, what: html`added a picture from <a href="#/show/${p.showId}?pics=1">${p.showTitle || 'a show'}</a>`, img: p.photo });
  for (const h of f.hype) items.push({ at: h.at, name: h.name, what: html`posted on the <a href="#/show/${h.showId}">${h.showTitle}</a> hype wall`, quote: h.text });
  const list = items.map(i => ({ ...i, when: i.when || i.at })).filter(i => i.when && i.when <= now + 60e3).sort((a, b) => b.when - a.when).slice(0, 25);
  return html`<section><h2 class="h2">What your friends are up to</h2>${list.length ? html`<ul class="plain feed">${list.map(i => html`<li>${avatar(i.name || 'Friend', '', 'sm')}
    <div class="feedbody"><p><b>${i.name || 'A friend'}</b> ${i.what}</p>${i.quote ? html`<p class="feedquote">${i.quote.length > 160 ? i.quote.slice(0, 157) + '…' : i.quote}</p>` : ''}
      ${i.img ? html`<img class="feedimg" src="${i.img}" alt="" loading="lazy">` : ''}<span class="small muted">${i.sub ? `${i.sub}. ` : ''}${timeAgo(i.when)}</span></div></li>`)}</ul>`
    : html`<p class="muted">Nothing yet. When friends mark shows as going, post on a hype wall, add pictures or write reviews, it shows up here.</p>`}</section>`;
}
