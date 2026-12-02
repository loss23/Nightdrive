// The page a guest-list link opens: a VIP pass for the show, and one button to claim it.
import { html, $, fmt, toast, busy, mapsLink } from '../ui.js';
import { toMs } from '../logic.js';

export async function claim(ctx, params, id) {
  const inv = await ctx.api.getInvite(id).catch(() => null);
  const show = inv && await ctx.api.getShow(inv.showId).catch(() => null);
  if (ctx.stale()) return;
  if (!inv || !show) {
    ctx.main.innerHTML = String(html`<section class="page narrow"><h1 class="poster">Link not found</h1>
      <p class="lede">This guest list link doesn’t work anymore. It may have been deleted. Ask the artist for a new one.</p>
      <a class="btn" href="#/">Find a show</a></section>`);
    return;
  }
  const full = (inv.claimed || 0) >= inv.maxGuests;
  const past = toMs(show.startsAt) < Date.now() - 6 * 3600e3;
  const closed = inv.active === false ? 'The artist has paused this guest list link.' : show.status === 'cancelled' ? 'This show was cancelled.' : past ? 'This show already happened.' : full ? 'Every spot on this link has been claimed.' : '';
  const n = Math.max(1, inv.perGuest || 1);

  ctx.main.innerHTML = String(html`<section class="page narrow vipwrap">
    <article class="vippass">
      <span class="sheen" aria-hidden="true"></span>
      <p class="vip-kicker">VIP guest list</p>
      <h1 class="vip-title">${show.title}</h1>
      <p class="vip-artist">${show.artistName}</p>
      <dl class="vip-facts">
        <div><dt>When</dt><dd>${fmt.long(show.startsAt)}, ${fmt.time(show.startsAt)}</dd></div>
        <div><dt>Where</dt><dd><a href="${mapsLink(show)}" target="_blank" rel="noopener">${show.venue}</a>${show.address ? html`<br><span class="muted">${show.address}</span>` : ''}</dd></div>
        <div><dt>Admits</dt><dd>${n === 1 ? '1 person' : `${n} people (you +${n - 1})`}</dd></div>
        ${inv.label ? html`<div><dt>Guest of</dt><dd>${inv.label}</dd></div>` : ''}
      </dl>
      <div class="vip-foot" id="vipFoot"></div>
    </article>
    <p class="hint center">Free entry. Your ticket${n > 1 ? 's' : ''} will be in My stuff with a QR code for the door.</p>
  </section>`);

  const foot = $('#vipFoot');
  const paint = (msg = '') => {
    if (closed) { foot.innerHTML = String(html`<p class="alert">${closed}</p>`); return; }
    if (!ctx.user) {
      foot.innerHTML = String(html`<p>${inv.email ? 'This spot is reserved for a specific email. ' : ''}Sign in to claim your spot.</p><button class="btn wide" id="signin">Sign in to claim</button>`);
      $('#signin').onclick = () => { sessionStorage.setItem('bl_after', location.hash); ctx.go('#/signin'); };
      return;
    }
    foot.innerHTML = String(html`${msg ? html`<p class="alert">${msg}</p>` : ''}<button class="btn wide gold" id="claimBtn">Claim my spot</button>
      ${msg && /verify/i.test(msg) && !ctx.api.emailVerified ? html`<button class="btn ghost wide" id="verify">Send me a verification email</button>` : ''}`);
    $('#claimBtn').onclick = e => busy(e.currentTarget, async () => {
      try {
        const r = await ctx.api.claimVip(id);
        toast(r.already ? 'You’re already on the list.' : `You’re on the list. ${r.codes.length} ticket${r.codes.length > 1 ? 's' : ''} added to My stuff.`, 'good');
        ctx.go('#/me?tab=tickets');
      } catch (err) { paint(err.message); }
    });
    $('#verify')?.addEventListener('click', e => busy(e.currentTarget, async () => {
      await ctx.api.sendVerification();
      toast('Check your inbox, click the link, then come back and claim.', 'good');
    }));
  };
  paint();
}
