// Firestore over its REST API, shaped like the small part of firebase-admin that handlers.js uses:
//   db.doc(path).get/set/update/create, db.collection(name).doc(), .where(f, '==', v).get(),
//   db.runTransaction(fn) with tx.get/set/update/create/delete, FieldValue.increment/serverTimestamp.
// Runs anywhere with fetch (Cloudflare Workers, Node 18+). Requests are made with a service-account
// token, so they bypass security rules the same way the Admin SDK does.

export class Ts {
  constructor(ms) { this.ms = ms; }
  toMillis() { return this.ms; }
  toJSON() { return this.ms; }
}

const INC = Symbol('increment'), NOW = Symbol('serverTimestamp');
export const FieldValue = {
  increment: n => ({ [INC]: n }),
  serverTimestamp: () => ({ [NOW]: true }),
};

export function encode(v) {
  if (v === null) return { nullValue: null };
  if (v instanceof Ts) return { timestampValue: new Date(v.ms).toISOString() };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (Array.isArray(v)) return { arrayValue: v.length ? { values: v.map(encode) } : {} };
  switch (typeof v) {
    case 'boolean': return { booleanValue: v };
    case 'number': return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    case 'string': return { stringValue: v };
    case 'object': return { mapValue: { fields: encodeFields(v) } };
  }
  throw new Error('Can’t store value of type ' + typeof v);
}
const encodeFields = o => Object.fromEntries(Object.entries(o).filter(([, x]) => x !== undefined).map(([k, x]) => [k, encode(x)]));

export function decode(v) {
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return v.stringValue;
  if ('timestampValue' in v) return new Ts(Date.parse(v.timestampValue));
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(decode);
  if ('mapValue' in v) return decodeFields(v.mapValue.fields || {});
  if ('referenceValue' in v) return v.referenceValue;
  if ('geoPointValue' in v) return { lat: v.geoPointValue.latitude, lng: v.geoPointValue.longitude };
  if ('bytesValue' in v) return v.bytesValue;
  return null;
}
const decodeFields = f => Object.fromEntries(Object.entries(f).map(([k, x]) => [k, decode(x)]));

const fieldPath = k => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) ? k : '`' + k.replace(/[`\\]/g, '\\$&') + '`';
const AUTO = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const autoId = () => { const b = crypto.getRandomValues(new Uint8Array(20)); return [...b].map(x => AUTO[x % 62]).join(''); };

// kind: 'set' | 'merge' | 'update' | 'create'
function toWrite(name, data, kind) {
  const fields = {}, transforms = [];
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined) continue;
    if (v && typeof v === 'object' && INC in v) transforms.push({ fieldPath: fieldPath(k), increment: encode(v[INC]) });
    else if (v && typeof v === 'object' && NOW in v) transforms.push({ fieldPath: fieldPath(k), setToServerValue: 'REQUEST_TIME' });
    else fields[k] = encode(v);
  }
  const w = { update: { name, fields } };
  if (kind === 'merge' || kind === 'update') w.updateMask = { fieldPaths: Object.keys(fields).map(fieldPath) };
  if (kind === 'update') w.currentDocument = { exists: true };
  if (kind === 'create') w.currentDocument = { exists: false };
  if (transforms.length) w.updateTransforms = transforms;
  return w;
}

export class FirestoreError extends Error {
  constructor(status, body) {
    super(body?.error?.message || `Firestore request failed (${status})`);
    this.status = status;
    this.grpc = body?.error?.status;
  }
}

export function makeFirestore({ projectId, getToken, fetch: f = fetch, database = '(default)' }) {
  const root = `projects/${projectId}/databases/${database}/documents`;
  const base = `https://firestore.googleapis.com/v1/${root}`;

  async function req(method, url, body) {
    const res = await f(url, {
      method,
      headers: { Authorization: `Bearer ${await getToken()}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new FirestoreError(res.status, json);
    return json;
  }

  const snapFrom = (path, doc) => ({
    id: path.split('/').pop(), exists: !!doc,
    data: () => doc ? decodeFields(doc.fields || {}) : undefined,
    ref: docRef(path),
  });

  async function getDoc(path, transaction) {
    const url = `${base}/${path}` + (transaction ? `?transaction=${encodeURIComponent(transaction)}` : '');
    try { return snapFrom(path, await req('GET', url)); }
    catch (e) { if (e.status === 404) return snapFrom(path, null); throw e; }
  }

  async function runQuery(q, transaction) {
    const OPS = { '==': 'EQUAL', 'array-contains': 'ARRAY_CONTAINS', '<': 'LESS_THAN', '<=': 'LESS_THAN_OR_EQUAL', '>': 'GREATER_THAN', '>=': 'GREATER_THAN_OR_EQUAL' };
    const filters = q.filters.map(([f, op, v]) => ({ fieldFilter: { field: { fieldPath: fieldPath(f) }, op: OPS[op], value: encode(v) } }));
    // a subcollection (giveaways/{id}/entries) is queried under its parent document
    const parts = q.col.split('/'), collectionId = parts.pop(), parent = parts.length ? `/${parts.join('/')}` : '';
    const structuredQuery = { from: [{ collectionId, ...(q.group ? { allDescendants: true } : {}) }] };
    if (filters.length === 1) structuredQuery.where = filters[0];
    if (filters.length > 1) structuredQuery.where = { compositeFilter: { op: 'AND', filters } };
    // only these fields come back (to list documents without their big fields, like pictures)
    if (q.fields) structuredQuery.select = { fields: q.fields.map(f => ({ fieldPath: fieldPath(f) })) };
    const rows = await req('POST', `${base}${parent}:runQuery`, { structuredQuery, ...(transaction ? { transaction } : {}) });
    const docs = rows.filter(r => r.document).map(r => snapFrom(r.document.name.slice(root.length + 1), r.document));
    return { docs, size: docs.length, empty: !docs.length };
  }

  const commit = (writes, transaction) => req('POST', `${base}:commit`, { writes, ...(transaction ? { transaction } : {}) });
  const name = path => `${root}/${path}`;

  function docRef(path) {
    return {
      id: path.split('/').pop(), path,
      get: () => getDoc(path),
      set: (d, o) => commit([toWrite(name(path), d, o?.merge ? 'merge' : 'set')]),
      update: d => commit([toWrite(name(path), d, 'update')]),
      create: d => commit([toWrite(name(path), d, 'create')]),
      delete: () => commit([{ delete: name(path) }]),
    };
  }
  // group: a collection-group query (every subcollection with this name, e.g. all posts' replies)
  function query(col, filters = [], group = false, fields = null) {
    return {
      col, filters,
      where: (f, op, v) => {
        if (!['==', 'array-contains', '<', '<=', '>', '>='].includes(op)) throw new Error(`Unsupported query operator ${op}.`);
        return query(col, [...filters, [f, op, v]], group, fields);
      },
      select: (...f) => query(col, filters, group, f),
      get: () => runQuery({ col, filters, group, fields }),
    };
  }

  async function runTransaction(fn, attempts = 5) {
    for (let i = 1; ; i++) {
      const { transaction } = await req('POST', `${base}:beginTransaction`, {});
      const writes = [];
      const tx = {
        get: r => r.path ? getDoc(r.path, transaction) : runQuery(r, transaction),
        set: (r, d, o) => { writes.push(toWrite(name(r.path), d, o?.merge ? 'merge' : 'set')); return tx; },
        update: (r, d) => { writes.push(toWrite(name(r.path), d, 'update')); return tx; },
        create: (r, d) => { writes.push(toWrite(name(r.path), d, 'create')); return tx; },
        delete: r => { writes.push({ delete: name(r.path) }); return tx; },
      };
      let out;
      try {
        out = await fn(tx);
      } catch (e) {
        await req('POST', `${base}:rollback`, { transaction }).catch(() => {});
        throw e;
      }
      try {
        await commit(writes, transaction);
        return out;
      } catch (e) {
        // ABORTED = another request touched the same documents; Firestore asks us to retry.
        if ((e.grpc === 'ABORTED' || e.status === 409) && i < attempts) { await new Promise(r => setTimeout(r, 50 * i * i)); continue; }
        throw e;
      }
    }
  }

  // many documents in one request (missing ones come back with exists: false), in the order asked
  async function getAll(paths) {
    if (!paths.length) return [];
    const rows = await req('POST', `${base}:batchGet`, { documents: paths.map(name) });
    const by = new Map(rows.map(r => [(r.found?.name || r.missing).slice(root.length + 1), r.found || null]));
    return paths.map(p => snapFrom(p, by.get(p) || null));
  }

  return {
    getAll,
    doc: docRef,
    collection: col => ({ ...query(col), doc: id => docRef(`${col}/${id || autoId()}`) }),
    collectionGroup: col => query(col, [], true),
    runTransaction,
  };
}
