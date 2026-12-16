// Show-day tickets: one tap from anywhere, full screen, works with bad signal at the venue.
import { loadLooks, lookAttrs } from '../ticketlook.js';
import { html, $, $$, fmt, raw, mapsLink, money } from '../ui.js';
import { qrSvg, ticketPayload } from '../qr.js';
import { toMs } from '../logic.js';
import { agesBadge } from './parts.js';
import { setTimesBlock } from './settimes.js';

const KEY = uid => `nd_tix_${uid}`;
const soonWindow = t => { const ms = toMs(t.startsAt), now = Date.now(); return ms - now < 18 * 3600e3 && now - ms < 6 * 3600e3; };

// Keep the next few days of tickets on the phone so they open even without signal.
export function cacheTickets(uid, tickets) {
  const keep = tickets.filter(t => t.status !== 'refunded' && toMs(t.startsAt) > Date.now() - 8 * 3600e3 && toMs(t.startsAt) < Date.now() + 4 * 86400e3)
    .map(t => ({ code: t.code, showId: t.showId, showTitle: t.showTitle, artistName: t.artistName, venue: t.venue, startsAt: toMs(t.startsAt), status: t.status, type: t.type || '', ages: t.ages || '', tierName: t.tierName || '', due: t.due || 0, paidAt: t.paidAt ? 1 : 0 }));
  try { localStorage.setItem(KEY(uid), JSON.stringify(keep)); } catch {}
  return keep;
}
export function cachedTickets(uid) { try { return JSON.parse(localStorage.getItem(KEY(uid)) || '[]'); } catch { return []; } }

// Tickets for a show starting within 18 hours (or that started less than 6 hours ago).
export const soonTickets = tickets => tickets.filter(t => t.status !== 'refunded' && soonWindow(t)).sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt));

const dayWord = t => {
  const d = new Date(toMs(t)), today = new Date();
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(today).setHours(0, 0, 0, 0)) / 864e5);
  return days <= 0 ? (d.getHours() >= 17 ? 'Tonight' : 'Today') : 'Tomorrow';
};

// The strip under the header on every page.
export function renderStrip(ctx) {
  const bar = $('#tonight-bar');
  if (!bar) return;
  const soon = ctx.soonTickets || [];
  const onPage = location.hash.startsWith('#/tonight');
  bar.hidden = !soon.length || onPage;
  if (bar.hidden) return;
  const t = soon[0], n = soon.filter(x => x.showId === t.showId).length;
  bar.innerHTML = html`<a href="#/tonight"><span class="tb-when">${dayWord(t.startsAt)}</span><span class="tb-what"><b>${t.showTitle}</b> at ${fmt.time(t.startsAt)}</span><span class="tb-btn">Show ticket${n > 1 ? 's' : ''}</span></a>`;
}

// #/tonight: the full-screen ticket.
export async function page(ctx, params) {
  if (!ctx.requireUser()) return;
  let tickets, offline = false;
  try { tickets = await ctx.api.myTickets(); cacheTickets(ctx.user.uid, tickets); }
  catch { tickets = cachedTickets(ctx.user.uid); offline = true; }
  if (ctx.stale()) return;
  const upcoming = tickets.filter(t => t.status !== 'refunded' && toMs(t.startsAt) > Date.now() - 6 * 3600e3).sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt));
  const showId = params.show || upcoming[0]?.showId;
  const mine = upcoming.filter(t => t.showId === showId);
  if (!mine.length) {
    ctx.main.innerHTML = String(html`<section class="page narrow tonight"><h1 class="poster tight">Your ticket</h1>
      <div class="empty"><p>${offline ? 'You’re offline and there are no saved tickets for the next few days.' : 'No tickets for the next few days.'}</p>
      <a class="btn" href="#/me?tab=tickets">All my tickets</a></div></section>`);
    return;
  }
  const t0 = mine[0];
  let i = Math.min(Number(params.i) || 0, mine.length - 1);
  const otherShows = [...new Map(upcoming.filter(t => t.showId !== showId).map(t => [t.showId, t])).values()].slice(0, 3);
  ctx.main.innerHTML = String(html`<section class="page narrow tonight">
    <p class="tn-when">${dayWord(t0.startsAt)}, ${fmt.time(t0.startsAt)}</p>
    <h1 class="tn-title">${t0.showTitle}</h1>
    <p class="tn-sub">${t0.artistName} at ${t0.venue}</p>
    ${t0.ages ? html`<p class="tn-ages">${agesBadge(t0.ages)} Have your photo ID ready.</p>` : ''}
    <div class="tn-card" id="tnCard"></div>
    ${mine.length > 1 ? html`<div class="tn-nav"><button class="btn ghost" id="prev" aria-label="Previous ticket">Previous</button><span id="tnCount" aria-live="polite"></span><button class="btn ghost" id="next" aria-label="Next ticket">Next</button></div>` : ''}
    <p class="hint center">Turn your brightness up and show this at the door.${offline ? ' You’re offline; this is the copy saved on your phone.' : ''}</p>
    <div id="tnPerks"></div>
    <div id="tnSets"></div>
    <div class="row center"><a class="btn ghost" href="${mapsLink({ venue: t0.venue })}" target="_blank" rel="noopener">Directions</a><a class="btn ghost" href="#/show/${t0.showId}">Show details</a></div>
    ${otherShows.length ? html`<p class="center small muted">Also coming up: ${otherShows.map((t, k) => html`${k ? ', ' : ''}<a href="#/tonight?show=${t.showId}">${t.showTitle}</a>`)}</p>` : ''}
  </section>`);
  // the host's ticket design (saved on the phone, so it shows with no signal)
  let lk = lookAttrs(null);
  const band = () => lk.cls ? html`<div class="tkband ${lk.cls}" style="${lk.style}"><span class="sartist">${t0.artistName}</span><b>${t0.showTitle}</b><span>${fmt.date(t0.startsAt)}, ${fmt.time(t0.startsAt)}</span></div>` : '';
  const draw = () => {
    const t = mine[i];
    $('#tnCard').classList.toggle('has-band', !!lk.cls);
    $('#tnCard').innerHTML = String(html`${band()}<div class="tn-qr ${t.status === 'used' ? 'used' : ''}">${raw(qrSvg(ticketPayload(t.code)))}</div>
      <p class="tn-code"><code>${t.code}</code>${t.type === 'vip' ? html` <span class="chip vip">Guest list</span>` : ''}${t.tierName ? html` <span class="chip">${t.tierName}</span>` : ''}${t.status === 'used' ? html` <span class="chip used">Checked in</span>` : ''}${t.due && !t.paidAt && t.status === 'valid' ? html` <span class="chip due">Pay ${money(t.due)} at the door</span>` : ''}</p>`);
    if ($('#tnCount')) $('#tnCount').textContent = `Ticket ${i + 1} of ${mine.length}`;
  };
  draw();
  // perks near the venue (needs signal)
  if (!offline) Promise.all([import('./perks.js'), ctx.api.getShow(showId)]).then(async ([pk, sh]) => {
    if (!sh || !$('#tnPerks')) return;
    const n = pk.perksFor(await pk.livePerks(ctx), { ...sh, id: showId }).length;
    if (n) { $('#tnPerks').innerHTML = String(html`<div class="row center"><button class="btn ghost" id="tnPerkBtn">Perks nearby (${n})</button></div>`); $('#tnPerkBtn').onclick = () => pk.openForTicket(ctx, mine.filter(t => t.status === 'valid' || t.status === 'used'), { ...sh, id: showId }); }
  }).catch(() => {});
  loadLooks(ctx, [showId]).then(m => { if (m[showId] && $('#tnCard')) { lk = lookAttrs(m[showId]); draw(); } }).catch(() => {});
  // set times, saved on the phone too so they show with bad signal
  const SK = `nd_sets_${showId}`, paintSets = setTimes => { const b = $('#tnSets'); if (b && setTimes?.length) b.innerHTML = String(setTimesBlock({ setTimes }, { compact: true })); };
  try { paintSets(JSON.parse(localStorage.getItem(SK) || 'null')); } catch {}
  if (!offline) ctx.api.getShow(showId).then(s => { if (!s) return; try { localStorage.setItem(SK, JSON.stringify(s.setTimes || [])); } catch {} paintSets(s.setTimes); }).catch(() => {});
  $('#prev')?.addEventListener('click', () => { i = (i - 1 + mine.length) % mine.length; draw(); });
  $('#next')?.addEventListener('click', () => { i = (i + 1) % mine.length; draw(); });
  // swipe between tickets
  let x0 = null;
  $('#tnCard').addEventListener('touchstart', e => { x0 = e.touches[0].clientX; }, { passive: true });
  $('#tnCard').addEventListener('touchend', e => { if (x0 == null || mine.length < 2) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 50) { i = (i + (dx < 0 ? 1 : -1) + mine.length) % mine.length; draw(); } x0 = null; });
  // keep the screen on while the ticket is up
  let lock = null;
  const wake = async () => { try { lock = await navigator.wakeLock?.request('screen'); } catch {} };
  wake();
  const onVis = () => { if (document.visibilityState === 'visible' && location.hash.startsWith('#/tonight')) wake(); };
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('hashchange', () => { lock?.release?.(); document.removeEventListener('visibilitychange', onVis); }, { once: true });
}
