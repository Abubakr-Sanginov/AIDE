import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Brain, CircleHelp } from "lucide-react";
import { useI18n } from "@/i18n";
import { isRuLike } from "@/i18n/ruLike";
import { useAi } from "@/stores/ai";
import type { Effort } from "@/api/ai";

const STOPS: Effort[] = ["low", "medium", "high", "max"];
const LABELS = { auto: "Auto", low: "Low", medium: "Medium", high: "High", max: "Max" } as const;
const CELL = 4; // pixel grid of the sparkles

/** Pixel sparkles in the filled part of the track, denser towards the thumb; more of them the higher the level. */
function Sparks({ strength }: { strength: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx || !strength || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const ratio = window.devicePixelRatio || 1;
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    el.width = width * ratio;
    el.height = height * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

    const columns = Math.floor((width * strength) / CELL);
    const rows = Math.floor(height / CELL);
    const cells = Array.from({ length: Math.round(columns * rows * strength * 0.45) }, () => ({
      x: Math.floor(columns * (1 - Math.random() ** 2)),
      y: Math.floor(Math.random() * rows),
      phase: Math.random() * Math.PI * 2,
      rate: 3 + Math.random() * 5,
    }));
    let frame = 0;
    const draw = (now: number) => {
      ctx.clearRect(0, 0, width, height);
      for (const c of cells) {
        const glow = Math.sin((now / 1000) * c.rate + c.phase);
        if (glow < 0) continue;
        ctx.globalAlpha = glow * (0.25 + 0.7 * (c.x / Math.max(1, columns)));
        ctx.fillStyle = glow > 0.85 ? "#ffffff" : "#cbb7ff";
        ctx.fillRect(c.x * CELL + 1, c.y * CELL + 1, CELL - 1.5, CELL - 1.5);
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      ctx.clearRect(0, 0, width, height);
    };
  }, [strength]);

  return <canvas ref={canvas} aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" />;
}

/** The effort button of the composer and its «Thinking» popover. */
export function EffortPicker() {
  const { lang } = useI18n();
  const ru = isRuLike(lang);
  const effort = useAi((s) => s.effort);
  const setEffort = useAi((s) => s.setEffort);
  const [open, setOpen] = useState(false);
  const [shift, setShift] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  // "auto" (nothing is sent) rests the thumb at Medium with an empty track.
  const index = effort === "auto" ? 1 : STOPS.indexOf(effort);
  const strength = effort === "auto" ? 0 : index / (STOPS.length - 1);
  const title = ru ? "Глубина размышлений" : "Thinking effort";
  const reset = ru
    ? "Сколько модели думать над ответом. Нажмите, чтобы вернуть Auto: решает сама модель."
    : "How long the model thinks. Click to go back to Auto, where the model decides.";

  // Right-aligned to the button, pushed back inside the window when the panel is narrow.
  useLayoutEffect(() => {
    if (!open) return setShift(0);
    const left = popover.current?.getBoundingClientRect().left ?? 8;
    if (left < 8) setShift(8 - left);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  return (
    <div ref={root} className="relative shrink-0">
      <button
        type="button"
        title={title}
        aria-label={`${title}: ${LABELS[effort]}`}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="composer-chip"
        data-level={effort}
      >
        <Brain key={effort} size={14} className="effort-icon" />
        <span key={`${effort}-label`} className="effort-word">{LABELS[effort]}</span>
      </button>
      {open && (
        <div ref={popover} role="dialog" aria-label={title} className="effort-popover" data-level={effort} style={{ translate: `${shift}px 0` }}>
          <div className="flex items-center gap-1.5 text-[13px] font-semibold text-ink-100">
            Thinking
            <span key={effort} className="effort-word effort-value">{LABELS[effort]}</span>
            <button type="button" title={reset} aria-label={reset} onClick={() => setEffort("auto")} className="ml-auto text-ink-500 hover:text-ink-100">
              <CircleHelp size={13} />
            </button>
          </div>
          <div className="mt-3 flex justify-between text-[11px] text-ink-400">
            <span>Faster</span>
            <span>Smarter</span>
          </div>
          <div className="effort-track">
            <div className="effort-fill" style={{ width: effort === "auto" ? 0 : `calc(${strength * 100}% + ${(1 - strength) * 20}px)` }} />
            {STOPS.map((stop, i) => (
              <span key={stop} aria-hidden className="effort-dot" style={{ left: `calc(${(i / 3) * 100}% + ${10 - (i / 3) * 20}px)` }} />
            ))}
            <div className="absolute inset-0 overflow-hidden rounded-[7px]">
              <Sparks strength={strength} />
            </div>
            <input
              type="range"
              min={0}
              max={STOPS.length - 1}
              step={1}
              value={index}
              autoFocus
              aria-label={title}
              aria-valuetext={LABELS[effort]}
              onChange={(e) => setEffort(STOPS[Number(e.target.value)])}
              onPointerUp={() => effort === "auto" && setEffort(STOPS[index])}
              className="effort-range"
            />
          </div>
        </div>
      )}
    </div>
  );
}
