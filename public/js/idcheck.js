// ID check at the door: reads the barcode on the back of a US or Canadian driver's license or state ID (the AAMVA
// PDF417 format), works out the age, and says whether they're old enough. Everything stays on this phone: nothing is
// sent anywhere or saved, and the license number is never read out.

// fields we use: DBB birth date, DBA expiration, DAC/DCT first name, DCS last name, DAJ state or province
export function parseLicense(text) {
  const s = String(text || '');
  if (!/ANSI |AAMVA|\bDAQ|\nDBB|DBB\d/.test(s)) return null;
  const field = code => { const m = s.match(new RegExp(`(?:^|[\\n\\r\\x1e]|DL|ID)${code}([^\\n\\r\\x1e]*)`)); return m ? m[1].trim() : ''; };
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

// read a license barcode from the camera: the browser's own reader where it has PDF417, otherwise ZXing from a CDN
const ZXING = 'https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js';
let zx = null;
const loadZxing = () => zx || (zx = new Promise((res, rej) => {
  if (window.ZXing) return res(window.ZXing);
  const s = Object.assign(document.createElement('script'), { src: ZXING, async: true, crossOrigin: 'anonymous' });
  s.onload = () => window.ZXing ? res(window.ZXing) : rej(new Error('The ID reader didn’t load.'));
  s.onerror = () => { zx = null; rej(new Error('The ID reader didn’t load. Check the connection, or type the birth date.')); };
  document.head.append(s);
}));
export async function scanLicense(video, onText) {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
  video.srcObject = stream; video.setAttribute('playsinline', ''); await video.play();
  let live = true, reader = null;
  const stop = () => { live = false; try { reader?.reset(); } catch {} stream.getTracks().forEach(t => t.stop()); video.srcObject = null; };
  const native = 'BarcodeDetector' in window && (await window.BarcodeDetector.getSupportedFormats?.().catch(() => []))?.includes('pdf417');
  if (native) {
    const det = new window.BarcodeDetector({ formats: ['pdf417'] });
    (async function tick() {
      if (!live) return;
      try { const [c] = await det.detect(video); if (c?.rawValue && onText(c.rawValue) === true) return stop(); } catch {}
      setTimeout(tick, 200);
    })();
  } else {
    const Z = await loadZxing();
    const hints = new Map([[Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.PDF_417]], [Z.DecodeHintType.TRY_HARDER, true]]);
    reader = new Z.BrowserMultiFormatReader(hints);
    reader.decodeFromVideoElementContinuously(video, r => { if (live && r && onText(r.getText()) === true) stop(); });
  }
  return stop;
}
