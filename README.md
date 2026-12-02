# Nightdrive

Nightdrive is a web app for three kinds of users:

- **Fans** find live shows near them, follow artists, buy tickets and merch, and keep track of it all under **My stuff**.
- **Artists** host shows, sell tickets and merch, check people in at the door, book studio time, and see their stats.
- **Studios** list rooms with hourly rates and take paid bookings from artists.

Payments go through **Stripe Connect**. When a fan or artist pays, the money goes straight to the artist or studio, and Nightdrive keeps a platform fee (see "Fees" below).

The repo is connected to the Firebase project `nightdrive-9cf12`. To run it in **demo mode** instead, clear `apiKey` in `public/firebase-config.js`. Demo mode runs with sample data. To try it, open `public/index.html` on any static server (for example `npx serve public`) and use **Switch person** to sign in as the fan, the artist or the studio.

---

## How it fits together

```
public/                 the web app (plain HTML/CSS/JS modules, no build step)
  index.html, styles.css
  firebase-config.js    ← paste your Firebase web config here to go live
  js/app.js             router, nav, signed-in state
  js/api.js             picks live Firebase or demo mode
  js/api-firebase.js    live data layer (Auth, Firestore, Storage, callable functions)
  js/api-demo.js        demo data layer + sample data (runs the real server code in the browser)
  js/logic.js           prices, fees, availability rules (shared with the server)
  js/views/*.js         pages
functions/              Cloud Functions: every money operation
  handlers.js           checkout, Stripe webhook, refunds, check-in, payouts
  logic.js              shared rules (the master copy)
  test/                 tests for the payment flows (run with `npm test`)
firestore.rules         who can read and write what
storage.rules           photo uploads
sync-shared.sh          copies logic/handlers into public/ after you edit functions/
```

**Rule of thumb:** the browser never writes anything that involves money. Bookings, tickets, orders, sold counts, check-ins and payout status are written only by Cloud Functions, and `firestore.rules` blocks clients from changing them.

### Flows

| Flow | What happens |
|---|---|
| Book a studio | The artist picks a room, date, start time and length. The server checks studio hours and conflicts, **holds the slot for 30 minutes**, and opens Stripe Checkout for the deposit. Once the deposit is paid the booking is confirmed. If checkout expires, the slot is released. If a payment arrives after someone else took the slot, it's refunded automatically. |
| Cancel a booking | If the studio cancels, the artist always gets a full deposit refund. If the artist cancels 48 hours or more ahead, they get a full refund. Inside 48 hours, there's no refund. The balance is paid at the studio. |
| Tickets | Paid shows go through Stripe Checkout. Free shows are RSVPs with no Stripe step. Ticket codes are created only after payment. Capacity is enforced inside a transaction, so if two people pay for the last ticket at once, the second payment is refunded. |
| Door check-in | Every ticket has a QR code, and fans tap it in **My stuff** to show it full size. Under **Artist desk → Door check-in**, the artist scans tickets with their phone camera or types the code. Each code works once. |
| Cancel a show | Every paid ticket is refunded and the show stays listed as cancelled. A show with no ticket sales can just be deleted. |
| Merch | The cart holds one artist at a time. Stripe collects the shipping address, stock goes down when payment succeeds, and the artist marks orders shipped with an optional tracking number. |
| Stats | Followers, tickets sold, ticket and merch sales, unique page views per show, sell-through, and check-in rate. Studios see booked hours, how much of their open time is booked, and deposits collected. |

---

## Going live

You need a Firebase project on the **Blaze (pay-as-you-go)** plan, because Cloud Functions and Storage require it. Small apps usually stay within the free usage. You also need a Stripe account.

### 1. Firebase

1. Create a project at <https://console.firebase.google.com>. You can reuse your existing one, but a separate project keeps things clean.
2. **Build → Authentication → Sign-in method:** turn on **Google** and **Email/Password**. Under **Settings → Authorized domains**, add your site's domain.
3. **Build → Firestore Database:** create the database in production mode.
4. **Build → Storage:** get started.
5. **Project settings → Your apps → Web app:** copy the config into `public/firebase-config.js`.
6. Install the CLI and log in:
   ```sh
   npm install -g firebase-tools
   firebase login
   firebase use --add            # pick your project
   ```

### 2. Stripe

1. Create an account at <https://dashboard.stripe.com> and stay in **test mode** for now.
2. Go to **Connect → Get started** and choose the **Platform/marketplace** model with **Express** accounts. Fill in the platform profile.
3. Copy your **secret key** (`sk_test_…`).

### 3. Secrets and settings

```sh
cd functions && npm install && npm test && cd ..
firebase functions:secrets:set STRIPE_SECRET_KEY        # paste sk_test_…
firebase functions:secrets:set STRIPE_WEBHOOK_SECRET    # use a placeholder for now; you'll update it in step 5
```

When you deploy, the CLI asks for `APP_URL`. Enter the public URL of the web app: `https://nightdrive-9cf12.web.app` on Firebase Hosting. Stripe sends people back there after checkout.

### 4. Deploy

```sh
firebase deploy
```

This deploys hosting, rules and functions. The output lists a URL for `stripeWebhook`, something like `https://us-central1-<project>.cloudfunctions.net/stripeWebhook`.

### 5. Stripe webhooks

Stripe sends events from your platform account and from your sellers' connected accounts through separate endpoints, so add **two** endpoints that point at the same URL. In Stripe, go to **Developers → Webhooks → Add endpoint**:

1. **Your account** events, at the `stripeWebhook` URL from step 4: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`.
2. **Connected accounts** events, at the same URL: `account.updated`. This tells Nightdrive when an artist or studio finishes payout setup.

Copy both signing secrets (`whsec_…`), then save them together, separated by a comma:

```sh
firebase functions:secrets:set STRIPE_WEBHOOK_SECRET    # whsec_aaa,whsec_bbb
firebase deploy --only functions
```

If you skip the second endpoint, payouts still switch on when the seller comes back to the **Payouts** page after Stripe's setup. The webhook just makes it happen without them having to.

### 6. Test end to end (still in test mode)

1. Sign up as a studio, add a room, then go to **Payouts** and finish Stripe's test onboarding. Stripe's test values work here (for example routing `110000000`, account `000123456789`).
2. In another browser, sign up as an artist and book a session with card `4242 4242 4242 4242`.
3. Check that the booking appears on both desks, and that the deposit shows in Stripe under **Connect → the studio's account**.
4. Do the same for tickets and merch.

### 7. Go live

Switch Stripe to live mode, create the live webhooks (step 5 again), set the live `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`, and redeploy functions.

> **GitHub Pages:** every push to `main` publishes `public/` to <https://loss23.github.io/Nightdrive/> (see `.github/workflows/static.yml`). If you use that as the main site, add `loss23.github.io` to Firebase's authorized domains, set `APP_URL` to `https://loss23.github.io/Nightdrive`, and deploy only the backend with `firebase deploy --only functions,firestore,storage`.

---

## Fees

Fees are set in `functions/logic.js` (`FEES`). After editing that file, run `./sync-shared.sh` so the web app shows the same numbers.

| | Platform fee |
|---|---|
| Studio deposit | 8% |
| Ticket | 6% |
| Merch | 5% |

Stripe's card fee comes out of the seller's share. To charge fans a service fee on top of the ticket price instead, add it in `ticketCheckout` in `handlers.js`.

## Local development

```sh
cd functions && npm test               # payment-flow tests (no network needed)
firebase emulators:start               # full local stack
stripe listen --forward-to localhost:5001/<project>/us-central1/stripeWebhook
```

## Known limits and next steps

- **Door scanner:** the camera needs HTTPS (Firebase Hosting and GitHub Pages both use it). Browsers with a built-in QR reader (Chrome and Edge on Android, recent Safari) use it directly. Others load the open-source jsQR decoder from jsDelivr the first time someone scans. Typing the code always works as a backup.
- **Time zones:** studio hours and booking dates are in the studio's local time. The server allows a 14-hour cushion when it checks "already passed", so there's no per-studio time zone setting yet.
- **"Near me"** loads upcoming shows and filters them by distance in the browser. That works well up to a few thousand upcoming shows; past that, switch to geohash queries.
- **Address lookup** uses OpenStreetMap's free geocoder, which is fine at small scale. For heavy traffic, switch to a paid geocoder.
- **Sales tax** on tickets and merch isn't calculated. Stripe Tax can be turned on in `checkout.sessions.create`.
- **Legal:** you'll want terms of service, a refund policy that matches the rules above, and Stripe's Connect platform agreement accepted. This isn't legal advice, so check with a lawyer before taking real money.
