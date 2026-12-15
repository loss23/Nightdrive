// Nightdrive gift cards (#/gift-cards): buy one, add a code to your account, see your credit and the cards you
// bought. Credit works for tickets to any show; the show page offers to use it at checkout.
// ?code=ND-... fills in the add box (the link a buyer sends); ?paid=ND-... is the return from checkout.
import { html, $, $$, fmt, money, toast, busy, raw } from '../ui.js';
import { GIFT_AMOUNTS, GIFT_MIN, GIFT_MAX, cleanGiftCode } from '../logic.js';

const linkFor = code => `${location.origin}${location.pathname}#/gift-cards?code=${encodeURIComponent(code)}`;

// the card itself: what a buyer sees and sends
const face = (g, big = false) => html`<div class="gcard ${big ? 'big' : ''} ${g.used ? 'used' : ''}">
  <span class="gc-brand">Nightdrive</span>
  <span class="gc-amt">${money(g.amount)}</span>
  <span class="gc-for">${g.toName ? `For ${g.toName}` : 'Good for any show'}</span>
  ${g.note ? html`<span class="gc-note">${g.note}</span>` : ''}
  <code class="gc-code">${g.code}</code>
</div>`;

export async function page(ctx, params) {
  const c = await ctx.api.myCredit().catch(() => ({ balance: 0, log: [], bought: [], on: false }));
  if (ctx.stale()) return;
  const fresh = params.paid ? c.bought.find(g => g.code === params.paid) : null;
  const prefill = cleanGiftCode(params.code || '');
  ctx.main.innerHTML = String(html`<section class="page narrow giftpage">
    <h1 class="poster tight">Gift cards</h1>
    <p class="lede">Nightdrive credit for tickets to any show, from any artist or venue on Nightdrive. It doesn’t expire.</p>

    ${fresh ? html`<section class="gfresh" aria-live="polite"><h2 class="h2 flush">Your gift card is ready</h2>${face(fresh, true)}
      <p>Send the code${fresh.toName ? ` to ${fresh.toName}` : ''}. They add it on this page, or open the link.</p>
      <div class="row"><button class="btn" type="button" data-send="${fresh.code}">${navigator.share ? 'Send it' : 'Copy link'}</button><button class="btn ghost" type="button" data-cp="${fresh.code}">Copy code</button><a class="btn ghost" href="#/gift-cards/print?code=${fresh.code}">Print</a><button class="btn ghost" type="button" data-self="${fresh.code}">Add to my account</button></div></section>` : ''}

    ${ctx.user ? html`<section class="gbal">
      <p class="lbl">Your credit</p><p class="gbal-amt">${money(c.balance)}</p>
      <p class="small muted">${c.balance ? 'Use it when you buy tickets: tick “Use my Nightdrive credit” on the show page.' : 'Add a gift card code to get credit.'}</p>
      ${c.log.length ? html`<details class="glog"><summary>History</summary><ul class="plain">${c.log.map(l => html`<li><span>${l.what}</span><span class="small muted">${fmt.date(l.at)}</span><b class="${l.amount > 0 ? 'good' : ''}">${l.amount > 0 ? '+' : '−'}${money(Math.abs(l.amount))}</b></li>`)}</ul></details>` : ''}
    </section>` : ''}

    <form id="gAdd" class="card stack">
      <h2 class="h2 flush">Add a gift card</h2>
      <label class="field"><span class="lbl">Code</span><input name="code" required autocapitalize="characters" spellcheck="false" autocomplete="off" placeholder="ND-XXXX-XXXX-XXXX" value="${prefill}" maxlength="24"></label>
      <button class="btn">Add to my credit</button>
    </form>

    ${c.on ? html`<form id="gBuy" class="card stack">
      <h2 class="h2 flush">Buy a gift card</h2>
      <fieldset class="gamts"><legend class="lbl">Amount</legend>
        ${GIFT_AMOUNTS.map((a, i) => html`<label class="gamt"><input type="radio" name="amt" value="${a}" ${i === 1 ? 'checked' : ''}><span>${money(a)}</span></label>`)}
        <label class="gamt"><input type="radio" name="amt" value="other"><span>Other</span></label>
      </fieldset>
      <label class="field" id="otherAmt" hidden><span class="lbl">Amount in dollars</span><span class="moneyin"><span aria-hidden="true">$</span><input name="other" type="number" inputmode="numeric" min="${GIFT_MIN / 100}" max="${GIFT_MAX / 100}" step="1"></span>
        <span class="hint">${money(GIFT_MIN)} to ${money(GIFT_MAX)}, whole dollars.</span></label>
      <label class="field"><span class="lbl">Who’s it for? (optional)</span><input name="toName" maxlength="60" autocomplete="off" placeholder="Their name, shown on the card"></label>
      <label class="field"><span class="lbl">Note (optional)</span><input name="note" maxlength="140" autocomplete="off" placeholder="Happy birthday. Pick a good one."></label>
      <div id="gPreview"></div>
      <button class="btn wide" id="gBuyBtn">Buy gift card</button>
      <p class="small muted">After you pay, you get a code and a link to send. You can also keep it and add it to your own credit.</p>
    </form>` : html`<p class="muted">Gift cards aren’t on sale yet. If you have a code, you can still add it above.</p>`}

    ${c.bought.length ? html`<section><h2 class="h2">Gift cards you bought</h2><ul class="plain gbought">${c.bought.map(g => html`<li>${face(g)}
      <div class="gb-side"><p class="small">${g.used ? (g.mine ? 'Added to your credit.' : 'Used. Someone added it to their credit.') : 'Not used yet.'}</p>
      ${g.used ? '' : html`<div class="row"><button class="btn sm" type="button" data-send="${g.code}">${navigator.share ? 'Send' : 'Copy link'}</button><button class="btn ghost sm" type="button" data-cp="${g.code}">Copy code</button><a class="btn ghost sm" href="#/gift-cards/print?code=${g.code}">Print</a></div>`}</div></li>`)}</ul></section>` : ''}

    <p class="small muted">Gift cards are bought from Nightdrive and can be used for tickets to any show sold on Nightdrive. They can’t be exchanged for cash unless the law requires it. If a show is cancelled or you’re refunded, the part paid with credit comes back as credit. See the <a href="#/terms">Terms of Use</a>.</p>
  </section>`);

  const send = async code => {
    const url = linkFor(code), g = c.bought.find(x => x.code === code);
    if (navigator.share) { try { await navigator.share({ title: 'A Nightdrive gift card', text: `${g?.toName ? `${g.toName}, here’s` : 'Here’s'} ${money(g?.amount || 0)} for shows on Nightdrive.${g?.note ? ` ${g.note}` : ''} Your code: ${code}`, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    await navigator.clipboard.writeText(url).then(() => toast('Link copied.', 'good'), () => toast(url));
  };
  $$('[data-send]').forEach(b => b.onclick = () => send(b.dataset.send));
  $$('[data-cp]').forEach(b => b.onclick = () => navigator.clipboard.writeText(b.dataset.cp).then(() => toast('Code copied.', 'good'), () => toast(b.dataset.cp)));
  const add = async (code, btn) => {
    if (!ctx.requireUser()) return;
    await busy(btn, async () => {
      const r = await ctx.api.redeemGift(code);
      toast(`${money(r.added)} added. Your credit is ${money(r.balance)}.`, 'good');
      ctx.go(`#/gift-cards?r=${Date.now()}`);
    });
  };
  $$('[data-self]').forEach(b => b.onclick = () => add(b.dataset.self, b));
  $('#gAdd').onsubmit = e => { e.preventDefault(); const code = cleanGiftCode(e.target.code.value); if (!code) return toast('Gift card codes look like ND-ABCD-EFGH-JKLM.', 'bad'); add(code, e.submitter); };

  const form = $('#gBuy');
  if (!form) return;
  const amount = () => form.amt.value === 'other' ? Math.round(Number(form.other.value) * 100) : Number(form.amt.value);
  const preview = () => {
    $('#otherAmt').hidden = form.amt.value !== 'other';
    const a = amount(), ok = a >= GIFT_MIN && a <= GIFT_MAX && a % 100 === 0;
    $('#gPreview').innerHTML = ok ? String(face({ amount: a, toName: form.toName.value.trim(), note: form.note.value.trim(), code: 'ND-····-····-····' })) : '';
    $('#gBuyBtn').textContent = ok ? `Buy ${money(a)} gift card` : 'Buy gift card';
  };
  form.addEventListener('input', preview); form.addEventListener('change', preview); preview();
  form.onsubmit = e => {
    e.preventDefault();
    if (!ctx.requireUser()) return;
    const a = amount();
    if (!(a >= GIFT_MIN && a <= GIFT_MAX && a % 100 === 0)) return toast(`Pick an amount from ${money(GIFT_MIN)} to ${money(GIFT_MAX)}, in whole dollars.`, 'bad');
    busy(e.submitter, async () => { const r = await ctx.api.giftCardCheckout({ amount: a, toName: form.toName.value.trim(), note: form.note.value.trim() }); location.href = r.url; });
  };
}

// ---------- printable gift card (#/gift-cards/print?code=ND-...) ----------
// One letter-size sheet: the card to hand over, how to use it with a QR code that opens the add-a-code page,
// and a wallet-size card to cut out. Only the buyer can open it (their codes come from their own account).
export async function printPage(ctx, params) {
  if (!ctx.requireUser()) return;
  const c = await ctx.api.myCredit().catch(() => ({ bought: [] }));
  if (ctx.stale()) return;
  const g = c.bought.find(x => x.code === cleanGiftCode(params.code || ''));
  if (!g) { ctx.main.innerHTML = String(html`<section class="page narrow"><h1 class="poster tight">Print a gift card</h1><p>That isn’t one of the gift cards you bought.</p><a class="btn" href="#/gift-cards">Your gift cards</a></section>`); return; }
  const { qrSvg } = await import('../qr.js');
  const url = linkFor(g.code);
  let ink = false;
  try { ink = localStorage.getItem('nd_gift_ink') === '1'; } catch {}
  const sheet = () => html`<div class="gp-sheet ${ink ? 'ink' : ''}">
    <div class="gp-front">
      <span class="gc-brand">Nightdrive</span>
      <span class="gp-amt">${money(g.amount)}</span>
      <span class="gp-sub">Gift card for live shows</span>
      ${g.toName ? html`<span class="gp-for">For ${g.toName}</span>` : ''}
      ${g.note ? html`<p class="gp-note">${g.note}</p>` : ''}
    </div>
    <div class="gp-how">
      <div class="gp-qr">${raw(qrSvg(url, { label: 'Scan to add this gift card' }))}</div>
      <div><h2>How to use it</h2>
        <ol><li>Scan the code, or go to <b>nightdrive.life</b> and open Gift cards.</li><li>Sign in and add this code: <code class="gp-code">${g.code}</code></li><li>Pick any show. At checkout, use your Nightdrive credit.</li></ol>
        <p class="gp-fine">Good for tickets to any show on Nightdrive. It doesn’t expire. Can’t be exchanged for cash unless the law requires it. Keep the code private: anyone who has it can add it.</p></div>
    </div>
    <div class="gp-cutrow"><span class="gp-scissors" aria-hidden="true">✂</span>
      <div class="gp-wallet"><span class="gc-brand">Nightdrive</span><span class="gp-wamt">${money(g.amount)}</span><code>${g.code}</code><span class="gp-wurl">nightdrive.life · Gift cards</span></div>
      <p class="gp-fine">Cut along the dashed line for a card that fits a wallet.</p></div>
  </div>`;
  ctx.main.innerHTML = String(html`<section class="page giftprint">
    <div class="noprint gp-tools">
      <a class="linkish" href="#/gift-cards">Back to gift cards</a>
      <h1 class="poster tight">Print a gift card</h1>
      ${g.used ? html`<p class="note">This gift card was already used, so the code won’t work again.</p>` : ''}
      <p class="muted">Prints on one letter-size page. Hand over the top, and cut out the small card for a wallet.</p>
      <label class="check"><input type="checkbox" id="gpInk" ${ink ? 'checked' : ''}> Save ink: white background, colored lines</label>
      <div class="row"><button class="btn" id="gpPrint" type="button">Print</button></div>
      <p class="hint">In the print window, turn on “Background graphics” to get the colors.</p>
    </div>
    <div id="gpOut">${sheet()}</div>
  </section>`);
  $('#gpInk').onchange = e => { ink = e.target.checked; try { localStorage.setItem('nd_gift_ink', ink ? '1' : '0'); } catch {} $('#gpOut').innerHTML = String(sheet()); };
  $('#gpPrint').onclick = () => { document.documentElement.classList.add('printing-gift'); window.addEventListener('afterprint', () => document.documentElement.classList.remove('printing-gift'), { once: true }); (document.fonts?.ready || Promise.resolve()).then(() => setTimeout(() => window.print(), 60)); };
  window.addEventListener('hashchange', () => document.documentElement.classList.remove('printing-gift'), { once: true });
}
