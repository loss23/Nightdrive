// Electronic press kit: one page an artist sends to venues, bookers and press. Pulls live numbers
// (shows played, tickets sold, followers, ratings) and adds what the artist writes: a press bio,
// quotes, photos, a stage plot and rider, and a booking contact. Printable, shareable at #/epk/:id.
import { html, $, fmt, toast, busy, spotifyInfo, spotifyPlayer, raw, imgUrl } from '../ui.js';
import { toMs } from '../logic.js';
import { field, photoInput, wirePhotos, appLink } from './parts.js';
import { stars } from './reviews.js';
import { qrSvg } from '../qr.js';

const linkList = s => String(s || '').split(/\s+/).filter(u => /^https?:\/\//.test(u)).slice(0, 8);
const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
const nice = n => n >= 10000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
// shortens text at a word boundary, for the printed page
const clip = (t, n) => { t = String(t || '').replace(/\s+/g, ' ').trim(); return t.length <= n ? t : t.slice(0, t.lastIndexOf(' ', n - 1) > n * .6 ? t.lastIndexOf(' ', n - 1) : n - 1).replace(/[,;:.\s]+$/, '') + '…'; };
export const epkLink = id => appLink(`epk/${id}`);

export async function page(ctx, params, id) {
  const a = await ctx.api.getArtist(id);
  if (!a || a.retired) throw new Error('This press kit doesn’t exist.');
  const [shows, followers, reviews] = await Promise.all([ctx.api.showsByArtist(id), ctx.api.followerCount(id).catch(() => 0), ctx.api.reviewsFor('artistId', id).catch(() => [])]);
  if (ctx.stale()) return;
  const e = a.epk || {}, now = Date.now(), own = ctx.user?.uid === id;
  const played = shows.filter(s => s.status !== 'cancelled' && toMs(s.startsAt) < now).sort((x, y) => toMs(y.startsAt) - toMs(x.startsAt));
  const upcoming = shows.filter(s => s.status !== 'cancelled' && toMs(s.startsAt) > now).sort((x, y) => toMs(x.startsAt) - toMs(y.startsAt)).slice(0, 5);
  const sold = played.reduce((n, s) => n + (s.sold || 0), 0), venues = new Set(played.map(s => s.venue)).size;
  const avg = reviews.length ? reviews.reduce((n, r) => n + r.rating, 0) / reviews.length : 0;
  const fanQuotes = reviews.filter(r => r.rating >= 4 && r.text && r.text.length > 20).slice(0, 3);
  const sp = spotifyInfo(a.spotify), photos = [a.photoURL, ...(e.photos || [])].filter(Boolean);
  const stats = [[played.length, played.length === 1 ? 'Show played' : 'Shows played'], [venues, venues === 1 ? 'Venue' : 'Venues'], [sold, 'Tickets sold'], [followers, followers === 1 ? 'Follower' : 'Followers']].filter(([n]) => n > 0);

  ctx.main.innerHTML = String(html`<article class="page epk">
    <header class="epk-head ${a.photoURL ? '' : 'nophoto'}">
      ${a.photoURL ? html`<img class="epk-photo" src="${a.photoURL}" alt="${a.name}">` : ''}
      <div>
        <p class="epk-kicker">Press kit</p>
        <h1 class="poster tight">${a.name}</h1>
        <p class="lede">${[a.kind === 'dj' ? 'DJ' : a.dj ? 'Artist and DJ' : '', a.genre, a.hood || a.city].filter(Boolean).join(', ')}</p>
        ${reviews.length ? html`<p>${stars(Math.round(avg))} <b>${avg.toFixed(1)}</b> <span class="muted">from ${reviews.length} fan review${reviews.length === 1 ? '' : 's'}</span></p>` : ''}
        <div class="row noprint">
          <button class="btn" id="epkPrint">Print or save as PDF</button>
          <button class="btn ghost" id="epkShare">Share</button>
          <a class="btn ghost" href="#/artist/${id}">Profile</a>
          ${own ? html`<a class="btn ghost" href="#/dash?tab=epk">Edit</a>` : ''}
        </div>
      </div>
    </header>
    ${stats.length ? html`<dl class="epk-stats">${stats.map(([n, l]) => html`<div><dt>${l}</dt><dd>${nice(n)}</dd></div>`)}</dl>` : ''}
    <div class="epk-cols">
      <div>
        <section><h2 class="h2">About</h2><p class="prose">${e.press || a.bio || `${a.name} plays shows on Nightdrive.`}</p></section>
        ${(e.quotes || []).length || fanQuotes.length ? html`<section><h2 class="h2">What people say</h2>
          ${(e.quotes || []).map(q => html`<blockquote class="epk-quote"><p>${q.text}</p>${q.source ? html`<cite>${q.source}</cite>` : ''}</blockquote>`)}
          ${fanQuotes.map(r => html`<blockquote class="epk-quote fan"><p>${r.text}</p><cite>${r.name || 'Fan'}, ${r.showTitle || 'a Nightdrive show'} ${stars(r.rating)}</cite></blockquote>`)}</section>` : ''}
        ${photos.length > 1 ? html`<section><h2 class="h2">Photos</h2><div class="epk-photos">${photos.filter(imgUrl).map((p, i) => html`<a href="${p}" target="_blank" rel="noopener" download="${a.name.replace(/\W+/g, '-')}-${i + 1}.jpg"><img src="${p}" alt="${a.name}, photo ${i + 1}" loading="lazy"></a>`)}</div>
          <p class="hint noprint">Open a photo to save it full size.</p></section>` : ''}
        ${sp ? html`<section class="noprint"><h2 class="h2">Listen</h2>${spotifyPlayer(sp, `${a.name} on Spotify`) || html`<a class="btn ghost" href="${sp.url}" target="_blank" rel="noopener">Listen on Spotify</a>`}</section>` : ''}
        ${e.stage || e.rider ? html`<section><h2 class="h2">Tech and rider</h2>
          ${e.stage ? html`<h3 class="h3">Stage and sound</h3><p class="prose pre">${e.stage}</p>` : ''}
          ${e.rider ? html`<h3 class="h3">Hospitality</h3><p class="prose pre">${e.rider}</p>` : ''}</section>` : ''}
      </div>
      <aside class="epk-side">
        <section class="card"><h2 class="h2 flush">Booking</h2>
          ${e.contact ? html`<p class="prose pre">${e.contact}</p>` : html`<p class="muted">Message ${a.name} through Nightdrive.</p>`}
          ${linkList(a.links).length ? html`<ul class="plain epk-links">${linkList(a.links).map(u => html`<li><a href="${u}" target="_blank" rel="noopener">${host(u)}</a></li>`)}${sp ? html`<li><a href="${sp.url}" target="_blank" rel="noopener">Spotify</a></li>` : ''}</ul>` : ''}
        </section>
        ${upcoming.length ? html`<section><h2 class="h2">Coming up</h2><ul class="plain epk-dates">${upcoming.map(s => html`<li><b>${fmt.date(s.startsAt)}</b> <a href="#/show/${s.id}">${s.title}</a><br><span class="muted">${s.venue}${s.city ? `, ${s.city}` : ''}</span></li>`)}</ul></section>` : ''}
        ${played.length ? html`<section><h2 class="h2">Recent shows</h2><ul class="plain epk-dates">${played.slice(0, 6).map(s => html`<li><b>${fmt.date(s.startsAt)}</b> ${s.venue}${s.sold ? html` <span class="muted">${s.sold} tickets</span>` : ''}</li>`)}</ul></section>` : ''}
        <section class="epk-qr"><div aria-hidden="true">${raw(qrSvg(epkLink(id)))}</div><p class="small muted">${epkLink(id).replace(/^https?:\/\//, '')}</p></section>
      </aside>
    </div>
    ${printSheet({ a, e, id, stats, avg, reviews, fanQuotes, played, upcoming, sp })}
  </article>`);
  // the PDF gets a useful file name
  $('#epkPrint').onclick = () => { const t = document.title; document.title = `${a.name} press kit`; window.print(); document.title = t; };
  $('#epkShare').onclick = async () => {
    const url = epkLink(id);
    if (navigator.share) { try { await navigator.share({ title: `${a.name}: press kit`, url }); return; } catch { return; } }
    try { await navigator.clipboard.writeText(url); toast('Link copied.', 'good'); } catch { toast(url); }
  };
}

// Desk tab: write the press kit.
export async function deskTab(ctx) {
  const a = ctx.artist, e = a.epk || {};
  const q = (e.quotes || []).concat([{}, {}, {}]).slice(0, Math.max(3, (e.quotes || []).length));
  return {
    html: html`<form class="card form" id="epkForm">
      <div class="row between wrap"><h2 class="h2 flush">Press kit</h2><a class="btn ghost sm" href="#/epk/${ctx.user.uid}">View your press kit</a></div>
      <p class="muted">A one-page kit for venues, bookers and press. Your show count, tickets sold, followers and fan ratings are added for you and stay up to date.</p>
      ${field('Press bio', html`<textarea name="press" rows="6" maxlength="3000" placeholder="A longer bio for press: where you’re from, your sound, notable shows and releases.">${e.press || ''}</textarea>`, 'Leave empty to use your profile bio.')}
      <fieldset><legend class="lbl">Press quotes</legend>
        ${q.map((x, i) => html`<div class="grid2"><input name="qt${i}" maxlength="300" placeholder="Quote" value="${x.text || ''}" aria-label="Quote ${i + 1}"><input name="qs${i}" maxlength="80" placeholder="Who said it" value="${x.source || ''}" aria-label="Source ${i + 1}"></div>`)}
        <p class="hint">Good fan reviews of your shows are added too.</p></fieldset>
      <fieldset><legend class="lbl">Photos</legend><p class="hint">Up to 4, besides your profile photo. Press can save them from the kit.</p>
        <div class="epk-photoedit">${[0, 1, 2, 3].map(i => photoInput(`ph${i}`, (e.photos || [])[i]))}</div></fieldset>
      ${field('Stage and sound', html`<textarea name="stage" rows="4" maxlength="2000" placeholder="Lineup and stage plot, inputs, monitors, backline you bring or need.">${e.stage || ''}</textarea>`)}
      ${field('Hospitality rider', html`<textarea name="rider" rows="3" maxlength="1500" placeholder="Green room, drinks, meals, guest list spots, parking.">${e.rider || ''}</textarea>`)}
      ${field('Booking contact', html`<textarea name="contact" rows="2" maxlength="300" placeholder="Name, email, phone (shown on the kit)">${e.contact || ''}</textarea>`, 'This is shown to anyone with the link.')}
      <div class="row end"><button class="btn">Save press kit</button></div>
    </form>`,
    wire(root) {
      wirePhotos(root, ctx);
      const f = $('#epkForm', root);
      f.onsubmit = ev => { ev.preventDefault(); busy(ev.submitter, async () => {
        const v = Object.fromEntries(new FormData(f));
        const quotes = q.map((_, i) => ({ text: (v[`qt${i}`] || '').trim(), source: (v[`qs${i}`] || '').trim() })).filter(x => x.text).slice(0, 6);
        const photos = [0, 1, 2, 3].map(i => v[`ph${i}`]).filter(Boolean);
        await ctx.api.saveArtist({ epk: { press: v.press.trim(), stage: v.stage.trim(), rider: v.rider.trim(), contact: v.contact.trim(), quotes, photos } });
        await ctx.refresh();
        toast('Press kit saved.', 'good');
        ctx.go(`#/epk/${ctx.user.uid}`);
      }); };
    },
  };
}

// The printed press kit: one Letter page, black on white, same fonts in every theme.
function printSheet({ a, e, id, stats, avg, reviews, fanQuotes, played, upcoming, sp }) {
  const press = (e.quotes || []).filter(q => q.text);
  // on paper, one show or one venue undersells an act: those counts show from 3 up
  const sheetStats = stats.filter(([n, l]) => !/^(Show|Venue)/.test(l) || n >= 3);
  const quotes = [...press.map(q => ({ text: q.text, by: q.source })), ...fanQuotes.filter(r => r.text.length >= 35).map(r => ({ text: r.text, by: `${r.name || 'Fan'}, Nightdrive review` }))].slice(0, 3);
  const links = [...linkList(a.links).map(host), ...(sp ? ['Spotify'] : [])].slice(0, 5);
  const url = epkLink(id).replace(/^https?:\/\//, '');
  const what = [a.kind === 'dj' ? 'DJ' : a.dj ? 'Artist and DJ' : '', a.genre, a.hood || a.city].filter(Boolean).join(', ');
  const tech = [e.stage && ['Stage and sound', clip(e.stage, 260)], e.rider && ['Hospitality', clip(e.rider, 200)]].filter(Boolean);
  return html`<div class="epk-sheet" aria-hidden="true">
    <header class="es-head">
      ${a.photoURL ? html`<img class="es-photo" src="${a.photoURL}" alt="">` : ''}
      <div class="es-id">
        <p class="es-kick">Press kit</p>
        <h1 class="es-name">${a.name}</h1>
        ${what ? html`<p class="es-what">${what}</p>` : ''}
        ${reviews.length ? html`<p class="es-rate">${avg.toFixed(1)} out of 5 from ${reviews.length} fan review${reviews.length === 1 ? '' : 's'}</p>` : ''}
      </div>
      <div class="es-contact">
        <p class="es-lbl">Booking</p>
        <p class="es-pre">${e.contact ? String(e.contact).split('\n').map(l => l.trim()).filter(Boolean).slice(0, 4).join('\n').slice(0, 200) : 'Through Nightdrive'}</p>
        ${links.length ? html`<p class="es-links">${links.join('   ')}</p>` : ''}
      </div>
    </header>
    ${sheetStats.length ? html`<dl class="es-stats">${sheetStats.map(([n, l]) => html`<div><dd>${nice(n)}</dd><dt>${l}</dt></div>`)}</dl>` : ''}
    <div class="es-body">
      <div class="es-main">
        <h2 class="es-lbl">About</h2>
        <p class="es-bio">${clip(e.press || a.bio || `${a.name} plays shows on Nightdrive.`, 760)}</p>
        ${quotes.length ? html`<h2 class="es-lbl">What people say</h2>${quotes.map(q => html`<blockquote class="es-quote"><p>${clip(q.text, 170)}</p>${q.by ? html`<cite>${q.by}</cite>` : ''}</blockquote>`)}` : ''}
        ${tech.length ? html`<h2 class="es-lbl">Tech and rider</h2>${tech.map(([h, t]) => html`<p class="es-tech"><b>${h}.</b> ${t}</p>`)}` : ''}
      </div>
      <aside class="es-side">
        ${upcoming.length ? html`<h2 class="es-lbl">Upcoming</h2><ul class="es-dates">${upcoming.slice(0, 4).map(s => html`<li><b>${fmt.date(s.startsAt)}</b><span>${clip(s.venue, 34)}${s.city ? `, ${s.city}` : ''}</span></li>`)}</ul>` : ''}
        ${played.length ? html`<h2 class="es-lbl">Recent shows</h2><ul class="es-dates">${played.slice(0, 4).map(s => html`<li><b>${fmt.date(s.startsAt)}</b><span>${clip(s.venue, 34)}${s.sold ? `, ${s.sold} tickets` : ''}</span></li>`)}</ul>` : ''}
        <div class="es-qr">${raw(qrSvg(epkLink(id), { label: 'Press kit link' }))}<p>Photos, music and the latest dates</p></div>
      </aside>
    </div>
    <div class="es-foot"><span>${url}</span><span>Updated ${new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}</span></div>
  </div>`;
}
