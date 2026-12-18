// Everything that touches money or that clients aren't allowed to write directly.
// Payments are direct charges on the seller's own Stripe account (Express account where Stripe
// covers losses, "Managed Risk"), with the platform fee taken as an application fee.
// index.js wires these to Firebase; tests call them with an in-memory database and a fake Stripe.
import * as L from '../logic.js';

const fail = (code, message) => { const e = new Error(message); e.code = code; throw e; };

export function makeHandlers({ push = null, db, stripe, FieldValue, appUrl, now = () => Date.now(), rand = Math.random, adminEmails = '', splitOwners = '', listAuthUsers = null, deleteAuthUser = null, meta = null, fetch: fx = globalThis.fetch }) {
  const inc = n => FieldValue.increment(n);
  const ts = () => FieldValue.serverTimestamp();
  const get = async path => { const s = await db.doc(path).get(); return s.exists ? { id: s.id, ...s.data() } : null; };
  const busyId = (roomId, date) => `${roomId}_${date}`;

  async function sellerAccount(uid) {
    const p = await get(`payouts/${uid}`);
    if (!p?.stripeAccountId || !p.ready) fail('failed-precondition', 'This seller hasn’t finished setting up payouts yet, so they can’t take payments.');
    return p.stripeAccountId;
  }

  // A group (like RMP) can have its own payout account, set up by an admin. When it's ready, the group's
  // shows and merch are paid into it; until then they're paid to the member who posted them.
  async function groupAccount(gid) {
    if (!gid) return null;
    const p = await get(`payouts/group_${gid}`);
    return p?.stripeAccountId && p.ready ? p.stripeAccountId : null;
  }
  // the fee this seller pays on this kind of sale, after any price break an admin gave them
  async function feeFor(kind, key, amount) {
    const o = key ? await get(`fees/${key}`).catch(() => null) : null;
    return L.feeFor(amount, L.feePct(kind, o, now()));
  }
  async function requireAdmin(user) {
    if (!(await get(`admins/${user.uid}`))) fail('permission-denied', 'Only admins can set up payouts for a group.');
  }
  // a group's own admins, or a site admin
  async function requireGroupAdmin(user, gid) {
    const g = await get(`groups/${gid}`);
    if (!g) fail('not-found', 'That group doesn’t exist.');
    if (!(g.admins || []).includes(user.uid) && !(await get(`admins/${user.uid}`))) fail('permission-denied', 'Only the group’s admins can do that.');
    return g;
  }

  // Who may set up or change a group's payout account: site admins, the group's owner, and members the
  // owner gives the payouts role (groups/{gid}.payoutManagers). Other group admins can't.
  const canManagePayouts = async (uid, g) => {
    if (!g) return false;
    if (g.ownerId === uid || await get(`admins/${uid}`)) return true;
    // the payouts role only counts while they're still in the group
    return (g.payoutManagers || []).includes(uid) && ((g.admins || []).includes(uid) || ((await get(`artists/${uid}`))?.groups || []).includes(g.id));
  };
  async function requirePayoutManager(user, gid) {
    const g = await get(`groups/${gid}`);
    if (!g) fail('not-found', 'That group doesn’t exist.');
    if (!(await canManagePayouts(user.uid, g))) fail('permission-denied', 'Only the group’s owner and people they’ve given the payouts role can change the payout account.');
    return g;
  }
  // the owner (or a site admin) chooses who manages payouts, from the group's members and admins
  async function setPayoutManagers(user, { groupId, uids = [] } = {}) {
    const gid = String(groupId || '');
    const g = await get(`groups/${gid}`);
    if (!g) fail('not-found', 'That group doesn’t exist.');
    if (g.ownerId !== user.uid && !(await get(`admins/${user.uid}`))) fail('permission-denied', 'Only the group’s owner can choose who manages payouts.');
    const list = [...new Set((Array.isArray(uids) ? uids : []).map(String))].slice(0, 10);
    for (const uid of list) {
      const a = await get(`artists/${uid}`);
      if (!(g.admins || []).includes(uid) && !(a?.groups || []).includes(gid)) fail('invalid-argument', 'Only members of the group can manage its payouts.');
    }
    await db.doc(`groups/${gid}`).update({ payoutManagers: list });
    return { ok: true, payoutManagers: list };
  }

  async function groupOnboard(user, gid) {
    const group = await requirePayoutManager(user, gid);
    const ref = db.doc(`payouts/group_${gid}`);
    let p = await get(`payouts/group_${gid}`);
    if (!p?.stripeAccountId) {
      const acct = await stripe.accounts.create({
        controller: { fees: { payer: 'account' }, losses: { payments: 'stripe' }, stripe_dashboard: { type: 'express' }, requirement_collection: 'stripe' },
        email: user.email || undefined,
        metadata: { group: gid },
        capabilities: { card_payments: { requested: true }, transfers: { requested: true } },
        business_profile: { name: group.fullName || group.name, product_description: 'Live shows and merch' },
      });
      p = { stripeAccountId: acct.id, ready: false };
      await ref.set({ ...p, group: gid, createdBy: user.uid, createdAt: ts() }, { merge: true });
    }
    if (p.ready) return { url: (await stripe.accounts.createLoginLink(p.stripeAccountId)).url, dashboard: true };
    const back = `${appUrl}/#/group/${gid}/manage?tab=profile`;
    const link = await stripe.accountLinks.create({ account: p.stripeAccountId, refresh_url: `${back}&payouts=refresh`, return_url: `${back}&payouts=done`, type: 'account_onboarding' });
    return { url: link.url };
  }

  // ---------- payouts (Stripe Connect Express) ----------
  async function connectOnboard(user, data = {}) {
    if (data.groupId) return groupOnboard(user, String(data.groupId));
    const [artist, studio] = await Promise.all([get(`artists/${user.uid}`), get(`studios/${user.uid}`)]);
    if (!artist && !studio) fail('failed-precondition', 'Set up an artist or studio profile first.');
    const ref = db.doc(`payouts/${user.uid}`);
    let p = await get(`payouts/${user.uid}`);
    if (!p?.stripeAccountId) {
      const acct = await stripe.accounts.create({
        // Express dashboard; Stripe collects its fees from the seller and covers unrecoverable losses.
        controller: { fees: { payer: 'account' }, losses: { payments: 'stripe' }, stripe_dashboard: { type: 'express' }, requirement_collection: 'stripe' },
        email: user.email || undefined,
        metadata: { uid: user.uid },
        capabilities: { card_payments: { requested: true }, transfers: { requested: true } },
        business_profile: { product_description: studio ? 'Recording studio sessions' : 'Live shows and merch' },
      });
      p = { stripeAccountId: acct.id, ready: false };
      await ref.set({ ...p, uid: user.uid, createdAt: ts() }, { merge: true });
    }
    if (p.ready) {
      const link = await stripe.accounts.createLoginLink(p.stripeAccountId);
      return { url: link.url, dashboard: true };
    }
    const link = await stripe.accountLinks.create({
      account: p.stripeAccountId,
      refresh_url: `${appUrl}/#/payouts?refresh=1`,
      return_url: `${appUrl}/#/payouts?done=1`,
      type: 'account_onboarding',
    });
    return { url: link.url };
  }

  async function syncAccount(acct) {
    const ready = !!(acct.details_submitted && (acct.charges_enabled || acct.capabilities?.card_payments === 'active'));
    const gid = acct.metadata?.group;
    if (gid) {
      await db.doc(`payouts/group_${gid}`).set({ stripeAccountId: acct.id, ready, group: gid, updatedAt: ts() }, { merge: true });
      if ((await db.doc(`groups/${gid}`).get()).exists) await db.doc(`groups/${gid}`).update({ payoutsReady: ready });
      return ready;
    }
    const uid = acct.metadata?.uid;
    if (!uid) return;
    await db.doc(`payouts/${uid}`).set({ stripeAccountId: acct.id, ready, uid, updatedAt: ts() }, { merge: true });
    for (const col of ['artists', 'studios']) {
      const s = await db.doc(`${col}/${uid}`).get();
      if (s.exists) await db.doc(`${col}/${uid}`).update({ payoutsReady: ready });
    }
    return ready;
  }

  async function payoutStatus(user, data = {}) {
    if (data.groupId) {
      const gid = String(data.groupId);
      await requireGroupAdmin(user, gid);
      const g = await get(`payouts/group_${gid}`);
      if (!g?.stripeAccountId) return { hasAccount: false, ready: false };
      const acct = await stripe.accounts.retrieve(g.stripeAccountId);
      return { hasAccount: true, ready: await syncAccount({ ...acct, metadata: { ...acct.metadata, group: gid } }) };
    }
    const p = await get(`payouts/${user.uid}`);
    if (!p?.stripeAccountId) return { hasAccount: false, ready: false };
    const acct = await stripe.accounts.retrieve(p.stripeAccountId);
    return { hasAccount: true, ready: await syncAccount({ ...acct, metadata: { ...acct.metadata, uid: user.uid } }) };
  }

  // ---------- checkout ----------
  // ---------- Meta Conversions API ----------
  // Server-side copies of the Pixel's checkout and purchase events (same event IDs, so Meta counts each once).
  // Off unless META_PIXEL_ID and META_CAPI_TOKEN are set. Never blocks or breaks a payment.
  const sha = async v => {
    const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(v).trim().toLowerCase()));
    return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
  };
  async function metaEvent(name, { eventId, email, uid, ip, ua, fbp, fbc, url, value, contentIds = [], numItems, contentType = 'product' }, target = meta) {
    if (!target?.pixelId || !target?.token || !target.send) return;
    try {
      const user_data = {};
      if (email) user_data.em = [await sha(email)];
      if (uid) user_data.external_id = [await sha(uid)];
      if (ip) user_data.client_ip_address = ip;
      if (ua) user_data.client_user_agent = ua;
      if (fbp) user_data.fbp = fbp;
      if (fbc) user_data.fbc = fbc;
      const ev = { event_name: name, event_time: Math.floor(now() / 1000), event_id: eventId, action_source: 'website',
        event_source_url: url || appUrl || undefined, user_data,
        custom_data: { currency: 'usd', value: Math.round(value || 0) / 100, content_type: contentType, content_ids: contentIds.map(String), ...(numItems ? { num_items: numItems } : {}) } };
      await target.send({ data: [ev], ...(target.testCode ? { test_event_code: target.testCode } : {}) });
    } catch (e) { console.warn('Meta Conversions API:', e.message); }
  }
  // what the browser told us at checkout, kept on the Stripe session for the purchase event later
  const clip = (v, n) => String(v || '').slice(0, n);
  function metaCtx(user, data) {
    const m = data.meta || {};
    // optOut: the buyer turned off ad measurement (Global Privacy Control or the switch in their account)
    if (m.optOut) return { optOut: true };
    return { eventId: clip(m.eventId, 80), fbp: clip(m.fbp, 200), fbc: clip(m.fbc, 300), url: clip(m.url, 300), ip: clip(user.ip, 60), ua: clip(user.ua, 400) };
  }
  // kept on the Stripe session when a pixel is in use (Nightdrive's, or the event coordinator's, whose page sent it)
  const metaMeta = c => (c.optOut ? { m_no: '1' } : meta?.pixelId || c.eventId ? { m_fbp: c.fbp, m_fbc: c.fbc, m_url: c.url, m_ip: c.ip, m_ua: c.ua } : {});
  const SID = '&sid={CHECKOUT_SESSION_ID}';

  async function checkout(user, data) {
    const r = data.kind === 'booking' ? await bookingCheckout(user, data) : data.kind === 'ticket' ? await ticketCheckout(user, data)
      : data.kind === 'merch' ? await merchCheckout(user, data) : fail('invalid-argument', 'Unknown checkout type.');
    if (r?.url && r.value && !data.meta?.optOut) {
      const c = metaCtx(user, data);
      await metaEvent('InitiateCheckout', { ...c, eventId: c.eventId || undefined, email: user.email, uid: user.uid, value: r.value, contentIds: r.contentIds || [], numItems: r.numItems });
    }
    return r;
  }

  async function bookingCheckout(user, data = {}) {
    let { roomId, date, start, hours } = data;
    const artist = await get(`artists/${user.uid}`);
    if (!artist || artist.kind === 'organizer') fail('permission-denied', 'Only registered artists can book studio sessions. Add an artist profile first.');
    const room = roomId && await get(`rooms/${roomId}`);
    const studio = room && await get(`studios/${room.studioId}`);
    start = Number(start); hours = Number(hours);
    const err = L.checkBookingRequest({ studio, room, date, start, hours, now: now() });
    if (err) fail('invalid-argument', err);
    if (studio.id === user.uid) fail('invalid-argument', 'You can’t book your own studio.');
    const acct = await sellerAccount(studio.id);
    const q = L.bookingQuote(room, hours);
    if (q.deposit < 50) fail('invalid-argument', 'The deposit for this room is too small to charge.');

    const holdUntil = now() + (L.HOLD_MINUTES + 2) * 60e3;
    const bookingRef = db.collection('bookings').doc();
    const busyRef = db.doc(`busy/${busyId(room.id, date)}`);
    await db.runTransaction(async tx => {
      const b = await tx.get(busyRef);
      const slots = L.liveSlots(b.exists ? b.data().slots : [], now());
      if (!L.slotIsFree(slots, start, hours, now())) fail('failed-precondition', 'Someone just booked part of that time. Pick another slot.');
      slots.push({ bookingId: bookingRef.id, start, hours, status: 'held', holdUntil });
      tx.set(busyRef, { roomId: room.id, studioId: studio.id, date, slots });
      tx.set(bookingRef, {
        studioId: studio.id, studioName: studio.name, roomId: room.id, roomName: room.name,
        artistId: user.uid, artistName: artist.name || user.name || 'Artist',
        date, start, hours, rate: L.cents(room.rate), total: q.total, deposit: q.deposit, depositPct: q.depositPct,
        balanceDue: q.total - q.deposit, status: 'held', holdUntil, createdAt: ts(),
      });
    });

    try {
      const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        line_items: [{
          quantity: 1,
          price_data: {
            currency: 'usd', unit_amount: q.deposit,
            product_data: { name: `Session deposit: ${studio.name} · ${room.name}`, description: `${date}, ${L.hourLabel(start)}, ${hours} hr. Balance of ${L.money(q.total - q.deposit)} is paid at the studio.` },
          },
        }],
        payment_intent_data: {
          application_fee_amount: await feeFor('booking', studio.id, q.deposit),
          metadata: { kind: 'booking', bookingId: bookingRef.id },
        },
        customer_email: user.email || undefined,
        metadata: { kind: 'booking', bookingId: bookingRef.id, uid: user.uid, m_ids: room.id, m_n: '1', ...metaMeta(metaCtx(user, data)) },
        expires_at: Math.floor(now() / 1000) + (L.HOLD_MINUTES + 1) * 60,
        success_url: `${appUrl}/#/paid?kind=booking&id=${bookingRef.id}${SID}`,
        cancel_url: `${appUrl}/#/studio/${studio.id}?released=${bookingRef.id}`,
      }, { stripeAccount: acct });
      await bookingRef.update({ sessionId: session.id, stripeAccount: acct });
      return { url: session.url, bookingId: bookingRef.id, value: q.deposit, contentIds: [room.id], numItems: 1 };
    } catch (e) {
      await releaseSlot(bookingRef.id, room.id, date, 'expired');
      throw e;
    }
  }

  async function releaseSlot(bookingId, roomId, date, status) {
    const busyRef = db.doc(`busy/${busyId(roomId, date)}`);
    const bRef = db.doc(`bookings/${bookingId}`);
    await db.runTransaction(async tx => {
      const [b, bk] = [await tx.get(busyRef), await tx.get(bRef)];
      if (b.exists) tx.update(busyRef, { slots: (b.data().slots || []).filter(s => s.bookingId !== bookingId) });
      if (bk.exists && status) tx.update(bRef, { status });
    });
  }

  // Street team links: /show/<id>?ref=<code>. refLinks/{code} belongs to the show's artist (one show, or all
  // their shows). 'embed' marks sales from the ticket box on other websites, 'qr' the show's QR code and 'flyer' the QR on a made flyer. Unknown codes are ignored.
  async function refFor(show, showId, code) {
    code = String(code || '').slice(0, 40);
    if (!code) return null;
    if (code === 'embed') return { ref: 'embed', refName: 'Ticket widget' };
    if (code === 'qr') return { ref: 'qr', refName: 'QR code' };
    if (code === 'flyer') return { ref: 'flyer', refName: 'Flyer QR code' };
    if (!/^[A-Za-z0-9_-]+$/.test(code)) return null;
    const r = await get(`refLinks/${code}`);
    if (!r || r.off || r.artistId !== show.artistId || (r.showId && r.showId !== showId)) return null;
    return { ref: code, refName: String(r.name || '').slice(0, 60) };
  }
  // the seller's sales tax rate on tickets: the group's when the group is paid, otherwise the host's
  async function ticketTax(show, gAcct) {
    return L.sellerTax(gAcct && show.hostGroup ? await get(`groups/${show.hostGroup}`) : await get(`artists/${show.artistId}`), 'tickets');
  }
  // the extra Checkout line for sales tax
  const taxLine = (amount, pct) => ({ quantity: 1, price_data: { currency: 'usd', unit_amount: amount, product_data: { name: `Sales tax (${pct}%)` } } });
  async function ticketCheckout(user, data = {}) {
    let { showId, qty, tier: tierId = '' } = data;
    qty = Number(qty);
    const show = showId && await get(`shows/${showId}`);
    if (!show) fail('not-found', 'That show doesn’t exist.');
    if (!L.isAnnounced(show, now())) fail('failed-precondition', 'This show hasn’t been announced yet.');
    await saleGate(user, show, showId, data);
    if (show.maxPerPerson) {
      const mine = (await db.collection('tickets').where('fanId', '==', user.uid).get()).docs.filter(d => d.data().showId === showId && d.data().status !== 'refunded').length;
      if (mine + qty > show.maxPerPerson) fail('failed-precondition', mine ? `This show has a limit of ${show.maxPerPerson} tickets per person, and you have ${mine}.` : `This show has a limit of ${show.maxPerPerson} tickets per person.`);
    }
    const promo = await promoFor(showId, data.promoCode, qty, user);
    // street team link, and where the buyer came from (?src=, or the site that linked them)
    const src = L.cleanSource(data.src);
    const refd = { ...((await refFor(show, showId, data.ref)) || {}), ...(src ? { src } : {}) };
    const gift = giftFrom(user, show, data);
    if (data.payAtDoor) {
      if (gift) fail('failed-precondition', 'Gifts have to be paid for now, not at the door.');
      // reserve now, pay at the door: tickets hold a spot and carry what's owed
      if (!show.payAtDoor) fail('failed-precondition', 'This show doesn’t take reservations to pay at the door.');
      // one unpaid reservation per person per show, so nobody can hold a block of seats they never pay for
      if (qty !== 1) fail('failed-precondition', 'You can reserve one ticket to pay at the door. To bring friends, buy their tickets now.');
      const held = (await db.collection('tickets').where('fanId', '==', user.uid).get()).docs.map(d => d.data())
        .some(t => t.showId === showId && t.payAtDoor && !t.paidAt && t.status !== 'refunded');
      if (held) fail('failed-precondition', 'You already have a ticket reserved to pay at the door for this show. Buy any more tickets now.');
      const r = L.ticketQuote(show, qty, now(), true, tierId, promo, user.uid);
      if (r.error) fail('failed-precondition', r.error);
      if (!r.unit) return { free: true, codes: await issueTickets({ showId, qty, unit: 0, user, paymentIntent: null, tier: r.tier, promo: r.promo, listUnit: r.listUnit, extra: refd }) };
      const rPct = await ticketTax(show, show.hostGroup ? await groupAccount(show.hostGroup) : null), dueTax = L.taxOn(r.unit, rPct);
      return { reserved: true, due: r.total, dueTax, codes: await issueTickets({ showId, qty, unit: 0, due: r.unit, dueTax, taxPct: rPct, user, paymentIntent: null, tier: r.tier, promo: r.promo, listUnit: r.listUnit, extra: refd }) };
    }
    const q = L.ticketQuote(show, qty, now(), false, tierId, promo, user.uid, data.pay);
    if (q.error) fail('failed-precondition', q.error);
    if (q.free) {
      const codes = await issueTickets({ showId, qty, unit: 0, user, paymentIntent: null, tier: q.tier, early: q.early, promo: q.promo, listUnit: q.listUnit, extra: refd });
      return { free: true, codes, ...(gift && codes ? { gifts: await makeGifts(user, codes, gift) } : {}) };
    }
    // a group's event is paid only into the group's payout account
    const gAcct = show.hostGroup ? await groupAccount(show.hostGroup) : null;
    if (show.hostGroup && !gAcct) fail('failed-precondition', `Tickets go on sale once ${show.hostName || 'the group'} finishes setting up payouts.`);
    const acct = gAcct || await sellerAccount(show.artistId);
    const pct = await ticketTax(show, gAcct), ut = L.taxOn(q.unit, pct);
    // Nightdrive credit: pays for all of it, or part with the rest on a card
    if (data.useCredit) {
      const grand = q.total + ut * qty, fee = await feeFor('ticket', gAcct ? `group_${show.hostGroup}` : show.artistId, q.total);
      const sp = await holdCredit(user, grand, { fee, acct, showId, title: show.title, qty });
      if (sp && !sp.card) {
        const codes = await issueTickets({ showId, qty, unit: q.unit, tax: ut, taxPct: pct, user, paymentIntent: null, stripeAccount: acct, tier: q.tier, early: q.early, promo: q.promo, listUnit: q.listUnit, extra: { ...refd, creditSpend: sp.id, ...(q.pwyc ? { pwyc: true } : {}) } });
        if (!codes) { await returnSpend(sp.id, 'Sold out'); fail('failed-precondition', 'Sold out.'); }
        await spendDone(sp.id, codes);
        await db.doc(`checkoutStarts/${user.uid}_${showId}`).delete().catch(() => {});
        return { credit: sp.credit, codes, ...(gift ? { gifts: await makeGifts(user, codes, gift) } : {}) };
      }
      if (sp) {
        try {
          const session = await stripe.checkout.sessions.create({
            mode: 'payment',
            line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: sp.card, product_data: { name: `${show.title} · ${qty} ticket${qty === 1 ? '' : 's'}${q.tier.id === L.GA ? '' : ` (${q.tier.name})`}${gift ? ' (gift)' : ''}`,
              description: `${L.money(grand)}${ut ? ' with tax' : ''}, less ${L.money(sp.credit)} of Nightdrive credit. ${show.venue}, ${new Date(L.toMs(show.startsAt)).toDateString()}${q.promo ? ` · promo code ${q.promo}` : ''}` } } }],
            payment_intent_data: { application_fee_amount: sp.cardFee, metadata: { kind: 'ticket', showId } },
            customer_email: user.email || undefined,
            metadata: { kind: 'ticket', showId, qty: String(qty), spend: sp.id, credit: String(sp.credit), ...(ut ? { tax: String(ut), taxPct: String(pct) } : {}), tier: q.tier.id, early: q.early ? '1' : '', promo: q.promo, list: String(q.listUnit), uid: user.uid, name: (user.name || '').slice(0, 80), ...(refd.ref ? { ref: refd.ref, refName: refd.refName } : {}), ...(src ? { src } : {}), ...(gift ? { gift: '1', giftTo: gift.email, giftNote: gift.note } : {}), m_ids: showId, m_n: String(qty), ...metaMeta(metaCtx(user, data)) },
            success_url: `${appUrl}/#/paid?kind=ticket&id=${showId}${gift ? '&gift=1' : ''}${SID}`,
            cancel_url: `${appUrl}/#/show/${showId}`,
            expires_at: Math.floor(now() / 1000) + 30 * 60,
          }, { stripeAccount: acct });
          return { url: session.url, value: q.total, tax: ut * qty, credit: sp.credit, contentIds: [showId], numItems: qty };
        } catch (e) { await returnSpend(sp.id); throw e; }
      }
    }
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: [{ quantity: qty, price_data: { currency: 'usd', unit_amount: q.unit, product_data: { name: `${show.title} · ${q.tier.id === L.GA ? show.hostName || show.artistName : q.tier.name}${q.early ? ' (early bird)' : ''}${q.pwyc ? ' (pay what you can)' : ''}${gift ? ' (gift)' : ''}`, description: `${show.venue}, ${new Date(L.toMs(show.startsAt)).toDateString()}${q.promo ? ` · promo code ${q.promo}` : ''}` } } },
        ...(ut ? [taxLine(ut * qty, pct)] : [])],
      payment_intent_data: {
        application_fee_amount: await feeFor('ticket', gAcct ? `group_${show.hostGroup}` : show.artistId, q.total),
        metadata: { kind: 'ticket', showId },
      },
      customer_email: user.email || undefined,
      metadata: { kind: 'ticket', showId, qty: String(qty), ...(ut ? { tax: String(ut), taxPct: String(pct) } : {}), tier: q.tier.id, early: q.early ? '1' : '', promo: q.promo, list: String(q.listUnit), uid: user.uid, name: (user.name || '').slice(0, 80), ...(refd.ref ? { ref: refd.ref, refName: refd.refName } : {}), ...(src ? { src } : {}), ...(gift ? { gift: '1', giftTo: gift.email, giftNote: gift.note } : {}), ...(q.pwyc ? { pwyc: String(q.min) } : {}), m_ids: showId, m_n: String(qty), ...metaMeta(metaCtx(user, data)) },
      success_url: `${appUrl}/#/paid?kind=ticket&id=${showId}${gift ? '&gift=1' : ''}${SID}`,
      cancel_url: `${appUrl}/#/show/${showId}`,
    }, { stripeAccount: acct });
    // for "Still want tickets?": a checkout that's started but not paid gets one nudge an hour later
    try {
      const sRef = db.doc(`checkoutStarts/${user.uid}_${showId}`), had = (await sRef.get()).data();
      await sRef.set({ uid: user.uid, showId, showTitle: show.title || '', at: now(), nudged: !!had?.nudged });
    } catch { /* never block a checkout on this */ }
    return { url: session.url, value: q.total, tax: ut * qty, contentIds: [showId], numItems: qty };
  }

  // Presales: before general sale, only followers (or people with the code) can buy; before the presale, nobody.
  async function saleGate(user, show, showId, data) {
    const sale = L.saleState(show, now());
    const when = ms => new Date(ms).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago', timeZoneName: 'short' });
    if (sale.state === 'soon') fail('failed-precondition', sale.presaleAt ? `The presale starts ${when(sale.presaleAt)}.` : `Tickets go on sale ${when(sale.onSaleAt)}.`);
    // a private show with a password: only people who know it can get tickets
    if (show.locked && show.artistId !== user.uid) {
      const sec = await get(`showSecrets/${showId}`);
      const norm = c => String(c || '').trim().toLowerCase();
      if (sec?.password && data.password) await guessCheck(user, 'pw');
      if (sec?.password && data.password && norm(data.password) !== norm(sec.password)) await guessMiss(user, 'pw');
      if (sec?.password && norm(data.password) !== norm(sec.password)) fail('permission-denied', data.password ? 'That password isn’t right.' : 'This is a private show. Enter the password to get tickets.');
    }
    if (sale.state !== 'presale' || show.artistId === user.uid) return;
    if (sale.mode === 'code') {
      const sec = await get(`showSecrets/${showId}`);
      const norm = c => String(c || '').trim().toUpperCase();
      if (data.presaleCode) await guessCheck(user, 'presale');
      if (data.presaleCode && (!sec?.presaleCode || norm(data.presaleCode) !== norm(sec.presaleCode))) await guessMiss(user, 'presale');
      if (!sec?.presaleCode || norm(data.presaleCode) !== norm(sec.presaleCode)) fail('permission-denied', data.presaleCode ? 'That presale code isn’t right.' : `Enter the presale code. General sale starts ${when(sale.until)}.`);
    } else if (sale.mode === 'passport') {
      const used = await db.collection('tickets').where('fanId', '==', user.uid).where('status', '==', 'used').get();
      const n = L.passport(used.docs.map(d => d.data())).count;
      if (n < L.PASSPORT_PRESALE) fail('permission-denied', `This presale is for fans with ${L.PASSPORT_PRESALE} or more passport stamps. You have ${n}. General sale starts ${when(sale.until)}.`);
    } else {
      const f = await get(`follows/${user.uid}_${show.artistId}`) || (show.hostGroup ? await get(`follows/${user.uid}_g_${show.hostGroup}`) : null);
      if (!f) fail('permission-denied', `The presale is for people who follow ${show.hostName || show.artistName}. Follow, then try again, or wait for general sale ${when(sale.until)}.`);
    }
  }

  // Promo codes live in showSecrets/{showId}.promos (only the host can read them); uses are counted in promoUsed.
  async function findPromo(showId, code) {
    code = L.normPromo(code);
    if (!code) return null;
    const sec = await get(`showSecrets/${showId}`);
    const p = (sec?.promos || []).find(x => L.normPromo(x.code) === code && x.active !== false);
    return p ? { code, type: p.type === 'off' ? 'off' : 'pct', amount: Math.max(0, Number(p.amount) || 0), max: Math.max(0, Number(p.max) || 0), until: Number(p.until) || 0, used: (sec.promoUsed || {})[code] || 0 } : null;
  }
  // Wrong guesses at codes and passwords (promo, presale, private show, gift card): 10 misses in 15 minutes
  // locks that person out of that kind of guess for the rest of the window, so codes can't be found by trying them all.
  const GUESS_MAX = 10, GUESS_WINDOW = 15 * 60e3;
  async function guessCheck(user, kind) {
    const t = await get(`guesses/${user.uid}_${kind}`);
    if (t && t.until > now() && t.n >= GUESS_MAX) fail('resource-exhausted', 'Too many wrong tries. Wait 15 minutes, then try again.');
  }
  async function guessMiss(user, kind) {
    const ref = db.doc(`guesses/${user.uid}_${kind}`), t = await get(`guesses/${user.uid}_${kind}`);
    await ref.set(!t || t.until <= now() ? { n: 1, until: now() + GUESS_WINDOW } : { n: inc(1), until: t.until }, { merge: true }).catch(() => {});
  }
  async function promoFor(showId, code, qty, user = null) {
    if (!String(code || '').trim()) return null;
    if (user) await guessCheck(user, 'promo');
    const p = await findPromo(showId, code);
    if (!p && user) await guessMiss(user, 'promo');
    const why = L.promoProblem(p, p?.used, qty, now());
    if (why) fail('failed-precondition', why);
    return p;
  }
  // what a promo code does to an order, before checkout
  async function promoQuote(user, { showId, promoCode, qty = 1, tier = '', payAtDoor = false } = {}) {
    const show = showId && await get(`shows/${showId}`);
    if (!show || !L.isAnnounced(show, now())) fail('not-found', 'That show doesn’t exist.');
    qty = Number(qty);
    const p = await promoFor(showId, promoCode, qty, user);
    if (!p) fail('invalid-argument', 'Enter a promo code.');
    const q = L.ticketQuote(show, qty, now(), !!payAtDoor, tier, p, user.uid);
    if (q.error) fail('failed-precondition', q.error);
    return { code: p.code, label: L.promoLabel(p), type: p.type, amount: p.amount, unit: q.unit, total: q.total, listUnit: q.listUnit, early: q.early };
  }

  // Creates ticket docs inside a transaction so a show can't oversell. Returns codes, or null if sold out.
  // due: owed at the door (pay-at-door reservations). door: sold at the door ({ by, method }), so already checked in.
  // tier: the ticket type ({ id, name, qty }); none for guest list and giveaway tickets. extra: more ticket fields.
  // early: sold at the early-bird price. promo: the promo code used. listUnit: the price before the promo.
  async function issueTickets({ showId, qty, unit, user, paymentIntent, sessionId, stripeAccount, due = 0, tax = 0, dueTax = 0, taxPct = 0, door = null, tier = null, extra = null, noCap = false, early = false, promo = '', listUnit = null, hook = true }) {
    const showRef = db.doc(`shows/${showId}`), secRef = db.doc(`showSecrets/${showId}`);
    const codes = [];
    const ok = await db.runTransaction(async tx => {
      const s = await tx.get(showRef);
      if (!s.exists) return false;
      const show = s.data();
      const sec = promo ? await tx.get(secRef) : null;
      if (show.status === 'cancelled') return false;
      // waitlist holds for other people count, except when an order was already paid for
      if (show.capacity && (show.sold || 0) + qty + (sessionId ? 0 : L.heldFor(show, now(), user?.uid)) > show.capacity) return false;
      // shows without ticket types of their own sell plain tickets (no type on the ticket)
      const custom = Array.isArray(show.tiers) && show.tiers.length > 0;
      const t = tier && custom ? L.findTier(show, tier.id) : null;
      if (tier && custom && !t) return false;
      if (t && t.qty && ((show.tierSold || {})[t.id] || 0) + qty > t.qty) return false;
      if (unit === 0 && !door && !noCap) {
        // free shows and reservations: cap at 10 per person
        const mine = await tx.get(db.collection('tickets').where('showId', '==', showId).where('fanId', '==', user.uid));
        if (mine.size + qty > L.MAX_TICKETS_PER_ORDER) fail('failed-precondition', `You already have ${mine.size} tickets for this show.`);
      }
      for (let i = 0; i < qty; i++) {
        const code = L.ticketCode(rand);
        codes.push(code);
        tx.create(db.doc(`tickets/${code}`), {
          code, showId, artistId: show.artistId, fanId: user.uid, fanName: user.name || '',
          showTitle: show.title, artistName: show.hostName || show.artistName, venue: show.venue, startsAt: show.startsAt, ages: show.ages || "",
          price: unit, status: door ? 'used' : 'valid', paymentIntent: paymentIntent || null, sessionId: sessionId || null, stripeAccount: stripeAccount || null, createdAt: ts(),
          ...(due ? { due, payAtDoor: true } : {}),
          // sales tax per ticket, on top of the price (tax: paid; dueTax: to collect at the door)
          ...(tax ? { tax, taxPct } : {}), ...(dueTax ? { dueTax, taxPct } : {}),
          ...(t ? { tier: t.id, tierName: t.name } : {}), ...(extra || {}),
          ...(early ? { early: true } : {}), ...(promo ? { promo } : {}), ...(listUnit != null && listUnit !== (due || unit) ? { listPrice: listUnit } : {}),
          ...(door ? { door: true, paidMethod: door.method, paidAt: ts(), usedAt: ts(), usedBy: door.by } : {}),
        });
      }
      const cash = door?.method === 'cash';
      tx.update(showRef, { sold: inc(qty), ...(cash ? { doorCash: inc(unit * qty) } : { gross: inc(unit * qty) }), ...(door ? { checkedIn: inc(qty), doorSold: inc(qty) } : {}),
        ...(t ? { tierSold: { ...(show.tierSold || {}), [t.id]: ((show.tierSold || {})[t.id] || 0) + qty } } : {}),
        ...(early ? { earlySold: { ...(show.earlySold || {}), [t?.id || L.GA]: ((show.earlySold || {})[t?.id || L.GA] || 0) + qty } } : {}),
        // a waitlist hold is used up once its person buys
        ...(user?.uid && (show.holds || {})[user.uid] ? { holds: Object.fromEntries(Object.entries(show.holds).filter(([u]) => u !== user.uid)) } : {}) });
      if (sec?.exists) { const used = sec.data().promoUsed || {}; tx.update(secRef, { promoUsed: { ...used, [promo]: (used[promo] || 0) + qty } }); }
      return true;
    });
    if (!ok) { if (unit === 0) fail('failed-precondition', 'Sold out.'); return null; }
    if (hook) await hookSale(showId, codes, { buyer: user?.uid ? { uid: user.uid, name: user.name || '', email: user.email || '' } : null }).catch(e => console.warn('hook:', e.message));
    return codes;
  }

  async function merchCheckout(user, data = {}) {
    let { items } = data;
    const ids = [...new Set((items || []).map(i => i.merchId).filter(Boolean))].slice(0, 20);
    const merch = {};
    for (const id of ids) { const m = await get(`merch/${id}`); if (m) merch[id] = m; }
    const q = L.merchQuote(items, merch);
    if (q.error) fail('failed-precondition', q.error);
    // a group's merch is paid only into the group's payout account
    const gAcct = q.groupId ? await groupAccount(q.groupId) : null;
    if (q.groupId && !gAcct) fail('failed-precondition', `This merch goes on sale once ${(await get(`groups/${q.groupId}`))?.name || 'the group'} finishes setting up payouts.`);
    // group merch from different members can only share a cart once the group has its own payout account
    if (q.mixedArtists && !gAcct) fail('failed-precondition', 'These items are sold by different members. Check out one item’s seller at a time.');
    const acct = gAcct || await sellerAccount(q.artistId);
    const artist = await get(`artists/${q.artistId}`), group = q.groupId ? await get(`groups/${q.groupId}`) : null;
    if (artist?.kind === 'organizer' && !gAcct) fail('failed-precondition', 'This item isn’t for sale.');
    const orderRef = db.collection('orders').doc();
    // sales tax: the group's rate when the group is paid, otherwise the artist's
    const pct = L.sellerTax(gAcct ? group : artist, 'merch'), tax = L.taxOn(q.total, pct);
    await orderRef.set({ fanId: user.uid, fanName: user.name || '', artistId: q.artistId, artistName: (gAcct && group?.name) || artist?.name || '', ...(q.groupId ? { groupId: q.groupId, groupAdmins: group?.admins || [] } : {}), lines: q.lines, total: q.total, ...(tax ? { tax, taxPct: pct } : {}), status: 'pending', createdAt: ts() });
    try {
      const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        line_items: [...q.lines.map(l => ({ quantity: l.qty, price_data: { currency: 'usd', unit_amount: l.unit, product_data: { name: l.size ? `${l.name} (${l.size})` : l.name } } })), ...(tax ? [taxLine(tax, pct)] : [])],
        shipping_address_collection: { allowed_countries: ['US', 'CA'] },
        payment_intent_data: { application_fee_amount: await feeFor('merch', gAcct ? `group_${q.groupId}` : q.artistId, q.total), metadata: { kind: 'merch', orderId: orderRef.id } },
        customer_email: user.email || undefined,
        metadata: { kind: 'merch', orderId: orderRef.id, uid: user.uid, m_ids: clip(q.lines.map(l => l.merchId).join(','), 450), m_n: String(q.lines.reduce((n, l) => n + l.qty, 0)), ...metaMeta(metaCtx(user, data)) },
        success_url: `${appUrl}/#/paid?kind=merch&id=${orderRef.id}${SID}`,
        cancel_url: q.groupId ? `${appUrl}/#/group/${q.groupId}` : `${appUrl}/#/artist/${q.artistId}`,
      }, { stripeAccount: acct });
      await orderRef.update({ sessionId: session.id, stripeAccount: acct });
      return { url: session.url, orderId: orderRef.id, value: q.total, tax, contentIds: q.lines.map(l => l.merchId), numItems: q.lines.reduce((n, l) => n + l.qty, 0) };
    } catch (e) {
      await orderRef.update({ status: 'failed' });
      throw e;
    }
  }

  // ---------- Nightdrive gift cards (site-wide credit) ----------
  // A gift card is bought on Nightdrive's own Stripe account. Redeeming it adds credit for that person
  // (credit/{uid}, in lots so each dollar remembers which card charge it came from). Spending credit on
  // tickets makes a ledger entry (creditSpends/{id}); Nightdrive keeps its usual fee on that part and sends
  // the rest to the seller with a Stripe transfer, tied to the card's charge when it can be. If the site's
  // balance can't cover a transfer yet, the entry waits and the scheduled job tries again.
  const giftsOn = async () => !!(await get('settings/giftCards'))?.on;
  async function giftCardCheckout(user, data = {}) {
    if (!(await giftsOn())) fail('failed-precondition', 'Gift cards aren’t on sale yet.');
    const amount = Math.round(Number(data.amount));
    if (!L.giftAmountOk(amount)) fail('invalid-argument', `Pick an amount from ${L.money(L.GIFT_MIN)} to ${L.money(L.GIFT_MAX)}, in whole dollars.`);
    const toName = String(data.toName || '').trim().slice(0, 60), note = String(data.note || '').trim().slice(0, 140);
    let code = L.giftCode(rand);
    while (await get(`giftCards/${code}`)) code = L.giftCode(rand);
    const ref = db.doc(`giftCards/${code}`);
    await ref.set({ code, amount, buyerUid: user.uid, buyerName: user.name || '', toName, note, status: 'pending', createdAt: ts() });
    try {
      const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: amount, product_data: { name: `Nightdrive gift card, ${L.money(amount)}`, description: 'Credit for tickets to any show on Nightdrive. It doesn’t expire.' } } }],
        ...(user.email ? { customer_email: user.email } : {}),
        payment_intent_data: { description: `Nightdrive gift card, ${L.money(amount)}`, metadata: { kind: 'giftcard', code } },
        metadata: { kind: 'giftcard', code, uid: user.uid, m_no: '1' },
        success_url: `${appUrl}/#/gift-cards?paid=${code}`,
        cancel_url: `${appUrl}/#/gift-cards`,
        expires_at: Math.floor(now() / 1000) + 30 * 60,
      });
      await ref.update({ sessionId: session.id });
      return { url: session.url };
    } catch (e) { await ref.delete(); throw e; }
  }
  async function giftCardPaid(o) {
    const ref = db.doc(`giftCards/${o.metadata.code}`), card = await get(`giftCards/${o.metadata.code}`);
    if (!card || card.status !== 'pending') return;
    // the charge (so spending can be tied to it) and Stripe's fee on it
    let charge = '', cost = null;
    try { const pi = await stripe.paymentIntents.retrieve(o.payment_intent, { expand: ['latest_charge.balance_transaction'] }); charge = pi?.latest_charge?.id || (typeof pi?.latest_charge === 'string' ? pi.latest_charge : ''); cost = pi?.latest_charge?.balance_transaction?.fee ?? null; } catch {}
    await ref.update({ status: 'paid', paidAt: ts(), paymentIntent: o.payment_intent || '', charge, ...(cost != null ? { cost } : {}) });
    await notify([card.buyerUid], { title: 'Your gift card is ready', body: `${L.money(card.amount)} of Nightdrive credit. Send the code${card.toName ? ` to ${card.toName}` : ''}, or add it to your own account.`, url: '/#/gift-cards', kind: 'sales' }).catch(() => {});
  }
  async function redeemGift(user, { code } = {}) {
    const c = L.cleanGiftCode(code);
    if (!c) fail('invalid-argument', 'Gift card codes look like ND-ABCD-EFGH-JKLM.');
    await guessCheck(user, 'gift');
    if (!(await get(`giftCards/${c}`))) { await guessMiss(user, 'gift'); fail('not-found', 'That code doesn’t match a gift card.'); }
    const cardRef = db.doc(`giftCards/${c}`), credRef = db.doc(`credit/${user.uid}`);
    const added = await db.runTransaction(async tx => {
      const cs = await tx.get(cardRef), cr = await tx.get(credRef);
      const card = cs.exists ? cs.data() : null;
      if (card?.status === 'void') fail('failed-precondition', 'This gift card was cancelled.');
      if (!card || (card.status !== 'paid' && card.status !== 'redeemed')) fail('not-found', 'That code doesn’t match a gift card.');
      if (card.status === 'redeemed') fail('failed-precondition', card.redeemedBy === user.uid ? 'You already added this gift card.' : 'This gift card was already used.');
      const cur = cr.exists ? cr.data() : {};
      tx.update(cardRef, { status: 'redeemed', redeemedBy: user.uid, redeemedAt: ts() });
      tx.set(credRef, { balance: (cur.balance || 0) + card.amount, lots: [...(cur.lots || []), { gift: c, charge: card.charge || '', left: card.amount, at: now() }],
        log: [{ at: now(), amount: card.amount, what: card.buyerUid === user.uid ? 'Gift card' : `Gift card from ${card.buyerName || 'a friend'}` }, ...(cur.log || [])].slice(0, 30) });
      return card.amount;
    });
    return { added, ...(await myCredit(user)) };
  }
  async function myCredit(user) {
    const cr = await get(`credit/${user.uid}`);
    const bought = (await db.collection('giftCards').where('buyerUid', '==', user.uid).get()).docs.map(d => d.data())
      .filter(g => (g.status === 'paid' || g.status === 'redeemed') && g.source !== 'admin')
      .map(g => ({ code: g.code, amount: g.amount, toName: g.toName || '', note: g.note || '', used: g.status === 'redeemed', mine: g.redeemedBy === user.uid, at: L.toMs(g.paidAt || g.createdAt) }))
      .sort((a, b) => b.at - a.at);
    return { balance: cr?.balance || 0, log: cr?.log || [], bought, on: await giftsOn() };
  }
  // Take credit for an order. Returns the ledger entry (with how much goes on a card), or null if the
  // person has no credit. fee: Nightdrive's fee on the whole order; credit pays its share of it.
  async function holdCredit(user, total, { fee, acct, showId, title, qty }) {
    const credRef = db.doc(`credit/${user.uid}`), spRef = db.collection('creditSpends').doc();
    return db.runTransaction(async tx => {
      const cr = await tx.get(credRef), cur = cr.exists ? cr.data() : {};
      const sp = L.creditSplit(total, cur.balance || 0);
      if (!sp.credit) return null;
      const take = L.takeCredit(cur.lots, sp.credit);
      if (!take) return null;
      const feeCredit = Math.min(sp.credit, Math.round(fee * sp.credit / total)), cardFee = Math.max(0, fee - feeCredit);
      const entry = { id: spRef.id, uid: user.uid, name: user.name || '', showId, title: title || '', acct, qty, total, credit: sp.credit, card: sp.card, fee: feeCredit, cardFee, net: sp.credit - feeCredit,
        used: take.used, status: 'held', back: 0, netBack: 0, ticketsBack: 0, transfers: [], tries: 0, at: now() };
      tx.set(spRef, entry);
      tx.set(credRef, { ...cur, balance: (cur.balance || 0) - sp.credit, lots: take.lots, log: [{ at: now(), amount: -sp.credit, what: title || 'Tickets' }, ...(cur.log || [])].slice(0, 30) });
      return entry;
    });
  }
  // put credit back on the person's account (a cancelled checkout, a refund)
  async function creditBack(tx, uid, amount, what) {
    const credRef = db.doc(`credit/${uid}`), cr = await tx.get(credRef), cur = cr.exists ? cr.data() : {};
    tx.set(credRef, { ...cur, balance: (cur.balance || 0) + amount, lots: [...(cur.lots || []), { gift: 'refund', charge: '', left: amount, at: now() }],
      log: [{ at: now(), amount, what }, ...(cur.log || [])].slice(0, 30) });
  }
  // a held entry whose checkout never finished (or sold out): all the credit goes back
  async function returnSpend(id, why = 'Checkout cancelled') {
    const ref = db.doc(`creditSpends/${id}`);
    await db.runTransaction(async tx => {
      const s = await tx.get(ref), sp = s.exists ? s.data() : null;
      if (!sp || sp.status !== 'held') return;
      await creditBack(tx, sp.uid, sp.credit, why);
      tx.update(ref, { status: 'returned', back: sp.credit, netBack: sp.net });
    });
  }
  // the order went through: book Nightdrive's part as site earnings and pay the seller
  async function spendDone(id, codes) {
    const ref = db.doc(`creditSpends/${id}`), sp = await get(`creditSpends/${id}`);
    if (!sp || sp.status !== 'held') return;
    await ref.update({ status: 'due', codes });
    if (sp.fee > 0) {
      const c = now(), m = monthOf(c), split = await get('splits/site');
      const pct = c >= (Number(split?.history?.[0]?.from) || Infinity) ? L.sharePctAt(split, c) : 0;
      const mref = db.doc(`siteFees/${m}`);
      await db.runTransaction(async tx => {
        const cur = await tx.get(mref), fees = { ...(cur.exists ? cur.data().fees || {} : {}) };
        fees[`credit_${id}`] = { a: sp.fee, r: 0, c, acct: sp.acct || '', k: 'credit', p: pct, s: L.feeShare({ amount: sp.fee, amount_refunded: 0 }, pct) };
        tx.set(mref, { fees });
      });
      await ref.update({ feeMonth: m });
    }
    await payCredit(id);
  }
  // send what's owed to the seller; returns the entry's status ('sent' or 'waiting')
  async function payCredit(id) {
    const ref = db.doc(`creditSpends/${id}`), sp = await get(`creditSpends/${id}`);
    if (!sp || (sp.status !== 'due' && sp.status !== 'waiting')) return sp?.status || 'missing';
    const transfers = [...(sp.transfers || [])];
    const sent = () => transfers.reduce((a, t) => a + t.amount, 0);
    let owed = sp.net - (sp.netBack || 0) - sent();
    // tie each part to the card charge its credit came from, as far as that charge's share goes
    const shares = (sp.used || []).map(u => ({ charge: u.charge || '', amount: Math.round(u.amount * sp.net / sp.credit) }));
    for (const t of transfers) { const s = shares.find(x => x.charge === (t.charge || '') && x.amount > 0); if (s) s.amount -= Math.min(s.amount, t.amount); }
    try {
      while (owed > 0) {
        const s = shares.find(x => x.amount > 0) || { charge: '', amount: owed };
        const amount = Math.min(owed, s.amount);
        const t = await stripe.transfers.create({ amount, currency: 'usd', destination: sp.acct, ...(s.charge ? { source_transaction: s.charge } : {}), transfer_group: `credit_${id}`,
          description: `Nightdrive credit: ${sp.title || 'tickets'}`, metadata: { kind: 'gift_credit', spend: id, showId: sp.showId || '' } }, { idempotencyKey: `credit_${id}_${transfers.length}` });
        transfers.push({ id: t.id, amount, charge: s.charge, reversed: 0 }); s.amount -= amount; owed -= amount;
      }
      await ref.update({ status: 'sent', transfers, error: '', sentAt: now() });
      return 'sent';
    } catch (e) {
      await ref.update({ status: 'waiting', transfers, error: String(e.message || e).slice(0, 300), tries: (sp.tries || 0) + 1, triedAt: now() });
      return 'waiting';
    }
  }
  // One ticket bought partly or wholly with credit is refunded: its share of the credit goes back to the buyer,
  // the seller's share comes back from them (or is no longer owed), and Nightdrive's fee on it is refunded too.
  // Returns the credit put back.
  async function ticketCreditBack(t, why) {
    if (!t.creditSpend) return 0;
    const ref = db.doc(`creditSpends/${t.creditSpend}`);
    const r = await db.runTransaction(async tx => {
      const s = await tx.get(ref), sp = s.exists ? s.data() : null;
      if (!sp || sp.status === 'held' || sp.status === 'returned') return null;
      const n = (sp.codes || []).length || sp.qty || 1, last = (sp.ticketsBack || 0) + 1 >= n;
      const back = last ? sp.credit - (sp.back || 0) : Math.floor(sp.credit / n), net = last ? sp.net - (sp.netBack || 0) : Math.floor(sp.net / n);
      if (back <= 0) return null;
      await creditBack(tx, sp.uid, back, why);
      tx.update(ref, { back: (sp.back || 0) + back, netBack: (sp.netBack || 0) + net, ticketsBack: (sp.ticketsBack || 0) + 1 });
      return { back, net, fee: back - net, sp };
    });
    if (!r) return 0;
    // take back what was already sent to the seller for this ticket
    let need = r.net;
    const transfers = (r.sp.transfers || []).map(x => ({ ...x }));
    for (const x of transfers) {
      const room = x.amount - (x.reversed || 0), amt = Math.min(room, need);
      if (amt <= 0) continue;
      try { await stripe.transfers.createReversal(x.id, { amount: amt, metadata: { kind: 'gift_credit_refund', ticket: t.code || '' } }); x.reversed = (x.reversed || 0) + amt; need -= amt; }
      catch (e) { console.warn('credit reversal', e.message); await ref.update({ reversalError: String(e.message || e).slice(0, 300) }); break; }
    }
    await ref.update({ transfers, ...(r.sp.status === 'waiting' && r.sp.net - (r.sp.netBack || 0) - r.net <= transfers.reduce((a, x) => a + x.amount, 0) ? { status: 'sent' } : {}) });
    if (r.fee > 0 && r.sp.feeMonth) {
      const mref = db.doc(`siteFees/${r.sp.feeMonth}`);
      await db.runTransaction(async tx => {
        const cur = await tx.get(mref), fees = { ...(cur.exists ? cur.data().fees || {} : {}) }, e = fees[`credit_${r.sp.id}`];
        if (!e) return;
        const rr = Math.min(e.a, (e.r || 0) + r.fee);
        fees[`credit_${r.sp.id}`] = { ...e, r: rr, s: L.feeShare({ amount: e.a, amount_refunded: rr }, e.p) };
        tx.set(mref, { fees });
      });
    }
    return r.back;
  }
  // site admins: turn gift card sales on or off, see what's outstanding, and retry waiting payments to sellers
  async function giftAdmin(user) {
    if (!(await get(`admins/${user.uid}`))) fail('permission-denied', 'Only site admins can see this.');
    const [cards, creds, spends] = await Promise.all([db.collection('giftCards').get(), db.collection('credit').get(), db.collection('creditSpends').get()]);
    const live = cards.docs.map(d => d.data()).filter(g => g.status === 'paid' || g.status === 'redeemed');
    const sold = live.filter(g => g.source !== 'admin'), made = live.filter(g => g.source === 'admin');
    const waiting = spends.docs.map(d => d.data()).filter(s => s.status === 'waiting')
      .map(s => ({ id: s.id, title: s.title, owed: s.net - (s.netBack || 0) - (s.transfers || []).reduce((a, t) => a + t.amount, 0), error: s.error || '', at: s.at, tries: s.tries || 0 }));
    let available = null;
    try { available = ((await stripe.balance.retrieve()).available || []).filter(b => b.currency === 'usd').reduce((a, b) => a + b.amount, 0); } catch {}
    return { on: await giftsOn(), sold: sold.reduce((a, g) => a + g.amount, 0), cards: sold.length,
      unredeemed: live.filter(g => g.status === 'paid').reduce((a, g) => a + g.amount, 0),
      given: made.filter(g => g.kind === 'giveaway').reduce((a, g) => a + g.amount, 0),
      inPerson: made.filter(g => g.kind === 'sold').reduce((a, g) => a + g.amount, 0),
      collected: made.filter(g => g.kind === 'sold').reduce((a, g) => a + (g.soldFor || 0), 0),
      balances: creds.docs.reduce((a, d) => a + (d.data().balance || 0), 0), waiting, available };
  }
  // Admins make gift cards to give away or to sell in person (cash or a card reader outside Nightdrive).
  // No Stripe charge is behind them, so when they're spent the seller is paid from the site's balance.
  const isAdmin = async user => !!(await get(`admins/${user.uid}`));
  async function makeGiftCards(user, { amount, qty = 1, kind = 'giveaway', label = '', toName = '', note = '', soldFor = null, method = 'cash' } = {}) {
    if (!(await isAdmin(user))) fail('permission-denied', 'Only site admins can make gift cards.');
    amount = Math.round(Number(amount)); qty = Math.round(Number(qty));
    if (!L.giftAmountOk(amount)) fail('invalid-argument', `Pick an amount from ${L.money(L.GIFT_MIN)} to ${L.money(L.GIFT_MAX)}, in whole dollars.`);
    if (!(qty >= 1 && qty <= 100)) fail('invalid-argument', 'Make 1 to 100 at a time.');
    if (!['giveaway', 'sold'].includes(kind)) fail('invalid-argument', 'Pick giveaway or sold in person.');
    const price = kind === 'sold' ? Math.round(Number(soldFor ?? amount)) : 0;
    if (kind === 'sold' && !(price >= 0 && price <= amount)) fail('invalid-argument', 'The price can’t be more than the card is worth.');
    if (!['cash', 'card', 'other'].includes(method)) method = 'other';
    label = String(label || '').trim().slice(0, 60); toName = String(toName || '').trim().slice(0, 60); note = String(note || '').trim().slice(0, 140);
    const bref = db.collection('giftBatches').doc(), codes = [];
    while (codes.length < qty) { const c = L.giftCode(rand); if (!codes.includes(c) && !(await get(`giftCards/${c}`))) codes.push(c); }
    await db.runTransaction(async batch => {
    for (const code of codes) batch.set(db.doc(`giftCards/${code}`), { code, amount, buyerUid: user.uid, buyerName: 'Nightdrive', toName, note, status: 'paid', source: 'admin', kind, batch: bref.id,
      ...(kind === 'sold' ? { soldFor: price, method } : {}), charge: '', createdAt: ts(), paidAt: ts() });
    batch.set(bref, { id: bref.id, amount, qty, kind, label, toName, note, ...(kind === 'sold' ? { soldFor: price, method } : {}), by: user.uid, byName: user.name || '', at: now(), codes });
    });
    return giftBatch(user, { id: bref.id });
  }
  async function giftBatch(user, { id } = {}) {
    if (!(await isAdmin(user))) fail('permission-denied', 'Only site admins can see this.');
    const b = await get(`giftBatches/${id}`);
    if (!b) fail('not-found', 'Batch not found.');
    const cards = await Promise.all(b.codes.map(c => get(`giftCards/${c}`)));
    return { ...b, cards: cards.filter(Boolean).map(g => ({ code: g.code, amount: g.amount, status: g.status, toName: g.toName || '', note: g.note || '' })) };
  }
  async function giftBatches(user) {
    if (!(await isAdmin(user))) fail('permission-denied', 'Only site admins can see this.');
    const [bs, cs] = await Promise.all([db.collection('giftBatches').get(), db.collection('giftCards').where('source', '==', 'admin').get()]);
    const st = {};
    for (const d of cs.docs) { const g = d.data(); (st[g.batch] ||= { used: 0, void: 0 }); if (g.status === 'redeemed') st[g.batch].used++; if (g.status === 'void') st[g.batch].void++; }
    return bs.docs.map(d => d.data()).sort((a, b) => b.at - a.at).slice(0, 50).map(b => ({ id: b.id, amount: b.amount, qty: b.qty, kind: b.kind, label: b.label, soldFor: b.soldFor, method: b.method, at: b.at, byName: b.byName, ...(st[b.id] || { used: 0, void: 0 }) }));
  }
  // cancel an admin-made card nobody has added yet (lost, never handed out)
  async function voidGift(user, { code } = {}) {
    if (!(await isAdmin(user))) fail('permission-denied', 'Only site admins can do that.');
    const ref = db.doc(`giftCards/${L.cleanGiftCode(code)}`);
    await db.runTransaction(async tx => {
      const s = await tx.get(ref), g = s.exists ? s.data() : null;
      if (!g || g.source !== 'admin') fail('not-found', 'Only gift cards made by an admin can be cancelled here.');
      if (g.status === 'redeemed') fail('failed-precondition', 'Someone already added this one to their credit.');
      if (g.status !== 'paid') fail('failed-precondition', 'This gift card is already cancelled.');
      tx.update(ref, { status: 'void', voidedBy: user.uid, voidedAt: ts() });
    });
    return true;
  }
  async function setGiftCards(user, { on } = {}) {
    if (!(await get(`admins/${user.uid}`))) fail('permission-denied', 'Only site admins can do that.');
    await db.doc('settings/giftCards').set({ on: !!on, by: user.uid, at: now() });
    return giftAdmin(user);
  }
  async function retryCredit(user) {
    if (!(await get(`admins/${user.uid}`))) fail('permission-denied', 'Only site admins can do that.');
    for (const d of (await db.collection('creditSpends').where('status', '==', 'waiting').get()).docs) await payCredit(d.id);
    return giftAdmin(user);
  }

  // ---------- Stripe webhook ----------
  async function handleEvent(event) {
    const o = event.data.object;
    if (event.type === 'account.updated') return syncAccount(o);
    if (event.type === 'checkout.session.expired') return sessionExpired(o);
    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
      if (o.payment_status !== 'paid') return;
      // idempotency: Stripe can deliver the same event more than once
      const marker = db.doc(`payments/${o.id}`);
      const first = await db.runTransaction(async tx => {
        if ((await tx.get(marker)).exists) return false;
        tx.set(marker, { kind: o.metadata?.kind || '', uid: o.metadata?.uid || '', amount: o.amount_total, paymentIntent: o.payment_intent, at: ts() });
        return true;
      });
      if (first && o.metadata?.m_no !== '1') {
        const m = o.metadata || {};
        await metaEvent('Purchase', { eventId: `purchase_${o.id}`, email: o.customer_details?.email || o.customer_email, uid: m.uid, ip: m.m_ip, ua: m.m_ua, fbp: m.m_fbp, fbc: m.m_fbc,
          url: m.m_url, value: o.amount_total, contentIds: String(m.m_ids || '').split(',').filter(Boolean), numItems: Number(m.m_n) || undefined, contentType: m.kind === 'booking' ? 'service' : 'product' });
      }
      if (!first) return;
      const kind = o.metadata?.kind;
      if (kind === 'booking') return bookingPaid(o, event.account);
      if (kind === 'ticket') return ticketsPaid(o, event.account);
      if (kind === 'door') return doorPaid(o, event.account);
      if (kind === 'merch') return merchPaid(o, event.account);
      if (kind === 'pass') return passPaid(o, event.account);
      if (kind === 'table') return tablePaid(o, event.account);
      if (kind === 'print') return printPaid(o);
      if (kind === 'giftcard') return giftCardPaid(o);
      if (kind === 'vendor') return vendorPaid(o);
    }
  }

  // Refunds come out of the seller's account; the platform fee is returned too.
  async function refund(paymentIntent, stripeAccount, amount) {
    return stripe.refunds.create({ payment_intent: paymentIntent, ...(amount ? { amount } : {}), refund_application_fee: true }, stripeAccount ? { stripeAccount } : undefined);
  }

  async function bookingPaid(o, account) {
    const id = o.metadata.bookingId;
    const bRef = db.doc(`bookings/${id}`);
    const result = await db.runTransaction(async tx => {
      const bk = await tx.get(bRef);
      if (!bk.exists) return 'missing';
      const b = bk.data();
      const busyRef = db.doc(`busy/${busyId(b.roomId, b.date)}`);
      const bs = await tx.get(busyRef);
      let slots = bs.exists ? bs.data().slots || [] : [];
      const mine = slots.find(s => s.bookingId === id);
      if (!mine) {
        // the hold lapsed before payment landed; take the slot only if it's still free
        if (!L.slotIsFree(slots, b.start, b.hours, now())) { tx.update(bRef, { status: 'cancelled', cancelReason: 'Slot was taken before payment finished', paymentIntent: o.payment_intent }); return 'conflict'; }
        slots = L.liveSlots(slots, now());
        slots.push({ bookingId: id, start: b.start, hours: b.hours, status: 'confirmed' });
      } else {
        slots = slots.map(s => s.bookingId === id ? { bookingId: id, start: s.start, hours: s.hours, status: 'confirmed' } : s);
      }
      tx.set(busyRef, { roomId: b.roomId, studioId: b.studioId, date: b.date, slots });
      tx.update(bRef, { status: 'confirmed', paidAt: ts(), paymentIntent: o.payment_intent, holdUntil: null, ...(account ? { stripeAccount: account } : {}) });
      return 'ok';
    });
    if (result === 'conflict') {
      await refund(o.payment_intent, account);
      await bRef.update({ refunded: 'full' });
    }
    return result;
  }

  async function ticketsPaid(o, account) {
    const qty = Number(o.metadata.qty), tax = Number(o.metadata.tax) || 0, spend = o.metadata.spend || '', credit = Number(o.metadata.credit) || 0;
    const unit = Math.round((o.amount_total + credit - tax * qty) / qty);
    const codes = await issueTickets({ showId: o.metadata.showId, qty, unit, tax, taxPct: Number(o.metadata.taxPct) || 0, user: { uid: o.metadata.uid, name: o.metadata.name }, paymentIntent: o.payment_intent, sessionId: o.id, stripeAccount: account, tier: { id: o.metadata.tier || L.GA }, early: o.metadata.early === '1', promo: o.metadata.promo || '', listUnit: o.metadata.list ? Number(o.metadata.list) : null, extra: o.metadata.ref || o.metadata.src || spend ? { ...(o.metadata.ref ? { ref: o.metadata.ref, refName: o.metadata.refName || '' } : {}), ...(L.cleanSource(o.metadata.src) ? { src: o.metadata.src } : {}), ...(spend ? { creditSpend: spend } : {}) } : null, hook: false });
    if (!codes) { await refund(o.payment_intent, account); if (spend) await returnSpend(spend, 'Sold out'); return 'refunded'; }
    if (spend) await spendDone(spend, codes);
    await db.doc(`checkoutStarts/${o.metadata.uid}_${o.metadata.showId}`).delete().catch(() => {});
    if (o.metadata.gift === '1') await makeGifts({ uid: o.metadata.uid, name: o.metadata.name }, codes, { email: o.metadata.giftTo || '', note: o.metadata.giftNote || '' }).catch(e => console.error('gift links', e));
    const show = await get(`shows/${o.metadata.showId}`);
    if (show) {
      const m = o.metadata || {}, email = o.customer_details?.email || o.customer_email || '';
      await hookSale(o.metadata.showId, codes, { buyer: { uid: m.uid, name: m.name || '', email },
        order: { session_id: o.id, quantity: qty, amount: o.amount_total / 100, currency: o.currency || 'usd', channel: 'online', ticket_codes: codes } });
      // Meta: the purchase, once (the browser sends the same event id)
      if (m.m_no !== '1') await deliver(show.artistId, 'meta.only', null, { eventId: `purchase_${o.id}`, email, uid: m.uid, ip: m.m_ip, ua: m.m_ua, fbp: m.m_fbp, fbc: m.m_fbc, url: m.m_url, value: o.amount_total, contentIds: [show.id], numItems: qty });
    }
    return codes;
  }

  async function merchPaid(o, account) {
    const ref = db.doc(`orders/${o.metadata.orderId}`);
    const ship = o.collected_information?.shipping_details || o.shipping_details || null;
    await db.runTransaction(async tx => {
      const s = await tx.get(ref);
      if (!s.exists) return;
      const order = s.data();
      const merchRefs = order.lines.map(l => db.doc(`merch/${l.merchId}`));
      const merchSnaps = [];
      for (const r of merchRefs) merchSnaps.push(await tx.get(r));
      merchSnaps.forEach((m, i) => {
        if (m.exists && m.data().stock != null && m.data().stock !== '') tx.update(merchRefs[i], { stock: Math.max(0, Number(m.data().stock) - order.lines[i].qty), sold: inc(order.lines[i].qty) });
        else if (m.exists) tx.update(merchRefs[i], { sold: inc(order.lines[i].qty) });
      });
      tx.update(ref, {
        status: order.door ? 'handed' : 'paid', paidAt: ts(), paymentIntent: o.payment_intent, email: o.customer_details?.email || '', ...(account ? { stripeAccount: account } : {}),
        shipping: ship ? { name: ship.name || '', address: ship.address || {} } : null,
      });
    });
    const ord = await get(`orders/${o.metadata.orderId}`);
    if (ord?.artistId) {
      const email = o.customer_details?.email || '';
      await deliver(ord.artistId, 'merch.purchased', async f => ({
        order: { id: o.metadata.orderId, amount: (o.amount_total ?? ord.total ?? 0) / 100, currency: o.currency || 'usd', items: (ord.lines || []).map(l => ({ name: l.name, ...(l.size ? { size: l.size } : {}), quantity: l.qty, price: (l.unit || 0) / 100 })), shipping: !!ship },
        ...(f.has('buyer_name') || f.has('buyer_email') || f.has('buyer_id') ? { buyer: { ...(f.has('buyer_id') && ord.fanId ? { id: await buyerId(ord.fanId, ord.artistId) } : {}), ...(f.has('buyer_name') ? { name: ord.fanName || '' } : {}), ...(f.has('buyer_email') && email ? { email } : {}) } } : {}),
      }));
    }
  }

  async function sessionExpired(o) {
    const k = o.metadata?.kind;
    if (k === 'booking') {
      const b = await get(`bookings/${o.metadata.bookingId}`);
      if (b?.status === 'held') await releaseSlot(b.id, b.roomId, b.date, 'expired');
    }
    if (k === 'table') {
      // let the table go if the checkout was abandoned and it's still on hold for this person
      const ref = db.doc(`tableBookings/${o.metadata.showId}_${o.metadata.tableId}`), b = await get(`tableBookings/${o.metadata.showId}_${o.metadata.tableId}`);
      if (b?.status === 'held' && b.uid === o.metadata.uid) await ref.delete();
    }
    if (k === 'giftcard') {
      const g = await get(`giftCards/${o.metadata.code}`);
      if (g?.status === 'pending') await db.doc(`giftCards/${o.metadata.code}`).delete();
    }
    // a ticket checkout that used credit: the credit goes back
    if (k === 'ticket' && o.metadata?.spend) await returnSpend(o.metadata.spend);
    if (k === 'print') {
      const po = await get(`paperOrders/${o.metadata.orderId}`);
      if (po?.status === 'pending') await db.doc(`paperOrders/${o.metadata.orderId}`).update({ status: 'expired' });
    }
    if (k === 'merch') {
      const ord = await get(`orders/${o.metadata.orderId}`);
      if (ord?.status === 'pending') await db.doc(`orders/${ord.id}`).update({ status: 'expired' });
    }
  }

  // ---------- after purchase ----------
  async function cancelBooking(user, { bookingId }) {
    const b = bookingId && await get(`bookings/${bookingId}`);
    if (!b) fail('not-found', 'Booking not found.');
    const by = user.uid === b.studioId ? 'studio' : user.uid === b.artistId ? 'artist' : null;
    if (!by) fail('permission-denied', 'That isn’t your booking.');
    if (b.status === 'held') { await releaseSlot(b.id, b.roomId, b.date, 'expired'); return { refunded: 'none' }; }
    if (b.status !== 'confirmed') fail('failed-precondition', 'This booking can’t be cancelled.');
    const r = L.bookingRefund(b, by, now());
    if (r === 'full' && b.paymentIntent) await refund(b.paymentIntent, b.stripeAccount || (await get(`payouts/${b.studioId}`))?.stripeAccountId);
    await releaseSlot(b.id, b.roomId, b.date, null);
    await db.doc(`bookings/${b.id}`).update({ status: 'cancelled', cancelledBy: by, refunded: r, cancelledAt: ts() });
    return { refunded: r };
  }

  async function checkIn(user, { code, showId, collect = '' }) {
    code = L.normalizeCode(code);
    const show = showId && await get(`shows/${showId}`);
    if (!show) fail('not-found', 'Show not found.');
    if (show.artistId !== user.uid && !(await canScan(user.uid, show.artistId, showId)))
      fail('permission-denied', 'You’re not on the door team for this show. Ask the artist for a door link.');
    let tRef = db.doc(`tickets/${code}`), viaPass = '';
    // a pass's QR: check in the pass's ticket for this show
    if (!(await tRef.get()).exists) {
      const ph = await get(`passHolds/${code}`);
      if (ph) {
        if (!ph.tickets?.[showId]) return { ok: false, reason: `This pass (${ph.passName}) isn’t for this show.` };
        viaPass = ph.passName; code = ph.tickets[showId]; tRef = db.doc(`tickets/${code}`);
      }
    }
    const res = await db.runTransaction(async tx => {
      const t = await tx.get(tRef);
      if (!t.exists || t.data().showId !== showId) return { ok: false, reason: 'No ticket with that code for this show.' };
      const tk = t.data();
      if (tk.status === 'used') return { ok: false, reason: 'Already checked in.', fanName: tk.fanName, vip: tk.type === 'vip' };
      if (tk.status === 'void') return { ok: false, reason: `This printed ticket was voided${tk.paperNo ? ` (No. ${tk.paperNo})` : ''}. Don’t let it in.` };
      if (tk.status !== 'valid') return { ok: false, reason: 'This ticket was refunded.' };
      // pay-at-door reservation: collect first (cash here; card goes through doorSale)
      const owes = tk.due && !tk.paidAt;
      const owed = (tk.due || 0) + (tk.dueTax || 0);
      if (owes && collect !== 'cash') return { ok: false, needsPay: true, due: owed, tax: tk.dueTax || 0, code, fanName: tk.fanName, reason: `Pay at the door: collect ${L.money(owed)}${tk.dueTax ? ` (${L.money(tk.due)} + ${L.money(tk.dueTax)} tax)` : ''}.` };
      tx.update(tRef, { status: 'used', usedAt: ts(), usedBy: user.uid, ...(owes ? { price: tk.due, paidAt: ts(), paidMethod: 'cash', ...(tk.dueTax ? { tax: tk.dueTax } : {}) } : {}) });
      tx.update(db.doc(`shows/${showId}`), { checkedIn: inc(1), ...(owes ? { doorCash: inc(tk.due) } : {}) });
      return { ok: true, fanName: tk.fanName, code, vip: tk.type === 'vip', guestOf: tk.inviteLabel || '', tierName: tk.tierName || '', giveaway: tk.type === 'giveaway', paperNo: tk.paperNo || 0, pass: viaPass || tk.passName || '', table: tk.tableName || '', checkedIn: (show.checkedIn || 0) + 1 };
    });
    if (res.ok) {
      const tk = await get(`tickets/${code}`);
      await deliver(show.artistId, 'ticket.checked_in', f => hookData({ ...show, id: showId }, f, { buyer: tk ? { uid: tk.fanId, name: tk.fanName } : { name: res.fanName }, tickets: tk ? [tk] : null,
        extra: { ticket_code: code, guest_list: !!res.vip, checked_in_at: new Date(now()).toISOString() } }));
    }
    return res;
  }

  // The guest list for offline check-in: the door's phone keeps a copy so codes can be checked with no signal,
  // and check-ins made offline are sent with checkIn once it's back. `at` lets the device show how fresh it is.
  async function doorList(user, { showId } = {}) {
    const show = await doorShow(user, showId);
    const rows = (await db.collection('tickets').where('showId', '==', showId).get()).docs.map(d => d.data())
      .filter(t => t.status !== 'refunded')
      .map(t => ({ code: t.code, status: t.status, name: t.fanName || '', tier: t.tierName || '', vip: t.type === 'vip', giveaway: t.type === 'giveaway', guestOf: t.inviteLabel || '', due: t.due && !t.paidAt ? t.due + (t.dueTax || 0) : 0, ...(t.paperNo ? { paperNo: t.paperNo } : {}), ...(t.passCode ? { pass: t.passName || 'Pass' } : {}) }));
    // a pass's own code checks in its ticket for this show
    for (const r of [...rows]) { const t = r.pass && (await get(`tickets/${r.code}`)); if (t?.passCode) rows.push({ ...r, code: t.passCode, of: r.code }); }
    return { showId, title: show.title, at: now(), tickets: rows };
  }

  // ---------- selling at the door ----------
  async function doorShow(user, showId) {
    const show = showId && await get(`shows/${showId}`);
    if (!show) fail('not-found', 'Show not found.');
    if (show.artistId !== user.uid && !(await canScan(user.uid, show.artistId, showId)))
      fail('permission-denied', 'You’re not on the door team for this show. Ask the artist for a door link.');
    return { ...show, id: showId };
  }
  // Walk-up sales. Cash: recorded and checked in right away (no Nightdrive fee; the host keeps the cash).
  // Card: a Stripe Checkout the guest opens on their phone from a QR code; tickets are made when it's paid.
  // code: a pay-at-door reservation being paid by card.
  async function doorSale(user, { showId, qty = 1, method, code = '', tier: tierId = '' } = {}) {
    const show = await doorShow(user, showId);
    qty = Number(qty);
    let unit, total, tk = null;
    if (code) {
      code = L.normalizeCode(code);
      tk = await get(`tickets/${code}`);
      if (!tk || tk.showId !== showId || !tk.due || tk.paidAt || tk.status !== 'valid') fail('failed-precondition', 'That reservation is already paid or isn’t for this show.');
      unit = tk.due; total = tk.due; qty = 1;
    } else {
      const q = L.ticketQuote(show, qty, now(), true, tierId);
      if (q.error) fail('failed-precondition', q.error);
      unit = q.unit; total = q.total; tierId = q.tier.id;
    }
    // sales tax on top, collected in cash too (the door screen shows the total to ask for)
    const gAcct = show.hostGroup ? await groupAccount(show.hostGroup) : null;
    const pct = tk ? tk.taxPct || 0 : await ticketTax(show, gAcct), ut = tk ? tk.dueTax || 0 : L.taxOn(unit, pct), tax = ut * qty;
    if (method === 'cash' || !total) {
      if (code) return { ...(await checkIn(user, { code, showId, collect: 'cash' })), total: total + tax, tax };
      const codes = await issueTickets({ showId, qty, unit, tax: total ? ut : 0, taxPct: pct, user: { uid: '', name: total ? 'Walk-up (cash)' : 'Walk-up' }, door: { by: user.uid, method: total ? 'cash' : 'free' }, tier: { id: tierId } });
      if (!codes) fail('failed-precondition', 'Sold out.');
      return { ok: true, codes, total: total ? total + tax : 0, tax: total ? tax : 0, checkedIn: (show.checkedIn || 0) + qty };
    }
    if (method !== 'card') fail('invalid-argument', 'Choose cash or card.');
    if (show.hostGroup && !gAcct) fail('failed-precondition', `Card sales start once ${show.hostName || 'the group'} finishes setting up payouts. Take cash for now.`);
    const acct = gAcct || await sellerAccount(show.artistId);
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: [{ quantity: qty, price_data: { currency: 'usd', unit_amount: unit, product_data: { name: `${show.title} · at the door`, description: `${show.venue}, ${new Date(L.toMs(show.startsAt)).toDateString()}` } } }, ...(tax ? [taxLine(tax, pct)] : [])],
      payment_intent_data: { application_fee_amount: await feeFor('ticket', gAcct ? `group_${show.hostGroup}` : show.artistId, total), metadata: { kind: 'door', showId } },
      metadata: { kind: 'door', showId, qty: String(qty), ...(ut ? { tax: String(ut), taxPct: String(pct) } : {}), code: code || '', tier: code ? '' : tierId, by: user.uid, m_no: '1' },
      success_url: `${appUrl}/#/paid?kind=door&id=${showId}${SID}`,
      cancel_url: `${appUrl}/#/show/${showId}`,
      expires_at: Math.floor(now() / 1000) + 30 * 60,
    }, { stripeAccount: acct });
    // a short link for the QR code the guest scans (Checkout links are too long for a quick scan)
    await db.doc(`doorPay/${session.id}`).set({ url: session.url, showId, title: show.title, total: total + tax, expiresAt: new Date(now() + 30 * 60e3) });
    return { url: session.url, sessionId: session.id, total: total + tax, tax, payLink: `${appUrl}/#/pay/${session.id}` };
  }
  async function doorPaid(o, account) {
    const m = o.metadata, tax = Number(m.tax) || 0;
    if (m.code) {
      const ref = db.doc(`tickets/${m.code}`);
      const ok = await db.runTransaction(async tx => {
        const t = await tx.get(ref);
        if (!t.exists || t.data().paidAt || t.data().status !== 'valid') return false;
        tx.update(ref, { status: 'used', usedAt: ts(), usedBy: m.by, price: t.data().due, ...(tax ? { tax } : {}), paidAt: ts(), paidMethod: 'card', paymentIntent: o.payment_intent, sessionId: o.id, stripeAccount: account || null });
        tx.update(db.doc(`shows/${m.showId}`), { checkedIn: inc(1), gross: inc(o.amount_total - tax) });
        return true;
      });
      if (!ok) { await refund(o.payment_intent, account); return 'refunded'; }
      return [m.code];
    }
    const qty = Number(m.qty);
    const codes = await issueTickets({ showId: m.showId, qty, unit: Math.round((o.amount_total - tax * qty) / qty), tax, taxPct: Number(m.taxPct) || 0, user: { uid: '', name: 'Walk-up (card)' }, paymentIntent: o.payment_intent, sessionId: o.id, stripeAccount: account, door: { by: m.by, method: 'card' }, tier: { id: m.tier || L.GA } });
    if (!codes) { await refund(o.payment_intent, account); return 'refunded'; }
    return codes;
  }
  // Merch at the door: the host's merch (or the group's, for a group show), sold from the door screen by anyone on
  // the door team. Cash is recorded right away; card is a Checkout the buyer opens on their phone. Either way it's an
  // order (door: true, status 'handed' once paid) so stock, sales tax and reports work like online merch.
  async function doorMerch(user, { showId, items, method } = {}) {
    const show = await doorShow(user, showId);
    if (!['cash', 'card'].includes(method)) fail('invalid-argument', 'Choose cash or card.');
    const ids = [...new Set((items || []).map(i => i.merchId).filter(Boolean))].slice(0, 20);
    const merch = {};
    for (const id of ids) { const m = await get(`merch/${id}`); if (m) merch[id] = m; }
    const ours = m => show.hostGroup ? m.groupId === show.hostGroup || (!m.groupId && m.artistId === show.artistId) : !m.groupId && m.artistId === show.artistId;
    if (Object.values(merch).some(m => !ours(m))) fail('permission-denied', 'Only this show’s host’s merch can be sold here.');
    const q = L.merchQuote(items, merch);
    if (q.error) fail('failed-precondition', q.error);
    const gAcct = q.groupId ? await groupAccount(q.groupId) : null;
    if (q.groupId && !gAcct && method === 'card') fail('failed-precondition', 'Card sales of group merch start once the group finishes setting up payouts. Take cash for now.');
    const artist = await get(`artists/${q.artistId}`), group = q.groupId ? await get(`groups/${q.groupId}`) : null;
    const pct = L.sellerTax(gAcct ? group : artist, 'merch'), tax = L.taxOn(q.total, pct);
    const orderRef = db.collection('orders').doc();
    const base = { fanId: '', fanName: 'At the door', artistId: q.artistId, artistName: (gAcct && group?.name) || artist?.name || '', ...(q.groupId ? { groupId: q.groupId, groupAdmins: group?.admins || [] } : {}),
      lines: q.lines, total: q.total, ...(tax ? { tax, taxPct: pct } : {}), door: true, showId, soldBy: user.uid, createdAt: ts() };
    if (method === 'cash') {
      // take the stock now, all or nothing
      await db.runTransaction(async tx => {
        const refs = q.lines.map(l => db.doc(`merch/${l.merchId}`)), snaps = [];
        for (const r of refs) snaps.push(await tx.get(r));
        snaps.forEach((m, i) => { const st = m.data()?.stock; if (st != null && st !== '' && Number(st) < q.lines[i].qty) fail('failed-precondition', `Only ${st} of ${q.lines[i].name} left.`); });
        snaps.forEach((m, i) => tx.update(refs[i], { ...(m.data().stock != null && m.data().stock !== '' ? { stock: Number(m.data().stock) - q.lines[i].qty } : {}), sold: inc(q.lines[i].qty) }));
        tx.set(orderRef, { ...base, status: 'handed', paidMethod: 'cash', paidAt: ts() });
      });
      return { ok: true, orderId: orderRef.id, total: q.total + tax, tax };
    }
    const acct = gAcct || await sellerAccount(q.artistId);
    await orderRef.set({ ...base, status: 'pending', paidMethod: 'card' });
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: [...q.lines.map(l => ({ quantity: l.qty, price_data: { currency: 'usd', unit_amount: l.unit, product_data: { name: l.size ? `${l.name} (${l.size})` : l.name } } })), ...(tax ? [taxLine(tax, pct)] : [])],
      payment_intent_data: { application_fee_amount: await feeFor('merch', gAcct ? `group_${q.groupId}` : q.artistId, q.total), metadata: { kind: 'merch', orderId: orderRef.id } },
      metadata: { kind: 'merch', orderId: orderRef.id, door: '1', m_no: '1' },
      success_url: `${appUrl}/#/paid?kind=door&id=${showId}${SID}`,
      cancel_url: `${appUrl}/#/show/${showId}`,
      expires_at: Math.floor(now() / 1000) + 30 * 60,
    }, { stripeAccount: acct });
    await orderRef.update({ sessionId: session.id, stripeAccount: acct });
    await db.doc(`doorPay/${session.id}`).set({ url: session.url, showId, title: `${show.title}: merch`, total: q.total + tax, expiresAt: new Date(now() + 30 * 60e3) });
    return { orderId: orderRef.id, sessionId: session.id, total: q.total + tax, tax, payLink: `${appUrl}/#/pay/${session.id}` };
  }
  async function doorMerchStatus(user, { showId, orderId } = {}) {
    await doorShow(user, showId);
    const o = /^[A-Za-z0-9_-]{4,64}$/.test(String(orderId || '')) ? await get(`orders/${orderId}`) : null;
    if (!o || o.showId !== showId || !o.door) fail('not-found', 'Unknown sale.');
    return { paid: o.status === 'handed', failed: ['failed', 'expired'].includes(o.status) };
  }
  // the door screen waits on this after showing the guest the payment QR
  async function doorSaleStatus(user, { showId, sessionId } = {}) {
    await doorShow(user, showId);
    if (!/^cs_[A-Za-z0-9_]{1,200}$/.test(String(sessionId || ''))) fail('invalid-argument', 'Unknown payment.');
    const t = (await db.collection('tickets').where('sessionId', '==', sessionId).get()).docs.map(d => d.data()).filter(x => x.showId === showId);
    if (t.length) return { paid: true, codes: t.map(x => x.code), fanName: t[0].fanName };
    const p = await get(`payments/${sessionId}`);
    return { paid: false, refunded: !!p };
  }

  // ---------- sales tax report ----------
  // Tax collected by month for one seller: an artist or coordinator (their own shows and merch), or a group
  // (shows it hosts and its merch). Paid, unrefunded sales only. For filing; Nightdrive doesn't file it.
  async function taxReport(user, { groupId = '', year } = {}) {
    year = Number(year) || new Date(now()).getFullYear();
    if (!(year >= 2020 && year <= 2100)) fail('invalid-argument', 'Pick a year.');
    let seller, shows, orders;
    if (groupId) {
      seller = await requireGroupAdmin(user, String(groupId));
      shows = (await db.collection('shows').where('hostGroup', '==', groupId).get()).docs;
      orders = (await db.collection('orders').where('groupId', '==', groupId).get()).docs.map(d => d.data());
    } else {
      seller = await get(`artists/${user.uid}`);
      if (!seller) fail('permission-denied', 'Only artists and event coordinators have a sales tax report.');
      shows = (await db.collection('shows').where('artistId', '==', user.uid).get()).docs.filter(d => !d.data().hostGroup);
      orders = (await db.collection('orders').where('artistId', '==', user.uid).get()).docs.map(d => d.data()).filter(o => !o.groupId);
    }
    const from = new Date(year, 0, 1).getTime(), to = new Date(year + 1, 0, 1).getTime();
    const months = Array.from({ length: 12 }, (_, m) => ({ month: `${year}-${String(m + 1).padStart(2, '0')}`,
      tickets: { taxed: 0, untaxed: 0, tax: 0, taxCard: 0, taxCash: 0, n: 0 }, merch: { taxed: 0, untaxed: 0, tax: 0, n: 0 } }));
    const at = x => L.toMs(x.paidAt || x.usedAt || x.createdAt);
    for (const sd of shows) {
      const tks = (await db.collection('tickets').where('showId', '==', sd.id).get()).docs.map(d => d.data());
      for (const t of tks) {
        const paidT = t.status !== 'refunded' && t.status !== 'void' && !(t.payAtDoor && !t.paidAt) && !(t.paper && t.status !== 'used') && (t.price || 0) > 0;
        const c = at(t);
        if (!paidT || !(c >= from && c < to)) continue;
        const r = months[new Date(c).getMonth()].tickets, tax = t.tax || 0, cash = t.paidMethod === 'cash';
        r.n++; r[tax ? 'taxed' : 'untaxed'] += t.price; r.tax += tax; r[cash ? 'taxCash' : 'taxCard'] += tax;
      }
    }
    for (const o of orders) {
      const c = at(o);
      if (!['paid', 'shipped', 'handed'].includes(o.status) || !(c >= from && c < to)) continue;
      const r = months[new Date(c).getMonth()].merch;
      r.n++; r[o.tax ? 'taxed' : 'untaxed'] += o.total || 0; r.tax += o.tax || 0;
    }
    return { year, seller: seller.name || '', rates: { tickets: L.sellerTax(seller, 'tickets'), merch: L.sellerTax(seller, 'merch') }, months };
  }

  // ---------- printed tickets ----------
  // Hosts print paper tickets to sell by hand, through shops, or as comps. Each one is a real ticket with its own
  // code (type 'paper'), so it holds a spot and scans at the door like any other; the first scan wins.
  // Who can print: the show's host (an artist or event coordinator), a co-host (team manager) with an artist or
  // coordinator profile, or the owner of the venue the show is at. Fans can't.
  const PAPER_MAX = 400;
  async function printerFor(user, show, showId) {
    if (show.artistId === user.uid) return { role: 'host' };
    const me = await get(`artists/${user.uid}`);
    if (me && !me.retired && await teamRole(user.uid, showId) === 'manager') return { role: 'manager', name: me.name || '' };
    const ids = [show.venueId, L.venueKey(show.venue, show.city)].filter(Boolean);
    for (const id of ids) {
      const v = await get(`venues/${id}`);
      if (v && v.ownerId === user.uid) return { role: 'venue', venueId: id, name: v.name || '' };
    }
    return null;
  }
  async function paperShow(user, showId) {
    const show = showId && await get(`shows/${showId}`);
    if (!show) fail('not-found', 'Show not found.');
    const who = await printerFor(user, show, showId);
    if (!who) fail('permission-denied', 'Only the show’s host, its co-hosts and the venue can print tickets for it.');
    return { show: { ...show, id: showId }, who };
  }
  // Printing is paid: the person printing pays the standard ticket fee on the printed price, by card first (a charge
  // on Nightdrive's own Stripe account, not the host's), and the tickets are made when Stripe confirms the payment
  // (printPaid). Comps and free tickets cost nothing, so those are made right away.
  // the host's ticket fee rate, after any price break (the same rate as their online ticket sales). Anyone whose own
  // ticket fee is set to 0 (a co-host or venue with that price break) prints free too.
  async function printPct(show, uid = '') {
    if (uid && uid !== show.artistId && L.feePct('ticket', await get(`fees/${uid}`).catch(() => null), now()) === 0) return 0;
    const key = show.hostGroup && await groupAccount(show.hostGroup) ? `group_${show.hostGroup}` : show.artistId;
    return L.feePct('ticket', key ? await get(`fees/${key}`).catch(() => null) : null, now());
  }
  async function printTickets(user, { showId, qty = 10, tier: tierId = '', kind = 'sell', face = null, label = '', promoter = null } = {}) {
    const { show, who } = await paperShow(user, showId);
    if (show.status === 'cancelled') fail('failed-precondition', 'This show was cancelled.');
    if (L.toMs(show.startsAt) < now() - 6 * 3600e3) fail('failed-precondition', 'This show already happened.');
    qty = Math.floor(Number(qty));
    if (!(qty >= 1 && qty <= PAPER_MAX)) fail('invalid-argument', `Print between 1 and ${PAPER_MAX} tickets at a time.`);
    if (!['sell', 'comp'].includes(kind)) fail('invalid-argument', 'Choose tickets to sell or comps.');
    const custom = Array.isArray(show.tiers) && show.tiers.length > 0;
    const t = custom ? L.findTier(show, tierId || show.tiers[0].id) : null;
    if (custom && !t) fail('invalid-argument', 'Pick a ticket type.');
    let price = 0;
    if (kind === 'sell') {
      price = face == null || face === '' ? (t ? t.price : show.price) || 0 : Math.round(Number(face));
      if (!(price >= 0 && price <= 100000)) fail('invalid-argument', 'The printed price has to be between $0 and $1,000.');
    }
    label = String(label || '').trim().slice(0, 60);
    // a bundle for a promoter: same tickets, delivered by a private link instead of paper
    let promo = null;
    if (promoter) {
      const name = String(promoter.name || '').trim().slice(0, 60);
      if (!name) fail('invalid-argument', 'Say who the promoter is.');
      let cut;
      try { cut = L.cleanCut(promoter.cut); } catch (e) { fail('invalid-argument', e.message); }
      promo = { name, cut };
      if (!label) label = name;
    }
    // check for room now, so nobody pays for tickets that can't be made (it's checked again once they've paid)
    const left = show.capacity ? show.capacity - (show.sold || 0) - L.heldFor(show, now()) : Infinity;
    if (qty > left) fail('failed-precondition', `Only ${Math.max(0, left)} spots are left, so that many can’t be printed.`);
    if (t?.qty && ((show.tierSold || {})[t.id] || 0) + qty > t.qty) fail('failed-precondition', `Only ${Math.max(0, t.qty - ((show.tierSold || {})[t.id] || 0))} ${t.name} tickets are left.`);
    const pct = await printPct(show, user.uid), unit = L.feeFor(price, pct), fee = L.printFee(qty, price, pct);
    const ref = db.collection('paperOrders').doc();
    const order = { showId, artistId: show.artistId, by: user.uid, byName: who.name || user.name || '', byRole: who.role, venueId: who.venueId || '',
      qty, kind, price, tier: t?.id || '', tierName: t?.name || '', label, pct, fee, status: 'pending', createdAt: now(), ...(promo ? { promoter: promo } : {}) };
    await ref.set(order);
    if (!fee) {
      // nothing to pay (comps, free tickets): make them now
      await makePaper(ref.id, order);
      await ref.update({ status: 'done', paid: 0, paidAt: now() });
      if (who.role !== 'host') await notify([show.artistId], { title: `${order.byName || 'Your co-host'} printed ${qty} ticket${qty === 1 ? '' : 's'}`, body: `${kind === 'comp' ? 'Comps' : 'Free tickets'} for ${show.title}. They hold ${qty === 1 ? 'a spot' : 'spots'} until they’re voided.`, url: `/#/print/${showId}`, kind: 'sales' });
      return { orderId: ref.id, fee: 0, done: true };
    }
    const each = qty * unit >= L.PRINT_MIN;
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: [each
        ? { quantity: qty, price_data: { currency: 'usd', unit_amount: unit, product_data: { name: 'Printed tickets', description: `${show.title}, ${show.venue}. ${pct}% of the ${L.money(price)} ticket price.` } } }
        : { quantity: 1, price_data: { currency: 'usd', unit_amount: fee, product_data: { name: `Printed ticket${qty === 1 ? '' : 's'}`, description: `${show.title}, ${show.venue}. Card payments have a ${L.money(L.PRINT_MIN)} minimum.` } } }],
      ...(user.email ? { customer_email: user.email } : {}),
      payment_intent_data: { description: `Nightdrive: ${qty} printed ticket${qty === 1 ? '' : 's'}, ${show.title}`, metadata: { kind: 'print', orderId: ref.id } },
      metadata: { kind: 'print', orderId: ref.id, uid: user.uid, m_no: '1' },
      success_url: `${appUrl}/#/print/${showId}?paid=${ref.id}${promo ? '&bundle=1' : ''}`,
      cancel_url: `${appUrl}/#/print/${showId}`,
      expires_at: Math.floor(now() / 1000) + 30 * 60,
    });
    await ref.update({ sessionId: session.id });
    return { url: session.url, orderId: ref.id, fee };
  }
  // make a paid order's tickets (paperBatches/{orderId}, so running it twice makes them once)
  async function makePaper(orderId, o) {
    const show = await get(`shows/${o.showId}`);
    if (!show || show.status === 'cancelled') fail('failed-precondition', 'The show was cancelled.');
    const t = o.tier ? L.findTier(show, o.tier) : null;
    const batchRef = db.doc(`paperBatches/${orderId}`), showRef = db.doc(`shows/${o.showId}`);
    const qty = o.qty, items = [];
    await db.runTransaction(async tx => {
      const s = await tx.get(showRef), b = await tx.get(batchRef);
      if (b.exists) { items.push(...b.data().items); return; }
      const cur = s.data();
      if (cur.capacity && (cur.sold || 0) + qty + L.heldFor(cur, now()) > cur.capacity) fail('failed-precondition', 'The show filled up before the payment went through.');
      if (t?.qty && ((cur.tierSold || {})[t.id] || 0) + qty > t.qty) fail('failed-precondition', `${t.name} tickets sold out before the payment went through.`);
      const start = (cur.paper || 0) + (cur.paperVoid || 0);
      for (let i = 0; i < qty; i++) {
        const code = L.ticketCode(rand), no = start + i + 1;
        items.push({ code, no });
        tx.create(db.doc(`tickets/${code}`), {
          code, showId: o.showId, artistId: show.artistId, fanId: '', fanName: o.promoter ? `Promoter: ${o.promoter.name}` : o.label ? `Printed: ${o.label}` : 'Printed ticket',
          showTitle: show.title, artistName: show.hostName || show.artistName, venue: show.venue, startsAt: show.startsAt, ages: show.ages || '',
          price: o.price, status: 'valid', type: 'paper', paper: true, paperBatch: orderId, paperNo: no, paidMethod: o.kind === 'comp' ? 'comp' : 'cash', ...(o.promoter ? { bundle: true } : {}),
          paymentIntent: null, sessionId: null, stripeAccount: null, createdAt: ts(), printedBy: o.by,
          ...(t ? { tier: t.id, tierName: t.name } : {}),
        });
      }
      tx.update(showRef, { sold: inc(qty), paper: inc(qty), ...(o.kind === 'comp' ? { comps: inc(qty) } : {}),
        ...(t ? { tierSold: { ...(cur.tierSold || {}), [t.id]: ((cur.tierSold || {})[t.id] || 0) + qty } } : {}) });
      tx.set(batchRef, { showId: o.showId, artistId: show.artistId, by: o.by, byName: o.byName, byRole: o.byRole, venueId: o.venueId,
        qty, kind: o.kind, price: o.price, tier: t?.id || '', tierName: t?.name || '', label: o.label, items, voided: 0, fee: o.fee, createdAt: now(),
        ...(o.promoter ? { promoter: o.promoter, bundleToken: token(), promoterUid: '' } : {}) });
    });
    return { show, items };
  }
  async function printPaid(s) {
    const id = s.metadata?.orderId;
    const o = id && await get(`paperOrders/${id}`);
    if (!o || !['pending', 'expired'].includes(o.status)) return;
    const ref = db.doc(`paperOrders/${id}`);
    try {
      const { show } = await makePaper(id, o);
      await ref.update({ status: 'done', paymentIntent: s.payment_intent || null, paid: s.amount_total ?? o.fee, paidAt: now() });
      await recordPrintFee(id, s.payment_intent, s.amount_total ?? o.fee).catch(() => {});
      if (o.byRole !== 'host') await notify([o.artistId], { title: `${o.byName || 'Your co-host'} printed ${o.qty} ticket${o.qty === 1 ? '' : 's'}`, body: `${o.kind === 'comp' ? 'Comps' : `At ${L.money(o.price)} each`} for ${show.title}. They hold ${o.qty === 1 ? 'a spot' : 'spots'} until they’re voided.`, url: `/#/print/${o.showId}`, kind: 'sales' });
    } catch (e) {
      // couldn't make them (the show filled up or was cancelled meanwhile): give the money back
      const reason = e.message || 'The tickets couldn’t be made.';
      let refunded = false;
      try { if (s.payment_intent) { await stripe.refunds.create({ payment_intent: s.payment_intent }); refunded = true; } } catch {}
      await ref.update({ status: refunded ? 'refunded' : 'failed', reason, paymentIntent: s.payment_intent || null });
      await notify([o.by], { title: 'Your tickets weren’t printed', body: `${reason} ${refunded ? 'Your payment was refunded.' : 'Contact Nightdrive for a refund.'}`, url: `/#/print/${o.showId}`, kind: 'sales' });
    }
  }
  // the person who started a print checks on it after paying (the payment can land a few seconds later)
  async function paperOrder(user, { orderId } = {}) {
    if (!/^[A-Za-z0-9_-]{4,64}$/.test(String(orderId || ''))) fail('invalid-argument', 'Unknown order.');
    const o = await get(`paperOrders/${orderId}`);
    if (!o || o.by !== user.uid) fail('not-found', 'That print order doesn’t exist.');
    const b = o.status === 'done' ? await get(`paperBatches/${orderId}`) : null;
    return { id: orderId, status: o.status, reason: o.reason || '', qty: o.qty, fee: o.fee, showId: o.showId, items: b?.items || [] };
  }
  // Print fees are Nightdrive's own earnings, so they go in the site earnings ledger (siteFees) next to the
  // platform fees from sales, after Stripe's processing fee, and count toward RMP's share like those do.
  async function recordPrintFee(orderId, pi, amount) {
    let cost = null;
    try { cost = (await stripe.paymentIntents.retrieve(pi, { expand: ['latest_charge.balance_transaction'] }))?.latest_charge?.balance_transaction?.fee ?? null; } catch {}
    if (cost == null) cost = Math.round(amount * 0.029) + 30;
    const net = Math.max(0, amount - cost), c = now(), m = monthOf(c);
    const split = await get('splits/site');
    const pct = c >= (Number(split?.history?.[0]?.from) || Infinity) ? L.sharePctAt(split, c) : 0;
    const mref = db.doc(`siteFees/${m}`);
    await db.runTransaction(async tx => {
      const cur = await tx.get(mref);
      const fees = { ...(cur.exists ? cur.data().fees || {} : {}) };
      fees[`print_${orderId}`] = { a: net, r: 0, c, acct: '', k: 'print', p: pct, s: L.feeShare({ amount: net, amount_refunded: 0 }, pct) };
      tx.set(mref, { fees });
    });
  }
  // A show's printed batches, with how many have been scanned or voided. The venue sees only what it printed.
  async function paperBatches(user, { showId } = {}) {
    const { show, who } = await paperShow(user, showId);
    let batches = (await db.collection('paperBatches').where('showId', '==', showId).get()).docs.map(d => ({ id: d.id, ...d.data() }));
    if (who.role === 'venue') batches = batches.filter(b => b.by === user.uid);
    const tickets = (await db.collection('tickets').where('showId', '==', showId).get()).docs.map(d => d.data()).filter(t => t.paper);
    const st = Object.fromEntries(tickets.map(t => [t.code, t.status]));
    return { role: who.role, show: { id: showId, title: show.title, venue: show.venue, city: show.city || '', address: show.address || '', startsAt: L.toMs(show.startsAt), ages: show.ages || '',
        hostName: show.hostName || show.artistName || '', price: show.price || 0, tiers: (show.tiers || []).map(x => ({ id: x.id, name: x.name, price: x.price })), capacity: show.capacity || 0,
        left: show.capacity ? Math.max(0, show.capacity - (show.sold || 0) - L.heldFor(show, now())) : null, status: show.status || '', printPct: await printPct(show, user.uid) },
      batches: batches.sort((a, b) => b.createdAt - a.createdAt).map(b => ({ ...b, items: b.items.map(i => ({ ...i, status: st[i.code] || 'void' })),
        ...(b.promoter ? { tally: L.bundleTally(b.items.map(i => ({ ...i, status: st[i.code] || 'void' })), b.price, b.promoter.cut), bundleLink: `${appUrl}/#/bundle/${b.bundleToken}` } : {}),
        scanned: b.items.filter(i => st[i.code] === 'used').length, voided: b.items.filter(i => st[i.code] === 'void').length })) };
  }
  // Void a batch's unscanned tickets (lost, unsold, or returned by a shop): they stop working at the door and free their spots.
  async function voidPaper(user, { batchId, codes = null } = {}) {
    if (!/^[A-Za-z0-9_-]{4,64}$/.test(String(batchId || ''))) fail('invalid-argument', 'Unknown batch.');
    const b = await get(`paperBatches/${batchId}`);
    if (!b) fail('not-found', 'That batch doesn’t exist.');
    const { who } = await paperShow(user, b.showId);
    if (who.role === 'venue' && b.by !== user.uid) fail('permission-denied', 'You can only void tickets you printed.');
    // bundle tickets the promoter already sold stay good
    if (b.promoter && !codes) codes = b.items.filter(i => !i.sold).map(i => i.code);
    return voidPaperCodes(user, batchId, b, codes);
  }
  async function voidPaperCodes(user, batchId, b, codes) {
    const pick = Array.isArray(codes) ? new Set(codes.map(L.normalizeCode)) : null;
    const want = b.items.filter(i => !pick || pick.has(i.code)).map(i => i.code);
    const showRef = db.doc(`shows/${b.showId}`);
    const n = await db.runTransaction(async tx => {
      const s = await tx.get(showRef);
      const snaps = [];
      for (const c of want) snaps.push(await tx.get(db.doc(`tickets/${c}`)));
      const live = snaps.filter(x => x.exists && x.data().status === 'valid' && x.data().paperBatch === batchId);
      if (!live.length) return 0;
      for (const x of live) tx.update(x.ref, { status: 'void', voidedAt: ts(), voidedBy: user.uid });
      const cur = s.exists ? s.data() : {};
      const k = live.length, tid = b.tier;
      tx.update(showRef, { sold: inc(-k), paper: inc(-k), paperVoid: inc(k), ...(b.kind === 'comp' ? { comps: inc(-k) } : {}),
        ...(tid ? { tierSold: { ...(cur.tierSold || {}), [tid]: Math.max(0, ((cur.tierSold || {})[tid] || 0) - k) } } : {}) });
      tx.update(db.doc(`paperBatches/${batchId}`), { voided: inc(k) });
      return k;
    });
    return { voided: n };
  }

  // ---------- vendors ----------
  // vendorCalls/{showId}: the host's call for vendors (open, booths, deadline, note, payOnline, listed: the
  // accepted vendors shown on the show page). vendorApps/{id}: one vendor's application. Booth fees paid online go
  // to the host's payout account like tickets, with the usual ticket fee; or the host collects them in person.
  async function hostShow(user, showId) {
    const show = showId && await get(`shows/${showId}`);
    if (!show) fail('not-found', 'Show not found.');
    if (show.artistId !== user.uid) fail('permission-denied', 'Only the show’s host can do that.');
    return { ...show, id: showId };
  }
  async function saveVendorCall(user, { showId, open = true, booths = [], deadline = null, note = '', payOnline = true } = {}) {
    const show = await hostShow(user, showId);
    let clean;
    try { clean = L.cleanBooths(booths); } catch (e) { fail('invalid-argument', e.message); }
    deadline = deadline ? Number(deadline) : null;
    if (deadline && deadline > L.toMs(show.startsAt)) fail('invalid-argument', 'Close applications before the show starts.');
    const ref = db.doc(`vendorCalls/${showId}`), cur = await get(`vendorCalls/${showId}`);
    const apps = (await db.collection('vendorApps').where('showId', '==', showId).get()).docs.map(d => d.data());
    for (const b of cur?.booths || []) if (!clean.some(x => x.id === b.id) && L.boothTaken(apps, b.id)) fail('failed-precondition', `${b.name} has vendors in it, so it can’t be removed.`);
    await ref.set({ showId, artistId: user.uid, open: !!open, booths: clean, deadline, note: String(note || '').trim().slice(0, 600), payOnline: !!payOnline,
      showTitle: show.title, startsAt: show.startsAt, listed: cur?.listed || [], updatedAt: now() });
    return get(`vendorCalls/${showId}`);
  }
  const vendorOpen = (call, show) => call?.open && (!call.deadline || call.deadline > now()) && L.toMs(show.startsAt) > now() && show.status !== 'cancelled';
  async function applyVendor(user, { showId, boothId, name, category, about = '', link = '', contact = '', needs = '' } = {}) {
    const [show, call] = await Promise.all([get(`shows/${showId}`), get(`vendorCalls/${showId}`)]);
    if (!show || !call) fail('not-found', 'This show isn’t taking vendors.');
    if (!vendorOpen(call, show)) fail('failed-precondition', 'Vendor applications for this show are closed.');
    if (show.artistId === user.uid) fail('failed-precondition', 'You’re the host of this show.');
    const booth = call.booths.find(b => b.id === boothId);
    if (!booth) fail('invalid-argument', 'Pick a booth.');
    name = String(name || '').trim().slice(0, 60); contact = String(contact || '').trim().slice(0, 120);
    if (!name) fail('invalid-argument', 'Say your business or stall name.');
    if (!L.VENDOR_CATS.some(([k]) => k === category)) fail('invalid-argument', 'Pick what you sell.');
    if (!contact) fail('invalid-argument', 'Say how the host can reach you.');
    link = String(link || '').trim().slice(0, 300);
    if (link && !/^https?:\/\/\S+$/.test(link)) fail('invalid-argument', 'The link has to start with https://.');
    const mine = (await db.collection('vendorApps').where('showId', '==', showId).get()).docs.map(d => ({ id: d.id, ...d.data() })).find(a => a.uid === user.uid && a.status !== 'cancelled' && a.status !== 'declined');
    if (mine) fail('failed-precondition', 'You already applied to this show.');
    const ref = db.collection('vendorApps').doc();
    const app = { id: ref.id, showId, artistId: show.artistId, uid: user.uid, userName: (user.name || '').slice(0, 80), name, category, about: String(about || '').trim().slice(0, 600), link, contact,
      needs: String(needs || '').trim().slice(0, 200), boothId, boothName: booth.name, fee: booth.fee, status: 'pending', note: '', showTitle: show.title, startsAt: show.startsAt, createdAt: now() };
    await ref.set(app);
    await notify([show.artistId], { title: `${name} wants a booth`, body: `${booth.name} at ${show.title}. Review vendor applications.`, url: `/#/vendors/${showId}`, kind: 'sales' }).catch(() => {});
    return app;
  }
  async function myVendorApp(user, { showId } = {}) {
    const apps = (await db.collection('vendorApps').where('showId', '==', showId).get()).docs.map(d => ({ id: d.id, ...d.data() })).filter(a => a.uid === user.uid).sort((a, b) => b.createdAt - a.createdAt);
    return apps[0] || null;
  }
  async function vendorApps(user, { showId } = {}) {
    const show = await hostShow(user, showId);
    const apps = (await db.collection('vendorApps').where('showId', '==', showId).get()).docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => a.createdAt - b.createdAt);
    const call = await get(`vendorCalls/${showId}`);
    return { show: { id: showId, title: show.title, startsAt: L.toMs(show.startsAt), venue: show.venue }, call, apps,
      taken: Object.fromEntries((call?.booths || []).map(b => [b.id, L.boothTaken(apps, b.id)])) };
  }
  // the public list on the show page: accepted vendors (paid, or with nothing to pay)
  async function relistVendors(showId) {
    const apps = (await db.collection('vendorApps').where('showId', '==', showId).get()).docs.map(d => d.data());
    const listed = apps.filter(a => a.status === 'paid' || (a.status === 'accepted' && (!a.fee || !(a.payOnline ?? true))))
      .map(a => ({ name: a.name, category: a.category, link: a.link || '', booth: a.boothName }));
    const call = await get(`vendorCalls/${showId}`);
    const taken = Object.fromEntries((call?.booths || []).map(b => [b.id, L.boothTaken(apps, b.id)]));
    await db.doc(`vendorCalls/${showId}`).update({ listed, taken });
  }
  async function decideVendor(user, { id, status, note = '' } = {}) {
    const ref = db.doc(`vendorApps/${id}`), a = id && await get(`vendorApps/${id}`);
    if (!a) fail('not-found', 'Application not found.');
    await hostShow(user, a.showId);
    if (!['accepted', 'declined', 'waitlist'].includes(status)) fail('invalid-argument', 'Accept, waitlist or decline.');
    if (a.status === 'paid' && status !== 'accepted') fail('failed-precondition', 'This vendor already paid. Refund them from your Stripe dashboard first.');
    const call = await get(`vendorCalls/${a.showId}`);
    if (status === 'accepted' && a.status !== 'accepted') {
      const apps = (await db.collection('vendorApps').where('showId', '==', a.showId).get()).docs.map(d => d.data());
      const booth = call?.booths.find(b => b.id === a.boothId);
      if (booth && L.boothTaken(apps, booth.id) >= booth.count) fail('failed-precondition', `${booth.name} is full. Add spots or decline someone first.`);
    }
    await ref.update({ status: a.status === 'paid' ? 'paid' : status, note: String(note || '').trim().slice(0, 400), decidedAt: now(), payOnline: call?.payOnline ?? true });
    await relistVendors(a.showId);
    const words = { accepted: a.fee && (call?.payOnline ?? true) ? `You’re in. Pay the ${L.money(a.fee)} booth fee to hold your spot.` : 'You’re in.', waitlist: 'You’re on the waitlist.', declined: 'The host passed this time.' };
    await notify([a.uid], { title: `${a.showTitle}: vendor application`, body: `${words[status]}${note ? ` “${String(note).slice(0, 120)}”` : ''}`, url: `/#/vendor/${a.showId}`, kind: 'sales' }).catch(() => {});
    return get(`vendorApps/${id}`);
  }
  async function withdrawVendor(user, { id } = {}) {
    const a = id && await get(`vendorApps/${id}`);
    if (!a || a.uid !== user.uid) fail('not-found', 'Application not found.');
    if (a.status === 'paid') fail('failed-precondition', 'You already paid. Ask the host to cancel and refund you.');
    await db.doc(`vendorApps/${id}`).update({ status: 'cancelled', cancelledAt: now() });
    await relistVendors(a.showId);
    return true;
  }
  async function vendorCheckout(user, { id } = {}) {
    const a = id && await get(`vendorApps/${id}`);
    if (!a || a.uid !== user.uid) fail('not-found', 'Application not found.');
    if (a.status !== 'accepted') fail('failed-precondition', a.status === 'paid' ? 'You already paid.' : 'The host hasn’t accepted this application.');
    if (!a.fee || !(a.payOnline ?? true)) fail('failed-precondition', 'There’s nothing to pay online.');
    const show = await get(`shows/${a.showId}`);
    const gAcct = show.hostGroup ? await groupAccount(show.hostGroup) : null;
    const acct = gAcct || await sellerAccount(show.artistId);
    const fee = await feeFor('ticket', gAcct ? `group_${show.hostGroup}` : show.artistId, a.fee);
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: a.fee, product_data: { name: `Vendor booth: ${a.boothName}`, description: `${show.title}, ${show.venue}, ${new Date(L.toMs(show.startsAt)).toDateString()}. ${a.name}.` } } }],
      payment_intent_data: { application_fee_amount: fee, metadata: { kind: 'vendor', appId: id, showId: a.showId } },
      ...(user.email ? { customer_email: user.email } : {}),
      metadata: { kind: 'vendor', appId: id, showId: a.showId, uid: user.uid, m_no: '1' },
      success_url: `${appUrl}/#/vendor/${a.showId}?paid=1`,
      cancel_url: `${appUrl}/#/vendor/${a.showId}`,
      expires_at: Math.floor(now() / 1000) + 30 * 60,
    }, { stripeAccount: acct });
    return { url: session.url };
  }
  async function vendorPaid(o) {
    const id = o.metadata?.appId, a = id && await get(`vendorApps/${id}`);
    if (!a || a.status === 'paid') return;
    await db.doc(`vendorApps/${id}`).update({ status: 'paid', paidAt: now(), paymentIntent: o.payment_intent || '', paid: o.amount_total ?? a.fee });
    await relistVendors(a.showId);
    await notify([a.artistId], { title: `${a.name} paid their booth fee`, body: `${L.money(o.amount_total ?? a.fee)} for ${a.boothName} at ${a.showTitle}.`, url: `/#/vendors/${a.showId}`, kind: 'sales' }).catch(() => {});
  }

  // ---------- local perks ----------
  // perks/{id}: { business, deal, details, address, city, lat, lng, radius, when, link, until, showId?, status
  // 'pending'|'live'|'off', by, byName, contact (only admins and the owner see it, kept in perkContacts), uses }.
  // perkUses/{perkId_ticketCode}: one use per ticket.
  const isAdmin2 = async uid => !!(await get(`admins/${uid}`));
  async function submitPerk(user, data = {}) {
    let p;
    try { p = L.cleanPerk(data); } catch (e) { fail('invalid-argument', e.message); }
    const admin = await isAdmin2(user.uid);
    let status = admin ? 'live' : 'pending', showId = '';
    if (data.showId) {
      const show = await get(`shows/${data.showId}`);
      if (!show) fail('not-found', 'Show not found.');
      if (show.artistId !== user.uid && !admin) fail('permission-denied', 'Only the show’s host can add a perk for it.');
      showId = data.showId; status = 'live';
      Object.assign(p, { city: p.city || show.city || '', ...(p.lat == null && show.lat != null ? { lat: show.lat, lng: show.lng } : {}) });
    }
    const contact = String(data.contact || '').trim().slice(0, 120);
    if (status === 'pending' && !contact) fail('invalid-argument', 'Say how we can reach you about the perk.');
    const ref = db.collection('perks').doc();
    const perk = { id: ref.id, ...p, showId, status, by: user.uid, byName: (user.name || '').slice(0, 80), uses: 0, at: now() };
    await ref.set(perk);
    if (contact) await db.doc(`perkContacts/${ref.id}`).set({ contact, by: user.uid });
    if (status === 'pending') {
      const admins = (await db.collection('admins').get()).docs.map(d => d.id);
      await notify(admins, { title: `New perk to review: ${p.business}`, body: p.deal, url: '/#/admin?tab=perks', kind: 'sales' }).catch(() => {});
    }
    return perk;
  }
  async function reviewPerk(user, { id, status } = {}) {
    if (!(await isAdmin2(user.uid))) fail('permission-denied', 'Only site admins can review perks.');
    if (!['live', 'off'].includes(status)) fail('invalid-argument', 'Approve it or turn it off.');
    const p = id && await get(`perks/${id}`);
    if (!p) fail('not-found', 'Perk not found.');
    await db.doc(`perks/${id}`).update({ status, reviewedBy: user.uid, reviewedAt: now() });
    await notify([p.by], { title: status === 'live' ? `Your perk is live: ${p.business}` : `Your perk is off: ${p.business}`, body: status === 'live' ? 'Ticket holders nearby can see it and use it.' : 'Fans won’t see it anymore.', url: '/#/perks/mine', kind: 'sales' }).catch(() => {});
    return { ...p, status };
  }
  async function perksAdmin(user) {
    if (!(await isAdmin2(user.uid))) fail('permission-denied', 'Only site admins can see this.');
    const list = (await db.collection('perks').get()).docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => b.at - a.at).slice(0, 100);
    const contacts = await Promise.all(list.map(p => get(`perkContacts/${p.id}`)));
    return list.map((p, i) => ({ ...p, contact: contacts[i]?.contact || '' }));
  }
  async function myPerks(user) {
    return (await db.collection('perks').where('by', '==', user.uid).get()).docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => b.at - a.at);
  }
  async function endPerk(user, { id } = {}) {
    const p = id && await get(`perks/${id}`);
    if (!p) fail('not-found', 'Perk not found.');
    if (p.by !== user.uid && !(await isAdmin2(user.uid))) fail('permission-denied', 'That isn’t your perk.');
    await db.doc(`perks/${id}`).update({ status: 'off', endedAt: now() });
    return true;
  }
  // A fan uses a perk with one of their tickets, at the counter. Once per ticket.
  async function usePerk(user, { perkId, code, tz = 0 } = {}) {
    const p = perkId && await get(`perks/${perkId}`);
    if (!p || p.status !== 'live' || (p.until && p.until < now())) fail('failed-precondition', 'This perk isn’t running anymore.');
    code = L.normalizeCode(code);
    const tk = code && await get(`tickets/${code}`);
    if (!tk || tk.fanId !== user.uid) fail('not-found', 'Use a ticket in your own account.');
    if (!['valid', 'used'].includes(tk.status)) fail('failed-precondition', 'This ticket was refunded or voided.');
    const show = await get(`shows/${tk.showId}`);
    if (!show || show.status === 'cancelled' || !L.perkFits(p, { ...show, id: tk.showId })) fail('failed-precondition', 'This perk isn’t for this show.');
    const w = L.perkWindow(p, show.startsAt, Number(tz) || 0);
    if (now() < w.from) fail('failed-precondition', 'This perk is good on the day of the show.');
    if (now() > w.to) fail('failed-precondition', 'The show is over, so this perk has ended.');
    const ref = db.doc(`perkUses/${perkId}_${code}`);
    const r = await db.runTransaction(async tx => {
      const u = await tx.get(ref);
      if (u.exists) return { ...u.data(), again: true };
      const use = { perkId, code, uid: user.uid, name: (user.name || '').slice(0, 80), showId: tk.showId, at: now() };
      tx.set(ref, use);
      tx.update(db.doc(`perks/${perkId}`), { uses: inc(1) });
      return use;
    });
    return { usedAt: r.at, again: !!r.again };
  }
  // which of my tickets already used which perks
  async function myPerkUses(user) {
    return (await db.collection('perkUses').where('uid', '==', user.uid).get()).docs.map(d => ({ perkId: d.data().perkId, code: d.data().code, at: d.data().at }));
  }

  // ---------- announcements from admins ----------
  // announcements/{id} (anyone can read): a banner across the site until a date, an item in everyone's Updates, and
  // optionally a push notification. Who sees it: everyone, fans, hosts (artists, coordinators, studios, venues,
  // media) or one city (people who've been to shows there in the last year, and hosts based there).
  const AUD = ['all', 'fans', 'hosts', 'city'];
  async function hostUids() {
    const [a, st, v, m] = await Promise.all(['artists', 'studios', 'venues', 'creators'].map(c => db.collection(c).get().catch(() => ({ docs: [] }))));
    return new Set([...a.docs.map(d => d.id), ...st.docs.map(d => d.data().ownerId || d.id), ...v.docs.map(d => d.data().ownerId), ...m.docs.map(d => d.id)].filter(Boolean));
  }
  async function announceTargets(aud, city) {
    if (aud === 'city') {
      const c = String(city || '').trim().toLowerCase(), since = now() - 365 * 86400e3, out = new Set();
      const shows = (await db.collection('shows').get()).docs.map(d => ({ id: d.id, ...d.data() })).filter(x => String(x.city || '').toLowerCase() === c && L.toMs(x.startsAt) > since).slice(0, 300);
      for (const sh of shows) for (const t of (await db.collection('tickets').where('showId', '==', sh.id).get()).docs) if (t.data().fanId) out.add(t.data().fanId);
      for (const d of (await db.collection('artists').get()).docs) if (String(d.data().city || '').toLowerCase() === c) out.add(d.id);
      return [...out];
    }
    const subs = (await db.collection('pushSubs').get()).docs.map(d => d.id);
    if (aud === 'all') return subs;
    const hosts = await hostUids();
    return subs.filter(u => aud === 'hosts' ? hosts.has(u) : !hosts.has(u));
  }
  async function sendAnnouncement(user, { title, body = '', link = '', aud = 'all', city = '', banner = true, days = 7, push: doPush = false } = {}) {
    if (!(await get(`admins/${user.uid}`))) fail('permission-denied', 'Only site admins can send announcements.');
    title = String(title || '').trim().slice(0, 80); body = String(body || '').trim().slice(0, 300); link = String(link || '').trim().slice(0, 300); city = String(city || '').trim().slice(0, 60);
    if (!title) fail('invalid-argument', 'Give it a title.');
    if (!AUD.includes(aud)) fail('invalid-argument', 'Pick who it’s for.');
    if (aud === 'city' && !city) fail('invalid-argument', 'Name the city.');
    if (link && !/^(#\/|\/#\/|https:\/\/)\S*$/.test(link)) fail('invalid-argument', 'The link has to be a Nightdrive page (#/…) or start with https://.');
    days = Math.max(1, Math.min(60, Math.round(Number(days) || 7)));
    const ref = db.collection('announcements').doc();
    const a = { id: ref.id, title, body, link, aud, city: aud === 'city' ? city : '', banner: !!banner, until: now() + days * 86400e3, push: !!doPush, off: false, at: now(), by: user.uid, byName: (user.name || '').slice(0, 80), sentTo: 0 };
    await ref.set(a);
    if (doPush) {
      const uids = await announceTargets(aud, city);
      a.sentTo = uids.length;
      await notify(uids, { title, body: body || 'From Nightdrive', url: link ? (link.startsWith('#') ? `/${link}` : link) : '/#/me?tab=updates', kind: 'news', tag: `ann_${ref.id}` });
      await ref.update({ sentTo: uids.length });
    }
    return a;
  }
  async function endAnnouncement(user, { id } = {}) {
    if (!(await get(`admins/${user.uid}`))) fail('permission-denied', 'Only site admins can do that.');
    await db.doc(`announcements/${id}`).update({ off: true, offAt: now() });
    return true;
  }

  // ---------- promoter bundles ----------
  // The promoter opens #/bundle/<token>. The first person signed in who opens it becomes the promoter; the host can
  // make a new link to hand it to someone else. "Send" makes a claim link for one ticket (the buyer gets it in My stuff
  // with a new code) and marks it sold. The promoter can also mark tickets sold by hand (sold for cash, shown on the
  // promoter's phone) and hand back the rest, which voids them and frees their spots.
  async function bundleFor(user, tok) {
    if (!/^[A-Za-z0-9]{10,40}$/.test(String(tok || ''))) fail('invalid-argument', 'That promoter link isn’t valid.');
    const q = await db.collection('paperBatches').where('bundleToken', '==', tok).get();
    const d = q.docs[0];
    if (!d) fail('not-found', 'That promoter link isn’t valid anymore. Ask the host for a new one.');
    const b = { id: d.id, ...d.data() };
    if (b.promoterUid && b.promoterUid !== user.uid) fail('permission-denied', `This bundle belongs to ${b.promoter?.name || 'another promoter'}. Ask the host for your own link.`);
    if (!b.promoterUid) { await d.ref.update({ promoterUid: user.uid, promoterAccount: (user.name || '').slice(0, 80) }); b.promoterUid = user.uid; }
    return b;
  }
  async function bundleState(b) {
    const show = await get(`shows/${b.showId}`) || {};
    const st = {};
    for (const i of b.items) st[i.code] = (await get(`tickets/${i.code}`))?.status || 'void';
    const items = b.items.map(i => ({ code: i.code, no: i.no, status: st[i.code], sold: !!i.sold, buyer: i.buyer || '', sentId: i.sentId || '', claimed: !!i.claimed, soldAt: i.soldAt || null }));
    return { id: b.id, promoter: b.promoter, price: b.price, kind: b.kind, tierName: b.tierName || '', settled: b.settled || null, returnedAt: b.returnedAt || null,
      show: { id: b.showId, title: show.title || '', venue: show.venue || '', city: show.city || '', startsAt: L.toMs(show.startsAt), hostName: show.hostName || show.artistName || '', status: show.status || '' },
      items, tally: L.bundleTally(items, b.price, b.promoter?.cut) };
  }
  async function bundleView(user, { token: tok } = {}) { return bundleState(await bundleFor(user, tok)); }
  async function bundleMark(user, { token: tok, code, sold = true, buyer = '' } = {}) {
    const b = await bundleFor(user, tok);
    code = L.normalizeCode(code);
    const items = b.items.map(i => i.code === code ? { ...i, sold: !!sold, buyer: sold ? String(buyer || '').trim().slice(0, 60) : '', soldAt: sold ? now() : null } : i);
    if (!b.items.some(i => i.code === code)) fail('not-found', 'That ticket isn’t in this bundle.');
    const tk = await get(`tickets/${code}`);
    if (!sold && (tk?.status === 'used' || b.items.find(i => i.code === code)?.sentId)) fail('failed-precondition', 'This ticket was sent or scanned, so it counts as sold.');
    await db.doc(`paperBatches/${b.id}`).update({ items });
    return bundleState({ ...b, items });
  }
  async function bundleSend(user, { token: tok, code, buyer = '' } = {}) {
    const b = await bundleFor(user, tok);
    code = L.normalizeCode(code);
    const it = b.items.find(i => i.code === code);
    if (!it) fail('not-found', 'That ticket isn’t in this bundle.');
    if (it.sentId) return { link: `${appUrl}/#/claim/${it.sentId}`, ...(await bundleState(b)) };
    const tk = await get(`tickets/${code}`);
    if (!tk || tk.status !== 'valid') fail('failed-precondition', 'This ticket was already used or voided.');
    const id = token();
    await db.doc(`transfers/${id}`).set({ code, showId: tk.showId, fromUid: user.uid, fromName: (b.promoter?.name || user.name || '').slice(0, 80), toEmail: '', bundle: b.id, showTitle: tk.showTitle || '', artistName: tk.artistName || '', venue: tk.venue || '', startsAt: tk.startsAt || null, tierName: tk.tierName || '', due: 0, status: 'pending', createdAt: ts() });
    await db.doc(`tickets/${code}`).update({ transferId: id });
    const items = b.items.map(i => i.code === code ? { ...i, sold: true, sentId: id, buyer: String(buyer || i.buyer || '').trim().slice(0, 60), soldAt: i.soldAt || now() } : i);
    await db.doc(`paperBatches/${b.id}`).update({ items });
    return { link: `${appUrl}/#/claim/${id}`, ...(await bundleState({ ...b, items })) };
  }
  // the promoter hands back what they didn't sell: those tickets are voided and their spots open up
  async function bundleReturn(user, { token: tok } = {}) {
    const b = await bundleFor(user, tok);
    const codes = b.items.filter(i => !i.sold && !i.sentId).map(i => i.code);
    const r = codes.length ? await voidPaperCodes(user, b.id, b, codes) : { voided: 0 };
    await db.doc(`paperBatches/${b.id}`).update({ returnedAt: now() });
    const show = await get(`shows/${b.showId}`);
    if (r.voided) await notify([b.artistId], { title: `${b.promoter?.name || 'Your promoter'} handed back ${r.voided} ticket${r.voided === 1 ? '' : 's'}`, body: `For ${show?.title || 'your show'}. The spots are open again.`, url: `/#/print/${b.showId}`, kind: 'sales' }).catch(() => {});
    return { voided: r.voided, ...(await bundleState({ ...(await get(`paperBatches/${b.id}`)), id: b.id })) };
  }
  // the host records what the promoter paid them
  async function bundleSettle(user, { batchId, amount, note = '' } = {}) {
    const b = batchId && await get(`paperBatches/${batchId}`);
    if (!b?.promoter) fail('not-found', 'That bundle doesn’t exist.');
    const { who } = await paperShow(user, b.showId);
    if (who.role === 'venue' && b.by !== user.uid) fail('permission-denied', 'Only whoever made the bundle can settle it.');
    amount = Math.round(Number(amount));
    if (!(amount >= 0 && amount <= 10000000)) fail('invalid-argument', 'Enter the amount you got, like 240.');
    const settled = { amount, note: String(note || '').trim().slice(0, 140), at: now(), by: user.uid };
    await db.doc(`paperBatches/${batchId}`).update({ settled });
    return settled;
  }
  // a new link (the old one stops working, and whoever opens the new one first becomes the promoter)
  async function bundleRelink(user, { batchId } = {}) {
    const b = batchId && await get(`paperBatches/${batchId}`);
    if (!b?.promoter) fail('not-found', 'That bundle doesn’t exist.');
    const { who } = await paperShow(user, b.showId);
    if (who.role === 'venue' && b.by !== user.uid) fail('permission-denied', 'Only whoever made the bundle can change its link.');
    const t = token();
    await db.doc(`paperBatches/${batchId}`).update({ bundleToken: t, promoterUid: '' });
    return { link: `${appUrl}/#/bundle/${t}` };
  }

  async function cancelShow(user, { showId }) {
    const show = showId && await get(`shows/${showId}`);
    if (!show) fail('not-found', 'Show not found.');
    if (show.artistId !== user.uid) fail('permission-denied', 'That isn’t your show.');
    await db.doc(`shows/${showId}`).update({ status: 'cancelled', cancelledAt: ts() });
    const tickets = await db.collection('tickets').where('showId', '==', showId).get();
    const refunded = new Set();
    const fallbackAcct = show.hostGroup ? (await get(`payouts/group_${show.hostGroup}`))?.stripeAccountId : (await get(`payouts/${show.artistId}`))?.stripeAccountId;
    for (const d of tickets.docs) {
      const t = d.data();
      if (t.status === 'refunded') continue;
      // a pass covers other shows too: refund only this show's share of it
      if (t.passCode && t.paymentIntent) { if (t.price) await refund(t.paymentIntent, t.stripeAccount || fallbackAcct, (t.price || 0) + (t.tax || 0)); }
      else if (t.paymentIntent && !refunded.has(t.paymentIntent)) { await refund(t.paymentIntent, t.stripeAccount || fallbackAcct); refunded.add(t.paymentIntent); }
      // the part paid with Nightdrive credit goes back as credit
      if (t.creditSpend) await ticketCreditBack({ ...t, code: d.id }, `Refund: ${show.title}`);
      await d.ref.update({ status: 'refunded' });
    }
    await notify(tickets.docs.map(d => d.data().fanId), { title: `Cancelled: ${show.title}`, body: 'The host cancelled this show. Paid tickets are being refunded to your card.', url: '/#/me', kind: 'cancel' });
    await deliver(show.artistId, 'event.cancelled', f => hookData({ ...show, id: showId, status: 'cancelled' }, f, { extra: { refunded_payments: refunded.size, tickets_refunded: tickets.size } }));
    return { refundedPayments: refunded.size, tickets: tickets.size };
  }

  // ---------- multi-show passes ----------
  // A host bundles 2-20 of their upcoming shows into one pass (passes/{id}, written here). Buying one makes a ticket
  // at each show (type 'pass', so each holds a spot and works on its own) and a pass code (passHolds/{code}) whose QR
  // checks in once at each show. All or nothing: if a show is full when the payment lands, the pass is refunded.
  const PASS_MAX_SHOWS = 20;
  async function passShows(user, ids, hostGroup) {
    ids = [...new Set((ids || []).map(String))];
    if (ids.length < 2 || ids.length > PASS_MAX_SHOWS) fail('invalid-argument', `Pick 2 to ${PASS_MAX_SHOWS} shows.`);
    const shows = [];
    for (const id of ids) {
      const sh = await get(`shows/${id}`);
      if (!sh || sh.artistId !== user.uid) fail('permission-denied', 'A pass can only include your own shows.');
      if (sh.status === 'cancelled') fail('failed-precondition', `${sh.title} was cancelled.`);
      if (L.toMs(sh.startsAt) < now()) fail('failed-precondition', `${sh.title} already started.`);
      if ((sh.hostGroup || '') !== (hostGroup || '')) fail('invalid-argument', hostGroup ? 'Every show on a group pass has to be hosted by the group.' : 'Group-hosted shows go on a group pass, not with your own shows.');
      shows.push({ ...sh, id });
    }
    return shows.sort((a, b) => L.toMs(a.startsAt) - L.toMs(b.startsAt));
  }
  async function savePass(user, { id = '', name, desc = '', price, showIds, qty = 0, hostGroup = '', on = true } = {}) {
    if (!await get(`artists/${user.uid}`)) fail('permission-denied', 'Only artists and event coordinators can sell passes.');
    name = String(name || '').trim().slice(0, 80);
    if (!name) fail('invalid-argument', 'Give the pass a name.');
    price = Math.round(Number(price));
    if (!(price >= 100 && price <= 200000)) fail('invalid-argument', 'The pass price has to be between $1 and $2,000.');
    qty = Math.max(0, Math.min(100000, Math.floor(Number(qty) || 0)));
    hostGroup = String(hostGroup || '');
    if (hostGroup && !(await get(`artists/${user.uid}`))?.groups?.includes(hostGroup)) fail('permission-denied', 'You’re not in that group.');
    const shows = await passShows(user, showIds, hostGroup);
    const ref = id ? db.doc(`passes/${id}`) : db.collection('passes').doc();
    const cur = id ? await get(`passes/${id}`) : null;
    if (id && (!cur || cur.hostId !== user.uid)) fail('not-found', 'That pass doesn’t exist.');
    if (cur?.sold && cur.showIds.some(x => !shows.find(sh => sh.id === x))) fail('failed-precondition', 'Passes have been sold, so shows can be added but not taken off.');
    if (cur?.sold && qty && qty < cur.sold) fail('failed-precondition', `${cur.sold} passes are already sold.`);
    const doc = { hostId: user.uid, hostName: shows[0].hostName || shows[0].artistName || '', hostGroup, name, desc: String(desc || '').trim().slice(0, 1000), price, qty,
      showIds: shows.map(sh => sh.id), firstAt: L.toMs(shows[0].startsAt), lastAt: L.toMs(shows.at(-1).startsAt),
      // what the shows cost one by one (for "save $X")
      separate: shows.reduce((a, sh) => a + (L.tiersOf(sh)[0]?.price ?? sh.price ?? 0), 0), on: !!on, updatedAt: now() };
    if (cur) await ref.update(doc); else await ref.set({ ...doc, sold: 0, createdAt: now() });
    return { id: ref.id };
  }
  async function passCheckout(user, { passId, qty = 1 } = {}) {
    const pass = passId && await get(`passes/${passId}`);
    if (!pass || !pass.on) fail('not-found', 'That pass isn’t on sale.');
    qty = Number(qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 4) fail('invalid-argument', 'Choose 1 to 4 passes.');
    if (pass.firstAt < now()) fail('failed-precondition', 'The first show on this pass already started, so it isn’t on sale.');
    if (pass.qty && (pass.sold || 0) + qty > pass.qty) fail('failed-precondition', pass.qty - (pass.sold || 0) > 0 ? `Only ${pass.qty - (pass.sold || 0)} left.` : 'Sold out.');
    for (const id of pass.showIds) {
      const sh = await get(`shows/${id}`);
      if (!sh || sh.status === 'cancelled') fail('failed-precondition', 'A show on this pass was cancelled. The host needs to update the pass.');
      const left = L.showLeft(sh, now(), user.uid);
      if (left !== null && left < qty) fail('failed-precondition', `${sh.title} is ${left ? `down to ${left} spot${left === 1 ? '' : 's'}` : 'sold out'}, so the pass can’t be sold.`);
    }
    const gAcct = pass.hostGroup ? await groupAccount(pass.hostGroup) : null;
    if (pass.hostGroup && !gAcct) fail('failed-precondition', 'Passes go on sale once the group finishes setting up payouts.');
    const acct = gAcct || await sellerAccount(pass.hostId);
    const pct = L.sellerTax(gAcct ? await get(`groups/${pass.hostGroup}`) : await get(`artists/${pass.hostId}`), 'tickets'), ut = L.taxOn(pass.price, pct);
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: [{ quantity: qty, price_data: { currency: 'usd', unit_amount: pass.price, product_data: { name: `${pass.name} (pass)`, description: `${pass.showIds.length} shows, ${pass.hostName}` } } }, ...(ut ? [taxLine(ut * qty, pct)] : [])],
      payment_intent_data: { application_fee_amount: await feeFor('ticket', gAcct ? `group_${pass.hostGroup}` : pass.hostId, pass.price * qty), metadata: { kind: 'pass', passId } },
      customer_email: user.email || undefined,
      metadata: { kind: 'pass', passId, qty: String(qty), uid: user.uid, name: (user.name || '').slice(0, 80), ...(ut ? { tax: String(ut), taxPct: String(pct) } : {}), m_no: '1' },
      success_url: `${appUrl}/#/paid?kind=pass&id=${passId}${SID}`,
      cancel_url: `${appUrl}/#/pass/${passId}`,
    }, { stripeAccount: acct });
    return { url: session.url, value: pass.price * qty, tax: ut * qty };
  }
  // split an amount across n shows: whole cents, the rest on the last one
  const splitCents = (total, n) => Array.from({ length: n }, (_, i) => i < n - 1 ? Math.floor(total / n) : total - Math.floor(total / n) * (n - 1));
  async function passPaid(o, account) {
    const m = o.metadata, qty = Number(m.qty), unitTax = Number(m.tax) || 0;
    const passRef = db.doc(`passes/${m.passId}`);
    const made = await db.runTransaction(async tx => {
      const ps = await tx.get(passRef);
      if (!ps.exists) return null;
      const pass = ps.data();
      // the same payment twice makes the passes once
      const dup = await tx.get(db.collection('passHolds').where('sessionId', '==', o.id));
      if (!dup.empty) return dup.docs.map(d => d.id);
      const refs = pass.showIds.map(id => db.doc(`shows/${id}`)), snaps = [];
      for (const r of refs) snaps.push(await tx.get(r));
      for (const sn of snaps) {
        const sh = sn.data();
        if (!sh || sh.status === 'cancelled') return null;
        const left = L.showLeft(sh, now(), m.uid);
        if (left !== null && left < qty) return null;
      }
      const prices = splitCents(pass.price, refs.length), taxes = splitCents(unitTax, refs.length), codes = [];
      for (let k = 0; k < qty; k++) {
        const pcode = L.ticketCode(rand), tickets = {};
        snaps.forEach((sn, i) => {
          const sh = sn.data(), code = L.ticketCode(rand);
          tickets[refs[i].id] = code;
          tx.create(db.doc(`tickets/${code}`), { code, showId: refs[i].id, artistId: sh.artistId, fanId: m.uid, fanName: m.name || '', showTitle: sh.title, artistName: sh.hostName || sh.artistName, venue: sh.venue, startsAt: sh.startsAt, ages: sh.ages || '',
            price: prices[i], ...(taxes[i] ? { tax: taxes[i], taxPct: Number(m.taxPct) || 0 } : {}), status: 'valid', type: 'pass', passId: m.passId, passName: pass.name, passCode: pcode,
            paymentIntent: o.payment_intent, sessionId: o.id, stripeAccount: account || null, createdAt: ts() });
        });
        tx.create(db.doc(`passHolds/${pcode}`), { code: pcode, passId: m.passId, passName: pass.name, hostId: pass.hostId, fanId: m.uid, fanName: m.name || '', tickets, sessionId: o.id, paymentIntent: o.payment_intent, createdAt: ts() });
        codes.push(pcode);
      }
      snaps.forEach((sn, i) => tx.update(refs[i], { sold: inc(qty), gross: inc(prices[i] * qty) }));
      tx.update(passRef, { sold: inc(qty) });
      return codes;
    });
    if (!made) { await refund(o.payment_intent, account); return 'refunded'; }
    return made;
  }
  // the passes someone holds, with each show and its ticket's status
  async function myPasses(user) {
    const holds = (await db.collection('passHolds').where('fanId', '==', user.uid).get()).docs.map(d => d.data());
    const out = [];
    for (const h of holds) {
      const shows = [];
      for (const [sid, code] of Object.entries(h.tickets)) {
        const [sh, t] = [await get(`shows/${sid}`), await get(`tickets/${code}`)];
        shows.push({ id: sid, title: sh?.title || '', venue: sh?.venue || '', startsAt: L.toMs(sh?.startsAt), status: t?.status || 'refunded', cancelled: sh?.status === 'cancelled' });
      }
      out.push({ code: h.code, passId: h.passId, passName: h.passName, shows: shows.sort((a, b) => a.startsAt - b.startsAt) });
    }
    return out;
  }

  // ---------- tables and VIP booths ----------
  // A show can list tables (show.tables: [{ id, name, seats, price, min, x, y, shape }], set by the host). A fan books a
  // whole table for their party: it's held while they pay (tableBookings/{showId}_{tableId}), and paying makes one
  // ticket per person (type 'table'), so capacity and the door work as usual. show.tablesTaken marks booked tables.
  const TABLE_HOLD_MIN = 20;
  async function tableCheckout(user, { showId, tableId, party, password = '' } = {}) {
    const show = showId && await get(`shows/${showId}`);
    if (!show || show.status === 'cancelled') fail('not-found', 'This show isn’t taking table bookings.');
    if (!L.isAnnounced(show, now())) fail('failed-precondition', 'This show hasn’t been announced yet.');
    if (L.toMs(show.startsAt) < now()) fail('failed-precondition', 'This show already started.');
    await saleGate(user, show, showId, { password });
    const t = (show.tables || []).find(x => x.id === tableId);
    if (!t) fail('not-found', 'That table isn’t listed anymore.');
    party = Number(party);
    if (!Number.isInteger(party) || party < 1 || party > (t.seats || 1)) fail('invalid-argument', `${t.name} seats up to ${t.seats}.`);
    const left = L.showLeft(show, now(), user.uid);
    if (left !== null && left < party) fail('failed-precondition', left ? `Only ${left} spot${left === 1 ? '' : 's'} left at this show.` : 'Sold out.');
    const ref = db.doc(`tableBookings/${showId}_${tableId}`);
    await db.runTransaction(async tx => {
      const b = await tx.get(ref);
      const cur = b.exists ? b.data() : null;
      if (cur?.status === 'booked') fail('failed-precondition', `${t.name} is already booked.`);
      if (cur?.status === 'held' && cur.holdUntil > now() && cur.uid !== user.uid) fail('failed-precondition', `Someone is booking ${t.name} right now. Try another table, or check back in a few minutes.`);
      tx.set(ref, { showId, tableId, tableName: t.name, artistId: show.artistId, uid: user.uid, name: user.name || '', party, status: 'held', holdUntil: now() + TABLE_HOLD_MIN * 60e3, at: now() });
    });
    const price = Math.round(Number(t.price) || 0);
    if (!price) { const codes = await tableMake(showId, tableId, { uid: user.uid, name: user.name || '', party, price: 0, tax: 0 }); return { free: true, codes }; }
    const gAcct = show.hostGroup ? await groupAccount(show.hostGroup) : null;
    if (show.hostGroup && !gAcct) fail('failed-precondition', `Table bookings open once ${show.hostName || 'the group'} finishes setting up payouts.`);
    const acct = gAcct || await sellerAccount(show.artistId);
    const pct = await ticketTax(show, gAcct), tax = L.taxOn(price, pct);
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: price, product_data: { name: `${show.title} · ${t.name}`, description: `Table for ${party}. ${show.venue}, ${new Date(L.toMs(show.startsAt)).toDateString()}${t.min ? `. ${L.money(t.min)} minimum spend at the venue` : ''}` } } }, ...(tax ? [taxLine(tax, pct)] : [])],
      payment_intent_data: { application_fee_amount: await feeFor('ticket', gAcct ? `group_${show.hostGroup}` : show.artistId, price), metadata: { kind: 'table', showId } },
      customer_email: user.email || undefined,
      metadata: { kind: 'table', showId, tableId, party: String(party), uid: user.uid, name: (user.name || '').slice(0, 80), ...(tax ? { tax: String(tax), taxPct: String(pct) } : {}), m_no: '1' },
      success_url: `${appUrl}/#/paid?kind=table&id=${showId}${SID}`,
      cancel_url: `${appUrl}/#/show/${showId}`,
      expires_at: Math.floor(now() / 1000) + TABLE_HOLD_MIN * 60 + 600,
    }, { stripeAccount: acct });
    return { url: session.url, value: price, tax };
  }
  // book the table and make the party's tickets; null if it can't be (someone else has it, or the show filled up)
  async function tableMake(showId, tableId, { uid, name, party, price, tax, taxPct = 0, pi = null, sessionId = null, account = null }) {
    const ref = db.doc(`tableBookings/${showId}_${tableId}`), showRef = db.doc(`shows/${showId}`);
    return db.runTransaction(async tx => {
      const [b, sn] = [await tx.get(ref), await tx.get(showRef)];
      const cur = b.exists ? b.data() : null, sh = sn.data();
      if (cur?.status === 'booked') return cur.uid === uid && cur.sessionId === sessionId ? cur.codes : null;
      if (cur?.status === 'held' && cur.uid !== uid && cur.holdUntil > now()) return null;
      const t = (sh?.tables || []).find(x => x.id === tableId);
      if (!sh || sh.status === 'cancelled' || !t) return null;
      const left = L.showLeft(sh, now(), uid);
      if (left !== null && left < party) return null;
      const prices = splitCents(price, party), taxes = splitCents(tax, party), codes = [];
      for (let i = 0; i < party; i++) {
        const code = L.ticketCode(rand);
        codes.push(code);
        tx.create(db.doc(`tickets/${code}`), { code, showId, artistId: sh.artistId, fanId: uid, fanName: name, showTitle: sh.title, artistName: sh.hostName || sh.artistName, venue: sh.venue, startsAt: sh.startsAt, ages: sh.ages || '',
          price: prices[i], ...(taxes[i] ? { tax: taxes[i], taxPct } : {}), status: 'valid', type: 'table', tableId, tableName: t.name, paymentIntent: pi, sessionId, stripeAccount: account, createdAt: ts() });
      }
      tx.set(ref, { showId, tableId, tableName: t.name, artistId: sh.artistId, uid, name, party, status: 'booked', codes, price, tax, sessionId, paymentIntent: pi, at: now() });
      tx.update(showRef, { sold: inc(party), gross: inc(price), tablesTaken: { ...(sh.tablesTaken || {}), [tableId]: true } });
      return codes;
    });
  }
  async function tablePaid(o, account) {
    const m = o.metadata;
    const codes = await tableMake(m.showId, m.tableId, { uid: m.uid, name: m.name || '', party: Number(m.party), price: o.amount_total - (Number(m.tax) || 0), tax: Number(m.tax) || 0, taxPct: Number(m.taxPct) || 0, pi: o.payment_intent, sessionId: o.id, account });
    if (!codes) { await refund(o.payment_intent, account); return 'refunded'; }
    return codes;
  }
  // the host's view of who booked which table
  async function tableList(user, { showId } = {}) {
    const show = showId && await get(`shows/${showId}`);
    if (!show || (show.artistId !== user.uid && !(await canScan(user.uid, show.artistId, showId)))) fail('permission-denied', 'Only the show’s host and door team see table bookings.');
    return (await db.collection('tableBookings').where('showId', '==', showId).get()).docs.map(d => d.data()).filter(b => b.status === 'booked')
      .map(b => ({ tableId: b.tableId, tableName: b.tableName, name: b.name, party: b.party, price: b.price, codes: b.codes }));
  }

  // ---------- day sheets ----------
  // One page per show for everyone working it: the schedule (load-in, soundcheck, doors, sets), contacts, and notes.
  // The host writes it (daySheets/{showId}); accepted lineup acts and the show's team read it.
  async function sheetAccess(user, showId) {
    const show = showId && await get(`shows/${showId}`);
    if (!show) fail('not-found', 'Show not found.');
    if (show.artistId === user.uid) return { show, host: true };
    const lu = await get(`lineup/${showId}_${user.uid}`);
    if (lu?.status === 'accepted' || await teamRole(user.uid, showId)) return { show, host: false };
    fail('permission-denied', 'The day sheet is for the host, the lineup and the show’s team.');
  }
  const cut = (v, n) => String(v ?? '').trim().slice(0, n);
  async function daySheet(user, { showId } = {}) {
    const { show, host } = await sheetAccess(user, showId);
    const sheet = await get(`daySheets/${showId}`);
    const lineup = (await db.collection('lineup').where('showId', '==', showId).get()).docs.map(d => d.data()).filter(x => x.status === 'accepted').map(x => ({ id: x.artistId, name: x.artistName }));
    return { host, sheet: sheet || null, lineup,
      show: { id: showId, title: show.title, venue: show.venue, address: show.address || '', city: show.city || '', startsAt: L.toMs(show.startsAt), hostName: show.hostName || show.artistName || '',
        setTimes: (show.setTimes || []).map(x => ({ name: x.name, at: L.toMs(x.at), end: L.toMs(x.end) })), otherArtists: show.otherArtists || [] } };
  }
  // ---------- repeating shows ----------
  // series/{id}: { artistId, rule, time 'HH:MM', tz, ends: { kind: 'count'|'until'|'never', ... }, status 'on'|'off', made }.
  // Hosts make the first dates themselves (the database rules check each show). For series that never end,
  // this keeps SERIES_AHEAD upcoming dates listed, copying the latest date (and its ticket design and codes).
  async function seriesTopUp(limit = 20) {
    let made = 0;
    const list = (await db.collection('series').where('status', '==', 'on').get()).docs.map(d => ({ id: d.id, ...d.data() })).filter(x => x.ends?.kind === 'never').slice(0, limit);
    for (const se of list) {
      const shows = (await db.collection('shows').where('seriesId', '==', se.id).get()).docs.map(d => ({ id: d.id, ...d.data() }))
        .filter(x => x.artistId === se.artistId).sort((a, b) => L.toMs(a.startsAt) - L.toMs(b.startsAt));
      if (!shows.length) continue;
      let upcoming = shows.filter(x => L.toMs(x.startsAt) > now() && x.status !== 'cancelled').length, total = Math.max(se.made || 0, shows.length);
      let last = shows.at(-1);
      while (upcoming < L.SERIES_AHEAD && total < L.SERIES_TOTAL_MAX) {
        const p = L.zonedParts(L.toMs(last.startsAt), se.tz), ymd = L.nextYmd(L.ymdOf(p.y, p.m, p.d), se.rule), at = L.zonedMs(ymd, se.time, se.tz);
        if (at <= now()) { last = { ...last, startsAt: at }; continue; }
        const data = { ...L.shiftShow(last, at), startsAt: new Date(at), status: 'scheduled', seriesId: se.id, seriesN: (last.seriesN || total) + 1, createdAt: ts() };
        const ref = db.collection('shows').doc();
        await ref.set(data);
        const [look, secrets] = await Promise.all([get(`ticketLooks/${last.id}`), get(`showSecrets/${last.id}`)]);
        if (look) await db.doc(`ticketLooks/${ref.id}`).set({ ...look, showId: ref.id, at: now() });
        if (secrets) { const { promoUsed, ...keep } = secrets; await db.doc(`showSecrets/${ref.id}`).set(keep); }
        last = { ...data, id: ref.id, startsAt: at }; upcoming++; total++; made++;
      }
      await db.doc(`series/${se.id}`).update({ made: total, checkedAt: now() });
    }
    return made;
  }

  // ---------- ticket designs ----------
  // The host styles the tickets for their show: a style, two colors and an optional photo. null look = back to default.
  async function saveTicketLook(user, { showId, look } = {}) {
    const show = showId && await get(`shows/${showId}`);
    if (!show) fail('not-found', 'Show not found.');
    if (show.artistId !== user.uid) fail('permission-denied', 'Only the show’s host can design its tickets.');
    const ref = db.doc(`ticketLooks/${showId}`);
    if (!look) { await ref.delete(); return null; }
    let clean;
    try { clean = L.cleanLook(look); } catch (e) { fail('invalid-argument', e.message); }
    await ref.set({ ...clean, showId, artistId: user.uid, at: now() });
    return clean;
  }
  async function saveDaySheet(user, { showId, schedule = [], contacts = [], notes = {}, tell = false } = {}) {
    const { show, host } = await sheetAccess(user, showId);
    if (!host) fail('permission-denied', 'Only the host can change the day sheet.');
    if (!Array.isArray(schedule) || schedule.length > 30 || !Array.isArray(contacts) || contacts.length > 12) fail('invalid-argument', 'Too many rows.');
    const doc = {
      showId, artistId: show.artistId,
      schedule: schedule.map(r => ({ at: Number(r.at) || 0, what: cut(r.what, 80) })).filter(r => r.at && r.what).sort((a, b) => a.at - b.at),
      contacts: contacts.map(c => ({ role: cut(c.role, 40), name: cut(c.name, 60), phone: cut(c.phone, 30) })).filter(c => c.name || c.phone),
      notes: Object.fromEntries(['loadIn', 'parking', 'hospitality', 'wifi', 'other'].map(k => [k, cut(notes?.[k], 1000)])),
      updatedAt: now(),
    };
    await db.doc(`daySheets/${showId}`).set(doc);
    let told = 0;
    if (tell) {
      const lu = (await db.collection('lineup').where('showId', '==', showId).get()).docs.map(d => d.data()).filter(x => x.status === 'accepted').map(x => x.artistId);
      const team = Object.keys((await get(`showTeams/${showId}`))?.members || {});
      const to = [...new Set([...lu, ...team])].filter(u => u !== user.uid);
      if (to.length) await notify(to, { title: `Day sheet: ${show.title}`, body: 'The host updated the schedule and details for the show.', url: `/#/daysheet/${showId}`, kind: 'lineup' });
      told = to.length;
    }
    return { ok: true, told };
  }

  // ---------- rescheduling ----------
  // The host moves a show to a new date and time. Tickets keep working for the new date; everyone holding one is
  // told, and anyone who got theirs before the move can get a refund on the show page until refundUntil
  // (14 days, or until an hour before the new start if that's sooner).
  async function rescheduleShow(user, { showId, startsAt, note = '' } = {}) {
    const show = showId && await get(`shows/${showId}`);
    if (!show) fail('not-found', 'Show not found.');
    if (show.artistId !== user.uid) fail('permission-denied', 'Only the show’s host can move it.');
    if (show.status === 'cancelled') fail('failed-precondition', 'This show was cancelled.');
    const old = L.toMs(show.startsAt), at = Number(startsAt);
    if (old < now() - 3 * 3600e3) fail('failed-precondition', 'This show already happened.');
    if (!(at > now() + 3600e3)) fail('invalid-argument', 'Pick a new date and time at least an hour from now.');
    if (at > now() + 2 * 365 * 86400e3) fail('invalid-argument', 'Pick a date within the next two years.');
    if (Math.abs(at - old) < 60e3) fail('invalid-argument', 'That’s the same date and time.');
    note = String(note || '').trim().slice(0, 300);
    const refundUntil = Math.min(now() + 14 * 86400e3, at - 3600e3);
    const stamp = new Date(at);
    await db.doc(`shows/${showId}`).update({ startsAt: stamp, rescheduledFrom: show.rescheduledFrom || show.startsAt, rescheduledAt: now(), refundUntil, rescheduleNote: note,
      // reminders go out again for the new date
      reminded: {} });
    // tickets, lineup invites and crew shifts carry the show's date
    const tickets = (await db.collection('tickets').where('showId', '==', showId).get()).docs;
    for (const d of tickets) if (d.data().status !== 'refunded') await d.ref.update({ startsAt: stamp });
    for (const d of (await db.collection('lineup').where('showId', '==', showId).get()).docs) await d.ref.update({ startsAt: at });
    if (await get(`crew/${showId}`)) await db.doc(`crew/${showId}`).update({ startsAt: at });
    const holders = [...new Set(tickets.map(d => d.data()).filter(t => t.status === 'valid' && t.fanId).map(t => t.fanId))];
    const when = new Date(at).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' });
    await notify(holders, { title: `Moved: ${show.title}`, body: `It’s now ${when}. Your ticket still works. Can’t make it? You can get a refund on the show page.${note ? ` ${note}` : ''}`, url: `/#/show/${showId}`, kind: 'cancel' });
    const lineup = (await db.collection('lineup').where('showId', '==', showId).get()).docs.map(d => d.data()).filter(x => x.status !== 'declined').map(x => x.artistId);
    if (lineup.length) await notify(lineup, { title: `Moved: ${show.title}`, body: `The host moved the show to ${when}.`, url: `/#/show/${showId}`, kind: 'lineup' });
    return { startsAt: at, refundUntil, told: holders.length };
  }
  // A ticket holder who can't make the new date gets their money back (the ticket's price and tax).
  async function refundMoved(user, { code } = {}) {
    code = L.normalizeCode(code);
    const tRef = db.doc(`tickets/${code}`);
    const t = (await tRef.get()).data();
    if (!t || t.fanId !== user.uid) fail('not-found', 'That isn’t your ticket.');
    const show = await get(`shows/${t.showId}`);
    if (!show?.rescheduledAt) fail('failed-precondition', 'This show hasn’t been moved.');
    if (L.toMs(t.createdAt) > show.rescheduledAt) fail('failed-precondition', 'You got this ticket after the show was moved, so the usual refund rules apply.');
    if (now() > (show.refundUntil || 0)) fail('failed-precondition', 'Refunds for the date change closed. Contact the host.');
    if (t.status !== 'valid') fail('failed-precondition', t.status === 'used' ? 'This ticket was already used.' : 'This ticket was already refunded.');
    const paid = (!!t.paymentIntent || !!t.creditSpend) && (t.price || 0) > 0, amount = paid ? (t.price || 0) + (t.tax || 0) : 0;
    const ok = await db.runTransaction(async tx => {
      const cur = await tx.get(tRef), sh = await tx.get(db.doc(`shows/${t.showId}`));
      if (cur.data()?.status !== 'valid') return false;
      const sd = sh.data();
      tx.update(tRef, { status: 'refunded', refundedAt: ts(), refundReason: 'rescheduled' });
      tx.update(db.doc(`shows/${t.showId}`), { sold: inc(-1), ...(paid ? { gross: inc(-(t.price || 0)) } : {}),
        ...(t.tier && (sd.tierSold || {})[t.tier] ? { tierSold: { ...sd.tierSold, [t.tier]: Math.max(0, sd.tierSold[t.tier] - 1) } } : {}) });
      return true;
    });
    if (!ok) fail('failed-precondition', 'This ticket was already refunded.');
    if (paid) {
      const acct = t.stripeAccount || (show.hostGroup ? (await get(`payouts/group_${show.hostGroup}`))?.stripeAccountId : (await get(`payouts/${show.artistId}`))?.stripeAccountId);
      // credit first goes back as credit; the rest back to the card
      const back = t.creditSpend ? await ticketCreditBack({ ...t, code }, `Refund: ${show.title}`) : 0;
      if (t.paymentIntent && amount - back > 0) await refund(t.paymentIntent, acct, amount - back);
    }
    await notify([show.artistId], { title: `Refund after the date change: ${show.title}`, body: `${t.fanName || 'A fan'} can’t make the new date, so their ticket was refunded and the spot opened up.`, url: `/#/dash?tab=sales&show=${t.showId}`, kind: 'sales' }).catch(() => {});
    return { refunded: amount, code };
  }

  // ---------- VIP guest list ----------
  // An artist creates invites (invites/{id}, written by the browser under firestore.rules). Anyone with
  // the link can claim one spot; the claim is done here so limits can't be bypassed.
  const maskEmail = e => String(e).replace(/^(.)[^@]*(@.*)$/, (m, a, b) => `${a}•••${b}`);
  async function claimVip(user, { inviteId }) {
    if (!inviteId || !/^[A-Za-z0-9_-]{3,64}$/.test(String(inviteId))) fail('invalid-argument', 'That guest list link isn’t valid.');
    const invRef = db.doc(`invites/${inviteId}`);
    const claimRef = db.doc(`vipClaims/${inviteId}_${user.uid}`);
    return db.runTransaction(async tx => {
      const inv = await tx.get(invRef);
      const claim = await tx.get(claimRef);
      if (!inv.exists) fail('not-found', 'That guest list link isn’t valid anymore. Ask the artist for a new one.');
      const v = inv.data();
      if (claim.exists) return { already: true, codes: claim.data().codes, showId: v.showId };
      if (v.active === false) fail('failed-precondition', 'This guest list link has been paused by the artist.');
      if (v.email) {
        if (String(v.email).trim().toLowerCase() !== String(user.email || '').toLowerCase())
          fail('permission-denied', `This spot is reserved for ${maskEmail(v.email)}. Sign in with that email to claim it.`);
        if (user.emailVerified === false) fail('permission-denied', 'Verify your email address first, or sign in with Google using that email.');
      }
      if ((v.claimed || 0) >= v.maxGuests) fail('failed-precondition', 'Every spot on this guest list link has been claimed.');
      const showRef = db.doc(`shows/${v.showId}`);
      const s = await tx.get(showRef);
      if (!s.exists) fail('not-found', 'This show doesn’t exist anymore.');
      const show = s.data();
      if (show.artistId !== v.artistId) fail('permission-denied', 'That guest list link isn’t valid.');
      if (show.status === 'cancelled') fail('failed-precondition', 'This show was cancelled.');
      if (L.toMs(show.startsAt) < now() - 6 * 3600e3) fail('failed-precondition', 'This show already happened.');
      const qty = Math.min(4, Math.max(1, Number(v.perGuest) || 1));
      if (show.capacity && (show.sold || 0) + qty > show.capacity) fail('failed-precondition', 'The show is at capacity, so the guest list is closed.');
      const codes = [];
      for (let i = 0; i < qty; i++) {
        const code = L.ticketCode(rand);
        codes.push(code);
        tx.create(db.doc(`tickets/${code}`), {
          code, showId: v.showId, artistId: show.artistId, fanId: user.uid, fanName: user.name || '',
          showTitle: show.title, artistName: show.hostName || show.artistName, venue: show.venue, startsAt: show.startsAt, ages: show.ages || "",
          price: 0, status: 'valid', type: 'vip', inviteId, inviteLabel: v.label || '', paymentIntent: null, createdAt: ts(),
        });
      }
      tx.update(showRef, { sold: inc(qty), comps: inc(qty) });
      tx.update(invRef, { claimed: inc(1) });
      tx.set(claimRef, { inviteId, uid: user.uid, codes, at: ts() });
      return { codes, showId: v.showId };
    });
  }

  // ---------- door team ----------
  // An artist makes a door link; whoever opens it and signs in joins the artist's door team and can check
  // tickets in (all shows, or one show), and nothing else. Links can be single-use and always expire.
  async function canScan(uid, artistId, showId) {
    const m = await get(`doorStaff/${artistId}_${uid}`);
    if (m && (m.all === true || (m.shows || []).includes(showId))) return true;
    // a show's team: managers and door staff can check tickets in
    return ['manager', 'door'].includes(await teamRole(uid, showId));
  }
  // someone's role on a show's team (showTeams/{showId}): 'manager', 'sales', 'door' or ''
  async function teamRole(uid, showId) {
    if (!showId || !uid) return '';
    const t = await get(`showTeams/${showId}`);
    return t?.members?.[uid]?.role || '';
  }

  async function createDoorInvite(user, { showId = '', label = '', maxUses = 1, days = 7 }) {
    const artist = await get(`artists/${user.uid}`);
    if (!artist) fail('permission-denied', 'Only artists can make door links.');
    showId = String(showId || '');
    if (showId) {
      const show = await get(`shows/${showId}`);
      if (!show || show.artistId !== user.uid) fail('permission-denied', 'That isn’t your show.');
    }
    const uses = Number(maxUses) === 0 ? 0 : 1;
    const span = Math.min(90, Math.max(1, Number(days) || 7));
    const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
    let token = '';
    const bytes = new Uint8Array(24);
    (globalThis.crypto?.getRandomValues ? globalThis.crypto.getRandomValues(bytes) : bytes.forEach((_, i) => { bytes[i] = Math.floor(rand() * 256); }));
    bytes.forEach(b => { token += abc[b % abc.length]; });
    await db.doc(`doorInvites/${token}`).set({
      artistId: user.uid, artistName: artist.name || '', showId, label: String(label || '').slice(0, 60),
      maxUses: uses, uses: 0, expiresAt: new Date(now() + span * 86400e3), createdAt: ts(),
    });
    return { token };
  }

  async function claimDoor(user, { token }) {
    if (!token || !/^[A-Za-z0-9]{20,40}$/.test(String(token))) fail('invalid-argument', 'That door link isn’t valid.');
    const invRef = db.doc(`doorInvites/${token}`);
    return db.runTransaction(async tx => {
      const inv = await tx.get(invRef);
      if (!inv.exists) fail('not-found', 'This door link doesn’t work anymore. Ask the artist for a new one.');
      const v = inv.data();
      if (v.artistId === user.uid) fail('failed-precondition', 'This is your own door link. Send it to the person who’ll scan tickets.');
      if (L.toMs(v.expiresAt) < now()) fail('failed-precondition', 'This door link has expired. Ask the artist for a new one.');
      const mRef = db.doc(`doorStaff/${v.artistId}_${user.uid}`);
      const m = await tx.get(mRef), prev = m.exists ? m.data() : null;
      const joinedWith = prev?.invites || [];
      if (!joinedWith.includes(token) && v.maxUses === 1 && (v.uses || 0) >= 1) fail('failed-precondition', 'Someone already used this one-person door link. Ask the artist for a new one.');
      const all = !!prev?.all || !v.showId;
      const shows = [...new Set([...(prev?.shows || []), ...(v.showId ? [v.showId] : [])])];
      tx.set(mRef, {
        artistId: v.artistId, artistName: v.artistName || '', uid: user.uid, name: user.name || '', email: user.email || '',
        all, shows, invites: [...new Set([...joinedWith, token])], label: v.label || prev?.label || '', joinedAt: prev?.joinedAt || ts(), updatedAt: ts(),
      });
      if (!joinedWith.includes(token)) tx.update(invRef, { uses: inc(1) });
      return { artistId: v.artistId, artistName: v.artistName || '', showId: v.showId || '', all };
    });
  }

  // ---------- groups: any artist can start one; join links ----------
  const slugify = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
  async function addToGroup(uid, gid) {
    const a = await get(`artists/${uid}`);
    const groups = [...new Set([...(a.groups || []), gid])].slice(0, 20);
    await db.doc(`artists/${uid}`).update({ groups });
    // tag the artist's shows so group pages and the RMP site see them
    const shows = await db.collection('shows').where('artistId', '==', uid).get();
    for (const d of shows.docs) await db.doc(`shows/${d.id}`).update({ groups });
    return groups;
  }

  async function createGroup(user, { name, fullName = '', description = '', color = '#a875ff' }) {
    const artist = await get(`artists/${user.uid}`);
    if (!artist || artist.kind === 'organizer') fail('permission-denied', 'Add an artist profile first. Groups are started by artists.');
    name = String(name || '').trim().slice(0, 40);
    if (name.length < 2) fail('invalid-argument', 'Give the group a name.');
    if ((artist.groups || []).length >= 20) fail('failed-precondition', 'You’re already in 20 groups.');
    let gid = slugify(name);
    if (gid.length < 2) fail('invalid-argument', 'Use a name with at least two letters or numbers.');
    for (let i = 2; await get(`groups/${gid}`); i++) gid = `${slugify(name).slice(0, 28)}-${i}`;
    await db.doc(`groups/${gid}`).set({
      name, fullName: String(fullName).slice(0, 120), description: String(description).slice(0, 1500),
      color: /^#[0-9a-f]{3,8}$/i.test(color) ? color : '#a875ff', ownerId: user.uid, admins: [user.uid], createdAt: ts(),
    });
    await addToGroup(user.uid, gid);
    return { groupId: gid };
  }

  async function createGroupInvite(user, { groupId, maxUses = 0, days = 7, label = '' }) {
    const gid = String(groupId || '');
    const g = await requireGroupAdmin(user, gid);
    const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
    const bytes = new Uint8Array(24);
    (globalThis.crypto?.getRandomValues ? globalThis.crypto.getRandomValues(bytes) : bytes.forEach((_, i) => { bytes[i] = Math.floor(rand() * 256); }));
    const token = [...bytes].map(b => abc[b % abc.length]).join('');
    await db.doc(`groups/${gid}/invites/${token}`).set({
      groupId: gid, groupName: g.name || '', label: String(label || '').slice(0, 60), maxUses: Number(maxUses) === 1 ? 1 : 0, uses: 0,
      expiresAt: new Date(now() + Math.min(90, Math.max(1, Number(days) || 7)) * 86400e3), createdBy: user.uid, createdAt: ts(),
    });
    return { token };
  }

  async function joinGroup(user, { groupId, token }) {
    const gid = String(groupId || '');
    if (!/^[a-z0-9-]{2,32}$/.test(gid) || !/^[A-Za-z0-9]{20,40}$/.test(String(token || ''))) fail('invalid-argument', 'That join link isn’t valid.');
    const artist = await get(`artists/${user.uid}`);
    if (!artist) fail('failed-precondition', 'Groups are for artists. Add an artist profile, then open the link again.');
    if ((artist.groups || []).includes(gid)) return { groupId: gid, already: true };
    const invRef = db.doc(`groups/${gid}/invites/${token}`);
    await db.runTransaction(async tx => {
      const inv = await tx.get(invRef);
      if (!inv.exists) fail('not-found', 'This join link doesn’t work anymore. Ask the group for a new one.');
      const v = inv.data();
      if (L.toMs(v.expiresAt) < now()) fail('failed-precondition', 'This join link has expired. Ask the group for a new one.');
      if (v.maxUses === 1 && (v.uses || 0) >= 1) fail('failed-precondition', 'Someone already used this one-person link. Ask the group for a new one.');
      tx.update(invRef, { uses: inc(1) });
    });
    await addToGroup(user.uid, gid);
    return { groupId: gid };
  }

  // ---------- bans (site admins) ----------
  const emailKey = e => String(e || '').trim().toLowerCase();
  // every signed-in action checks this first (app.js), so a banned account can't buy, sell or change anything
  async function assertNotBanned(user) {
    const hit = (await get(`bans/${user.uid}`)) || (user.email ? await get(`bannedEmails/${emailKey(user.email)}`) : null);
    if (hit) fail('permission-denied', 'This account is suspended. If you think this is a mistake, email Remunerativerecords@gmail.com.');
  }

  async function setHidden(uid, hidden) {
    if (!(await get(`artists/${uid}`))) return;
    await db.doc(`artists/${uid}`).update({ hidden });
    const shows = await db.collection('shows').where('artistId', '==', uid).get();
    for (const d of shows.docs) await db.doc(`shows/${d.id}`).update({ hidden });
  }

  async function banUser(user, { uid = '', email = '', reason = '', hide = false }) {
    await requireAdmin(user);
    uid = String(uid || '').trim();
    const target = uid ? await get(`users/${uid}`) : null, artist = uid ? await get(`artists/${uid}`) : null;
    email = emailKey(email || target?.email || '');
    if (!uid && !email) fail('invalid-argument', 'Give an account or an email address to ban.');
    if (uid === user.uid || (email && email === emailKey(user.email))) fail('invalid-argument', 'You can’t ban yourself.');
    if (email && !/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(email)) fail('invalid-argument', 'That email address doesn’t look right.');
    const key = uid || `email:${email}`;
    await db.doc(`bans/${key}`).set({
      uid, email, name: artist?.name || target?.name || '', reason: String(reason || '').slice(0, 500), by: user.uid, hidden: !!hide, at: ts(),
    });
    if (email) await db.doc(`bannedEmails/${email}`).set({ key, at: ts() });
    if (uid) {
      // a banned person loses admin and door-team access, and leaves group admin lists
      if (await get(`admins/${uid}`)) await db.doc(`admins/${uid}`).delete();
      const teams = await db.collection('doorStaff').where('uid', '==', uid).get();
      for (const d of teams.docs) await db.doc(`doorStaff/${d.id}`).delete();
      if (hide) await setHidden(uid, true);
    }
    return { key };
  }

  async function unbanUser(user, { key }) {
    await requireAdmin(user);
    const b = await get(`bans/${key}`);
    if (!b) fail('not-found', 'That ban is already gone.');
    await db.doc(`bans/${key}`).delete();
    if (b.email) await db.doc(`bannedEmails/${b.email}`).delete();
    if (b.uid && b.hidden) await setHidden(b.uid, false);
    return { ok: true };
  }

  // ---------- members (site admins) ----------
  // Everyone with an account: sign-in accounts merged with their profile, artist page, studio, admin and ban status.
  async function listMembers(user) {
    await requireAdmin(user);
    const all = async name => (await db.collection(name).get()).docs.map(d => ({ id: d.id, ...d.data() }));
    const [users, artists, studios, admins, bans] = await Promise.all(['users', 'artists', 'studios', 'admins', 'bans'].map(all));
    let accounts = [], accountsOk = !!listAuthUsers;
    if (listAuthUsers) { try { accounts = await listAuthUsers(); } catch { accountsOk = false; } }
    const by = new Map();
    const row = id => { if (!by.has(id)) by.set(id, { uid: id, name: '', email: '', roles: [] }); return by.get(id); };
    for (const a of accounts) {
      const r = row(a.localId);
      Object.assign(r, { email: a.email || '', name: a.displayName || '', emailVerified: !!a.emailVerified, disabled: !!a.disabled,
        joinedAt: a.createdAt ? Number(a.createdAt) : null, lastSignIn: a.lastLoginAt ? Number(a.lastLoginAt) : null,
        providers: (a.providerUserInfo || []).map(p => p.providerId === 'google.com' ? 'Google' : p.providerId === 'password' ? 'Email' : p.providerId) });
    }
    for (const u of users) { const r = row(u.id); r.name ||= u.name || ''; r.email ||= u.email || ''; r.roles = u.roles || []; r.city = u.city || ''; r.joinedAt ??= L.toMs(u.createdAt) || null; }
    for (const a of artists) { const r = row(a.id); r.artist = a.name || 'Artist'; r.hidden = !!a.hidden; r.name ||= a.name || ''; }
    for (const s of studios) { const r = row(s.id); r.studio = s.name || 'Studio'; r.name ||= s.name || ''; }
    for (const a of admins) row(a.id).admin = true;
    const banByEmail = new Map(bans.filter(b => b.email).map(b => [b.email, b.id]));
    for (const b of bans) if (b.uid) row(b.uid).banned = b.id;
    const members = [...by.values()].map(r => ({ ...r, banned: r.banned || (r.email && banByEmail.get(r.email.toLowerCase())) || '' }))
      .sort((a, b) => (b.joinedAt || 0) - (a.joinedAt || 0));
    return { members, accountsOk };
  }

  // ---------- admins ----------
  // The first admin: someone signed in with an email from the server's ADMIN_EMAILS list. After that,
  // admins add other admins in the app (firestore.rules lets admins write admins/{uid}).
  async function claimAdmin(user) {
    const list = String(adminEmails || '').split(',').map(e => e.trim().toLowerCase()).filter(Boolean);
    if (!list.length) fail('failed-precondition', 'No admin emails are set on the server yet.');
    if (!user.email || !list.includes(String(user.email).toLowerCase())) fail('permission-denied', 'This account isn’t on the admin list. Ask an admin to add you.');
    if (user.emailVerified === false) fail('permission-denied', 'Verify your email address first, or sign in with Google.');
    await db.doc(`admins/${user.uid}`).set({ name: user.name || '', email: user.email, addedBy: 'server', at: ts() }, { merge: true });
    if (!(await get('groups/rmp'))) {
      await db.doc('groups/rmp').set({
        name: 'RMP', fullName: 'Remunerative Media Productions', color: '#ff4fa3', logoURL: 'images/rmp-logo.jpg',
        site: 'https://remmed.io/', description: 'A joint venture production team in Huntsville, Alabama and Atlanta, Georgia, supporting artists in music and media.',
        createdAt: ts(),
      });
    }
    return { admin: true };
  }

  // ---------- seller integrations ----------
  // Any artist, DJ, host or coordinator can send their own shows' sales to their own Meta Pixel / Conversions API, and to a webhook
  // (Zapier, Make, Google Sheets, their own server). Settings: integrations/{uid} (they can read it);
  // the Meta token: integrationSecrets/{uid} (server only). Deliveries never block or break a sale.
  // what can be sent: kinds of update, and optional parts of each (see hookData)
  const HOOK_EVENTS = ['ticket.purchased', 'ticket.checked_in', 'ticket.transferred', 'event.sold_out', 'event.cancelled', 'waitlist.joined', 'review.posted', 'merch.purchased'];
  const HOOK_FIELDS = ['buyer_name', 'buyer_email', 'buyer_id', 'ticket_details', 'source', 'event_details', 'event_totals'];
  // a failed update is tried again after 5 minutes, 30 minutes, 2 hours and 12 hours
  const HOOK_RETRY = [5, 30, 120, 720].map(m => m * 60e3);
  const HOOK_LOG = 25;
  const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
  const newSecret = () => 'ndsec_' + hex(crypto.getRandomValues(new Uint8Array(24)));
  const hmac = async (secret, msg) => {
    const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return hex(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg)));
  };
  function okHookUrl(u) {
    try {
      const x = new URL(u);
      if (x.protocol !== 'https:' || x.username || x.password || u.length > 500) return false;
      const h = x.hostname.toLowerCase();
      return !(h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || /^(\d+\.){3}\d+$/.test(h) || h.includes(':'));
    } catch { return false; }
  }
  const withTimeout = (p, ms = 4000) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('timed out')), ms))]);
  const graphTarget = (pixelId, token, testCode) => ({ pixelId, token, testCode, send: async body => {
    const r = await withTimeout(fx(`https://graph.facebook.com/v21.0/${encodeURIComponent(pixelId)}/events?access_token=${encodeURIComponent(token)}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
    if (!r.ok) throw new Error(`Meta returned ${r.status}`);
  } });

  async function saveIntegrations(user, d = {}) {
    const a = await get(`artists/${user.uid}`);
    if (!a) fail('permission-denied', 'Sales tracking is for artists, DJs, hosts and event coordinators. Set up your profile first.');
    const pixel = String(d.metaPixelId || '').trim();
    if (pixel && !/^\d{6,20}$/.test(pixel)) fail('invalid-argument', 'A Meta Pixel ID is a number, 6 to 20 digits. Find it in Meta Events Manager.');
    const url = String(d.webhookUrl || '').trim();
    if (url && !okHookUrl(url)) fail('invalid-argument', 'The web address has to start with https:// and be a public address.');
    const cur = (await get(`integrations/${user.uid}`)) || {};
    const sec = (await get(`integrationSecrets/${user.uid}`)) || {};
    let token = sec.metaToken || '';
    if (d.metaToken === null || !pixel) token = '';
    else if (typeof d.metaToken === 'string' && d.metaToken.trim()) {
      token = d.metaToken.trim();
      if (token.length < 20 || token.length > 600 || /\s/.test(token)) fail('invalid-argument', 'That doesn’t look like a Conversions API access token. Copy it again from Events Manager.');
    }
    let secret = cur.webhookSecret || '';
    if (!url) secret = ''; else if (!secret || d.rotateSecret) secret = newSecret();
    await db.doc(`integrationSecrets/${user.uid}`).set({ metaToken: token, updatedAt: ts() });
    await db.doc(`integrations/${user.uid}`).set({
      metaPixelId: pixel, hasMetaToken: !!token, metaTestCode: String(d.metaTestCode || '').trim().slice(0, 40),
      webhookUrl: url, webhookEvents: (d.webhookEvents || []).filter(e => HOOK_EVENTS.includes(e)), webhookFields: (d.webhookFields || []).filter(f => HOOK_FIELDS.includes(f)),
      webhookSecret: secret, lastDelivery: cur.lastDelivery || null, updatedAt: ts(),
    });
    // public, so the coordinator's event pages load their pixel in the browser
    if ((a.metaPixelId || '') !== pixel) await db.doc(`artists/${user.uid}`).update({ metaPixelId: pixel });
    return { ok: true, webhookSecret: secret };
  }

  // one attempt at one update. The body (and its id) stays the same on every retry, so receivers can ignore repeats.
  async function sendHook(integ, item) {
    const body = JSON.stringify({ id: item.id, type: item.type, created: item.created, attempt: (item.tries || 0) + 1, data: item.data });
    const t = Math.floor(now() / 1000);
    try {
      const r = await withTimeout(fx(integ.webhookUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'Nightdrive-Webhooks/2',
        'X-Nightdrive-Event': item.type, 'X-Nightdrive-Delivery': item.id, 'X-Nightdrive-Attempt': String((item.tries || 0) + 1),
        'X-Nightdrive-Signature': `t=${t},v1=${await hmac(integ.webhookSecret, `${t}.${body}`)}` }, body }));
      return { ok: r.ok, status: r.status };
    } catch { return { ok: false, status: 0 }; }
  }
  // keep the last HOOK_LOG updates per coordinator (server only), with what was sent, so failures can be retried and resent
  async function logHook(uid, item, res) {
    const ref = db.doc(`hookLog/${uid}`), cur = (await get(`hookLog/${uid}`)) || {};
    const tries = (item.tries || 0) + 1, wait = HOOK_RETRY[tries - 1];
    const next = res.ok || item.manual || wait == null ? 0 : now() + wait;
    const entry = { id: item.id, type: item.type, created: item.created, data: item.data, status: res.status, ok: res.ok, tries, next, at: now() };
    const items = [entry, ...(cur.items || []).filter(x => x.id !== item.id)].sort((a, b) => b.at - a.at).slice(0, HOOK_LOG);
    await ref.set({ items, pending: items.some(x => !x.ok && x.next), artistId: uid }, { merge: true });
    await db.doc(`integrations/${uid}`).update({ lastDelivery: { type: item.type, status: res.status, ok: res.ok, at: new Date(now()).toISOString() } }).catch(() => {});
    return entry;
  }
  async function postHook(uid, integ, type, data) {
    const item = { id: `evt_${hex(crypto.getRandomValues(new Uint8Array(10)))}`, type, created: new Date(now()).toISOString(), data, tries: 0 };
    const res = await sendHook(integ, item);
    await logHook(uid, item, res).catch(e => console.warn('hook log:', e.message));
    return res;
  }
  // the scheduled job: try failed updates again when they're due
  async function retryHooks() {
    let n = 0;
    for (const d of (await db.collection('hookLog').where('pending', '==', true).get()).docs.slice(0, 20)) {
      const uid = d.id, integ = await get(`integrations/${uid}`);
      const due = (d.data().items || []).filter(x => !x.ok && x.next && x.next <= now()).slice(0, 5);
      if (!integ?.webhookUrl || !integ.webhookSecret) { await d.ref.set({ pending: false }, { merge: true }); continue; }
      for (const x of due) { await logHook(uid, x, await sendHook(integ, x)); n++; }
    }
    return n;
  }

  // a stable, anonymous id for a buyer, the same across this coordinator's events (not across coordinators)
  const buyerId = async (uid, artistId) => uid ? 'byr_' + (await hmac(`nightdrive-buyer:${artistId}`, uid)).slice(0, 20) : '';
  const eventInfo = show => ({ id: show.id, title: show.title, starts_at: new Date(L.toMs(show.startsAt)).toISOString(), venue: show.venue || '', city: show.city || '', url: `${appUrl}/#/show/${show.id}` });
  const totals = show => ({ tickets_sold: show.sold || 0, capacity: show.capacity || 0, gross: (show.gross || 0) / 100, door_cash: (show.doorCash || 0) / 100, checked_in: show.checkedIn || 0, waitlist: show.waitCount || 0 });
  const iso = v => (L.toMs(v) ? new Date(L.toMs(v)).toISOString() : null);
  async function eventDetails(show) {
    const acts = (await db.collection('lineup').where('showId', '==', show.id).get()).docs.map(d => d.data()).filter(l => l.status === 'accepted').map(l => l.artistName);
    return {
      host: show.hostName || show.artistName || '', address: show.address || '', ages: show.ages || 'all ages', genre: show.genre || '',
      price: (show.price || 0) / 100, door_price: (show.doorPrice || 0) / 100, capacity: show.capacity || 0,
      ticket_types: (show.tiers || []).map(t => ({ id: t.id, name: t.name, price: (t.price || 0) / 100, quantity: t.qty || 0 })),
      lineup: [...new Set([show.hostName || show.artistName, ...acts, ...(show.otherArtists || []).map(x => x?.name || x)].filter(Boolean))],
      set_times: (show.setTimes || []).map(x => ({ name: x.name, starts_at: iso(x.at), ends_at: iso(x.end) })),
      sponsors: (show.sponsors || []).map(x => ({ name: x.name, credit: x.credit || 'Presented by' })),
    };
  }
  const ticketRow = t => ({ code: t.code, type: t.type === 'vip' ? 'guest_list' : t.type === 'giveaway' ? 'giveaway' : 'paid', tier: t.tierName || 'General admission', price: (t.price || 0) / 100,
    ...(t.due && !t.paidAt ? { due_at_door: t.due / 100 } : {}), early_bird: !!t.early, promo_code: t.promo || '', status: t.status });
  const channelOf = t => t.door ? (t.paidMethod === 'cash' ? 'door_cash' : t.paidMethod === 'card' ? 'door_card' : 'door') : t.type === 'giveaway' ? 'giveaway' : t.type === 'vip' ? 'guest_list' : t.payAtDoor ? 'reserved' : t.paymentIntent || t.creditSpend ? 'online' : 'free';
  const sourceOf = t => ({ channel: channelOf(t), ref: t.ref || '', ref_name: t.refName || (t.ref ? t.ref : '') });
  // the data for one update. f: the parts the coordinator chose; buyer: { uid, name, email }
  async function hookData(show, f, { buyer = null, tickets = null, extra = {} } = {}) {
    const out = { event: eventInfo(show), ...extra };
    if (f.has('event_details')) out.event.details = await eventDetails(show);
    if (buyer && (f.has('buyer_name') || f.has('buyer_email') || f.has('buyer_id'))) {
      out.buyer = { ...(f.has('buyer_id') && buyer.uid ? { id: await buyerId(buyer.uid, show.artistId) } : {}), ...(f.has('buyer_name') ? { name: buyer.name || '' } : {}), ...(f.has('buyer_email') && buyer.email ? { email: buyer.email } : {}) };
    }
    if (tickets?.length && f.has('ticket_details')) out.tickets = tickets.map(ticketRow);
    if (tickets?.length && f.has('source')) out.source = sourceOf(tickets[0]);
    if (f.has('event_totals')) out.totals = totals((await get(`shows/${show.id}`)) || show);
    return out;
  }
  const ticketsByCode = async codes => (await Promise.all((codes || []).map(c => get(`tickets/${c}`)))).filter(Boolean);
  // a sale of any kind (online, free RSVP, reservation, door, giveaway) and, if it filled the room, a sold-out update
  async function hookSale(showId, codes, { buyer = null, order = null } = {}) {
    const show = await get(`shows/${showId}`);
    if (!show || !codes?.length) return;
    show.id = showId;
    const tickets = await ticketsByCode(codes);
    const first = tickets[0] || {};
    await deliver(show.artistId, 'ticket.purchased', f => hookData(show, f, { buyer: buyer || { uid: first.fanId, name: first.fanName }, tickets,
      extra: { order: order || { quantity: codes.length, amount: tickets.reduce((a, t) => a + (t.price || 0), 0) / 100, currency: 'usd', channel: channelOf(first), ticket_codes: codes } } }));
    if (show.capacity && (show.sold || 0) >= show.capacity) {
      const log = (await get(`hookLog/${show.artistId}`)) || {};
      if (!(log.soldOut || {})[showId]) {
        await db.doc(`hookLog/${show.artistId}`).set({ soldOut: { ...(log.soldOut || {}), [showId]: now() } }, { merge: true });
        await deliver(show.artistId, 'event.sold_out', f => hookData(show, f, { extra: { sold_out_at: new Date(now()).toISOString() } }));
      }
    }
  }

  // send one update for a host's show, to their webhook and (for sales) their Meta Pixel
  async function deliver(artistId, type, build, metaPurchase) {
    try {
      const integ = await get(`integrations/${artistId}`);
      if (!integ) return;
      const jobs = [];
      if (integ.webhookUrl && integ.webhookSecret && (integ.webhookEvents || []).includes(type)) jobs.push(postHook(artistId, integ, type, await build(new Set(integ.webhookFields || []))));
      if (metaPurchase && integ.metaPixelId && integ.hasMetaToken) {
        const sec = await get(`integrationSecrets/${artistId}`);
        if (sec?.metaToken) jobs.push(metaEvent('Purchase', metaPurchase, graphTarget(integ.metaPixelId, sec.metaToken, integ.metaTestCode)));
      }
      await Promise.all(jobs);
    } catch (e) { console.warn('coordinator delivery:', e.message); }
  }

  const SAMPLE_SHOW = () => ({ id: 'example', title: 'Example event', startsAt: now() + 7 * 86400e3, venue: 'Example venue', city: 'Huntsville', address: '100 Example St', hostName: 'You', price: 1500, capacity: 200, sold: 42, gross: 63000, checkedIn: 0,
    setTimes: [{ name: 'Opener', at: now() + 7 * 86400e3 + 3600e3 }], sponsors: [{ name: 'Example Sponsor', credit: 'Presented by' }] });
  async function testIntegration(user, { type = 'ticket.purchased' } = {}) {
    const integ = await get(`integrations/${user.uid}`);
    if (!integ?.webhookUrl) fail('failed-precondition', 'Add a web address and save first.');
    if (!HOOK_EVENTS.includes(type)) type = 'ticket.purchased';
    const f = new Set(integ.webhookFields || []), show = SAMPLE_SHOW();
    const tk = [{ code: 'TEST-0001', fanId: 'sample', fanName: 'Sample Buyer', price: 1500, status: 'valid', paymentIntent: 'pi_test', ref: 'qr', refName: 'QR code' }, { code: 'TEST-0002', fanId: 'sample', fanName: 'Sample Buyer', price: 1500, status: 'valid', paymentIntent: 'pi_test', ref: 'qr', refName: 'QR code' }];
    const buyer = { uid: 'sample', name: 'Sample Buyer', email: 'buyer@example.com' };
    const extra = { 'ticket.purchased': { order: { session_id: 'cs_test', quantity: 2, amount: 30, currency: 'usd', channel: 'online', ticket_codes: tk.map(t => t.code) } },
      'ticket.checked_in': { ticket_code: 'TEST-0001', guest_list: false }, 'ticket.transferred': { ticket_code: 'TEST-0003', previous_code: 'TEST-0001' },
      'event.sold_out': { sold_out_at: new Date(now()).toISOString() }, 'event.cancelled': { refunded_payments: 12, tickets_refunded: 20 },
      'waitlist.joined': { quantity: 2, waiting: 9 }, 'review.posted': { rating: 5, text: 'Great night.' },
      'merch.purchased': { order: { id: 'ord_test', amount: 35, currency: 'usd', items: [{ name: 'Tour shirt', size: 'L', quantity: 1, price: 25 }, { name: 'Poster', quantity: 1, price: 10 }], pickup: true } } }[type];
    const data = await hookData(show, f, { buyer: ['event.sold_out', 'event.cancelled'].includes(type) ? null : buyer, tickets: ['ticket.purchased', 'ticket.checked_in'].includes(type) ? tk : null, extra: { test: true, ...extra } });
    if (f.has('event_details')) data.event.details = { ...data.event.details, lineup: ['You', 'Opener'] };
    const item = { id: `evt_test_${hex(crypto.getRandomValues(new Uint8Array(6)))}`, type, created: new Date(now()).toISOString(), data, tries: 0, manual: true };
    const res = await sendHook(integ, item);
    await logHook(user.uid, item, res);
    return res;
  }
  // the coordinator's recent updates, and sending one again by hand
  async function hookLog(user) {
    const a = await get(`artists/${user.uid}`);
    if (!a) fail('permission-denied', 'Sales tracking is for artists, DJs, hosts and event coordinators. Set up your profile first.');
    return { items: ((await get(`hookLog/${user.uid}`))?.items || []).map(x => ({ ...x, next: x.next || 0 })) };
  }
  async function resendHook(user, { id } = {}) {
    const integ = await get(`integrations/${user.uid}`);
    if (!integ?.webhookUrl || !integ.webhookSecret) fail('failed-precondition', 'Add a web address and save first.');
    const item = ((await get(`hookLog/${user.uid}`))?.items || []).find(x => x.id === id);
    if (!item) fail('not-found', 'That update isn’t in your recent list any more.');
    const res = await sendHook(integ, item);
    await logHook(user.uid, { ...item, manual: true }, res);
    return res;
  }

  // ---------- price breaks (admins) ----------
  // key: a seller's uid (artist or studio) or group_{gid}. Empty values mean the standard fee.
  async function setFees(user, { key, ticketPct, merchPct, bookingPct, until, note } = {}) {
    if (!(await get(`admins/${user.uid}`))) fail('permission-denied', 'Only admins can change fees.');
    key = String(key || '');
    if (!/^(group_)?[\w-]{1,128}$/.test(key)) fail('invalid-argument', 'Pick a seller.');
    const gid = key.startsWith('group_') ? key.slice(6) : null;
    const who = gid ? await get(`groups/${gid}`) : (await get(`artists/${key}`)) || (await get(`studios/${key}`));
    if (!who) fail('not-found', 'That seller doesn’t exist.');
    const vals = { ticketPct, merchPct, bookingPct }, out = {};
    for (const [k, v] of Object.entries(vals)) {
      if (v == null || v === '') continue;
      const n = Number(v), base = L.FEES[k];
      if (!Number.isFinite(n) || n < 0 || n > base) fail('invalid-argument', `Fees can only be lowered: enter 0 to ${base}%.`);
      out[k] = Math.round(n * 100) / 100;
    }
    const ref = db.collection('fees').doc(key);
    if (!Object.keys(out).length) { await ref.delete(); return { cleared: true }; }
    const untilMs = until ? L.toMs(/^\d{4}-\d{2}-\d{2}$/.test(until) ? `${until}T23:59:59Z` : until) : null;
    if (until && (!untilMs || untilMs < now())) fail('invalid-argument', 'The end date has to be in the future.');
    await ref.set({ ...out, until: untilMs ? new Date(untilMs).toISOString() : null,
      note: String(note || '').slice(0, 200), sellerName: who.name || '', kind: gid ? 'group' : (await get(`studios/${key}`)) && !(await get(`artists/${key}`)) ? 'studio' : 'artist',
      ...(gid ? { gid, groupAdmins: who.admins || [] } : {}), setBy: user.uid, updatedAt: ts() });
    return { ok: true };
  }

  // ---------- site earnings split ----------
  // A share of the site's own earnings (the application fees it keeps on every sale, from every seller) is paid to
  // RMP's payout account; the rest stays in the site's account. Once a day the server reads the site's application
  // fees from Stripe, works out RMP's share of each (after refunds), and transfers what's owed from the site's
  // available balance. Only the emails in splitOwners (the SPLIT_OWNERS Worker setting), signed in and verified,
  // can see or change it.
  const SHARE_GROUP = 'rmp';
  const splitList = () => String(splitOwners || '').split(',').map(e => e.trim().toLowerCase()).filter(Boolean);
  const isSplitOwner = user => !!user && user.emailVerified === true && splitList().includes(String(user.email || '').toLowerCase());
  function requireSplitOwner(user) {
    if (!user) fail('unauthenticated', 'Sign in first.');
    if (!isSplitOwner(user)) fail('permission-denied', 'This page isn’t available on your account.');
  }
  async function shareAccount() {
    const p = await get(`payouts/group_${SHARE_GROUP}`);
    return p?.stripeAccountId && p.ready ? p.stripeAccountId : null;
  }
  // The site's earnings ledger: one doc per month (siteFees/YYYY-MM, entries keyed by Stripe fee id), so a day's
  // sync is a handful of reads and writes however many sales there were. Each entry: a amount, r refunded,
  // c created (ms), acct seller's Stripe account, k kind of sale, p RMP's percentage, s RMP's share.
  const monthOf = ms => new Date(ms).toISOString().slice(0, 7);
  async function syncSiteSplit() {
    const split = await get('splits/site');
    const job = await get('jobs/siteSplit');
    const start = Number(split?.history?.[0]?.from) || Infinity;
    // first run: everything; after that, the last 120 days (to catch refunds)
    const since = job?.lastRun ? now() - 120 * 86400e3 : 0;
    let fees = [], after = null;
    for (let page = 0; page < 30; page++) {
      const r = await stripe.applicationFees.list({ limit: 100, ...(since ? { created: { gte: Math.floor(since / 1000) } } : {}), ...(after ? { starting_after: after } : {}) });
      fees = fees.concat(r.data || []);
      if (!r.has_more || !r.data?.length) break;
      after = r.data.at(-1).id;
    }
    const months = Object.fromEntries((await db.collection('siteFees').get()).docs.map(d => [d.id, d.data().fees || {}]));
    const changed = new Set();
    for (const f of fees) {
      if ((f.currency || 'usd') !== 'usd') continue;
      const c = (f.created || 0) * 1000, m = monthOf(c), ch = typeof f.charge === 'object' ? f.charge : null;
      const pct = c >= start ? L.sharePctAt(split, c) : 0;
      const e = { a: L.cents(f.amount), r: L.cents(f.amount_refunded), c, acct: f.account || '', k: ch?.payment_intent?.metadata?.kind || ch?.metadata?.kind || '', p: pct, s: L.feeShare(f, pct) };
      const cur = (months[m] ||= {})[f.id];
      if (cur && cur.a === e.a && cur.r === e.r && cur.s === e.s && (cur.k || !e.k)) continue;
      months[m][f.id] = cur ? { ...e, k: e.k || cur.k } : e;
      changed.add(m);
    }
    for (const m of changed) await db.doc(`siteFees/${m}`).set({ fees: months[m] });
    const all = Object.values(months).flatMap(x => Object.values(x));
    const earned = all.reduce((a, e) => a + e.a - e.r, 0), owed = all.reduce((a, e) => a + e.s, 0);
    const sent = await db.collection('siteTransfers').get();
    let paid = sent.docs.map(d => d.data()).filter(t => t.status === 'paid' || t.status === 'pending').reduce((a, t) => a + t.amount, 0);
    let due = owed - paid, transfer = null, error = '';
    const acct = await shareAccount();
    if (due >= 100 && !acct) error = 'RMP’s payout account isn’t set up yet.';
    else if (due >= 100) {
      try {
        const bal = await stripe.balance.retrieve();
        const avail = (bal.available || []).filter(b => b.currency === 'usd').reduce((a, b) => a + b.amount, 0);
        const amount = Math.min(due, avail);
        if (amount < 100) error = 'Waiting for the site’s Stripe balance to become available.';
        else {
          const ref = db.collection('siteTransfers').doc();
          await ref.set({ amount, status: 'pending', at: now(), destination: acct });
          try {
            const t = await stripe.transfers.create({ amount, currency: 'usd', destination: acct, description: 'RMP share of Nightdrive earnings', metadata: { kind: 'site_split', ref: ref.id } }, { idempotencyKey: `site_split_${ref.id}` });
            await ref.update({ status: 'paid', transferId: t.id });
            transfer = { amount, id: t.id }; paid += amount; due -= amount;
          } catch (e) { await ref.update({ status: 'failed', error: String(e.message || e).slice(0, 300) }); throw e; }
        }
      } catch (e) { error = String(e.message || e).slice(0, 300); }
    }
    await db.doc('jobs/siteSplit').set({ lastRun: now(), earned, owed, paid, due, error });
    return { earned, owed, paid, due, transfer, error };
  }
  // Rough earnings estimate for the page, from Nightdrive's own records (no Stripe calls): each card sale times the
  // site's fee for that kind of sale, after any price break. Cash at the door, comps, free tickets and refunds don't count.
  async function earningsEstimate() {
    const [tix, orders, bookings, breaks, prints] = await Promise.all([
      db.collection('tickets').select('price', 'status', 'door', 'paidMethod', 'createdAt', 'artistId', 'artistName').get(),
      db.collection('orders').select('total', 'status', 'createdAt', 'artistId', 'artistName', 'groupId').get(),
      db.collection('bookings').select('deposit', 'status', 'createdAt', 'studioId', 'studioName').get(),
      db.collection('fees').get(), db.collection('paperOrders').where('status', '==', 'done').get()]);
    const brk = Object.fromEntries(breaks.docs.map(d => [d.id, d.data()]));
    const fee = (kind, key, amount, at) => L.feeFor(amount, L.feePct(kind, brk[key], at));
    const out = [];
    for (const d of tix.docs) {
      const t = d.data(), a = L.cents(t.price), c = L.toMs(t.createdAt);
      if (!a || t.status === 'refunded' || (t.door && t.paidMethod === 'cash')) continue;
      out.push({ c, a, f: fee('ticket', t.artistId, a, c), k: t.door ? 'door' : 'ticket', who: t.artistName || 'Seller' });
    }
    for (const d of orders.docs) {
      const o = d.data(), a = L.cents(o.total), c = L.toMs(o.createdAt);
      if (!a || !['paid', 'shipped'].includes(o.status)) continue;
      out.push({ c, a, f: fee('merch', o.groupId ? `group_${o.groupId}` : o.artistId, a, c), k: 'merch', who: o.artistName || 'Seller' });
    }
    for (const d of bookings.docs) {
      const b = d.data(), a = L.cents(b.deposit), c = L.toMs(b.createdAt);
      if (!a || !['confirmed', 'completed'].includes(b.status)) continue;
      out.push({ c, a, f: fee('booking', b.studioId, a, c), k: 'booking', who: b.studioName || 'Studio' });
    }
    // print fees: Nightdrive keeps the whole fee (less Stripe's cut, roughly)
    for (const d of prints.docs) {
      const p = d.data(), a = L.cents(p.paid ?? p.fee), c = L.toMs(p.paidAt || p.createdAt);
      if (a) out.push({ c, a, f: Math.max(0, a - Math.round(a * 0.029) - 30), k: 'print', who: p.byName || 'Printer' });
    }
    return out.filter(e => e.c).sort((x, y) => y.c - x.c);
  }
  async function splitAccess(user) { return { allowed: isSplitOwner(user) }; }
  async function getSplit(user) {
    requireSplitOwner(user);
    const [split, job, g, acct, sent] = await Promise.all([get('splits/site'), get('jobs/siteSplit'), get(`groups/${SHARE_GROUP}`), shareAccount(), db.collection('siteTransfers').get()]);
    return {
      groupName: g?.name || 'RMP', payoutReady: !!acct, pct: L.sharePctAt(split, now()), started: split?.history?.[0]?.from || null,
      totals: job ? { earned: job.earned, owed: job.owed, paid: job.paid, due: job.due, lastRun: job.lastRun, error: job.error || '' } : null,
      transfers: sent.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => b.at - a.at).slice(0, 12),
      earnings: await earningsEstimate(),
      log: (split?.history || []).slice(-15).reverse(),
    };
  }
  async function setSplit(user, { pct } = {}) {
    requireSplitOwner(user);
    const n = Number(pct);
    if (pct === '' || pct == null || !Number.isFinite(n) || n < 0 || n > 100) fail('invalid-argument', 'Enter RMP’s share as 0 to 100%.');
    const cur = await get('splits/site');
    const entry = { from: now(), pct: Math.round(n * 10) / 10, by: String(user.email || '').toLowerCase() };
    await db.doc('splits/site').set({ history: [...(cur?.history || []), entry].slice(-60), updatedAt: now() });
    return getSplit(user);
  }
  async function sendSplitNow(user) {
    requireSplitOwner(user);
    return syncSiteSplit();
  }

  // ---------- giveaways ----------
  // Hosts make giveaways (tickets to one of their shows, or a merch item); fans enter from the show or artist page.
  // Drawing picks winners at random from the entries. Ticket winners get free tickets in My stuff;
  // merch winners are listed for the host with the contact they entered, to send the prize.
  async function drawGiveaway(user, { giveawayId, early = false } = {}) {
    const ref = db.doc(`giveaways/${giveawayId}`);
    const g = giveawayId && await get(`giveaways/${giveawayId}`);
    if (!g) fail('not-found', 'Giveaway not found.');
    if (g.hostId !== user.uid && !(await get(`admins/${user.uid}`))) fail('permission-denied', 'Only the host can draw winners.');
    if (g.status !== 'open') fail('failed-precondition', g.status === 'drawn' ? 'Winners were already drawn.' : 'This giveaway was cancelled.');
    if (L.toMs(g.endsAt) > now() && !early) fail('failed-precondition', 'Entries are still open. Draw early, or wait until it closes.');
    const entries = (await db.collection(`giveaways/${giveawayId}/entries`).get()).docs.map(d => ({ uid: d.id, ...d.data() })).filter(e => e.uid !== g.hostId);
    // Fisher–Yates shuffle, then take the first few
    for (let i = entries.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [entries[i], entries[j]] = [entries[j], entries[i]]; }
    const picked = entries.slice(0, Math.max(1, Math.min(20, Number(g.winners) || 1)));
    const winners = [];
    for (const e of picked) {
      if (g.kind === 'tickets') {
        const codes = await issueTickets({ showId: g.showId, qty: Math.max(1, Math.min(4, Number(g.qtyEach) || 1)), unit: 0, user: { uid: e.uid, name: e.name || '' }, noCap: true, extra: { type: 'giveaway', giveawayId } }).catch(() => null);
        if (!codes) break; // sold out: stop here
      }
      winners.push({ uid: e.uid, name: e.name || '' });
    }
    await ref.update({ status: 'drawn', drawnAt: ts(), winnerList: winners, entryCount: entries.length });
    await notify(winners.map(w => w.uid), { title: 'You won!', body: `You won ${g.kind === 'merch' ? g.itemName || 'the merch giveaway' : g.showTitle ? `tickets to ${g.showTitle}` : 'the giveaway'}${g.hostName ? ` from ${g.hostName}` : ''}.`, url: `/#/giveaway/${giveawayId}`, kind: 'giveaway', tag: `give-${giveawayId}` });
    return { winners, entries: entries.length };
  }

  // ---------- deleting an account ----------
  // Removes the person's profiles, listings and sign-in. Purchase records (tickets, orders, bookings, payments)
  // stay for tax and refunds, with names replaced. Refused while it would strand someone: upcoming shows with
  // tickets sold, tickets held for upcoming shows, studio sessions booked, or a group whose other members need an owner.

  // ---------- ticket transfers ----------
  // The holder makes a transfer link (optionally locked to one email). Whoever claims it gets the ticket under a
  // new code, so a screenshot of the old code stops working.
  const token = (n = 20) => { const c = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'; let s = ''; for (let i = 0; i < n; i++) s += c[Math.floor(rand() * c.length)]; return s; };
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  // Gifts: tickets bought for someone else. They're issued to the buyer as usual, then each gets a claim link
  // (a transfer marked as a gift, with an optional note and an optional email it's locked to).
  function giftFrom(user, show, data) {
    const g = data.gift;
    if (!g || typeof g !== 'object') return null;
    if (show.noTransfers) fail('failed-precondition', 'The host turned off ticket transfers for this show, so its tickets can’t be gifted.');
    const email = String(g.email || '').trim().toLowerCase(), note = String(g.note || '').replace(/\s+/g, ' ').trim().slice(0, 140);
    if (email && (!EMAIL_RE.test(email) || email.length > 200)) fail('invalid-argument', 'That email doesn’t look right.');
    if (email && email === String(user.email || '').toLowerCase()) fail('invalid-argument', 'That’s your own email. Leave it blank, or use theirs.');
    return { email, note };
  }
  async function makeGifts(user, codes, { email = '', note = '' } = {}) {
    const out = [];
    for (const code of codes || []) {
      const tk = await get(`tickets/${code}`);
      if (!tk || tk.transferId || tk.status !== 'valid') continue;
      const id = token();
      await db.doc(`transfers/${id}`).set({ code, showId: tk.showId, fromUid: user.uid, fromName: String(user.name || '').slice(0, 80), toEmail: email, gift: true, note, showTitle: tk.showTitle || '', artistName: tk.artistName || '', venue: tk.venue || '', startsAt: tk.startsAt || null, tierName: tk.tierName || '', due: 0, status: 'pending', createdAt: ts() });
      await db.doc(`tickets/${code}`).update({ transferId: id, gift: true });
      out.push({ id, code });
    }
    return out;
  }
  async function transferTicket(user, { code, email = '' } = {}) {
    code = L.normalizeCode(code);
    const tk = code && await get(`tickets/${code}`);
    if (!tk || tk.fanId !== user.uid) fail('not-found', 'That ticket isn’t yours.');
    if (tk.passCode) fail('failed-precondition', 'Tickets on a pass can’t be sent one at a time.');
    if (tk.status !== 'valid') fail('failed-precondition', 'Only unused tickets can be sent.');
    const show = await get(`shows/${tk.showId}`);
    if (!show || show.status === 'cancelled' || L.toMs(show.startsAt) < now() - 3 * 3600e3) fail('failed-precondition', 'This show isn’t taking transfers.');
    if (show.noTransfers) fail('failed-precondition', 'The host turned off ticket transfers for this show.');
    const link = id => `${appUrl}/#/claim/${id}`;
    if (tk.transferId) { const old = await get(`transfers/${tk.transferId}`); if (old?.status === 'pending') return { id: tk.transferId, link: link(tk.transferId), toEmail: old.toEmail || '' }; }
    email = String(email || '').trim().toLowerCase();
    if (email && (!EMAIL_RE.test(email) || email.length > 200)) fail('invalid-argument', 'That email doesn’t look right.');
    if (email && email === String(user.email || '').toLowerCase()) fail('invalid-argument', 'That’s your own email.');
    const id = token();
    await db.doc(`transfers/${id}`).set({ code, showId: tk.showId, fromUid: user.uid, fromName: (user.name || '').slice(0, 80), toEmail: email, showTitle: tk.showTitle || '', artistName: tk.artistName || '', venue: tk.venue || '', startsAt: tk.startsAt || null, tierName: tk.tierName || '', due: tk.due && !tk.paidAt ? tk.due : 0, status: 'pending', createdAt: ts() });
    await db.doc(`tickets/${code}`).update({ transferId: id });
    return { id, link: link(id), toEmail: email };
  }
  async function cancelTransfer(user, { id } = {}) {
    const tr = id && await get(`transfers/${id}`);
    if (!tr || tr.fromUid !== user.uid) fail('not-found', 'Transfer not found.');
    if (tr.status !== 'pending') fail('failed-precondition', tr.status === 'claimed' ? 'Your friend already claimed this ticket.' : 'This transfer was already cancelled.');
    await db.doc(`transfers/${id}`).update({ status: 'cancelled', cancelledAt: ts() });
    const tk = await get(`tickets/${tr.code}`);
    if (tk?.transferId === id) await db.doc(`tickets/${tr.code}`).update({ transferId: null, gift: false });
    return { ok: true };
  }
  async function claimTransfer(user, { id } = {}) {
    if (!/^[A-Za-z0-9]{10,40}$/.test(String(id || ''))) fail('invalid-argument', 'That transfer link isn’t valid.');
    const trRef = db.doc(`transfers/${id}`);
    const tr = await get(`transfers/${id}`);
    if (!tr) fail('not-found', 'That transfer link isn’t valid.');
    if (tr.status === 'claimed') { if (tr.toUid === user.uid) return { code: tr.newCode, showId: tr.showId, already: true }; fail('failed-precondition', 'Someone already claimed this ticket.'); }
    if (tr.status !== 'pending') fail('failed-precondition', 'The sender cancelled this transfer.');
    if (tr.fromUid === user.uid) fail('failed-precondition', 'You sent this ticket. To keep it, cancel the transfer from My stuff.');
    if (tr.toEmail && tr.toEmail !== String(user.email || '').toLowerCase()) fail('permission-denied', 'This ticket was sent to a different email. Sign in with that email to claim it.');
    const show = await get(`shows/${tr.showId}`);
    if (!show || show.status === 'cancelled') fail('failed-precondition', 'This show was cancelled.');
    if (show.maxPerPerson) {
      const mine = (await db.collection('tickets').where('fanId', '==', user.uid).get()).docs.filter(d => d.data().showId === tr.showId && d.data().status !== 'refunded').length;
      if (mine + 1 > show.maxPerPerson) fail('failed-precondition', `This show has a limit of ${show.maxPerPerson} tickets per person, and you already have ${mine}.`);
    }
    const oldRef = db.doc(`tickets/${tr.code}`), newCode = L.ticketCode(rand), newRef = db.doc(`tickets/${newCode}`);
    const ok = await db.runTransaction(async tx => {
      const [o, t] = [await tx.get(oldRef), await tx.get(trRef)];
      if (!o.exists || !t.exists || t.data().status !== 'pending') return false;
      const old = o.data();
      if (old.status !== 'valid' || old.transferId !== id) return false;
      const { transferId, gift, ...keep } = old;
      tx.create(newRef, { ...keep, code: newCode, fanId: user.uid, fanName: user.name || '', transferredAt: ts(), transferredFrom: old.fanName || '', ...(gift ? { gifted: true } : {}) });
      tx.delete(oldRef);
      tx.update(trRef, { status: 'claimed', toUid: user.uid, toName: (user.name || '').slice(0, 80), newCode, claimedAt: ts() });
      return true;
    });
    if (!ok) fail('failed-precondition', 'This ticket can’t be claimed anymore. It may have been used or refunded.');
    // a printed or bundle ticket: its batch now lists the new code
    if (tr.bundle) {
      const bref = db.doc(`paperBatches/${tr.bundle}`), b = await get(`paperBatches/${tr.bundle}`);
      if (b) await bref.update({ items: b.items.map(i => i.code === tr.code ? { ...i, code: newCode, claimed: true, buyer: i.buyer || (user.name || '').slice(0, 60) } : i) });
    }
    await deliver(show.artistId, 'ticket.transferred', async f => {
      const tk = await get(`tickets/${newCode}`);
      const d = await hookData({ ...show, id: tr.showId }, f, { buyer: { uid: user.uid, name: user.name || '', email: user.email || '' }, tickets: tk ? [tk] : null, extra: { ticket_code: newCode, previous_code: tr.code } });
      if (f.has('buyer_name') || f.has('buyer_id')) d.from = { ...(f.has('buyer_id') ? { id: await buyerId(tr.fromUid, show.artistId) } : {}), ...(f.has('buyer_name') ? { name: tr.fromName || '' } : {}) };
      return d;
    });
    await notify([tr.fromUid], { title: 'Your ticket was claimed', body: `${user.name || 'Your friend'} claimed the ticket you sent for ${tr.showTitle || 'the show'}.`, url: '/#/me', kind: 'transfer' });
    return { code: newCode, showId: tr.showId };
  }

  // ---------- calendar feeds ----------
  // Each person gets a private feed address (/cal/<key>.ics) with their tickets and the artists and groups they
  // follow. The key is the only thing that unlocks it; making a new one stops the old address working.
  async function calendarLink(user, { reset = false } = {}) {
    if (!user) fail('unauthenticated', 'Sign in first.');
    const ref = db.doc(`calendars/${user.uid}`), cur = await ref.get();
    if (cur.exists && cur.data().key && !reset) return { key: cur.data().key };
    const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789', bytes = new Uint8Array(28);
    (globalThis.crypto?.getRandomValues ? globalThis.crypto.getRandomValues(bytes) : bytes.forEach((_, i) => { bytes[i] = Math.floor(rand() * 256); }));
    let key = ''; bytes.forEach(b => { key += abc[b % abc.length]; });
    await ref.set({ key, createdAt: ts() });
    return { key };
  }
  // kind: 'me' (id is a feed key), 'artist' or 'group'. Returns { name, shows: [{ ...show, id, mine }] } or null.
  async function calendarFeed(kind, id) {
    const from = now() - 30 * 86400e3, to = now() + 400 * 86400e3;
    // private (unlisted) shows only show up in someone's own feed
    const ok = s => s && !s.hidden && (!s.private || kind === 'me') && L.isAnnounced(s, now()) && L.toMs(s.startsAt) >= from && L.toMs(s.startsAt) <= to;
    const docs = async q => (await q.get()).docs.map(d => ({ ...d.data(), id: d.id }));
    const byId = new Map();
    const add = (list, mine = false) => list.filter(ok).forEach(s => { const had = byId.get(s.id); byId.set(s.id, { ...s, mine: mine || had?.mine || false }); });
    // shows an artist hosts, plus the ones they're on the lineup for
    const artistShows = async aid => {
      const [own, lu] = await Promise.all([docs(db.collection('shows').where('artistId', '==', aid)), docs(db.collection('lineup').where('artistId', '==', aid).where('status', '==', 'accepted'))]);
      const guest = await Promise.all(lu.filter(l => L.toMs(l.startsAt) >= from).slice(0, 30).map(async l => { const d = await db.doc(`shows/${l.showId}`).get(); return d.exists ? { ...d.data(), id: d.id } : null; }));
      return [...own, ...guest.filter(Boolean)];
    };
    if (kind === 'artist') {
      const a = await db.doc(`artists/${id}`).get();
      if (!a.exists || a.data().hidden || a.data().retired) return null;
      add(await artistShows(id));
      return { name: `${a.data().name} on Nightdrive`, shows: [...byId.values()] };
    }
    if (kind === 'group') {
      const g = await db.doc(`groups/${id}`).get();
      if (!g.exists || g.data().hidden) return null;
      add(await docs(db.collection('shows').where('hostGroup', '==', id)));
      return { name: `${g.data().name} on Nightdrive`, shows: [...byId.values()] };
    }
    if (!/^[A-Za-z0-9]{20,40}$/.test(id || '')) return null;
    const cal = (await db.collection('calendars').where('key', '==', id).get()).docs[0];
    if (!cal) return null;
    const uid = cal.id;
    const [tix, follows] = await Promise.all([docs(db.collection('tickets').where('fanId', '==', uid)), docs(db.collection('follows').where('fanId', '==', uid))]);
    const showIds = [...new Set(tix.filter(t => !['refunded', 'void', 'transferred'].includes(t.status)).map(t => t.showId))].slice(0, 60);
    add((await Promise.all(showIds.map(async sid => { const d = await db.doc(`shows/${sid}`).get(); return d.exists ? { ...d.data(), id: d.id } : null; }))).filter(Boolean), true);
    const artists = [...new Set(follows.map(f => f.artistId).filter(Boolean))].slice(0, 40), groups = [...new Set(follows.map(f => f.groupId).filter(Boolean))].slice(0, 20);
    const lists = await Promise.all([...artists.map(artistShows), ...groups.map(g => docs(db.collection('shows').where('hostGroup', '==', g)))]);
    lists.forEach(l => add(l.filter(s => s.status !== 'cancelled')));
    return { name: 'My Nightdrive shows', shows: [...byId.values()] };
  }

  // ---------- spotlight: photos and reviews from recent shows ----------
  // Public. Looks back `days` for new pictures and reviews, and ranks the shows they belong to.
  // Pictures come back as ids (the bytes are served from /img/photo/<id>), unless withPhotos (demo mode).
  async function spotlight({ days = 45, max = 12, withPhotos = false } = {}) {
    const t = now(), since = t - days * 86400e3;
    let pq = db.collection('showPhotos').where('at', '>=', new Date(since));
    if (!withPhotos && pq.select) pq = pq.select('showId', 'caption', 'at');
    const [ps, rs] = await Promise.all([pq.get(), db.collection('reviews').where('at', '>=', since).get()]);
    const photos = ps.docs.map(d => ({ id: d.id, ...d.data() })), reviews = rs.docs.map(d => d.data());
    const ids = [...new Set([...photos.map(p => p.showId), ...reviews.map(r => r.showId)])].filter(Boolean).slice(0, 80);
    if (!ids.length) return { shows: [], at: t };
    const snaps = db.getAll ? await db.getAll(ids.map(id => `shows/${id}`)) : await Promise.all(ids.map(id => db.doc(`shows/${id}`).get()));
    const first = n => { const [a, b] = String(n || 'Fan').trim().split(/\s+/); return b ? `${a} ${b[0]}.` : a; };
    const shows = [];
    snaps.forEach((snap, i) => {
      const s = snap?.exists ? snap.data() : null, id = ids[i];
      if (!s || s.hidden || s.status === 'cancelled' || !L.isAnnounced(s, t) || L.toMs(s.startsAt) > t) return;
      const ph = photos.filter(p => p.showId === id).sort((a, b) => L.toMs(a.at) - L.toMs(b.at)).slice(0, 12);
      const rv = reviews.filter(r => r.showId === id);
      const avg = rv.length ? Math.round(rv.reduce((a, r) => a + r.rating, 0) / rv.length * 10) / 10 : 0;
      const quotes = rv.filter(r => r.rating >= 4 && String(r.text || '').trim().length >= 12).sort((a, b) => b.rating - a.rating || String(b.text).length - String(a.text).length)
        .slice(0, 3).map(r => ({ name: first(r.name), rating: r.rating, text: String(r.text).trim().slice(0, 280) }));
      if (!ph.length && !quotes.length) return;
      shows.push({ id, title: s.title || '', artistId: s.artistId, artistName: s.hostName || s.artistName || '', hostGroup: s.hostGroup || '', venue: s.venue || '', city: s.city || '',
        startsAt: L.toMs(s.startsAt), flyer: !!s.photoURL, rating: avg, reviews: rv.length, quotes,
        photos: ph.map(p => ({ id: p.id, caption: p.caption || '', ...(withPhotos ? { src: p.photo } : {}) })),
        score: ph.length * 2 + quotes.length * 4 + rv.length + avg - (t - L.toMs(s.startsAt)) / (7 * 86400e3) });
    });
    shows.sort((a, b) => b.score - a.score);
    return { shows: shows.slice(0, max).map(({ score, ...x }) => x), at: t };
  }
  async function photoBytes(id) {
    const p = await get(`showPhotos/${id}`);
    return p?.photo || '';
  }

  // ---------- fan pictures ----------
  // People with a ticket add pictures to a show's page from the start of the show until 30 days after. They wait
  // in photoQueue until the show's host (or an admin) approves them; approved ones join showPhotos with a credit.
  const PHOTO_MAX = 30, FAN_PHOTO_MAX = 6, PHOTO_DAYS = 30;
  const PHOTO_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
  async function submitShowPhoto(user, { showId, photo, caption = '' } = {}) {
    const show = showId && await get(`shows/${showId}`);
    if (!show) fail('not-found', 'That show doesn’t exist.');
    if (show.status === 'cancelled') fail('failed-precondition', 'This show was cancelled.');
    const start = L.toMs(show.startsAt);
    if (now() < start) fail('failed-precondition', 'You can add pictures once the show starts.');
    if (now() > start + PHOTO_DAYS * 86400e3) fail('failed-precondition', `Pictures for this show closed ${PHOTO_DAYS} days after it.`);
    if (show.artistId === user.uid) fail('failed-precondition', 'Add your own pictures straight to the gallery.');
    const has = (await db.collection('tickets').where('fanId', '==', user.uid).get()).docs.some(d => d.data().showId === showId && d.data().status !== 'refunded');
    if (!has) fail('permission-denied', 'Only people with a ticket can add pictures to this show.');
    photo = String(photo || '');
    if (photo.length > 350000 || !PHOTO_RE.test(photo)) fail('invalid-argument', 'That picture couldn’t be used. Try a JPEG or PNG.');
    caption = String(caption || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    const [queued, shown] = await Promise.all([
      db.collection('photoQueue').where('uid', '==', user.uid).get(),
      db.collection('showPhotos').where('showId', '==', showId).get(),
    ]);
    const mine = queued.docs.filter(d => d.data().showId === showId).length + shown.docs.filter(d => d.data().fanId === user.uid).length;
    if (mine >= FAN_PHOTO_MAX) fail('resource-exhausted', `You can add up to ${FAN_PHOTO_MAX} pictures to a show.`);
    const waiting = (await db.collection('photoQueue').where('showId', '==', showId).get()).size;
    if (waiting >= 60) fail('resource-exhausted', 'This show has a lot of pictures waiting for the host. Try again later.');
    const ref = db.collection('photoQueue').doc();
    await ref.set({ showId, artistId: show.artistId, showTitle: String(show.title || '').slice(0, 120), uid: user.uid, name: String(user.name || 'A fan').slice(0, 80), photo, caption, at: now() });
    if (!waiting) await notify([show.artistId], { title: 'Pictures to look at', body: `${user.name || 'A fan'} added pictures from ${show.title || 'your show'}. Approve them to put them on the show page.`, url: `/#/show/${showId}?pics=1`, kind: 'photos', tag: `photos_${showId}` });
    return { id: ref.id };
  }
  async function reviewShowPhoto(user, { id, approve } = {}) {
    if (!/^[A-Za-z0-9_-]{3,40}$/.test(String(id || ''))) fail('invalid-argument', 'That picture wasn’t found.');
    const q = await get(`photoQueue/${id}`);
    if (!q) fail('not-found', 'That picture was already handled.');
    const show = await get(`shows/${q.showId}`);
    if (show?.artistId !== user.uid && !(await get(`admins/${user.uid}`))) fail('permission-denied', 'Only the show’s host can approve its pictures.');
    if (approve) {
      const count = (await db.collection('showPhotos').where('showId', '==', q.showId).get()).size;
      if (count >= PHOTO_MAX) fail('resource-exhausted', `The show page holds ${PHOTO_MAX} pictures. Delete one to make room.`);
      await db.collection('showPhotos').doc(id).set({ showId: q.showId, artistId: show?.artistId || user.uid, photo: q.photo, caption: q.caption || '', fanId: q.uid, fanName: q.name || '', showTitle: q.showTitle || '', at: ts() });
    }
    await db.doc(`photoQueue/${id}`).delete();
    if (approve) await notify([q.uid], { title: 'Your picture is up', body: `Your picture from ${q.showTitle || 'the show'} is on the show page now.`, url: `/#/show/${q.showId}?pics=1`, kind: 'photos', tag: `photo_ok_${q.showId}` });
    return { ok: true, approved: !!approve };
  }

  // ---------- hype wall ----------
  // Short posts on a show's page from people with a ticket (and the host), from announcement until 12 hours after
  // the start. Anyone signed in can react. Posts are public; the poster, the host or an admin can delete them.
  const HYPE_REACTS = ['fire', 'heart', 'hands', 'lol'], HYPE_MAX = 10;
  const holdsTicket = async (uid, showId) => (await db.collection('tickets').where('fanId', '==', uid).get()).docs.some(d => d.data().showId === showId && d.data().status !== 'refunded');
  async function postHype(user, { showId, text } = {}) {
    text = String(text || '').replace(/\s+/g, ' ').trim();
    if (!text) fail('invalid-argument', 'Write something first.');
    if (text.length > 200) fail('invalid-argument', 'Keep it to 200 characters.');
    const show = showId && await get(`shows/${showId}`);
    if (!show || !L.isAnnounced(show, now())) fail('not-found', 'That show doesn’t exist.');
    if (show.status === 'cancelled') fail('failed-precondition', 'This show was cancelled.');
    if (now() > L.toMs(show.startsAt) + 12 * 3600e3) fail('failed-precondition', 'The hype wall for this show is closed.');
    const host = show.artistId === user.uid;
    if (!host && !await holdsTicket(user.uid, showId)) fail('permission-denied', 'Get a ticket to post on the hype wall.');
    const mine = (await db.collection('hype').where('uid', '==', user.uid).get()).docs.filter(d => d.data().showId === showId);
    if (mine.length >= HYPE_MAX) fail('resource-exhausted', `You can post up to ${HYPE_MAX} times on a show’s hype wall.`);
    if (mine.some(d => (d.data().at || 0) > now() - 30e3)) fail('resource-exhausted', 'Give it a few seconds between posts.');
    const ref = db.collection('hype').doc();
    await ref.set({ showId, artistId: show.artistId, showTitle: String(show.title || '').slice(0, 120), uid: user.uid, name: String(user.name || 'A fan').slice(0, 80), host, text, reacts: {}, at: now() });
    return { id: ref.id };
  }
  async function reactHype(user, { id, react } = {}) {
    if (!HYPE_REACTS.includes(react)) fail('invalid-argument', 'Pick a reaction.');
    if (!/^[A-Za-z0-9_-]{3,40}$/.test(String(id || ''))) fail('not-found', 'That post was deleted.');
    const ref = db.doc(`hype/${id}`);
    return db.runTransaction(async tx => {
      const s = await tx.get(ref);
      if (!s.exists) fail('not-found', 'That post was deleted.');
      const reacts = { ...(s.data().reacts || {}) }, list = reacts[react] || [];
      const on = !list.includes(user.uid);
      reacts[react] = on ? [...list, user.uid].slice(-1000) : list.filter(u => u !== user.uid);
      tx.update(ref, { reacts });
      return { on, count: reacts[react].length };
    });
  }

  // ---------- meetup plans ----------
  // A plan is a few friends meeting up for one show: where, when, who's in, and a small chat (plans/{id}/msgs).
  // Only its members and the friends invited to it can see it. The creator invites friends; invited friends join
  // or pass; anyone can leave (if the creator leaves, the next member takes over; the last one out ends it).
  const PLAN_INVITES = 20;
  const friendOf = async (a, b) => { const f = await get(`friendships/${[a, b].sort().join('_')}`); return f?.status === 'accepted' ? f : null; };
  function planFields(d) {
    const out = {};
    if ('place' in d) out.place = String(d.place || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if ('note' in d) out.note = String(d.note || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if ('meetAt' in d) {
      const t = d.meetAt === '' || d.meetAt == null ? null : Number(d.meetAt);
      if (t != null && !Number.isFinite(t)) fail('invalid-argument', 'Pick a time to meet.');
      out.meetAt = t;
    }
    return out;
  }
  async function addInvites(user, plan, uids) {
    const ids = [...new Set((Array.isArray(uids) ? uids : []).map(String))].filter(u => u && u !== user.uid && !plan.members.includes(u) && !plan.invited.includes(u));
    if (plan.invited.length + plan.members.length + ids.length > PLAN_INVITES + 1) fail('invalid-argument', `A plan can have up to ${PLAN_INVITES + 1} people.`);
    const names = {}, ok = [];
    for (const u of ids) { const f = await friendOf(user.uid, u); if (!f) fail('permission-denied', 'You can only invite your friends.'); names[u] = String(f.names?.[u] || 'Friend').slice(0, 80); ok.push(u); }
    return { ok, names };
  }
  async function createPlan(user, data = {}) {
    const show = data.showId && await get(`shows/${data.showId}`);
    if (!show || !L.isAnnounced(show, now())) fail('not-found', 'That show doesn’t exist.');
    if (show.status === 'cancelled' || now() > L.toMs(show.startsAt) + 3 * 3600e3) fail('failed-precondition', 'This show isn’t coming up.');
    const mine = (await db.collection('plans').where('ownerId', '==', user.uid).get()).docs.filter(d => d.data().showId === data.showId).length;
    if (mine >= 5) fail('resource-exhausted', 'You already made 5 plans for this show.');
    const base = { members: [user.uid], invited: [] };
    const { ok, names } = await addInvites(user, base, data.invite);
    if (!ok.length) fail('invalid-argument', 'Invite at least one friend.');
    const ref = db.collection('plans').doc();
    const plan = { showId: data.showId, showTitle: String(show.title || '').slice(0, 120), venue: String(show.venue || '').slice(0, 80), startsAt: L.toMs(show.startsAt),
      ownerId: user.uid, ownerName: String(user.name || 'A friend').slice(0, 80), place: '', note: '', meetAt: null, ...planFields(data),
      members: [user.uid], invited: ok, names: { [user.uid]: String(user.name || 'A friend').slice(0, 80), ...names }, at: now(), updatedAt: now() };
    await ref.set(plan);
    await notify(ok, { title: `${plan.ownerName} made a plan`, body: `For ${plan.showTitle}${plan.place ? `, meeting at ${plan.place}` : ''}. Are you in?`, url: `/#/plan/${ref.id}`, kind: 'plan', tag: `plan_${ref.id}` });
    return { id: ref.id };
  }
  async function planFor(user, id) {
    if (!/^[A-Za-z0-9_-]{3,40}$/.test(String(id || ''))) fail('not-found', 'That plan doesn’t exist anymore.');
    const p = await get(`plans/${id}`);
    if (!p || (!p.members.includes(user.uid) && !p.invited.includes(user.uid))) fail('not-found', 'That plan doesn’t exist anymore.');
    return p;
  }
  async function updatePlan(user, data = {}) {
    const p = await planFor(user, data.id);
    if (p.ownerId !== user.uid) fail('permission-denied', `Only ${p.ownerName} can change the plan.`);
    const patch = planFields(data);
    let added = [];
    if (data.invite) { const { ok, names } = await addInvites(user, p, data.invite); added = ok; patch.invited = [...p.invited, ...ok]; patch.names = { ...p.names, ...names }; }
    await db.doc(`plans/${data.id}`).update({ ...patch, updatedAt: now() });
    if (added.length) await notify(added, { title: `${p.ownerName} made a plan`, body: `For ${p.showTitle}. Are you in?`, url: `/#/plan/${data.id}`, kind: 'plan', tag: `plan_${data.id}` });
    const changed = ['place', 'meetAt'].some(k => k in patch && patch[k] !== p[k]);
    if (changed) await notify(p.members.filter(u => u !== user.uid), { title: 'The plan changed', body: `${p.showTitle}: ${patch.place ?? p.place ?? ''}`.trim(), url: `/#/plan/${data.id}`, kind: 'plan', tag: `plan_${data.id}` });
    return { ok: true };
  }
  async function answerPlan(user, { id, join } = {}) {
    const p = await planFor(user, id), ref = db.doc(`plans/${id}`);
    if (join) {
      if (p.members.includes(user.uid)) return { ok: true };
      await ref.update({ members: [...p.members, user.uid], invited: p.invited.filter(u => u !== user.uid), names: { ...p.names, [user.uid]: String(user.name || p.names?.[user.uid] || 'Friend').slice(0, 80) }, updatedAt: now() });
      await notify(p.members, { title: `${user.name || 'A friend'} is in`, body: `For ${p.showTitle}.`, url: `/#/plan/${id}`, kind: 'plan', tag: `plan_${id}` });
      return { ok: true };
    }
    const members = p.members.filter(u => u !== user.uid), invited = p.invited.filter(u => u !== user.uid);
    if (!members.length) { await ref.delete(); for (const m of (await db.collection(`plans/${id}/msgs`).get()).docs) await m.ref.delete(); return { ended: true }; }
    const owner = p.ownerId === user.uid ? members[0] : p.ownerId;
    await ref.update({ members, invited, ownerId: owner, ownerName: owner === p.ownerId ? p.ownerName : p.names?.[owner] || 'Friend', updatedAt: now() });
    return { ok: true };
  }
  async function planMsg(user, { id, text } = {}) {
    const p = await planFor(user, id);
    if (!p.members.includes(user.uid)) fail('permission-denied', 'Join the plan to chat.');
    text = String(text || '').trim();
    if (!text) fail('invalid-argument', 'Write a message.');
    if (text.length > 500) fail('invalid-argument', 'Keep messages to 500 characters.');
    const ref = db.collection(`plans/${id}/msgs`).doc();
    await ref.set({ uid: user.uid, name: String(user.name || 'Friend').slice(0, 80), text, at: now() });
    await db.doc(`plans/${id}`).update({ lastMsgAt: now(), lastMsg: `${String(user.name || 'Friend').split(' ')[0]}: ${text.slice(0, 80)}` });
    await notify(p.members.filter(u => u !== user.uid), { title: `${user.name || 'A friend'} in your plan`, body: text.slice(0, 140), url: `/#/plan/${id}`, kind: 'plan', tag: `planmsg_${id}` });
    return { id: ref.id };
  }

  // ---------- reviews ----------
  // People with a ticket rate a show (1 to 5 stars) once it has started, for up to 60 days. One review per person per show.
  async function postReview(user, { showId, rating, text = '' } = {}) {
    rating = Number(rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) fail('invalid-argument', 'Pick 1 to 5 stars.');
    text = String(text || '').trim().slice(0, 1000);
    const show = showId && await get(`shows/${showId}`);
    if (!show) fail('not-found', 'That show doesn’t exist.');
    const start = L.toMs(show.startsAt);
    if (now() < start) fail('failed-precondition', 'You can review this show once it starts.');
    if (now() > start + 60 * 86400e3) fail('failed-precondition', 'Reviews for this show are closed.');
    if (show.status === 'cancelled') fail('failed-precondition', 'This show was cancelled.');
    if (show.artistId === user.uid) fail('failed-precondition', 'You can’t review your own show.');
    const has = (await db.collection('tickets').where('fanId', '==', user.uid).get()).docs.some(d => d.data().showId === showId && d.data().status !== 'refunded');
    if (!has) fail('permission-denied', 'Only people with a ticket can review this show.');
    const ref = db.doc(`reviews/${showId}_${user.uid}`);
    const prev = await get(`reviews/${showId}_${user.uid}`);
    await ref.set({ showId, showTitle: show.title || '', artistId: show.artistId, hostGroup: show.hostGroup || '', uid: user.uid, name: (user.name || 'Fan').slice(0, 80), rating, text, at: now(), ...(prev ? { createdAt: prev.createdAt || ts(), editedAt: ts(), reply: prev.reply || '' } : { createdAt: ts() }) });
    await deliver(show.artistId, 'review.posted', f => hookData({ ...show, id: showId }, f, { buyer: { uid: user.uid, name: user.name || '' }, extra: { rating, text, edited: !!prev } }));
    return { ok: true };
  }

  // ---------- messages to fans ----------
  // A host sends an update to everyone holding a ticket to one of their shows, or to their followers.
  // One message document lists its recipients; fans read the ones addressed to them.
  // groupId: send as a group (its admins only): to the group's followers, or ticket holders of a group event.
  async function messageFans(user, { showId = '', audience, title, body, groupId = '' } = {}) {
    title = String(title || '').trim(); body = String(body || '').trim();
    if (!title || title.length > 100) fail('invalid-argument', 'Add a subject (up to 100 characters).');
    if (!body || body.length > 2000) fail('invalid-argument', 'Write a message (up to 2,000 characters).');
    const me = await get(`artists/${user.uid}`);
    const group = groupId ? await get(`groups/${groupId}`) : null;
    if (groupId && !group) fail('not-found', 'That group doesn’t exist.');
    const groupAdmin = !!group && (group.ownerId === user.uid || (group.admins || []).includes(user.uid) || !!(await get(`admins/${user.uid}`)));
    if (group && !groupAdmin) fail('permission-denied', `Only ${group.name}’s admins can message its fans.`);
    const managing = !group && audience === 'tickets' && showId && await teamRole(user.uid, showId) === 'manager';
    if (!me && !group && !managing) fail('permission-denied', 'Only artists, DJs and event coordinators can message fans.');
    const recent = (await db.collection('messages').where('fromId', '==', user.uid).get()).docs.filter(d => (d.data().at || 0) > now() - 86400e3).length;
    if (recent >= 10) fail('resource-exhausted', 'You can send up to 10 messages a day. Try again tomorrow.');
    let to = [], show = null;
    if (audience === 'tickets') {
      show = showId && await get(`shows/${showId}`);
      if (!show || !(group ? show.hostGroup === groupId : show.artistId === user.uid || managing)) fail('permission-denied', group ? `That isn’t a ${group.name} event.` : 'That isn’t your show.');
      to = (await db.collection('tickets').where('showId', '==', showId).get()).docs.map(d => d.data()).filter(t => t.status !== 'refunded' && t.fanId).map(t => t.fanId);
    } else if (audience === 'followers') {
      to = (await db.collection('follows').where(group ? 'groupId' : 'artistId', '==', group ? groupId : user.uid).get()).docs.map(d => d.data().fanId).filter(Boolean);
    } else fail('invalid-argument', 'Choose who gets the message.');
    to = [...new Set(to)].filter(u => u !== user.uid).slice(0, 20000);
    if (!to.length) fail('failed-precondition', audience === 'tickets' ? 'Nobody has a ticket to this show yet.' : group ? `Nobody follows ${group.name} yet.` : 'Nobody follows you yet.');
    const ref = db.collection('messages').doc();
    await ref.set({ fromId: user.uid, fromName: group ? group.name : managing && show.artistId !== user.uid ? (show.hostName || show.artistName || '') : me.name || '', ...(managing && show.artistId !== user.uid ? { sentBy: user.name || '' } : {}), ...(group ? { groupId } : {}), audience, showId: show ? showId : '', showTitle: show?.title || '', title, body, to, count: to.length, at: now(), createdAt: ts() });
    await notify(to, { title: `${group ? group.name : managing && show.artistId !== user.uid ? (show.hostName || show.artistName || 'Nightdrive') : me.name || 'Nightdrive'}: ${title}`, body, url: '/#/me?tab=updates', kind: 'message', tag: `msg-${ref.id}` });
    return { sent: to.length, id: ref.id };
  }

  // Night-of sheet: the host sends each act on the bill its line (what it's owed, and whether it's paid).
  // Only acts on the show's lineup with a Nightdrive account get it, in My stuff under Updates.
  async function sendSheet(user, { showId, lines = [], note = '' } = {}) {
    const show = showId && await get(`shows/${showId}`);
    if (!show || show.artistId !== user.uid) fail('permission-denied', 'Only the show’s host can send its sheet.');
    note = String(note || '').trim().slice(0, 600);
    lines = (Array.isArray(lines) ? lines : []).slice(0, 20).map(l => ({ name: String(l.name || '').trim().slice(0, 80), amount: Math.max(0, Math.min(10_000_000, Math.round(Number(l.amount) || 0))), paid: !!l.paid }))
      .filter(l => l.name);
    if (!lines.length) fail('invalid-argument', 'Set up the splits first, so each act has a line.');
    const recent = (await db.collection('messages').where('fromId', '==', user.uid).get()).docs.map(d => d.data())
      .filter(m => m.audience === 'sheet' && m.showId === showId && (m.at || 0) > now() - 10 * 60e3);
    if (recent.length) fail('resource-exhausted', 'You just sent this sheet. Try again in a few minutes.');
    const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    const acts = (await db.collection('lineup').where('showId', '==', showId).get()).docs.map(d => d.data()).filter(l => l.status === 'accepted' && l.artistId !== user.uid);
    const host = show.hostName || show.artistName || 'The host';
    const when = new Date(L.toMs(show.startsAt)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Chicago' });
    const sent = [], missing = [];
    for (const l of lines) {
      const a = acts.find(x => norm(x.artistName) === norm(l.name));
      if (!a) { missing.push(l.name); continue; }
      const amt = `$${(l.amount / 100).toFixed(2)}`;
      const body = `Your share for ${show.title} (${when}): ${amt}, ${l.paid ? 'marked paid' : 'not paid yet'}.${(show.checkedIn || 0) ? ` ${show.checkedIn} people came through the door.` : ''}${note ? `\n\n${note}` : ''}`;
      const ref = db.collection('messages').doc();
      await ref.set({ fromId: user.uid, fromName: host, audience: 'sheet', showId, showTitle: show.title || '', title: `Night-of sheet: ${amt}`, body, to: [a.artistId], count: 1, at: now(), createdAt: ts() });
      sent.push(a.artistId);
    }
    if (sent.length) await notify(sent, { title: `${host}: night-of sheet`, body: `Your share for ${show.title} is in Updates.`, url: '/#/me?tab=updates', kind: 'message', tag: `sheet-${showId}` });
    return { sent: sent.length, missing };
  }

  // ── Sponsors ──
  // /sp/<showId>/v counts a view of a show's sponsors (the page sends it once per visit); /sp/<showId>/<n> counts a
  // click and returns the sponsor's link to redirect to. Counts live in sponsorStats/<showId>, which only the server reads.
  async function sponsorHit(showId, which, { count = true } = {}) {
    const show = /^[A-Za-z0-9_-]{1,64}$/.test(showId || '') && await get(`shows/${showId}`);
    const list = Array.isArray(show?.sponsors) ? show.sponsors : [];
    if (!list.length) return null;
    const ref = db.doc(`sponsorStats/${showId}`);
    if (which === 'v') { if (count) await ref.set({ views: inc(1), artistId: show.artistId }, { merge: true }); return ''; }
    const i = Number(which), sp = list[i];
    if (!Number.isInteger(i) || !sp) return null;
    const url = /^https?:\/\/[^\s]+$/i.test(sp.url || '') ? sp.url : null;
    if (url && count) await ref.set({ [`c${i}`]: inc(1), artistId: show.artistId }, { merge: true });
    return url;
  }
  async function sponsorStats(user, { showId } = {}) {
    const show = showId && await get(`shows/${showId}`);
    if (!show || show.artistId !== user.uid) fail('permission-denied', 'Only the show’s host can see its sponsor numbers.');
    const st = (await get(`sponsorStats/${showId}`)) || {};
    return { views: st.views || 0, clicks: (show.sponsors || []).map((sp, i) => ({ name: sp.name, clicks: st[`c${i}`] || 0 })) };
  }

  // ── Push notifications ────────────────────────────────────────────────────────
  // notify(): sends a web push to each person's devices. Up to PUSH_INLINE people are sent right away;
  // bigger audiences go in a pushJobs doc that the scheduled job works through a batch at a time
  // (the free Worker plan allows about 50 outgoing requests per run).
  const PUSH_INLINE = 8, PUSH_BATCH = 30;
  async function pushTo(uids, msg, budget = PUSH_BATCH) {
    if (!push || !db.getAll || !uids.length) return 0;
    const snaps = await db.getAll(uids.map(u => `pushSubs/${u}`));
    let sent = 0;
    for (const s of snaps) {
      if (!s.exists) continue;
      const d = s.data(), subs = d.subs || [];
      if (msg.kind === 'reminder' && d.reminders === false) continue;
      if (msg.kind === 'weekend' && d.weekend === false) continue;
      if (msg.kind === 'news' && d.news === false) continue;
      if (msg.kind === 'nudge' && d.reminders === false) continue;
      const keep = [];
      for (const sub of subs) {
        if (sent >= budget) { keep.push(sub); continue; }
        sent++;
        const status = await push.send(sub, msg).catch(() => 0);
        // 404/410: the browser unsubscribed, so forget that device
        if (status !== 404 && status !== 410) keep.push(sub);
      }
      if (keep.length !== subs.length) await s.ref.update({ subs: keep }).catch(() => {});
    }
    return sent;
  }
  async function notify(uids, msg) {
    uids = [...new Set(uids.filter(Boolean))];
    if (!push || !uids.length) return;
    msg = { title: String(msg.title || 'Nightdrive').slice(0, 100), body: String(msg.body || '').slice(0, 240), url: msg.url || '/', kind: msg.kind || 'update', tag: msg.tag || '' };
    try {
      if (uids.length <= PUSH_INLINE) await pushTo(uids, msg);
      else await db.collection('pushJobs').doc().set({ uids, msg, next: 0, at: now() });
    } catch (e) { console.error('push', e?.message || e); }
  }
  // the browser needs the public key to subscribe
  async function pushConfig() { return { publicKey: push?.publicKey || '' }; }
  async function testPush(user) {
    if (!push) fail('failed-precondition', 'Notifications aren’t set up on this server yet.');
    const n = await pushTo([user.uid], { title: 'Notifications are on', body: 'You’ll hear about your shows here.', url: '/#/me', kind: 'test' });
    if (!n) fail('failed-precondition', 'This device isn’t subscribed. Turn notifications on first.');
    return { sent: n };
  }

  // Scheduled job (every few minutes): show reminders the day before, waitlist holds that ran out, and queued pushes.
  async function scheduled() {
    const t = now(), out = { reminders: 0, expired: 0, pushed: 0 };
    // repeating shows that never end: keep the next dates listed
    try { out.seriesMade = await seriesTopUp(); } catch (e) { console.warn('series', e.message); }
    // 0. payments to sellers for spent credit that were waiting on the site's Stripe balance
    try { for (const d of (await db.collection('creditSpends').where('status', '==', 'waiting').get()).docs.slice(0, 10)) { if (t - (d.data().triedAt || 0) > 3600e3) await payCredit(d.id); } } catch (e) { console.warn('credit retry', e.message); }
    // 1. reminders for shows starting in the next 20–26 hours
    const soon = (await db.collection('shows').where('startsAt', '>=', new Date(t + 20 * 3600e3)).where('startsAt', '<=', new Date(t + 26 * 3600e3)).get()).docs;
    for (const d of soon.slice(0, 5)) {
      const s = d.data();
      if (s.reminded || s.status === 'cancelled') continue;
      await d.ref.update({ reminded: true });
      const fans = (await db.collection('tickets').where('showId', '==', d.id).get()).docs.map(x => x.data()).filter(k => k.status === 'valid' && k.fanId).map(k => k.fanId);
      if (fans.length) {
        const at = new Date(L.toMs(s.startsAt)).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' });
        await notify(fans, { title: `Tomorrow: ${s.title}`, body: `${s.venue} · doors ${at}. Your ticket is in Nightdrive.`, url: '/#/me', kind: 'reminder', tag: `remind-${d.id}` });
        out.reminders++;
      }
    }
    // 1b. the day after: people who were checked in get the recap (pictures, who played, a rating)
    // failed webhook updates that are due another try
    out.hooks = await retryHooks().catch(e => (console.warn('hook retry:', e.message), 0));
    out.recaps = 0;
    const lastNight = (await db.collection('shows').where('startsAt', '>=', new Date(t - 40 * 3600e3)).where('startsAt', '<=', new Date(t - 14 * 3600e3)).get()).docs;
    for (const d of lastNight.filter(x => !x.data().recapped).slice(0, 5)) {
      const s = d.data();
      await d.ref.update({ recapped: true });
      if (s.status === 'cancelled' || s.hidden) continue;
      const fans = [...new Set((await db.collection('tickets').where('showId', '==', d.id).get()).docs.map(x => x.data()).filter(k => k.status === 'used' && k.fanId && k.fanId !== s.artistId).map(k => k.fanId))];
      if (!fans.length) continue;
      await notify(fans, { title: `Last night: ${s.title}`, body: 'Pictures, who played, and a quick rating. Your passport got a stamp.', url: `/#/recap/${d.id}`, kind: 'recap', tag: `recap-${d.id}` });
      out.recaps++;
    }
    // 2. waitlist offers nobody took: free the held tickets and move on
    const offered = (await db.collection('waitlist').where('status', '==', 'offered').get()).docs.filter(d => (d.data().until || 0) < t).slice(0, 10);
    for (const d of offered) {
      const w = d.data();
      await d.ref.update({ status: 'expired' });
      const sref = db.doc(`shows/${w.showId}`), s = await get(`shows/${w.showId}`);
      if (s?.holds?.[w.uid]) await sref.update({ holds: Object.fromEntries(Object.entries(s.holds).filter(([u]) => u !== w.uid)) });
      out.expired++;
    }
    // 3. "interested" fans: one reminder when tickets run low or two days before the show
    const keen = (await db.collection('going').where('status', '==', 'interested').get()).docs.filter(d => !d.data().remindedAt && L.toMs(d.data().startsAt) > t).slice(0, 30);
    const byShow = {};
    for (const d of keen) (byShow[d.data().showId] ||= []).push(d);
    for (const [sid, docs] of Object.entries(byShow).slice(0, 5)) {
      const s = await get(`shows/${sid}`);
      if (!s || s.status === 'cancelled' || s.hidden) { for (const d of docs) await d.ref.update({ remindedAt: t }); continue; }
      const left = L.showLeft(s, t), start = L.toMs(s.startsAt);
      const low = s.capacity && left > 0 && left <= Math.max(5, Math.ceil(s.capacity * 0.1)), soon = start - t < 48 * 3600e3;
      if (!low && !soon) continue;
      const day = new Date(start).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' });
      await notify(docs.map(d => d.data().uid), low
        ? { title: `Tickets are running low: ${s.title}`, body: `Only ${left} left for ${day} at ${s.venue}.`, url: `/#/show/${sid}`, kind: 'interested', tag: `keen-${sid}` }
        : { title: `Coming up: ${s.title}`, body: `${day} at ${s.venue}. You saved this show. Tickets are on Nightdrive.`, url: `/#/show/${sid}`, kind: 'interested', tag: `keen-${sid}` });
      for (const d of docs) await d.ref.update({ remindedAt: t, remindedFor: low ? 'low' : 'soon' });
      out.interested = (out.interested || 0) + docs.length;
    }
    // 3b. "Still want tickets?": checkouts left unfinished for an hour, and early bird about to end for interested fans
    out.nudged = await stillWant(t).catch(e => { console.error('Nudges failed', e.message); return 0; });
    // 3c. crew shifts starting in the next 3 hours
    out.crew = await crewReminders(t).catch(e => { console.error('Crew reminders failed', e.message); return 0; });
    // 4. queued pushes, a batch at a time
    let budget = PUSH_BATCH;
    for (const j of (await db.collection('pushJobs').get()).docs.slice(0, 3)) {
      if (budget <= 0) break;
      const job = j.data(), slice = job.uids.slice(job.next, job.next + 10);
      const n = await pushTo(slice, job.msg, budget);
      budget -= n; out.pushed += n;
      if (job.next + slice.length >= job.uids.length) await j.ref.delete();
      else await j.ref.update({ next: job.next + slice.length });
    }
    // 5. "This weekend near you": Thursday 4 PM to Friday noon (Central), a few people per run
    if (budget > 0) out.weekend = await weekendPicks(t, Math.min(8, budget)).catch(e => { console.error('Weekend picks failed', e.message); return 0; });
    // 6. once a day: the site's earnings ledger, and RMP's share of them
    try {
      const job = await get('jobs/siteSplit');
      if (splitOwners && (!job?.lastRun || t - job.lastRun > 23 * 3600e3)) { const r = await syncSiteSplit(); out.splitSent = r.transfer?.amount || 0; }
    } catch (e) { out.splitError = String(e.message || e).slice(0, 200); }
    return out;
  }

  async function stillWant(t) {
    let sent = 0;
    const stale = (await db.collection('checkoutStarts').where('at', '>=', t - 24 * 3600e3).where('at', '<=', t - 3600e3).get()).docs
      .filter(d => !d.data().nudged).slice(0, 8);
    for (const d of stale) {
      const c = d.data();
      await d.ref.update({ nudged: true });
      const s = await get(`shows/${c.showId}`);
      if (!s || s.status === 'cancelled' || s.hidden || L.toMs(s.startsAt) < t) continue;
      const left = L.showLeft(s, t);
      if (left === 0) continue;
      const mine = (await db.collection('tickets').where('fanId', '==', c.uid).get()).docs.some(x => x.data().showId === c.showId && x.data().status !== 'refunded');
      if (mine) continue;
      const early = s.earlyPrice && L.toMs(s.earlyUntil) > t && L.toMs(s.earlyUntil) - t < 48 * 3600e3;
      sent += await pushTo([c.uid], { title: `Still want tickets to ${s.title}?`, body: early ? 'Early bird pricing ends soon. Your spot isn’t held until you check out.' : left != null && left <= 25 ? `Only ${left} left. Your spot isn’t held until you check out.` : 'You didn’t finish checking out. Tickets are still available.', url: `/#/show/${c.showId}`, kind: 'nudge', tag: `nudge-${c.showId}` });
    }
    // early bird ends within a day: one heads-up for people who saved the show
    const ending = (await db.collection('shows').where('earlyUntil', '>', t).where('earlyUntil', '<=', t + 24 * 3600e3).get()).docs
      .map(d => ({ id: d.id, ...d.data() })).filter(s => s.earlyPrice && !s.hidden && s.status !== 'cancelled').slice(0, 6);
    for (const s of ending) {
      // marked in its own doc, so the show itself is left alone
      const mark = db.doc(`nudges/early_${s.id}_${L.toMs(s.earlyUntil)}`);
      if ((await mark.get()).exists) continue;
      await mark.set({ at: t });
      const fans = (await db.collection('going').where('showId', '==', s.id).get()).docs.map(d => d.data()).filter(g => g.status === 'interested').map(g => g.uid);
      if (!fans.length) continue;
      const when = new Date(L.toMs(s.earlyUntil)).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' });
      await notify(fans, { title: `Early bird ends soon: ${s.title}`, body: `The lower price ends ${when}. You saved this show.`, url: `/#/show/${s.id}`, kind: 'nudge', tag: `early-${s.id}` });
      sent += fans.length;
    }
    return sent;
  }

  // ── Crew and volunteers ─────────────────────────────────────────────────────
  // crew/{showId}: the host's shifts ({ id, role, start, end, slots, note }) and how many are filled.
  // crew/{showId}/signups/{uid}: who signed up for what (seen by the host and the volunteer).
  async function crewSignup(user, { showId, shiftId, join = true, phone = '' } = {}) {
    const cRef = db.doc(`crew/${showId}`), sRef = db.doc(`crew/${showId}/signups/${user.uid}`);
    let note = null;
    await db.runTransaction(async tx => {
      const c = (await tx.get(cRef)).data(), me = (await tx.get(sRef)).data() || null;
      if (!c || c.open === false) fail('failed-precondition', 'Sign-ups for this show are closed.');
      if (c.artistId === user.uid) fail('failed-precondition', 'You’re the host of this show.');
      const shift = (c.shifts || []).find(x => x.id === shiftId);
      if (!shift) fail('not-found', 'That shift was removed.');
      if (shift.start < now()) fail('failed-precondition', 'That shift has already started.');
      const filled = { ...(c.filled || {}) }, mine = new Set(me?.shiftIds || []);
      if (join) {
        if (mine.has(shiftId)) return;
        if ((filled[shiftId] || 0) >= (shift.slots || 1)) fail('resource-exhausted', 'That shift is full.');
        const clash = (c.shifts || []).find(x => mine.has(x.id) && x.start < shift.end && shift.start < x.end);
        if (clash) fail('failed-precondition', `That overlaps your ${clash.role} shift.`);
        mine.add(shiftId); filled[shiftId] = (filled[shiftId] || 0) + 1;
        note = { artistId: c.artistId, title: c.showTitle, role: shift.role };
      } else {
        if (!mine.has(shiftId)) return;
        mine.delete(shiftId); filled[shiftId] = Math.max(0, (filled[shiftId] || 1) - 1);
      }
      tx.update(cRef, { filled });
      if (mine.size) tx.set(sRef, { uid: user.uid, name: String(user.name || 'Volunteer').slice(0, 80), email: user.email || '', phone: String(phone || me?.phone || '').slice(0, 30), shiftIds: [...mine], at: now() });
      else tx.delete(sRef);
    });
    if (note) await notify([note.artistId], { title: `${user.name || 'Someone'} signed up to help`, body: `${note.role} at ${note.title}.`, url: `/#/dash?tab=sales&show=${showId}`, kind: 'crew' });
    return { ok: true };
  }
  async function crewRemove(user, { showId, uid } = {}) {
    const cRef = db.doc(`crew/${showId}`), sRef = db.doc(`crew/${showId}/signups/${uid}`);
    await db.runTransaction(async tx => {
      const c = (await tx.get(cRef)).data(), s = (await tx.get(sRef)).data();
      if (!c || c.artistId !== user.uid) fail('permission-denied', 'That isn’t your show.');
      if (!s) return;
      const filled = { ...(c.filled || {}) };
      for (const id of s.shiftIds || []) filled[id] = Math.max(0, (filled[id] || 1) - 1);
      tx.update(cRef, { filled });
      tx.delete(sRef);
    });
    return { ok: true };
  }
  async function crewReminders(t) {
    let sent = 0;
    const docs = (await db.collection('crew').where('startsAt', '>=', new Date(t - 12 * 3600e3)).where('startsAt', '<=', new Date(t + 30 * 3600e3)).get()).docs.slice(0, 5);
    for (const d of docs) {
      const c = d.data(), done = { ...(c.reminded || {}) };
      const due = (c.shifts || []).filter(s => !done[s.id] && s.start > t && s.start - t <= 3 * 3600e3 && (c.filled || {})[s.id]);
      if (!due.length) continue;
      const people = (await db.collection(`crew/${d.id}/signups`).get()).docs.map(x => x.data());
      for (const s of due) {
        done[s.id] = t;
        const who = people.filter(p => (p.shiftIds || []).includes(s.id)).map(p => p.uid);
        const at = new Date(s.start).toLocaleString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' });
        if (who.length) { await notify(who, { title: `Your shift starts at ${at}`, body: `${s.role} at ${c.showTitle}${c.venue ? `, ${c.venue}` : ''}.${s.note ? ` ${s.note}` : ''}`, url: `/#/crew/${d.id}`, kind: 'crew' }); sent += who.length; }
      }
      await d.ref.update({ reminded: done });
    }
    return sent;
  }

  // Central time, without a library: the wall-clock parts of a moment, and the moment of a wall-clock day's midnight
  const TZ = 'America/Chicago';
  function ctParts(ms) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', hourCycle: 'h23', weekday: 'short' }).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
    return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, wd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
  }
  function ctMidnight(y, m, d) {
    const guess = Date.UTC(y, m - 1, d, 6); // 6 AM UTC is midnight CST; check for CDT
    const p = ctParts(guess);
    return guess - p.h * 3600e3;
  }
  // the coming weekend (Fri 00:00 to Mon 00:00 Central) while it's Thursday afternoon or Friday morning
  function weekendWindow(t) {
    const p = ctParts(t);
    if (!((p.wd === 4 && p.h >= 16) || (p.wd === 5 && p.h < 12))) return null;
    const fri = ctMidnight(p.y, p.m, p.d + (p.wd === 4 ? 1 : 0));
    const f = ctParts(fri + 12 * 3600e3);
    return { key: `${f.y}-${f.m}-${f.d}`, from: fri, to: ctMidnight(f.y, f.m, f.d + 3) };
  }
  const shortDay = ms => new Date(ms).toLocaleString('en-US', { timeZone: TZ, weekday: 'short' });
  async function weekendPicks(t, per) {
    const w = weekendWindow(t);
    if (!w) return 0;
    const jRef = db.doc('jobs/weekend'), job = (await jRef.get()).data() || {};
    if (job.week === w.key && job.done) return 0;
    const cursor = job.week === w.key ? job.cursor || '' : '';
    const shows = (await db.collection('shows').where('startsAt', '>=', new Date(Math.max(w.from, t))).where('startsAt', '<', new Date(w.to)).get()).docs
      .map(d => ({ id: d.id, ...d.data() })).filter(s => !s.hidden && !s.private && s.status !== 'cancelled' && L.isAnnounced(s, t) && s.lat != null)
      .sort((a, b) => L.toMs(a.startsAt) - L.toMs(b.startsAt));
    if (!shows.length) { await jRef.set({ week: w.key, done: true, cursor: '' }); return 0; }
    let q = db.collection('pushSubs');
    if (q.select) q = q.select('weekend');
    const uids = (await q.get()).docs.filter(d => d.data().weekend !== false).map(d => d.id).sort().filter(u => u > cursor);
    const batch = uids.slice(0, per);
    if (!batch.length) { await jRef.set({ week: w.key, done: true, cursor: '' }); return 0; }
    const users = db.getAll ? await db.getAll(batch.map(u => `users/${u}`)) : await Promise.all(batch.map(u => db.doc(`users/${u}`).get()));
    let sent = 0;
    for (let i = 0; i < batch.length; i++) {
      const u = users[i]?.exists ? users[i].data() : null;
      if (!u || u.lat == null) continue;
      const near = shows.filter(s => L.distanceMiles(u, s) <= (u.radius || 40));
      if (!near.length) continue;
      const list = near.slice(0, 3).map(s => `${shortDay(L.toMs(s.startsAt))}: ${s.title} at ${s.venue}`).join('. ');
      sent += await pushTo([batch[i]], { title: `This weekend near you: ${near.length} show${near.length === 1 ? '' : 's'}`, body: `${list}${near.length > 3 ? `, and ${near.length - 3} more` : ''}.`, url: '/#/?when=weekend', kind: 'weekend' });
    }
    const last = batch[batch.length - 1];
    await jRef.set({ week: w.key, cursor: last, done: batch.length < per || last === uids[uids.length - 1] });
    return sent;
  }

  // ── Inviting friends to a show ──────────────────────────────────────────────
  // Only accepted friends can be invited (checked here), at most 50 a day per person. Each friend gets one
  // friendInvites/{showId}_{uid} doc (the newest invite wins) and a push notification.
  async function inviteFriends(user, { showId, uids = [], note = '' } = {}) {
    note = String(note || '').trim().slice(0, 200);
    const show = showId && await get(`shows/${showId}`);
    if (!show || show.status === 'cancelled' || show.hidden) fail('not-found', 'That show isn’t available.');
    if (L.toMs(show.startsAt) < now() - 3 * 3600e3) fail('failed-precondition', 'This show already happened.');
    if (!L.isAnnounced(show, now())) fail('failed-precondition', 'This show hasn’t been announced yet.');
    uids = [...new Set((Array.isArray(uids) ? uids : []).map(String))].filter(u => u && u !== user.uid).slice(0, 50);
    if (!uids.length) fail('invalid-argument', 'Pick at least one friend.');
    const today = (await db.collection('friendInvites').where('from', '==', user.uid).get()).docs.filter(d => (d.data().at || 0) > now() - 86400e3).length;
    if (today + uids.length > 50) fail('resource-exhausted', `You can send up to 50 invites a day. ${Math.max(0, 50 - today)} left today.`);
    const fs = db.getAll ? await db.getAll(uids.map(u => `friendships/${[u, user.uid].sort().join('_')}`)) : await Promise.all(uids.map(u => db.doc(`friendships/${[u, user.uid].sort().join('_')}`).get()));
    const ok = uids.filter((u, i) => fs[i].exists && fs[i].data().status === 'accepted');
    if (!ok.length) fail('permission-denied', 'You can only invite your friends.');
    const fromName = String(user.name || '').slice(0, 80) || 'A friend';
    for (const to of ok) await db.doc(`friendInvites/${showId}_${to}`).set({ showId, from: user.uid, fromName, to, note, showTitle: show.title || '', venue: show.venue || '', startsAt: show.startsAt, status: 'new', at: now(), createdAt: ts() });
    const when = new Date(L.toMs(show.startsAt)).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' });
    await notify(ok, { title: `${fromName} invited you to ${show.title}`, body: `${when} at ${show.venue}.${note ? ` “${note}”` : ''}`, url: `/#/show/${showId}`, kind: 'invite', tag: `inv-${showId}` });
    return { sent: ok.length, skipped: uids.length - ok.length };
  }

  // ── Book an artist: requests from their profile ────────────────────────────
  // artistBooking/{uid} holds the artist's settings (open, rate, note); requests live in artistBookings/{id}.
  const BOOK_KINDS = { show: 'Show or club night', private: 'Private party', wedding: 'Wedding', corporate: 'Company event', feature: 'Feature or session', other: 'Something else' };
  async function requestArtistBooking(user, d = {}) {
    const a = d.artistId && await get(`artists/${d.artistId}`);
    if (!a || a.hidden || a.retired) fail('not-found', 'That artist page doesn’t exist.');
    const prefs = await get(`artistBooking/${d.artistId}`);
    if (!prefs?.open) fail('failed-precondition', `${a.name} isn’t taking booking requests right now.`);
    if (d.artistId === user.uid) fail('failed-precondition', 'That’s you.');
    const date = Number(d.date);
    if (!(date > now())) fail('invalid-argument', 'Pick a date in the future.');
    // what it's for is written in by whoever asks ("Wedding", "Birthday party"); older requests used a short code
    const kind = String(d.kind || '').trim().slice(0, 60);
    if (!kind) fail('invalid-argument', 'Say what the booking is for.');
    const details = String(d.details || '').trim().slice(0, 1500);
    if (details.length < 10) fail('invalid-argument', 'Tell them a little about it.');
    const recent = (await db.collection('artistBookings').where('fromUid', '==', user.uid).get()).docs.map(x => x.data()).filter(r => r.at > now() - 86400e3);
    if (recent.length >= 8) fail('resource-exhausted', 'You’ve sent a lot of requests today. Try again tomorrow.');
    if (recent.some(r => r.artistId === d.artistId && r.status === 'pending')) fail('failed-precondition', `You already have a request waiting with ${a.name}.`);
    const budget = Math.max(0, Math.min(10000000, Math.round(Number(d.budget) || 0)));
    const ref = db.collection('artistBookings').doc();
    await ref.set({ artistId: d.artistId, artistName: a.name || '', fromUid: user.uid, fromName: String(user.name || '').slice(0, 80), fromEmail: user.email || '', phone: String(d.phone || '').slice(0, 30),
      kind, date, city: String(d.city || '').slice(0, 60), venue: String(d.venue || '').slice(0, 80), budget, length: Math.max(0, Math.min(720, parseInt(d.length) || 0)), details, status: 'pending', at: now() });
    const day = new Date(date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'America/Chicago' });
    await notify([d.artistId], { title: `Booking request from ${user.name || 'someone'}`, body: `${BOOK_KINDS[kind] || kind}, ${day}${budget ? `, $${Math.round(budget / 100)}` : ''}${d.city ? ` in ${d.city}` : ''}.`, url: '/#/bookings', kind: 'booking' });
    return { id: ref.id };
  }
  async function answerArtistBooking(user, { id, accept, reply = '' } = {}) {
    const ref = db.doc(`artistBookings/${id}`), r = id && (await ref.get()).data();
    if (!r) fail('not-found', 'That request is gone.');
    if (r.artistId !== user.uid) fail('permission-denied', 'That request isn’t for you.');
    if (r.status !== 'pending') return { ok: true };
    await ref.update({ status: accept ? 'accepted' : 'declined', reply: String(reply).slice(0, 600), answeredAt: now() });
    await notify([r.fromUid], { title: accept ? `${r.artistName} is interested` : `${r.artistName} can’t make it`,
      body: reply ? String(reply).slice(0, 140) : accept ? 'They’ll reach out to sort out the details.' : 'They’re not available for that one.', url: '/#/bookings', kind: 'booking' });
    return { ok: true };
  }

  // ── Venue pages: artists and coordinators ask for a date ─────────────────────
  async function requestVenueDate(user, { venueId, date, note = '' } = {}) {
    const v = venueId && await get(`venues/${venueId}`);
    if (!v) fail('not-found', 'That venue page doesn’t exist.');
    if (!v.bookable) fail('failed-precondition', `${v.name} isn’t taking booking requests on Nightdrive.`);
    if (v.ownerId === user.uid) fail('failed-precondition', 'That’s your own venue.');
    const me = await get(`artists/${user.uid}`);
    if (!me) fail('permission-denied', 'Add an artist, DJ or event coordinator profile to ask for a date.');
    date = Number(date);
    if (!(date > now())) fail('invalid-argument', 'Pick a date in the future.');
    const recent = (await db.collection('venueRequests').where('fromUid', '==', user.uid).get()).docs.map(d => d.data()).filter(r => r.at > now() - 86400e3);
    if (recent.length >= 10) fail('resource-exhausted', 'You’ve sent a lot of requests today. Try again tomorrow.');
    const ref = db.collection('venueRequests').doc();
    await ref.set({ venueId, venueName: v.name, ownerId: v.ownerId, fromUid: user.uid, fromName: me.name || user.name || '', fromKind: me.kind || 'artist', date, note: String(note).slice(0, 600), status: 'pending', at: now() });
    await notify([v.ownerId], { title: `${me.name || 'An artist'} asked for a date at ${v.name}`, body: `${new Date(date).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'America/Chicago' })}${note ? `: ${String(note).slice(0, 100)}` : ''}`, url: `/#/venue/${venueId}?tab=requests`, kind: 'venue' });
    return { id: ref.id };
  }
  async function answerVenueRequest(user, { requestId, accept, reply = '' } = {}) {
    const ref = db.doc(`venueRequests/${requestId}`), r = requestId && (await ref.get()).data();
    if (!r) fail('not-found', 'That request is gone.');
    if (r.ownerId !== user.uid) fail('permission-denied', 'That isn’t your venue.');
    await ref.update({ status: accept ? 'accepted' : 'declined', reply: String(reply).slice(0, 400), answeredAt: now() });
    await notify([r.fromUid], { title: accept ? `${r.venueName} is interested in your date` : `${r.venueName} can’t do that date`,
      body: accept ? `They said yes to ${new Date(r.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Chicago' })}. ${reply || 'They’ll be in touch to confirm the details.'}` : reply || 'Try another date, or another venue.', url: `/#/venue/${r.venueId}`, kind: 'venue' });
    return { ok: true };
  }

  // ── Ride together ───────────────────────────────────────────────────────────
  // rides/{id} are posted from the app and seen only by the poster's friends (viewers). Joining goes through
  // here so seats are counted and the poster hears about it.
  async function joinRide(user, { rideId } = {}) {
    const ref = db.doc(`rides/${rideId}`), r = rideId && (await ref.get()).data();
    if (!r) fail('not-found', 'That ride was taken down.');
    if (r.uid === user.uid) fail('failed-precondition', 'That’s your own ride.');
    if (!(r.viewers || []).includes(user.uid)) fail('permission-denied', 'Only friends of the person who posted this can join.');
    if (r.riders?.[user.uid]) return { ok: true };
    if (r.kind === 'offer' && (r.riderIds || []).length >= (r.seats || 1)) fail('resource-exhausted', 'That car is full.');
    const riders = { ...(r.riders || {}), [user.uid]: { name: String(user.name || 'A friend').slice(0, 80), at: now() } };
    await ref.update({ riders, riderIds: Object.keys(riders) });
    const who = user.name || 'A friend';
    await notify([r.uid], r.kind === 'offer'
      ? { title: `${who} wants a ride to ${r.showTitle}`, body: 'They took a seat in your car. Message them to sort out pickup.', url: `/#/show/${r.showId}`, kind: 'ride' }
      : { title: `${who} can give you a ride to ${r.showTitle}`, body: 'Message them to sort out pickup.', url: `/#/show/${r.showId}`, kind: 'ride' });
    return { ok: true };
  }
  async function leaveRide(user, { rideId } = {}) {
    const ref = db.doc(`rides/${rideId}`), r = rideId && (await ref.get()).data();
    if (!r?.riders?.[user.uid]) return { ok: true };
    const riders = Object.fromEntries(Object.entries(r.riders).filter(([u]) => u !== user.uid));
    await ref.update({ riders, riderIds: Object.keys(riders) });
    return { ok: true };
  }

  // ── Show teams (co-hosts) ───────────────────────────────────────────────────
  // The host shares a one-time link (teamInvites/{token}, made by the host under firestore.rules). Whoever
  // opens it joins the show's team with that role: manager (sales, door, details, messages), sales or door.
  const ROLE_NAME = { manager: 'co-host', sales: 'sales viewer', door: 'door staff' };
  async function joinTeam(user, { token } = {}) {
    const ref = db.doc(`teamInvites/${token}`), inv = token && await ref.get();
    if (!inv?.exists) fail('not-found', 'This team link doesn’t work anymore. Ask the host for a new one.');
    const v = inv.data();
    if ((v.expiresAt || 0) < now()) { await ref.delete(); fail('failed-precondition', 'This team link has expired. Ask the host for a new one.'); }
    const show = await get(`shows/${v.showId}`);
    if (!show || show.artistId !== v.artistId) fail('not-found', 'That show doesn’t exist anymore.');
    if (show.artistId === user.uid) fail('failed-precondition', 'You’re the host of this show.');
    const tRef = db.doc(`showTeams/${v.showId}`), cur = (await tRef.get()).data() || { artistId: show.artistId, members: {}, memberIds: [] };
    if (!cur.members[user.uid] && cur.memberIds.length >= 20) fail('resource-exhausted', 'This show’s team is full (20 people).');
    const members = { ...cur.members, [user.uid]: { role: v.role, name: String(user.name || user.email || 'Team member').slice(0, 80), at: now() } };
    await tRef.set({ artistId: show.artistId, showTitle: show.title || '', startsAt: show.startsAt, members, memberIds: Object.keys(members) });
    await ref.delete();
    await notify([show.artistId], { title: `${user.name || 'Someone'} joined your team`, body: `They’re ${ROLE_NAME[v.role]} for ${show.title}.`, url: `/#/dash?tab=sales&show=${v.showId}`, kind: 'team' });
    return { showId: v.showId, role: v.role };
  }
  async function ownShow(user, showId) {
    const show = showId && await get(`shows/${showId}`);
    if (!show || show.artistId !== user.uid) fail('permission-denied', 'That isn’t your show.');
    return show;
  }
  async function createTeamInvite(user, { showId, role } = {}) {
    if (!ROLE_NAME[role]) fail('invalid-argument', 'Pick a role.');
    const show = await ownShow(user, showId);
    const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789', bytes = new Uint8Array(24);
    (globalThis.crypto?.getRandomValues ? globalThis.crypto.getRandomValues(bytes) : bytes.forEach((_, i) => { bytes[i] = Math.floor(rand() * 256); }));
    let token = ''; bytes.forEach(b => { token += abc[b % abc.length]; });
    await db.doc(`teamInvites/${token}`).set({ artistId: user.uid, showId, showTitle: show.title || '', hostName: show.artistName || '', role, expiresAt: now() + 7 * 86400e3, createdAt: now() });
    return { token };
  }
  async function removeTeamMember(user, { showId, uid, role = '' } = {}) {
    await ownShow(user, showId);
    const tRef = db.doc(`showTeams/${showId}`), t = (await tRef.get()).data();
    if (!t?.members?.[uid]) return { ok: true };
    const members = { ...t.members };
    if (role) { if (!ROLE_NAME[role]) fail('invalid-argument', 'Pick a role.'); members[uid] = { ...members[uid], role }; }
    else delete members[uid];
    await tRef.set({ ...t, members, memberIds: Object.keys(members) });
    return { ok: true };
  }
  // what a co-host or sales viewer sees: counts and money, plus names for the door
  async function teamSales(user, { showId } = {}) {
    const show = await get(`shows/${showId}`);
    if (!show) fail('not-found', 'Show not found.');
    const role = show.artistId === user.uid ? 'host' : await teamRole(user.uid, showId);
    if (!['host', 'manager', 'sales'].includes(role)) fail('permission-denied', 'You’re not on this show’s team.');
    const ts = (await db.collection('tickets').where('showId', '==', showId).get()).docs.map(d => d.data()).filter(t => t.status !== 'refunded');
    const paid = t => (t.payAtDoor && !t.paidAt ? 0 : t.price || 0);
    return { role, sold: ts.length, checkedIn: ts.filter(t => t.status === 'used').length, gross: ts.reduce((a, t) => a + paid(t), 0),
      capacity: show.capacity || 0, recent: ts.sort((a, b) => L.toMs(b.createdAt) - L.toMs(a.createdAt)).slice(0, 8).map(t => ({ name: t.fanName || '', tier: t.tierName || '', at: L.toMs(t.createdAt) || 0, status: t.status })) };
  }
  async function leaveTeam(user, { showId } = {}) {
    const tRef = db.doc(`showTeams/${showId}`), t = (await tRef.get()).data();
    if (!t?.members?.[user.uid]) return { ok: true };
    const members = Object.fromEntries(Object.entries(t.members).filter(([u]) => u !== user.uid));
    await tRef.set({ ...t, members, memberIds: Object.keys(members) });
    return { ok: true };
  }

  // ── Find an opener ──────────────────────────────────────────────────────────
  // Hosts post open slots (slots/{id}, written by the host under firestore.rules). Artists apply here
  // (slots/{id}/apps/{uid}); the host accepts or declines. An accepted act goes on the show's lineup.
  const slotWhen = ms => new Date(ms).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'America/Chicago' });
  async function applyOpener(user, { slotId, message = '' } = {}) {
    message = String(message || '').trim().slice(0, 600);
    const slot = slotId && await get(`slots/${slotId}`);
    if (!slot || slot.status !== 'open' || L.toMs(slot.startsAt) < now()) fail('failed-precondition', 'This slot isn’t open anymore.');
    if (slot.hostId === user.uid) fail('failed-precondition', 'That’s your own slot.');
    const me = await get(`artists/${user.uid}`);
    if (!me || me.kind === 'organizer' || me.retired) fail('permission-denied', 'Only artists and DJs can apply. Add an artist profile first.');
    const ref = db.doc(`slots/${slotId}/apps/${user.uid}`), had = await ref.get();
    if (had.exists && had.data().status !== 'pending') fail('failed-precondition', 'The host already answered your application.');
    await ref.set({ uid: user.uid, artistName: me.name || '', genre: me.genre || '', city: me.city || me.hood || '', message, status: 'pending', at: now() });
    if (!had.exists) {
      await db.doc(`slots/${slotId}`).update({ apps: inc(1) });
      await notify([slot.hostId], { title: slot.hostKind === 'venue' ? `${me.name} applied for a gig` : `${me.name} wants to open`, body: `${slot.title}, ${slotWhen(L.toMs(slot.startsAt))}.${message ? ` “${message.slice(0, 120)}”` : ''}`, url: slot.hostKind === 'venue' ? `/#/venue-desk?v=${slot.venueId}&tab=gigs&slot=${slotId}` : `/#/dash?tab=openers&slot=${slotId}`, kind: 'opener', tag: `slot-${slotId}` });
    }
    return { ok: true };
  }
  async function answerOpener(user, { slotId, uid, accept } = {}) {
    const slot = slotId && await get(`slots/${slotId}`);
    if (!slot) fail('not-found', 'That slot doesn’t exist.');
    if (slot.hostId !== user.uid) fail('permission-denied', 'That isn’t your slot.');
    const ref = db.doc(`slots/${slotId}/apps/${uid}`), app = await ref.get();
    if (!app.exists) fail('not-found', 'That application doesn’t exist.');
    const a = app.data();
    if (accept && slot.status === 'filled' && slot.filledBy?.uid !== uid) fail('failed-precondition', 'This slot is already filled. Reopen it first.');
    await ref.update({ status: accept ? 'accepted' : 'declined', answeredAt: now() });
    if (accept) {
      await db.doc(`slots/${slotId}`).update({ status: 'filled', filledBy: { uid, name: a.artistName } });
      const show = slot.showId ? await get(`shows/${slot.showId}`) : null;
      if (show && show.artistId === user.uid) await db.doc(`lineup/${slot.showId}_${uid}`).set({ showId: slot.showId, artistId: uid, artistName: a.artistName, hostId: user.uid, hostName: (show.hostName || show.artistName || '').slice(0, 80), showTitle: (show.title || '').slice(0, 80), startsAt: show.startsAt, status: 'accepted', invitedAt: ts(), respondedAt: ts(), via: 'opener' });
    }
    await notify([uid], accept
      ? { title: `You got the slot: ${slot.title}`, body: `${slot.hostName || 'The host'} picked you for ${slotWhen(L.toMs(slot.startsAt))} at ${slot.venue}.`, url: slot.showId ? `/#/show/${slot.showId}` : slot.hostKind === 'venue' ? `/#/venue/${slot.venueId}` : '/#/openers', kind: 'opener' }
      : { title: `Update on ${slot.title}`, body: `${slot.hostName || 'The host'} went with another act this time. Thanks for applying.`, url: '/#/openers', kind: 'opener' });
    return { ok: true };
  }

  // ── Waitlist ─────────────────────────────────────────────────────────────────
  // Fans join when a show is sold out. The host offers spots: each offer holds tickets for that fan
  // for a few hours (others can't buy them), and they buy as usual before the hold runs out.
  async function joinWaitlist(user, { showId, qty = 1 } = {}) {
    qty = Math.max(1, Math.min(L.WAITLIST_MAX_QTY, Math.floor(Number(qty) || 1)));
    const show = showId && await get(`shows/${showId}`);
    if (!show || show.status === 'cancelled') fail('not-found', 'That show isn’t available.');
    if (show.waitlist === false) fail('failed-precondition', 'This show doesn’t have a waitlist.');
    if (L.toMs(show.startsAt) < now()) fail('failed-precondition', 'This show already happened.');
    const ref = db.doc(`waitlist/${showId}_${user.uid}`), had = await ref.get();
    if (had.exists && ['waiting', 'offered'].includes(had.data().status)) return { status: had.data().status };
    await ref.set({ showId, uid: user.uid, name: user.name || '', artistId: show.artistId, showTitle: show.title || '', qty, status: 'waiting', at: now(), createdAt: ts() });
    await db.doc(`shows/${showId}`).update({ waitCount: inc(1) });
    await deliver(show.artistId, 'waitlist.joined', f => hookData({ ...show, id: showId }, f, { buyer: { uid: user.uid, name: user.name || '', email: user.email || '' }, extra: { quantity: qty, waiting: (show.waitCount || 0) + 1 } }));
    return { status: 'waiting' };
  }
  async function leaveWaitlist(user, { showId } = {}) {
    const ref = db.doc(`waitlist/${showId}_${user.uid}`), w = await ref.get();
    if (!w.exists) return { ok: true };
    const was = w.data().status;
    await ref.delete();
    const s = await get(`shows/${showId}`);
    if (s) await db.doc(`shows/${showId}`).update({ ...(was === 'waiting' && (s.waitCount || 0) > 0 ? { waitCount: inc(-1) } : {}),
      ...(s.holds?.[user.uid] ? { holds: Object.fromEntries(Object.entries(s.holds).filter(([u]) => u !== user.uid)) } : {}) });
    return { ok: true };
  }
  // count: how many people to offer (first come, first served); hours: how long each hold lasts
  async function offerWaitlist(user, { showId, count = 1, hours = 4 } = {}) {
    const show = showId && await get(`shows/${showId}`);
    if (!show) fail('not-found', 'That show doesn’t exist.');
    if (show.artistId !== user.uid && !(await get(`admins/${user.uid}`))) fail('permission-denied', 'That isn’t your show.');
    count = Math.max(1, Math.min(20, Math.floor(Number(count) || 1)));
    hours = Math.max(1, Math.min(48, Math.floor(Number(hours) || 4)));
    const waiting = (await db.collection('waitlist').where('showId', '==', showId).get()).docs.map(d => ({ ref: d.ref, ...d.data() }))
      .filter(w => w.status === 'waiting').sort((a, b) => a.at - b.at).slice(0, count);
    if (!waiting.length) fail('failed-precondition', 'Nobody is waiting.');
    const until = now() + hours * 3600e3, sref = db.doc(`shows/${showId}`);
    const offered = await db.runTransaction(async tx => {
      const s = (await tx.get(sref)).data();
      const holds = Object.fromEntries(Object.entries(s.holds || {}).filter(([, h]) => h.until > now()));
      const room = s.capacity ? s.capacity - (s.sold || 0) - Object.values(holds).reduce((a, h) => a + h.qty, 0) : Infinity;
      const picked = [];
      let left = room;
      for (const w of waiting) { if (w.qty > left) break; left -= w.qty; picked.push(w); holds[w.uid] = { qty: w.qty, until }; }
      if (!picked.length) return [];
      tx.update(sref, { holds, waitCount: Math.max(0, (s.waitCount || 0) - picked.length) });
      for (const w of picked) tx.update(w.ref, { status: 'offered', until, offeredAt: now() });
      return picked;
    });
    if (!offered.length) fail('failed-precondition', show.capacity ? 'There aren’t enough tickets left. Raise the capacity first, or wait for a refund.' : 'Nobody could be offered a spot.');
    await notify(offered.map(w => w.uid), { title: `A spot opened up: ${show.title}`, body: `Your ${offered[0].qty > 1 ? 'tickets are' : 'ticket is'} held for ${hours} hour${hours > 1 ? 's' : ''}. Grab ${offered[0].qty > 1 ? 'them' : 'it'} before the hold runs out.`, url: `/#/show/${showId}`, kind: 'waitlist', tag: `wait-${showId}` });
    return { offered: offered.length, until };
  }

  async function deleteAccount(user, { confirm } = {}) {
    if (String(confirm || '').trim().toUpperCase() !== 'DELETE') fail('invalid-argument', 'Type DELETE to confirm.');
    const uid = user.uid, t = now(), today = new Date(t).toISOString().slice(0, 10), GONE = 'Deleted account';
    const all = async (col, f, v) => (await db.collection(col).where(f, '==', v).get()).docs;
    const upcoming = x => L.toMs(x.startsAt) > t - 6 * 3600e3;
    const shows = await all('shows', 'artistId', uid);
    const live = shows.filter(d => { const s = d.data(); return s.status !== 'cancelled' && upcoming(s) && (s.sold || 0) > 0; });
    if (live.length) fail('failed-precondition', `You have ${live.length === 1 ? 'an upcoming show' : `${live.length} upcoming shows`} with tickets sold. Cancel ${live.length === 1 ? 'it' : 'them'} from your desk (fans are refunded), or wait until ${live.length === 1 ? 'it’s' : 'they’re'} over.`);
    const held = (await all('tickets', 'fanId', uid)).filter(d => { const k = d.data(); return k.status === 'valid' && upcoming(k); });
    if (held.length) fail('failed-precondition', `You hold ${held.length === 1 ? 'a ticket' : `${held.length} tickets`} to upcoming shows. Delete your account after ${held.length === 1 ? 'that show' : 'those shows'}, or ask the host for a refund first.`);
    const booked = [...await all('bookings', 'studioId', uid), ...await all('bookings', 'artistId', uid)].filter(d => { const b = d.data(); return b.status === 'confirmed' && b.date >= today; });
    if (booked.length) fail('failed-precondition', `You have ${booked.length === 1 ? 'a studio session' : `${booked.length} studio sessions`} booked. Cancel ${booked.length === 1 ? 'it' : 'them'} from your desk, or wait until ${booked.length === 1 ? 'it’s' : 'they’re'} done.`);
    // groups: hand ownership to another admin; a group nobody else is in is deleted
    const me = await get(`artists/${uid}`);
    const owned = [];
    for (const gid of me?.groups || []) {
      const g = await get(`groups/${gid}`);
      if (!g) continue;
      const others = (await db.collection('artists').where('groups', 'array-contains', gid).get()).docs.filter(d => d.id !== uid);
      if (g.ownerId === uid) {
        const heir = (g.admins || []).find(a => a !== uid && others.some(d => d.id === a));
        if (others.length && !heir) fail('failed-precondition', `You own ${g.name || gid}, which still has other members. Make one of them a group admin (they become the owner), or remove them, then try again.`);
        owned.push({ gid, g, heir });
      }
    }
    // checks passed: remove the sign-in first (if that fails, nothing has changed), then clean up
    if (deleteAuthUser) await deleteAuthUser(uid);
    for (const { gid, g, heir } of owned) {
      if (heir) await db.doc(`groups/${gid}`).update({ ownerId: heir, admins: (g.admins || []).filter(a => a !== uid), payoutManagers: (g.payoutManagers || []).filter(a => a !== uid) });
      else await db.doc(`groups/${gid}`).delete();
    }
    for (const gid of me?.groups || []) {
      if (owned.some(o => o.gid === gid)) continue;
      const g = await get(`groups/${gid}`);
      if (g && ((g.admins || []).includes(uid) || (g.payoutManagers || []).includes(uid)))
        await db.doc(`groups/${gid}`).update({ admins: (g.admins || []).filter(a => a !== uid), payoutManagers: (g.payoutManagers || []).filter(a => a !== uid) });
    }
    for (const d of shows) {
      const s = d.data();
      if (!(s.sold > 0)) await d.ref.delete(); // nothing sold: no record to keep
      else await d.ref.update({ hidden: true, artistName: GONE, ...(s.hostGroup ? {} : { hostName: GONE }) });
    }
    const drop = async (col, f) => { for (const d of await all(col, f, uid)) await d.ref.delete(); };
    await drop('lineup', 'artistId'); await drop('lineup', 'hostId');
    await drop('merch', 'artistId');
    await drop('follows', 'fanId'); await drop('follows', 'artistId');
    await drop('doorStaff', 'uid'); await drop('doorStaff', 'artistId');
    await drop('doorInvites', 'artistId'); await drop('invites', 'artistId');
    await drop('rooms', 'studioId'); await drop('showPhotos', 'artistId'); await drop('showPhotos', 'fanId'); await drop('photoQueue', 'uid'); await drop('hype', 'uid');
    for (const field of ['members', 'invited']) for (const d of (await db.collection('plans').where(field, 'array-contains', uid).get()).docs) await answerPlan({ uid, name: '' }, { id: d.id, join: false }).catch(() => {});
    await drop('mediaRequests', 'fromId'); await drop('mediaRequests', 'toId'); await drop('creatorWork', 'creatorId');
    for (const d of await all('giveaways', 'hostId', uid)) if (d.data().status === 'open') await d.ref.update({ status: 'cancelled' });
    try { for (const d of (await db.collectionGroup('entries').where('uid', '==', uid).get()).docs) await d.ref.delete(); } catch (e) { console.error('entries cleanup', e.message); }
    for (const d of await all('posts', 'authorId', uid)) await d.ref.update({ authorId: '', authorName: GONE });
    try { for (const d of (await db.collectionGroup('replies').where('authorId', '==', uid).get()).docs) await d.ref.update({ authorId: '', authorName: GONE }); }
    catch (e) { console.error('replies cleanup', e.message); }
    for (const d of await all('tickets', 'fanId', uid)) await d.ref.update({ fanName: GONE });
    await drop('reviews', 'uid'); await drop('rides', 'uid'); await drop('artistBookings', 'fromUid'); await drop('messages', 'fromId');
    // friends: friendships, "going" markers and the friend link
    for (const d of (await db.collection('friendships').where('members', 'array-contains', uid).get()).docs) await d.ref.delete();
    await drop('going', 'uid'); await drop('friendLinks', 'uid'); await drop('friendInvites', 'to'); await drop('friendInvites', 'from');
    for (const d of await all('slots', 'hostId', uid)) await d.ref.update({ status: 'closed' });
    for (const d of await all('transfers', 'fromUid', uid)) if (d.data().status === 'pending') await d.ref.update({ status: 'cancelled' });
    for (const p of ['users', 'artists', 'studios', 'creators', 'integrations', 'integrationSecrets', 'fees', 'admins']) await db.doc(`${p}/${uid}`).delete();
    // payouts/{uid} stays: it links past sales to the Stripe account, which the person closes with Stripe
    return { deleted: true };
  }

  return { connectOnboard, payoutStatus, syncAccount, checkout, handleEvent, cancelBooking, checkIn, cancelShow, issueTickets, claimVip, claimAdmin, createDoorInvite, claimDoor, createGroup, createGroupInvite, joinGroup, assertNotBanned, banUser, unbanUser, listMembers, setFees, saveIntegrations, testIntegration, hookLog, resendHook, setPayoutManagers, deleteAccount, doorSale, doorSaleStatus, drawGiveaway, promoQuote, transferTicket, cancelTransfer, claimTransfer, postReview, messageFans, sendSheet, sponsorHit, sponsorStats, doorList, inviteFriends, applyOpener, answerOpener, spotlight, photoBytes, submitShowPhoto, reviewShowPhoto, postHype, reactHype, createPlan, updatePlan, answerPlan, planMsg, calendarLink, calendarFeed, getSplit, setSplit, sendSplitNow, splitAccess, syncSiteSplit, requestArtistBooking, answerArtistBooking, crewSignup, crewRemove, requestVenueDate, answerVenueRequest, joinRide, leaveRide, joinTeam, leaveTeam, teamRole, createTeamInvite, removeTeamMember, teamSales, printTickets, paperBatches, voidPaper, paperOrder, taxReport, rescheduleShow, refundMoved, doorMerch, doorMerchStatus, savePass, passCheckout, myPasses, tableCheckout, tableList, daySheet, saveDaySheet, saveTicketLook, seriesTopUp, submitPerk, reviewPerk, perksAdmin, myPerks, endPerk, usePerk, myPerkUses, sendAnnouncement, endAnnouncement, saveVendorCall, applyVendor, myVendorApp, vendorApps, decideVendor, withdrawVendor, vendorCheckout, bundleView, bundleMark, bundleSend, bundleReturn, bundleSettle, bundleRelink, giftCardCheckout, redeemGift, myCredit, giftAdmin, setGiftCards, retryCredit, makeGiftCards, giftBatch, giftBatches, voidGift, payCredit, pushConfig, testPush, scheduled, joinWaitlist, leaveWaitlist, offerWaitlist, notify };
}
