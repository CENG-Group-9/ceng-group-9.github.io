// Intro: something enormous passes overhead. A black wing too big for the screen blots out the
// firelit horizon, its gust scatters the embers, fire from off screen sweeps in, then the wordmark
// splits into red and blue, slams together into red > purple > blue with a flash, a shockwave and sparks.
(() => {
// never let the intro trap the page: on any error, or if it is still up long after it should have ended, tear it down
const bail = () => {
  document.getElementById('intro')?.remove();
  document.documentElement.classList.remove('intro-on');
  if (!window.__introDone) { window.__introDone = true; dispatchEvent(new Event('intro:done')); }
};
// the safety timer is armed when the intro starts playing, not while it waits at the Enter button
const armWatchdog = sec => setTimeout(() => { if (document.getElementById('intro')) bail(); }, sec * 1000);
try { (() => {
  const root = document.getElementById('intro');
  const signalDone = () => { window.__introDone = true; dispatchEvent(new Event('intro:done')); };
  if (!root || document.documentElement.classList.contains('no-intro')) { root?.remove(); signalDone(); return; }
  const canvas = root.querySelector('canvas'), ctx = canvas.getContext('2d');
  if (!ctx) { root.remove(); signalDone(); return; } // no canvas support: skip the intro, never block the page
  const word = root.querySelector('.intro-word');
  document.documentElement.classList.add('intro-on');

  let W, H, dpr, U;
  function resize() {
    W = Math.max(1, innerWidth); H = Math.max(1, innerHeight); // the window can report 0 while it is still opening
    dpr = Math.min(devicePixelRatio || 1, 1.5, Math.sqrt(1.6e6 / (W * H)));
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    U = Math.max(W, H) * 0.95; // wing span unit: bigger than the screen
  }
  // smoke clouds lit from below by fires on the ground: painted once, drifted slowly.
  // They give the black wing something to cut out of.
  let clouds = null;
  function paintClouds() {
    const cw = Math.round(W * 0.5) + 64, ch = Math.round(H * 0.5);
    clouds = document.createElement('canvas'); clouds.width = cw; clouds.height = ch;
    const g = clouds.getContext('2d');
    let seed = 7; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 260; i++) {
      const y = Math.pow(r(), 0.7) * ch; // denser and brighter toward the horizon
      const x = r() * cw, rad = (0.06 + r() * 0.16) * cw;
      const hot = Math.pow(y / ch, 1.6);
      // lit blue on the left, purple in the middle, red on the right
      const [cr, cg, cb] = tri(x / cw), k = lerp(0.12, 0.62, hot);
      const R = cr * k | 0, G = cg * k | 0, Bc = cb * k | 0;
      const gr = g.createRadialGradient(x, y, 0, x, y, rad);
      gr.addColorStop(0, `rgba(${R},${G},${Bc},${0.04 + 0.085 * hot})`); gr.addColorStop(1, `rgba(${R},${G},${Bc},0)`);
      g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
    // darker cloud bands on top, so the light breaks through in patches
    for (let i = 0; i < 70; i++) {
      const x = r() * cw, y = r() * ch * 0.85, rad = (0.05 + r() * 0.12) * cw;
      const gr = g.createRadialGradient(x, y, 0, x, y, rad);
      gr.addColorStop(0, 'rgba(5,3,9,0.35)'); gr.addColorStop(1, 'rgba(5,3,9,0)');
      g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
  }
  resize();

  // timeline (seconds)
  const PASS0 = 0.55, PASS1 = 2.15, FIRE0 = 1.95, IGNITE = 2.1, SLAM = 2.5, WILD = 3.05, END = 5.6;
  // the site's three neon colors
  const RED = [255, 45, 61], PUR = [176, 38, 255], BLU = [79, 140, 255];
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  function tri(u) { return u < 0.5 ? mix(BLU, PUR, u / 0.5) : mix(PUR, RED, (u - 0.5) / 0.5); }
  const freeze = parseFloat(new URLSearchParams(location.search).get('introfreeze'));
  const perf = /[?&]intro=1/.test(location.search) ? (window.__introGaps = []) : null;

  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp01 = t => Math.max(0, Math.min(1, t));
  const smooth = t => t * t * (3 - 2 * t);
  const DEG = Math.PI / 180;
  paintClouds(); addEventListener('resize', paintClouds);

  // ---------- sprites ----------
  const SPR = 64;
  const sprite = (rgb, core = 0.3) => {
    const c = document.createElement('canvas'); c.width = c.height = SPR;
    const g = c.getContext('2d'), gr = g.createRadialGradient(SPR / 2, SPR / 2, 0, SPR / 2, SPR / 2, SPR / 2);
    gr.addColorStop(0, `rgba(${rgb},1)`); gr.addColorStop(core, `rgba(${rgb},0.5)`); gr.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = gr; g.fillRect(0, 0, SPR, SPR); return c;
  };
  // dragonfire cools from hot red through purple to blue (no white core)
  const HOT = [255, 30, 80]; // saturated: additive blending must not pile up into white
  const fireColor = f => (f < 0.15 ? mix(HOT, RED, f / 0.15) : f < 0.45 ? mix(RED, PUR, (f - 0.15) / 0.3) : f < 0.8 ? mix(PUR, BLU, (f - 0.45) / 0.35) : mix(BLU, [18, 26, 80], (f - 0.8) / 0.2)).map(v => v | 0);
  const FIRE = Array.from({ length: 10 }, (_, i) => sprite(fireColor(i / 9).join(',')));
  const EMBERS = [RED, PUR, BLU].map(c => sprite(c.join(','), 0.15));
  // wildfire: lime at the root, bright green, deep green, then dark smoke
  const GREENS = [[184, 255, 58], [80, 255, 120], [20, 226, 100], [0, 168, 80], [0, 100, 60], [6, 40, 30]];
  const greenColor = f => { const x = Math.min(0.999, f) * (GREENS.length - 1), i = x | 0; return mix(GREENS[i], GREENS[i + 1], x - i).map(v => v | 0); };
  const WILDF = Array.from({ length: 10 }, (_, i) => sprite(greenColor(i / 9).join(','), 0.25));

  // ---------- the wing: a bat-wing plan, seen from below, sized past the screen ----------
  // (a: forward, s: span downward) in span units
  const ARM = [[0, 0], [-0.14, 0.26], [0.12, 0.52]];
  const TIPS = [[0.55, 0.96], [0.16, 1.12], [-0.26, 1.04], [-0.62, 0.76], [-0.86, 0.38]];
  const ROOT = [-0.95, 0.06];
  function passState(t) {
    const u = clamp01((t - PASS0) / (PASS1 - PASS0)), e = smooth(u);
    const x = lerp(-0.75 * W, 1.55 * W + 0.9 * U, e), y = lerp(-0.42 * U, -0.3 * U, e);
    const reach = 0.5 + 0.42 * Math.sin(Math.PI * Math.min(1, u * 1.1)); // the downstroke happens right overhead
    return { u, x, y, reach, rot: lerp(14, 4, e) * DEG };
  }
  // ---------- detailed wing and body, painted once into offscreen canvases ----------
  // Seen from below against the firelit smoke: bones are solid black, the membrane is thin enough
  // for the light to glow through (thicker near bones and body), with veins, a ragged torn edge and holes.
  const WK = 0.6; // offscreen resolution relative to screen pixels
  let wingImg = null, wingRim = null, bodyImg = null;
  const WB = { a0: -1.02, a1: 0.66, s0: -0.1, s1: 1.22 }; // wing bounds, span units
  const BB = { a0: -1.2, a1: 0.55, s0: -0.5, s1: 0.36 }; // body bounds
  function buildDragon() {
    let seed = 1337; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const rr = (a, b) => a + r() * (b - a);
    const noise = (() => { const ph = Array.from({ length: 6 }, () => rr(0, 6.28)); return x => (Math.sin(x * 9 + ph[0]) * 0.5 + Math.sin(x * 23 + ph[1]) * 0.3 + Math.sin(x * 57 + ph[2]) * 0.2); })();
    const k = U * WK;
    // ----- wing -----
    const ww = Math.ceil((WB.a1 - WB.a0) * k), wh = Math.ceil((WB.s1 - WB.s0) * k);
    const wc = document.createElement('canvas'); wc.width = ww; wc.height = wh;
    const g = wc.getContext('2d');
    const P = ([a, s]) => [(a - WB.a0) * k, (s - WB.s0) * k];
    const sh = P(ARM[0]), el = P(ARM[1]), wr = P(ARM[2]);
    const tips = TIPS.map(P), root = P(ROOT);
    // ragged trailing edge: sample each scallop and push it in and out with noise, plus a few torn notches
    const edge = [];
    const panels = [...tips, root];
    let u = 0;
    for (let i = 1; i < panels.length; i++) {
      const a = panels[i - 1], b = panels[i], m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const c = [lerp(m[0], wr[0], 0.32), lerp(m[1], wr[1], 0.32)];
      const notch = r() < 0.6 ? rr(0.25, 0.75) : -1, nd = rr(0.02, 0.05) * k;
      for (let j = 0; j <= 40; j++) {
        const t = j / 40, it = 1 - t;
        let x = it * it * a[0] + 2 * it * t * c[0] + t * t * b[0], y = it * it * a[1] + 2 * it * t * c[1] + t * t * b[1];
        const dx = 2 * it * (c[0] - a[0]) + 2 * t * (b[0] - c[0]), dy = 2 * it * (c[1] - a[1]) + 2 * t * (b[1] - c[1]);
        const l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l; // normal (points into the membrane)
        let off = noise(u + t * 0.9) * 0.006 * k * Math.sin(Math.PI * t);
        if (notch > 0) off += Math.max(0, 1 - Math.abs(t - notch) / 0.03) * nd; // V-shaped tear
        x += nx * off; y += ny * off;
        edge.push([x, y]);
      }
      u += 1;
    }
    // membrane: denser near the bones and body, thin and glowing toward the edge
    g.beginPath(); g.moveTo(sh[0], sh[1]);
    g.quadraticCurveTo(el[0], el[1] - 0.04 * k, wr[0], wr[1]);
    g.lineTo(tips[0][0], tips[0][1]);
    edge.forEach(p => g.lineTo(p[0], p[1]));
    g.lineTo(root[0], root[1] - 0.02 * k); g.closePath();
    const mg = g.createRadialGradient(wr[0], wr[1], 0.05 * k, wr[0], wr[1], 0.95 * k);
    // backlit membrane: black at the bones, the fire behind glowing through toward the thin edge
    mg.addColorStop(0, 'rgba(3,1,5,0.99)'); mg.addColorStop(0.4, 'rgba(14,4,20,0.97)'); mg.addColorStop(0.72, 'rgba(40,10,52,0.95)'); mg.addColorStop(1, 'rgba(74,18,84,0.93)');
    g.fillStyle = mg; g.fill();
    // a darker band along the body and arm (thick skin at the root)
    g.save(); g.clip();
    const bg = g.createLinearGradient(0, sh[1], 0, sh[1] + 0.35 * k);
    bg.addColorStop(0, 'rgba(1,0,2,0.9)'); bg.addColorStop(1, 'rgba(1,0,2,0)');
    g.fillStyle = bg; g.fillRect(0, 0, ww, wh);
    // holes worn through the thin membrane
    g.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 6; i++) {
      const e = edge[(rr(0.1, 0.95) * edge.length) | 0], p = [lerp(e[0], wr[0], rr(0.06, 0.2)), lerp(e[1], wr[1], rr(0.06, 0.2))];
      const hr = rr(0.005, 0.016) * k;
      g.fillStyle = `rgba(0,0,0,${rr(0.6, 0.95)})`;
      g.beginPath();
      for (let j = 0; j <= 14; j++) { const th = (j / 14) * Math.PI * 2, rad = hr * (1 + 0.35 * Math.sin(th * 3 + i)); g.lineTo(p[0] + Math.cos(th) * rad * 1.5, p[1] + Math.sin(th) * rad); }
      g.fill();
    }
    g.globalCompositeOperation = 'source-over';
    // veins: thin branching lines from each finger out into the membrane
    g.strokeStyle = 'rgba(2,0,4,0.9)'; g.lineCap = 'round';
    const fingers = [[sh, wr], ...tips.map(tp => [wr, tp])];
    for (const [f0, f1] of fingers) {
      for (let v = 0; v < 7; v++) {
        const t0 = rr(0.15, 0.9);
        let x = lerp(f0[0], f1[0], t0), y = lerp(f0[1], f1[1], t0);
        let ang = Math.atan2(f1[1] - f0[1], f1[0] - f0[0]) + (r() < 0.5 ? 1 : -1) * rr(0.5, 1.2);
        let w = rr(1.4, 2.4);
        for (let s = 0; s < 14; s++) {
          const L = rr(0.012, 0.026) * k;
          const nx = x + Math.cos(ang) * L, ny = y + Math.sin(ang) * L;
          g.lineWidth = w; g.beginPath(); g.moveTo(x, y); g.lineTo(nx, ny); g.stroke();
          x = nx; y = ny; ang += rr(-0.35, 0.35); w *= 0.88;
          if (r() < 0.18) { const sa = ang + (r() < 0.5 ? 0.6 : -0.6); g.lineWidth = w * 0.7; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(sa) * L * 1.3, y + Math.sin(sa) * L * 1.3); g.stroke(); }
        }
      }
    }
    g.restore();
    // bones: tapered and slightly curved, with knuckles
    const bone = (p0, p1, w0, w1, bend) => {
      const dx = p1[0] - p0[0], dy = p1[1] - p0[1], l = Math.hypot(dx, dy), nx = -dy / l, ny = dx / l;
      const cpx = (p0[0] + p1[0]) / 2 + nx * bend * l, cpy = (p0[1] + p1[1]) / 2 + ny * bend * l;
      g.beginPath();
      g.moveTo(p0[0] + nx * w0, p0[1] + ny * w0);
      g.quadraticCurveTo(cpx + nx * (w0 + w1) / 2, cpy + ny * (w0 + w1) / 2, p1[0] + nx * w1, p1[1] + ny * w1);
      g.lineTo(p1[0] - nx * w1, p1[1] - ny * w1);
      g.quadraticCurveTo(cpx - nx * (w0 + w1) / 2, cpy - ny * (w0 + w1) / 2, p0[0] - nx * w0, p0[1] - ny * w0);
      g.closePath(); g.fill();
    };
    g.fillStyle = '#010001';
    bone(sh, el, 0.034 * k, 0.024 * k, 0.05); bone(el, wr, 0.024 * k, 0.016 * k, -0.04);
    tips.forEach((tp, i) => bone(wr, tp, 0.012 * k, 0.0025 * k, (i - 2) * 0.03));
    for (const [p, rad] of [[el, 0.03], [wr, 0.024]]) { g.beginPath(); g.arc(p[0], p[1], rad * k, 0, Math.PI * 2); g.fill(); }
    tips.forEach(tp => { const m = [lerp(wr[0], tp[0], 0.45), lerp(wr[1], tp[1], 0.45)]; g.beginPath(); g.ellipse(m[0], m[1], 0.008 * k, 0.006 * k, 0, 0, Math.PI * 2); g.fill(); });
    // thumb: a short finger with a hooked claw, pointing forward
    const th0 = wr, th1 = [wr[0] + 0.07 * k, wr[1] - 0.03 * k];
    bone(th0, th1, 0.01 * k, 0.006 * k, 0.1);
    g.beginPath(); g.moveTo(th1[0], th1[1] - 0.006 * k);
    g.quadraticCurveTo(th1[0] + 0.045 * k, th1[1] - 0.02 * k, th1[0] + 0.05 * k, th1[1] + 0.025 * k);
    g.quadraticCurveTo(th1[0] + 0.03 * k, th1[1] - 0.002 * k, th1[0], th1[1] + 0.006 * k); g.fill();
    wingImg = wc;
    // rim: the torn edge catching purple light, on its own layer for additive drawing
    const rc = document.createElement('canvas'); rc.width = ww; rc.height = wh;
    const rg = rc.getContext('2d');
    rg.beginPath(); edge.forEach((p, i) => (i ? rg.lineTo(p[0], p[1]) : rg.moveTo(p[0], p[1])));
    // faint: light leaking around the thin edge, not an outline
    rg.lineJoin = 'round'; rg.strokeStyle = 'rgba(176,38,255,0.06)'; rg.lineWidth = 7; rg.stroke();
    rg.strokeStyle = 'rgba(200,120,255,0.22)'; rg.lineWidth = 1; rg.stroke();
    wingRim = rc;

    // ----- body: chest and belly, dorsal spines, a muscled hind leg with talons -----
    const bw = Math.ceil((BB.a1 - BB.a0) * k), bh = Math.ceil((BB.s1 - BB.s0) * k);
    const bc = document.createElement('canvas'); bc.width = bw; bc.height = bh;
    const b = bc.getContext('2d');
    const Q = ([a, s]) => [(a - BB.a0) * k, (s - BB.s0) * k];
    b.fillStyle = '#010001';
    b.beginPath();
    let p = Q([0.48, -0.48]); b.moveTo(p[0], p[1]); // neck rising off the top of the screen
    const belly = [[0.3, -0.12], [0.16, 0.12], [-0.12, 0.16], [-0.45, 0.13], [-0.8, 0.08], [-1.15, 0.02]];
    let prev = Q([0.48, -0.48]);
    for (const pt of belly) { const q = Q(pt); b.quadraticCurveTo(prev[0], prev[1], (prev[0] + q[0]) / 2, (prev[1] + q[1]) / 2); prev = q; }
    b.lineTo(prev[0], prev[1]);
    // back line with spines, from the tail root forward to the neck
    const back = [[-1.15, -0.1], [-0.85, -0.2], [-0.5, -0.3], [-0.15, -0.38], [0.15, -0.46], [0.35, -0.5]];
    for (let i = 0; i < back.length; i++) {
      const q = Q(back[i]);
      b.lineTo(q[0], q[1]);
      if (i < back.length - 1) { // two curved spines per segment
        const n = Q(back[i + 1]);
        for (const tt of [0.33, 0.7]) {
          const sx = lerp(q[0], n[0], tt), sy = lerp(q[1], n[1], tt), hgt = rr(0.025, 0.05) * k;
          b.lineTo(sx - 0.012 * k, sy); b.quadraticCurveTo(sx - 0.004 * k, sy - hgt * 0.6, sx + 0.016 * k, sy - hgt); b.lineTo(sx + 0.012 * k, sy);
        }
      }
    }
    b.closePath(); b.fill();
    // hind leg: thigh, shin, foot, three curved talons
    const hip = Q([-0.5, 0.1]), knee = Q([-0.44, 0.24]), ankle = Q([-0.58, 0.29]), foot = Q([-0.64, 0.31]);
    b.beginPath(); b.moveTo(hip[0] - 0.07 * k, hip[1] - 0.02 * k);
    b.quadraticCurveTo(hip[0] + 0.07 * k, hip[1] - 0.01 * k, knee[0] + 0.03 * k, knee[1]);
    b.quadraticCurveTo(knee[0] - 0.02 * k, knee[1] + 0.04 * k, ankle[0], ankle[1] + 0.015 * k);
    b.lineTo(ankle[0] - 0.005 * k, ankle[1] - 0.018 * k);
    b.quadraticCurveTo(knee[0] - 0.04 * k, knee[1] - 0.01 * k, hip[0] - 0.07 * k, hip[1] + 0.02 * k); b.closePath(); b.fill();
    b.beginPath(); b.moveTo(ankle[0], ankle[1] - 0.016 * k); b.lineTo(foot[0], foot[1] - 0.008 * k); b.lineTo(foot[0], foot[1] + 0.01 * k); b.lineTo(ankle[0], ankle[1] + 0.016 * k); b.fill();
    for (let i = 0; i < 3; i++) {
      const tx = foot[0] - i * 0.012 * k, ty = foot[1] + i * 0.006 * k;
      b.beginPath(); b.moveTo(tx, ty - 0.004 * k);
      b.quadraticCurveTo(tx - 0.035 * k, ty - 0.004 * k, tx - 0.04 * k, ty + 0.03 * k);
      b.quadraticCurveTo(tx - 0.025 * k, ty + 0.01 * k, tx + 0.002 * k, ty + 0.006 * k); b.fill();
    }
    bodyImg = bc;
  }

  addEventListener('resize', () => { wingImg = null; }); // repaint at the new size on next use

  // tail: drawn live so it can whip; tapered, with a row of small spikes and a leaf-shaped spade
  function drawTail(c, t) {
    const whip = Math.sin(t * 4.2) * 0.06, whip2 = Math.sin(t * 4.2 - 1.1) * 0.04;
    const pts = [];
    for (let i = 0; i <= 30; i++) {
      const u = i / 30, a = -1.12 - u * 0.85;
      const s = 0.02 - u * 0.12 + Math.sin(u * Math.PI) * (whip * 0.9) + u * u * whip2 - u * u * 0.04;
      pts.push([a * U, s * U, (0.05 * (1 - u) + 0.006) * U]);
    }
    c.beginPath();
    pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1] - p[2]) : c.moveTo(p[0], p[1] - p[2])));
    for (let i = pts.length - 1; i >= 0; i--) c.lineTo(pts[i][0], pts[i][1] + pts[i][2] * 0.8);
    c.closePath(); c.fill();
    for (let i = 2; i < 26; i += 3) { // spikes on top
      const p = pts[i], q = pts[i + 1], h = p[2] * 1.1;
      c.beginPath(); c.moveTo(p[0], p[1] - p[2]); c.quadraticCurveTo(p[0] - h * 0.2, p[1] - p[2] - h, p[0] - h * 0.7, p[1] - p[2] - h * 1.1); c.lineTo(q[0], q[1] - q[2]); c.fill();
    }
    const e = pts[pts.length - 1], d = pts[pts.length - 3], ang = Math.atan2(e[1] - d[1], e[0] - d[0]);
    c.save(); c.translate(e[0], e[1]); c.rotate(ang);
    c.beginPath(); c.moveTo(-0.02 * U, 0);
    c.quadraticCurveTo(0.02 * U, -0.055 * U, 0.1 * U, 0); c.quadraticCurveTo(0.02 * U, 0.05 * U, -0.02 * U, 0); c.fill();
    c.restore();
  }

  function silhouette(c, t, alpha = 1) {
    const s = passState(t);
    if (s.u <= 0 || s.u >= 1) return s;
    if (!wingImg) buildDragon();
    c.save();
    c.translate(s.x, s.y); c.rotate(s.rot);
    c.globalAlpha = alpha;
    c.fillStyle = '#010001';
    // body and tail first, then the wing over them; the wing stretches with the downstroke
    c.drawImage(bodyImg, BB.a0 * U, BB.s0 * U, (BB.a1 - BB.a0) * U, (BB.s1 - BB.s0) * U);
    drawTail(c, t);
    c.save(); c.scale(1, s.reach);
    c.drawImage(wingImg, WB.a0 * U, WB.s0 * U, (WB.a1 - WB.a0) * U, (WB.s1 - WB.s0) * U);
    if (alpha === 1) { c.globalCompositeOperation = 'lighter'; c.drawImage(wingRim, WB.a0 * U, WB.s0 * U, (WB.a1 - WB.a0) * U, (WB.s1 - WB.s0) * U); }
    c.restore();
    c.restore();
    return s;
  }
  // ---------- particles ----------
  const parts = [];
  const rnd = (a, b) => a + Math.random() * (b - a);
  function addEmber(x, y, far) {
    parts.push({ k: 1, x, y, vx: rnd(-10, 10), vy: rnd(-55, -20) * (far ? 0.6 : 1), age: 0, life: rnd(2.5, 5), r: far ? rnd(1, 2) : rnd(2, 4.5), ph: rnd(0, 6.28), c: (Math.random() * 3) | 0 });
  }
  // the slam: sparks fly out of the wordmark in all three colors
  function burst(cx, cy) {
    for (let i = 0; i < 150; i++) {
      const a = rnd(0, Math.PI * 2), sp = rnd(250, 1100);
      parts.push({ k: 3, x: cx + Math.cos(a) * rnd(0, W * 0.18), y: cy + Math.sin(a) * rnd(0, 40), vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.6, age: 0, life: rnd(0.5, 1.3), r: rnd(1.5, 3.5), c: (Math.random() * 3) | 0 });
    }
  }
  for (let i = 0; i < 70; i++) addEmber(rnd(0, 1) * innerWidth, rnd(0.35, 1.05) * innerHeight, Math.random() < 0.6);
  // the breath: a stream from a mouth just beyond the top-right corner, sweeping down toward the word
  function addFlame(ft) {
    const src = [W * 1.06, -H * 0.04];
    const target = [W * lerp(0.85, 0.45, clamp01(ft / 0.6)), H * 0.62];
    const base = Math.atan2(target[1] - src[1], target[0] - src[0]);
    const a = base + rnd(-0.12, 0.12), sp = Math.hypot(W, H) * rnd(1.5, 2.0);
    parts.push({ k: 0, x: src[0], y: src[1], vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, age: 0, life: rnd(0.6, 0.95), r: rnd(0.014, 0.026) * Math.max(W, H) });
  }

  // ---------- sound (ElevenLabs sound effects), scheduled on the intro's clock ----------
  // Browsers refuse audio until the visitor touches, clicks or presses a key. The intro starts anyway;
  // the first such gesture during it unlocks the audio context and the cues join the picture in sync.
  const CUES = [['ambience', 0, 0.55], ['wing', PASS0, 0.9], ['roar', 1.5, 0.4], ['breath', FIRE0, 0.8], ['ignite', IGNITE + 0.05, 0.45], ['impact', SLAM - 0.02, 0.9], ['wildfire', WILD - 0.05, 0.8]];
  const raw = Object.fromEntries(CUES.map(([n]) => [n, fetch(`assets/audio/${n}.mp3`).then(r => r.ok ? r.arrayBuffer() : null).catch(() => null)]));
  let ac = null, master = null, scheduled = false;
  function scheduleCues() {
    if (scheduled || !ac || ac.state !== 'running' || done) return;
    scheduled = true;
    const elapsed = started ? (performance.now() - tStart) / 1000 : 0; // join the picture where it is
    const base = ac.currentTime;
    for (const [name, at, vol] of CUES) {
      raw[name].then(b => b && ac.decodeAudioData(b)).then(buf => {
        if (!buf || fadingOut) return;
        const now = ac.currentTime, offset = Math.max(0, elapsed + (now - base) - at);
        if (offset >= buf.duration) return;
        const src = ac.createBufferSource(), g = ac.createGain();
        src.buffer = buf; g.gain.value = vol;
        src.connect(g); g.connect(master);
        src.start(now + Math.max(0, at - elapsed - (now - base)), offset);
      }).catch(() => {});
    }
  }
  function startAudio() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try { ac = new AC(); } catch (e) { return; }
    master = ac.createGain(); master.connect(ac.destination);
    ac.addEventListener('statechange', scheduleCues);
    if (ac.state === 'running') scheduleCues();
    else ac.resume().catch(() => {});
  }
  // any gesture turns the sound on; nothing skips the intro
  const unlock = () => { if (ac && !scheduled) ac.resume().then(scheduleCues).catch(() => {}); };
  for (const ev of ['pointerdown', 'touchstart', 'keydown']) addEventListener(ev, unlock, { passive: true });
  const dropUnlock = () => { for (const ev of ['pointerdown', 'touchstart', 'keydown']) removeEventListener(ev, unlock); };
  let fadingOut = false;
  function fadeAudio(seconds) {
    if (!ac || fadingOut) return;
    fadingOut = true;
    master.gain.setTargetAtTime(0, ac.currentTime, seconds / 3);
    setTimeout(() => { try { ac.close(); } catch (e) {} }, seconds * 1000 + 300);
  }

  // ---------- loop ----------
  let started = false, tStart = 0, lastNow = null, lit = false, slammed = false, wild = false, done = false;
  let slamAt = null, wordC = [0, 0], glyph = null;
  function start() {
    if (started || done) return;
    started = true; tStart = performance.now();
    root.classList.add('playing');
    startAudio();
    setTimeout(finish, (END + 2) * 1000); // never get stuck
    armWatchdog(END + 3.5);
  }
  function frame(...a) { try { frameBody(...a); } catch (e) { console.error(e); bail(); } }
  function frameBody(now) {
    if (done) return;
    if (lastNow === null) lastNow = now;
    const dt = Math.min((now - lastNow) / 1000, 0.05);
    if (perf && started) perf.push(Math.round(now - lastNow));
    lastNow = now;
    const t = started ? (now - tStart) / 1000 : 0; // the scene idles (smoke, embers) until Enter

    const s = passState(t);
    // gust: the passing wing pushes air along its path, strongest right as it goes over
    const gust = Math.sin(Math.PI * s.u) * (s.u > 0 && s.u < 1 ? 1 : 0);
    // a heavy downbeat shakes the frame for a moment, and so does the slam
    const st = slamAt === null ? 99 : t - slamAt;
    const shake = Math.max(0, 1 - Math.abs(s.u - 0.5) / 0.12) * 5 + Math.max(0, 1 - st / 0.4) * 10;
    const sx = (Math.random() - 0.5) * shake, sy = (Math.random() - 0.5) * shake;
    word.style.transform = shake > 0.3 ? `translate(${sx * 0.6}px, calc(-50% + ${sy * 0.6}px))` : '';

    ctx.setTransform(dpr, 0, 0, dpr, dpr * sx, dpr * sy);
    // night sky to a horizon lit by distant fires
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#030206'); sky.addColorStop(0.55, '#09050f'); sky.addColorStop(0.82, '#170a28'); sky.addColorStop(1, '#260c3a');
    ctx.fillStyle = sky; ctx.fillRect(-10, -10, W + 20, H + 20);
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(clouds, -((now / 1000) % 4) * 14 - 10, 0, W + 64 * 2, H); // the smoke drifts left
    // three fires on the horizon: blue left, purple middle, red right
    for (const [fx, c, a] of [[0.12, BLU, 0.42], [0.5, PUR, 0.5], [0.88, RED, 0.46]]) {
      const hz = ctx.createRadialGradient(W * fx, H * 1.08, 0, W * fx, H * 1.08, W * 0.5);
      hz.addColorStop(0, `rgba(${c},${a})`); hz.addColorStop(0.55, `rgba(${c},${a * 0.3})`); hz.addColorStop(1, `rgba(${c},0)`);
      ctx.fillStyle = hz; ctx.fillRect(-10, -10, W + 20, H + 20);
    }
    ctx.globalCompositeOperation = 'source-over';

    // embers behind the wing
    ctx.globalCompositeOperation = 'lighter';
    for (let i = parts.length - 1; i >= 0; i--) {
      const q = parts[i];
      if (q.k !== 1) continue;
      q.age += dt;
      if (q.age > q.life || q.y < -20 || q.x > W + 40) { parts[i] = parts[parts.length - 1]; parts.pop(); continue; }
      q.vx += gust * 900 * dt * (0.4 + q.r / 4); q.vx *= Math.pow(0.5, dt); q.vy -= gust * 120 * dt;
      q.x += q.vx * dt; q.y += q.vy * dt;
      const f = q.age / q.life, fl = 0.6 + 0.4 * Math.sin(q.ph + t * 9);
      ctx.globalAlpha = Math.min(1, f * 6) * (1 - f) * fl;
      ctx.drawImage(EMBERS[q.c], q.x - q.r * 3, q.y - q.r * 3, q.r * 6, q.r * 6);
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    if (Math.random() < dt * 22) addEmber(rnd(0, W), H + 10, Math.random() < 0.5);

    // the wing (with a faint trailing copy for motion), then the darkness it brings
    silhouette(ctx, t - 0.03, 0.35);
    silhouette(ctx, t);
    if (gust > 0) { ctx.fillStyle = `rgba(0,0,0,${gust * 0.45})`; ctx.fillRect(-10, -10, W + 20, H + 20); }

    // fire from off screen: flames push in from the right and their light floods the scene
    const ft = t - FIRE0;
    if (ft > 0) {
      const I = ft < 0.25 ? smooth(ft / 0.25) : Math.max(0, 1 - (ft - 0.25) / 1.2);
      if (ft < 0.6) for (let k = 0; k < dt * 420; k++) addFlame(ft);
      ctx.globalCompositeOperation = 'lighter';
      const fl = ctx.createRadialGradient(W * 0.85, H * 0.15, 0, W * 0.85, H * 0.15, W * 1.0);
      fl.addColorStop(0, `rgba(255,70,110,${0.3 * I})`); fl.addColorStop(0.45, `rgba(150,40,240,${0.18 * I})`); fl.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = fl; ctx.fillRect(-10, -10, W + 20, H + 20);
      const drag = Math.pow(0.25, dt);
      for (let i = parts.length - 1; i >= 0; i--) {
        const q = parts[i];
        if (q.k !== 0) continue;
        q.age += dt;
        if (q.age > q.life) { parts[i] = parts[parts.length - 1]; parts.pop(); continue; }
        q.vx *= drag; q.vy = q.vy * drag - 120 * dt;
        q.x += q.vx * dt; q.y += q.vy * dt;
        const f = q.age / q.life, sp = Math.hypot(q.vx, q.vy);
        // stretch each puff along its motion: streaks while fast, round billows as it slows
        const r = q.r * (0.7 + f * 2.2), stretch = 1 + Math.min(4, sp / (q.r * 12));
        ctx.globalAlpha = (1 - f) * (f < 0.1 ? f * 10 : 1) * 0.26;
        ctx.setTransform(dpr, 0, 0, dpr, dpr * (q.x + sx), dpr * (q.y + sy));
        ctx.rotate(Math.atan2(q.vy, q.vx));
        ctx.drawImage(FIRE[Math.min(9, (f * 10) | 0)], -r * stretch, -r, r * 2 * stretch, r * 2);
      }
      ctx.setTransform(dpr, 0, 0, dpr, dpr * sx, dpr * sy);
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    }
    if (!lit && t > IGNITE) { lit = true; word.classList.add('lit'); }
    if (!slammed && t > SLAM) {
      slammed = true; slamAt = t; word.classList.add('slam');
      const r = word.querySelector('.intro-stack').getBoundingClientRect();
      wordC = [r.left + r.width / 2, r.top + r.height / 2];
      burst(wordC[0], wordC[1]);
      ringDebris();
    }
    if (slamAt !== null) drawSlam(t - slamAt, dt);
    if (!wild && t > WILD) { wild = true; word.classList.add('wild'); if (!glyph) glyph = sampleGlyphs(); }
    if (wild) drawWild(t - WILD, dt);

    if (started && t > END) finish(true);
    requestAnimationFrame(frame);
  }

  // ---------- the slam: an organic blast, no clean shapes ----------
  // Hundreds of soft energy and smoke puffs are thrown out along the ground. Each direction gets its own
  // speed from a smooth random function around the circle, so the front is ragged and billowing;
  // heavy drag makes the cloud roll out and stall the way a real blast front does.
  const FLAT = 0.42; // the blast spreads along the ground, seen from slightly above
  const SMOKE = sprite('34,14,52', 0.45);
  const lobes = Array.from({ length: 5 }, (_, i) => ({ f: i + 2, p: rnd(0, 6.28), a: rnd(0.08, 0.22) / (i + 1) }));
  const front = th => 1 + lobes.reduce((s, l) => s + l.a * Math.sin(l.f * th + l.p), 0); // ragged front, ~0.6..1.4
  function ringDebris() { // called at the slam: build the blast
    const S = Math.max(W, H);
    for (let i = 0; i < 320; i++) { // glowing energy puffs
      const th = rnd(0, Math.PI * 2), v = S * rnd(0.75, 1.25) * front(th) * (Math.random() < 0.25 ? rnd(0.35, 0.7) : 1);
      parts.push({ k: 6, x: wordC[0] + rnd(-20, 20), y: wordC[1] + rnd(-8, 8), vx: Math.cos(th) * v, vy: Math.sin(th) * v * FLAT, age: 0, life: rnd(0.7, 1.5), r: S * rnd(0.012, 0.03), g: rnd(1.6, 3.2), c: tri(Math.random()), sp: rnd(-2, 2) });
    }
    for (let i = 0; i < 110; i++) { // dark rolling smoke behind the front, for depth
      const th = rnd(0, Math.PI * 2), v = S * rnd(0.45, 0.85) * front(th);
      parts.push({ k: 7, x: wordC[0], y: wordC[1], vx: Math.cos(th) * v, vy: Math.sin(th) * v * FLAT, age: 0, life: rnd(1.2, 2.1), r: S * rnd(0.03, 0.06), g: rnd(1.4, 2.2) });
    }
    for (let i = 0; i < 120; i++) { // fast embers riding the front
      const th = rnd(0, Math.PI * 2), v = S * rnd(0.9, 1.5) * front(th);
      parts.push({ k: 3, x: wordC[0], y: wordC[1], vx: Math.cos(th) * v, vy: Math.sin(th) * v * FLAT, age: 0, life: rnd(0.6, 1.2), r: rnd(1.2, 2.8), c: (Math.random() * 3) | 0, ring: true });
    }
  }
  const puffImg = new Map(); // tinted soft sprites, cached per rounded color
  function puff(c) {
    const key = c.map(v => (v / 16) | 0).join(',');
    if (!puffImg.has(key)) puffImg.set(key, sprite(c.map(v => v | 0).join(','), 0.38));
    return puffImg.get(key);
  }
  function drawSlam(a, dt) {
    const [cx, cy] = wordC;
    const pdrag = Math.pow(0.03, dt), sdrag = Math.pow(0.12, dt);
    // smoke first, with normal blending, so the glow sits on top of it
    for (let i = parts.length - 1; i >= 0; i--) {
      const q = parts[i];
      if (q.k !== 7) continue;
      q.age += dt;
      if (q.age > q.life) { parts[i] = parts[parts.length - 1]; parts.pop(); continue; }
      q.vx *= sdrag; q.vy = q.vy * sdrag - 18 * dt;
      q.x += q.vx * dt; q.y += q.vy * dt;
      const f = q.age / q.life, r = q.r * (1 + f * q.g);
      ctx.globalAlpha = Math.sin(Math.PI * Math.min(1, f * 1.3)) * 0.5;
      ctx.drawImage(SMOKE, q.x - r, q.y - r * FLAT * 1.6, r * 2, r * 2 * FLAT * 1.6);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'lighter';
    // soft bloom from the impact point
    const flash = Math.max(0, 1 - a / 0.35);
    if (flash > 0) {
      const fg = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H) * 0.7);
      fg.addColorStop(0, `rgba(176,38,255,${0.55 * flash})`); fg.addColorStop(0.4, `rgba(255,45,61,${0.16 * flash})`); fg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = fg; ctx.fillRect(-10, -10, W + 20, H + 20);
    }
    // the energy puffs: decelerate, swell, swirl a little and fade
    for (let i = parts.length - 1; i >= 0; i--) {
      const q = parts[i];
      if (q.k !== 6) continue;
      q.age += dt;
      if (q.age > q.life) { parts[i] = parts[parts.length - 1]; parts.pop(); continue; }
      q.vx *= pdrag; q.vy *= pdrag;
      const sw = q.sp * 40 * dt; q.vx += -q.vy * sw * 0.02; q.vy += q.vx * sw * 0.02 * FLAT; // a little curl
      q.x += q.vx * dt; q.y += q.vy * dt - 14 * dt;
      const f = q.age / q.life, r = q.r * (1 + f * q.g);
      ctx.globalAlpha = Math.pow(1 - f, 1.6) * 0.42;
      ctx.drawImage(puff(q.c), q.x - r, q.y - r * 0.7, r * 2, r * 1.4);
    }
    ctx.globalAlpha = 1;
    const drag = Math.pow(0.08, dt), ringDrag = Math.pow(0.35, dt);
    for (let i = parts.length - 1; i >= 0; i--) {
      const q = parts[i];
      if (q.k !== 3) continue;
      q.age += dt;
      if (q.age > q.life) { parts[i] = parts[parts.length - 1]; parts.pop(); continue; }
      if (q.ring) { q.vx *= ringDrag; q.vy *= ringDrag; } else { q.vx *= drag; q.vy = q.vy * drag + 220 * dt; }
      q.x += q.vx * dt; q.y += q.vy * dt;
      const f = q.age / q.life, sp = Math.hypot(q.vx, q.vy), len = 1 + Math.min(6, sp / 120);
      ctx.globalAlpha = 1 - f;
      ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(Math.atan2(q.vy, q.vx));
      ctx.drawImage(EMBERS[q.c], -q.r * 3 * len, -q.r * 3, q.r * 6 * len, q.r * 6);
      ctx.restore();
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  }

  // ---------- wildfire: green flames rising from the letters themselves ----------
  // Render the wordmark into an offscreen canvas at its on-screen size and keep the filled pixels
  // (and especially the top edges) as flame emitters.
  // Sampled once while the sky is still quiet (it costs a canvas readback), at 1/3 resolution.
  // The ghost layer has the final position: the lit layers only animate transform/opacity.
  function sampleGlyphs() {
    const b = word.querySelector('b.ghost'), rc = b.getBoundingClientRect(), cs = getComputedStyle(b);
    const S = 3, w = Math.ceil(rc.width / S), h = Math.ceil(rc.height / S);
    if (!w || !h) return null;
    const oc = document.createElement('canvas'); oc.width = w; oc.height = h;
    const g = oc.getContext('2d', { willReadFrequently: true });
    g.scale(1 / S, 1 / S);
    g.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    if ('letterSpacing' in g) g.letterSpacing = cs.letterSpacing;
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff';
    g.fillText(b.textContent, rc.width / 2 + parseFloat(cs.letterSpacing || 0) / 2, rc.height / 2 + parseFloat(cs.fontSize) * 0.04);
    const d = g.getImageData(0, 0, w, h).data, all = [], top = [];
    const on = (x, y) => y >= 0 && d[(y * w + x) * 4 + 3] > 120;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!on(x, y)) continue;
      const p = [rc.left + x * S, rc.top + y * S];
      all.push(p);
      if (!on(x, y - 2)) top.push(p);
    }
    return all.length ? { all, top, cx: rc.left + rc.width / 2, cy: rc.top + rc.height / 2, w: rc.width, h: rc.height } : null;
  }
  // as soon as the display font is ready, outside any busy moment
  (document.fonts && document.fonts.load ? document.fonts.load('700 100px "Chakra Petch"') : Promise.resolve())
    .then(() => { if (!done && !wild) glyph = sampleGlyphs(); }).catch(() => {});
  function drawWild(a, dt) {
    if (!glyph) return;
    const I = smooth(Math.min(1, a / 0.6)); // ignites over ~0.6 s (the CSS climbs the letters in step)
    ctx.globalCompositeOperation = 'lighter';
    // green light washes over the scene around the word
    const gl = ctx.createRadialGradient(glyph.cx, glyph.cy, 0, glyph.cx, glyph.cy, glyph.w * 0.9);
    const fl = 0.85 + 0.15 * Math.sin(a * 23) * Math.sin(a * 7.3);
    gl.addColorStop(0, `rgba(40,255,110,${0.22 * I * fl})`); gl.addColorStop(0.5, `rgba(0,190,90,${0.09 * I * fl})`); gl.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gl; ctx.fillRect(-10, -10, W + 20, H + 20);
    // emit: mostly from the letters' top edges, some from inside, climbing as the fire spreads
    const rate = 900 * I * dt;
    const minY = glyph.cy + glyph.h * 0.5 - glyph.h * Math.min(1, a / 0.6) * 1.1; // spreads bottom-up
    for (let k = 0; k < rate; k++) {
      const src = Math.random() < 0.72 ? glyph.top : glyph.all;
      const p = src[(Math.random() * src.length) | 0];
      if (p[1] < minY) continue;
      parts.push({ k: 4, x: p[0] + rnd(-2, 2), y: p[1], vx: rnd(-14, 14), vy: rnd(-120, -40), age: 0, life: rnd(0.35, 0.85), r: rnd(3, 7), ph: rnd(0, 6.28) });
    }
    for (let i = parts.length - 1; i >= 0; i--) {
      const q = parts[i];
      if (q.k !== 4) continue;
      q.age += dt;
      if (q.age > q.life) { parts[i] = parts[parts.length - 1]; parts.pop(); continue; }
      q.vy -= 260 * dt; // flames accelerate upward
      q.vx += Math.sin(q.ph + q.age * 14) * 60 * dt; // and lick sideways
      q.x += q.vx * dt; q.y += q.vy * dt;
      const f = q.age / q.life, r = q.r * (1 + f * 1.8), st = 1.6 + f;
      ctx.globalAlpha = (f < 0.15 ? f / 0.15 : 1) * (1 - f) * 0.55;
      ctx.drawImage(WILDF[Math.min(9, (f * 10) | 0)], q.x - r, q.y - r * st, r * 2, r * 2 * st); // tall, flame-shaped
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  }

  function finish(natural) {
    if (done) return;
    done = true;
    dropUnlock();
    fadeAudio(natural === true ? 1.6 : 0.5); // let the fire's tail ring out when the intro ends by itself
    word.classList.add('lit', 'slam'); word.style.transform = '';
    root.classList.add('out');
    document.documentElement.classList.remove('intro-on');
    signalDone();
    root.addEventListener('transitionend', () => root.remove(), { once: true });
    setTimeout(() => root.remove(), 900);
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) finish(); });
  // ?introfreeze=1.2 renders the intro frozen at that time (for checking the drawing)
  if (freeze >= 0) {
    started = true; tStart = 0; root.classList.add('playing');
    buildDragon();
    const realRAF = requestAnimationFrame;
    window.requestAnimationFrame = () => 0;
    const s0 = performance.now(); let nf = 0, worst = 0;
    const slow = [];
    for (let ms = 0; ms <= freeze * 1000; ms += 1000 / 60) { const a = performance.now(); frame(ms); const c = performance.now() - a; worst = Math.max(worst, c); if (c > 8) slow.push((ms / 1000).toFixed(2) + 's:' + c.toFixed(0)); nf++; }
    window.__introPerf = { frames: nf, avgMs: (performance.now() - s0) / nf, worstMs: worst, particles: parts.length, slow: slow.join(' ') };
    window.requestAnimationFrame = realRAF;
    signalDone();
    return;
  }
  { const b0 = performance.now(); buildDragon(); window.__dragonBuildMs = Math.round(performance.now() - b0); } // before the first frame
  // Every visit opens on the wordmark and an Enter button: the click is the gesture browsers want
  // before they play sound, so the intro always starts with its audio. ?intro=1 skips the wait (tests).
  const enter = root.querySelector('.intro-enter');
  const go = () => { if (started) return; root.classList.remove('gate'); start(); };
  if (!enter || /[?&]intro=1/.test(location.search)) start();
  else {
    root.classList.add('gate');
    enter.addEventListener('click', go);
    addEventListener('keydown', function onKey(e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault(); removeEventListener('keydown', onKey); go();
    });
    requestAnimationFrame(() => enter.focus({ preventScroll: true }));
  }
  requestAnimationFrame(frame);
})(); } catch (e) { console.error(e); bail(); }
})();
