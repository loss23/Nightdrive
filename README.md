# Nightdrive

Nightdrive is a web app for three kinds of users:

- **Fans** find live shows near them, follow artists, buy tickets and merch, and keep track of it all under **My stuff**.
- **Artists** host shows, sell tickets and merch, check people in at the door, book studio time, and see their stats.
- **Studios** list rooms with hourly rates and take paid bookings from artists.

Everything runs on **free plans**: Firebase Spark (sign-in and database), GitHub Pages (the website) and Cloudflare Workers (the payment server). Payments go through **Stripe Connect**. Each sale is charged on the artist's or studio's own Stripe account (an Express account where **Stripe covers losses** from fraud and chargebacks, called Managed Risk), and Nightdrive's platform fee is taken out automatically (see "Fees" below).

The repo is connected to the Firebase project `nightdrive-9cf12`. To run it in **demo mode** instead, clear `apiKey` in `public/firebase-config.js`. Demo mode runs with sample data. To try it, open `public/index.html` on any static server (for example `npx serve public`) and use **Switch person** to sign in as the fan, the artist or the studio.

---

## How it fits together

```
public/                 the website (plain HTML/CSS/JS modules, no build step), published by GitHub Pages
  firebase-config.js    Firebase web config + apiUrl (the payment server's address)
  js/app.js             router, nav, signed-in state
  js/api-firebase.js    live data layer: Firebase Auth + Firestore, payments via the Worker
  js/api-demo.js        demo data layer + sample data (runs the real server code in the browser)
  js/logic.js           prices, fees, availability rules (shared with the server)
  js/qr.js, scanner.js  ticket QR codes and the door scanner
  js/views/*.js         pages
server/                 payment server for Cloudflare Workers (free plan), no npm packages needed at runtime
  worker.js, app.js     HTTP endpoints: /api/<action> and /stripe-webhook
  handlers.js           checkout, webhook, refunds, check-in, payouts (the money logic)
  logic.js              shared rules (master copy)
  lib/                  Firestore over REST, Google/Firebase sign-in checks, a small Stripe client
  test/                 tests, including the Worker end to end against fake Google/Firestore/Stripe
wrangler.toml           the Cloudflare Worker: serves public/ and runs server/worker.js
firestore.rules         who can read and write what
.github/workflows/      publishes public/ to GitHub Pages on every push to main
sync-shared.sh          copies logic/handlers into public/ after you edit server/
```

**Rule of thumb:** the browser never writes anything that involves money. Bookings, tickets, orders, sold counts, check-ins and payout status are written only by the Worker, which signs in to Firestore with a service account. `firestore.rules` blocks browsers from changing them.

**Photos** are shrunk in the browser (about 560px) and saved inside the Firestore document, because Firebase Storage needs the paid plan on new projects.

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

## Going live (all free)

### 1. Firebase (Spark plan)

In the [Firebase console](https://console.firebase.google.com) for **nightdrive-9cf12**:

1. **Authentication → Sign-in method:** turn on **Google** and **Email/Password**.
2. **Authentication → Settings → Authorized domains:** add `loss23.github.io`.
3. **Firestore Database:** create the database in production mode.
4. **Project settings → Service accounts → Generate new private key.** This downloads a JSON file. Keep it private: never commit it or share it. You'll paste it into Cloudflare in step 3.
5. Deploy the security rules from this folder:
   ```sh
   npm install -g firebase-tools
   firebase login
   firebase deploy --only firestore
   ```

The website itself is published by GitHub Pages at <https://loss23.github.io/Nightdrive/> every time you push to `main`. In the repo's **Settings → Pages**, the source should be **GitHub Actions**.

### 2. Stripe

1. Create an account at <https://dashboard.stripe.com> and stay in **test mode** for now.
2. Go to **Connect → Get started** and fill in the platform profile. Sellers get Express accounts where Stripe covers losses, and Nightdrive creates them automatically when an artist or studio sets up payouts.
3. Copy your **secret key** (`sk_test_…`).

Stripe has no monthly fee. It takes a cut of each payment, and Connect can add per-seller or per-payout fees depending on your setup. See <https://stripe.com/connect/pricing>.

### 3. Payment server on Cloudflare (Workers free plan)

The Worker **nightdrive** (`wrangler.toml` in the repo root) serves the site from `public/` and runs the payment API at `/api/*` and `/stripe-webhook`. Its address is `https://nightdrive.creynolds1126-2006.workers.dev`, and `apiUrl` in `public/firebase-config.js` already points there.

From the **repo root**:

```sh
npx wrangler login
npx wrangler secret put FIREBASE_SERVICE_ACCOUNT   # paste the whole JSON file from step 1.4
npx wrangler secret put STRIPE_SECRET_KEY          # sk_test_…
npx wrangler secret put STRIPE_WEBHOOK_SECRET      # placeholder for now; you'll update it in step 4
npx wrangler deploy
```

Then open <https://nightdrive.creynolds1126-2006.workers.dev/api/health>. It should show `"ok": true`, and each item under `configured` should say `true`.

`wrangler.toml` already holds the project ID and the site address Stripe returns people to (`APP_URL`, set to GitHub Pages). Change `APP_URL` if the site moves.

If you connected the Worker to this GitHub repo in the Cloudflare dashboard (Workers Builds), every push to `main` redeploys it with this config automatically. Secrets stay as they are.

### 4. Stripe webhooks

Stripe sends events from your own account and from your sellers' accounts through separate endpoints. In Stripe, go to **Developers → Webhooks → Add endpoint** and create **two** endpoints, both pointing at `https://nightdrive.creynolds1126-2006.workers.dev/stripe-webhook`:

1. **Connected accounts** events: `account.updated`, `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`. Sales happen on sellers' accounts, so this one carries payments and payout-setup updates.
2. **Your account** events: the same three `checkout.session.*` events. This one is required: fees for printing paper tickets are paid to Nightdrive's own account, and the tickets are only made when this webhook delivers the payment.

Copy both signing secrets and save them together, separated by a comma:

```sh
npx wrangler secret put STRIPE_WEBHOOK_SECRET   # whsec_aaa,whsec_bbb
```

### 5. Test end to end (still in test mode)

1. Sign up as a studio, add a room, then go to **Payouts** and finish Stripe's test onboarding. Stripe's test values work here (routing `110000000`, account `000123456789`).
2. In another browser, sign up as an artist and book a session with card `4242 4242 4242 4242`.
3. Check that the booking appears on both desks, and that the deposit shows in Stripe under **Connect → the studio's account**, with your fee listed under **Collected fees**.
4. Do the same for tickets and merch, and scan a ticket at the door from a phone.

If something fails, `npx wrangler tail` (from the repo root) shows the Worker's logs live.

### 6. Go live

Switch Stripe to live mode, create the two webhooks again in live mode, set the live `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`, and run `npx wrangler deploy` again from the repo root.

### What "free" covers

| Service | Free plan limits (roughly) |
|---|---|
| Firebase Spark | 50k document reads and 20k writes a day, 1 GiB stored, unlimited email/Google sign-ins |
| Cloudflare Workers | 100k requests a day |
| GitHub Pages | Public repo, 100 GB bandwidth a month |

That's plenty for a local scene. If you outgrow it, the code doesn't change. You'd move to the paid tiers of the same services.

## Push notifications (optional)

Fans can turn on notifications under My stuff → Account (on iPhone and iPad, after adding Nightdrive to the home screen). They get a reminder the day before a show, messages from artists and groups they follow, waitlist spots, giveaway wins, ticket claims and cancellations.

1. On your own computer, from the repo root: `node server/scripts/vapid-keys.mjs`. It prints a public and a private key.
2. Put the public key in `wrangler.toml` under `[vars]` as `VAPID_PUBLIC_KEY = "B…"`.
3. `npx wrangler secret put VAPID_PRIVATE_KEY` and paste the private key when asked. Keep it out of git and chat.
4. Optional: `VAPID_SUBJECT = "mailto:you@yourdomain"` under `[vars]` (push services contact this address if something goes wrong).
5. `npx wrangler deploy`. The cron in `wrangler.toml` (every 5 minutes) sends reminders, frees waitlist holds that ran out, and works through big sends (the free plan allows about 30 notifications per run, so a message to thousands of fans goes out over a few minutes).

`/api/health` shows `"push": true` once both keys are set. Without them, everything else works and the notification switch says it isn’t set up yet.

## Fees

Fees are set in `server/logic.js` (`FEES`). After editing that file, run `./sync-shared.sh` so the web app shows the same numbers, then redeploy the Worker.

| | Platform fee |
|---|---|
| Studio deposit | 8% |
| Ticket | 6% |
| Merch | 5% |

Stripe charges its card fee to the seller's account directly, and refunds come out of the seller's account with your fee returned.

**Price breaks:** an admin can lower one seller's fees in **Admin → Fees** (or from the Fees link on a member in Admin → Members). A break can only lower a rate, can end on a date, and applies to checkouts started after it's saved. It's stored in `fees/{uid}` or `fees/group_{gid}`; the seller sees it on their Payouts page. Sellers see their rates on the Payouts page, under price fields (with what they'd get), on their desk stats, and in the Terms.

## Meta Pixel and Conversions API (optional)

Off until you add the IDs. Both sides send the same event IDs, so Meta counts each checkout and sale once.

1. **Pixel (browser):** put your Pixel ID in `public/firebase-config.js` as `metaPixelId`. Tracks PageView, ViewContent (show pages), AddToCart (merch), InitiateCheckout, CompleteRegistration and Purchase.
2. **Conversions API (server):** in Cloudflare → the `nightdrive` Worker → Settings → Variables and Secrets, add **secrets** `META_PIXEL_ID` (same ID) and `META_CAPI_TOKEN` (Events Manager → your dataset → Settings → Conversions API → Generate access token). Optional `META_TEST_EVENT_CODE` while you check Events Manager → Test events; remove it after. The Worker sends InitiateCheckout when a checkout starts and Purchase from the Stripe webhook, with a hashed email, the browser's `_fbp`/`_fbc` cookies, IP and user agent. A Meta error never blocks a payment.

## Local development

```sh
cd server && npm test        # 20 tests, including the Worker end to end (no network needed)
npx wrangler dev             # from the repo root: site + API at http://localhost:8787 (secrets go in .dev.vars, git-ignored)
```

To try the app with sample data and pretend payments, clear `apiKey` in `public/firebase-config.js`. That switches it to demo mode.

## Sales tax

Sellers are the merchant on every sale (direct charges on their Express accounts), so each seller collects and files their own sales tax through Stripe Tax.

- **Switch:** set the Worker variable `TAX_ON=1`. Until then nothing changes and the Payouts page shows no tax section.
- **Seller setup:** on Payouts, a seller adds their business address, then each state they are registered with. Checkout adds tax only for a seller whose Stripe Tax settings are active, and only in states they added.
- **Tickets** are taxed where the show is (tax code `txcd_50010001` with a performance location the Worker makes from the show's address, using the `2026-03-25.preview` API version). **Merch** is taxed by ship-to address (`txcd_99999999`). Prices are tax-exclusive, so tax goes on top.
- **Fees and totals:** Nightdrive's fee, show gross and ticket prices use the pre-tax amount. Tax is recorded on the payment, order and webhooks.
- **Safety:** if Stripe rejects the tax part of a checkout, or a venue can't be placed, the sale goes ahead untaxed and the Worker logs it.
- **Cost:** with Express accounts that hold tax liability, Stripe bills Stripe Tax to the platform account (0.5% of each taxed sale with Checkout, or a Tax Complete plan).
- **Before turning on:** try a ticket sale in test mode, since the performance-location API is a preview.

## Known limits and next steps

- **Photos** are stored inside Firestore documents, which keeps everything free but means the artists and studios lists download every profile photo. That's fine up to a few hundred profiles. Past that, move photos to Firebase Storage (paid plan) or a free image host.
- **Door scanner:** the camera needs HTTPS (GitHub Pages uses it). Browsers with a built-in QR reader (Chrome and Edge on Android, recent Safari) use it directly. Others load the open-source jsQR decoder from jsDelivr the first time someone scans. Typing the code always works as a backup.
- **Time zones:** studio hours and booking dates are in the studio's local time. The server allows a 14-hour cushion when it checks "already passed", so there's no per-studio time zone setting yet.
- **"Near me"** loads upcoming shows and filters them by distance in the browser. That works well up to a few thousand upcoming shows; past that, switch to geohash queries.
- **Address lookup** uses OpenStreetMap's free geocoder, which is fine at small scale. For heavy traffic, switch to a paid geocoder.
- **Sales tax** is built but off until `TAX_ON` is set (see Sales tax below). Studio deposits and print fees are never taxed, and cash door sales are left to the seller.
- **Legal:** you'll want terms of service, a refund policy that matches the rules above, and Stripe's Connect platform agreement accepted. This isn't legal advice, so check with a lawyer before taking real money.
