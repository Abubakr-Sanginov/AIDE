import { useMemo, useState } from "react";
import { Check, X } from "@phosphor-icons/react";
import { prettyHtml } from "@/features/design/dom";
import { lineDiff } from "@/features/design/designTools";
import { useDesign } from "@/features/design/store";
import { useDesignText } from "@/features/design/strings";

const MAX_LINES = 500;

/** Diff review for a pending AI edit: what would change, accept or reject. */
export function ReviewPanel() {
  const T = useDesignText();
  const pending = useDesign((s) => s.pendingReview);
  const frames = useDesign((s) => s.frames);
  const activeFrameId = useDesign((s) => s.activeFrameId);
  const [picked, setPicked] = useState<string | null>(null);

  const targets = useMemo(() => {
    if (!pending) return [] as { id: string; name: string; oldHtml: string; newHtml: string }[];
    if (pending.kind === "frames" && pending.frames) {
      return pending.frames
        .map((f) => ({ id: f.id, name: f.name, oldHtml: frames.find((x) => x.id === f.id)?.html ?? "", newHtml: f.html }))
        .filter((t) => t.oldHtml !== t.newHtml);
    }
    if (pending.kind === "single" && pending.frameId && pending.html !== undefined) {
      const f = frames.find((x) => x.id === pending.frameId);
      return f ? [{ id: f.id, name: f.name, oldHtml: f.html, newHtml: pending.html }] : [];
    }
    const active = frames.find((f) => f.id === activeFrameId) ?? frames[0];
    return active && pending.html !== undefined ? [{ id: active.id, name: active.name, oldHtml: active.html, newHtml: pending.html }] : [];
  }, [pending, frames, activeFrameId]);

  const target = targets.find((t) => t.id === picked) ?? targets[0];
  const diff = useMemo(
    () => (target ? lineDiff(prettyHtml(target.oldHtml), prettyHtml(target.newHtml || "<p></p>")) : []),
    [target],
  );

  if (!pending || !target) return null;
  const shown = diff.slice(0, MAX_LINES);

  return (
    <div className="aide-fade-in absolute bottom-24 left-1/2 z-30 flex max-h-[48%] w-[min(880px,94%)] -translate-x-1/2 flex-col rounded-2xl border border-line-strong bg-overlay shadow-2xl shadow-black/60">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
        <span className="text-[13px] font-medium text-ink-50">{T.reviewTitle}</span>
        {targets.length > 1 && (
          <span className="flex flex-wrap items-center gap-1">
            {targets.map((t) => (
              <button
                key={t.id}
                onClick={() => setPicked(t.id)}
                className={
                  "h-6 rounded-md px-2 text-[12px] transition-colors " +
                  (t.id === target.id ? "bg-white/[0.12] text-ink-50" : "text-ink-400 hover:bg-white/[0.05] hover:text-ink-100")
                }
              >
                {t.name}
              </button>
            ))}
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          <button
            onClick={() => useDesign.getState().setReviewEdits(false)}
            className="h-7 rounded-lg px-2 text-[12px] text-ink-400 transition-colors hover:bg-white/[0.06] hover:text-ink-100"
            title={T.reviewEdits}
          >
            {T.reviewEdits}: on
          </button>
          <button
            onClick={() => useDesign.getState().rejectPending()}
            className="inline-flex h-7 items-center gap-1 rounded-lg bg-white/[0.07] px-2.5 text-[12.5px] text-ink-100 transition-colors hover:bg-white/[0.12]"
          >
            <X size={13} />
            {T.rejectAll}
          </button>
          <button
            onClick={() => useDesign.getState().acceptPending()}
            className="inline-flex h-7 items-center gap-1 rounded-lg bg-accent px-2.5 text-[12.5px] font-medium text-canvas transition-[filter] hover:brightness-110"
          >
            <Check size={13} />
            {T.acceptAll}
          </button>
        </span>
      </div>
      <div className="aide-scroll min-h-0 flex-1 overflow-auto px-3 py-2 font-mono text-[12px] leading-5">
        {shown.map((l, i) => (
          <div
            key={i}
            className={
              "whitespace-pre-wrap break-all rounded px-1 " +
              (l.type === "add" ? "bg-emerald-400/10 text-emerald-200" : l.type === "del" ? "bg-red-400/10 text-red-200" : "text-ink-400")
            }
          >
            {l.type === "add" ? "+ " : l.type === "del" ? "- " : "  "}
            {l.text || " "}
          </div>
        ))}
        {diff.length > MAX_LINES && <div className="px-1 py-1 text-ink-500">… ({diff.length - MAX_LINES} more)</div>}
      </div>
    </div>
  );
}
