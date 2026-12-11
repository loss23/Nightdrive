// End-to-end tests of the Cloudflare Worker against fake Google/Firestore/Stripe endpoints.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest, setup } from '../app.js';
import worker from '../worker.js';
import { makeFakeCloud } from './fake-cloud.js';
import { makeFirestore, FieldValue, Ts } from '../lib/firestore-rest.js';
import { makeServiceAccountAuth } from '../lib/google-auth.js';
import { signWebhook, formEncode } from '../lib/stripe-lite.js';

const NOW = Date.parse('2027-03-01T12:00:00Z');
const now = () => NOW;

async function boot() {
  const cloud = await makeFakeCloud({ projectId: 'demo-proj', now });
  const env = { FIREBASE_PROJECT_ID: 'demo-proj', APP_URL: 'https://loss23.github.io/Nightdrive', STRIPE_SECRET_KEY: 'sk_test_fake', STRIPE_WEBHOOK_SECRET: 'whsec_a, whsec_b', FIREBASE_SERVICE_ACCOUNT: JSON.stringify(cloud.serviceAccount) };
  const deps = { fetch: cloud.fetch, now };
  const db = setup(env, deps).db;
  const call = async (path, { token, body, method = 'POST', origin = 'https://loss23.github.io', headers = {} } = {}) => {
    const req = new Request('https://api.test' + path, { method, headers: { Origin: origin, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers }, body: body == null ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    const res = await handleRequest(req, env, deps);
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, json, headers: res.headers };
  };
  const hook = async (event, secret = 'whsec_b') => {
    const raw = JSON.stringify(event);
    return call('/stripe-webhook', { body: raw, headers: { 'Stripe-Signature': await signWebhook(raw, secret, Math.floor(NOW / 1000)) } });
  };
  const get = async p => (await db.doc(p).get()).data();
  return { cloud, env, db, call, hook, get };
}

async function seed(db) {
  await db.doc('artists/art1').set({ name: 'Nova' });
  await db.doc('studios/stu1').set({ name: 'Gold Room', ownerId: 'stu1', openHour: 10, closeHour: 24, openDays: [0, 1, 2, 3, 4, 5, 6] });
  await db.doc('rooms/rA').set({ studioId: 'stu1', name: 'A Room', rate: 6000, depositPct: 50, minHours: 2 });
  await db.doc('payouts/stu1').set({ stripeAccountId: 'acct_stu', ready: true });
  await db.doc('payouts/art1').set({ stripeAccountId: 'acct_art', ready: true });
  await db.doc('shows/s1').set({ artistId: 'art1', artistName: 'Nova', title: 'Live', venue: 'Hall', startsAt: new Ts(NOW + 5 * 86400e3), price: 1500, capacity: 3, sold: 0, status: 'scheduled' });
  await db.doc('shows/free').set({ artistId: 'art1', artistName: 'Nova', title: 'Free', venue: 'Park', startsAt: new Ts(NOW + 86400e3), price: 0, capacity: 0, status: 'scheduled' });
}

test('Firestore REST adapter: types, merge, preconditions, transforms, queries, retries', async () => {
  const cloud = await makeFakeCloud({ now });
  const getToken = makeServiceAccountAuth(cloud.serviceAccount, { fetch: cloud.fetch, now });
  const db = makeFirestore({ projectId: 'demo-proj', getToken, fetch: cloud.fetch });
  const when = new Ts(NOW);
  await db.doc('t/a').set({ n: 3, x: 1.5, s: 'hi', b: false, nul: null, arr: [1, 'two', { three: 3 }], empty: [], map: { k: { deep: true } }, when, skip: undefined });
  const a = (await db.doc('t/a').get()).data();
  assert.deepEqual({ ...a, when: a.when.toMillis() }, { n: 3, x: 1.5, s: 'hi', b: false, nul: null, arr: [1, 'two', { three: 3 }], empty: [], map: { k: { deep: true } }, when: NOW });
  await db.doc('t/a').set({ s: 'merged', n: FieldValue.increment(2) }, { merge: true });
  assert.equal((await db.doc('t/a').get()).data().n, 5);
  assert.equal((await db.doc('t/a').get()).data().x, 1.5);
  await db.doc('t/a').update({ at: FieldValue.serverTimestamp() });
  assert.equal((await db.doc('t/a').get()).data().at.toMillis(), NOW);
  await assert.rejects(db.doc('t/missing').update({ a: 1 }), /No document/);
  await assert.rejects(db.doc('t/a').create({ a: 1 }), /already exists/);
  assert.equal((await db.doc('t/none').get()).exists, false);
  await db.collection('t').doc('b').set({ s: 'hi', n: 1 });
  await db.collection('t').doc('c').set({ s: 'hi', n: 2 });
  assert.equal((await db.collection('t').where('s', '==', 'hi').get()).size, 2);
  assert.equal((await db.collection('t').where('s', '==', 'hi').where('n', '==', 2).get()).docs[0].id, 'c');
  assert.equal(db.collection('t').doc().id.length, 20);
  // transaction is retried when Firestore reports contention
  cloud.abortNextCommit();
  let runs = 0;
  const out = await db.runTransaction(async tx => { runs++; const s = await tx.get(db.doc('t/b')); tx.update(db.doc('t/b'), { n: s.data().n + 10 }); return 'done'; });
  assert.equal(out, 'done'); assert.equal(runs, 2);
  assert.equal((await db.doc('t/b').get()).data().n, 11);
  // errors inside a transaction roll back and nothing is written
  await assert.rejects(db.runTransaction(async tx => { tx.set(db.doc('t/z'), { a: 1 }); throw new Error('nope'); }), /nope/);
  assert.equal((await db.doc('t/z').get()).exists, false);
  assert.equal(cloud.log.tokenRequests, 1); // service-account token is cached
});

test('Stripe form encoding matches Stripe’s nested format', () => {
  const p = Object.fromEntries(formEncode({ mode: 'payment', line_items: [{ quantity: 2, price_data: { currency: 'usd', unit_amount: 1500 } }], shipping_address_collection: { allowed_countries: ['US', 'CA'] }, x: undefined, ok: true }));
  assert.deepEqual(p, { mode: 'payment', 'line_items[0][quantity]': '2', 'line_items[0][price_data][currency]': 'usd', 'line_items[0][price_data][unit_amount]': '1500', 'shipping_address_collection[allowed_countries][0]': 'US', 'shipping_address_collection[allowed_countries][1]': 'CA', ok: 'true' });
});

test('worker entry point: site files go to assets, API paths to the API', async () => {
  assert.deepEqual(Object.keys(worker), ['fetch', 'scheduled']);
  const ASSETS = { fetch: async () => new Response('site') };
  const env = { ASSETS, FIREBASE_PROJECT_ID: 'p', STRIPE_SECRET_KEY: 'sk_test_x' };
  assert.equal(await (await worker.fetch(new Request('https://w.dev/'), env)).text(), 'site');
  assert.equal(await (await worker.fetch(new Request('https://w.dev/js/app.js'), env)).text(), 'site');
  const h = await (await worker.fetch(new Request('https://w.dev/api/health'), env)).json();
  assert.deepEqual(h.configured, { firebaseServiceAccount: false, stripeSecretKey: true, stripeWebhookSecret: false, push: false, salesTax: false });
  assert.equal((await worker.fetch(new Request('https://w.dev/stripe-webhook', { method: 'POST', body: '{}' }), env)).status, 500); // no service account yet
});

test('API: CORS, sign-in checks and error codes', async () => {
  const { cloud, call } = await boot();
  const deep = await call('/api/health?deep=1', { method: 'GET' });
  assert.deepEqual([deep.json.ok, deep.json.firestore, deep.json.stripe, deep.json.stripeMode], [true, 'ok', 'ok', 'test']);
  const pre = await call('/api/checkout', { method: 'OPTIONS' });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), 'https://loss23.github.io');
  assert.equal((await call('/api/checkout', { origin: 'http://localhost:5173', method: 'OPTIONS' })).headers.get('access-control-allow-origin'), 'http://localhost:5173');
  assert.equal((await call('/api/checkout', { body: {} })).status, 401);
  assert.equal((await call('/api/checkout', { token: 'garbage', body: {} })).status, 401);
  assert.equal((await call('/api/checkout', { token: await cloud.idToken({ sub: 'x', aud: 'other-proj' }), body: {} })).status, 401);
  assert.equal((await call('/api/checkout', { token: await cloud.idToken({ sub: 'x', exp: NOW / 1000 - 600 }), body: {} })).status, 401);
  const r = await call('/api/nope', { token: await cloud.idToken({ sub: 'x' }), body: {} });
  assert.equal(r.status, 404);
  const bad = await call('/api/checkout', { token: await cloud.idToken({ sub: 'x' }), body: { kind: 'wat' } });
  assert.equal(bad.status, 400);
  assert.match(bad.json.error.message, /Unknown checkout/);
});

test('API: studio booking end to end with signed webhook', async () => {
  const { cloud, db, call, hook, get } = await boot();
  await seed(db);
  const artist = await cloud.idToken({ sub: 'art1', name: 'Nova', email: 'nova@test.dev' });
  const fan = await cloud.idToken({ sub: 'fan1', name: 'Jay' });
  assert.equal((await call('/api/checkout', { token: fan, body: { kind: 'booking', roomId: 'rA', date: '2027-03-05', start: 14, hours: 3 } })).status, 403);
  const r = await call('/api/checkout', { token: artist, body: { kind: 'booking', roomId: 'rA', date: '2027-03-05', start: 14, hours: 3 } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const sessCall = cloud.log.stripe.find(x => x.path === '/v1/checkout/sessions');
  assert.equal(sessCall.account, 'acct_stu'); // direct charge: Stripe-Account header
  const sess = sessCall.params;
  assert.equal(sess['line_items[0][price_data][unit_amount]'], '9000');
  assert.equal(sess['payment_intent_data[application_fee_amount]'], '720');
  assert.equal(sess['payment_intent_data[transfer_data][destination]'], undefined);
  assert.equal(sess.success_url, `https://loss23.github.io/Nightdrive/#/paid?kind=booking&id=${r.json.bookingId}&sid={CHECKOUT_SESSION_ID}`);
  assert.equal((await get(`bookings/${r.json.bookingId}`)).status, 'held');
  // overlapping request is refused while held
  await db.doc('artists/art2').set({ name: 'Other' });
  const clash = await call('/api/checkout', { token: await cloud.idToken({ sub: 'art2' }), body: { kind: 'booking', roomId: 'rA', date: '2027-03-05', start: 16, hours: 2 } });
  assert.equal(clash.status, 409);
  const event = { id: 'evt_1', account: 'acct_stu', type: 'checkout.session.completed', data: { object: { id: 'cs_1', payment_status: 'paid', payment_intent: 'pi_1', amount_total: 9000, metadata: { kind: 'booking', bookingId: r.json.bookingId, uid: 'art1' } } } };
  assert.equal((await hook(event, 'whsec_wrong')).status, 400);
  assert.equal((await hook(event)).status, 200);
  assert.equal((await hook(event)).status, 200); // duplicate delivery is ignored
  const b = await get(`bookings/${r.json.bookingId}`);
  assert.equal(b.status, 'confirmed');
  assert.equal(b.paidAt.toMillis(), NOW);
  assert.deepEqual((await get('busy/rA_2027-03-05')).slots.map(s => s.status), ['confirmed']);
  // studio cancels → full refund with reversed transfer
  const c = await call('/api/cancelBooking', { token: await cloud.idToken({ sub: 'stu1' }), body: { bookingId: r.json.bookingId } });
  assert.deepEqual(c.json, { refunded: 'full' });
  const refundCall = cloud.log.stripe.find(x => x.path === '/v1/refunds');
  assert.equal(refundCall.account, 'acct_stu');
  assert.equal(refundCall.params.refund_application_fee, 'true');
  assert.equal(refundCall.params.payment_intent, 'pi_1');
});

test('API: tickets, timestamps copied from shows, door check-in', async () => {
  const { cloud, db, call, hook, get } = await boot();
  await seed(db);
  const fan = await cloud.idToken({ sub: 'fan1', name: 'Jay' });
  const artist = await cloud.idToken({ sub: 'art1', name: 'Nova' });
  const free = await call('/api/checkout', { token: fan, body: { kind: 'ticket', showId: 'free', qty: 2 } });
  assert.equal(free.json.free, true);
  assert.equal(free.json.codes.length, 2);
  const t = await get(`tickets/${free.json.codes[0]}`);
  assert.equal(t.startsAt.toMillis(), NOW + 86400e3);
  assert.equal(t.fanName, 'Jay');
  await call('/api/checkout', { token: fan, body: { kind: 'ticket', showId: 's1', qty: 2 } });
  const ev = { id: 'evt_t', account: 'acct_art', type: 'checkout.session.completed', data: { object: { id: 'cs_t', payment_status: 'paid', payment_intent: 'pi_t', amount_total: 3000, metadata: { kind: 'ticket', showId: 's1', qty: '2', uid: 'fan1', name: 'Jay' } } } };
  assert.equal((await hook(ev)).status, 200);
  const s1 = await get('shows/s1');
  assert.equal(s1.sold, 2); assert.equal(s1.gross, 3000);
  const codes = (await db.collection('tickets').where('showId', '==', 's1').get()).docs.map(d => d.id);
  assert.equal(codes.length, 2);
  assert.equal((await call('/api/checkIn', { token: fan, body: { showId: 's1', code: codes[0] } })).status, 403);
  assert.equal((await call('/api/checkIn', { token: artist, body: { showId: 's1', code: codes[0] } })).json.ok, true);
  assert.equal((await call('/api/checkIn', { token: artist, body: { showId: 's1', code: codes[0] } })).json.ok, false);
  assert.equal((await get('shows/s1')).checkedIn, 1);
  // VIP guest list over the API (email_verified comes from the ID token)
  await db.doc('invites/vipA').set({ artistId: 'art1', showId: 's1', label: 'Band', email: 'guest@x.dev', maxGuests: 1, perGuest: 1, claimed: 0 });
  assert.equal((await call('/api/claimVip', { token: await cloud.idToken({ sub: 'g1', email: 'guest@x.dev', email_verified: false }), body: { inviteId: 'vipA' } })).status, 403);
  const vip = await call('/api/claimVip', { token: await cloud.idToken({ sub: 'g1', email: 'guest@x.dev', email_verified: true, name: 'Guest' }), body: { inviteId: 'vipA' } });
  assert.equal(vip.status, 200, JSON.stringify(vip.json));
  assert.equal((await get(`tickets/${vip.json.codes[0]}`)).type, 'vip');
  // payouts onboarding for a new artist
  await db.doc('artists/newbie').set({ name: 'New' });
  const ob = await call('/api/connectOnboard', { token: await cloud.idToken({ sub: 'newbie', email: 'n@x.dev' }), body: {} });
  assert.equal(ob.json.url, 'https://connect.stripe.test/onboard');
  const created = cloud.log.stripe.find(x => x.path === '/v1/accounts' && x.method === 'POST');
  assert.equal(created.version, '2026-11-18.endive');
  assert.equal(created.params['controller[losses][payments]'], 'stripe');
  assert.equal(created.params['controller[fees][payer]'], 'account');
  assert.equal(created.params['controller[stripe_dashboard][type]'], 'express');
  assert.equal(created.params.type, undefined);
  const st = await call('/api/payoutStatus', { token: await cloud.idToken({ sub: 'newbie' }), body: {} });
  assert.deepEqual(st.json, { hasAccount: true, ready: true });
  assert.equal((await get('artists/newbie')).payoutsReady, true);
});

test('a banned account (or its email on a new account) is refused at the API', async () => {
  const { cloud, db, call } = await boot();
  await seed(db);
  await db.doc('bans/u1').set({ uid: 'u1', reason: 'test' });
  await db.doc('bannedEmails/spam@x.dev').set({ key: 'email:spam@x.dev' });
  const r = await call('/api/checkout', { token: await cloud.idToken({ sub: 'u1' }), body: { kind: 'ticket', showId: 's1', qty: 1 } });
  assert.equal(r.status, 403);
  assert.match(r.json.error.message, /suspended/);
  const e = await call('/api/checkout', { token: await cloud.idToken({ sub: 'u2', email: 'Spam@x.dev' }), body: { kind: 'ticket', showId: 's1', qty: 1 } });
  assert.equal(e.status, 403);
  const ok = await call('/api/checkout', { token: await cloud.idToken({ sub: 'u3' }), body: { kind: 'wat' } });
  assert.equal(ok.status, 400); // not banned: reaches the action
});

test('link previews: shared paths get their own title, description and image, then open the app', async () => {
  const { describe, metaTags, previewPage, previewImage } = await import('../preview.js');
  const NOW = Date.parse('2027-03-01T12:00:00Z');
  const show = { title: 'Static Bloom release night', artistName: 'Nova Reyes', venue: 'The Hideaway', city: 'Chicago', startsAt: NOW + 86400e3, price: 1500, photoURL: 'data:image/png;base64,iVBORw0KGgo=' };
  const d = describe('show', 's1', show, NOW);
  assert.equal(d.title, 'Static Bloom release night');
  assert.match(d.desc, /Nova Reyes at The Hideaway, Chicago\. .*Tickets from \$15\./);
  assert.equal(d.photo, true);
  assert.match(describe('show', 's1', { ...show, publishAt: NOW + 86400e3 }, NOW).title, /Something’s coming from Nova Reyes/);
  assert.equal(describe('show', 's1', { ...show, hidden: true }, NOW), null);
  assert.equal(describe('artist', 'a', { name: 'X', retired: true }), null);
  assert.match(describe('friend', 't', { name: 'Jay' }).title, /Jay wants to be friends/);
  assert.match(metaTags({ title: 'A "quote" <b>', desc: 'd', url: 'u', image: 'i' }), /og:title" content="A &quot;quote&quot; &lt;b&gt;"/);
  const docs = { 'shows/s1': show };
  const db = { doc: p => ({ get: async () => ({ exists: !!docs[p], data: () => docs[p] }) }) };
  const assets = { fetch: async () => new Response('<!doctype html><html><head>\n  <title>Nightdrive: home</title>\n  <meta name="description" content="general">\n</head><body></body></html>') };
  const page = await (await previewPage(new Request('https://nightdrive.life/show/s1'), { db, assets })).text();
  assert.match(page, /<base href="\/">/);
  assert.match(page, /history\.replaceState\(null, '', "\/#\/show\/s1"\)/);
  assert.match(page, /<title>Static Bloom release night \| Nightdrive<\/title>/);
  assert.match(page, /og:image" content="https:\/\/nightdrive\.life\/og\/show\/s1"/);
  assert.ok(!page.includes('general'));
  // widget links keep what they ask to open
  docs['artists/a1'] = { name: 'Nova' }; docs['studios/st1'] = { name: 'Gold Room' };
  assert.match(await (await previewPage(new Request('https://nightdrive.life/artist/a1?book=1&ref=embed'), { db, assets })).text(), /"\/#\/artist\/a1\?ref=embed&book=1"/);
  assert.match(await (await previewPage(new Request('https://nightdrive.life/studio/st1?room=rA&ref=embed'), { db, assets })).text(), /"\/#\/studio\/st1\?ref=embed&room=rA"/);
  assert.match(await (await previewPage(new Request('https://nightdrive.life/show/s1?book=1'), { db, assets })).text(), /"\/#\/show\/s1"/);
  // a missing show still opens the app, with the general tags
  const missing = await (await previewPage(new Request('https://nightdrive.life/show/nope'), { db, assets })).text();
  assert.match(missing, /<title>Nightdrive: home<\/title>/);
  assert.match(missing, /"\/#\/show\/nope"/);
  // the photo as an image file, and the default card when there is none
  const img = await previewImage(new Request('https://nightdrive.life/og/show/s1'), { db });
  assert.equal(img.headers.get('Content-Type'), 'image/png');
  const none = await previewImage(new Request('https://nightdrive.life/og/show/nope'), { db });
  assert.equal(none.status, 302);
  assert.match(none.headers.get('Location'), /og-default\.png$/);
  // the worker routes these paths (no service account: plain page)
  const ASSETS = assets;
  const r = await worker.fetch(new Request('https://w.dev/show/s1'), { ASSETS, FIREBASE_PROJECT_ID: 'p' });
  assert.match(await r.text(), /"\/#\/show\/s1"/);
});

test('ticket widgets: /embed pages can be framed anywhere and link to the show', async () => {
  const { default: worker } = await import('../worker.js');
  const { makeDb } = await import('./mockdb.js');
  const { embedPage, showInfo } = await import('../embed.js');
  const now = Date.parse('2027-03-01T12:00:00Z');
  const db = makeDb();
  db.put('artists/a1', { name: 'Nova' });
  db.put('shows/s1', { artistId: 'a1', artistName: 'Nova', title: 'Release <night>', venue: 'Hall', city: 'Chicago', startsAt: now + 5 * 86400e3, price: 1500, capacity: 100, sold: 90 });
  db.put('shows/s2', { artistId: 'a1', title: 'Secret', venue: 'Hall', startsAt: now + 9 * 86400e3, publishAt: now + 86400e3, price: 0 });
  db.put('shows/s3', { artistId: 'a1', title: 'Old', venue: 'Hall', startsAt: now - 9 * 86400e3, price: 0 });
  const r = await embedPage(new Request('https://nightdrive.life/embed/show/s1?theme=light'), { db, now });
  assert.match(r.headers.get('Content-Security-Policy'), /frame-ancestors \*/);
  assert.equal(r.headers.get('X-Frame-Options'), null);
  const body = await r.text();
  assert.match(body, /Release &lt;night&gt;/);
  assert.match(body, /href="https:\/\/nightdrive.life\/show\/s1\?ref=embed" target="_blank"/);
  assert.match(body, /10 left/);
  assert.match(body, /#ffffff/);
  const list = await (await embedPage(new Request('https://nightdrive.life/embed/artist/a1'), { db, now })).text();
  assert.match(list, /Release/);
  assert.doesNotMatch(list, /Secret|Old/); // not announced yet, already happened
  assert.equal(showInfo('s2', db.read('shows/s2'), now), null);
  assert.equal(showInfo('s1', { ...db.read('shows/s1'), sold: 100 }, now).status, 'out');
  // the worker sends /embed paths to the widget, not the static files
  const res = await worker.fetch(new Request('https://nightdrive.life/embed/show/nope'), { ASSETS: { fetch: async () => new Response('static') } });
  assert.notEqual(await res.text(), 'static');
});

test('GET /api/spotlight is open to anyone (it only lists public pictures and reviews)', async () => {
  const { default: worker } = await import('../worker.js');
  const r = await worker.fetch(new Request('https://nightdrive.life/api/spotlight'), { ASSETS: { fetch: async () => new Response('x') } });
  assert.notEqual(r.status, 404);
});

test('city and venue links get their own previews; the sitemap lists them', async () => {
  const { describe, sitemap } = await import('../preview.js');
  assert.equal(describe('city', 'huntsville', { slug: 'huntsville' }).title, 'Shows in Huntsville');
  assert.equal(describe('city', 'oak-park', { slug: 'oak-park' }).title, 'Shows in Oak Park');
  assert.match(describe('venue', 'v', { name: 'The Hideaway', city: 'Huntsville', capacity: 180 }).title, /The Hideaway, Huntsville/);
  const { makeDb } = await import('./mockdb.js');
  const db = makeDb(), now = Date.parse('2027-03-01T12:00:00Z');
  db.put('shows/a', { title: 'A', city: 'Huntsville', startsAt: new Date(now + 86400e3) });
  db.put('shows/b', { title: 'B', city: 'Decatur', startsAt: new Date(now + 86400e3), hidden: true });
  db.put('venues/hideaway-huntsville', { name: 'The Hideaway' });
  const xml = await (await sitemap(new Request('https://nightdrive.life/sitemap.xml'), { db, now })).text();
  assert.match(xml, /nightdrive.life\/show\/a</);
  assert.match(xml, /nightdrive.life\/city\/huntsville</);
  assert.match(xml, /nightdrive.life\/venue\/hideaway-huntsville</);
  assert.doesNotMatch(xml, /show\/b|decatur/);
});

test('studio booking widget lists rooms with Book buttons once payouts are ready', async () => {
  const { embedPage } = await import('../embed.js');
  const { describe } = await import('../preview.js');
  const { makeDb } = await import('./mockdb.js');
  const db = makeDb();
  db.put('studios/stu1', { name: 'Gold Room', address: '12 Main St', payoutsReady: true });
  db.put('rooms/rA', { studioId: 'stu1', name: 'A Room', rate: 6000, minHours: 2, depositPct: 50 });
  db.put('rooms/rB', { studioId: 'stu1', name: 'Old room', rate: 4000, minHours: 1, active: false });
  const body = await (await embedPage(new Request('https://nightdrive.life/embed/studio/stu1'), { db })).text();
  assert.match(body, /A Room/); assert.match(body, /\$60\/hr/); assert.doesNotMatch(body, /Old room/);
  assert.match(body, /href="https:\/\/nightdrive.life\/studio\/stu1\?room=rA&amp;ref=embed"/);
  assert.match(body, /Booking by/);
  db.put('studios/stu1', { name: 'Gold Room', payoutsReady: false });
  assert.match(await (await embedPage(new Request('https://nightdrive.life/embed/studio/stu1'), { db })).text(), /Booking soon/);
  assert.match(describe('studio', 'stu1', { name: 'Gold Room', city: 'Huntsville' }).desc, /book a session/);
});

test('artist booking widget shows the rate and links to the booking form', async () => {
  const { embedPage, EMBED_PATH } = await import('../embed.js');
  const { makeDb } = await import('./mockdb.js');
  const db = makeDb();
  assert.ok(EMBED_PATH.test('/embed/book/a1'));
  db.put('artists/a1', { name: 'Nova Reyes', genre: 'R&B', city: 'Huntsville' });
  db.put('artistBooking/a1', { open: true, rateFrom: 40000, takes: 'Weddings & club nights', note: '' });
  const body = await (await embedPage(new Request('https://nightdrive.life/embed/book/a1'), { db })).text();
  assert.match(body, /Book Nova Reyes/); assert.match(body, /From \$400/); assert.match(body, /Weddings &amp; club nights/);
  assert.match(body, /href="https:\/\/nightdrive.life\/artist\/a1\?book=1&amp;ref=embed"/); assert.match(body, /Booking by/);
  db.put('artistBooking/a1', { open: false });
  assert.match(await (await embedPage(new Request('https://nightdrive.life/embed/book/a1'), { db })).text(), /isn’t taking booking requests/);
  db.put('artists/o1', { name: 'Dana', kind: 'organizer' });
  assert.match(await (await embedPage(new Request('https://nightdrive.life/embed/book/o1'), { db })).text(), /isn’t available/);
});
