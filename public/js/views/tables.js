// Tables and VIP booths. The host lays them out on a simple room map (#/tables/<showId>) with seats, a price and an
// optional minimum spend; fans pick an open one on the show page and book it for their party.
import { html, $, $$, money, toast, busy, dollarsToCents, centsToDollars, confirmBox } from '../ui.js';
import { toMs, sellerTax, taxOn } from '../logic.js';

const nid = () => 't' + Math.random().toString(36).slice(2, 7);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// the room map: the stage along the top, tables where the host put them
function roomMap(tables, { taken = {}, pick = '', edit = false } = {}) {
  return html`<div class="room ${edit ? 'editing' : ''}" role="${edit ? 'application' : 'group'}" aria-label="Room map">
    <div class="stage" aria-hidden="true">Stage</div>
    ${tables.map(t => html`<button type="button" class="tbl-spot ${t.shape === 'booth' ? 'booth' : ''} ${taken[t.id] ? 'taken' : ''} ${pick === t.id ? 'picked' : ''}"
      data-t="${t.id}" style="left:${t.x}%;top:${t.y}%" ${taken[t.id] && !edit ? 'disabled' : ''}
      aria-label="${t.name}, seats ${t.seats}${taken[t.id] ? ', booked' : t.price ? `, ${money(t.price)}` : ', free'}">
      <b>${t.name}</b><span>${taken[t.id] ? 'Booked' : `${t.seats} seats`}</span></button>`)}
  </div>`;
}

// ---------- fans: on the show page ----------
export async function showSection(ctx, el, s, id) {
  if (!el || !(s.tables || []).length) return;
  const seller = s.hostGroup ? await ctx.api.getGroup(s.hostGroup).catch(() => null) : await ctx.api.getArtist(s.artistId).catch(() => null);
  const g = s.hostGroup ? seller : null, tPct = sellerTax(g && !g.payoutsReady ? await ctx.api.getArtist(s.artistId).catch(() => null) : seller, 'tickets');
  const taken = s.tablesTaken || {}, open = s.tables.filter(t => !taken[t.id]);
  let pick = '';
  const draw = () => {
    const t = s.tables.find(x => x.id === pick);
    el.innerHTML = String(html`<section class="tables card"><h2 class="h2 flush">Tables</h2>
      <p class="muted">${open.length ? `Book a whole table for your group. ${open.length} of ${s.tables.length} open.` : 'Every table is booked.'} Tap one on the map.</p>
      ${roomMap(s.tables, { taken, pick })}
      ${t ? html`<form class="tblpick" id="tblF"><div><b class="h3">${t.name}</b><p class="small muted">Seats up to ${t.seats}${t.min ? `. ${money(t.min)} minimum spend at the venue on the night` : ''}. Everyone at the table gets a ticket, so it covers entry.</p></div>
        ${s.locked && s.artistId !== ctx.user?.uid ? html`<label class="field"><span class="lbl">Password</span><input name="password" required autocomplete="off"></label>` : ''}
        <label class="field"><span class="lbl">How many of you</span><select name="party">${Array.from({ length: t.seats }, (_, i) => html`<option ${i + 1 === t.seats ? 'selected' : ''}>${i + 1}</option>`)}</select></label>
        <p class="total">${t.price ? html`${money(t.price)}${tPct ? html` <span class="taxnote">+ ${money(taxOn(t.price, tPct))} tax</span>` : ''}` : 'Free'}</p>
        <button class="btn">${t.price ? 'Book this table' : 'Reserve this table'}</button>
        <p class="small muted">The table is held for you for 20 minutes while you pay.</p></form>` : ''}
    </section>`);
    $$('[data-t]', el).forEach(b => b.onclick = () => { pick = b.dataset.t; draw(); $('#tblF', el)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
    $('#tblF', el)?.addEventListener('submit', e => {
      e.preventDefault();
      if (!ctx.requireUser()) return;
      busy(e.submitter, async () => {
        const r = await ctx.api.tableCheckout(id, t.id, Number(e.target.party.value), e.target.password?.value.trim() || '');
        if (r.url) location.href = r.url;
        else { toast(`${t.name} is yours. Your tickets are in My stuff.`, 'good'); ctx.go('#/me?tab=tickets'); }
      });
    });
  };
  draw();
}

// ---------- the host: lay out tables, see who booked ----------
export async function editor(ctx, params, id) {
  if (!ctx.requireUser()) return;
  const s = await ctx.api.getShow(id);
  if (!s || s.artistId !== ctx.user.uid) throw new Error('Only the show’s host can set up its tables.');
  const bookings = await ctx.api.tableList(id).catch(() => []);
  if (ctx.stale()) return;
  const taken = s.tablesTaken || {};
  let tables = structuredClone(s.tables || []), sel = tables[0]?.id || '';
  const draw = () => {
    const t = tables.find(x => x.id === sel), locked = t && taken[t.id];
    ctx.main.innerHTML = String(html`<section class="page tablesed">
      <a class="small" href="#/show/${id}">← ${s.title}</a>
      <h1 class="poster tight">Tables</h1>
      <p class="muted">Add the tables and booths people can book for this show. Drag them on the map to where they are in the room. Each booking gives everyone at the table a ticket, so it counts toward capacity${s.capacity ? ` (${s.capacity})` : ''}.</p>
      <div class="tblgrid">
        <div>${roomMap(tables, { taken, pick: sel, edit: true })}
          <div class="row"><button class="btn ghost sm" id="addT">Add a table</button><button class="btn ghost sm" id="addB">Add a booth</button></div></div>
        <div>${t ? html`<form class="card stack" id="tF"><h2 class="h2 flush">${t.name}${locked ? html` <span class="chip valid">Booked</span>` : ''}</h2>
            ${locked ? html`<p class="small muted">It’s booked, so only its name and spot on the map can change.</p>` : ''}
            <label class="field"><span class="lbl">Name</span><input name="name" maxlength="30" required value="${t.name}"></label>
            <div class="grid2"><label class="field"><span class="lbl">Seats</span><input name="seats" type="number" min="1" max="20" required value="${t.seats}" ${locked ? 'disabled' : ''}></label>
              <label class="field"><span class="lbl">Shape</span><select name="shape" ${locked ? 'disabled' : ''}><option value="round" ${t.shape !== 'booth' ? 'selected' : ''}>Table</option><option value="booth" ${t.shape === 'booth' ? 'selected' : ''}>Booth</option></select></label></div>
            <div class="grid2"><label class="field"><span class="lbl">Price to book</span><span class="pmoney"><span aria-hidden="true">$</span><input name="price" inputmode="decimal" value="${centsToDollars(t.price)}" placeholder="0" ${locked ? 'disabled' : ''} aria-label="Price in dollars"></span></label>
              <label class="field"><span class="lbl">Minimum spend (optional)</span><span class="pmoney"><span aria-hidden="true">$</span><input name="min" inputmode="decimal" value="${centsToDollars(t.min)}" placeholder="0" ${locked ? 'disabled' : ''} aria-label="Minimum spend in dollars"></span></label></div>
            <p class="hint">The price is paid online and covers entry for the party. A minimum spend is shown to the people booking; the venue collects it on the night.</p>
            <div class="row between">${locked ? '<span></span>' : html`<button class="btn ghost sm danger" type="button" id="delT">Remove</button>`}<button class="btn ghost sm" type="submit">Apply</button></div></form>`
          : html`<p class="muted">Add a table to start.</p>`}</div>
      </div>
      <div class="row end"><button class="btn" id="saveAll">Save tables</button></div>
      <h2 class="h2">Booked</h2>
      ${bookings.length ? html`<ul class="plain tblbooked">${bookings.map(b => html`<li class="card"><b>${b.tableName}</b> ${b.name || 'Someone'}, party of ${b.party}${b.price ? `, ${money(b.price)}` : ''}</li>`)}</ul>` : html`<p class="muted">No tables booked yet.</p>`}
    </section>`);
    // drag a table on the map
    const room = $('.room');
    $$('[data-t]', room).forEach(b => {
      // keyboard: Enter or Space picks it
      b.onclick = e => { if (e.detail === 0) { sel = b.dataset.t; draw(); } };
      b.onpointerdown = e => {
        e.preventDefault();
        const r = room.getBoundingClientRect(), tb = tables.find(x => x.id === b.dataset.t), x0 = e.clientX, y0 = e.clientY;
        b.setPointerCapture(e.pointerId);
        b.onpointermove = m => {
          if (Math.abs(m.clientX - x0) + Math.abs(m.clientY - y0) < 4) return;
          b.dataset.moved = '1';
          tb.x = Math.round(clamp((m.clientX - r.left) / r.width * 100, 5, 95)); tb.y = Math.round(clamp((m.clientY - r.top) / r.height * 100, 18, 92));
          b.style.left = tb.x + '%'; b.style.top = tb.y + '%';
        };
        b.onpointerup = () => { b.onpointermove = null; if (!b.dataset.moved) { sel = b.dataset.t; draw(); } else delete b.dataset.moved; };
      };
      // arrow keys move the selected table too
      b.onkeydown = e => {
        const d = { ArrowLeft: [-3, 0], ArrowRight: [3, 0], ArrowUp: [0, -3], ArrowDown: [0, 3] }[e.key];
        if (!d) return;
        e.preventDefault();
        const tb = tables.find(x => x.id === b.dataset.t);
        tb.x = clamp(tb.x + d[0], 5, 95); tb.y = clamp(tb.y + d[1], 18, 92); b.style.left = tb.x + '%'; b.style.top = tb.y + '%';
      };
    });
    const add = shape => () => {
      if (tables.length >= 30) return toast('A show can have up to 30 tables.');
      const n = tables.filter(x => (x.shape === 'booth') === (shape === 'booth')).length + 1;
      const t = { id: nid(), name: `${shape === 'booth' ? 'Booth' : 'Table'} ${n}`, seats: shape === 'booth' ? 6 : 4, price: 0, min: 0, shape, x: 17 + (tables.length % 4) * 22, y: 32 + (Math.floor(tables.length / 4) * 20) % 60 };
      tables.push(t); sel = t.id; draw();
    };
    $('#addT').onclick = add('round');
    $('#addB').onclick = add('booth');
    $('#tF')?.addEventListener('submit', e => {
      e.preventDefault();
      const f = e.target, t = tables.find(x => x.id === sel);
      t.name = f.name.value.trim().slice(0, 30) || t.name;
      if (!taken[t.id]) {
        t.seats = clamp(parseInt(f.seats.value) || 1, 1, 20); t.shape = f.shape.value;
        const p = f.price.value.trim() ? dollarsToCents(f.price.value) : 0, m = f.min.value.trim() ? dollarsToCents(f.min.value) : 0;
        if (!(p >= 0) || (p > 0 && p < 50) || p > 500000) return toast('The price has to be $0, or between $0.50 and $5,000.');
        if (!(m >= 0) || m > 5000000) return toast('Check the minimum spend.');
        t.price = p; t.min = m;
      }
      draw(); toast('Applied. Press Save tables to keep it.');
    });
    $('#delT')?.addEventListener('click', () => { tables = tables.filter(x => x.id !== sel); sel = tables[0]?.id || ''; draw(); });
    $('#saveAll').onclick = e => busy(e.currentTarget, async () => {
      const gone = Object.keys(taken).filter(k => !tables.find(x => x.id === k));
      if (gone.length) throw new Error('A booked table can’t be removed.');
      await ctx.api.updateShowDetails(id, { tables: tables.map(t => ({ id: t.id, name: t.name, seats: t.seats, price: t.price || 0, min: t.min || 0, x: t.x, y: t.y, shape: t.shape === 'booth' ? 'booth' : 'round' })) });
      toast('Tables saved.', 'good');
    });
  };
  draw();
}
