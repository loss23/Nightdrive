// Demo mode: runs the real server logic (server/handlers.js) in the browser against an in-memory
// database saved to localStorage, with a pretend Stripe. Used until firebase-config.js is filled in.
import { makeDb, FieldValue } from './server/mockdb.js';
import { makeHandlers } from './server/handlers.js';
import { toMs, ticketCode, isAnnounced } from './logic.js';

const KEY = 'nightdrive_demo_v33', UKEY = 'nightdrive_demo_uid';
const db = makeDb();
const load = () => { try { const j = JSON.parse(localStorage.getItem(KEY)); if (j) { for (const [k, v] of j) db.store.set(k, v); return true; } } catch {} return false; };
const save = () => { try { localStorage.setItem(KEY, JSON.stringify([...db.store])); } catch {} };

let uid = localStorage.getItem(UKEY) || null;
const listeners = new Set();
const user = () => uid ? { uid, name: db.read(`users/${uid}`)?.name || 'Guest', email: db.read(`users/${uid}`)?.email || '', emailVerified: true } : null;

const rid = () => Math.random().toString(36).slice(2, 12);
const stripe = {
  accounts: {
    create: async o => { const id = 'acct_' + rid(); db.put(`demo_accounts/${id}`, { ready: false, metadata: o.metadata || {} }); return { id }; },
    // accounts made here start unfinished; the seeded demo sellers' accounts (not in demo_accounts) are set up
    retrieve: async id => { const d = db.read(`demo_accounts/${id}`), ready = d ? !!d.ready : true; return { id, details_submitted: ready, charges_enabled: ready, metadata: {} }; },
    createLoginLink: async () => ({ url: '#/payouts?dash=1' }),
  },
  accountLinks: { create: async o => ({ url: `#/demo-onboard/${o.account}` }) },
  checkout: { sessions: { create: async o => { const id = 'cs_' + rid(); db.put(`demo_sessions/${id}`, { ...o, id, uid }); return { id, url: `#/demo-pay/${id}` }; } } },
  refunds: { create: async o => { db.put(`demo_refunds/${rid()}`, o); return { id: 're_' + rid() }; } },
  // the site's earnings split: pretend fees from a few demo sales, a pretend balance, and pretend transfers
  applicationFees: { list: async () => ({ data: demoFees(), has_more: false }) },
  balance: { retrieve: async () => ({ available: [{ currency: 'usd', amount: 100000 }] }) },
  transfers: { create: async o => ({ id: 'tr_' + rid(), ...o }), createReversal: async (id, o) => ({ id: 'trr_' + rid(), ...o }) },
  paymentIntents: { retrieve: async id => ({ id, latest_charge: { id: 'ch_' + id, balance_transaction: { fee: 0 } } }) },
};
// pretend site fees: about six months of sales across the demo sellers, plus one from a moment ago
function demoFees() {
  const sellers = ['demo-artist', 'a-kilo', 'a-dune', 'demo-studio', 'demo-coord', 'a-paper', 'a-mo'], kinds = ['ticket', 'ticket', 'ticket', 'merch', 'door', 'booking'];
  let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const out = [], nowS = Math.floor(Date.now() / 1000);
  for (let i = 0; i < 70; i++) {
    const who = sellers[Math.floor(rnd() * sellers.length)], kind = who === 'demo-studio' ? 'booking' : kinds[Math.floor(rnd() * 5)];
    const amount = Math.round((kind === 'booking' ? 900 + rnd() * 1800 : kind === 'merch' ? 120 + rnd() * 300 : 90 + rnd() * 900));
    out.push({ id: `fee_demo${i}`, amount, amount_refunded: rnd() < 0.06 ? amount : 0, currency: 'usd', created: nowS - Math.floor(rnd() * 180 * 86400), account: 'acct_' + who, charge: { payment_intent: { metadata: { kind } } } });
  }
  out.push({ id: 'fee_demo_new', amount: 1720, amount_refunded: 0, currency: 'usd', created: nowS + 2, account: 'acct_demo-artist', charge: { payment_intent: { metadata: { kind: 'ticket' } } } });
  return out.sort((a, b) => b.created - a.created);
}
// demo: webhooks and Meta calls are pretend, nothing leaves the browser
const server = makeHandlers({ db, stripe, FieldValue, appUrl: '', adminEmails: 'demo-artist@demo.nightdrive', splitOwners: 'demo-artist@demo.nightdrive', fetch: async () => ({ ok: true, status: 200, text: async () => '' }) });

const all = (col, pred = () => true) => [...db.store.entries()]
  .filter(([p]) => p.startsWith(col + '/') && p.split('/').length === 2)
  .map(([p, d]) => ({ id: p.split('/')[1], ...structuredClone(d) })).filter(pred);
const one = path => { const d = db.read(path); return d ? { id: path.split('/').pop(), ...structuredClone(d) } : null; };
const need = () => { if (!uid) throw new Error('Sign in first.'); return uid; };
const strip = o => { const { id, ...rest } = o; return rest; };
const s = fn => async (...a) => { try { return await fn(...a); } finally { save(); } };

if (!load()) { seed(); save(); }
// gift cards are on in the demo (on the live site an admin turns them on)
// sample local perks near the demo's main show
if (!all('perks').length) {
  const sh = db.read('shows/sh1');
  if (sh?.lat != null) {
    db.put('perks/pk_tacos', { id: 'pk_tacos', business: 'Corner Taqueria', deal: '10% off food before the show', details: 'Show your Nightdrive ticket at the counter.', address: 'Around the corner from the venue', city: sh.city || '', lat: sh.lat + 0.002, lng: sh.lng + 0.002, radius: 1, when: 'showday', link: '', until: null, showId: '', status: 'live', by: 'demo-venue', byName: 'Demo', uses: 12, at: Date.now() - 86400e3 });
    db.put('perks/pk_records', { id: 'pk_records', business: 'Wax Trax Records', deal: '15% off one record', details: 'Any day up to the show.', address: 'Two blocks from the venue', city: sh.city || '', lat: sh.lat - 0.004, lng: sh.lng + 0.001, radius: 1, when: 'before', link: '', until: null, showId: '', status: 'live', by: 'demo-venue', byName: 'Demo', uses: 4, at: Date.now() - 2 * 86400e3 });
    save();
  }
}
if (!db.read('settings/giftCards')) { db.put('settings/giftCards', { on: true, by: 'demo', at: Date.now() }); save(); }
// what the server's scheduled job does (expired waitlist holds etc.), once per page load
server.scheduled().then(save).catch(() => {});

export const api = {
  demo: true,
  get user() { return user(); },
  onAuth(cb) { listeners.add(cb); cb(user()); return () => listeners.delete(cb); },
  _emit() { listeners.forEach(cb => cb(user())); },
  demoPeople: () => [
    { uid: 'demo-fan', label: 'Jay Park', note: 'Fan: follows a few artists, has tickets' },
    { uid: 'demo-artist', label: 'Nova Reyes', note: 'Artist: hosts shows, sells merch, books studios' },
    { uid: 'demo-studio', label: 'Gold Room Studios', note: 'Studio owner: rooms and bookings' },
    { uid: 'demo-coord', label: 'Lakeside Nights', note: 'Event coordinator: puts on shows with other artists' },
    { uid: 'demo-media', label: 'Lens & Loud', note: 'Media creator: shoots shows, gets coverage requests' },
    { uid: 'demo-venue', label: 'The Hideaway', note: 'Venue: posts gigs, answers date requests' },
  ],
  async signInAs(id) { uid = id; localStorage.setItem(UKEY, id); this._emit(); },
  async signUpEmail(email, pass, name) {
    const id = 'u_' + rid(); db.put(`users/${id}`, { name: name || email.split('@')[0], email, roles: [] }); save();
    return this.signInAs(id);
  },
  async signInEmail(email) {
    const hit = all('users', u => u.email === email)[0];
    if (!hit) throw new Error('No demo account with that email. Create one instead.');
    return this.signInAs(hit.id);
  },
  async signInGoogle() { return this.signInAs('demo-fan'); },
  async signOut() { uid = null; localStorage.removeItem(UKEY); this._emit(); },
  resetDemo() { localStorage.removeItem(KEY); localStorage.removeItem(UKEY); location.hash = '#/'; location.reload(); },

  getUser: async id => one(`users/${id}`),
  saveUser: s(async data => { const id = need(); db.store.set(`users/${id}`, { ...(db.read(`users/${id}`) || {}), ...data }); listeners.forEach(cb => cb(user())); }),

  getArtist: async id => one(`artists/${id}`),
  listArtists: async () => all('artists', a => !a.hidden && !a.retired).sort((a, b) => a.name.localeCompare(b.name)),
  saveArtist: s(async data => { const id = need(); db.store.set(`artists/${id}`, { ...(db.read(`artists/${id}`) || {}), ...strip(data) }); }),

  setShowPassword: s(async (showId, password) => { db.put(`showSecrets/${showId}`, { ...(db.read(`showSecrets/${showId}`) || {}), password, artistId: need() }); }),
  setPresaleCode: s(async (showId, code) => { db.put(`showSecrets/${showId}`, { ...(db.read(`showSecrets/${showId}`) || {}), presaleCode: code, artistId: need() }); }),
  getPresaleCode: async showId => db.read(`showSecrets/${showId}`)?.presaleCode || '',
  setPromos: s(async (showId, promos) => { db.put(`showSecrets/${showId}`, { ...(db.read(`showSecrets/${showId}`) || {}), promos, artistId: need() }); }),
  getSecrets: async showId => structuredClone(db.read(`showSecrets/${showId}`) || {}),
  promoQuote: async data => server.promoQuote(user(), data),
  transferTicket: s(async (code, email = '') => { const r = await server.transferTicket(user(), { code, email }); return { ...r, link: location.href.split('#')[0] + '#/claim/' + r.id }; }),
  cancelTransfer: s(async id => server.cancelTransfer(user(), { id })),
  claimTransfer: s(async id => server.claimTransfer(user(), { id })),
  getTransfer: async id => one(`transfers/${id}`),
  myTransfers: async () => uid ? all('transfers', t => t.fromUid === uid && t.status === 'pending') : [],
  postReview: s(async (showId, rating, text) => server.postReview(user(), { showId, rating, text })),
  reviewsFor: async (field, id) => all('reviews', r => r[field] === id).sort((a, b) => (b.at || 0) - (a.at || 0)),
  replyReview: s(async (id, reply) => { const r = db.read(`reviews/${id}`); if (r?.artistId !== need()) throw new Error('Not your show.'); db.put(`reviews/${id}`, { ...r, reply, repliedAt: Date.now() }); }),
  deleteReview: s(async id => { db.store.delete(`reviews/${id}`); }),
  setSplits: s(async (showId, splits) => { db.put(`showSecrets/${showId}`, { ...(db.read(`showSecrets/${showId}`) || {}), splits, artistId: need() }); }),
  setSheet: s(async (showId, sheet) => { db.put(`showSecrets/${showId}`, { ...(db.read(`showSecrets/${showId}`) || {}), ...sheet, artistId: need() }); }),
  joinWaitlist: s(async (showId, qty) => server.joinWaitlist(user(), { showId, qty })),
  leaveWaitlist: s(async showId => server.leaveWaitlist(user(), { showId })),
  offerWaitlist: s(async (showId, count, hours) => server.offerWaitlist(user(), { showId, count, hours })),
  calendarLink: s(async (reset = false) => server.calendarLink(user(), { reset })),
  getSplit: s(async () => server.getSplit(user())),
  setSplit: s(async d => server.setSplit(user(), d)),
  sendSplitNow: s(async () => server.sendSplitNow(user())),
  splitAccess: async () => server.splitAccess(user()),
  myWaitlist: async () => uid ? all('waitlist', w => w.uid === uid && ['waiting', 'offered'].includes(w.status)) : [],
  myWaitSpot: async showId => uid ? one(`waitlist/${showId}_${uid}`) : null,
  waitlistFor: async showId => all('waitlist', w => w.showId === showId && w.artistId === need()).sort((a, b) => a.at - b.at),
  pushConfig: async () => ({ publicKey: 'demo' }),
  getArtistBooking: async id => one(`artistBooking/${id}`),
  saveArtistBooking: s(async p => { db.put(`artistBooking/${uid}`, { open: !!p.open, rateFrom: p.rateFrom || 0, note: p.note || '', takes: p.takes || '' }); }),
  bookingsForMe: async () => all('artistBookings', r => r.artistId === uid).sort((a, b) => (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1) || b.at - a.at),
  bookingsISent: async () => all('artistBookings', r => r.fromUid === uid).sort((a, b) => b.at - a.at),
  requestArtistBooking: s(async d => server.requestArtistBooking(user(), d)),
  answerArtistBooking: s(async (id, accept, reply) => server.answerArtistBooking(user(), { id, accept, reply })),
  getCrew: async showId => one(`crew/${showId}`),
  saveCrew: s(async (show, { shifts, open }) => { const cur = db.read(`crew/${show.id}`); db.put(`crew/${show.id}`, { filled: {}, ...(cur || {}), artistId: uid, showTitle: show.title, venue: show.venue, startsAt: show.startsAt, shifts, open: open !== false }); }),
  crewSignups: async showId => [...db.store.entries()].filter(([p]) => p.startsWith(`crew/${showId}/signups/`)).map(([p, d]) => ({ id: p.split('/').pop(), ...structuredClone(d) })),
  myCrewSignup: async showId => one(`crew/${showId}/signups/${uid}`),
  crewSignup: s(async (showId, shiftId, join, phone = '') => server.crewSignup(user(), { showId, shiftId, join, phone })),
  crewRemove: s(async (showId, id) => server.crewRemove(user(), { showId, uid: id })),
  getVenue: async id => one(`venues/${id}`),
  myVenues: async u => all('venues', v => v.ownerId === (u || uid) && !v.hidden),
  listVenues: async () => all('venues', v => !v.hidden),
  venuesInCity: async slug => all('venues', v => v.citySlug === slug && !v.hidden).sort((a, b) => a.name.localeCompare(b.name)),
  myVenues: async () => all('venues', v => v.ownerId === uid),
  saveVenue: s(async ({ id, isNew, ...v }) => { const cur = db.read(`venues/${id}`); if (isNew && cur) throw new Error('That venue already has a page.'); db.put(`venues/${id}`, isNew ? { ...v, ownerId: uid, createdAt: Date.now() } : { ...cur, ...v, name: cur.name, city: cur.city, citySlug: cur.citySlug }); return id; }),
  deleteVenue: s(async id => { db.store.delete(`venues/${id}`); }),
  venueRequests: async venueId => all('venueRequests', r => r.ownerId === uid && r.venueId === venueId).sort((a, b) => (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1) || a.date - b.date),
  myVenueRequests: async () => all('venueRequests', r => r.fromUid === uid),
  requestVenueDate: s(async (venueId, date, note) => server.requestVenueDate(user(), { venueId, date, note })),
  answerVenueRequest: s(async (requestId, accept, reply) => server.answerVenueRequest(user(), { requestId, accept, reply })),
  ridesFor: async showId => all('rides', r => r.showId === showId && (r.uid === uid || (r.viewers || []).includes(uid))),
  myRides: async () => all('rides', r => r.uid === uid),
  saveRide: s(async r => { const id = r.id || 'ride' + rid(); const cur = db.read(`rides/${id}`) || { showId: r.show.id, showTitle: r.show.title, startsAt: r.show.startsAt, uid, name: user().name, kind: r.kind, riders: {}, riderIds: [], at: Date.now() }; db.put(`rides/${id}`, { ...cur, from: r.from, seats: r.seats, note: r.note, viewers: r.viewers }); return id; }),
  updateRideViewers: s(async (id, viewers) => { db.put(`rides/${id}`, { ...db.read(`rides/${id}`), viewers }); }),
  deleteRide: s(async id => { db.store.delete(`rides/${id}`); }),
  joinRide: s(async id => server.joinRide(user(), { rideId: id })),
  leaveRide: s(async id => server.leaveRide(user(), { rideId: id })),
  myRefLinks: async () => all('refLinks', l => l.artistId === uid),
  saveRefLink: s(async l => { const id = l.id || Array.from(crypto.getRandomValues(new Uint8Array(8)), b => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join(''); const cur = db.read(`refLinks/${id}`) || { artistId: uid, createdAt: Date.now() }; db.put(`refLinks/${id}`, { ...cur, name: l.name, showId: l.showId || '', cutPct: l.cutPct || 0, off: !!l.off }); return id; }),
  deleteRefLink: s(async id => { db.store.delete(`refLinks/${id}`); }),
  spotlight: async () => server.spotlight({ withPhotos: true }),
  photoSrc: p => p.src || '',
  flyerSrc: id => db.read(`shows/${id}`)?.photoURL || '',
  savePushSub: async () => {}, removePushSub: async () => {},
  setPushNews: s(async on => { db.put(`pushSubs/${need()}`, { subs: [], ...(db.read(`pushSubs/${need()}`) || {}), news: !!on }); }),
  livePerks: async () => all('perks', p => p.status === 'live'),
  submitPerk: s(async data => server.submitPerk(user(), data)),
  reviewPerk: s(async (id, status) => server.reviewPerk(user(), { id, status })),
  perksAdmin: async () => server.perksAdmin(user()),
  myPerks: async () => uid ? server.myPerks(user()) : [],
  endPerk: s(async id => server.endPerk(user(), { id })),
  usePerk: s(async (perkId, code) => server.usePerk(user(), { perkId, code, tz: new Date().getTimezoneOffset() })),
  myPerkUses: async () => uid ? server.myPerkUses(user()) : [],
  announcements: async () => all('announcements', () => true).sort((a, b) => b.at - a.at).slice(0, 20),
  sendAnnouncement: s(async data => server.sendAnnouncement(user(), data)),
  endAnnouncement: s(async id => server.endAnnouncement(user(), { id })),
  setPushWeekend: s(async on => { db.put(`pushSubs/${need()}`, { subs: [], ...(db.read(`pushSubs/${need()}`) || {}), weekend: !!on }); }),
  pushPrefs: async () => structuredClone(db.read(`pushSubs/${need()}`) || {}),
  setPushReminders: s(async on => { db.put(`pushSubs/${need()}`, { subs: [], ...(db.read(`pushSubs/${need()}`) || {}), reminders: !!on }); }),
  testPush: async () => ({ sent: 1, demo: true }),
  // friends (demo)
  myFriendLink: s(async () => { const me = need(), u = db.read(`users/${me}`) || {}; let token = u.friendToken; if (!token) { token = 'fl_' + rid(); db.put(`users/${me}`, { ...u, friendToken: token }); } db.put(`friendLinks/${token}`, { uid: me, name: user().name, at: Date.now() }); return token; }),
  getFriendLink: async token => one(`friendLinks/${token}`),
  friendships: async () => uid ? all('friendships', f => (f.members || []).includes(uid)) : [],
  requestFriend: s(async (other, otherName, via = '') => { const me = need(); if (other === me) throw new Error('That’s you.'); const members = [me, other].sort(), id = members.join('_'); db.put(`friendships/${id}`, { members, names: { [me]: user().name, [other]: otherName }, from: me, status: via ? 'accepted' : 'pending', via, at: Date.now() }); return id; }),
  acceptFriend: s(async (id, names) => { const f = db.read(`friendships/${id}`); if (!f || f.from === need() || !f.members.includes(need())) throw new Error('Not yours to accept.'); db.put(`friendships/${id}`, { ...f, status: 'accepted', acceptedAt: Date.now(), names: { ...names, [need()]: user().name } }); }),
  removeFriend: s(async id => { db.store.delete(`friendships/${id}`); }),
  myGoing: async () => uid ? all('going', g => g.uid === uid) : [],
  setGoing: s(async (show, on, viewers, status = 'going') => { const id = `${show.id}_${need()}`; if (!on) return db.store.delete(`going/${id}`); db.put(`going/${id}`, { showId: show.id, uid: need(), status, name: user().name, viewers, showTitle: show.title, venue: show.venue || '', startsAt: toMs(show.startsAt), at: Date.now() }); }),
  updateGoingViewers: s(async (id, viewers) => { const g = db.read(`going/${id}`); if (g) db.put(`going/${id}`, { ...g, viewers }); }),
  friendsGoing: async showId => uid ? all('going', g => g.showId === showId && (g.viewers || []).includes(uid)) : [],
  inviteFriends: s(async (showId, uids, note = '') => server.inviteFriends(user(), { showId, uids, note })),
  myInvites: async () => uid ? all('friendInvites', i => i.to === uid).sort((a, b) => b.at - a.at) : [],
  sentInvites: async showId => uid ? all('friendInvites', i => i.from === uid && i.showId === showId) : [],
  markInvite: s(async (id, status) => { const i = db.read(`friendInvites/${id}`); if (i?.to === need()) db.put(`friendInvites/${id}`, { ...i, status }); }),
  dismissInvite: s(async id => { db.store.delete(`friendInvites/${id}`); }),
  friendsGoingAll: async () => uid ? all('going', g => (g.viewers || []).includes(uid)) : [],
  friendsFeed: async ids => ({ reviews: all('reviews', r => ids.includes(r.uid)), photos: all('showPhotos', p => ids.includes(p.fanId)), hype: all('hype', h => ids.includes(h.uid)) }),
  hypeFor: async showId => all('hype', h => h.showId === showId).sort((a, b) => b.at - a.at),
  postHype: s(async (showId, text) => server.postHype(user(), { showId, text })),
  reactHype: s(async (id, react) => server.reactHype(user(), { id, react })),
  deleteHype: s(async id => { const h = db.read(`hype/${id}`); if (h && h.uid !== need() && h.artistId !== uid && !db.read(`admins/${uid}`)) throw new Error('Not yours to delete.'); db.store.delete(`hype/${id}`); }),
  myPlans: async () => uid ? all('plans', p => (p.members || []).includes(uid) || (p.invited || []).includes(uid)).sort((a, b) => a.startsAt - b.startsAt) : [],
  getPlan: async id => { const p = one(`plans/${id}`); return p && uid && ((p.members || []).includes(uid) || (p.invited || []).includes(uid)) ? p : null; },
  planMsgs: async id => { const p = db.read(`plans/${id}`); if (!p?.members?.includes(uid)) return []; return [...db.store.entries()].filter(([k]) => k.startsWith(`plans/${id}/msgs/`)).map(([k, d]) => ({ id: k.split('/').pop(), ...structuredClone(d) })).sort((a, b) => a.at - b.at); },
  createPlan: s(async data => server.createPlan(user(), data)),
  updatePlan: s(async data => server.updatePlan(user(), data)),
  answerPlan: s(async (id, join) => server.answerPlan(user(), { id, join })),
  planMsg: s(async (id, text) => server.planMsg(user(), { id, text })),
  openSlots: async () => all('slots', x => x.status === 'open' && x.startsAt > Date.now()).sort((a, b) => a.startsAt - b.startsAt),
  mySlots: async () => all('slots', x => x.hostId === need()).sort((a, b) => b.startsAt - a.startsAt),
  getSlot: async id => one(`slots/${id}`),
  saveSlot: s(async sl => { const id = sl.id || 'sl_' + rid(); const prev = db.read(`slots/${id}`) || { status: 'open', apps: 0, createdAt: Date.now() }; db.put(`slots/${id}`, { ...prev, ...strip(sl), hostId: need() }); return id; }),
  setSlotStatus: s(async (id, status) => { const x = db.read(`slots/${id}`); if (x?.hostId === need()) db.put(`slots/${id}`, { ...x, status }); }),
  deleteSlot: s(async id => { db.store.delete(`slots/${id}`); }),
  appsForSlot: async id => [...db.store.entries()].filter(([p]) => p.startsWith(`slots/${id}/apps/`)).map(([p, d]) => ({ id: p.split('/').pop(), ...structuredClone(d) })).sort((a, b) => a.at - b.at),
  myApp: async slotId => uid ? one(`slots/${slotId}/apps/${uid}`) : null,
  applyOpener: s(async (slotId, message) => server.applyOpener(user(), { slotId, message })),
  answerOpener: s(async (slotId, u, accept) => server.answerOpener(user(), { slotId, uid: u, accept })),
  messageFans: s(async data => server.messageFans(user(), data)),
  sendSheet: s(async data => server.sendSheet(user(), data)),
  sponsorStats: s(async showId => server.sponsorStats(user(), { showId })),
  myMessages: async () => uid ? all('messages', m => (m.to || []).includes(uid)).map(({ to, ...m }) => m).sort((a, b) => b.at - a.at) : [],
  sentMessages: async () => all('messages', m => m.fromId === uid).map(({ to, ...m }) => m).sort((a, b) => b.at - a.at),
  getGiveaway: async id => one(`giveaways/${id}`),
  giveawaysFor: async (field, id) => all('giveaways', g => g[field] === id).sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt)),
  openGiveaways: async () => all('giveaways', g => g.status === 'open' && toMs(g.endsAt) > Date.now()).sort((a, b) => toMs(a.endsAt) - toMs(b.endsAt)),
  createGiveaway: s(async g => { const id = 'gw_' + rid(); db.put(`giveaways/${id}`, { ...strip(g), hostId: need(), status: 'open', createdAt: Date.now() }); return id; }),
  cancelGiveaway: s(async id => { const g = db.read(`giveaways/${id}`); if (g?.hostId !== need()) throw new Error('Not yours.'); db.put(`giveaways/${id}`, { ...g, status: 'cancelled' }); }),
  enterGiveaway: s(async (id, e) => { const g = db.read(`giveaways/${id}`); if (!g || g.status !== 'open' || toMs(g.endsAt) < Date.now()) throw new Error('This giveaway is closed.'); if (g.hostId === need()) throw new Error('You can’t enter your own giveaway.'); db.put(`giveaways/${id}/entries/${need()}`, { uid: need(), name: e.name, contact: e.contact || '', at: Date.now() }); }),
  leaveGiveaway: s(async id => { db.store.delete(`giveaways/${id}/entries/${need()}`); }),
  myEntry: async id => uid ? db.read(`giveaways/${id}/entries/${uid}`) || null : null,
  giveawayEntries: async id => [...db.store.entries()].filter(([k]) => k.startsWith(`giveaways/${id}/entries/`)).map(([k, v]) => ({ id: k.split('/').pop(), ...v })),
  drawGiveaway: s(async (giveawayId, early = false) => server.drawGiveaway(user(), { giveawayId, early })),
  getCreator: async id => one(`creators/${id}`),
  listCreators: async () => all('creators', c => !c.hidden && !c.retired).sort((a, b) => a.name.localeCompare(b.name)),
  saveCreator: s(async (data, groupId = '') => { const id = groupId ? `g_${groupId}` : need(); db.store.set(`creators/${id}`, { ...(db.read(`creators/${id}`) || {}), ...strip(data), ...(groupId ? { groupId } : {}) }); }),
  listCreatorWork: async id => all('creatorWork', w => w.creatorId === id).sort((a, b) => a.at - b.at),
  addCreatorWork: s(async (photo, caption = '', groupId = '') => { const id = 'w_' + rid(); db.put(`creatorWork/${id}`, { creatorId: groupId ? `g_${groupId}` : need(), ...(groupId ? { groupId } : {}), photo, caption, at: Date.now() }); return id; }),
  mediaRequestsToGroup: async gid => all('mediaRequests', r => r.toGroup === gid),
  deleteCreatorWork: s(async id => { db.store.delete(`creatorWork/${id}`); }),
  sendMediaRequest: s(async r => { const id = 'mr_' + rid(); db.put(`mediaRequests/${id}`, { ...r, fromId: need(), status: 'new', createdAt: Date.now() }); return id; }),
  mediaRequestsToMe: async () => all('mediaRequests', r => r.toId === need()),
  mediaRequestsFromMe: async toId => all('mediaRequests', r => r.fromId === need() && (!toId || r.toId === toId)).sort((a, b) => b.createdAt - a.createdAt),
  answerMediaRequest: s(async (id, status, reply = '') => { const r = db.read(`mediaRequests/${id}`); if (r?.toId !== need() && !r?.toGroup) throw new Error('Not yours.'); db.put(`mediaRequests/${id}`, { ...r, status, reply, respondedAt: Date.now() }); }),
  withdrawMediaRequest: s(async id => { const r = db.read(`mediaRequests/${id}`); if (r?.fromId !== need()) throw new Error('Not yours.'); db.put(`mediaRequests/${id}`, { ...r, status: 'withdrawn' }); }),
  getStudio: async id => one(`studios/${id}`),
  listStudios: async () => all('studios', s => !s.retired).sort((a, b) => a.name.localeCompare(b.name)),
  saveStudio: s(async data => { const id = need(); db.store.set(`studios/${id}`, { ...(db.read(`studios/${id}`) || {}), ...strip(data), ownerId: id }); }),
  listRooms: async studioId => all('rooms', r => r.studioId === studioId).sort((a, b) => a.rate - b.rate),
  saveRoom: s(async r => { const id = r.id || rid(); db.store.set(`rooms/${id}`, { ...strip(r), studioId: need() }); return id; }),
  deleteRoom: s(async id => { db.store.delete(`rooms/${id}`); }),
  getBusy: async (roomId, date) => db.read(`busy/${roomId}_${date}`)?.slots || [],

  listUpcomingShows: async () => all('shows', x => toMs(x.startsAt) > Date.now() - 6 * 3600e3 && x.status !== 'cancelled' && !x.hidden && ((isAnnounced(x) && !x.private) || x.artistId === uid)).sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt)),
  getShow: async id => one(`shows/${id}`),
  setShowHostKind: s(async (id, hostKind) => { db.store.set(`shows/${id}`, { ...db.read(`shows/${id}`), hostKind }); }),
  showsByGroup: async gid => all('shows', x => x.hostGroup === gid && !x.hidden && !x.private).sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt)),
  showsByArtist: async id => all('shows', x => x.artistId === id && (!x.private || x.artistId === uid)).sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt)),
  saveShow: s(async sh => {
    const me = need(), id = sh.id || rid(), prev = db.read(`shows/${id}`) || { status: 'scheduled', sold: 0, gross: 0, checkedIn: 0 };
    if (prev.capacity !== undefined && sh.capacity && sh.capacity < (prev.sold || 0)) throw new Error(`Capacity can’t go below the ${prev.sold} tickets already sold.`);
    db.store.set(`shows/${id}`, { ...prev, ...strip(sh), artistId: me });
    return id;
  }),
  saveSeries: s(async se => { const id = se.id || 'se_' + rid(); db.put(`series/${id}`, { ...(db.read(`series/${id}`) || { createdAt: Date.now() }), ...strip(se), artistId: need() }); return id; }),
  getSeries: async id => db.read(`series/${id}`) ? { id, ...db.read(`series/${id}`) } : null,
  getTour: async id => one(`tours/${id}`),
  saveTour: s(async t => { const id = t.id || 'tr_' + rid(); db.put(`tours/${id}`, { ...(db.read(`tours/${id}`) || { createdAt: Date.now() }), ...strip(t), artistId: need() }); return id; }),
  showsByTour: async id => all('shows', x => x.tourId === id && !x.hidden && !x.private).sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt)),
  toursByArtist: async id => all('tours', t => t.artistId === id),
  deleteShow: s(async id => { if (db.read(`shows/${id}`)?.sold) throw new Error('Tickets are sold. Cancel the show instead so fans get refunds.'); db.store.delete(`shows/${id}`); }),
  recordView: s(async id => { if (uid && !db.read(`views/${id}_${uid}`)) db.put(`views/${id}_${uid}`, { showId: id, at: Date.now() }); }),
  countViews: async id => all('views', v => v.showId === id).length,

  listMerch: async artistId => all('merch', m => m.artistId === artistId),
  groupMerch: async gid => all('merch', m => m.groupId === gid),
  getMerch: async id => one(`merch/${id}`),
  saveMerch: s(async m => { const id = m.id || rid(); db.store.set(`merch/${id}`, { ...(db.read(`merch/${id}`) || {}), ...strip(m), artistId: need() }); return id; }),
  deleteMerch: s(async id => { db.store.delete(`merch/${id}`); }),

  follow: s(async a => { const me = need(); db.put(`follows/${me}_${a.id}`, { fanId: me, artistId: a.id, artistName: a.name, at: Date.now() }); }),
  unfollow: s(async artistId => { db.store.delete(`follows/${need()}_${artistId}`); }),
  myFollows: async () => uid ? all('follows', f => f.fanId === uid) : [],
  followerCount: async artistId => all('follows', f => f.artistId === artistId).length,

  myTickets: async () => uid ? all('tickets', t => t.fanId === uid) : [],
  ticketsForArtist: async () => uid ? all('tickets', t => t.artistId === uid) : [],
  ticketsForShow: async showId => all('tickets', t => t.showId === showId && t.artistId === uid),
  myOrders: async () => uid ? all('orders', o => o.fanId === uid && o.status !== 'pending' && o.status !== 'expired') : [],
  ordersForArtist: async () => all('orders', o => o.artistId === uid && ['paid', 'shipped', 'handed'].includes(o.status)),
  getOrder: async id => one(`orders/${id}`),
  markShipped: s(async (id, tracking) => { const o = db.read(`orders/${id}`); db.store.set(`orders/${id}`, { ...o, status: 'shipped', tracking, shippedAt: Date.now() }); }),
  groupOrders: async gid => all('orders', o => o.groupId === gid && !['pending', 'expired'].includes(o.status)).sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt)),
  bookingsAsArtist: async () => all('bookings', b => b.artistId === uid && b.status !== 'expired'),
  bookingsAsStudio: async () => all('bookings', b => b.studioId === uid && ['confirmed', 'cancelled', 'completed'].includes(b.status)),
  getBooking: async id => one(`bookings/${id}`),

  payoutInfo: async (d) => server.payoutStatus(user(), d || {}),
  startPayouts: s(async (d) => server.connectOnboard(user(), d || {})),
  checkout: s(async data => server.checkout(user(), data)),
  cancelBooking: s(async id => server.cancelBooking(user(), { bookingId: id })),
  // demo: "offline" can be tried by turning the browser's network off (DevTools); checks then use the saved list
  checkIn: s(async (showId, code, collect = '') => { if (!navigator.onLine) throw Object.assign(new Error('Offline.'), { offline: true }); return server.checkIn(user(), { showId, code, collect }); }),
  doorList: async showId => server.doorList(user(), { showId }),
  doorSale: s(async data => { const r = await server.doorSale(user(), data); return r.payLink ? { ...r, payLink: location.href.split('#')[0] + r.payLink.replace(/^.*?#/, '#') } : r; }),
  doorSaleStatus: s(async (showId, sessionId) => server.doorSaleStatus(user(), { showId, sessionId })),
  getDoorPay: async id => one(`doorPay/${id}`),
  cancelShow: s(async showId => server.cancelShow(user(), { showId })),

  // ---------- door team ----------
  createDoorInvite: s(async opts => server.createDoorInvite(user(), opts || {})),
  claimDoor: s(async token => server.claimDoor(user(), { token })),
  getDoorInvite: async token => one(`doorInvites/${token}`),
  listDoorInvites: async () => all('doorInvites', d => d.artistId === uid).sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt)),
  deleteDoorInvite: s(async token => { db.store.delete(`doorInvites/${token}`); }),
  listDoorStaff: async () => all('doorStaff', d => d.artistId === uid),
  removeDoorStaff: s(async id => { db.store.delete(`doorStaff/${id}`); }),
  myShowTeams: async id => all('showTeams', t => (t.memberIds || []).includes(id)),
  showTeam: async showId => one(`showTeams/${showId}`),
  getTeamInvite: async token => one(`teamInvites/${token}`),
  teamInvitesFor: async showId => all('teamInvites', i => i.artistId === uid && i.showId === showId && i.expiresAt > Date.now()),
  deleteTeamInvite: s(async token => { db.store.delete(`teamInvites/${token}`); }),
  createTeamInvite: s(async (showId, role) => server.createTeamInvite(user(), { showId, role })),
  joinTeam: s(async token => server.joinTeam(user(), { token })),
  leaveTeam: s(async showId => server.leaveTeam(user(), { showId })),
  removeTeamMember: s(async (showId, id, role = '') => server.removeTeamMember(user(), { showId, uid: id, role })),
  teamSales: async showId => server.teamSales(user(), { showId }),
  printTickets: s(async data => server.printTickets(user(), data)),
  paperBatches: async showId => server.paperBatches(user(), { showId }),
  paperOrder: async orderId => server.paperOrder(user(), { orderId }),
  taxReport: async (year, groupId = '') => server.taxReport(user(), { year, groupId }),
  rescheduleShow: s(async (showId, startsAt, note = '') => server.rescheduleShow(user(), { showId, startsAt, note })),
  refundMoved: s(async code => server.refundMoved(user(), { code })),
  doorMerch: s(async data => server.doorMerch(user(), data)),
  doorMerchStatus: async (showId, orderId) => server.doorMerchStatus(user(), { showId, orderId }),
  savePass: s(async data => server.savePass(user(), data)),
  passCheckout: s(async (passId, qty) => server.passCheckout(user(), { passId, qty })),
  myPasses: async () => uid ? server.myPasses(user()) : [],
  getPass: async id => one(`passes/${id}`),
  passesByHost: async id => all('passes', p => p.hostId === id),
  tableCheckout: s(async (showId, tableId, party, password = '') => server.tableCheckout(user(), { showId, tableId, party, password })),
  tableList: async showId => server.tableList(user(), { showId }),
  daySheet: async showId => server.daySheet(user(), { showId }),
  saveDaySheet: s(async data => server.saveDaySheet(user(), data)),
  saveTicketLook: s(async (showId, look) => server.saveTicketLook(user(), { showId, look })),
  ticketLook: async id => db.read(`ticketLooks/${id}`) || null,
  giftCardCheckout: s(async data => server.giftCardCheckout(user(), data)),
  redeemGift: s(async code => server.redeemGift(user(), { code })),
  myCredit: async () => uid ? server.myCredit(user()) : { balance: 0, log: [], bought: [], on: !!db.read('settings/giftCards')?.on },
  giftAdmin: async () => server.giftAdmin(user()),
  setGiftCards: s(async on => server.setGiftCards(user(), { on })),
  retryCredit: s(async () => server.retryCredit(user())),
  makeGiftCards: s(async data => server.makeGiftCards(user(), data)),
  giftBatch: async id => server.giftBatch(user(), { id }),
  giftBatches: async () => server.giftBatches(user()),
  voidGift: s(async code => server.voidGift(user(), { code })),
  passesForShow: async showId => all('passes', p => (p.showIds || []).includes(showId)),
  voidPaper: s(async (batchId, codes = null) => server.voidPaper(user(), { batchId, codes })),
  bundleView: async token => server.bundleView(user(), { token }),
  vendorCall: async showId => db.read(`vendorCalls/${showId}`) || null,
  saveVendorCall: s(async data => server.saveVendorCall(user(), data)),
  applyVendor: s(async data => server.applyVendor(user(), data)),
  myVendorApp: async showId => uid ? server.myVendorApp(user(), { showId }) : null,
  vendorApps: async showId => server.vendorApps(user(), { showId }),
  decideVendor: s(async (id, status, note = '') => server.decideVendor(user(), { id, status, note })),
  withdrawVendor: s(async id => server.withdrawVendor(user(), { id })),
  vendorCheckout: s(async id => server.vendorCheckout(user(), { id })),
  bundleMark: s(async (token, code, sold, buyer = '') => server.bundleMark(user(), { token, code, sold, buyer })),
  bundleSend: s(async (token, code, buyer = '') => server.bundleSend(user(), { token, code, buyer })),
  bundleReturn: s(async token => server.bundleReturn(user(), { token })),
  bundleSettle: s(async (batchId, amount, note = '') => server.bundleSettle(user(), { batchId, amount, note })),
  bundleRelink: s(async batchId => server.bundleRelink(user(), { batchId })),
  updateShowDetails: s(async (showId, patch) => { const cur = db.read(`shows/${showId}`); db.put(`shows/${showId}`, { ...cur, ...patch }); }),
  myDoorTeams: async id => all('doorStaff', d => d.uid === id),

  // ---------- admins and groups ----------
  isAdmin: async id => !!db.read(`admins/${id}`),
  claimAdmin: s(async () => server.claimAdmin(user())),
  listAdmins: async () => all('admins'),
  addAdmin: s(async (id, name, email = '') => { if (!db.read(`admins/${need()}`)) throw new Error('Only admins can do that.'); db.put(`admins/${id}`, { name, email, addedBy: uid, at: Date.now() }); }),
  removeAdmin: s(async id => { if (id === uid) throw new Error('You can’t remove yourself.'); db.store.delete(`admins/${id}`); }),
  listGroups: async () => all('groups').sort((a, b) => a.name.localeCompare(b.name)),
  getGroup: async id => one(`groups/${id}`),
  saveGroup: s(async (id, g) => { if (!db.read(`admins/${need()}`)) throw new Error('Only admins can do that.'); db.store.set(`groups/${id}`, { ...(db.read(`groups/${id}`) || {}), ...strip(g) }); }),
  deleteGroup: s(async id => { db.store.delete(`groups/${id}`); }),
  groupMembers: async gid => all('artists', a => (a.groups || []).includes(gid)).sort((a, b) => a.name.localeCompare(b.name)),
  setArtistGroups: s(async (artistId, groups) => {
    const me = need(), prev = db.read(`artists/${artistId}`)?.groups || [];
    const changed = [...groups.filter(g => !prev.includes(g)), ...prev.filter(g => !groups.includes(g))];
    const okFor = g => (db.read(`groups/${g}`)?.admins || []).includes(me);
    if (!db.read(`admins/${me}`) && !(changed.length === 1 && okFor(changed[0]))) throw new Error('Only the group’s admins can do that.');
    db.store.set(`artists/${artistId}`, { ...db.read(`artists/${artistId}`), groups });
    for (const sh of all('shows', x => x.artistId === artistId)) db.store.set(`shows/${sh.id}`, { ...db.read(`shows/${sh.id}`), groups });
  }),
  setArtistVerified: s(async (artistId, verified) => { db.store.set(`artists/${artistId}`, { ...db.read(`artists/${artistId}`), verified }); }),

  // ---------- groups for everyone: create, join links, members, admins, fans ----------
  createGroup: s(async g => server.createGroup(user(), g)),
  createGroupInvite: s(async opts => server.createGroupInvite(user(), opts)),
  joinGroup: s(async (groupId, token) => server.joinGroup(user(), { groupId, token })),
  getGroupInvite: async (gid, token) => one(`groups/${gid}/invites/${token}`),
  listGroupInvites: async gid => [...db.store.entries()].filter(([p]) => p.startsWith(`groups/${gid}/invites/`)).map(([p, d]) => ({ id: p.split('/').pop(), ...structuredClone(d) })).sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt)),
  deleteGroupInvite: s(async (gid, token) => { db.store.delete(`groups/${gid}/invites/${token}`); }),
  setGroupAdmins: s(async (gid, admins) => { db.store.set(`groups/${gid}`, { ...db.read(`groups/${gid}`), admins }); }),
  leaveGroup: s(async gid => {
    const me = need(), a = db.read(`artists/${me}`), groups = (a.groups || []).filter(g => g !== gid);
    db.store.set(`artists/${me}`, { ...a, groups });
    for (const sh of all('shows', x => x.artistId === me)) db.store.set(`shows/${sh.id}`, { ...db.read(`shows/${sh.id}`), groups });
  }),
  followGroup: s(async g => { db.put(`follows/${need()}_g_${g.id}`, { fanId: uid, groupId: g.id, groupName: g.name, at: Date.now() }); }),
  unfollowGroup: s(async gid => { db.store.delete(`follows/${need()}_g_${gid}`); }),
  groupFollowerCount: async gid => all('follows', f => f.groupId === gid).length,

  // ---------- lineup: artists performing at a show ----------
  lineupForShow: async showId => all('lineup', l => l.showId === showId),
  inviteToLineup: s(async (show, artist) => {
    if (db.read(`shows/${show.id}`)?.artistId !== need()) throw new Error('Only the show’s host can invite artists.');
    if (artist.id === uid) throw new Error('You’re already the host.');
    db.put(`lineup/${show.id}_${artist.id}`, { showId: show.id, artistId: artist.id, artistName: artist.name, hostId: uid, hostName: show.hostName || show.artistName, showTitle: show.title, startsAt: show.startsAt, status: 'invited', invitedAt: Date.now() });
  }),
  removeFromLineup: s(async id => { db.store.delete(`lineup/${id}`); }),
  respondLineup: s(async (id, status) => { const l = db.read(`lineup/${id}`); if (l.artistId !== need()) throw new Error('That invitation isn’t yours.'); db.store.set(`lineup/${id}`, { ...l, status, respondedAt: Date.now() }); }),
  myLineupInvites: async id => all('lineup', l => l.artistId === id && l.status === 'invited'),
  performingAt: async id => all('lineup', l => l.artistId === id && l.status === 'accepted'),
  setOtherArtists: s(async (showId, names) => { const sh = db.read(`shows/${showId}`); if (sh.artistId !== need()) throw new Error('Only the show’s host can change the lineup.'); db.store.set(`shows/${showId}`, { ...sh, otherArtists: names }); }),

  // ---------- bans (site admins) ----------
  banUser: s(async opts => server.banUser(user(), opts)),
  unbanUser: s(async key => server.unbanUser(user(), { key })),
  listMembers: s(async () => server.listMembers(user())),
  feeBreak: async key => one(`fees/${key}`),
  listFeeBreaks: async () => all('fees'),
  setFees: s(async data => server.setFees(user(), data)),
  setPayoutManagers: s(async (groupId, uids) => server.setPayoutManagers(user(), { groupId, uids })),
  async deleteAccount(confirm) { const r = await server.deleteAccount(user(), { confirm }); save(); await this.signOut(); return r; },
  myIntegrations: async () => one(`integrations/${need()}`),
  saveIntegrations: s(async data => server.saveIntegrations(user(), data)),
  testIntegration: s(async type => server.testIntegration(user(), { type })),
  hookLog: s(async () => server.hookLog(user())),
  resendHook: s(async id => server.resendHook(user(), { id })),
  listBans: async () => all('bans').sort((a, b) => toMs(b.at) - toMs(a.at)),
  myBan: async id => one(`bans/${id}`),

  // ---------- forum ----------
  listPosts: async () => all('posts').sort((a, b) => b.createdAt - a.createdAt),
  getPost: async id => one(`posts/${id}`),
  savePost: s(async p => {
    const me = need();
    if (!db.read(`artists/${me}`) && !db.read(`studios/${me}`)) throw new Error('Only artists and studios can post. Add a profile first.');
    const id = p.id || rid() + rid(), prev = db.read(`posts/${id}`);
    db.store.set(`posts/${id}`, { replyCount: 0, createdAt: Date.now(), ...(prev || {}), ...strip(p), authorId: prev?.authorId || me });
    return id;
  }),
  deletePost: s(async id => { db.store.delete(`posts/${id}`); for (const r of all('replies', x => x.postId === id)) db.store.delete(`replies/${r.id}`); }),
  setPostFlags: s(async (id, flags) => { db.store.set(`posts/${id}`, { ...db.read(`posts/${id}`), ...flags }); }),
  listReplies: async postId => all('replies', r => r.postId === postId).sort((a, b) => a.at - b.at),
  addReply: s(async (postId, body, authorName) => {
    const me = need();
    if (!db.read(`artists/${me}`) && !db.read(`studios/${me}`)) throw new Error('Only artists and studios can reply. Add a profile first.');
    const id = rid() + rid(); db.put(`replies/${id}`, { postId, authorId: me, authorName, body, at: Date.now() });
    const p = db.read(`posts/${postId}`); db.store.set(`posts/${postId}`, { ...p, replyCount: (p.replyCount || 0) + 1, lastReplyAt: Date.now() });
    return id;
  }),
  deleteReply: s(async (postId, id) => { db.store.delete(`replies/${id}`); }),

  listShowPhotos: async showId => all('showPhotos', x => x.showId === showId).sort((a, b) => a.at - b.at),
  addShowPhoto: s(async (showId, photo, caption = '') => {
    if (db.read(`shows/${showId}`)?.artistId !== need() && !db.read(`admins/${uid}`)) throw new Error('Only the artist hosting this show can add pictures.');
    const id = rid() + rid(); db.put(`showPhotos/${id}`, { showId, artistId: uid, photo, caption, at: Date.now() }); return id;
  }),
  deleteShowPhoto: s(async id => { db.store.delete(`showPhotos/${id}`); }),
  photoQueue: async (showId, host) => uid ? all('photoQueue', x => x.showId === showId && (host ? x.artistId === uid : x.uid === uid)).sort((a, b) => a.at - b.at) : [],
  submitShowPhoto: s(async (showId, photo, caption = '') => server.submitShowPhoto(user(), { showId, photo, caption })),
  reviewShowPhoto: s(async (id, approve) => server.reviewShowPhoto(user(), { id, approve })),

  getInvite: async id => one(`invites/${id}`),
  listInvites: async showId => all('invites', i => i.showId === showId && i.artistId === uid).sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt)),
  saveInvite: s(async inv => { const id = inv.id || rid() + rid(); db.store.set(`invites/${id}`, { claimed: 0, ...(db.read(`invites/${id}`) || {}), ...strip(inv), artistId: need(), createdAt: db.read(`invites/${id}`)?.createdAt || Date.now() }); return id; }),
  deleteInvite: s(async id => { db.store.delete(`invites/${id}`); }),
  claimVip: s(async inviteId => server.claimVip(user(), { inviteId })),
  emailVerified: true,
  sendVerification: async () => {},
  async upload(blob) { return new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob); }); },

  // demo-only: pretend Stripe pages
  demoSession: async id => one(`demo_sessions/${id}`),
  demoPay: s(async id => {
    const ses = db.read(`demo_sessions/${id}`);
    const amount = ses.line_items.reduce((a, l) => a + l.price_data.unit_amount * l.quantity, 0);
    await server.handleEvent({ id: 'evt_' + id, type: 'checkout.session.completed', data: { object: {
      id, payment_status: 'paid', metadata: ses.metadata, payment_intent: 'pi_' + id, amount_total: amount,
      customer_details: { email: user()?.email || 'demo@example.com' },
      collected_information: ses.shipping_address_collection ? { shipping_details: { name: user()?.name, address: { line1: '1500 W Demo St', city: 'Chicago', state: 'IL', postal_code: '60622', country: 'US' } } } : null,
    } } });
    db.store.delete(`demo_sessions/${id}`);
    return ses.success_url.slice(ses.success_url.indexOf('#')).replace('{CHECKOUT_SESSION_ID}', ses.id);
  }),
  demoAbandon: s(async id => {
    const ses = db.read(`demo_sessions/${id}`);
    await server.handleEvent({ type: 'checkout.session.expired', data: { object: { id, metadata: ses.metadata } } });
    db.store.delete(`demo_sessions/${id}`);
    return ses.cancel_url.slice(ses.cancel_url.indexOf('#'));
  }),
  demoFinishOnboarding: s(async acct => {
    const meta = db.read(`demo_accounts/${acct}`)?.metadata || { uid };
    db.put(`demo_accounts/${acct}`, { ready: true, metadata: meta });
    await server.handleEvent({ type: 'account.updated', data: { object: { id: acct, details_submitted: true, charges_enabled: true, metadata: meta.group ? meta : { uid } } } });
    return meta.group ? { group: meta.group } : {};
  }),
};

// ---------------- seed data ----------------
function seed() {
  const C = { lat: 41.8781, lng: -87.6298 };
  const at = (days, hour) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(hour, 0, 0, 0); return d.getTime(); };
  const put = (p, d) => db.put(p, d);
  const people = [
    ['demo-fan', 'Jay Park', ['fan']], ['demo-artist', 'Nova Reyes', ['fan', 'artist']], ['demo-studio', 'Marisol Gold', ['studio']], ['demo-coord', 'Dana Brooks', ['fan', 'organizer']], ['demo-media', 'Rae Okafor', ['fan', 'media']], ['demo-venue', 'Marcus Hale', ['venue']],
  ];
  for (const [id, name, roles] of people) put(`users/${id}`, { name, email: id + '@demo.nightdrive', roles, city: 'Chicago', lat: C.lat, lng: C.lng });

  const artists = [
    ['demo-artist', 'Nova Reyes', 'Alt R&B', 'Pilsen', 'Late-night R&B with live keys and a four-piece band. New EP “Static Bloom” out now.'],
    ['a-kilo', 'Kilo Varsity', 'Hip-hop', 'Bronzeville', 'South Side rapper and producer. Every beat on the last tape came from a single crate of soul 45s.'],
    ['a-paper', 'Paper Saints', 'Indie rock', 'Logan Square', 'Three-piece guitar band. Loud, fast, sing-along choruses.'],
    ['a-dune', 'DJ Dune', 'House', 'West Loop', 'Chicago house sets that run four hours and never let up.'],
    ['a-wren', 'Wren & The Wire', 'Folk', 'Andersonville', 'Harmony-heavy folk duo with a fiddle and a broken metronome.'],
    ['a-mo', 'Mo Gutierrez', 'Latin jazz', 'Humboldt Park', 'Trumpet-led Latin jazz sextet. Dance floor guaranteed.'],
    ['demo-coord', 'Lakeside Nights', 'Showcases, block parties', 'South Loop', 'Event coordinator putting on monthly showcases for local artists.'],
  ];
  for (const [id, name, genre, hood, bio] of artists) put(`artists/${id}`, { name, genre, city: 'Chicago', hood, bio, payoutsReady: true, links: '', kind: id === 'demo-coord' ? 'organizer' : id === 'a-dune' ? 'dj' : 'artist' });
  put('creators/demo-media', { name: 'Lens & Loud', specialties: ['photo', 'video'], city: 'Chicago', lat: C.lat, lng: C.lng, available: true,
    bio: 'Concert photos and short recap videos. Low light, sweaty rooms, front row.', rates: 'From $150 a show, photos in 3 days', links: 'https://instagram.com/lensandloud' });
  put('creators/m-sol', { name: 'Sol Media Co.', specialties: ['content', 'design'], city: 'Chicago', lat: C.lat + 0.05, lng: C.lng, available: true,
    bio: 'Flyers, reels and TikToks that sell out rooms.', rates: 'Flyer $60, reel package $200' });
  put('mediaRequests/mr-demo', { fromId: 'demo-artist', fromName: 'Nova Reyes', toId: 'demo-media', toName: 'Lens & Loud', kind: 'photo', date: new Date(Date.now() + 2 * 86400e3).toISOString().slice(0, 10),
    message: 'Release night at Thalia Hall. Doors at 7, I go on at 9. Looking for 30 to 40 edited shots.', contact: 'demo-artist@demo.nightdrive', showId: 'sh1', showTitle: 'Static Bloom release night', status: 'new', createdAt: Date.now() - 3600e3 });
  for (const [id] of artists) put(`payouts/${id}`, { stripeAccountId: 'acct_' + id, ready: true });

  const venues = [
    ['The Hideaway', '1354 W Wabansia Ave, Chicago', 41.9135, -87.6626], ['Empty Bottle', '1035 N Western Ave, Chicago', 41.9002, -87.6866],
    ['Thalia Hall', '1807 S Allport St, Chicago', 41.8576, -87.6588], ['Sleeping Village', '3734 W Belmont Ave, Chicago', 41.9393, -87.7203],
    ['Evanston SPACE', '1245 Chicago Ave, Evanston', 42.0405, -87.6812], ['Garfield Park Conservatory lawn', '300 N Central Park Ave, Chicago', 41.8863, -87.7171],
    ['Rhythm Room', '1129 Chicago Ave, Oak Park', 41.8954, -87.8012],
  ];
  const shows = [
    ['sh0', 'a-dune', 'Late set: Dune all night', 0, 5, 23, 1000, 150, 96, 0],
    ['sh1', 'demo-artist', 'Static Bloom release night', 2, 0, 20, 2000, 180, 143, 0],
    ['sh2', 'a-kilo', 'Crate Tape live', 4, 1, 21, 1500, 250, 88, 0],
    ['sh3', 'a-paper', 'Paper Saints w/ Heavy Lid', 5, 3, 20, 1200, 300, 300, 0],
    ['sh4', 'a-dune', 'Day party: house all afternoon', 6, 5, 15, 0, 0, 64, 0],
    ['sh5', 'a-wren', 'Songs for short days', 9, 4, 19, 1800, 120, 40, 0],
    ['sh6', 'a-mo', 'Noche de trompeta', 11, 2, 21, 2500, 400, 120, 0],
    ['sh7', 'demo-artist', 'Nova Reyes: acoustic set', 16, 6, 20, 1500, 90, 22, 0],
    ['sh8', 'a-kilo', 'Beat battle + open mic', 20, 1, 22, 500, 200, 15, 0],
    ['sh-past', 'demo-artist', 'Winter warm-up', -12, 1, 20, 1500, 150, 131, 118],
    ['sh9', 'demo-coord', 'Lakeside Showcase: December', 8, 2, 20, 1500, 220, 61, 0],
    ['sh10', 'a-kilo', 'Open mic and beat battle', 0, 1, 21, 0, 80, 31, 0],
    ['sh11', 'a-wren', 'Songs in the round: late show', 0, 4, 22, 1200, 60, 52, 0],
  ];
  const art = Object.fromEntries(artists.map(a => [a[0], a]));
  for (const [id, aid, title, days, v, hour, price, cap, sold, inn] of shows) {
    const [venue, address, lat, lng] = venues[v];
    put(`shows/${id}`, { artistId: aid, artistName: art[aid][1], genre: art[aid][2], title, venue, address, city: address.split(', ').pop(), lat, lng,
      startsAt: at(days, hour), price, capacity: cap, sold, gross: sold * price, checkedIn: inn, status: 'scheduled', hostKind: art[aid][0] === 'demo-coord' ? 'organizer' : '',
      ...(id === 'sh9' ? { otherArtists: ['The Late Shift'] } : {}),
      ...(id === 'sh0' ? { doorPrice: 1500, payAtDoor: true } : {}),
      // ticket types, a per-person limit, a presale, and a show that isn't announced yet
      ...(id === 'sh6' ? { tiers: [{ id: 'vip', name: 'VIP', price: 6000, qty: 40, doorPrice: 0, desc: 'Early entry and the balcony' }, { id: 'floor', name: 'Floor seating', price: 3500, qty: 120, doorPrice: 0, desc: 'Reserved tables up front' }, { id: 'standing', name: 'Standing', price: 2500, qty: 0, doorPrice: 3000, desc: '' }], price: 2500, tierSold: { vip: 38, floor: 50, standing: 32 }, maxPerPerson: 6 } : {}),
      ...(id === 'sh5' ? { presaleAt: Date.now() - 3600e3, onSaleAt: Date.now() + 26 * 3600e3, presaleMode: 'followers' } : {}),
      ...(id === 'sh2' ? { pwyc: true } : {}),
      ...(id === 'sh8' ? { onSaleAt: Date.now() + 2 * 86400e3 + 3 * 3600e3 } : {}),
      ...(id === 'sh7' ? { publishAt: Date.now() + 3 * 86400e3 } : {}),
      desc: 'Doors open an hour before. All ages unless the venue says otherwise.' });
    for (let i = 0; i < Math.round(sold * 2.3); i++) put(`views/${id}_v${i}`, { showId: id, at: Date.now() });
  }
  const tix = (showId, fanId, n) => { const sh = db.read(`shows/${showId}`); for (let i = 0; i < n; i++) { const code = ticketCode(); put(`tickets/${code}`, { code, showId, artistId: sh.artistId, fanId, fanName: 'Jay Park', showTitle: sh.title, artistName: sh.artistName, venue: sh.venue, startsAt: sh.startsAt, ages: sh.ages || '', price: sh.price, status: showId === 'sh-past' ? 'used' : 'valid', createdAt: Date.now() }); } };
  // past nights out for the demo fan's passport
  [['old-1', 'Basement Tapes vol. 3', 'Kilo Varsity', 'a-kilo', 'Sidecar Lounge', 45], ['old-2', 'Lakeside Showcase: October', 'Lakeside Nights', 'demo-coord', 'The Hideaway', 70], ['old-3', 'Summer’s End', 'Nova Reyes', 'demo-artist', 'The Hideaway', 110]]
    .forEach(([sid, title, artist, aid, venue, ago]) => { const code = ticketCode(); put(`tickets/${code}`, { code, showId: sid, artistId: aid, fanId: 'demo-fan', fanName: 'Jay Park', showTitle: title, artistName: artist, venue, startsAt: Date.now() - ago * 86400e3, price: 1500, status: 'used', usedAt: Date.now() - ago * 86400e3, createdAt: Date.now() - (ago + 9) * 86400e3 }); });
  put('shows/sh1', { ...db.read('shows/sh1'), comps: 1, gross: 142 * 2000 });
  for (const [id, ages] of [['sh0', '21+'], ['sh3', '18+'], ['sh6', '21+']]) put(`shows/${id}`, { ...db.read(`shows/${id}`), ages });
  put('lineup/sh1_a-kilo', { showId: 'sh1', artistId: 'a-kilo', artistName: 'Kilo Varsity', hostId: 'demo-artist', hostName: 'Nova Reyes', showTitle: 'Static Bloom release night', startsAt: db.read('shows/sh1').startsAt, status: 'accepted', invitedAt: Date.now() });
  for (const [aid, nm] of [['a-wren', 'Wren & The Wire'], ['a-mo', 'Mo Gutierrez']])
    put(`lineup/sh9_${aid}`, { showId: 'sh9', artistId: aid, artistName: nm, hostId: 'demo-coord', hostName: 'Lakeside Nights', showTitle: 'Lakeside Showcase: December', startsAt: db.read('shows/sh9').startsAt, status: 'accepted', invitedAt: Date.now() });
  put('lineup/sh2_demo-artist', { showId: 'sh2', artistId: 'demo-artist', artistName: 'Nova Reyes', hostId: 'a-kilo', hostName: 'Kilo Varsity', showTitle: 'Crate Tape live', startsAt: db.read('shows/sh2').startsAt, status: 'invited', invitedAt: Date.now() });
  put('shows/sh1', { ...db.read('shows/sh1'), otherArtists: ['DJ Lumen', 'The Halfmoons'] });
  put('shows/sh8', { ...db.read('shows/sh8'), title: 'RMP showcase: beat battle + open mic', hostGroup: 'rmp', hostName: 'RMP' });
  put('invites/vipdemocrew01', { artistId: 'demo-artist', showId: 'sh1', showTitle: 'Static Bloom release night', label: 'Opening act crew', maxGuests: 6, perGuest: 1, claimed: 1, active: true, createdAt: Date.now() - 3600e3 });
  put('invites/vipdemomom0001', { artistId: 'demo-artist', showId: 'sh1', showTitle: 'Static Bloom release night', label: 'Mom', email: 'mom@example.com', maxGuests: 1, perGuest: 2, claimed: 0, active: true, createdAt: Date.now() - 7200e3 });
  { const code = ticketCode(); put(`tickets/${code}`, { code, showId: 'sh1', artistId: 'demo-artist', fanId: 'f9', fanName: 'Remy (drums)', showTitle: 'Static Bloom release night', artistName: 'Nova Reyes', venue: 'The Hideaway', startsAt: at(2, 20), price: 0, status: 'valid', type: 'vip', inviteId: 'vipdemocrew01', inviteLabel: 'Opening act crew', createdAt: Date.now() }); }
  put('giveaways/gw-demo', { hostId: 'demo-artist', hostName: 'Nova Reyes', kind: 'tickets', showId: 'sh1', showTitle: 'Static Bloom release night', qtyEach: 2, winners: 2, endsAt: Date.now() + 36 * 3600e3, details: 'Two pairs for release night.', status: 'open', createdAt: Date.now() - 7200e3 });
  put('giveaways/gw-demo-tee', { hostId: 'demo-artist', hostName: 'Nova Reyes', kind: 'merch', itemName: 'Static Bloom tour tee', winners: 1, endsAt: Date.now() + 4 * 86400e3, status: 'open', createdAt: Date.now() - 3600e3 });
  for (const [u, n] of [['f2', 'Lena M.'], ['f3', 'Theo'], ['f4', 'Priya S.']]) put(`giveaways/gw-demo/entries/${u}`, { uid: u, name: n, contact: '', at: Date.now() });
  // sales history for the sales page: early-bird, promo codes, door sales, a few guest list tickets
  {
    const names = ['Ari L.', 'Sam K.', 'Lena M.', 'Theo', 'Priya S.', 'Marcus D.', 'Jo B.', 'Ken W.', 'Bea R.', 'Omar F.'];
    const r = (() => { let x = 7; return () => (x = (x * 9301 + 49297) % 233280) / 233280; })();
    for (const [sid, n, start] of [['sh1', 140, 12], ['sh-past', 131, 30]]) {
      const sh = db.read(`shows/${sid}`), t0 = toMs(sh.startsAt) - start * 86400e3;
      for (let i = 0; i < n; i++) {
        const code = ticketCode(r), early = i < 60, promo = !early && r() < 0.12 ? 'NOVA20' : '', door = sid === 'sh-past' && i > n - 25;
        const list = early ? sh.price - 500 : sh.price, price = promo ? Math.round(list * 0.8) : list;
        const at = door ? toMs(sh.startsAt) + r() * 7200e3 : t0 + Math.pow(i / n, 0.7) * (toMs(sh.startsAt) - t0 - 3600e3);
        put(`tickets/${code}`, { code, showId: sid, artistId: sh.artistId, fanId: 'f' + i, fanName: names[i % names.length], showTitle: sh.title, artistName: sh.artistName, venue: sh.venue, startsAt: sh.startsAt, price: door ? 2000 : price,
          status: sid === 'sh-past' && i < 118 ? 'used' : 'valid', paymentIntent: 'pi_demo_' + sid + Math.floor(i / 2), sessionId: 'cs_demo_' + sid + Math.floor(i / 2), createdAt: at,
          ...(early && !door ? { early: true } : {}), ...(promo ? { promo, listPrice: list } : {}), ...(door ? { door: true, paidMethod: r() < 0.6 ? 'cash' : 'card', usedAt: at } : {}) });
      }
    }
    put('shows/sh1', { ...db.read('shows/sh1'), earlyPrice: 1500, earlyQty: 75, earlyUntil: Date.now() + 2 * 86400e3, earlySold: { ga: 60 } });
    put('showSecrets/sh1', { artistId: 'demo-artist', promos: [{ code: 'NOVA20', type: 'pct', amount: 20, max: 50, until: 0 }, { code: 'CREW', type: 'pct', amount: 100, max: 6, until: 0 }], promoUsed: { NOVA20: 9 } });
    // the demo coordinator's webhook, with a few recent updates (one that failed and is waiting to be tried again)
    put('integrations/demo-coord', { webhookUrl: 'https://hooks.zapier.com/hooks/catch/123/abc', webhookEvents: ['ticket.purchased', 'ticket.checked_in', 'event.sold_out'], webhookFields: ['buyer_name', 'buyer_id', 'ticket_details', 'source', 'event_totals'], webhookSecret: 'ndsec_demo0000000000000000000000000000', metaPixelId: '', hasMetaToken: false, lastDelivery: { type: 'ticket.purchased', status: 200, ok: true, at: new Date(Date.now() - 600e3).toISOString() } });
    const hk = (id, type, ago, ok, status, data, extra = {}) => ({ id, type, created: new Date(Date.now() - ago).toISOString(), at: Date.now() - ago, ok, status, tries: 1, next: 0, data, ...extra });
    const ev = { id: 'sh-co', title: 'Lakeside Showcase: December', starts_at: new Date(Date.now() + 9 * 86400e3).toISOString(), venue: 'The Hideaway', city: 'Chicago', url: 'https://nightdrive.life/#/show/sh-co' };
    put('hookLog/demo-coord', { pending: true, items: [
      hk('evt_demo3', 'ticket.purchased', 600e3, true, 200, { event: ev, order: { quantity: 2, amount: 30, currency: 'usd', channel: 'online', ticket_codes: ['K7Q2-9XPD', 'M3TR-6HVB'] }, buyer: { id: 'byr_8c1d0e2f4a6b8c0d2e4f', name: 'Jay Park' }, source: { channel: 'online', ref: 'qr', ref_name: 'QR code' } }),
      hk('evt_demo2', 'ticket.purchased', 5400e3, false, 503, { event: ev, order: { quantity: 1, amount: 0, currency: 'usd', channel: 'free', ticket_codes: ['P4LS-2KDN'] }, buyer: { id: 'byr_1a2b3c4d5e6f7a8b9c0d', name: 'Rae Okafor' }, source: { channel: 'free', ref: '', ref_name: '' } }, { tries: 2, next: Date.now() + 2 * 3600e3 }),
      hk('evt_demo1', 'ticket.checked_in', 86400e3, true, 200, { event: ev, ticket_code: 'H8WX-3QJT', guest_list: false }),
    ] });
    // sponsors on the next show, with some views and clicks
    const svgLogo = (txt, sub, bg, fg) => 'data:image/svg+xml;base64,' + btoa(`<svg xmlns="http://www.w3.org/2000/svg" width="240" height="80" viewBox="0 0 240 80"><rect width="240" height="80" rx="12" fill="${bg}"/><text x="120" y="44" text-anchor="middle" font-family="Arial Black, Arial" font-weight="900" font-size="26" fill="${fg}">${txt}</text><text x="120" y="64" text-anchor="middle" font-family="Arial" font-size="13" letter-spacing="3" fill="${fg}">${sub}</text></svg>`);
    put('shows/sh1', { ...db.read('shows/sh1'), sponsors: [{ name: 'Lakeside Cold Brew', credit: 'Presented by', url: 'https://example.com/coldbrew', logo: svgLogo('LAKESIDE', 'COLD BREW', '#0f3d3a', '#ffd447') }, { name: 'Sideways Records', credit: 'Presented by', url: 'https://example.com/sideways', logo: svgLogo('SIDEWAYS', 'RECORDS', '#ffffff', '#120826') }] });
    put('sponsorStats/sh1', { artistId: 'demo-artist', views: 412, c0: 37, c1: 12 });
    // the past show's night-of sheet: costs, the drawer, splits, and Kilo on the lineup
    put('showSecrets/sh-past', { artistId: 'demo-artist', costs: [{ name: 'Sound engineer', amount: 15000, cash: true }, { name: 'Door person', amount: 6000, cash: true }, { name: 'Flyers', amount: 4200, cash: false }],
      drawer: { float: 10000, counted: 16500 }, splits: [{ name: 'Kilo Varsity', type: 'pct', amount: 30, paid: false, paidAt: 0 }, { name: 'DJ Lumen', type: 'flat', amount: 15000, paid: true, paidAt: Date.now() - 20 * 86400e3 }] });
    put('lineup/sh-past_a-kilo', { showId: 'sh-past', artistId: 'a-kilo', artistName: 'Kilo Varsity', hostId: 'demo-artist', hostName: 'Nova Reyes', showTitle: 'Winter warm-up', startsAt: db.read('shows/sh-past').startsAt, status: 'accepted', invitedAt: Date.now() - 40 * 86400e3 });
    // reviews of the past show, and a message to ticket holders
    const rv = [['f2', 'Lena M.', 5, 'Best show I’ve seen this year. The keys solo during Static Bloom gave me chills.'], ['f3', 'Theo', 4, 'Great set, sound was a little loud near the front.'], ['f5', 'Marcus D.', 5, ''], ['f7', 'Ken W.', 4, 'Fun crowd, started a bit late.']];
    rv.forEach(([u, n, rating, text], i) => put(`reviews/sh-past_${u}`, { showId: 'sh-past', showTitle: 'Winter warm-up', artistId: 'demo-artist', hostGroup: '', uid: u, name: n, rating, text, at: Date.now() - (i + 2) * 86400e3, createdAt: Date.now() - (i + 2) * 86400e3, ...(i === 1 ? { reply: 'Thanks Theo, we’ll turn it down a notch next time.' } : {}) }));
    // Nova takes bookings; a wedding planner asked for a date
    put('artistBooking/demo-artist', { open: true, rateFrom: 40000, note: 'Travel outside Chicago is extra. Full band or solo acoustic.', takes: 'Shows, weddings, private parties, features' });
    put('artistBooking/a-kilo', { open: true, rateFrom: 25000, note: '', takes: '' });
    put('artistBookings/bk-demo', { artistId: 'demo-artist', artistName: 'Nova Reyes', fromUid: 'demo-fan', fromName: 'Jay Park', fromEmail: 'jay@demo.nightdrive', phone: '', kind: 'Wedding', date: new Date(new Date(Date.now() + 60 * 86400e3).setHours(18, 0, 0, 0)).getTime(), city: 'Chicago', venue: 'Garfield Park Conservatory', budget: 80000, length: 60, details: 'Our first dance is Static Bloom. A 60-minute acoustic set during dinner, around 120 guests.', status: 'pending', at: Date.now() - 5 * 3600e3 });
    // crew shifts on Nova's release night; Rae is on the door
    { const sh1 = db.read('shows/sh1');
      if (sh1) { const st = toMs(sh1.startsAt);
        put('crew/sh1', { artistId: 'demo-artist', showTitle: sh1.title, venue: sh1.venue, startsAt: sh1.startsAt, open: true, filled: { door1: 1 },
          shifts: [{ id: 'load', role: 'Load-in', start: st - 3 * 3600e3, end: st - 3600e3, slots: 3, note: 'Help carry gear in. Free entry for the night.' }, { id: 'door1', role: 'Door', start: st - 1800e3, end: st + 2 * 3600e3, slots: 2, note: 'Scan tickets on your phone. Ask for Dana.' }, { id: 'merch', role: 'Merch table', start: st, end: st + 4 * 3600e3, slots: 1, note: 'Cash box and card reader provided.' }] });
        put('crew/sh1/signups/demo-media', { uid: 'demo-media', name: 'Rae Okafor', email: 'rae@demo.nightdrive', phone: '312-555-0144', shiftIds: ['door1'], at: Date.now() - 86400e3 }); } }
    // venue pages: The Hideaway is Marcus's room, and Kilo asked for a date there
    { const sh1 = db.read('shows/sh1'), sh2 = db.read('shows/sh2');
      const vk = (n, c) => [n, c].map(x => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')).join('-');
      if (sh1) put(`venues/${vk(sh1.venue, sh1.city)}`, { ownerId: 'demo-venue', name: sh1.venue, city: sh1.city || 'Chicago', citySlug: String(sh1.city || 'Chicago').toLowerCase().replace(/[^a-z0-9]+/g, '-'), address: sh1.address || '', lat: sh1.lat, lng: sh1.lng, capacity: 180, ages: '21+', about: 'A listening room with a big heart. Two bars, a real stage, and a crowd that shows up for new music.', backline: 'Full PA with 4 monitors, Shure mics, house drum kit (bring your own cymbals), DJ booth with two CDJ-3000s.', rules: 'Load-in at 6. Curfew 1 AM. Merch: you keep 100%.', contact: '@thehideaway', parking: 'Free lot behind the building after 6. Street parking on Elm is free after 7.', entrance: 'Side door on Elm St. The line forms under the red light.', access: 'Step-free entrance and an accessible restroom. Ask the door for a seat near the stage.', bags: 'Small bags only. Cards and cash at both bars.', bookable: true, photoURL: '', createdAt: Date.now() - 40 * 86400e3 });
      if (sh2) put(`venues/${vk(sh2.venue, sh2.city)}`, { ownerId: 'nobody', name: sh2.venue, city: sh2.city || 'Chicago', citySlug: String(sh2.city || 'Chicago').toLowerCase().replace(/[^a-z0-9]+/g, '-'), address: sh2.address || '', lat: sh2.lat, lng: sh2.lng, capacity: 400, ages: '21+', about: 'Neighborhood bar and venue with shows most nights.', backline: 'PA, mics and monitors. Bring your own instruments.', rules: '', contact: '', bookable: true, photoURL: '', createdAt: Date.now() - 80 * 86400e3 });
      if (sh1) put('venueRequests/vr-demo', { venueId: vk(sh1.venue, sh1.city), venueName: sh1.venue, ownerId: 'demo-venue', fromUid: 'a-kilo', fromName: 'Kilo Varsity', fromKind: 'artist', date: Date.now() + 30 * 86400e3, note: 'Crate Tape anniversary show with two openers. Usually draw 120 to 150.', status: 'pending', at: Date.now() - 7200e3 }); }
    // The Hideaway posts gigs; Kilo already applied for the Friday one
    { const sh1 = db.read('shows/sh1'), vk = (n, c) => [n, c].map(x => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')).join('-');
    if (sh1) {
      const vid = vk(sh1.venue, sh1.city), day = n => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(21, 0, 0, 0); return d.getTime(); };
      const fri = (() => { const d = new Date(); d.setDate(d.getDate() + ((5 - d.getDay() + 7) % 7 || 7) + 7); d.setHours(21, 0, 0, 0); return d.getTime(); })();
      const g = { hostId: 'demo-venue', hostName: sh1.venue, hostKind: 'venue', venueId: vid, showId: '', venue: sh1.venue, city: sh1.city || 'Chicago', lat: sh1.lat, lng: sh1.lng, status: 'open', createdAt: Date.now() - 2 * 86400e3 };
      put('slots/sl-v1', { ...g, title: 'Friday night headliner', startsAt: fri, slotLength: 75, pay: 25000, payNote: '$50 bar tab, 6 guest list spots', genres: 'R&B, soul, hip-hop with a live band', details: 'Full PA and a house engineer. Load-in at 7. Bring your own backline except drums.', apps: 1 });
      put('slots/sl-v2', { ...g, title: 'Sunday DJ residency (4 weeks)', startsAt: day(11), slotLength: 180, pay: 15000, payNote: 'per night', genres: 'House, disco, soul', details: 'Chill early, dancing by 11. Pioneer CDJs and a DJM mixer in the booth.', apps: 0 });
      put('slots/sl-v1/apps/a-kilo', { uid: 'a-kilo', artistName: 'Kilo Varsity', genre: 'Hip-hop', city: 'Bronzeville', message: 'We play with a live drummer and keys now. Last show at the Empty Bottle sold out. Happy to send a video.', status: 'pending', at: Date.now() - 86400e3 });
    }
    }
    // Rae is driving to Crate Tape live and can take two friends
    put('rides/ride-rae', { showId: 'sh2', showTitle: db.read('shows/sh2')?.title || 'Crate Tape live', startsAt: db.read('shows/sh2')?.startsAt, uid: 'demo-media', name: 'Rae Okafor', kind: 'offer', seats: 3, from: 'Logan Square', note: 'Leaving around 8:15. Text me and I’ll swing by.', viewers: ['demo-fan', 'demo-coord'], riders: { 'demo-coord': { name: 'Dana Brooks', at: Date.now() - 3600e3 } }, riderIds: ['demo-coord'], at: Date.now() - 86400e3 });
    // street team links on Nova's release night, and the tickets they sold
    put('refLinks/marcus7k', { artistId: 'demo-artist', name: 'Marcus (street team)', showId: 'sh1', cutPct: 10, off: false, createdAt: Date.now() - 9 * 86400e3 });
    put('refLinks/igbio22', { artistId: 'demo-artist', name: 'Instagram bio', showId: '', cutPct: 0, off: false, createdAt: Date.now() - 20 * 86400e3 });
    { let k = 0; for (const [p, t] of db.store.entries()) { if (!p.startsWith('tickets/') || t.showId !== 'sh1' || t.fanId === 'demo-fan') continue; const ref = k % 9 === 0 ? 'marcus7k' : k % 9 === 1 ? 'marcus7k' : k % 9 === 2 ? 'igbio22' : k % 13 === 5 ? 'embed' : k % 7 === 4 ? 'qr' : k % 11 === 3 ? 'flyer' : ''; if (ref) db.store.set(p, { ...t, ref, refName: ref === 'embed' ? 'Ticket widget' : ref === 'qr' ? 'QR code' : ref === 'flyer' ? 'Flyer QR code' : ref === 'marcus7k' ? 'Marcus (street team)' : 'Instagram bio' }); k++; } }
    // pictures from the past shows, for the Spotlight
    const pic = (h1, h2, seed) => { let x = seed; const r2 = () => (x = (x * 9301 + 49297) % 233280) / 233280;
      const heads = Array.from({ length: 14 }, (_, i) => `<circle cx="${i * 62 + r2() * 30}" cy="${470 + r2() * 30}" r="${26 + r2() * 12}"/><rect x="${i * 62 + r2() * 30 - 34}" y="${490 + r2() * 20}" width="70" height="120" rx="30"/>`).join('');
      return 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 560"><defs><radialGradient id="a" cx="${30 + r2() * 40}%" cy="20%" r="70%"><stop offset="0" stop-color="${h1}"/><stop offset=".55" stop-color="${h2}" stop-opacity=".55"/><stop offset="1" stop-color="#07050d"/></radialGradient></defs><rect width="800" height="560" fill="#07050d"/><rect width="800" height="560" fill="url(#a)"/><g fill="${h1}" opacity=".18"><path d="M${200 + r2() * 100} 0 L${80 + r2() * 60} 560 L${360 + r2() * 80} 560Z"/><path d="M${560 + r2() * 100} 0 L${440 + r2() * 60} 560 L${720 + r2() * 60} 560Z"/></g><rect x="${300 + r2() * 120}" y="210" width="34" height="150" rx="16" fill="#0b0812"/><circle cx="${317 + r2() * 4}" cy="190" r="30" fill="#0b0812"/><g fill="#050309">${heads}</g></svg>`); };
    [['#ff8a3d', '#ff4fa3', 'Static Bloom opener'], ['#a875ff', '#3b1d8f', 'The keys solo'], ['#ff4fa3', '#a875ff', 'Front row'], ['#ffc46b', '#ff8a3d', 'Encore'], ['#3dffb0', '#1b6b5a', 'Lights down'], ['#ff4fa3', '#ff8a3d', '']].forEach(([a, b, c], i) =>
      put(`showPhotos/sp-past-${i}`, { showId: 'sh-past', artistId: 'demo-artist', photo: pic(a, b, 7 + i * 13), caption: c, at: Date.now() - 10 * 86400e3 + i * 60e3 }));
    // fans' pictures: one approved with a credit, two waiting for Nova to approve
    put('showPhotos/sp-past-fan', { showId: 'sh-past', artistId: 'demo-artist', photo: pic('#7fe7ff', '#a875ff', 61), caption: 'From the balcony', fanId: 'demo-media', fanName: 'Rae Okafor', showTitle: 'Winter warm-up', at: Date.now() - 9 * 86400e3 });
    [['pq-1', 'demo-media', 'Rae Okafor', '#ff4fa3', '#ffc46b', 'Second encore', 83], ['pq-2', 'demo-fan', 'Jay Park', '#3dffb0', '#a875ff', 'Me and the crew', 97]].forEach(([id, u, n, a, b, cap, sd]) =>
      put(`photoQueue/${id}`, { showId: 'sh-past', artistId: 'demo-artist', showTitle: 'Winter warm-up', uid: u, name: n, photo: pic(a, b, sd), caption: cap, at: Date.now() - 8 * 86400e3 }));
    const s2 = db.read('shows/sh2');
    if (s2) {
      put('shows/sh-past2', { ...s2, title: 'Crate Tape listening party', startsAt: Date.now() - 5 * 86400e3, sold: 88, capacity: 100 });
      [['#a875ff', '#ff4fa3', 'Kilo on the decks'], ['#ff8a3d', '#a875ff', 'Packed out']].forEach(([a, b, c], i) => put(`showPhotos/sp-p2-${i}`, { showId: 'sh-past2', artistId: s2.artistId, photo: pic(a, b, 101 + i * 17), caption: c, at: Date.now() - 4 * 86400e3 }));
      [['f9', 'Priya Shah', 5, 'Hearing the whole tape front to back with that sound system was unreal. Kilo stayed after to talk to everyone.'], ['f11', 'Devon', 4, 'Small room, great energy. Wish it went later.']]
        .forEach(([u, n, rating, text], i) => put(`reviews/sh-past2_${u}`, { showId: 'sh-past2', showTitle: 'Crate Tape listening party', artistId: s2.artistId, hostGroup: '', uid: u, name: n, rating, text, at: Date.now() - (3 + i) * 86400e3, createdAt: Date.now() - (3 + i) * 86400e3 }));
    }
    put('messages/msg-demo', { fromId: 'demo-artist', fromName: 'Nova Reyes', audience: 'tickets', showId: 'sh1', showTitle: 'Static Bloom release night', title: 'Doors moved to 7 PM', body: 'Doors open at 7 now, an hour earlier, so come early for the openers. Bring an ID, it’s 21+ at the bar.', to: ['demo-fan', 'f2', 'f3'], count: 3, at: Date.now() - 5 * 3600e3, createdAt: Date.now() - 5 * 3600e3 });
  }
  tix('sh0', 'demo-fan', 2); tix('sh1', 'demo-fan', 2); tix('sh3', 'demo-fan', 1); tix('sh-past', 'demo-fan', 1);
  for (const a of ['demo-artist', 'a-kilo', 'a-paper']) put(`follows/demo-fan_${a}`, { fanId: 'demo-fan', artistId: a, artistName: art[a][1], at: Date.now() });
  for (let i = 0; i < 412; i++) put(`follows/f${i}_demo-artist`, { fanId: 'f' + i, artistId: 'demo-artist', artistName: 'Nova Reyes', at: Date.now() });
  for (let i = 0; i < 37; i++) put(`follows/f${i}_a-kilo`, { fanId: 'f' + i, artistId: 'a-kilo', artistName: 'Kilo Varsity', at: Date.now() });

  const merch = [
    ['m1', 'demo-artist', 'Static Bloom tee', 2800, ['S', 'M', 'L', 'XL'], 40, 23], ['m2', 'demo-artist', 'Static Bloom vinyl', 3000, [], 25, 18],
    ['m3', 'demo-artist', 'Tour poster, signed', 1500, [], 12, 9], ['m4', 'a-kilo', 'Crate Tape cassette', 1200, [], 50, 30],
    ['m5', 'a-paper', 'Paper Saints hoodie', 4500, ['M', 'L', 'XL'], 20, 6],
  ];
  for (const [id, aid, name, price, sizes, stock, sold] of merch) put(`merch/${id}`, { artistId: aid, name, price, sizes, stock, sold, desc: '' });
  put('merch/m-rmp1', { artistId: 'demo-artist', groupId: 'rmp', groupName: 'RMP', name: 'RMP logo hoodie', price: 5500, sizes: ['S', 'M', 'L', 'XL'], stock: 40, sold: 0, desc: 'Heavyweight, embroidered RMP mark.' });
  put('merch/m-rmp2', { artistId: 'demo-artist', groupId: 'rmp', groupName: 'RMP', name: 'RMP sticker pack', price: 600, sizes: [], stock: null, sold: 0, desc: '' });
  put('orders/o1', { fanId: 'demo-fan', fanName: 'Jay Park', artistId: 'demo-artist', artistName: 'Nova Reyes', lines: [{ merchId: 'm1', name: 'Static Bloom tee', size: 'L', qty: 1, unit: 2800 }], total: 2800, status: 'paid', createdAt: Date.now() - 86400e3, shipping: { name: 'Jay Park', address: { line1: '1500 W Demo St', city: 'Chicago', state: 'IL', postal_code: '60622' } } });
  put('orders/o2', { fanId: 'f3', fanName: 'Ari L.', artistId: 'demo-artist', artistName: 'Nova Reyes', lines: [{ merchId: 'm2', name: 'Static Bloom vinyl', size: null, qty: 2, unit: 3000 }], total: 6000, status: 'shipped', tracking: 'USPS 9400 1000 0000', createdAt: Date.now() - 5 * 86400e3, shipping: { name: 'Ari L.', address: { line1: '22 Elm', city: 'Evanston', state: 'IL', postal_code: '60201' } } });

  const studios = [
    ['demo-studio', 'Gold Room Studios', '2130 W Fulton St, Chicago', 41.8866, -87.6812, 10, 24, 'Two tracking rooms with a Neve sidecar, plate reverb and a lot of vintage keys. Engineers available on request.'],
    ['st-lowend', 'Low End Lab', '4401 N Ravenswood Ave, Chicago', 41.9618, -87.6747, 12, 24, 'Hip-hop and R&B focused. Vocal booth, Pro Tools, and an MPC wall for producers.'],
    ['st-attic', 'The Attic', '1550 N Milwaukee Ave, Chicago', 41.9095, -87.6772, 9, 22, 'Small, cheap and friendly. Great for demos, podcasts and rehearsals.'],
  ];
  for (const [id, name, address, lat, lng, open, close, bio] of studios) {
    put(`studios/${id}`, { ownerId: id, name, address, city: 'Chicago', lat, lng, openHour: open, closeHour: close, openDays: [0, 1, 2, 3, 4, 5, 6], bio, payoutsReady: true });
    put(`payouts/${id}`, { stripeAccountId: 'acct_' + id, ready: true });
  }
  const rooms = [
    ['r1', 'demo-studio', 'Room A (live room)', 7500, 50, 3, 'Neve 1073 pair, Ludwig kit, Rhodes Mk I, isolation booth'],
    ['r2', 'demo-studio', 'Room B (mix room)', 5000, 30, 2, 'ATC monitors, outboard compression, vocal booth'],
    ['r3', 'st-lowend', 'Vocal booth', 4000, 50, 2, 'U87, Avalon 737, Pro Tools'],
    ['r4', 'st-lowend', 'Production suite', 6000, 50, 2, 'MPC Live, SP-404, Juno-106, Yamaha HS8s'],
    ['r5', 'st-attic', 'The Attic', 2500, 25, 1, 'Small live room, PA and a backline drum kit'],
  ];
  for (const [id, sid, name, rate, depositPct, minHours, gear] of rooms) put(`rooms/${id}`, { studioId: sid, name, rate, depositPct, minHours, gear, active: true });

  // admins, the RMP group and members, forum
  put('admins/demo-artist', { name: 'Nova Reyes', email: 'demo-artist@demo.nightdrive', addedBy: 'server', at: Date.now() });
  put('doorStaff/demo-artist_demo-fan', { artistId: 'demo-artist', artistName: 'Nova Reyes', uid: 'demo-fan', name: 'Jay Park', email: '', all: true, shows: [], invites: [], label: 'Door', joinedAt: Date.now() });
  put('groups/rmp', { name: 'RMP', fullName: 'Remunerative Media Productions', color: '#ff4fa3', logoURL: 'images/rmp-logo.jpg', site: 'https://remmed.io/', description: 'A joint venture production team in Huntsville, Alabama and Atlanta, Georgia, supporting artists in music and media.' });
  for (const id of ['demo-artist', 'a-kilo']) {
    put(`artists/${id}`, { ...db.read(`artists/${id}`), groups: ['rmp'], verified: true });
    for (const [p, d] of [...db.store]) if (p.startsWith('shows/') && d.artistId === id) put(p, { ...d, groups: ['rmp'] });
  }
  const post = (id, authorId, authorName, type, category, title, body, extra = {}, replies = []) => {
    put(`posts/${id}`, { authorId, authorName, type, category, title, body, status: 'open', budget: '', link: '', groupId: '', replyCount: replies.length, createdAt: Date.now() - (extra.ago || 0) * 3600e3, ...extra });
    replies.forEach(([aid, name, b], i) => put(`replies/${id}r${i}`, { postId: id, authorId: aid, authorName: name, body: b, at: Date.now() - (replies.length - i) * 1800e3 }));
  };
  post('p1', 'a-paper', 'Paper Saints', 'request', 'features', 'Looking for a rapper for a 16 on a rock track',
    'We have a loud, fast single that needs a verse in the bridge. 140 BPM, D minor. Paying or trading studio time.', { budget: '$150 or trade', ago: 5 },
    [['a-kilo', 'Kilo Varsity', 'I’m in. Send the stems and a rough of where the verse sits.'], ['a-paper', 'Paper Saints', 'Sent you a link. Thanks!']]);
  post('p2', 'a-kilo', 'Kilo Varsity', 'offer', 'beats', 'Soul-sample beats, exclusive or lease',
    'Fifty beats in the vault, mostly chopped soul 45s. Exclusives come with stems and a split sheet.', { budget: 'From $80', ago: 26 });
  post('p3', 'demo-studio', 'Gold Room Studios', 'offer', 'mixing', 'Mix + master package for December',
    'Two songs mixed and mastered on the Neve, with one revision round each. Book a Room B session to start.', { budget: '$300 for 2 songs', ago: 50, pinned: true });
  post('p4', 'a-wren', 'Wren & The Wire', 'discussion', 'other', 'Best small rooms for an acoustic set?',
    'We want somewhere with a quiet crowd and decent monitors. Where do you all like to play?', { ago: 70 },
    [['demo-artist', 'Nova Reyes', 'The Hideaway on a weeknight. Their sound person is great.']]);

  // a few existing bookings so studio calendar isn't empty
  const day = d => { const x = new Date(); x.setDate(x.getDate() + d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  const bk = (id, room, d, start, hours, artistId, artistName) => {
    const r = db.read(`rooms/${room}`), st = db.read(`studios/${r.studioId}`), total = r.rate * hours, deposit = Math.round(total * r.depositPct / 100);
    put(`bookings/${id}`, { studioId: r.studioId, studioName: st.name, roomId: room, roomName: r.name, artistId, artistName, date: day(d), start, hours, rate: r.rate, total, deposit, depositPct: r.depositPct, balanceDue: total - deposit, status: 'confirmed', paymentIntent: 'pi_seed_' + id, createdAt: Date.now() });
    const bp = `busy/${room}_${day(d)}`, prev = db.read(bp)?.slots || [];
    put(bp, { roomId: room, studioId: r.studioId, date: day(d), slots: [...prev, { bookingId: id, start, hours, status: 'confirmed' }] });
  };
  bk('b1', 'r1', 1, 12, 4, 'a-paper', 'Paper Saints'); bk('b2', 'r1', 3, 18, 5, 'a-kilo', 'Kilo Varsity'); bk('b3', 'r2', 2, 14, 3, 'demo-artist', 'Nova Reyes');
  bk('b4', 'r4', 5, 15, 4, 'demo-artist', 'Nova Reyes'); bk('b5', 'r2', 8, 11, 2, 'a-wren', 'Wren & The Wire');
  // friends: Jay and Rae are friends (Rae is going to the release night); Nova has asked Jay to be friends
  put('friendships/demo-fan_demo-media', { members: ['demo-fan', 'demo-media'], names: { 'demo-fan': 'Jay Park', 'demo-media': 'Rae Okafor' }, from: 'demo-media', status: 'accepted', via: '', at: Date.now() - 9 * 86400e3, acceptedAt: Date.now() - 8 * 86400e3 });
  put('friendships/demo-artist_demo-fan', { members: ['demo-artist', 'demo-fan'], names: { 'demo-fan': 'Jay Park', 'demo-artist': 'Nova Reyes' }, from: 'demo-artist', status: 'pending', via: '', at: Date.now() - 3600e3 });
  const rel = db.read('shows/sh1');
  // Rae Okafor co-hosts Nova's release night; Dana works its door
  put('showTeams/sh1', { artistId: 'demo-artist', showTitle: db.read('shows/sh1')?.title || '', startsAt: db.read('shows/sh1')?.startsAt, members: { 'demo-media': { role: 'manager', name: 'Rae Okafor', at: Date.now() - 3 * 86400e3 }, 'demo-coord': { role: 'door', name: 'Dana Brooks', at: Date.now() - 86400e3 } }, memberIds: ['demo-media', 'demo-coord'] });
  // an open slot on Nova's acoustic set, with one application from Kilo Varsity
  const ak = db.read('shows/sh7');
  if (ak) {
    put('slots/sl-demo', { hostId: 'demo-artist', hostName: 'Nova Reyes', hostKind: '', showId: 'sh7', title: 'Opener for Nova Reyes: acoustic set', startsAt: toMs(ak.startsAt) - 3600e3, slotLength: 30, venue: ak.venue, city: ak.city || 'Oak Park', lat: ak.lat, lng: ak.lng, pay: 15000, payNote: 'drink tickets', genres: 'Acoustic, singer-songwriter, soul', details: 'Keys and two vocal mics on stage. Load-in at 6.', status: 'open', apps: 1, createdAt: Date.now() - 2 * 86400e3 });
    put('slots/sl-demo/apps/a-kilo', { uid: 'a-kilo', artistName: 'Kilo Varsity', genre: 'Hip-hop', city: 'Bronzeville', message: 'I can do a stripped-down set with a guitarist. Here since the Crate Tape show.', status: 'pending', at: Date.now() - 86400e3 });
  }
  put('slots/sl-demo2', { hostId: 'demo-coord', hostName: 'Lakeside Nights', hostKind: 'organizer', showId: '', title: 'DJ for the Lakeside Showcase changeovers', startsAt: new Date(new Date().setHours(21, 0, 0, 0) + 18 * 86400e3).getTime(), slotLength: 90, venue: 'Thalia Hall', city: 'Chicago', lat: 41.8575, lng: -87.6594, pay: 25000, payNote: '', genres: 'Open format, house', details: 'Play between the three bands. Our decks, bring your USB.', status: 'open', apps: 0, createdAt: Date.now() - 86400e3 });
  const ac = db.read('shows/sh2');
  if (ac) put('friendInvites/sh2_demo-fan', { showId: 'sh2', from: 'demo-media', fromName: 'Rae Okafor', to: 'demo-fan', note: 'I’m shooting this one. Come hang!', showTitle: ac.title, venue: ac.venue, startsAt: ac.startsAt, status: 'new', at: Date.now() - 2 * 3600e3 });
  { const s0 = db.read('shows/sh0'); if (s0) put('going/sh0_demo-media', { showId: 'sh0', uid: 'demo-media', name: 'Rae Okafor', status: 'going', viewers: ['demo-fan'], showTitle: s0.title, venue: s0.venue, startsAt: toMs(s0.startsAt), at: Date.now() - 5 * 3600e3 }); }
  if (rel) put('going/sh1_demo-media', { showId: 'sh1', uid: 'demo-media', name: 'Rae Okafor', viewers: ['demo-fan'], showTitle: rel.title, venue: rel.venue, startsAt: toMs(rel.startsAt), at: Date.now() - 86400e3 });
  // hype wall on Nova's release night, and a plan Rae made with Jay for it
  if (rel) {
    const H = (id, u, n, text, ago, reacts = {}, host = false) => put(`hype/${id}`, { showId: 'sh1', artistId: 'demo-artist', showTitle: rel.title, uid: u, name: n, host, text, reacts, at: Date.now() - ago * 60e3 });
    H('hy1', 'demo-artist', 'Nova Reyes', 'Two days. We’re playing the whole record front to back, plus one we’ve never played live.', 30, { fire: ['demo-fan', 'demo-media', 'x1', 'x2', 'x3'], heart: ['x4', 'x5'] }, true);
    H('hy2', 'demo-media', 'Rae Okafor', 'Shooting this one. Find me by the sound booth if you want a picture.', 95, { hands: ['demo-fan', 'x1'], heart: ['x2'] });
    H('hy3', 'x-ty', 'Tyler M.', 'Driving down from Nashville for this. Please play Static Bloom last.', 240, { lol: ['x3'], fire: ['x4', 'x6'] });
    H('hy4', 'x-dee', 'Dee', 'First show of the year for me. Who else is going solo?', 600, { hands: ['x1', 'x5', 'x7'] });
    put('plans/pl-rel', { showId: 'sh1', showTitle: rel.title, venue: rel.venue, startsAt: toMs(rel.startsAt), ownerId: 'demo-media', ownerName: 'Rae Okafor', place: 'Taco place next door', note: 'Grab food first, then head in together.',
      meetAt: toMs(rel.startsAt) - 90 * 60e3, members: ['demo-media'], invited: ['demo-fan'], names: { 'demo-media': 'Rae Okafor', 'demo-fan': 'Jay Park' }, at: Date.now() - 3 * 3600e3, updatedAt: Date.now() - 3 * 3600e3, lastMsgAt: Date.now() - 2 * 3600e3, lastMsg: 'Rae: I’ll grab a table' });
    put('plans/pl-rel/msgs/m1', { uid: 'demo-media', name: 'Rae Okafor', text: 'I’ll grab a table. Text me when you’re parking.', at: Date.now() - 2 * 3600e3 });
  }
  put('reviews/sh-past_demo-media', { showId: 'sh-past', showTitle: 'Winter warm-up', artistId: 'demo-artist', hostGroup: '', uid: 'demo-media', name: 'Rae Okafor', rating: 5, text: 'Best sound I’ve heard in that room. The encore was worth the cold.', at: Date.now() - 6 * 86400e3 });
}
