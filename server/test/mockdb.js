// Tiny in-memory stand-in (used by tests and by the web app's demo mode) for the parts of firebase-admin Firestore the handlers use.
export const FieldValue = {
  increment: n => ({ __inc: n }),
  serverTimestamp: () => ({ __ts: true }),
};

const rid = () => Array.from({ length: 20 }, () => 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 56)]).join('');
export function makeDb() {
  const store = new Map();
  const resolve = (prev, data) => {
    const out = { ...(prev || {}) };
    for (const [k, v] of Object.entries(data)) {
      if (v && v.__inc != null) out[k] = (Number(out[k]) || 0) + v.__inc;
      else if (v && v.__ts) out[k] = Date.now();
      else out[k] = v;
    }
    return out;
  };
  const snap = (path, data) => ({ id: path.split('/').pop(), exists: data !== undefined, data: () => data && structuredClone(data), ref: doc(path) });
  const write = {
    set: (path, data, opt) => store.set(path, resolve(opt?.merge ? store.get(path) : {}, data)),
    update: (path, data) => { if (!store.has(path)) throw new Error('update on missing doc ' + path); store.set(path, resolve(store.get(path), data)); },
    create: (path, data) => { if (store.has(path)) throw new Error('already exists ' + path); store.set(path, resolve({}, data)); },
  };
  function doc(path) {
    return {
      id: path.split('/').pop(), path,
      get: async () => snap(path, store.get(path)),
      set: async (d, o) => write.set(path, d, o),
      update: async d => write.update(path, d),
      create: async d => write.create(path, d),
      delete: async () => store.delete(path),
    };
  }
  function query(col, filters = [], group = false) {
    const inCol = p => group ? p.split('/').length % 2 === 0 && p.split('/').at(-2) === col
      : p.startsWith(col + '/') && p.split('/').length === col.split('/').length + 1;
    return {
      where: (f, op, v) => query(col, [...filters, [f, op, v]], group),
      select: () => query(col, filters, group),
      get: async () => {
        const docs = [...store.entries()]
          .filter(([p]) => inCol(p))
          .filter(([, d]) => filters.every(([f, op, v]) => { const n = x => x instanceof Date ? x.getTime() : x?.ms ?? x?.toMillis?.() ?? x; const a = n(d[f]), b = n(v);
            return op === '==' ? d[f] === v : op === 'array-contains' ? (d[f] || []).includes(v) : a == null ? false : op === '<' ? a < b : op === '<=' ? a <= b : op === '>' ? a > b : op === '>=' ? a >= b : true; }))
          .map(([p, d]) => snap(p, d));
        return { docs, size: docs.length, empty: !docs.length };
      },
    };
  }
  const db = {
    store,
    doc,
    getAll: async paths => paths.map(p => snap(p, store.get(p))),
    collection: name => ({ ...query(name), doc: id => doc(`${name}/${id || rid()}`) }),
    collectionGroup: name => query(name, [], true),
    async runTransaction(fn) {
      const ops = [];
      const tx = {
        get: async r => r.path ? snap(r.path, store.get(r.path)) : r.get(),
        set: (r, d, o) => ops.push(() => write.set(r.path, d, o)),
        update: (r, d) => ops.push(() => write.update(r.path, d)),
        create: (r, d) => ops.push(() => write.create(r.path, d)),
        delete: r => ops.push(() => store.delete(r.path)),
      };
      const out = await fn(tx);
      ops.forEach(op => op());
      return out;
    },
    put: (path, data) => store.set(path, structuredClone(data)),
    read: path => store.get(path),
  };
  return db;
}

export function makeStripe() {
  const calls = { sessions: [], refunds: [], accounts: [], transfers: [], taxLocations: [] };
  const taxSettings = {}, taxRegs = {};
  const fees = [], balance = { available: [{ currency: 'usd', amount: 0 }] };
  let n = 0;
  return {
    calls, fees, balanceNow: balance,
    accounts: {
      create: async o => { calls.accounts.push(o); return { id: 'acct_' + (++n) }; },
      retrieve: async id => ({ id, details_submitted: true, charges_enabled: true, capabilities: { card_payments: 'active' }, metadata: {} }),
      createLoginLink: async id => ({ url: 'https://connect.stripe.test/login/' + id }),
    },
    accountLinks: { create: async o => ({ url: 'https://connect.stripe.test/onboard/' + o.account }) },
    checkout: { sessions: { create: async (o, opts) => { const s = { id: 'cs_' + (++n), url: 'https://checkout.stripe.test/' + n, ...o, _account: opts?.stripeAccount, _version: opts?.version }; calls.sessions.push(s); return s; } } },
    // Stripe Tax on a seller's account: settings are pending until a head office is saved
    tax: {
      settings: {
        retrieve: async o => taxSettings[o?.stripeAccount] || { status: 'pending', head_office: null },
        update: async (p, o) => (taxSettings[o?.stripeAccount] = { status: p.head_office ? 'active' : 'pending', head_office: p.head_office, defaults: p.defaults }),
      },
      registrations: {
        list: async (p, o) => ({ data: (taxRegs[o?.stripeAccount] || []).filter(r => !p?.status || p.status === 'all' || r.status === p.status) }),
        create: async (p, o) => { const r = { id: 'taxreg_' + (++n), status: 'active', country: p.country, country_options: p.country_options }; (taxRegs[o?.stripeAccount] ||= []).push(r); return r; },
        update: async (id, p, o) => { const r = (taxRegs[o?.stripeAccount] || []).find(x => x.id === id); if (r && p.expires_at) r.status = 'expired'; return r; },
      },
      locations: { create: async (p, o) => { calls.taxLocations.push({ ...p, _account: o?.stripeAccount }); return { id: 'taxloc_' + (++n) }; } },
    },
    refunds: { create: async (o, opts) => { calls.refunds.push({ ...o, _account: opts?.stripeAccount }); return { id: 're_' + (++n) }; } },
    applicationFees: { list: async p => ({ data: fees.filter(f => f.created >= (p.created?.gte || 0)), has_more: false }) },
    balance: { retrieve: async () => balance },
    transfers: { create: async (o, opts) => { calls.transfers.push({ ...o, _key: opts?.idempotencyKey }); balance.available[0].amount -= o.amount; return { id: 'tr_' + (++n) }; } },
  };
}
