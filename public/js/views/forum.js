// Forum: artists and studios ask for and offer services (beats, features, mixing…) and talk shop.
import { html, $, $$, toast, busy, avatar, confirmBox, timeAgo, esc } from '../ui.js';
import { field, empty, groupBadges } from './parts.js';

export const TYPES = [['request', 'Looking for'], ['offer', 'Offering'], ['discussion', 'Talk']];
export const CATEGORIES = [
  ['beats', 'Beats'], ['features', 'Features and verses'], ['vocals', 'Hooks and vocals'], ['production', 'Production and co-writing'],
  ['mixing', 'Mixing and mastering'], ['studio', 'Studio time'], ['instruments', 'Session players'], ['visuals', 'Photo and video'],
  ['design', 'Cover art and design'], ['shows', 'Shows and booking'], ['other', 'Something else'],
];
const typeLabel = t => (TYPES.find(x => x[0] === t) || [, 'Post'])[1];
const catLabel = c => (CATEGORIES.find(x => x[0] === c) || [, 'Other'])[1];
const canPost = ctx => !!(ctx.artist || ctx.studio);
const authorHref = p => p.authorKind === 'studio' ? `#/studio/${p.authorId}` : `#/artist/${p.authorId}`;

export async function list(ctx, params) {
  if (!ctx.requireUser()) return;
  const posts = await ctx.api.listPosts();
  if (ctx.stale()) return;
  const st = { type: params.type || '', cat: params.cat || '', group: params.group || '', q: '', open: params.open === '1' };
  ctx.main.innerHTML = String(html`<section class="page">
    <div class="deskhead"><h1 class="poster tight">Forum</h1>
      ${canPost(ctx) ? html`<a class="btn" href="#/forum/new">New post</a>` : ''}</div>
    <p class="lede">Find beats, features, engineers and studio time, offer your own services, and talk shop with other artists.</p>
    ${canPost(ctx) ? '' : html`<p class="note">Reading is open to everyone signed in. To post or reply, <a href="#/welcome?add=artist">add an artist or studio profile</a>.</p>`}
    <div class="filters">
      <div class="seg" role="radiogroup" aria-label="Kind of post">
        ${[['', 'All'], ...TYPES].map(([k, l]) => html`<button role="radio" aria-checked="${st.type === k}" data-type="${k}">${l}</button>`)}
      </div>
      <select id="cat" aria-label="Category"><option value="">All categories</option>${CATEGORIES.map(([k, l]) => html`<option value="${k}" ${st.cat === k ? 'selected' : ''}>${l}</option>`)}</select>
      ${ctx.groups.length ? html`<select id="grp" aria-label="Group"><option value="">Everyone</option>${ctx.groups.map(g => html`<option value="${g.id}" ${st.group === g.id ? 'selected' : ''}>${g.name} only</option>`)}</select>` : ''}
      <input class="search" id="q" type="search" placeholder="Search posts" aria-label="Search posts">
      <label class="check"><input type="checkbox" id="open" ${st.open ? 'checked' : ''}> Open only</label>
    </div>
    <ul class="posts" id="posts"></ul>
  </section>`);
  const draw = () => {
    const q = st.q.toLowerCase();
    const hits = posts.filter(p => (!st.type || p.type === st.type) && (!st.cat || p.category === st.cat) && (!st.group || p.groupId === st.group)
      && (!st.open || p.status !== 'closed') && (!q || [p.title, p.body, p.authorName, p.budget].join(' ').toLowerCase().includes(q)))
      .sort((a, b) => (b.pinned === true) - (a.pinned === true));
    $('#posts').innerHTML = hits.length ? String(html`${hits.map(p => html`<li><a class="postcard ${p.status === 'closed' ? 'closed' : ''} ${p.pinned ? 'pinned' : ''} t-${p.type}" href="#/post/${p.id}">
        <span class="pc-top"><span class="ptype t-${p.type}">${typeLabel(p.type)}</span><span class="pcat">${catLabel(p.category)}</span>
          ${p.pinned ? html`<span class="chip vip">Pinned</span>` : ''}${p.status === 'closed' ? html`<span class="chip used">Done</span>` : ''}${p.groupId && ctx.groupMap[p.groupId] ? groupBadges([p.groupId]) : ''}</span>
        <b class="pc-title">${p.title}</b>
        <span class="pc-body">${String(p.body || '').slice(0, 180)}${String(p.body || '').length > 180 ? '…' : ''}</span>
        <span class="pc-meta"><span>${p.authorName || 'Someone'}</span><span>${timeAgo(p.createdAt)}</span>${p.budget ? html`<span class="budget">${p.budget}</span>` : ''}<span>${p.replyCount || 0} repl${(p.replyCount || 0) === 1 ? 'y' : 'ies'}</span></span>
      </a></li>`)}`)
      : String(empty(posts.length ? 'No posts match. Try another category or clear the search.' : 'No posts yet. Be the first to ask for a beat, a feature or a mix.', canPost(ctx) ? html`<a class="btn" href="#/forum/new">New post</a>` : ''));
  };
  $$('[data-type]').forEach(b => b.onclick = () => { st.type = b.dataset.type; $$('[data-type]').forEach(x => x.setAttribute('aria-checked', String(x === b))); draw(); });
  $('#cat').onchange = e => { st.cat = e.target.value; draw(); };
  $('#grp')?.addEventListener('change', e => { st.group = e.target.value; draw(); });
  $('#q').oninput = e => { st.q = e.target.value.trim(); draw(); };
  $('#open').onchange = e => { st.open = e.target.checked; draw(); };
  draw();
}

export async function compose(ctx, params) {
  if (!ctx.requireUser()) return;
  if (!canPost(ctx)) { ctx.go('#/welcome?add=artist'); return; }
  const p = params.edit ? await ctx.api.getPost(params.edit) : { type: params.type || 'request', category: params.cat || 'beats', status: 'open' };
  if (ctx.stale()) return;
  if (params.edit && (!p || p.authorId !== ctx.user.uid)) throw new Error('You can only edit your own posts.');
  const myGroups = (ctx.artist?.groups || []).filter(g => ctx.groupMap[g]);
  ctx.main.innerHTML = String(html`<section class="page narrow">
    <h1 class="poster tight">${p.id ? 'Edit post' : 'New post'}</h1>
    <form class="card form" id="postForm">
      <fieldset class="field"><legend class="lbl">What kind of post?</legend>
        <div class="typepick">${TYPES.map(([k, l]) => html`<label class="tp t-${k}"><input type="radio" name="type" value="${k}" ${p.type === k ? 'checked' : ''}><b>${l}</b><span>${k === 'request' ? 'You need something: a beat, a verse, a mix…' : k === 'offer' ? 'You’re offering a service or have something to sell.' : 'A question or conversation.'}</span></label>`)}</div>
      </fieldset>
      ${field('Category', html`<select name="category">${CATEGORIES.map(([k, l]) => html`<option value="${k}" ${p.category === k ? 'selected' : ''}>${l}</option>`)}</select>`)}
      ${field('Title', html`<input name="title" required maxlength="120" value="${p.title || ''}" placeholder="Looking for a hook singer for a summer single">`)}
      ${field('Details', html`<textarea name="body" required rows="7" maxlength="5000" placeholder="Genre, tempo, deadline, what you’ll send, what you need back…">${p.body || ''}</textarea>`)}
      <div class="grid2">
        ${field('Budget or price (optional)', html`<input name="budget" maxlength="60" value="${p.budget || ''}" placeholder="$100, trade, or open to offers">`)}
        ${field('Link (optional)', html`<input name="link" type="url" maxlength="300" value="${p.link || ''}" placeholder="Reference track, portfolio, beat pack">`)}
      </div>
      ${myGroups.length ? field('Who should see it?', html`<select name="groupId"><option value="">Everyone on Nightdrive</option>${myGroups.map(g => html`<option value="${g}" ${p.groupId === g ? 'selected' : ''}>Tag it for ${ctx.groupMap[g].name}</option>`)}</select>`, 'Tagged posts still show to everyone, and members can filter for them.') : ''}
      <div class="row end"><a class="btn ghost" href="${p.id ? `#/post/${p.id}` : '#/forum'}">Cancel</a><button class="btn">${p.id ? 'Save post' : 'Post it'}</button></div>
    </form>
  </section>`);
  $('#postForm').onsubmit = e => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const v = Object.fromEntries(new FormData(e.target));
      if (v.link && !/^https?:\/\//.test(v.link)) throw new Error('Links need to start with https://');
      const id = await ctx.api.savePost({ id: p.id, type: v.type, category: v.category, title: v.title.trim(), body: v.body.trim(), budget: v.budget.trim(), link: v.link.trim(),
        groupId: v.groupId || '', status: p.status || 'open', authorName: (ctx.artist?.name || ctx.studio?.name || ctx.user.name || '').slice(0, 80), authorKind: ctx.artist ? 'artist' : 'studio' });
      toast(p.id ? 'Post saved.' : 'Posted. You’ll see replies on the post.', 'good');
      ctx.go(`#/post/${id}`);
    });
  };
}

export async function post(ctx, params, id) {
  if (!ctx.requireUser()) return;
  const [p, replies] = await Promise.all([ctx.api.getPost(id), ctx.api.listReplies(id)]);
  if (ctx.stale()) return;
  if (!p) throw new Error('This post was deleted.');
  const mine = p.authorId === ctx.user.uid, admin = ctx.isAdmin;
  ctx.main.innerHTML = String(html`<section class="page narrow postpage">
    <a class="linkish back" href="#/forum">Back to the forum</a>
    <article class="card postfull t-${p.type}">
      <p class="pc-top"><span class="ptype t-${p.type}">${typeLabel(p.type)}</span><span class="pcat">${catLabel(p.category)}</span>
        ${p.pinned ? html`<span class="chip vip">Pinned</span>` : ''}${p.status === 'closed' ? html`<span class="chip used">Done</span>` : ''}${p.groupId && ctx.groupMap[p.groupId] ? groupBadges([p.groupId]) : ''}</p>
      <h1 class="h1">${p.title}</h1>
      <p class="byline">${avatar(p.authorName)}<a href="${authorHref(p)}">${p.authorName || 'Someone'}</a><span class="muted">${timeAgo(p.createdAt)}</span></p>
      <p class="prose">${p.body}</p>
      ${p.budget || p.link ? html`<dl class="facts">${p.budget ? html`<div><dt>Budget or price</dt><dd>${p.budget}</dd></div>` : ''}${p.link ? html`<div><dt>Link</dt><dd><a href="${p.link}" target="_blank" rel="noopener nofollow">${p.link.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60)}</a></dd></div>` : ''}</dl>` : ''}
      ${mine || admin ? html`<div class="row">
        ${mine ? html`<a class="btn ghost sm" href="#/forum/new?edit=${p.id}">Edit</a><button class="btn ghost sm" id="toggleDone">${p.status === 'closed' ? 'Reopen' : 'Mark as done'}</button>` : ''}
        ${admin ? html`<button class="btn ghost sm" id="pin">${p.pinned ? 'Unpin' : 'Pin to top'}</button>` : ''}
        <button class="btn danger sm" id="delPost">Delete post</button></div>` : ''}
    </article>
    <h2 class="h2">${replies.length} repl${replies.length === 1 ? 'y' : 'ies'}</h2>
    <ul class="replies">${replies.map(r => html`<li class="reply ${r.authorId === p.authorId ? 'op' : ''}">
      <p class="byline">${avatar(r.authorName)}<b>${r.authorName || 'Someone'}</b>${r.authorId === p.authorId ? html`<span class="chip">Poster</span>` : ''}<span class="muted">${timeAgo(r.at)}</span>
        ${r.authorId === ctx.user.uid || admin ? html`<button class="linkish" data-delr="${r.id}">Delete</button>` : ''}</p>
      <p class="prose">${r.body}</p></li>`)}</ul>
    ${canPost(ctx) ? html`<form class="card form" id="replyForm">
        ${field(p.type === 'request' && !mine ? 'Reply to offer your help' : 'Write a reply', html`<textarea name="body" required rows="4" maxlength="3000" placeholder="${p.type === 'request' && !mine ? 'Share what you can do, your price, and a link to your work.' : ''}"></textarea>`)}
        <div class="row end"><button class="btn">Reply</button></div></form>`
      : html`<p class="note">To reply, <a href="#/welcome?add=artist">add an artist or studio profile</a>.</p>`}
  </section>`);
  const reload = () => ctx.go(`#/post/${id}?keep=1`);
  $('#replyForm')?.addEventListener('submit', e => {
    e.preventDefault();
    busy(e.submitter, async () => {
      await ctx.api.addReply(id, e.target.body.value.trim(), (ctx.artist?.name || ctx.studio?.name || ctx.user.name || '').slice(0, 80));
      toast('Reply posted.', 'good'); reload();
    });
  });
  $('#toggleDone')?.addEventListener('click', e => busy(e.currentTarget, async () => {
    const { id: _, createdAt, replyCount, pinned, lastReplyAt, ...rest } = p;
    await ctx.api.savePost({ ...rest, id, status: p.status === 'closed' ? 'open' : 'closed' }); reload();
  }));
  $('#pin')?.addEventListener('click', e => busy(e.currentTarget, async () => { await ctx.api.setPostFlags(id, { pinned: !p.pinned, status: p.status || 'open' }); reload(); }));
  $('#delPost')?.addEventListener('click', async e => {
    if (!await confirmBox('Delete this post? Replies go with it.', 'Delete post', true)) return;
    busy(e.target, async () => { await ctx.api.deletePost(id); toast('Post deleted.'); ctx.go('#/forum'); });
  });
  $$('[data-delr]').forEach(b => b.onclick = async () => {
    if (!await confirmBox('Delete this reply?', 'Delete reply', true)) return;
    busy(b, async () => { await ctx.api.deleteReply(id, b.dataset.delr); reload(); });
  });
}
