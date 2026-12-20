import { useEffect, useRef } from "react";
import { motionEnabled } from "@/lib/motion";

// The signature backdrop of empty screens: a folded ribbon of fine dust in perspective over a cool haze, drawn on a
// canvas at ~40 fps. The dust flows along the ribbon, leans toward the pointer (attraction, a little swirl, brighter
// specks) and shifts in parallax with it; without a pointer it drifts on its own. Paused while the window is hidden;
// a single still frame when reduced motion is requested.

interface Particle {
  a: number; // position across the field, ±1 = the edges at the focal plane
  b: number; // offset across the ribbon (roughly gaussian)
  c: number; // depth spread
  s: number; // size
  o: number; // base opacity
  p: number; // twinkle phase
  v: number; // flow speed factor
}

const D = 5.2; // camera distance

function gaussian(): number {
  return Math.sqrt(-2 * Math.log(Math.max(Math.random(), 1e-6))) * Math.cos(2 * Math.PI * Math.random());
}

// Thick clouds and thin passages along the ribbon.
const density = (a: number) => 0.5 + 0.5 * Math.sin(a * 4.1 + 1.0) * Math.sin(a * 1.7 + 0.4) + 0.15;

export function DustField({ className = "", density: amount = 1, fps = 40 }: { className?: string; density?: number; fps?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const reduce = !motionEnabled();
    const frameGap = 1000 / fps - 2;
    let w = 0;
    let h = 0;
    let parts: Particle[] = [];
    let haze: HTMLCanvasElement | null = null;
    let raf = 0;
    let last = 0;
    // Pointer (canvas coordinates): raw target, smoothed position and how strongly it acts right now.
    const ptr = { tx: 0, ty: 0, x: 0, y: 0, power: 0, seen: -1e9, on: false };
    const onMove = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      ptr.tx = e.clientX - r.left;
      ptr.ty = e.clientY - r.top;
      ptr.seen = performance.now();
      if (!ptr.on) {
        ptr.x = ptr.tx;
        ptr.y = ptr.ty;
        ptr.on = true;
      }
    };
    const onLeave = () => {
      ptr.seen = -1e9;
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("pointerleave", onLeave);

    const build = () => {
      const n = Math.round(Math.min(9000, Math.max(2500, (w * h) / 110)) * amount);
      parts = [];
      while (parts.length < n) {
        const a = (Math.random() * 2 - 1) * 1.1;
        if (Math.random() > density(a)) continue;
        const cloud = Math.random() < 0.22;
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
      const c = document.createElement("canvas");
      c.width = Math.max(2, Math.round(w / 2));
      c.height = Math.max(2, Math.round(h / 2));
      const g = c.getContext("2d");
      if (!g) return;
      const blob = (x: number, y: number, r: number, al: number) => {
        const gr = g.createRadialGradient(x, y, 0, x, y, r);
        gr.addColorStop(0, `rgba(150,165,182,${al})`);
        gr.addColorStop(1, "rgba(150,165,182,0)");
        g.fillStyle = gr;
        g.fillRect(0, 0, c.width, c.height);
      };
      blob(c.width * 0.18, c.height * 0.58, c.width * 0.38, 0.1);
      blob(c.width * 0.5, c.height * 0.78, c.width * 0.42, 0.075);
      blob(c.width * 0.85, c.height * 0.42, c.width * 0.4, 0.1);
      haze = c;
    };

    const draw = (now: number) => {
      const t = now / 1000;
      const idle = now - ptr.seen > 2000;
      ptr.power += ((idle ? 0 : 1) - ptr.power) * 0.06;
      ptr.x += (ptr.tx - ptr.x) * 0.14;
      ptr.y += (ptr.ty - ptr.y) * 0.14;
      const wx = w * (0.5 + 0.32 * Math.sin(t * 0.23));
      const wy = h * (0.55 + 0.2 * Math.sin(t * 0.31 + 1));
      const ax = ptr.on ? ptr.x * ptr.power + wx * (1 - ptr.power) : wx;
      const ay = ptr.on ? ptr.y * ptr.power + wy * (1 - ptr.power) : wy;
      const pw = 0.35 + 0.65 * ptr.power;
      const mx = (ax / w - 0.5) * 2;
      const my = (ay / h - 0.5) * 2;
      const R = Math.min(w, h) * 0.3;
      const R2 = R * R;
      ctx.globalCompositeOperation = "source-over";
      ctx.clearRect(0, 0, w, h);
      if (haze) {
        ctx.globalAlpha = 0.9 + 0.1 * Math.sin(t * 0.3);
        ctx.drawImage(haze, Math.sin(t * 0.12) * 10, Math.cos(t * 0.1) * 6, w, h);
        ctx.globalAlpha = 1;
      }
      ctx.globalCompositeOperation = "lighter";
      const F = Math.min(w, h * 1.35) * 1.22;
      const k0 = F / D;
      const cx = w / 2;
      const cy = h * 0.5;
      for (const q of parts) {
        const a = ((q.a + 1.1 + t * 0.022 * q.v) % 2.2) - 1.1; // the dust slowly flows along the ribbon
        const Y = 0.78 - 0.535 * a * a - 0.125 * a; // screen height of the ribbon's centre line (0 = top)
        const y0 = ((0.5 - Y) * h) / k0 + Math.sin(a * 3 + t * 0.55) * 0.2 + Math.sin(a * 7.5 - t * 0.38) * 0.07;
        const z0 = 0.95 * Math.sin(a * 2.1 + 0.7 + Math.sin(t * 0.22) * 0.5) + 0.4 * Math.cos(a * 4.4 - t * 0.3);
        const x = (a * (w / 2)) / k0;
        const y = y0 + q.b * 0.4 + Math.sin(a * 9 + q.b * 2.4 + t * 0.9) * 0.06;
        const z = z0 + q.c * 1.1 + q.b * 0.5;
        const k = F / (D + z);
        const near = Math.min(1.4, 5.2 / (D + z));
        let sx = cx + x * k - mx * 22 * near * pw;
        let sy = cy - y * k - my * 12 * near * pw;
        let glow = 1;
        const dx = ax - sx;
        const dy = ay - sy;
        const d2 = dx * dx + dy * dy;
        if (d2 < R2) {
          const d = Math.sqrt(d2) + 0.001;
          const f = (1 - d / R) ** 2;
          sx += dx * f * 0.38 * pw - (dy / d) * f * 16 * pw;
          sy += dy * f * 0.38 * pw + (dx / d) * f * 16 * pw;
          glow = 1 + f * 1.8 * pw;
        }
        if (sx < -4 || sx > w + 4 || sy < -4 || sy > h + 4) continue;
        const size = q.s * near * 1.1;
        const fall = 1 - Math.min(1, Math.abs(q.b) / 2.4) * 0.6;
        const tw = 0.65 + 0.35 * Math.sin(q.p + t * 1.6);
        ctx.fillStyle = `rgba(222,230,240,${Math.min(1, q.o * near * fall * tw * glow).toFixed(3)})`;
        ctx.fillRect(sx, sy, size, size);
      }
      // A soft light under the pointer.
      if (ptr.on && ptr.power > 0.04) {
        const gr = ctx.createRadialGradient(ax, ay, 0, ax, ay, R * 1.6);
        gr.addColorStop(0, `rgba(205,218,235,${(0.1 * ptr.power).toFixed(3)})`);
        gr.addColorStop(1, "rgba(205,218,235,0)");
        ctx.fillStyle = gr;
        ctx.fillRect(ax - R * 1.6, ay - R * 1.6, R * 3.2, R * 3.2);
      }
    };

    const resize = () => {
      const r = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = Math.max(1, Math.round(r.width));
      h = Math.max(1, Math.round(r.height));
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      build();
      makeHaze();
      draw(performance.now());
    };

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden || now - last < frameGap) return;
      last = now;
      draw(now);
    };

    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();
    if (!reduce) raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerleave", onLeave);
    };
  }, [amount, fps]);

  return <canvas ref={ref} aria-hidden className={"pointer-events-none block size-full " + className} />;
}
