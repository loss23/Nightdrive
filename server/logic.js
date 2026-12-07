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
// door: price at the door (pay-at-door reservations and walk-up sales)
export function ticketQuote(show, qty, now = Date.now(), door = false) {
  if (!show || show.status === 'cancelled') return { error: 'This show is not selling tickets.' };
  if (!Number.isInteger(qty) || qty < 1 || qty > MAX_TICKETS_PER_ORDER) return { error: `Choose 1–${MAX_TICKETS_PER_ORDER} tickets.` };
  if (toMs(show.startsAt) < now - 3 * 3600e3) return { error: 'This show already happened.' };
  const left = Math.max(0, (Number(show.capacity) || 0) - (Number(show.sold) || 0));
  if (show.capacity && qty > left) return { error: left ? `Only ${left} ticket${left === 1 ? '' : 's'} left.` : 'Sold out.' };
  const unit = door ? doorPrice(show) : cents(show.price);
  return { unit, total: unit * qty, free: unit === 0 };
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
