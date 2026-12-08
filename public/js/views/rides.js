// Ride together: on a show page, friends going can offer a ride or ask for one. Only the poster's friends
// see a ride. People sort out pickup between themselves.
import { html, $, $$, toast, busy, confirmBox, modal, avatar } from '../ui.js';
import { toMs } from '../logic.js';
import { field } from './parts.js';
import { acceptedIds } from './friends.js';

export async function rideBox(ctx, box, show, { hasTickets = false } = {}) {
  if (!box || !ctx.user) return;
  const past = toMs(show.startsAt) < Date.now();
  const [friends, rides] = await Promise.all([ctx.api.friendships().catch(() => []), ctx.api.ridesFor(show.id).catch(() => [])]);
  const ids = acceptedIds(friends, ctx.user.uid), me = ctx.user.uid;
  const mine = rides.filter(r => r.uid === me), theirs = rides.filter(r => r.uid !== me);
  if (past || (!rides.length && !(hasTickets && ids.length))) { box.innerHTML = ''; return; }
  const left = r => Math.max(0, (r.seats || 1) - (r.riderIds || []).length);
  const row = r => {
    const own = r.uid === me, inIt = (r.riderIds || []).includes(me), names = Object.values(r.riders || {}).map(x => x.name);
    return html`<li class="ride ${r.kind}">
      <div class="row between wrap"><span class="row">${avatar(own ? 'You' : r.name, '', 'sm')}<span><b>${own ? 'You' : r.name}</b> ${r.kind === 'offer' ? html`${own ? 'are' : 'is'} driving, <b>${left(r)} of ${r.seats}</b> seat${r.seats === 1 ? '' : 's'} left` : own ? 'need a ride' : 'needs a ride'}${r.from ? html`, from ${r.from}` : ''}</span></span>
        ${own ? html`<span class="row"><button class="linkish small" data-redit="${r.id}">Edit</button><button class="linkish small" data-rdel="${r.id}">Take down</button></span>`
          : inIt ? html`<span class="row"><span class="chip valid">${r.kind === 'offer' ? 'You’re in' : 'You offered'}</span><button class="linkish small" data-rleave="${r.id}">Leave</button></span>`
          : r.kind === 'offer' && !left(r) ? html`<span class="chip">Full</span>` : html`<button class="btn sm" data-rjoin="${r.id}">${r.kind === 'offer' ? 'Ask for a seat' : 'I can drive'}</button>`}</div>
      ${r.note ? html`<p class="small">${r.note}</p>` : ''}
      ${names.length ? html`<p class="small muted">${r.kind === 'offer' ? 'Riding' : 'Offered'}: ${names.join(', ')}</p>` : ''}</li>`;
  };
  box.innerHTML = String(html`<section class="ridebox" aria-labelledby="rideH"><div class="row between wrap"><div><h3 class="rideh" id="rideH">Ride together</h3>
      <p class="small muted">${rides.length ? 'Only your friends see these. Sort out pickup between yourselves.' : 'Offer a ride or ask for one. Only your friends going will see it.'}</p></div>
      ${hasTickets && ids.length && !mine.length ? html`<span class="row"><button class="btn ghost sm" data-rnew="offer">Offer a ride</button><button class="btn ghost sm" data-rnew="need">Need a ride</button></span>` : ''}</div>
    ${rides.length ? html`<ul class="plain ridelist">${[...mine, ...theirs].map(row)}</ul>` : ''}</section>`);
  const reload = () => rideBox(ctx, box, show, { hasTickets });
  const form = (kind, r) => {
    const d = modal(html`<form class="form" id="rideF"><h2 class="h2 flush">${kind === 'offer' ? 'Offer a ride' : 'Ask for a ride'}</h2>
      <p class="muted">Your ${ids.length === 1 ? 'friend' : `${ids.length} friends`} will see this on ${show.title}. Nobody else will.</p>
      ${field(kind === 'offer' ? 'Leaving from' : 'Coming from', html`<input name="from" maxlength="80" value="${r?.from || ''}" placeholder="Neighborhood or landmark, not your address">`)}
      ${kind === 'offer' ? field('Seats', html`<select name="seats">${[1, 2, 3, 4, 5, 6].map(n => html`<option ${(r?.seats || 3) === n ? 'selected' : ''}>${n}</option>`)}</select>`) : ''}
      ${field('Note', html`<textarea name="note" rows="3" maxlength="300" placeholder="${kind === 'offer' ? 'Leaving around 7. Chip in for gas if you can. Text me.' : 'Can chip in for gas. Text me.'}">${r?.note || ''}</textarea>`, 'Say how to reach you. Your friends can see this.')}
      <div class="row end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn">${r ? 'Save' : 'Post'}</button></div></form>`);
    $('#rideF', d).onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
      const f = e.target;
      await ctx.api.saveRide({ id: r?.id, show, kind, from: f.from.value.trim(), seats: kind === 'offer' ? Number(f.seats.value) : 1, note: f.note.value.trim(), viewers: ids });
      d.close(); toast(r ? 'Saved.' : 'Posted. Your friends going will see it.', 'good'); reload();
    }); };
  };
  $$('[data-rnew]', box).forEach(b => b.onclick = () => form(b.dataset.rnew));
  $$('[data-redit]', box).forEach(b => b.onclick = () => { const r = mine.find(x => x.id === b.dataset.redit); form(r.kind, r); });
  $$('[data-rdel]', box).forEach(b => b.onclick = async () => { if (!await confirmBox('Take this ride down? Friends who joined won’t see it anymore.', 'Take down', true)) return; busy(b, async () => { await ctx.api.deleteRide(b.dataset.rdel); reload(); }); });
  $$('[data-rjoin]', box).forEach(b => b.onclick = () => busy(b, async () => { const r = theirs.find(x => x.id === b.dataset.rjoin); await ctx.api.joinRide(r.id); toast(r.kind === 'offer' ? `You’re in. ${r.name} gets a notification.` : `${r.name} gets a notification that you can drive.`, 'good'); reload(); }));
  $$('[data-rleave]', box).forEach(b => b.onclick = () => busy(b, async () => { await ctx.api.leaveRide(b.dataset.rleave); reload(); }));
}
