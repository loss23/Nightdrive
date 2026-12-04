// Studio desk: bookings, rooms, stats, studio profile.
import { html, $, $$, fmt, money, toast, busy, geocode, confirmBox, dollarsToCents, centsToDollars } from '../ui.js';
import { hourLabel, FEES } from '../logic.js';
import { tabs, empty, field, statusChip, photoInput, wirePhotos, sellerPct, stripeText } from './parts.js';

const TABS = [['bookings', 'Bookings'], ['rooms', 'Rooms'], ['stats', 'Stats'], ['profile', 'Profile']];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export async function dash(ctx, params) {
  if (!ctx.requireUser()) return;
  if (!ctx.studio) { ctx.go('#/welcome?add=studio'); return; }
  const tab = params.tab || 'bookings';
  const body = await ({ bookings, rooms, stats, profile }[tab] || bookings)(ctx, params);
  if (ctx.stale()) return;
  const s = ctx.studio;
  ctx.main.innerHTML = String(html`<section class="page">
    <div class="deskhead"><h1 class="poster tight">${s.name}</h1><a class="linkish" href="#/studio/${ctx.user.uid}">Public page</a></div>
    ${!s.payoutsReady ? html`<p class="note">To take bookings, <a href="#/payouts">set up payouts</a>.</p>` : ''}
    ${tabs(TABS, tab, '#/studio-dash')}
    <div id="tab">${body.html}</div>
  </section>`);
  body.wire?.(ctx.main);
}

const sortB = (a, b) => (a.date + String(a.start).padStart(2, '0')).localeCompare(b.date + String(b.start).padStart(2, '0'));

async function bookings(ctx) {
  const list = (await ctx.api.bookingsAsStudio()).sort(sortB);
  const today = fmt.ymd(Date.now());
  const up = list.filter(b => b.date >= today && b.status === 'confirmed');
  const byDay = {};
  for (const b of up) (byDay[b.date] ||= []).push(b);
  const older = list.filter(b => !up.includes(b)).reverse().slice(0, 50);
  return {
    html: html`${up.length ? Object.entries(byDay).map(([d, bs]) => html`<section class="daygroup"><h2 class="dayhead">${fmt.dayOf(d)}</h2>
        <ul class="agenda">${bs.map(b => html`<li><span class="when">${hourLabel(b.start)}–${hourLabel(b.start + b.hours)}</span>
          <span><b>${b.artistName}</b> in ${b.roomName}<br><span class="small muted">Deposit ${money(b.deposit)} paid, ${money(b.balanceDue)} to collect at the session</span></span>
          <button class="linkish" data-cx="${b.id}">Cancel</button></li>`)}</ul></section>`)
      : empty('No upcoming bookings yet. Share your booking page with artists.', html`<a class="btn" href="#/studio/${ctx.user.uid}">Open booking page</a>`)}
      ${older.length ? html`<details><summary>Past and cancelled (${older.length})</summary><ul class="plain">${older.map(b => html`<li>${fmt.dayOf(b.date)} ${hourLabel(b.start)}: ${b.artistName}, ${b.roomName} ${statusChip(b.status)}</li>`)}</ul></details>` : ''}`,
    wire(root) {
      $$('[data-cx]', root).forEach(btn => btn.onclick = async () => {
        const b = list.find(x => x.id === btn.dataset.cx);
        if (!await confirmBox(`Cancel ${b.artistName}’s session on ${fmt.dayOf(b.date)}? They get their full ${money(b.deposit)} deposit back.`, 'Cancel and refund', true)) return;
        busy(btn, async () => { await ctx.api.cancelBooking(b.id); toast('Booking cancelled and deposit refunded.'); ctx.go('#/studio-dash?tab=bookings&keep=1'); });
      });
    },
  };
}

async function rooms(ctx, params) {
  const list = await ctx.api.listRooms(ctx.user.uid);
  const r = params.edit ? list.find(x => x.id === params.edit) : params.new || !list.length ? {} : null;
  return {
    html: html`${r ? html`<form class="card form" id="roomForm">
        <h2 class="h2">${r.id ? 'Edit room' : 'Add a room'}</h2>
        ${field('Room name', html`<input name="name" required maxlength="80" value="${r.name || ''}" placeholder="Room A, Vocal booth…">`)}
        <div class="grid3">
          ${field('Rate per hour ($)', html`<input name="rate" required inputmode="decimal" value="${centsToDollars(r.rate)}">`)}
          ${field('Deposit (%)', html`<input name="depositPct" type="number" min="10" max="100" required value="${r.depositPct ?? 50}">`, 'Paid online to lock the time.')}
          ${field('Minimum hours', html`<input name="minHours" type="number" min="1" max="12" required value="${r.minHours ?? 2}">`)}
        </div>
        <p class="hint">Nightdrive keeps ${sellerPct('booking', ctx.feeBreak)}% of the deposit paid online, and Stripe takes about ${stripeText} per payment. The balance paid at the studio has no Nightdrive fee.</p>
        ${field('Gear and notes', html`<textarea name="gear" rows="3" maxlength="1500">${r.gear || ''}</textarea>`)}
        <label class="check"><input type="checkbox" name="active" ${r.active === false ? '' : 'checked'}> Taking bookings</label>
        <div class="row end">${list.length ? html`<a class="btn ghost" href="#/studio-dash?tab=rooms">Close</a>` : ''}<button class="btn">${r.id ? 'Save room' : 'Add room'}</button></div>
      </form>` : html`<div class="row"><a class="btn" href="#/studio-dash?tab=rooms&new=1">Add a room</a></div>`}
      ${list.length ? html`<div class="tblwrap"><table class="tbl"><thead><tr><th>Room</th><th class="num">Per hour</th><th class="num">Deposit</th><th class="num">Minimum</th><th></th></tr></thead><tbody>
        ${list.map(x => html`<tr><td>${x.name}${x.active === false ? html` <span class="chip">Paused</span>` : ''}</td><td class="num">${money(x.rate)}</td><td class="num">${x.depositPct}%</td><td class="num">${x.minHours} hr</td>
          <td class="acts"><a href="#/studio-dash?tab=rooms&edit=${x.id}">Edit</a> <button class="linkish" data-del="${x.id}">Delete</button></td></tr>`)}</tbody></table></div>` : ''}`,
    wire(root) {
      const f = $('#roomForm', root);
      if (f) f.onsubmit = e => {
        e.preventDefault();
        busy(e.submitter, async () => {
          const v = Object.fromEntries(new FormData(f));
          const rate = dollarsToCents(v.rate);
          if (rate < 500) throw new Error('Set a rate of at least $5 an hour.');
          await ctx.api.saveRoom({ id: r.id, name: v.name.trim(), rate, depositPct: Math.min(100, Math.max(10, parseInt(v.depositPct) || 50)), minHours: Math.min(12, Math.max(1, parseInt(v.minHours) || 1)), gear: v.gear.trim(), active: f.active.checked });
          toast(r.id ? 'Room saved.' : 'Room added. Artists can book it now.', 'good');
          ctx.go('#/studio-dash?tab=rooms');
        });
      };
      $$('[data-del]', root).forEach(b => b.onclick = async () => {
        if (await confirmBox('Delete this room? Existing bookings stay on your calendar.', 'Delete room', true)) busy(b, async () => { await ctx.api.deleteRoom(b.dataset.del); ctx.go('#/studio-dash?tab=rooms&keep=1'); });
      });
    },
  };
}

async function stats(ctx) {
  const [list, rms] = await Promise.all([ctx.api.bookingsAsStudio(), ctx.api.listRooms(ctx.user.uid)]);
  const s = ctx.studio, now = new Date(), today = fmt.ymd(now);
  const end = fmt.ymd(Date.now() + 30 * 86400e3);
  const conf = list.filter(b => b.status === 'confirmed');
  const next30 = conf.filter(b => b.date >= today && b.date < end);
  const openDays = (s.openDays || [0, 1, 2, 3, 4, 5, 6]).length;
  const capacityHrs = rms.filter(r => r.active !== false).length * openDays / 7 * 30 * ((s.closeHour ?? 24) - (s.openHour ?? 10));
  const bookedHrs = next30.reduce((a, b) => a + b.hours, 0);
  const deposits = conf.reduce((a, b) => a + b.deposit, 0), bookedValue = conf.reduce((a, b) => a + b.total, 0);
  const artists = new Set(conf.map(b => b.artistId)).size;
  const perRoom = rms.map(r => ({ r, h: next30.filter(b => b.roomId === r.id).reduce((a, b) => a + b.hours, 0) }));
  return {
    html: html`<dl class="kpis">
      <div><dt>Booked, next 30 days</dt><dd>${bookedHrs} hr</dd><span class="hint">${fmt.pct(bookedHrs, capacityHrs)} of open hours</span></div>
      <div><dt>Sessions booked</dt><dd>${conf.length}</dd></div>
      <div><dt>Artists</dt><dd>${artists}</dd></div>
      <div><dt>Deposits collected</dt><dd>${money(deposits)}</dd></div>
      <div><dt>Total booked value</dt><dd>${money(bookedValue)}</dd></div>
    </dl>
    <p class="hint">Deposits are before fees: Nightdrive keeps ${sellerPct('booking', ctx.feeBreak)}% of each deposit and Stripe charges its card fee (<a href="#/payouts">fee details</a>). Balances you collect at the studio aren’t charged.</p>
    <h2 class="h2">Rooms, next 30 days</h2>
    ${perRoom.length ? html`<div class="tblwrap"><table class="tbl stats"><tbody>${perRoom.map(({ r, h }) => {
      const cap = openDays / 7 * 30 * ((s.closeHour ?? 24) - (s.openHour ?? 10));
      const p = Math.min(100, Math.round(100 * h / (cap || 1)));
      return html`<tr><td>${r.name}</td><td><span class="bar" style="--p:${p}%"><span>${h} hr</span></span><span class="small muted">${p}% booked</span></td></tr>`;
    })}</tbody></table></div>` : empty('Add rooms to see stats.')}`,
  };
}

async function profile(ctx) {
  return { html: html`${studioForm(ctx.studio, 'Save studio')}<p class="hint">Registered as a studio. <a href="#/me?tab=account">Change what you’re registered as</a></p>`, wire: root => wireStudioForm(ctx, root, () => { toast('Studio saved.', 'good'); ctx.go('#/studio-dash?tab=profile&keep=1'); }) };
}

export function studioForm(s = {}, cta = 'Save') {
  const days = s.openDays || [0, 1, 2, 3, 4, 5, 6];
  const hrs = (name, v) => html`<select name="${name}">${Array.from({ length: 25 }, (_, h) => html`<option value="${h}" ${h === v ? 'selected' : ''}>${h === 24 ? 'Midnight' : hourLabel(h)}</option>`)}</select>`;
  return html`<form class="card form" id="studioForm">
    ${photoInput('photoURL', s.photoURL)}
    ${field('Studio name', html`<input name="name" required maxlength="80" value="${s.name || ''}">`)}
    ${field('Address', html`<input name="address" required maxlength="200" value="${s.address || ''}" placeholder="Street, city">`, 'Shown to artists who book.')}
    <fieldset class="field"><legend class="lbl">Open days</legend><div class="days">${DAYS.map((d, i) => html`<label class="check"><input type="checkbox" name="day" value="${i}" ${days.includes(i) ? 'checked' : ''}> ${d}</label>`)}</div></fieldset>
    <div class="grid2">${field('Opens', hrs('openHour', s.openHour ?? 10))}${field('Closes', hrs('closeHour', s.closeHour ?? 24))}</div>
    ${field('About the studio', html`<textarea name="bio" rows="4" maxlength="1500">${s.bio || ''}</textarea>`)}
    <div class="row end"><button class="btn">${cta}</button></div>
  </form>`;
}
export function wireStudioForm(ctx, root, done) {
  wirePhotos(root, ctx);
  const f = $('#studioForm', root);
  f.onsubmit = e => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const v = new FormData(f);
      const openHour = +v.get('openHour'), closeHour = +v.get('closeHour');
      if (openHour >= closeHour) throw new Error('Closing time has to be after opening time.');
      const openDays = v.getAll('day').map(Number);
      if (!openDays.length) throw new Error('Pick at least one open day.');
      const address = String(v.get('address')).trim();
      const data = { name: String(v.get('name')).trim(), address, bio: String(v.get('bio')).trim(), photoURL: v.get('photoURL') || '', openHour, closeHour, openDays };
      if (address !== ctx.studio?.address) {
        const g = await geocode(address);
        if (g) Object.assign(data, { lat: g.lat, lng: g.lng, city: g.city });
        else toast('Couldn’t find that address on the map. Artists can still book, but you won’t show up in distance sorting.', 'bad');
      }
      await ctx.api.saveStudio(data);
      await ctx.refresh();
      done();
    });
  };
}
