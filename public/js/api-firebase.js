// Live mode: Firebase Auth + Firestore (free Spark plan), with payments through the Cloudflare Worker.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithPopup, GoogleAuthProvider, signInWithEmailAndPassword, createUserWithEmailAndPassword, updateProfile, signOut, sendEmailVerification } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import { getFirestore, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, addDoc, collection, query, where, orderBy, limit, Timestamp, getCountFromServer, serverTimestamp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
import { getAnalytics, isSupported } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-analytics.js';
import { firebaseConfig, apiUrl } from '../firebase-config.js';
import { toMs } from './logic.js';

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
  } catch { throw new Error('Couldn’t reach the payment server. Check your connection and try again.'); }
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
  listArtists: async () => (await many(query(collection(db, 'artists'), limit(500)))).sort((a, b) => a.name.localeCompare(b.name)),
  saveArtist: guard(async data => setDoc(doc(db, 'artists', need()), strip(data), { merge: true })),

  getStudio: id => one(`studios/${id}`),
  listStudios: async () => (await many(query(collection(db, 'studios'), limit(300)))).sort((a, b) => a.name.localeCompare(b.name)),
  saveStudio: guard(async data => setDoc(doc(db, 'studios', need()), { ...strip(data), ownerId: need() }, { merge: true })),
  listRooms: async studioId => (await many(query(collection(db, 'rooms'), where('studioId', '==', studioId)))).sort((a, b) => a.rate - b.rate),
  saveRoom: guard(async r => {
    const data = { ...strip(r), studioId: need() };
    if (r.id) { await setDoc(doc(db, 'rooms', r.id), data); return r.id; }
    return (await addDoc(collection(db, 'rooms'), data)).id;
  }),
  deleteRoom: guard(id => deleteDoc(doc(db, 'rooms', id))),
  getBusy: async (roomId, date) => (await one(`busy/${roomId}_${date}`))?.slots || [],

  listUpcomingShows: async () => (await many(query(collection(db, 'shows'), where('startsAt', '>=', Timestamp.fromMillis(Date.now() - 6 * 3600e3)), orderBy('startsAt'), limit(400)))).filter(s => s.status !== 'cancelled'),
  getShow: id => one(`shows/${id}`),
  showsByArtist: async id => (await many(query(collection(db, 'shows'), where('artistId', '==', id), limit(300)))).sort(byStart),
  saveShow: guard(async sh => {
    const data = { ...strip(sh), artistId: need(), startsAt: Timestamp.fromMillis(toMs(sh.startsAt)) };
    if (sh.id) { const { status, ...upd } = data; await updateDoc(doc(db, 'shows', sh.id), upd); return sh.id; }
    return (await addDoc(collection(db, 'shows'), { ...data, status: 'scheduled' })).id;
  }),
  deleteShow: guard(id => deleteDoc(doc(db, 'shows', id))),
  recordView: async id => { if (current) try { await setDoc(doc(db, 'shows', id, 'views', current.uid), { at: serverTimestamp() }); } catch {} },
  countViews: async id => { try { return (await getCountFromServer(collection(db, 'shows', id, 'views'))).data().count; } catch { return null; } },

  listMerch: id => many(query(collection(db, 'merch'), where('artistId', '==', id))),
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
  ticketsForShow: showId => many(query(collection(db, 'tickets'), where('artistId', '==', need()), where('showId', '==', showId))),
  myOrders: async () => current ? (await many(query(collection(db, 'orders'), where('fanId', '==', current.uid)))).filter(o => !['pending', 'expired', 'failed'].includes(o.status)) : [],
  ordersForArtist: async () => (await many(query(collection(db, 'orders'), where('artistId', '==', need())))).filter(o => ['paid', 'shipped'].includes(o.status)),
  getOrder: id => one(`orders/${id}`),
  markShipped: guard((id, tracking) => updateDoc(doc(db, 'orders', id), { status: 'shipped', tracking: tracking || '', shippedAt: serverTimestamp() })),
  bookingsAsArtist: async () => (await many(query(collection(db, 'bookings'), where('artistId', '==', need())))).filter(b => b.status !== 'expired'),
  bookingsAsStudio: async () => (await many(query(collection(db, 'bookings'), where('studioId', '==', need())))).filter(b => ['confirmed', 'cancelled', 'completed'].includes(b.status)),
  getBooking: id => one(`bookings/${id}`),

  payoutInfo: call('payoutStatus'),
  startPayouts: call('connectOnboard'),
  checkout: call('checkout'),
  cancelBooking: id => call('cancelBooking')({ bookingId: id }),
  checkIn: (showId, code) => call('checkIn')({ showId, code }),
  cancelShow: showId => call('cancelShow')({ showId }),

  // event pictures
  listShowPhotos: async showId => (await many(query(collection(db, 'showPhotos'), where('showId', '==', showId)))).sort((a, b) => toMs(a.at) - toMs(b.at)),
  addShowPhoto: guard(async (showId, photo, caption = '') => (await addDoc(collection(db, 'showPhotos'), { showId, artistId: need(), photo, caption, at: serverTimestamp() })).id),
  deleteShowPhoto: guard(id => deleteDoc(doc(db, 'showPhotos', id))),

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
