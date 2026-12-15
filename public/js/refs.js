// Street team links: remember which link brought someone here (for 14 days), so the sale counts for it.
import { sourceFrom } from './logic.js';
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

// Where someone came from to a show (?src=instagram, or the site that linked them): kept per show for 14 days.
// The first source sticks, unless a later link says where it's from.
const SK = 'nd_src';
export function rememberSource(path, params) {
  const m = path.match(/^\/show\/([A-Za-z0-9_-]+)$/);
  if (!m) return;
  let all = {};
  try { all = JSON.parse(localStorage.getItem(SK)) || {}; } catch {}
  const given = params.src || params.utm_source, cur = all[m[1]];
  if (cur && Date.now() - cur.at < DAYS * 86400e3 && !given) return;
  const src = sourceFrom(given, document.referrer, location.hostname);
  if (!src) return;
  all[m[1]] = { src, at: Date.now() };
  try { localStorage.setItem(SK, JSON.stringify(all)); } catch {}
}
export function sourceFor(showId) {
  try { const r = (JSON.parse(localStorage.getItem(SK)) || {})[showId]; return r && Date.now() - r.at < DAYS * 86400e3 ? r.src : ''; } catch { return ''; }
}
