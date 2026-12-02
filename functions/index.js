// Cloud Functions entry point. Business logic lives in handlers.js.
import { onCall, onRequest, HttpsError } from 'firebase-functions/v2/https';
import { defineSecret, defineString } from 'firebase-functions/params';
import { setGlobalOptions } from 'firebase-functions/v2';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import Stripe from 'stripe';
import { makeHandlers } from './handlers.js';

initializeApp();
setGlobalOptions({ region: 'us-central1', maxInstances: 10 });

const STRIPE_SECRET_KEY = defineSecret('STRIPE_SECRET_KEY');
const STRIPE_WEBHOOK_SECRET = defineSecret('STRIPE_WEBHOOK_SECRET');
const APP_URL = defineString('APP_URL', { description: 'Public URL of the web app, e.g. https://nightdrive-app.web.app' });

let stripe, handlers;
const h = () => {
  stripe ||= new Stripe(STRIPE_SECRET_KEY.value());
  handlers ||= makeHandlers({ db: getFirestore(), stripe, FieldValue, appUrl: APP_URL.value().replace(/\/$/, '') });
  return handlers;
};

const CODES = new Set(['invalid-argument', 'failed-precondition', 'not-found', 'permission-denied', 'unauthenticated', 'resource-exhausted']);
const callable = fn => onCall({ secrets: [STRIPE_SECRET_KEY], enforceAppCheck: false }, async req => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  const user = { uid: req.auth.uid, name: req.auth.token.name || '', email: req.auth.token.email || '' };
  try {
    return await fn(h(), user, req.data || {});
  } catch (e) {
    if (e instanceof HttpsError) throw e;
    if (CODES.has(e.code)) throw new HttpsError(e.code, e.message);
    if (e.type?.startsWith?.('Stripe')) { console.error('Stripe error', e.message); throw new HttpsError('internal', 'The payment service had a problem. Try again in a minute.'); }
    console.error(e);
    throw new HttpsError('internal', 'Something went wrong. Try again.');
  }
});

export const checkout = callable((h, u, d) => h.checkout(u, d));
export const connectOnboard = callable((h, u) => h.connectOnboard(u));
export const payoutStatus = callable((h, u) => h.payoutStatus(u));
export const cancelBooking = callable((h, u, d) => h.cancelBooking(u, d));
export const checkIn = callable((h, u, d) => h.checkIn(u, d));
export const cancelShow = callable((h, u, d) => h.cancelShow(u, d));

export const stripeWebhook = onRequest({ secrets: [STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET] }, async (req, res) => {
  h();
  // Two Stripe endpoints point here (platform events + connected-account events), so the secret
  // may hold both signing secrets separated by a comma.
  let event;
  for (const secret of STRIPE_WEBHOOK_SECRET.value().split(',').map(x => x.trim()).filter(Boolean)) {
    try { event = stripe.webhooks.constructEvent(req.rawBody, req.headers['stripe-signature'], secret); break; } catch {}
  }
  if (!event) {
    console.warn('Bad webhook signature');
    res.status(400).send('Invalid signature');
    return;
  }
  try {
    await h().handleEvent(event);
    res.json({ received: true });
  } catch (e) {
    console.error('Webhook failed', event.type, e);
    res.status(500).send('Webhook handler failed'); // Stripe retries
  }
});
