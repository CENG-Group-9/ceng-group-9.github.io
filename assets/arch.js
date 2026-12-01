// System diagram: one simulated cart-pole drives every moving part, so the rig, the belt, the pulleys,
// the PC plots and both twins always agree. A small nudge hits the rod every few seconds and the
// controller catches it; the phone's tilt slowly moves the cart target, the way the app steers.
(() => {
  const svg = document.querySelector('.arch svg');
  if (!svg) return;
  const $ = s => svg.querySelector(s);
  const el = {
    cart: $('.cart-move'), rod: $('.rod-swing'), pulley: $('.pulley-spin'), idler: $('.idler-spin'),
    beltTop: $('.belt.top'), beltBot: $('.belt.bot'), enc: svg.querySelectorAll('.enc-cable path'),
    twin: $('.twin-move'), twinRod: $('.twin-swing'), phone: $('.phone'), pMove: $('.p-move'), pRod: $('.p-swing'),
    plotTh: $('#plot-th'), plotX: $('#plot-x'), read: $('#gui-read'), phX: $('#ph-x'), phTh: $('#ph-th'),
  };

  // model: theta = 0 upright, positive leaning right; cart acceleration is the input (same form as the hero sim)
  const L = 0.335, g = 9.81, k = 3 / (2 * L), kg = k * g, DT = 0.002, AMAX = 8, XMAX = 0.4;
  const P = 4, k1 = -(P ** 4) / kg, k2 = -4 * (P ** 3) / kg;
  const K = [k1, k2, (k1 - kg - 6 * P * P) / k, (k2 - 4 * P) / k];
  const PX_M = 450, TWIN_M = 94, PHONE_M = 62, R_PULLEY = 8;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const sign = v => (v >= 0 ? '+' : '−');

  const s = { x: 0, v: 0, th: 0.05, w: 0 };
  const fig = svg.closest('.arch');
  let effort = 0, heat = 0, load = 0, kickT = 0;
  const BLU = [79, 140, 255], PUR = [176, 38, 255], RED = [255, 45, 61];
  const mix = (a, b, u) => a.map((v, i) => Math.round(v + (b[i] - v) * u));
  const tint = u => `rgb(${(u < 0.5 ? mix(BLU, PUR, u * 2) : mix(PUR, RED, u * 2 - 1)).join(',')})`;
  let t = 0, nextKick = 1.2, xr = 0;
  const N = 128, hTh = new Array(N).fill(0), hX = new Array(N).fill(0);
  let sampleAcc = 0, readAcc = 0;

  function step(dt) {
    xr = 0.16 * Math.sin(t * 0.33);
    const a = clamp(-(K[0] * (s.x - xr) + K[1] * s.v + K[2] * s.th + K[3] * s.w), -AMAX, AMAX);
    effort = a;
    const al = kg * Math.sin(s.th) - k * a * Math.cos(s.th);
    s.v += a * dt; s.x += s.v * dt;
    if (Math.abs(s.x) > XMAX) { s.x = Math.sign(s.x) * XMAX; s.v = 0; }
    s.w += al * dt; s.th += s.w * dt;
    t += dt;
    if (t > nextKick) { s.w += (Math.random() < 0.5 ? -1 : 1) * (0.55 + Math.random() * 0.5); nextKick = t + 3 + Math.random() * 2.5; kickT = t; }
  }

  function draw() {
    const xp = s.x * PX_M, deg = s.th * 180 / Math.PI;
    el.cart.style.transform = `translateX(${xp}px)`;
    el.rod.style.transform = `rotate(${deg}deg)`;
    const spin = `rotate(${(xp / R_PULLEY) * 180 / Math.PI}deg)`;
    el.pulley.style.transform = spin; el.idler.style.transform = spin;
    el.beltTop.style.strokeDashoffset = -xp; el.beltBot.style.strokeDashoffset = xp;
    const d = `M${830 + xp} 418 C ${770 + xp * 0.6} 404, 700 300, 652 254`;
    el.enc.forEach(p => p.setAttribute('d', d));
    if (el.twin) { el.twin.style.transform = `translateX(${s.x * TWIN_M}px)`; el.twinRod.style.transform = `rotate(${deg}deg)`; }
    if (el.pMove) { el.pMove.style.transform = `translateX(${s.x * PHONE_M}px)`; el.pRod.style.transform = `rotate(${deg}deg)`; }
    if (el.phone) el.phone.style.transform = `rotate(${(xr / 0.16) * 6}deg)`;
    // colour follows the physics: calm rod glows blue, a nudge pushes it through purple to red; the motor warms with effort
    heat += (clamp(Math.abs(s.th) * 26 + Math.abs(s.w) * 1.1, 0, 1) - heat) * 0.12;
    load += (clamp(Math.abs(effort) / AMAX * 5, 0, 1) - load) * 0.15;
    if (fig) {
      fig.style.setProperty('--heat', heat.toFixed(3));
      fig.style.setProperty('--load', load.toFixed(3));
      fig.style.setProperty('--tint', tint(heat));
      fig.classList.toggle('kick', t - kickT < 0.45 && kickT > 0);
    }
  }

  function plot() {
    const pts = (h, y0, sc, lo, hi) => h.map((v, i) => `${176 + i},${clamp(y0 - v * sc, lo, hi).toFixed(1)}`).join(' ');
    el.plotTh.setAttribute('points', pts(hTh, 80, 5, 53, 110));
    el.plotX.setAttribute('points', pts(hX, 124, 80, 106, 143));
  }

  function readouts() {
    const deg = s.th * 180 / Math.PI;
    const th = `θ ${sign(deg)}${Math.abs(deg).toFixed(1)}°`, x = `x ${sign(s.x)}${Math.abs(s.x).toFixed(2)} m`;
    if (el.read) el.read.textContent = `${th}   ${x}`;
    if (el.phX) el.phX.textContent = x;
    if (el.phTh) el.phTh.textContent = th;
  }

  draw(); plot(); readouts();
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  let running = false, last = 0, raf = 0;
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    for (let left = dt; left > 1e-9; left -= DT) step(Math.min(DT, left));
    sampleAcc += dt; readAcc += dt;
    while (sampleAcc >= 1 / 40) { sampleAcc -= 1 / 40; hTh.shift(); hTh.push(s.th * 180 / Math.PI); hX.shift(); hX.push(s.x); }
    draw(); plot();
    if (readAcc > 0.12) { readAcc = 0; readouts(); }
    raf = requestAnimationFrame(frame);
  }
  const start = () => { if (running || document.hidden) return; running = true; last = performance.now(); raf = requestAnimationFrame(frame); };
  const stop = () => { running = false; cancelAnimationFrame(raf); };
  let visible = false;
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; visible ? start() : stop(); }).observe(svg);
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : visible && start()));
})();
