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

// Address of the Cloudflare Worker that handles payments (see server/README section in the main README).
// Example: 'https://nightdrive-api.your-name.workers.dev'. Leave empty until it's deployed;
// browsing, profiles and follows work without it, but checkout and check-in need it.
export const apiUrl = '';
