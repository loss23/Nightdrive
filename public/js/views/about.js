// About Nightdrive: what it is and what fans, artists, studios and groups can do here.
import { html, $ } from '../ui.js';
import { installButton } from '../install.js';

const ROLES = [
  ['fans', 'For fans', 'Discover the scene and support it.', [
    'Find concerts and shows near you, by date, distance and genre.',
    'Explore artist profiles, listen on their Spotify players and follow the ones you like.',
    'Buy tickets and merch on Nightdrive. Your tickets wait in My stuff, ready at the door on show day.',
    'See shows from the artists and groups you follow first.',
    'Browse local recording studios and join the conversation in the Forum.',
  ]],
  ['artists', 'For artists', 'Build your presence and grow your audience.', [
    'Make a profile with your music, photos and links, so fans and studios can find you.',
    'Post shows, sell tickets (paid, free or guest list) and add age limits.',
    'Invite other artists to your lineup, and list performers who aren’t on Nightdrive.',
    'Sell merch from your page or link your Shopify store.',
    'Book studio time, run a door team that scans tickets, and see your sales and views.',
    'Join groups with other musicians, like labels and collectives.',
  ]],
  ['djs', 'For DJs', 'Get heard and get booked.', [
    'Make a DJ profile with your sound, photos, and links to your mixes.',
    'Show up under DJs on the Artists page, and get invited onto other people’s lineups.',
    'Post your own nights, sell tickets and merch, and run the door.',
    'Book studio time, and join crews and collectives as groups.',
  ]],
  ['coordinators', 'For event coordinators', 'Put on shows and fill the room.', [
    'Make a profile for you or your company, with photos and links.',
    'Post events and sell tickets, with your name shown as the presenter.',
    'Book the lineup: invite artists on Nightdrive and list performers who aren’t.',
    'Run a door team that scans tickets, and see sales and views for every event.',
    'Get paid out through Stripe, and sell merch if you have it.',
    'Have your own page, separate from artists, where fans follow your events.',
  ]],
  ['media', 'For media creators', 'Shoot the scene and get hired.', [
    'Make a profile for your photography, video or content work, with your portfolio and rates.',
    'Get found on the Media page by artists, DJs and event coordinators near you.',
    'Take requests to cover shows and answer them from your desk.',
  ]],
  ['studios', 'For studios', 'Show what you offer and fill your calendar.', [
    'Make a studio profile with your rooms, photos, gear and rates.',
    'Take bookings by the hour, with a deposit paid online and the rest at the studio.',
    'Manage sessions from your desk and get paid out through Stripe.',
    'Get found by artists in your area looking for recording and production time.',
  ]],
];

export function about(ctx) {
  ctx.main.innerHTML = String(html`<section class="page narrow about">
    <h1 class="poster">About Nightdrive</h1>
    <p class="tagline">By artists, for artists.</p>
    <p class="lede">Nightdrive brings fans, independent artists, recording studios and event organizers together in one place, so you don’t need a different app for finding shows, buying tickets, promoting your music and booking studio time.</p>
    <p>It’s made by <a href="https://remmed.io/" target="_blank" rel="noopener">Remunerative Media Productions</a> (RMP) in Huntsville, Alabama, for independent artists and the local scenes around them.</p>

    <div class="about-roles">
      ${ROLES.map(([id, title, sub, items]) => html`<article class="card about-role" id="${id}">
        <h2 class="h2 flush">${title}</h2>
        <p class="muted">${sub}</p>
        <ul>${items.map(i => html`<li>${i}</li>`)}</ul>
      </article>`)}
    </div>

    <h2 class="h2" id="tickets">Tickets</h2>
    <p>Every show has one page with its date, venue, lineup, age limit and ticket price. Fans pay on a secure Stripe checkout, and the ticket goes straight to their account as a QR code that the artist’s door team scans at the show. If a show is cancelled, buyers are refunded.</p>
    <p>Artists, event coordinators and groups set their own prices and get paid directly through Stripe. Nightdrive keeps a small fee on paid sales, and free tickets cost nothing. Every rate is in the <a href="#/terms#t-sellers">Terms</a>.</p>

    <h2 class="h2" id="groups">Groups and event organizers</h2>
    <p>Find the people putting on shows on the <a href="#/coordinators">event coordinators</a> page. Labels, collectives and promoters can also run a group on Nightdrive. A group can host shows under its own name, sell its own merch, have members and fans, and get paid into its own account. RMP is one of them.</p>

    <div class="row about-cta">
      <a class="btn" href="#/">Find shows</a>
      ${ctx.user ? '' : html`<a class="btn ghost" href="#/signin">Make an account</a>`}
      <a class="btn ghost" href="#/studios">Browse studios</a>
      <button class="btn ghost" id="aboutInstall" hidden>Get the app</button>
    </div>
  </section>`);
  installButton($('#aboutInstall'));
}
