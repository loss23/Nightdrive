import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encryptPayload, makeWebPush, b64u } from '../lib/webpush.js';

const subtle = crypto.subtle;
async function hkdf(salt, ikm, info, len) {
  const k = await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };

// Plays the browser: decrypts what the server encrypted (RFC 8291), so the two halves agree.
test('web push payloads decrypt with the subscriber’s keys', async () => {
  const ua = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const uaPub = new Uint8Array(await subtle.exportKey('raw', ua.publicKey)), auth = crypto.getRandomValues(new Uint8Array(16));
  const body = await encryptPayload('{"title":"Hello"}', { p256dh: b64u.encode(uaPub), auth: b64u.encode(auth) });
  const salt = body.slice(0, 16), idlen = body[20], asPub = body.slice(21, 21 + idlen), cipher = body.slice(21 + idlen);
  assert.equal(new DataView(body.buffer).getUint32(16), 4096);
  const asKey = await subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: asKey }, ua.privateKey, 256));
  const enc = new TextEncoder();
  const ikm = await hkdf(auth, shared, cat(enc.encode('WebPush: info\0'), uaPub, asPub), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const plain = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: nonce }, await subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']), cipher));
  assert.equal(plain.at(-1), 2);
  assert.equal(new TextDecoder().decode(plain.slice(0, -1)), '{"title":"Hello"}');
});

test('web push requests carry a valid VAPID token', async () => {
  const kp = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = b64u.encode(await subtle.exportKey('raw', kp.publicKey)), d = (await subtle.exportKey('jwk', kp.privateKey)).d;
  const ua = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: b64u.encode(await subtle.exportKey('raw', ua.publicKey)), auth: b64u.encode(new Uint8Array(16)) } };
  let seen;
  const push = makeWebPush({ publicKey: pub, privateKey: d, subject: 'mailto:t@t.dev', fetch: async (url, init) => { seen = { url, init }; return { status: 201 }; } });
  assert.equal(await push.send(sub, { title: 'x' }), 201);
  assert.equal(seen.url, sub.endpoint);
  const [, token, k] = seen.init.headers.Authorization.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(k, pub);
  const [h, p, s] = token.split('.');
  assert.equal(JSON.parse(new TextDecoder().decode(b64u.decode(p))).aud, 'https://fcm.googleapis.com');
  assert.ok(await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, kp.publicKey, b64u.decode(s), new TextEncoder().encode(`${h}.${p}`)));
  assert.equal(seen.init.headers['Content-Encoding'], 'aes128gcm');
  assert.equal(makeWebPush({ publicKey: '', privateKey: '' }), null);
});
