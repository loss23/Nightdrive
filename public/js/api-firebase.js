// Live mode: Firebase Auth + Firestore (free Spark plan), with payments through the Cloudflare Worker.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithPopup, GoogleAuthProvider, signInWithEmailAndPassword, createUserWithEmailAndPassword, updateProfile, signOut, sendEmailVerification } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import { getFirestore, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, addDoc, collection, query, where, orderBy, limit, Timestamp, getCountFromServer, serverTimestamp, writeBatch, increment } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
import { getAnalytics, isSupported } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-analytics.js';
import { firebaseConfig, apiUrl } from '../firebase-config.js';
import { toMs, isAnnounced } from './logic.js';

const app = initializeApp(firebaseConfig);
isSupported().then(ok => { if (ok && firebaseConfig.measurementId) getAnalytics(app); }).catch(() => {});
const auth = getAuth(app), db = getFirestore(app);
let current = null;
const listeners = new Set();
onAuthStateChanged(auth, u => { current = u ? { uid: u.uid, name: u.displayName || '', email: u.email || '' } : null; listeners.forEach(cb => cb(current)); });
const authReady = new Promise(res => { const off = onAuthStateChanged(auth, () => { off(); res(); }); });

const one = async path => { const s = await getDoc(doc(db, path)); return s.exists() ? { id: s.id, ...s.data() } : null; };
const many = async q => (await getDocs(q)).docs.map(d => ({ id: d.id, ...d.data() }));
const need = () => { if (!current) throw new Error('Sign in first.'); return current.uid; };
const strip = o => { const { id, ...rest } = o; return rest; };
const byStart = (a, b) => toMs(a.startsAt) - toMs(b.startsAt);
// Payments and check-in go to the Cloudflare Worker, signed with the user's Firebase ID token.
const call = (name, { fresh = false } = {}) => async data => {
  if (!apiUrl) throw new Error('Payments aren’t switched on yet. The site owner needs to deploy the payment server.');
  if (!auth.currentUser) throw new Error('Sign in first.');
  let res;
  try {
    res = await fetch(`${apiUrl.replace(/\/$/, '')}/api/${name}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await auth.currentUser.getIdToken(fresh)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(data || {}),
    });
  } catch { throw Object.assign(new Error('Couldn’t reach the payment server. Check your connection and try again.'), { offline: true }); }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error?.message || 'Something went wrong. Try again.');
  return body;
};
const nice = e => {
  if (e.code === 'auth/too-many-requests') return new Error('Too many tries. Wait a minute and try again.');
  const m = { 'auth/invalid-credential': 'Wrong email or password.', 'auth/email-already-in-use': 'That email already has an account. Sign in instead.', 'auth/weak-password': 'Use a password with at least 6 characters.', 'auth/popup-closed-by-user': 'Sign-in window was closed.', 'permission-denied': 'You don’t have permission to do that.' };
  return new Error(m[e.code] || e.message || 'Something went wrong.');
};
const guard = fn => async (...a) => { try { return await fn(...a); } catch (e) { throw nice(e); } };

export const api = {
  demo: false,
  get user() { return current; },
  authReady,
  onAuth(cb) { listeners.add(cb); authReady.then(() => cb(current)); return () => listeners.delete(cb); },
  signInGoogle: guard(() => signInWithPopup(auth, new GoogleAuthProvider())),
  signInEmail: guard((email, pass) => signInWithEmailAndPassword(auth, email, pass)),
  signUpEmail: guard(async (email, pass, name) => {
    const c = await createUserWithEmailAndPassword(auth, email, pass);
    if (name) { await updateProfile(c.user, { displayName: name }); current = { ...current, name }; listeners.forEach(cb => cb(current)); }
  }),
  signOut: () => signOut(auth),

  getUser: id => one(`users/${id}`),
  saveUser: guard(async data => setDoc(doc(db, 'users', need()), data, { merge: true })),

  getArtist: id => one(`artists/${id}`),
  listArtists: async () => (await many(query(collection(db, 'artists'), limit(500)))).filter(a => !a.hidden && !a.retired).sort((a, b) => a.name.localeCompare(b.name)),
  saveArtist: guard(async data => setDoc(doc(db, 'artists', need()), strip(data), { merge: true })),

  // media creators (photographers, videographers, content creators), their portfolio pictures and coverage requests
  getCreator: id => one(`creators/${id}`),
  listCreators: async () => (await many(query(collection(db, 'creators'), limit(500)))).filter(c => !c.hidden && !c.retired).sort((a, b) => a.name.localeCompare(b.name)),
  // a group's media profile is creators/g_<groupId>, saved by its admins (groupId set)
  saveCreator: guard(async (data, groupId = '') => setDoc(doc(db, 'creators', groupId ? `g_${groupId}` : need()), { ...strip(data), ...(groupId ? { groupId } : {}) }, { merge: true })),
  listCreatorWork: async id => (await many(query(collection(db, 'creatorWork'), where('creatorId', '==', id)))).sort((a, b) => toMs(a.at) - toMs(b.at)),
  addCreatorWork: guard(async (photo, caption = '', groupId = '') => (await addDoc(collection(db, 'creatorWork'), { creatorId: groupId ? `g_${groupId}` : need(), ...(groupId ? { groupId } : {}), photo, caption, at: serverTimestamp() })).id),
  deleteCreatorWork: guard(id => deleteDoc(doc(db, 'creatorWork', id))),
  sendMediaRequest: guard(async r => (await addDoc(collection(db, 'mediaRequests'), { ...r, fromId: need(), status: 'new', createdAt: serverTimestamp() })).id),
  mediaRequestsToMe: async () => many(query(collection(db, 'mediaRequests'), where('toId', '==', need()))),
  mediaRequestsToGroup: async gid => many(query(collection(db, 'mediaRequests'), where('toGroup', '==', gid))),
  mediaRequestsFromMe: async toId => (await many(query(collection(db, 'mediaRequests'), where('fromId', '==', need())))).filter(r => !toId || r.toId === toId).sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt)),
  answerMediaRequest: guard((id, status, reply = '') => updateDoc(doc(db, 'mediaRequests', id), { status, reply, respondedAt: serverTimestamp() })),
  withdrawMediaRequest: guard(id => updateDoc(doc(db, 'mediaRequests', id), { status: 'withdrawn' })),

  getStudio: id => one(`studios/${id}`),
  listStudios: async () => (await many(query(collection(db, 'studios'), limit(300)))).filter(s => !s.retired).sort((a, b) => a.name.localeCompare(b.name)),
  saveStudio: guard(async data => setDoc(doc(db, 'studios', need()), { ...strip(data), ownerId: need() }, { merge: true })),
  listRooms: async studioId => (await many(query(collection(db, 'rooms'), where('studioId', '==', studioId)))).sort((a, b) => a.rate - b.rate),
  saveRoom: guard(async r => {
    const data = { ...strip(r), studioId: need() };
    if (r.id) { await setDoc(doc(db, 'rooms', r.id), data); return r.id; }
    return (await addDoc(collection(db, 'rooms'), data)).id;
  }),
  deleteRoom: guard(id => deleteDoc(doc(db, 'rooms', id))),
  getBusy: async (roomId, date) => (await one(`busy/${roomId}_${date}`))?.slots || [],

  listUpcomingShows: async () => (await many(query(collection(db, 'shows'), where('startsAt', '>=', Timestamp.fromMillis(Date.now() - 6 * 3600e3)), orderBy('startsAt'), limit(400)))).filter(s => s.status !== 'cancelled' && !s.hidden && ((isAnnounced(s) && !s.private) || s.artistId === current?.uid)),
  getShow: id => one(`shows/${id}`),
  setShowHostKind: (id, hostKind) => updateDoc(doc(db, 'shows', id), { hostKind }),
  showsByGroup: async gid => (await many(query(collection(db, 'shows'), where('hostGroup', '==', gid), limit(300)))).filter(s => !s.hidden && !s.private).sort(byStart),
  // private (unlisted) shows: only their host sees them in lists
  showsByArtist: async id => (await many(query(collection(db, 'shows'), where('artistId', '==', id), limit(300)))).filter(s => !s.private || s.artistId === current?.uid).sort(byStart),
  saveShow: guard(async sh => {
    const data = { ...strip(sh), artistId: need(), startsAt: Timestamp.fromMillis(toMs(sh.startsAt)) };
    if (sh.id) { const { status, ...upd } = data; await updateDoc(doc(db, 'shows', sh.id), upd); return sh.id; }
    return (await addDoc(collection(db, 'shows'), { ...data, status: 'scheduled' })).id;
  }),
  deleteShow: guard(id => deleteDoc(doc(db, 'shows', id))),
  // repeating shows
  saveSeries: guard(async se => { const data = { ...strip(se), artistId: need() }; if (se.id) { await updateDoc(doc(db, 'series', se.id), data); return se.id; } return (await addDoc(collection(db, 'series'), { ...data, createdAt: serverTimestamp() })).id; }),
  getSeries: async id => { try { return await one(`series/${id}`); } catch { return null; } },
  // tours: several dates under one name and page
  getTour: id => one(`tours/${id}`),
  saveTour: guard(async t => { const data = { ...strip(t), artistId: need() }; if (t.id) { await updateDoc(doc(db, 'tours', t.id), data); return t.id; } return (await addDoc(collection(db, 'tours'), { ...data, createdAt: serverTimestamp() })).id; }),
  showsByTour: async id => (await many(query(collection(db, 'shows'), where('tourId', '==', id), limit(100)))).filter(s => !s.hidden && !s.private).sort(byStart),
  toursByArtist: async id => many(query(collection(db, 'tours'), where('artistId', '==', id), limit(50))),
  // presale codes live apart from the show, readable only by the host (the payment server checks them)
  setPresaleCode: guard((showId, code) => setDoc(doc(db, 'showSecrets', showId), { presaleCode: code, artistId: need() }, { merge: true })),
  setShowPassword: guard((showId, password) => setDoc(doc(db, 'showSecrets', showId), { password, artistId: need() }, { merge: true })),
  getPresaleCode: async showId => { try { return (await one(`showSecrets/${showId}`))?.presaleCode || ''; } catch { return ''; } },
  // promo codes sit with the presale code; promoUsed (uses so far) is counted by the payment server
  setPromos: guard((showId, promos) => setDoc(doc(db, 'showSecrets', showId), { promos, artistId: need() }, { merge: true })),
  getSecrets: async showId => { try { return (await one(`showSecrets/${showId}`)) || {}; } catch { return {}; } },
  promoQuote: data => call('promoQuote')(data),

  // ticket transfers
  transferTicket: (code, email = '') => call('transferTicket')({ code, email }),
  cancelTransfer: id => call('cancelTransfer')({ id }),
  claimTransfer: id => call('claimTransfer')({ id }),
  getTransfer: async id => { try { return await one(`transfers/${id}`); } catch { return null; } },
  myTransfers: async () => current ? many(query(collection(db, 'transfers'), where('fromUid', '==', current.uid), where('status', '==', 'pending'))) : [],

  // reviews
  postReview: (showId, rating, text) => call('postReview')({ showId, rating, text }),
  reviewsFor: async (field, id) => (await many(query(collection(db, 'reviews'), where(field, '==', id), limit(200)))).sort((a, b) => (b.at || 0) - (a.at || 0)),
  replyReview: guard((id, reply) => updateDoc(doc(db, 'reviews', id), { reply, repliedAt: serverTimestamp() })),
  deleteReview: guard(id => deleteDoc(doc(db, 'reviews', id))),

  // set times, waitlist and payout splits
  setSplits: guard((showId, splits) => setDoc(doc(db, 'showSecrets', showId), { splits, artistId: need() }, { merge: true })),
  setSheet: guard((showId, sheet) => setDoc(doc(db, 'showSecrets', showId), { ...sheet, artistId: need() }, { merge: true })),
  joinWaitlist: (showId, qty) => call('joinWaitlist')({ showId, qty }),
  leaveWaitlist: showId => call('leaveWaitlist')({ showId }),
  offerWaitlist: (showId, count, hours) => call('offerWaitlist')({ showId, count, hours }),
  calendarLink: (reset = false) => call('calendarLink')({ reset }),
  getSplit: () => call('getSplit')({}),
  setSplit: d => call('setSplit')(d),
  sendSplitNow: () => call('sendSplitNow')({}),
  splitAccess: () => call('splitAccess')({}),
  myWaitlist: async () => current ? (await many(query(collection(db, 'waitlist'), where('uid', '==', current.uid)))).filter(w => ['waiting', 'offered'].includes(w.status)) : [],
  myWaitSpot: async showId => { if (!current) return null; try { return await one(`waitlist/${showId}_${current.uid}`); } catch { return null; } },
  waitlistFor: async showId => (await many(query(collection(db, 'waitlist'), where('artistId', '==', need()), where('showId', '==', showId)))).sort((a, b) => a.at - b.at),

  // push notifications
  // booking an artist
  getArtistBooking: async id => { try { return await one(`artistBooking/${id}`); } catch { return null; } },
  saveArtistBooking: guard(p => setDoc(doc(db, 'artistBooking', need()), { open: !!p.open, rateFrom: p.rateFrom || 0, note: p.note || '', takes: p.takes || '' })),
  bookingsForMe: async () => (await many(query(collection(db, 'artistBookings'), where('artistId', '==', need())))).sort((a, b) => (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1) || b.at - a.at),
  bookingsISent: async () => (await many(query(collection(db, 'artistBookings'), where('fromUid', '==', need())))).sort((a, b) => b.at - a.at),
  requestArtistBooking: call('requestArtistBooking'),
  answerArtistBooking: (id, accept, reply) => call('answerArtistBooking')({ id, accept, reply }),
  // crew and volunteers
  getCrew: async showId => { try { return await one(`crew/${showId}`); } catch { return null; } },
  saveCrew: guard(async (show, { shifts, open }) => {
    const ref = doc(db, 'crew', show.id), had = (await getDoc(ref)).data();
    const data = { artistId: need(), showTitle: String(show.title || '').slice(0, 120), venue: String(show.venue || '').slice(0, 80), startsAt: Timestamp.fromMillis(toMs(show.startsAt)), shifts: shifts.slice(0, 30), open: open !== false };
    if (had) await updateDoc(ref, data); else await setDoc(ref, { ...data, filled: {} });
  }),
  crewSignups: async showId => many(collection(db, 'crew', showId, 'signups')),
  myCrewSignup: async showId => { try { return await one(`crew/${showId}/signups/${need()}`); } catch { return null; } },
  crewSignup: (showId, shiftId, join, phone = '') => call('crewSignup')({ showId, shiftId, join, phone }),
  crewRemove: (showId, uid) => call('crewRemove')({ showId, uid }),
  // venue pages
  getVenue: async id => { try { return await one(`venues/${id}`); } catch { return null; } },
  myVenues: async uid => (await many(query(collection(db, 'venues'), where('ownerId', '==', uid || need()), limit(20)))).filter(v => !v.hidden),
  listVenues: async () => (await many(query(collection(db, 'venues'), limit(500)))).filter(v => !v.hidden),
  venuesInCity: async slug => (await many(query(collection(db, 'venues'), where('citySlug', '==', slug)))).filter(v => !v.hidden).sort((a, b) => a.name.localeCompare(b.name)),
  myVenues: async () => many(query(collection(db, 'venues'), where('ownerId', '==', need()))),
  saveVenue: guard(async ({ id, isNew, ...v }) => {
    if (isNew) await setDoc(doc(db, 'venues', id), { ...v, ownerId: need(), createdAt: serverTimestamp() });
    else { const { name, city, citySlug, ...rest } = v; await updateDoc(doc(db, 'venues', id), rest); }
    return id;
  }),
  deleteVenue: guard(id => deleteDoc(doc(db, 'venues', id))),
  venueRequests: async venueId => (await many(query(collection(db, 'venueRequests'), where('ownerId', '==', need())))).filter(r => r.venueId === venueId).sort((a, b) => (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1) || a.date - b.date),
  myVenueRequests: async () => many(query(collection(db, 'venueRequests'), where('fromUid', '==', need()))),
  requestVenueDate: (venueId, date, note) => call('requestVenueDate')({ venueId, date, note }),
  answerVenueRequest: (requestId, accept, reply) => call('answerVenueRequest')({ requestId, accept, reply }),
  // ride together
  ridesFor: async showId => {
    const me = need();
    const [theirs, mine] = await Promise.all([many(query(collection(db, 'rides'), where('showId', '==', showId), where('viewers', 'array-contains', me))), many(query(collection(db, 'rides'), where('uid', '==', me)))]);
    return [...mine.filter(r => r.showId === showId), ...theirs.filter(r => r.uid !== me)].sort((a, b) => toMs(a.at) - toMs(b.at));
  },
  myRides: async () => many(query(collection(db, 'rides'), where('uid', '==', need()))),
  saveRide: guard(async r => {
    const data = { from: r.from || '', seats: r.seats || 1, note: r.note || '', viewers: (r.viewers || []).slice(0, 500) };
    if (r.id) { await updateDoc(doc(db, 'rides', r.id), data); return r.id; }
    return (await addDoc(collection(db, 'rides'), { ...data, showId: r.show.id, showTitle: String(r.show.title || '').slice(0, 120), startsAt: Timestamp.fromMillis(toMs(r.show.startsAt)), uid: need(), name: (current?.name || '').slice(0, 80), kind: r.kind, riders: {}, riderIds: [], at: Date.now() })).id;
  }),
  updateRideViewers: guard((id, viewers) => updateDoc(doc(db, 'rides', id), { viewers: viewers.slice(0, 500) })),
  deleteRide: guard(id => deleteDoc(doc(db, 'rides', id))),
  joinRide: id => call('joinRide')({ rideId: id }),
  leaveRide: id => call('leaveRide')({ rideId: id }),
  // street team links
  myRefLinks: async () => (await many(query(collection(db, 'refLinks'), where('artistId', '==', need())))).sort((a, b) => toMs(a.createdAt) - toMs(b.createdAt)),
  saveRefLink: guard(async l => {
    const data = { name: l.name, showId: l.showId || '', cutPct: l.cutPct || 0, off: !!l.off };
    if (l.id) { await updateDoc(doc(db, 'refLinks', l.id), data); return l.id; }
    const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');
    await setDoc(doc(db, 'refLinks', id), { ...data, artistId: need(), createdAt: serverTimestamp() });
    return id;
  }),
  deleteRefLink: guard(id => deleteDoc(doc(db, 'refLinks', id))),
  spotlight: async () => { if (!apiUrl) return { shows: [] }; const r = await fetch(`${apiUrl.replace(/\/$/, '')}/api/spotlight`); return r.ok ? r.json() : { shows: [] }; },
  photoSrc: p => p.src || `${(apiUrl || '').replace(/\/$/, '')}/img/photo/${p.id}`,
  flyerSrc: id => `${(apiUrl || '').replace(/\/$/, '')}/og/show/${id}`,
  pushConfig: async () => { if (!apiUrl) return { publicKey: '' }; try { return await (await fetch(`${apiUrl.replace(/\/$/, '')}/api/pushConfig`, { method: 'POST' })).json(); } catch { return { publicKey: '' }; } },
  savePushSub: guard(async sub => {
    const ref = doc(db, 'pushSubs', need()), had = (await getDoc(ref)).data() || {};
    const subs = [{ endpoint: sub.endpoint, keys: sub.keys }, ...(had.subs || []).filter(s => s.endpoint !== sub.endpoint)].slice(0, 10);
    await setDoc(ref, { subs, updatedAt: serverTimestamp() }, { merge: true });
  }),
  removePushSub: guard(async endpoint => {
    const ref = doc(db, 'pushSubs', need()), had = (await getDoc(ref)).data();
    if (had) await setDoc(ref, { subs: (had.subs || []).filter(s => s.endpoint !== endpoint), updatedAt: serverTimestamp() }, { merge: true });
  }),
  setPushNews: guard(async on => { const ref = doc(db, 'pushSubs', need()), had = (await getDoc(ref)).data() || {}; await setDoc(ref, { subs: had.subs || [], news: !!on, updatedAt: serverTimestamp() }, { merge: true }); }),
  livePerks: async () => { try { return await many(query(collection(db, 'perks'), where('status', '==', 'live'), limit(300))); } catch { return []; } },
  submitPerk: data => call('submitPerk')(data),
  reviewPerk: (id, status) => call('reviewPerk')({ id, status }),
  perksAdmin: () => call('perksAdmin')({}),
  myPerks: () => current ? call('myPerks')({}) : [],
  endPerk: id => call('endPerk')({ id }),
  usePerk: (perkId, code) => call('usePerk')({ perkId, code, tz: new Date().getTimezoneOffset() }),
  myPerkUses: () => current ? call('myPerkUses')({}) : [],
  announcements: async () => { try { return (await many(query(collection(db, 'announcements'), orderBy('at', 'desc'), limit(20)))); } catch { return []; } },
  sendAnnouncement: data => call('sendAnnouncement')(data),
  endAnnouncement: id => call('endAnnouncement')({ id }),
  setPushWeekend: guard(async on => { const ref = doc(db, 'pushSubs', need()), had = (await getDoc(ref)).data() || {}; await setDoc(ref, { subs: had.subs || [], weekend: !!on, updatedAt: serverTimestamp() }, { merge: true }); }),
  pushPrefs: async () => { try { return (await one(`pushSubs/${need()}`)) || {}; } catch { return {}; } },
  setPushReminders: guard(async on => { const ref = doc(db, 'pushSubs', need()), had = (await getDoc(ref)).data() || {}; await setDoc(ref, { subs: had.subs || [], reminders: !!on, updatedAt: serverTimestamp() }, { merge: true }); }),
  testPush: () => call('testPush')({}),


  // ---------- friends ----------
  // friendships/{a}_{b} with members [a, b] sorted; friendLinks/{token} for sharing; going/{showId}_{uid}
  myFriendLink: guard(async () => {
    const me = need(), u = (await one(`users/${me}`)) || {};
    let token = u.friendToken;
    if (!token) { token = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(36).padStart(2, '0')).join('').slice(0, 16); await setDoc(doc(db, 'users', me), { friendToken: token }, { merge: true }); }
    await setDoc(doc(db, 'friendLinks', token), { uid: me, name: (current.name || 'Nightdrive user').slice(0, 80), at: Date.now() });
    return token;
  }),
  getFriendLink: async token => { try { return await one(`friendLinks/${token}`); } catch { return null; } },
  friendships: async () => current ? many(query(collection(db, 'friendships'), where('members', 'array-contains', current.uid), limit(500))) : [],
  requestFriend: guard(async (other, otherName, via = '') => {
    const me = need(), members = [me, other].sort();
    await setDoc(doc(db, 'friendships', members.join('_')), { members, names: { [me]: (current.name || '').slice(0, 80), [other]: String(otherName || '').slice(0, 80) }, from: me, status: via ? 'accepted' : 'pending', via, at: Date.now(), ...(via ? { acceptedAt: Date.now() } : {}) });
    return members.join('_');
  }),
  acceptFriend: guard(async (id, names) => updateDoc(doc(db, 'friendships', id), { status: 'accepted', acceptedAt: Date.now(), names: { ...names, [need()]: (current.name || '').slice(0, 80) } })),
  removeFriend: guard(id => deleteDoc(doc(db, 'friendships', id))),
  myGoing: async () => current ? many(query(collection(db, 'going'), where('uid', '==', current.uid))) : [],
  // status: 'going' (has tickets, telling friends) or 'interested' (saved; friends see it too)
  setGoing: guard(async (show, on, viewers, status = 'going') => {
    const ref = doc(db, 'going', `${show.id}_${need()}`);
    if (!on) return deleteDoc(ref);
    await setDoc(ref, { showId: show.id, uid: need(), status, name: (current.name || '').slice(0, 80), viewers: viewers.slice(0, 500), showTitle: String(show.title || '').slice(0, 120), venue: String(show.venue || '').slice(0, 80), startsAt: Timestamp.fromMillis(toMs(show.startsAt)), at: Date.now() });
  }),
  updateGoingViewers: guard((id, viewers) => updateDoc(doc(db, 'going', id), { viewers: viewers.slice(0, 500) })),
  friendsGoing: async showId => current ? (await many(query(collection(db, 'going'), where('showId', '==', showId), where('viewers', 'array-contains', current.uid)))) : [],
  inviteFriends: (showId, uids, note = '') => call('inviteFriends')({ showId, uids, note }),
  myInvites: async () => current ? (await many(query(collection(db, 'friendInvites'), where('to', '==', current.uid), limit(100)))).sort((a, b) => b.at - a.at) : [],
  sentInvites: async showId => current ? many(query(collection(db, 'friendInvites'), where('from', '==', current.uid), where('showId', '==', showId))) : [],
  markInvite: guard((id, status) => updateDoc(doc(db, 'friendInvites', id), { status })),
  dismissInvite: guard(id => deleteDoc(doc(db, 'friendInvites', id))),
  friendsGoingAll: async () => current ? many(query(collection(db, 'going'), where('viewers', 'array-contains', current.uid), limit(300))) : [],
  // friends feed: what friends posted in public (reviews, approved pictures, hype posts); going markers come from friendsGoingAll
  friendsFeed: async ids => {
    const out = { reviews: [], photos: [], hype: [] };
    for (let i = 0; i < ids.length && i < 120; i += 30) {
      const part = ids.slice(i, i + 30);
      const [r, p, h] = await Promise.all([
        many(query(collection(db, 'reviews'), where('uid', 'in', part), limit(40))).catch(() => []),
        many(query(collection(db, 'showPhotos'), where('fanId', 'in', part), limit(20))).catch(() => []),
        many(query(collection(db, 'hype'), where('uid', 'in', part), limit(60))).catch(() => []),
      ]);
      out.reviews.push(...r); out.photos.push(...p); out.hype.push(...h);
    }
    return out;
  },
  // hype wall
  hypeFor: async showId => (await many(query(collection(db, 'hype'), where('showId', '==', showId), limit(300)))).sort((a, b) => b.at - a.at),
  postHype: (showId, text) => call('postHype')({ showId, text }),
  reactHype: (id, react) => call('reactHype')({ id, react }),
  deleteHype: guard(id => deleteDoc(doc(db, 'hype', id))),
  // meetup plans
  myPlans: async () => {
    if (!current) return [];
    const [a, b] = await Promise.all(['members', 'invited'].map(f => many(query(collection(db, 'plans'), where(f, 'array-contains', current.uid), limit(100))).catch(() => [])));
    return [...a, ...b].sort((x, y) => x.startsAt - y.startsAt);
  },
  getPlan: async id => { try { return await one(`plans/${id}`); } catch { return null; } },
  planMsgs: async id => (await many(query(collection(db, 'plans', id, 'msgs'), limit(300)))).sort((a, b) => a.at - b.at),
  createPlan: data => call('createPlan')(data),
  updatePlan: data => call('updatePlan')(data),
  answerPlan: (id, join) => call('answerPlan')({ id, join }),
  planMsg: (id, text) => call('planMsg')({ id, text }),


  // ---------- find an opener ----------
  openSlots: async () => (await many(query(collection(db, 'slots'), where('status', '==', 'open'), limit(200)))).filter(s => s.startsAt > Date.now()).sort((a, b) => a.startsAt - b.startsAt),
  mySlots: async () => (await many(query(collection(db, 'slots'), where('hostId', '==', need()), limit(100)))).sort((a, b) => b.startsAt - a.startsAt),
  getSlot: id => one(`slots/${id}`),
  saveSlot: guard(async sl => { const data = { ...strip(sl), hostId: need() }; if (sl.id) { await updateDoc(doc(db, 'slots', sl.id), data); return sl.id; } return (await addDoc(collection(db, 'slots'), { ...data, status: 'open', createdAt: serverTimestamp() })).id; }),
  setSlotStatus: guard((id, status) => updateDoc(doc(db, 'slots', id), { status })),
  deleteSlot: guard(id => deleteDoc(doc(db, 'slots', id))),
  appsForSlot: async id => (await many(query(collection(db, 'slots', id, 'apps')))).sort((a, b) => a.at - b.at),
  myApp: async slotId => { if (!current) return null; try { return await one(`slots/${slotId}/apps/${current.uid}`); } catch { return null; } },
  applyOpener: (slotId, message) => call('applyOpener')({ slotId, message }),
  answerOpener: (slotId, uid, accept) => call('answerOpener')({ slotId, uid, accept }),

  // messages to fans
  messageFans: data => call('messageFans')(data),
  sendSheet: data => call('sendSheet')(data),
  sponsorStats: showId => call('sponsorStats')({ showId }),
  myMessages: async () => current ? (await many(query(collection(db, 'messages'), where('to', 'array-contains', current.uid), limit(100)))).map(({ to, ...m }) => m).sort((a, b) => b.at - a.at) : [],
  sentMessages: async () => (await many(query(collection(db, 'messages'), where('fromId', '==', need()), limit(100)))).map(({ to, ...m }) => m).sort((a, b) => b.at - a.at),

  // giveaways: a host gives away tickets or merch; fans enter (entries/{uid}); the server draws winners
  getGiveaway: id => one(`giveaways/${id}`),
  giveawaysFor: async (field, id) => (await many(query(collection(db, 'giveaways'), where(field, '==', id), limit(100)))).sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt)),
  openGiveaways: async () => (await many(query(collection(db, 'giveaways'), where('status', '==', 'open'), limit(200)))).filter(g => toMs(g.endsAt) > Date.now()).sort((a, b) => toMs(a.endsAt) - toMs(b.endsAt)),
  createGiveaway: guard(async g => (await addDoc(collection(db, 'giveaways'), { ...strip(g), hostId: need(), status: 'open', createdAt: serverTimestamp() })).id),
  cancelGiveaway: guard(id => updateDoc(doc(db, 'giveaways', id), { status: 'cancelled' })),
  enterGiveaway: guard((id, e) => setDoc(doc(db, 'giveaways', id, 'entries', need()), { uid: need(), name: e.name, contact: e.contact || '', at: serverTimestamp() })),
  leaveGiveaway: guard(id => deleteDoc(doc(db, 'giveaways', id, 'entries', need()))),
  myEntry: async id => { if (!current) return null; try { return await one(`giveaways/${id}/entries/${current.uid}`); } catch { return null; } },
  giveawayEntries: async id => many(query(collection(db, 'giveaways', id, 'entries'), limit(5000))),
  drawGiveaway: (giveawayId, early = false) => call('drawGiveaway')({ giveawayId, early }),
  recordView: async id => { if (current) try { await setDoc(doc(db, 'shows', id, 'views', current.uid), { at: serverTimestamp() }); } catch {} },
  countViews: async id => { try { return (await getCountFromServer(collection(db, 'shows', id, 'views'))).data().count; } catch { return null; } },

  listMerch: id => many(query(collection(db, 'merch'), where('artistId', '==', id))),
  groupMerch: gid => many(query(collection(db, 'merch'), where('groupId', '==', gid))),
  getMerch: id => one(`merch/${id}`),
  saveMerch: guard(async m => {
    const data = { ...strip(m), artistId: need() };
    if (m.id) { await updateDoc(doc(db, 'merch', m.id), data); return m.id; }
    return (await addDoc(collection(db, 'merch'), data)).id;
  }),
  deleteMerch: guard(id => deleteDoc(doc(db, 'merch', id))),

  follow: guard(a => setDoc(doc(db, 'follows', `${need()}_${a.id}`), { fanId: need(), artistId: a.id, artistName: a.name, at: serverTimestamp() })),
  unfollow: guard(id => deleteDoc(doc(db, 'follows', `${need()}_${id}`))),
  myFollows: async () => current ? many(query(collection(db, 'follows'), where('fanId', '==', current.uid))) : [],
  followerCount: async id => (await getCountFromServer(query(collection(db, 'follows'), where('artistId', '==', id)))).data().count,

  myTickets: async () => current ? many(query(collection(db, 'tickets'), where('fanId', '==', current.uid))) : [],
  ticketsForArtist: async () => many(query(collection(db, 'tickets'), where('artistId', '==', need()), limit(5000))),
  ticketsForShow: showId => many(query(collection(db, 'tickets'), where('artistId', '==', need()), where('showId', '==', showId))),
  myOrders: async () => current ? (await many(query(collection(db, 'orders'), where('fanId', '==', current.uid)))).filter(o => !['pending', 'expired', 'failed'].includes(o.status)) : [],
  ordersForArtist: async () => (await many(query(collection(db, 'orders'), where('artistId', '==', need())))).filter(o => ['paid', 'shipped', 'handed'].includes(o.status)),
  getOrder: id => one(`orders/${id}`),
  markShipped: guard((id, tracking) => updateDoc(doc(db, 'orders', id), { status: 'shipped', tracking: tracking || '', shippedAt: serverTimestamp() })),
  // site admins query by group; group admins by their name on the order (no extra index needed)
  groupOrders: async gid => {
    const me = need(), siteAdmin = (await getDoc(doc(db, 'admins', me))).exists();
    const list = siteAdmin ? await many(query(collection(db, 'orders'), where('groupId', '==', gid), limit(200)))
      : (await many(query(collection(db, 'orders'), where('groupAdmins', 'array-contains', me), limit(300)))).filter(o => o.groupId === gid);
    return list.filter(o => o.status !== 'pending' && o.status !== 'expired').sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
  },
  bookingsAsArtist: async () => (await many(query(collection(db, 'bookings'), where('artistId', '==', need())))).filter(b => b.status !== 'expired'),
  bookingsAsStudio: async () => (await many(query(collection(db, 'bookings'), where('studioId', '==', need())))).filter(b => ['confirmed', 'cancelled', 'completed'].includes(b.status)),
  getBooking: id => one(`bookings/${id}`),

  payoutInfo: call('payoutStatus'),
  startPayouts: call('connectOnboard'),
  checkout: call('checkout'),
  cancelBooking: id => call('cancelBooking')({ bookingId: id }),
  checkIn: (showId, code, collect = '') => call('checkIn')({ showId, code, collect }),
  doorList: showId => call('doorList')({ showId }),
  doorSale: data => call('doorSale')(data),
  doorSaleStatus: (showId, sessionId) => call('doorSaleStatus')({ showId, sessionId }),
  getDoorPay: id => one(`doorPay/${id}`),
  cancelShow: showId => call('cancelShow')({ showId }),

  // ---------- door team ----------
  createDoorInvite: opts => call('createDoorInvite')(opts),
  claimDoor: token => call('claimDoor', { fresh: true })({ token }),
  getDoorInvite: token => one(`doorInvites/${token}`),
  listDoorInvites: async () => (await many(query(collection(db, 'doorInvites'), where('artistId', '==', need())))).sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt)),
  deleteDoorInvite: guard(token => deleteDoc(doc(db, 'doorInvites', token))),
  listDoorStaff: async () => many(query(collection(db, 'doorStaff'), where('artistId', '==', need()))),
  removeDoorStaff: guard(id => deleteDoc(doc(db, 'doorStaff', id))),
  // show teams (co-hosts)
  myShowTeams: async uid => { try { return await many(query(collection(db, 'showTeams'), where('memberIds', 'array-contains', uid))); } catch { return []; } },
  showTeam: async showId => { try { const d = await getDoc(doc(db, 'showTeams', showId)); return d.exists() ? { id: d.id, ...d.data() } : null; } catch { return null; } },
  getTeamInvite: async token => { const d = await getDoc(doc(db, 'teamInvites', token)); return d.exists() ? { id: d.id, ...d.data() } : null; },
  teamInvitesFor: async showId => (await many(query(collection(db, 'teamInvites'), where('artistId', '==', need())))).filter(i => i.showId === showId && i.expiresAt > Date.now()),
  deleteTeamInvite: guard(token => deleteDoc(doc(db, 'teamInvites', token))),
  createTeamInvite: (showId, role) => call('createTeamInvite')({ showId, role }),
  joinTeam: token => call('joinTeam')({ token }),
  leaveTeam: showId => call('leaveTeam')({ showId }),
  removeTeamMember: (showId, uid, role = '') => call('removeTeamMember')({ showId, uid, role }),
  teamSales: showId => call('teamSales')({ showId }),
  printTickets: data => call('printTickets')(data),
  paperBatches: showId => call('paperBatches')({ showId }),
  paperOrder: orderId => call('paperOrder')({ orderId }),
  taxReport: (year, groupId = '') => call('taxReport')({ year, groupId }),
  rescheduleShow: (showId, startsAt, note = '') => call('rescheduleShow')({ showId, startsAt, note }),
  refundMoved: code => call('refundMoved')({ code }),
  doorMerch: data => call('doorMerch')(data),
  doorMerchStatus: (showId, orderId) => call('doorMerchStatus')({ showId, orderId }),
  savePass: data => call('savePass')(data),
  passCheckout: (passId, qty) => call('passCheckout')({ passId, qty }),
  myPasses: () => current ? call('myPasses')({}) : [],
  saveTicketLook: (showId, look) => call('saveTicketLook')({ showId, look }),
  ticketLook: id => one(`ticketLooks/${id}`).catch(() => null),
  giftCardCheckout: data => call('giftCardCheckout')(data),
  redeemGift: code => call('redeemGift')({ code }),
  myCredit: async () => current ? call('myCredit')({}) : { balance: 0, log: [], bought: [], on: !!(await one('settings/giftCards').catch(() => null))?.on },
  giftAdmin: () => call('giftAdmin')({}),
  setGiftCards: on => call('setGiftCards')({ on }),
  retryCredit: () => call('retryCredit')({}),
  makeGiftCards: data => call('makeGiftCards')(data),
  giftBatch: id => call('giftBatch')({ id }),
  giftBatches: () => call('giftBatches')({}),
  voidGift: code => call('voidGift')({ code }),
  getPass: id => one(`passes/${id}`),
  passesByHost: id => many(query(collection(db, 'passes'), where('hostId', '==', id))),
  tableCheckout: (showId, tableId, party, password = '') => call('tableCheckout')({ showId, tableId, party, password }),
  tableList: showId => call('tableList')({ showId }),
  daySheet: showId => call('daySheet')({ showId }),
  saveDaySheet: data => call('saveDaySheet')(data),
  passesForShow: showId => many(query(collection(db, 'passes'), where('showIds', 'array-contains', showId))),
  voidPaper: (batchId, codes = null) => call('voidPaper')({ batchId, codes }),
  bundleView: token => call('bundleView')({ token }),
  vendorCall: async showId => { try { return await one(`vendorCalls/${showId}`); } catch { return null; } },
  saveVendorCall: data => call('saveVendorCall')(data),
  applyVendor: data => call('applyVendor')(data),
  myVendorApp: showId => current ? call('myVendorApp')({ showId }) : null,
  vendorApps: showId => call('vendorApps')({ showId }),
  decideVendor: (id, status, note = '') => call('decideVendor')({ id, status, note }),
  withdrawVendor: id => call('withdrawVendor')({ id }),
  vendorCheckout: id => call('vendorCheckout')({ id }),
  bundleMark: (token, code, sold, buyer = '') => call('bundleMark')({ token, code, sold, buyer }),
  bundleSend: (token, code, buyer = '') => call('bundleSend')({ token, code, buyer }),
  bundleReturn: token => call('bundleReturn')({ token }),
  bundleSettle: (batchId, amount, note = '') => call('bundleSettle')({ batchId, amount, note }),
  bundleRelink: batchId => call('bundleRelink')({ batchId }),
  updateShowDetails: guard((showId, patch) => updateDoc(doc(db, 'shows', showId), patch)),
  myDoorTeams: async uid => { try { return await many(query(collection(db, 'doorStaff'), where('uid', '==', uid))); } catch { return []; } },

  // ---------- admins and groups ----------
  isAdmin: async uid => { try { return (await getDoc(doc(db, 'admins', uid))).exists(); } catch { return false; } },
  claimAdmin: call('claimAdmin', { fresh: true }),
  listAdmins: async () => many(collection(db, 'admins')),
  addAdmin: guard(async (uid, name, email = '') => setDoc(doc(db, 'admins', uid), { name: name || '', email, addedBy: need(), at: serverTimestamp() })),
  removeAdmin: guard(uid => deleteDoc(doc(db, 'admins', uid))),
  listGroups: async () => (await many(collection(db, 'groups'))).sort((a, b) => a.name.localeCompare(b.name)),
  getGroup: id => one(`groups/${id}`),
  saveGroup: guard(async (id, g) => setDoc(doc(db, 'groups', id), strip(g), { merge: true })),
  deleteGroup: guard(id => deleteDoc(doc(db, 'groups', id))),
  groupMembers: async gid => (await many(query(collection(db, 'artists'), where('groups', 'array-contains', gid)))).sort((a, b) => a.name.localeCompare(b.name)),
  // change an artist's groups and copy them onto the artist's shows so group pages and the RMP site see them
  setArtistGroups: guard(async (artistId, groups) => {
    // name the one group being changed so a group admin's write passes the rules
    const prev = (await one(`artists/${artistId}`))?.groups || [];
    const changed = [...groups.filter(g => !prev.includes(g)), ...prev.filter(g => !groups.includes(g))];
    const extra = changed.length === 1 ? { groupChange: changed[0] } : {};
    await updateDoc(doc(db, 'artists', artistId), { groups, ...extra });
    const shows = await many(query(collection(db, 'shows'), where('artistId', '==', artistId), limit(300)));
    const batch = writeBatch(db);
    shows.forEach(sh => batch.update(doc(db, 'shows', sh.id), { groups, ...extra }));
    if (shows.length) await batch.commit();
  }),
  setArtistVerified: guard((artistId, verified) => updateDoc(doc(db, 'artists', artistId), { verified })),

  // ---------- groups for everyone: create, join links, members, admins, fans ----------
  createGroup: g => call('createGroup', { fresh: true })(g),
  createGroupInvite: opts => call('createGroupInvite')(opts),
  joinGroup: (groupId, token) => call('joinGroup', { fresh: true })({ groupId, token }),
  getGroupInvite: (gid, token) => one(`groups/${gid}/invites/${token}`),
  listGroupInvites: async gid => (await many(collection(db, 'groups', gid, 'invites'))).sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt)),
  deleteGroupInvite: guard((gid, token) => deleteDoc(doc(db, 'groups', gid, 'invites', token))),
  setGroupAdmins: guard((gid, admins) => updateDoc(doc(db, 'groups', gid), { admins })),
  leaveGroup: guard(async gid => {
    const me = need(), a = await one(`artists/${me}`);
    const groups = (a?.groups || []).filter(g => g !== gid);
    await updateDoc(doc(db, 'artists', me), { groups });
    const shows = await many(query(collection(db, 'shows'), where('artistId', '==', me), limit(300)));
    const batch = writeBatch(db);
    shows.forEach(sh => batch.update(doc(db, 'shows', sh.id), { groups }));
    if (shows.length) await batch.commit();
  }),
  followGroup: guard(g => setDoc(doc(db, 'follows', `${need()}_g_${g.id}`), { fanId: need(), groupId: g.id, groupName: g.name, at: serverTimestamp() })),
  unfollowGroup: guard(gid => deleteDoc(doc(db, 'follows', `${need()}_g_${gid}`))),
  groupFollowerCount: async gid => (await getCountFromServer(query(collection(db, 'follows'), where('groupId', '==', gid)))).data().count,

  // ---------- lineup: artists performing at a show ----------
  lineupForShow: showId => many(query(collection(db, 'lineup'), where('showId', '==', showId))),
  inviteToLineup: guard(async (show, artist) => setDoc(doc(db, 'lineup', `${show.id}_${artist.id}`), {
    showId: show.id, artistId: artist.id, artistName: (artist.name || '').slice(0, 80), hostId: need(), hostName: (show.hostName || show.artistName || '').slice(0, 80),
    showTitle: (show.title || '').slice(0, 80), startsAt: show.startsAt, status: 'invited', invitedAt: serverTimestamp() })),
  removeFromLineup: guard(id => deleteDoc(doc(db, 'lineup', id))),
  respondLineup: guard((id, status) => updateDoc(doc(db, 'lineup', id), { status, respondedAt: serverTimestamp() })),
  myLineupInvites: async uid => { try { return await many(query(collection(db, 'lineup'), where('artistId', '==', uid), where('status', '==', 'invited'))); } catch { return []; } },
  performingAt: async artistId => many(query(collection(db, 'lineup'), where('artistId', '==', artistId), where('status', '==', 'accepted'))),
  setOtherArtists: guard((showId, names) => updateDoc(doc(db, 'shows', showId), { otherArtists: names })),

  // ---------- bans (site admins) ----------
  banUser: opts => call('banUser')(opts),
  unbanUser: key => call('unbanUser')({ key }),
  listMembers: () => call('listMembers', { fresh: true })(),
  // price breaks: key is a seller uid or group_{gid}
  feeBreak: async key => { try { return await one(`fees/${key}`); } catch { return null; } },
  listFeeBreaks: async () => many(collection(db, 'fees')),
  setFees: data => call('setFees')(data),
  setPayoutManagers: (groupId, uids) => call('setPayoutManagers')({ groupId, uids }),
  // the server removes the data and the sign-in; then this browser signs out
  deleteAccount: async confirm => { const r = await call('deleteAccount', { fresh: true })({ confirm }); await signOut(auth).catch(() => {}); return r; },
  // event coordinators' sales tracking
  myIntegrations: async () => { try { return await one(`integrations/${need()}`); } catch { return null; } },
  saveIntegrations: data => call('saveIntegrations')(data),
  testIntegration: type => call('testIntegration')({ type }),
  hookLog: () => call('hookLog')({}),
  resendHook: id => call('resendHook')({ id }),
  listBans: async () => (await many(collection(db, 'bans'))).sort((a, b) => toMs(b.at) - toMs(a.at)),
  myBan: async uid => { try { return await one(`bans/${uid}`); } catch { return null; } },

  // ---------- forum ----------
  listPosts: async () => many(query(collection(db, 'posts'), orderBy('createdAt', 'desc'), limit(300))),
  getPost: id => one(`posts/${id}`),
  savePost: guard(async p => {
    const data = { ...strip(p), authorId: need() };
    if (p.id) { const { createdAt, replyCount, pinned, lastReplyAt, ...upd } = data; await updateDoc(doc(db, 'posts', p.id), upd); return p.id; }
    return (await addDoc(collection(db, 'posts'), { ...data, createdAt: serverTimestamp() })).id;
  }),
  deletePost: guard(id => deleteDoc(doc(db, 'posts', id))),
  setPostFlags: guard((id, flags) => updateDoc(doc(db, 'posts', id), flags)),
  listReplies: async postId => (await many(collection(db, 'posts', postId, 'replies'))).sort((a, b) => toMs(a.at) - toMs(b.at)),
  addReply: guard(async (postId, body, authorName) => {
    const batch = writeBatch(db), ref = doc(collection(db, 'posts', postId, 'replies'));
    batch.set(ref, { authorId: need(), authorName: authorName || '', body, at: serverTimestamp() });
    batch.update(doc(db, 'posts', postId), { replyCount: increment(1), lastReplyAt: serverTimestamp() });
    await batch.commit();
    return ref.id;
  }),
  deleteReply: guard((postId, id) => deleteDoc(doc(db, 'posts', postId, 'replies', id))),

  // event pictures
  listShowPhotos: async showId => (await many(query(collection(db, 'showPhotos'), where('showId', '==', showId)))).sort((a, b) => toMs(a.at) - toMs(b.at)),
  addShowPhoto: guard(async (showId, photo, caption = '') => (await addDoc(collection(db, 'showPhotos'), { showId, artistId: need(), photo, caption, at: serverTimestamp() })).id),
  deleteShowPhoto: guard(id => deleteDoc(doc(db, 'showPhotos', id))),
  // fan pictures waiting for the host: the host sees all of a show's, a fan only their own
  photoQueue: async (showId, host) => current ? (await many(query(collection(db, 'photoQueue'), where('showId', '==', showId), where(host ? 'artistId' : 'uid', '==', current.uid)))).sort((a, b) => (a.at || 0) - (b.at || 0)) : [],
  submitShowPhoto: (showId, photo, caption = '') => call('submitShowPhoto')({ showId, photo, caption }),
  reviewShowPhoto: (id, approve) => call('reviewShowPhoto')({ id, approve }),

  // VIP guest list
  getInvite: id => one(`invites/${id}`),
  listInvites: async showId => (await many(query(collection(db, 'invites'), where('artistId', '==', need()), where('showId', '==', showId)))).sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt)),
  saveInvite: guard(async inv => {
    const data = { ...strip(inv), artistId: need() };
    if (inv.id) { await updateDoc(doc(db, 'invites', inv.id), data); return inv.id; }
    return (await addDoc(collection(db, 'invites'), { ...data, createdAt: serverTimestamp() })).id;
  }),
  deleteInvite: guard(id => deleteDoc(doc(db, 'invites', id))),
  // a fresh token so a just-verified email counts
  claimVip: inviteId => call('claimVip', { fresh: true })({ inviteId }),
  get emailVerified() { return !!auth.currentUser?.emailVerified; },
  sendVerification: guard(() => sendEmailVerification(auth.currentUser)),
  // Free plan: photos are shrunk in the browser and stored in the Firestore document itself.
  upload: blob => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => r.result.length > 290000 ? rej(new Error('That photo is too detailed to store. Try a smaller or simpler image.')) : res(r.result);
    r.onerror = () => rej(new Error('Couldn’t read that photo.'));
    r.readAsDataURL(blob);
  }),
};
