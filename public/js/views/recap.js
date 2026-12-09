// After-show recap (#/recap/<showId>): the night in one page. Who played, pictures, how many came out,
// a quick rating for people who were there, and what the same artists have coming up.
// Fans who were checked in get a notification pointing here the day after (the scheduled job).
import { html, $, $$, fmt, modal, toast } from '../ui.js';
import { toMs, passport } from '../logic.js';
import { sortedSets } from './settimes.js';
import { stubList, hostName, hostHref } from './parts.js';
import { showReviews, ratingSummary } from './reviews.js';
import { sponsorStrip, trackSponsorView } from './sponsors.js';

export async function page(ctx, params, id) {
  const s = await ctx.api.getShow(id);
  if (!s) throw new Error('This show doesn’t exist.');
  const start = toMs(s.startsAt);
  if (Date.now() < start) { ctx.go(`#/show/${id}`); return; }
  const [photos, reviews, upcoming, myT, lineupDocs] = await Promise.all([
    ctx.api.listShowPhotos(id).catch(() => []), ctx.api.reviewsFor('showId', id).catch(() => []), ctx.api.listUpcomingShows().catch(() => []),
    ctx.user ? ctx.api.myTickets().catch(() => []) : [], ctx.api.lineupForShow(id).catch(() => [])]);
  if (ctx.stale()) return;
  const mine = myT.filter(t => t.showId === id && t.status !== 'refunded'), there = mine.some(t => t.status === 'used');
  const sets = sortedSets(s);
  const names = [...new Set([s.hostName || s.artistName, ...sets.map(x => x.name), ...lineupDocs.filter(l => l.status === 'accepted').map(l => l.artistName), ...(s.otherArtists || []).map(x => x.name || x)].filter(Boolean))];
  const ids = new Set([s.artistId, ...lineupDocs.filter(l => l.status === 'accepted').map(l => l.artistId)]);
  const norm = n => String(n || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const nset = new Set(names.map(norm));
  const next = upcoming.filter(x => x.id !== id && (ids.has(x.artistId) || (s.hostGroup && x.hostGroup === s.hostGroup) || nset.has(norm(x.artistName)) || (x.otherArtists || []).some(o => nset.has(norm(o.name || o)))))
    .sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt)).slice(0, 4);
  const stamps = there ? passport(myT).count : 0;
  const hm = ms => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  document.title = `${s.title}: the recap | Nightdrive`;

  ctx.main.innerHTML = String(html`<article class="page recap">
    <header class="recaphead">
      <p class="lbl">${fmt.date(s.startsAt)} at ${s.venue}${s.city ? `, ${s.city}` : ''}</p>
      <h1 class="poster tight">${s.title}</h1>
      <p class="lede">${s.status === 'cancelled' ? 'This show was cancelled.' : html`${s.checkedIn ? html`<b>${s.checkedIn}</b> people came out` : 'The night is done'}${names.length ? html` for ${names.slice(0, 4).join(', ')}${names.length > 4 ? ` and ${names.length - 4} more` : ''}` : ''}.`}
        ${reviews.length ? html`<br>${ratingSummary(reviews)}` : ''}</p>
      ${there ? html`<a class="recapstamp" href="#/me?tab=passport"><span>You were there</span><b>Stamp ${stamps}</b><span class="small">in your passport</span></a>` : ''}
      <div class="row wrap"><button class="btn ghost" id="share">Share the recap</button><a class="btn ghost" href="#/show/${id}">Show page</a></div>
    </header>

    ${photos.length ? html`<section aria-label="Pictures from the night"><h2 class="h2">Pictures</h2>
      <ul class="recapgal">${photos.slice(0, 24).map((p, i) => html`<li class="${i === 0 ? 'big' : ''}"><button data-i="${i}" aria-label="Open picture ${i + 1} of ${photos.length}"><img src="${p.photo}" alt="${p.caption || `Picture ${i + 1} from ${s.title}`}" loading="lazy"></button></li>`)}</ul>
      ${there ? html`<p class="small"><a href="#/show/${id}?pics=1">Add yours</a> on the show page.</p>` : ''}</section>`
      : there ? html`<section class="card"><h2 class="h2 flush">Got pictures?</h2><p class="muted">Nobody has added any yet. <a href="#/show/${id}?pics=1">Add yours</a> so everyone who was there can see them.</p></section>` : ''}

    <div class="grid2 recapgrid">
      <section><h2 class="h2">Who played</h2>
        ${sets.length ? html`<ol class="plain recapsets">${sets.map(x => html`<li><time>${hm(x.at)}</time><span>${x.name}</span></li>`)}</ol>`
          : names.length ? html`<ul class="plain recapsets">${names.map(n => html`<li><span>${n}</span></li>`)}</ul>` : html`<p class="muted">The lineup wasn’t listed.</p>`}
        <p class="small"><a href="${hostHref(s)}">More from ${hostName(s)}</a></p></section>
      <section id="reviews" class="reviewsbox" aria-label="Reviews"></section>
    </div>

    ${sponsorStrip({ ...s, id })}
    <section><h2 class="h2">Catch them again</h2>
      ${next.length ? stubList(next) : html`<p class="muted">Nothing on the calendar from this lineup yet. <a href="${hostHref(s)}">Follow ${hostName(s)}</a> to hear first.</p>`}</section>
  </article>`);

  trackSponsorView({ ...s, id });
  showReviews(ctx, $('#reviews'), { ...s, id }, mine).then(() => { if (!$('#reviews').innerHTML.trim()) $('#reviews').innerHTML = String(html`<h2 class="h2">Reviews</h2><p class="muted">No reviews yet.</p>`); });
  $('#share').onclick = () => {
    const url = `${location.origin}/#/recap/${id}`;
    if (navigator.share) navigator.share({ title: `${s.title}: the recap`, url }).catch(() => {});
    else navigator.clipboard.writeText(url).then(() => toast('Link copied.', 'good'), () => toast(url));
  };
  $$('.recapgal button').forEach(b => b.onclick = () => {
    let i = +b.dataset.i;
    const d = modal(html`<figure class="lightbox"><img id="lbImg" alt=""><figcaption id="lbCap"></figcaption>
      <div class="row end"><button class="btn ghost sm" id="lbPrev">Previous</button><button class="btn ghost sm" id="lbNext">Next</button><button class="btn sm" data-close>Close</button></div></figure>`, { wide: true });
    const paint = () => { const p = photos[i]; $('#lbImg', d).src = p.photo; $('#lbImg', d).alt = p.caption || `Picture ${i + 1}`; $('#lbCap', d).textContent = `${i + 1} of ${photos.length}${p.caption ? ': ' + p.caption : ''}`; };
    const step = n => { i = (i + n + photos.length) % photos.length; paint(); };
    $('#lbPrev', d).onclick = () => step(-1); $('#lbNext', d).onclick = () => step(1);
    d.addEventListener('keydown', e => { if (e.key === 'ArrowLeft') step(-1); if (e.key === 'ArrowRight') step(1); });
    paint();
  });
}
