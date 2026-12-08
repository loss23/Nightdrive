// The night sky behind every page: a canvas starfield with depth, twinkle, the odd shooting star,
// pointer parallax, and a short "warp" when you move between pages. Stays still if the visitor
// prefers reduced motion, and pauses when the tab is hidden.
const TINTS = ['255,255,255', '255,255,255', '225,205,255', '255,200,240', '255,236,190'];

export function startCosmos() {
  const canvas = document.createElement('canvas');
  canvas.id = 'cosmos';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.prepend(canvas);
  const ctx = canvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let W = 0, H = 0, dpr = 1, stars = [], shooting = null, nextShoot = 0;
  let px = 0, py = 0, tx = 0, ty = 0, warp = 0, warpTarget = 0, raf = 0, last = 0;

  function resize() {
    dpr = Math.min(2, devicePixelRatio || 1);
    W = innerWidth; H = innerHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = Math.min(650, Math.round(W * H / 2600));
    stars = Array.from({ length: n }, () => ({
      x: Math.random() * 2 - 1, y: Math.random() * 2 - 1,
      z: Math.random() ** 1.8 * 0.9 + 0.1,          // most stars are far away
      t: Math.random() * Math.PI * 2, s: 0.4 + Math.random() * 1.2,
      c: TINTS[(Math.random() * TINTS.length) | 0],
    }));
    if (still.matches) draw(0);
  }

  function draw(dt) {
    ctx.clearRect(0, 0, W, H);
    const cx = W / 2, cy = H / 2, R = Math.max(W, H) / 2;
    px += (tx - px) * 0.05; py += (ty - py) * 0.05;
    warp += (warpTarget - warp) * (warpTarget > warp ? 0.18 : 0.06);
    for (const s of stars) {
      if (!still.matches) {
        s.t += dt * 0.0015 * s.s;
        // drift outward slowly; much faster while warping
        const k = 1 + dt * (0.000012 + warp * 0.0016) * (1.2 - s.z);
        s.x *= k; s.y *= k;
        if (Math.abs(s.x) > 1.15 || Math.abs(s.y) > 1.15) { s.x = (Math.random() * 2 - 1) * 0.3; s.y = (Math.random() * 2 - 1) * 0.3; s.z = Math.random() ** 1.8 * 0.9 + 0.1; }
      }
      const depth = 1.1 - s.z;
      const x = cx + s.x * R + px * depth * 26, y = cy + s.y * R + py * depth * 26;
      const a = (0.35 + 0.65 * depth) * (0.6 + 0.4 * Math.sin(s.t));
      const size = 0.35 + depth * 1.25;
      if (warp > 0.05) {
        const len = warp * 60 * depth;
        const d = Math.hypot(s.x, s.y) || 1;
        ctx.strokeStyle = `rgba(${s.c},${a})`; ctx.lineWidth = size;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - (s.x / d) * len, y - (s.y / d) * len); ctx.stroke();
      } else {
        ctx.fillStyle = `rgba(${s.c},${a})`;
        ctx.fillRect(x, y, size, size);
        if (depth > 0.85) { ctx.fillStyle = `rgba(${s.c},${a * 0.18})`; ctx.fillRect(x - size, y - size, size * 3, size * 3); }
      }
    }
    // shooting star
    const now = performance.now();
    if (!still.matches && !shooting && now > nextShoot) {
      const fromLeft = Math.random() < 0.5;
      shooting = { x: fromLeft ? Math.random() * W * 0.5 : W * 0.5 + Math.random() * W * 0.5, y: Math.random() * H * 0.35, vx: (fromLeft ? 1 : -1) * (0.6 + Math.random() * 0.4), vy: 0.32 + Math.random() * 0.2, life: 1 };
      nextShoot = now + 7000 + Math.random() * 9000;
    }
    if (shooting) {
      const s = shooting, len = 110;
      const g = ctx.createLinearGradient(s.x, s.y, s.x - s.vx * len, s.y - s.vy * len);
      g.addColorStop(0, `rgba(255,255,255,${s.life})`); g.addColorStop(1, 'rgba(255,79,163,0)');
      ctx.strokeStyle = g; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x - s.vx * len, s.y - s.vy * len); ctx.stroke();
      s.x += s.vx * dt; s.y += s.vy * dt; s.life -= dt / 1400;
      if (s.life <= 0) shooting = null;
    }
  }

  function loop(t) {
    const dt = Math.min(50, t - (last || t)); last = t;
    draw(dt);
    raf = requestAnimationFrame(loop);
  }
  // the starfield belongs to the synthwave theme; other themes hide it, so it stops drawing
  const off = () => (document.documentElement.dataset.theme || 'synthwave') !== 'synthwave';
  const run = () => { cancelAnimationFrame(raf); last = 0; if (off()) { ctx.clearRect(0, 0, W, H); return; } if (!still.matches && !document.hidden) raf = requestAnimationFrame(loop); else draw(0); };
  document.addEventListener('nd-theme', run);

  addEventListener('resize', resize);
  addEventListener('pointermove', e => { tx = e.clientX / innerWidth - 0.5; ty = e.clientY / innerHeight - 0.5; }, { passive: true });
  document.addEventListener('visibilitychange', run);
  still.addEventListener?.('change', run);
  resize(); run();

  return {
    // a short jump to lightspeed, used between pages
    warp(ms = 650) {
      if (still.matches) return;
      warpTarget = 1;
      setTimeout(() => { warpTarget = 0; }, ms);
    },
  };
}

// Pointer parallax for anything with data-depth inside a [data-parallax] scene.
export function parallax(scene) {
  if (!scene || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const layers = [...scene.querySelectorAll('[data-depth]')];
  let raf = 0, mx = 0, my = 0;
  const apply = () => {
    raf = 0;
    for (const l of layers) { const d = +l.dataset.depth; l.style.translate = `${mx * d}px ${my * d}px`; }
  };
  scene.addEventListener('pointermove', e => {
    const r = scene.getBoundingClientRect();
    mx = (e.clientX - r.left) / r.width - 0.5; my = (e.clientY - r.top) / r.height - 0.5;
    raf ||= requestAnimationFrame(apply);
  });
  scene.addEventListener('pointerleave', () => { mx = my = 0; raf ||= requestAnimationFrame(apply); });
}

// Tickets tilt toward the pointer and catch a holographic glint.
export function enableTilt(root = document) {
  if (!matchMedia('(pointer: fine)').matches || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  root.addEventListener('pointermove', e => {
    const el = e.target.closest?.('.stub, .bigstub, .ticket, .vippass');
    if (!el) return;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    const max = el.classList.contains('bigstub') ? 3 : el.classList.contains('vippass') ? 5 : 7;
    el.style.setProperty('--rx', `${(0.5 - y) * max}deg`);
    el.style.setProperty('--ry', `${(x - 0.5) * max}deg`);
    el.style.setProperty('--gx', `${x * 100}%`);
    el.style.setProperty('--gy', `${y * 100}%`);
    el.classList.add('tilting');
  });
  root.addEventListener('pointerout', e => {
    const el = e.target.closest?.('.stub, .bigstub, .ticket, .vippass');
    if (el && !el.contains(e.relatedTarget)) { el.classList.remove('tilting'); el.style.removeProperty('--rx'); el.style.removeProperty('--ry'); }
  });
}
