// Firebase web app config for Nightdrive (project nightdrive-9cf12).
// These values are meant to be public: they identify the project, and access is controlled by
// firestore.rules, storage.rules and Firebase Auth. Clear apiKey to run the app in demo mode.
export const firebaseConfig = {
  apiKey: 'AIzaSyA3O1_rzVKrY0N0bnw54d0ntn3EZcJ_5wg',
  authDomain: 'nightdrive-9cf12.firebaseapp.com',
  projectId: 'nightdrive-9cf12',
  storageBucket: 'nightdrive-9cf12.firebasestorage.app',
  messagingSenderId: '596668948050',
  appId: '1:596668948050:web:45e2da8aa4ef1e3fe2898b',
  measurementId: 'G-QL3HQ800WR',
};

// Address of the Cloudflare Worker that handles payments (and also serves a copy of the site).
// Browsing, profiles and follows work without it; checkout, payouts and check-in need it.
export const apiUrl = 'https://nightdrive.creynolds1126-2006.workers.dev';

// Meta (Facebook/Instagram) Pixel ID for ad tracking. Leave empty to keep it off.
// For server-side events too, add META_PIXEL_ID and the META_CAPI_TOKEN secret to the Worker.
export const metaPixelId = '';
