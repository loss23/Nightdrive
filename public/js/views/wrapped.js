// Year in review (#/year?y=2026): a fan's year on Nightdrive from their own tickets: shows they went to, the artists
// and venues, their most-seen act, busiest month and top genres. One page of cards, plus a story-sized picture
// (1080 x 1920) to save or share. Everything is worked out on the phone from tickets they already have.
import { html, $, toast } from '../ui.js';
import { toMs } from '../logic.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const top = (m, n = 1) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
const bump = (m, k) => k && m.set(k, (m.get(k) || 0) + 1);

export async function yearStats(ctx, year) {
  const tickets = (await ctx.api.myTickets()).filter(t => t.status !== 'refunded' && t.status !== 'void' && new Date(toMs(t.startsAt)).getFullYear() === year && toMs(t.startsAt) < Date.now());
  // one entry per show; "went" means a ticket was scanned in
  const byShow = new Map();
  for (const t of tickets) { const s = byShow.get(t.showId) || { ...t, went: false }; s.went ||= t.status === 'used'; byShow.set(t.showId, s); }
  const shows = [...byShow.values()].sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt));
  const went = shows.filter(s => s.went), counted = went.length ? went : shows;
  const docs = (await Promise.all(counted.slice(0, 60).map(s => ctx.api.getShow(s.showId).catch(() => null)))).filter(Boolean);
  const artists = new Map(), venues = new Map(), cities = new Map(), months = new Map(), genres = new Map();
  for (const s of counted) { bump(artists, s.artistName); bump(venues, s.venue); bump(months, new Date(toMs(s.startsAt)).getMonth()); }
  for (const d of docs) { bump(cities, d.city); for (const g of String(d.genre || '').split(/[,/]/).map(x => x.trim()).filter(Boolean)) bump(genres, g); for (const o of d.otherArtists || []) bump(artists, o); }
  return { year, n: counted.length, went: went.length, scanned: !!went.length, artists: artists.size, venues: venues.size, cities: cities.size,
    topArtist: top(artists)[0], topVenue: top(venues)[0], topMonth: top(months)[0], genres: top(genres, 3).map(x => x[0]),
    first: counted[0], last: counted.at(-1) };
}

export async function page(ctx, params) {
  if (!ctx.requireUser()) return;
  const now = new Date(), year = Number(params.y) || (now.getMonth() < 2 ? now.getFullYear() - 1 : now.getFullYear());
  const st = await yearStats(ctx, year);
  if (ctx.stale()) return;
  const name = (ctx.user.name || '').split(' ')[0];
  if (!st.n) {
    ctx.main.innerHTML = String(html`<section class="page narrow wrapped"><h1 class="poster tight">Your ${year}</h1>
      <p class="lede">No shows on Nightdrive in ${year} yet. Find one this week and next year’s card writes itself.</p>
      <a class="btn" href="#/">Find a show</a>${year > 2025 ? html` <a class="btn ghost" href="#/year?y=${year - 1}">See ${year - 1}</a>` : ''}</section>`);
    return;
  }
  const cards = [
    html`<article class="wcard w1"><span class="wk">${name ? `${name}’s` : 'Your'} ${year}</span><b class="wbig">${st.n}</b><span class="wlbl">show${st.n === 1 ? '' : 's'}${st.scanned ? '' : ' with tickets'}</span><p>${st.artists} artist${st.artists === 1 ? '' : 's'} · ${st.venues} venue${st.venues === 1 ? '' : 's'}${st.cities > 1 ? ` · ${st.cities} cities` : ''}</p></article>`,
    st.topArtist && html`<article class="wcard w2"><span class="wk">Most seen</span><b class="wname">${st.topArtist[0]}</b><p>${st.topArtist[1] > 1 ? `${st.topArtist[1]} times. They should know your face by now.` : 'Your first one this year.'}</p></article>`,
    st.topVenue && html`<article class="wcard w3"><span class="wk">Home base</span><b class="wname">${st.topVenue[0]}</b><p>${st.topVenue[1] > 1 ? `${st.topVenue[1]} nights there.` : 'Where it happened.'}</p></article>`,
    st.topMonth && st.n > 2 && html`<article class="wcard w4"><span class="wk">Busiest month</span><b class="wname">${MONTHS[st.topMonth[0]]}</b><p>${st.topMonth[1]} show${st.topMonth[1] === 1 ? '' : 's'} in one month.</p></article>`,
    st.genres.length && html`<article class="wcard w5"><span class="wk">Your sound</span><b class="wname">${st.genres.join(' · ')}</b></article>`,
    st.first && html`<article class="wcard w6"><span class="wk">First show of ${year}</span><b class="wname">${st.first.showTitle}</b><p>${new Date(toMs(st.first.startsAt)).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })} at ${st.first.venue}</p></article>`,
  ].filter(Boolean);
  ctx.main.innerHTML = String(html`<section class="page narrow wrapped">
    <h1 class="poster tight">Your ${year} on Nightdrive</h1>
    <div class="wcards">${cards}</div>
    <div class="row center wshare"><button class="btn" id="wShare">Share my ${year}</button><button class="btn ghost" id="wSave">Save the picture</button></div>
    ${year > 2025 ? html`<p class="center small"><a href="#/year?y=${year - 1}">See ${year - 1}</a></p>` : ''}
  </section>`);
  const pic = () => storyImage(st, name);
  $('#wSave').onclick = async () => { const b = await pic(); const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(b), download: `my-${year}-on-nightdrive.png` }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
  $('#wShare').onclick = async () => {
    const b = await pic(), file = new File([b], `my-${year}-on-nightdrive.png`, { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], text: `My ${year} in live music on Nightdrive` }); } catch {} }
    else { $('#wSave').click(); toast('Saved the picture. Post it to your story.'); }
  };
}

// the story picture, drawn on a canvas
async function storyImage(st, name) {
  await document.fonts?.ready;
  const c = Object.assign(document.createElement('canvas'), { width: 1080, height: 1920 }), x = c.getContext('2d');
  const disp = getComputedStyle(document.documentElement).getPropertyValue('--display').trim() || 'Impact, sans-serif';
  const body = getComputedStyle(document.documentElement).getPropertyValue('--body').trim() || 'system-ui, sans-serif';
  // night sky to sunset
  const g = x.createLinearGradient(0, 0, 0, 1920);
  g.addColorStop(0, '#0b0618'); g.addColorStop(.55, '#2a0f3d'); g.addColorStop(1, '#ff4fa3');
  x.fillStyle = g; x.fillRect(0, 0, 1080, 1920);
  // striped sun
  const sun = x.createLinearGradient(0, 1220, 0, 1540); sun.addColorStop(0, '#ffc46b'); sun.addColorStop(1, '#ff4fa3');
  x.save(); x.beginPath(); x.arc(540, 1540, 320, Math.PI, 0); x.closePath(); x.clip(); x.fillStyle = sun; x.fillRect(220, 1220, 640, 320);
  x.fillStyle = '#2a0f3d'; for (let i = 0; i < 6; i++) x.fillRect(220, 1370 + i * 28, 640, 6 + i * 2); x.restore();
  // road lines
  x.strokeStyle = 'rgba(168, 117, 255, .55)'; x.lineWidth = 3;
  for (let i = -6; i <= 6; i++) { x.beginPath(); x.moveTo(540 + i * 40, 1540); x.lineTo(540 + i * 260, 1920); x.stroke(); }
  for (let j = 0; j < 6; j++) { const yy = 1540 + Math.pow(j / 5, 1.8) * 380; x.beginPath(); x.moveTo(0, yy); x.lineTo(1080, yy); x.stroke(); }
  // canvas fonts are "weight size family"; long names shrink to fit
  const text = (t, y, size, family, color, weight = 400, max = 940) => {
    const f = s => `${weight} ${s}px ${family}`;
    let s = size; x.font = f(s); x.fillStyle = color; x.textAlign = 'center';
    while (x.measureText(t).width > max && s > 30) { s -= 4; x.font = f(s); }
    x.fillText(t, 540, y);
  };
  text('NIGHTDRIVE', 150, 56, disp, '#ff8a3d');
  text(`${name ? `${name}’s` : 'My'} ${st.year}`, 250, 64, body, '#f4eefe', 700);
  text(String(st.n), 540, 280, disp, '#ffd447');
  text(`show${st.n === 1 ? '' : 's'}`, 620, 60, body, '#f4eefe', 700);
  let y = 740;
  const row = (k, v) => { if (!v) return; text(k, y, 36, body, 'rgba(244,238,254,.75)', 600); text(v, y + 76, 70, disp, '#ffffff'); y += 160; };
  row('Most seen', st.topArtist?.[0]); row('Home base', st.topVenue?.[0]); row('Artists and venues', `${st.artists} artists · ${st.venues} venues`);
  text('nightdrive.life', 1860, 40, body, '#ffffff', 700);
  return new Promise(res => c.toBlob(res, 'image/png'));
}
