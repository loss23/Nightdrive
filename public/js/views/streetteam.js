// Street team links on the Sales tab: a link per promoter (or bandmate, or flyer), and what each one sold.
import { html, $, $$, money, toast, busy, confirmBox, modal } from '../ui.js';
import { field, appLink } from './parts.js';

const url = (l, show) => { const base = appLink(l.showId ? `show/${show.id}` : `${show.hostKind === 'organizer' ? 'coordinator' : 'artist'}/${show.artistId}`); return `${base}${base.includes('?') ? '&' : '?'}ref=${l.id}`; };

export async function refCard(ctx, show, live, paidAmt) {
  const links = (await ctx.api.myRefLinks().catch(() => [])).filter(l => !l.showId || l.showId === show.id);
  const by = {};
  for (const t of live) { const k = t.ref || ''; (by[k] ||= { n: 0, rev: 0 }); by[k].n++; by[k].rev += paidAmt(t); }
  const rows = links.map(l => ({ l, ...(by[l.id] || { n: 0, rev: 0 }) })).sort((a, b) => b.n - a.n);
  const owed = r => Math.round(r.rev * (r.l.cutPct || 0) / 100);
  const widget = by.embed, direct = by[''] || { n: 0, rev: 0 };
  return {
    html: html`<section class="card refcard"><div class="row between wrap"><h2 class="h2 flush">Street team</h2><button class="btn ghost sm" id="newRef">New link</button></div>
      <p class="muted">Give each promoter, bandmate or flyer its own ticket link and see who sold what. You can set a cut to pay them; Nightdrive tracks it, you pay them yourself.</p>
      ${rows.length || widget ? html`<div class="tblwrap"><table class="tbl"><thead><tr><th>Link</th><th class="num">Tickets</th><th class="num">Sales</th><th class="num">Their cut</th><th></th></tr></thead><tbody>
        ${rows.map(r => html`<tr${r.l.off ? html` class="dim"` : ''}><td><b>${r.l.name}</b><br><span class="small muted">${r.l.showId ? 'This show' : 'All your shows'}${r.l.off ? ', switched off' : ''}</span></td><td class="num">${r.n}</td><td class="num">${money(r.rev)}</td>
          <td class="num">${r.l.cutPct ? html`${money(owed(r))}<br><span class="small muted">${r.l.cutPct}%</span>` : html`<span class="muted">None</span>`}</td>
          <td class="acts"><button class="linkish" data-copyref="${r.l.id}">Copy link</button> <button class="linkish" data-editref="${r.l.id}">Edit</button> <button class="linkish" data-delref="${r.l.id}">Delete</button></td></tr>`)}
        ${widget ? html`<tr><td><b>Ticket widget</b><br><span class="small muted">Ticket boxes on other websites</span></td><td class="num">${widget.n}</td><td class="num">${money(widget.rev)}</td><td class="num"><span class="muted">None</span></td><td></td></tr>` : ''}
        <tr><td class="muted">Everyone else</td><td class="num">${direct.n}</td><td class="num">${money(direct.rev)}</td><td></td><td></td></tr>
      </tbody></table></div>` : ''}
    </section>`,
    wire(root, reload) {
      const copy = async l => { const u = url(l, show); try { await navigator.clipboard.writeText(u); toast(`Link for ${l.name} copied.`, 'good'); } catch { modal(html`<div class="form"><h2 class="h2 flush">${l.name}’s link</h2><input readonly value="${u}" onclick="this.select()"><div class="row end"><button class="btn" data-close>Done</button></div></div>`); } };
      const edit = l => {
        const d = modal(html`<form class="form" id="refF"><h2 class="h2 flush">${l ? 'Edit link' : 'New street team link'}</h2>
          ${field('Who’s it for', html`<input name="name" required maxlength="60" value="${l?.name || ''}" placeholder="Marcus, the flyer at Lowe Mill, your Instagram bio">`)}
          ${field('Which shows', html`<select name="scope"><option value="show" ${!l || l.showId ? 'selected' : ''}>Just ${show.title}</option><option value="all" ${l && !l.showId ? 'selected' : ''}>All my shows</option></select>`)}
          ${field('Their cut (%)', html`<input name="cut" type="number" min="0" max="50" value="${l?.cutPct || ''}" placeholder="0">`, 'A share of what their link sells. Nightdrive only tracks it; you pay them yourself.')}
          ${l ? html`<label class="check"><input type="checkbox" name="off" ${l.off ? 'checked' : ''}> Switch this link off</label>` : ''}
          <div class="row end"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn">${l ? 'Save' : 'Make link'}</button></div></form>`);
        $('#refF', d).onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
          const f = e.target, cut = Math.max(0, Math.min(50, parseInt(f.cut.value) || 0));
          const id = await ctx.api.saveRefLink({ id: l?.id, name: f.name.value.trim(), showId: f.scope.value === 'show' ? show.id : '', cutPct: cut, off: !!f.off?.checked });
          d.close();
          if (!l) await copy({ id, name: f.name.value.trim(), showId: f.scope.value === 'show' ? show.id : '' }); else toast('Saved.', 'good');
          reload();
        }); };
      };
      $('#newRef', root).onclick = () => edit(null);
      $$('[data-copyref]', root).forEach(b => b.onclick = () => copy(links.find(l => l.id === b.dataset.copyref)));
      $$('[data-editref]', root).forEach(b => b.onclick = () => edit(links.find(l => l.id === b.dataset.editref)));
      $$('[data-delref]', root).forEach(b => b.onclick = async () => { const l = links.find(x => x.id === b.dataset.delref); if (!await confirmBox(`Delete ${l.name}’s link? Tickets it already sold keep their tag.`, 'Delete', true)) return; busy(b, async () => { await ctx.api.deleteRefLink(l.id); reload(); }); });
    },
  };
}
