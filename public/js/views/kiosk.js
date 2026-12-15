// Self check-in kiosk (#/kiosk/<showId>): a tablet at the door, signed in as the host or someone on the door team.
// Guests hold their ticket's QR up to the camera and get a big welcome (or "see the door staff"). The screen stays
// on, it works offline from the saved guest list, and leaving takes the PIN set when it started.
import { html, $, toast, modal } from '../ui.js';
import { normalizeCode } from '../logic.js';
import * as offline from '../door-offline.js';

const PK = id => `nd_kiosk_${id}`;

export async function page(ctx, params, id) {
  if (!ctx.requireUser()) return;
  const show = await ctx.api.getShow(id);
  if (!show) throw new Error('Show not found.');
  const conf = (() => { try { return JSON.parse(sessionStorage.getItem(PK(id))) || null; } catch { return null; } })();
  if (!conf) { ctx.go(`#/dash?tab=checkin&show=${id}`); return; }
  await offline.prepare(ctx.api, id).catch(() => {});
  if (ctx.stale()) return;
  document.documentElement.classList.add('kiosk-on');
  ctx.main.innerHTML = String(html`<section class="kiosk" id="kiosk">
    <header class="k-top"><span class="k-brand">Nightdrive</span><span class="k-show">${show.title}</span><button class="k-exit" id="kExit" aria-label="Leave kiosk mode">Staff</button></header>
    <div class="k-stage" id="kStage">
      <div class="k-cam ${conf.facing === 'environment' ? '' : 'mirror'}"><video id="kVid" playsinline muted></video><span class="k-aim" aria-hidden="true"></span></div>
      <h1 class="k-ask">Hold your ticket’s QR code up to the camera</h1>
      <p class="k-sub">Turn your screen brightness up. Printed tickets work too.</p>
    </div>
    <div class="k-result" id="kResult" hidden aria-live="assertive"></div>
  </section>`);

  let busyScan = false, resetT = null, stop = null, lock = null;
  const result = (ok, big, small) => {
    const r = $('#kResult');
    r.className = `k-result ${ok ? 'ok' : 'no'}`; r.hidden = false;
    r.innerHTML = String(html`<div class="k-mark" aria-hidden="true">${ok ? '✓' : '!'}</div><h1>${big}</h1>${small ? html`<p>${small}</p>` : ''}`);
    navigator.vibrate?.(ok ? 80 : [100, 80, 100]);
    clearTimeout(resetT);
    resetT = setTimeout(() => { r.hidden = true; busyScan = false; }, ok ? 2600 : 4200);
  };
  const check = async code => {
    if (busyScan) return;
    busyScan = true;
    let r;
    try { r = await ctx.api.checkIn(id, code, ''); if (r.ok) offline.markUsed(id, code); }
    catch (e) { r = offline.isNetworkError(e) ? offline.checkOffline(id, code, '') : { ok: false, reason: e.message }; }
    if (r.ok) {
      const first = String(r.fanName || '').split(' ')[0];
      result(true, first && !/^(walk-up|printed)/i.test(first) ? `Welcome, ${first}!` : 'Welcome in!', [r.tierName, r.table ? `Table: ${r.table}` : '', r.vip ? 'VIP guest list' : ''].filter(Boolean).join(' · '));
    } else if (r.needsPay) result(false, 'Please see the door staff', 'Your reservation is paid at the door.');
    else if (/already/i.test(r.reason || '')) result(false, 'This ticket was already used', 'Please see the door staff.');
    else result(false, 'Please see the door staff', /another show|isn’t for this show|for a different/i.test(r.reason || '') ? 'This ticket is for a different show.' : 'We couldn’t check this ticket in.');
  };
  try {
    const { startScanner } = await import('../scanner.js');
    const { codeFromScan } = await import('../qr.js');
    stop = await startScanner($('#kVid'), text => { const c = codeFromScan(text); if (c) check(normalizeCode(c)); }, { repeatMs: 5000, facing: conf.facing || 'user' });
  } catch (e) { $('.k-ask').textContent = 'The camera didn’t start. Ask the door staff to check you in.'; }
  // keep the screen awake
  const wake = async () => { try { lock = await navigator.wakeLock?.request('screen'); } catch {} };
  wake();
  const onVis = () => { if (document.visibilityState === 'visible') wake(); };
  document.addEventListener('visibilitychange', onVis);
  const leave = () => { stop?.(); lock?.release?.().catch(() => {}); clearTimeout(resetT); document.removeEventListener('visibilitychange', onVis); document.documentElement.classList.remove('kiosk-on'); sessionStorage.removeItem(PK(id)); };
  // leaving takes the PIN
  $('#kExit').onclick = () => {
    const d = modal(html`<form class="stack" id="kPin"><h2 class="h2 flush">Staff only</h2>
      <label class="field"><span class="lbl">PIN to leave kiosk mode</span><input name="pin" type="password" inputmode="numeric" autocomplete="off" required></label>
      <div class="row end"><button class="btn ghost" type="button" data-close>Back to the kiosk</button><button class="btn">Leave</button></div></form>`);
    $('#kPin', d).onsubmit = e => {
      e.preventDefault();
      if (e.target.pin.value !== conf.pin) { toast('That PIN isn’t right.'); e.target.pin.value = ''; return; }
      d.close(); leave(); document.exitFullscreen?.().catch(() => {}); ctx.go(`#/dash?tab=checkin&show=${id}`);
    };
  };
}

// from the door screen: set a PIN and which camera, then start
export function startKiosk(ctx, showId, modal) {
  const d = modal(html`<form class="stack" id="kF"><h2 class="h2 flush">Self check-in kiosk</h2>
    <p class="muted">Set this phone or tablet at the door. Guests scan their own tickets; you can keep checking people in from your phone too.</p>
    <label class="field"><span class="lbl">Staff PIN to leave kiosk mode</span><input name="pin" inputmode="numeric" pattern="[0-9]{4,8}" minlength="4" maxlength="8" required placeholder="4 to 8 digits" autocomplete="off"></label>
    <label class="field"><span class="lbl">Camera</span><select name="facing"><option value="user">Front camera (guests face the screen)</option><option value="environment">Back camera</option></select></label>
    <p class="hint">The screen stays on while the kiosk runs. Plug it in.</p>
    <div class="row end"><button class="btn ghost" type="button" data-close>Cancel</button><button class="btn">Start kiosk</button></div></form>`);
  $('#kF', d).onsubmit = e => {
    e.preventDefault();
    sessionStorage.setItem(PK(showId), JSON.stringify({ pin: e.target.pin.value, facing: e.target.facing.value }));
    d.close();
    document.documentElement.requestFullscreen?.().catch(() => {});
    ctx.go(`#/kiosk/${showId}`);
  };
}
