// Flyer and promo maker: an Instagram post (1080×1350) and story (1080×1920) for any show, drawn in the browser
// from the show's details, with a QR code to the ticket page. Opened from a show's Share box.
import { html, $, $$, toast, modal } from '../ui.js';
import { toMs, tiersOf, priceNow, doorPrice } from '../logic.js';
import { qrSvg } from '../qr.js';

const pretty = () => /(^|\.)nightdrive\.life$|\.workers\.dev$/.test(location.hostname);
const ORIGIN = () => pretty() ? location.origin : 'https://nightdrive.life';
const SIZES = { post: [1080, 1350], story: [1080, 1920] };
const COLORS = { sunset: ['#ff8a3d', '#ff4fa3'], pink: ['#ff4fa3', '#a875ff'], gold: ['#ffd447', '#ff8a3d'], violet: ['#a875ff', '#4f6bff'], ice: ['#7fe7ff', '#a875ff'] };
const COLOR_NAMES = { sunset: 'Sunset', pink: 'Pink', gold: 'Gold', violet: 'Violet', ice: 'Ice' };
const DISPLAY = '"Anton", Impact, sans-serif', BODY = '"Instrument Sans", "Helvetica Neue", Arial, sans-serif';

const money = c => `$${(c / 100).toFixed(c % 100 ? 2 : 0)}`;
function priceLine(s) {
  const p = tiersOf(s).map(t => priceNow(s, t).price).filter(x => x > 0);
  if (p.length) return `${p.length > 1 && Math.min(...p) !== Math.max(...p) ? 'From ' : ''}${money(Math.min(...p))}`;
  return s.payAtDoor && doorPrice(s) ? `${money(doorPrice(s))} at the door` : 'Free';
}
function facts(s) {
  const d = new Date(toMs(s.startsAt));
  const url = `${ORIGIN()}/show/${s.id}`;
  return {
    host: s.hostName || s.artistName || '', title: s.title || 'Show', url, short: url.replace(/^https?:\/\//, ''),
    day: d.toLocaleDateString('en-US', { weekday: 'short' }), date: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    time: d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(':00', ''),
    longDate: d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }),
    venue: s.venue || '', city: s.city || '', price: priceLine(s), ages: s.ages || '',
  };
}

const loadImg = src => new Promise(res => { if (!src) return res(null); const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
const svgImg = svg => loadImg(URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })));

// break text into lines that fit, shrinking the size until it fits in maxLines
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
function cover(g, img, x, y, w, h) {
  const s = Math.max(w / img.width, h / img.height), iw = img.width * s, ih = img.height * s;
  g.drawImage(img, x + (w - iw) / 2, y + (h - ih) / 2.6, iw, ih);
}

// the backdrop for each style
function backdrop(g, W, H, style, col, photo, { horizon = H * 0.6, sunTop = 0 } = {}) {
  if (style === 'photo' && photo) {
    g.fillStyle = '#05030a'; g.fillRect(0, 0, W, H);
    cover(g, photo, 0, 0, W, H);
    // dark only where the words go: a soft band at the top for the title, and the bottom for the date and tickets
    const sh = g.createLinearGradient(0, horizon - H * 0.12, 0, H);
    sh.addColorStop(0, 'rgba(5,3,10,0)'); sh.addColorStop(0.3, 'rgba(5,3,10,.82)'); sh.addColorStop(1, 'rgba(5,3,10,.95)');
    g.fillStyle = sh; g.fillRect(0, 0, W, H);
    const tb = Math.max(320, sunTop), top = g.createLinearGradient(0, 0, 0, tb + 80);
    top.addColorStop(0, 'rgba(5,3,10,.72)'); top.addColorStop(0.7, 'rgba(5,3,10,.45)'); top.addColorStop(1, 'rgba(5,3,10,0)');
    g.fillStyle = top; g.fillRect(0, 0, W, tb + 80);
    return { ink: '#fff', soft: 'rgba(255,255,255,.78)' };
  }
  if (style === 'bold') {
    g.fillStyle = grad(g, 0, 0, W, H, col); g.fillRect(0, 0, W, H);
    // big soft rings for texture
    g.strokeStyle = 'rgba(10,5,20,.08)'; g.lineWidth = 3;
    for (let r = 120; r < W * 1.4; r += 70) { g.beginPath(); g.arc(W * 0.92, H * 0.08, r, 0, Math.PI * 2); g.stroke(); }
    return { ink: '#120826', soft: 'rgba(18,8,38,.72)' };
  }
  // night: dark sky, a striped sun and a glowing grid floor
  const sky = g.createLinearGradient(0, 0, 0, H); sky.addColorStop(0, '#05030a'); sky.addColorStop(0.55, '#1a0b2e'); sky.addColorStop(1, '#2a0d3a');
  g.fillStyle = sky; g.fillRect(0, 0, W, H);
  const rnd = (n => () => (n = (n * 16807) % 2147483647) / 2147483647)(7);
  g.fillStyle = 'rgba(255,255,255,.7)';
  for (let i = 0; i < 90; i++) { const r = rnd() * 2.2 + 0.4; g.globalAlpha = 0.25 + rnd() * 0.6; g.beginPath(); g.arc(rnd() * W, rnd() * H * 0.55, r, 0, 7); g.fill(); }
  g.globalAlpha = 1;
  // the sun sits on the horizon, just above the date, and stays clear of the title
  const sr = Math.max(110, Math.min(W * 0.27, (horizon - sunTop) / 1.05)), sx = W * 0.72, sy = horizon - sr * 0.15;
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
  return { ink: '#fff', soft: 'rgba(255,255,255,.75)' };
}

async function render(canvas, s, { size, style, color, photo }) {
  const [W, H] = SIZES[size], f = facts(s), col = COLORS[color] || COLORS.sunset;
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d');
  await Promise.all([document.fonts.load(`80px ${DISPLAY}`), document.fonts.load(`600 40px ${BODY}`), document.fonts.load(`400 40px ${BODY}`)]).catch(() => {});
  const story = size === 'story', pad = 84, top = story ? 230 : 96, bottom = story ? H - 250 : H - 84, maxW = W - pad * 2;
  const accent = style === 'bold' ? '#120826' : col[0];

  // lay out from the bottom up: ticket bar, venue, date; the title gets the space that's left
  const qr = story ? 270 : 228, barH = qr + 48, barY = bottom - barH;
  const place = [f.venue, f.city].filter(Boolean).join(', ');
  const vf = place ? fit(g, place, n => `600 ${n}px ${BODY}`, maxW, story ? 50 : 44, 28, 2) : null;
  let wy = barY - (story ? 60 : 44);
  const placeY = wy;
  if (vf) wy -= vf.size * 1.2 * vf.lines.length + 8;
  const when = `${f.day} ${f.date}`.toUpperCase();
  const df = fit(g, `${when}  ${f.time}`, n => `${n}px ${DISPLAY}`, maxW, story ? 120 : 104, 56, 1);
  const dateTop = wy - df.size * 0.86;
  let y = top;
  const hf = f.host ? fit(g, f.host, n => `600 ${n}px ${BODY}`, maxW, story ? 52 : 44, 30, 1) : null;
  if (hf) y += hf.size + 26;
  const tf = fit(g, f.title.toUpperCase(), n => `${n}px ${DISPLAY}`, maxW, story ? 200 : 168, 56, story ? 5 : 4, dateTop - (story ? 70 : 48) - y, 0.98);
  const titleBottom = y + tf.size * 0.98 * tf.lines.length;

  const { ink, soft } = backdrop(g, W, H, style, col, photo, { horizon: dateTop - (story ? 46 : 34), sunTop: titleBottom + 24 });
  g.textBaseline = 'alphabetic';
  if (hf) { g.font = `600 ${hf.size}px ${BODY}`; g.fillStyle = accent; g.fillText(hf.lines[0], pad, top + hf.size); }
  g.font = `${tf.size}px ${DISPLAY}`; g.fillStyle = ink;
  if (style !== 'bold') { g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = 30; }
  tf.lines.forEach((l, i) => g.fillText(l, pad - 4, y + tf.size * 0.9 + i * tf.size * 0.98));
  g.shadowBlur = 0;

  // ticket bar with the QR code
  rr(g, pad, barY, maxW, barH, 34);
  g.fillStyle = style === 'bold' ? 'rgba(18,8,38,.92)' : 'rgba(12,6,22,.72)'; g.fill();
  if (style !== 'bold') { g.strokeStyle = 'rgba(255,255,255,.18)'; g.lineWidth = 2; g.stroke(); }
  const code = await svgImg(qrSvg(f.url, { logo: true, label: 'Tickets' }));
  if (code) { rr(g, pad + 24, barY + 24, qr, qr, 18); g.save(); g.clip(); g.drawImage(code, pad + 24, barY + 24, qr, qr); g.restore(); }
  const tx = pad + 24 + qr + 36, tw = maxW - qr - 84;
  const pf = fit(g, f.price + (f.ages ? ` · ${f.ages}` : ''), n => `${n}px ${DISPLAY}`, tw, story ? 92 : 80, 40, 1);
  g.font = `${pf.size}px ${DISPLAY}`; g.fillStyle = style === 'bold' ? col[0] : '#ffd447'; g.fillText(pf.lines[0], tx, barY + 30 + pf.size);
  const ly = barY + 54 + pf.size + (story ? 40 : 36);
  g.font = `600 ${story ? 36 : 32}px ${BODY}`; g.fillStyle = '#fff'; g.fillText('Tickets: scan or go to', tx, ly);
  const lf = fit(g, f.short, n => `400 ${n}px ${BODY}`, tw, story ? 34 : 30, 18, 1);
  g.font = `400 ${lf.size}px ${BODY}`; g.fillStyle = 'rgba(255,255,255,.75)'; g.fillText(lf.lines[0], tx, ly + lf.size + 14);

  // when and where
  if (vf) { g.font = `600 ${vf.size}px ${BODY}`; g.fillStyle = soft; [...vf.lines].reverse().forEach((l, i) => g.fillText(l, pad, placeY - i * vf.size * 1.2)); }
  g.font = `${df.size}px ${DISPLAY}`;
  g.fillStyle = style === 'bold' ? '#120826' : grad(g, pad, 0, pad + g.measureText(when).width, 0, ['#ffd447', col[0]]);
  g.fillText(when, pad - 2, wy);
  g.fillStyle = ink; g.fillText(f.time, pad - 2 + g.measureText(`${when}  `).width, wy);
}

function caption(s) {
  const f = facts(s);
  return [`${f.title}${f.host && !f.title.toLowerCase().includes(f.host.toLowerCase()) ? ` with ${f.host}` : ''}`,
    `${f.longDate}, ${f.time}`, [f.venue, f.city].filter(Boolean).join(', '), `${f.price}${f.ages ? `, ${f.ages}` : ''}`, '', `Tickets: ${f.url}`].filter((l, i) => l || i === 4).join('\n');
}

export async function open(s) {
  const photoSrc = s.photoURL || '';
  const st = { size: 'post', style: photoSrc ? 'photo' : 'night', color: 'sunset' };
  const d = modal(html`<div class="promobox">
    <h2 class="h2 flush">Make a flyer</h2>
    <p class="muted">A post and a story for Instagram, built from the show’s details, with a QR code to the tickets.</p>
    <div class="promogrid">
      <div class="promoprev"><canvas id="pmCanvas" aria-label="Flyer preview"></canvas></div>
      <div class="promoopts">
        <div class="seg" role="radiogroup" aria-label="Size">${Object.keys(SIZES).map(k => html`<button type="button" role="radio" data-size="${k}" aria-checked="${k === st.size}">${k === 'post' ? 'Post' : 'Story'}</button>`)}</div>
        <fieldset class="checks"><legend class="lbl">Style</legend>
          ${[['night', 'Night drive'], ...(photoSrc ? [['photo', 'Show picture']] : []), ['bold', 'Bold color']].map(([k, l]) => html`<label class="check sm"><input type="radio" name="pmStyle" value="${k}" ${k === st.style ? 'checked' : ''}> ${l}</label>`)}
        </fieldset>
        <fieldset class="checks"><legend class="lbl">Color</legend><div class="swatches">
          ${Object.entries(COLORS).map(([k, c]) => html`<label class="swatch" title="${COLOR_NAMES[k]}"><input type="radio" name="pmColor" value="${k}" ${k === st.color ? 'checked' : ''}><span style="background:linear-gradient(135deg,${c[0]},${c[1]})"></span><span class="sr">${COLOR_NAMES[k]}</span></label>`)}</div>
        </fieldset>
        <div class="row wrap"><button class="btn" id="pmDl">Download post</button><button class="btn ghost" id="pmBoth">Download both</button></div>
        <label class="field"><span class="lbl">Caption</span><textarea id="pmCap" rows="7">${caption(s)}</textarea></label>
        <div class="row between wrap"><button class="btn ghost sm" id="pmCopy">Copy caption</button><button class="btn ghost" data-close>Done</button></div>
      </div>
    </div></div>`, { wide: true });
  const photo = await loadImg(photoSrc);
  if (!photo && st.style === 'photo') { st.style = 'night'; $('[name=pmStyle][value=night]', d).checked = true; $('[name=pmStyle][value=photo]', d)?.closest('label').remove(); }
  const canvas = $('#pmCanvas', d);
  let drawing = 0;
  const draw = async () => { const n = ++drawing; const tmp = document.createElement('canvas'); await render(tmp, s, { ...st, photo }); if (n !== drawing) return; canvas.width = tmp.width; canvas.height = tmp.height; canvas.getContext('2d').drawImage(tmp, 0, 0); canvas.dataset.size = st.size; };
  $$('[data-size]', d).forEach(b => b.onclick = () => { st.size = b.dataset.size; $$('[data-size]', d).forEach(x => x.setAttribute('aria-checked', String(x === b))); $('#pmDl', d).textContent = `Download ${st.size}`; draw(); });
  $$('[name=pmStyle]', d).forEach(r => r.onchange = () => { st.style = r.value; draw(); });
  $$('[name=pmColor]', d).forEach(r => r.onchange = () => { st.color = r.value; draw(); });
  const file = size => `${String(s.title || 'show').replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'show'}-${size}.png`;
  const save = async size => {
    const c = document.createElement('canvas'); await render(c, s, { ...st, size, photo });
    const a = document.createElement('a'); a.href = c.toDataURL('image/png'); a.download = file(size); document.body.append(a); a.click(); a.remove();
  };
  $('#pmDl', d).onclick = () => save(st.size);
  $('#pmBoth', d).onclick = async () => { await save('post'); await save('story'); };
  $('#pmCopy', d).onclick = async () => { try { await navigator.clipboard.writeText($('#pmCap', d).value); toast('Caption copied.', 'good'); } catch { $('#pmCap', d).select(); } };
  draw();
}
