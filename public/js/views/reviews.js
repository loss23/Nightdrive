// Show reviews: ticket holders rate a show once it starts; the host can reply. Shown on show and profile pages.
import { html, $, $$, fmt, toast, busy, confirmBox } from '../ui.js';
import { toMs } from '../logic.js';

const REVIEW_DAYS = 60;
export const stars = n => html`<span class="stars" role="img" aria-label="${n} out of 5 stars">${'★'.repeat(n)}<span class="off">${'★'.repeat(5 - n)}</span></span>`;
const avg = list => list.length ? list.reduce((a, r) => a + r.rating, 0) / list.length : 0;
export const ratingSummary = list => list.length ? html`<span class="ratesum">${stars(Math.round(avg(list)))} <b>${avg(list).toFixed(1)}</b> <span class="muted">(${list.length} review${list.length === 1 ? '' : 's'})</span></span>` : '';

function reviewItem(r, { canReply, canDelete, showTitle = false }) {
  return html`<li class="review" data-id="${r.id}">
    <div class="row between"><span>${stars(r.rating)} <b>${r.name || 'Fan'}</b></span><span class="small muted">${fmt.date(r.at || r.createdAt)}</span></div>
    ${showTitle ? html`<a class="small revshow" href="#/show/${r.showId}">${r.showTitle}</a>` : ''}
    ${r.text ? html`<p class="prose" data-noi18n>${r.text}</p>` : ''}
    ${r.reply ? html`<p class="reply"><span class="lbl">Reply from the host</span>${r.reply}</p>` : ''}
    ${(canReply && !r.reply) || canDelete(r) ? html`<div class="row revacts">${canReply && !r.reply ? html`<button class="linkish small" data-reply="${r.id}">Reply</button>` : ''}${canDelete(r) ? html`<button class="linkish small" data-delrev="${r.id}">Delete</button>` : ''}</div>` : ''}
  </li>`;
}

// On the show page. mine: the viewer's tickets for this show.
export async function showReviews(ctx, box, show, mine) {
  if (!box) return;
  const started = Date.now() >= toMs(show.startsAt);
  const own = ctx.user?.uid === show.artistId;
  let list = await ctx.api.reviewsFor('showId', show.id).catch(() => []);
  if (ctx.stale()) return;
  const open = started && Date.now() < toMs(show.startsAt) + REVIEW_DAYS * 86400e3 && show.status !== 'cancelled';
  const canWrite = open && !own && mine.length > 0;
  const paint = () => {
    const me = list.find(r => r.uid === ctx.user?.uid);
    if (!list.length && !canWrite) { box.innerHTML = ''; return; }
    box.innerHTML = String(html`<div class="gal-head"><h2 class="h2">Reviews</h2>${ratingSummary(list)}</div>
      ${canWrite ? html`<form class="card form revform" id="revForm">
          <p class="lbl">${me ? 'Your review' : 'How was the show?'}</p>
          <fieldset class="starpick" aria-label="Your rating">${[5, 4, 3, 2, 1].map(n => html`<input type="radio" name="rating" id="st${n}" value="${n}" ${me?.rating === n ? 'checked' : ''} required><label for="st${n}" title="${n} star${n > 1 ? 's' : ''}" aria-label="${n} star${n > 1 ? 's' : ''}">★</label>`)}</fieldset>
          <textarea name="text" rows="3" maxlength="1000" placeholder="What stood out? (optional)" aria-label="Your review">${me?.text || ''}</textarea>
          <div class="row end"><button class="btn sm">${me ? 'Update review' : 'Post review'}</button></div>
        </form>` : ''}
      ${list.length ? html`<ul class="plain reviews">${list.map(r => reviewItem(r, { canReply: own, canDelete: x => x.uid === ctx.user?.uid || ctx.isAdmin }))}</ul>` : html`<p class="muted">No reviews yet. Be the first.</p>`}`);
    const f = $('#revForm', box);
    if (f) f.onsubmit = e => {
      e.preventDefault();
      busy(e.submitter, async () => {
        await ctx.api.postReview(show.id, Number(f.rating.value), f.text.value);
        list = await ctx.api.reviewsFor('showId', show.id);
        toast(me ? 'Review updated.' : 'Thanks for the review.', 'good');
        paint();
      });
    };
    wireActions(ctx, box, () => list, l => { list = l; paint(); });
  };
  paint();
}

// On an artist or coordinator page: their average across shows, and the latest reviews.
// field: 'artistId' (an artist's or coordinator's shows) or 'hostGroup' (a group's events)
export async function profileReviews(ctx, box, id, field = 'artistId') {
  if (!box) return;
  const list = await ctx.api.reviewsFor(field, id).catch(() => []);
  if (ctx.stale() || !list.length) { box.innerHTML = ''; return; }
  let shown = list.slice(0, 5);
  box.innerHTML = String(html`<div class="gal-head"><h2 class="h2">Reviews</h2>${ratingSummary(list)}</div>
    <ul class="plain reviews">${shown.map(r => reviewItem(r, { canReply: r.artistId === ctx.user?.uid, canDelete: x => ctx.isAdmin, showTitle: true }))}</ul>
    ${list.length > 5 ? html`<p class="small muted">Showing the latest 5. Each show page has all of its reviews.</p>` : ''}`);
  wireActions(ctx, box, () => list, () => profileReviews(ctx, box, id, field));
}

function wireActions(ctx, box, get, set) {
  $$('[data-reply]', box).forEach(b => b.onclick = () => {
    const li = b.closest('.review');
    if ($('.replyform', li)) return;
    li.insertAdjacentHTML('beforeend', String(html`<form class="replyform"><textarea name="reply" rows="2" maxlength="500" required aria-label="Your reply" placeholder="Thanks for coming!"></textarea><div class="row end"><button type="button" class="btn ghost sm" data-x>Cancel</button><button class="btn sm">Post reply</button></div></form>`));
    const f = $('.replyform', li);
    f.reply.focus();
    $('[data-x]', f).onclick = () => f.remove();
    f.onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
      await ctx.api.replyReview(b.dataset.reply, f.reply.value.trim());
      set(get().map(r => r.id === b.dataset.reply ? { ...r, reply: f.reply.value.trim() } : r));
      toast('Reply posted.', 'good');
    }); };
  });
  $$('[data-delrev]', box).forEach(b => b.onclick = async () => {
    if (!await confirmBox('Delete this review?', 'Delete', true)) return;
    busy(b, async () => { await ctx.api.deleteReview(b.dataset.delrev); set(get().filter(r => r.id !== b.dataset.delrev)); toast('Review deleted.'); });
  });
}
