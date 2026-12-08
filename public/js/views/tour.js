// Tours: an artist adds several dates at once under one name. Each date is a normal show (with its own
// tickets, door and sales page) carrying tourId and tourName; the tour page lists them all.
import { html, $, $$, fmt, toast, busy, geocode, dollarsToCents, centsToDollars } from '../ui.js';
import { toMs } from '../logic.js';
import { field, photoInput, wirePhotos, stubList, empty, shareTour } from './parts.js';

const MAX_DATES = 30;
const dateRow = (d = {}) => html`<div class="tourrow">
  <input name="d_date" type="date" value="${d.date || ''}" aria-label="Date" required>
  <input name="d_time" type="time" value="${d.time || '20:00'}" aria-label="Start time" required>
  <input name="d_venue" placeholder="Venue" maxlength="80" value="${d.venue || ''}" aria-label="Venue" required>
  <input name="d_addr" placeholder="Address or city" maxlength="200" value="${d.address || ''}" aria-label="Address or city">
  <input name="d_cap" type="number" min="0" placeholder="Tickets" value="${d.capacity || ''}" aria-label="Tickets for this date (optional)">
  <button type="button" class="btn ghost sm" data-deldate aria-label="Remove this date">Remove</button>
</div>`;

// Desk: #/dash?tab=shows&tour=new, or &tour=<id> to add dates to a tour.
export async function tourForm(ctx, params) {
  const existing = params.tour !== 'new' ? await ctx.api.getTour(params.tour) : null;
  if (params.tour !== 'new' && (!existing || existing.artistId !== ctx.user.uid)) throw new Error('That tour isn’t yours.');
  const t = existing || {};
  return {
    html: html`<form class="card form tourform" id="tourForm">
      <h2 class="h2 flush">${existing ? `Add dates to ${t.name}` : 'Add a tour'}</h2>
      <p class="muted">${existing ? 'New dates join the tour page. Each date is its own show, with its own tickets and door.' : 'Set what every date shares once, then list the dates. Each date becomes its own show with its own tickets, door and sales page, and they all appear on one tour page.'}</p>
      ${existing ? '' : html`${photoInput('photoURL', t.photoURL)}
        ${field('Tour name', html`<input name="name" required maxlength="80" placeholder="Static Bloom Tour" value="${t.name || ''}">`)}
        ${field('About the tour', html`<textarea name="desc" rows="3" maxlength="2000" placeholder="What fans should know: support acts, the new record, merch on the road.">${t.desc || ''}</textarea>`)}`}
      <div class="grid2">
        ${field('Ticket price ($)', html`<input name="price" inputmode="decimal" value="${t.price ? centsToDollars(t.price) : ''}" placeholder="0 for free">`, 'Same for every date. Change a date later from its show settings.')}
        ${field('Tickets per date', html`<input name="capacity" type="number" min="0" value="${t.capacity || ''}" placeholder="No limit">`, 'A date’s own number below wins.')}
      </div>
      <div class="grid2">
        ${field('Genre', html`<input name="genre" maxlength="60" value="${t.genre || ctx.artist?.genre || ''}">`)}
        ${field('Age requirement', html`<select name="ages"><option value="">All ages</option><option ${t.ages === '18+' ? 'selected' : ''}>18+</option><option ${t.ages === '21+' ? 'selected' : ''}>21+</option></select>`)}
      </div>
      <fieldset class="tourdates"><legend class="lbl">Dates</legend>
        <div class="tourhead" aria-hidden="true"><span>Date</span><span>Time</span><span>Venue</span><span>Address or city</span><span>Tickets</span><span></span></div>
        <div id="dateRows">${dateRow()}${dateRow()}</div>
        <button type="button" class="btn ghost sm" id="addDate">Add a date</button>
        <template id="dateTpl">${dateRow()}</template>
      </fieldset>
      <div class="row end"><a class="btn ghost" href="${existing ? `#/tour/${existing.id}` : '#/dash?tab=shows'}">Cancel</a><button class="btn">${existing ? 'Add dates' : 'Create tour'}</button></div>
      <p class="hint" id="tourProgress" aria-live="polite"></p>
    </form>`,
    wire(root) {
      wirePhotos(root, ctx);
      const f = $('#tourForm', root), rows = $('#dateRows', f);
      $('#addDate', f).onclick = () => {
        if (rows.children.length >= MAX_DATES) return toast(`Up to ${MAX_DATES} dates at a time.`);
        // a new row starts a week after the last date, same time
        rows.insertAdjacentHTML('beforeend', $('#dateTpl', f).innerHTML);
        const all = $$('.tourrow', rows), prev = all.at(-2), next = all.at(-1);
        if (prev?.querySelector('[name=d_date]').value) { const d = new Date(prev.querySelector('[name=d_date]').value + 'T12:00'); d.setDate(d.getDate() + 7); next.querySelector('[name=d_date]').value = d.toISOString().slice(0, 10); next.querySelector('[name=d_time]').value = prev.querySelector('[name=d_time]').value; }
        next.querySelector('[name=d_venue]').focus();
      };
      rows.addEventListener('click', e => { if (e.target.closest('[data-deldate]') && rows.children.length > 1) e.target.closest('.tourrow').remove(); });
      f.onsubmit = e => {
        e.preventDefault();
        busy(e.submitter, async () => {
          const v = Object.fromEntries(new FormData(f));
          const name = existing ? existing.name : v.name.trim();
          if (!name) throw new Error('Give the tour a name.');
          const price = dollarsToCents(v.price || '0');
          if (price && price < 100) throw new Error('Paid tickets must be at least $1.');
          const capacity = parseInt(v.capacity) || 0;
          const dates = $$('.tourrow', rows).map((r, i) => {
            const g = n => r.querySelector(`[name=${n}]`).value.trim();
            const startsAt = new Date(`${g('d_date')}T${g('d_time') || '20:00'}`).getTime();
            if (!g('d_date') && !g('d_venue')) return null;
            if (!(startsAt > Date.now())) throw new Error(`Date ${i + 1}: pick a date and time in the future.`);
            if (!g('d_venue')) throw new Error(`Date ${i + 1}: add the venue.`);
            return { startsAt, venue: g('d_venue'), address: g('d_addr'), capacity: parseInt(g('d_cap')) || capacity };
          }).filter(Boolean);
          if (!dates.length) throw new Error('Add at least one date.');
          const tourId = existing ? existing.id : await ctx.api.saveTour({ name, desc: v.desc.trim(), photoURL: v.photoURL || '', artistName: ctx.artist.name, price, capacity, genre: v.genre.trim(), ages: ['18+', '21+'].includes(v.ages) ? v.ages : '' });
          const prog = $('#tourProgress', f);
          for (const [i, d] of dates.entries()) {
            prog.textContent = `Adding date ${i + 1} of ${dates.length}…`;
            const g = d.address ? await geocode(d.address).catch(() => null) : null;
            await ctx.api.saveShow({
              hostKind: ctx.artist.kind === 'organizer' ? 'organizer' : '', title: name, venue: d.venue, address: d.address, price, capacity: d.capacity,
              genre: v.genre.trim(), ages: ['18+', '21+'].includes(v.ages) ? v.ages : '', desc: existing ? existing.desc || '' : v.desc.trim(), photoURL: existing ? existing.photoURL || '' : v.photoURL || '',
              startsAt: d.startsAt, artistName: ctx.artist.name, doorPrice: 0, payAtDoor: false, tiers: [], maxPerPerson: 0, waitlist: true, setTimes: [],
              tourId, tourName: name, ...(g ? { lat: g.lat, lng: g.lng, city: g.city } : {}),
            });
          }
          prog.textContent = '';
          toast(`${existing ? 'Added' : 'Tour created with'} ${dates.length} date${dates.length > 1 ? 's' : ''}.`, 'good');
          if (price && !ctx.artist.payoutsReady) toast('Set up payouts before fans can buy tickets.');
          ctx.go(`#/tour/${tourId}`);
        });
      };
    },
  };
}

// #/tour/:id: every date, with tickets.
export async function page(ctx, params, id) {
  const t = await ctx.api.getTour(id);
  if (!t) throw new Error('This tour doesn’t exist.');
  const shows = await ctx.api.showsByTour(id);
  if (ctx.stale()) return;
  const own = ctx.user?.uid === t.artistId, now = Date.now();
  const live = shows.filter(s => s.status !== 'cancelled');
  const up = live.filter(s => toMs(s.startsAt) > now - 6 * 3600e3), past = live.filter(s => !up.includes(s)).reverse();
  const cities = [...new Set(up.map(s => s.city).filter(Boolean))];
  const range = up.length ? (up.length === 1 ? fmt.date(up[0].startsAt) : `${fmt.date(up[0].startsAt)} to ${fmt.date(up.at(-1).startsAt)}`) : '';
  ctx.main.innerHTML = String(html`<section class="page tourpage">
    <header class="tourhero ${t.photoURL ? '' : 'noimg'}">
      ${t.photoURL ? html`<img class="tourflyer" src="${t.photoURL}" alt="Flyer for ${t.name}">` : ''}
      <div>
        <a class="sartist" href="#/artist/${t.artistId}">${t.artistName || 'Artist'}</a>
        <h1 class="poster tight">${t.name}</h1>
        <p class="lede">${up.length ? `${up.length} date${up.length > 1 ? 's' : ''}, ${range}` : 'No upcoming dates.'}${cities.length > 1 ? html`<br><span class="muted">${cities.slice(0, 6).join(', ')}${cities.length > 6 ? ` and ${cities.length - 6} more` : ''}</span>` : ''}</p>
        ${t.desc ? html`<p class="prose">${t.desc}</p>` : ''}
        <div class="row"><button class="btn ghost" id="shareTour">Share</button>${own ? html`<a class="btn ghost" href="#/dash?tab=shows&tour=${id}">Add dates</a>` : ''}</div>
      </div>
    </header>
    <h2 class="h2">Dates</h2>
    ${up.length ? stubList(up, { hideArtist: true }) : empty('No upcoming dates on this tour.')}
    ${past.length ? html`<h2 class="h2">Played</h2>${stubList(past, { hideArtist: true })}` : ''}
  </section>`);
  $('#shareTour').onclick = () => shareTour({ ...t, id }, up.length);
}
