// Cinematic backdrop: a folded ribbon of fine dust in perspective, a cool haze behind it, soft light shafts and a vignette.
// One fixed full-page canvas under all content (z-index -1); sections with opaque backgrounds simply cover it.
// The dust flows along the ribbon, leans toward the cursor (attraction, a little swirl, brighter specks) and shifts in
// parallax with it; without a pointer it drifts on its own. ~40 fps, paused while the tab is hidden, one still frame
// when reduced motion is requested.

const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const gaussian = () => Math.sqrt(-2 * Math.log(Math.max(Math.random(), 1e-6))) * Math.cos(2 * Math.PI * Math.random());
// Density along the ribbon: thick clouds and thin passages.
const density = (a) => 0.5 + 0.5 * Math.sin(a * 4.1 + 1.0) * Math.sin(a * 1.7 + 0.4) + 0.15;

export function initDust() {
  const rays = document.createElement("div");
  rays.id = "dust-rays";
  rays.setAttribute("aria-hidden", "true");
  const canvas = document.createElement("canvas");
  canvas.id = "dust";
  canvas.setAttribute("aria-hidden", "true");
  document.body.prepend(canvas);
  document.body.prepend(rays);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  let w = 0, h = 0, dpr = 1, parts = [], haze = null, raf = 0, last = 0;
  // Pointer: raw target, smoothed position, and how strongly it currently acts (fades out when it stops or leaves).
  const ptr = { tx: 0, ty: 0, x: 0, y: 0, power: 0, seen: -1e9, on: false };
  window.addEventListener("pointermove", (e) => {
    ptr.tx = e.clientX; ptr.ty = e.clientY; ptr.seen = performance.now();
    if (!ptr.on) { ptr.x = ptr.tx; ptr.y = ptr.ty; ptr.on = true; }
  }, { passive: true });
  document.addEventListener("pointerleave", () => { ptr.seen = -1e9; });

  const build = () => {
    const n = Math.round(Math.min(16000, Math.max(5000, (w * h) / 95)));
    parts = [];
    while (parts.length < n) {
      const a = (Math.random() * 2 - 1) * 1.1;
      if (Math.random() > density(a)) continue;
      const cloud = Math.random() < 0.22; // wide, faint, larger specks: the soft body of the ribbon
      parts.push({
        a,
        b: gaussian() * (cloud ? 1.5 : 0.62),
        c: Math.random() * 2 - 1,
        s: cloud ? 1.1 + Math.random() * 1.5 : 0.45 + Math.random() * 1.0,
        o: cloud ? 0.05 + Math.random() * 0.12 : 0.2 + Math.random() * 0.75,
        p: Math.random() * Math.PI * 2,
        v: 0.85 + Math.random() * 0.3,
      });
    }
  };

  const makeHaze = () => {
    haze = document.createElement("canvas");
    haze.width = Math.max(2, Math.round(w / 2));
    haze.height = Math.max(2, Math.round(h / 2));
    const g = haze.getContext("2d");
    const blob = (x, y, r, a) => {
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `rgba(150,165,182,${a})`);
      gr.addColorStop(1, "rgba(150,165,182,0)");
      g.fillStyle = gr;
      g.fillRect(0, 0, haze.width, haze.height);
    };
    const W = haze.width, H = haze.height;
    blob(W * 0.18, H * 0.58, W * 0.38, 0.1);
    blob(W * 0.5, H * 0.78, W * 0.42, 0.075);
    blob(W * 0.85, H * 0.42, W * 0.4, 0.1);
  };

  const D = 5.2; // camera distance
  const draw = (now) => {
    const t = now / 1000;
    // Smooth the pointer; the effect is strong while it moves and fades two seconds after it stops.
    const idle = now - ptr.seen > 2000;
    ptr.power += ((idle ? 0 : 1) - ptr.power) * 0.06;
    ptr.x += (ptr.tx - ptr.x) * 0.14;
    ptr.y += (ptr.ty - ptr.y) * 0.14;
    // With no pointer the "attractor" wanders by itself so the field never looks frozen.
    const wx = w * (0.5 + 0.32 * Math.sin(t * 0.23)), wy = h * (0.55 + 0.2 * Math.sin(t * 0.31 + 1));
    const ax = ptr.on ? ptr.x * ptr.power + wx * (1 - ptr.power) : wx;
    const ay = ptr.on ? ptr.y * ptr.power + wy * (1 - ptr.power) : wy;
    const pw = 0.35 + 0.65 * ptr.power;
    const mx = (ax / w - 0.5) * 2, my = (ay / h - 0.5) * 2;
    const R = Math.min(w, h) * 0.3, R2 = R * R;
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, w, h);
    if (haze) {
      ctx.globalAlpha = 0.9 + 0.1 * Math.sin(t * 0.3);
      ctx.drawImage(haze, Math.sin(t * 0.12) * 14, Math.cos(t * 0.1) * 8, w, h);
      ctx.globalAlpha = 1;
    }
    ctx.globalCompositeOperation = "lighter";
    const F = Math.min(w, h * 1.35) * 1.22;
    const cx = w / 2, cy = h * 0.5;
    for (const q of parts) {
      const a = ((q.a + 1.1 + t * 0.022 * q.v) % 2.2) - 1.1; // the dust slowly flows along the ribbon
      // `a` runs across the screen (±1 = its edges at the focal plane). The centre line of the ribbon sags in the
      // middle and climbs toward the top right, like the dust wave in the reference; two slow waves keep it alive.
      const k0 = F / D;
      const Y = 0.78 - 0.535 * a * a - 0.125 * a; // screen height of the centre line, 0 = top, 1 = bottom
      const y0 = (0.5 - Y) * h / k0 + Math.sin(a * 3 + t * 0.55) * 0.2 + Math.sin(a * 7.5 - t * 0.38) * 0.07;
      const z0 = 0.95 * Math.sin(a * 2.1 + 0.7 + Math.sin(t * 0.22) * 0.5) + 0.4 * Math.cos(a * 4.4 - t * 0.3);
      const x = (a * (w / 2)) / k0;
      const y = y0 + q.b * 0.4 + Math.sin(a * 9 + q.b * 2.4 + t * 0.9) * 0.06;
      const z = z0 + q.c * 1.1 + q.b * 0.5;
      const k = F / (D + z);
      const near = Math.min(1.4, 5.2 / (D + z));
      // Parallax: near specks move more than far ones as the pointer moves across the screen.
      let sx = cx + x * k - mx * 22 * near * pw;
      let sy = cy - y * k - my * 12 * near * pw - scrollY * 0.22 * near; // the ribbon drifts up as the page scrolls
      // Lean toward the pointer, with a slight swirl, and light up the specks it touches.
      let glow = 1;
      const dx = ax - sx, dy = ay - sy, d2 = dx * dx + dy * dy;
      if (d2 < R2) {
        const d = Math.sqrt(d2) + 0.001, f = (1 - d / R) ** 2;
        sx += dx * f * 0.38 * pw - (dy / d) * f * 16 * pw;
        sy += dy * f * 0.38 * pw + (dx / d) * f * 16 * pw;
        glow = 1 + f * 1.8 * pw;
      }
      if (sx < -4 || sx > w + 4 || sy < -4 || sy > h + 4) continue;
      const size = q.s * near * 1.15;
      const fall = 1 - Math.min(1, Math.abs(q.b) / 2.4) * 0.6;
      const tw = 0.65 + 0.35 * Math.sin(q.p + t * 1.6);
      const al = Math.min(1, q.o * near * fall * tw * glow);
      ctx.fillStyle = `rgba(222,230,240,${al.toFixed(3)})`;
      ctx.fillRect(sx, sy, size, size);
    }
  };

  const resize = () => {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    build();
    makeHaze();
    draw(performance.now());
  };
  const loop = (now) => {
    raf = requestAnimationFrame(loop);
    if (document.hidden || now - last < 24) return;
    last = now;
    draw(now);
  };
  window.addEventListener("resize", resize);
  resize();
  if (!reduce) raf = requestAnimationFrame(loop);
  return () => cancelAnimationFrame(raf);
}
