// Studios directory and the studio page where artists book sessions.
import { html, $, $$, fmt, money, toast, busy, avatar, mapsLink } from '../ui.js';
import { distanceMiles, bookingQuote, checkBookingRequest, liveSlots, overlaps, hourLabel } from '../logic.js';
import { empty, shareStudio } from './parts.js';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const hoursText = s => `${(s.openDays || [0, 1, 2, 3, 4, 5, 6]).length === 7 ? 'every day' : (s.openDays || []).map(d => DAYS[d]).join(', ')}, ${hourLabel(s.openHour ?? 10)}–${hourLabel(s.closeHour ?? 24)}`;

export async function list(ctx) {
  const studios = await ctx.api.listStudios();
  const rooms = Object.fromEntries(await Promise.all(studios.map(async s => [s.id, await ctx.api.listRooms(s.id)])));
  if (ctx.stale()) return;
  let loc = null; try { loc = JSON.parse(localStorage.getItem('bl_loc')); } catch {}
  loc ||= ctx.profile?.lat != null ? ctx.profile : null;
  const rows = studios.map(s => ({ s, d: distanceMiles(loc, s), r: rooms[s.id].filter(r => r.active !== false) })).sort((a, b) => (a.d ?? 1e9) - (b.d ?? 1e9));
  ctx.main.innerHTML = String(html`<section class="page">
    <h1 class="poster">Studios</h1>
    <p class="lede">Recording studios near you. Look through their rooms and gear, and book by the hour.</p>
    <ul class="studios">${rows.map(({ s, d, r }) => html`<li><a href="#/studio/${s.id}">
      ${avatar(s.name, s.photoURL, 'sq')}
      <span class="sinfo"><b>${s.name}</b><span class="muted">${s.address || s.city}${d != null ? `, ${fmt.miles(d)}` : ''}</span>
      <span>${r.length} room${r.length === 1 ? '' : 's'}${r.length ? `, from ${money(Math.min(...r.map(x => x.rate)))}/hr` : ''}</span></span></a></li>`)}</ul>
    ${rows.length ? '' : empty('No studios have signed up yet.', html`<a class="btn" href="#/welcome">Register your studio</a>`)}
  </section>`);
}

export async function studio(ctx, params, id) {
  const s = await ctx.api.getStudio(id);
  if (!s) throw new Error('This studio doesn’t exist.');
  const rooms = (await ctx.api.listRooms(id)).filter(r => r.active !== false);
  if (ctx.stale()) return;
  if (params.released) toast('Checkout cancelled. That time is open again.');
  const own = ctx.user?.uid === id;
  const st = { room: rooms.find(r => r.id === params.room) || rooms[0], date: params.date || nextOpenDay(s), hours: null, start: null };
  st.hours = Math.max(2, st.room?.minHours || 1);

  ctx.main.innerHTML = String(html`<section class="page">
    <header class="profile">
      ${avatar(s.name, s.photoURL, 'xl sq')}
      <div>
        <h1 class="poster tight">${s.name}</h1>
        <p><a href="${mapsLink({ venue: s.name, address: s.address })}" target="_blank" rel="noopener">${s.address || s.city}</a></p>
        <p class="muted">Open ${hoursText(s)}</p>
        <div class="row"><button class="btn ghost" id="shareStudio">Share</button>${own ? html`<a class="btn ghost" href="#/studio-dash">Manage studio</a>` : ''}</div>
      </div>
    </header>
    ${s.bio ? html`<p class="prose">${s.bio}</p>` : ''}
    <h2 class="h2">Rooms</h2>
    ${rooms.length ? html`<div class="rooms">${rooms.map(r => html`<button class="room" data-room="${r.id}" aria-pressed="${r.id === st.room?.id}">
      <b>${r.name}</b><span class="price">${money(r.rate)}/hr</span>
      <span class="muted small">${r.minHours}-hour minimum, ${r.depositPct}% deposit</span>${r.gear ? html`<span class="small">${r.gear}</span>` : ''}</button>`)}</div>` : empty('This studio hasn’t listed any rooms yet.')}
    ${rooms.length ? html`<section class="booker" aria-labelledby="bk">
      <h2 class="h2" id="bk">Book a session</h2>
      <div class="row">
        <label class="field"><span class="lbl">Date</span><input type="date" id="date" min="${fmt.ymd(Date.now())}" value="${st.date}"></label>
        <label class="field"><span class="lbl">Length</span><select id="hours"></select></label>
      </div>
      <p class="lbl">Start time</p>
      <div class="slots" id="slots" role="radiogroup" aria-label="Start time"></div>
      <div id="summary"></div>
    </section>` : ''}
  </section>`);
  $('#shareStudio').onclick = () => shareStudio({ ...s, hoursLine: `open ${hoursText(s)}` }, id);
  if (!rooms.length) return;

  const paintHours = () => {
    const min = st.room.minHours || 1, max = Math.min(12, (s.closeHour ?? 24) - (s.openHour ?? 10));
    st.hours = Math.min(Math.max(st.hours, min), max);
    $('#hours').innerHTML = String(html`${Array.from({ length: max - min + 1 }, (_, i) => min + i).map(h => html`<option value="${h}" ${h === st.hours ? 'selected' : ''}>${h} hour${h > 1 ? 's' : ''}</option>`)}`);
  };
  const paintSlots = async () => {
    st.start = null;
    $('#summary').innerHTML = '';
    const day = new Date(st.date + 'T12:00:00');
    if (!(s.openDays || [0, 1, 2, 3, 4, 5, 6]).includes(day.getDay())) { $('#slots').innerHTML = String(html`<p class="muted">Closed on ${DAYS[day.getDay()]}s. Pick another date.</p>`); return; }
    const taken = liveSlots(await ctx.api.getBusy(st.room.id, st.date), Date.now());
    const open = s.openHour ?? 10, close = s.closeHour ?? 24, now = Date.now();
    const btns = [];
    for (let h = open; h + st.hours <= close; h++) {
      const startMs = new Date(st.date + 'T00:00:00').getTime() + h * 3600e3;
      const clash = taken.some(t => overlaps(h, st.hours, t.start, t.hours));
      const gone = startMs < now;
      btns.push(html`<button role="radio" aria-checked="false" data-h="${h}" ${clash || gone ? 'disabled' : ''} title="${clash ? 'Booked' : gone ? 'Already passed' : ''}">${hourLabel(h)}</button>`);
    }
    $('#slots').innerHTML = btns.length ? String(html`${btns}`) : String(html`<p class="muted">The studio isn’t open long enough for ${st.hours} hours.</p>`);
    if (btns.length && !$$('#slots button:not([disabled])').length) $('#slots').insertAdjacentHTML('beforeend', String(html`<p class="muted wide">Fully booked for this length. Try a shorter session or another day.</p>`));
    $$('#slots button').forEach(b => b.onclick = () => { $$('#slots button').forEach(x => x.setAttribute('aria-checked', String(x === b))); st.start = +b.dataset.h; paintSummary(); });
  };
  const paintSummary = () => {
    const q = bookingQuote(st.room, st.hours);
    const err = checkBookingRequest({ studio: s, room: st.room, date: st.date, start: st.start, hours: st.hours });
    const canBook = ctx.artist && ctx.artist.kind !== 'organizer' && !own && s.payoutsReady;
    $('#summary').innerHTML = String(html`<div class="quote">
      <p><b>${st.room.name}</b>, ${fmt.dayOf(st.date)}, ${hourLabel(st.start)}–${hourLabel(st.start + st.hours)}</p>
      <dl class="sums"><div><dt>Session total</dt><dd>${money(q.total)}</dd></div><div><dt>Deposit now (${q.depositPct}%)</dt><dd><b>${money(q.deposit)}</b></dd></div><div><dt>Pay at the studio</dt><dd>${money(q.total - q.deposit)}</dd></div></dl>
      ${err ? html`<p class="alert">${err}</p>`
        : !ctx.user ? html`<a class="btn" href="#/signin" id="signfirst">Sign in to book</a>`
        : own ? html`<p class="muted">This is your studio.</p>`
        : !ctx.artist ? html`<p class="note"><a href="#/welcome">Add an artist profile</a> to book.</p>`
        : ctx.artist.kind === 'organizer' ? html`<p class="note">Studio booking is for artists.</p>`
        : !s.payoutsReady ? html`<p class="note">This studio isn’t taking online bookings yet.</p>`
        : html`<button class="btn" id="pay">Pay ${money(q.deposit)} deposit</button>`}
      ${canBook && !err ? html`<p class="hint">Your time is held for 30 minutes while you pay. Cancel 48 hours or more before the session for a full deposit refund.</p>` : ''}
    </div>`);
    $('#signfirst')?.addEventListener('click', () => sessionStorage.setItem('bl_after', `#/studio/${id}?room=${st.room.id}&date=${st.date}`));
    $('#pay')?.addEventListener('click', e => busy(e.currentTarget, async () => {
      const r = await ctx.api.checkout({ kind: 'booking', roomId: st.room.id, date: st.date, start: st.start, hours: st.hours });
      location.href = r.url;
    }));
  };

  $$('[data-room]').forEach(b => b.onclick = () => {
    st.room = rooms.find(r => r.id === b.dataset.room);
    $$('[data-room]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    paintHours(); paintSlots();
  });
  $('#date').onchange = e => { st.date = e.target.value; paintSlots(); };
  $('#hours').onchange = e => { st.hours = +e.target.value; paintSlots(); };
  paintHours(); paintSlots();
}

function nextOpenDay(s) {
  const days = s.openDays || [0, 1, 2, 3, 4, 5, 6];
  const d = new Date();
  if (d.getHours() + 2 >= (s.closeHour ?? 24)) d.setDate(d.getDate() + 1);
  for (let i = 0; i < 8 && !days.includes(d.getDay()); i++) d.setDate(d.getDate() + 1);
  return fmt.ymd(d);
}
