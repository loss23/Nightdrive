// Giveaways: hosts give away tickets to one of their shows, or merch. Fans enter; when it closes the host
// draws winners at random (on the server). Ticket winners find free tickets in My stuff; merch winners are
// listed for the host with the contact they entered.
import { html, $, $$, fmt, toast, busy, modal, confirmBox, money } from '../ui.js';
import { toMs } from '../logic.js';
import { field, empty, liveCountdown, shortWhen, shareGiveaway } from './parts.js';

const prize = g => g.kind === 'tickets' ? `${g.qtyEach > 1 ? `${g.qtyEach} tickets` : 'A ticket'} to ${g.showTitle}` : g.itemName;
const winnersText = g => `${g.winners} winner${g.winners > 1 ? 's' : ''}`;

// Public cards for open (and recently drawn) giveaways of a show or a host; fans enter here.
// showIds: every giveaway for any of these shows (a group's events)
export async function giveawayCards(ctx, box, { field: f, id, showIds = null }) {
  if (!box) return;
  const fetched = showIds ? (await Promise.all(showIds.slice(0, 30).map(s => ctx.api.giveawaysFor('showId', s).catch(() => [])))).flat() : await ctx.api.giveawaysFor(f, id).catch(() => []);
  const list = fetched.filter(g => g.status === 'open' ? toMs(g.endsAt) > Date.now() : g.status === 'drawn' && toMs(g.drawnAt) > Date.now() - 14 * 86400e3);
  if (!list.length || !box.isConnected) return;
  const entries = await Promise.all(list.map(g => g.status === 'open' ? ctx.api.myEntry(g.id) : null));
  box.innerHTML = String(html`${list.map((g, i) => {
    const mine = ctx.user && g.hostId === ctx.user.uid, won = g.status === 'drawn' && (g.winnerList || []).some(w => w.uid === ctx.user?.uid);
    return html`<div class="card givecard">
      ${g.photoURL ? html`<img src="${g.photoURL}" alt="" class="giveimg">` : ''}
      <p class="lbl">${g.status === 'drawn' ? 'Giveaway: winners drawn' : 'Giveaway'}</p>
      <h3 class="h3 flush"><a href="#/giveaway/${g.id}">Win ${prize(g).replace(/^A /, 'a ')}</a></h3>
      ${g.details ? html`<p class="small">${g.details}</p>` : ''}
      ${g.status === 'open' ? html`<p class="small muted">${winnersText(g)}. Closes ${shortWhen(g.endsAt)}.</p><div class="countdown sm" data-cd="${toMs(g.endsAt)}" role="timer"></div>
        ${mine ? html`<a class="btn ghost sm" href="#/dash?tab=giveaways">Manage</a>` : entries[i] ? html`<p class="good small">You’re entered. Good luck.</p><button class="linkish small" data-leave="${g.id}">Take my name out</button>` : html`<button class="btn sm" data-enter="${i}">Enter the giveaway</button>`}`
        : html`<p class="small">${won ? html`<b class="good">You won!</b> ${g.kind === 'tickets' ? html`Your tickets are in <a href="#/me?tab=tickets">My stuff</a>.` : 'The host will be in touch to send your prize.'}` : `Winners: ${(g.winnerList || []).map(w => w.name || 'a fan').join(', ') || 'none'}`}</p>`}
      ${g.status === 'open' ? html`<button class="linkish small" data-sharegive="${i}">Share</button>` : ''}
    </div>`; })}`);
  $$('[data-sharegive]', box).forEach(b => b.onclick = () => shareGiveaway(list[+b.dataset.sharegive]));
  $$('[data-cd]', box).forEach(el => liveCountdown(el, Number(el.dataset.cd)));
  $$('[data-enter]', box).forEach(b => b.onclick = () => { if (!ctx.requireUser()) return; enterModal(ctx, list[+b.dataset.enter], () => giveawayCards(ctx, box, { field: f, id, showIds })); });
  $$('[data-leave]', box).forEach(b => b.onclick = () => busy(b, async () => { await ctx.api.leaveGiveaway(b.dataset.leave); toast('You’re out of the giveaway.'); giveawayCards(ctx, box, { field: f, id, showIds }); }));
}

function enterModal(ctx, g, done) {
  const merch = g.kind === 'merch';
  const d = modal(html`<form class="form" id="enterf">
    <h2 class="h2 flush">Enter to win</h2>
    <p>${prize(g)}. ${winnersText(g)} drawn at random after ${shortWhen(g.endsAt)}.</p>
    ${field('Your name', html`<input name="name" required maxlength="80" value="${ctx.profile?.name || ctx.user.name || ''}">`)}
    ${field(merch ? 'How to reach you' : 'How to reach you (optional)', html`<input name="contact" maxlength="120" ${merch ? 'required' : ''} value="${ctx.user.email || ''}">`, merch ? 'If you win, the host uses this to send your prize.' : 'Ticket winners get their tickets in My stuff.')}
    <p class="small muted">The host sees your name${merch ? ' and contact' : ''}. Winners’ names are shown on the giveaway.</p>
    <div class="row end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn">Enter</button></div>
  </form>`);
  const f = $('#enterf', d);
  f.onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    await ctx.api.enterGiveaway(g.id, { name: f.name.value.trim(), contact: f.contact.value.trim() });
    d.close(); toast('You’re entered. Good luck.', 'good'); done();
  }); };
}

// #/giveaways: every open giveaway
export async function list(ctx) {
  const all = await ctx.api.openGiveaways();
  const entered = ctx.user ? await Promise.all(all.map(g => ctx.api.myEntry(g.id).catch(() => null))) : [];
  if (ctx.stale()) return;
  ctx.main.innerHTML = String(html`<section class="page"><h1 class="poster tight">Giveaways</h1>
    <p class="lede">Win tickets and merch from artists, DJs and event coordinators. Enter before the countdown ends.</p>
    ${all.length ? html`<div class="givegrid">${all.map((g, i) => html`<a class="card givecard link" href="#/giveaway/${g.id}">${entered[i] ? html`<span class="chip valid gchip">Entered</span>` : ''}
      ${g.photoURL ? html`<img src="${g.photoURL}" alt="" class="giveimg">` : ''}<p class="lbl">${g.hostName}</p><h2 class="h3 flush">Win ${prize(g).replace(/^A /, 'a ')}</h2>
      <p class="small muted">${winnersText(g)}. Closes ${shortWhen(g.endsAt)}.</p></a>`)}</div>` : empty('No giveaways are open right now. Follow artists to hear about the next one.')}
  </section>`);
}

// #/giveaway/:id: one giveaway, made to be shared (link and QR code)
export async function page(ctx, params, id) {
  const g = await ctx.api.getGiveaway(id).catch(() => null);
  const [entry, show] = g ? await Promise.all([g.status === 'open' && ctx.user ? ctx.api.myEntry(id) : null, g.kind === 'tickets' ? ctx.api.getShow(g.showId).catch(() => null) : null]) : [];
  if (ctx.stale()) return;
  if (!g) { ctx.main.innerHTML = String(html`<section class="page narrow"><h1 class="poster tight">Giveaway not found</h1><p class="lede">This link doesn’t work anymore.</p><a class="btn" href="#/giveaways">See open giveaways</a></section>`); return; }
  const mine = ctx.user?.uid === g.hostId, open = g.status === 'open' && toMs(g.endsAt) > Date.now();
  const won = g.status === 'drawn' && (g.winnerList || []).some(w => w.uid === ctx.user?.uid);
  const hostHref = `#/${g.hostKind === 'organizer' ? 'coordinator' : 'artist'}/${g.hostId}`;
  const count = mine && g.status === 'open' ? await ctx.api.giveawayEntries(id).then(e => e.length).catch(() => null) : g.entryCount;
  if (ctx.stale()) return;
  ctx.main.innerHTML = String(html`<section class="page narrow givepage">
    <article class="card givehero">
      ${g.photoURL ? html`<img src="${g.photoURL}" alt="" class="giveimg">` : ''}
      <p class="lbl">Giveaway from <a href="${hostHref}">${g.hostName || 'the host'}</a></p>
      <h1 class="poster tight">Win ${prize(g).replace(/^A /, 'a ')}</h1>
      ${g.details ? html`<p class="prose">${g.details}</p>` : ''}
      ${show ? html`<p class="muted"><a href="#/show/${show.id}">${show.title}</a>: ${fmt.long(show.startsAt)}, ${fmt.time(show.startsAt)} at ${show.venue}</p>` : ''}
      ${open ? html`<p class="small muted">${winnersText(g)} picked at random. Entries close ${shortWhen(g.endsAt)}.${count != null ? ` ${count} ${count === 1 ? 'entry' : 'entries'} so far.` : ''}</p>
          <div class="countdown" id="cd" role="timer"></div>
          <div class="row">${mine ? html`<a class="btn ghost" href="#/dash?tab=giveaways">Manage</a>` : entry ? html`<p class="good">You’re entered. Good luck.</p><button class="linkish" id="leave">Take my name out</button>` : html`<button class="btn gold" id="enter">${ctx.user ? 'Enter the giveaway' : 'Sign in to enter'}</button>`}
            <button class="btn ghost" id="share">Share</button></div>
          <p class="hint">Free to enter. One entry per person.</p>`
        : g.status === 'drawn' ? html`<p>${won ? html`<b class="good">You won!</b> ${g.kind === 'tickets' ? html`Your tickets are in <a href="#/me?tab=tickets">My stuff</a>.` : 'The host will be in touch to send your prize.'}` : html`<b>Winners:</b> ${(g.winnerList || []).map(w => w.name || 'a fan').join(', ') || 'nobody entered'}`}</p>`
        : html`<p class="muted">${g.status === 'cancelled' ? 'This giveaway was cancelled.' : 'Entries are closed. Winners will be drawn soon.'}</p>`}
    </article>
    <p class="center"><a href="#/giveaways">More giveaways</a></p>
  </section>`);
  if ($('#cd')) liveCountdown($('#cd'), toMs(g.endsAt), () => ctx.go(`#/giveaway/${id}?r=${Date.now()}`));
  $('#share')?.addEventListener('click', () => shareGiveaway(g));
  $('#enter')?.addEventListener('click', () => { if (!ctx.requireUser()) return; enterModal(ctx, g, () => ctx.go(`#/giveaway/${id}?r=${Date.now()}`)); });
  $('#leave')?.addEventListener('click', e => busy(e.currentTarget, async () => { await ctx.api.leaveGiveaway(id); toast('You’re out of the giveaway.'); ctx.go(`#/giveaway/${id}?r=${Date.now()}`); }));
}

// ---------- desk tab ----------
export async function deskTab(ctx, params) {
  const uid = ctx.user.uid;
  const [mine, shows, merch] = await Promise.all([ctx.api.giveawaysFor('hostId', uid), ctx.api.showsByArtist(uid), ctx.artist.kind === 'organizer' ? [] : ctx.api.listMerch(uid).catch(() => [])]);
  const upcoming = shows.filter(s => s.status !== 'cancelled' && toMs(s.startsAt) > Date.now());
  const counts = await Promise.all(mine.map(g => g.status === 'open' ? ctx.api.giveawayEntries(g.id).then(e => e.length).catch(() => null) : g.entryCount ?? null));
  const now = Date.now();
  return {
    html: html`<div class="givedesk">
      <form class="card form" id="giveForm">
        <h2 class="h2">New giveaway</h2>
        <div class="seg" role="radiogroup" aria-label="What you’re giving away">
          <button type="button" role="radio" aria-checked="true" data-kind="tickets">Tickets</button>${merch.length || ctx.artist.kind !== 'organizer' ? html`<button type="button" role="radio" aria-checked="false" data-kind="merch">Merch</button>` : ''}
        </div>
        <input type="hidden" name="kind" value="tickets">
        <div id="gTickets">
          ${upcoming.length ? html`<div class="grid2">${field('Show', html`<select name="showId">${upcoming.map(s => html`<option value="${s.id}">${fmt.date(s.startsAt)}: ${s.title}</option>`)}</select>`)}
            ${field('Tickets per winner', html`<select name="qtyEach"><option>1</option><option selected>2</option><option>3</option><option>4</option></select>`, 'A plus-one is popular.')}</div>`
            : html`<p class="muted">Add an upcoming show first to give away tickets.</p>`}
        </div>
        <div id="gMerch" hidden>
          ${merch.length ? field('Item', html`<select name="merchId"><option value="">Something else (type it below)</option>${merch.map(m => html`<option value="${m.id}">${m.name}</option>`)}</select>`) : ''}
          ${field('Prize', html`<input name="itemName" maxlength="80" placeholder="Signed vinyl, tour hoodie…">`)}
        </div>
        <div class="grid2">
          ${field('Winners', html`<input name="winners" type="number" min="1" max="20" value="1" required>`)}
          ${field('Entries close', html`<input name="endsAt" type="datetime-local" required>`)}
        </div>
        ${field('Details (optional)', html`<textarea name="details" rows="2" maxlength="300" placeholder="Winners announced the night before. Must be 21+ to attend."></textarea>`)}
        <div class="row end"><button class="btn">Start the giveaway</button></div>
      </form>
      <h2 class="h2">Your giveaways</h2>
      ${mine.length ? html`<ul class="plain givelist">${mine.map((g, i) => { const open = g.status === 'open', closed = open && toMs(g.endsAt) <= now; return html`<li class="card">
        <div class="row between"><b>${prize(g)}</b><span class="chip">${open ? closed ? 'Ready to draw' : 'Open' : g.status === 'drawn' ? 'Drawn' : 'Cancelled'}</span></div>
        <p class="small muted">${winnersText(g)}. ${open ? `Closes ${shortWhen(g.endsAt)}` : g.status === 'drawn' ? `Drawn ${shortWhen(g.drawnAt)}` : ''}${counts[i] != null ? `. ${counts[i]} ${counts[i] === 1 ? 'entry' : 'entries'}` : ''}</p>
        ${g.status === 'drawn' ? html`<p class="small">Winners: ${(g.winnerList || []).map(w => w.name || 'a fan').join(', ') || 'nobody entered'}</p>${g.kind === 'merch' && (g.winnerList || []).length ? html`<button class="linkish small" data-contacts="${g.id}">See how to reach the winners</button>` : g.kind === 'tickets' ? html`<p class="small muted">Their free tickets are in My stuff.</p>` : ''}` : ''}
        ${open ? html`<div class="row"><button class="btn sm" data-draw="${g.id}" data-early="${closed ? '' : '1'}">${closed ? 'Draw winners' : 'Draw now'}</button><button class="btn ghost sm" data-cancel="${g.id}">Cancel</button><button class="btn ghost sm" data-sharegive="${g.id}">Share</button><a class="linkish small" href="#/giveaway/${g.id}">Giveaway page</a></div>` : html`<a class="linkish small" href="#/giveaway/${g.id}">Giveaway page</a>`}
      </li>`; })}</ul>` : empty('No giveaways yet. They’re a good way to get people following you.')}
    </div>`,
    wire(root) {
      const f = $('#giveForm', root);
      const end = new Date(Date.now() + 3 * 86400e3); end.setMinutes(0, 0, 0);
      f.endsAt.value = `${fmt.ymd(end)}T${String(end.getHours()).padStart(2, '0')}:00`;
      $$('[data-kind]', f).forEach(b => b.onclick = () => {
        f.kind.value = b.dataset.kind;
        $$('[data-kind]', f).forEach(x => x.setAttribute('aria-checked', String(x === b)));
        $('#gTickets', f).hidden = b.dataset.kind !== 'tickets'; $('#gMerch', f).hidden = b.dataset.kind !== 'merch';
      });
      f.merchId?.addEventListener('change', () => { const m = merch.find(x => x.id === f.merchId.value); if (m) f.itemName.value = m.name; });
      f.onsubmit = e => {
        e.preventDefault();
        busy(e.submitter, async () => {
          let created = '';
          const kind = f.kind.value, endsAt = new Date(f.endsAt.value).getTime();
          if (!(endsAt > Date.now() + 5 * 60e3)) throw new Error('Pick a closing time at least a few minutes from now.');
          const base = { kind, winners: Math.max(1, Math.min(20, parseInt(f.winners.value) || 1)), endsAt, details: f.details.value.trim(), hostName: ctx.artist.name, hostKind: ctx.artist.kind === 'organizer' ? 'organizer' : '' };
          if (kind === 'tickets') {
            const s = upcoming.find(x => x.id === f.showId?.value);
            if (!s) throw new Error('Pick a show.');
            if (endsAt >= toMs(s.startsAt)) throw new Error('Close entries before the show starts.');
            created = await ctx.api.createGiveaway({ ...base, showId: s.id, showTitle: s.title.slice(0, 80), qtyEach: Number(f.qtyEach.value), photoURL: s.photoURL && s.photoURL.length < 300000 ? s.photoURL : '' });
          } else {
            const m = merch.find(x => x.id === f.merchId?.value), name = f.itemName.value.trim();
            if (!name) throw new Error('Say what you’re giving away.');
            created = await ctx.api.createGiveaway({ ...base, itemName: name.slice(0, 80), merchId: m?.id || '', photoURL: m?.photoURL && m.photoURL.length < 300000 ? m.photoURL : '' });
          }
          toast('Giveaway started. Share it so people enter.', 'good');
          ctx.go(`#/dash?tab=giveaways&r=${Date.now()}`);
          const g = created && await ctx.api.getGiveaway(created);
          if (g) setTimeout(() => shareGiveaway(g), 400);
        });
      };
      $$('[data-sharegive]', root).forEach(b => b.onclick = () => shareGiveaway(mine.find(x => x.id === b.dataset.sharegive)));
      $$('[data-draw]', root).forEach(b => b.onclick = async () => {
        if (b.dataset.early && !await confirmBox('Entries are still open. Draw winners now and close the giveaway?', 'Draw now')) return;
        busy(b, async () => {
          const r = await ctx.api.drawGiveaway(b.dataset.draw, !!b.dataset.early);
          toast(r.winners.length ? `Drew ${r.winners.length} winner${r.winners.length > 1 ? 's' : ''} from ${r.entries} entr${r.entries === 1 ? 'y' : 'ies'}.` : 'Nobody entered, so there are no winners.', 'good');
          ctx.go(`#/dash?tab=giveaways&r=${Date.now()}`);
        });
      });
      $$('[data-cancel]', root).forEach(b => b.onclick = async () => {
        if (!await confirmBox('Cancel this giveaway? Nobody will win.', 'Cancel giveaway', true)) return;
        busy(b, async () => { await ctx.api.cancelGiveaway(b.dataset.cancel); ctx.go(`#/dash?tab=giveaways&r=${Date.now()}`); });
      });
      $$('[data-contacts]', root).forEach(b => b.onclick = async () => {
        const g = mine.find(x => x.id === b.dataset.contacts);
        const entries = await ctx.api.giveawayEntries(g.id);
        const rows = (g.winnerList || []).map(w => ({ ...w, contact: entries.find(e => (e.uid || e.id) === w.uid)?.contact || '' }));
        modal(html`<h2 class="h2 flush">Winners: ${g.itemName}</h2><ul class="plain">${rows.map(r => html`<li><b>${r.name || 'A fan'}</b>: ${/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r.contact) ? html`<a href="mailto:${r.contact}">${r.contact}</a>` : r.contact || 'no contact given'}</li>`)}</ul><div class="row end"><button class="btn ghost" data-close>Close</button></div>`);
      });
    },
  };
}
