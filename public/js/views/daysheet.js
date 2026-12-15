// Day sheet (#/daysheet/<showId>): the night's schedule, contacts and notes for everyone working the show.
// The host edits it (and can tell the lineup and team it changed); acts on the lineup and the team read it.
// It prints on one page.
import { html, $, $$, fmt, toast, busy } from '../ui.js';

const NOTES = [['loadIn', 'Load-in', 'Where to load in, which door, who lets you in'], ['parking', 'Parking', 'Where acts and crew park'],
  ['hospitality', 'Hospitality', 'Drinks, food, green room, guest list spots'], ['wifi', 'Wi-Fi', 'Network and password'], ['other', 'Anything else', 'Backline, merch table, curfew, settlement']];
const hm = ms => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
// a time on the show's day; times before 6 AM count as after midnight
const atOn = (startsAt, t) => { const [h, m] = t.split(':').map(Number), d = new Date(startsAt); d.setHours(h, m, 0, 0); if (h < 6 && new Date(startsAt).getHours() >= 6) d.setDate(d.getDate() + 1); return d.getTime(); };

// a first draft from what the show already has: doors an hour before, the start, and the set times
function draft(show) {
  const rows = [{ at: show.startsAt - 3 * 3600e3, what: 'Load-in' }, { at: show.startsAt - 2 * 3600e3, what: 'Soundcheck' }, { at: show.startsAt - 3600e3, what: 'Doors' }];
  if (show.setTimes.length) show.setTimes.forEach(x => rows.push({ at: x.at, what: x.name }));
  else rows.push({ at: show.startsAt, what: 'Show starts' });
  return rows;
}

export async function page(ctx, params, id) {
  if (!ctx.requireUser()) return;
  const d = await ctx.api.daySheet(id);
  if (ctx.stale()) return;
  const { show, host, lineup } = d, sh = d.sheet;
  const editing = host && (params.edit || !sh);
  const schedule = sh?.schedule?.length ? sh.schedule : draft(show);
  const contacts = sh?.contacts?.length ? sh.contacts : host ? [{ role: 'Host', name: show.hostName, phone: '' }] : [];
  const notes = sh?.notes || {};
  const maps = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([show.venue, show.address, show.city].filter(Boolean).join(', '))}`;
  const acts = [...lineup.map(x => x.name), ...show.otherArtists];

  if (!editing) {
    ctx.main.innerHTML = String(html`<section class="page narrow daysheet">
      <div class="row between noprint"><a class="small" href="#/show/${id}">← ${show.title}</a>
        <span class="row">${host ? html`<a class="btn ghost sm" href="#/daysheet/${id}?edit=1">Edit</a>` : ''}<button class="btn ghost sm" id="prt">Print</button></span></div>
      <p class="ds-kicker">Day sheet</p>
      <h1 class="poster tight">${show.title}</h1>
      <p class="ds-when">${fmt.date(show.startsAt)}</p>
      <p><b>${show.venue}</b>${show.address ? html`, ${show.address}` : ''}${show.city && !show.address.includes(show.city) ? html`, ${show.city}` : ''} <a class="noprint" href="${maps}" target="_blank" rel="noopener">Map</a></p>
      ${!sh ? html`<p class="muted">The host hasn’t filled this in yet. Here’s what the show page says so far.</p>` : ''}
      <h2 class="h2">Schedule</h2>
      <ol class="plain ds-sched">${schedule.map(r => html`<li><time>${fmt.time(r.at)}</time><span>${r.what}</span></li>`)}</ol>
      ${acts.length ? html`<h2 class="h2">Lineup</h2><p>${acts.join(', ')}</p>` : ''}
      ${contacts.length ? html`<h2 class="h2">Contacts</h2><ul class="plain ds-contacts">${contacts.map(c => html`<li><span class="muted">${c.role}</span> <b>${c.name}</b> ${c.phone ? html`<a href="tel:${c.phone.replace(/[^\d+]/g, '')}">${c.phone}</a>` : ''}</li>`)}</ul>` : ''}
      ${NOTES.filter(([k]) => notes[k]).map(([k, label]) => html`<h2 class="h2">${label}</h2><p class="ds-note">${notes[k]}</p>`)}
      ${sh?.updatedAt ? html`<p class="small muted">Updated ${fmt.date(sh.updatedAt)}, ${fmt.time(sh.updatedAt)}.</p>` : ''}
    </section>`);
    $('#prt').onclick = () => window.print();
    return;
  }

  const row = r => html`<div class="ds-row"><input type="time" name="t" value="${r ? hm(r.at) : ''}" aria-label="Time"><input name="w" maxlength="80" value="${r?.what || ''}" placeholder="What happens" aria-label="What happens"><button type="button" class="btn ghost sm" data-rm aria-label="Remove this row">×</button></div>`;
  const crow = c => html`<div class="ds-row ds-crow"><input name="cr" maxlength="40" value="${c?.role || ''}" placeholder="Role" aria-label="Role"><input name="cn" maxlength="60" value="${c?.name || ''}" placeholder="Name" aria-label="Name"><input name="cp" maxlength="30" inputmode="tel" value="${c?.phone || ''}" placeholder="Phone" aria-label="Phone"><button type="button" class="btn ghost sm" data-rm aria-label="Remove this contact">×</button></div>`;
  ctx.main.innerHTML = String(html`<section class="page narrow daysheet">
    <a class="small" href="#/show/${id}">← ${show.title}</a>
    <h1 class="poster tight">Day sheet</h1>
    <p class="muted">${fmt.date(show.startsAt)} at ${show.venue}. Everyone on the lineup${acts.length ? ` (${acts.join(', ')})` : ''} and your show team can open it.</p>
    <form id="dsF" class="stack">
      <h2 class="h2">Schedule</h2>
      <div id="sched">${schedule.map(row)}</div>
      <button type="button" class="btn ghost sm" id="addRow">Add a time</button>
      <h2 class="h2">Contacts</h2>
      <div id="cons">${contacts.map(crow)}</div>
      <button type="button" class="btn ghost sm" id="addCon">Add a contact</button>
      ${NOTES.map(([k, label, ph]) => html`<label class="field"><span class="lbl">${label}</span><textarea name="n_${k}" rows="2" maxlength="1000" placeholder="${ph}">${notes[k] || ''}</textarea></label>`)}
      <label class="check"><input type="checkbox" name="tell" ${sh ? '' : 'checked'}> Tell the lineup and team it changed</label>
      <div class="row end">${sh ? html`<a class="btn ghost" href="#/daysheet/${id}">Cancel</a>` : ''}<button class="btn">Save day sheet</button></div>
    </form>
  </section>`);
  const f = $('#dsF');
  f.addEventListener('click', e => { if (e.target.matches('[data-rm]')) e.target.closest('.ds-row').remove(); });
  $('#addRow').onclick = () => { $('#sched').insertAdjacentHTML('beforeend', String(row(null))); $$('#sched input[name=t]').at(-1).focus(); };
  $('#addCon').onclick = () => { $('#cons').insertAdjacentHTML('beforeend', String(crow(null))); $$('#cons input[name=cr]').at(-1).focus(); };
  f.onsubmit = e => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const sched = $$('#sched .ds-row').map(r => ({ t: $('[name=t]', r).value, what: $('[name=w]', r).value.trim() })).filter(r => r.t || r.what);
      if (sched.some(r => !r.t || !r.what)) throw new Error('Each schedule row needs a time and what happens.');
      const r = await ctx.api.saveDaySheet({ showId: id, tell: f.tell.checked,
        schedule: sched.map(x => ({ at: atOn(show.startsAt, x.t), what: x.what })),
        contacts: $$('#cons .ds-row').map(c => ({ role: $('[name=cr]', c).value, name: $('[name=cn]', c).value, phone: $('[name=cp]', c).value })),
        notes: Object.fromEntries(NOTES.map(([k]) => [k, f[`n_${k}`].value])) });
      toast(r.told ? `Saved. ${r.told} ${r.told === 1 ? 'person was' : 'people were'} told.` : 'Day sheet saved.', 'good');
      ctx.go(`#/daysheet/${id}`);
    });
  };
}
