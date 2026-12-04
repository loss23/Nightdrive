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

// Artist desk: Door tab. One show at a time: live counts, every ticket (search by name, check in by hand),
// who scanned what, and the door staff for that show.
export async function doorTab(ctx, params) {
  // event coordinators see “event” where artists see “show”
  const ev = ctx.artist?.kind === 'organizer', show = ev ? 'event' : 'show', Show = ev ? 'Event' : 'Show';
  const [allShows, invites, staff] = await Promise.all([ctx.api.showsByArtist(ctx.user.uid), ctx.api.listDoorInvites(), ctx.api.listDoorStaff()]);
  const up = upcomingOnly(allShows);
  const cur = up.find(s => s.id === params.show) || up[0];
  if (!cur) return { html: empty(`The door page opens for ${show}s happening today or later.`, html`<a class="btn" href="#/dash?tab=shows&new=1">${ev ? 'Add an event' : 'Add a show'}</a>`) };
  const tickets = await ctx.api.ticketsForShow(cur.id);
  const showName = id => { const s = allShows.find(x => x.id === id); return s ? `${fmt.date(s.startsAt)}: ${s.title}` : `A past ${show}`; };
  const team = staff.filter(m => m.all || (m.shows || []).includes(cur.id));
  const links = invites.filter(i => toMs(i.expiresAt) > Date.now() && !(i.maxUses === 1 && i.uses >= 1) && (!i.showId || i.showId === cur.id));
  const who = uid => uid === ctx.user.uid ? 'You' : (staff.find(m => m.uid === uid)?.name || 'Door staff');
  const isToday = new Date(toMs(cur.startsAt)).toDateString() === new Date().toDateString();
  const st = { q: '', filter: 'all' };

  const counts = list => {
    const live = list.filter(t => t.status !== 'refunded');
    return { sold: live.length, inn: live.filter(t => t.status === 'used').length, vip: live.filter(t => t.type === 'vip').length };
  };
  const statsHtml = list => {
    const c = counts(list);
    return html`<div><dt>Checked in</dt><dd>${c.inn}</dd><span class="hint">of ${c.sold}</span></div>
      <div><dt>Still to come</dt><dd>${c.sold - c.inn}</dd></div>
      <div><dt>Tickets</dt><dd>${c.sold}${cur.capacity ? html`<small>/${cur.capacity}</small>` : ''}</dd>${cur.capacity ? html`<span class="hint">${Math.max(0, cur.capacity - (cur.sold || 0))} left to sell</span>` : ''}</div>
      <div><dt>Guest list</dt><dd>${c.vip}</dd></div>`;
  };

  return {
    html: html`
      ${up.length > 1 ? html`<label class="field showpick"><span class="lbl">${Show}</span><select id="dpick">${up.map(s => html`<option value="${s.id}" ${s.id === cur.id ? 'selected' : ''}>${fmt.date(s.startsAt)}: ${s.title}</option>`)}</select></label>` : ''}
      <div class="doorhead">
        <div><h2 class="h2 flush">${cur.title}</h2><p class="muted">${isToday ? 'Tonight' : fmt.date(cur.startsAt)}, ${fmt.time(cur.startsAt)} at ${cur.venue}${cur.ages ? `, ${cur.ages}` : ''}</p></div>
        <div class="row"><a class="btn" href="#/dash?tab=checkin&show=${cur.id}">Scan tickets</a><a class="btn ghost" href="#/dash?tab=guests&show=${cur.id}">Guest list</a><a class="btn ghost" href="#/dash?tab=shows&edit=${cur.id}">Edit ${show}</a></div>
      </div>
      <dl class="kpis" id="dstats" aria-live="polite">${statsHtml(tickets)}</dl>

      <section class="doorsec">
        <div class="sechead"><h2 class="h2 flush">Tickets</h2><span class="small muted" id="dsync">Updates every 20 seconds</span></div>
        <div class="filters">
          <input class="search" id="dq" type="search" placeholder="Search by name or code" aria-label="Search tickets">
          <div class="seg" role="radiogroup" aria-label="Which tickets">
            ${[['all', 'All'], ['waiting', 'Not here yet'], ['in', 'Checked in'], ['vip', 'Guest list']].map(([k, l]) => html`<button role="radio" aria-checked="${k === 'all'}" data-df="${k}">${l}</button>`)}
          </div>
        </div>
        <div class="tblwrap"><table class="tbl"><thead><tr><th>Name</th><th>Code</th><th>Type</th><th>Status</th><th></th></tr></thead><tbody id="drows"></tbody></table></div>
      </section>

      <section class="doorsec">
        <h2 class="h2">Door staff for this ${show} (${team.length})</h2>
        ${team.length ? html`<ul class="plain doorlist">${team.map(m => html`<li class="card row between">
            <span><b>${m.name || m.email || 'Someone'}</b>${m.label ? html` <span class="muted">${m.label}</span>` : ''}<br><span class="small muted">${m.all ? `All your ${show}s` : (m.shows || []).map(showName).join(', ')}. Checked in ${tickets.filter(t => t.usedBy === m.uid).length} here.</span></span>
            <button class="btn ghost sm" data-rmstaff="${m.id}">Remove</button></li>`)}</ul>`
          : html`<p class="muted">No one yet. Only you can scan this ${show}.</p>`}
        <details class="card invite" ${team.length ? '' : 'open'}>
          <summary>Invite door staff</summary>
          <form class="form" id="doorForm">
            <p class="muted">They sign in from the link, then can check tickets in, and nothing else.</p>
            <div class="grid2">
              ${field(`${Show}s`, html`<select name="showId"><option value="${cur.id}">Just this ${show}</option><option value="">All my ${show}s</option></select>`)}
              ${field('Who can use it', html`<select name="maxUses"><option value="1">One person</option><option value="0">Anyone with the link</option></select>`)}
              ${field('Link works for', html`<select name="days"><option value="1">1 day</option><option value="7" selected>7 days</option><option value="30">30 days</option></select>`)}
              ${field('Label (optional)', html`<input name="label" maxlength="60" placeholder="Mike, front door">`)}
            </div>
            <div class="row end"><button class="btn">Make link</button></div>
            <div id="newLink"></div>
          </form>
        </details>
        ${links.length ? html`<h3 class="h3">Open links (${links.length})</h3>
          <ul class="plain doorlist">${links.map(i => html`<li class="card row between">
            <span><b>${i.label || (i.maxUses === 1 ? 'One person' : 'Anyone with the link')}</b><br><span class="small muted">${i.showId ? 'This show' : 'All shows'}. ${i.maxUses === 1 ? 'Not used yet' : `${i.uses || 0} joined`}. Expires ${fmt.date(i.expiresAt)}.</span></span>
            <span class="row"><button class="btn ghost sm" data-copy="${i.id}">Copy link</button><button class="btn ghost sm" data-revoke="${i.id}">Turn off</button></span></li>`)}</ul>` : ''}
      </section>`,
    wire(root) {
      let list = tickets;
      const draw = () => {
        const q = st.q.toLowerCase();
        const rows = list.filter(t => t.status !== 'refunded' || st.filter === 'all')
          .filter(t => st.filter === 'all' || (st.filter === 'waiting' && t.status === 'valid') || (st.filter === 'in' && t.status === 'used') || (st.filter === 'vip' && t.type === 'vip'))
          .filter(t => !q || [t.fanName, t.code, t.inviteLabel].join(' ').toLowerCase().includes(q))
          .sort((a, b) => (a.status === 'used') - (b.status === 'used') || String(a.fanName || '').localeCompare(String(b.fanName || '')));
        $('#drows', root).innerHTML = rows.length ? String(html`${rows.map(t => html`<tr>
            <td><b>${t.fanName || 'Guest'}</b>${t.inviteLabel ? html`<br><span class="small muted">${t.inviteLabel}</span>` : ''}</td>
            <td><code>${t.code}</code></td>
            <td>${t.type === 'vip' ? html`<span class="chip vip">Guest list</span>` : t.price ? 'Paid' : 'Free'}</td>
            <td>${statusChip(t.status)}${t.status === 'used' ? html`<br><span class="small muted">${who(t.usedBy)}${t.usedAt ? `, ${timeAgo(t.usedAt)}` : ''}</span>` : ''}</td>
            <td class="acts">${t.status === 'valid' ? html`<button class="linkish" data-in="${t.code}">Check in</button>` : ''}</td></tr>`)}`)
          : String(html`<tr><td colspan="5" class="muted">${list.length ? 'No tickets match.' : 'No tickets yet.'}</td></tr>`);
        $$('[data-in]', root).forEach(b => b.onclick = async () => {
          const t = list.find(x => x.code === b.dataset.in);
          if (!await confirmBox(`Check in ${t.fanName || 'this guest'} (${t.code}) without scanning?`, 'Check in')) return;
          busy(b, async () => {
            const r = await ctx.api.checkIn(cur.id, t.code);
            if (r.ok) toast(`${t.fanName || 'Guest'} is checked in.`, 'good'); else toast(r.reason, 'bad');
            await refresh();
          });
        });
      };
      const refresh = async () => {
        try {
          list = await ctx.api.ticketsForShow(cur.id);
          if (!$('#dstats', root)) return;
          $('#dstats', root).innerHTML = String(statsHtml(list));
          $('#dsync', root).textContent = `Updated ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}`;
          draw();
        } catch {}
      };
      draw();
      const timer = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 20000);
      window.addEventListener('hashchange', () => clearInterval(timer), { once: true });
      $('#dq', root).oninput = e => { st.q = e.target.value.trim(); draw(); };
      $$('[data-df]', root).forEach(b => b.onclick = () => { st.filter = b.dataset.df; $$('[data-df]', root).forEach(x => x.setAttribute('aria-checked', String(x === b))); draw(); });
      $('#dpick', root)?.addEventListener('change', e => ctx.go(`#/dash?tab=door&show=${e.target.value}`));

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
      const back = () => ctx.go(`#/dash?tab=door&show=${cur.id}&r=${Date.now()}`);
      $$('[data-copy]', root).forEach(b => b.onclick = () => share(b.dataset.copy));
      $$('[data-revoke]', root).forEach(b => b.onclick = async () => {
        if (!await confirmBox('Turn off this link? People who already joined stay on the team until you remove them.', 'Turn off link', true)) return;
        busy(b, async () => { await ctx.api.deleteDoorInvite(b.dataset.revoke); back(); });
      });
      $$('[data-rmstaff]', root).forEach(b => b.onclick = async () => {
        if (!await confirmBox('Remove this person from your door team? They won’t be able to scan any of your shows.', 'Remove', true)) return;
        busy(b, async () => { await ctx.api.removeDoorStaff(b.dataset.rmstaff); back(); });
      });
    },
  };
}
