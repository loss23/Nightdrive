// Door team: artists send a link; whoever opens it and signs in can check tickets in, and nothing else.
// Also the shared scanner panel used by the artist's Check-in page and the door team's Scan page.
import { html, $, $$, fmt, toast, busy, confirmBox, timeAgo } from '../ui.js';
import { toMs, normalizeCode } from '../logic.js';
import { empty, field, statusChip } from './parts.js';

const doorLink = token => `${location.origin}${location.pathname}#/door/${token}`;
const upcomingOnly = list => list.filter(s => s.status !== 'cancelled' && toMs(s.startsAt) > Date.now() - 24 * 3600e3).sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt));

// Scanner panel. `tickets` is only passed for the artist (door team members can't read ticket lists).
export function scanPanel(ctx, { shows, cur, base, tickets = null }) {
  const live = tickets ? tickets.filter(t => t.status !== 'refunded') : null;
  const usedStart = tickets ? tickets.filter(t => t.status === 'used').length : (cur.checkedIn || 0);
  const total = live ? live.length : (cur.sold || 0);
  return {
    html: html`<div class="checkin">
      ${shows.length > 1 ? html`<label class="field"><span class="lbl">Show</span><select id="pick">${shows.map(s => html`<option value="${s.id}" ${s.id === cur.id ? 'selected' : ''}>${fmt.date(s.startsAt)}: ${s.title}</option>`)}</select></label>`
        : html`<p class="scanfor"><b>${cur.title}</b><span class="muted">${fmt.date(cur.startsAt)}, ${fmt.time(cur.startsAt)} at ${cur.venue}</span></p>`}
      <div class="scanbox">
        <button class="btn" type="button" id="scanBtn">Scan tickets with camera</button>
        <div id="scanner" hidden><div class="camwrap"><video id="cam" playsinline muted></video><span class="aim" aria-hidden="true"></span></div>
          <p class="hint">Hold a ticket’s QR code in the box.</p>
          <button class="btn ghost sm" type="button" id="stopScan">Stop camera</button></div>
      </div>
      <form id="door" class="door">
        <label class="field"><span class="lbl">Ticket code</span><input name="code" autocomplete="off" autocapitalize="characters" placeholder="ABCD-1234" required></label>
        <button class="btn">Check in</button>
      </form>
      <div id="result" aria-live="assertive"></div>
      <p class="counts"><b id="cin">${usedStart}</b> of ${total} checked in</p>
      ${tickets ? html`<details><summary>Guest list</summary><ul class="plain guest">${tickets.map(t => html`<li><code>${t.code}</code> ${t.fanName || 'Guest'} ${statusChip(t.status)}</li>`)}</ul></details>` : ''}
    </div>`,
    wire(root) {
      let stop = null;
      const stopCam = () => { stop?.(); stop = null; const sc = $('#scanner'), sb = $('#scanBtn'); if (sc) sc.hidden = true; if (sb) sb.hidden = false; };
      $('#pick', root)?.addEventListener('change', e => { stopCam(); ctx.go(`${base}${base.includes('?') ? '&' : '?'}show=${e.target.value}`); });
      const f = $('#door', root);
      const check = async code => {
        const r = await ctx.api.checkIn(cur.id, code);
        $('#result').innerHTML = String(r.ok ? html`<p class="verdict ok ${r.vip ? 'vip' : ''}">${r.vip ? 'VIP: let them in' : 'Let them in'}${r.fanName ? `: ${r.fanName}` : ''}${r.vip && r.guestOf ? html`<span class="small">Guest list: ${r.guestOf}</span>` : ''}</p>` : html`<p class="verdict no">${r.reason}${r.fanName ? ` (${r.fanName})` : ''}</p>`);
        if (r.ok) $('#cin').textContent = tickets ? +$('#cin').textContent + 1 : (r.checkedIn ?? +$('#cin').textContent + 1);
        navigator.vibrate?.(r.ok ? 60 : [60, 80, 60]);
        return r;
      };
      f.onsubmit = e => {
        e.preventDefault();
        busy(e.submitter, async () => { await check(normalizeCode(f.code.value)); f.code.value = ''; f.code.focus(); });
      };
      $('#scanBtn').onclick = e => busy(e.currentTarget, async () => {
        const { startScanner } = await import('../scanner.js');
        const { codeFromScan } = await import('../qr.js');
        $('#scanner').hidden = false;
        try {
          stop = await startScanner($('#cam'), async text => {
            const code = codeFromScan(text);
            if (!code) { $('#result').innerHTML = String(html`<p class="verdict no">That isn’t a Nightdrive ticket.</p>`); return; }
            await check(code).catch(err => toast(err.message, 'bad'));
          });
          $('#scanBtn').hidden = true;
        } catch (err) { $('#scanner').hidden = true; throw err; }
      });
      $('#stopScan').onclick = stopCam;
      window.addEventListener('hashchange', stopCam, { once: true });
    },
  };
}

// #/scan: the door team's page. Shows from every artist whose team you're on.
export async function scan(ctx, params) {
  if (!ctx.requireUser()) return;
  const teams = await ctx.api.myDoorTeams(ctx.user.uid);
  const lists = await Promise.all(teams.map(async t => {
    const shows = upcomingOnly(await ctx.api.showsByArtist(t.artistId));
    return t.all ? shows : shows.filter(s => (t.shows || []).includes(s.id));
  }));
  if (ctx.stale()) return;
  const shows = lists.flat().sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt));
  const cur = shows.find(s => s.id === params.show) || shows[0];
  if (!teams.length || !cur) {
    ctx.main.innerHTML = String(html`<section class="page narrow"><h1 class="poster tight">Scan tickets</h1>
      ${empty(teams.length ? 'No upcoming shows to scan right now.' : 'You’re not on a door team yet. Ask the artist for a door link.')}</section>`);
    return;
  }
  const panel = scanPanel(ctx, { shows, cur, base: '#/scan' });
  ctx.main.innerHTML = String(html`<section class="page narrow">
    <div class="deskhead"><h1 class="poster tight">Scan tickets</h1><span class="muted">Door team for ${cur.artistName}</span></div>
    ${panel.html}
  </section>`);
  panel.wire(ctx.main);
}

// #/door/:token: someone opened a door link.
export async function join(ctx, params, token) {
  let inv = null;
  if (ctx.user) { try { inv = await ctx.api.getDoorInvite(token); } catch { inv = null; } }
  if (ctx.stale()) return;
  const expired = inv && toMs(inv.expiresAt) < Date.now();
  ctx.main.innerHTML = String(html`<section class="page narrow">
    <h1 class="poster tight">Door team</h1>
    <div class="card doorjoin">
      ${!ctx.user ? html`<p>You’ve been invited to scan tickets at the door. Sign in to join.</p>
          <div class="row"><a class="btn" href="#/signin" id="si">Sign in to join</a></div>`
      : !inv ? html`<p>This door link doesn’t work anymore. Ask the artist for a new one.</p>`
      : expired ? html`<p>This door link has expired. Ask ${inv.artistName || 'the artist'} for a new one.</p>`
      : html`<p><b>${inv.artistName}</b> invited you to scan tickets ${inv.showId ? 'at one of their shows' : 'at their shows'}.</p>
          <p class="muted">You’ll only be able to check tickets in. You can’t see sales or change anything.</p>
          <div class="row"><button class="btn" id="joinDoor">Join the door team</button></div>`}
    </div>
  </section>`);
  $('#si')?.addEventListener('click', () => { try { sessionStorage.setItem('bl_after', `#/door/${token}`); } catch {} });
  $('#joinDoor')?.addEventListener('click', e => busy(e.currentTarget, async () => {
    const r = await ctx.api.claimDoor(token);
    await ctx.refresh();
    toast(`You’re on ${r.artistName}’s door team.`, 'good');
    ctx.go(r.showId ? `#/scan?show=${r.showId}` : '#/scan');
  }));
}

// Artist desk: Door team tab.
export async function teamTab(ctx, params) {
  const [shows, invites, staff] = await Promise.all([ctx.api.showsByArtist(ctx.user.uid), ctx.api.listDoorInvites(), ctx.api.listDoorStaff()]);
  const up = upcomingOnly(shows);
  const showName = id => { const s = shows.find(x => x.id === id); return s ? `${fmt.date(s.startsAt)}: ${s.title}` : 'A past show'; };
  const liveInv = invites.filter(i => toMs(i.expiresAt) > Date.now() && !(i.maxUses === 1 && i.uses >= 1));
  return {
    html: html`
      <form class="card form" id="doorForm">
        <h2 class="h2">Invite door staff</h2>
        <p class="muted">Send the link to whoever is working the door, like a manager or a friend. They sign in, then can check tickets in, and nothing else.</p>
        <div class="grid2">
          ${field('Shows', html`<select name="showId"><option value="">All my shows</option>${up.map(s => html`<option value="${s.id}" ${params.show === s.id ? 'selected' : ''}>${fmt.date(s.startsAt)}: ${s.title}</option>`)}</select>`)}
          ${field('Who can use it', html`<select name="maxUses"><option value="1">One person</option><option value="0">Anyone with the link</option></select>`)}
          ${field('Link works for', html`<select name="days"><option value="1">1 day</option><option value="7" selected>7 days</option><option value="30">30 days</option></select>`)}
          ${field('Label (optional)', html`<input name="label" maxlength="60" placeholder="Mike, front door">`)}
        </div>
        <div class="row end"><button class="btn">Make link</button></div>
        <div id="newLink"></div>
      </form>
      <h2 class="h2">Door team (${staff.length})</h2>
      ${staff.length ? html`<ul class="plain doorlist">${staff.map(m => html`<li class="card row between">
          <span><b>${m.name || m.email || 'Someone'}</b>${m.label ? html` <span class="muted">${m.label}</span>` : ''}<br><span class="small muted">${m.all ? 'All shows' : (m.shows || []).map(showName).join(', ')}</span></span>
          <button class="btn ghost sm" data-rmstaff="${m.id}">Remove</button></li>`)}</ul>`
        : empty('No one yet. Make a link and send it to your door staff.')}
      ${liveInv.length ? html`<h2 class="h2">Open links (${liveInv.length})</h2>
        <ul class="plain doorlist">${liveInv.map(i => html`<li class="card row between">
          <span><b>${i.label || (i.maxUses === 1 ? 'One person' : 'Anyone with the link')}</b><br><span class="small muted">${i.showId ? showName(i.showId) : 'All shows'}. ${i.maxUses === 1 ? 'Not used yet' : `${i.uses || 0} joined`}. Expires ${fmt.date(i.expiresAt)}.</span></span>
          <span class="row"><button class="btn ghost sm" data-copy="${i.id}">Copy link</button><button class="btn ghost sm" data-revoke="${i.id}">Turn off</button></span></li>`)}</ul>` : ''}`,
    wire(root) {
      const share = async token => {
        const url = doorLink(token);
        if (navigator.share) { try { await navigator.share({ title: 'Door team for ' + (ctx.artist?.name || 'my show'), text: 'Open this to scan tickets at the door.', url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
        try { await navigator.clipboard.writeText(url); toast('Link copied. Send it to your door staff.', 'good'); } catch { prompt('Copy this link:', url); }
      };
      $('#doorForm', root).onsubmit = e => {
        e.preventDefault();
        busy(e.submitter, async () => {
          const v = Object.fromEntries(new FormData(e.target));
          const { token } = await ctx.api.createDoorInvite({ showId: v.showId, maxUses: Number(v.maxUses), days: Number(v.days), label: v.label.trim() });
          $('#newLink', root).innerHTML = String(html`<div class="newlink"><code>${doorLink(token)}</code><button type="button" class="btn sm" id="shareNew">${navigator.share ? 'Share link' : 'Copy link'}</button></div>`);
          $('#shareNew', root).onclick = () => share(token);
          await share(token);
        });
      };
      $$('[data-copy]', root).forEach(b => b.onclick = () => share(b.dataset.copy));
      $$('[data-revoke]', root).forEach(b => b.onclick = async () => {
        if (!await confirmBox('Turn off this link? People who already joined stay on the team until you remove them.', 'Turn off link', true)) return;
        busy(b, async () => { await ctx.api.deleteDoorInvite(b.dataset.revoke); ctx.go('#/dash?tab=door&r=' + Date.now()); });
      });
      $$('[data-rmstaff]', root).forEach(b => b.onclick = async () => {
        if (!await confirmBox('Remove this person from your door team? They won’t be able to scan anymore.', 'Remove', true)) return;
        busy(b, async () => { await ctx.api.removeDoorStaff(b.dataset.rmstaff); ctx.go('#/dash?tab=door&r=' + Date.now()); });
      });
    },
  };
}
