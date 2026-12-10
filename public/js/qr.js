// Small QR code generator (byte mode, versions 1–10, error correction level M or H).
// Level M for ticket codes; level H for show links with the Nightdrive logo over the middle (H still
// reads with up to 30% of the code covered). No outside library. Based on the structure of
// Project Nayuki's reference implementation (MIT).

const TOTAL = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346]; // codewords per version
const ECC = { M: [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26], H: [0, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28] }; // per block
const BLOCKS = { M: [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5], H: [0, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8] };
const FORMAT_BITS = { M: 0, H: 2 };
const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const REMAINDER_BITS = [0, 0, 7, 7, 7, 7, 7, 0, 0, 0, 0];
const MAX_VER = 10;

const gfMul = (x, y) => {
  let z = 0;
  for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; }
  return z & 0xFF;
};
function rsDivisor(degree) {
  const r = new Array(degree).fill(0); r[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < r.length; j++) { r[j] = gfMul(r[j], root); if (j + 1 < r.length) r[j] ^= r[j + 1]; }
    root = gfMul(root, 0x02);
  }
  return r;
}
function rsRemainder(data, div) {
  const r = new Array(div.length).fill(0);
  for (const b of data) {
    const f = b ^ r.shift(); r.push(0);
    div.forEach((c, i) => { r[i] ^= gfMul(c, f); });
  }
  return r;
}

export function qrMatrix(text, { ecc = 'M' } = {}) {
  const bytes = [...new TextEncoder().encode(String(text))];
  const lenBits = v => (v < 10 ? 8 : 16);
  const cap = v => TOTAL[v] - BLOCKS[ecc][v] * ECC[ecc][v];
  let ver = 1;
  while (ver <= MAX_VER && 4 + lenBits(ver) + bytes.length * 8 > cap(ver) * 8) ver++;
  if (ver > MAX_VER) throw new Error('Text too long for this QR generator.');
  const dataCap = cap(ver);

  // bit stream: mode (byte = 0100), length, data, terminator, padding
  const bits = [];
  const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1); };
  put(4, 4); put(bytes.length, lenBits(ver)); bytes.forEach(b => put(b, 8));
  put(0, Math.min(4, dataCap * 8 - bits.length));
  put(0, (8 - bits.length % 8) % 8);
  for (let p = 0xEC; bits.length < dataCap * 8; p ^= 0xEC ^ 0x11) put(p, 8);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => a << 1 | b, 0));

  // error correction per block (some versions have short and long blocks), then interleave
  const nb = BLOCKS[ecc][ver], eccLen = ECC[ecc][ver], div = rsDivisor(eccLen);
  const numShort = nb - TOTAL[ver] % nb, shortLen = Math.floor(TOTAL[ver] / nb);
  const blocks = [];
  for (let i = 0, k = 0; i < nb; i++) {
    const dat = data.slice(k, k + shortLen - eccLen + (i < numShort ? 0 : 1));
    k += dat.length;
    const e = rsRemainder(dat, div);
    if (i < numShort) dat.push(0);
    blocks.push(dat.concat(e));
  }
  const code = [];
  for (let i = 0; i < blocks[0].length; i++) blocks.forEach((b, j) => { if (i !== shortLen - eccLen || j >= numShort) code.push(b[i]); });

  const size = ver * 4 + 17;
  const grid = Array.from({ length: size }, () => new Array(size).fill(false));
  const fn = Array.from({ length: size }, () => new Array(size).fill(false));
  const setF = (x, y, d) => { grid[y][x] = d; fn[y][x] = true; };

  for (let i = 0; i < size; i++) { setF(6, i, i % 2 === 0); setF(i, 6, i % 2 === 0); }
  const finder = (x, y) => {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const d = Math.max(Math.abs(dx), Math.abs(dy)), xx = x + dx, yy = y + dy;
      if (xx >= 0 && xx < size && yy >= 0 && yy < size) setF(xx, yy, d !== 2 && d !== 4);
    }
  };
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
  const al = ALIGN[ver];
  al.forEach((ay, i) => al.forEach((ax, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === al.length - 1) || (i === al.length - 1 && j === 0)) return;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) setF(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));
  // version information (versions 7 and up)
  if (ver >= 7) {
    let rem = ver;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
    const vb = (ver << 12) | rem;
    for (let i = 0; i < 18; i++) { const on = ((vb >>> i) & 1) !== 0, a = size - 11 + i % 3, b = Math.floor(i / 3); setF(a, b, on); setF(b, a, on); }
  }
  const drawFormat = mask => {
    const d = (FORMAT_BITS[ecc] << 3) | mask;
    let rem = d;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const b = ((d << 10) | rem) ^ 0x5412, bit = i => ((b >>> i) & 1) !== 0;
    for (let i = 0; i <= 5; i++) setF(8, i, bit(i));
    setF(8, 7, bit(6)); setF(8, 8, bit(7)); setF(7, 8, bit(8));
    for (let i = 9; i < 15; i++) setF(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) setF(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) setF(8, size - 15 + i, bit(i));
    setF(8, size - 8, true);
  };
  drawFormat(0);

  // place data in the zigzag
  const all = [...code.flatMap(c => [7, 6, 5, 4, 3, 2, 1, 0].map(s => (c >>> s) & 1)), ...new Array(REMAINDER_BITS[ver]).fill(0)];
  let k = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let v = 0; v < size; v++) for (let j = 0; j < 2; j++) {
      const x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - v : v;
      if (!fn[y][x] && k < all.length) grid[y][x] = all[k++] === 1;
    }
  }

  const MASKS = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, x => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => x * y % 2 + x * y % 3 === 0,
    (x, y) => (x * y % 2 + x * y % 3) % 2 === 0, (x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0];
  const applyMask = m => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y][x] && MASKS[m](x, y)) grid[y][x] = !grid[y][x]; };
  const penalty = () => {
    let p = 0, dark = 0;
    for (let y = 0; y < size; y++) for (const line of [grid[y], grid.map(r => r[y])]) {
      let run = 1;
      for (let x = 1; x <= size; x++) {
        if (x < size && line[x] === line[x - 1]) run++;
        else { if (run >= 5) p += run - 2; run = 1; }
      }
    }
    for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) {
      const c = grid[y][x];
      if (c === grid[y][x + 1] && c === grid[y + 1][x] && c === grid[y + 1][x + 1]) p += 3;
    }
    grid.forEach(r => r.forEach(c => { if (c) dark++; }));
    p += Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10;
    return p;
  };
  let best = 0, bestP = Infinity;
  for (let m = 0; m < 8; m++) {
    applyMask(m); drawFormat(m);
    const p = penalty();
    if (p < bestP) { bestP = p; best = m; }
    applyMask(m);
  }
  applyMask(best); drawFormat(best);
  return grid;
}

// The Nightdrive QR look: soft, rounded modules that flow into each other, rounded "eyes" in the corners
// with a sunset-coloured pupil, and the N in the middle for links. Every colour stays very dark on white
// (scanners read lightness, not hue), the quiet zone stays 4 modules wide and the grid stays whole, so it
// reads as reliably as a plain code. style: 'brand' (links, flyers) or 'ticket' (door scans: no gradient
// on the data, nothing in the middle). logo: true puts the Nightdrive mark in the middle (level H).
let qrSeq = 0;
export function qrSvg(text, { dark = '#120826', light = '#FFFFFF', label = 'Ticket QR code', logo = false, style = logo ? 'brand' : 'ticket', mono = false } = {}) {
  const g = qrMatrix(text, { ecc: logo ? 'H' : 'M' }), size = g.length, Q = 4, n = size + Q * 2, id = `ndq${++qrSeq}`;
  const box = logo ? Math.round(size * 0.22) | 1 : 0, lo = (n - box) / 2;
  const covered = (x, y) => logo && x + Q >= lo - 0.5 && x + Q < lo + box + 0.5 && y + Q >= lo - 0.5 && y + Q < lo + box + 0.5;
  const eye = (x, y) => (x < 7 && y < 7) || (x >= size - 7 && y < 7) || (x < 7 && y >= size - 7);
  const on = (x, y) => x >= 0 && y >= 0 && x < size && y < size && g[y][x] && !eye(x, y) && !covered(x, y);
  // each dark module is a square whose outer corners round off where it has no neighbour on either side,
  // so runs of modules join into smooth strokes and lone ones become dots
  const r = 0.5;
  let d = '';
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (!on(x, y)) continue;
    const X = x + Q, Y = y + Q, up = on(x, y - 1), dn = on(x, y + 1), lf = on(x - 1, y), rt = on(x + 1, y);
    const tl = !up && !lf ? r : 0, tr = !up && !rt ? r : 0, br = !dn && !rt ? r : 0, bl = !dn && !lf ? r : 0;
    d += `M${X + tl} ${Y}H${X + 1 - tr}${tr ? `a${tr} ${tr} 0 0 1 ${tr} ${tr}` : ''}V${Y + 1 - br}${br ? `a${br} ${br} 0 0 1 -${br} ${br}` : ''}H${X + bl}${bl ? `a${bl} ${bl} 0 0 1 -${bl} -${bl}` : ''}V${Y + tl}${tl ? `a${tl} ${tl} 0 0 1 ${tl} -${tl}` : ''}Z`;
  }
  // the three corner eyes: a rounded ring (7×7, one module thick) and a rounded 3×3 pupil
  const rr = (x, y, w, h, rad) => `M${x + rad} ${y}H${x + w - rad}a${rad} ${rad} 0 0 1 ${rad} ${rad}V${y + h - rad}a${rad} ${rad} 0 0 1 -${rad} ${rad}H${x + rad}a${rad} ${rad} 0 0 1 -${rad} -${rad}V${y + rad}a${rad} ${rad} 0 0 1 ${rad} -${rad}Z`;
  const rrIn = (x, y, w, h, rad) => `M${x + rad} ${y}a${rad} ${rad} 0 0 0 -${rad} ${rad}V${y + h - rad}a${rad} ${rad} 0 0 0 ${rad} ${rad}H${x + w - rad}a${rad} ${rad} 0 0 0 ${rad} -${rad}V${y + rad}a${rad} ${rad} 0 0 0 -${rad} -${rad}Z`;
  let rings = '', pupils = '';
  for (const [ex, ey] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
    const X = ex + Q, Y = ey + Q;
    const er = style === 'brand' ? 1.8 : 1.2, pr = style === 'brand' ? 0.8 : 0.6;
    rings += rr(X, Y, 7, 7, er) + rrIn(X + 1, Y + 1, 5, 5, Math.max(0.01, er - 0.8));
    pupils += rr(X + 2, Y + 2, 3, 3, pr);
  }
  const brand = style === 'brand';
  const ink = brand ? `url(#${id}d)` : dark;
  // mono: one ink only (receipt printers, saving ink)
  const eyeInk = mono ? dark : `url(#${id}e)`;
  const defs = `<linearGradient id="${id}d" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${n}" y2="${n}"><stop offset="0" stop-color="#1c0733"/><stop offset=".55" stop-color="#2a0b4a"/><stop offset="1" stop-color="#3a0f5e"/></linearGradient>`
    + `<linearGradient id="${id}e" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a3123f"/><stop offset=".5" stop-color="#8a0f63"/><stop offset="1" stop-color="#4b1a9e"/></linearGradient>`
    + (logo ? MARK_DEFS : '');
  const mark = logo ? `<g transform="translate(${lo} ${lo})"><rect x="-0.7" y="-0.7" width="${box + 1.4}" height="${box + 1.4}" rx="${box * 0.3}" fill="${light}"/><rect width="${box}" height="${box}" rx="${box * 0.26}" fill="#04030a"/><rect x=".25" y=".25" width="${box - 0.5}" height="${box - 0.5}" rx="${box * 0.24}" fill="none" stroke="url(#${id}e)" stroke-width=".5"/><g transform="translate(${box * 0.16} ${box * 0.16}) scale(${box * 0.0068})">${MARK}</g></g>` : '';
  return `<svg class="qr" viewBox="0 0 ${n} ${n}" role="img" aria-label="${String(label).replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`)}" xmlns="http://www.w3.org/2000/svg"><defs>${defs}</defs>`
    + `<rect width="${n}" height="${n}" rx="${brand ? 3 : 1.5}" fill="${light}"/><path d="${d}" fill="${ink}"/>`
    + `<path d="${rings}" fill="${brand ? ink : dark}" fill-rule="evenodd"/><path d="${pupils}" fill="${eyeInk}"/>${mark}</svg>`;
}
// the Nightdrive N (same drawing as icons/nightdrive.svg), in a 100×100 box
const MARK_DEFS = '<linearGradient id="ndqg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffc46b"/><stop offset=".34" stop-color="#ff8a3d"/><stop offset=".68" stop-color="#ff4fa3"/><stop offset="1" stop-color="#a875ff"/></linearGradient>'
  + '<mask id="ndqm" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100"><rect width="100" height="100" fill="#fff"/><circle cx="13.5" cy="50" r="7" fill="#000"/><circle cx="86.5" cy="50" r="7" fill="#000"/><line x1="29.5" y1="18" x2="70.5" y2="82" stroke="#000" stroke-width="2.8" stroke-linecap="round" stroke-dasharray="5.5 4.5"/></mask>';
const MARK = '<g mask="url(#ndqm)" fill="url(#ndqg)" stroke="url(#ndqg)" stroke-width="5" stroke-linejoin="round"><path d="M16 12H36V88H16Z M64 12H84V88H64Z M16 12H36L84 88H64Z"/></g>';

// What goes inside a ticket's QR, and how the door scanner reads it back.
export const ticketPayload = code => `NDT:${code}`;
export const codeFromScan = text => {
  const m = String(text || '').toUpperCase().match(/([A-Z0-9]{4})-?([A-Z0-9]{4})\s*$/);
  return m ? `${m[1]}-${m[2]}` : null;
};
