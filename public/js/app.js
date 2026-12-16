// Router, navigation and signed-in state.
import { api, LIVE } from './api.js';
import { $, html, raw, toast, loader } from './ui.js';
import { toMs } from './logic.js';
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
import * as door from './views/door.js';
import * as tonight from './views/tonight.js';
import * as sheet from './views/sheet.js';
import * as printTk from './views/print.js';
import * as taxRep from './views/taxreport.js';
import * as passes from './views/passes.js';
import * as giftcards from './views/giftcards.js';
import * as bundleV from './views/bundle.js';
import * as vendorsV from './views/vendors.js';
import * as announce from './announce.js';
import * as perksV from './views/perks.js';
import * as tablesV from './views/tables.js';
import * as daySheetV from './views/daysheet.js';
import * as kioskV from './views/kiosk.js';
import * as wrappedV from './views/wrapped.js';
import * as recap from './views/recap.js';
import * as legal from './views/legal.js';
import { registerApp, installButton, canInstall, install } from './install.js';
import { about } from './views/about.js';
import * as gm from './views/groupmanage.js';
import * as media from './views/media.js';
import * as gives from './views/giveaways.js';
import * as epk from './views/epk.js';
import * as tour from './views/tour.js';
import * as friends from './views/friends.js';
import * as social from './views/social.js';
import * as out from './views/out.js';
import * as search from './views/search.js';
import * as venuedesk from './views/venuedesk.js';
import * as openers from './views/openers.js';
import * as team from './views/team.js';
import * as spotlight from './views/spotlight.js';
import { remember, rememberSource } from './refs.js';
import * as places from './views/places.js';
import * as crew from './views/crew.js';
import * as booking from './views/booking.js';
import * as community from './views/community.js';
import * as split from './views/split.js';
import { COMMUNITY_PATHS } from './views/community.js';
import { setGroupMap, coordOnly } from './views/parts.js';
import * as meta from './meta.js';
import { startCosmos, enableTilt } from './cosmos.js';
import { initTheme, applyTheme, THEMES, currentTheme, switchTheme } from './theme.js';
import { startI18n, LANGS, currentLang, setLang } from './i18n.js';

initTheme();
const cosmos = startCosmos();
// theme picker in the footer, for everyone (signed in or not)
{
  const sel = document.getElementById('footTheme');
  if (sel) {
    const paint = () => { sel.innerHTML = THEMES.map(t => `<option value="${t.id}" ${t.id === currentTheme() ? 'selected' : ''}>${t.name}</option>`).join(''); };
    paint();
    sel.onchange = () => switchTheme(sel.value, sel);
    document.addEventListener('nd-theme', () => { if (sel.value !== currentTheme()) paint(); });
  }
}
enableTilt();
// language: English or Spanish (fan screens), in the footer next to the theme
{
  const theme = document.querySelector('.foot-theme');
  if (theme) {
    const lab = document.createElement('label');
    lab.className = 'foot-theme';
    lab.innerHTML = `<span>Language</span><select id="footLang" aria-label="Language">${LANGS.map(([k, n]) => `<option value="${k}" ${k === currentLang() ? 'selected' : ''} lang="${k}">${n}</option>`).join('')}</select>`;
    theme.after(lab);
    lab.querySelector('select').onchange = e => setLang(e.target.value);
  }
}
startI18n();

// Shared state every view can read: who is signed in and which profiles they have.
meta.instrument(api);
export const ctx = {
  api, user: null, profile: null, artist: null, studio: null, isAdmin: false, groups: [], groupMap: {}, soonTickets: [], doorTeams: [], showTeams: [], lineupInvites: 0, openGives: 0, ban: null, feeBreak: null,
  get roles() { return this.profile?.roles || []; },
  async refresh() {
    const u = api.user;
    this.user = u;
    if (u) {
      // offline (an installed app with no signal): keep going with what's saved on the phone, so tickets still open
      try {
        [this.profile, this.artistDoc, this.studioDoc, this.creatorDoc, this.isAdmin, this.ban] = await Promise.all([api.getUser(u.uid), api.getArtist(u.uid), api.getStudio(u.uid), api.getCreator(u.uid), api.isAdmin(u.uid), api.myBan(u.uid)]);
      } catch (e) { if (navigator.onLine) throw e; this.offline = true; }
      // a profile whose account type was switched off stays saved (retired) so it can come back, but doesn't count
      this.artist = this.artistDoc && !this.artistDoc.retired ? this.artistDoc : null;
      this.studio = this.studioDoc && !this.studioDoc.retired ? this.studioDoc : null;
      this.creator = this.creatorDoc && !this.creatorDoc.retired ? this.creatorDoc : null;
      this.venues = await api.myVenues(u.uid).catch(() => []);
      // show-day tickets (saved on the phone for bad signal) and door teams
      const [tix, teams, showTeams] = await Promise.all([
        api.myTickets().then(t => tonight.cacheTickets(u.uid, t)).catch(() => tonight.cachedTickets(u.uid)),
        api.myDoorTeams(u.uid).catch(() => []),
        api.myShowTeams(u.uid).catch(() => []),
      ]);
      this.soonTickets = tonight.soonTickets(tix);
      this.doorTeams = teams;
      this.showTeams = showTeams;
      this.feeBreak = this.artist || this.studio ? await api.feeBreak(u.uid).catch(() => null) : null;
      this.lineupInvites = this.artist && this.artist.kind !== 'organizer' ? (await api.myLineupInvites(u.uid).catch(() => [])).filter(i => toMs(i.startsAt) > Date.now() - 6 * 3600e3).length : 0;
    } else { this.venues = []; this.profile = this.artist = this.studio = this.artistDoc = this.studioDoc = this.creator = this.creatorDoc = null; this.isAdmin = false; this.soonTickets = []; this.doorTeams = []; this.showTeams = []; this.ban = null; this.feeBreak = null; }
    try { this.groups = await api.listGroups(); } catch { this.groups = []; }
    // open giveaways, counted on the nav link
    try { this.openGives = (await api.openGiveaways()).length; } catch { this.openGives = 0; }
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
  [/^\/epk\/([^/]+)$/, epk.page],
  [/^\/tour\/([^/]+)$/, tour.page],
  [/^\/friend\/([A-Za-z0-9_-]+)$/, friends.page],
  [/^\/plan\/([A-Za-z0-9_-]+)$/, social.planPage],
  [/^\/openers$/, openers.page],
  [/^\/helping$/, team.page],
  [/^\/community$/, community.page],
  [/^\/payout-split$/, split.page],
  [/^\/sheet\/([A-Za-z0-9_-]+)$/, sheet.page],
  [/^\/print\/([A-Za-z0-9_-]+)$/, printTk.page],
  [/^\/tax-report$/, taxRep.page],
  [/^\/pass\/([A-Za-z0-9_-]+)$/, passes.page],
  [/^\/gift-cards$/, giftcards.page],
  [/^\/bundle\/([A-Za-z0-9]+)$/, bundleV.page],
  [/^\/vendors\/([A-Za-z0-9_-]+)$/, vendorsV.page],
  [/^\/vendor\/([A-Za-z0-9_-]+)$/, vendorsV.apply],
  [/^\/perks$/, perksV.page],
  [/^\/perks\/(?:new|mine)$/, perksV.newPage],
  [/^\/gift-cards\/print$/, giftcards.printPage],
  [/^\/tables\/([A-Za-z0-9_-]+)$/, tablesV.editor],
  [/^\/daysheet\/([A-Za-z0-9_-]+)$/, daySheetV.page],
  [/^\/kiosk\/([A-Za-z0-9_-]+)$/, kioskV.page],
  [/^\/year$/, wrappedV.page],
  [/^\/recap\/([A-Za-z0-9_-]+)$/, recap.page],
  [/^\/spotlight$/, spotlight.page],
  [/^\/cities$/, places.cities],
  [/^\/city\/([a-z0-9-]+)$/, places.city],
  [/^\/venue\/([A-Za-z0-9_-]+)$/, places.venue],
  [/^\/venues\/new$/, places.form],
  [/^\/venue-desk$/, venuedesk.page],
  [/^\/crew\/([A-Za-z0-9_-]+)$/, crew.page],
  [/^\/bookings$/, booking.page],
  [/^\/team\/([A-Za-z0-9]+)$/, team.join],
  [/^\/coordinator\/([^/]+)$/, people.coordinator],
  [/^\/coordinators$/, people.coordinators],
  [/^\/cart$/, people.cart],
  [/^\/studios$/, studios.list],
  [/^\/media$/, media.list],
  [/^\/giveaways$/, gives.list],
  [/^\/groups$/, groups.list],
  [/^\/giveaway\/([A-Za-z0-9_-]+)$/, gives.page],
  [/^\/media\/([^/]+)$/, media.creator],
  [/^\/media-desk$/, media.desk],
  [/^\/studio\/([^/]+)$/, studios.studio],
  [/^\/me$/, fan.me],
  [/^\/paid$/, fan.paid],
  [/^\/dash$/, artistDash.dash],
  [/^\/studio-dash$/, studioDash.dash],
  [/^\/signin$/, account.signin],
  [/^\/welcome$/, account.welcome],
  [/^\/payouts$/, account.payouts],
  [/^\/vip\/([A-Za-z0-9_-]+)$/, vip.claim],
  [/^\/claim\/([A-Za-z0-9]+)$/, fan.claim],
  [/^\/forum$/, forum.list],
  [/^\/forum\/new$/, forum.compose],
  [/^\/post\/([A-Za-z0-9_-]+)$/, forum.post],
  [/^\/admin$/, admin.page],
  [/^\/tonight$/, tonight.page],
  [/^\/out$/, out.page],
  [/^\/search$/, search.page],
  [/^\/terms$/, legal.terms],
  [/^\/privacy$/, legal.privacy],
  [/^\/about$/, about],
  [/^\/groups\/new$/, gm.create],
  [/^\/group\/([a-z0-9-]+)\/manage$/, gm.manage],
  [/^\/join\/([a-z0-9-]+)\/([A-Za-z0-9]+)$/, gm.join],
  [/^\/scan$/, door.scan],
  [/^\/door\/([A-Za-z0-9]+)$/, door.join],
  [/^\/pay\/(cs_[A-Za-z0-9_]+)$/, door.pay],
  [/^\/group\/([a-z0-9-]+)$/, groups.page],
  [/^\/demo-pay\/([^/]+)$/, account.demoPay],
  [/^\/demo-onboard\/([^/]+)$/, account.demoOnboard],
];

// Is the link for section h the one we're in? Sub-pages count (an artist page is under Artists).
function inSection(h, cur) {
  const p = cur.slice(1);
  if (h === '#/') return p === '/' || p.startsWith('/show/');
  if (h === '#/community') return COMMUNITY_PATHS.some(c => p === c || p.startsWith(c + '/') || p.startsWith(c + 's/'));
  if (h === '#/artists') return p === '/artists' || p.startsWith('/artist/') || p.startsWith('/coordinator');
  if (h === '#/studios') return p === '/studios' || p.startsWith('/studio/');
  return cur === h.split('?')[0] || cur.startsWith(h + '/');
}
function renderNav() {
  const co = coordOnly(ctx); // coordinators: events, not studios
  const desk = ctx.artist ? '#/dash' : ctx.studio ? '#/studio-dash' : ctx.creator ? '#/media-desk' : ctx.venues?.length ? '#/venue-desk' : '';
  const links = [['#/', 'Shows'], ['#/out', 'Tonight'], ['#/artists', 'Artists'], ...(co ? [] : [['#/studios', 'Studios']]), ['#/community', 'Community'], ...(desk ? [[desk, 'Desk']] : [])];
  const cur = '#' + (location.hash.slice(1).split('?')[0] || '/');
  const dot = h => h === '#/dash' && ctx.lineupInvites ? html`<span class="navdot" title="${ctx.lineupInvites} invitation${ctx.lineupInvites === 1 ? '' : 's'} to perform">${ctx.lineupInvites}</span>`
    : h === '#/community' && ctx.openGives ? html`<span class="navdot gold" title="${ctx.openGives} open giveaway${ctx.openGives === 1 ? '' : 's'}">${ctx.openGives}</span>` : '';
  $('#nav').innerHTML = html`${links.map(([h, l]) => html`<a href="${h}" ${inSection(h, cur) ? html`aria-current="page"` : ''}>${l}${dot(h)}</a>`)}
    ${ctx.user ? html`<a class="btn sm ghost" href="#/me" ${cur === '#/me' ? html`aria-current="page"` : ''}>My stuff</a>` : html`<a class="btn sm" href="#/signin">Sign in</a>`}`;
  renderTabbar(cur);
  tonight.renderStrip(ctx);
  announce.renderBar(ctx).catch(() => {});
  if (api.demo) {
    const bar = $('#demo-bar');
    bar.hidden = false;
    bar.innerHTML = html`<span><span class="db-long">Demo mode: sample data, pretend payments. </span><span class="db-short">Demo</span>${ctx.user ? html`<span class="db-long"> Signed in as</span><span class="db-short"> as</span> <b>${ctx.user.name}</b><span class="db-long">.</span>` : ''}</span>
      <button class="linkish" id="switch">Switch person</button> <button class="linkish" id="reset">Reset demo</button>`;
    $('#switch').onclick = () => ctx.go('#/signin');
    $('#reset').onclick = () => api.resetDemo();
  }
}

// The bottom bar on phones: the four or five places people go most.
const ICONS = {
  shows: '<path d="M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4z"/><path d="M14 5v12" stroke-dasharray="2 2"/>',
  artists: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5"/>',
  studios: '<rect x="6" y="3" width="5" height="12" rx="2.5"/><path d="M3.5 11a5 5 0 0 0 10 0M8.5 16v4M5.5 20h6"/><path d="M15 8h5M15 12h5M15 16h5"/>',
  ticket: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h3v3H8zM13 7h3v3h-3zM8 12h3v3H8zM13.5 13.5h2v2h-2zM16 16v1M13 17h.5"/>',
  scan: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16"/>',
  community: '<circle cx="8" cy="9" r="2.6"/><circle cx="16" cy="9" r="2.6"/><path d="M3 19c.5-3 2.6-4.6 5-4.6s4.5 1.6 5 4.6M11 19c.5-3 2.6-4.6 5-4.6s4.5 1.6 5 4.6"/>',
  forum: '<path d="M4 5h16v10H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',
  me: '<path d="M12 21s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 11c0 5.6-7 10-7 10z"/>',
  desk: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4M8 14h3M8 17h6"/>',
  signin: '<path d="M10 4h8a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-8"/><path d="M4 12h11M11 8l4 4-4 4"/>',
};
function renderTabbar(cur) {
  // Shows sits in the middle as the main button; on show day the ticket takes the Studios spot, door staff get Scan
  const second = ctx.soonTickets.length ? ['#/tonight', 'Ticket', 'ticket'] : ctx.doorTeams.length && !ctx.artist ? ['#/scan', 'Scan', 'scan'] : ['#/studios', 'Studios', 'studios'];
  // event coordinators: five even slots with Shows in the middle; Door (scan and check in) next to it,
  // replaced by their own ticket on a show day they're going to as a fan
  const items = coordOnly(ctx)
    ? [['#/artists', 'Artists', 'artists'], ctx.soonTickets.length ? ['#/tonight', 'Ticket', 'ticket'] : ['#/dash?tab=door', 'Door', 'scan'], ['#/', 'Shows', 'shows'], ['#/dash', 'Desk', 'desk'], ['#/me', 'My stuff', 'me']]
    : [['#/artists', 'Artists', 'artists'], second, ['#/', 'Shows', 'shows'], ctx.artist ? ['#/dash', 'Desk', 'desk'] : ctx.studio ? ['#/studio-dash', 'Desk', 'desk'] : ctx.creator ? ['#/media-desk', 'Desk', 'desk'] : ctx.venues?.length ? ['#/venue-desk', 'Desk', 'desk'] : ['#/community', 'Community', 'community'],
      ctx.user ? ['#/me', 'My stuff', 'me'] : ['#/signin', 'Sign in', 'signin']];
  const deskTab = new URLSearchParams(location.hash.split('?')[1] || '').get('tab') || '';
  const doorish = cur === '#/dash' && ['door', 'checkin', 'guests'].includes(deskTab);
  const on = h => h === '#/dash?tab=door' ? doorish : h === '#/dash' ? cur === '#/dash' && !(doorish && coordOnly(ctx)) : inSection(h, cur);
  $('#tabbar').innerHTML = html`${items.map(([h, l, i]) => html`<a href="${h}" class="${i === 'ticket' ? 'hot' : ''} ${i === 'shows' ? 'main' : ''}" ${on(h) ? html`aria-current="page"` : ''}><span class="ico"><svg viewBox="0 0 24 24" aria-hidden="true">${raw(ICONS[i])}</svg></span><span>${l}</span></a>`)}`;
}

// On phones, tables become stacked cards; each cell needs its column name as a label.
function labelTables(root) {
  for (const t of root.querySelectorAll('table.tbl')) {
    const heads = [...t.querySelectorAll('thead th')].map(th => th.textContent.trim());
    for (const tr of t.querySelectorAll('tbody tr')) [...tr.children].forEach((td, i) => { if (!td.hasAttribute('data-label')) td.setAttribute('data-label', heads[i] || ''); });
  }
}
// Keep the selected section tab in view when the tab strip scrolls sideways on phones.
function revealTab(root) {
  const a = root.querySelector('.tabs [aria-current]'), strip = a?.parentElement;
  if (!a || strip.dataset.revealed === a.getAttribute('href')) return;
  strip.dataset.revealed = a.getAttribute('href');
  if (strip.scrollWidth > strip.clientWidth) strip.scrollLeft = a.offsetLeft - strip.offsetLeft - (strip.clientWidth - a.offsetWidth) / 2;
}
new MutationObserver(() => { const m = document.getElementById('main'); labelTables(m); revealTab(m); }).observe(document.getElementById('main'), { childList: true, subtree: true });

let seq = 0;
const HOME_TITLE = 'Nightdrive: by artists, for artists';
// Page changes: new pages slide in from the right, going back slides in from the left, moving between the
// main sections rises and fades, and a refresh of the same page (a tab, a filter) just fades. Reduced motion: none.
const SECTIONS = ['/', '/out', '/artists', '/studios', '/community', '/dash', '/me', '/tonight'];
const navStack = (() => { try { return JSON.parse(sessionStorage.getItem('nd_nav') || '[]'); } catch { return []; } })();
let lastPath = null;
function pageMotion(path, hash) {
  const prev = lastPath; lastPath = path;
  const key = hash.split('?')[0], back = navStack.length > 1 && navStack[navStack.length - 2] === key;
  if (back) navStack.pop(); else if (navStack.at(-1) !== key) navStack.push(key);
  if (navStack.length > 40) navStack.splice(0, navStack.length - 40);
  try { sessionStorage.setItem('nd_nav', JSON.stringify(navStack)); } catch {}
  if (prev == null) return '';
  if (prev === path) return 'pg-fade';
  if (back) return 'pg-back';
  return SECTIONS.includes(path) && SECTIONS.includes(prev) ? 'pg-rise' : 'pg-fwd';
}
function animateIn(el, cls) {
  if (!cls || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  el.classList.remove('pg-fade', 'pg-back', 'pg-rise', 'pg-fwd');
  void el.offsetWidth;
  el.classList.add(cls);
  el.addEventListener('animationend', () => el.classList.remove(cls), { once: true });
}
async function route() {
  const my = ++seq;
  const [path, qs] = (location.hash.slice(1) || '/').split('?');
  const params = Object.fromEntries(new URLSearchParams(qs || ''));
  // kiosk mode: this tab stays on the kiosk until staff leave it with the PIN
  const kiosk = Object.keys(sessionStorage).find(k => k.startsWith('nd_kiosk_'));
  if (kiosk && path !== `/kiosk/${kiosk.slice(9)}`) { location.replace(`#/kiosk/${kiosk.slice(9)}`); return; }
  if (params.ref) remember(path, params.ref);
  rememberSource(path, params);
  const main = $('#main');
  document.body.classList.remove('nav-open');
  $('.menu-btn').setAttribute('aria-expanded', 'false');
  renderNav();
  // a suspended account sees why, and can still read the terms or sign out
  if (ctx.ban && path !== '/terms') {
    main.innerHTML = html`<section class="page narrow"><h1 class="poster tight">Account suspended</h1>
      <div class="card"><p>This account can’t use Nightdrive right now.${ctx.ban.reason ? html` Reason: ${ctx.ban.reason}` : ''}</p>
      <p class="muted">If you think this is a mistake, email <a href="mailto:Remunerativerecords@gmail.com">Remunerativerecords@gmail.com</a>. You can still read the <a href="#/terms">Terms of Use</a>.</p>
      <div class="row"><button class="btn ghost" id="banOut">Sign out</button></div></div></section>`;
    $('#banOut').onclick = async () => { await api.signOut(); location.hash = '#/'; };
    return;
  }
  const motion = pageMotion(path, location.hash);
  for (const [re, view] of routes) {
    const m = path.match(re);
    if (!m) continue;
    ctx.main = main;
    // each page load gets its own "is this still the page on screen?" check: a later load
    // (sign-in finishing, a quick tap on another link) must not let an earlier one keep drawing
    const stale = () => my !== seq;
    ctx.stale = stale;
    const vctx = new Proxy(ctx, { get: (t, k) => (k === 'stale' ? stale : t[k]), set: (t, k, v) => { t[k] = v; return true; } });
    // views either return html or render into ctx.main themselves (and wire up events)
    main.innerHTML = loader();
    meta.newPage(); // coordinator pixels only see their own event pages
    try {
      const out = await view(vctx, params, ...m.slice(1));
      if (my !== seq) return;
      if (out != null) main.innerHTML = String(out);
    } catch (e) {
      console.error(e);
      // a database rules refusal: usually the published Firestore rules are older than the app
      const rules = e.code === 'permission-denied' || /insufficient permissions/i.test(e.message || '');
      if (my === seq) main.innerHTML = html`<section class="page"><h1 class="h1">That didn’t load</h1>
        <p class="lede">${rules ? 'The database didn’t allow this page to load.' : e.message || 'Something went wrong.'}</p>
        ${rules ? html`<p class="muted">Try again in a minute. If it keeps happening, the site’s database rules may need updating${ctx.isAdmin ? ': publish the latest firestore.rules in the Firebase console' : ''}.</p>` : ''}
        <a class="btn" href="#/">Go to shows</a></section>`;
    }
    meta.pageView();
    // the tab title follows the page's heading (the home page keeps the site's own title)
    if (my === seq) { const h = main.querySelector('h1'); const t = path === '/' || !h ? '' : h.textContent.replace(/[✓✔]/g, '').replace(/\s+/g, ' ').trim().slice(0, 70); document.title = t ? `${t} | Nightdrive` : HOME_TITLE; }
    main.focus({ preventScroll: true });
    // on phones, tab rows scroll sideways: bring the current tab into view
    main.querySelectorAll('.tabs').forEach(t => { const a = t.querySelector('[aria-current]'); if (a && t.scrollWidth > t.clientWidth) t.scrollLeft = Math.max(0, t.scrollLeft + a.getBoundingClientRect().left - t.getBoundingClientRect().left - 24); });
    if (!params.keep) window.scrollTo(0, 0);
    if (my === seq) animateIn(main, motion);
    return;
  }
  main.innerHTML = html`<section class="page"><h1 class="h1">Page not found</h1><a class="btn" href="#/">Go to shows</a></section>`;
}

// press / anywhere (outside a text box) to search
document.addEventListener('keydown', e => {
  if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || e.target.closest('input, textarea, select, [contenteditable]') || document.querySelector('dialog[open]')) return;
  e.preventDefault();
  if (location.hash.startsWith('#/search')) document.getElementById('sq')?.focus(); else location.hash = '#/search';
});
$('.menu-btn').addEventListener('click', e => {
  const open = document.body.classList.toggle('nav-open');
  e.currentTarget.setAttribute('aria-expanded', String(open));
});
window.addEventListener('hashchange', () => { cosmos.warp(); route(); });
// installed app: offline support and the Install app button
registerApp();
installButton(document.getElementById('installLink'));
// on phones, offer the app once (from the second visit), until it's installed or dismissed
function installBar() {
  const bar = document.getElementById('install-bar');
  let seen = 0, off = false;
  try { seen = Number(localStorage.getItem('nd_visits') || 0); off = localStorage.getItem('nd_install_off') === '1'; } catch { /* ignore */ }
  const show = canInstall() && !off && seen >= 2 && matchMedia('(max-width: 700px)').matches;
  bar.hidden = !show;
  if (!show) return;
  bar.innerHTML = String(html`<div class="ib"><img src="icons/app-192.png" alt="" width="36" height="36"><span><b>Get the Nightdrive app</b><span class="small">Tickets on your home screen, even offline.</span></span><button class="btn sm" id="ibGo">Install</button><button class="ibx" id="ibNo" aria-label="Not now"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button></div>`);
  document.getElementById('ibGo').onclick = async () => { await install(); bar.hidden = true; };
  document.getElementById('ibNo').onclick = () => { try { localStorage.setItem('nd_install_off', '1'); } catch { /* ignore */ } bar.hidden = true; };
}
try { localStorage.setItem('nd_visits', String(Number(localStorage.getItem('nd_visits') || 0) + 1)); } catch { /* ignore */ }
document.addEventListener('nd-installable', installBar);
setTimeout(installBar, 1500);
window.addEventListener('offline', () => toast('You’re offline. Your tickets still open; other pages need signal.'));
window.addEventListener('online', () => { toast('Back online.', 'good'); if (ctx.offline) { ctx.offline = false; ctx.refresh().then(route); } });
window.addEventListener('unhandledrejection', e => { toast(e.reason?.message || 'Something went wrong.', 'bad'); });

api.onAuth(async () => {
  await ctx.refresh();
  // new accounts pick their roles first
  if (ctx.user && !ctx.roles.length && !location.hash.startsWith('#/welcome') && !location.hash.startsWith('#/signin') && !location.hash.startsWith('#/pay/') && !location.hash.startsWith('#/claim/')) { ctx.go('#/welcome'); return; }
  route();
});
if (!LIVE) console.info('Nightdrive is in demo mode. Fill in firebase-config.js to go live.');
