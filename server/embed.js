// Ticket widgets for other websites. A venue, an artist's own site or a blog puts an <iframe> (or the
// /embed.js script, which makes the iframe and sizes it) on their page:
//   /embed/show/<id>     one show: date, venue, price, what's left, and a Get tickets button
//   /embed/artist/<id>   an artist's or coordinator's upcoming shows, each with its own button
//   /embed/book/<id>     an artist's booking box: starting rate, what they take, and a Request a booking button
// Buying happens on Nightdrive in a new tab (payments and sign-in don't work inside someone else's page).
// Options in the query string: theme=dark|light, accent=<hex without #>, limit=<1-20> (artist list).
import * as L from './logic.js';

export const EMBED_PATH = /^\/embed\/(show|artist|studio|book)\/([A-Za-z0-9_-]{1,64})\/?$/;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TZ = 'America/Chicago';
const part = (ms, o) => new Date(ms).toLocaleString('en-US', { timeZone: TZ, ...o });
const money = c => `$${(c / 100).toFixed(c % 100 ? 2 : 0)}`;

// what the widget says about one show, or null if it shouldn't be shown
export function showInfo(id, s, now = Date.now()) {
  if (!s || s.hidden || !L.isAnnounced(s, now)) return null;
  const start = L.toMs(s.startsAt);
  if (!start) return null;
  const past = start < now - 3 * 3600e3, cancelled = s.status === 'cancelled';
  const prices = L.tiersOf(s).map(t => L.priceNow(s, t, now).price).filter(p => p > 0);
  const door = L.doorPrice(s);
  const left = L.showLeft(s, now), sale = L.saleState(s, now);
  let status = 'on', label = 'Get tickets';
  if (cancelled) { status = 'off'; label = 'Cancelled'; }
  else if (past) { status = 'off'; label = 'This show happened'; }
  else if (left === 0) { status = 'out'; label = s.waitlist !== false ? 'Sold out: join the waitlist' : 'Sold out'; }
  else if (sale.state === 'soon') { status = 'soon'; label = `On sale ${part(sale.at, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`; }
  else if (!prices.length && !(s.payAtDoor && door)) label = 'RSVP free';
  return {
    id, title: s.title || 'Show', host: s.hostName || s.artistName || '', venue: s.venue || '', city: s.city || '', start, photo: !!s.photoURL,
    price: prices.length ? `${prices.length > 1 && Math.min(...prices) !== Math.max(...prices) ? 'From ' : ''}${money(Math.min(...prices))}` : s.payAtDoor && door ? `${money(door)} at the door` : 'Free',
    left: status === 'on' && left != null && left <= 25 ? left : null, status, label, ages: s.ages || '',
  };
}

function style(theme, accent) {
  const light = theme === 'light';
  const a = /^[0-9a-f]{3}([0-9a-f]{3})?$/i.test(accent || '') ? `#${accent}` : '';
  return `:root{--bg:${light ? '#ffffff' : '#120b1f'};--fg:${light ? '#17121f' : '#f4eefc'};--mute:${light ? '#5d566a' : '#b3a8c9'};--line:${light ? '#e3dfea' : '#2e2442'};
--acc:${a || (light ? '#c2187a' : '#ff4fa3')};--acc2:${a || (light ? '#6b2bd9' : '#a875ff')};--btnfg:${a ? '#fff' : light ? '#fff' : '#1a0e26'}}
*{box-sizing:border-box}html,body{margin:0;background:transparent}
body{font:15px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--fg)}
.nd{background:var(--bg);border:1px solid var(--line);border-radius:14px;overflow:hidden}
.show{display:flex;gap:14px;align-items:center;padding:14px 16px}
.show+.show{border-top:1px solid var(--line)}
.date{flex:none;width:52px;text-align:center;line-height:1.05}
.date small{display:block;font-size:12px;font-weight:700;color:var(--mute);text-transform:uppercase;letter-spacing:.04em}
.date b{display:block;font-size:26px;font-weight:800}
.img{flex:none;width:64px;height:64px;border-radius:10px;object-fit:cover;background:var(--line)}
.info{flex:1;min-width:0}
.info h2{margin:0;font-size:16px;font-weight:800;line-height:1.25;overflow-wrap:anywhere}
.info p{margin:2px 0 0;color:var(--mute);font-size:13.5px}
.info .price{color:var(--fg);font-weight:700}
.left{color:var(--acc)}
.btn{flex:none;display:inline-block;padding:10px 16px;border-radius:999px;font-weight:800;font-size:14px;text-decoration:none;color:var(--btnfg);background:linear-gradient(90deg,var(--acc),var(--acc2));white-space:nowrap}
.btn:focus-visible{outline:3px solid var(--acc2);outline-offset:2px}
.btn.off{background:transparent;color:var(--mute);border:1px solid var(--line)}
.stuhead{display:flex;gap:14px;align-items:center;padding:14px 16px;border-bottom:1px solid var(--line)}.stuhead h2{font-size:19px}
.foot{display:flex;justify-content:space-between;gap:8px;padding:8px 16px;border-top:1px solid var(--line);font-size:12px;color:var(--mute)}
.foot a{color:var(--mute)}
.empty{padding:18px 16px;color:var(--mute)}
.bk{padding:14px 16px;display:flex;flex-direction:column;gap:10px;align-items:flex-start}.bk p{margin:0}.bk .note{color:var(--mute);font-size:13.5px}
@media (max-width:480px){.show{gap:10px;padding:12px}.img{display:none}.date{width:40px}.date b{font-size:22px}.info h2{font-size:15px}.btn{padding:8px 12px;font-size:13px;white-space:normal;max-width:96px;text-align:center}.bk .btn{max-width:none;white-space:nowrap;padding:10px 18px;font-size:14px}}`;
}

function showRow(origin, i, { photo = false } = {}) {
  const href = `${origin}/show/${i.id}?ref=embed`;
  const when = part(i.start, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  return `<div class="show">
  <div class="date"><small>${esc(part(i.start, { month: 'short' }))}</small><b>${esc(part(i.start, { day: 'numeric' }))}</b></div>
  ${photo && i.photo ? `<img class="img" src="${origin}/og/show/${esc(i.id)}" alt="" loading="lazy">` : ''}
  <div class="info"><h2>${esc(i.title)}</h2>
    <p>${esc([when, i.venue + (i.city ? `, ${i.city}` : '')].filter(Boolean).join(' · '))}</p>
    <p><span class="price">${esc(i.price)}</span>${i.ages ? ` · ${esc(i.ages)}` : ''}${i.left != null ? ` · <span class="left">${i.left} left</span>` : ''}</p></div>
  ${i.status === 'off' ? `<span class="btn off">${esc(i.label)}</span>` : `<a class="btn${i.status === 'soon' ? ' off' : ''}" href="${esc(href)}" target="_blank" rel="noopener">${esc(i.label)}</a>`}
</div>`;
}

function page({ title, body, css, origin, by = 'Tickets' }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} | Nightdrive</title><meta name="robots" content="noindex"><style>${css}</style></head>
<body><div class="nd">${body}<div class="foot"><span>${by} by <a href="${origin}/" target="_blank" rel="noopener">Nightdrive</a></span></div></div>
<script>(function(){var last=0;function send(){var h=Math.ceil(document.documentElement.scrollHeight);if(h!==last){last=h;parent.postMessage({nightdrive:'size',h:h,id:location.pathname},'*')}}
addEventListener('load',send);new ResizeObserver(send).observe(document.body);send()})();</script></body></html>`;
}

// db: Firestore client
export async function embedPage(req, { db, now = Date.now() }) {
  const url = new URL(req.url), [, kind, id] = url.pathname.match(EMBED_PATH);
  const origin = url.origin, q = url.searchParams;
  const css = style(q.get('theme'), q.get('accent'));
  const photo = q.get('photo') !== '0';
  let title = 'Tickets', body = '';
  try {
    if (kind === 'studio') {
      const [st, rooms] = await Promise.all([db.doc(`studios/${id}`).get(), db.collection('rooms').where('studioId', '==', id).get()]);
      const s = st.exists ? st.data() : null;
      title = s ? `Book ${s.name}` : 'Studio not found';
      const list = s ? rooms.docs.map(d => ({ id: d.id, ...d.data() })).filter(r => r.active !== false).sort((a, b) => (a.rate || 0) - (b.rate || 0)) : [];
      body = !s ? `<p class="empty">This studio isn’t available.</p>`
        : `<div class="stu"><div class="stuhead">${s.photoURL ? `<img class="img" src="${origin}/og/studio/${esc(id)}" alt="">` : ''}<div class="info"><h2>${esc(s.name)}</h2><p>${esc(s.address || s.city || '')}</p></div></div>`
          + (list.length ? list.map(r => `<div class="show"><div class="info"><h2>${esc(r.name)}</h2><p><span class="price">${money(r.rate || 0)}/hr</span> · ${r.minHours || 1}-hour minimum${r.depositPct ? ` · ${r.depositPct}% deposit` : ''}</p>${r.gear ? `<p>${esc(String(r.gear).slice(0, 120))}</p>` : ''}</div>`
            + (s.payoutsReady ? `<a class="btn" href="${esc(`${origin}/studio/${id}?room=${r.id}&ref=embed`)}" target="_blank" rel="noopener">Book</a>` : `<span class="btn off">Booking soon</span>`) + '</div>').join('')
            : `<p class="empty">No rooms listed yet.</p>`) + '</div>';
    } else if (kind === 'book') {
      const [a, b] = await Promise.all([db.doc(`artists/${id}`).get(), db.doc(`artistBooking/${id}`).get()]);
      const artist = a.exists ? a.data() : null, prefs = b.exists ? b.data() : null;
      const ok = artist && !artist.hidden && !artist.retired && artist.kind !== 'organizer' && artist.kind !== 'media';
      const profile = `${origin}/artist/${esc(id)}`;
      title = ok ? `Book ${artist.name}` : 'Booking';
      body = !ok ? `<p class="empty">This artist isn’t available.</p>`
        : `<div class="stuhead">${artist.photoURL ? `<img class="img" src="${origin}/og/artist/${esc(id)}" alt="">` : ''}<div class="info"><h2>Book ${esc(artist.name)}</h2><p>${esc([artist.genre, artist.hood || artist.city].filter(Boolean).join(' · '))}</p></div></div>`
          + (prefs?.open ? `<div class="bk">${prefs.rateFrom ? `<p><span class="price">From ${money(prefs.rateFrom)}</span></p>` : ''}${prefs.takes ? `<p>Takes: ${esc(String(prefs.takes).slice(0, 200))}</p>` : ''}${prefs.note ? `<p class="note">${esc(String(prefs.note).slice(0, 300))}</p>` : ''}
<a class="btn" href="${profile}?book=1&amp;ref=embed" target="_blank" rel="noopener">Request a booking</a></div>`
            : `<p class="empty">${esc(artist.name)} isn’t taking booking requests right now. <a target="_blank" href="${profile}" rel="noopener">Follow them on Nightdrive</a>.</p>`);
    } else if (kind === 'show') {
      const snap = await db.doc(`shows/${id}`).get(), info = showInfo(id, snap.exists ? snap.data() : null, now);
      title = info ? info.title : 'Show not found';
      body = info ? showRow(origin, info, { photo }) : `<p class="empty">This show isn’t available.</p>`;
    } else {
      const limit = Math.max(1, Math.min(20, parseInt(q.get('limit')) || 6));
      const [a, shows] = await Promise.all([db.doc(`artists/${id}`).get(), db.collection('shows').where('artistId', '==', id).get()]);
      const artist = a.exists ? a.data() : null;
      title = artist?.name ? `${artist.name}: upcoming shows` : 'Upcoming shows';
      const list = artist && !artist.hidden && !artist.retired ? shows.docs.filter(d => !d.data().private).map(d => showInfo(d.id, d.data(), now)).filter(i => i && i.status !== 'off').sort((x, y) => x.start - y.start).slice(0, limit) : [];
      body = list.length ? list.map(i => showRow(origin, i, { photo })).join('')
        : `<p class="empty">${artist ? `No upcoming shows right now. <a target="_blank" href="${origin}/${artist.kind === 'organizer' ? 'coordinator' : 'artist'}/${esc(id)}" rel="noopener">Follow ${esc(artist.name)} on Nightdrive</a> to hear about the next one.` : 'Not found.'}</p>`;
    }
  } catch { body = `<p class="empty">Tickets can’t load right now. <a target="_blank" href="${origin}/${kind}/${esc(id)}" rel="noopener">See them on Nightdrive</a>.</p>`; }
  return new Response(page({ title, body, css, origin, by: kind === 'studio' || kind === 'book' ? 'Booking' : 'Tickets' }), {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=60',
      // any website may show this page in a frame; nothing on it can act for the viewer
      'Content-Security-Policy': "frame-ancestors *; default-src 'none'; img-src 'self' https: data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    },
  });
}
