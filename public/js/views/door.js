// Door team: artists send a link; whoever opens it and signs in can check tickets in, and nothing else.
// Also the shared scanner panel used by the artist's Check-in page and the door team's Scan page.
import { html, $, $$, fmt, toast, busy, confirmBox, timeAgo, money, modal, raw } from '../ui.js';
import { toMs, normalizeCode, doorPrice, MAX_TICKETS_PER_ORDER, tiersOf, tierLeft, sellerTax, taxOn } from '../logic.js';
import { qrSvg } from '../qr.js';
import { empty, field, statusChip } from './parts.js';
import * as offline from '../door-offline.js';

const doorLink = token => `${location.origin}${location.pathname}#/door/${token}`;
const upcomingOnly = list => list.filter(s => s.status !== 'cancelled' && toMs(s.startsAt) > Date.now() - 24 * 3600e3).sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt));

// Scanner panel. `tickets` is only passed for the artist (door team members can't read ticket lists).
export function scanPanel(ctx, { shows, cur, base, tickets = null }) {
  const live = tickets ? tickets.filter(t => t.status !== 'refunded' && t.status !== 'void') : null;
  const usedStart = tickets ? tickets.filter(t => t.status === 'used').length : (cur.checkedIn || 0);
  const total = live ? live.length : (cur.sold || 0);
  return {
    html: html`<div class="checkin">
      ${shows.length > 1 ? html`<label class="field"><span class="lbl">Show</span><select id="pick">${shows.map(s => html`<option value="${s.id}" ${s.id === cur.id ? 'selected' : ''}>${fmt.date(s.startsAt)}: ${s.title}</option>`)}</select></label>`
        : html`<p class="scanfor"><b>${cur.title}</b><span class="muted">${fmt.date(cur.startsAt)}, ${fmt.time(cur.startsAt)} at ${cur.venue}</span></p>`}
      <div class="scanbox">
        <button class="btn" type="button" id="scanBtn">Scan tickets with camera</button>
        <button class="btn ghost" type="button" id="idBtn">Check ID</button>
        <button class="btn ghost" type="button" id="kioskBtn">Kiosk mode</button>
        <div id="scanner" hidden><div class="camwrap"><video id="cam" playsinline muted></video><span class="aim" aria-hidden="true"></span></div>
          <p class="hint">Hold a ticket’s QR code in the box.</p>
          <button class="btn ghost sm" type="button" id="stopScan">Stop camera</button></div>
      </div>
      <form id="door" class="door">
        <label class="field"><span class="lbl">Ticket code</span><input name="code" autocomplete="off" autocapitalize="characters" placeholder="ABCD-1234" required></label>
        <button class="btn">Check in</button>
      </form>
      <div id="result" aria-live="assertive"></div>
      ${cur.status === 'cancelled' ? '' : html`<details class="card sellbox" id="sellBox">
        <summary>Sell at the door${doorPrice(cur) ? html` <span class="muted">${money(doorPrice(cur))} each</span>` : ''}</summary>
        <form id="sellf" class="row">
          ${(cur.tiers || []).length ? html`<label class="field"><span class="lbl">Type</span><select name="tier">${tiersOf(cur).map(t => html`<option value="${t.id}" data-price="${t.doorPrice}" ${tierLeft(cur, t) === 0 ? 'disabled' : ''}>${t.name}: ${t.doorPrice ? money(t.doorPrice) : 'free'}${tierLeft(cur, t) === 0 ? ' (sold out)' : ''}</option>`)}</select></label>` : ''}
          <label class="field"><span class="lbl">Tickets</span><select name="qty">${Array.from({ length: MAX_TICKETS_PER_ORDER }, (_, i) => html`<option>${i + 1}</option>`)}</select></label>
          <p class="total" id="sellTotal">${doorPrice(cur) ? money(doorPrice(cur)) : 'Free'}</p>
          ${doorPrice(cur) ? html`<button class="btn" name="m" value="cash">Took cash</button><button class="btn ghost" name="m" value="card">Card</button>` : html`<button class="btn" name="m" value="cash">Let them in</button>`}
        </form>
        <p class="hint">Cash sales are checked in right away. For card, the guest scans a code and pays on their phone.</p>
      </details>
      <details class="card sellbox" id="merchBox"><summary>Sell merch</summary><div id="merchArea"><p class="muted">Loading merch…</p></div></details>`}
      <p class="counts"><b id="cin">${usedStart}</b> of ${total} checked in</p>
      <div class="offstate" id="offState" aria-live="polite"></div>
      ${tickets ? html`<details><summary>Guest list</summary><ul class="plain guest">${tickets.map(t => html`<li><code>${t.code}</code> ${t.fanName || 'Guest'} ${statusChip(t.status)}</li>`)}</ul></details>` : ''}
    </div>`,
    wire(root) {
      let stop = null;
      const stopCam = () => { stop?.(); stop = null; const sc = $('#scanner'), sb = $('#scanBtn'); if (sc) sc.hidden = true; if (sb) sb.hidden = false; };
      $('#pick', root)?.addEventListener('change', e => { stopCam(); ctx.go(`${base}${base.includes('?') ? '&' : '?'}show=${e.target.value}`); });
      const f = $('#door', root);
      const bump = n => { $('#cin').textContent = +$('#cin').textContent + n; };
      const verdict = (ok, text, sub = '') => { $('#result').innerHTML = String(html`<p class="verdict ${ok ? 'ok' : 'no'}">${text}${sub ? html`<span class="small">${sub}</span>` : ''}</p>`); navigator.vibrate?.(ok ? 60 : [60, 80, 60]); };
      // card at the door: the guest scans a short link and pays on their phone; this waits for Stripe
      const payByCard = async (data, label) => {
        const r = await ctx.api.doorSale({ showId: cur.id, method: 'card', ...data });
        let done = false;
        const d = modal(html`<div class="paywait"><h2 class="h2 flush">${label}: ${money(r.total)}</h2>
          <p class="muted">Have them scan this with their phone camera and pay.</p>
          <div class="qrbig">${raw(qrSvg(r.payLink, { logo: true, label: 'Payment code' }))}</div>
          <p class="center" id="payState" aria-live="polite">Waiting for payment…</p>
          <div class="row end"><a class="btn ghost sm" href="${r.payLink}" target="_blank" rel="noopener">Pay on this phone</a><button class="btn ghost sm" data-close>Cancel</button></div></div>`);
        d.addEventListener('close', () => { done = true; });
        window.addEventListener('hashchange', () => d.open && d.close(), { once: true });
        const until = Date.now() + 30 * 60e3;
        while (!done && Date.now() < until) {
          await new Promise(res => setTimeout(res, 2500));
          if (done) break;
          const st = await ctx.api.doorSaleStatus(cur.id, r.sessionId).catch(() => null);
          if (st?.paid) { done = true; d.close(); verdict(true, 'Paid by card: let them in', `${st.codes.length} ticket${st.codes.length > 1 ? 's' : ''}`); bump(st.codes.length); return; }
          if (st?.refunded) { done = true; d.close(); verdict(false, 'That payment was refunded: the show filled up first.'); return; }
        }
      };
      // waits for a card payment the buyer makes on their phone; resolves true once paid
      const waitForCard = (r, label, check) => new Promise(resolve => {
        let done = false;
        const d = modal(html`<div class="paywait"><h2 class="h2 flush">${label}: ${money(r.total)}</h2>
          <p class="muted">Have them scan this with their phone camera and pay.</p>
          <div class="qrbig">${raw(qrSvg(r.payLink, { logo: true, label: 'Payment code' }))}</div>
          <p class="center" aria-live="polite">Waiting for payment…</p>
          <div class="row end"><a class="btn ghost sm" href="${r.payLink}" target="_blank" rel="noopener">Pay on this phone</a><button class="btn ghost sm" data-close>Cancel</button></div></div>`);
        d.addEventListener('close', () => { if (!done) { done = true; resolve(false); } });
        (async () => {
          const until = Date.now() + 30 * 60e3;
          while (!done && Date.now() < until) {
            await new Promise(res => setTimeout(res, 2500));
            if (done) return;
            const st = await check().catch(() => null);
            if (st?.paid) { done = true; d.close(); resolve(true); return; }
            if (st?.failed) { done = true; d.close(); verdict(false, 'That payment didn’t go through.'); resolve(false); return; }
          }
        })();
      });
      const collect = r => {
        $('#result').innerHTML = String(html`<div class="verdict due"><b>Collect ${money(r.due)}</b>${r.fanName ? ` from ${r.fanName}` : ''}<span class="small">Reserved, pays at the door${r.tax ? `. Includes ${money(r.tax)} sales tax.` : ""}</span>
          <div class="row"><button class="btn sm" id="dueCash">Took cash</button><button class="btn ghost sm" id="dueCard">Card</button></div></div>`);
        navigator.vibrate?.([40, 60, 40]);
        $('#dueCash').onclick = e => busy(e.currentTarget, async () => {
          const x = await checkIn(r.code, 'cash');
          if (x.ok) { verdict(true, `Paid in cash: let them in${x.fanName ? `: ${x.fanName}` : ''}`); bump(1); } else verdict(false, x.reason);
        });
        if (r.offline) $('#dueCard').hidden = true;
        $('#dueCard').onclick = e => busy(e.currentTarget, () => payByCard({ code: r.code }, r.fanName || 'Reservation'));
      };
      // merch at the door: the host's merch (and the group's, for a group show), cash or card, tax on top
      const mb = $('#merchBox', root);
      if (mb) {
        let items = null, mPct = 0;
        const pick = {};
        const key = (id, size) => `${id}|${size || ''}`;
        const paint = () => {
          const area = $('#merchArea');
          if (!items.length) { area.innerHTML = String(html`<p class="muted">No merch listed${cur.hostGroup ? ' for this show’s host' : ''}. <a href="#/dash?tab=merch">Add merch</a>.</p>`); return; }
          const lines = Object.entries(pick).filter(([, n]) => n > 0).map(([k, n]) => { const [id, size] = k.split('|'); const m = items.find(x => x.id === id); return { m, size, n }; });
          const sub = lines.reduce((a, l) => a + l.m.price * l.n, 0), tax = taxOn(sub, mPct);
          area.innerHTML = String(html`<ul class="plain merchsell">${items.map(m => {
            const sizes = m.sizes?.length ? m.sizes : [''], out = m.stock != null && m.stock !== '' && Number(m.stock) <= 0;
            return sizes.map(sz => { const k = key(m.id, sz), n = pick[k] || 0;
              return html`<li class="${out ? 'out' : ''}"><span class="ms-what"><b>${m.name}</b>${sz ? html` <span class="chip">${sz}</span>` : ''}<span class="small muted">${money(m.price)}${m.stock != null && m.stock !== '' ? ` · ${m.stock} left` : ''}</span></span>
                <span class="stepper"><button type="button" class="btn ghost sm" data-dec="${k}" aria-label="One less ${m.name}${sz ? ` ${sz}` : ''}" ${n ? '' : 'disabled'}>−</button><b aria-live="polite">${n}</b><button type="button" class="btn ghost sm" data-inc="${k}" aria-label="One more ${m.name}${sz ? ` ${sz}` : ''}" ${out ? 'disabled' : ''}>+</button></span></li>`; }); })}</ul>
            <div class="row merchpay"><p class="total">${sub ? money(sub + tax) : '$0'}${sub && tax ? html` <span class="taxnote">incl. ${money(tax)} tax</span>` : ''}</p>
              <button class="btn" type="button" id="mCash" ${sub ? '' : 'disabled'}>Took cash</button><button class="btn ghost" type="button" id="mCard" ${sub ? '' : 'disabled'}>Card</button></div>
            <p class="hint">Needs signal. Stock goes down as you sell, and sales show on the night-of sheet.</p>`);
          $$('[data-inc]', area).forEach(b => b.onclick = () => { pick[b.dataset.inc] = (pick[b.dataset.inc] || 0) + 1; paint(); });
          $$('[data-dec]', area).forEach(b => b.onclick = () => { pick[b.dataset.dec] = Math.max(0, (pick[b.dataset.dec] || 0) - 1); paint(); });
          const sell = method => busy($(method === 'cash' ? '#mCash' : '#mCard'), async () => {
            const its = lines.map(l => ({ merchId: l.m.id, qty: l.n, ...(l.size ? { size: l.size } : {}) })), what = `${lines.reduce((a, l) => a + l.n, 0)} item${lines.length === 1 && lines[0].n === 1 ? '' : 's'}`;
            if (method === 'cash') {
              if (!await confirmBox(`Took ${money(sub + tax)} in cash for ${what}?`, 'Yes, sell')) return;
              const r = await ctx.api.doorMerch({ showId: cur.id, items: its, method: 'cash' });
              verdict(true, `Merch sold: ${money(r.total)} cash`, what);
            } else {
              const r = await ctx.api.doorMerch({ showId: cur.id, items: its, method: 'card' });
              const ok = await waitForCard(r, `Merch, ${what}`, () => ctx.api.doorMerchStatus(cur.id, r.orderId));
              if (!ok) return;
              verdict(true, 'Merch paid by card', what);
            }
            for (const k of Object.keys(pick)) delete pick[k];
            await load();
          });
          $('#mCash', area).onclick = () => sell('cash');
          $('#mCard', area).onclick = () => sell('card');
        };
        const load = async () => {
          const [mine, grp, g, a] = await Promise.all([ctx.api.listMerch(cur.artistId), cur.hostGroup ? ctx.api.groupMerch(cur.hostGroup) : [], cur.hostGroup ? ctx.api.getGroup(cur.hostGroup).catch(() => null) : null, ctx.api.getArtist(cur.artistId).catch(() => null)]);
          items = [...grp, ...mine.filter(m => !m.groupId)].filter(m => m.active !== false);
          mPct = sellerTax(g?.payoutsReady ? g : a, 'merch');
          paint();
        };
        mb.addEventListener('toggle', () => { if (mb.open && !items) load().catch(e => { $('#merchArea').innerHTML = String(html`<p class="alert">${e.message}</p>`); }); });
      }
      const sf = $('#sellf', root);
      if (sf) {
        // the price at the door for the chosen ticket type, plus the seller's sales tax (the group's when the group is paid)
        let tPct = 0;
        const unit = () => sf.tier ? Number(sf.tier.selectedOptions[0]?.dataset.price || 0) : doorPrice(cur);
        const owed = qty => unit() * qty + taxOn(unit(), tPct) * qty;
        sf.qty.onchange = () => { const q = Number(sf.qty.value); $('#sellTotal').innerHTML = unit() ? `${money(owed(q))}${tPct ? ` <span class="taxnote">incl. ${money(taxOn(unit(), tPct) * q)} tax</span>` : ''}` : 'Free'; };
        sf.qty.onchange();
        if (sf.tier) sf.tier.onchange = sf.qty.onchange;
        (async () => {
          const g = cur.hostGroup ? await ctx.api.getGroup(cur.hostGroup).catch(() => null) : null;
          tPct = sellerTax(g?.payoutsReady ? g : await ctx.api.getArtist(cur.artistId).catch(() => null), 'tickets');
          if (tPct && document.body.contains(sf)) sf.qty.onchange();
        })();
        sf.onsubmit = e => {
          e.preventDefault();
          const qty = Number(sf.qty.value), how = e.submitter?.value;
          busy(e.submitter, async () => {
            const tier = sf.tier?.value || '';
            if (how === 'card') return payByCard({ qty, tier }, `${qty} ticket${qty > 1 ? 's' : ''}`);
            if (unit() && !await confirmBox(`Took ${money(owed(qty))} in cash for ${qty} ticket${qty > 1 ? 's' : ''}${tPct ? ', with tax' : ''}?`, 'Yes, sell')) return;
            let r;
            try { r = await ctx.api.doorSale({ showId: cur.id, qty, method: 'cash', tier }); }
            catch (err) { if (!offline.isNetworkError(err)) throw err; offline.queueSale(cur.id, { qty, tier }); r = { total: owed(qty), offline: true }; paintOff(); }
            verdict(true, `Sold ${qty} at the door: let them in`, `${r.total ? `${money(r.total)} cash` : ''}${r.offline ? `${r.total ? '. ' : ''}Saved on this phone; it’s recorded when there’s signal.` : ''}`);
            bump(qty);
            sf.qty.value = '1'; sf.qty.onchange();
          });
        };
      }
      // online first; with no signal, the saved guest list
      const checkIn = async (code, collect = '') => {
        try { const r = await ctx.api.checkIn(cur.id, code, collect); if (r.ok) offline.markUsed(cur.id, code); return r; }
        catch (e) { if (!offline.isNetworkError(e)) throw e; const r = offline.checkOffline(cur.id, code, collect); paintOff(); return r; }
      };
      const check = async code => {
        const r = await checkIn(code);
        if (r.needsPay) { collect(r); return r; }
        $('#result').innerHTML = String(r.ok ? html`<p class="verdict ok ${r.vip ? 'vip' : ''}">${r.vip ? 'Guest list: let them in' : 'Let them in'}${r.fanName ? `: ${r.fanName}` : ''}${r.vip && r.guestOf ? html`<span class="small">Guest list: ${r.guestOf}</span>` : ''}${r.tierName ? html`<span class="tierbig">${r.tierName}</span>` : ''}${r.giveaway ? html`<span class="small">Giveaway winner</span>` : ''}${r.paperNo ? html`<span class="small">Printed ticket No. ${r.paperNo}</span>` : ''}${r.pass ? html`<span class="small">Pass: ${r.pass}</span>` : ''}${r.table ? html`<span class="small">Table: ${r.table}</span>` : ''}${r.offline ? html`<span class="small">Checked against the saved list. It syncs when there’s signal.</span>` : ''}</p>` : html`<p class="verdict no">${r.reason}${r.fanName ? ` (${r.fanName})` : ''}</p>`);
        if (r.ok) $('#cin').textContent = tickets ? +$('#cin').textContent + 1 : (r.checkedIn ?? +$('#cin').textContent + 1);
        navigator.vibrate?.(r.ok ? 60 : [60, 80, 60]);
        return r;
      };
      // offline readiness: save the guest list, show how fresh it is, sync check-ins made without signal
      const paintOff = () => {
        const box = $('#offState'); if (!box) return;
        const l = offline.saved(cur.id), q = offline.queued(cur.id).length + offline.queuedSales(cur.id).length, on = navigator.onLine;
        box.className = 'offstate ' + (on ? (l ? 'ready' : '') : 'off');
        box.innerHTML = String(on
          ? html`<span>${l ? `Ready for no signal: ${Object.keys(l.tickets).length} tickets saved ${offline.ago(l.at)}.` : 'Saving the guest list for when there’s no signal…'}${q ? ` ${q} waiting to send.` : ''}</span>${q ? html`<button class="linkish small" id="syncNow">Send now</button>` : html`<button class="linkish small" id="refreshList">Refresh</button>`}`
          : html`<span><b>No signal.</b> Checking codes against the list saved ${l ? offline.ago(l.at) : '(none saved)'}.${q ? ` ${q} waiting to send.` : ''}</span>`);
        const sb = $('#sellBox'); if (sb) sb.classList.toggle('nosignal', !on);
        $('#syncNow', box)?.addEventListener('click', e => busy(e.target, doSync));
        $('#refreshList', box)?.addEventListener('click', e => busy(e.target, async () => { await offline.prepare(ctx.api, cur.id); paintOff(); }));
      };
      const doSync = async () => {
        if (!offline.queued(cur.id).length && !offline.queuedSales(cur.id).length) return;
        const r = await offline.sync(ctx.api, cur.id);
        if (r.sent || r.sold) toast(`Sent what happened with no signal: ${[r.sent && `${r.sent} check-in${r.sent > 1 ? 's' : ''}`, r.sold && `${r.sold} cash sale${r.sold > 1 ? 's' : ''}`].filter(Boolean).join(' and ')}.`, 'good');
        if (r.conflicts.length) modal(html`<h2 class="h2 flush">Check these tickets</h2>
          <p class="muted">These were let in with no signal, but the server says:</p>
          <ul class="plain">${r.conflicts.map(c => html`<li><code>${c.code}</code> ${c.name} <span class="muted">${c.reason}</span></li>`)}</ul>
          <p class="small muted">Usually the same ticket was shown twice, for example a screenshot.</p>
          <div class="row end"><button class="btn" data-close>OK</button></div>`);
        await offline.prepare(ctx.api, cur.id).catch(() => {});
        paintOff();
      };
      const fresh = async () => { if (!navigator.onLine) return paintOff(); try { await doSync(); await offline.prepare(ctx.api, cur.id); } catch {} paintOff(); };
      paintOff(); fresh();
      const onOnline = () => fresh(), onOffline = () => paintOff();
      window.addEventListener('online', onOnline); window.addEventListener('offline', onOffline);
      const timer = setInterval(fresh, 120e3);
      window.addEventListener('hashchange', () => { clearInterval(timer); window.removeEventListener('online', onOnline); window.removeEventListener('offline', onOffline); }, { once: true });
      f.onsubmit = e => {
        e.preventDefault();
        busy(e.submitter, async () => { await check(normalizeCode(f.code.value)); f.code.value = ''; f.code.focus(); });
      };
      $('#kioskBtn').onclick = async () => (await import('./kiosk.js')).startKiosk(ctx, cur.id, modal);
      // ID check: read the license barcode on this phone; nothing is sent or kept
      $('#idBtn').onclick = async () => {
        const { parseLicense, verdictFor, scanLicense, warmIdReader, torchFor, setTorch } = await import('../idcheck.js');
        warmIdReader();
        const min0 = cur.ages === '18+' ? 18 : 21;
        let stop = null;
        const d = modal(html`<div class="idcheck"><h2 class="h2 flush">Check ID</h2>
          <div class="row"><label class="field inline"><span class="lbl">Must be</span><select id="idMin"><option value="21" ${min0 === 21 ? 'selected' : ''}>21 or older</option><option value="18" ${min0 === 18 ? 'selected' : ''}>18 or older</option></select></label></div>
          <div id="idOut" aria-live="assertive"></div>
          <div class="idcam"><video id="idVid" muted playsinline autoplay></video><span class="idframe" aria-hidden="true"></span><button type="button" class="btn ghost sm idtorch" id="idTorch" hidden aria-pressed="false">Light</button></div>
          <p class="small muted center" id="idHint">Point the camera at the wide barcode on the back of the license. Hold it flat and fill the box.</p>
          <form id="idManual" class="row"><label class="field inline grow"><span class="lbl">Or type the birth date</span><input type="date" name="dob" required max="${new Date().toISOString().slice(0, 10)}"></label><button class="btn ghost sm">Check</button></form>
          <p class="hint">Nothing from the ID is saved or sent. Always look at the photo and the card itself; a barcode can be faked.</p>
          <div class="row end"><button class="btn ghost" data-close>Done</button></div></div>`);
        const show = (id, manual) => {
          const min = Number($('#idMin', d).value), v = verdictFor(id, min), who = [id.first, id.last ? `${id.last[0]}.` : ''].filter(Boolean).join(' ');
          $('#idOut', d).innerHTML = String(html`<div class="idverdict ${v.ok && !v.expired ? 'ok' : 'no'}">
            <b>${v.ok ? `${min}+` : `Under ${min}`}</b><span>Age ${v.age}${who ? `, ${who}` : ''}${id.state ? ` (${id.state})` : ''}</span>
            ${!v.ok ? html`<span>Turns ${min} on ${v.turnsOn.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}.</span>` : ''}
            ${v.expired ? html`<span class="idwarn">This ID expired ${id.expires.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}. Check the house rules before letting them in.</span>` : ''}
            ${manual ? html`<span class="small">Typed in, not scanned.</span>` : ''}</div>`);
          navigator.vibrate?.(v.ok && !v.expired ? 60 : [80, 60, 80]);
        };
        $('#idMin', d).onchange = () => { $('#idOut', d).innerHTML = ''; };
        $('#idManual', d).onsubmit = e => { e.preventDefault(); const [y, m, dd] = e.target.dob.value.split('-').map(Number); show({ dob: new Date(y, m - 1, dd), expires: null, first: '', last: '', state: '' }, true); };
        const hint = $('#idHint', d).textContent;
        $('#idHint', d).textContent = 'Starting the camera…';
        let torchOn = false;
        const wireTorch = () => {
          const b = $('#idTorch', d);
          b.hidden = !torchFor(stop?.track);
          if (torchOn) setTorch(stop.track, true);
          b.onclick = async () => { torchOn = !torchOn; if (await setTorch(stop.track, torchOn)) { b.setAttribute('aria-pressed', torchOn); b.textContent = torchOn ? 'Light off' : 'Light'; } };
        };
        const onText = text => { const id = parseLicense(text); if (!id) { $('#idHint', d).textContent = 'That barcode isn’t a license. Try the wide one on the back.'; return false; } show(id); setTimeout(() => { if (document.body.contains(d)) scanAgain(); }, 2500); return true; };
        try {
          stop = await scanLicense($('#idVid', d), onText);
          $('#idHint', d).textContent = hint; wireTorch();
        } catch (err) {
          const why = err?.name === 'NotAllowedError' ? 'Camera access is blocked for Nightdrive.' : err?.name === 'NotFoundError' ? 'No camera was found.' : /reader/.test(err?.message) ? err.message : 'The camera didn’t start.';
          $('#idHint', d).textContent = /birth date/.test(why) ? why : `${why} You can type the birth date instead.`; $('.idcam', d).hidden = true;
        }
        // keep scanning the next person
        const scanAgain = async () => { try { stop = await scanLicense($('#idVid', d), onText); $('#idHint', d).textContent = hint; wireTorch(); } catch {} };
        d.addEventListener('close', () => stop?.(), { once: true });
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
  const [doorTeams, showTeams] = await Promise.all([ctx.api.myDoorTeams(ctx.user.uid), ctx.api.myShowTeams(ctx.user.uid).catch(() => [])]);
  const lists = await Promise.all(doorTeams.map(async t => {
    const shows = upcomingOnly(await ctx.api.showsByArtist(t.artistId));
    return t.all ? shows : shows.filter(s => (t.shows || []).includes(s.id));
  }));
  // shows where they're a co-host or door help on the show's team
  const fromTeams = await Promise.all(showTeams.filter(t => ['manager', 'door'].includes(t.members?.[ctx.user.uid]?.role)).map(t => ctx.api.getShow(t.id).catch(() => null)));
  if (ctx.stale()) return;
  const seen = new Set(), teams = [...doorTeams, ...showTeams];
  const shows = [...lists.flat(), ...upcomingOnly(fromTeams.filter(Boolean))].filter(s => !seen.has(s.id) && seen.add(s.id)).sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt));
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
    const live = list.filter(t => t.status !== 'refunded' && t.status !== 'void');
    return { sold: live.length, inn: live.filter(t => t.status === 'used').length, vip: live.filter(t => t.type === 'vip').length,
      cash: live.filter(t => t.paidMethod === 'cash').reduce((a, t) => a + (t.price || 0), 0), owed: live.filter(t => t.due && !t.paidAt).length };
  };
  const statsHtml = list => {
    const c = counts(list);
    return html`<div><dt>Checked in</dt><dd>${c.inn}</dd><span class="hint">of ${c.sold}</span></div>
      <div><dt>Still to come</dt><dd>${c.sold - c.inn}</dd></div>
      <div><dt>Tickets</dt><dd>${c.sold}${cur.capacity ? html`<small>/${cur.capacity}</small>` : ''}</dd>${cur.capacity ? html`<span class="hint">${Math.max(0, cur.capacity - (cur.sold || 0))} left to sell</span>` : ''}</div>
      <div><dt>Guest list</dt><dd>${c.vip}</dd></div>
      ${c.cash || c.owed ? html`<div><dt>Cash at the door</dt><dd>${money(c.cash)}</dd>${c.owed ? html`<span class="hint">${c.owed} reservation${c.owed > 1 ? 's' : ''} still to pay</span>` : ''}</div>` : ''}`;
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
            <td>${t.tierName ? html`<b>${t.tierName}</b><br>` : ''}${t.type === 'giveaway' ? html`<span class="chip">Giveaway</span>` : t.type === 'vip' ? html`<span class="chip vip">Guest list</span>` : t.due && !t.paidAt ? html`<span class="chip due">Owes ${money(t.due)}</span>` : t.paidMethod === 'cash' ? 'Cash at door' : t.door && t.paidMethod === 'card' ? 'Card at door' : t.price ? 'Paid' : 'Free'}</td>
            <td>${statusChip(t.status)}${t.status === 'used' ? html`<br><span class="small muted">${who(t.usedBy)}${t.usedAt ? `, ${timeAgo(t.usedAt)}` : ''}</span>` : ''}</td>
            <td class="acts">${t.status === 'valid' ? html`<button class="linkish" data-in="${t.code}">${t.due && !t.paidAt ? 'Took cash, check in' : 'Check in'}</button>` : ''}</td></tr>`)}`)
          : String(html`<tr><td colspan="5" class="muted">${list.length ? 'No tickets match.' : 'No tickets yet.'}</td></tr>`);
        $$('[data-in]', root).forEach(b => b.onclick = async () => {
          const t = list.find(x => x.code === b.dataset.in);
          const owes = t.due && !t.paidAt;
          if (!await confirmBox(owes ? `Took ${money(t.due)} in cash from ${t.fanName || 'this guest'} (${t.code})? They’ll be checked in.` : `Check in ${t.fanName || 'this guest'} (${t.code}) without scanning?`, 'Check in')) return;
          busy(b, async () => {
            const r = await ctx.api.checkIn(cur.id, t.code, owes ? 'cash' : '');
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

// #/pay/:sessionId: the short link in a door payment QR code; sends the guest on to Stripe Checkout.
export async function pay(ctx, params, sid) {
  const p = await ctx.api.getDoorPay(sid).catch(() => null);
  if (ctx.stale()) return;
  if (p && toMs(p.expiresAt) > Date.now()) {
    ctx.main.innerHTML = String(html`<section class="page narrow"><h1 class="poster tight">Paying at the door</h1><p class="lede">${p.title}: ${money(p.total)}. Opening the secure Stripe checkout…</p><a class="btn" href="${p.url}">Continue to payment</a></section>`);
    location.replace(p.url);
    return;
  }
  ctx.main.innerHTML = String(html`<section class="page narrow"><h1 class="poster tight">Payment link expired</h1><p class="lede">Ask the door team for a new code.</p><a class="btn ghost" href="#/">Find shows</a></section>`);
}
