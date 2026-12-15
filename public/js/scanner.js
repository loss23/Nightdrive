// Camera QR scanner for door check-in.
// Uses the browser's built-in BarcodeDetector where it exists (Chrome on Android, Edge, recent Safari),
// and otherwise loads the small open-source jsQR decoder from a CDN on first use.
const JSQR = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';

let jsqrLoading;
function loadJsQR() {
  if (window.jsQR) return Promise.resolve(window.jsQR);
  jsqrLoading ||= new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = JSQR; s.async = true;
    s.onload = () => window.jsQR ? res(window.jsQR) : rej(new Error('Scanner failed to load.'));
    s.onerror = () => { jsqrLoading = null; rej(new Error('Couldn’t load the scanner. Check your connection, or type codes instead.')); };
    document.head.append(s);
  });
  return jsqrLoading;
}

async function makeDetector(video) {
  if ('BarcodeDetector' in window) {
    try {
      const formats = await window.BarcodeDetector.getSupportedFormats?.() ?? ['qr_code'];
      if (formats.includes('qr_code')) {
        const bd = new window.BarcodeDetector({ formats: ['qr_code'] });
        return async () => (await bd.detect(video))[0]?.rawValue || null;
      }
    } catch {}
  }
  const jsQR = await loadJsQR();
  const c = document.createElement('canvas'), ctx = c.getContext('2d', { willReadFrequently: true });
  return async () => {
    const w = video.videoWidth, h = video.videoHeight;
    if (!w || !h) return null;
    const k = Math.min(1, 720 / Math.max(w, h));
    c.width = Math.round(w * k); c.height = Math.round(h * k);
    ctx.drawImage(video, 0, 0, c.width, c.height);
    const img = ctx.getImageData(0, 0, c.width, c.height);
    return jsQR(img.data, c.width, c.height, { inversionAttempts: 'dontInvert' })?.data || null;
  };
}

// Starts the camera in `video` and calls onScan(text) for each code it sees.
// The same code is ignored for `repeatMs` so one ticket held up to the camera counts once.
// Returns stop().
export async function startScanner(video, onScan, { repeatMs = 4000, facing = 'environment' } = {}) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser can’t use the camera. Type codes instead.');
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing } }, audio: false });
  } catch (e) {
    throw new Error(e.name === 'NotAllowedError' ? 'Camera access is blocked. Allow the camera for this site in your browser settings, or type codes instead.'
      : e.name === 'NotFoundError' ? 'No camera found. Type codes instead.' : 'Couldn’t start the camera. Type codes instead.');
  }
  video.srcObject = stream;
  video.setAttribute('playsinline', '');
  video.muted = true;
  await video.play().catch(() => {});
  let detect;
  try { detect = await makeDetector(video); } catch (e) { stream.getTracks().forEach(t => t.stop()); throw e; }

  let running = true, busy = false, last = '', lastAt = 0;
  const tick = async () => {
    if (!running) return;
    if (!busy && video.readyState >= 2) {
      busy = true;
      try {
        const text = await detect();
        const now = Date.now();
        if (text && (text !== last || now - lastAt > repeatMs)) {
          last = text; lastAt = now;
          await onScan(text);
        }
      } catch {}
      busy = false;
    }
    setTimeout(tick, 120);
  };
  tick();
  return () => { running = false; stream.getTracks().forEach(t => t.stop()); video.srcObject = null; };
}
