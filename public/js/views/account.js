// Sign in, choosing roles, payouts setup, and demo-mode stand-ins for Stripe pages.
import { html, $, $$, money, toast, busy, geocode, cityAutocomplete, placeFrom, raw, loader } from '../ui.js';
import { field, feeTable } from './parts.js';
import { toMs, US_STATE_CODES } from '../logic.js';
import { artistForm, wireArtistForm } from './artist-dash.js';
import { studioForm, wireStudioForm } from './studio-dash.js';
import { creatorForm, wireCreatorForm } from './media.js';

const after = () => { const h = sessionStorage.getItem('bl_after'); sessionStorage.removeItem('bl_after'); return h; };

export async function signin(ctx) {
  if (ctx.user && !ctx.api.demo) { ctx.go(ctx.roles.length ? after() || '#/me' : '#/welcome'); return; }
  const done = () => ctx.go(after() || '#/me');
  ctx.main.innerHTML = String(html`<section class="page narrow">
    <h1 class="poster">Sign in</h1>
    <p class="lede">One account for finding shows, promoting your music or running a studio. <a href="#/about">About Nightdrive</a></p>
    ${ctx.api.demo ? html`<p class="lede">Pick someone to try it as. Payments are pretend.</p>
      <ul class="personas">${ctx.api.demoPeople().map(p => html`<li><button class="persona" data-uid="${p.uid}" aria-pressed="${ctx.user?.uid === p.uid}"><b>${p.label}</b><span>${p.note}</span></button></li>`)}</ul>
      <h2 class="h2">Or start fresh</h2>
      <form class="card form" id="fresh">${field('Your name', html`<input name="name" required maxlength="80">`)}${field('Email', html`<input name="email" type="email" required>`)}<button class="btn">Create demo account</button></form>`
    : html`<button class="btn wide google" id="google">Continue with Google</button>
      <p class="or">or use email</p>
      <form class="card form" id="emailf">
        <div class="seg" role="radiogroup" aria-label="Account"><button type="button" role="radio" aria-checked="true" data-m="in">I have an account</button><button type="button" role="radio" aria-checked="false" data-m="up">I’m new</button></div>
        <div id="nameRow" hidden>${field('Name', html`<input name="name" maxlength="80" autocomplete="name">`)}</div>
        ${field('Email', html`<input name="email" type="email" required autocomplete="email">`)}
        ${field('Password', html`<input name="pass" type="password" required minlength="6" autocomplete="current-password">`)}
        <button class="btn wide" id="go">Sign in</button>
      </form>`}
    <p class="small muted center agree">By continuing, you agree to the <a href="#/terms">Terms of Use</a>. See how we handle your information in our <a href="#/privacy">Privacy Policy</a>.</p>
  </section>`);

  if (ctx.api.demo) {
    $$('.persona').forEach(b => b.onclick = () => busy(b, async () => { await ctx.api.signInAs(b.dataset.uid); await ctx.refresh(); done(); }));
    $('#fresh').onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => { await ctx.api.signUpEmail(e.target.email.value, '', e.target.name.value.trim()); await ctx.refresh(); ctx.go('#/welcome'); }); };
    return;
  }
  let mode = 'in';
  $$('[data-m]').forEach(b => b.onclick = () => {
    mode = b.dataset.m;
    $$('[data-m]').forEach(x => x.setAttribute('aria-checked', String(x === b)));
    $('#nameRow').hidden = mode === 'in';
    $('#go').textContent = mode === 'in' ? 'Sign in' : 'Create account';
    $('#emailf').pass.autocomplete = mode === 'in' ? 'current-password' : 'new-password';
  });
  $('#google').onclick = e => busy(e.currentTarget, () => ctx.api.signInGoogle());
  $('#emailf').onsubmit = e => {
    e.preventDefault();
    const f = e.target;
    busy(e.submitter, () => mode === 'in' ? ctx.api.signInEmail(f.email.value, f.pass.value) : ctx.api.signUpEmail(f.email.value, f.pass.value, f.name.value.trim()));
  };
}

const ROLES = [
  ['fan', 'Fan', 'Discover local and independent artists, find shows near you, buy tickets and merch.'],
  ['artist', 'Artist', 'Build your profile, promote your music, sell tickets and merch, and book studio time.'],
  ['dj', 'DJ', 'Show off your sound and your mixes, get booked on lineups, sell tickets to your nights, and book studio time.'],
  ['organizer', 'Event coordinator', 'Promote and run events: post shows, sell tickets, build lineups and run the door.'],
  ['media', 'Media creator', 'Photographers, videographers and content creators: show your portfolio and get hired to cover shows.'],
  ['studio', 'Studio', 'Show off your rooms and gear, and take paid bookings from artists.'],
  ['venue', 'Venue', 'List your room, post gigs that artists and DJs apply for, and take date requests.'],
];
// artists, DJs and event coordinators share one profile (artists/{uid}); kind says which, and dj marks an artist who also DJs
export const performs = r => r.includes('artist') || r.includes('dj') || r.includes('organizer');
export const profileKind = r => r.includes('artist') ? 'artist' : r.includes('dj') ? 'dj' : 'organizer';
const kindWord = k => ({ organizer: 'event coordinator', dj: 'DJ' })[k] || 'artist';

export async function welcome(ctx, params) {
  if (!ctx.requireUser()) return;
  const have = new Set(ctx.roles);
  if (params.add) have.add(params.add);
  if (!have.size) have.add('fan');
  ctx.main.innerHTML = String(html`<section class="page narrow">
    <h1 class="poster">${ctx.roles.length ? 'Your roles' : 'Welcome'}</h1>
    <p class="lede">How will you use Nightdrive? Pick any; you can add more later. <a href="#/about">What each one does</a></p>
    <form id="roles">
      ${rolePicker(have)}
      <button class="btn">Continue</button>
    </form>
  </section>`);
  wireRoles(ctx);
}

// The account-type checkboxes, used at sign-up and in My stuff → Account.
export const rolePicker = have => html`<div class="rolepick">${ROLES.map(([k, l, d]) => html`<label class="role"><input type="checkbox" name="r" value="${k}" ${have.has(k) ? 'checked' : ''}><b>${l}</b><span>${d}</span></label>`)}</div>`;
export function wireRoles(ctx, form = $('#roles'), stay = false) {
  form.onsubmit = e => {
    e.preventDefault();
    const roles = new FormData(e.target).getAll('r');
    if (!roles.length) { toast('Pick at least one.', 'bad'); return; }
    busy(e.submitter, async () => {
      await applyRoles(ctx, roles);
      setupSteps(ctx, roles, stay);
    });
  };
}

// Change what someone is registered as. Turning a type off keeps its profile (marked retired) so it can come back,
// but not while fans hold tickets to upcoming shows or artists have upcoming sessions booked.
export async function applyRoles(ctx, roles) {
  const uid = ctx.user.uid, today = new Date().toISOString().slice(0, 10);
  if (ctx.artist && !performs(roles)) {
    const live = (await ctx.api.showsByArtist(uid)).filter(s => s.status === 'scheduled' && toMs(s.startsAt) > Date.now() && (s.sold || 0) > 0);
    if (live.length) throw new Error(`You have ${live.length === 1 ? 'an upcoming show' : `${live.length} upcoming shows`} with tickets sold. Cancel ${live.length === 1 ? 'it' : 'them'} from your desk (fans are refunded), or wait until ${live.length === 1 ? 'it’s' : 'they’re'} over, before you stop being ${ctx.artist.kind === 'dj' ? 'a' : 'an'} ${kindWord(ctx.artist.kind)}.`);
  }
  if (ctx.studio && !roles.includes('studio')) {
    const live = (await ctx.api.bookingsAsStudio()).filter(b => b.status === 'confirmed' && b.date >= today);
    if (live.length) throw new Error(`Your studio has ${live.length === 1 ? 'an upcoming session' : `${live.length} upcoming sessions`} booked. Cancel ${live.length === 1 ? 'it' : 'them'} from your desk, or wait until ${live.length === 1 ? 'it’s' : 'they’re'} done, before you stop being a studio.`);
  }
  await ctx.api.saveUser({ roles, name: ctx.profile?.name || ctx.user.name || '', email: ctx.user.email || '' });
  const a = ctx.artistDoc;
  if (a) {
    const kind = profileKind(roles), dj = roles.includes('dj');
    const retired = !performs(roles);
    if (!!a.retired !== retired || (!retired && ((a.kind || 'artist') !== kind || !!a.dj !== dj))) {
      await ctx.api.saveArtist(retired ? { retired: true } : { retired: false, kind, dj });
      // switching between artist and event coordinator: upcoming shows show the right wording
      if (!retired && ((a.kind || 'artist') === 'organizer') !== (kind === 'organizer')) {
        const hostKind = kind === 'organizer' ? 'organizer' : '';
        const mine = (await ctx.api.showsByArtist(uid)).filter(s => toMs(s.startsAt) > Date.now() && (s.hostKind || '') !== hostKind);
        await Promise.all(mine.map(s => ctx.api.setShowHostKind(s.id, hostKind).catch(() => {})));
      }
    }
  }
  if (ctx.studioDoc && !!ctx.studioDoc.retired !== !roles.includes('studio')) await ctx.api.saveStudio({ retired: !roles.includes('studio') });
  if (ctx.creatorDoc && !!ctx.creatorDoc.retired !== !roles.includes('media')) await ctx.api.saveCreator({ retired: !roles.includes('media') });
  await ctx.refresh();
}

// After picking roles, walk through whichever profiles are still missing.
function setupSteps(ctx, roles, stay = false) {
  const steps = [];
  // artists and event coordinators share one profile (artists/{uid}); a coordinator's is marked kind: 'organizer'
  const kind = profileKind(roles), dj = roles.includes('dj');
  if (performs(roles) && !ctx.artist) steps.push('artist');
  if (roles.includes('media') && !ctx.creator) steps.push('media');
  if (roles.includes('studio') && !ctx.studio) steps.push('studio');
  if (roles.includes('fan') && ctx.profile?.lat == null && !stay) steps.push('fan');
  const next = () => {
    const step = steps.shift();
    const n = roles.length;
    if (!step) {
      if (roles.includes('venue') && !ctx.venues?.length) { toast('Now add your venue.', 'good'); ctx.go('#/venues/new?first=1'); return; }
      if (stay) { toast('Saved.', 'good'); ctx.go('#/me?tab=account&r=' + Date.now()); return; }
      toast('You’re all set.', 'good');
      ctx.go(after() || (ctx.studio && roles.includes('studio') ? '#/studio-dash?tab=rooms' : ctx.artist && performs(roles) ? '#/dash' : ctx.creator && roles.includes('media') ? '#/media-desk' : '#/'));
      return;
    }
    const title = { artist: { dj: 'Your DJ profile', organizer: 'Your event coordinator profile' }[kind] || 'Your artist profile', media: 'Your media profile', studio: 'Your studio', fan: 'Where do you see shows?' }[step];
    const intro = { artist: kind === 'organizer' ? 'Fans see this on your page. You can add events next.' : 'Fans see this on your page. You can add shows and merch next.', media: 'Artists and event coordinators see this when they look for someone to shoot their show.', studio: 'Artists see this when they book. You’ll add rooms and rates next.', fan: 'We use this to show you shows nearby. It stays private.' }[step];
    ctx.main.innerHTML = String(html`<section class="page narrow"><h1 class="poster">${title}</h1><p class="lede">${intro}</p>
      ${step === 'artist' ? artistForm({ name: ctx.user.name, kind, dj }, 'Save and continue') : step === 'media' ? creatorForm({ name: ctx.profile?.name || ctx.user.name }, 'Save and continue') : step === 'studio' ? studioForm({}, 'Save and continue')
      : html`<form class="card form" id="cityf">${field('City or neighborhood', html`<input name="q" required placeholder="e.g. Atlanta, GA">`)}<div class="row end"><button type="button" class="btn ghost" id="skip">Skip</button><button class="btn">Save and continue</button></div></form>`}
      </section>`);
    window.scrollTo(0, 0);
    if (step === 'artist') wireArtistForm(ctx, ctx.main, next);
    if (step === 'studio') wireStudioForm(ctx, ctx.main, next);
    if (step === 'media') wireCreatorForm(ctx, ctx.main, next);
    if (step === 'fan') {
      $('#skip').onclick = next;
      cityAutocomplete($('#cityf [name=q]'));
      $('#cityf').onsubmit = e => {
        e.preventDefault();
        busy(e.submitter, async () => {
          const g = await placeFrom(e.target.q);
          if (!g) throw new Error('Couldn’t find that place. Try a city name.');
          // saved approximately (about a kilometer), as the Privacy Policy says
          await ctx.api.saveUser({ city: g.city, lat: Math.round(g.lat * 100) / 100, lng: Math.round(g.lng * 100) / 100 });
          localStorage.setItem('bl_loc', JSON.stringify({ ...g, radius: 25 }));
          await ctx.refresh();
          next();
        });
      };
    }
  };
  next();
}

export async function payouts(ctx, params) {
  if (!ctx.requireUser()) return;
  if (!ctx.artist && !ctx.studio) { ctx.go('#/welcome'); return; }
  ctx.main.innerHTML = String(html`<section class="page narrow"><h1 class="poster">Payouts</h1>${raw(loader('Checking your payout account'))}</section>`);
  let info;
  try { info = await ctx.api.payoutInfo(); } catch (e) { info = { error: e.message }; }
  if (ctx.stale()) return;
  if (info.ready) await ctx.refresh();
  const sellerWord = ctx.artist?.kind === 'organizer' ? 'event' : 'artist';
  const who = ctx.studio && ctx.artist ? `${sellerWord} and studio` : ctx.studio ? 'studio' : sellerWord;
  ctx.main.innerHTML = String(html`<section class="page narrow">
    <h1 class="poster">Payouts</h1>
    ${info.error ? html`<p class="alert">${info.error}</p>` : ''}
    ${info.ready ? html`<p class="lede">Payouts are on. Money from ${ctx.studio ? 'booking deposits' : ''}${ctx.studio && ctx.artist ? ' and ' : ''}${ctx.artist ? 'tickets and merch' : ''} goes to your bank through Stripe.</p>
        <button class="btn" id="go">Open Stripe dashboard</button>`
      : html`<p class="lede">Stripe pays you. Setup takes about five minutes.</p>
        ${params.done && !info.ready ? html`<p class="note">Stripe is still checking your details. If they asked for more, continue setup.</p>` : ''}
        <button class="btn" id="go">${info.hasAccount ? 'Continue setup on Stripe' : 'Set up payouts with Stripe'}</button>`}
    <p class="hint">This one payout account covers your ${who} earnings.</p>
    <h2 class="h2">Fees</h2>
    ${feeTable([...(ctx.artist ? ['ticket', 'merch'] : []), ...(ctx.studio ? ['booking'] : [])], ctx.feeBreak)}
    <div id="tax"></div>
  </section>`);
  $('#go').onclick = e => busy(e.currentTarget, async () => { const r = await ctx.api.startPayouts(); location.href = r.url; });
  if (info.ready && ctx.artist) await salesTax(ctx, $('#tax'));
}

// Sales tax on tickets and merch: the seller's business address and the states they're registered in.
// Stays hidden until sales tax is turned on for the whole site.
async function salesTax(ctx, el) {
  let t;
  try { t = ctx.api.taxInfo ? await ctx.api.taxInfo() : { on: false }; } catch (e) { el.innerHTML = String(html`<p class="alert">${e.message}</p>`); return; }
  if (!t.on || ctx.stale()) return;
  const h = t.headOffice || {};
  const states = t.states.filter(r => !r.type || r.type === 'state_sales_tax');
  const opts = sel => US_STATE_CODES.map(c => html`<option value="${c}" ${c === sel ? 'selected' : ''}>${c}</option>`);
  el.innerHTML = String(html`<h2 class="h2">Sales tax</h2>
    <p class="hint">You’re the seller, so sales tax on your tickets and merch is yours to collect and file. In each state you add, checkout puts that state’s tax on top of your price: tickets by where the show is, merch by where it ships.</p>
    ${!t.active ? html`<p class="note">Add your business address to start.</p>` : states.length ? '' : html`<p class="note">No tax is added yet. Add a state once you’re registered with it.</p>`}
    <form class="card form" id="taxAddr">
      ${field('Business street address', html`<input name="line1" maxlength="100" value="${h.line1 || ''}" required>`)}
      ${field('Suite or unit', html`<input name="line2" maxlength="100" value="${h.line2 || ''}">`)}
      <div class="grid3">${field('City', html`<input name="city" maxlength="80" value="${h.city || ''}" required>`)}${field('State', html`<select name="state" required><option value="">Pick</option>${opts(h.state)}</select>`)}${field('ZIP', html`<input name="postal_code" maxlength="10" inputmode="numeric" value="${h.postal_code || ''}" required>`)}</div>
      <button class="btn">${t.headOffice ? 'Save address' : 'Add address'}</button>
    </form>
    ${t.active ? html`<h3 class="h3">States you collect in</h3>
      ${states.length ? html`<ul class="plain">${states.map(r => html`<li>${r.state} <button class="btn ghost" data-end="${r.id}">Stop collecting</button></li>`)}</ul>` : ''}
      <form class="card form" id="taxAdd">
        ${field('State', html`<select name="state" required><option value="">Pick</option>${opts('')}</select>`)}
        <label class="check"><input type="checkbox" name="registered" required> I’m registered with this state to collect sales tax.</label>
        <button class="btn">Add state</button>
      </form>` : ''}`);
  const save = (btn, body, msg) => busy(btn, async () => { await ctx.api.saveTax(body); toast(msg, 'good'); await salesTax(ctx, el); });
  $('#taxAddr', el).onsubmit = e => { e.preventDefault(); save(e.submitter, { headOffice: Object.fromEntries(new FormData(e.target)) }, 'Address saved.'); };
  const add = $('#taxAdd', el);
  if (add) add.onsubmit = e => { e.preventDefault(); const v = Object.fromEntries(new FormData(e.target)); save(e.submitter, { addState: v.state, registered: v.registered === 'on' }, `Tax is now added for ${v.state}.`); };
  $$('[data-end]', el).forEach(b => { b.onclick = () => save(b, { endId: b.dataset.end }, 'Stopped collecting there.'); });
}

// ---------- demo-only pages that stand in for Stripe ----------
export async function demoPay(ctx, params, id) {
  const s = await ctx.api.demoSession(id);
  if (!s) { ctx.main.innerHTML = String(html`<section class="page narrow"><h1 class="poster">Checkout expired</h1><a class="btn" href="#/">Go to shows</a></section>`); return; }
  const total = s.line_items.reduce((a, l) => a + l.price_data.unit_amount * l.quantity, 0);
  const fee = s.payment_intent_data.application_fee_amount;
  ctx.main.innerHTML = String(html`<section class="page narrow fakepay">
    <p class="note">Demo stand-in for Stripe Checkout. No card is charged.</p>
    <h1 class="h1">Pay ${money(total)}</h1>
    <ul class="plain">${s.line_items.map(l => html`<li>${l.quantity}× ${l.price_data.product_data.name} <b>${money(l.price_data.unit_amount * l.quantity)}</b>${l.price_data.product_data.description ? html`<br><span class="small muted">${l.price_data.product_data.description}</span>` : ''}</li>`)}</ul>
    ${s.shipping_address_collection ? html`<p class="small muted">Ships to: 1500 W Demo St, Chicago, IL 60622 (sample address)</p>` : ''}
    <p class="small muted">On a real payment, ${money(total - fee)} goes to the seller (before Stripe’s card fee) and ${money(fee)} to Nightdrive.</p>
    <div class="row"><button class="btn ghost" id="no">Cancel</button><button class="btn" id="yes">Pay with test card</button></div>
  </section>`);
  $('#yes').onclick = e => busy(e.currentTarget, async () => ctx.go(await ctx.api.demoPay(id)));
  $('#no').onclick = e => busy(e.currentTarget, async () => ctx.go(await ctx.api.demoAbandon(id)));
}

export async function demoOnboard(ctx, params, acct) {
  ctx.main.innerHTML = String(html`<section class="page narrow fakepay">
    <p class="note">Demo stand-in for Stripe payout setup.</p>
    <h1 class="h1">Set up payouts</h1>
    <button class="btn" id="fin">Finish setup</button>
  </section>`);
  $('#fin').onclick = e => busy(e.currentTarget, async () => {
    const r = await ctx.api.demoFinishOnboarding(acct); await ctx.refresh(); toast('Payouts are on.', 'good');
    ctx.go(r?.group ? `#/group/${r.group}/manage?tab=profile&payouts=done` : '#/payouts?done=1');
  });
}
