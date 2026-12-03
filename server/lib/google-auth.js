// Google auth helpers using only WebCrypto + fetch:
//  - serviceAccountToken(): OAuth token for Firestore from a service-account key (cached ~1 hour)
//  - verifyIdToken(): checks a Firebase Auth ID token sent by the web app

const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlJson = o => b64url(new TextEncoder().encode(JSON.stringify(o)));
const fromB64url = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const RS256 = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };

function pemToDer(pem) {
  const body = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  return Uint8Array.from(atob(body), c => c.charCodeAt(0));
}

export function makeServiceAccountAuth(serviceAccount, { fetch: f = fetch, now = () => Date.now(), scope = 'https://www.googleapis.com/auth/datastore' } = {}) {
  const sa = typeof serviceAccount === 'string' ? JSON.parse(serviceAccount) : serviceAccount;
  if (!sa?.client_email || !sa?.private_key) throw new Error('FIREBASE_SERVICE_ACCOUNT is missing or isn’t a service-account JSON key.');
  let keyP, cached = null;
  return async function getToken() {
    if (cached && cached.exp - 60e3 > now()) return cached.token;
    keyP ||= crypto.subtle.importKey('pkcs8', pemToDer(sa.private_key), RS256, false, ['sign']);
    const iat = Math.floor(now() / 1000);
    const unsigned = `${b64urlJson({ alg: 'RS256', typ: 'JWT' })}.${b64urlJson({
      iss: sa.client_email, sub: sa.client_email, aud: 'https://oauth2.googleapis.com/token',
      scope, iat, exp: iat + 3600,
    })}`;
    const sig = await crypto.subtle.sign(RS256, await keyP, new TextEncoder().encode(unsigned));
    const res = await f('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${b64url(sig)}` }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || !j.access_token) throw new Error('Google sign-in for the service account failed: ' + (j.error_description || j.error || res.status));
    cached = { token: j.access_token, exp: now() + (j.expires_in || 3600) * 1000 };
    return cached.token;
  };
}

const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

export function makeIdTokenVerifier(projectId, { fetch: f = fetch, now = () => Date.now(), jwksUrl = JWKS_URL } = {}) {
  let keys = null, keysExp = 0;
  async function getKey(kid) {
    if (!keys || now() > keysExp || !keys[kid]) {
      const res = await f(jwksUrl);
      if (!res.ok) throw new Error('Couldn’t load Firebase signing keys.');
      const { keys: list } = await res.json();
      const age = Number(/max-age=(\d+)/.exec(res.headers?.get?.('cache-control') || '')?.[1] || 3600);
      keys = {};
      for (const k of list) keys[k.kid] = crypto.subtle.importKey('jwk', { kty: k.kty, n: k.n, e: k.e, alg: 'RS256', ext: true }, RS256, false, ['verify']);
      keysExp = now() + age * 1000;
    }
    return keys[kid];
  }
  return async function verifyIdToken(token) {
    const bad = msg => { const e = new Error(msg); e.code = 'unauthenticated'; throw e; };
    const parts = String(token || '').split('.');
    if (parts.length !== 3) bad('Sign in first.');
    let header, claims;
    try { header = JSON.parse(new TextDecoder().decode(fromB64url(parts[0]))); claims = JSON.parse(new TextDecoder().decode(fromB64url(parts[1]))); }
    catch { bad('Your sign-in is invalid. Sign in again.'); }
    if (header.alg !== 'RS256') bad('Your sign-in is invalid. Sign in again.');
    const key = await getKey(header.kid);
    if (!key) bad('Your sign-in is invalid. Sign in again.');
    const ok = await crypto.subtle.verify(RS256, await key, fromB64url(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    const t = now() / 1000;
    if (!ok) bad('Your sign-in is invalid. Sign in again.');
    if (claims.aud !== projectId || claims.iss !== `https://securetoken.google.com/${projectId}`) bad('That sign-in is for a different app.');
    if (!(claims.exp > t - 30) || !(claims.iat < t + 300)) bad('Your sign-in expired. Refresh the page.');
    if (!claims.sub) bad('Your sign-in is invalid. Sign in again.');
    return { uid: claims.sub, name: claims.name || '', email: claims.email || '', emailVerified: claims.email_verified === true };
  };
}
