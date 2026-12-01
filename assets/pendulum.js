// Hero cart-pole: energy swing-up, then a full-state feedback catch (poles at -5).
// Two ways to play: 'auto' (the controller balances, the slider sets where the cart should go) and
// 'manual' (no controller: the slider drives the cart and the visitor keeps the rod up, against the clock).
// theta = 0 upright, positive = leaning right. Cart acceleration is the input.
(() => {
  const canvas = document.getElementById('sim');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const modeEl = document.getElementById('sim-mode');
  const readEl = document.getElementById('sim-read');
  const slider = document.getElementById('sim-slider'), capEl = document.getElementById('sim-cap');
  const modeBtns = document.querySelectorAll('.sim-modes button');
  let play = 'auto', xt = 0, run = 0, best = 0, fellAt = null;
  try { best = parseFloat(localStorage.getItem('sim-best')) || 0; } catch (e) {}
  const CAP = {
    auto: 'The controller keeps the rod up. Slide the bar to send the cart somewhere, or drag the rod and let go.',
    manual: 'No controller now. Move the cart with the bar and keep the rod standing as long as you can.',
  };
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const L = 0.5, g = 9.81, k = 3 / (2 * L), kg = k * g, RAIL = 0.9, AMAX = 9, DT = 0.002;
  const P = 5, k1 = -(P ** 4) / kg, k2 = -4 * (P ** 3) / kg;
  const K = [k1, k2, (k1 - kg - 6 * P * P) / k, (k2 - 4 * P) / k];
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  let s = { x: 0, v: 0, th: Math.PI - 0.02, w: 0 };
  let mode = 'swing', stableFor = 0, drag = null, trail = [];

  function control() {
    if (play === 'manual') return clamp(70 * (xt - s.x) - 16 * s.v, -AMAX * 1.6, AMAX * 1.6); // the bar drags the cart
    if (mode === 'stab') return -(K[0] * (s.x - xt) + K[1] * s.v + K[2] * wrap(s.th) + K[3] * s.w);
    const E = 0.5 * s.w * s.w / k + g * (Math.cos(s.th) - 1);
    let a = clamp(14 * E * s.w * Math.cos(s.th), -AMAX, AMAX) - 6 * (s.x - xt) - 3 * s.v;
    if (Math.abs(s.w) < 0.05 && Math.abs(E + 2 * g) < 0.05) a = 3;
    return a;
  }

  function step(dt) {
    if (play === 'manual') { stepManual(dt); return; }
    if (mode === 'swing' && Math.abs(wrap(s.th)) < 0.3 && Math.abs(s.w) < 3) mode = 'stab';
    if (mode === 'stab' && Math.abs(wrap(s.th)) > 0.8) mode = 'swing';
    let a = drag ? 0 : clamp(control(), -AMAX * 1.5, AMAX * 1.5);
    const thdd = k * (g * Math.sin(s.th) - a * Math.cos(s.th));
    s.v += a * dt; s.x += s.v * dt;
    if (Math.abs(s.x) > RAIL) { s.x = Math.sign(s.x) * RAIL; s.v = 0; }
    s.w += thdd * dt; s.w *= 0.9996; s.th += s.w * dt;
  }

  // manual play runs at half speed so a person can react; the run ends when the rod passes 60 degrees
  const SLOW = 0.5;
  function stepManual(dt) {
    if (fellAt !== null) return;
    dt *= SLOW;
    const a = control();
    const thdd = k * (g * Math.sin(s.th) - a * Math.cos(s.th));
    s.v += a * dt; s.x += s.v * dt;
    if (Math.abs(s.x) > RAIL) { s.x = Math.sign(s.x) * RAIL; s.v = 0; }
    s.w += thdd * dt; s.th += s.w * dt;
    run += dt / SLOW;
    if (Math.abs(wrap(s.th)) > Math.PI / 3) {
      fellAt = performance.now();
      if (run > best) { best = run; try { localStorage.setItem('sim-best', best.toFixed(2)); } catch (e) {} }
    }
  }
  function resetManual() { s = { x: xt, v: 0, th: (Math.random() < 0.5 ? -1 : 1) * 0.03, w: 0 }; run = 0; fellAt = null; trail = []; }
  function setPlay(p) {
    if (p === play) return;
    play = p; drag = null;
    modeBtns.forEach(b => b.setAttribute('aria-checked', String(b.dataset.play === p)));
    canvas.closest('.sim').classList.toggle('manual', p === 'manual');
    if (capEl) capEl.textContent = CAP[p];
    if (p === 'manual') resetManual(); else { mode = Math.abs(wrap(s.th)) < 0.3 ? 'stab' : 'swing'; stableFor = 0; }
  }
  modeBtns.forEach(b => b.addEventListener('click', () => setPlay(b.dataset.play)));
  if (slider) slider.addEventListener('input', () => {
    xt = parseFloat(slider.value);
    // after a fall, touching the bar starts the next run (short pause so the fall can be seen)
    if (play === 'manual' && fellAt !== null && performance.now() - fellAt > 600) resetManual();
  });

  // a calm, stable rod gets a gentle nudge now and then so the demo never goes idle
  function autoNudge(dt) {
    if (mode === 'stab' && Math.abs(wrap(s.th)) < 0.02) stableFor += dt; else stableFor = 0;
    if (play === 'manual') return;
    if (stableFor > 7) { s.w += (Math.random() < 0.5 ? -1 : 1) * (2.5 + Math.random() * 3.5); stableFor = 0; }
  }

  let W = 0, H = 0, dpr = 1, scale = 1, cx = 0, cy = 0;
  function resize() {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = r.width; H = r.height;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    scale = Math.min(W / (2 * RAIL + 0.5), H / 1.6);
    cx = W / 2; cy = H * 0.58;
  }
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

  function draw() {
    const accent = css('--accent'), line = css('--line'), text = css('--text'), muted = css('--faint'), surface = css('--surface-2');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    // grid
    ctx.strokeStyle = line; ctx.globalAlpha = 0.45; ctx.lineWidth = 1;
    const step = scale * 0.1;
    for (let x = cx % step; x < W; x += step) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = cy % step; y < H; y += step) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
    ctx.globalAlpha = 1;

    // rail with ticks
    const rx0 = cx - RAIL * scale - 14, rx1 = cx + RAIL * scale + 14;
    ctx.fillStyle = surface; ctx.strokeStyle = line;
    roundRect(rx0, cy - 4, rx1 - rx0, 8, 4); ctx.fill(); ctx.stroke();
    ctx.fillStyle = muted; ctx.font = '600 10px "Chakra Petch", sans-serif'; ctx.textAlign = 'center';
    for (let m = -RAIL; m <= RAIL + 1e-6; m += 0.3) {
      const x = cx + m * scale;
      ctx.fillRect(x - 0.5, cy + 10, 1, 6);
      const lbl = Math.abs(m) < 1e-6 ? '0' : (m > 0 ? '+' : '−') + Math.abs(m).toFixed(1);
      ctx.fillText(lbl, x, cy + 30);
    }

    const px = cx + s.x * scale, py = cy;
    const tipX = px + Math.sin(s.th) * L * 2 * scale * 0.55, tipY = py - Math.cos(s.th) * L * 2 * scale * 0.55;

    // trail of the tip
    trail.push([tipX, tipY]); if (trail.length > 70) trail.shift();
    for (let i = 1; i < trail.length; i++) {
      ctx.strokeStyle = accent; ctx.globalAlpha = (i / trail.length) * 0.5; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(trail[i - 1][0], trail[i - 1][1]); ctx.lineTo(trail[i][0], trail[i][1]); ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // upright target marker
    ctx.setLineDash([3, 5]); ctx.strokeStyle = muted; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px, py - L * 2 * scale * 0.55 - 14); ctx.stroke(); ctx.setLineDash([]);

    // rod
    const grad = ctx.createLinearGradient(px, py, tipX, tipY);
    // no white on the rod: blue at the pivot, neon purple, red at the tip
    grad.addColorStop(0, css('--accent-2')); grad.addColorStop(0.5, '#b026ff'); grad.addColorStop(1, accent);
    ctx.strokeStyle = grad; ctx.lineWidth = 7; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(tipX, tipY); ctx.stroke();
    ctx.fillStyle = accent; ctx.shadowColor = accent; ctx.shadowBlur = 18;
    ctx.beginPath(); ctx.arc(tipX, tipY, 9, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0;

    // cart
    const cw = 0.26 * scale, ch = 0.12 * scale;
    ctx.fillStyle = surface; ctx.strokeStyle = text; ctx.lineWidth = 1.5;
    roundRect(px - cw / 2, py - ch / 2, cw, ch, 6); ctx.fill(); ctx.stroke();
    ctx.fillStyle = text;
    ctx.beginPath(); ctx.arc(px, py, 5, 0, Math.PI * 2); ctx.fill();

    const up = mode === 'stab';
    if (play === 'manual') {
      modeEl.textContent = fellAt !== null ? 'FELL' : 'YOU DRIVE';
      modeEl.classList.toggle('ok', fellAt === null);
      // the clock, centred near the top
      ctx.textAlign = 'center';
      ctx.fillStyle = fellAt !== null ? accent : text;
      ctx.font = '700 34px "Chakra Petch", sans-serif';
      ctx.fillText(run.toFixed(1) + ' s', cx, 74);
      ctx.font = '500 12px "Chakra Petch", sans-serif'; ctx.fillStyle = muted;
      ctx.fillText(fellAt !== null ? 'Fell. Move the bar to try again' : (best ? 'best ' + best.toFixed(1) + ' s' : 'keep it up'), cx, 94);
    } else {
      modeEl.textContent = drag ? 'MANUAL' : up ? 'STABILIZE' : 'SWING-UP';
      modeEl.classList.toggle('ok', up && !drag);
    }
    // where the bar wants the cart
    const tx = cx + xt * scale;
    ctx.fillStyle = css('--accent-3'); ctx.globalAlpha = 0.9;
    ctx.beginPath(); ctx.moveTo(tx, cy + 6); ctx.lineTo(tx - 6, cy + 15); ctx.lineTo(tx + 6, cy + 15); ctx.closePath(); ctx.fill();
    ctx.globalAlpha = 1;
    readEl.innerHTML = `x&nbsp;&nbsp;${fmt(s.x)} m<br>θ&nbsp;&nbsp;${fmt(wrap(s.th) * 180 / Math.PI, 1)}°<br>ω&nbsp;&nbsp;${fmt(s.w)} rad/s`;
  }
  const fmt = (v, d = 2) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d);
  function roundRect(x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  // drag the tip to grab the rod, release to fling it
  const toLocal = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  canvas.addEventListener('pointerdown', e => {
    if (e.button !== 0 || play === 'manual') return;
    canvas.setPointerCapture(e.pointerId);
    drag = { last: performance.now() };
    moveTo(toLocal(e));
  });
  canvas.addEventListener('pointermove', e => { if (drag) moveTo(toLocal(e)); });
  const release = () => {
    if (!drag) return;
    if (performance.now() - drag.last > 80) s.w = 0; // held still before letting go: no stale fling
    drag = null; mode = Math.abs(wrap(s.th)) < 0.3 ? 'stab' : 'swing';
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('lostpointercapture', release);
  function moveTo([mx, my]) {
    const px = cx + s.x * scale;
    const th = Math.atan2(mx - px, cy - my);
    const now = performance.now(), dt = Math.max((now - drag.last) / 1000, 1e-3);
    s.w = clamp(wrap(th - s.th) / dt, -14, 14) * 0.6;
    s.th = th; s.v = 0; drag.last = now; stableFor = 0;
  }

  let last = performance.now(), visible = true;
  new IntersectionObserver(([en]) => { visible = en.isIntersecting; }).observe(canvas);
  function frame(now) {
    const dt = Math.min((now - last) / 1000, 0.05); last = now;
    if (visible && !document.documentElement.classList.contains('intro-on')) {
      // the controller always runs; reduced motion only drops the idle nudges and starts upright
      if (!drag) for (let t = 0; t < dt; t += DT) step(DT);
      if (!drag && !reduce) autoNudge(dt);
      draw();
    }
    requestAnimationFrame(frame);
  }
  if (reduce) { s = { x: 0, v: 0, th: 0, w: 0 }; mode = 'stab'; }
  resize(); new ResizeObserver(resize).observe(canvas);
  requestAnimationFrame(frame);
})();
