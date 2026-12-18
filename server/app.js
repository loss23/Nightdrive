// Nightdrive API logic for Cloudflare Workers (worker.js is the entry point).
//   POST /api/<action>   JSON body, header "Authorization: Bearer <Firebase ID token>"
//   POST /stripe-webhook Stripe events
// Settings (wrangler.toml [vars] + `wrangler secret put`):
//   FIREBASE_PROJECT_ID, APP_URL, ALLOWED_ORIGINS (optional, comma separated)
//   FIREBASE_SERVICE_ACCOUNT, STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET (secrets)
import { makeHandlers } from './handlers.js';
import { makeFirestore, FieldValue } from './lib/firestore-rest.js';
import { makeServiceAccountAuth, makeIdTokenVerifier } from './lib/google-auth.js';
import { makeStripe, verifyWebhook } from './lib/stripe-lite.js';
import { makeWebPush } from './lib/webpush.js';
import { previewPage, previewImage, PREVIEW_PATH, OG_PATH , sitemap } from './preview.js';
import { EMBED_PATH, embedPage } from './embed.js';
import * as L from './logic.js';

const ACTIONS = {
  checkout: (h, u, d) => h.checkout(u, d),
  connectOnboard: (h, u, d) => h.connectOnboard(u, d),
  payoutStatus: (h, u, d) => h.payoutStatus(u, d),
  cancelBooking: (h, u, d) => h.cancelBooking(u, d),
  checkIn: (h, u, d) => h.checkIn(u, d),
  doorList: (h, u, d) => h.doorList(u, d),
  inviteFriends: (h, u, d) => h.inviteFriends(u, d),
  applyOpener: (h, u, d) => h.applyOpener(u, d),
  joinTeam: (h, u, d) => h.joinTeam(u, d),
  joinRide: (h, u, d) => h.joinRide(u, d),
  crewSignup: (h, u, d) => h.crewSignup(u, d),
  requestArtistBooking: (h, u, d) => h.requestArtistBooking(u, d),
  answerArtistBooking: (h, u, d) => h.answerArtistBooking(u, d),
  crewRemove: (h, u, d) => h.crewRemove(u, d),
  requestVenueDate: (h, u, d) => h.requestVenueDate(u, d),
  answerVenueRequest: (h, u, d) => h.answerVenueRequest(u, d),
  leaveRide: (h, u, d) => h.leaveRide(u, d),
  leaveTeam: (h, u, d) => h.leaveTeam(u, d),
  createTeamInvite: (h, u, d) => h.createTeamInvite(u, d),
  removeTeamMember: (h, u, d) => h.removeTeamMember(u, d),
  teamSales: (h, u, d) => h.teamSales(u, d),
  printTickets: (h, u, d) => h.printTickets(u, d),
  paperBatches: (h, u, d) => h.paperBatches(u, d),
  voidPaper: (h, u, d) => h.voidPaper(u, d),
  paperOrder: (h, u, d) => h.paperOrder(u, d),
  taxReport: (h, u, d) => h.taxReport(u, d),
  rescheduleShow: (h, u, d) => h.rescheduleShow(u, d),
  refundMoved: (h, u, d) => h.refundMoved(u, d),
  doorMerch: (h, u, d) => h.doorMerch(u, d),
  doorMerchStatus: (h, u, d) => h.doorMerchStatus(u, d),
  savePass: (h, u, d) => h.savePass(u, d),
  passCheckout: (h, u, d) => h.passCheckout(u, d),
  myPasses: (h, u, d) => h.myPasses(u, d),
  tableCheckout: (h, u, d) => h.tableCheckout(u, d),
  tableList: (h, u, d) => h.tableList(u, d),
  daySheet: (h, u, d) => h.daySheet(u, d),
  saveDaySheet: (h, u, d) => h.saveDaySheet(u, d),
  saveTicketLook: (h, u, d) => h.saveTicketLook(u, d),
  bundleView: (h, u, d) => h.bundleView(u, d),
  saveVendorCall: (h, u, d) => h.saveVendorCall(u, d),
  sendAnnouncement: (h, u, d) => h.sendAnnouncement(u, d),
  submitPerk: (h, u, d) => h.submitPerk(u, d),
  reviewPerk: (h, u, d) => h.reviewPerk(u, d),
  perksAdmin: (h, u) => h.perksAdmin(u),
  myPerks: (h, u) => h.myPerks(u),
  endPerk: (h, u, d) => h.endPerk(u, d),
  usePerk: (h, u, d) => h.usePerk(u, d),
  myPerkUses: (h, u) => h.myPerkUses(u),
  endAnnouncement: (h, u, d) => h.endAnnouncement(u, d),
  applyVendor: (h, u, d) => h.applyVendor(u, d),
  myVendorApp: (h, u, d) => h.myVendorApp(u, d),
  vendorApps: (h, u, d) => h.vendorApps(u, d),
  decideVendor: (h, u, d) => h.decideVendor(u, d),
  withdrawVendor: (h, u, d) => h.withdrawVendor(u, d),
  vendorCheckout: (h, u, d) => h.vendorCheckout(u, d),
  bundleMark: (h, u, d) => h.bundleMark(u, d),
  bundleSend: (h, u, d) => h.bundleSend(u, d),
  bundleReturn: (h, u, d) => h.bundleReturn(u, d),
  bundleSettle: (h, u, d) => h.bundleSettle(u, d),
  bundleRelink: (h, u, d) => h.bundleRelink(u, d),
  giftCardCheckout: (h, u, d) => h.giftCardCheckout(u, d),
  redeemGift: (h, u, d) => h.redeemGift(u, d),
  myCredit: (h, u) => h.myCredit(u),
  giftAdmin: (h, u) => h.giftAdmin(u),
  setGiftCards: (h, u, d) => h.setGiftCards(u, d),
  retryCredit: (h, u) => h.retryCredit(u),
  makeGiftCards: (h, u, d) => h.makeGiftCards(u, d),
  giftBatch: (h, u, d) => h.giftBatch(u, d),
  giftBatches: (h, u) => h.giftBatches(u),
  voidGift: (h, u, d) => h.voidGift(u, d),
  answerOpener: (h, u, d) => h.answerOpener(u, d),
  cancelShow: (h, u, d) => h.cancelShow(u, d),
  claimVip: (h, u, d) => h.claimVip(u, d),
  claimAdmin: (h, u) => h.claimAdmin(u),
  createDoorInvite: (h, u, d) => h.createDoorInvite(u, d),
  claimDoor: (h, u, d) => h.claimDoor(u, d),
  createGroup: (h, u, d) => h.createGroup(u, d),
  createGroupInvite: (h, u, d) => h.createGroupInvite(u, d),
  joinGroup: (h, u, d) => h.joinGroup(u, d),
  banUser: (h, u, d) => h.banUser(u, d),
  listMembers: (h, u) => h.listMembers(u),
  setFees: (h, u, d) => h.setFees(u, d),
  setPayoutManagers: (h, u, d) => h.setPayoutManagers(u, d),
  saveIntegrations: (h, u, d) => h.saveIntegrations(u, d),
  testIntegration: (h, u, d) => h.testIntegration(u, d),
  hookLog: (h, u) => h.hookLog(u),
  resendHook: (h, u, d) => h.resendHook(u, d),
  unbanUser: (h, u, d) => h.unbanUser(u, d),
  deleteAccount: (h, u, d) => h.deleteAccount(u, d),
  doorSale: (h, u, d) => h.doorSale(u, d),
  doorSaleStatus: (h, u, d) => h.doorSaleStatus(u, d),
  drawGiveaway: (h, u, d) => h.drawGiveaway(u, d),
  promoQuote: (h, u, d) => h.promoQuote(u, d),
  transferTicket: (h, u, d) => h.transferTicket(u, d),
  cancelTransfer: (h, u, d) => h.cancelTransfer(u, d),
  claimTransfer: (h, u, d) => h.claimTransfer(u, d),
  postReview: (h, u, d) => h.postReview(u, d),
  messageFans: (h, u, d) => h.messageFans(u, d),
  sendSheet: (h, u, d) => h.sendSheet(u, d),
  submitShowPhoto: (h, u, d) => h.submitShowPhoto(u, d),
  reviewShowPhoto: (h, u, d) => h.reviewShowPhoto(u, d),
  postHype: (h, u, d) => h.postHype(u, d),
  reactHype: (h, u, d) => h.reactHype(u, d),
  createPlan: (h, u, d) => h.createPlan(u, d),
  updatePlan: (h, u, d) => h.updatePlan(u, d),
  answerPlan: (h, u, d) => h.answerPlan(u, d),
  planMsg: (h, u, d) => h.planMsg(u, d),
  sponsorStats: (h, u, d) => h.sponsorStats(u, d),
  testPush: (h, u) => h.testPush(u),
  joinWaitlist: (h, u, d) => h.joinWaitlist(u, d),
  leaveWaitlist: (h, u, d) => h.leaveWaitlist(u, d),
  offerWaitlist: (h, u, d) => h.offerWaitlist(u, d),
  calendarLink: (h, u, d) => h.calendarLink(u, d),
  getSplit: (h, u) => h.getSplit(u),
  setSplit: (h, u, d) => h.setSplit(u, d),
  sendSplitNow: (h, u) => h.sendSplitNow(u),
  splitAccess: (h, u) => h.splitAccess(u),
};
// actions anyone can call without signing in
const PUBLIC = { pushConfig: h => h.pushConfig() };
const STATUS = { 'invalid-argument': 400, 'failed-precondition': 409, 'not-found': 404, 'permission-denied': 403, unauthenticated: 401, 'resource-exhausted': 429 };

// Built once per Worker instance and reused across requests.
let cached = null;
export function setup(env, deps = {}) {
  const key = [env.FIREBASE_PROJECT_ID, env.APP_URL, env.STRIPE_SECRET_KEY?.slice(-6), env.ADMIN_EMAILS, env.META_PIXEL_ID, env.META_CAPI_TOKEN?.slice(-6), env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY?.slice(-4)].join('|');
  if (cached?.key === key && !deps.fetch) return cached;
  const f = deps.fetch || fetch;
  const getToken = makeServiceAccountAuth(env.FIREBASE_SERVICE_ACCOUNT, { fetch: f });
  const db = makeFirestore({ projectId: env.FIREBASE_PROJECT_ID, getToken, fetch: f });
  const stripe = makeStripe(env.STRIPE_SECRET_KEY, { fetch: f, apiBase: deps.stripeBase });
  // sign-in accounts (Firebase Authentication), for the admin Members list; a separate token with that one scope
  const authToken = makeServiceAccountAuth(env.FIREBASE_SERVICE_ACCOUNT, { fetch: f, scope: 'https://www.googleapis.com/auth/identitytoolkit' });
  async function listAuthUsers() {
    const out = [];
    let page = '';
    for (let i = 0; i < 20; i++) {
      const u = `https://identitytoolkit.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/accounts:batchGet?maxResults=1000${page ? `&nextPageToken=${encodeURIComponent(page)}` : ''}`;
      const r = await f(u, { headers: { Authorization: `Bearer ${await authToken()}` } });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error?.message || `Sign-in accounts returned ${r.status}`);
      out.push(...(j.users || []));
      if (!j.nextPageToken) break;
      page = j.nextPageToken;
    }
    return out;
  }
  async function deleteAuthUser(uid) {
    const r = await f(`https://identitytoolkit.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/accounts:delete`,
      { method: 'POST', headers: { Authorization: `Bearer ${await authToken()}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ localId: uid }) });
    if (!r.ok && r.status !== 400) throw new Error(`Couldn’t remove the sign-in (${r.status}).`);
  }
  // Meta Conversions API (optional): pixel id as a var, access token as a secret
  const meta = env.META_PIXEL_ID && env.META_CAPI_TOKEN ? {
    pixelId: String(env.META_PIXEL_ID), token: env.META_CAPI_TOKEN, testCode: env.META_TEST_EVENT_CODE || '',
    send: async body => {
      const r = await f(`https://graph.facebook.com/v21.0/${encodeURIComponent(env.META_PIXEL_ID)}/events?access_token=${encodeURIComponent(env.META_CAPI_TOKEN)}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!r.ok) throw new Error(`Meta returned ${r.status}: ${(await r.text()).slice(0, 200)}`);
    },
  } : null;
  // Web push: VAPID_PUBLIC_KEY is a var, VAPID_PRIVATE_KEY a secret. Without both, notifications are just off.
  const push = makeWebPush({ publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT || 'mailto:admin@nightdrive.life', fetch: f, now: deps.now });
  const handlers = makeHandlers({ push, db, stripe, FieldValue, appUrl: String(env.APP_URL || '').replace(/\/$/, ''), now: deps.now, adminEmails: env.ADMIN_EMAILS || '', ...(env.SPLIT_OWNERS ? { splitOwners: env.SPLIT_OWNERS } : {}), listAuthUsers, deleteAuthUser, meta, fetch: f });
  const verify = makeIdTokenVerifier(env.FIREBASE_PROJECT_ID, { fetch: f, now: deps.now, jwksUrl: deps.jwksUrl });
  cached = { key, handlers, verify, db, stripe };
  return cached;
}

function corsHeaders(req, env) {
  const origin = req.headers.get('Origin') || '';
  const allowed = [env.APP_URL, ...(env.ALLOWED_ORIGINS || '').split(',')].map(s => { try { return new URL(s.trim()).origin; } catch { return null; } }).filter(Boolean);
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return {
    'Access-Control-Allow-Origin': allowed.includes(origin) || local ? origin : allowed[0] || '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}
const json = (body, status, headers) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

export async function handleRequest(req, env, deps) {
  {
    const url = new URL(req.url);
    const cors = corsHeaders(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/api/health')) {
      // Health check: says which settings are present (never their values).
      const has = k => !!String(env[k] || '').trim();
      const out = { ok: true, service: 'nightdrive-api', project: env.FIREBASE_PROJECT_ID || null,
        configured: { firebaseServiceAccount: has('FIREBASE_SERVICE_ACCOUNT'), stripeSecretKey: has('STRIPE_SECRET_KEY'), stripeWebhookSecret: has('STRIPE_WEBHOOK_SECRET'), push: has('VAPID_PUBLIC_KEY') && has('VAPID_PRIVATE_KEY') },
        stripeMode: /^sk_live_/.test(env.STRIPE_SECRET_KEY || '') ? 'live' : /^sk_test_/.test(env.STRIPE_SECRET_KEY || '') ? 'test' : null };
      // ?deep=1 also tries one Firestore read and one Stripe call, reporting only whether they worked.
      if (url.searchParams.get('deep') === '1') {
        const short = e => String(e?.message || e).slice(0, 140);
        let a;
        try { a = setup(env, deps); } catch (e) { out.firestore = out.stripe = 'not configured: ' + short(e); }
        if (a) {
          try { await a.db.doc('payments/_healthcheck').get(); out.firestore = 'ok'; } catch (e) { out.firestore = 'failed: ' + short(e); }
          try { const acct = await a.stripe.platformAccount(); out.stripe = acct.charges_enabled ? 'ok' : 'ok (charges not enabled yet)'; } catch (e) { out.stripe = 'failed: ' + short(e); }
        }
        out.ok = out.firestore === 'ok' && String(out.stripe).startsWith('ok');
      }
      return json(out, 200, cors);
    }
    if (req.method !== 'POST' && !(req.method === 'GET' && url.pathname === '/api/spotlight')) return json({ error: { message: 'Not found' } }, 404, cors);

    let app;
    try { app = setup(env, deps); }
    catch (e) { console.error('Setup failed:', e.message); return json({ error: { code: 'internal', message: 'Payments aren’t configured on the server yet.' } }, 500, cors); }

    if (url.pathname === '/stripe-webhook') {
      const raw = await req.text();
      const secrets = String(env.STRIPE_WEBHOOK_SECRET || '').split(',').map(s => s.trim()).filter(Boolean);
      const event = await verifyWebhook(raw, req.headers.get('Stripe-Signature'), secrets, { now: deps?.now });
      if (!event) return new Response('Invalid signature', { status: 400 });
      try { await app.handlers.handleEvent(event); return json({ received: true }, 200); }
      catch (e) { console.error('Webhook failed', event.type, e.message); return new Response('Webhook handler failed', { status: 500 }); } // Stripe retries
    }

    if (req.method === 'GET' && url.pathname === '/api/spotlight') {
      try { return new Response(JSON.stringify(await app.handlers.spotlight()), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300', ...cors } }); }
      catch (e) { console.error('Spotlight failed', e.message); return json({ shows: [] }, 200, cors); }
    }
    const m = url.pathname.match(/^\/api\/([A-Za-z]+)$/);
    if (m && PUBLIC[m[1]]) return json(await PUBLIC[m[1]](app.handlers), 200, cors);
    const action = m && ACTIONS[m[1]];
    if (!action) return json({ error: { message: 'Not found' } }, 404, cors);
    try {
      const user = await app.verify((req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, ''));
      // for the Meta Conversions API (matching a purchase to an ad click); only sent to Meta when it's set up
      user.ip = req.headers.get('CF-Connecting-IP') || '';
      user.ua = req.headers.get('User-Agent') || '';
      const data = await req.json().catch(() => ({}));
      await app.handlers.assertNotBanned(user);
      return json(await action(app.handlers, user, data || {}) ?? {}, 200, cors);
    } catch (e) {
      if (STATUS[e.code]) return json({ error: { code: e.code, message: e.message } }, STATUS[e.code], cors);
      if (e.type === 'StripeError') {
        console.error('Stripe error:', m[1], e.message);
        // Payout setup is only used by artists/studios, so show Stripe's own reason there; it usually
        // names the setting to fix (for example Connect not finished in the Stripe dashboard).
        const seller = m[1] === 'connectOnboard' || m[1] === 'payoutStatus';
        return json({ error: { code: 'internal', message: seller ? `Stripe couldn’t set up payouts: ${e.message}` : 'The payment service had a problem. Try again in a minute.' } }, 502, cors);
      }
      console.error(e.stack || e.message);
      return json({ error: { code: 'internal', message: 'Something went wrong. Try again.' } }, 500, cors);
    }
  }
}

// Cron (wrangler.toml [triggers]): reminders, expired waitlist holds and queued pushes.
export async function handleScheduled(env, deps) {
  try { const out = await setup(env, deps).handlers.scheduled(); if (out.reminders || out.expired || out.pushed || out.interested) console.log('scheduled', JSON.stringify(out)); }
  catch (e) { console.error('Scheduled job failed:', e.message); }
}

// Link previews: shared links (/show/<id> and so on) and their images (/og/...). Without the service account
// the page still opens, just with the site's general title and image.
const PHOTO_PATH = /^\/img\/photo\/([A-Za-z0-9_-]{1,64})$/;
// calendar feeds: /cal/<private key>.ics (your tickets and who you follow), /cal/artist/<id>.ics, /cal/group/<id>.ics
export const CAL_PATH = /^\/cal\/(?:(artist|group)\/)?([A-Za-z0-9_-]{1,64})\.ics$/;
async function calendarFile(req, handlers) {
  const url = new URL(req.url), [, kind = 'me', id] = url.pathname.match(CAL_PATH);
  const feed = await handlers.calendarFeed(kind, id);
  if (!feed) return new Response('This calendar isn’t available. Get a new link on Nightdrive.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  const body = L.icsCalendar(feed.name, feed.shows.map(s => L.showEvent(s, url.origin, s.mine ? 'You have tickets.' : '')), { refreshHours: 6 });
  return new Response(body, { headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': kind === 'me' ? 'private, max-age=900' : 'public, max-age=900', 'Content-Disposition': `inline; filename="nightdrive.ics"`, 'Access-Control-Allow-Origin': '*' } });
}
export const SPONSOR_PATH = /^\/sp\/([A-Za-z0-9_-]{1,64})\/(v|[0-9])$/;
export function isPreview(pathname) { return pathname === '/sitemap.xml' || SPONSOR_PATH.test(pathname) || PREVIEW_PATH.test(pathname) || CAL_PATH.test(pathname) || OG_PATH.test(pathname) || EMBED_PATH.test(pathname) || PHOTO_PATH.test(pathname); }
// a show picture (stored as a data URL in showPhotos) as an image file, so pages can load it lazily and cache it
async function photoFile(id, handlers, origin) {
  const src = await handlers.photoBytes(id).catch(() => '');
  const dm = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(src);
  // anything else (an outside link someone saved) gets the default picture, so this address can't send people to other sites
  if (!dm) return Response.redirect(`${origin}/images/og-default.png`, 302);
  const bin = atob(dm[2]), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(bytes, { headers: { 'Content-Type': dm[1], 'Cache-Control': 'public, max-age=86400', 'Access-Control-Allow-Origin': '*' } });
}
export async function handlePreview(req, env, deps) {
  let db;
  try { db = setup(env, deps).db; } catch { db = { doc: () => ({ get: async () => { throw new Error('not configured'); } }) }; }
  const { pathname } = new URL(req.url);
  if (EMBED_PATH.test(pathname)) return embedPage(req, { db });
  const sp = pathname.match(SPONSOR_PATH);
  if (sp) {
    const origin = new URL(req.url).origin;
    try {
      // count only real visits from the show page (or a link someone opened directly), not other sites or scripts hammering the counter
      const site = req.headers.get('Sec-Fetch-Site') || '', counted = site === 'same-origin' || (sp[2] !== 'v' && site === 'none');
      const to = await setup(env, deps).handlers.sponsorHit(sp[1], sp[2], { count: counted });
      if (sp[2] === 'v') return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } });
      return Response.redirect(to || `${origin}/show/${sp[1]}`, 302);
    } catch { return sp[2] === 'v' ? new Response(null, { status: 204 }) : Response.redirect(`${origin}/show/${sp[1]}`, 302); }
  }
  if (CAL_PATH.test(pathname)) { try { return await calendarFile(req, setup(env, deps).handlers); } catch { return new Response('The calendar can’t load right now. Try again in a few minutes.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '300' } }); } }
  if (pathname === '/sitemap.xml') return sitemap(req, { db });
  const pm = pathname.match(PHOTO_PATH);
  if (pm) { try { return await photoFile(pm[1], setup(env, deps).handlers, new URL(req.url).origin); } catch { return Response.redirect(`${new URL(req.url).origin}/images/og-default.png`, 302); } }
  return OG_PATH.test(pathname) ? previewImage(req, { db }) : previewPage(req, { db, assets: env.ASSETS });
}
