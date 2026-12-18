import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeDb, makeStripe, FieldValue } from './mockdb.js';
import { makeHandlers } from '../handlers.js';
import * as L from '../logic.js';

const NOW = Date.parse('2027-03-01T12:00:00Z');
const artist = { uid: 'art1', name: 'Nova', email: 'nova@test.dev' };
const fan = { uid: 'fan1', name: 'Jay', email: 'jay@test.dev' };
const owner = { uid: 'stu1', name: 'Owner', email: 'o@test.dev' };

function setup(clock = { t: NOW }) {
  const db = makeDb(), stripe = makeStripe();
  let r = 0;
  const h = makeHandlers({ db, stripe, FieldValue, appUrl: 'https://app.test', now: () => clock.t, rand: () => ((r++ * 7919) % 31) / 31 });
  db.put('artists/art1', { name: 'Nova' });
  db.put('studios/stu1', { name: 'Gold Room', ownerId: 'stu1', openHour: 10, closeHour: 24, openDays: [0, 1, 2, 3, 4, 5, 6] });
  db.put('rooms/rA', { studioId: 'stu1', name: 'A Room', rate: 6000, depositPct: 50, minHours: 2 });
  db.put('payouts/stu1', { stripeAccountId: 'acct_stu', ready: true });
  db.put('payouts/art1', { stripeAccountId: 'acct_art', ready: true });
  db.put('shows/s1', { artistId: 'art1', artistName: 'Nova', title: 'Live', venue: 'Hall', startsAt: NOW + 5 * 86400e3, price: 1500, capacity: 3, sold: 0 });
  return { db, stripe, h, clock };
}
const paid = (s, extra = {}) => ({ id: 'evt_' + s.id, account: s._account, type: 'checkout.session.completed', data: { object: { id: s.id, payment_status: 'paid', metadata: s.metadata, payment_intent: 'pi_' + s.id, amount_total: s.line_items.reduce((a, l) => a + l.price_data.unit_amount * l.quantity, 0), ...extra } } });

test('web and server copies of logic.js are identical', () => {
  assert.equal(readFileSync(new URL('../logic.js', import.meta.url), 'utf8'), readFileSync(new URL('../../public/js/logic.js', import.meta.url), 'utf8'));
});

test('booking: hold, block overlap, confirm on payment with fee + destination', async () => {
  const { db, stripe, h } = setup();
  const res = await h.checkout(artist, { kind: 'booking', roomId: 'rA', date: '2027-03-05', start: 14, hours: 3 });
  const s = stripe.calls.sessions[0];
  assert.equal(s.line_items[0].price_data.unit_amount, 9000); // 50% of 3h × $60
  assert.equal(s.payment_intent_data.application_fee_amount, 720); // 8%
  assert.equal(s._account, 'acct_stu'); // direct charge on the studio's account
  assert.equal(s.payment_intent_data.transfer_data, undefined);
  assert.equal(db.read(`bookings/${res.bookingId}`).status, 'held');
  // another artist can't grab 16:00–18:00 while held
  db.put('artists/art2', { name: 'Other' });
  await assert.rejects(h.checkout({ uid: 'art2' }, { kind: 'booking', roomId: 'rA', date: '2027-03-05', start: 16, hours: 2 }), /just booked/);
  await h.handleEvent(paid(s));
  assert.equal(db.read(`bookings/${res.bookingId}`).status, 'confirmed');
  assert.equal(db.read('busy/rA_2027-03-05').slots[0].status, 'confirmed');
  // duplicate webhook delivery is ignored
  await h.handleEvent(paid(s));
  assert.equal(db.read('busy/rA_2027-03-05').slots.length, 1);
});

test('booking: fans without an artist profile cannot book; rules enforced', async () => {
  const { h } = setup();
  await assert.rejects(h.checkout(fan, { kind: 'booking', roomId: 'rA', date: '2027-03-05', start: 14, hours: 3 }), /Only registered artists/);
  await assert.rejects(h.checkout(artist, { kind: 'booking', roomId: 'rA', date: '2027-03-05', start: 14, hours: 1 }), /minimum/);
  await assert.rejects(h.checkout(artist, { kind: 'booking', roomId: 'rA', date: '2027-03-05', start: 8, hours: 3 }), /studio hours/);
  await assert.rejects(h.checkout(artist, { kind: 'booking', roomId: 'rA', date: '2027-02-20', start: 14, hours: 3 }), /passed/);
});

test('booking: expired hold frees the slot; studio not set up blocks checkout', async () => {
  const { db, stripe, h, clock } = setup();
  const res = await h.checkout(artist, { kind: 'booking', roomId: 'rA', date: '2027-03-05', start: 14, hours: 3 });
  await h.handleEvent({ type: 'checkout.session.expired', data: { object: stripe.calls.sessions[0] } });
  assert.equal(db.read(`bookings/${res.bookingId}`).status, 'expired');
  assert.equal(db.read('busy/rA_2027-03-05').slots.length, 0);
  clock.t += 1000;
  await h.checkout(artist, { kind: 'booking', roomId: 'rA', date: '2027-03-05', start: 14, hours: 3 }); // free again
  db.put('payouts/stu1', { stripeAccountId: 'acct_stu', ready: false });
  await assert.rejects(h.checkout(artist, { kind: 'booking', roomId: 'rA', date: '2027-03-06', start: 14, hours: 3 }), /payouts/);
});

test('booking: late payment after the slot was taken gets refunded', async () => {
  const { db, stripe, h, clock } = setup();
  const a = await h.checkout(artist, { kind: 'booking', roomId: 'rA', date: '2027-03-05', start: 14, hours: 3 });
  clock.t += 40 * 60e3; // hold lapses
  db.put('artists/art2', { name: 'Other' });
  const b = await h.checkout({ uid: 'art2' }, { kind: 'booking', roomId: 'rA', date: '2027-03-05', start: 15, hours: 2 });
  await h.handleEvent(paid(stripe.calls.sessions[1]));
  await h.handleEvent(paid(stripe.calls.sessions[0]));
  assert.equal(db.read(`bookings/${b.bookingId}`).status, 'confirmed');
  assert.equal(db.read(`bookings/${a.bookingId}`).status, 'cancelled');
  assert.equal(stripe.calls.refunds.length, 1);
  assert.equal(stripe.calls.refunds[0]._account, 'acct_stu');
  assert.equal(stripe.calls.refunds[0].refund_application_fee, true);
});

test('booking: cancellation refund policy', async () => {
  const { db, stripe, h, clock } = setup();
  const r = await h.checkout(artist, { kind: 'booking', roomId: 'rA', date: '2027-03-05', start: 14, hours: 3 });
  await h.handleEvent(paid(stripe.calls.sessions[0]));
  clock.t = Date.parse('2027-03-04T20:00:00Z'); // < 48h before
  await assert.rejects(h.cancelBooking(fan, { bookingId: r.bookingId }), /isn’t your booking/);
  assert.deepEqual(await h.cancelBooking(artist, { bookingId: r.bookingId }), { refunded: 'none' });
  assert.equal(stripe.calls.refunds.length, 0);
  assert.equal(db.read('busy/rA_2027-03-05').slots.length, 0);
  // studio cancels → always full refund
  clock.t = NOW;
  const r2 = await h.checkout(artist, { kind: 'booking', roomId: 'rA', date: '2027-03-05', start: 14, hours: 3 });
  await h.handleEvent(paid(stripe.calls.sessions[1]));
  clock.t = Date.parse('2027-03-05T10:00:00Z');
  assert.deepEqual(await h.cancelBooking(owner, { bookingId: r2.bookingId }), { refunded: 'full' });
  assert.equal(stripe.calls.refunds.length, 1);
  assert.equal(stripe.calls.refunds[0]._account, 'acct_stu');
});

test('tickets: paid checkout issues codes, caps capacity, refunds oversell, check-in once', async () => {
  const { db, stripe, h } = setup();
  await h.checkout(fan, { kind: 'ticket', showId: 's1', qty: 2 });
  const s = stripe.calls.sessions[0];
  assert.equal(s.payment_intent_data.application_fee_amount, 180); // 6% of $30
  assert.equal(s._account, 'acct_art');
  const codes = await h.handleEvent(paid(s));
  assert.equal(codes.length, 2);
  assert.equal(db.read('shows/s1').sold, 2);
  assert.equal(db.read('shows/s1').gross, 3000);
  await assert.rejects(h.checkout(fan, { kind: 'ticket', showId: 's1', qty: 2 }), /Only 1 ticket left/);
  // two checkouts for the last ticket: second payment is refunded
  await h.checkout(fan, { kind: 'ticket', showId: 's1', qty: 1 });
  await h.checkout({ uid: 'fan2' }, { kind: 'ticket', showId: 's1', qty: 1 });
  await h.handleEvent(paid(stripe.calls.sessions[1]));
  assert.equal(await h.handleEvent(paid(stripe.calls.sessions[2])), 'refunded');
  assert.equal(db.read('shows/s1').sold, 3);
  // check-in
  await assert.rejects(h.checkIn(fan, { code: codes[0], showId: 's1' }), /not on the door team/);
  assert.equal((await h.checkIn(artist, { code: codes[0].toLowerCase().replace('-', ''), showId: 's1' })).ok, true);
  const again = await h.checkIn(artist, { code: codes[0], showId: 's1' });
  assert.equal(again.ok, false);
  assert.match(again.reason, /Already/);
  assert.equal(db.read('shows/s1').checkedIn, 1);
});

test('tickets: free show RSVP skips Stripe', async () => {
  const { db, stripe, h } = setup();
  db.put('shows/free', { artistId: 'art1', artistName: 'Nova', title: 'Free', venue: 'Park', startsAt: NOW + 86400e3, price: 0, capacity: 0 });
  const r = await h.checkout(fan, { kind: 'ticket', showId: 'free', qty: 2 });
  assert.equal(r.free, true);
  assert.equal(r.codes.length, 2);
  assert.equal(stripe.calls.sessions.length, 0);
});

test('show cancel refunds every paid ticket once', async () => {
  const { db, stripe, h } = setup();
  await h.checkout(fan, { kind: 'ticket', showId: 's1', qty: 2 });
  await h.handleEvent(paid(stripe.calls.sessions[0]));
  await assert.rejects(h.cancelShow(fan, { showId: 's1' }), /isn’t your show/);
  const r = await h.cancelShow(artist, { showId: 's1' });
  assert.deepEqual(r, { refundedPayments: 1, tickets: 2 });
  assert.equal(stripe.calls.refunds[0]._account, 'acct_art');
  assert.equal(db.read('shows/s1').status, 'cancelled');
  await assert.rejects(h.checkout(fan, { kind: 'ticket', showId: 's1', qty: 1 }), /not selling/);
});

test('merch: one artist per order, sizes, stock decremented on payment', async () => {
  const { db, stripe, h } = setup();
  db.put('merch/m1', { artistId: 'art1', name: 'Tee', price: 2500, sizes: ['M', 'L'], stock: 5 });
  db.put('merch/m2', { artistId: 'other', name: 'Hat', price: 2000 });
  await assert.rejects(h.checkout(fan, { kind: 'merch', items: [{ merchId: 'm1', qty: 1, size: 'M' }, { merchId: 'm2', qty: 1 }] }), /one artist/);
  await assert.rejects(h.checkout(fan, { kind: 'merch', items: [{ merchId: 'm1', qty: 1 }] }), /size/);
  const r = await h.checkout(fan, { kind: 'merch', items: [{ merchId: 'm1', qty: 2, size: 'L' }] });
  const s = stripe.calls.sessions[0];
  assert.equal(s.payment_intent_data.application_fee_amount, 250);
  await h.handleEvent(paid(s, { collected_information: { shipping_details: { name: 'Jay', address: { city: 'X' } } }, customer_details: { email: 'jay@test.dev' } }));
  const o = db.read(`orders/${r.orderId}`);
  assert.equal(o.status, 'paid');
  assert.equal(o.shipping.name, 'Jay');
  assert.equal(db.read('merch/m1').stock, 3);
});

test('payouts: onboarding creates one Express account; webhook mirrors readiness', async () => {
  const { db, stripe, h } = setup();
  db.put('artists/new', { name: 'New' });
  const u = { uid: 'new', email: 'n@test.dev' };
  const a = await h.connectOnboard(u);
  assert.match(a.url, /onboard/);
  assert.deepEqual(stripe.calls.accounts[0].controller, { fees: { payer: 'account' }, losses: { payments: 'stripe' }, stripe_dashboard: { type: 'express' }, requirement_collection: 'stripe' });
  assert.equal(stripe.calls.accounts[0].type, undefined);
  await h.connectOnboard(u);
  assert.equal(stripe.calls.accounts.length, 1);
  await assert.rejects(h.connectOnboard(fan), /artist or studio profile/);
  const acct = db.read('payouts/new').stripeAccountId;
  await h.handleEvent({ type: 'account.updated', data: { object: { id: acct, details_submitted: true, charges_enabled: false, metadata: { uid: 'new' } } } });
  assert.equal(db.read('artists/new').payoutsReady, false); // not ready until card payments are enabled
  await h.handleEvent({ type: 'account.updated', data: { object: { id: acct, details_submitted: true, charges_enabled: true, metadata: { uid: 'new' } } } });
  assert.equal(db.read('artists/new').payoutsReady, true);
  assert.match((await h.connectOnboard(u)).url, /login/);
});

test('logic helpers', () => {
  assert.equal(L.hourLabel(0), '12am');
  assert.equal(L.hourLabel(13), '1pm');
  assert.equal(L.normalizeCode('abcd efgh'), 'ABCD-EFGH');
  assert.ok(Math.abs(L.distanceMiles({ lat: 41.88, lng: -87.63 }, { lat: 42.05, lng: -87.68 }) - 11.9) < 0.5);
  assert.equal(L.parseDay('2027-02-30'), null);
});

test('web demo copies of server code match', () => {
  const r = p => readFileSync(new URL(p, import.meta.url), 'utf8');
  assert.equal(r('../handlers.js').replace("'./logic.js'", "'../logic.js'"), r('../../public/js/server/handlers.js'));
  assert.equal(r('./mockdb.js'), r('../../public/js/server/mockdb.js'));
});

test('ticket QR payloads round-trip', async () => {
  const { qrMatrix, ticketPayload, codeFromScan } = await import('../../public/js/qr.js');
  assert.equal(qrMatrix(ticketPayload('ABCD-EFGH')).length, 21);
  assert.equal(codeFromScan(ticketPayload('ABCD-EFGH')), 'ABCD-EFGH');
  assert.equal(codeFromScan('ndt:abcdefgh'), 'ABCD-EFGH');
  assert.equal(codeFromScan('https://example.com'), null);
});

test('VIP guest list: claim once, limits, email lock, capacity, check-in shows VIP', async () => {
  const { db, h } = setup();
  db.put('invites/inv1', { artistId: 'art1', showId: 's1', label: 'Crew', maxGuests: 2, perGuest: 1, claimed: 0, active: true });
  const a = await h.claimVip(fan, { inviteId: 'inv1' });
  assert.equal(a.codes.length, 1);
  const t = db.read(`tickets/${a.codes[0]}`);
  assert.deepEqual([t.type, t.price, t.inviteLabel, t.fanId], ['vip', 0, 'Crew', 'fan1']);
  assert.deepEqual(await h.claimVip(fan, { inviteId: 'inv1' }), { already: true, codes: a.codes, showId: 's1' }); // no double claim
  await h.claimVip({ uid: 'fan2', name: 'B' }, { inviteId: 'inv1' });
  await assert.rejects(h.claimVip({ uid: 'fan3' }, { inviteId: 'inv1' }), /Every spot/);
  assert.equal(db.read('invites/inv1').claimed, 2);
  assert.equal(db.read('shows/s1').sold, 2);
  assert.equal(db.read('shows/s1').comps, 2);
  // email-locked +1 link; capacity is 3 so a 2-ticket claim no longer fits
  db.put('invites/inv2', { artistId: 'art1', showId: 's1', label: 'Mom', email: 'Mom@Example.com', maxGuests: 1, perGuest: 2, claimed: 0 });
  await assert.rejects(h.claimVip({ uid: 'x', email: 'other@example.com' }, { inviteId: 'inv2' }), /reserved for M•••@Example.com/);
  await assert.rejects(h.claimVip({ uid: 'm', email: 'mom@example.com', emailVerified: false }, { inviteId: 'inv2' }), /Verify your email/);
  await assert.rejects(h.claimVip({ uid: 'm', email: 'mom@example.com', emailVerified: true }, { inviteId: 'inv2' }), /at capacity/);
  db.put('shows/s1', { ...db.read('shows/s1'), capacity: 10 });
  const m = await h.claimVip({ uid: 'm', email: 'mom@example.com', emailVerified: true, name: 'Mom' }, { inviteId: 'inv2' });
  assert.equal(m.codes.length, 2);
  // paused link, bad id, invite pointing at someone else's show
  db.put('invites/inv3', { artistId: 'art1', showId: 's1', maxGuests: 5, perGuest: 1, claimed: 0, active: false });
  await assert.rejects(h.claimVip({ uid: 'z' }, { inviteId: 'inv3' }), /paused/);
  await assert.rejects(h.claimVip(fan, { inviteId: '../x' }), /isn’t valid/);
  db.put('invites/inv4', { artistId: 'evil', showId: 's1', maxGuests: 5, perGuest: 1, claimed: 0 });
  await assert.rejects(h.claimVip({ uid: 'z' }, { inviteId: 'inv4' }), /isn’t valid/);
  const ci = await h.checkIn(artist, { showId: 's1', code: m.codes[0] });
  assert.deepEqual([ci.ok, ci.vip, ci.guestOf], [true, true, 'Mom']);
});

test('claimAdmin: only listed, verified emails; creates the RMP group once', async () => {
  const db = makeDb(), stripe = makeStripe();
  const h = makeHandlers({ db, stripe, FieldValue, appUrl: 'https://app.test', adminEmails: 'Boss@Example.com, other@x.dev' });
  await assert.rejects(h.claimAdmin({ uid: 'u1', email: 'nope@x.dev', emailVerified: true }), /isn’t on the admin list/);
  await assert.rejects(h.claimAdmin({ uid: 'u1', email: 'boss@example.com', emailVerified: false }), /Verify your email/);
  assert.deepEqual(await h.claimAdmin({ uid: 'u1', email: 'boss@example.com', emailVerified: true, name: 'Boss' }), { admin: true });
  assert.equal(db.read('admins/u1').email, 'boss@example.com');
  assert.equal(db.read('groups/rmp').fullName, 'Remunerative Media Productions');
  db.put('groups/rmp', { ...db.read('groups/rmp'), description: 'edited' });
  await h.claimAdmin({ uid: 'u2', email: 'other@x.dev', emailVerified: true });
  assert.equal(db.read('groups/rmp').description, 'edited'); // not overwritten
  const none = makeHandlers({ db, stripe, FieldValue, appUrl: '' });
  await assert.rejects(none.claimAdmin({ uid: 'u3', email: 'a@b.c' }), /No admin emails/);
});

test('door team: link joins, scans only allowed shows, single-use, expiry, removal', async () => {
  const { db, stripe, h } = setup();
  await h.checkout(fan, { kind: 'ticket', showId: 's1', qty: 2 });
  const codes = await h.handleEvent(paid(stripe.calls.sessions[0]));
  const door = { uid: 'door1', name: 'Mike', email: 'mike@x.dev' }, door2 = { uid: 'door2', name: 'Jo' };
  await assert.rejects(h.createDoorInvite(fan, {}), /Only artists/);
  await assert.rejects(h.checkIn(door, { code: codes[0], showId: 's1' }), /not on the door team/);
  const { token } = await h.createDoorInvite(artist, { showId: 's1', label: 'Mike', maxUses: 1, days: 2 });
  assert.match(token, /^[A-Za-z0-9]{24}$/);
  await assert.rejects(h.claimDoor(artist, { token }), /your own door link/);
  const j = await h.claimDoor(door, { token });
  assert.equal(j.all, false);
  assert.equal((await h.claimDoor(door, { token })).artistId, artist.uid); // same person again is fine
  await assert.rejects(h.claimDoor(door2, { token }), /already used/);
  const r = await h.checkIn(door, { code: codes[0], showId: 's1' });
  assert.equal(r.ok, true);
  assert.equal(db.read(`tickets/${codes[0]}`).usedBy, 'door1');
  // a crew link for all shows, many people
  const crew = await h.createDoorInvite(artist, { maxUses: 0, days: 1 });
  await h.claimDoor(door2, { token: crew.token });
  assert.equal((await h.checkIn(door2, { code: codes[1], showId: 's1' })).ok, true);
  // expired
  const old = await h.createDoorInvite(artist, { days: 1 });
  db.put(`doorInvites/${old.token}`, { ...db.read(`doorInvites/${old.token}`), expiresAt: new Date(Date.now() - 1000) });
  await assert.rejects(h.claimDoor({ uid: 'door3' }, { token: old.token }), /expired/);
  // removed members lose access right away
  db.store.delete(`doorStaff/${artist.uid}_door1`);
  await assert.rejects(h.checkIn(door, { code: codes[0], showId: 's1' }), /not on the door team/);
  await assert.rejects(h.claimDoor(door, { token: 'short' }), /isn’t valid/);
});

test('group payouts: admin-only setup; group shows and merch pay into the group account once ready', async () => {
  const { db, stripe, h } = setup();
  db.put('groups/rmp', { name: 'RMP' });
  db.put('artists/art2', { name: 'Kilo', groups: ['rmp'] });
  db.put('payouts/art2', { stripeAccountId: 'acct_art2', ready: true });
  db.put('shows/g1', { artistId: 'art1', artistName: 'Nova', hostGroup: 'rmp', hostName: 'RMP', title: 'Showcase', venue: 'Hall', startsAt: NOW + 5 * 86400e3, price: 1000, capacity: 10, sold: 0 });
  const admin = { uid: 'adm', email: 'a@x.dev' };
  await assert.rejects(h.connectOnboard(fan, { groupId: 'rmp' }), /payouts role/);
  // before the group has payouts, its events can't be sold (they never pay a member instead)
  await assert.rejects(h.checkout(fan, { kind: 'ticket', showId: 'g1', qty: 1 }), /finishes setting up payouts/);
  db.put('admins/adm', { name: 'Admin' });
  const r = await h.connectOnboard(admin, { groupId: 'rmp' });
  assert.match(r.url, /onboard/);
  assert.equal(stripe.calls.accounts.at(-1).metadata.group, 'rmp');
  const acct = db.read('payouts/group_rmp').stripeAccountId;
  // Stripe tells us onboarding finished
  await h.handleEvent({ type: 'account.updated', data: { object: { id: acct, details_submitted: true, charges_enabled: true, metadata: { group: 'rmp' } } } });
  assert.equal(db.read('payouts/group_rmp').ready, true);
  assert.equal(db.read('groups/rmp').payoutsReady, true);
  assert.equal((await h.payoutStatus(admin, { groupId: 'rmp' })).ready, true);
  await h.checkout(fan, { kind: 'ticket', showId: 'g1', qty: 1 });
  const s = stripe.calls.sessions.at(-1);
  assert.equal(s._account, acct);
  assert.match(s.line_items[0].price_data.product_data.name, /RMP/);
  // refunds follow the account that took the payment
  await h.handleEvent(paid(s));
  await h.cancelShow(artist, { showId: 'g1' });
  assert.equal(stripe.calls.refunds.at(-1)._account, acct);
  // group merch from two members checks out together into the group account
  db.put('merch/x1', { artistId: 'art1', groupId: 'rmp', name: 'Hoodie', price: 5000 });
  db.put('merch/x2', { artistId: 'art2', groupId: 'rmp', name: 'Sticker', price: 500 });
  db.put('merch/x3', { artistId: 'art1', name: 'Nova tee', price: 2500 });
  const m = await h.checkout(fan, { kind: 'merch', items: [{ merchId: 'x1', qty: 1 }, { merchId: 'x2', qty: 2 }] });
  assert.equal(stripe.calls.sessions.at(-1)._account, acct);
  assert.equal(db.read(`orders/${m.orderId}`).groupId, 'rmp');
  assert.equal(db.read(`orders/${m.orderId}`).artistName, 'RMP');
  await assert.rejects(h.checkout(fan, { kind: 'merch', items: [{ merchId: 'x1', qty: 1 }, { merchId: 'x3', qty: 1 }] }), /one seller at a time/);
  // if the group's payouts stop working, its merch waits; it never falls back to a member's account
  db.put('payouts/group_rmp', { ...db.read('payouts/group_rmp'), ready: false });
  await assert.rejects(h.checkout(fan, { kind: 'merch', items: [{ merchId: 'x1', qty: 1 }] }), /finishes setting up payouts/);
});

test('groups: any artist creates one and owns it; join links add members; the owner runs payouts', async () => {
  const { db, h } = setup();
  db.put('artists/art2', { name: 'Kilo' });
  await assert.rejects(h.createGroup(fan, { name: 'Crew' }), /artist profile first/);
  const { groupId } = await h.createGroup(artist, { name: 'Southside Crew', fullName: 'Southside Music Collective' });
  assert.equal(groupId, 'southside-crew');
  const g = db.read('groups/southside-crew');
  assert.equal(g.ownerId, artist.uid);
  assert.deepEqual(g.admins, [artist.uid]);
  assert.deepEqual(db.read(`artists/${artist.uid}`).groups, ['southside-crew']);
  assert.deepEqual(db.read('shows/s1').groups, ['southside-crew']); // the owner's shows are tagged
  assert.equal((await h.createGroup(artist, { name: 'Southside Crew' })).groupId, 'southside-crew-2'); // names stay unique
  // join link
  const kilo = { uid: 'art2', name: 'Kilo' };
  await assert.rejects(h.createGroupInvite(kilo, { groupId }), /group’s admins/);
  const { token } = await h.createGroupInvite(artist, { groupId, maxUses: 1, days: 3 });
  await assert.rejects(h.joinGroup(fan, { groupId, token }), /Groups are for artists/);
  assert.equal((await h.joinGroup(kilo, { groupId, token })).groupId, groupId);
  assert.deepEqual(db.read('artists/art2').groups, [groupId]);
  assert.equal((await h.joinGroup(kilo, { groupId, token })).already, true);
  db.put('artists/art3', { name: 'Wren' });
  await assert.rejects(h.joinGroup({ uid: 'art3' }, { groupId, token }), /already used/);
  const old = await h.createGroupInvite(artist, { groupId });
  db.put(`groups/${groupId}/invites/${old.token}`, { ...db.read(`groups/${groupId}/invites/${old.token}`), expiresAt: new Date(NOW - 1000) });
  await assert.rejects(h.joinGroup({ uid: 'art3' }, { groupId, token: old.token }), /expired/);
  // the group's owner can set up its payouts; other members can't unless given the payouts role
  assert.match((await h.connectOnboard(artist, { groupId })).url, /onboard/);
  await assert.rejects(h.connectOnboard(kilo, { groupId }), /payouts role/);
});

test('bans: admin-only; block the account and its email; hide profile and shows; unban restores', async () => {
  const { db, h } = setup();
  db.put('users/art1', { email: 'Nova@Example.com', name: 'Nova' });
  db.put('admins/adm', { name: 'Admin' });
  const admin = { uid: 'adm', email: 'boss@x.dev' };
  await assert.rejects(h.banUser(fan, { uid: 'art1' }), /Only admins/);
  await assert.rejects(h.banUser(admin, { uid: 'adm' }), /ban yourself/);
  const { key } = await h.banUser(admin, { uid: 'art1', reason: 'Fake shows', hide: true });
  assert.equal(key, 'art1');
  assert.equal(db.read('bans/art1').email, 'nova@example.com');
  assert.ok(db.read('bannedEmails/nova@example.com'));
  assert.equal(db.read('artists/art1').hidden, true);
  assert.equal(db.read('shows/s1').hidden, true);
  await assert.rejects(h.assertNotBanned({ uid: 'art1' }), /suspended/);
  await assert.rejects(h.assertNotBanned({ uid: 'new-account', email: 'NOVA@example.com' }), /suspended/); // same email, new account
  await h.assertNotBanned(fan);
  // email-only ban
  const e = await h.banUser(admin, { email: 'spammer@x.dev', reason: 'Spam' });
  assert.equal(e.key, 'email:spammer@x.dev');
  await assert.rejects(h.assertNotBanned({ uid: 'zz', email: 'spammer@x.dev' }), /suspended/);
  await assert.rejects(h.banUser(admin, { email: 'nope' }), /doesn’t look right/);
  // unban
  await h.unbanUser(admin, { key: 'art1' });
  assert.equal(db.read('bans/art1'), undefined);
  assert.equal(db.read('bannedEmails/nova@example.com'), undefined);
  assert.equal(db.read('artists/art1').hidden, false);
  assert.equal(db.read('shows/s1').hidden, false);
  await h.assertNotBanned({ uid: 'art1', email: 'nova@example.com' });
});

test('listMembers: admin-only; merges sign-in accounts with profiles, artists, studios, admins and bans', async () => {
  const db = makeDb(), stripe = makeStripe();
  const accounts = [
    { localId: 'f1', email: 'fan@x.dev', displayName: 'Jay', createdAt: String(NOW - 5e6), lastLoginAt: String(NOW - 1e5), emailVerified: true, providerUserInfo: [{ providerId: 'google.com' }] },
    { localId: 'n1', email: 'new@x.dev', createdAt: String(NOW - 1e6), providerUserInfo: [{ providerId: 'password' }] }, // never finished sign-up
  ];
  const h = makeHandlers({ db, stripe, FieldValue, appUrl: '', listAuthUsers: async () => accounts });
  db.put('users/f1', { name: 'Jay Park', email: 'fan@x.dev', roles: ['fan'], city: 'Chicago' });
  db.put('users/a1', { name: 'Nova', email: 'nova@x.dev', roles: ['artist'] });
  db.put('artists/a1', { name: 'Nova Reyes' });
  db.put('studios/s1', { name: 'Gold Room', ownerId: 's1' });
  db.put('admins/adm', { name: 'Boss' });
  db.put('bans/a1', { uid: 'a1', email: 'nova@x.dev' });
  await assert.rejects(h.listMembers({ uid: 'f1' }), /Only admins/);
  const { members, accountsOk } = await h.listMembers({ uid: 'adm' });
  assert.equal(accountsOk, true);
  const m = Object.fromEntries(members.map(x => [x.uid, x]));
  assert.equal(m.f1.name, 'Jay');
  assert.deepEqual(m.f1.providers, ['Google']);
  assert.equal(m.f1.city, 'Chicago');
  assert.equal(m.n1.email, 'new@x.dev'); // account with no profile still shows
  assert.equal(m.a1.artist, 'Nova Reyes');
  assert.equal(m.a1.banned, 'a1');
  assert.equal(m.s1.studio, 'Gold Room');
  assert.equal(m.adm.admin, true);
  assert.equal(members[0].uid, 'n1'); // newest first
  // if Google refuses the account list, the database list still works
  const h2 = makeHandlers({ db, stripe, FieldValue, appUrl: '', listAuthUsers: async () => { throw new Error('PERMISSION_DENIED'); } });
  const r2 = await h2.listMembers({ uid: 'adm' });
  assert.equal(r2.accountsOk, false);
  assert.ok(r2.members.some(x => x.uid === 'f1'));
});

test('Meta Conversions API: InitiateCheckout at checkout and one Purchase per payment, with hashed email and the same event IDs', async () => {
  const db = makeDb(), stripe = makeStripe(), sent = [];
  const h = makeHandlers({ db, stripe, FieldValue, appUrl: 'https://app.test', now: () => NOW, meta: { pixelId: '123', token: 'tok', send: async b => sent.push(b) } });
  db.put('artists/art1', { name: 'Nova' });
  db.put('payouts/art1', { stripeAccountId: 'acct_art', ready: true });
  db.put('shows/s1', { artistId: 'art1', artistName: 'Nova', title: 'Release', venue: 'Hall', startsAt: NOW + 5 * 86400e3, price: 2000, capacity: 100, sold: 0 });
  const buyer = { uid: 'f1', name: 'Jay', email: 'Jay@Example.com', ip: '1.2.3.4', ua: 'Mozilla/5.0' };
  const r = await h.checkout(buyer, { kind: 'ticket', showId: 's1', qty: 2, meta: { eventId: 'ic_abc', fbp: 'fb.1.1.1', fbc: 'fb.1.1.click', url: 'https://app.test/#/show/s1' } });
  assert.equal(r.value, 4000);
  const ic = sent[0].data[0];
  assert.equal(ic.event_name, 'InitiateCheckout');
  assert.equal(ic.event_id, 'ic_abc');
  assert.equal(ic.custom_data.value, 40);
  assert.deepEqual(ic.custom_data.content_ids, ['s1']);
  assert.equal(ic.user_data.em[0].length, 64); // sha-256 of the lowercased email, never the email itself
  assert.notEqual(ic.user_data.em[0], 'jay@example.com');
  const sess = stripe.calls.sessions.at(-1);
  assert.match(sess.success_url, /sid=\{CHECKOUT_SESSION_ID\}/);
  assert.equal(sess.metadata.m_fbp, 'fb.1.1.1');
  const ev = { type: 'checkout.session.completed', data: { object: { ...sess, id: sess.id || 'cs_1', payment_status: 'paid', amount_total: 4000, payment_intent: 'pi_1', customer_details: { email: 'jay@example.com' } } }, account: 'acct_art' };
  await h.handleEvent(ev);
  await h.handleEvent(ev); // Stripe retries: still one Purchase
  const purchases = sent.flatMap(b => b.data).filter(e => e.event_name === 'Purchase');
  assert.equal(purchases.length, 1);
  assert.equal(purchases[0].event_id, `purchase_${ev.data.object.id}`);
  assert.equal(purchases[0].custom_data.value, 40);
  assert.equal(purchases[0].custom_data.num_items, 2);
  assert.equal(purchases[0].user_data.fbc, 'fb.1.1.click');
  assert.equal(purchases[0].user_data.client_ip_address, '1.2.3.4');
  // a Meta outage never breaks checkout
  const h2 = makeHandlers({ db, stripe, FieldValue, appUrl: '', now: () => NOW, meta: { pixelId: '1', token: 't', send: async () => { throw new Error('down'); } } });
  assert.ok((await h2.checkout(buyer, { kind: 'ticket', showId: 's1', qty: 1 })).url);
  // without Meta settings nothing is sent and no extra metadata is stored
  const h3 = makeHandlers({ db, stripe, FieldValue, appUrl: '', now: () => NOW });
  await h3.checkout(buyer, { kind: 'ticket', showId: 's1', qty: 1 });
  assert.equal(stripe.calls.sessions.at(-1).metadata.m_fbp, undefined);
});

test('price breaks: admins lower a seller’s fee (never raise it), checkout uses it, and it ends on its date', async () => {
  const db = makeDb(), stripe = makeStripe();
  const h = makeHandlers({ db, stripe, FieldValue, appUrl: '', now: () => NOW });
  db.put('artists/art1', { name: 'Nova' });
  db.put('payouts/art1', { stripeAccountId: 'acct_art', ready: true });
  db.put('admins/boss', { email: 'b@x.com' });
  db.put('shows/s1', { artistId: 'art1', artistName: 'Nova', title: 'Release', venue: 'Hall', startsAt: NOW + 5 * 86400e3, price: 2000, capacity: 100, sold: 0 });
  const fan = { uid: 'f1', email: 'f@x.com' };
  const fee = () => stripe.calls.sessions.at(-1).payment_intent_data.application_fee_amount;
  await h.checkout(fan, { kind: 'ticket', showId: 's1', qty: 1 });
  assert.equal(fee(), 120); // standard 6%
  await assert.rejects(h.setFees({ uid: 'art1' }, { key: 'art1', ticketPct: 0 }), /Only admins/);
  await assert.rejects(h.setFees({ uid: 'boss' }, { key: 'art1', ticketPct: 9 }), /only be lowered/);
  await h.setFees({ uid: 'boss' }, { key: 'art1', ticketPct: 3, note: 'Launch deal', until: new Date(NOW + 10 * 86400e3).toISOString().slice(0, 10) });
  await h.checkout(fan, { kind: 'ticket', showId: 's1', qty: 1 });
  assert.equal(fee(), 60);
  assert.equal(db.read('fees/art1').sellerName, 'Nova');
  // after the end date, back to standard
  const later = makeHandlers({ db, stripe, FieldValue, appUrl: '', now: () => NOW + 20 * 86400e3 });
  db.put('shows/s2', { artistId: 'art1', title: 'Later', venue: 'Hall', startsAt: NOW + 30 * 86400e3, price: 2000, capacity: 100, sold: 0 });
  await later.checkout(fan, { kind: 'ticket', showId: 's2', qty: 1 });
  assert.equal(fee(), 120);
  // clearing every field removes the break
  assert.deepEqual(await h.setFees({ uid: 'boss' }, { key: 'art1' }), { cleared: true });
  assert.equal(db.read('fees/art1'), undefined);
});

test('coordinator integrations: own webhook (signed, chosen fields) and own Meta Pixel on each sale, check-in and cancel', async () => {
  const db = makeDb(), stripe = makeStripe(), calls = [];
  const fx = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return { ok: true, status: 200, text: async () => '' }; };
  const h = makeHandlers({ db, stripe, FieldValue, appUrl: 'https://app.test', now: () => NOW, fetch: fx });
  db.put('artists/co1', { name: 'Lakeside Nights', kind: 'organizer' });
  db.put('artists/art1', { name: 'Nova' });
  db.put('payouts/co1', { stripeAccountId: 'acct_co', ready: true });
  db.put('shows/s1', { artistId: 'co1', artistName: 'Lakeside Nights', hostKind: 'organizer', title: 'Showcase', venue: 'Hall', startsAt: NOW + 5 * 86400e3, price: 1500, capacity: 100, sold: 0 });
  const co = { uid: 'co1', email: 'c@x.com' };
  await assert.rejects(h.saveIntegrations({ uid: 'nobody' }, { webhookUrl: 'https://hooks.example.com/x' }), /profile first/);
  assert.ok((await h.saveIntegrations({ uid: 'art1' }, { webhookUrl: 'https://hooks.example.com/a' })).webhookSecret); // artists too
  await assert.rejects(h.saveIntegrations(co, { webhookUrl: 'http://hooks.example.com/x' }), /https/);
  await assert.rejects(h.saveIntegrations(co, { webhookUrl: 'https://127.0.0.1/x' }), /public address/);
  await assert.rejects(h.saveIntegrations(co, { metaPixelId: 'abc' }), /Pixel ID/);
  const saved = await h.saveIntegrations(co, { metaPixelId: '1234567890', metaToken: 'EAAB' + 'x'.repeat(40), webhookUrl: 'https://hooks.example.com/x',
    webhookEvents: ['ticket.purchased', 'ticket.checked_in', 'event.cancelled', 'bogus'], webhookFields: ['buyer_name', 'event_totals'] });
  assert.match(saved.webhookSecret, /^ndsec_/);
  assert.equal(db.read('integrations/co1').hasMetaToken, true);
  assert.equal(db.read('integrations/co1').metaToken, undefined); // the token lives only in integrationSecrets
  assert.deepEqual(db.read('integrations/co1').webhookEvents, ['ticket.purchased', 'ticket.checked_in', 'event.cancelled']);
  assert.equal(db.read('artists/co1').metaPixelId, '1234567890');
  // a sale
  await h.checkout({ uid: 'f1', name: 'Jay', email: 'jay@x.com' }, { kind: 'ticket', showId: 's1', qty: 2 });
  const sess = stripe.calls.sessions.at(-1);
  await h.handleEvent({ type: 'checkout.session.completed', account: 'acct_co', data: { object: { ...sess, id: sess.id || 'cs_9', payment_status: 'paid', amount_total: 3000, currency: 'usd', payment_intent: 'pi_9', customer_details: { email: 'jay@x.com' } } } });
  const hook = calls.find(c => c.url === 'https://hooks.example.com/x' && c.body.type === 'ticket.purchased');
  assert.ok(hook);
  assert.equal(hook.body.data.order.quantity, 2);
  assert.equal(hook.body.data.order.amount, 30);
  assert.equal(hook.body.data.buyer.name, 'Jay');
  assert.equal(hook.body.data.buyer.email, undefined); // not chosen
  assert.equal(hook.body.data.totals.tickets_sold, 2);
  const [, t, v1] = hook.init.headers['X-Nightdrive-Signature'].match(/^t=(\d+),v1=([0-9a-f]{64})$/);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(saved.webhookSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const want = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${hook.init.body}`)))].map(x => x.toString(16).padStart(2, '0')).join('');
  assert.equal(v1, want);
  const metaCall = calls.find(c => c.url.startsWith('https://graph.facebook.com/v21.0/1234567890/events'));
  assert.ok(metaCall);
  assert.equal(metaCall.body.data[0].event_name, 'Purchase');
  assert.equal(metaCall.body.data[0].event_id, `purchase_${sess.id || 'cs_9'}`);
  assert.equal(db.read('integrations/co1').lastDelivery.ok, true);
  // check-in and cancel
  const tk = (await db.collection('tickets').where('showId', '==', 's1').get()).docs[0];
  await h.checkIn(co, { code: tk.id, showId: 's1' });
  assert.ok(calls.some(c => c.body.type === 'ticket.checked_in' && c.body.data.ticket_code === tk.id));
  await h.cancelShow(co, { showId: 's1' });
  assert.ok(calls.some(c => c.body.type === 'event.cancelled'));
  // a broken webhook never breaks a sale
  const h2 = makeHandlers({ db, stripe, FieldValue, appUrl: '', now: () => NOW, fetch: async () => { throw new Error('down'); } });
  db.put('shows/s2', { artistId: 'co1', hostKind: 'organizer', title: 'Two', venue: 'Hall', startsAt: NOW + 6 * 86400e3, price: 1000, capacity: 0, sold: 0 });
  await h2.checkout({ uid: 'f2', name: 'Al', email: 'a@x.com' }, { kind: 'ticket', showId: 's2', qty: 1 });
  const s2 = stripe.calls.sessions.at(-1);
  const out = await h2.handleEvent({ type: 'checkout.session.completed', account: 'acct_co', data: { object: { ...s2, id: 'cs_10', payment_status: 'paid', amount_total: 1000, payment_intent: 'pi_10' } } });
  assert.notEqual(out, 'refunded');
  assert.equal(db.read('integrations/co1').lastDelivery.ok, false);
});

test('event coordinators: no studio booking, no starting groups', async () => {
  const db = makeDb(), stripe = makeStripe();
  const h = makeHandlers({ db, stripe, FieldValue, appUrl: '', now: () => NOW });
  db.put('artists/co1', { name: 'Lakeside Nights', kind: 'organizer' });
  db.put('studios/st1', { name: 'Gold Room', ownerId: 'st1', openHour: 10, closeHour: 22, openDays: [0, 1, 2, 3, 4, 5, 6], payoutsReady: true });
  await assert.rejects(h.checkout({ uid: 'co1' }, { kind: 'booking', roomId: 'r1', date: '2030-01-01', start: 12, hours: 2 }), /Only registered artists/);
  await assert.rejects(h.createGroup({ uid: 'co1' }, { name: 'Crew' }), /Groups are started by artists/);
});

test('group payout roles: only the owner, people with the payouts role and site admins can change the payout account', async () => {
  const db = makeDb(), stripe = makeStripe();
  const h = makeHandlers({ db, stripe, FieldValue, appUrl: 'https://app.test', now: () => NOW });
  db.put('groups/crew', { name: 'Crew', ownerId: 'own', admins: ['own', 'adm2'] });
  db.put('artists/own', { name: 'Owner', groups: ['crew'] });
  db.put('artists/adm2', { name: 'Admin Two', groups: ['crew'] });
  db.put('artists/mem', { name: 'Member', groups: ['crew'] });
  db.put('artists/out', { name: 'Outsider' });
  await assert.rejects(h.connectOnboard({ uid: 'adm2' }, { groupId: 'crew' }), /payouts role/); // a group admin, but not for payouts
  await assert.rejects(h.setPayoutManagers({ uid: 'adm2' }, { groupId: 'crew', uids: ['adm2'] }), /owner/);
  await assert.rejects(h.setPayoutManagers({ uid: 'own' }, { groupId: 'crew', uids: ['out'] }), /members of the group/);
  await h.setPayoutManagers({ uid: 'own' }, { groupId: 'crew', uids: ['mem', 'mem'] });
  assert.deepEqual(db.read('groups/crew').payoutManagers, ['mem']);
  assert.ok((await h.connectOnboard({ uid: 'mem' }, { groupId: 'crew' })).url);
  assert.ok((await h.connectOnboard({ uid: 'own' }, { groupId: 'crew' })).url);
  // merch listed for the group also waits for the group's payouts
  db.put('merch/m1', { artistId: 'mem', groupId: 'crew', name: 'Tee', price: 2500, active: true });
  db.put('payouts/mem', { stripeAccountId: 'acct_mem', ready: true });
  await assert.rejects(h.checkout({ uid: 'f1', email: 'f@x.com' }, { kind: 'merch', items: [{ merchId: 'm1', qty: 1 }] }), /finishes setting up payouts/);
  // once ready, group merch is paid into the group's account
  const acct = db.read('payouts/group_crew').stripeAccountId;
  await h.handleEvent({ type: 'account.updated', data: { object: { id: acct, details_submitted: true, charges_enabled: true, metadata: { group: 'crew' } } } });
  await h.checkout({ uid: 'f1', email: 'f@x.com' }, { kind: 'merch', items: [{ merchId: 'm1', qty: 1 }] });
  assert.equal(stripe.calls.sessions.at(-1)._account, acct);
});

test('ad measurement opt-out: no Meta events at checkout or purchase, for Nightdrive or the coordinator', async () => {
  const db = makeDb(), stripe = makeStripe(), sent = [], calls = [];
  const fx = async (url, init) => { calls.push(url); return { ok: true, status: 200, text: async () => '' }; };
  const h = makeHandlers({ db, stripe, FieldValue, appUrl: '', now: () => NOW, fetch: fx, meta: { pixelId: '123', token: 'tok', send: async b => sent.push(b) } });
  db.put('artists/co1', { name: 'Lakeside', kind: 'organizer' });
  db.put('payouts/co1', { stripeAccountId: 'acct_co', ready: true });
  db.put('integrations/co1', { metaPixelId: '999999999', hasMetaToken: true, webhookUrl: '', webhookEvents: [] });
  db.put('integrationSecrets/co1', { metaToken: 'x'.repeat(30) });
  db.put('shows/s1', { artistId: 'co1', hostKind: 'organizer', title: 'Show', venue: 'Hall', startsAt: NOW + 5 * 86400e3, price: 1000, capacity: 0, sold: 0 });
  await h.checkout({ uid: 'f1', name: 'Jay', email: 'j@x.com', ip: '1.2.3.4', ua: 'UA' }, { kind: 'ticket', showId: 's1', qty: 1, meta: { optOut: true } });
  const sess = stripe.calls.sessions.at(-1);
  assert.equal(sess.metadata.m_no, '1');
  assert.equal(sess.metadata.m_ip, undefined);
  await h.handleEvent({ type: 'checkout.session.completed', account: 'acct_co', data: { object: { ...sess, id: 'cs_o', payment_status: 'paid', amount_total: 1000, payment_intent: 'pi_o', customer_details: { email: 'j@x.com' } } } });
  assert.equal(sent.length, 0);
  assert.equal(calls.filter(u => u.includes('graph.facebook.com')).length, 0);
});

test('delete account: blocked while it strands someone, then removes profiles and keeps records', async () => {
  const { db, h } = setup();
  const gone = [];
  const h2 = makeHandlers({ db, stripe: makeStripe(), FieldValue, appUrl: 'https://app.test', now: () => NOW, deleteAuthUser: async uid => gone.push(uid) });
  await assert.rejects(h2.deleteAccount(artist, {}), /Type DELETE/);
  db.put('shows/s1', { ...db.read('shows/s1'), sold: 1, status: 'scheduled' });
  await assert.rejects(h2.deleteAccount(artist, { confirm: 'DELETE' }), /upcoming show/);
  db.put('shows/s1', { ...db.read('shows/s1'), status: 'cancelled' });
  db.put('artists/art1', { name: 'Nova', groups: ['crew'] });
  db.put('artists/art2', { name: 'Kai', groups: ['crew'] });
  db.put('groups/crew', { name: 'Crew', ownerId: 'art1', admins: ['art1'] });
  await assert.rejects(h2.deleteAccount(artist, { confirm: 'delete' }), /still has other members/);
  db.put('groups/crew', { name: 'Crew', ownerId: 'art1', admins: ['art1', 'art2'], payoutManagers: ['art1'] });
  db.put('shows/s2', { artistId: 'art1', title: 'Soon', startsAt: NOW + 86400e3, sold: 0, status: 'scheduled' });
  db.put('merch/m1', { artistId: 'art1', name: 'Tee' });
  db.put('follows/fan1_art1', { fanId: 'fan1', artistId: 'art1' });
  db.put('posts/p1', { authorId: 'art1', authorName: 'Nova', title: 'Hi' });
  db.put('posts/p1/replies/r1', { authorId: 'art1', authorName: 'Nova', body: 'yo' });
  db.put('tickets/OLD', { fanId: 'art1', fanName: 'Nova', showId: 'x', status: 'used', startsAt: NOW - 30 * 86400e3 });
  db.put('users/art1', { roles: ['artist'] });
  assert.deepEqual(await h2.deleteAccount(artist, { confirm: 'DELETE' }), { deleted: true });
  assert.equal(db.read('artists/art1'), undefined);
  assert.equal(db.read('users/art1'), undefined);
  assert.equal(db.read('shows/s2'), undefined);
  assert.equal(db.read('shows/s1').hidden, true);
  assert.equal(db.read('merch/m1'), undefined);
  assert.equal(db.read('follows/fan1_art1'), undefined);
  assert.equal(db.read('posts/p1').authorName, 'Deleted account');
  assert.equal(db.read('posts/p1/replies/r1').authorId, '');
  assert.equal(db.read('tickets/OLD').fanName, 'Deleted account');
  assert.equal(db.read('groups/crew').ownerId, 'art2');
  assert.deepEqual(db.read('groups/crew').payoutManagers, []);
  assert.ok(db.read('payouts/art1'));
  assert.deepEqual(gone, ['art1']);
  // a fan holding a ticket to an upcoming show must wait
  db.put('tickets/NEW', { fanId: 'fan1', status: 'valid', startsAt: NOW + 86400e3 });
  await assert.rejects(h2.deleteAccount(fan, { confirm: 'DELETE' }), /hold a ticket/);
});

test('pay at the door: reservations, collecting cash or card, walk-up sales', async () => {
  const { db, stripe, h } = setup();
  db.put('shows/d1', { artistId: 'art1', artistName: 'Nova', title: 'Door', venue: 'Hall', startsAt: NOW + 3600e3, price: 1000, doorPrice: 1500, payAtDoor: true, capacity: 10, sold: 0 });
  await assert.rejects(h.checkout(fan, { kind: 'ticket', showId: 's1', qty: 1, payAtDoor: true }), /doesn’t take reservations/);
  // one reservation per person
  await assert.rejects(h.checkout(fan, { kind: 'ticket', showId: 'd1', qty: 2, payAtDoor: true }), /reserve one ticket/);
  const r1 = await h.checkout(fan, { kind: 'ticket', showId: 'd1', qty: 1, payAtDoor: true });
  await assert.rejects(h.checkout(fan, { kind: 'ticket', showId: 'd1', qty: 1, payAtDoor: true }), /already have a ticket reserved/);
  const r2 = await h.checkout({ uid: 'fan2', name: 'Bo', email: 'bo@test.dev' }, { kind: 'ticket', showId: 'd1', qty: 1, payAtDoor: true });
  const r = { reserved: r1.reserved, due: r1.due + r2.due, codes: [...r1.codes, ...r2.codes] };
  assert.equal(r.reserved, true);
  assert.equal(r.due, 3000);
  assert.equal(stripe.calls.sessions.length, 0);
  assert.equal(db.read(`tickets/${r.codes[0]}`).due, 1500);
  assert.equal(db.read('shows/d1').sold, 2);
  // scanning asks to collect first
  const ask = await h.checkIn(artist, { code: r.codes[0], showId: 'd1' });
  assert.equal(ask.needsPay, true);
  assert.match(ask.reason, /\$15/);
  const cash = await h.checkIn(artist, { code: r.codes[0], showId: 'd1', collect: 'cash' });
  assert.equal(cash.ok, true);
  assert.equal(db.read('shows/d1').doorCash, 1500);
  assert.equal(db.read(`tickets/${r.codes[0]}`).paidMethod, 'cash');
  // the second reservation pays by card on the guest's phone
  const card = await h.doorSale(artist, { showId: 'd1', method: 'card', code: r.codes[1] });
  const s = stripe.calls.sessions.at(-1);
  assert.equal(s.metadata.kind, 'door');
  assert.equal(s.payment_intent_data.application_fee_amount, 90);
  assert.equal((await h.doorSaleStatus(artist, { showId: 'd1', sessionId: card.sessionId })).paid, false);
  await h.handleEvent(paid(s));
  const st = await h.doorSaleStatus(artist, { showId: 'd1', sessionId: card.sessionId });
  assert.equal(st.paid, true);
  assert.equal(db.read(`tickets/${r.codes[1]}`).status, 'used');
  assert.equal(db.read('shows/d1').gross, 1500);
  // walk-ups: cash is checked in at once; card waits for payment
  await assert.rejects(h.doorSale(fan, { showId: 'd1', qty: 1, method: 'cash' }), /door team/);
  const w = await h.doorSale(artist, { showId: 'd1', qty: 3, method: 'cash' });
  assert.equal(w.codes.length, 3);
  assert.equal(db.read('shows/d1').doorCash, 1500 + 4500);
  assert.equal(db.read('shows/d1').checkedIn, 5);
  const wc = await h.doorSale(artist, { showId: 'd1', qty: 2, method: 'card' });
  assert.equal(wc.total, 3000);
  await h.handleEvent(paid(stripe.calls.sessions.at(-1)));
  assert.equal(db.read('shows/d1').sold, 7);
  assert.equal(db.read('shows/d1').checkedIn, 7);
  assert.equal(db.read('shows/d1').doorSold, 5);
});

test('ticket types, per-person limits and presales', async () => {
  const { db, stripe, h } = setup();
  db.put('shows/t1', { artistId: 'art1', artistName: 'Nova', title: 'Tiers', venue: 'Hall', startsAt: NOW + 7 * 86400e3, price: 0, capacity: 100, sold: 0,
    tiers: [{ id: 'vip', name: 'VIP', price: 5000, qty: 2 }, { id: 'floor', name: 'Floor', price: 2000, qty: 0 }, { id: 'rsvp', name: 'Standing (free)', price: 0, qty: 3 }], maxPerPerson: 4 });
  const r = await h.checkout(fan, { kind: 'ticket', showId: 't1', qty: 2, tier: 'vip' });
  const s = stripe.calls.sessions.at(-1);
  assert.equal(s.line_items[0].price_data.unit_amount, 5000);
  assert.equal(s.metadata.tier, 'vip');
  await h.handleEvent(paid(s));
  assert.deepEqual(db.read('shows/t1').tierSold, { vip: 2 });
  const tk = [...db.store.entries()].find(([k, v]) => k.startsWith('tickets/') && v.showId === 't1')[1];
  assert.equal(tk.tierName, 'VIP');
  await assert.rejects(h.checkout(fan, { kind: 'ticket', showId: 't1', qty: 1, tier: 'vip' }), /VIP is sold out/);
  await assert.rejects(h.checkout(fan, { kind: 'ticket', showId: 't1', qty: 3, tier: 'floor' }), /limit of 4 tickets per person, and you have 2/);
  const free = await h.checkout(fan, { kind: 'ticket', showId: 't1', qty: 2, tier: 'rsvp' });
  assert.equal(free.codes.length, 2);
  await assert.rejects(h.checkout(artist, { kind: 'ticket', showId: 't1', qty: 1, tier: 'nope' }), /Pick a ticket type/);
  // presale for followers, then with a code
  db.put('shows/p1', { artistId: 'art1', artistName: 'Nova', title: 'Pre', venue: 'Hall', startsAt: NOW + 9 * 86400e3, price: 1000, presaleAt: NOW + 3600e3, onSaleAt: NOW + 2 * 86400e3, sold: 0 });
  await assert.rejects(h.checkout(fan, { kind: 'ticket', showId: 'p1', qty: 1 }), /presale starts/);
  db.put('shows/p1', { ...db.read('shows/p1'), presaleAt: NOW - 60e3 });
  await assert.rejects(h.checkout(fan, { kind: 'ticket', showId: 'p1', qty: 1 }), /follow Nova/);
  db.put('follows/fan1_art1', { fanId: 'fan1', artistId: 'art1' });
  assert.ok((await h.checkout(fan, { kind: 'ticket', showId: 'p1', qty: 1 })).url);
  db.put('shows/p1', { ...db.read('shows/p1'), presaleMode: 'code' });
  db.put('showSecrets/p1', { presaleCode: 'NOVA24' });
  await assert.rejects(h.checkout(fan, { kind: 'ticket', showId: 'p1', qty: 1, presaleCode: 'nope' }), /isn’t right/);
  assert.ok((await h.checkout(fan, { kind: 'ticket', showId: 'p1', qty: 1, presaleCode: 'nova24' })).url);
  // passport presale: five shows checked in to
  db.put('shows/p1', { ...db.read('shows/p1'), presaleMode: 'passport' });
  await assert.rejects(h.checkout(fan, { kind: 'ticket', showId: 'p1', qty: 1 }), /passport stamps\. You have 0/);
  for (let i = 0; i < 5; i++) db.put(`tickets/PP${i}`, { fanId: fan.uid, showId: `old${i % 4}`, status: 'used', startsAt: NOW - (i + 1) * 86400e3 });
  await assert.rejects(h.checkout(fan, { kind: 'ticket', showId: 'p1', qty: 1 }), /You have 4/);
  db.put('tickets/PP9', { fanId: fan.uid, showId: 'old9', status: 'used', startsAt: NOW - 90 * 86400e3 });
  assert.ok((await h.checkout(fan, { kind: 'ticket', showId: 'p1', qty: 1 })).url);
  db.put('shows/p2', { artistId: 'art1', artistName: 'Nova', title: 'Later', venue: 'Hall', startsAt: NOW + 9 * 86400e3, price: 1000, publishAt: NOW + 3600e3, sold: 0 });
  await assert.rejects(h.checkout(fan, { kind: 'ticket', showId: 'p2', qty: 1 }), /hasn’t been announced/);
});

test('giveaways: draw winners at random; ticket winners get tickets', async () => {
  const { db, h } = setup();
  db.put('shows/g1', { artistId: 'art1', artistName: 'Nova', title: 'Win', venue: 'Hall', startsAt: NOW + 7 * 86400e3, price: 2000, capacity: 10, sold: 0 });
  db.put('giveaways/gw1', { hostId: 'art1', kind: 'tickets', showId: 'g1', winners: 2, qtyEach: 2, endsAt: NOW + 3600e3, status: 'open' });
  for (const u of ['u1', 'u2', 'u3', 'art1']) db.put(`giveaways/gw1/entries/${u}`, { uid: u, name: u.toUpperCase(), at: NOW });
  await assert.rejects(h.drawGiveaway(fan, { giveawayId: 'gw1', early: true }), /Only the host/);
  await assert.rejects(h.drawGiveaway(artist, { giveawayId: 'gw1' }), /still open/);
  const r = await h.drawGiveaway(artist, { giveawayId: 'gw1', early: true });
  assert.equal(r.winners.length, 2);
  assert.equal(r.entries, 3);
  assert.ok(r.winners.every(w => w.uid !== 'art1'));
  assert.equal(db.read('shows/g1').sold, 4);
  assert.equal(db.read('shows/g1').gross || 0, 0);
  const won = [...db.store.values()].filter(v => v.giveawayId === 'gw1');
  assert.equal(won.length, 4);
  assert.ok(won.every(t => t.type === 'giveaway' && t.price === 0));
  assert.equal(db.read('giveaways/gw1').status, 'drawn');
  await assert.rejects(h.drawGiveaway(artist, { giveawayId: 'gw1', early: true }), /already drawn/);
  db.put('giveaways/gw2', { hostId: 'art1', kind: 'merch', itemName: 'Tee', winners: 1, endsAt: NOW - 1, status: 'open' });
  db.put('giveaways/gw2/entries/u9', { uid: 'u9', name: 'Nine', contact: 'nine@x.dev', at: NOW });
  assert.deepEqual((await h.drawGiveaway(artist, { giveawayId: 'gw2' })).winners, [{ uid: 'u9', name: 'Nine' }]);
});

test('early-bird prices and promo codes', async () => {
  const { db, stripe, h, clock } = setup();
  db.put('shows/e1', { artistId: 'art1', artistName: 'Nova', title: 'Early', venue: 'Hall', startsAt: NOW + 7 * 86400e3, price: 2000, earlyPrice: 1500, earlyQty: 3, earlyUntil: NOW + 86400e3, capacity: 100, sold: 0 });
  db.put('showSecrets/e1', { artistId: 'art1', promos: [{ code: 'CREW', type: 'pct', amount: 50, max: 2 }, { code: 'COMP', type: 'pct', amount: 100, max: 0 }, { code: 'OLD', type: 'off', amount: 500, until: NOW - 1 }] });
  await h.checkout(fan, { kind: 'ticket', showId: 'e1', qty: 2 });
  let s = stripe.calls.sessions.at(-1);
  assert.equal(s.line_items[0].price_data.unit_amount, 1500);
  await h.handleEvent(paid(s));
  assert.deepEqual(db.read('shows/e1').earlySold, { ga: 2 });
  // only 1 early-bird ticket left: an order of 2 pays the full price
  await h.checkout(owner, { kind: 'ticket', showId: 'e1', qty: 2 });
  assert.equal(stripe.calls.sessions.at(-1).line_items[0].price_data.unit_amount, 2000);
  // promo on top of the early price, counted, then used up
  const pq = await h.promoQuote(owner, { showId: 'e1', promoCode: 'crew', qty: 1 });
  assert.equal(pq.unit, 750); assert.equal(pq.label, '50% off');
  await h.checkout(owner, { kind: 'ticket', showId: 'e1', qty: 1, promoCode: 'crew' });
  s = stripe.calls.sessions.at(-1);
  assert.equal(s.line_items[0].price_data.unit_amount, 750);
  await h.handleEvent(paid(s));
  const tk = [...db.store.values()].find(v => v.promo === 'CREW');
  assert.equal(tk.price, 750); assert.equal(tk.listPrice, 1500); assert.equal(tk.early, true);
  assert.deepEqual(db.read('showSecrets/e1').promoUsed, { CREW: 1 });
  await assert.rejects(h.checkout(owner, { kind: 'ticket', showId: 'e1', qty: 2, promoCode: 'CREW' }), /has 1 use left/);
  await assert.rejects(h.checkout(owner, { kind: 'ticket', showId: 'e1', qty: 1, promoCode: 'OLD' }), /expired/);
  await assert.rejects(h.checkout(owner, { kind: 'ticket', showId: 'e1', qty: 1, promoCode: 'NOPE' }), /isn’t valid/);
  // 100% off: free tickets without Stripe
  const comp = await h.checkout(owner, { kind: 'ticket', showId: 'e1', qty: 1, promoCode: 'COMP' });
  assert.equal(comp.free, true);
  // after the early-bird date, the full price
  clock.t = NOW + 2 * 86400e3;
  await h.checkout(owner, { kind: 'ticket', showId: 'e1', qty: 1 });
  assert.equal(stripe.calls.sessions.at(-1).line_items[0].price_data.unit_amount, 2000);
});

test('ticket transfers: link, email lock, new code, cancel', async () => {
  const { db, h } = setup();
  db.put('shows/f1', { artistId: 'art1', artistName: 'Nova', title: 'Free', venue: 'Hall', startsAt: NOW + 3 * 86400e3, price: 0, sold: 0 });
  const [code] = (await h.checkout(fan, { kind: 'ticket', showId: 'f1', qty: 1 })).codes;
  await assert.rejects(h.transferTicket(owner, { code }), /isn’t yours/);
  const t = await h.transferTicket(fan, { code, email: 'O@test.dev' });
  assert.match(t.link, /#\/claim\//);
  assert.equal((await h.transferTicket(fan, { code })).id, t.id);
  await assert.rejects(h.claimTransfer(fan, { id: t.id }), /You sent this ticket/);
  await assert.rejects(h.claimTransfer({ uid: 'x', name: 'X', email: 'x@test.dev' }, { id: t.id }), /different email/);
  const c = await h.claimTransfer(owner, { id: t.id });
  assert.notEqual(c.code, code);
  assert.equal(db.read(`tickets/${code}`), undefined);
  assert.equal(db.read(`tickets/${c.code}`).fanId, 'stu1');
  assert.equal(db.read(`tickets/${c.code}`).transferId, undefined);
  await assert.rejects(h.claimTransfer({ uid: 'y', name: 'Y', email: 'o@test.dev' }, { id: t.id }), /already claimed/);
  // cancel
  const t2 = await h.transferTicket(owner, { code: c.code });
  await h.cancelTransfer(owner, { id: t2.id });
  await assert.rejects(h.claimTransfer(fan, { id: t2.id }), /cancelled/);
  assert.equal(db.read(`tickets/${c.code}`).transferId, null);
});

test('reviews: ticket holders only, after the show starts', async () => {
  const { db, h, clock } = setup();
  db.put('shows/r1', { artistId: 'art1', artistName: 'Nova', title: 'Rated', venue: 'Hall', startsAt: NOW + 86400e3, price: 0, sold: 0 });
  await h.checkout(fan, { kind: 'ticket', showId: 'r1', qty: 1 });
  await assert.rejects(h.postReview(fan, { showId: 'r1', rating: 5 }), /once it starts/);
  clock.t = NOW + 2 * 86400e3;
  await assert.rejects(h.postReview(owner, { showId: 'r1', rating: 5 }), /Only people with a ticket/);
  await assert.rejects(h.postReview(artist, { showId: 'r1', rating: 5 }), /your own show/);
  await assert.rejects(h.postReview(fan, { showId: 'r1', rating: 6 }), /1 to 5/);
  await h.postReview(fan, { showId: 'r1', rating: 4, text: ' Great night ' });
  assert.equal(db.read('reviews/r1_fan1').text, 'Great night');
  await h.postReview(fan, { showId: 'r1', rating: 5 });
  assert.equal(db.read('reviews/r1_fan1').rating, 5);
  clock.t = NOW + 70 * 86400e3;
  await assert.rejects(h.postReview(fan, { showId: 'r1', rating: 3 }), /closed/);
});

test('messages to fans: ticket holders or followers, own shows only, daily limit', async () => {
  const { db, h } = setup();
  db.put('shows/m1', { artistId: 'art1', artistName: 'Nova', title: 'Msg', venue: 'Hall', startsAt: NOW + 86400e3, price: 0, sold: 0 });
  await assert.rejects(h.messageFans(artist, { showId: 'm1', audience: 'tickets', title: 'Hi', body: 'x' }), /Nobody has a ticket/);
  await h.checkout(fan, { kind: 'ticket', showId: 'm1', qty: 2 });
  const r = await h.messageFans(artist, { showId: 'm1', audience: 'tickets', title: 'Doors at 7', body: 'See you there' });
  assert.equal(r.sent, 1);
  assert.deepEqual(db.read(`messages/${r.id}`).to, ['fan1']);
  await assert.rejects(h.messageFans(owner, { showId: 'm1', audience: 'tickets', title: 'x', body: 'x' }), /Only artists/);
  db.put('follows/fan9_art1', { fanId: 'fan9', artistId: 'art1' });
  assert.equal((await h.messageFans(artist, { audience: 'followers', title: 'New single', body: 'Out now' })).sent, 1);
  for (let i = 0; i < 8; i++) await h.messageFans(artist, { audience: 'followers', title: 't', body: 'b' });
  await assert.rejects(h.messageFans(artist, { audience: 'followers', title: 't', body: 'b' }), /10 messages a day/);
});

test('messages to fans as a group: admins only, group followers or group event ticket holders', async () => {
  const { db, h } = setup();
  db.put('groups/crew', { name: 'Crew', ownerId: 'art1', admins: ['art1'] });
  db.put('follows/fan1_g_crew', { fanId: 'fan1', groupId: 'crew' });
  const r = await h.messageFans(artist, { groupId: 'crew', audience: 'followers', title: 'Hi', body: 'News' });
  assert.equal(r.sent, 1);
  assert.equal(db.read(`messages/${r.id}`).fromName, 'Crew');
  assert.equal(db.read(`messages/${r.id}`).groupId, 'crew');
  await assert.rejects(h.messageFans(fan, { groupId: 'crew', audience: 'followers', title: 'x', body: 'x' }), /Only Crew’s admins/);
  db.put('shows/g1', { artistId: 'other', artistName: 'Other', hostGroup: 'crew', title: 'Crew night', venue: 'Hall', startsAt: NOW + 86400e3, price: 0, sold: 0 });
  await h.checkout(owner, { kind: 'ticket', showId: 'g1', qty: 1 });
  assert.equal((await h.messageFans(artist, { groupId: 'crew', audience: 'tickets', showId: 'g1', title: 'Doors', body: '7 PM' })).sent, 1);
  await assert.rejects(h.messageFans(artist, { audience: 'tickets', showId: 'g1', title: 'x', body: 'x' }), /isn’t your show/);
});

test('waitlist: join when sold out, host offers a held spot, hold blocks others and expires', async () => {
  const { db, h, clock } = setup();
  const fan2 = { uid: 'fan2', name: 'Kim' }, fan3 = { uid: 'fan3', name: 'Lee' };
  db.put('shows/s1', { ...db.store.get('shows/s1'), sold: 3 });
  assert.deepEqual(await h.joinWaitlist(fan2, { showId: 's1', qty: 1 }), { status: 'waiting' });
  assert.deepEqual(await h.joinWaitlist(fan2, { showId: 's1' }), { status: 'waiting' }); // joining twice is fine
  assert.equal(db.store.get('shows/s1').waitCount, 1);
  await assert.rejects(h.offerWaitlist(fan, { showId: 's1' }), /isn’t your show/);
  await assert.rejects(h.offerWaitlist(artist, { showId: 's1' }), /aren’t enough tickets/);
  db.put('shows/s1', { ...db.store.get('shows/s1'), capacity: 4 });
  const r = await h.offerWaitlist(artist, { showId: 's1', count: 3, hours: 2 });
  assert.equal(r.offered, 1);
  assert.equal(db.store.get('waitlist/s1_fan2').status, 'offered');
  assert.equal(db.store.get('shows/s1').holds.fan2.qty, 1);
  // the held ticket isn't for sale to anyone else, but is to the person it's held for
  await assert.rejects(h.checkout(fan3, { kind: 'ticket', showId: 's1', qty: 1 }), /Sold out/);
  await h.checkout(fan2, { kind: 'ticket', showId: 's1', qty: 1 });
  // after the hold runs out, the scheduled job frees it
  clock.t += 3 * 3600e3;
  const out = await h.scheduled();
  assert.equal(out.expired, 1);
  assert.equal(db.store.get('waitlist/s1_fan2').status, 'expired');
  assert.deepEqual(db.store.get('shows/s1').holds, {});
  await h.checkout(fan3, { kind: 'ticket', showId: 's1', qty: 1 });
  await h.leaveWaitlist(fan2, { showId: 's1' });
  assert.equal(db.store.get('waitlist/s1_fan2'), undefined);
});

test('push: notify sends to subscribed devices, drops dead ones, queues big audiences; reminders the day before', async () => {
  const db = makeDb(), stripe = makeStripe(), sent = [];
  const clock = { t: NOW };
  const push = { publicKey: 'BPK', send: async (sub, msg) => { sent.push([sub.endpoint, msg]); return sub.endpoint.includes('gone') ? 410 : 201; } };
  const h = makeHandlers({ push, db, stripe, FieldValue, appUrl: '', now: () => clock.t });
  db.put('pushSubs/fan1', { subs: [{ endpoint: 'https://push.test/a', keys: {} }, { endpoint: 'https://push.test/gone', keys: {} }] });
  assert.deepEqual(await h.pushConfig(), { publicKey: 'BPK' });
  await h.testPush(fan);
  assert.equal(sent.length, 2);
  assert.equal(db.store.get('pushSubs/fan1').subs.length, 1); // the unsubscribed device is forgotten
  await assert.rejects(h.testPush({ uid: 'nobody' }), /isn’t subscribed/);
  // more than a handful of people: queued for the scheduled job
  sent.length = 0;
  const many = Array.from({ length: 12 }, (_, i) => `u${i}`);
  many.forEach(u => db.put(`pushSubs/${u}`, { subs: [{ endpoint: `https://push.test/${u}`, keys: {} }] }));
  await h.notify(many, { title: 'Hi', body: 'There' });
  assert.equal(sent.length, 0);
  assert.equal([...db.store.keys()].filter(k => k.startsWith('pushJobs/')).length, 1);
  await h.scheduled(); await h.scheduled();
  assert.equal(sent.length, 12);
  assert.equal([...db.store.keys()].filter(k => k.startsWith('pushJobs/')).length, 0);
  // reminders: a show tomorrow, with a ticket holder who has reminders on and one who turned them off
  sent.length = 0;
  db.put('shows/t1', { artistId: 'art1', title: 'Tomorrow', venue: 'Hall', startsAt: NOW + 22 * 3600e3, price: 0, capacity: 0 });
  db.put('tickets/k1', { showId: 't1', fanId: 'fan1', status: 'valid' });
  db.put('tickets/k2', { showId: 't1', fanId: 'u1', status: 'valid' });
  db.put('pushSubs/u1', { subs: [{ endpoint: 'https://push.test/u1', keys: {} }], reminders: false });
  assert.equal((await h.scheduled()).reminders, 1);
  assert.deepEqual(sent.map(s => s[0]), ['https://push.test/a']);
  assert.match(sent[0][1].title, /Tomorrow/);
  assert.equal((await h.scheduled()).reminders, 0); // only once
  // the day after: only people who were checked in get the recap, once
  sent.length = 0;
  db.put('shows/r1', { artistId: 'art1', title: 'Last night', venue: 'Hall', startsAt: NOW - 20 * 3600e3, price: 0, capacity: 0 });
  db.put('tickets/r1a', { showId: 'r1', fanId: 'fan1', status: 'used' });
  db.put('tickets/r1b', { showId: 'r1', fanId: 'u1', status: 'valid' });
  assert.equal((await h.scheduled()).recaps, 1);
  assert.equal(sent.length, 1);
  assert.match(sent[0][1].title, /Last night/);
  assert.match(sent[0][1].url, /recap\/r1/);
  assert.equal((await h.scheduled()).recaps, 0);
  // no push configured: notify is a no-op and config says so
  const plain = makeHandlers({ db, stripe, FieldValue, appUrl: '' });
  assert.deepEqual(await plain.pushConfig(), { publicKey: '' });
  await plain.notify(['fan1'], { title: 'x' });
});

test('door list for offline check-in: host and door team only, no refunded tickets', async () => {
  const { db, h } = setup();
  db.put('tickets/AAAA-1111', { code: 'AAAA-1111', showId: 's1', fanId: 'fan1', fanName: 'Jay', status: 'valid', tierName: 'GA' });
  db.put('tickets/BBBB-2222', { code: 'BBBB-2222', showId: 's1', fanId: 'fan1', status: 'refunded' });
  db.put('tickets/CCCC-3333', { code: 'CCCC-3333', showId: 's1', fanId: 'fan2', status: 'valid', due: 1500, payAtDoor: true });
  await assert.rejects(h.doorList(fan, { showId: 's1' }), /door team/);
  const r = await h.doorList(artist, { showId: 's1' });
  assert.deepEqual(r.tickets.map(t => t.code).sort(), ['AAAA-1111', 'CCCC-3333']);
  assert.equal(r.tickets.find(t => t.code === 'CCCC-3333').due, 1500);
  assert.equal(r.tickets.find(t => t.code === 'AAAA-1111').name, 'Jay');
});

test('inviting friends to a show: friends only, one invite each, a push to each, daily limit', async () => {
  const db = makeDb(), stripe = makeStripe(), sent = [];
  const push = { publicKey: 'B', send: async (sub, msg) => { sent.push([sub.endpoint, msg]); return 201; } };
  const h = makeHandlers({ push, db, stripe, FieldValue, appUrl: '', now: () => NOW });
  db.put('shows/s1', { artistId: 'art1', title: 'Live', venue: 'Hall', startsAt: NOW + 5 * 86400e3, price: 0, capacity: 0 });
  db.put('friendships/fan1_fan2', { members: ['fan1', 'fan2'], status: 'accepted', names: {} });
  db.put('friendships/fan1_fan3', { members: ['fan1', 'fan3'], status: 'pending', names: {} });
  db.put('pushSubs/fan2', { subs: [{ endpoint: 'https://push.test/fan2', keys: {} }] });
  await assert.rejects(h.inviteFriends(fan, { showId: 's1', uids: ['fan3'] }), /only invite your friends/);
  await assert.rejects(h.inviteFriends(fan, { showId: 's1', uids: [] }), /Pick at least one/);
  const r = await h.inviteFriends(fan, { showId: 's1', uids: ['fan2', 'fan3', 'fan1'], note: 'Come with us' });
  assert.deepEqual(r, { sent: 1, skipped: 1 });
  const inv = db.store.get('friendInvites/s1_fan2');
  assert.equal(inv.from, 'fan1'); assert.equal(inv.note, 'Come with us'); assert.equal(inv.status, 'new');
  assert.equal(sent.length, 1);
  assert.match(sent[0][1].title, /Jay invited you to Live/);
  assert.equal(sent[0][1].url, '/#/show/s1');
  // the daily limit
  for (let i = 0; i < 49; i++) db.put(`friendInvites/x${i}`, { from: 'fan1', at: NOW - 1000 });
  await assert.rejects(h.inviteFriends(fan, { showId: 's1', uids: ['fan2'] }), /up to 50 invites a day/);
});
test('no invites to a show that isn’t announced yet', async () => {
  const { db, h } = setup();
  db.put('shows/s9', { artistId: 'art1', title: 'Secret', venue: 'Hall', startsAt: NOW + 9 * 86400e3, publishAt: NOW + 86400e3, price: 0, capacity: 0 });
  db.put('friendships/fan1_fan2', { members: ['fan1', 'fan2'], status: 'accepted' });
  await assert.rejects(h.inviteFriends(fan, { showId: 's9', uids: ['fan2'] }), /hasn’t been announced/);
});

test('interested fans get one reminder when tickets run low or two days out', async () => {
  const db = makeDb(), stripe = makeStripe(), sent = [], clock = { t: NOW };
  const push = { publicKey: 'B', send: async (sub, msg) => { sent.push([sub.endpoint, msg]); return 201; } };
  const h = makeHandlers({ push, db, stripe, FieldValue, appUrl: '', now: () => clock.t });
  db.put('shows/s1', { artistId: 'art1', title: 'Live', venue: 'Hall', startsAt: NOW + 5 * 86400e3, price: 1500, capacity: 100, sold: 40 });
  db.put('going/s1_fan1', { uid: 'fan1', showId: 's1', status: 'interested', startsAt: NOW + 5 * 86400e3 });
  db.put('pushSubs/fan1', { subs: [{ endpoint: 'https://push.test/fan1', keys: {} }] });
  await h.scheduled();
  assert.equal(sent.length, 0); // plenty left, five days out
  db.put('shows/s1', { ...db.read('shows/s1'), sold: 96 });
  const out = await h.scheduled();
  assert.equal(out.interested, 1);
  assert.match(sent[0][1].title, /Tickets are running low: Live/);
  assert.equal(db.read('going/s1_fan1').remindedFor, 'low');
  await h.scheduled();
  assert.equal(sent.length, 1); // only once
});

test('find an opener: artists apply, the host accepts one, it goes on the lineup, both get told', async () => {
  const db = makeDb(), stripe = makeStripe(), sent = [];
  const push = { publicKey: 'B', send: async (sub, msg) => { sent.push([sub.endpoint, msg]); return 201; } };
  const h = makeHandlers({ push, db, stripe, FieldValue, appUrl: '', now: () => NOW });
  db.put('artists/art1', { name: 'Nova' }); db.put('artists/art2', { name: 'Kilo', genre: 'Hip-hop' }); db.put('artists/org1', { name: 'Lakeside', kind: 'organizer' });
  db.put('shows/s1', { artistId: 'art1', title: 'Live', venue: 'Hall', startsAt: NOW + 5 * 86400e3 });
  db.put('slots/sl1', { hostId: 'art1', title: 'Opener for Live', venue: 'Hall', showId: 's1', startsAt: NOW + 5 * 86400e3, status: 'open', pay: 10000 });
  for (const u of ['art1', 'art2']) db.put(`pushSubs/${u}`, { subs: [{ endpoint: `https://push.test/${u}`, keys: {} }] });
  await assert.rejects(h.applyOpener({ uid: 'art1', name: 'Nova' }, { slotId: 'sl1' }), /your own slot/);
  await assert.rejects(h.applyOpener({ uid: 'org1', name: 'Lakeside' }, { slotId: 'sl1' }), /Only artists and DJs/);
  await assert.rejects(h.applyOpener(fan, { slotId: 'sl1' }), /Only artists and DJs/);
  await h.applyOpener({ uid: 'art2', name: 'Kilo' }, { slotId: 'sl1', message: 'Pick me' });
  await h.applyOpener({ uid: 'art2', name: 'Kilo' }, { slotId: 'sl1', message: 'Pick me please' }); // editing the note
  assert.equal(db.read('slots/sl1').apps, 1);
  assert.equal(db.read('slots/sl1/apps/art2').message, 'Pick me please');
  assert.equal(sent.filter(([e]) => e.endsWith('art1')).length, 1);
  await assert.rejects(h.answerOpener({ uid: 'art2', name: 'Kilo' }, { slotId: "sl1", uid: "art2", accept: true }), /isn’t your slot/);
  await h.answerOpener({ uid: 'art1', name: 'Nova' }, { slotId: 'sl1', uid: 'art2', accept: true });
  assert.equal(db.read('slots/sl1').status, 'filled');
  assert.equal(db.read('slots/sl1/apps/art2').status, 'accepted');
  assert.equal(db.read('lineup/s1_art2').status, 'accepted');
  assert.ok(sent.some(([e, m]) => e.endsWith('art2') && /Live/.test(m.title + m.body)));
  await assert.rejects(h.applyOpener({ uid: 'art2', name: 'Kilo' }, { slotId: 'sl1' }), /isn’t open/);
});

test('show teams: join by link, roles decide door, sales and messages; host changes and removes', async () => {
  const db = makeDb(), stripe = makeStripe(), sent = [];
  const push = { publicKey: 'B', send: async (sub, msg) => { sent.push([sub.endpoint, msg]); return 201; } };
  const h = makeHandlers({ push, db, stripe, FieldValue, appUrl: '', now: () => NOW });
  const host = { uid: 'art1', name: 'Nova' }, rae = { uid: 'u2', name: 'Rae' }, dana = { uid: 'u3', name: 'Dana' };
  db.put('artists/art1', { name: 'Nova' });
  db.put('shows/s1', { artistId: 'art1', artistName: 'Nova', title: 'Live', venue: 'Hall', startsAt: NOW + 5 * 86400e3, capacity: 50 });
  db.put('tickets/AAAA-1111', { code: 'AAAA-1111', showId: 's1', artistId: 'art1', fanId: 'fan1', fanName: 'Jay', price: 1500, status: 'valid', createdAt: NOW - 1000 });
  db.put('pushSubs/art1', { subs: [{ endpoint: 'https://push.test/art1', keys: {} }] });
  await assert.rejects(h.createTeamInvite(rae, { showId: 's1', role: 'manager' }), /isn’t your show/);
  const { token } = await h.createTeamInvite(host, { showId: 's1', role: 'manager' });
  await assert.rejects(h.joinTeam(host, { token }), /host of this show/);
  assert.deepEqual(await h.joinTeam(rae, { token }), { showId: 's1', role: 'manager' });
  await assert.rejects(h.joinTeam(dana, { token }), /doesn’t work anymore/); // one use
  assert.ok(sent.some(([e, m]) => e.endsWith('art1') && /Rae joined your team/.test(m.title)));
  const { token: t2 } = await h.createTeamInvite(host, { showId: 's1', role: 'door' });
  await h.joinTeam(dana, { token: t2 });
  assert.deepEqual(db.read('showTeams/s1').memberIds, ['u2', 'u3']);
  // door: both can check in; only the co-host sees sales and can message
  assert.equal((await h.doorList(dana, { showId: 's1' })).tickets.length, 1);
  await assert.rejects(h.teamSales(dana, { showId: 's1' }), /not on this show’s team/);
  const s = await h.teamSales(rae, { showId: 's1' });
  assert.equal(s.sold, 1); assert.equal(s.gross, 1500); assert.equal(s.role, 'manager');
  const m = await h.messageFans(rae, { showId: 's1', audience: 'tickets', title: 'Doors at 8', body: 'See you there' });
  assert.equal(m.sent, 1);
  assert.equal(db.read(`messages/${m.id}`).fromName, 'Nova');
  await assert.rejects(h.messageFans(dana, { showId: 's1', audience: 'tickets', title: 'x', body: 'y' }), /Only artists/);
  // the host makes Dana a sales viewer: no more door, sales yes
  await h.removeTeamMember(host, { showId: 's1', uid: 'u3', role: 'sales' });
  await assert.rejects(h.doorList(dana, { showId: 's1' }), /door team/);
  assert.equal((await h.teamSales(dana, { showId: 's1' })).sold, 1);
  await h.removeTeamMember(host, { showId: 's1', uid: 'u2' });
  await assert.rejects(h.teamSales(rae, { showId: 's1' }), /not on this show’s team/);
  await h.leaveTeam(dana, { showId: 's1' });
  assert.deepEqual(db.read('showTeams/s1').memberIds, []);
  // expired links
  const { token: t3 } = await h.createTeamInvite(host, { showId: 's1', role: 'sales' });
  db.put(`teamInvites/${t3}`, { ...db.read(`teamInvites/${t3}`), expiresAt: NOW - 1 });
  await assert.rejects(h.joinTeam(rae, { token: t3 }), /expired/);
});

test('spotlight ranks recent past shows by their pictures and reviews', async () => {
  const db = makeDb(), stripe = makeStripe();
  const h = makeHandlers({ db, stripe, FieldValue, appUrl: '', now: () => NOW });
  db.put('shows/p1', { artistId: 'a1', artistName: 'Nova', title: 'Release night', venue: 'Hall', startsAt: NOW - 3 * 86400e3 });
  db.put('shows/p2', { artistId: 'a2', artistName: 'Kilo', title: 'Quiet one', venue: 'Bar', startsAt: NOW - 6 * 86400e3 });
  db.put('shows/f1', { artistId: 'a1', title: 'Future', venue: 'Hall', startsAt: NOW + 3 * 86400e3 });
  db.put('shows/h1', { artistId: 'a1', title: 'Hidden', venue: 'Hall', startsAt: NOW - 3 * 86400e3, hidden: true });
  for (let i = 0; i < 3; i++) db.put(`showPhotos/x${i}`, { showId: 'p1', photo: 'data:image/png;base64,AAAA', caption: `pic ${i}`, at: new Date(NOW - 2 * 86400e3 + i) });
  db.put('showPhotos/old', { showId: 'p1', photo: 'data:image/png;base64,AAAA', at: new Date(NOW - 90 * 86400e3) });
  db.put('showPhotos/fut', { showId: 'f1', photo: 'x', at: new Date(NOW - 86400e3) });
  db.put('showPhotos/hid', { showId: 'h1', photo: 'x', at: new Date(NOW - 86400e3) });
  db.put('reviews/p1_u1', { showId: 'p1', uid: 'u1', name: 'Lena Marie', rating: 5, text: 'Best show I have seen all year.', at: NOW - 86400e3 });
  db.put('reviews/p1_u2', { showId: 'p1', uid: 'u2', name: 'Theo', rating: 3, text: 'It was fine I guess, loud.', at: NOW - 86400e3 });
  db.put('reviews/p2_u3', { showId: 'p2', uid: 'u3', name: 'Dee', rating: 4, text: 'Small room, really good energy all night.', at: NOW - 86400e3 });
  db.put('reviews/p2_u4', { showId: 'p2', uid: 'u4', name: 'Bo', rating: 5, text: '', at: NOW - 86400e3 });
  const { shows } = await h.spotlight();
  assert.deepEqual(shows.map(s => s.id), ['p1', 'p2']);
  assert.equal(shows[0].photos.length, 3);
  assert.equal(shows[0].photos[0].src, undefined); // ids only; bytes come from /img/photo
  assert.equal(shows[0].rating, 4);
  assert.deepEqual(shows[0].quotes, [{ name: 'Lena M.', rating: 5, text: 'Best show I have seen all year.' }]);
  assert.equal(shows[1].reviews, 2);
  assert.equal((await h.spotlight({ withPhotos: true })).shows[0].photos[0].src, 'data:image/png;base64,AAAA');
  assert.equal(await h.photoBytes('x1'), 'data:image/png;base64,AAAA');
});

test('street team links tag the tickets they sell, on free and paid orders', async () => {
  const { db, stripe, h } = setup();
  db.put('shows/free', { artistId: 'art1', artistName: 'Nova', title: 'Free', venue: 'Park', startsAt: NOW + 86400e3, price: 0, capacity: 0 });
  db.put('refLinks/marc1', { artistId: 'art1', name: 'Marcus', showId: '', cutPct: 10, off: false });
  db.put('refLinks/other', { artistId: 'someoneElse', name: 'Not theirs', showId: '', cutPct: 0, off: false });
  db.put('refLinks/off1', { artistId: 'art1', name: 'Old flyer', showId: '', cutPct: 0, off: true });
  const a = await h.checkout(fan, { kind: 'ticket', showId: 'free', qty: 1, ref: 'marc1' });
  assert.equal(db.read(`tickets/${a.codes[0]}`).ref, 'marc1');
  assert.equal(db.read(`tickets/${a.codes[0]}`).refName, 'Marcus');
  for (const ref of ['other', 'off1', 'nope', 'bad code!']) {
    const r = await h.checkout({ uid: 'f-' + ref.length, name: 'X' }, { kind: 'ticket', showId: 'free', qty: 1, ref });
    assert.equal(db.read(`tickets/${r.codes[0]}`).ref, undefined, ref);
  }
  const w = await h.checkout({ uid: 'fw', name: 'W' }, { kind: 'ticket', showId: 'free', qty: 1, ref: 'embed' });
  assert.equal(db.read(`tickets/${w.codes[0]}`).refName, 'Ticket widget');
  // paid: the code rides along in the Stripe session and lands on the tickets
  await h.checkout(fan, { kind: 'ticket', showId: 's1', qty: 2, ref: 'marc1' });
  assert.equal(stripe.calls.sessions[0].metadata.ref, 'marc1');
  await h.handleEvent(paid(stripe.calls.sessions[0]));
  const paidTix = [...db.store.values()].filter(t => t.showId === 's1' && t.code);
  assert.equal(paidTix.length, 2);
  assert.ok(paidTix.every(t => t.ref === 'marc1'));
});

test('weekend picks go out Thursday afternoon to people near this weekend’s shows, once', async () => {
  const db = makeDb(), stripe = makeStripe(), sent = [];
  const push = { publicKey: 'B', send: async (sub, msg) => { sent.push([sub.endpoint, msg]); return 201; } };
  const thu = Date.parse('2027-03-04T23:00:00Z'); // Thursday 5 PM Central
  const clock = { t: thu };
  const h = makeHandlers({ push, db, stripe, FieldValue, appUrl: '', now: () => clock.t });
  const fri = Date.parse('2027-03-06T02:00:00Z'); // Friday 8 PM Central
  db.put('shows/w1', { artistId: 'a1', title: 'Static Bloom', venue: 'Hideaway', startsAt: new Date(fri), lat: 34.73, lng: -86.59 });
  db.put('shows/w2', { artistId: 'a1', title: 'Far away', venue: 'Somewhere', startsAt: new Date(fri), lat: 41.88, lng: -87.63 });
  db.put('shows/w3', { artistId: 'a1', title: 'Next week', venue: 'Hideaway', startsAt: new Date(fri + 7 * 86400e3), lat: 34.73, lng: -86.59 });
  for (const [u, lat, lng, weekend] of [['u1', 34.7, -86.6, true], ['u2', 34.7, -86.6, false], ['u3', 40.7, -74, true], ['u4', null, null, true]]) {
    db.put(`pushSubs/${u}`, { subs: [{ endpoint: `https://push.test/${u}`, keys: {} }], ...(weekend ? {} : { weekend: false }) });
    db.put(`users/${u}`, lat == null ? {} : { lat, lng, city: 'X' });
  }
  const out = await h.scheduled();
  assert.equal(out.weekend, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], 'https://push.test/u1');
  assert.match(sent[0][1].title, /This weekend near you: 1 show/);
  assert.match(sent[0][1].body, /Fri: Static Bloom at Hideaway/);
  await h.scheduled();
  assert.equal(sent.length, 1); // once a week
  clock.t = Date.parse('2027-03-03T23:00:00Z'); // a Wednesday: nothing
  db.put('jobs/weekend', {});
  await h.scheduled();
  assert.equal(sent.length, 1);
});

test('ride together: friends join a ride, seats run out, strangers can’t', async () => {
  const { db, h } = setup();
  db.put('rides/r1', { showId: 's1', showTitle: 'Live', uid: 'rae', name: 'Rae', kind: 'offer', seats: 1, viewers: ['fan1', 'dana'], riders: {}, riderIds: [] });
  await assert.rejects(h.joinRide({ uid: 'stranger', name: 'S' }, { rideId: 'r1' }), /Only friends/);
  await assert.rejects(h.joinRide({ uid: 'rae', name: 'Rae' }, { rideId: 'r1' }), /your own ride/);
  await h.joinRide(fan, { rideId: 'r1' });
  assert.deepEqual(db.read('rides/r1').riderIds, ['fan1']);
  await assert.rejects(h.joinRide({ uid: 'dana', name: 'Dana' }, { rideId: 'r1' }), /full/);
  await h.leaveRide(fan, { rideId: 'r1' });
  await h.joinRide({ uid: 'dana', name: 'Dana' }, { rideId: 'r1' });
  assert.deepEqual(db.read('rides/r1').riderIds, ['dana']);
});

test('venue date requests: artists ask, the venue answers, both are told', async () => {
  const { db, h } = setup();
  db.put('venues/hideaway-huntsville', { ownerId: 'dana', name: 'The Hideaway', city: 'Huntsville', citySlug: 'huntsville', bookable: true, capacity: 180 });
  db.put('artists/art1', { name: 'Nova' });
  await assert.rejects(h.requestVenueDate(fan, { venueId: 'hideaway-huntsville', date: NOW + 9e8 }), /artist, DJ or event coordinator/);
  await assert.rejects(h.requestVenueDate({ uid: 'art1', name: 'Nova' }, { venueId: 'hideaway-huntsville', date: NOW - 1 }), /future/);
  const { id } = await h.requestVenueDate({ uid: 'art1', name: 'Nova' }, { venueId: 'hideaway-huntsville', date: NOW + 9e8, note: 'Release show' });
  assert.equal(db.read(`venueRequests/${id}`).status, 'pending');
  await assert.rejects(h.answerVenueRequest({ uid: 'art1', name: 'Nova' }, { requestId: id, accept: true }), /isn’t your venue/);
  await h.answerVenueRequest({ uid: 'dana', name: 'Dana' }, { requestId: id, accept: true, reply: 'Email us' });
  assert.equal(db.read(`venueRequests/${id}`).status, 'accepted');
  db.put('venues/closed-x', { ownerId: 'dana', name: 'Closed', city: 'X', citySlug: 'x', bookable: false });
  await assert.rejects(h.requestVenueDate({ uid: 'art1', name: 'Nova' }, { venueId: 'closed-x', date: NOW + 9e8 }), /isn’t taking booking requests/);
});

test('still want tickets: one nudge an hour after an unfinished checkout, none after paying', async () => {
  const db = makeDb(), stripe = makeStripe(), sent = [], clock = { t: NOW };
  const push = { publicKey: 'B', send: async (sub, msg) => { sent.push([sub.endpoint, msg]); return 201; } };
  const h = makeHandlers({ push, db, stripe, FieldValue, appUrl: '', now: () => clock.t });
  db.put('shows/s1', { artistId: 'art1', artistName: 'Nova', title: 'Live', venue: 'Hall', startsAt: NOW + 7 * 86400e3, price: 1500, capacity: 100, sold: 90 });
  db.put('artists/art1', { name: 'Nova' });
  db.put('payouts/art1', { stripeAccountId: 'acct_art', ready: true });
  for (const u of ['fan1', 'fan2']) db.put(`pushSubs/${u}`, { subs: [{ endpoint: `https://push.test/${u}`, keys: {} }] });
  await h.checkout(fan, { kind: 'ticket', showId: 's1', qty: 1 });
  await h.checkout({ uid: 'fan2', name: 'Bo', email: 'b@t.dev' }, { kind: 'ticket', showId: 's1', qty: 1 });
  await h.handleEvent(paid(stripe.calls.sessions[1])); // Bo paid
  assert.equal(db.read('checkoutStarts/fan2_s1'), undefined);
  clock.t = NOW + 30 * 60e3; await h.scheduled();
  assert.equal(sent.filter(([, m]) => m.kind === 'nudge').length, 0); // too soon
  clock.t = NOW + 70 * 60e3; await h.scheduled();
  const n = sent.filter(([, m]) => m.kind === 'nudge');
  assert.equal(n.length, 1);
  assert.equal(n[0][0], 'https://push.test/fan1');
  assert.match(n[0][1].title, /Still want tickets to Live\?/);
  assert.match(n[0][1].body, /Only 9 left/);
  clock.t = NOW + 3 * 3600e3; await h.scheduled();
  assert.equal(sent.filter(([, m]) => m.kind === 'nudge').length, 1); // once
  // starting checkout again doesn't bring the nudge back
  await h.checkout(fan, { kind: 'ticket', showId: 's1', qty: 1 });
  assert.equal(db.read('checkoutStarts/fan1_s1').nudged, true);
});

test('crew sign-ups: spots are counted, overlaps and full shifts refused, the host can take people off', async () => {
  const { db, h } = setup();
  const T = NOW + 5 * 86400e3;
  db.put('crew/s1', { artistId: 'art1', showTitle: 'Live', startsAt: new Date(T), open: true, filled: {},
    shifts: [{ id: 'door', role: 'Door', start: T - 1800e3, end: T + 7200e3, slots: 1 }, { id: 'merch', role: 'Merch', start: T, end: T + 3600e3, slots: 2 }, { id: 'load', role: 'Load-in', start: T - 4 * 3600e3, end: T - 2 * 3600e3, slots: 2 }] });
  await h.crewSignup(fan, { showId: 's1', shiftId: 'door', phone: '555-0100' });
  assert.equal(db.read('crew/s1').filled.door, 1);
  assert.equal(db.read('crew/s1/signups/fan1').phone, '555-0100');
  await assert.rejects(h.crewSignup({ uid: 'u2', name: 'Bo' }, { showId: 's1', shiftId: 'door' }), /full/);
  await assert.rejects(h.crewSignup(fan, { showId: 's1', shiftId: 'merch' }), /overlaps your Door shift/);
  await h.crewSignup(fan, { showId: 's1', shiftId: 'load' });
  assert.deepEqual(db.read('crew/s1/signups/fan1').shiftIds, ['door', 'load']);
  await assert.rejects(h.crewSignup({ uid: 'art1', name: 'Nova' }, { showId: 's1', shiftId: 'merch' }), /host/);
  await h.crewSignup(fan, { showId: 's1', shiftId: 'door', join: false });
  assert.equal(db.read('crew/s1').filled.door, 0);
  await assert.rejects(h.crewRemove(fan, { showId: 's1', uid: 'fan1' }), /isn’t your show/);
  await h.crewRemove({ uid: 'art1', name: 'Nova' }, { showId: 's1', uid: 'fan1' });
  assert.equal(db.read('crew/s1/signups/fan1'), undefined);
  assert.equal(db.read('crew/s1').filled.load, 0);
  db.put('crew/s1', { ...db.read('crew/s1'), open: false });
  await assert.rejects(h.crewSignup(fan, { showId: 's1', shiftId: 'merch' }), /closed/);
});

test('crew reminders go out about 3 hours before a shift, once', async () => {
  const db = makeDb(), stripe = makeStripe(), sent = [], clock = { t: NOW };
  const push = { publicKey: 'B', send: async (sub, msg) => { sent.push([sub.endpoint, msg]); return 201; } };
  const h = makeHandlers({ push, db, stripe, FieldValue, appUrl: '', now: () => clock.t });
  const T = NOW + 10 * 3600e3;
  db.put('crew/s1', { artistId: 'art1', showTitle: 'Live', venue: 'Hall', startsAt: new Date(T), open: true, filled: { door: 1 }, shifts: [{ id: 'door', role: 'Door', start: T - 1800e3, end: T + 7200e3, slots: 2, note: 'Ask for Dana.' }] });
  db.put('crew/s1/signups/fan1', { uid: 'fan1', name: 'Jay', shiftIds: ['door'] });
  db.put('pushSubs/fan1', { subs: [{ endpoint: 'https://push.test/fan1', keys: {} }] });
  await h.scheduled();
  assert.equal(sent.length, 0);
  clock.t = T - 1800e3 - 2.5 * 3600e3;
  await h.scheduled(); await h.scheduled();
  assert.equal(sent.length, 1);
  assert.match(sent[0][1].body, /Door at Live, Hall\. Ask for Dana\./);
});

test('booking an artist: only when they take requests, one waiting request each, and they answer', async () => {
  const { db, h } = setup();
  const req = { artistId: 'art1', kind: 'Wedding reception', date: NOW + 30 * 86400e3, city: 'Huntsville', budget: 60000, length: 60, details: 'First dance and a dinner set.' };
  await assert.rejects(h.requestArtistBooking(fan, req), /isn’t taking booking requests/);
  db.put('artistBooking/art1', { open: true, rateFrom: 40000, note: '', takes: '' });
  await assert.rejects(h.requestArtistBooking(fan, { ...req, date: NOW - 1 }), /future/);
  await assert.rejects(h.requestArtistBooking(fan, { ...req, details: 'hi' }), /a little about it/);
  await assert.rejects(h.requestArtistBooking(fan, { ...req, kind: '  ' }), /what the booking is for/);
  await assert.rejects(h.requestArtistBooking({ uid: 'art1', name: 'Nova' }, req), /That’s you/);
  const { id } = await h.requestArtistBooking(fan, req);
  const r = db.read(`artistBookings/${id}`);
  assert.equal(r.status, 'pending'); assert.equal(r.fromEmail, 'jay@test.dev'); assert.equal(r.budget, 60000);
  await assert.rejects(h.requestArtistBooking(fan, req), /already have a request waiting/);
  await assert.rejects(h.answerArtistBooking(fan, { id, accept: true }), /isn’t for you/);
  await h.answerArtistBooking({ uid: 'art1', name: 'Nova' }, { id, accept: true, reply: 'Emailing you now' });
  assert.equal(db.read(`artistBookings/${id}`).status, 'accepted');
  await h.requestArtistBooking(fan, req); // answered, so a new one is fine
});

test('calendar feeds: your tickets and follows, an artist, a group; new address retires the old one', async () => {
  const { db, h } = setup();
  const day = 86400e3;
  db.put('artists/art1', { name: 'Nova' }); db.put('artists/a2', { name: 'Kilo' }); db.put('groups/g1', { name: 'RMP' });
  db.put('shows/s1', { artistId: 'art1', artistName: 'Nova', title: 'Release night', startsAt: NOW + 3 * day, venue: 'The Hideaway', city: 'Huntsville', status: 'scheduled' });
  db.put('shows/s2', { artistId: 'a2', artistName: 'Kilo', title: 'Crate Tape, live', startsAt: NOW + 5 * day, venue: 'Bottle', status: 'scheduled' });
  db.put('shows/s3', { artistId: 'a2', title: 'Hidden one', startsAt: NOW + 6 * day, hidden: true });
  db.put('shows/s4', { artistId: 'a2', title: 'Not announced', startsAt: NOW + 9 * day, publishAt: NOW + 2 * day });
  db.put('shows/s5', { artistId: 'x', hostGroup: 'g1', title: 'RMP showcase', startsAt: NOW + 8 * day });
  db.put('shows/s6', { artistId: 'x', title: 'Kilo guest spot', startsAt: NOW + 10 * day });
  db.put('lineup/s6_a2', { showId: 's6', artistId: 'a2', status: 'accepted', startsAt: NOW + 10 * day });
  db.put('tickets/t1', { fanId: 'fan1', showId: 's1', status: 'valid' });
  db.put('follows/fan1_a2', { fanId: 'fan1', artistId: 'a2' }); db.put('follows/fan1_g1', { fanId: 'fan1', groupId: 'g1' });
  await assert.rejects(h.calendarLink(null), /Sign in/);
  const { key } = await h.calendarLink(fan);
  assert.equal((await h.calendarLink(fan)).key, key);
  const me = await h.calendarFeed('me', key);
  assert.deepEqual(me.shows.map(s => s.id).sort(), ['s1', 's2', 's5', 's6']);
  assert.ok(me.shows.find(s => s.id === 's1').mine);
  const art = await h.calendarFeed('artist', 'a2');
  assert.deepEqual(art.shows.map(s => s.id).sort(), ['s2', 's6']);
  assert.deepEqual((await h.calendarFeed('group', 'g1')).shows.map(s => s.id), ['s5']);
  const fresh = await h.calendarLink(fan, { reset: true });
  assert.notEqual(fresh.key, key);
  assert.equal(await h.calendarFeed('me', key), null);
  assert.equal(await h.calendarFeed('me', 'short'), null);
  // the file
  const ics = L.icsCalendar(me.name, me.shows.map(s => L.showEvent(s, 'https://nightdrive.life', s.mine ? 'You have tickets.' : '')), { now: NOW, refreshHours: 6 });
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/); assert.match(ics, /END:VCALENDAR\r\n$/);
  assert.match(ics, /UID:show-s1@nightdrive\.life/); assert.match(ics, /SUMMARY:Crate Tape\\, live \(Kilo\)/);
  assert.match(ics, /DTSTART:20270304T120000Z/); assert.match(ics, /You have tickets\./);
  assert.ok(ics.split('\r\n').every(l => new TextEncoder().encode(l).length <= 75));
  assert.match(L.googleCalLink(L.showEvent({ id: 's1', title: 'A', startsAt: NOW }, 'https://x')), /dates=20270301T120000Z\/20270301T160000Z/);
});


test('site earnings split: only listed owners; RMP gets its share of the site fees, after refunds, from the available balance', async () => {
  const db = makeDb(), stripe = makeStripe(), clock = { t: NOW };
  const h = makeHandlers({ db, stripe, FieldValue, appUrl: 'https://app.test', now: () => clock.t, splitOwners: 'boss@site.test' });
  const owner = { uid: 'b', email: 'Boss@site.test', emailVerified: true };
  db.put('groups/rmp', { name: 'RMP' });
  await assert.rejects(h.getSplit({ uid: 'x', email: 'x@site.test', emailVerified: true }), /isn’t available/);
  await assert.rejects(h.getSplit({ ...owner, emailVerified: false }), /isn’t available/);
  assert.equal((await h.splitAccess(owner)).allowed, true);
  assert.equal((await h.splitAccess(fan)).allowed, false);
  assert.equal((await h.getSplit(owner)).pct, 0);
  await assert.rejects(h.setSplit(owner, { pct: 140 }), /0 to 100/);
  // fees from before the split started never count
  stripe.fees.push({ id: 'fee_old', amount: 500, amount_refunded: 0, currency: 'usd', created: (NOW - 3600e3) / 1000 });
  await h.setSplit(owner, { pct: 40 });
  stripe.fees.push({ id: 'fee_1', amount: 1000, amount_refunded: 0, currency: 'usd', created: NOW / 1000 + 60 }, { id: 'fee_2', amount: 600, amount_refunded: 100, currency: 'usd', created: NOW / 1000 + 120 });
  // no payout account yet: owed but not sent
  let r = await h.sendSplitNow(owner);
  assert.equal(r.owed, 600); assert.equal(r.paid, 0); assert.match(r.error, /isn’t set up/);
  db.put('payouts/group_rmp', { stripeAccountId: 'acct_rmp', ready: true });
  // balance not available yet
  r = await h.sendSplitNow(owner);
  assert.match(r.error, /Waiting/); assert.equal(stripe.calls.transfers.length, 0);
  stripe.balanceNow.available[0].amount = 450;
  r = await h.sendSplitNow(owner);
  assert.equal(stripe.calls.transfers.at(-1).amount, 450); assert.equal(stripe.calls.transfers.at(-1).destination, 'acct_rmp'); assert.equal(r.due, 150);
  // a refund after it was sent lowers what's owed; nothing more goes out until it's covered
  stripe.balanceNow.available[0].amount = 10000;
  stripe.fees[1].amount_refunded = 1000;
  r = await h.sendSplitNow(owner);
  assert.equal(r.owed, 200); assert.equal(r.due, -250); assert.equal(stripe.calls.transfers.length, 1);
  // a new percentage only applies to fees after it
  clock.t = NOW + 3600e3;
  await h.setSplit(owner, { pct: 100 });
  stripe.fees.push({ id: 'fee_3', amount: 1000, amount_refunded: 0, currency: 'usd', created: (NOW + 7200e3) / 1000 });
  clock.t = NOW + 3 * 3600e3;
  r = await h.sendSplitNow(owner);
  assert.equal(r.owed, 1200); assert.equal(stripe.calls.transfers.at(-1).amount, 750);
  const page = await h.getSplit(owner);
  assert.equal(page.pct, 100); assert.equal(page.log.length, 2); assert.equal(page.transfers.length, 2);
  // the daily job runs it on its own, at most once a day
  clock.t = NOW + 30 * 3600e3;
  stripe.fees.push({ id: 'fee_4', amount: 300, amount_refunded: 0, currency: 'usd', created: (NOW + 29 * 3600e3) / 1000 });
  await h.scheduled();
  assert.equal(stripe.calls.transfers.at(-1).amount, 300);
  await h.scheduled();
  assert.equal(stripe.calls.transfers.length, 3);
});

test('earnings estimate: card sales times the site fee, by kind and seller; cash, comps and refunds left out', async () => {
  const db = makeDb(), stripe = makeStripe();
  const h = makeHandlers({ db, stripe, FieldValue, appUrl: 'https://app.test', now: () => NOW, splitOwners: 'boss@site.test' });
  const owner = { uid: 'b', email: 'boss@site.test', emailVerified: true };
  const at = new Date(NOW - 86400e3);
  db.put('tickets/T1', { price: 2000, status: 'valid', createdAt: at, artistId: 'art1', artistName: 'Nova' });
  db.put('tickets/T2', { price: 2000, status: 'refunded', createdAt: at, artistId: 'art1', artistName: 'Nova' });
  db.put('tickets/T3', { price: 1500, status: 'used', door: true, paidMethod: 'card', createdAt: at, artistId: 'art1', artistName: 'Nova' });
  db.put('tickets/T4', { price: 1500, status: 'used', door: true, paidMethod: 'cash', createdAt: at, artistId: 'art1', artistName: 'Nova' });
  db.put('tickets/T5', { price: 0, status: 'valid', type: 'vip', createdAt: at, artistId: 'art1', artistName: 'Nova' });
  db.put('orders/o1', { total: 4000, status: 'shipped', createdAt: at, artistId: 'a2', artistName: 'Kilo' });
  db.put('orders/o2', { total: 4000, status: 'pending', createdAt: at, artistId: 'a2', artistName: 'Kilo' });
  db.put('bookings/b1', { deposit: 5000, status: 'confirmed', createdAt: at, studioId: 'stu1', studioName: 'Gold Room' });
  db.put('fees/a2', { merchPct: 2 });
  const e = (await h.getSplit(owner)).earnings;
  assert.deepEqual(e.map(x => [x.k, x.who, x.a, x.f]).sort(), [['booking', 'Gold Room', 5000, 400], ['door', 'Nova', 1500, 90], ['merch', 'Kilo', 4000, 80], ['ticket', 'Nova', 2000, 120]]);
});

test('night-of sheet: each act on the lineup gets its own line', async () => {
  const { db, h } = setup();
  const host = { uid: 'art1', name: 'Nova' };
  db.put('shows/n1', { artistId: 'art1', artistName: 'Nova', title: 'Night', venue: 'Hall', startsAt: NOW - 86400e3, checkedIn: 80 });
  db.put('lineup/n1_k1', { showId: 'n1', artistId: 'k1', artistName: 'Kilo Varsity', status: 'accepted' });
  db.put('lineup/n1_k2', { showId: 'n1', artistId: 'k2', artistName: 'Wren', status: 'invited' });
  await assert.rejects(h.sendSheet({ uid: 'k1' }, { showId: 'n1', lines: [{ name: 'Kilo Varsity', amount: 100 }] }), /host/);
  const r = await h.sendSheet(host, { showId: 'n1', note: 'Thanks!', lines: [{ name: 'kilo varsity', amount: 12550, paid: true }, { name: 'Wren', amount: 5000 }, { name: 'Nobody', amount: 1 }] });
  assert.equal(r.sent, 1);
  assert.deepEqual(r.missing, ['Wren', 'Nobody']);
  const m = [...db.store.entries()].find(([p, d]) => p.startsWith('messages/') && d.audience === 'sheet')[1];
  assert.deepEqual(m.to, ['k1']);
  assert.match(m.body, /\$125\.50, marked paid\. 80 people/);
  assert.match(m.body, /Thanks!/);
  await assert.rejects(h.sendSheet(host, { showId: 'n1', lines: [{ name: 'Kilo Varsity', amount: 1 }] }), /just sent/);
});

test('artist stats: sources, repeat fans, cities', async () => {
  const L = await import('../logic.js');
  const shows = [{ id: 'a', city: 'Huntsville', startsAt: NOW - 9e8 }, { id: 'b', city: 'Huntsville', startsAt: NOW - 5e8 }, { id: 'c', city: 'Decatur', startsAt: NOW - 2e8 }, { id: 'd', city: 'Nashville', startsAt: NOW + 9e8 }];
  const t = (showId, fanId, extra = {}) => ({ showId, fanId, fanName: fanId, price: 1000, status: 'used', ...extra });
  const tix = [t('a', 'x'), t('b', 'x', { ref: 'qr' }), t('c', 'x', { ref: 'flyer' }), t('a', 'y', { door: true }), t('b', 'z', { status: 'valid', ref: 'm1', refName: 'Marcus' }), t('c', 'y', { status: 'refunded' }), t('a', 'v', { type: 'vip', price: 0 })];
  const F = L.fanStats(tix, shows, NOW);
  assert.equal(F.total, 6);
  assert.deepEqual(F.sources.map(s => s.name).sort(), ['Flyer QR code', 'Guest list', 'Nightdrive: your page, shares and search', 'Show QR code', 'Street team: Marcus', 'Walk-ups at the door']);
  assert.equal(F.fans, 3);
  assert.deepEqual(F.repeat.map(f => [f.name, f.shows, f.came]), [['x', 3, 3]]);
  assert.deepEqual(F.cities.map(c => [c.city, c.shows]), [['Huntsville', 2], ['Decatur', 1]]);
  assert.equal(F.cities[0].avg, 2); // 4 came over 2 shows (the guest list counts as coming in)
});

test('sponsors: views and clicks are counted, and only the host sees them', async () => {
  const { db, h } = setup();
  db.put('shows/s1', { artistId: 'art1', title: 'Night', venue: 'Hall', startsAt: NOW + 86400e3, sponsors: [{ name: 'Brew', url: 'https://brew.example' }, { name: 'No link' }] });
  assert.equal(await h.sponsorHit('s1', 'v'), '');
  await h.sponsorHit('s1', 'v');
  assert.equal(await h.sponsorHit('s1', '0'), 'https://brew.example');
  assert.equal(await h.sponsorHit('s1', '1'), null); // no link: nothing to count
  assert.equal(await h.sponsorHit('s1', '7'), null);
  assert.equal(await h.sponsorHit('../x', 'v'), null);
  db.put('shows/s2', { artistId: 'art1', title: 'Plain', venue: 'Hall', startsAt: NOW });
  assert.equal(await h.sponsorHit('s2', 'v'), null);
  const st = await h.sponsorStats({ uid: 'art1' }, { showId: 's1' });
  assert.deepEqual(st, { views: 2, clicks: [{ name: 'Brew', clicks: 1 }, { name: 'No link', clicks: 0 }] });
  await assert.rejects(h.sponsorStats({ uid: 'someone' }, { showId: 's1' }), /host/);
});

test('webhooks: every kind of sale, new events, optional parts, retries and resend', async () => {
  const db = makeDb(), stripe = makeStripe(), calls = [];
  let t = NOW, up = true;
  const fx = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return up ? { ok: true, status: 200 } : { ok: false, status: 503 }; };
  const h = makeHandlers({ db, stripe, FieldValue, appUrl: 'https://app.test', now: () => t, fetch: fx });
  db.put('artists/co1', { name: 'Lakeside Nights', kind: 'organizer' });
  db.put('shows/s1', { artistId: 'co1', artistName: 'Lakeside Nights', hostKind: 'organizer', title: 'Showcase', venue: 'Hall', address: '1 Main', startsAt: NOW + 5 * 86400e3, price: 0, capacity: 3, sold: 0,
    setTimes: [{ name: 'Opener', at: NOW + 5 * 86400e3 }], sponsors: [{ name: 'Brew', credit: 'Drinks by' }], otherArtists: ['Wren'] });
  db.put('lineup/s1_k', { showId: 's1', artistId: 'k', artistName: 'Kilo', status: 'accepted' });
  const co = { uid: 'co1' };
  await h.saveIntegrations(co, { webhookUrl: 'https://hooks.example.com/x', webhookEvents: ['ticket.purchased', 'event.sold_out', 'ticket.transferred', 'waitlist.joined', 'review.posted', 'ticket.checked_in'],
    webhookFields: ['buyer_name', 'buyer_email', 'buyer_id', 'ticket_details', 'source', 'event_details', 'event_totals'] });
  // a free RSVP now sends ticket.purchased, with the chosen parts
  await h.checkout({ uid: 'f1', name: 'Jay', email: 'jay@x.com' }, { kind: 'ticket', showId: 's1', qty: 2 });
  const sale = calls.find(c => c.body.type === 'ticket.purchased').body;
  assert.equal(sale.data.order.channel, 'free');
  assert.equal(sale.data.tickets.length, 2);
  assert.equal(sale.data.tickets[0].tier, 'General admission');
  assert.equal(sale.data.source.channel, 'free');
  assert.equal(sale.data.buyer.email, 'jay@x.com');
  assert.match(sale.data.buyer.id, /^byr_[0-9a-f]{20}$/);
  assert.deepEqual(sale.data.event.details.lineup, ['Lakeside Nights', 'Kilo', 'Wren']);
  assert.equal(sale.data.event.details.sponsors[0].name, 'Brew');
  assert.equal(sale.data.totals.tickets_sold, 2);
  assert.equal(sale.attempt, 1);
  // the same fan gets the same buyer id next time
  await h.checkout({ uid: 'f1', name: 'Jay', email: 'jay@x.com' }, { kind: 'ticket', showId: 's1', qty: 1 });
  const sales = calls.filter(c => c.body.type === 'ticket.purchased');
  assert.equal(sales[1].body.data.buyer.id, sale.data.buyer.id);
  // that filled the room: one sold-out update, only once
  assert.equal(calls.filter(c => c.body.type === 'event.sold_out').length, 1);
  // waitlist, transfer, review
  await h.joinWaitlist({ uid: 'f9', name: 'Ann' }, { showId: 's1', qty: 2 });
  assert.equal(calls.find(c => c.body.type === 'waitlist.joined').body.data.quantity, 2);
  const code = (await db.collection('tickets').where('showId', '==', 's1').get()).docs[0].id;
  await h.transferTicket({ uid: 'f1', name: 'Jay' }, { code });
  const tr = [...db.store.entries()].find(([p]) => p.startsWith('transfers/'));
  await h.claimTransfer({ uid: 'f2', name: 'Bo', email: 'bo@x.com' }, { id: tr[0].split('/')[1] });
  const moved = calls.find(c => c.body.type === 'ticket.transferred').body.data;
  assert.equal(moved.previous_code, code);
  assert.equal(moved.buyer.name, 'Bo');
  assert.equal(moved.from.name, 'Jay');
  // a failure is kept and tried again later; a resend reuses the same id
  up = false;
  await h.checkIn(co, { code: moved.ticket_code, showId: 's1' });
  let log = (await h.hookLog(co)).items;
  const failed = log.find(x => x.type === 'ticket.checked_in');
  assert.equal(failed.ok, false);
  assert.ok(failed.next > t);
  up = true; t = failed.next + 1;
  const n = calls.length;
  await h.scheduled();
  const retry = calls.slice(n).find(c => c.body.id === failed.id);
  assert.ok(retry);
  assert.equal(retry.body.attempt, 2);
  assert.equal(retry.init.headers['X-Nightdrive-Attempt'], '2');
  log = (await h.hookLog(co)).items;
  assert.equal(log.find(x => x.id === failed.id).ok, true);
  assert.equal((await h.resendHook(co, { id: failed.id })).ok, true);
  assert.equal(calls.at(-1).body.id, failed.id);
  // a test of any kind of update
  assert.equal((await h.testIntegration(co, { type: 'merch.purchased' })).ok, true);
  assert.equal(calls.at(-1).body.data.order.items[0].name, 'Tour shirt');
  await assert.rejects(h.hookLog({ uid: 'f1' }), /profile first/);
});

test('pay what you can: minimum enforced, more allowed, door unaffected', async () => {
  const { db, stripe, h } = setup();
  db.put('shows/p1', { artistId: 'art1', artistName: 'Nova', title: 'PWYC', venue: 'Hall', startsAt: NOW + 3 * 86400e3, price: 1000, sold: 0, pwyc: true });
  await assert.rejects(h.checkout(fan, { kind: 'ticket', showId: 'p1', qty: 1, pay: 500 }), /minimum is \$10/);
  await assert.rejects(h.checkout(fan, { kind: 'ticket', showId: 'p1', qty: 1, pay: 60000 }), /most you can pay/);
  await h.checkout(fan, { kind: 'ticket', showId: 'p1', qty: 2, pay: 2500 });
  const s = stripe.calls.sessions.at(-1);
  assert.equal(s.line_items[0].price_data.unit_amount, 2500);
  assert.match(s.line_items[0].price_data.product_data.name, /pay what you can/);
  await h.handleEvent(paid(s));
  const tk = [...db.store.values()].filter(v => v.showId === 'p1' && v.fanId === 'fan1');
  assert.equal(tk.length, 2); assert.equal(tk[0].price, 2500); assert.equal(tk[0].listPrice, 1000);
  // no amount: the minimum; and a show without the option ignores pay
  await h.checkout(fan, { kind: 'ticket', showId: 'p1', qty: 1 });
  assert.equal(stripe.calls.sessions.at(-1).line_items[0].price_data.unit_amount, 1000);
  await h.checkout(fan, { kind: 'ticket', showId: 's1', qty: 1, pay: 9000 });
  assert.equal(stripe.calls.sessions.at(-1).line_items[0].price_data.unit_amount, 1500);
  // free minimum: $0 gives free tickets, under 50 cents is refused
  db.put('shows/p2', { artistId: 'art1', artistName: 'Nova', title: 'Free PWYC', venue: 'Hall', startsAt: NOW + 3 * 86400e3, price: 0, sold: 0, pwyc: true });
  assert.equal((await h.checkout(fan, { kind: 'ticket', showId: 'p2', qty: 1, pay: 0 })).free, true);
  await assert.rejects(h.checkout(fan, { kind: 'ticket', showId: 'p2', qty: 1, pay: 20 }), /at least \$0.50/);
  await h.checkout(fan, { kind: 'ticket', showId: 'p2', qty: 1, pay: 500 });
  assert.equal(stripe.calls.sessions.at(-1).line_items[0].price_data.unit_amount, 500);
});

test('gift tickets: claim links made on payment, note shown, recipient gets a new code', async () => {
  const { db, stripe, h } = setup();
  await assert.rejects(h.checkout(fan, { kind: 'ticket', showId: 's1', qty: 1, gift: { email: 'jay@test.dev' } }), /your own email/);
  await assert.rejects(h.checkout(fan, { kind: 'ticket', showId: 's1', qty: 1, gift: { email: 'nope' } }), /doesn’t look right/);
  await h.checkout(fan, { kind: 'ticket', showId: 's1', qty: 2, gift: { email: 'O@test.dev', note: '  Happy   birthday ' } });
  const s = stripe.calls.sessions.at(-1);
  assert.match(s.success_url, /gift=1/);
  assert.equal(s.metadata.giftTo, 'o@test.dev');
  await h.handleEvent(paid(s));
  const mine = [...db.store.entries()].filter(([k, v]) => k.startsWith('tickets/') && v.fanId === 'fan1').map(([, v]) => v);
  assert.equal(mine.length, 2); assert.ok(mine.every(t => t.gift && t.transferId));
  const tr = db.read(`transfers/${mine[0].transferId}`);
  assert.equal(tr.gift, true); assert.equal(tr.note, 'Happy birthday'); assert.equal(tr.toEmail, 'o@test.dev');
  const c = await h.claimTransfer(owner, { id: mine[0].transferId });
  const got = db.read(`tickets/${c.code}`);
  assert.equal(got.fanId, 'stu1'); assert.equal(got.gifted, true); assert.equal(got.gift, undefined);
  // buyer takes the other back
  await h.cancelTransfer(fan, { id: mine[1].transferId });
  assert.equal(db.read(`tickets/${mine[1].code}`).gift, false);
  // free show: links come back right away; hosts can turn gifting off with transfers
  db.put('shows/f2', { artistId: 'art1', artistName: 'Nova', title: 'Free', venue: 'Hall', startsAt: NOW + 3 * 86400e3, price: 0, sold: 0 });
  const r = await h.checkout(fan, { kind: 'ticket', showId: 'f2', qty: 1, gift: {} });
  assert.equal(r.gifts.length, 1);
  db.put('shows/f3', { artistId: 'art1', artistName: 'Nova', title: 'Locked', venue: 'Hall', startsAt: NOW + 3 * 86400e3, price: 0, sold: 0, noTransfers: true });
  await assert.rejects(h.checkout(fan, { kind: 'ticket', showId: 'f3', qty: 1, gift: {} }), /can’t be gifted/);
});

test('fan pictures: ticket holders submit after the show starts, host approves or removes', async () => {
  const { db, h, clock } = setup();
  db.put('shows/g1', { artistId: 'art1', artistName: 'Nova', title: 'Pics', venue: 'Hall', startsAt: NOW + 86400e3, price: 0, sold: 0 });
  await h.checkout(fan, { kind: 'ticket', showId: 'g1', qty: 1 });
  const pic = 'data:image/jpeg;base64,' + 'A'.repeat(200);
  await assert.rejects(h.submitShowPhoto(fan, { showId: 'g1', photo: pic }), /once the show starts/);
  clock.t = NOW + 86400e3 + 3600e3;
  await assert.rejects(h.submitShowPhoto(owner, { showId: 'g1', photo: pic }), /Only people with a ticket/);
  await assert.rejects(h.submitShowPhoto(fan, { showId: 'g1', photo: 'data:image/svg+xml;base64,AAAA' }), /couldn’t be used/);
  const a = await h.submitShowPhoto(fan, { showId: 'g1', photo: pic, caption: 'Front row' });
  const b = await h.submitShowPhoto(fan, { showId: 'g1', photo: pic });
  assert.equal(db.read(`photoQueue/${a.id}`).artistId, 'art1');
  await assert.rejects(h.reviewShowPhoto(fan, { id: a.id, approve: true }), /Only the show’s host/);
  await h.reviewShowPhoto(artist, { id: a.id, approve: true });
  await h.reviewShowPhoto(artist, { id: b.id, approve: false });
  assert.equal(db.read(`photoQueue/${a.id}`), undefined); assert.equal(db.read(`photoQueue/${b.id}`), undefined);
  const shown = db.read(`showPhotos/${a.id}`);
  assert.equal(shown.fanId, 'fan1'); assert.equal(shown.fanName, 'Jay'); assert.equal(shown.caption, 'Front row');
  assert.equal(db.read(`showPhotos/${b.id}`), undefined);
  for (let i = 0; i < 5; i++) await h.submitShowPhoto(fan, { showId: 'g1', photo: pic });
  await assert.rejects(h.submitShowPhoto(fan, { showId: 'g1', photo: pic }), /up to 6/);
  clock.t = NOW + 32 * 86400e3;
  await assert.rejects(h.submitShowPhoto(fan, { showId: 'g1', photo: pic }), /closed 30 days/);
});

test('hype wall: ticket holders and the host post, anyone reacts, limits', async () => {
  const { db, h, clock } = setup();
  await assert.rejects(h.postHype(fan, { showId: 's1', text: 'hi' }), /Get a ticket/);
  db.put('tickets/T1', { code: 'T1', showId: 's1', fanId: 'fan1', status: 'valid' });
  await assert.rejects(h.postHype(fan, { showId: 's1', text: '   ' }), /Write something/);
  await assert.rejects(h.postHype(fan, { showId: 's1', text: 'x'.repeat(201) }), /200 characters/);
  const a = await h.postHype(fan, { showId: 's1', text: '  Who   else is  coming? ' });
  assert.equal(db.read(`hype/${a.id}`).text, 'Who else is coming?');
  await assert.rejects(h.postHype(fan, { showId: 's1', text: 'again' }), /few seconds/);
  const host = await h.postHype(artist, { showId: 's1', text: 'See you there' });
  assert.equal(db.read(`hype/${host.id}`).host, true);
  assert.deepEqual(await h.reactHype(owner, { id: a.id, react: 'fire' }), { on: true, count: 1 });
  assert.deepEqual(await h.reactHype(owner, { id: a.id, react: 'fire' }), { on: false, count: 0 });
  await assert.rejects(h.reactHype(owner, { id: a.id, react: 'poop' }), /Pick a reaction/);
  for (let i = 0; i < 9; i++) { clock.t += 60e3; await h.postHype(fan, { showId: 's1', text: `post ${i}` }); }
  clock.t += 60e3;
  await assert.rejects(h.postHype(fan, { showId: 's1', text: 'one more' }), /up to 10/);
  clock.t = NOW + 6 * 86400e3;
  await assert.rejects(h.postHype(artist, { showId: 's1', text: 'late' }), /closed/);
});

test('meetup plans: friends only, join, chat for members, leave hands over and ends', async () => {
  const { db, h } = setup();
  const pal = { uid: 'pal1', name: 'Rae', email: 'rae@test.dev' };
  db.put('friendships/fan1_pal1', { members: ['fan1', 'pal1'], names: { fan1: 'Jay', pal1: 'Rae' }, status: 'accepted' });
  db.put('friendships/fan1_stu1', { members: ['fan1', 'stu1'], names: { fan1: 'Jay', stu1: 'Owner' }, status: 'pending' });
  await assert.rejects(h.createPlan(fan, { showId: 's1', invite: [] }), /at least one friend/);
  await assert.rejects(h.createPlan(fan, { showId: 's1', invite: ['stu1'] }), /only invite your friends/);
  const { id } = await h.createPlan(fan, { showId: 's1', invite: ['pal1'], place: '  Out   front ', meetAt: NOW + 5 * 86400e3 - 3600e3 });
  let p = db.read(`plans/${id}`);
  assert.equal(p.place, 'Out front'); assert.deepEqual(p.members, ['fan1']); assert.deepEqual(p.invited, ['pal1']); assert.equal(p.names.pal1, 'Rae');
  await assert.rejects(h.planMsg(pal, { id, text: 'hi' }), /Join the plan/);
  await assert.rejects(h.updatePlan(pal, { id, place: 'x' }), /Only Jay/);
  await assert.rejects(h.answerPlan(owner, { id, join: true }), /doesn’t exist/);
  await h.answerPlan(pal, { id, join: true });
  p = db.read(`plans/${id}`);
  assert.deepEqual(p.members, ['fan1', 'pal1']); assert.deepEqual(p.invited, []);
  await h.planMsg(pal, { id, text: 'Running late' });
  assert.equal([...db.store.keys()].filter(k => k.startsWith(`plans/${id}/msgs/`)).length, 1);
  assert.match(db.read(`plans/${id}`).lastMsg, /Rae: Running late/);
  await h.updatePlan(fan, { id, place: 'Taco place' });
  assert.equal(db.read(`plans/${id}`).place, 'Taco place');
  // the creator leaves: Rae takes over; Rae leaves: the plan and its chat are gone
  await h.answerPlan(fan, { id, join: false });
  assert.equal(db.read(`plans/${id}`).ownerId, 'pal1');
  assert.deepEqual(await h.answerPlan(pal, { id, join: false }), { ended: true });
  assert.equal(db.read(`plans/${id}`), undefined);
  assert.equal([...db.store.keys()].filter(k => k.startsWith(`plans/${id}/`)).length, 0);
});

test('venue gigs: artists apply, the venue owner answers, links point at the venue desk and page', async () => {
  const db = makeDb(), stripe = makeStripe(), sent = [];
  const push = { publicKey: 'BPK', send: async (sub, msg) => { sent.push([sub.endpoint, msg]); return 201; } };
  const h = makeHandlers({ push, db, stripe, FieldValue, appUrl: '', now: () => NOW });
  const venue = { uid: 'ven1', name: 'Marcus', email: 'm@test.dev' }, nova = { uid: 'art1', name: 'Nova', email: 'n@test.dev' };
  db.put('artists/art1', { name: 'Nova', genre: 'R&B', kind: 'artist' });
  db.put('venues/hideaway-chicago', { ownerId: 'ven1', name: 'The Hideaway', city: 'Chicago' });
  db.put('pushSubs/ven1', { subs: [{ endpoint: 'https://push.test/ven', keys: {} }] });
  db.put('pushSubs/art1', { subs: [{ endpoint: 'https://push.test/art', keys: {} }] });
  db.put('slots/g1', { hostId: 'ven1', hostKind: 'venue', venueId: 'hideaway-chicago', hostName: 'The Hideaway', title: 'Friday headliner', venue: 'The Hideaway', startsAt: NOW + 9 * 86400e3, pay: 25000, status: 'open', apps: 0 });
  await assert.rejects(h.applyOpener(venue, { slotId: 'g1' }), /own slot/);
  await h.applyOpener(nova, { slotId: 'g1', message: 'We have a live band' });
  assert.equal(db.read('slots/g1').apps, 1);
  const toVenue = sent.filter(([e]) => e.endsWith('/ven')).map(([, m]) => JSON.stringify(m)).join(' ');
  assert.match(toVenue, /applied for a gig/); assert.match(toVenue, /venue-desk\?v=hideaway-chicago&tab=gigs&slot=g1/);
  await h.answerOpener(venue, { slotId: 'g1', uid: 'art1', accept: true });
  assert.equal(db.read('slots/g1').status, 'filled');
  assert.match(sent.filter(([e]) => e.endsWith('/art')).map(([, m]) => JSON.stringify(m)).join(' '), /#\/venue\/hideaway-chicago/);
});

test('printed tickets: hosts and venues print, the door scans them once, voiding frees spots, fans can’t', async () => {
  const { db, h, stripe } = setup();
  // printing goes through a card checkout; the tickets are made when the payment comes in
  const print = async (u, data) => {
    const r = await h.printTickets(u, data);
    const ses = r.url ? stripe.calls.sessions.at(-1) : null;
    if (ses) await h.handleEvent(paid(ses));
    return { ...r, ses, ...(await h.paperOrder(u, { orderId: r.orderId })) };
  };
  db.put('shows/p1', { artistId: 'art1', artistName: 'Nova', title: 'Paper Night', venue: 'The Hideaway', city: 'Huntsville', startsAt: NOW + 86400e3, price: 1200, capacity: 8, sold: 0 });
  await assert.rejects(h.printTickets(fan, { showId: 'p1', qty: 2 }), /host, its co-hosts and the venue/);
  await assert.rejects(h.printTickets(artist, { showId: 'p1', qty: 9 }), /Only 8 spots are left/);
  const a = await print(artist, { showId: 'p1', qty: 3, label: 'Vinyl shop' });
  // the standard ticket fee (6%) on each ticket's printed price: 72 cents on $12
  assert.equal(a.fee, 216); assert.equal(a.status, 'done');
  assert.equal(a.ses._account, undefined, 'charged on Nightdrive’s own account');
  assert.deepEqual(a.ses.line_items.map(l => [l.quantity, l.price_data.unit_amount]), [[3, 72]]);
  assert.equal(a.items.length, 3);
  assert.deepEqual(a.items.map(i => i.no), [1, 2, 3]);
  const t0 = db.read(`tickets/${a.items[0].code}`);
  assert.equal(t0.type, 'paper'); assert.equal(t0.price, 1200); assert.equal(t0.fanName, 'Printed: Vinyl shop');
  assert.equal(db.read('shows/p1').sold, 3);
  // the venue's owner can print comps for a show at their venue, and sees only their own batches
  db.put('venues/the-hideaway-huntsville', { ownerId: 'ven1', name: 'The Hideaway', city: 'Huntsville' });
  const venue = { uid: 'ven1', name: 'Marcus' };
  const c = await print(venue, { showId: 'p1', qty: 2, kind: 'comp' });
  // comps print free, with no checkout
  assert.equal(c.fee, 0); assert.equal(c.ses, null); assert.equal(c.status, 'done');
  assert.deepEqual(c.items.map(i => i.no), [4, 5]);
  assert.equal(db.read(`tickets/${c.items[0].code}`).price, 0);
  assert.equal((await h.paperBatches(venue, { showId: 'p1' })).batches.length, 1);
  assert.equal((await h.paperBatches(artist, { showId: 'p1' })).batches.length, 2);
  await assert.rejects(h.voidPaper(venue, { batchId: (await h.paperBatches(artist, { showId: 'p1' })).batches.find(b => b.by === 'art1').id }), /only void tickets you printed/);
  // the door: first scan wins
  const ok = await h.checkIn(artist, { code: a.items[0].code, showId: 'p1' });
  assert.equal(ok.ok, true); assert.equal(ok.paperNo, 1);
  assert.equal((await h.checkIn(artist, { code: a.items[0].code, showId: 'p1' })).reason, 'Already checked in.');
  // void the rest of the host's batch: scanned ones stay, the others stop working and free their spots
  const bid = (await h.paperBatches(artist, { showId: 'p1' })).batches.find(b => b.by === 'art1').id;
  assert.equal((await h.voidPaper(artist, { batchId: bid })).voided, 2);
  assert.equal(db.read('shows/p1').sold, 3);
  const no = await h.checkIn(artist, { code: a.items[1].code, showId: 'p1' });
  assert.equal(no.ok, false); assert.match(no.reason, /voided \(No\. 2\)/);
  const list = await h.paperBatches(artist, { showId: 'p1' });
  const mine = list.batches.find(b => b.id === bid);
  assert.equal(mine.scanned, 1); assert.equal(mine.voided, 2);
  assert.equal((await h.voidPaper(artist, { batchId: bid })).voided, 0);
  // numbering keeps counting after voids
  const d = await print(artist, { showId: 'p1', qty: 1, kind: 'comp' });
  assert.equal(d.items[0].no, 6);
  // a cheap print still costs Stripe's 50 cent minimum (6% of $5 is 30 cents)
  const m = await print(artist, { showId: 'p1', qty: 1, face: 500 });
  assert.equal(m.fee, 50);
  assert.deepEqual(m.ses.line_items.map(l => [l.quantity, l.price_data.unit_amount]), [[1, 50]]);
  // an admin price break lowers it like it does online sales
  db.put('fees/art1', { ticketPct: 3 });
  assert.equal((await h.printTickets(artist, { showId: 'p1', qty: 2 })).fee, 72);
  await h.handleEvent({ type: 'checkout.session.expired', data: { object: stripe.calls.sessions.at(-1) } });
  // a fee set to 0 prints free: the host's, or the person printing's own
  db.put('fees/art1', { ticketPct: 0 });
  const z = await h.printTickets(artist, { showId: 'p1', qty: 1 });
  assert.equal(z.fee, 0); assert.equal(z.done, true);
  await h.voidPaper(artist, { batchId: z.orderId });
  db.store.delete('fees/art1');
  db.put('fees/ven1', { ticketPct: 0 });
  assert.equal((await h.paperBatches(venue, { showId: 'p1' })).show.printPct, 0);
  const zv = await h.printTickets(venue, { showId: 'p1', qty: 1 });
  assert.equal(zv.fee, 0);
  await h.voidPaper(venue, { batchId: zv.orderId });
  db.store.delete('fees/ven1');
  assert.equal((await h.paperBatches(venue, { showId: 'p1' })).show.printPct, 6);
  // the same payment arriving twice doesn't make tickets twice
  await h.handleEvent(paid(a.ses));
  assert.equal(db.read('shows/p1').paper, 5);
  // paid but nothing made until the payment lands; an abandoned checkout makes nothing
  const before = db.read('shows/p1').sold;
  const e = await h.printTickets(artist, { showId: 'p1', qty: 2 });
  assert.equal((await h.paperOrder(artist, { orderId: e.orderId })).status, 'pending');
  await h.handleEvent({ type: 'checkout.session.expired', data: { object: stripe.calls.sessions.at(-1) } });
  assert.equal((await h.paperOrder(artist, { orderId: e.orderId })).status, 'expired');
  assert.equal(db.read('shows/p1').sold, before);
  await assert.rejects(h.paperOrder(fan, { orderId: e.orderId }), /doesn’t exist/);
  // the show fills up while someone is paying: their money goes back
  const f = await h.printTickets(artist, { showId: 'p1', qty: 2 });
  db.put('shows/p1', { ...db.read('shows/p1'), sold: 8 });
  await h.handleEvent(paid(stripe.calls.sessions.at(-1)));
  const fo = await h.paperOrder(artist, { orderId: f.orderId });
  assert.equal(fo.status, 'refunded'); assert.match(fo.reason, /filled up/);
  assert.equal(stripe.calls.refunds.at(-1).payment_intent, 'pi_' + stripe.calls.sessions.at(-1).id);
  // print fees go in the site earnings ledger, less Stripe's cut
  const led = Object.entries(Object.values(Object.fromEntries([...db.store].filter(([k]) => k.startsWith('siteFees/'))))[0].fees).filter(([k]) => k.startsWith('print_'));
  assert.equal(led.length, 2);
  assert.ok(led.every(([, x]) => x.k === 'print' && x.a > 0 && x.a < 216));
});

test('sales tax: the seller’s rate is added at checkout, kept out of the fee and the ticket price, and collected at the door', async () => {
  const { db, stripe, h } = setup();
  db.put('artists/art1', { name: 'Nova', tax: { tickets: 9, merch: 7.5 } });
  // online tickets: $15 x 2 + 9% tax ($1.35 each)
  const r = await h.checkout(fan, { kind: 'ticket', showId: 's1', qty: 2 });
  assert.equal(r.tax, 270);
  const s = stripe.calls.sessions.at(-1);
  assert.deepEqual(s.line_items.map(l => [l.quantity, l.price_data.unit_amount, l.price_data.product_data.name]).at(-1), [1, 270, 'Sales tax (9%)']);
  // Nightdrive's fee (6%) is on the $30, not the tax
  assert.equal(s.payment_intent_data.application_fee_amount, 180);
  await h.handleEvent(paid(s));
  const tk = Object.values(Object.fromEntries([...db.store].filter(([k]) => k.startsWith('tickets/')))).find(t => t.showId === 's1');
  assert.equal(tk.price, 1500); assert.equal(tk.tax, 135); assert.equal(tk.taxPct, 9);
  assert.equal(db.read('shows/s1').gross, 3000);
  // no rate, no tax line
  db.put('artists/art1', { name: 'Nova' });
  await h.checkout(fan, { kind: 'ticket', showId: 's1', qty: 1 });
  assert.equal(stripe.calls.sessions.at(-1).line_items.length, 1);
  db.put('artists/art1', { name: 'Nova', tax: { tickets: 9, merch: 7.5 } });
  // merch: 7.5% on the order
  db.put('merch/m1', { artistId: 'art1', name: 'Tee', price: 2500, stock: 5 });
  const m = await h.checkout(fan, { kind: 'merch', items: [{ merchId: 'm1', qty: 2 }] });
  const ms = stripe.calls.sessions.at(-1);
  assert.equal(m.tax, 375); assert.equal(db.read(`orders/${m.orderId}`).tax, 375);
  assert.equal(ms.line_items.at(-1).price_data.unit_amount, 375);
  assert.equal(ms.payment_intent_data.application_fee_amount, 250);
  // the door: a reservation owes price + tax; cash and card walk-ups add it too
  db.put('shows/d1', { artistId: 'art1', artistName: 'Nova', title: 'Door', venue: 'Hall', startsAt: NOW + 3600e3, price: 1000, doorPrice: 2000, payAtDoor: true, capacity: 10, sold: 0 });
  const res = await h.checkout(fan, { kind: 'ticket', showId: 'd1', qty: 1, payAtDoor: true });
  assert.equal(res.dueTax, 180);
  const ask = await h.checkIn(artist, { code: res.codes[0], showId: 'd1' });
  assert.equal(ask.due, 2180); assert.match(ask.reason, /\$21\.80 \(\$20 \+ \$1\.80 tax\)/);
  assert.equal((await h.doorList(artist, { showId: 'd1' })).tickets[0].due, 2180);
  await h.checkIn(artist, { code: res.codes[0], showId: 'd1', collect: 'cash' });
  assert.equal(db.read(`tickets/${res.codes[0]}`).tax, 180);
  const w = await h.doorSale(artist, { showId: 'd1', qty: 2, method: 'cash' });
  assert.equal(w.total, 4360); assert.equal(w.tax, 360);
  assert.equal(db.read(`tickets/${w.codes[0]}`).tax, 180);
  const wc = await h.doorSale(artist, { showId: 'd1', qty: 1, method: 'card' });
  assert.equal(wc.total, 2180);
  const ds = stripe.calls.sessions.at(-1);
  assert.equal(ds.payment_intent_data.application_fee_amount, 120);
  await h.handleEvent(paid(ds));
  const walk = Object.values(Object.fromEntries([...db.store].filter(([k]) => k.startsWith('tickets/')))).find(t => t.showId === 'd1' && t.paidMethod === 'card');
  assert.equal(walk.price, 2000); assert.equal(walk.tax, 180);
  // a group-hosted show uses the group's rate
  db.put('groups/rmp', { name: 'RMP', tax: { tickets: 4 }, payoutsReady: true });
  db.put('payouts/group_rmp', { stripeAccountId: 'acct_rmp', ready: true });
  db.put('shows/g1', { artistId: 'art1', artistName: 'Nova', hostGroup: 'rmp', hostName: 'RMP', title: 'G', venue: 'Hall', startsAt: NOW + 86400e3, price: 1000, capacity: 10, sold: 0 });
  const g = await h.checkout(fan, { kind: 'ticket', showId: 'g1', qty: 1 });
  assert.equal(g.tax, 40);
  assert.equal(stripe.calls.sessions.at(-1)._account, 'acct_rmp');
});

test('sales tax report: tax by month for an artist or a group, paid sales only', async () => {
  const { db, stripe, h } = setup();
  db.put('artists/art1', { name: 'Nova', tax: { tickets: 9, merch: 7.5 } });
  await h.checkout(fan, { kind: 'ticket', showId: 's1', qty: 2 });
  await h.handleEvent(paid(stripe.calls.sessions.at(-1)));
  db.put('merch/m1', { artistId: 'art1', name: 'Tee', price: 2500, stock: 5 });
  await h.checkout(fan, { kind: 'merch', items: [{ merchId: 'm1', qty: 2 }] });
  await h.handleEvent(paid(stripe.calls.sessions.at(-1)));
  // an unpaid merch checkout doesn't count
  await h.checkout(fan, { kind: 'merch', items: [{ merchId: 'm1', qty: 1 }] });
  db.put('shows/d1', { artistId: 'art1', artistName: 'Nova', title: 'Door', venue: 'Hall', startsAt: NOW + 3600e3, price: 1000, doorPrice: 2000, capacity: 10, sold: 0 });
  await h.doorSale(artist, { showId: 'd1', qty: 1, method: 'cash' });
  // (the test database stamps records with the real clock)
  const when = new Date(Date.now());
  const r = await h.taxReport(artist, { year: when.getFullYear() });
  const m = r.months[when.getMonth()];
  assert.deepEqual(m.tickets, { taxed: 5000, untaxed: 0, tax: 450, taxCard: 270, taxCash: 180, n: 3 });
  assert.deepEqual(m.merch, { taxed: 5000, untaxed: 0, tax: 375, n: 1 });
  assert.deepEqual(r.rates, { tickets: 9, merch: 7.5 });
  // other months are empty; fans can't see a report; groups need an admin
  assert.equal(r.months.reduce((a, x) => a + x.tickets.tax + x.merch.tax, 0), 825);
  await assert.rejects(h.taxReport(fan, { year: when.getFullYear() }), /Only artists/);
  db.put('groups/rmp', { name: 'RMP', admins: ['art1'], tax: { tickets: 4 } });
  assert.equal((await h.taxReport(artist, { groupId: 'rmp', year: when.getFullYear() })).rates.tickets, 4);
  await assert.rejects(h.taxReport(fan, { groupId: 'rmp' }), /admins/);
});

test('reschedule: tickets move with the show, holders are told, and can get a refund until the deadline', async () => {
  const { db, stripe, h } = setup();
  db.put('artists/art1', { name: 'Nova', tax: { tickets: 10 } });
  await h.checkout(fan, { kind: 'ticket', showId: 's1', qty: 2 });
  await h.handleEvent(paid(stripe.calls.sessions.at(-1)));
  const codes = Object.values(Object.fromEntries([...db.store].filter(([k]) => k.startsWith('tickets/')))).filter(t => t.showId === 's1').map(t => t.code);
  await assert.rejects(h.refundMoved(fan, { code: codes[0] }), /hasn’t been moved/);
  await assert.rejects(h.rescheduleShow(fan, { showId: 's1', startsAt: NOW + 9 * 86400e3 }), /Only the show’s host/);
  await assert.rejects(h.rescheduleShow(artist, { showId: 's1', startsAt: NOW - 1000 }), /at least an hour/);
  const newAt = NOW + 9 * 86400e3;
  const r = await h.rescheduleShow(artist, { showId: 's1', startsAt: newAt, note: 'Venue flooded.' });
  assert.equal(r.told, 1);
  assert.equal(r.refundUntil, Math.min(NOW + 14 * 86400e3, newAt - 3600e3));
  const sh = db.read('shows/s1');
  assert.equal(Number(new Date(sh.startsAt)), newAt);
  assert.equal(sh.rescheduleNote, 'Venue flooded.');
  assert.equal(Number(new Date(db.read(`tickets/${codes[0]}`).startsAt)), newAt);
  // one ticket refunded: its price and tax, from the seller's account, the spot opens up
  const rf = await h.refundMoved(fan, { code: codes[0] });
  assert.equal(rf.refunded, 1650);
  const re = stripe.calls.refunds.at(-1);
  assert.equal(re.amount, 1650); assert.equal(re._account, 'acct_art');
  assert.equal(db.read(`tickets/${codes[0]}`).status, 'refunded');
  assert.equal(db.read('shows/s1').sold, 1);
  assert.equal(db.read('shows/s1').gross, 1500);
  await assert.rejects(h.refundMoved(fan, { code: codes[0] }), /already refunded/);
  await assert.rejects(h.refundMoved({ uid: 'x', name: 'X' }, { code: codes[1] }), /isn’t your ticket/);
  // after the deadline, no more
  db.put('shows/s1', { ...db.read('shows/s1'), refundUntil: NOW - 1 });
  await assert.rejects(h.refundMoved(fan, { code: codes[1] }), /closed/);
});

test('merch at the door: the door team sells the host’s merch for cash or card, with stock and tax', async () => {
  const { db, stripe, h } = setup();
  db.put('artists/art1', { name: 'Nova', tax: { merch: 10 } });
  db.put('merch/m1', { artistId: 'art1', name: 'Tee', price: 2500, sizes: ['M'], stock: 3 });
  db.put('merch/m2', { artistId: 'other', name: 'Hat', price: 2000 });
  await assert.rejects(h.doorMerch(fan, { showId: 's1', items: [{ merchId: 'm1', qty: 1, size: 'M' }], method: 'cash' }), /door team/);
  await assert.rejects(h.doorMerch(artist, { showId: 's1', items: [{ merchId: 'm2', qty: 1 }], method: 'cash' }), /host’s merch/);
  // cash: recorded and stock taken at once, tax on top
  const c = await h.doorMerch(artist, { showId: 's1', items: [{ merchId: 'm1', qty: 2, size: 'M' }], method: 'cash' });
  assert.equal(c.total, 5500); assert.equal(c.tax, 500);
  const o = db.read(`orders/${c.orderId}`);
  assert.equal(o.status, 'handed'); assert.equal(o.door, true); assert.equal(o.showId, 's1'); assert.equal(o.paidMethod, 'cash');
  assert.equal(db.read('merch/m1').stock, 1);
  await assert.rejects(h.doorMerch(artist, { showId: 's1', items: [{ merchId: 'm1', qty: 2, size: 'M' }], method: 'cash' }), /Only 1/);
  // card: a Checkout on the seller's account; paid -> handed over, not shipped
  const k = await h.doorMerch(artist, { showId: 's1', items: [{ merchId: 'm1', qty: 1, size: 'M' }], method: 'card' });
  const ses = stripe.calls.sessions.at(-1);
  assert.equal(ses._account, 'acct_art'); assert.equal(ses.shipping_address_collection, undefined);
  assert.equal(ses.payment_intent_data.application_fee_amount, 125);
  assert.equal((await h.doorMerchStatus(artist, { showId: 's1', orderId: k.orderId })).paid, false);
  await h.handleEvent(paid(ses));
  assert.equal((await h.doorMerchStatus(artist, { showId: 's1', orderId: k.orderId })).paid, true);
  assert.equal(db.read(`orders/${k.orderId}`).status, 'handed');
  assert.equal(db.read('merch/m1').stock, 0);
  // both count in the tax report
  const when = new Date(Date.now());
  assert.equal((await h.taxReport(artist, { year: when.getFullYear() })).months[when.getMonth()].merch.tax, 750);
});

test('passes: one price for several shows, a ticket at each, one code that checks in once per show', async () => {
  const { db, stripe, h } = setup();
  db.put('artists/art1', { name: 'Nova', tax: { tickets: 10 } });
  db.put('shows/s2', { artistId: 'art1', artistName: 'Nova', title: 'Two', venue: 'Hall', startsAt: NOW + 9 * 86400e3, price: 2000, capacity: 50, sold: 0 });
  db.put('shows/x', { artistId: 'other', title: 'Not mine', venue: 'Hall', startsAt: NOW + 9 * 86400e3, price: 2000 });
  await assert.rejects(h.savePass(fan, { name: 'P', price: 3000, showIds: ['s1', 's2'] }), /Only artists/);
  await assert.rejects(h.savePass(artist, { name: 'P', price: 3000, showIds: ['s1'] }), /Pick 2/);
  await assert.rejects(h.savePass(artist, { name: 'P', price: 3000, showIds: ['s1', 'x'] }), /your own shows/);
  const { id } = await h.savePass(artist, { name: 'Spring run', price: 3001, showIds: ['s2', 's1'], qty: 10 });
  const pass = db.read(`passes/${id}`);
  assert.deepEqual(pass.showIds, ['s1', 's2']); assert.equal(pass.separate, 3500);
  // buy 1: Checkout on the seller's account, the ticket fee on the pass price, tax on top
  const r = await h.passCheckout(fan, { passId: id, qty: 1 });
  assert.equal(r.tax, 300);
  const ses = stripe.calls.sessions.at(-1);
  assert.equal(ses._account, 'acct_art'); assert.equal(ses.payment_intent_data.application_fee_amount, 180);
  await h.handleEvent(paid(ses));
  await h.handleEvent(paid(ses, {}));
  const mine = await h.myPasses(fan);
  assert.equal(mine.length, 1); assert.equal(mine[0].shows.length, 2);
  const code = mine[0].code;
  assert.equal(db.read('shows/s1').sold, 1); assert.equal(db.read('shows/s2').sold, 1);
  assert.equal(db.read('shows/s1').gross + db.read('shows/s2').gross, 3001);
  assert.equal(db.read(`passes/${id}`).sold, 1);
  // the pass code checks in once at each show
  const a1 = await h.checkIn(artist, { code, showId: 's1' });
  assert.equal(a1.ok, true); assert.equal(a1.pass, 'Spring run');
  assert.equal((await h.checkIn(artist, { code, showId: 's1' })).reason, 'Already checked in.');
  assert.equal((await h.checkIn(artist, { code, showId: 's2' })).ok, true);
  db.put('shows/s9', { artistId: 'art1', artistName: 'Nova', title: 'Nine', venue: 'Hall', startsAt: NOW + 9 * 86400e3, price: 1000 });
  assert.match((await h.checkIn(artist, { code, showId: 's9' })).reason, /isn’t for this show/);
  // the door's offline list has the pass code too
  assert.ok((await h.doorList(artist, { showId: 's1' })).tickets.some(t => t.code === code));
  // tickets on a pass can't be sent alone
  const tk = Object.values(Object.fromEntries([...db.store].filter(([k]) => k.startsWith('tickets/')))).find(t => t.passCode === code && t.showId === 's2');
  await assert.rejects(h.transferTicket(fan, { code: tk.code }), /can’t be sent one at a time/);
  // a second pass, then one show is cancelled: only that show's share comes back
  await h.passCheckout(fan, { passId: id, qty: 1 });
  await h.handleEvent(paid(stripe.calls.sessions.at(-1)));
  const before = stripe.calls.refunds.length;
  await h.cancelShow(artist, { showId: 's2' });
  const rf = stripe.calls.refunds.slice(before);
  assert.equal(rf.length, 2);
  assert.ok(rf.every(x => x.amount === 1501 + 150));
  // a full show refunds the whole pass
  db.put('shows/s3', { artistId: 'art1', artistName: 'Nova', title: 'Three', venue: 'Hall', startsAt: NOW + 9 * 86400e3, price: 1000, capacity: 1, sold: 0 });
  const p2 = await h.savePass(artist, { name: 'Two more', price: 1500, showIds: ['s1', 's3'] });
  await h.passCheckout(fan, { passId: p2.id, qty: 1 });
  const s3 = stripe.calls.sessions.at(-1);
  db.put('shows/s3', { ...db.read('shows/s3'), sold: 1 });
  await h.handleEvent(paid(s3));
  assert.equal(stripe.calls.refunds.at(-1).payment_intent, 'pi_' + s3.id);
  assert.equal(stripe.calls.refunds.at(-1).amount, undefined);
});

test('tables: a fan books a whole table for their party, held while paying, one ticket each', async () => {
  const { db, stripe, h } = setup();
  db.put('artists/art1', { name: 'Nova', tax: { tickets: 10 } });
  db.put('shows/t1', { artistId: 'art1', artistName: 'Nova', title: 'Tables', venue: 'Club', startsAt: NOW + 5 * 86400e3, price: 1500, capacity: 20, sold: 0,
    tables: [{ id: 'b1', name: 'Booth 1', seats: 6, price: 30000, min: 50000, x: 20, y: 40 }, { id: 'b2', name: 'Table 2', seats: 2, price: 0, x: 60, y: 40 }] });
  await assert.rejects(h.tableCheckout(fan, { showId: 't1', tableId: 'b1', party: 7 }), /seats up to 6/);
  const r = await h.tableCheckout(fan, { showId: 't1', tableId: 'b1', party: 4 });
  assert.equal(r.tax, 3000);
  const ses = stripe.calls.sessions.at(-1);
  assert.equal(ses.payment_intent_data.application_fee_amount, 1800);
  // held for the first fan while they pay
  await assert.rejects(h.tableCheckout({ uid: 'fan2', name: 'Bo', email: 'b@t.dev' }, { showId: 't1', tableId: 'b1', party: 2 }), /booking Booth 1 right now/);
  await h.handleEvent(paid(ses));
  const sh = db.read('shows/t1');
  assert.equal(sh.sold, 4); assert.equal(sh.gross, 30000); assert.equal(sh.tablesTaken.b1, true);
  const tks = Object.values(Object.fromEntries([...db.store].filter(([k]) => k.startsWith('tickets/')))).filter(t => t.showId === 't1');
  assert.equal(tks.length, 4); assert.equal(tks.reduce((a, t) => a + t.price, 0), 30000); assert.equal(tks.reduce((a, t) => a + t.tax, 0), 3000);
  assert.ok(tks.every(t => t.tableName === 'Booth 1'));
  // the door shows the table; the host sees the booking
  assert.equal((await h.checkIn(artist, { code: tks[0].code, showId: 't1' })).table, 'Booth 1');
  assert.deepEqual((await h.tableList(artist, { showId: 't1' })).map(b => [b.tableName, b.party]), [['Booth 1', 4]]);
  await assert.rejects(h.tableList(fan, { showId: 't1' }), /Only the show’s host/);
  await assert.rejects(h.tableCheckout(fan, { showId: 't1', tableId: 'b1', party: 2 }), /already booked/);
  // a free table books at once
  const f = await h.tableCheckout(fan, { showId: 't1', tableId: 'b2', party: 2 });
  assert.equal(f.free, true); assert.equal(f.codes.length, 2);
  // an abandoned checkout lets the table go
  db.put('shows/t1', { ...db.read('shows/t1'), tables: [...db.read('shows/t1').tables, { id: 'b3', name: 'Booth 3', seats: 4, price: 10000 }] });
  await h.tableCheckout(fan, { showId: 't1', tableId: 'b3', party: 2 });
  await h.handleEvent({ type: 'checkout.session.expired', data: { object: stripe.calls.sessions.at(-1) } });
  assert.equal(db.read('tableBookings/t1_b3'), undefined);
  // two payments for one table: the second is refunded
  await h.tableCheckout(fan, { showId: 't1', tableId: 'b3', party: 2 });
  const s1 = stripe.calls.sessions.at(-1);
  db.put('tableBookings/t1_b3', { ...db.read('tableBookings/t1_b3'), holdUntil: NOW - 1 });
  await h.tableCheckout({ uid: 'fan2', name: 'Bo', email: 'b@t.dev' }, { showId: 't1', tableId: 'b3', party: 2 });
  const s2 = stripe.calls.sessions.at(-1);
  await h.handleEvent(paid(s2));
  await h.handleEvent(paid(s1));
  assert.equal(db.read('tableBookings/t1_b3').uid, 'fan2');
  assert.equal(stripe.calls.refunds.at(-1).payment_intent, 'pi_' + s1.id);
});
test('price steps: the price rises as tickets sell, for shows with one price', () => {
  const show = { price: 1000, capacity: 200, sold: 0, startsAt: Date.now() + 86400e3, priceSteps: [{ after: 100, price: 2000 }, { after: 50, price: 1500 }] };
  const ga = L.findTier(show);
  assert.equal(L.ticketQuote(show, 2).unit, 1000);
  assert.deepEqual(L.nextStep(show, ga), { price: 1500, left: 50, at: 50 });
  assert.equal(L.ticketQuote({ ...show, sold: 50 }, 1).unit, 1500);
  assert.equal(L.ticketQuote({ ...show, sold: 120 }, 1).unit, 2000);
  assert.equal(L.nextStep({ ...show, sold: 120 }, ga), null);
  // an early bird price still comes first; shows with ticket types ignore steps
  assert.equal(L.ticketQuote({ ...show, sold: 60, earlyPrice: 800, earlyQty: 100 }, 1).unit, 800);
  assert.deepEqual(L.stepsOf({ ...show, tiers: [{ id: 'a', name: 'A', price: 500 }] }), []);
});

test('group deals: buy enough in one order and each ticket costs less; not with a promo code', () => {
  const show = { price: 2000, startsAt: Date.now() + 86400e3, groupDeal: { qty: 4, pct: 10 } };
  assert.equal(L.ticketQuote(show, 3).unit, 2000);
  const q = L.ticketQuote(show, 4);
  assert.equal(q.unit, 1800); assert.equal(q.deal, true); assert.equal(q.listUnit, 2000);
  assert.equal(L.ticketQuote(show, 4, Date.now(), false, '', { code: 'X', type: 'pct', amount: 25 }).unit, 1500);
  assert.equal(L.ticketQuote(show, 4, Date.now(), true).unit, 2000);
  assert.equal(L.dealOf({ groupDeal: { qty: 1, pct: 10 } }), null);
  assert.equal(L.dealOf({ groupDeal: { qty: 4, pct: 80 } }), null);
});

test('private shows: a password gates tickets for everyone but the host', async () => {
  const { db, h } = setup();
  db.put('shows/p9', { artistId: 'art1', artistName: 'Nova', title: 'Secret', venue: 'Loft', startsAt: NOW + 5 * 86400e3, price: 0, capacity: 30, sold: 0, private: true, locked: true });
  db.put('showSecrets/p9', { artistId: 'art1', password: 'Moonlight' });
  await assert.rejects(h.checkout(fan, { kind: 'ticket', showId: 'p9', qty: 1 }), /Enter the password/);
  await assert.rejects(h.checkout(fan, { kind: 'ticket', showId: 'p9', qty: 1, password: 'nope' }), /isn’t right/);
  const ok = await h.checkout(fan, { kind: 'ticket', showId: 'p9', qty: 1, password: ' moonlight ' });
  assert.ok(ok.codes?.length || ok.free);
  // unlisted without a password: anyone with the link
  db.put('shows/p8', { artistId: 'art1', artistName: 'Nova', title: 'Unlisted', venue: 'Loft', startsAt: NOW + 5 * 86400e3, price: 0, capacity: 30, sold: 0, private: true });
  const r = await h.checkout(fan, { kind: 'ticket', showId: 'p8', qty: 1 });
  assert.ok(r.codes?.length || r.free);
});

test('day sheet: the host writes it, the lineup and team read it and get told, others can’t', async () => {
  const { db, h } = setup();
  db.put('lineup/s1_a-kilo', { showId: 's1', artistId: 'a-kilo', artistName: 'Kilo', status: 'accepted' });
  db.put('lineup/s1_a-maybe', { showId: 's1', artistId: 'a-maybe', artistName: 'Maybe', status: 'invited' });
  const kilo = { uid: 'a-kilo', name: 'Kilo' };
  await assert.rejects(h.saveDaySheet(kilo, { showId: 's1' }), /Only the host/);
  const r = await h.saveDaySheet(artist, { showId: 's1', tell: true,
    schedule: [{ at: NOW + 7200e3, what: 'Doors' }, { at: NOW + 3600e3, what: 'Load-in' }, { at: 0, what: 'skip' }],
    contacts: [{ role: 'Sound', name: 'Ray', phone: '555-0100' }], notes: { parking: 'Lot behind the venue', wifi: 'NovaNet / pass123' } });
  assert.equal(r.told, 1);
  const d = await h.daySheet(kilo, { showId: 's1' });
  assert.deepEqual(d.sheet.schedule.map(x => x.what), ['Load-in', 'Doors']);
  assert.equal(d.sheet.notes.parking, 'Lot behind the venue');
  assert.deepEqual(d.lineup.map(x => x.name), ['Kilo']);
  await assert.rejects(h.daySheet({ uid: 'a-maybe', name: 'M' }, { showId: 's1' }), /for the host, the lineup/);
  await assert.rejects(h.daySheet(fan, { showId: 's1' }), /for the host, the lineup/);
});

test('where buyers came from: the source rides along onto the tickets', async () => {
  const { db, stripe, h } = setup();
  await h.checkout(fan, { kind: 'ticket', showId: 's1', qty: 2, src: 'instagram' });
  const ses = stripe.calls.sessions.at(-1);
  assert.equal(ses.metadata.src, 'instagram');
  await h.handleEvent(paid(ses));
  const tks = Object.values(Object.fromEntries([...db.store].filter(([k]) => k.startsWith('tickets/')))).filter(t => t.showId === 's1');
  assert.ok(tks.length === 2 && tks.every(t => t.src === 'instagram'));
  // unknown values are dropped
  await h.checkout(fan, { kind: 'ticket', showId: 's1', qty: 1, src: '<script>' });
  assert.equal(stripe.calls.sessions.at(-1).metadata.src, undefined);
  assert.equal(L.sourceFrom('', 'https://l.instagram.com/x'), 'instagram');
  assert.equal(L.sourceFrom('fb'), 'facebook');
});

test('ID check: reads age and expiry from a license barcode', async () => {
  const { parseLicense, verdictFor } = await import('../../public/js/idcheck.js');
  // a made-up Alabama license in the AAMVA format (US dates are MMDDYYYY)
  const us = '@\n\x1e\rANSI 636033090002DL00410278ZA03190012DLDAQ1234567\nDCSRIVERS\nDACMORGAN\nDBB07142004\nDBA07142030\nDAJAL\nDCF0\n';
  const id = parseLicense(us);
  assert.equal(id.first, 'Morgan'); assert.equal(id.last, 'Rivers'); assert.equal(id.state, 'AL');
  const on = new Date(2026, 11, 15);
  assert.deepEqual([verdictFor(id, 21, on).ok, verdictFor(id, 21, on).age], [true, 22]);
  const young = parseLicense(us.replace('DBB07142004', 'DBB01022006'));
  const v = verdictFor(young, 21, on);
  assert.equal(v.ok, false); assert.equal(v.age, 20); assert.equal(v.turnsOn.getFullYear(), 2027);
  assert.equal(verdictFor(parseLicense(us.replace('DBA07142030', 'DBA01012025')), 21, on).expired, true);
  // Canadian cards put the year first
  const ca = '@\n\x1e\rANSI 636028090002DL00410278DLDAQX\nDCSTREMBLAY\nDACANNE\nDBB19990305\nDBA20280305\nDAJON\n';
  assert.equal(parseLicense(ca).dob.getFullYear(), 1999);
  assert.equal(parseLicense('just a QR code'), null);
});

test('gift credit: split, lots, codes', () => {
  assert.deepEqual(L.creditSplit(3000, 5000), { credit: 3000, card: 0 });
  assert.deepEqual(L.creditSplit(5000, 2000), { credit: 2000, card: 3000 });
  assert.deepEqual(L.creditSplit(1000, 990), { credit: 950, card: 50 }); // a card can't be charged under 50¢
  assert.deepEqual(L.creditSplit(40, 30), { credit: 0, card: 40 });
  assert.deepEqual(L.takeCredit([{ gift: 'A', charge: 'ch1', left: 500 }, { gift: 'B', charge: 'ch2', left: 900 }], 700),
    { lots: [{ gift: 'B', charge: 'ch2', left: 700 }], used: [{ gift: 'A', charge: 'ch1', amount: 500 }, { gift: 'B', charge: 'ch2', amount: 200 }] });
  assert.equal(L.takeCredit([{ left: 100 }], 200), null);
  assert.equal(L.cleanGiftCode('nd abcd efgh jkm2'), 'ND-ABCD-EFGH-JKM2');
  assert.equal(L.cleanGiftCode('ND-ABCD'), '');
  assert.match(L.giftCode(), /^ND-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.ok(L.giftAmountOk(2500) && !L.giftAmountOk(2550) && !L.giftAmountOk(400) && !L.giftAmountOk(60000));
});

test('gift cards: buy, redeem, spend on tickets anywhere, refunds come back as credit, sellers get paid', async () => {
  const { db, stripe, h } = setup();
  db.put('admins/stu1', { name: 'Owner' });
  db.put('shows/s2', { artistId: 'art1', artistName: 'Nova', title: 'Big Night', venue: 'Hall', startsAt: NOW + 9 * 86400e3, price: 5000, capacity: 10, sold: 0 });
  // off until an admin turns them on
  await assert.rejects(h.giftCardCheckout(owner, { amount: 5000 }), /aren’t on sale/);
  await assert.rejects(h.setGiftCards(fan, { on: true }), /admins/);
  await h.setGiftCards(owner, { on: true });
  await assert.rejects(h.giftCardCheckout(owner, { amount: 5050 }), /whole dollars/);
  await h.giftCardCheckout(owner, { amount: 5000, toName: 'Jay', note: 'Happy birthday' });
  const gs = stripe.calls.sessions.at(-1);
  assert.equal(gs._account, undefined); // Nightdrive's own account
  await h.handleEvent(paid(gs));
  const code = gs.metadata.code, card = db.read(`giftCards/${code}`);
  assert.equal(card.status, 'paid'); assert.equal(card.charge, 'ch_pi_' + gs.id);
  assert.equal((await h.myCredit(owner)).bought[0].code, code);
  // the friend adds it; it works once
  await assert.rejects(h.redeemGift(fan, { code: 'ND-AAAA-BBBB-CCCC' }), /doesn’t match/);
  const r = await h.redeemGift(fan, { code: code.toLowerCase().replace(/-/g, ' ') });
  assert.equal(r.added, 5000); assert.equal(r.balance, 5000);
  await assert.rejects(h.redeemGift(fan, { code }), /already added/);
  await assert.rejects(h.redeemGift(artist, { code }), /already used/);

  // credit covers it all: no card, tickets right away, the seller is paid less Nightdrive's 6%
  const all = await h.checkout(fan, { kind: 'ticket', showId: 's1', qty: 2, useCredit: true });
  assert.equal(all.codes.length, 2); assert.equal(all.credit, 3000);
  assert.equal((await h.myCredit(fan)).balance, 2000);
  let tr = stripe.calls.transfers.at(-1);
  assert.equal(tr.amount, 3000 - 180); assert.equal(tr.destination, 'acct_art'); assert.equal(tr.source_transaction, card.charge);
  const sp1 = db.read(`tickets/${all.codes[0]}`).creditSpend;
  assert.equal(db.read(`creditSpends/${sp1}`).status, 'sent');
  assert.equal(db.read(`tickets/${all.codes[0]}`).price, 1500);

  // credit covers part: the rest goes on a card, with the fee on that part only
  await h.checkout(fan, { kind: 'ticket', showId: 's2', qty: 1, useCredit: true });
  const ps = stripe.calls.sessions.at(-1);
  assert.equal(ps.line_items[0].price_data.unit_amount, 3000); assert.equal(ps.payment_intent_data.application_fee_amount, 180); assert.equal(ps._account, 'acct_art');
  assert.equal((await h.myCredit(fan)).balance, 0);
  await h.handleEvent(paid(ps));
  const t2 = [...db.store.entries()].find(([p, t]) => p.startsWith('tickets/') && t.showId === 's2')[1];
  assert.equal(t2.price, 5000); assert.equal(stripe.calls.transfers.at(-1).amount, 2000 - 120);

  // the show is cancelled: credit comes back, the seller's share is taken back, Nightdrive's fee is refunded
  await h.cancelShow(artist, { showId: 's1' });
  assert.equal((await h.myCredit(fan)).balance, 3000);
  assert.equal(stripe.calls.reversals.reduce((a, x) => a + x.amount, 0), 2820);
  const fees = Object.values(db.read(`siteFees/${new Date(NOW).toISOString().slice(0, 7)}`).fees).find(e => e.k === 'credit' && e.a === 180);
  assert.equal(fees.r, 180);

  // a checkout that's abandoned gives the credit back
  await h.checkout(fan, { kind: 'ticket', showId: 's2', qty: 1, useCredit: true });
  assert.equal((await h.myCredit(fan)).balance, 0);
  await h.handleEvent({ type: 'checkout.session.expired', data: { object: { id: stripe.calls.sessions.at(-1).id, metadata: stripe.calls.sessions.at(-1).metadata } } });
  assert.equal((await h.myCredit(fan)).balance, 3000);

  // refunded credit has no card charge behind it; if the site's balance is short, the payment waits and is tried again
  stripe.balanceNow.strict = true; stripe.balanceNow.available[0].amount = 0;
  await h.checkout(fan, { kind: 'ticket', showId: 's2', qty: 1, useCredit: true });
  await h.handleEvent(paid(stripe.calls.sessions.at(-1)));
  let adm = await h.giftAdmin(owner);
  assert.equal(adm.waiting.length, 1); assert.equal(adm.waiting[0].owed, 3000 - 180); assert.equal(adm.sold, 5000);
  stripe.balanceNow.available[0].amount = 100000;
  adm = await h.retryCredit(owner);
  assert.equal(adm.waiting.length, 0); assert.equal(stripe.calls.transfers.at(-1).amount, 2820);
});

test('ticket designs: hosts style their show’s tickets', async () => {
  const { db, h } = setup();
  assert.deepEqual(L.cleanLook({ style: 'neon', c1: '#ABCDEF', c2: 'red', fade: 200 }), { style: 'neon', c1: '#abcdef', c2: '#ff4fa3', photo: '', fade: 90 });
  assert.throws(() => L.cleanLook({ style: 'disco' }), /style/);
  assert.throws(() => L.cleanLook({ style: 'paper', photo: 'javascript:alert(1)' }), /photo/);
  assert.throws(() => L.cleanLook({ style: 'paper', photo: 'https://x.test/a.jpg");background:url(' }), /photo/);
  await assert.rejects(h.saveTicketLook(fan, { showId: 's1', look: { style: 'neon' } }), /host/);
  const r = await h.saveTicketLook(artist, { showId: 's1', look: { style: 'holo', photo: 'data:image/jpeg;base64,AAAA', fade: 40 } });
  assert.equal(r.style, 'holo'); assert.equal(db.read('ticketLooks/s1').photo, 'data:image/jpeg;base64,AAAA');
  await h.saveTicketLook(artist, { showId: 's1', look: null });
  assert.equal(db.read('ticketLooks/s1'), undefined);
});

test('admin gift cards: make a batch to give away or sell in person, spend one, cancel one', async () => {
  const { db, stripe, h } = setup();
  db.put('admins/stu1', { name: 'Owner' });
  await assert.rejects(h.makeGiftCards(fan, { amount: 2500, qty: 2 }), /admins/);
  await assert.rejects(h.makeGiftCards(owner, { amount: 2500, qty: 0 }), /1 to 100/);
  await assert.rejects(h.makeGiftCards(owner, { amount: 2500, kind: 'sold', soldFor: 3000 }), /more than/);
  const b = await h.makeGiftCards(owner, { amount: 2500, qty: 3, kind: 'sold', soldFor: 2000, method: 'cash', label: 'Holiday market' });
  assert.equal(b.cards.length, 3); assert.equal(new Set(b.codes).size, 3);
  // not in the admin's own "bought" list
  assert.equal((await h.myCredit(owner)).bought.length, 0);
  // a fan adds one and spends it; the seller is paid from the site's balance (no charge to tie it to)
  await h.redeemGift(fan, { code: b.codes[0] });
  await h.checkout(fan, { kind: 'ticket', showId: 's1', qty: 1, useCredit: true });
  const tr = stripe.calls.transfers.at(-1);
  assert.equal(tr.amount, 1500 - 90); assert.equal(tr.source_transaction, undefined);
  // cancel one that was never handed out; it stops working
  await h.voidGift(owner, { code: b.codes[1] });
  await assert.rejects(h.redeemGift(fan, { code: b.codes[1] }), /cancelled/);
  await assert.rejects(h.voidGift(owner, { code: b.codes[0] }), /already added/);
  const list = await h.giftBatches(owner);
  assert.equal(list[0].used, 1); assert.equal(list[0].void, 1);
  const adm = await h.giftAdmin(owner);
  assert.equal(adm.inPerson, 5000); assert.equal(adm.collected, 4000); assert.equal(adm.sold, 0); // the cancelled one doesn't count
});

test('repeating shows: dates by rule, and open-ended series keep 8 upcoming dates', async () => {
  const { db, h } = setup();
  const tz = 'America/Chicago';
  // a weekly series that started with two dates; the job fills in the rest, copying the latest one
  db.put('series/se1', { artistId: 'art1', rule: L.seriesRule('week', '2027-02-19'), time: '20:00', tz, ends: { kind: 'never' }, status: 'on', made: 2 });
  for (const [i, d] of [[1, '2027-02-19'], [2, '2027-02-26']]) {
    const at = L.zonedMs(d, '20:00', tz);
    db.put(`shows/w${i}`, { artistId: 'art1', title: 'Open mic', venue: 'Bar', price: 500, capacity: 50, startsAt: at, onSaleAt: at - 7 * 86400e3, setTimes: [{ name: 'Sign-up', at: at - 1800e3 }], sold: 9, seriesId: 'se1', seriesN: i, status: 'scheduled' });
  }
  db.put('ticketLooks/w2', { style: 'neon', c1: '#29f0ff', c2: '#ff4fa3', photo: '', fade: 55, showId: 'w2', artistId: 'art1' });
  db.put('showSecrets/w2', { promos: [{ code: 'MIC' }], promoUsed: { MIC: 3 }, artistId: 'art1' });
  const made = await h.seriesTopUp();
  const all = [...db.store.entries()].filter(([p, s]) => p.startsWith('shows/') && s.seriesId === 'se1').map(([p, s]) => ({ id: p.slice(6), ...s }));
  const up = all.filter(s => L.toMs(s.startsAt) > NOW);
  assert.equal(up.length, 8); assert.ok(made >= 6);
  const n = all.sort((a, b) => L.toMs(a.startsAt) - L.toMs(b.startsAt)).at(-1);
  // same local time, a week apart, counters not copied, other times moved with it
  assert.equal(L.zonedParts(L.toMs(n.startsAt), tz).hh, 20);
  assert.equal(n.sold, undefined); assert.equal(n.title, 'Open mic');
  assert.equal(L.toMs(n.startsAt) - n.onSaleAt, 7 * 86400e3); assert.equal(L.toMs(n.startsAt) - n.setTimes[0].at, 1800e3);
  assert.equal(db.read(`ticketLooks/${n.id}`).style, 'neon');
  assert.equal(db.read(`showSecrets/${n.id}`).promoUsed, undefined);
  // run again: nothing new; stopped series: nothing new
  assert.equal(await h.seriesTopUp(), 0);
});

test('promoter bundles: hand a promoter tickets, they send and mark sales, hand back the rest, host settles', async () => {
  const { db, h, stripe } = setup();
  db.put('shows/b1', { artistId: 'art1', artistName: 'Nova', title: 'Bundle Night', venue: 'The Hideaway', city: 'Huntsville', startsAt: NOW + 86400e3, price: 2000, capacity: 50, sold: 0 });
  const promoter = { uid: 'pro1', name: 'Marcus', email: 'm@test.dev' }, other = { uid: 'pro2', name: 'Sam' };
  await assert.rejects(h.printTickets(artist, { showId: 'b1', qty: 5, promoter: { name: '' } }), /who the promoter/);
  await assert.rejects(h.printTickets(artist, { showId: 'b1', qty: 5, promoter: { name: 'Marcus', cut: { type: 'pct', value: 150 } } }), /0% to 100%/);
  const r = await h.printTickets(artist, { showId: 'b1', qty: 5, promoter: { name: 'Marcus', cut: { type: 'pct', value: 10 } } });
  assert.equal(r.fee, 600); // 6% of $20 × 5, same as printing
  await h.handleEvent(paid(stripe.calls.sessions.at(-1)));
  const hostView = (await h.paperBatches(artist, { showId: 'b1' })).batches[0];
  assert.equal(hostView.promoter.name, 'Marcus'); assert.match(hostView.bundleLink, /#\/bundle\//);
  const tok = hostView.bundleLink.split('/bundle/')[1];
  assert.equal(db.read('shows/b1').sold, 5);
  // the first person to open the link is the promoter; nobody else can use it
  const v = await h.bundleView(promoter, { token: tok });
  assert.equal(v.items.length, 5); assert.equal(v.tally.open, 5);
  await assert.rejects(h.bundleView(other, { token: tok }), /belongs to Marcus/);
  // sent to a buyer: they claim it into their account with a new code; the bundle follows the new code
  const s = await h.bundleSend(promoter, { token: tok, code: v.items[0].code, buyer: 'Jay' });
  const claim = await h.claimTransfer(fan, { id: s.link.split('/claim/')[1] });
  assert.equal(db.read(`tickets/${claim.code}`).fanId, 'fan1');
  let after = await h.bundleView(promoter, { token: tok });
  assert.equal(after.items[0].code, claim.code); assert.equal(after.items[0].claimed, true);
  // sold for cash, shown on the promoter's phone; one scanned at the door counts as sold too
  await h.bundleMark(promoter, { token: tok, code: v.items[1].code, buyer: 'Cash at the shop' });
  await assert.rejects(h.bundleMark(promoter, { token: tok, code: claim.code, sold: false }), /counts as sold/);
  db.put(`tickets/${v.items[2].code}`, { ...db.read(`tickets/${v.items[2].code}`), status: 'used' });
  after = await h.bundleView(promoter, { token: tok });
  assert.deepEqual(after.tally, { sold: 3, open: 2, gross: 6000, cut: 600, owed: 5400 });
  // the rest go back: voided, spots free again
  const back = await h.bundleReturn(promoter, { token: tok });
  assert.equal(back.voided, 2); assert.equal(db.read('shows/b1').sold, 3);
  // the host records the money and can hand a new link to someone else
  const st = await h.bundleSettle(artist, { batchId: hostView.id, amount: 5400, note: 'Venmo' });
  assert.equal(st.amount, 5400);
  const re = await h.bundleRelink(artist, { batchId: hostView.id });
  await assert.rejects(h.bundleView(promoter, { token: tok }), /isn’t valid anymore/);
  assert.equal((await h.bundleView(other, { token: re.link.split('/bundle/')[1] })).promoter.name, 'Marcus');
});

test('vendors: host opens booths, vendors apply, host accepts, booth fee paid to the host, listed on the show', async () => {
  const { db, h, stripe } = setup();
  const v1 = { uid: 'ven1', name: 'Tia', email: 't@test.dev' }, v2 = { uid: 'ven2', name: 'Bo' };
  await assert.rejects(h.saveVendorCall(fan, { showId: 's1', booths: [{ name: 'Table', fee: 2500, count: 1 }] }), /host/);
  await assert.rejects(h.saveVendorCall(artist, { showId: 's1', booths: [{ name: 'Table', fee: 50, count: 1 }] }), /\$1 to \$5,000/);
  await h.saveVendorCall(artist, { showId: 's1', booths: [{ id: 'tbl', name: 'Table', fee: 2500, count: 1, details: '6 ft table' }, { id: 'trk', name: 'Food truck', fee: 0, count: 2 }] });
  await assert.rejects(h.applyVendor(v1, { showId: 's1', boothId: 'tbl', name: 'Tia Prints', category: 'art' }), /reach you/);
  const a1 = await h.applyVendor(v1, { showId: 's1', boothId: 'tbl', name: 'Tia Prints', category: 'art', contact: '@tiaprints', link: 'https://tia.test' });
  await assert.rejects(h.applyVendor(v1, { showId: 's1', boothId: 'tbl', name: 'Again', category: 'art', contact: 'x' }), /already applied/);
  const a2 = await h.applyVendor(v2, { showId: 's1', boothId: 'tbl', name: 'Bo Tees', category: 'clothing', contact: 'bo@test.dev' });
  const a3 = await h.applyVendor(fan, { showId: 's1', boothId: 'trk', name: 'Taco Jay', category: 'food', contact: 'jay' });
  // one table: the second can't be accepted
  await h.decideVendor(artist, { id: a1.id, status: 'accepted', note: 'Corner by the bar' });
  await assert.rejects(h.decideVendor(artist, { id: a2.id, status: 'accepted' }), /Table is full/);
  await h.decideVendor(artist, { id: a2.id, status: 'waitlist' });
  await h.decideVendor(artist, { id: a3.id, status: 'accepted' });
  // the free food truck is listed right away; the table once it's paid
  assert.deepEqual(db.read('vendorCalls/s1').listed.map(x => x.name), ['Taco Jay']);
  await assert.rejects(h.vendorCheckout(v2, { id: a2.id }), /hasn’t accepted/);
  await h.vendorCheckout(v1, { id: a1.id });
  const ses = stripe.calls.sessions.at(-1);
  assert.equal(ses._account, 'acct_art'); assert.equal(ses.payment_intent_data.application_fee_amount, 150);
  await h.handleEvent(paid(ses));
  assert.equal(db.read(`vendorApps/${a1.id}`).status, 'paid');
  assert.deepEqual(db.read('vendorCalls/s1').listed.map(x => x.name).sort(), ['Taco Jay', 'Tia Prints']);
  await assert.rejects(h.withdrawVendor(v1, { id: a1.id }), /already paid/);
  // a booth with vendors in it can't be removed
  await assert.rejects(h.saveVendorCall(artist, { showId: 's1', booths: [{ id: 'trk', name: 'Food truck', fee: 0, count: 2 }] }), /Table has vendors/);
  const list = await h.vendorApps(artist, { showId: 's1' });
  assert.equal(list.apps.length, 3); assert.deepEqual(list.taken, { tbl: 1, trk: 1 });
});

test('announcements: admins only, aimed at everyone, fans, hosts or a city', async () => {
  const { db, h } = setup();
  db.put('admins/stu1', { name: 'Owner' });
  await assert.rejects(h.sendAnnouncement(fan, { title: 'Hi' }), /admins/);
  await assert.rejects(h.sendAnnouncement(owner, { title: '' }), /title/);
  await assert.rejects(h.sendAnnouncement(owner, { title: 'Hi', aud: 'city' }), /city/);
  await assert.rejects(h.sendAnnouncement(owner, { title: 'Hi', link: 'javascript:alert(1)' }), /link/);
  const a = await h.sendAnnouncement(owner, { title: 'Gift cards are here', body: 'Any show.', link: '#/gift-cards', aud: 'fans', days: 3 });
  assert.equal(db.read(`announcements/${a.id}`).until, NOW + 3 * 86400e3);
  await h.endAnnouncement(owner, { id: a.id });
  assert.equal(db.read(`announcements/${a.id}`).off, true);
  // a city: people with tickets to shows there, and hosts based there
  db.put('shows/hv1', { artistId: 'art1', title: 'HSV', city: 'Huntsville', startsAt: NOW - 30 * 86400e3 });
  db.put('tickets/HV01', { code: 'HV01', showId: 'hv1', fanId: 'fan9', status: 'used' });
  db.put('artists/art7', { name: 'Local', city: 'Huntsville' });
  const c = await h.sendAnnouncement(owner, { title: 'Huntsville!', aud: 'city', city: 'Huntsville', push: true });
  assert.equal(c.sentTo, 2);
});

test('local perks: businesses submit, admins approve, fans use one once per ticket on show day', async () => {
  const { db, h } = setup();
  db.put('admins/stu1', { name: 'Owner' });
  db.put('shows/pk1', { artistId: 'art1', title: 'Perk Night', venue: 'Bar', city: 'Huntsville', lat: 34.7304, lng: -86.5861, startsAt: NOW + 3 * 3600e3, price: 1000 });
  db.put('tickets/PK01', { code: 'PK01', showId: 'pk1', fanId: 'fan1', status: 'valid' });
  db.put('tickets/PK02', { code: 'PK02', showId: 'pk1', fanId: 'fan2', status: 'valid' });
  const biz = { uid: 'biz1', name: 'Taco Spot' };
  await assert.rejects(h.submitPerk(biz, { business: 'Taco Spot', deal: '10% off', lat: 34.7310, lng: -86.5850 }), /reach you/);
  await assert.rejects(h.submitPerk(biz, { business: 'Taco Spot', deal: '10% off', contact: 'x' }), /address/);
  const p = await h.submitPerk(biz, { business: 'Taco Spot', deal: '10% off food', lat: 34.7310, lng: -86.5850, radius: 1, contact: '256-555-0100' });
  assert.equal(p.status, 'pending');
  await assert.rejects(h.usePerk(fan, { perkId: p.id, code: 'PK01' }), /isn’t running/);
  await assert.rejects(h.reviewPerk(fan, { id: p.id, status: 'live' }), /admins/);
  await h.reviewPerk(owner, { id: p.id, status: 'live' });
  assert.equal((await h.perksAdmin(owner))[0].contact, '256-555-0100');
  // too far away: a perk five miles off doesn't cover the show
  const far = await h.submitPerk(owner, { business: 'Far Cafe', deal: 'Free coffee', lat: 34.80, lng: -86.50, radius: 1 });
  assert.equal(far.status, 'live');
  await assert.rejects(h.usePerk(fan, { perkId: far.id, code: 'PK01' }), /isn’t for this show/);
  // someone else's ticket doesn't work; mine works once
  await assert.rejects(h.usePerk(fan, { perkId: p.id, code: 'PK02' }), /own account/);
  const u1 = await h.usePerk(fan, { perkId: p.id, code: 'PK01' });
  const u2 = await h.usePerk(fan, { perkId: p.id, code: 'PK01' });
  assert.equal(u2.again, true); assert.equal(u2.usedAt, u1.usedAt);
  assert.equal(db.read(`perks/${p.id}`).uses, 1);
  // a 'showday' perk isn't good the day before
  db.put('shows/pk2', { artistId: 'art1', title: 'Later', city: 'Huntsville', lat: 34.7304, lng: -86.5861, startsAt: NOW + 3 * 86400e3 });
  db.put('tickets/PK03', { code: 'PK03', showId: 'pk2', fanId: 'fan1', status: 'valid' });
  await assert.rejects(h.usePerk(fan, { perkId: p.id, code: 'PK03' }), /day of the show/);
  // a host's perk for their own show is live right away
  const hp = await h.submitPerk(artist, { business: 'Merch table', deal: '$5 off a tee', showId: 'pk2', when: 'before' });
  assert.equal(hp.status, 'live');
  assert.ok((await h.usePerk(fan, { perkId: hp.id, code: 'PK03' })).usedAt);
  await assert.rejects(h.endPerk(fan, { id: p.id }), /isn’t your perk/);
  await h.endPerk(biz, { id: p.id });
  assert.equal((await h.myPerks(biz))[0].status, 'off');
});

test('wrong guesses at gift card codes lock out after 10 tries for 15 minutes', async () => {
  const { h, db, clock } = setup();
  for (let i = 0; i < 10; i++) await assert.rejects(h.redeemGift(fan, { code: `ND-AAAA-BBBB-CC${'ABCDEFGHJK'[i]}${'ABCDEFGHJK'[i]}` }), /doesn’t match/);
  db.put('giftCards/ND-ZZZZ-YYYY-XXXX', { amount: 2500, status: 'paid' });
  await assert.rejects(h.redeemGift(fan, { code: 'ND-ZZZZ-YYYY-XXXX' }), /Too many wrong tries/);
  // other people aren't affected
  await assert.rejects(h.redeemGift(artist, { code: 'ND-AAAA-BBBB-CCCC' }), /doesn’t match/);
  clock.t += 16 * 60e3;
  const r = await h.redeemGift(fan, { code: 'ND-ZZZZ-YYYY-XXXX' });
  assert.ok(r);
});

test('wrong promo code guesses lock out that person only', async () => {
  const { h, db } = setup();
  db.put('showSecrets/s1', { promos: [{ code: 'CREW', type: 'pct', amount: 10 }] });
  for (let i = 0; i < 10; i++) await assert.rejects(h.promoQuote(fan, { showId: 's1', promoCode: `NOPE${i}`, qty: 1 }), /isn’t valid/);
  await assert.rejects(h.promoQuote(fan, { showId: 's1', promoCode: 'CREW', qty: 1 }), /Too many wrong tries/);
  const ok = await h.promoQuote(artist, { showId: 's1', promoCode: 'crew', qty: 1 });
  assert.equal(ok.code, 'CREW');
});

test('the picture address never redirects to other sites', async () => {
  const { handlePreview } = await import('../app.js');
  const src = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.ok(!/Response\.redirect\(src/.test(src));
  assert.ok(typeof handlePreview === 'function');
});
