// Sign in, choosing roles, payouts setup, and demo-mode stand-ins for Stripe pages.
import { html, $, $$, money, toast, busy, geocode, cityAutocomplete, placeFrom } from '../ui.js';
import { field, feeTable } from './parts.js';
import { artistForm, wireArtistForm } from './artist-dash.js';
import { studioForm, wireStudioForm } from './studio-dash.js';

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
    <p class="small muted center agree">By continuing, you agree to the <a href="#/terms">Terms of Use</a>.</p>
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
  ['organizer', 'Event coordinator', 'Promote and run events: post shows, sell tickets, build lineups and run the door.'],
  ['studio', 'Studio', 'Show off your rooms and gear, and take paid bookings from artists.'],
];

export async function welcome(ctx, params) {
  if (!ctx.requireUser()) return;
  const have = new Set(ctx.roles);
  if (params.add) have.add(params.add);
  if (!have.size) have.add('fan');
  ctx.main.innerHTML = String(html`<section class="page narrow">
    <h1 class="poster">${ctx.roles.length ? 'Your roles' : 'Welcome'}</h1>
    <p class="lede">How will you use Nightdrive? Pick any; you can add more later. <a href="#/about">What each one does</a></p>
    <form id="roles">
      <div class="rolepick">${ROLES.map(([k, l, d]) => html`<label class="role"><input type="checkbox" name="r" value="${k}" ${have.has(k) ? 'checked' : ''}><b>${l}</b><span>${d}</span></label>`)}</div>
      <button class="btn">Continue</button>
    </form>
  </section>`);
  $('#roles').onsubmit = e => {
    e.preventDefault();
    const roles = new FormData(e.target).getAll('r');
    if (!roles.length) { toast('Pick at least one.', 'bad'); return; }
    busy(e.submitter, async () => {
      await ctx.api.saveUser({ roles, name: ctx.user.name || '', email: ctx.user.email || '' });
      await ctx.refresh();
      setupSteps(ctx, roles);
    });
  };
}

// After picking roles, walk through whichever profiles are still missing.
function setupSteps(ctx, roles) {
  const steps = [];
  // artists and event coordinators share one profile (artists/{uid}); a coordinator's is marked kind: 'organizer'
  const kind = roles.includes('artist') ? 'artist' : 'organizer';
  if ((roles.includes('artist') || roles.includes('organizer')) && !ctx.artist) steps.push('artist');
  if (roles.includes('studio') && !ctx.studio) steps.push('studio');
  if (roles.includes('fan') && ctx.profile?.lat == null) steps.push('fan');
  const next = () => {
    const step = steps.shift();
    const n = roles.length;
    if (!step) {
      toast('You’re all set.', 'good');
      ctx.go(after() || (ctx.studio && roles.includes('studio') ? '#/studio-dash?tab=rooms' : ctx.artist && (roles.includes('artist') || roles.includes('organizer')) ? '#/dash' : '#/'));
      return;
    }
    const title = { artist: 'Your artist profile', studio: 'Your studio', fan: 'Where do you see shows?' }[step];
    const intro = { artist: 'Fans see this on your page. You can add shows and merch next.', studio: 'Artists see this when they book. You’ll add rooms and rates next.', fan: 'We use this to show you shows nearby. It stays private.' }[step];
    ctx.main.innerHTML = String(html`<section class="page narrow"><h1 class="poster">${title}</h1><p class="lede">${intro}</p>
      ${step === 'artist' ? artistForm({ name: ctx.user.name, kind }, 'Save and continue') : step === 'studio' ? studioForm({}, 'Save and continue')
      : html`<form class="card form" id="cityf">${field('City or neighborhood', html`<input name="q" required placeholder="e.g. Atlanta, GA">`)}<div class="row end"><button type="button" class="btn ghost" id="skip">Skip</button><button class="btn">Save and continue</button></div></form>`}
      </section>`);
    window.scrollTo(0, 0);
    if (step === 'artist') wireArtistForm(ctx, ctx.main, next);
    if (step === 'studio') wireStudioForm(ctx, ctx.main, next);
    if (step === 'fan') {
      $('#skip').onclick = next;
      cityAutocomplete($('#cityf [name=q]'));
      $('#cityf').onsubmit = e => {
        e.preventDefault();
        busy(e.submitter, async () => {
          const g = await placeFrom(e.target.q);
          if (!g) throw new Error('Couldn’t find that place. Try a city name.');
          await ctx.api.saveUser({ city: g.city, lat: g.lat, lng: g.lng });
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
  ctx.main.innerHTML = String(html`<section class="page narrow"><h1 class="poster">Payouts</h1><p class="loading">Checking your payout account…</p></section>`);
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
  </section>`);
  $('#go').onclick = e => busy(e.currentTarget, async () => { const r = await ctx.api.startPayouts(); location.href = r.url; });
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
