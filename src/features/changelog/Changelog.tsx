import { useEffect } from "react";
import { X } from "@phosphor-icons/react";
import { Markdown } from "@/ui/Markdown";
import { fmt } from "@/i18n/features";
import { useChangelog } from "@/features/changelog/store";
import { useChangelogText } from "@/features/changelog/strings";

// «Что нового»: один раз на новую версию, плюс открытие из палитры команд.
export function Changelog() {
  const text = useChangelogText();
  const open = useChangelog((s) => s.open);
  const version = useChangelog((s) => s.version);
  const content = useChangelog((s) => s.text);
  const loading = useChangelog((s) => s.loading);
  const error = useChangelog((s) => s.error);

  useEffect(() => {
    void useChangelog.getState().check();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") useChangelog.getState().hide();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={text.title}
      onClick={() => useChangelog.getState().hide()}
    >
      <div
        className="flex max-h-[80vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-white/10 bg-ink-950 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex h-11 shrink-0 items-center gap-2 border-b border-white/[0.07] px-4">
          <span className="text-[15px] font-semibold text-ink-50">{text.title}</span>
          {version !== "" && (
            <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[11px] text-ink-300">
              {fmt(text.version, { version })}
            </span>
          )}
          <button
            className="ml-auto flex size-7 items-center justify-center rounded-md text-ink-500 hover:bg-white/[0.06] hover:text-ink-100"
            aria-label={text.close}
            title={text.close}
            onClick={() => useChangelog.getState().hide()}
          >
            <X size={15} />
          </button>
        </div>
        <div className="aide-scroll min-h-0 flex-1 overflow-y-auto px-4 py-3 text-[13px] leading-6 text-ink-200">
          {loading ? (
            <p className="text-ink-500">{text.loading}</p>
          ) : error !== null ? (
            <p className="text-red-400">{text.error}</p>
          ) : (
            <Markdown content={content} />
          )}
        </div>
        <div className="flex shrink-0 justify-end border-t border-white/[0.07] px-4 py-2.5">
          <button
            className="rounded-lg bg-brand-300 px-3 py-1.5 text-[12.5px] font-medium text-ink-950 hover:opacity-90"
            onClick={() => useChangelog.getState().hide()}
          >
            {text.close}
          </button>
        </div>
      </div>
    </div>
  );
}
