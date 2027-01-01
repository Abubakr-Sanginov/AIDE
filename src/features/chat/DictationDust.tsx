import { useEffect, useRef } from "react";

// Dictation animation: a mound of dust at the bottom of the composer follows the
// microphone level; when the recognized text arrives, streams of grains fly from
// the mound up to it.

interface Grain {
  from: [number, number];
  bend: [number, number];
  to: [number, number];
  born: number;
  life: number;
}

const STEP = 4; // grid of the mound, px
const GRAINS = 150;

export function DictationDust({ stream, burst }: { stream: MediaStream | null; burst: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const grains = useRef<Grain[]>([]);
  const seen = useRef(burst);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    const fresh = burst !== seen.current;
    seen.current = burst;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const width = el.clientWidth;
    const height = el.clientHeight;
    const ratio = window.devicePixelRatio || 1;
    el.width = width * ratio;
    el.height = height * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

    if (fresh) {
      const now = performance.now();
      for (let i = 0; i < GRAINS; i++) {
        const along = Math.random();
        grains.current.push({
          from: [width / 2 + (Math.random() - 0.5) * 50, height - 6 - Math.random() * 12],
          bend: [width * (0.25 + along * 0.6), height * (0.5 + Math.random() * 0.15)],
          to: [16 + along * (width - 60), 14 + Math.random() * 12],
          born: now + Math.random() * 320,
          life: 520 + Math.random() * 260,
        });
      }
    }

    let audio: AudioContext | null = null;
    let analyser: AnalyserNode | null = null;
    let samples: Uint8Array<ArrayBuffer> | null = null;
    if (stream) {
      audio = new AudioContext();
      analyser = audio.createAnalyser();
      analyser.fftSize = 512;
      audio.createMediaStreamSource(stream).connect(analyser);
      samples = new Uint8Array(analyser.fftSize);
    }

    let level = 0;
    let frame = 0;
    const draw = (now: number) => {
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = "#fff";

      if (analyser && samples) {
        analyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (const v of samples) sum += ((v - 128) / 128) ** 2;
        const loud = Math.min(1, Math.sqrt(sum / samples.length) * 6);
        level += (loud - level) * (loud > level ? 0.35 : 0.08);

        const spread = width * 0.13;
        for (let x = STEP; x < width - STEP; x += STEP) {
          const bell = Math.exp(-(((x - width / 2) / spread) ** 2));
          const top = 2 + bell * (6 + level * 34) * (0.85 + Math.random() * 0.3);
          for (let y = 0; y < top; y += STEP) {
            ctx.globalAlpha = (0.2 + 0.6 * bell) * (1 - (y / top) * 0.6) * (0.6 + Math.random() * 0.4);
            ctx.fillRect(x, height - 3 - y, 1.6, 1.6);
          }
        }
      }

      grains.current = grains.current.filter((g) => now - g.born < g.life);
      for (const g of grains.current) {
        const t = (now - g.born) / g.life;
        if (t < 0) continue;
        const ease = 1 - (1 - t) ** 3;
        const at = (k: 0 | 1, p: number) => (1 - p) ** 2 * g.from[k] + 2 * (1 - p) * p * g.bend[k] + p ** 2 * g.to[k];
        const tail = Math.max(0, ease - 0.04);
        ctx.globalAlpha = Math.min(1, (1 - t) * 2);
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(at(0, tail), at(1, tail));
        ctx.lineTo(at(0, ease), at(1, ease));
        ctx.stroke();
      }

      if (analyser || grains.current.length > 0) frame = requestAnimationFrame(draw);
      else ctx.clearRect(0, 0, width, height);
    };
    frame = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(frame);
      ctx.clearRect(0, 0, width, height);
      void audio?.close();
    };
  }, [stream, burst]);

  return <canvas ref={canvas} aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" />;
}
