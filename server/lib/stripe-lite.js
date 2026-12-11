// The handful of Stripe API calls Nightdrive makes, over plain fetch (no SDK needed in a Worker),
// plus webhook signature checking with WebCrypto.
import { TAX_LOCATIONS_VERSION } from '../logic.js';

export function formEncode(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) v.forEach((x, i) => (x && typeof x === 'object') ? formEncode(x, `${key}[${i}]`, out) : out.append(`${key}[${i}]`, String(x)));
    else if (typeof v === 'object') formEncode(v, key, out);
    else out.append(key, String(v));
  }
  return out;
}

export const ACCOUNTS_VERSION = '2026-11-18.endive';

export function makeStripe(secretKey, { fetch: f = fetch, apiBase = 'https://api.stripe.com' } = {}) {
  if (!secretKey) throw new Error('STRIPE_SECRET_KEY isn’t set.');
  async function call(method, path, params, opts = {}) {
    if (method === 'GET' && params) { path += `?${formEncode(params)}`; params = null; }
    const res = await f(apiBase + path, {
      method,
      headers: {
        Authorization: `Bearer ${secretKey}`,
        ...(params ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
        ...(opts.stripeAccount ? { 'Stripe-Account': opts.stripeAccount } : {}),
        ...(opts.version ? { 'Stripe-Version': opts.version } : {}),
        ...(opts.idempotencyKey ? { 'Idempotency-Key': opts.idempotencyKey } : {}),
      },
      body: params ? formEncode(params).toString() : undefined,
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(j.error?.message || `Stripe request failed (${res.status})`); e.type = 'StripeError'; e.statusCode = res.status; throw e; }
    return j;
  }
  return {
    accounts: {
      // controller.losses / controller.fees.payer for Express need API version 2026-11-18 or later
      create: p => call('POST', '/v1/accounts', p, { version: ACCOUNTS_VERSION }),
      retrieve: id => call('GET', `/v1/accounts/${encodeURIComponent(id)}`),
      createLoginLink: id => call('POST', `/v1/accounts/${encodeURIComponent(id)}/login_links`, {}),
    },
    accountLinks: { create: p => call('POST', '/v1/account_links', p) },
    checkout: { sessions: { create: (p, o) => call('POST', '/v1/checkout/sessions', p, o) } },
    // Stripe Tax on a seller's own account (o.stripeAccount)
    tax: {
      settings: {
        retrieve: o => call('GET', '/v1/tax/settings', null, o),
        update: (p, o) => call('POST', '/v1/tax/settings', p, o),
      },
      registrations: {
        list: (p, o) => call('GET', '/v1/tax/registrations', p, o),
        create: (p, o) => call('POST', '/v1/tax/registrations', p, o),
        update: (id, p, o) => call('POST', `/v1/tax/registrations/${encodeURIComponent(id)}`, p, o),
      },
      locations: { create: (p, o) => call('POST', '/v1/tax/locations', p, { ...o, version: TAX_LOCATIONS_VERSION }) },
    },
    refunds: { create: (p, o) => call('POST', '/v1/refunds', p, o) },
    platformAccount: () => call('GET', '/v1/account'),
    // the site's earnings split: its application fees, its balance, and transfers to RMP's account
    applicationFees: { list: p => call('GET', '/v1/application_fees', p) },
    balance: { retrieve: () => call('GET', '/v1/balance') },
    transfers: { create: (p, o) => call('POST', '/v1/transfers', p, o) },
  };
}

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
async function hmac(secret, text) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text)));
}
const sameText = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

// Returns the parsed event if the Stripe-Signature header matches any of the secrets, else null.
export async function verifyWebhook(rawBody, header, secrets, { now = () => Date.now(), toleranceSec = 300 } = {}) {
  const items = String(header || '').split(',').map(s => s.trim().split('='));
  const t = items.find(([k]) => k === 't')?.[1];
  const sigs = items.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!t || !sigs.length) return null;
  if (Math.abs(now() / 1000 - Number(t)) > toleranceSec) return null;
  for (const secret of secrets) {
    const expected = await hmac(secret, `${t}.${rawBody}`);
    if (sigs.some(s => sameText(s, expected))) return JSON.parse(rawBody);
  }
  return null;
}
export const signWebhook = async (rawBody, secret, t) => `t=${t},v1=${await hmac(secret, `${t}.${rawBody}`)}`; // for tests
