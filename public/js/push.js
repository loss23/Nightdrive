// Push notifications in the browser: subscribe this device with the server's public key and save the
// subscription to pushSubs/{uid}. On iPhone and iPad, notifications only work once Nightdrive is added
// to the home screen (iOS 16.4+).
import { api } from './api.js';
import { isIOS, isStandalone } from './install.js';

const b64ToBytes = s => { const b = atob((s + '==='.slice((s.length + 3) % 4)).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(b, c => c.charCodeAt(0)); };
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

// 'unsupported' | 'ios-install' (needs adding to the home screen first) | 'off' | 'blocked' | 'on'
export async function pushState() {
  if (api.demo) return localStorage.getItem('nd_demo_push') === '1' ? 'on' : 'off';
  if (!supported()) return isIOS() && !isStandalone() ? 'ios-install' : 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = reg && await reg.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

export async function enablePush() {
  if (api.demo) { localStorage.setItem('nd_demo_push', '1'); return 'on'; }
  if (!supported()) throw new Error(isIOS() ? 'Add Nightdrive to your home screen first (Share, then Add to Home Screen), then turn notifications on from there.' : 'This browser can’t show notifications.');
  const { publicKey } = await api.pushConfig();
  if (!publicKey) throw new Error('Notifications aren’t switched on yet. The site owner needs to finish setting them up.');
  if (await Notification.requestPermission() !== 'granted') throw new Error('Notifications are blocked. Allow them for this site in your browser’s settings.');
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
  await api.savePushSub(sub.toJSON());
  return 'on';
}

export async function disablePush() {
  if (api.demo) { localStorage.removeItem('nd_demo_push'); return 'off'; }
  const reg = supported() && await navigator.serviceWorker.getRegistration();
  const sub = reg && await reg.pushManager.getSubscription();
  if (sub) { await api.removePushSub(sub.endpoint).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
  return 'off';
}
