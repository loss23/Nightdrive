// Show sponsors: up to three per show, each with a name, a logo, a link and how they're credited
// ("Presented by", "Drinks by"…). Shown on the show page, the recap and the flyer. On nightdrive.life the logos
// link through /sp/<showId>/<n>, which counts the click; /sp/<showId>/v counts a view (once per visit).
// The host sees the counts on the Sales tab.
import { html, $, $$, toast, webUrl, imgUrl } from '../ui.js';

export const MAX_SPONSORS = 3;
const CREDITS = ['Presented by', 'Sponsored by', 'Drinks by', 'In partnership with', 'Thanks to'];
const pretty = () => /(^|\.)nightdrive\.life$|\.workers\.dev$/.test(location.hostname);
export const sponsorsOf = s => (Array.isArray(s?.sponsors) ? s.sponsors : []).filter(x => x && x.name)
  .map(x => ({ ...x, url: webUrl(x.url), logo: imgUrl(x.logo) })).slice(0, MAX_SPONSORS);
const href = (s, i, sp) => pretty() ? `/sp/${s.id}/${i}` : sp.url;

// the strip on the show page and the recap: grouped by credit, so "Presented by A and B · Drinks by C"
export function sponsorStrip(s, { label = true } = {}) {
  const list = sponsorsOf(s);
  if (!list.length) return '';
  const groups = [];
  list.forEach((sp, i) => { const g = groups.find(x => x.credit === (sp.credit || CREDITS[0])); const item = { sp, i }; g ? g.items.push(item) : groups.push({ credit: sp.credit || CREDITS[0], items: [item] }); });
  return html`<section class="sponsors" aria-label="Sponsors">${groups.map(g => html`<div class="spgroup">${label ? html`<span class="lbl">${g.credit}</span>` : ''}
    <div class="splogos">${g.items.map(({ sp, i }) => {
      const inner = sp.logo ? html`<img src="${sp.logo}" alt="${sp.name}" loading="lazy">` : html`<span>${sp.name}</span>`;
      return sp.url ? html`<a class="spchip" href="${href(s, i, sp)}" target="_blank" rel="noopener sponsored" title="${sp.name}">${inner}</a>` : html`<span class="spchip" title="${sp.name}">${inner}</span>`;
    })}</div></div>`)}</section>`;
}

// count a view once per visit (only where the Worker is in front of the site)
export function trackSponsorView(s) {
  if (!sponsorsOf(s).length || !pretty()) return;
  const k = `nd_spv_${s.id}`;
  try { if (sessionStorage.getItem(k)) return; sessionStorage.setItem(k, '1'); } catch { /* private mode */ }
  fetch(`/sp/${s.id}/v`, { keepalive: true, credentials: 'omit' }).catch(() => {});
}

// ---------- the editor, in the show form ----------
const row = (sp = {}) => html`<div class="sprow card">
  <div class="sprowtop"><div class="splogo" data-logo>${sp.logo ? html`<img src="${sp.logo}" alt="">` : html`<span class="small muted">Logo</span>`}</div>
    <div class="spfields">
      <div class="grid2"><label class="field sm"><span class="lbl">Name</span><input name="spName" maxlength="60" value="${sp.name || ''}" placeholder="Rocket City Brewing"></label>
        <label class="field sm"><span class="lbl">Credit</span><select name="spCredit">${CREDITS.map(c => html`<option ${c === (sp.credit || CREDITS[0]) ? 'selected' : ''}>${c}</option>`)}</select></label></div>
      <label class="field sm"><span class="lbl">Link (optional)</span><input name="spUrl" inputmode="url" maxlength="300" value="${sp.url || ''}" placeholder="https://"></label>
    </div></div>
  <input type="hidden" name="spLogo" value="${sp.logo || ''}">
  <div class="row"><label class="btn ghost sm">${sp.logo ? 'Change logo' : 'Add logo'}<input type="file" accept="image/*" hidden data-logofile></label>
    <button type="button" class="btn ghost sm" data-rmsp>Remove sponsor</button></div></div>`;

export function sponsorEditor(s) {
  const list = sponsorsOf(s);
  return html`<fieldset class="card doorset"><legend class="lbl">Sponsors</legend>
    <div id="spRows">${list.map(row)}</div>
    <button type="button" class="btn ghost sm" id="addSp" ${list.length >= MAX_SPONSORS ? 'hidden' : ''}>Add a sponsor</button>
    <p class="hint">Up to ${MAX_SPONSORS}. Their logos go on the show page, the recap and your flyer. You’ll see how many people saw them and clicked through on the Sales tab.</p>
  </fieldset>`;
}

// a logo: at most 320px, kept as WebP (or PNG) so transparent logos stay transparent
function logoData(file) {
  return new Promise((res, rej) => {
    if (!file?.type?.startsWith('image/')) return rej(new Error('Choose an image file for the logo.'));
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 320 / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      let url = c.toDataURL('image/webp', 0.9);
      if (!url.startsWith('data:image/webp')) url = c.toDataURL('image/png');
      if (url.length > 90000) url = c.toDataURL('image/webp', 0.6);
      url.length > 90000 ? rej(new Error('That logo is too detailed. Try a simpler or smaller file.')) : res(url);
    };
    img.onerror = () => rej(new Error('Couldn’t read that logo.'));
    img.src = URL.createObjectURL(file);
  });
}

export function wireSponsors(f) {
  const rows = $('#spRows', f), add = $('#addSp', f);
  const sync = () => { add.hidden = rows.children.length >= MAX_SPONSORS; };
  add.onclick = () => { if (rows.children.length < MAX_SPONSORS) rows.insertAdjacentHTML('beforeend', String(row())); sync(); $('.sprow:last-child [name=spName]', rows)?.focus(); };
  rows.addEventListener('click', e => { if (e.target.closest('[data-rmsp]')) { e.target.closest('.sprow').remove(); sync(); } });
  rows.addEventListener('change', async e => {
    if (!e.target.matches('[data-logofile]')) return;
    const r = e.target.closest('.sprow');
    try {
      const url = await logoData(e.target.files[0]);
      $('[name=spLogo]', r).value = url;
      $('[data-logo]', r).innerHTML = `<img src="${url}" alt="">`;
    } catch (err) { toast(err.message, 'bad'); }
  });
}

export function readSponsors(f) {
  return $$('.sprow', f).map(r => {
    const name = $('[name=spName]', r).value.trim().slice(0, 60), url = $('[name=spUrl]', r).value.trim(), logo = $('[name=spLogo]', r).value;
    if (!name && !logo && !url) return null;
    if (!name) throw new Error('Give each sponsor a name.');
    const link = url ? (/^https?:\/\//i.test(url) ? url : `https://${url}`) : '';
    if (link && !/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(link)) throw new Error(`${name}: that link doesn’t look right.`);
    return { name, credit: CREDITS.includes($('[name=spCredit]', r).value) ? $('[name=spCredit]', r).value : CREDITS[0], url: link.slice(0, 300), logo: logo.startsWith('data:image/') ? logo : '' };
  }).filter(Boolean).slice(0, MAX_SPONSORS);
}
