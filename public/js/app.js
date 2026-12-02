// Router, navigation and signed-in state.
import { api, LIVE } from './api.js';
import { $, html, toast } from './ui.js';
import { RMP } from './brand.js';
import * as discover from './views/discover.js';
import * as people from './views/people.js';
import * as studios from './views/studios.js';
import * as fan from './views/fan.js';
import * as artistDash from './views/artist-dash.js';
import * as studioDash from './views/studio-dash.js';
import * as account from './views/account.js';
import * as vip from './views/vip.js';
import * as forum from './views/forum.js';
import * as admin from './views/admin.js';
import * as groups from './views/groups.js';
import { setGroupMap } from './views/parts.js';
import { startCosmos, enableTilt } from './cosmos.js';

const cosmos = startCosmos();
enableTilt();

// Shared state every view can read: who is signed in and which profiles they have.
export const ctx = {
  api, user: null, profile: null, artist: null, studio: null, isAdmin: false, groups: [], groupMap: {},
  get roles() { return this.profile?.roles || []; },
  async refresh() {
    const u = api.user;
    this.user = u;
    if (u) {
      [this.profile, this.artist, this.studio, this.isAdmin] = await Promise.all([api.getUser(u.uid), api.getArtist(u.uid), api.getStudio(u.uid), api.isAdmin(u.uid)]);
    } else { this.profile = this.artist = this.studio = null; this.isAdmin = false; }
    try { this.groups = await api.listGroups(); } catch { this.groups = []; }
    this.groupMap = Object.fromEntries(this.groups.map(g => [g.id, g]));
    setGroupMap(this.groupMap);
    renderNav();
  },
  go(hash) { if (location.hash === hash) route(); else location.hash = hash; },
  requireUser() { if (!this.user) { sessionStorage.setItem('bl_after', location.hash); this.go('#/signin'); return false; } return true; },
};

const routes = [
  [/^\/$/, discover.home],
  [/^\/show\/([^/]+)$/, discover.show],
  [/^\/artists$/, people.list],
  [/^\/artist\/([^/]+)$/, people.artist],
  [/^\/cart$/, people.cart],
  [/^\/studios$/, studios.list],
  [/^\/studio\/([^/]+)$/, studios.studio],
  [/^\/me$/, fan.me],
  [/^\/paid$/, fan.paid],
  [/^\/dash$/, artistDash.dash],
  [/^\/studio-dash$/, studioDash.dash],
  [/^\/signin$/, account.signin],
  [/^\/welcome$/, account.welcome],
  [/^\/payouts$/, account.payouts],
  [/^\/vip\/([A-Za-z0-9_-]+)$/, vip.claim],
  [/^\/forum$/, forum.list],
  [/^\/forum\/new$/, forum.compose],
  [/^\/post\/([A-Za-z0-9_-]+)$/, forum.post],
  [/^\/admin$/, admin.page],
  [/^\/group\/([a-z0-9-]+)$/, groups.page],
  [/^\/demo-pay\/([^/]+)$/, account.demoPay],
  [/^\/demo-onboard\/([^/]+)$/, account.demoOnboard],
];

function renderNav() {
  const r = ctx.roles, links = [['#/', 'Shows'], ['#/artists', 'Artists'], ['#/studios', 'Studios']];
  if (ctx.user) links.push(['#/forum', 'Forum'], ['#/me', 'My stuff']);
  if (ctx.artist) links.push(['#/dash', 'Artist desk']);
  if (ctx.studio) links.push(['#/studio-dash', 'Studio desk']);
  if (ctx.isAdmin) links.push(['#/admin', 'Admin']);
  const cur = '#' + (location.hash.slice(1).split('?')[0] || '/');
  $('#nav').innerHTML = html`${links.map(([h, l]) => html`<a href="${h}" ${cur === h ? html`aria-current="page"` : ''}>${l}</a>`)}
    <a class="rmp-link" href="${RMP.site}" target="_blank" rel="noopener" title="Remunerative Media Productions">RMP</a>
    ${ctx.user ? html`<button class="linkish" id="signout">Sign out</button>` : html`<a class="btn sm" href="#/signin">Sign in</a>`}`;
  $('#signout')?.addEventListener('click', async () => { await api.signOut(); ctx.go('#/'); });
  if (api.demo) {
    const bar = $('#demo-bar');
    bar.hidden = false;
    bar.innerHTML = html`<span>Demo mode: sample data, pretend payments. ${ctx.user ? html`Signed in as <b>${ctx.user.name}</b>.` : ''}</span>
      <button class="linkish" id="switch">Switch person</button> <button class="linkish" id="reset">Reset demo</button>`;
    $('#switch').onclick = () => ctx.go('#/signin');
    $('#reset').onclick = () => api.resetDemo();
  }
}

let seq = 0;
async function route() {
  const my = ++seq;
  const [path, qs] = (location.hash.slice(1) || '/').split('?');
  const params = Object.fromEntries(new URLSearchParams(qs || ''));
  const main = $('#main');
  document.body.classList.remove('nav-open');
  $('.menu-btn').setAttribute('aria-expanded', 'false');
  renderNav();
  for (const [re, view] of routes) {
    const m = path.match(re);
    if (!m) continue;
    ctx.main = main;
    ctx.stale = () => my !== seq;
    // views either return html or render into ctx.main themselves (and wire up events)
    main.innerHTML = '<p class="loading">Loading…</p>';
    try {
      const out = await view(ctx, params, ...m.slice(1));
      if (my !== seq) return;
      if (out != null) main.innerHTML = String(out);
    } catch (e) {
      console.error(e);
      if (my === seq) main.innerHTML = html`<section class="page"><h1 class="h1">That didn’t load</h1><p class="lede">${e.message || 'Something went wrong.'}</p><a class="btn" href="#/">Go to shows</a></section>`;
    }
    main.focus({ preventScroll: true });
    if (!params.keep) window.scrollTo(0, 0);
    return;
  }
  main.innerHTML = html`<section class="page"><h1 class="h1">Page not found</h1><a class="btn" href="#/">Go to shows</a></section>`;
}

$('.menu-btn').addEventListener('click', e => {
  const open = document.body.classList.toggle('nav-open');
  e.currentTarget.setAttribute('aria-expanded', String(open));
});
window.addEventListener('hashchange', () => { cosmos.warp(); route(); });
window.addEventListener('unhandledrejection', e => { toast(e.reason?.message || 'Something went wrong.', 'bad'); });

api.onAuth(async () => {
  await ctx.refresh();
  // new accounts pick their roles first
  if (ctx.user && !ctx.roles.length && !location.hash.startsWith('#/welcome') && !location.hash.startsWith('#/signin')) { ctx.go('#/welcome'); return; }
  route();
});
if (!LIVE) console.info('Nightdrive is in demo mode. Fill in firebase-config.js to go live.');
