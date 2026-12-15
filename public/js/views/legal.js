// Terms of Use and Privacy Policy. Plain-language terms that match how Nightdrive actually works (see server/logic.js for fees
// and refund rules). Update EFFECTIVE when the text changes.
import { html, money } from '../ui.js';
import { FEES, STRIPE_PCT, STRIPE_FIXED, ARTIST_FREE_CANCEL_HOURS, HOLD_MINUTES, MAX_TICKETS_PER_ORDER, PRINT_MIN } from '../logic.js';

export const EFFECTIVE = 'December 14, 2026';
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
      <li>Giveaways are free to enter and are run by the artist, DJ or event coordinator who posts them. Winners are picked at random by Nightdrive when the host draws. The host is responsible for the prize; ticket prizes appear in your tickets. One entry per person.</li>
      <li>You can send a ticket to a friend with a transfer link, unless the host turned transfers off. Once your friend claims it, the ticket is theirs under a new code, and yours stops working. Transfers don’t change the host’s refund policy.</li>
      <li>Promo codes and early-bird prices are set by the host, can be limited in number or time, and can’t be combined with each other beyond what checkout shows. A code that’s used up or expired can’t be applied after the fact.</li>
      <li>If you had a ticket, you can review a show for 60 days after it starts. Reviews show your name and are public. Keep them honest and about the show; we may remove reviews that are abusive or off topic. Hosts can reply.</li>
      <li>Hosts can send updates to people with tickets to their shows and to their followers. These are about shows and releases, not ads for other businesses.</li>
      <li>Some shows let you reserve and pay at the door. A reservation holds your spot; you pay the door price when you arrive. You can hold one reservation per show.</li>
      <li>If a host moves a show to a new date, your ticket works for the new date, and you can get a full refund (including any tax) on the show page for 14 days after the change, or until an hour before the new start if that’s sooner.</li>
      <li>A multi-show pass gets you into every show listed on it, once each. It holds your spot at each show. If one of its shows is cancelled, or moved and you take the refund, you get that show’s share of the pass back; the rest of the pass still works. Tickets on a pass can’t be sent to someone one at a time.</li>
      <li>Some shows let you book a table or booth for your group. The booking price covers entry for everyone in your party (each gets a ticket). A minimum spend, if listed, is paid at the venue on the night and is between you and the venue. A table is held for you for 20 minutes while you pay; if someone else’s payment lands first, yours is refunded.</li>
      <li>Prices on Nightdrive are before sales tax. If the seller charges sales tax, it’s added at checkout (and at the door) and shown before you pay. When a purchase is refunded in full, its tax is too.</li>
    </ul>`],
    ['giftcards', 'Gift cards and Nightdrive credit', html`<ul>
      <li>Nightdrive gift cards are sold by RMP. Adding a gift card code to your account turns it into Nightdrive credit.</li>
      <li>Credit can be used for tickets to any show sold on Nightdrive. When you use it, the seller is paid by RMP for that part of your order.</li>
      <li>Gift cards and credit don’t expire and have no fees. They can’t be exchanged for cash, resold, or reloaded, except where the law requires.</li>
      <li>A code is like cash: anyone who has it can add it. Keep it safe. We can’t replace a code someone else added first.</li>
      <li>If a show is cancelled or a ticket paid with credit is refunded, the part paid with credit comes back to your account as credit. The part paid by card goes back to your card.</li>
      <li>For questions about a gift card, including a refund of one nobody has added yet, contact us below.</li>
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
      <li>Nightdrive keeps a fee from each sale: ${FEES.ticketPct}% of ticket sales, ${FEES.merchPct}% of merch sales and ${FEES.bookingPct}% of studio deposits. Stripe’s processing fees (usually ${STRIPE_PCT}% + ${STRIPE_FIXED}¢ per payment in the US, set by Stripe) are also taken from your share. Free tickets and guest list tickets have no fee. Card payments taken at the door through Nightdrive have the ticket fee; cash you collect at the door yourself has none, and refunding it is up to you. Your Payouts page shows your rates and what you get on an example sale.</li>
      <li>We may give a seller a lower fee (a price break), for example during a promotion, sometimes until a set date. A price break never raises a fee, and when it ends the standard rates above apply again. We’ll show any price break you have on your Payouts page.</li>
      <li>When you cancel a show, ticket buyers are refunded in full and our fee on those sales is returned too.</li>
      <li><b>Printed tickets:</b> hosts, co-hosts and venues can print paper tickets for a show. Printing costs the same percentage as our ticket fee (${FEES.ticketPct}%, or the host’s lower rate if they have a price break) of each ticket’s printed price, paid by card before the tickets are made, with a ${money(PRINT_MIN)} minimum per print because card payments have one. Comps and free tickets print free, and so does anyone whose ticket fee is set to 0%. Printing the same tickets again is free. The fee isn’t refunded when you void printed tickets or cancel the show, but if the tickets can’t be made after you pay (for example, the show sold out while you were paying), you get it back. Whoever sells printed tickets keeps that money; Nightdrive takes no other cut of it.</li>
      <li>You’re responsible for your shows, products and sessions: describing them accurately, delivering them, honoring age limits and venue rules, and any taxes on your sales.</li>
      <li><b>Sales tax:</b> you can set a sales tax rate for tickets and for merch in your payout settings (groups set theirs in the group’s settings). It’s added on top of your prices at checkout and at the door, paid out to you with each sale, and returned when a sale is refunded in full. Our fee is worked out on the price before tax. You choose the rate, and you’re responsible for registering, collecting the right amount, and filing and paying it to your state and city. Nightdrive doesn’t file or pay sales tax for you.</li>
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
    ['tracking', 'Cookies and ad measurement', html`<p>Nightdrive uses cookies to keep you signed in. We may also use Meta’s pixel and Conversions API to measure our ads on Facebook and Instagram. When that’s on, Meta receives the pages you view and the checkouts and purchases you make, along with your browser details and, for purchases, a scrambled (hashed) copy of your email address, never the address itself or your card details. You can limit this with your browser’s privacy settings or an ad blocker, and in your Facebook or Instagram ad settings. Our <a href="#/privacy">Privacy Policy</a> explains what we collect and how to turn ad measurement off.</p>`],
    ['coordinator-data', 'Hosts and your data', html`<p>When you buy a ticket, RSVP or buy merch, the artist, DJ, event coordinator or group running it can see your name and ticket or order, as any host can. If they’ve connected their own tools, Nightdrive sends them updates as they happen: sales, check-ins, ticket transfers, waitlist sign-ups, reviews and merch orders, with the event and order details and, if they choose, your name, email address and an anonymous ID that lets them recognize repeat buyers. If they’ve connected their own Meta pixel, Meta receives the same kind of information as described above (pages viewed, checkouts and purchases, and a scrambled copy of your email address) for their show pages and your purchase. Hosts are responsible for how they use and protect what they receive.</p>`],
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

// ---------- Privacy Policy ----------
// Written to match what Nightdrive actually collects and shares (keep it in step with the code).
export const PRIVACY_EFFECTIVE = 'December 9, 2026';
export function privacy(ctx) {
  const sections = [
    ['who', 'Who we are', html`<p>Nightdrive is run by Remunerative Media Productions (“RMP”, “we”, “us”) in Huntsville, Alabama. This policy explains what we collect when you use Nightdrive (the website at nightdrive.life and the installed app), how we use it, who sees it and the choices you have. It sits alongside our <a href="#/terms">Terms of Use</a>.</p>`],
    ['collect', 'What we collect', html`<p><b>What you give us</b></p><ul>
        <li><b>Account:</b> your name and email address, and your password if you sign up with email (Google’s sign-in service stores it; we never see it). If you sign in with Google, we receive your name, email and profile photo from Google.</li>
        <li><b>Account type:</b> whether you’re a fan, artist, event coordinator or studio, and the profiles you make: names, bios, photos, links, genres and neighborhoods; for studios, rooms, rates, hours and an address.</li>
        <li><b>Your location:</b> the city or neighborhood you enter, or your device’s location if you tap “Use my location”. We save an approximate point (rounded to about a kilometer) to show shows near you.</li>
        <li><b>What you post:</b> shows and events, flyers and photos, merch listings, forum posts and replies, group details and join links.</li>
        <li><b>Activity on Nightdrive:</b> who you follow, groups you belong to, lineup invitations, which show pages you’ve opened while signed in (used to count page views for the artist), door-team roles, requests you send to or get from media creators (the contact details you put in a request are shown to the creator), giveaways you enter (the host sees your name and any contact you give), tickets you send or receive (the person you send to sees your name), reviews you post (public, with your name), and updates hosts send you.</li>
      </ul>
      <p><b>When you buy or sell</b></p><ul>
        <li><b>Purchases:</b> tickets (with their codes), merch orders and studio bookings: what you bought, the amount, the date and its status. For merch, the shipping name and address you enter at checkout. When a ticket is scanned at the door, the time and who scanned it.</li>
        <li><b>Payments:</b> Stripe processes every payment. We receive your email, the amount and whether it went through. We never receive or store your card number.</li>
        <li><b>Sellers:</b> to get paid, artists, coordinators, groups and studios give Stripe their identity and bank details. Stripe keeps those; we only learn whether the payout account is ready.</li>
      </ul>
      <p><b>Collected automatically</b></p><ul>
        <li><b>Device and connection:</b> your IP address and browser type reach our payment server with each request. We use them to run and protect the service and, if ad measurement is on, to match purchases to ads (see below).</li>
        <li><b>Stored on your device:</b> your sign-in, saved location, cart, recent tickets (so they open without signal), and small settings. These live in your browser’s storage, not on our servers.</li>
      </ul>`],
    ['use', 'How we use it', html`<ul>
        <li>To run Nightdrive: your account, showing shows near you, selling and delivering tickets and merch, door check-in, studio bookings, payouts and refunds.</li>
        <li>To show artists, coordinators, groups and studios how their shows and sales are doing.</li>
        <li>To keep Nightdrive safe: preventing fraud and abuse, enforcing our Terms, and banning accounts that break them.</li>
        <li>To contact you about your tickets, orders, bookings and account.</li>
        <li>To measure our ads on Facebook and Instagram, unless you turn that off.</li>
        <li>To meet legal, tax and accounting duties.</li>
      </ul>
      <p>We don’t sell your personal information for money.</p>`],
    ['public', 'What’s public', html`<p>Artist, event coordinator, studio and group profiles, shows and events, lineups, show photos, merch listings, follower counts and forum posts can be seen by anyone. Your fan account (your email, location, tickets and orders) isn’t public.</p>`],
    ['share', 'Who we share it with', html`<p><b>People you buy from</b></p><ul>
        <li>When you buy a ticket, the artist, event coordinator or group running the show, and their door team, see your name and ticket so they can check you in.</li>
        <li>When you buy merch, the seller sees your name, email and shipping address so they can send it.</li>
        <li>When you book a studio, the studio sees your name and booking details.</li>
        <li>Artists, DJs, event coordinators and groups can connect their own tools. If they do, we send them updates about their shows as they happen (sales, check-ins, transfers, waitlist sign-ups, reviews and merch orders): the event, the order and, if they choose, your name, email address and an anonymous buyer ID. They decide how to use it, under their own responsibility.</li>
      </ul>
      <p><b>Companies that run parts of Nightdrive</b> (they process data for us)</p><ul>
        <li><b>Google Firebase:</b> sign-in and our database.</li>
        <li><b>Cloudflare:</b> our payment server.</li>
        <li><b>GitHub Pages:</b> hosts the website.</li>
        <li><b>Stripe:</b> payments, payouts and refunds, under <a href="https://stripe.com/privacy" target="_blank" rel="noopener">Stripe’s privacy policy</a>.</li>
      </ul>
      <p><b>Services the site loads</b>, which receive your IP address and what you send them</p><ul>
        <li><b>Spotify</b> players on artist pages and <b>Shopify</b> stores on artist and group pages (checkout happens on Shopify, under its own policy).</li>
        <li><b>OpenStreetMap (Nominatim)</b> and <b>Open-Meteo</b>, which turn the place or address you type into a location.</li>
        <li><b>Google Fonts</b> for the site’s lettering, and <b>jsDelivr</b>, which supplies the door scanner on some phones.</li>
      </ul>
      <p><b>Others</b>: if the law requires it, to protect people’s safety, or to prevent fraud; and to a buyer if RMP or Nightdrive is ever sold, under this policy.</p>`],
    ['ads', 'Ad measurement and your choices', html`<p>We may use Meta’s pixel and Conversions API to measure our ads on Facebook and Instagram. When that’s on, Meta receives the pages you view on Nightdrive, the checkouts you start and the purchases you make, along with your browser details, IP address and, for purchases, a scrambled (hashed) copy of your email address. Artists, DJs and event coordinators can connect their own Meta pixel; then Meta receives the same kind of information for their show pages and your purchases from them.</p>
      <p><b>To turn this off:</b> use the “Ad measurement” switch in <a href="#/me?tab=account">My stuff → Account</a>, or use a browser that sends the Global Privacy Control signal. Either way, no pixel loads and our server sends Meta nothing about your purchases. You can also limit ads in your Facebook and Instagram settings. Sharing for ads this way may count as “sharing” or “targeted advertising” under some US state laws; the switch and Global Privacy Control are how you opt out.</p>`],
    ['keep', 'How long we keep it', html`<ul>
        <li>Your account and profiles: until you delete your account (My stuff → Account → Delete account) or ask us to.</li>
        <li>Tickets, orders, bookings and payment records: as long as we need them for refunds, disputes, tax and accounting, usually up to seven years.</li>
        <li>Profiles you switch off are kept (hidden) so you can turn them back on, until you ask us to delete them.</li>
        <li>Information sent to hosts’ own tools or to Meta is kept under their own policies. We keep a copy of each of the last 25 updates sent to a host’s tools, so failed ones can be sent again.</li>
      </ul>`],
    ['rights', 'Your rights', html`<p>You can see and change most of your information in Nightdrive. You can also email us to:</p><ul>
        <li>get a copy of the personal information we hold about you,</li>
        <li>correct it,</li>
        <li>delete your account and personal information (we keep what the law requires, such as payment records, with your name removed). You can also do this yourself: <a href="#/me?tab=account">My stuff → Account → Delete account</a>,</li>
        <li>opt out of ad measurement (or use the switch described above).</li>
      </ul>
      <p>Depending on where you live (for example California, Colorado, Virginia or Texas), you may have these rights by law, and the right not to be treated differently for using them. We’ll confirm it’s you, then answer within 45 days. If we turn down a request, you can ask us to look at it again. Someone you authorize can make a request for you.</p>`],
    ['children', 'Children', html`<p>Nightdrive isn’t for children under 13, and we don’t knowingly collect information from them. If you think a child under 13 has an account, email us and we’ll delete it. Buying and selling requires being 18 or having a parent’s permission.</p>`],
    ['security', 'Security', html`<p>Nightdrive uses encrypted connections, database rules that limit who can read what, and Stripe for payments. Hosts’ Meta access tokens and the copies of updates sent to their tools can be read only by our server. No system is perfectly secure; if something happens that puts your information at risk, we’ll tell you as the law requires.</p>`],
    ['where', 'Where data is stored', html`<p>We run Nightdrive from the United States, and the services we use may store data in the US and other countries.</p>`],
    ['changes', 'Changes to this policy', html`<p>If we change this policy, we’ll update the date at the top, and for significant changes we’ll note it on the site.</p>`],
    ['contact', 'Contact', html`<p>Questions or requests about your information: <a href="mailto:${CONTACT}">${CONTACT}</a>, Remunerative Media Productions, Huntsville, Alabama.</p>`],
  ];
  ctx.main.innerHTML = String(html`<section class="page narrow legal">
    <h1 class="poster tight">Privacy Policy</h1>
    <p class="muted">Effective ${PRIVACY_EFFECTIVE}</p>
    <nav class="toc" aria-label="On this page"><ul>${sections.map(([id, t]) => html`<li><a href="#/privacy?s=${id}" data-jump="${id}">${t}</a></li>`)}</ul></nav>
    ${sections.map(([id, t, body]) => html`<section id="t-${id}"><h2 class="h2">${t}</h2>${body}</section>`)}
  </section>`);
  ctx.main.querySelectorAll('[data-jump]').forEach(a => a.onclick = e => { e.preventDefault(); document.getElementById('t-' + a.dataset.jump)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
}
