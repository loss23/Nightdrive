// Makes a key pair for push notifications. Run on your own computer:  node server/scripts/vapid-keys.mjs
// The public key goes in wrangler.toml [vars]; the private key is a secret (never commit it or paste it anywhere).
const b64u = buf => Buffer.from(buf).toString('base64url');
const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
const pub = b64u(await crypto.subtle.exportKey('raw', kp.publicKey));
const { d } = await crypto.subtle.exportKey('jwk', kp.privateKey);
console.log(`Public key (put in wrangler.toml under [vars]):\n  VAPID_PUBLIC_KEY = "${pub}"\n`);
console.log(`Private key (paste when asked by: npx wrangler secret put VAPID_PRIVATE_KEY):\n  ${d}\n`);
console.log('Then deploy: npx wrangler deploy');
