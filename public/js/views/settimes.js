// Set times: the running order of a show ({ name, at, end } in ms), shown on the show page and on tickets
// with what's on now, and edited on the show form.
import { html, $ } from '../ui.js';
import { toMs } from '../logic.js';

const hm = ms => new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
export const sortedSets = s => (s.setTimes || []).filter(x => x?.name && x.at).slice().sort((a, b) => a.at - b.at);

// index of the set playing now (-1 before the first, or after the last ends)
export function nowPlaying(sets, t = Date.now()) {
  for (let i = sets.length - 1; i >= 0; i--) {
    const end = sets[i].end || sets[i + 1]?.at || sets[i].at + 60 * 60e3;
    if (t >= sets[i].at && t < end) return i;
  }
  return -1;
}

export function setTimesBlock(s, { compact = false } = {}) {
  const sets = sortedSets(s);
  if (!sets.length) return '';
  const on = nowPlaying(sets), done = i => Date.now() >= (sets[i].end || sets[i + 1]?.at || sets[i].at + 3600e3);
  return html`<section class="settimes ${compact ? 'compact' : ''}" aria-label="Set times">
    ${compact ? '' : html`<h2 class="h2">Set times</h2>`}
    <ol class="setlist">${sets.map((x, i) => html`<li class="${i === on ? 'on' : done(i) ? 'done' : ''}">
      <time datetime="${new Date(x.at).toISOString()}">${hm(x.at)}${x.end ? html`<span class="muted">–${hm(x.end)}</span>` : ''}</time>
      <span class="setname">${x.name}</span>${i === on ? html`<span class="chip live">On now</span>` : ''}</li>`)}</ol>
  </section>`;
}

// The editor on the show form. Times are entered as clock times on the show's day; a time earlier than
// doors (after midnight) rolls to the next day.
export function setTimesEditor(show = {}) {
  const sets = sortedSets(show);
  const t = ms => ms ? new Date(ms).toTimeString().slice(0, 5) : '';
  const row = (x = {}) => html`<div class="setrow row">
    <input name="setName" placeholder="Who" maxlength="80" value="${x.name || ''}" aria-label="Act">
    <input name="setAt" type="time" value="${t(x.at)}" aria-label="Starts">
    <input name="setEnd" type="time" value="${t(x.end)}" aria-label="Ends (optional)">
    <button type="button" class="btn ghost sm" data-delset aria-label="Remove this set">Remove</button></div>`;
  return html`<fieldset class="setedit"><legend class="lbl">Set times (optional)</legend>
    <p class="small muted">The running order fans see on the show page and their tickets. End times are optional.</p>
    <div id="setRows">${sets.map(row)}</div>
    <button type="button" class="btn ghost sm" id="addSet">Add a set</button>
    <template id="setTpl">${row()}</template></fieldset>`;
}
export function wireSetTimes(root) {
  const rows = $('#setRows', root);
  if (!rows) return;
  $('#addSet', root).onclick = () => { if (rows.children.length < 20) rows.insertAdjacentHTML('beforeend', $('#setTpl', root).innerHTML); };
  rows.addEventListener('click', e => { if (e.target.closest('[data-delset]')) e.target.closest('.setrow').remove(); });
}
// reads the rows against the show's start time
export function readSetTimes(root, startsAt) {
  const base = new Date(toMs(startsAt)), start = base.getTime();
  const at = v => { if (!v) return 0; const [h, m] = v.split(':').map(Number); const d = new Date(base); d.setHours(h, m, 0, 0); let ms = d.getTime(); if (ms < start - 3 * 3600e3) ms += 86400e3; return ms; };
  return [...(root.querySelectorAll('.setrow'))].map(r => {
    const name = r.querySelector('[name=setName]').value.trim().slice(0, 80), a = at(r.querySelector('[name=setAt]').value);
    let e = at(r.querySelector('[name=setEnd]').value);
    if (e && e <= a) e += 86400e3;
    return name && a ? { name, at: a, ...(e ? { end: e } : {}) } : null;
  }).filter(Boolean).sort((x, y) => x.at - y.at).slice(0, 20);
}
