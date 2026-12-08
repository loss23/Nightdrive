// Street team links: remember which link brought someone here (for 14 days), so the sale counts for it.
const KEY = 'nd_refs', DAYS = 14;
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
export function remember(path, ref) {
  const m = path.match(/^\/(show|artist|coordinator)\/([A-Za-z0-9_-]+)$/);
  ref = String(ref || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
  if (!m || !ref) return;
  const all = read(); all[`${m[1] === 'show' ? 's' : 'a'}:${m[2]}`] = { ref, at: Date.now() };
  try { localStorage.setItem(KEY, JSON.stringify(all)); } catch {}
}
export function refFor(show) {
  const all = read(), fresh = r => r && Date.now() - r.at < DAYS * 86400e3 ? r.ref : '';
  return fresh(all[`s:${show.id}`]) || fresh(all[`a:${show.artistId}`]) || '';
}
