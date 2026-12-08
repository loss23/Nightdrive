// Web Push (RFC 8030) with VAPID (RFC 8292) and aes128gcm payload encryption (RFC 8291), using only WebCrypto,
// so it runs in Cloudflare Workers and Node 18+.
//   const push = makeWebPush({ publicKey, privateKey, subject: 'mailto:you@example.com', fetch })
//   await push.send({ endpoint, keys: { p256dh, auth } }, { title, body, url })  // → HTTP status from the push service
// publicKey: the VAPID public key (base64url, 65-byte uncompressed P-256 point); privateKey: its 32-byte secret (base64url).
const enc = new TextEncoder();
export const b64u = {
  encode(buf) { let s = ''; for (const b of new Uint8Array(buf)) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); },
  decode(str) { const s = atob(String(str).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(str).length + 3) % 4)); return Uint8Array.from(s, c => c.charCodeAt(0)); },
};
const concat = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let i = 0; for (const p of parts) { out.set(p, i); i += p.length; } return out; };

async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

// Encrypts a payload for one subscription (RFC 8291). Returns the request body (header block + ciphertext).
export async function encryptPayload(plaintext, { p256dh, auth }, { localKeys = null, salt = null } = {}) {
  const uaPublic = b64u.decode(p256dh), authSecret = b64u.decode(auth);
  const local = localKeys || await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, local.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  salt ||= crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const data = concat(typeof plaintext === 'string' ? enc.encode(plaintext) : plaintext, new Uint8Array([2])); // 2: last record
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, data));
  const rs = new Uint8Array([0, 0, 16, 0]); // record size 4096
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
}

export function makeWebPush({ publicKey, privateKey, subject, fetch: f = fetch, now = () => Date.now() }) {
  if (!publicKey || !privateKey) return null;
  const pub = b64u.decode(publicKey);
  let signing = null;
  const signer = () => signing ||= crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: b64u.encode(pub.slice(1, 33)), y: b64u.encode(pub.slice(33, 65)), d: privateKey, ext: true },
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const jwts = new Map(); // one token per push service, reused for an hour
  async function vapid(endpoint) {
    const aud = new URL(endpoint).origin, t = now();
    const hit = jwts.get(aud);
    if (hit && hit.exp - 600e3 > t) return hit.token;
    const exp = Math.floor(t / 1000) + 12 * 3600;
    const head = b64u.encode(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
    const body = b64u.encode(enc.encode(JSON.stringify({ aud, exp, sub: subject || 'mailto:admin@nightdrive.life' })));
    const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, await signer(), enc.encode(`${head}.${body}`));
    const token = `${head}.${body}.${b64u.encode(sig)}`;
    jwts.set(aud, { token, exp: exp * 1000 });
    return token;
  }
  return {
    publicKey,
    async send(sub, message, { ttl = 24 * 3600, urgency = 'normal' } = {}) {
      const body = await encryptPayload(JSON.stringify(message), sub.keys);
      const r = await f(sub.endpoint, { method: 'POST', body, headers: {
        Authorization: `vapid t=${await vapid(sub.endpoint)}, k=${publicKey}`, 'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream', TTL: String(ttl), Urgency: urgency } });
      return r.status;
    },
  };
}
