// Nightdrive as an installed app: registers the service worker and offers "Install app".
// Android and desktop Chrome/Edge show their own install prompt; on iPhone and iPad it's
// Share, then Add to Home Screen, so we show those steps instead.
import { html, modal } from './ui.js';

let deferred = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; document.dispatchEvent(new Event('nd-installable')); });
window.addEventListener('appinstalled', () => { deferred = null; document.dispatchEvent(new Event('nd-installable')); });

export const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const canInstall = () => !isStandalone() && (!!deferred || isIOS());

export function registerApp() {
  if (!('serviceWorker' in navigator)) return;
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  if (location.protocol !== 'https:' && !local) return;
  navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => { /* the site works without it */ });
}

export async function install() {
  if (deferred) {
    deferred.prompt();
    const { outcome } = await deferred.userChoice;
    deferred = null;
    document.dispatchEvent(new Event('nd-installable'));
    return outcome;
  }
  modal(html`<div class="installbox">
    <h2 class="h2 flush">Add Nightdrive to your home screen</h2>
    <ol class="steps">
      <li>Tap the <b>Share</b> button <svg class="ishare" viewBox="0 0 24 24" aria-label="Share icon"><path d="M12 3v12M8 7l4-4 4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M6 11v8a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg> in Safari’s toolbar.</li>
      <li>Scroll down and tap <b>Add to Home Screen</b>.</li>
      <li>Tap <b>Add</b>. Nightdrive opens from your home screen like any app, with your tickets ready even without signal.</li>
    </ol>
    <p class="hint">Using Chrome on iPhone? Tap the Share button at the top right, then Add to Home Screen.</p>
    <div class="row end"><button class="btn" data-close>Got it</button></div>
  </div>`);
  return 'shown';
}

// a button that only shows when installing is possible; keeps itself up to date
export function installButton(el) {
  if (!el) return;
  const paint = () => { el.hidden = !canInstall(); };
  el.onclick = e => { e.preventDefault(); install(); };
  document.addEventListener('nd-installable', paint);
  paint();
}
