// ID check at the door: reads the barcode on the back of a US or Canadian driver's license or state ID (the AAMVA
// PDF417 format), works out the age, and says whether they're old enough. Everything stays on this phone: nothing is
// sent anywhere or saved, and the license number is never read out.

// fields we use: DBB birth date, DBA expiration, DAC/DCT first name, DCS last name, DAJ state or province
export function parseLicense(text) {
  const s = String(text || '');
  if (!/ANSI |AAMVA|\bDAQ|\nDBB|DBB\d/.test(s)) return null;
  // fields end at a line break; some readers turn those into spaces, so a field also ends where the next code starts
  const field = code => {
    const m = s.match(new RegExp(`(?:^|[\\n\\r\\x1e]|DL|ID)${code}([^\\n\\r\\x1e]*)`)) || s.match(new RegExp(`(?:^|\\s|DL|ID)${code}(.*?)(?=\\s+D[A-Z]{2}|$)`));
    return m ? m[1].trim() : '';
  };
  // Canadian cards say so in the country field (DCG), or by province
  const canada = field('DCG').toUpperCase() === 'CAN' || /^(AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT)$/.test(field('DAJ').slice(0, 2));
  const date = v => {
    v = String(v || '').replace(/\D/g, '');
    if (v.length !== 8) return null;
    // US cards: MMDDYYYY; Canadian cards: YYYYMMDD
    const [y, m, d] = canada || Number(v.slice(0, 4)) > 1900 && Number(v.slice(4, 6)) <= 12 && Number(v.slice(0, 2)) > 12 ? [v.slice(0, 4), v.slice(4, 6), v.slice(6, 8)] : [v.slice(4, 8), v.slice(0, 2), v.slice(2, 4)];
    const dt = new Date(Number(y), Number(m) - 1, Number(d));
    return dt.getFullYear() === Number(y) && dt.getMonth() === Number(m) - 1 ? dt : null;
  };
  const dob = date(field('DBB'));
  if (!dob) return null;
  const first = field('DAC') || field('DCT').split(/[ ,]/)[0] || '', last = field('DCS') || '';
  return { dob, expires: date(field('DBA')), first: cap(first), last: cap(last), state: field('DAJ').slice(0, 2) };
}
const cap = w => w.toLowerCase().replace(/(^|[\s'-])\p{L}/gu, c => c.toUpperCase());

// age in whole years on a date
export function ageOn(dob, on = new Date()) {
  let a = on.getFullYear() - dob.getFullYear();
  if (on.getMonth() < dob.getMonth() || (on.getMonth() === dob.getMonth() && on.getDate() < dob.getDate())) a--;
  return a;
}
// { ok, age, turnsOn (when under), expired }
export function verdictFor(id, min = 21, on = new Date()) {
  const age = ageOn(id.dob, on), turns = new Date(id.dob); turns.setFullYear(id.dob.getFullYear() + min);
  const expired = !!id.expires && id.expires < new Date(on.getFullYear(), on.getMonth(), on.getDate());
  return { ok: age >= min, age, turnsOn: age >= min ? null : turns, expired };
}

// Read a license barcode from the camera. Phones whose browser reads PDF417 itself (most Android phones) use that;
// others (iPhones) use ZXing, loaded once from a CDN. Each frame is cropped to the box on screen and enlarged, and
// tried both ways round (licenses are often held upright) with two ways of finding the black and white.
const ZXING = 'https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js';
let zx = null;
const loadZxing = () => zx || (zx = new Promise((res, rej) => {
  if (window.ZXing) return res(window.ZXing);
  const s = Object.assign(document.createElement('script'), { src: ZXING, async: true, crossOrigin: 'anonymous' });
  s.onload = () => window.ZXing ? res(window.ZXing) : rej(new Error('The ID reader didn’t load. Check the connection, or type the birth date.'));
  s.onerror = () => { zx = null; rej(new Error('The ID reader didn’t load. Check the connection, or type the birth date.')); };
  document.head.append(s);
}));
// start loading early, while the camera opens
export const warmIdReader = () => { if (!('BarcodeDetector' in window)) loadZxing().catch(() => {}); };

// the part of the frame inside the on-screen box (90% wide, 70% tall), drawn into a canvas, turned if asked
function grab(video, cv, cx, turn) {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || !vh) return false;
  const sw = vw * .9, sh = vh * .7, sx = (vw - sw) / 2, sy = (vh - sh) / 2;
  // big enough for the thin bars, small enough to stay quick
  const k = Math.min(2, 1600 / Math.max(sw, sh));
  const w = Math.round(sw * k), h = Math.round(sh * k);
  cv.width = turn ? h : w; cv.height = turn ? w : h;
  cx.setTransform(1, 0, 0, 1, 0, 0);
  if (turn) { cx.translate(h, 0); cx.rotate(Math.PI / 2); }
  cx.imageSmoothingEnabled = true;
  cx.drawImage(video, sx, sy, sw, sh, 0, 0, w, h);
  return true;
}

export async function scanLicense(video, onText, { onStatus } = {}) {
  const usesNative = 'BarcodeDetector' in window && (await window.BarcodeDetector.getSupportedFormats?.().catch(() => []))?.includes('pdf417');
  const zxing = usesNative ? null : loadZxing();
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
  const track = stream.getVideoTracks()[0];
  // keep focusing as the card moves (where the phone allows it)
  try { const c = track.getCapabilities?.() || {}; if (c.focusMode?.includes('continuous')) await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch {}
  video.muted = true; video.setAttribute('playsinline', ''); video.setAttribute('muted', '');
  video.srcObject = stream;
  await video.play().catch(() => {});
  let live = true, timer = null;
  const stop = () => { live = false; clearTimeout(timer); stream.getTracks().forEach(t => t.stop()); video.srcObject = null; };
  const cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true });
  let n = 0;
  const hit = text => { if (live && text && onText(text) === true) { stop(); return true; } return false; };
  if (usesNative) {
    const det = new window.BarcodeDetector({ formats: ['pdf417'] });
    const tick = async () => {
      if (!live) return;
      try {
        // the whole frame first; every other try, the enlarged box (helps with small or far-away cards)
        const src = n++ % 2 === 0 || !grab(video, cv, cx, n % 4 === 3) ? video : cv;
        const [c] = video.readyState >= 2 ? await det.detect(src) : [];
        if (hit(c?.rawValue)) return;
      } catch {}
      timer = setTimeout(tick, 150);
    };
    tick();
  } else {
    let Z;
    try { Z = await zxing; } catch (e) { stop(); throw e; }
    if (!live) return stop;
    const hints = new Map([[Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.PDF_417]], [Z.DecodeHintType.TRY_HARDER, true]]);
    const reader = new Z.PDF417Reader();
    const tick = () => {
      if (!live) return;
      if (video.readyState >= 2) {
        const turn = n % 4 >= 2, binarizer = n % 2 ? Z.GlobalHistogramBinarizer : Z.HybridBinarizer;
        n++;
        try {
          if (grab(video, cv, cx, turn)) {
            const bmp = new Z.BinaryBitmap(new binarizer(new Z.HTMLCanvasElementLuminanceSource(cv)));
            if (hit(reader.decode(bmp, hints)?.getText())) return;
          }
        } catch {}
      }
      timer = setTimeout(tick, 60);
    };
    tick();
  }
  onStatus?.('ready');
  stop.track = track;
  return stop;
}

// the phone's flashlight, for dark doors (Android Chrome; iPhones don't allow it from a web page)
export const torchFor = track => !!track?.getCapabilities?.()?.torch;
export async function setTorch(track, on) { try { await track.applyConstraints({ advanced: [{ torch: !!on }] }); return true; } catch { return false; } }
