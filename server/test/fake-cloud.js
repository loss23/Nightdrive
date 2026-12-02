// A fake `fetch` that answers like Google OAuth, Firebase's signing keys, the Firestore REST API and
// the Stripe API, so the Worker can be tested end to end without network access.
const b64url = buf => Buffer.from(buf).toString('base64url');

export async function makeFakeCloud({ projectId = 'demo-proj', now = () => Date.now() } = {}) {
  const kp = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  const pkcs8 = Buffer.from(await crypto.subtle.exportKey('pkcs8', kp.privateKey)).toString('base64');
  const serviceAccount = { client_email: 'svc@demo.iam.gserviceaccount.com', private_key: `-----BEGIN PRIVATE KEY-----\n${pkcs8.match(/.{1,64}/g).join('\n')}\n-----END PRIVATE KEY-----\n` };

  const root = `projects/${projectId}/databases/(default)/documents`;
  const docs = new Map(); // full name → { fields }
  const log = { stripe: [], firestore: [], tokenRequests: 0 };
  let abortNextCommit = false, txn = 0;
  const openTx = new Set();

  async function idToken(claims) {
    const t = Math.floor(now() / 1000);
    const head = b64url(JSON.stringify({ alg: 'RS256', kid: 'k1' }));
    const body = b64url(JSON.stringify({ aud: projectId, iss: `https://securetoken.google.com/${projectId}`, iat: t, exp: t + 3600, ...claims }));
    const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, new TextEncoder().encode(`${head}.${body}`));
    return `${head}.${body}.${b64url(sig)}`;
  }

  const res = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
  const err = (status, grpc, message) => res(status, { error: { code: status, status: grpc, message } });

  function applyWrite(w) {
    if (w.delete) { docs.delete(w.delete); return; }
    const name = w.update.name, cur = docs.get(name);
    if (w.currentDocument?.exists === true && !cur) throw [404, 'NOT_FOUND', 'No document to update: ' + name];
    if (w.currentDocument?.exists === false && cur) throw [409, 'ALREADY_EXISTS', 'Document already exists: ' + name];
    let fields;
    if (w.updateMask) {
      fields = { ...(cur?.fields || {}) };
      for (const p of w.updateMask.fieldPaths) { if (p in w.update.fields) fields[p] = w.update.fields[p]; else delete fields[p]; }
    } else fields = { ...w.update.fields };
    for (const t of w.updateTransforms || []) {
      if (t.increment) {
        const prev = fields[t.fieldPath], a = prev ? Number(prev.integerValue ?? prev.doubleValue ?? 0) : 0;
        fields[t.fieldPath] = { integerValue: String(a + Number(t.increment.integerValue ?? t.increment.doubleValue)) };
      }
      if (t.setToServerValue === 'REQUEST_TIME') fields[t.fieldPath] = { timestampValue: new Date(now()).toISOString() };
    }
    docs.set(name, { fields });
  }
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  function matches(doc, where) {
    if (!where) return true;
    const filters = where.compositeFilter ? where.compositeFilter.filters : [where];
    return filters.every(({ fieldFilter: ff }) => ff.op === 'EQUAL' && eq(doc.fields[ff.field.fieldPath], ff.value));
  }

  async function fakeFetch(url, opts = {}) {
    url = String(url);
    const method = opts.method || 'GET';
    const body = opts.body ? (typeof opts.body === 'string' ? opts.body : opts.body.toString()) : '';
    if (url === 'https://oauth2.googleapis.com/token') {
      log.tokenRequests++;
      const assertion = new URLSearchParams(body).get('assertion');
      const [h, c, s] = assertion.split('.');
      const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', kp.publicKey, Buffer.from(s, 'base64url'), new TextEncoder().encode(`${h}.${c}`));
      return ok ? res(200, { access_token: 'ya29.fake', expires_in: 3600 }) : res(400, { error: 'invalid_grant' });
    }
    if (url.startsWith('https://www.googleapis.com/service_accounts/v1/jwk/')) return res(200, { keys: [{ ...jwk, kid: 'k1', alg: 'RS256', use: 'sig' }] }, { 'cache-control': 'public, max-age=20000' });
    if (url.startsWith('https://firestore.googleapis.com/v1/')) {
      if (opts.headers?.Authorization !== 'Bearer ya29.fake') return err(401, 'UNAUTHENTICATED', 'bad token');
      const path = url.slice('https://firestore.googleapis.com/v1/'.length);
      const json = body ? JSON.parse(body) : {};
      log.firestore.push(`${method} ${path.replace(root, '~').split('?')[0]}`);
      if (path === `${root}:beginTransaction`) { const id = Buffer.from('tx' + (++txn)).toString('base64'); openTx.add(id); return res(200, { transaction: id }); }
      if (path === `${root}:rollback`) { openTx.delete(json.transaction); return res(200, {}); }
      if (path === `${root}:commit`) {
        if (json.transaction && !openTx.has(json.transaction)) return err(400, 'INVALID_ARGUMENT', 'unknown transaction');
        if (json.transaction && abortNextCommit) { abortNextCommit = false; openTx.delete(json.transaction); return err(409, 'ABORTED', 'Too much contention'); }
        const snapshot = new Map(docs);
        try { json.writes.forEach(applyWrite); } catch ([s, g, m]) { docs.clear(); snapshot.forEach((v, k) => docs.set(k, v)); return err(s, g, m); }
        openTx.delete(json.transaction);
        return res(200, { writeResults: json.writes.map(() => ({})), commitTime: new Date(now()).toISOString() });
      }
      if (path === `${root}:runQuery`) {
        const q = json.structuredQuery, col = q.from[0].collectionId;
        const out = [...docs].filter(([n]) => n.startsWith(`${root}/${col}/`) && n.split('/').length === root.split('/').length + 2)
          .filter(([, d]) => matches(d, q.where)).map(([name, d]) => ({ document: { name, fields: d.fields }, readTime: 'x' }));
        return res(200, out.length ? out : [{ readTime: 'x' }]);
      }
      if (method === 'GET') {
        const name = path.split('?')[0];
        const d = docs.get(name);
        return d ? res(200, { name, fields: d.fields }) : err(404, 'NOT_FOUND', 'Document not found');
      }
      return err(400, 'INVALID_ARGUMENT', 'unsupported ' + path);
    }
    if (url.startsWith('https://api.stripe.com/')) {
      const p = url.slice('https://api.stripe.com'.length);
      const params = Object.fromEntries(new URLSearchParams(body));
      const id = n => `${n}_${log.stripe.length + 1}`;
      log.stripe.push({ method, path: p, params, account: opts.headers?.['Stripe-Account'], version: opts.headers?.['Stripe-Version'] });
      if (opts.headers?.Authorization !== 'Bearer sk_test_fake') return res(401, { error: { message: 'Invalid API Key' } });
      if (p === '/v1/accounts' && method === 'POST') return res(200, { id: id('acct') });
      if (p.startsWith('/v1/accounts/') && p.endsWith('/login_links')) return res(200, { url: 'https://connect.stripe.test/login' });
      if (p.startsWith('/v1/accounts/') && method === 'GET') return res(200, { id: p.split('/')[3], details_submitted: true, charges_enabled: true, metadata: {} });
      if (p === '/v1/account_links') return res(200, { url: 'https://connect.stripe.test/onboard' });
      if (p === '/v1/checkout/sessions') return res(200, { id: id('cs'), url: 'https://checkout.stripe.test/' + log.stripe.length, metadata: {} });
      if (p === '/v1/refunds') return res(200, { id: id('re') });
      if (p === '/v1/account') return res(200, { id: 'acct_platform', charges_enabled: true });
      return res(404, { error: { message: 'Unrecognized request URL' } });
    }
    throw new Error('Unexpected fetch ' + url);
  }

  // helpers for tests: put/read documents in plain JS form through the real encoder
  return {
    fetch: fakeFetch, serviceAccount, idToken, log, docs, root,
    abortNextCommit: () => { abortNextCommit = true; },
  };
}
