// Terms of Use. Plain-language terms that match how Nightdrive actually works (see server/logic.js for fees
// and refund rules). Update EFFECTIVE when the text changes.
import { html } from '../ui.js';
import { FEES, STRIPE_PCT, STRIPE_FIXED, ARTIST_FREE_CANCEL_HOURS, HOLD_MINUTES, MAX_TICKETS_PER_ORDER } from '../logic.js';

export const EFFECTIVE = 'December 3, 2026';
const CONTACT = 'Remunerativerecords@gmail.com';

export function terms(ctx) {
  const sections = [
    ['about', 'Who we are', html`<p>Nightdrive is run by Remunerative Media Productions (“RMP”, “we”, “us”), based in Alabama. Nightdrive lets fans find shows and buy tickets and merch, lets artists list shows and sell, and lets studios rent rooms. By creating an account or using Nightdrive, you agree to these terms. If you don’t agree, please don’t use Nightdrive.</p>`],
    ['accounts', 'Your account', html`<ul>
      <li>You must be at least 13 to make an account, and at least 18 (or have a parent’s permission) to buy anything or to sell as an artist, event coordinator or studio.</li>
      <li>Give accurate information and keep your sign-in secure. You’re responsible for what happens on your account.</li>
      <li>Artist, event coordinator and studio profiles must represent you or an act or business you’re allowed to act for.</li>
    </ul>`],
    ['tickets', 'Tickets', html`<ul>
      <li><b>The artist is the seller.</b> When you buy a ticket, you’re buying it from the artist or group hosting the show, through their own payment account. Nightdrive provides the tools; the artist is responsible for putting on the show.</li>
      <li>You pay the price shown. Up to ${MAX_TICKETS_PER_ORDER} tickets per order.</li>
      <li>Each ticket has its own code and admits one person, once. A code that has been shared or copied only works for the first person who uses it. Don’t resell tickets for more than you paid.</li>
      <li><b>Cancelled shows:</b> if an artist cancels a show on Nightdrive, everyone who paid gets a full refund automatically, back to the card they used.</li>
      <li><b>Other refunds</b> (for example, if you can’t make it, or a show is moved) are up to the artist. Contact them, or us, and we’ll pass your request on.</li>
      <li>Guest list tickets are free tickets an artist chooses to give. They can be withdrawn by the artist.</li>
    </ul>`],
    ['ages', 'Age-restricted shows', html`<p>Artists can mark a show 18+ or 21+. Nightdrive doesn’t check ages; the venue does. Bring a valid photo ID. If you’re turned away at the door for age, any refund is up to the artist or venue, so check the age label before you buy.</p>`],
    ['merch', 'Merch', html`<p>Merch is sold and shipped by the artist. You enter your shipping address at checkout, and the artist ships your order. Questions about delivery, sizes, returns or exchanges go to the artist; we’ll help put you in touch.</p>
      <p>Some artists sell merch through their own Shopify store. For those items, checkout happens on Shopify, and the purchase is between you and the artist’s store, under that store’s policies. Nightdrive isn’t a party to it.</p>`],
    ['studios', 'Studio bookings', html`<ul>
      <li>Only artists can book studio time. When you book, you pay a deposit online; the rest is due at the studio.</li>
      <li>Your time is held for ${HOLD_MINUTES} minutes while you pay. If someone else pays for the same time first, your deposit is refunded.</li>
      <li>If you cancel ${ARTIST_FREE_CANCEL_HOURS} hours or more before the session, your deposit is refunded. If you cancel later, it isn’t.</li>
      <li>If the studio cancels, your deposit is always refunded in full.</li>
      <li>The studio is responsible for the room and its equipment. Treat the space and gear with care; studios may set their own house rules.</li>
    </ul>`],
    ['sellers', 'For artists, event coordinators and studios: selling and fees', html`<ul>
      <li>Payments are processed by Stripe. To sell, you set up a payout account with Stripe and agree to Stripe’s terms. Money from your sales goes to your Stripe account, and Stripe pays it out to your bank.</li>
      <li>Nightdrive keeps a fee from each sale: ${FEES.ticketPct}% of ticket sales, ${FEES.merchPct}% of merch sales and ${FEES.bookingPct}% of studio deposits. Stripe’s processing fees (usually ${STRIPE_PCT}% + ${STRIPE_FIXED}¢ per payment in the US, set by Stripe) are also taken from your share. Free tickets and guest list tickets have no fee. Your Payouts page shows your rates and what you get on an example sale.</li>
      <li>We may give a seller a lower fee (a price break), for example during a promotion, sometimes until a set date. A price break never raises a fee, and when it ends the standard rates above apply again. We’ll show any price break you have on your Payouts page.</li>
      <li>When you cancel a show, ticket buyers are refunded in full and our fee on those sales is returned too.</li>
      <li>You’re responsible for your shows, products and sessions: describing them accurately, delivering them, honoring age limits and venue rules, and any taxes on your sales.</li>
      <li>Shows and merch under a group’s name (like RMP) are paid only into the group’s own payout account, never to the member who posted them. Until the group’s payout account is ready, its paid shows and merch can’t be sold. Only the group’s owner, people the owner gives the payouts role, and Nightdrive’s admins can set up or change a group’s payout account. The fee rates are the same.</li>
      <li>If you connect a Shopify store, those sales happen on Shopify under your store’s terms, and Nightdrive takes no fee on them. Only connect a public Storefront access token, never a private or Admin token.</li>
    </ul>`],
    ['door', 'Door staff', html`<p>Artists can invite people to check tickets in using a door link. Door staff can only check tickets in for the shows they’re invited to. Only share door links with people you trust, and turn off links you no longer need. Artists are responsible for the people they add to their door team.</p>`],
    ['content', 'What you post', html`<ul>
      <li>You keep ownership of the photos, flyers, profiles, forum posts and other content you post. You give us permission to show it on Nightdrive and on RMP’s sites so the service works and your shows can be promoted.</li>
      <li>Only post content you have the rights to. Don’t post anything illegal, hateful, harassing, sexually explicit, or that shares someone’s private information.</li>
      <li>The forum is for artists and studios to find and offer services. Deals you make there (beats, features, mixing and so on) are between you and the other person. Agree on terms, payment and credit in writing. Nightdrive isn’t a party to them.</li>
    </ul>`],
    ['conduct', 'Things you can’t do', html`<ul>
      <li>Sell fake or duplicate tickets, or list shows that aren’t real.</li>
      <li>Use someone else’s account, or try to get around security, payments or door check-in.</li>
      <li>Scrape, overload or interfere with Nightdrive.</li>
      <li>Use Nightdrive to scam, spam or harass anyone.</li>
    </ul>`],
    ['tracking', 'Cookies and ad measurement', html`<p>Nightdrive uses cookies to keep you signed in. We may also use Meta’s pixel and Conversions API to measure our ads on Facebook and Instagram. When that’s on, Meta receives the pages you view and the checkouts and purchases you make, along with your browser details and, for purchases, a scrambled (hashed) copy of your email address, never the address itself or your card details. You can limit this with your browser’s privacy settings or an ad blocker, and in your Facebook or Instagram ad settings.</p>`],
    ['coordinator-data', 'Event coordinators and your data', html`<p>When you buy a ticket to an event put on by an event coordinator, that coordinator can see your name and ticket for their event, as any event’s host can. If they’ve connected their own tools, Nightdrive sends them the details of the sale as it happens: the event, the order and, if they choose, your name and email address. If they’ve connected their own Meta pixel, Meta receives the same kind of information as described above (pages viewed, checkouts and purchases, and a scrambled copy of your email address) for their event pages and your purchase. Coordinators are responsible for how they use and protect what they receive.</p>`],
    ['moderation', 'Moderation and ending accounts', html`<p>Admins can remove content, take down shows with no sales, and limit or close accounts that break these terms or put others at risk. You can stop using Nightdrive at any time; email us to close your account. If a seller account is closed, refunds owed to buyers still have to be honored.</p>`],
    ['disclaimers', 'Disclaimers', html`<p>Nightdrive is provided “as is”. We work to keep it running and secure, but we can’t promise it will always be available or error-free. Artists, studios and venues are independent; we don’t control their shows, products, rooms or conduct, and we’re not responsible for them.</p>`],
    ['liability', 'Limits on our liability', html`<p>To the extent the law allows, RMP isn’t liable for indirect or consequential losses, and our total liability to you for any claim is limited to the fees Nightdrive kept from your transactions in the 12 months before the claim, or $100 if that’s more. Nothing here limits rights you have under consumer protection law that can’t be waived.</p>`],
    ['law', 'Changes and governing law', html`<p>We may update these terms. If a change is significant, we’ll note it on the site, and the date at the top will change. Using Nightdrive after a change means you accept it. These terms are governed by the laws of the State of Alabama.</p>`],
    ['contact', 'Contact', html`<p>Questions, refund requests or reports: <a href="mailto:${CONTACT}">${CONTACT}</a>.</p>`],
  ];
  ctx.main.innerHTML = String(html`<section class="page narrow legal">
    <h1 class="poster tight">Terms of Use</h1>
    <p class="muted">Effective ${EFFECTIVE}</p>
    <nav class="toc" aria-label="On this page"><ul>${sections.map(([id, t]) => html`<li><a href="#/terms?s=${id}" data-jump="${id}">${t}</a></li>`)}</ul></nav>
    ${sections.map(([id, t, body]) => html`<section id="t-${id}"><h2 class="h2">${t}</h2>${body}</section>`)}
  </section>`);
  ctx.main.querySelectorAll('[data-jump]').forEach(a => a.onclick = e => { e.preventDefault(); document.getElementById('t-' + a.dataset.jump)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
}
