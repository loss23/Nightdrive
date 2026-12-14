// Offline check-in: the door's phone keeps a copy of a show's guest list, checks codes against it when
// there's no signal, and sends those check-ins to the server once it's back. Kept in localStorage per show.
//   list:  nd_door_<showId>  { at, tickets: { CODE: { status, name, tier, vip, giveaway, guestOf, due } } }
//   queue: nd_doorq_<showId> [{ code, at, collect }]
const LK = id => `nd_door_${id}`, QK = id => `nd_doorq_${id}`, SK = id => `nd_doors_${id}`;
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };

export const saved = showId => read(LK(showId), null);
export const queued = showId => read(QK(showId), []);
// cash sales made with no signal: [{ qty, tier, at }]
export const queuedSales = showId => read(SK(showId), []);
export const queueSale = (showId, sale) => write(SK(showId), [...queuedSales(showId), { ...sale, at: Date.now() }]);
export const isNetworkError = e => !!e?.offline || !navigator.onLine;

// Downloads the guest list (and keeps check-ins made offline marked as used).
export async function prepare(api, showId) {
  const r = await api.doorList(showId);
  const q = new Set(queued(showId).map(x => x.code));
  const tickets = Object.fromEntries(r.tickets.map(t => [t.code, { ...t, status: q.has(t.code) ? 'used' : t.status }]));
  write(LK(showId), { at: r.at || Date.now(), tickets });
  return { at: r.at, count: r.tickets.length };
}

// A pass's code and its ticket for this show are one entry: marking either marks both.
const twins = (l, code) => { const t = l.tickets[code]; return [code, ...(t?.of ? [t.of] : []), ...Object.values(l.tickets).filter(x => x.of === code).map(x => x.code)]; };
// After an online check-in, keep the saved copy in step so a second scan offline is caught.
export function markUsed(showId, code) {
  const l = saved(showId);
  if (l?.tickets[code]) { for (const c of twins(l, code)) if (l.tickets[c]) { l.tickets[c].status = 'used'; l.tickets[c].due = 0; } write(LK(showId), l); }
}

// Checks a code against the saved list. Same shape as the server's checkIn answer, plus offline: true.
export function checkOffline(showId, code, collect = '') {
  const l = saved(showId);
  if (!l) return { ok: false, offline: true, reason: 'No signal, and this phone doesn’t have the guest list saved. Get signal for a moment to save it.' };
  const t = l.tickets[code];
  if (!t) return { ok: false, offline: true, reason: `No ticket with that code in the saved list (saved ${ago(l.at)}). If they bought just now, check again when there’s signal.` };
  if (t.status === 'used') return { ok: false, offline: true, reason: 'Already checked in.', fanName: t.name, vip: t.vip };
  if (t.status === 'void') return { ok: false, offline: true, reason: `This printed ticket was voided${t.paperNo ? ` (No. ${t.paperNo})` : ''}. Don’t let it in.` };
  if (t.due && collect !== 'cash') return { ok: false, offline: true, needsPay: true, due: t.due, code, fanName: t.name, reason: 'Pay at the door.' };
  for (const c of twins(l, code)) if (l.tickets[c]) { l.tickets[c].status = 'used'; l.tickets[c].due = 0; }
  write(LK(showId), l);
  write(QK(showId), [...queued(showId), { code, at: Date.now(), collect }]);
  return { ok: true, offline: true, code, fanName: t.name, vip: t.vip, guestOf: t.guestOf, tierName: t.tier, giveaway: t.giveaway, paperNo: t.paperNo || 0, pass: t.pass || '' };
}

// Sends check-ins made offline. Returns { sent, conflicts: [{ code, name, reason }] }; anything that still
// can't reach the server stays queued.
let syncing = null;
export function sync(api, showId) {
  if (syncing) return syncing;
  syncing = (async () => {
    const q = queued(showId), left = [], conflicts = [];
    let sent = 0;
    for (const x of q) {
      try {
        const r = await api.checkIn(showId, x.code, x.collect || '');
        if (r.ok) sent++;
        else conflicts.push({ code: x.code, name: r.fanName || saved(showId)?.tickets[x.code]?.name || '', reason: r.reason });
      } catch (e) {
        if (isNetworkError(e)) { left.push(x, ...q.slice(q.indexOf(x) + 1)); break; }
        conflicts.push({ code: x.code, name: '', reason: e.message });
      }
    }
    write(QK(showId), left);
    // then cash sales
    const sq = queuedSales(showId), sleft = [];
    let sold = 0;
    for (const x of sq) {
      try { await api.doorSale({ showId, qty: x.qty, method: 'cash', tier: x.tier || '' }); sold += x.qty; }
      catch (e) {
        if (isNetworkError(e)) { sleft.push(x, ...sq.slice(sq.indexOf(x) + 1)); break; }
        conflicts.push({ code: 'Cash sale', name: `${x.qty} ticket${x.qty > 1 ? 's' : ''}`, reason: `Couldn’t be recorded: ${e.message}` });
      }
    }
    write(SK(showId), sleft);
    return { sent, sold, conflicts, left: left.length + sleft.length };
  })().finally(() => { syncing = null; });
  return syncing;
}

export function ago(ms) {
  const m = Math.round((Date.now() - ms) / 60e3);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
}
