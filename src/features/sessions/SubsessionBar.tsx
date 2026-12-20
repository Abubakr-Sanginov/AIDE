import { CircleNotch as Loader2, Square } from "@phosphor-icons/react";
import { useI18n } from "@/i18n";
import { isRuLike } from "@/i18n/ruLike";
import { rt } from "@/i18n/tgMap";
import { stopSubsessions, useSubsessions } from "@/features/sessions/subsessions";

/** Shown while helpers started by the agent are working: what they are, and one button to stop them. */
export function SubsessionBar() {
  const { lang } = useI18n();
  const ru = isRuLike(lang);
  const subs = useSubsessions((s) => s.subs);
  const running = subs.filter((x) => x.status === "running");
  if (running.length === 0) return null;
  return (
    <div role="status" className="mb-1.5 flex items-center gap-2 rounded-lg border border-line bg-white/[0.035] px-3 py-1.5 text-[12.5px] text-ink-300">
      <Loader2 size={13} className="shrink-0 animate-spin" />
      <span className="min-w-0 flex-1 truncate">
        {ru ? rt("Подсессии") : "Subsessions"} ({running.length}): {running.map((x) => x.title).join(", ")}
      </span>
      <button className="flex shrink-0 items-center gap-1 text-ink-400 hover:text-ink-50" onClick={stopSubsessions}>
        <Square size={11} />
        {ru ? rt("Остановить") : "Stop"}
      </button>
    </div>
  );
}
