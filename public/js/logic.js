// Shared business rules for Nightdrive. The server (the Cloudflare Worker in server/) is the source of truth for
// anything involving money; the web app imports an identical copy (public/js/logic.js) so the
// booking form, demo mode and the server agree on prices and availability.
// Keep the two copies identical: `npm test` in /server checks this.

export const FEES = {
  bookingPct: 8,   // platform share of a studio deposit
  ticketPct: 6,    // platform share of a ticket sale
  merchPct: 5,     // platform share of a merch sale
};
export const HOLD_MINUTES = 30;          // how long an unpaid booking slot stays reserved
export const ARTIST_FREE_CANCEL_HOURS = 48;
export const MAX_TICKETS_PER_ORDER = 10;
export const MAX_DAYS_AHEAD = 180;

export const cents = n => Math.round(Number(n) || 0);
export const money = c => '$' + (cents(c) / 100).toLocaleString('en-US', { minimumFractionDigits: cents(c) % 100 ? 2 : 0, maximumFractionDigits: 2 });
export const feeFor = (amount, pct) => Math.round(cents(amount) * pct / 100);

// Price breaks: an admin can lower a seller's fees (fees/{uid} or fees/group_{gid}), optionally until a date.
// A break can only lower a fee, never raise it.
export const FEE_KEYS = { ticket: 'ticketPct', merch: 'merchPct', booking: 'bookingPct' };
export function feePct(kind, override, nowMs = Date.now()) {
  const k = FEE_KEYS[kind], base = FEES[k];
  if (!override || (override.until && toMs(override.until) < nowMs)) return base;
  const raw = override[k];
  const v = Number(raw);
  if (raw == null || raw === '' || !Number.isFinite(v)) return base;
  return Math.max(0, Math.min(base, Math.round(v * 100) / 100));
}
// Stripe's standard US card pricing, for estimates shown to sellers (the real fee is set by Stripe)
export const STRIPE_PCT = 2.9, STRIPE_FIXED = 30;
export const stripeFeeEstimate = amount => (cents(amount) ? Math.round(cents(amount) * STRIPE_PCT / 100) + STRIPE_FIXED : 0);
export const netEstimate = (amount, pct) => Math.max(0, cents(amount) - feeFor(amount, pct) - stripeFeeEstimate(amount));


const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export function parseDay(date) {
  if (!DATE_RE.test(String(date))) return null;
  const d = new Date(date + 'T00:00:00Z');
  return isNaN(d) || d.toISOString().slice(0, 10) !== date ? null : d;
}

export const overlaps = (aStart, aHours, bStart, bHours) => aStart < bStart + bHours && bStart < aStart + aHours;

// A slot is { start, hours, status: 'held'|'confirmed', holdUntil?: ms }
export const liveSlots = (slots, now) => (slots || []).filter(s => s.status === 'confirmed' || (s.status === 'held' && (s.holdUntil || 0) > now));
export const slotIsFree = (slots, start, hours, now) => !liveSlots(slots, now).some(s => overlaps(start, hours, s.start, s.hours));

export function bookingQuote(room, hours) {
  const total = cents(room.rate) * hours;
  const pct = Math.min(100, Math.max(10, Number(room.depositPct) || 50));
  return { total, deposit: Math.round(total * pct / 100), depositPct: pct };
}

// Returns an error message, or null when the request is fine.
export function checkBookingRequest({ studio, room, date, start, hours, now = Date.now() }) {
  if (!studio || !room) return 'That studio room is not available.';
  if (room.studioId !== studio.id) return 'That room belongs to a different studio.';
  if (room.active === false) return 'That room is not taking bookings right now.';
  const day = parseDay(date);
  if (!day) return 'Pick a valid date.';
  if (!Number.isInteger(start) || !Number.isInteger(hours)) return 'Pick a start time and length.';
  const open = Number(studio.openHour ?? 10), close = Number(studio.closeHour ?? 24);
  const days = studio.openDays || [0, 1, 2, 3, 4, 5, 6];
  if (!days.includes(day.getUTCDay())) return 'The studio is closed that day.';
  if (hours < Math.max(1, Number(room.minHours) || 1)) return `This room has a ${room.minHours}-hour minimum.`;
  if (hours > 12) return 'Book 12 hours or less at a time.';
  if (start < open || start + hours > close) return `Sessions must fit inside studio hours (${hourLabel(open)}–${hourLabel(close)}).`;
  const startMs = day.getTime() + start * 3600e3;
  // Dates are the studio's local calendar day; allow a 14h cushion for time zones.
  if (startMs < now - 14 * 3600e3) return 'That time has already passed.';
  if (startMs > now + MAX_DAYS_AHEAD * 86400e3) return `Book no more than ${MAX_DAYS_AHEAD} days ahead.`;
  return null;
}

export function hourLabel(h) {
  h = ((Number(h) % 24) + 24) % 24;
  const ap = h < 12 ? 'am' : 'pm';
  const x = h % 12 === 0 ? 12 : h % 12;
  return `${x}${ap}`;
}

// at-the-door price: the show's door price, or its advance price when none is set
export const doorPrice = show => cents(show?.doorPrice) || cents(show?.price);

// ---------- ticket types ----------
// A show sells one or more ticket types (VIP, floor seating, standing…). A show with none set sells one
// general-admission type built from its price, door price and capacity, so older shows work unchanged.
export const MAX_TIERS = 8;
export const GA = 'ga';
export function tiersOf(show) {
  const t = Array.isArray(show?.tiers) ? show.tiers.filter(x => x && x.id && x.name) : [];
  const early = x => { const p = cents(x.earlyPrice); return p > 0 && p < cents(x.price) ? { earlyPrice: p, earlyQty: Math.max(0, Number(x.earlyQty) || 0) } : { earlyPrice: 0, earlyQty: 0 }; };
  if (!t.length) return [{ id: GA, name: 'General admission', price: cents(show?.price), doorPrice: doorPrice(show), qty: 0, desc: '', ...early(show || {}) }];
  return t.slice(0, MAX_TIERS).map(x => ({ id: String(x.id), name: String(x.name), price: cents(x.price), doorPrice: cents(x.doorPrice) || cents(x.price), qty: Math.max(0, Number(x.qty) || 0), desc: String(x.desc || ''), ...early(x) }));
}
export const findTier = (show, id) => { const all = tiersOf(show); return id ? all.find(t => t.id === id) : all[0]; };
// tickets left of a type (null: no limit of its own), and of the whole show
export const tierLeft = (show, tier) => tier.qty ? Math.max(0, tier.qty - ((show.tierSold || {})[tier.id] || 0)) : null;
// Tickets held for people offered a spot from the waitlist: { [uid]: { qty, until } }. A hold counts against
// what's left until it runs out, except for the person it's held for.
export const heldFor = (show, now = Date.now(), exceptUid = '') => Object.entries(show?.holds || {}).reduce((a, [u, h]) => a + (u !== exceptUid && Number(h?.until) > now ? Number(h.qty) || 0 : 0), 0);
export const myHold = (show, uid, now = Date.now()) => { const h = uid && (show?.holds || {})[uid]; return h && Number(h.until) > now ? h : null; };
export const showLeft = (show, now = Date.now(), uid = '') => show.capacity ? Math.max(0, Number(show.capacity) - (Number(show.sold) || 0) - heldFor(show, now, uid)) : null;
export const MAX_SET_TIMES = 20;
export const WAITLIST_MAX_QTY = 4;
export const priceRange = (show, now = Date.now()) => { const p = tiersOf(show).map(t => priceNow(show, t, now).price); return [Math.min(...p), Math.max(...p)]; };

// ---------- early-bird pricing ----------
// A ticket type can have a lower early-bird price, for its first earlyQty tickets (0: no count limit) and/or
// until the show's earlyUntil time (0: no end date). Early-bird prices are for advance sales, not the door.
export const earlyLeft = (show, tier) => tier.earlyQty ? Math.max(0, tier.earlyQty - ((show.earlySold || {})[tier.id] || 0)) : null;
export function earlyOpen(show, tier, now = Date.now(), qty = 1) {
  if (!tier.earlyPrice) return false;
  const until = toMs(show.earlyUntil);
  if (until && now >= until) return false;
  const left = earlyLeft(show, tier);
  return left === null || left >= qty;
}
export const priceNow = (show, tier, now = Date.now(), qty = 1) => earlyOpen(show, tier, now, qty) ? { price: tier.earlyPrice, early: true } : { price: stepPrice(show, tier), early: false };

// ---------- price steps ----------
// Shows with one ticket price can raise it as tickets sell: priceSteps: [{ after: tickets sold, price }], up to 5.
// Once `after` tickets have sold, the price is that step's (a purchase that crosses a step pays the price it started at).
export const MAX_STEPS = 5;
export const stepsOf = show => (Array.isArray(show?.tiers) && show.tiers.length) || !Array.isArray(show?.priceSteps) ? []
  : show.priceSteps.map(x => ({ after: Math.floor(Number(x?.after)), price: cents(x?.price) })).filter(x => x.after > 0 && x.price >= 0).sort((a, b) => a.after - b.after).slice(0, MAX_STEPS);
export function stepPrice(show, tier) {
  if (tier?.id !== GA) return tier?.price ?? 0;
  const sold = Number(show?.sold) || 0, on = stepsOf(show).filter(x => x.after <= sold).at(-1);
  return on ? on.price : tier.price;
}
// the next rise: { price, left (tickets until it), at (sold count) } or null
export function nextStep(show, tier) {
  if (tier?.id !== GA) return null;
  const sold = Number(show?.sold) || 0, cur = stepPrice(show, tier), n = stepsOf(show).find(x => x.after > sold && x.price > cur);
  return n ? { price: n.price, left: n.after - sold, at: n.after } : null;
}

// ---------- group deals ----------
// groupDeal: { qty, pct }: buying qty or more tickets in one order takes pct off each. Not with a promo code.
export const dealOf = show => { const d = show?.groupDeal, q = Math.floor(Number(d?.qty)), p = Math.floor(Number(d?.pct)); return q >= 2 && q <= 20 && p >= 1 && p <= 50 ? { qty: q, pct: p } : null; };
export const applyDeal = (unit, show, qty) => { const d = dealOf(show); if (!d || !unit || qty < d.qty) return unit; const u = Math.round(unit * (100 - d.pct) / 100); return Math.max(50, u); };

// ---------- promo codes ----------
// { code, type: 'pct' | 'off', amount (percent, or cents off each ticket), max (tickets, 0: no limit), until (ms, 0: none) }
export const MAX_PROMOS = 20;
export const normPromo = c => String(c || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 30);
export const promoLabel = p => p.type === 'pct' ? (p.amount >= 100 ? 'Free tickets' : `${p.amount}% off`) : `${money(p.amount)} off each ticket`;
export function promoProblem(promo, used, qty, now = Date.now()) {
  if (!promo) return 'That promo code isn’t valid for this show.';
  if (promo.until && now > toMs(promo.until)) return 'That promo code has expired.';
  used = Number(used) || 0;
  if (promo.max && used + qty > promo.max) return used >= promo.max ? 'That promo code has been used up.' : `That promo code has ${promo.max - used} use${promo.max - used === 1 ? '' : 's'} left.`;
  return null;
}
export function applyPromo(unit, promo) {
  if (!promo || !unit) return unit;
  const u = promo.type === 'pct' ? Math.round(unit * (100 - Math.min(100, promo.amount)) / 100) : unit - cents(promo.amount);
  // Stripe can't take less than $0.50, so a tiny remainder rounds up to that
  return u <= 0 ? 0 : Math.max(50, u);
}

// ---------- when tickets sell ----------
// publishAt: the show stays off listings until then. presaleAt to onSaleAt: presale (followers, or with a code).
// onSaleAt: general sale. Times are in milliseconds; 0 or missing means "now".
export function saleState(show, now = Date.now()) {
  const on = toMs(show?.onSaleAt), pre = toMs(show?.presaleAt);
  if (on && now < on) {
    if (pre && pre < on && now >= pre) return { state: 'presale', until: on, mode: ['code', 'passport'].includes(show.presaleMode) ? show.presaleMode : 'followers' };
    return { state: 'soon', at: pre && pre < on ? pre : on, presaleAt: pre && pre < on ? pre : 0, onSaleAt: on };
  }
  return { state: 'open' };
}
export const isAnnounced = (show, now = Date.now()) => !toMs(show?.publishAt) || toMs(show.publishAt) <= now;

// door: price at the door (pay-at-door reservations and walk-up sales). tierId: which ticket type (default: the first).
// promo: a promo code the server already looked up (checked with promoProblem first).
// uid: the buyer, so a waitlist hold for them doesn't count against them
// Pay what you can: the price (after any early bird or promo) is the minimum; the fan picks what they pay, up to this.
export const PWYC_MAX = 50000;
export function ticketQuote(show, qty, now = Date.now(), door = false, tierId = '', promo = null, uid = '', pay = null) {
  if (!show || show.status === 'cancelled') return { error: 'This show is not selling tickets.' };
  if (!Number.isInteger(qty) || qty < 1 || qty > MAX_TICKETS_PER_ORDER) return { error: `Choose 1–${MAX_TICKETS_PER_ORDER} tickets.` };
  if (toMs(show.startsAt) < now - 3 * 3600e3) return { error: 'This show already happened.' };
  const tier = findTier(show, tierId);
  if (!tier) return { error: 'Pick a ticket type.' };
  const left = showLeft(show, now, uid), tl = tierLeft(show, tier);
  if (left !== null && qty > left) return { error: left ? `Only ${left} ticket${left === 1 ? '' : 's'} left.` : 'Sold out.' };
  if (tl !== null && qty > tl) return { error: tl ? `Only ${tl} ${tier.name} ticket${tl === 1 ? '' : 's'} left.` : `${tier.name} is sold out.` };
  const pn = door ? { price: tier.doorPrice, early: false } : priceNow(show, tier, now, qty);
  // a promo code, or else a group deal (they don't stack)
  const min = promo ? applyPromo(pn.price, promo) : door ? pn.price : applyDeal(pn.price, show, qty), deal = !promo && !door && min < pn.price;
  let unit = min, chose = false;
  if (show.pwyc && !door && pay != null && pay !== '') {
    const p = Math.round(Number(pay));
    if (!Number.isFinite(p) || p < 0) return { error: 'Enter how much you want to pay.' };
    if (p < min) return { error: `The minimum is ${money(min)} a ticket.` };
    if (p > PWYC_MAX) return { error: `The most you can pay is ${money(PWYC_MAX)} a ticket.` };
    if (p > 0 && p < 50) return { error: 'Pay at least $0.50, or $0 if the minimum is free.' };
    unit = p; chose = p > min;
  }
  return { unit, total: unit * qty, free: unit === 0, tier, early: pn.early, listUnit: pn.price, min, pwyc: chose, deal, promo: promo && pn.price ? promo.code : '' };
}

// items: [{ merchId, qty, size }], merch: { [id]: merchDoc }
export function merchQuote(items, merch) {
  if (!Array.isArray(items) || !items.length) return { error: 'Your cart is empty.' };
  if (items.length > 20) return { error: 'Too many items in one order.' };
  let artistId = null, groupId, mixedArtists = false, total = 0;
  const lines = [];
  for (const it of items) {
    const m = merch[it.merchId];
    const qty = Number(it.qty);
    if (!m || m.active === false) return { error: 'An item in your cart is no longer for sale.' };
    if (!Number.isInteger(qty) || qty < 1 || qty > 20) return { error: 'Pick a valid quantity.' };
    // one seller per order: an artist, or a group (whose items may come from several members)
    const g = m.groupId || '';
    if (groupId !== undefined && g !== groupId) return { error: 'Check out one seller at a time.' };
    groupId = g;
    if (artistId && m.artistId !== artistId) { if (!g) return { error: 'Check out one artist at a time.' }; mixedArtists = true; }
    artistId = artistId || m.artistId;
    if (m.sizes?.length && !m.sizes.includes(it.size)) return { error: `Pick a size for ${m.name}.` };
    if (m.stock != null && m.stock !== '' && qty > Number(m.stock)) return { error: `Only ${m.stock} of ${m.name} left.` };
    total += cents(m.price) * qty;
    lines.push({ merchId: it.merchId, name: m.name, size: m.sizes?.length ? it.size : null, qty, unit: cents(m.price) });
  }
  if (total < 50) return { error: 'Orders must be at least $0.50.' };
  return { artistId, groupId: groupId || "", mixedArtists, total, lines };
}

// Who gets their deposit back when a booking is cancelled.
export function bookingRefund(booking, by, now = Date.now()) {
  if (booking.status !== 'confirmed') return 'none';
  if (by === 'studio') return 'full';
  const startMs = parseDay(booking.date).getTime() + booking.start * 3600e3;
  return startMs - now >= ARTIST_FREE_CANCEL_HOURS * 3600e3 ? 'full' : 'none';
}

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function ticketCode(rand = Math.random) {
  let s = '';
  for (let i = 0; i < 8; i++) s += CODE_CHARS[Math.floor(rand() * CODE_CHARS.length)];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}
export const normalizeCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^(.{4})(.{4})$/, '$1-$2');

export function toMs(t) {
  if (t == null) return 0;
  if (typeof t === 'number') return t;
  if (t.toMillis) return t.toMillis();
  if (t.seconds != null) return t.seconds * 1000;
  const n = Date.parse(t);
  return isNaN(n) ? 0 : n;
}

export function distanceMiles(a, b) {
  if (!a || !b || a.lat == null || b.lat == null) return null;
  const R = 3958.8, rad = x => x * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Venue and city pages: a city's address is /city/<slug>; a venue's is /venue/<venue slug>-<city slug>
export const placeSlug = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
export const venueKey = (name, city) => [placeSlug(name).slice(0, 40), placeSlug(city).slice(0, 22)].filter(Boolean).join('-').replace(/-+$/, '');

// Calendar files (.ics). One VEVENT per show; the same show always has the same UID, so calendars update it in place.
const icsText = s => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const icsTime = ms => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
// lines longer than 75 bytes continue on the next line after a space
function icsFold(line) {
  const out = []; let cur = '', n = 0;
  for (const ch of line) {
    const b = new TextEncoder().encode(ch).length;
    if (n + b > (out.length ? 74 : 75)) { out.push(cur); cur = ''; n = 0; }
    cur += ch; n += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}
// show: a show doc with id; origin: https://nightdrive.life; note: an extra first line for the description
export function showEvent(show, origin, note = '') {
  const start = toMs(show.startsAt);
  if (!start) return null;
  const host = show.hostName || show.artistName || '';
  const url = `${origin}/show/${show.id}`;
  const where = [show.venue, show.address || show.city].filter(Boolean).join(', ');
  const title = show.title && host && !show.title.toLowerCase().includes(host.toLowerCase()) ? `${show.title} (${host})` : show.title || host || 'Show';
  return {
    uid: `show-${show.id}@nightdrive.life`, start, end: start + 4 * 3600e3, title, where, url,
    cancelled: show.status === 'cancelled',
    desc: [note, host ? `${host} on Nightdrive.` : '', show.ages ? `${show.ages} show.` : '', `Tickets and details: ${url}`].filter(Boolean).join('\n'),
  };
}
export function icsCalendar(name, events, { now = Date.now(), refreshHours = 0 } = {}) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Nightdrive//Shows//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${icsText(name)}`];
  if (refreshHours) lines.push(`REFRESH-INTERVAL;VALUE=DURATION:PT${refreshHours}H`, `X-PUBLISHED-TTL:PT${refreshHours}H`);
  for (const e of events.filter(Boolean)) {
    lines.push('BEGIN:VEVENT', `UID:${e.uid}`, `DTSTAMP:${icsTime(now)}`, `DTSTART:${icsTime(e.start)}`, `DTEND:${icsTime(e.end)}`,
      `SUMMARY:${icsText((e.cancelled ? 'Cancelled: ' : '') + e.title)}`);
    if (e.where) lines.push(`LOCATION:${icsText(e.where)}`);
    if (e.desc) lines.push(`DESCRIPTION:${icsText(e.desc)}`);
    if (e.url) lines.push(`URL:${e.url}`);
    lines.push(`STATUS:${e.cancelled ? 'CANCELLED' : 'CONFIRMED'}`, 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(icsFold).join('\r\n') + '\r\n';
}
// Google Calendar "add this event" link
export function googleCalLink(e) {
  const t = ms => icsTime(ms);
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(e.title)}&dates=${t(e.start)}/${t(e.end)}&details=${encodeURIComponent(e.desc || '')}&location=${encodeURIComponent(e.where || '')}`;
}

// Site earnings split (splits/site): a share of the site's own earnings (the application fees it keeps on every
// sale) goes to RMP's payout account. history is [{ from: ms, pct }]; a fee uses the percentage in effect when it was charged.
export function sharePctAt(split, ms) {
  let pct = 0;
  for (const h of split?.history || []) if (Number(h.from) <= ms) pct = Math.max(0, Math.min(100, Number(h.pct) || 0));
  return pct;
}
export const feeShare = (fee, pct) => Math.max(0, Math.round((cents(fee.amount) - cents(fee.amount_refunded)) * pct / 100));

// ---------- show passport ----------
// One stamp for every show a fan was checked in to (a ticket marked used). Milestones are fixed; reaching
// PASSPORT_PRESALE stamps opens passport presales, which hosts can pick for a show.
export const PASSPORT_PRESALE = 5;
export const PASSPORT_LEVELS = [[1, 'First stamp', 'Your first night out on Nightdrive.'], [3, 'Regular', 'Three shows in.'],
  [PASSPORT_PRESALE, 'Insider', 'Passport presales open up: early tickets for shows that offer them.'], [10, 'Night owl', 'Ten nights of live music.'], [25, 'Legend', 'Twenty-five shows. The scene knows you.']];
export function passport(tickets = []) {
  const by = new Map();
  for (const t of tickets) {
    if (t.status !== 'used' || !t.showId) continue;
    const at = toMs(t.usedAt) || toMs(t.startsAt);
    const cur = by.get(t.showId);
    if (!cur || at < cur.at) by.set(t.showId, { showId: t.showId, title: t.showTitle || 'Show', artist: t.artistName || '', artistId: t.artistId || '', venue: t.venue || '', startsAt: toMs(t.startsAt), at });
  }
  const stamps = [...by.values()].sort((a, b) => b.startsAt - a.startsAt), n = stamps.length;
  const level = [...PASSPORT_LEVELS].reverse().find(([k]) => n >= k) || null, next = PASSPORT_LEVELS.find(([k]) => n < k) || null;
  const count = key => { const m = new Map(); for (const s of stamps) if (s[key]) m.set(s[key], (m.get(s[key]) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); };
  return { stamps, count: n, level, next, venues: count('venue'), artists: count('artist'), presale: n >= PASSPORT_PRESALE };
}

// ---------- artist stats: where ticket buyers came from, repeat fans, where you draw ----------
export function ticketSource(t) {
  if (t.type === 'vip') return 'Guest list';
  if (t.type === 'giveaway') return 'Giveaways';
  if (t.door) return 'Walk-ups at the door';
  if (t.ref === 'qr') return 'Show QR code';
  if (t.ref === 'flyer') return 'Flyer QR code';
  if (t.ref === 'embed') return 'Ticket widget on other sites';
  if (t.ref) return `Street team: ${t.refName || t.ref}`;
  if (t.transferredFrom) return 'Sent by a friend';
  return 'Nightdrive: your page, shares and search';
}
export function fanStats(tickets = [], shows = [], now = Date.now()) {
  const live = tickets.filter(t => t.status !== 'refunded');
  const paid = t => t.payAtDoor && !t.paidAt ? 0 : (t.price || 0);
  const src = new Map();
  for (const t of live) { const k = ticketSource(t), x = src.get(k) || { name: k, n: 0, rev: 0 }; x.n++; x.rev += paid(t); src.set(k, x); }
  const fans = new Map();
  for (const t of live) {
    if (!t.fanId || t.type === 'vip') continue;
    const f = fans.get(t.fanId) || { name: t.fanName || 'Fan', shows: new Set(), came: new Set() };
    f.shows.add(t.showId); if (t.status === 'used') f.came.add(t.showId);
    fans.set(t.fanId, f);
  }
  const all = [...fans.values()].map(f => ({ name: f.name, shows: f.shows.size, came: f.came.size }));
  const repeat = all.filter(f => f.shows >= 2).sort((a, b) => b.shows - a.shows || b.came - a.came);
  const byShow = new Map();
  for (const t of live) { const x = byShow.get(t.showId) || { sold: 0, came: 0 }; x.sold++; if (t.status === 'used') x.came++; byShow.set(t.showId, x); }
  const cities = new Map();
  for (const s of shows) {
    if (s.status === 'cancelled' || toMs(s.startsAt) > now) continue;
    const k = String(s.city || '').trim() || 'Unknown', c = cities.get(k) || { city: k, shows: 0, sold: 0, came: 0 }, x = byShow.get(s.id) || { sold: 0, came: 0 };
    c.shows++; c.sold += x.sold; c.came += x.came; cities.set(k, c);
  }
  const cityRows = [...cities.values()].map(c => ({ ...c, avg: c.shows ? (c.came || c.sold) / c.shows : 0 })).sort((a, b) => b.avg - a.avg);
  return { total: live.length, sources: [...src.values()].sort((a, b) => b.n - a.n), fans: all.length, repeat, cities: cityRows };
}

// ---------- printed tickets ----------
// Printing paper tickets costs the standard ticket fee (feePct('ticket'), after any price break) on each ticket's
// printed price, paid by card before they're made. Comps and free tickets print free. Stripe won't run a card
// charge under 50 cents, so a print that costs anything costs at least that.
export const PRINT_MIN = 50;
export const printFee = (qty, price, pct) => {
  const t = Math.max(0, Math.floor(qty)) * feeFor(price, pct);
  return t > 0 ? Math.max(PRINT_MIN, t) : 0;
};

// ---------- sales tax ----------
// Sellers (artists, coordinators, groups) set their own rate for tickets and for merch on their profile
// (tax: { tickets, merch }, in percent). It's added at checkout and paid out with the sale; the seller files it.
// Nightdrive's fee is worked out on the price before tax.
export const TAX_MAX = 20;
export const taxRate = v => { const n = Number(v); return Number.isFinite(n) && n > 0 && n <= TAX_MAX ? Math.round(n * 1000) / 1000 : 0; };
export const taxOn = (amount, pct) => Math.round((Number(amount) || 0) * taxRate(pct) / 100);
export const sellerTax = (seller, kind) => taxRate(seller?.tax?.[kind]);

// ---------- where buyers came from ----------
// A show link can carry ?src=instagram (or utm_source); without one, the site the visitor came from decides.
export const SOURCES = { instagram: 'Instagram', tiktok: 'TikTok', facebook: 'Facebook', x: 'X (Twitter)', snapchat: 'Snapchat', youtube: 'YouTube',
  google: 'Google', email: 'Email', text: 'Text message', flyer: 'Flyer or poster', other: 'Another website', direct: 'Direct or unknown' };
const SRC_ALIAS = { ig: 'instagram', insta: 'instagram', fb: 'facebook', meta: 'facebook', twitter: 'x', tw: 'x', tt: 'tiktok', sc: 'snapchat', snap: 'snapchat', yt: 'youtube',
  mail: 'email', newsletter: 'email', sms: 'text', txt: 'text', poster: 'flyer', qr: 'flyer' };
export function sourceFrom(param, referrer = '', own = '') {
  const p = String(param || '').toLowerCase().replace(/[^a-z]/g, '').slice(0, 20);
  if (p) return SOURCES[p] ? p : SRC_ALIAS[p] || 'other';
  let host = '';
  try { host = new URL(referrer).hostname.replace(/^www\./, ''); } catch { return 'direct'; }
  if (!host || (own && host === own)) return '';
  const is = (...d) => d.some(x => host === x || host.endsWith('.' + x));
  return is('instagram.com') ? 'instagram' : is('tiktok.com') ? 'tiktok' : is('facebook.com', 'fb.com', 'messenger.com') ? 'facebook' : is('t.co', 'twitter.com', 'x.com') ? 'x'
    : is('snapchat.com') ? 'snapchat' : is('youtube.com', 'youtu.be') ? 'youtube' : /(^|\.)google\./.test(host) ? 'google' : /mail\./.test(host) ? 'email' : 'other';
}
export const cleanSource = v => SOURCES[v] ? v : '';

// ---------- Nightdrive gift cards (site-wide credit) ----------
// Bought on Nightdrive's own account, redeemed into a person's credit, spent on tickets at any show.
export const GIFT_AMOUNTS = [1000, 2500, 5000, 10000];
export const GIFT_MIN = 500, GIFT_MAX = 50000;
// whole dollars, $5 to $500
export const giftAmountOk = c => Number.isInteger(c) && c >= GIFT_MIN && c <= GIFT_MAX && c % 100 === 0;
// ND-XXXX-XXXX-XXXX, without letters that look alike
const GIFT_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function giftCode(rand = Math.random) {
  const part = () => Array.from({ length: 4 }, () => GIFT_CHARS[Math.floor(rand() * GIFT_CHARS.length)]).join('');
  return `ND-${part()}-${part()}-${part()}`;
}
export const cleanGiftCode = v => { const s = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); const b = s.startsWith('ND') ? s.slice(2) : s; return b.length === 12 ? `ND-${b.slice(0, 4)}-${b.slice(4, 8)}-${b.slice(8)}` : ''; };
// How much of a total credit pays and how much goes on a card. A card can't be charged under 50¢,
// so credit leaves at least that much for the card when it can't cover everything.
export function creditSplit(total, balance) {
  total = Math.max(0, Math.round(total)); balance = Math.max(0, Math.round(balance || 0));
  if (!balance || !total) return { credit: 0, card: total };
  if (balance >= total) return { credit: total, card: 0 };
  const credit = Math.max(0, Math.min(balance, total - PRINT_MIN));
  return { credit, card: total - credit };
}
// spread a whole-order amount over tickets; the first ones take the leftover cents
export const spread = (amount, n) => Array.from({ length: n }, (_, i) => Math.floor(amount / n) + (i < amount % n ? 1 : 0));
// take credit from the oldest lots first; returns the lots left and what came from each
export function takeCredit(lots, amount) {
  const left = [], used = [];
  let need = amount;
  for (const l of lots || []) {
    const take = Math.min(need, l.left || 0);
    if (take > 0) { used.push({ gift: l.gift || '', charge: l.charge || '', amount: take }); need -= take; }
    if ((l.left || 0) - take > 0) left.push({ ...l, left: l.left - take });
  }
  return need > 0 ? null : { lots: left, used };
}

// ---------- ticket designs (hosts style the tickets for their show) ----------
// Stored in ticketLooks/{showId}: { style, c1, c2, photo, fade }. Fans see it on their tickets.
export const TICKET_STYLES = [
  { id: 'classic', name: 'Classic', c1: '#ff8a3d', c2: '#a875ff' },
  { id: 'neon', name: 'Neon', c1: '#29f0ff', c2: '#ff4fa3' },
  { id: 'holo', name: 'Holo foil', c1: '#8ef6ff', c2: '#ffb3f1' },
  { id: 'paper', name: 'Paper stub', c1: '#c2382b', c2: '#1d1a17' },
  { id: 'bold', name: 'Bold', c1: '#ffd447', c2: '#111111' },
];
export const LOOK_PHOTO_MAX = 150000;
const HEX = /^#[0-9a-f]{6}$/i;
const PHOTO = /^(data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+|https:\/\/[A-Za-z0-9._~:/?#[\]@!$&*+,;=%-]+)$/;
// returns a clean design, or throws with a message a host can act on
export function cleanLook(l = {}) {
  const st = TICKET_STYLES.find(s => s.id === l.style);
  if (!st) throw new Error('Pick a ticket style.');
  const c1 = HEX.test(l.c1 || '') ? l.c1.toLowerCase() : st.c1, c2 = HEX.test(l.c2 || '') ? l.c2.toLowerCase() : st.c2;
  const photo = String(l.photo || '');
  if (photo && (photo.length > LOOK_PHOTO_MAX || !PHOTO.test(photo))) throw new Error('That photo is too big for a ticket. Try a smaller one.');
  const fade = Math.max(0, Math.min(90, Math.round(Number(l.fade ?? 55)) || 0));
  return { style: st.id, c1, c2, photo, fade };
}

// ---------- repeating shows ----------
// A series makes one show per date. rule: { freq: 'week', every: 1|2 } | { freq: 'month-day', day } |
// { freq: 'month-nth', weekday, nth: 1..4 or -1 for the last }. Dates are worked out in the show's own time zone
// (tz), so 8 PM stays 8 PM across daylight saving.
export const SERIES_AHEAD = 8;        // open-ended series keep this many upcoming dates listed
export const SERIES_MAX = 26;         // most dates made at once
export const SERIES_TOTAL_MAX = 104;  // most dates a series ever makes
const pad2 = n => String(n).padStart(2, '0');
export const ymdOf = (y, m, d) => `${y}-${pad2(m)}-${pad2(d)}`;
const parseYmd = s => { const [y, m, d] = String(s).split('-').map(Number); return { y, m, d }; };
const dim = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const wd = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();
// the local date and time of an instant in a time zone
export function zonedParts(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz || 'UTC', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
    .formatToParts(new Date(ms)).filter(x => x.type !== 'literal').map(x => [x.type, Number(x.value)]));
  return { y: p.year, m: p.month, d: p.day, hh: p.hour % 24, mm: p.minute, ss: p.second };
}
// the instant of a local date and time in a time zone
export function zonedMs(ymd, hhmm, tz) {
  const { y, m, d } = parseYmd(ymd), [hh, mm] = String(hhmm).split(':').map(Number), want = Date.UTC(y, m - 1, d, hh, mm);
  let t = want;
  for (let i = 0; i < 3; i++) { const p = zonedParts(t, tz); t += want - Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm); }
  return t;
}
// which week of its month a date falls in (1-4), or -1 when it's the last one (a 5th week counts as last)
export const nthOf = d => Math.ceil(d / 7);
export function nthWeekday(y, m, weekday, nth) {
  if (nth === -1) { const last = dim(y, m); return last - ((wd(y, m, last) - weekday + 7) % 7); }
  const first = 1 + ((weekday - wd(y, m, 1) + 7) % 7);
  return first + (nth - 1) * 7;
}
// the rule for repeating from a first date
export function seriesRule(freq, ymd) {
  const { y, m, d } = parseYmd(ymd), weekday = wd(y, m, d);
  if (freq === 'week' || freq === '2week') return { freq: 'week', every: freq === '2week' ? 2 : 1 };
  if (freq === 'month-day') return { freq: 'month-day', day: d };
  if (freq === 'month-nth') return { freq: 'month-nth', weekday, nth: d + 7 > dim(y, m) && nthOf(d) >= 4 ? -1 : Math.min(4, nthOf(d)) };
  return null;
}
export function nextYmd(ymd, rule) {
  let { y, m, d } = parseYmd(ymd);
  if (rule.freq === 'week') { const t = new Date(Date.UTC(y, m - 1, d + 7 * (rule.every || 1))); return ymdOf(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()); }
  m += 1; if (m > 12) { m = 1; y += 1; }
  if (rule.freq === 'month-day') return ymdOf(y, m, Math.min(rule.day, dim(y, m)));
  if (rule.freq === 'month-nth') return ymdOf(y, m, nthWeekday(y, m, rule.weekday, rule.nth));
  throw new Error('Unknown repeat.');
}
const ORD = { 1: '1st', 2: '2nd', 3: '3rd', 4: '4th', '-1': 'last' };
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ordDay = n => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;
export function ruleText(rule) {
  if (!rule) return '';
  if (rule.freq === 'week') return rule.every === 2 ? 'Every other week' : 'Every week';
  if (rule.freq === 'month-day') return `Every month on the ${ordDay(rule.day)}`;
  if (rule.freq === 'month-nth') return `Every month on the ${ORD[rule.nth]} ${DAYS[rule.weekday]}`;
  return '';
}
// dates from the first one (included) by the rule: until a date, or a number of them, capped
export function seriesDates(firstYmd, rule, { count = 0, until = '' } = {}, cap = SERIES_MAX) {
  const out = [firstYmd];
  while (out.length < cap && (count ? out.length < count : true)) {
    const n = nextYmd(out.at(-1), rule);
    if (until && n > until) break;
    if (!count && !until && out.length >= SERIES_AHEAD) break;
    out.push(n);
  }
  return out;
}
// A show moved to a new start: every other time on it (announce, presale, sale, early-bird end, set times) moves too.
// Counters and one-off fields from the show it's copied from are left off.
export const SHOW_COUNTERS = ['id', 'sold', 'gross', 'checkedIn', 'hidden', 'doorCash', 'doorSold', 'tierSold', 'earlySold', 'holds', 'waitCount', 'reminded', 'recapped',
  'rescheduledFrom', 'rescheduledAt', 'refundUntil', 'rescheduleNote', 'tablesTaken', 'status', 'cancelledAt', 'cancelReason', 'createdAt', 'updatedAt', 'recapAt', 'rating', 'ratingCount'];
export function shiftShow(show, newStart) {
  const from = toMs(show.startsAt), dt = newStart - from, out = {};
  for (const [k, v] of Object.entries(show)) if (!SHOW_COUNTERS.includes(k)) out[k] = v;
  for (const k of ['publishAt', 'onSaleAt', 'presaleAt', 'earlyUntil']) if (typeof out[k] === 'number' && out[k]) out[k] = out[k] + dt;
  if (Array.isArray(out.setTimes)) out.setTimes = out.setTimes.map(s => ({ ...s, ...(typeof s.at === 'number' ? { at: s.at + dt } : {}), ...(typeof s.end === 'number' ? { end: s.end + dt } : {}) }));
  out.startsAt = newStart;
  return out;
}

// ---------- promoter bundles ----------
// A host hands a promoter a batch of tickets to sell (cash, Venmo, in person). The promoter keeps a cut:
// a percent of what they sell, or a set amount per ticket. Scanned tickets count as sold even if the
// promoter forgot to mark them.
export function bundleTally(items, price, cut = {}) {
  const sold = items.filter(i => i.status === 'used' || (i.sold && i.status !== 'void')).length;
  const open = items.filter(i => i.status === 'valid' && !i.sold).length;
  const gross = sold * (price || 0);
  const keep = cut.type === 'each' ? Math.min(gross, sold * Math.max(0, cut.value || 0)) : Math.round(gross * Math.max(0, Math.min(100, cut.value || 0)) / 100);
  return { sold, open, gross, cut: keep, owed: gross - keep };
}
export function cleanCut(c = {}) {
  const type = c.type === 'each' ? 'each' : 'pct', value = Math.round(Number(c.value) || 0);
  if (type === 'pct' && !(value >= 0 && value <= 100)) throw new Error('The promoter’s cut has to be 0% to 100%.');
  if (type === 'each' && !(value >= 0 && value <= 100000)) throw new Error('The promoter’s cut per ticket has to be $0 to $1,000.');
  return { type, value };
}

// ---------- vendors ----------
export const VENDOR_CATS = [['food', 'Food'], ['drinks', 'Drinks'], ['art', 'Art and prints'], ['clothing', 'Clothing'], ['records', 'Records and music'], ['crafts', 'Crafts'], ['services', 'Services'], ['other', 'Something else']];
// a host's booth types: [{ id, name, fee (cents), count, details }], up to 6
export function cleanBooths(list = []) {
  if (!Array.isArray(list) || !list.length) throw new Error('Add at least one kind of booth.');
  if (list.length > 6) throw new Error('Up to 6 kinds of booth.');
  const out = list.map((b, i) => {
    const name = String(b.name || '').trim().slice(0, 40), fee = Math.round(Number(b.fee) || 0), count = Math.round(Number(b.count) || 0);
    if (!name) throw new Error('Give each kind of booth a name.');
    if (!(fee === 0 || (fee >= 100 && fee <= 500000))) throw new Error('A booth fee has to be $0, or $1 to $5,000.');
    if (!(count >= 1 && count <= 200)) throw new Error('Each kind of booth needs 1 to 200 spots.');
    return { id: String(b.id || `b${i + 1}`).replace(/[^a-z0-9]/gi, '').slice(0, 12) || `b${i + 1}`, name, fee, count, details: String(b.details || '').trim().slice(0, 200) };
  });
  if (new Set(out.map(b => b.id)).size !== out.length) throw new Error('Two booths have the same id.');
  return out;
}
// spots taken per booth: accepted or paid applications
export const boothTaken = (apps, boothId) => apps.filter(a => a.boothId === boothId && (a.status === 'accepted' || a.status === 'paid')).length;

// ---------- local perks ----------
// A business near a venue gives ticket holders a deal. It covers shows within its radius of the business, or one
// show. 'showday': good on the day of the show (from the morning to a few hours after it starts); 'before': any day
// up to the show.
export const PERK_RADII = [0.5, 1, 2, 5];
export function perkFits(p, show) {
  if (!p || p.status !== 'live' || (p.until && p.until < Date.now())) return false;
  if (p.showId) return p.showId === show.id;
  if (p.lat == null || show.lat == null) return !!p.city && String(p.city).toLowerCase() === String(show.city || '').toLowerCase() && !p.lat;
  const d = distanceMiles(p, show);
  return d != null && d <= (p.radius || 1);
}
// when a ticket can use it (start of show day, local time of the person's phone, to 6 hours after doors)
export function perkWindow(p, startsAt, tzOffsetMin = 0) {
  const start = toMs(startsAt), end = start + 6 * 3600e3;
  if (p.when === 'before') return { from: 0, to: end };
  const local = new Date(start - tzOffsetMin * 60e3);
  const dayStart = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) + tzOffsetMin * 60e3;
  return { from: dayStart, to: end };
}
export function cleanPerk(d = {}) {
  const business = String(d.business || '').trim().slice(0, 60), deal = String(d.deal || '').trim().slice(0, 80);
  if (!business) throw new Error('Name the business.');
  if (!deal) throw new Error('Say what the deal is, like 10% off food.');
  const lat = Number(d.lat), lng = Number(d.lng);
  const hasLoc = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  if (!hasLoc && !d.showId) throw new Error('Add the business’s address so we can find the shows nearby.');
  const radius = PERK_RADII.includes(Number(d.radius)) ? Number(d.radius) : 1;
  const link = String(d.link || '').trim().slice(0, 300);
  if (link && !/^https:\/\/\S+$/.test(link)) throw new Error('The link has to start with https://.');
  return { business, deal, details: String(d.details || '').trim().slice(0, 300), address: String(d.address || '').trim().slice(0, 160), city: String(d.city || '').trim().slice(0, 60),
    ...(hasLoc ? { lat, lng } : {}), radius, when: d.when === 'before' ? 'before' : 'showday', link, until: d.until ? Number(d.until) || null : null };
}
