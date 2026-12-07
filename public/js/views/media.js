// Media creators: photographers, videographers, content creators and designers who cover shows.
// Directory (#/media), profile page with portfolio and coverage requests (#/media/:id), and their desk (#/media-desk).
import { html, $, $$, fmt, toast, busy, avatar, modal, confirmBox, cityAutocomplete, placeFrom, timeAgo } from '../ui.js';
import { toMs, distanceMiles } from '../logic.js';
import { field, empty, tabs, photoInput, wirePhotos, shareProfile } from './parts.js';
import { photoDataUrl } from './discover.js';

export const SPECIALTIES = [['photo', 'Photography'], ['video', 'Video'], ['content', 'Social content'], ['design', 'Flyers and design']];
const specName = k => (SPECIALTIES.find(s => s[0] === k) || [k, k])[1];
const specList = c => (c.specialties || []).map(specName).join(', ');
const MAX_WORK = 12;
const REQ = { new: 'New', accepted: 'Accepted', declined: 'Declined', withdrawn: 'Withdrawn' };
const reqChip = st => html`<span class="chip req-${st}">${REQ[st] || st}</span>`;
const groupAdmin = (ctx, gid) => !!ctx.user && (ctx.isAdmin || (ctx.groupMap[gid]?.admins || []).includes(ctx.user.uid));
const editHref = (c, id, tab) => c.groupId ? `#/group/${c.groupId}/manage?tab=media` : `#/media-desk?tab=${tab}`;
const linkList = c => String(c.links || '').split(/[\s,]+/).filter(l => /^https?:\/\//.test(l)).map(l => { try { return new URL(l); } catch { return null; } }).filter(Boolean);

// ---------- directory ----------
export async function list(ctx, params) {
  const creators = await ctx.api.listCreators();
  if (ctx.stale()) return;
  let loc = null; try { loc = JSON.parse(localStorage.getItem('bl_loc')); } catch {}
  loc ||= ctx.profile?.lat != null ? ctx.profile : null;
  let pick = SPECIALTIES.some(s => s[0] === params.s) ? params.s : '';
  ctx.main.innerHTML = String(html`<section class="page">
    <div class="deskhead"><h1 class="poster tight">Media</h1>${ctx.creator ? html`<a class="btn ghost" href="#/media-desk">Media desk</a>` : ctx.user ? html`<a class="btn ghost" href="#/welcome?add=media">Make a media profile</a>` : ''}</div>
    <p class="lede">Photographers, videographers and content creators who shoot local shows. Look through their work and ask them to cover yours.</p>
    <div class="filters">
      <input class="search" id="q" type="search" placeholder="Search by name or city" aria-label="Search media creators">
      <div class="seg" role="radiogroup" aria-label="What they do">
        <button role="radio" aria-checked="${!pick}" data-sp="">Everyone</button>${SPECIALTIES.map(([k, l]) => html`<button role="radio" aria-checked="${pick === k}" data-sp="${k}">${l}</button>`)}
      </div>
    </div>
    <ul class="roster" id="roster"></ul>
  </section>`);
  const draw = () => {
    const q = $('#q').value.trim().toLowerCase();
    const hits = creators.filter(c => (!pick || (c.specialties || []).includes(pick)) && (!q || [c.name, c.city].join(' ').toLowerCase().includes(q)))
      .map(c => ({ c, d: distanceMiles(loc, c) }))
      .sort((a, b) => (b.c.available !== false) - (a.c.available !== false) || (a.d ?? 1e9) - (b.d ?? 1e9));
    $('#roster').innerHTML = hits.length ? String(html`${hits.map(({ c, d }) => html`<li><a href="#/media/${c.id}">${avatar(c.name, c.photoURL)}<span><b>${c.name}</b>
        <span class="muted">${[c.groupId ? 'Group' : '', specList(c), c.city, d != null ? fmt.miles(d) : ''].filter(Boolean).join(', ')}</span>${c.available === false ? html`<span class="small muted">Not taking requests right now</span>` : ''}</span></a></li>`)}`)
      : String(html`<li class="empty">${creators.length ? 'No one matches. Try another filter.' : 'No media creators have joined yet.'}</li>`);
  };
  $('#q').oninput = draw;
  $$('[data-sp]').forEach(b => b.onclick = () => { pick = b.dataset.sp; $$('[data-sp]').forEach(x => x.setAttribute('aria-checked', String(x === b))); draw(); });
  draw();
}

// ---------- profile page ----------
export async function creator(ctx, params, id) {
  const c = await ctx.api.getCreator(id);
  const own = ctx.user?.uid === id || (!!c?.groupId && groupAdmin(ctx, c.groupId));
  if (!c || (c.retired && !own) || (c.hidden && !ctx.isAdmin)) throw new Error('This media profile isn’t available.');
  const [work, mine] = await Promise.all([ctx.api.listCreatorWork(id), ctx.user && !own ? ctx.api.mediaRequestsFromMe(id).catch(() => []) : []]);
  if (ctx.stale()) return;
  const links = linkList(c);
  ctx.main.innerHTML = String(html`<section class="page artistpage">
    <header class="profile">
      ${avatar(c.name, c.photoURL, 'xl')}
      <div>
        <h1 class="poster tight">${c.name}</h1>
        <p class="ameta">${[specList(c) || 'Media creator', c.city].filter(Boolean).join(', ')}${c.groupId && ctx.groupMap[c.groupId] ? html` <a class="pill" href="#/group/${c.groupId}">Group: ${ctx.groupMap[c.groupId].name}</a>` : ''}</p>
        <p class="${c.available === false ? 'muted' : 'avail'}">${c.available === false ? 'Not taking requests right now' : 'Taking requests'}</p>
        <div class="row">${own ? html`<a class="btn" href="${editHref(c, id, 'profile')}">Edit profile</a><a class="btn ghost" href="${editHref(c, id, 'requests')}">Requests</a>`
          : c.available === false ? '' : html`<button class="btn" id="ask">Ask ${c.name} to cover a show</button>`}<button class="btn ghost" id="shareMe">Share</button></div>
      </div>
    </header>
    ${c.bio || links.length || c.rates ? html`<section class="about" aria-label="About ${c.name}">
      ${c.bio ? html`<p class="prose">${c.bio}</p>` : ''}
      ${c.rates ? html`<p><b>Rates:</b> ${c.rates}</p>` : ''}
      ${links.length ? html`<p class="links">${links.map(u => html`<a class="pill" href="${u.href}" target="_blank" rel="noopener">${u.hostname.replace(/^www\./, '')}</a>`)}</p>` : ''}
    </section>` : ''}
    <h2 class="h2">Work</h2>
    ${work.length ? html`<ul class="gal">${work.map((w, i) => html`<li><button class="gal-thumb" data-i="${i}" aria-label="Open picture ${i + 1} of ${work.length}"><img src="${w.photo}" alt="${w.caption || `Work by ${c.name}`}" loading="lazy" decoding="async"></button></li>`)}</ul>`
      : empty(own ? 'Add your best shots so people can see your style.' : 'No work posted yet.', own ? html`<a class="btn" href="${editHref(c, id, 'work')}">Add work</a>` : '')}
    ${mine.length ? html`<h2 class="h2">Your requests to ${c.name}</h2>
      <ul class="plain reqlist">${mine.map(r => html`<li class="card"><div class="row between"><b>${specName(r.kind)} on ${fmt.dayOf(r.date)}</b>${reqChip(r.status)}</div>
        ${r.showTitle ? html`<p class="small muted">${r.showTitle}</p>` : ''}${r.reply ? html`<p class="small">“${r.reply}”</p>` : ''}
        ${r.status === 'new' ? html`<button class="linkish" data-withdraw="${r.id}">Withdraw</button>` : ''}</li>`)}</ul>` : ''}
  </section>`);
  $$('.gal-thumb').forEach(b => b.onclick = () => lightbox(work, +b.dataset.i, c.name));
  $('#shareMe').onclick = () => shareProfile({ ...c, kind: 'media' }, id);
  $('#ask')?.addEventListener('click', () => { if (!ctx.requireUser()) return; askModal(ctx, c); });
  $$('[data-withdraw]').forEach(b => b.onclick = async () => {
    if (!await confirmBox('Withdraw this request?', 'Withdraw', true)) return;
    busy(b, async () => { await ctx.api.withdrawMediaRequest(b.dataset.withdraw); ctx.go(`#/media/${id}?r=${Date.now()}`); });
  });
}

function lightbox(items, start, name) {
  let i = start;
  const d = modal(html`<figure class="lightbox"><img id="lbImg" alt=""><figcaption id="lbCap"></figcaption>
    <div class="row end"><button class="btn ghost sm" id="lbPrev">Previous</button><button class="btn ghost sm" id="lbNext">Next</button><button class="btn sm" data-close>Close</button></div></figure>`, { wide: true });
  const show = () => { const w = items[i]; $('#lbImg', d).src = w.photo; $('#lbImg', d).alt = w.caption || `Work by ${name}`; $('#lbCap', d).textContent = `${i + 1} of ${items.length}${w.caption ? ': ' + w.caption : ''}`; };
  const step = n => { i = (i + n + items.length) % items.length; show(); };
  $('#lbPrev', d).onclick = () => step(-1); $('#lbNext', d).onclick = () => step(1);
  d.addEventListener('keydown', e => { if (e.key === 'ArrowLeft') step(-1); if (e.key === 'ArrowRight') step(1); });
  show();
}

// Anyone signed in can ask; artists and coordinators can pick one of their upcoming shows.
async function askModal(ctx, c) {
  const shows = ctx.artist ? (await ctx.api.showsByArtist(ctx.user.uid)).filter(s => s.status !== 'cancelled' && toMs(s.startsAt) > Date.now()) : [];
  const kinds = (c.specialties || []).length ? c.specialties : SPECIALTIES.map(s => s[0]);
  const d = modal(html`<form class="form" id="askf">
    <h2 class="h2 flush">Ask ${c.name}</h2>
    <div class="grid2">
      ${field('What you need', html`<select name="kind">${kinds.map(k => html`<option value="${k}">${specName(k)}</option>`)}</select>`)}
      ${field('Date', html`<input type="date" name="date" required min="${fmt.ymd(Date.now())}">`)}
    </div>
    ${shows.length ? field('Which show', html`<select name="showId"><option value="">Not on Nightdrive</option>${shows.map(s => html`<option value="${s.id}" data-date="${fmt.ymd(toMs(s.startsAt))}">${fmt.date(s.startsAt)}: ${s.title}</option>`)}</select>`) : ''}
    ${field('Details', html`<textarea name="message" rows="4" maxlength="1500" required placeholder="Venue, set times, what you want shot, your budget"></textarea>`)}
    ${field('How to reach you', html`<input name="contact" maxlength="120" required value="${ctx.user.email || ''}">`, `${c.name} sees this so they can get back to you.`)}
    <div class="row end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn">Send request</button></div>
  </form>`);
  const f = $('#askf', d);
  f.showId?.addEventListener('change', () => { const o = f.showId.selectedOptions[0]; if (o?.dataset.date) f.date.value = o.dataset.date; });
  f.onsubmit = e => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const v = Object.fromEntries(new FormData(f));
      const show = shows.find(s => s.id === v.showId);
      await ctx.api.sendMediaRequest({ toId: c.id, toName: c.name, kind: v.kind, date: v.date, message: v.message.trim(), contact: v.contact.trim(),
        fromName: ctx.artist?.name || ctx.profile?.name || ctx.user.name || '', showId: show?.id || '', showTitle: show ? show.title.slice(0, 80) : '', ...(c.groupId ? { toGroup: c.groupId } : {}) });
      d.close();
      toast(`Sent. ${c.name} will get back to you.`, 'good');
      ctx.go(`#/media/${c.id}?r=${Date.now()}`);
    });
  };
}

// ---------- profile form (sign-up step and desk) ----------
export function creatorForm(c = {}, cta = 'Save') {
  const have = new Set(c.specialties || []);
  return html`<form class="card form" id="creatorForm">
    ${photoInput('photoURL', c.photoURL)}
    ${field('Name or studio name', html`<input name="name" required maxlength="80" value="${c.name || ''}">`)}
    <fieldset class="field"><legend class="lbl">What you do</legend><div class="checks">${SPECIALTIES.map(([k, l]) => html`<label class="check"><input type="checkbox" name="sp" value="${k}" ${have.has(k) ? 'checked' : ''}> ${l}</label>`)}</div></fieldset>
    ${field('City', html`<input name="city" maxlength="80" value="${c.city || ''}" placeholder="Huntsville, AL">`)}
    ${field('About you', html`<textarea name="bio" rows="4" maxlength="1500" placeholder="Your style, the scenes you shoot, gear">${c.bio || ''}</textarea>`)}
    ${field('Rates', html`<input name="rates" maxlength="300" value="${c.rates || ''}" placeholder="From $150 a show, edited photos in 3 days">`)}
    ${field('Portfolio and social links', html`<input name="links" maxlength="600" value="${c.links || ''}" placeholder="https://instagram.com/you https://yoursite.com">`, 'Separate with spaces.')}
    <label class="check"><input type="checkbox" name="available" ${c.available === false ? '' : 'checked'}> Taking requests</label>
    <div class="row end"><button class="btn">${cta}</button></div>
  </form>`;
}
// groupId: saving a group's media profile (its admins); current: the saved profile, if any
export function wireCreatorForm(ctx, root, done, { groupId = '', current = ctx.creatorDoc } = {}) {
  const f = $('#creatorForm', root);
  wirePhotos(root, ctx);
  cityAutocomplete(f.city, p => { f.city.value = p.city; });
  f.onsubmit = e => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const v = new FormData(f);
      const specialties = v.getAll('sp');
      if (!specialties.length) throw new Error('Pick at least one thing you do.');
      const city = String(v.get('city') || '').trim();
      // the city's location (about a kilometer) lets people sort by distance
      let geo = {};
      if (city && city !== current?.city) { const g = await placeFrom(f.city).catch(() => null); if (g) geo = { lat: Math.round(g.lat * 100) / 100, lng: Math.round(g.lng * 100) / 100 }; }
      await ctx.api.saveCreator({ name: String(v.get('name')).trim(), specialties, city, bio: String(v.get('bio')).trim(), rates: String(v.get('rates')).trim(),
        links: String(v.get('links')).trim(), photoURL: v.get('photoURL') || '', available: v.get('available') === 'on', ...geo }, groupId);
      if (!groupId) await ctx.refresh();
      done();
    });
  };
}

// ---------- desk ----------
export async function desk(ctx, params) {
  if (!ctx.requireUser()) return;
  if (!ctx.creator) { ctx.go('#/welcome?add=media'); return; }
  const tab = ['requests', 'work', 'profile'].includes(params.tab) ? params.tab : 'requests';
  const [reqs, work] = await Promise.all([ctx.api.mediaRequestsToMe(), ctx.api.listCreatorWork(ctx.user.uid)]);
  if (ctx.stale()) return;
  const fresh = reqs.filter(r => r.status === 'new');
  let body;
  if (tab === 'requests') {
    const sorted = [...fresh.sort((a, b) => a.date.localeCompare(b.date)), ...reqs.filter(r => r.status !== 'new').sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt))];
    body = sorted.length ? html`<ul class="plain reqlist">${sorted.map(r => html`<li class="card">
        <div class="row between"><b>${specName(r.kind)} on ${fmt.dayOf(r.date)}</b>${reqChip(r.status)}</div>
        <p class="small muted">From ${r.fromName || 'someone'}${r.showTitle ? html`, for <a href="#/show/${r.showId}">${r.showTitle}</a>` : ''}, ${timeAgo(r.createdAt)}</p>
        <p class="prose">${r.message}</p>
        <p class="small">Reach them: ${/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r.contact) ? html`<a href="mailto:${r.contact}">${r.contact}</a>` : r.contact}</p>
        ${r.reply ? html`<p class="small muted">You replied: “${r.reply}”</p>` : ''}
        ${r.status === 'new' ? html`<div class="row"><button class="btn sm" data-ans="accepted" data-id="${r.id}">Accept</button><button class="btn ghost sm" data-ans="declined" data-id="${r.id}">Decline</button></div>` : ''}
      </li>`)}</ul>` : empty('No requests yet. People find you on the Media page.', html`<a class="btn ghost" href="#/media/${ctx.user.uid}">See your page</a>`);
  }
  if (tab === 'work') body = html`<p class="muted">Up to ${MAX_WORK} pictures: stills, frames from videos, flyers you designed.</p>
    <label class="btn" ${work.length >= MAX_WORK ? 'hidden' : ''}>Add pictures<input type="file" accept="image/*" multiple hidden id="addWork"></label>
    ${work.length ? html`<ul class="gal">${work.map((w, i) => html`<li><img src="${w.photo}" alt="${w.caption || `Picture ${i + 1}`}" loading="lazy"><button class="gal-del" data-del="${w.id}" aria-label="Delete picture ${i + 1}">Delete</button></li>`)}</ul>` : ''}`;
  if (tab === 'profile') body = html`${creatorForm(ctx.creator, 'Save profile')}<p class="hint">Registered as a media creator. <a href="#/me?tab=account">Change what you’re registered as</a></p>`;

  ctx.main.innerHTML = String(html`<section class="page">
    <div class="deskhead"><h1 class="poster tight">Media desk</h1><a class="btn ghost sm" href="#/media/${ctx.user.uid}">View your page</a><button class="btn ghost sm" id="shareMe">Share by QR code</button></div>
    ${tabs([['requests', `Requests${fresh.length ? ` (${fresh.length})` : ''}`], ['work', `Work (${work.length})`], ['profile', 'Profile']], tab, '#/media-desk')}
    ${body}
  </section>`);
  const back = () => ctx.go(`#/media-desk?tab=${tab}&r=${Date.now()}`);
  $('#shareMe').onclick = () => shareProfile({ ...ctx.creator, kind: 'media' }, ctx.user.uid);
  if (tab === 'profile') wireCreatorForm(ctx, ctx.main, () => { toast('Profile saved.', 'good'); back(); });
  $$('[data-ans]').forEach(b => b.onclick = () => {
    const yes = b.dataset.ans === 'accepted';
    const d = modal(html`<form class="form" id="ansf"><h2 class="h2 flush">${yes ? 'Accept' : 'Decline'} this request</h2>
      ${field('Note for them (optional)', html`<textarea name="reply" rows="3" maxlength="500" placeholder="${yes ? 'I’m in. I’ll email you to sort out the details.' : 'Sorry, I’m booked that night.'}"></textarea>`)}
      <div class="row end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn">${yes ? 'Accept' : 'Decline'}</button></div></form>`);
    $('#ansf', d).onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => { await ctx.api.answerMediaRequest(b.dataset.id, b.dataset.ans, e.target.reply.value.trim()); d.close(); toast(yes ? 'Accepted. Reach out to set it up.' : 'Declined.', 'good'); back(); }); };
  });
  const input = $('#addWork');
  if (input) input.onchange = async () => {
    const files = [...input.files].filter(f => f.type.startsWith('image/')).slice(0, MAX_WORK - work.length);
    let added = 0;
    for (const file of files) { try { await ctx.api.addCreatorWork(await photoDataUrl(file)); added++; } catch (e) { toast(e.message, 'bad'); } }
    if (added) { toast(`${added} picture${added > 1 ? 's' : ''} added.`, 'good'); back(); }
  };
  $$('.gal-del').forEach(b => b.onclick = () => busy(b, async () => { await ctx.api.deleteCreatorWork(b.dataset.del); back(); }));
}

// ---------- a group's media profile (group Manage, Media tab) ----------
// Group admins run it together: profile, work and the coverage requests sent to the group.
export async function groupMediaTab(ctx, params, g) {
  const id = `g_${g.id}`, back = `#/group/${g.id}/manage?tab=media`;
  const c = await ctx.api.getCreator(id);
  const [reqs, work] = c ? await Promise.all([ctx.api.mediaRequestsToGroup(g.id).catch(() => []), ctx.api.listCreatorWork(id)]) : [[], []];
  const fresh = reqs.filter(r => r.status === 'new');
  const sorted = [...fresh.sort((a, b) => a.date.localeCompare(b.date)), ...reqs.filter(r => r.status !== 'new').sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt))];
  if (!c) return {
    html: html`<div class="card"><h2 class="h2 flush">Offer media services as ${g.name}</h2>
        <p class="muted">Photography, video, social content or flyers: give ${g.name} a media profile. It’s listed on the Media page, people can send ${g.name} coverage requests, and every group admin can answer them.</p></div>
      ${creatorForm({ name: g.name, photoURL: g.logoURL || '', bio: g.description || '' }, 'Start the media profile')}`,
    wire(root) { wireCreatorForm(ctx, root, () => { toast(`${g.name} is listed on the Media page.`, 'good'); ctx.go(`${back}&r=${Date.now()}`); }, { groupId: g.id, current: null }); },
  };
  return {
    html: html`<div class="row"><a class="btn ghost sm" href="#/media/${id}">View the media page</a><button class="btn ghost sm" id="shareMedia">Share by QR code</button></div>
      <h2 class="h2">Requests${fresh.length ? ` (${fresh.length} new)` : ''}</h2>
      ${sorted.length ? html`<ul class="plain reqlist">${sorted.map(r => html`<li class="card">
          <div class="row between"><b>${specName(r.kind)} on ${fmt.dayOf(r.date)}</b>${reqChip(r.status)}</div>
          <p class="small muted">From ${r.fromName || 'someone'}${r.showTitle ? html`, for <a href="#/show/${r.showId}">${r.showTitle}</a>` : ''}, ${timeAgo(r.createdAt)}</p>
          <p class="prose">${r.message}</p>
          <p class="small">Reach them: ${/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r.contact) ? html`<a href="mailto:${r.contact}">${r.contact}</a>` : r.contact}</p>
          ${r.reply ? html`<p class="small muted">${g.name} replied: “${r.reply}”</p>` : ''}
          ${r.status === 'new' ? html`<div class="row"><button class="btn sm" data-ans="accepted" data-id="${r.id}">Accept</button><button class="btn ghost sm" data-ans="declined" data-id="${r.id}">Decline</button></div>` : ''}
        </li>`)}</ul>` : html`<p class="muted">No requests yet. People find ${g.name} on the Media page.</p>`}
      <h2 class="h2">Work (${work.length})</h2>
      <p class="muted">Up to ${MAX_WORK} pictures: stills, frames from videos, flyers.</p>
      <label class="btn" ${work.length >= MAX_WORK ? 'hidden' : ''}>Add pictures<input type="file" accept="image/*" multiple hidden id="addWork"></label>
      ${work.length ? html`<ul class="gal">${work.map((w, i) => html`<li><img src="${w.photo}" alt="${w.caption || `Picture ${i + 1}`}" loading="lazy"><button class="gal-del" data-del="${w.id}" aria-label="Delete picture ${i + 1}">Delete</button></li>`)}</ul>` : ''}
      <h2 class="h2">Media profile</h2>
      ${creatorForm(c, 'Save profile')}`,
    wire(root) {
      const reload = () => ctx.go(`${back}&r=${Date.now()}`);
      $('#shareMedia', root).onclick = () => shareProfile({ ...c, kind: 'media' }, id);
      wireCreatorForm(ctx, root, () => { toast('Media profile saved.', 'good'); reload(); }, { groupId: g.id, current: c });
      $$('[data-ans]', root).forEach(b => b.onclick = () => {
        const yes = b.dataset.ans === 'accepted';
        const d = modal(html`<form class="form" id="ansf"><h2 class="h2 flush">${yes ? 'Accept' : 'Decline'} this request</h2>
          ${field('Note for them (optional)', html`<textarea name="reply" rows="3" maxlength="500"></textarea>`)}
          <div class="row end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn">${yes ? 'Accept' : 'Decline'}</button></div></form>`);
        $('#ansf', d).onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => { await ctx.api.answerMediaRequest(b.dataset.id, b.dataset.ans, e.target.reply.value.trim()); d.close(); toast(yes ? 'Accepted. Reach out to set it up.' : 'Declined.', 'good'); reload(); }); };
      });
      const input = $('#addWork', root);
      if (input) input.onchange = async () => {
        const files = [...input.files].filter(f => f.type.startsWith('image/')).slice(0, MAX_WORK - work.length);
        let added = 0;
        for (const file of files) { try { await ctx.api.addCreatorWork(await photoDataUrl(file), '', g.id); added++; } catch (e) { toast(e.message, 'bad'); } }
        if (added) { toast(`${added} picture${added > 1 ? 's' : ''} added.`, 'good'); reload(); }
      };
      $$('.gal-del', root).forEach(b => b.onclick = () => busy(b, async () => { await ctx.api.deleteCreatorWork(b.dataset.del); reload(); }));
    },
  };
}
