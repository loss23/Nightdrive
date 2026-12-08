// Crew and volunteers. The host adds shifts to a show (door, merch, load-in…) on the Sales tab and shares a
// sign-up link; people pick shifts at #/crew/<showId>, and get a reminder 3 hours before theirs.
import { html, $, $$, fmt, toast, busy, confirmBox, modal } from '../ui.js';
import { toMs } from '../logic.js';
import { field, appLink, empty } from './parts.js';

const ROLES = ['Door', 'Merch table', 'Load-in', 'Stage help', 'Bar back', 'Photos', 'Cleanup'];
const span = s => `${fmt.time(s.start)} to ${fmt.time(s.end)}`;
const crewUrl = id => { const base = appLink(`show/${id}`); const i = base.indexOf('#/'); return i >= 0 ? `${base.slice(0, i)}#/crew/${id}` : `${new URL(base).origin}/#/crew/${id}`; };
const localInput = ms => { const d = new Date(ms); return new Date(d - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 16); };

// Sales tab card
export async function crewCard(ctx, show) {
  const [crew, people] = await Promise.all([ctx.api.getCrew(show.id).catch(() => null), ctx.api.crewSignups(show.id).catch(() => [])]);
  const shifts = (crew?.shifts || []).slice().sort((a, b) => a.start - b.start);
  const filled = crew?.filled || {}, past = toMs(show.startsAt) < Date.now() - 12 * 3600e3;
  const total = shifts.reduce((a, s) => a + (s.slots || 1), 0), have = shifts.reduce((a, s) => a + Math.min(filled[s.id] || 0, s.slots || 1), 0);
  return {
    html: html`<section class="card crewcard"><div class="row between wrap"><h2 class="h2 flush">Crew and volunteers</h2>
        ${!past ? html`<span class="row">${shifts.length ? html`<button class="btn ghost sm" id="crewLink">Copy sign-up link</button>` : ''}<button class="btn ghost sm" id="crewAdd">Add a shift</button></span>` : ''}</div>
      ${shifts.length ? html`<p class="muted">${have} of ${total} spots filled.${crew.open === false ? ' Sign-ups are closed.' : ''} Volunteers get a reminder 3 hours before their shift.</p>
        <ul class="plain shiftlist">${shifts.map(s => { const who = people.filter(p => (p.shiftIds || []).includes(s.id)); return html`<li>
          <div class="row between wrap"><span><b>${s.role}</b> <span class="muted">${span(s)}</span></span>
            <span class="row"><span class="chip ${(filled[s.id] || 0) >= s.slots ? 'valid' : ''}">${filled[s.id] || 0} of ${s.slots}</span>${!past ? html`<button class="linkish small" data-sedit="${s.id}">Edit</button><button class="linkish small" data-sdel="${s.id}">Remove</button>` : ''}</span></div>
          ${s.note ? html`<p class="small muted">${s.note}</p>` : ''}
          ${who.length ? html`<ul class="plain crewwho">${who.map(p => html`<li><span>${p.name}${p.phone ? html` <a class="small" href="tel:${p.phone}">${p.phone}</a>` : ''}${p.email ? html` <a class="small" href="mailto:${p.email}">${p.email}</a>` : ''}</span><button class="linkish small" data-crm="${p.uid}" data-name="${p.name}">Take off</button></li>`)}</ul>` : ''}</li>`; })}</ul>
        ${!past ? html`<label class="check sm"><input type="checkbox" id="crewOpen" ${crew.open !== false ? 'checked' : ''}> Taking sign-ups</label>` : ''}`
      : html`<p class="muted">Need help on the door, the merch table or load-in? Add shifts, share the sign-up link with friends and fans, and see who’s coming.</p>`}
    </section>`,
    wire(root, reload) {
      const save = async next => ctx.api.saveCrew(show, { shifts: next, open: crew?.open !== false });
      const edit = s => {
        const start = s?.start || toMs(show.startsAt) - 3600e3, hours = s ? (s.end - s.start) / 3600e3 : 2;
        const d = modal(html`<form class="form" id="shF"><h2 class="h2 flush">${s ? 'Edit shift' : 'Add a shift'}</h2>
          ${field('Job', html`<input name="role" required maxlength="40" list="crewRoles" value="${s?.role || ''}" placeholder="Door"><datalist id="crewRoles">${ROLES.map(r => html`<option value="${r}">`)}</datalist>`)}
          <div class="grid2">${field('Starts', html`<input name="start" type="datetime-local" required value="${localInput(start)}">`)}${field('Hours', html`<input name="hours" type="number" min="0.5" max="12" step="0.5" required value="${hours}">`)}</div>
          ${field('People needed', html`<input name="slots" type="number" min="1" max="50" required value="${s?.slots || 2}">`)}
          ${field('Note for volunteers', html`<input name="note" maxlength="200" value="${s?.note || ''}" placeholder="Free entry for the night. Wear black. Ask for Dana at the door.">`)}
          <div class="row end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn">${s ? 'Save' : 'Add shift'}</button></div></form>`);
        $('#shF', d).onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
          const f = e.target, st = new Date(f.start.value).getTime(), len = Number(f.hours.value) * 3600e3;
          if (!(st > Date.now())) throw new Error('Pick a time in the future.');
          const shift = { id: s?.id || Math.random().toString(36).slice(2, 9), role: f.role.value.trim(), start: st, end: st + len, slots: Math.max(1, parseInt(f.slots.value) || 1), note: f.note.value.trim() };
          if (s && shift.slots < (filled[s.id] || 0)) throw new Error(`${filled[s.id]} people already signed up. Take some off first.`);
          await save([...shifts.filter(x => x.id !== shift.id), shift]);
          d.close(); toast(s ? 'Shift saved.' : 'Shift added. Copy the sign-up link and share it.', 'good'); reload();
        }); };
      };
      $('#crewAdd', root)?.addEventListener('click', () => edit(null));
      $$('[data-sedit]', root).forEach(b => b.onclick = () => edit(shifts.find(s => s.id === b.dataset.sedit)));
      $$('[data-sdel]', root).forEach(b => b.onclick = async () => {
        const s = shifts.find(x => x.id === b.dataset.sdel);
        if ((filled[s.id] || 0) > 0) { toast('Take the people off this shift first, so they know.', 'bad'); return; }
        if (!await confirmBox(`Remove the ${s.role} shift?`, 'Remove', true)) return;
        busy(b, async () => { await save(shifts.filter(x => x.id !== s.id)); reload(); });
      });
      $$('[data-crm]', root).forEach(b => b.onclick = async () => { if (!await confirmBox(`Take ${b.dataset.name} off the crew for this show?`, 'Take off', true)) return; busy(b, async () => { await ctx.api.crewRemove(show.id, b.dataset.crm); reload(); }); });
      $('#crewOpen', root)?.addEventListener('change', e => busy(e.target, async () => { await ctx.api.saveCrew(show, { shifts, open: e.target.checked }); toast(e.target.checked ? 'Sign-ups are open.' : 'Sign-ups are closed.', 'good'); }));
      $('#crewLink', root)?.addEventListener('click', async () => { const u = crewUrl(show.id); try { await navigator.clipboard.writeText(u); toast('Sign-up link copied.', 'good'); } catch { modal(html`<div class="form"><h2 class="h2 flush">Sign-up link</h2><input readonly value="${u}" onclick="this.select()"><div class="row end"><button class="btn" data-close>Done</button></div></div>`); } });
    },
  };
}

// #/crew/<showId>: pick shifts
export async function page(ctx, params, showId) {
  const [show, crew] = await Promise.all([ctx.api.getShow(showId), ctx.api.getCrew(showId)]);
  if (!show || !crew) throw new Error('There’s no crew sign-up for this show.');
  const me = ctx.user ? await ctx.api.myCrewSignup(showId).catch(() => null) : null;
  if (ctx.stale()) return;
  const mine = new Set(me?.shiftIds || []), filled = crew.filled || {}, now = Date.now();
  const shifts = (crew.shifts || []).slice().sort((a, b) => a.start - b.start);
  const host = ctx.user?.uid === crew.artistId;
  ctx.main.innerHTML = String(html`<section class="page narrow">
    <h1 class="poster tight">Help run the show</h1>
    <p class="lede"><a href="#/show/${showId}">${show.title}</a>, ${fmt.date(show.startsAt)} at ${show.venue}. ${show.hostName || show.artistName || 'The host'} needs a hand. Pick a shift.</p>
    ${host ? html`<p class="note">This is your show. You manage shifts on the <a href="#/dash?tab=sales&show=${showId}">Sales tab</a>.</p>` : ''}
    ${!ctx.user ? html`<p class="note"><a href="#/signin" id="si">Sign in</a> to sign up for a shift.</p>` : ''}
    ${crew.open === false ? html`<p class="note">Sign-ups are closed.</p>` : ''}
    ${shifts.length ? html`<ul class="plain shiftlist big">${shifts.map(s => { const n = filled[s.id] || 0, full = n >= s.slots, gone = s.start < now, on = mine.has(s.id); return html`<li class="${on ? 'mine' : ''}">
      <div class="row between wrap"><span><b>${s.role}</b><br><span class="muted">${fmt.day(s.start)}, ${span(s)}</span></span>
        ${on ? html`<span class="row"><span class="chip valid">You’re on it</span>${!gone ? html`<button class="linkish small" data-leave="${s.id}">Drop this shift</button>` : ''}</span>`
          : gone ? html`<span class="chip">Started</span>` : full ? html`<span class="chip">Full</span>`
          : ctx.user && !host && crew.open !== false ? html`<button class="btn sm" data-join="${s.id}">Sign up</button>` : html`<span class="small muted">${s.slots - n} spot${s.slots - n === 1 ? '' : 's'} left</span>`}</div>
      ${s.note ? html`<p class="small">${s.note}</p>` : ''}<p class="small muted">${n} of ${s.slots} signed up</p></li>`; })}</ul>` : empty('No shifts yet.')}
    ${mine.size ? html`<p class="small muted">You’ll get a reminder 3 hours before your shift. The host can see your name, email${me?.phone ? ' and phone number' : ''}.</p>` : ''}
  </section>`);
  $('#si')?.addEventListener('click', () => { try { sessionStorage.setItem('bl_after', `#/crew/${showId}`); } catch {} });
  const reload = () => ctx.go(`#/crew/${showId}?r=${Date.now()}`);
  $$('[data-join]').forEach(b => b.onclick = () => {
    const s = shifts.find(x => x.id === b.dataset.join);
    const d = modal(html`<form class="form" id="joinF"><h2 class="h2 flush">${s.role}, ${span(s)}</h2>
      <p class="muted">${show.title}, ${fmt.date(s.start)}. ${s.note || ''}</p>
      ${field('Phone (optional)', html`<input name="phone" type="tel" maxlength="30" value="${me?.phone || ''}" placeholder="So the host can text you on the night">`, 'Only the host sees it.')}
      <div class="row end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn">Sign up</button></div></form>`);
    $('#joinF', d).onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => { await ctx.api.crewSignup(showId, s.id, true, e.target.phone.value.trim()); d.close(); toast('You’re on the crew. The host gets a notification.', 'good'); reload(); }); };
  });
  $$('[data-leave]').forEach(b => b.onclick = async () => { if (!await confirmBox('Drop this shift? The host gets a spot back.', 'Drop shift', true)) return; busy(b, async () => { await ctx.api.crewSignup(showId, b.dataset.leave, false); reload(); }); });
}
