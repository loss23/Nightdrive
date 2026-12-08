// Book an artist from their profile. Artists switch booking requests on (with a starting rate and a note),
// get requests at #/bookings, and answer them; whoever asked sees the answer there too.
import { html, $, $$, fmt, money, toast, busy, modal, dollarsToCents, centsToDollars } from '../ui.js';
import { field, empty, embedBox } from './parts.js';

export const KINDS = { show: 'Show or club night', private: 'Private party', wedding: 'Wedding', corporate: 'Company event', feature: 'Feature or session', other: 'Something else' };
const STATUS = { pending: 'Waiting', accepted: 'Interested', declined: 'Declined' };

// artist profile: "Book <name>"
export async function bookButton(ctx, el, a, id, auto = false) {
  if (!el) return;
  const prefs = await ctx.api.getArtistBooking(id).catch(() => null);
  if (!prefs?.open || ctx.user?.uid === id) { el.innerHTML = ''; return; }
  el.innerHTML = String(html`<button class="btn" id="bookArtist">Book ${a.name}</button>`);
  $('#bookArtist', el).onclick = () => { if (ctx.requireUser()) form(ctx, a, id, prefs); };
  // arrived from a booking widget or button on another site (?book=1): open the form straight away
  if (auto) $('#bookArtist', el).click();
}

function form(ctx, a, id, prefs) {
  const d = modal(html`<form class="form" id="bkF"><h2 class="h2 flush">Book ${a.name}</h2>
    ${prefs.rateFrom ? html`<p class="muted">Bookings usually start at ${money(prefs.rateFrom)}.</p>` : ''}
    ${prefs.note ? html`<p class="note small">${prefs.note}</p>` : ''}
    ${field('What’s it for', html`<input name="kind" required maxlength="60" list="bkKinds" placeholder="Wedding, birthday party, club night, a feature on my track"><datalist id="bkKinds">${Object.values(KINDS).slice(0, 5).map(l => html`<option value="${l}">`)}</datalist>`, prefs.takes ? `${a.name} takes: ${prefs.takes}` : '')}
    <div class="grid2">${field('Date', html`<input name="date" type="date" required min="${new Date(Date.now() + 86400e3).toISOString().slice(0, 10)}">`)}${field('Start time', html`<input name="time" type="time" value="20:00">`)}</div>
    <div class="grid2">${field('City', html`<input name="city" maxlength="60" value="${ctx.profile?.city || ''}">`)}${field('Venue or place', html`<input name="venue" maxlength="80" placeholder="If you know it">`)}</div>
    <div class="grid2">${field('Your budget ($)', html`<input name="budget" inputmode="decimal" placeholder="${prefs.rateFrom ? centsToDollars(prefs.rateFrom) : '300'}">`)}${field('Set length (minutes)', html`<input name="length" type="number" min="0" max="720" placeholder="45">`)}</div>
    ${field('Tell them about it', html`<textarea name="details" rows="4" required minlength="10" maxlength="1500" placeholder="The event, the crowd, what you’d like them to play, sound and gear on site."></textarea>`)}
    ${field('Phone (optional)', html`<input name="phone" type="tel" maxlength="30">`, `${a.name} sees your name, email and phone, and answers on Nightdrive.`)}
    <div class="row end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn">Send request</button></div></form>`, { wide: true });
  $('#bkF', d).onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    const f = e.target, [y, m, day] = f.date.value.split('-').map(Number), [hh, mm] = (f.time.value || '20:00').split(':').map(Number);
    await ctx.api.requestArtistBooking({ artistId: id, kind: f.kind.value, date: new Date(y, m - 1, day, hh, mm).getTime(), city: f.city.value.trim(), venue: f.venue.value.trim(),
      budget: f.budget.value.trim() ? dollarsToCents(f.budget.value) : 0, length: parseInt(f.length.value) || 0, details: f.details.value.trim(), phone: f.phone.value.trim() });
    d.close(); toast(`Sent. ${a.name} gets a notification, and you’ll see their answer under Bookings.`, 'good');
  }); };
}

const when = r => `${fmt.date(r.date)}, ${fmt.time(r.date)}`;
function card(r, side) {
  return html`<li class="bkreq ${r.status}">
    <div class="row between wrap"><span><b>${KINDS[r.kind] || r.kind || 'Booking'}</b>, ${when(r)}${r.city || r.venue ? html` <span class="muted">${[r.venue, r.city].filter(Boolean).join(', ')}</span>` : ''}</span>
      <span class="chip ${r.status === 'accepted' ? 'valid' : ''}">${STATUS[r.status]}</span></div>
    <p class="small">${side === 'in' ? html`From <b>${r.fromName || 'someone'}</b>: <a href="mailto:${r.fromEmail}">${r.fromEmail}</a>${r.phone ? html`, <a href="tel:${r.phone}">${r.phone}</a>` : ''}` : html`To <a href="#/artist/${r.artistId}"><b>${r.artistName}</b></a>`}
${r.budget || r.length ? html`<br>${[r.budget ? `Budget ${money(r.budget)}` : '', r.length ? `${r.length}-minute set` : ''].filter(Boolean).join(', ')}.` : ''}</p>
    <p class="prose small">${r.details}</p>
    ${r.reply ? html`<p class="note small"><b>${side === 'in' ? 'You' : r.artistName} said:</b> ${r.reply}</p>` : ''}
    ${side === 'in' && r.status === 'pending' ? html`<div class="row"><button class="btn sm" data-bk="${r.id}" data-ok="1">I’m interested</button><button class="btn ghost sm" data-bk="${r.id}">Can’t do it</button></div>` : ''}
  </li>`;
}

// the artist's settings, on #/bookings
function prefsForm(prefs) {
  return html`<form class="card form" id="bkPrefs"><h2 class="h2 flush">Booking requests</h2>
    <label class="check"><input type="checkbox" name="open" ${prefs.open ? 'checked' : ''}> Show a Book button on my profile</label>
    <div class="grid2">${field('Bookings start at ($, optional)', html`<input name="rateFrom" inputmode="decimal" value="${prefs.rateFrom ? centsToDollars(prefs.rateFrom) : ''}">`)}
      ${field('Note for people booking you', html`<input name="note" maxlength="300" value="${prefs.note || ''}" placeholder="Travel outside Huntsville is extra.">`)}</div>
    ${field('What you take (optional)', html`<input name="takes" maxlength="200" value="${prefs.takes || ''}" placeholder="Club nights, weddings, private parties, features">`, 'Shown on the booking form. People write in what their booking is for.')}
    <div class="row end"><button class="btn ghost" type="button" id="bkEmbed">Add booking to a website</button><button class="btn">Save</button></div></form>`;
}

export async function page(ctx) {
  if (!ctx.requireUser()) return;
  const v = await view(ctx, true);
  if (ctx.stale()) return;
  ctx.main.innerHTML = String(html`<section class="page">${v.html}</section>`);
  v.wire(ctx.main);
}
export const deskTab = ctx => view(ctx, false);

async function view(ctx, full) {
  const artist = ctx.artist && ctx.artist.kind !== 'media' ? ctx.artist : null;
  const [incoming, sent, prefs] = await Promise.all([artist ? ctx.api.bookingsForMe().catch(() => []) : [], ctx.api.bookingsISent().catch(() => []), artist ? ctx.api.getArtistBooking(ctx.user.uid).catch(() => null) : null]);
  const pend = incoming.filter(r => r.status === 'pending');
  return { html: html`
    ${full ? html`<h1 class="poster tight">Bookings</h1>` : ''}
    ${artist ? html`<p class="lede">People can ask to book you from your profile. Answer here, and talk details over email or phone.</p>
      ${prefsForm(prefs || {})}
      <h2 class="h2">Requests for you${pend.length ? ` (${pend.length} new)` : ''}</h2>
      ${incoming.length ? html`<ul class="plain bklist">${incoming.map(r => card(r, 'in'))}</ul>` : html`<p class="muted">${prefs?.open ? 'No requests yet.' : 'Switch on the Book button and requests show up here.'}</p>`}` : ''}
    <h2 class="h2">Requests you sent</h2>
    ${sent.length ? html`<ul class="plain bklist">${sent.map(r => card(r, 'out'))}</ul>` : empty('You haven’t asked to book anyone yet. Look for the Book button on an artist’s page.', html`<a class="btn ghost" href="#/artists">Find artists</a>`)}`,
  wire(root) {
  $('#bkPrefs', root)?.addEventListener('submit', e => { e.preventDefault(); busy(e.submitter, async () => {
    const f = e.target;
    await ctx.api.saveArtistBooking({ open: f.open.checked, rateFrom: f.rateFrom.value.trim() ? dollarsToCents(f.rateFrom.value) : 0, note: f.note.value.trim(), takes: f.takes.value.trim() });
    toast(f.open.checked ? 'Saved. Your profile has a Book button.' : 'Saved. The Book button is off.', 'good');
  }); });
  $('#bkEmbed', root)?.addEventListener('click', () => embedBox({ kind: 'book', id: ctx.user.uid, title: artist.name }));
  $$('[data-bk]', root).forEach(b => b.onclick = () => {
    const ok = !!b.dataset.ok, r = incoming.find(x => x.id === b.dataset.bk);
    const d = modal(html`<form class="form" id="ansF"><h2 class="h2 flush">${ok ? 'Tell them you’re interested' : 'Turn this one down'}</h2>
      <p class="muted">${r.fromName}, ${when(r)}. They get a notification.</p>
      ${field('Message', html`<textarea name="reply" rows="3" maxlength="600" placeholder="${ok ? 'I’ll email you today to sort out details and a deposit.' : 'I’m booked that night, but try me for the 20th.'}"></textarea>`)}
      <div class="row end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn">${ok ? 'Send' : 'Decline'}</button></div></form>`);
    $('#ansF', d).onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => { await ctx.api.answerArtistBooking(r.id, ok, e.target.reply.value.trim()); d.close(); toast('Sent.', 'good'); ctx.go(full ? `#/bookings?r=${Date.now()}` : `#/dash?tab=bookings&r=${Date.now()}`); }); };
  });
  } };
}
