// Spotlight: pictures and fan reviews from recent shows. A band on the home page and a page at #/spotlight.
import { html, $, $$, fmt, modal } from '../ui.js';
import { stars } from './reviews.js';
import { empty } from './parts.js';

const hostHref = s => s.hostGroup ? `#/group/${s.hostGroup}` : `#/artist/${s.artistId}`;
const cover = (ctx, s) => s.photos[0] ? ctx.api.photoSrc(s.photos[0]) : s.flyer ? ctx.api.flyerSrc(s.id) : '';
const ratingLine = s => s.reviews ? html`<span class="spotrate">${stars(Math.round(s.rating))} <b>${s.rating.toFixed(1)}</b> <span class="muted">from ${s.reviews} review${s.reviews === 1 ? '' : 's'}</span></span>` : '';

let cache = null;
async function load(ctx) {
  if (cache && Date.now() - cache.t < 5 * 60e3) return cache.shows;
  const r = await ctx.api.spotlight().catch(() => ({ shows: [] }));
  cache = { t: Date.now(), shows: r.shows || [] };
  return cache.shows;
}

// home page band: a few recent shows, one picture and one quote each
export async function band(ctx, box) {
  if (!box) return;
  const shows = await load(ctx);
  if (!shows.length || !box.isConnected) return;
  box.innerHTML = String(html`<section class="spotband" aria-labelledby="spotH">
    <div class="row between wrap"><h2 class="h2 flush" id="spotH">Spotlight</h2><a class="linkish" href="#/spotlight">See recent shows</a></div>
    <p class="muted small">Pictures and reviews from shows that just happened.</p>
    <ul class="spotrow">${shows.slice(0, 4).map(s => { const img = cover(ctx, s), q = s.quotes[0]; return html`<li><a class="spotcard" href="#/spotlight?show=${s.id}">
      <span class="spotimg">${img ? html`<img src="${img}" alt="" loading="lazy">` : html`<span class="spotnone">${s.title}</span>`}${s.photos.length > 1 ? html`<span class="spotcount">${s.photos.length} pictures</span>` : ''}</span>
      <span class="spotbody"><b>${s.title}</b><span class="small muted">${fmt.date(s.startsAt)}, ${s.venue}</span>${ratingLine(s)}
        ${q ? html`<q class="small">${q.text.length > 110 ? q.text.slice(0, q.text.lastIndexOf(' ', 108)) + '…' : q.text}</q>` : ''}</span></a></li>`; })}</ul></section>`);
}

// #/spotlight: every recent show with pictures or good reviews
export async function page(ctx, params) {
  const shows = await load(ctx);
  if (ctx.stale()) return;
  ctx.main.innerHTML = String(html`<section class="page">
    <h1 class="poster tight">Spotlight</h1>
    <p class="lede">Pictures and fan reviews from the last few weeks of shows. Went to one? <a href="#/me">Leave a review</a> from your tickets.</p>
    ${shows.length ? shows.map(s => html`<article class="spotshow" id="s-${s.id}">
      <header class="spothead"><div class="spotdate"><span>${fmt.mon(s.startsAt)}</span><b>${fmt.dnum(s.startsAt)}</b></div>
        <div><h2 class="h2 flush"><a href="#/show/${s.id}">${s.title}</a></h2>
          <p class="muted">${s.artistName ? html`<a href="${hostHref(s)}">${s.artistName}</a>, ` : ''}${s.venue}${s.city ? `, ${s.city}` : ''}</p>${ratingLine(s)}</div></header>
      ${s.photos.length ? html`<div class="spotgrid n${Math.min(s.photos.length, 5)}">${s.photos.slice(0, 5).map((p, i) => html`<button class="spotpic" data-show="${s.id}" data-i="${i}" aria-label="Open picture ${i + 1} of ${s.photos.length}${p.caption ? `: ${p.caption}` : ''}">
        <img src="${ctx.api.photoSrc(p)}" alt="${p.caption || ''}" loading="lazy">${i === 4 && s.photos.length > 5 ? html`<span class="spotmore">+${s.photos.length - 5}</span>` : ''}</button>`)}</div>` : ''}
      ${s.quotes.length ? html`<div class="spotquotes">${s.quotes.map(q => html`<figure><blockquote>${q.text}</blockquote><figcaption>${stars(q.rating)} ${q.name}</figcaption></figure>`)}</div>` : ''}
    </article>`) : empty('Nothing here yet. Pictures and reviews from recent shows show up here.', html`<a class="btn ghost" href="#/">Find a show</a>`)}
  </section>`);
  $$('.spotpic').forEach(b => b.onclick = () => viewer(ctx, shows.find(s => s.id === b.dataset.show), Number(b.dataset.i)));
  if (params.show) document.getElementById(`s-${params.show}`)?.scrollIntoView({ block: 'start' });
}

function viewer(ctx, s, i) {
  const d = modal(html`<div class="spotview"><figure><img id="svImg" alt=""><figcaption id="svCap"></figcaption></figure>
    <div class="row between"><button class="btn ghost sm" id="svPrev">Previous</button><span class="small muted" id="svN"></span><button class="btn ghost sm" id="svNext">Next</button></div>
    <div class="row end"><a class="linkish" href="#/show/${s.id}">${s.title}</a><button class="btn" data-close>Close</button></div></div>`, { wide: true });
  const show = k => {
    i = (k + s.photos.length) % s.photos.length; const p = s.photos[i];
    $('#svImg', d).src = ctx.api.photoSrc(p); $('#svImg', d).alt = p.caption || `Picture from ${s.title}`;
    $('#svCap', d).textContent = p.caption || ''; $('#svN', d).textContent = `${i + 1} of ${s.photos.length}`;
  };
  $('#svPrev', d).onclick = () => show(i - 1); $('#svNext', d).onclick = () => show(i + 1);
  d.addEventListener('keydown', e => { if (e.key === 'ArrowLeft') show(i - 1); if (e.key === 'ArrowRight') show(i + 1); });
  if (s.photos.length < 2) { $('#svPrev', d).hidden = $('#svNext', d).hidden = true; }
  show(i);
}
