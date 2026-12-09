// Flyer and promo maker: an Instagram post (1080×1350) and story (1080×1920) for any show, drawn in the browser
// from the show's details, with a QR code to the ticket page. Opened from a show's Share box.
// Everything is adjustable: the words, a background picture (the show's or your own), the style, colors, typeface,
// alignment and which parts show. Settings are remembered per show on this device (not an uploaded picture).
import { html, $, $$, toast, modal } from '../ui.js';
import { toMs, tiersOf, priceNow, doorPrice } from '../logic.js';
import { qrSvg } from '../qr.js';

const pretty = () => /(^|\.)nightdrive\.life$|\.workers\.dev$/.test(location.hostname);
const ORIGIN = () => pretty() ? location.origin : 'https://nightdrive.life';
const SIZES = { post: [1080, 1350], story: [1080, 1920] };
const COLORS = { sunset: ['#ff8a3d', '#ff4fa3'], pink: ['#ff4fa3', '#a875ff'], gold: ['#ffd447', '#ff8a3d'], violet: ['#a875ff', '#4f6bff'], ice: ['#7fe7ff', '#a875ff'], lime: ['#c6ff5e', '#2fe0b1'] };
const COLOR_NAMES = { sunset: 'Sunset', pink: 'Pink', gold: 'Gold', violet: 'Violet', ice: 'Ice', lime: 'Lime' };
const STYLES = [['night', 'Night drive'], ['photo', 'Picture'], ['bold', 'Bold color'], ['plain', 'Plain dark']];
const BODY = '"Instrument Sans", "Helvetica Neue", Arial, sans-serif';
// display typefaces: how big words are drawn, and whether they're set in capitals
const FONTS = {
  poster: { name: 'Poster', css: n => `${n}px "Anton", Impact, sans-serif`, upper: true, lh: 0.98, base: 0.9 },
  modern: { name: 'Modern', css: n => `800 ${n}px "Bricolage Grotesque", "Helvetica Neue", sans-serif`, upper: false, lh: 1.0, base: 0.84, scale: 0.86 },
  clean: { name: 'Clean', css: n => `700 ${n}px ${BODY}`, upper: false, lh: 1.04, base: 0.86, scale: 0.8 },
};

const money = c => `$${(c / 100).toFixed(c % 100 ? 2 : 0)}`;
function priceLine(s) {
  const p = tiersOf(s).map(t => priceNow(s, t).price).filter(x => x > 0);
  if (p.length) return `${p.length > 1 && Math.min(...p) !== Math.max(...p) ? 'From ' : ''}${money(Math.min(...p))}`;
  return s.payAtDoor && doorPrice(s) ? `${money(doorPrice(s))} at the door` : 'Free';
}
// the words a flyer starts with; every one can be changed
function defaults(s) {
  const d = new Date(toMs(s.startsAt));
  const others = (s.otherArtists || []).filter(Boolean);
  return {
    host: s.hostName || s.artistName || '', title: s.title || 'Show', extra: others.length ? `with ${others.join(', ')}` : '',
    date: d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).replace(',', ''),
    time: d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(':00', ''),
    venue: [s.venue, s.city].filter(Boolean).join(', '), price: `${priceLine(s)}${s.ages ? ` · ${s.ages}` : ''}`, cta: 'Tickets: scan or go to',
  };
}
const linkOf = s => `${ORIGIN()}/show/${s.id}`;

const loadImg = src => new Promise(res => { if (!src) return res(null); const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
const svgImg = svg => loadImg(URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })));

// break text into lines that fit, shrinking the size until it fits in maxLines and maxH
function fit(g, text, font, maxW, start, min, maxLines, maxH = Infinity, lh = 1) {
  for (let size = start; size >= min; size -= 4) {
    g.font = font(size);
    const lines = [];
    let cur = '';
    for (const w of String(text).split(/\s+/)) {
      const t = cur ? `${cur} ${w}` : w;
      if (g.measureText(t).width <= maxW || !cur) cur = t; else { lines.push(cur); cur = w; }
    }
    lines.push(cur);
    if (lines.length <= maxLines && lines.length * size * lh <= maxH && lines.every(l => g.measureText(l).width <= maxW)) return { size, lines };
  }
  g.font = font(min);
  return { size: min, lines: [String(text)] };
}
const grad = (g, x0, y0, x1, y1, [a, b]) => { const l = g.createLinearGradient(x0, y0, x1, y1); l.addColorStop(0, a); l.addColorStop(1, b); return l; };
function rr(g, x, y, w, h, r) { g.beginPath(); g.roundRect ? g.roundRect(x, y, w, h, r) : g.rect(x, y, w, h); }
// fill the box with the picture; pos (0 to 100) picks which part shows: 0 the top, 100 the bottom
function cover(g, img, W, H, pos) {
  const s = Math.max(W / img.width, H / img.height), iw = img.width * s, ih = img.height * s;
  g.drawImage(img, (W - iw) / 2, (H - ih) * (pos / 100), iw, ih);
}
const hexRgb = h => { const m = /^#?([0-9a-f]{6})$/i.exec(h || ''); const n = m ? parseInt(m[1], 16) : 0xff4fa3; return [n >> 16, (n >> 8) & 255, n & 255]; };
const mix = (a, b, t) => { const x = hexRgb(a), y = hexRgb(b); return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join(''); };
const light = h => { const [r, g, b] = hexRgb(h); return (r * 299 + g * 587 + b * 114) / 1000 > 150; };
const colorsOf = st => st.color === 'custom' ? [st.custom, mix(st.custom, '#a875ff', 0.5)] : COLORS[st.color] || COLORS.sunset;

// the backdrop for each style; returns the ink colors to write in
function backdrop(g, W, H, st, col, photo, { horizon, sunTop }) {
  const dim = (st.dim ?? 60) / 60;
  if (st.style === 'photo' && photo) {
    g.fillStyle = '#05030a'; g.fillRect(0, 0, W, H);
    cover(g, photo, W, H, st.pos ?? 40);
    // dark only where the words go: a band at the top for the title, and the bottom for the date and tickets
    const a = x => `rgba(5,3,10,${Math.min(1, x * dim).toFixed(2)})`;
    const sh = g.createLinearGradient(0, horizon - H * 0.12, 0, H);
    sh.addColorStop(0, a(0)); sh.addColorStop(0.3, a(0.82)); sh.addColorStop(1, a(0.95));
    g.fillStyle = sh; g.fillRect(0, 0, W, H);
    const tb = Math.max(320, sunTop), top = g.createLinearGradient(0, 0, 0, tb + 80);
    top.addColorStop(0, a(0.72)); top.addColorStop(0.7, a(0.45)); top.addColorStop(1, a(0));
    g.fillStyle = top; g.fillRect(0, 0, W, tb + 80);
    return { ink: '#fff', soft: 'rgba(255,255,255,.82)', dark: false };
  }
  if (st.style === 'bold') {
    g.fillStyle = grad(g, 0, 0, W, H, col); g.fillRect(0, 0, W, H);
    const lt = light(col[0]) || light(col[1]);
    g.strokeStyle = lt ? 'rgba(10,5,20,.08)' : 'rgba(255,255,255,.1)'; g.lineWidth = 3;
    for (let r = 120; r < W * 1.4; r += 70) { g.beginPath(); g.arc(W * 0.92, H * 0.08, r, 0, Math.PI * 2); g.stroke(); }
    return lt ? { ink: '#120826', soft: 'rgba(18,8,38,.75)', dark: true } : { ink: '#fff', soft: 'rgba(255,255,255,.85)', dark: false };
  }
  if (st.style === 'plain') {
    g.fillStyle = '#0b0714'; g.fillRect(0, 0, W, H);
    const glow = g.createRadialGradient(W * 0.85, H * 0.1, 0, W * 0.85, H * 0.1, W * 0.9);
    glow.addColorStop(0, mix(col[1], '#0b0714', 0.55)); glow.addColorStop(1, 'rgba(11,7,20,0)');
    g.fillStyle = glow; g.fillRect(0, 0, W, H);
    return { ink: '#fff', soft: 'rgba(255,255,255,.75)', dark: false };
  }
  // night: dark sky, a striped sun and a glowing grid floor
  const sky = g.createLinearGradient(0, 0, 0, H); sky.addColorStop(0, '#05030a'); sky.addColorStop(0.55, '#1a0b2e'); sky.addColorStop(1, '#2a0d3a');
  g.fillStyle = sky; g.fillRect(0, 0, W, H);
  const rnd = (n => () => (n = (n * 16807) % 2147483647) / 2147483647)(7);
  g.fillStyle = 'rgba(255,255,255,.7)';
  for (let i = 0; i < 90; i++) { const r = rnd() * 2.2 + 0.4; g.globalAlpha = 0.25 + rnd() * 0.6; g.beginPath(); g.arc(rnd() * W, rnd() * H * 0.55, r, 0, 7); g.fill(); }
  g.globalAlpha = 1;
  // the sun sits on the horizon, just above the date, and stays clear of the title
  const sr = Math.max(110, Math.min(W * 0.27, (horizon - sunTop) / 1.05)), sx = st.align === 'center' ? W / 2 : W * 0.72, sy = horizon - sr * 0.15;
  g.save(); g.beginPath(); g.rect(0, 0, W, horizon); g.clip();
  g.shadowColor = col[1]; g.shadowBlur = 90;
  g.fillStyle = grad(g, 0, sy - sr, 0, sy + sr, ['#ffd447', col[0]]); g.beginPath(); g.arc(sx, sy, sr, 0, 7); g.fill();
  g.shadowBlur = 0;
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 6; i++) { const y = sy + sr * (0.05 + i * 0.16), h = 6 + i * 5; g.fillRect(sx - sr, y, sr * 2, h); }
  g.restore();
  g.fillStyle = '#12061f'; g.fillRect(0, horizon, W, H - horizon);
  g.strokeStyle = col[1]; g.globalAlpha = 0.55; g.lineWidth = 2;
  for (let i = 0; i < 14; i++) { const y = horizon + Math.pow(i / 13, 2.1) * (H - horizon); g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
  for (let i = -12; i <= 12; i++) { g.beginPath(); g.moveTo(W / 2 + i * 26, horizon); g.lineTo(W / 2 + i * 210, H); g.stroke(); }
  g.globalAlpha = 1;
  const fade = g.createLinearGradient(0, horizon - 40, 0, H); fade.addColorStop(0, 'rgba(18,6,31,0)'); fade.addColorStop(0.35, 'rgba(10,4,20,.75)'); fade.addColorStop(1, 'rgba(5,3,10,.95)');
  g.fillStyle = fade; g.fillRect(0, horizon - 40, W, H - horizon + 40);
  return { ink: '#fff', soft: 'rgba(255,255,255,.75)', dark: false };
}

async function render(canvas, s, st, photo, logos = []) {
  const [W, H] = SIZES[st.size], t = st.text, col = colorsOf(st), F = FONTS[st.font] || FONTS.poster, on = st.show;
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d');
  await Promise.all([document.fonts.load(F.css(80)), document.fonts.load(`600 40px ${BODY}`), document.fonts.load(`400 40px ${BODY}`)]).catch(() => {});
  const story = st.size === 'story', pad = 84, top = story ? 230 : 96, bottom = story ? H - 250 : H - 84, maxW = W - pad * 2;
  const center = st.align === 'center', X = center ? W / 2 : pad, k = F.scale || 1;
  const up = x => F.upper ? String(x).toUpperCase() : String(x);
  const write = (text, x, y) => { g.textAlign = center ? 'center' : 'left'; g.fillText(text, x, y); };

  // lay out from the bottom up: ticket bar, venue, date; the title gets the space that's left
  const showBar = on.qr || on.price || on.link;
  const qr = on.qr ? (story ? 270 : 228) : 0;
  const barH = showBar ? (on.qr ? qr + 48 : (on.price ? 96 : 0) + (on.link ? 96 : 0) + 24) : 0, barY = bottom - barH;
  const vf = on.venue && t.venue ? fit(g, t.venue, n => `600 ${n}px ${BODY}`, maxW, story ? 50 : 44, 28, 2) : null;
  let wy = barY - (showBar ? (story ? 60 : 44) : 0);
  const placeY = wy;
  if (vf) wy -= vf.size * 1.2 * vf.lines.length + 8;
  const when = up(t.date), dateLine = [when, up(t.time)].filter(Boolean).join('  ');
  const df = dateLine ? fit(g, dateLine, F.css, maxW, Math.round((story ? 120 : 104) * k), 48, 1) : null;
  const dateTop = df ? wy - df.size * 0.86 : wy;
  let y = top;
  // sponsors: "Presented by" and their logos on white chips, above everything else
  const spList = on.sponsors ? (s.sponsors || []).filter(x => x && x.name).slice(0, 3) : [];
  const spH = story ? 70 : 60, spTop = y;
  if (spList.length) y += spH + (story ? 40 : 30);
  const hf = on.host && t.host ? fit(g, t.host, n => `600 ${n}px ${BODY}`, maxW, story ? 52 : 44, 30, 1) : null;
  if (hf) y += hf.size + 26;
  const ef = on.extra && t.extra ? fit(g, t.extra, n => `600 ${n}px ${BODY}`, maxW, story ? 48 : 42, 28, 2) : null;
  const extraH = ef ? ef.size * 1.2 * ef.lines.length + 18 : 0;
  const tf = fit(g, up(t.title || ' '), F.css, maxW, Math.round((story ? 200 : 168) * k), 48, story ? 5 : 4, dateTop - (story ? 70 : 48) - y - extraH, F.lh);
  const titleBottom = y + tf.size * F.lh * tf.lines.length;

  const ink = backdrop(g, W, H, st, col, photo, { horizon: dateTop - (story ? 46 : 34), sunTop: titleBottom + extraH + 24 });
  // on a bold color background the accent color is the background, so write in the ink instead
  const onColor = st.style === 'bold', accent = onColor ? ink.ink : col[0];
  g.textBaseline = 'alphabetic';
  if (spList.length) {
    const credits = [...new Set(spList.map(x => x.credit || 'Presented by'))], credit = credits.length === 1 ? credits[0] : 'With support from', cw = (g.font = `600 ${story ? 30 : 26}px ${BODY}`, g.measureText(credit).width);
    const chips = spList.map((sp, i) => { const im = logos[i]; const w = im ? Math.min(spH * 3.2, (spH - 16) * im.width / im.height) + 24 : (g.font = `700 ${spH * 0.42}px ${BODY}`, g.measureText(sp.name).width + 32); return { sp, im, w }; });
    const total = cw + 20 + chips.reduce((a, x) => a + x.w + 12, -12);
    let x = center ? (W - total) / 2 : pad;
    g.textAlign = 'left'; g.font = `600 ${story ? 30 : 26}px ${BODY}`; g.fillStyle = ink.soft; g.fillText(credit, x, spTop + spH / 2 + 9); x += cw + 20;
    for (const ch of chips) {
      rr(g, x, spTop, ch.w, spH, 12); g.fillStyle = 'rgba(255,255,255,.94)'; g.fill();
      if (ch.im) { const ih = spH - 16, iw = Math.min(ch.w - 24, ih * ch.im.width / ch.im.height); g.drawImage(ch.im, x + (ch.w - iw) / 2, spTop + 8 + (ih - iw * ch.im.height / ch.im.width) / 2, iw, iw * ch.im.height / ch.im.width); }
      else { g.font = `700 ${spH * 0.42}px ${BODY}`; g.fillStyle = '#120826'; g.fillText(ch.sp.name, x + 16, spTop + spH / 2 + spH * 0.15); }
      x += ch.w + 12;
    }
  }
  if (hf) { g.font = `600 ${hf.size}px ${BODY}`; g.fillStyle = accent; write(hf.lines[0], X, y - 26); }
  g.font = F.css(tf.size); g.fillStyle = ink.ink;
  if (!ink.dark) { g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = 30; }
  tf.lines.forEach((l, i) => write(l, X - (center ? 0 : 4), y + tf.size * F.base + i * tf.size * F.lh));
  g.shadowBlur = 0;
  if (ef) { g.font = `600 ${ef.size}px ${BODY}`; g.fillStyle = ink.soft; ef.lines.forEach((l, i) => write(l, X, titleBottom + 18 + ef.size + i * ef.size * 1.2)); }

  // ticket bar
  if (showBar) {
    rr(g, pad, barY, maxW, barH, 34);
    g.fillStyle = ink.dark ? 'rgba(18,8,38,.92)' : 'rgba(12,6,22,.72)'; g.fill();
    if (!ink.dark) { g.strokeStyle = 'rgba(255,255,255,.18)'; g.lineWidth = 2; g.stroke(); }
    if (on.qr) {
      const code = await svgImg(qrSvg(`${linkOf(s)}?ref=flyer`, { logo: true, label: 'Tickets' }));
      if (code) { rr(g, pad + 24, barY + 24, qr, qr, 18); g.save(); g.clip(); g.drawImage(code, pad + 24, barY + 24, qr, qr); g.restore(); }
    }
    const tx = on.qr ? pad + 24 + qr + 36 : pad + 36, tw = maxW - (on.qr ? qr + 84 : 72);
    g.textAlign = 'left';
    let ly = barY + 30;
    if (on.price && t.price) {
      const pf = fit(g, up(t.price), F.css, tw, Math.round((story ? 92 : 80) * k), 36, 1);
      g.font = F.css(pf.size); g.fillStyle = ink.dark ? col[0] : '#ffd447'; g.fillText(pf.lines[0], tx, ly + pf.size * 0.92);
      ly += pf.size + 24;
    }
    if (on.link) {
      const cf = fit(g, t.cta || '', n => `600 ${n}px ${BODY}`, tw, story ? 36 : 32, 20, 1);
      g.font = `600 ${cf.size}px ${BODY}`; g.fillStyle = '#fff'; g.fillText(cf.lines[0], tx, ly + cf.size);
      const lf = fit(g, linkOf(s).replace(/^https?:\/\//, ''), n => `400 ${n}px ${BODY}`, tw, story ? 34 : 30, 18, 1);
      g.font = `400 ${lf.size}px ${BODY}`; g.fillStyle = 'rgba(255,255,255,.75)'; g.fillText(lf.lines[0], tx, ly + cf.size + 14 + lf.size);
    }
  }

  // when and where
  if (vf) { g.font = `600 ${vf.size}px ${BODY}`; g.fillStyle = ink.soft; [...vf.lines].reverse().forEach((l, i) => write(l, X, placeY - i * vf.size * 1.2)); }
  if (df) {
    g.font = F.css(df.size); g.textAlign = 'left';
    const full = g.measureText(dateLine).width, x0 = center ? (W - full) / 2 : pad - 2;
    g.fillStyle = onColor ? ink.ink : grad(g, x0, 0, x0 + g.measureText(when).width, 0, ['#ffd447', col[0]]);
    g.fillText(when, x0, wy);
    if (t.time) { g.fillStyle = ink.ink; g.fillText(up(t.time), x0 + g.measureText(when ? `${when}  ` : '').width, wy); }
  }
  g.textAlign = 'left';
}

function caption(s, t) {
  return [`${t.title}${t.host && !t.title.toLowerCase().includes(t.host.toLowerCase()) ? ` with ${t.host}` : ''}`, t.extra,
    [t.date, t.time].filter(Boolean).join(', '), t.venue, t.price.replace(' · ', ', '), '', `Tickets: ${linkOf(s)}`].filter((l, i, a) => l || (i === a.length - 2)).join('\n');
}

const KEY = id => `nd_flyer_${id}`;
const load = id => { try { return JSON.parse(localStorage.getItem(KEY(id)) || 'null'); } catch { return null; } };
const keep = (id, st) => { try { const { upload, ...rest } = st; localStorage.setItem(KEY(id), JSON.stringify(rest)); } catch { /* storage full or blocked */ } };

export async function open(s) {
  const base = { size: 'post', style: s.photoURL ? 'photo' : 'night', color: 'sunset', custom: '#ff4fa3', font: 'poster', align: 'left', pos: 40, dim: 60,
    show: { host: true, extra: true, venue: true, price: true, qr: true, link: true, sponsors: true }, text: defaults(s) };
  const saved = load(s.id);
  const st = saved ? { ...base, ...saved, show: { ...base.show, ...saved.show }, text: { ...base.text, ...saved.text } } : base;
  let photo = null, upload = null;
  const TEXT = [['host', 'Top line'], ['title', 'Headline'], ['extra', 'Under the headline'], ['date', 'Date'], ['time', 'Time'], ['venue', 'Where'], ['price', 'Price line'], ['cta', 'Ticket line']];
  const SHOW = [['host', 'Top line'], ['extra', 'Line under the headline'], ['venue', 'Where'], ['price', 'Price'], ['qr', 'QR code'], ['link', 'Ticket link'], ...((s.sponsors || []).length ? [['sponsors', 'Sponsors']] : [])];
  const d = modal(html`<div class="promobox">
    <h2 class="h2 flush">Make a flyer</h2>
    <p class="muted">A post and a story for Instagram, with a QR code to the tickets. Change anything; it’s remembered for this show on this device.</p>
    <div class="promogrid">
      <div class="promoprev"><canvas id="pmCanvas" aria-label="Flyer preview"></canvas></div>
      <div class="promoopts">
        <div class="seg" role="radiogroup" aria-label="Size">${Object.keys(SIZES).map(k => html`<button type="button" role="radio" data-size="${k}" aria-checked="${k === st.size}">${k === 'post' ? 'Post' : 'Story'}</button>`)}</div>
        <fieldset class="checks"><legend class="lbl">Style</legend><div class="pmchips">
          ${STYLES.map(([k, l]) => html`<label class="check sm" data-style-opt="${k}"><input type="radio" name="pmStyle" value="${k}" ${k === st.style ? 'checked' : ''}> ${l}</label>`)}</div>
        </fieldset>
        <fieldset class="checks"><legend class="lbl">Color</legend><div class="swatches">
          ${Object.entries(COLORS).map(([k, c]) => html`<label class="swatch" title="${COLOR_NAMES[k]}"><input type="radio" name="pmColor" value="${k}" ${k === st.color ? 'checked' : ''}><span style="background:linear-gradient(135deg,${c[0]},${c[1]})"></span><span class="sr">${COLOR_NAMES[k]}</span></label>`)}
          <label class="swatch custom" title="Your own color"><input type="radio" name="pmColor" value="custom" ${st.color === 'custom' ? 'checked' : ''}><span id="pmCustomDot" style="background:${st.custom}"></span><span class="sr">Your own color</span></label>
          <label class="pmpick"><span class="small">Pick</span><input type="color" id="pmCustom" value="${st.custom}" aria-label="Pick your own color"></label></div>
        </fieldset>
        <details class="pmgroup"><summary>Words</summary>
          ${TEXT.map(([k, l]) => html`<label class="field sm"><span class="lbl">${l}</span><input data-text="${k}" value="${st.text[k] || ''}" maxlength="${k === 'title' ? 90 : 70}"></label>`)}
          <button type="button" class="linkish small" id="pmWordsReset">Use the show’s details again</button>
        </details>
        <details class="pmgroup"><summary>Picture</summary>
          <label class="btn ghost sm pmup">Use your own picture<input type="file" accept="image/*" id="pmUpload" hidden></label>
          <p class="small muted" id="pmPicNote">${s.photoURL ? 'Using the show’s picture.' : 'No picture yet. Add one to use the Picture style.'}</p>
          <label class="field sm"><span class="lbl">Show more of the</span><span class="pmrange"><span class="small">Top</span><input type="range" min="0" max="100" id="pmPos" value="${st.pos}"><span class="small">Bottom</span></span></label>
          <label class="field sm"><span class="lbl">Darken behind the words</span><span class="pmrange"><span class="small">Less</span><input type="range" min="10" max="100" id="pmDim" value="${st.dim}"><span class="small">More</span></span></label>
        </details>
        <details class="pmgroup"><summary>Type and layout</summary>
          <div class="seg" role="radiogroup" aria-label="Typeface">${Object.entries(FONTS).map(([k, f]) => html`<button type="button" role="radio" data-font="${k}" aria-checked="${k === st.font}">${f.name}</button>`)}</div>
          <div class="seg" role="radiogroup" aria-label="Alignment">${[['left', 'Left'], ['center', 'Centered']].map(([k, l]) => html`<button type="button" role="radio" data-align="${k}" aria-checked="${k === st.align}">${l}</button>`)}</div>
          <fieldset class="checks"><legend class="lbl">Show on the flyer</legend><div class="pmchips">
            ${SHOW.map(([k, l]) => html`<label class="check sm"><input type="checkbox" data-show="${k}" ${st.show[k] ? 'checked' : ''}> ${l}</label>`)}</div></fieldset>
        </details>
        <div class="row wrap"><button class="btn" id="pmDl">Download ${st.size}</button><button class="btn ghost" id="pmBoth">Download both</button><button class="linkish small" id="pmReset">Start over</button></div>
        <label class="field"><span class="lbl">Caption</span><textarea id="pmCap" rows="7"></textarea></label>
        <div class="row between wrap"><button class="btn ghost sm" id="pmCopy">Copy caption</button><button class="btn ghost" data-close>Done</button></div>
      </div>
    </div></div>`, { wide: true });

  photo = await loadImg(s.photoURL || '');
  const logos = await Promise.all((s.sponsors || []).slice(0, 3).map(x => loadImg(x.logo || '')));
  const canvas = $('#pmCanvas', d);
  const pictureOk = () => !!(upload || photo);
  const syncStyle = () => {
    $('[data-style-opt=photo]', d).classList.toggle('off', !pictureOk());
    if (st.style === 'photo' && !pictureOk()) { st.style = 'night'; $('[name=pmStyle][value=night]', d).checked = true; }
  };
  let capTouched = false;
  const cap = $('#pmCap', d);
  cap.value = caption(s, st.text);
  cap.oninput = () => { capTouched = true; };
  let drawing = 0;
  const draw = async () => {
    const n = ++drawing; keep(s.id, st);
    if (!capTouched) cap.value = caption(s, st.text);
    const tmp = document.createElement('canvas'); await render(tmp, s, st, upload || photo, logos);
    if (n !== drawing) return;
    canvas.width = tmp.width; canvas.height = tmp.height; canvas.getContext('2d').drawImage(tmp, 0, 0);
  };
  const segs = (attr, key) => $$(`[data-${attr}]`, d).forEach(b => b.onclick = () => { st[key] = b.dataset[attr]; $$(`[data-${attr}]`, d).forEach(x => x.setAttribute('aria-checked', String(x === b))); if (key === 'size') $('#pmDl', d).textContent = `Download ${st.size}`; draw(); });
  segs('size', 'size'); segs('font', 'font'); segs('align', 'align');
  $$('[name=pmStyle]', d).forEach(r => r.onchange = () => {
    if (r.value === 'photo' && !pictureOk()) { $('#pmUpload', d).click(); r.checked = false; $(`[name=pmStyle][value=${st.style}]`, d).checked = true; return; }
    st.style = r.value; draw();
  });
  $$('[name=pmColor]', d).forEach(r => r.onchange = () => { st.color = r.value; draw(); });
  $('#pmCustom', d).oninput = e => { st.custom = e.target.value; st.color = 'custom'; $('#pmCustomDot', d).style.background = st.custom; $('[name=pmColor][value=custom]', d).checked = true; draw(); };
  $$('[data-text]', d).forEach(i => i.oninput = () => { st.text[i.dataset.text] = i.value; draw(); });
  $$('[data-show]', d).forEach(c => c.onchange = () => { st.show[c.dataset.show] = c.checked; draw(); });
  $('#pmPos', d).oninput = e => { st.pos = Number(e.target.value); draw(); };
  $('#pmDim', d).oninput = e => { st.dim = Number(e.target.value); draw(); };
  $('#pmWordsReset', d).onclick = () => { st.text = defaults(s); $$('[data-text]', d).forEach(i => { i.value = st.text[i.dataset.text] || ''; }); capTouched = false; draw(); };
  $('#pmUpload', d).onchange = e => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) { toast('That isn’t a picture.', 'bad'); return; }
    const r = new FileReader();
    r.onload = async () => {
      upload = await loadImg(r.result);
      if (!upload) { toast('That picture couldn’t be opened.', 'bad'); return; }
      st.style = 'photo'; $('[name=pmStyle][value=photo]', d).checked = true;
      $('#pmPicNote', d).textContent = `Using ${file.name}. It isn’t uploaded anywhere; it stays on this device.`;
      syncStyle(); draw();
    };
    r.readAsDataURL(file);
  };
  $('#pmReset', d).onclick = () => { try { localStorage.removeItem(KEY(s.id)); } catch { /* ignore */ } d.close(); open(s); };
  const file = size => `${String(s.title || 'show').replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'show'}-${size}.png`;
  const save = async size => {
    const c = document.createElement('canvas'); await render(c, s, { ...st, size }, upload || photo, logos);
    const a = document.createElement('a'); a.href = c.toDataURL('image/png'); a.download = file(size); document.body.append(a); a.click(); a.remove();
  };
  $('#pmDl', d).onclick = () => save(st.size);
  $('#pmBoth', d).onclick = async () => { await save('post'); await save('story'); };
  $('#pmCopy', d).onclick = async () => { try { await navigator.clipboard.writeText(cap.value); toast('Caption copied.', 'good'); } catch { cap.select(); } };
  syncStyle();
  draw();
}
