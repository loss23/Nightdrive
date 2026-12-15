// Ticket designs: a host picks a style, two colors and an optional photo for their show's tickets
// (ticketLooks/{showId}). Fans see it on their tickets in My stuff and on the door screen. The QR code itself
// always stays black on white so scanners read it.
import { html, $, $$, fmt, raw, toast, shrinkImage } from './ui.js';
import { TICKET_STYLES, LOOK_PHOTO_MAX, cleanLook } from './logic.js';

// readable text color on a background color
const lum = hex => { const n = parseInt(hex.slice(1), 16), c = [n >> 16, (n >> 8) & 255, n & 255].map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]; };
export const inkOn = hex => /^#[0-9a-f]{6}$/i.test(hex || '') && lum(hex) > .32 ? '#14101c' : '#ffffff';

// class and inline style for an element that wears the design; '' when there is none
export function lookAttrs(look) {
  if (!look?.style || !TICKET_STYLES.some(s => s.id === look.style)) return { cls: '', style: '' };
  let l;
  try { l = cleanLook(look); } catch { return { cls: '', style: '' }; }
  const vars = [`--tk1:${l.c1}`, `--tk2:${l.c2}`, `--tkink1:${inkOn(l.c1)}`, `--tkink2:${inkOn(l.c2)}`];
  // the photo sits under a dark wash so the words stay readable; the host picks how dark (at least a quarter)
  if (l.photo) vars.push(`--tkimg:url('${l.photo}')`, `--tkfade:${Math.max(25, l.fade) / 100}`);
  return { cls: `lk lk-${l.style}${l.photo ? ' lk-photo' : ''}`, style: vars.join(';') };
}

// Looks for a set of shows. Kept on the phone too, so tickets keep their design with no signal.
const CACHE = 'nd_looks';
const readCache = () => { try { return JSON.parse(localStorage.getItem(CACHE) || '{}'); } catch { return {}; } };
export async function loadLooks(ctx, ids) {
  const cache = readCache(), out = {};
  ids = [...new Set(ids)].slice(0, 30);
  await Promise.all(ids.map(async id => {
    try { out[id] = navigator.onLine === false ? cache[id] || null : await ctx.api.ticketLook(id); }
    catch { out[id] = cache[id] || null; }
  }));
  // keep the latest few with photos, all without
  const next = { ...cache, ...out };
  for (const k of Object.keys(next)) if (!next[k]) delete next[k];
  const photos = Object.keys(next).filter(k => next[k].photo);
  for (const k of photos.slice(0, Math.max(0, photos.length - 8))) delete next[k];
  try { localStorage.setItem(CACHE, JSON.stringify(next)); } catch {}
  return out;
}

// a ticket like the one in My stuff, for the host's preview
export function sampleTicket({ title, artist, startsAt, venue }, look) {
  const a = lookAttrs(look);
  return html`<article class="ticket ${a.cls}" style="${a.style}" aria-label="Ticket preview">
    <div class="tear" aria-hidden="true"><span class="tday">${fmt.day(startsAt)}</span><span class="tnum">${fmt.dnum(startsAt)}</span><span class="tmon">${fmt.mon(startsAt)}</span></div>
    <div class="sbody"><span class="sartist">${artist || 'Your name'}</span><span class="stitle">${title || 'Your show'}</span>
      <span class="smeta">${fmt.time(startsAt)} at ${venue || 'the venue'}</span>
      <ul class="codes"><li><span class="qrbtn sample" aria-hidden="true"><span></span></span><span><code>ABCD-1234</code> <span class="chip valid">Valid</span></span></li></ul></div></article>`;
}

// the host's editor, inside the show form
export function lookEditor(look) {
  const l = look?.style ? look : null, st = TICKET_STYLES.find(s => s.id === l?.style) || TICKET_STYLES[0];
  return html`<fieldset class="card lookset" id="lookSet"><legend class="lbl">Ticket design</legend>
    <p class="hint">How tickets to this show look in fans’ My stuff and on their phone at the door. The QR code always stays black on white so it scans.</p>
    <label class="check"><input type="checkbox" name="lookOn" ${l ? 'checked' : ''}> Design my own tickets</label>
    <div id="lookBox" ${l ? '' : 'hidden'}>
      <fieldset class="lookstyles"><legend class="lbl">Style</legend>
        ${TICKET_STYLES.map(s => html`<label class="lookstyle"><input type="radio" name="lookStyle" value="${s.id}" ${s.id === st.id ? 'checked' : ''} data-c1="${s.c1}" data-c2="${s.c2}">
          <span class="ls-swatch lk lk-${s.id}" style="--tk1:${s.c1};--tk2:${s.c2};--tkink1:${inkOn(s.c1)};--tkink2:${inkOn(s.c2)}"><span class="tear"></span></span><span>${s.name}</span></label>`)}
      </fieldset>
      <div class="grid2">
        <label class="field"><span class="lbl">Main color</span><input type="color" name="lookC1" value="${l?.c1 || st.c1}"></label>
        <label class="field"><span class="lbl">Second color</span><input type="color" name="lookC2" value="${l?.c2 || st.c2}"></label>
      </div>
      <div class="field"><span class="lbl">Background photo <span class="muted">(optional)</span></span>
        <div class="row lookphoto"><label class="btn ghost sm">${l?.photo ? 'Change photo' : 'Add a photo'}<input type="file" accept="image/*" hidden id="lookFile"></label>
          <button type="button" class="btn ghost sm" id="lookNoPhoto" ${l?.photo ? '' : 'hidden'}>Remove photo</button></div>
        <input type="hidden" name="lookPhoto" value="${l?.photo || ''}"></div>
      <label class="field" id="lookFadeBox" ${l?.photo ? '' : 'hidden'}><span class="lbl">Darken the photo so words stay readable</span>
        <input type="range" name="lookFade" min="25" max="90" step="5" value="${Math.max(25, l?.fade ?? 55)}"></label>
      <p class="lbl">Preview</p>
      <div id="lookPreview" class="lookpreview"></div>
      <button type="button" class="linkish small" id="lookReset">Back to this style’s colors</button>
    </div>
  </fieldset>`;
}
// the design in the form, or null for Nightdrive's default
export function readLook(form) {
  if (!form.lookOn?.checked) return null;
  return { style: form.lookStyle.value, c1: form.lookC1.value, c2: form.lookC2.value, photo: form.lookPhoto.value, fade: Number(form.lookFade.value) };
}
export function wireLookEditor(form, sample) {
  const box = $('#lookBox', form), prev = $('#lookPreview', form);
  if (!box) return;
  const paint = () => {
    box.hidden = !form.lookOn.checked;
    $('#lookFadeBox', form).hidden = !form.lookPhoto.value;
    $('#lookNoPhoto', form).hidden = !form.lookPhoto.value;
    prev.innerHTML = String(sampleTicket(sample(), readLook(form) || { style: form.lookStyle.value, c1: form.lookC1.value, c2: form.lookC2.value }));
  };
  form.lookOn.addEventListener('change', paint);
  $$('[name=lookStyle]', form).forEach(r => r.addEventListener('change', () => { form.lookC1.value = r.dataset.c1; form.lookC2.value = r.dataset.c2; paint(); }));
  ['lookC1', 'lookC2', 'lookFade'].forEach(n => form[n].addEventListener('input', paint));
  ['title', 'venue', 'date', 'time'].forEach(n => form[n]?.addEventListener('input', paint));
  $('#lookReset', form).onclick = () => { const r = $('[name=lookStyle]:checked', form); form.lookC1.value = r.dataset.c1; form.lookC2.value = r.dataset.c2; paint(); };
  $('#lookNoPhoto', form).onclick = () => { form.lookPhoto.value = ''; paint(); };
  $('#lookFile', form).onchange = async e => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      // small enough to keep on fans' phones
      let url = '';
      for (const [w, q] of [[720, .72], [560, .62], [420, .55]]) {
        const blob = await shrinkImage(f, w, q);
        url = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
        if (url.length <= LOOK_PHOTO_MAX) break;
      }
      if (url.length > LOOK_PHOTO_MAX) throw new Error('That photo is too detailed for a ticket. Try a simpler one.');
      form.lookPhoto.value = url; paint();
    } catch (err) { toast(err.message || 'Couldn’t use that photo.', 'bad'); }
    e.target.value = '';
  };
  paint();
}
