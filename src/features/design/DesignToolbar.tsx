import { useState } from "react";
import { ArrowUpRight, Monitor, ArrowCounterClockwise as RotateCcw, DeviceMobile as Smartphone, DeviceTablet as Tablet, type Icon as LucideIcon } from "@phosphor-icons/react";
import { frameWidthOf, useDesign, type Device } from "@/features/design/store";
import { useDesignText } from "@/features/design/strings";

// Title-bar controls shown while the Design section is active.
export function DesignToolbar() {
  const T = useDesignText();
  const view = useDesign((s) => s.view);
  const setView = useDesign((s) => s.setView);
  const device = useDesign((s) => s.frames.find((f) => f.id === s.activeFrameId)?.device ?? "desktop");
  const setDevice = useDesign((s) => s.setDevice);
  const activeFrame = useDesign((s) => s.frames.find((f) => f.id === s.activeFrameId));
  const [previewW, setPreviewW] = useState<number | null>(null);
  const shownW = previewW ?? (activeFrame ? frameWidthOf(activeFrame) : 1200);
  const commitPreview = () => {
    if (previewW !== null && activeFrame) useDesign.getState().setFrameWidth(activeFrame.id, previewW);
    setPreviewW(null);
  };

  const seg = (id: "canvas" | "code", label: string) => (
    <button
      onClick={() => setView(id)}
      aria-pressed={view === id}
      className={
        "h-8 rounded-lg px-3.5 text-[14px] font-medium transition-colors " +
        (view === id ? "bg-white/[0.08] text-ink-50" : "text-ink-400 hover:text-ink-100")
      }
    >
      {label}
    </button>
  );

  const dev = (id: Device, Icon: LucideIcon, label: string) => (
    <button
      key={id}
      title={label}
      aria-label={label}
      aria-pressed={device === id}
      onClick={() => setDevice(id)}
      className={
        "flex size-8 items-center justify-center rounded-lg transition-colors " +
        (device === id ? "bg-white/[0.09] text-ink-50" : "text-ink-400 hover:bg-white/[0.05] hover:text-ink-100")
      }
    >
      <Icon size={16} />
    </button>
  );

  return (
    <div className="flex items-center gap-3" onDoubleClick={(e) => e.stopPropagation()}>
      <div className="flex items-center gap-0.5">
        {seg("canvas", T.canvas)}
        {seg("code", T.code)}
      </div>
      <div className="h-5 w-px bg-line-strong" />
      <div className="flex items-center gap-0.5">
        {dev("desktop", Monitor, T.desktop)}
        {dev("tablet", Tablet, T.tablet)}
        {dev("mobile", Smartphone, T.mobile)}
      </div>
      <div className="h-5 w-px bg-line-strong" />
      <div className="flex items-center gap-1.5" title={T.frameWidth}>
        <input
          type="range"
          min={240}
          max={1600}
          step={2}
          value={Math.min(1600, shownW)}
          aria-label={T.frameWidth}
          onChange={(e) => setPreviewW(Number(e.target.value))}
          onPointerUp={commitPreview}
          onBlur={commitPreview}
          className="w-24 accent-[#6ea8ff]"
        />
        <input
          key={`${activeFrame?.id ?? ""}:${activeFrame?.width ?? ""}`}
          type="number"
          min={240}
          max={2560}
          defaultValue={shownW}
          aria-label={T.frameWidth}
          onBlur={(e) => {
            const n = Number(e.target.value);
            if (activeFrame && Number.isFinite(n)) useDesign.getState().setFrameWidth(activeFrame.id, n);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
          }}
          className="h-8 w-16 rounded-lg bg-white/[0.05] px-2 text-center font-mono text-[12px] tabular-nums text-ink-100 outline-none focus:bg-white/[0.09]"
        />
        {activeFrame?.width && (
          <button
            title={T.frameWidth}
            aria-label={T.clear}
            onClick={() => useDesign.getState().setFrameWidth(activeFrame.id, null)}
            className="flex size-8 items-center justify-center rounded-lg text-ink-400 transition-colors hover:bg-white/[0.06] hover:text-ink-100"
          >
            <RotateCcw size={14} />
          </button>
        )}
      </div>
    </div>
  );
}

export function CreateInProjectButton() {
  const T = useDesignText();
  const hasDesign = useDesign((s) => s.frames.some((f) => f.html.trim().length > 0));
  return (
    <button
      disabled={!hasDesign}
      onClick={() => useDesign.getState().setCreateDialog(true)}
      onDoubleClick={(e) => e.stopPropagation()}
      className="mr-2 flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-[14px] font-medium text-canvas transition-[filter] hover:brightness-110 disabled:opacity-40"
    >
      <ArrowUpRight size={15} />
      {T.createInProject}
    </button>
  );
}
