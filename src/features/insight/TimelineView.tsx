import { useMemo, useState } from "react";
import { agentTimeline, countActions, type ActionKind } from "@/lib/agentTimeline";
import { costOf, formatCost, loadPrices } from "@/lib/pricing";
import { useAi } from "@/stores/ai";
import { useChanges } from "@/stores/changes";
import { useI18n } from "@/i18n";
import { isRuLike } from "@/i18n/ruLike";

const DOT: Record<ActionKind, string> = { write: "bg-amber-300", command: "bg-sky-300", web: "bg-violet-300", read: "bg-ink-600", other: "bg-ink-600" };

/** Что агент сделал в текущем чате, с расходами и отменой правок ответа. */
export function TimelineView() {
  const { lang } = useI18n();
  const ru = isRuLike(lang);
  const messages = useAi((s) => s.messages);
  const changes = useChanges((s) => s.byRequest);
  const undo = useChanges((s) => s.undo);
  const [note, setNote] = useState<string | null>(null);
  const actions = useMemo(() => agentTimeline(messages), [messages]);
  const counts = useMemo(() => countActions(actions), [actions]);
  const total = useMemo(() => {
    const prices = loadPrices();
    return messages.reduce((sum, m) => (m.usage && m.priceKey && prices[m.priceKey] ? sum + costOf(m.usage, prices[m.priceKey]) : sum), 0);
  }, [messages]);

  if (!actions.length) {
    return <div className="px-5 py-10 text-center text-[12px] leading-5 text-ink-500">{ru ? "В этом чате агент ещё ничего не делал." : "The agent has not done anything in this chat yet."}</div>;
  }

  const groups = [...new Set(actions.map((a) => a.messageId))].reverse();
  return (
    <div className="px-3 pt-3 pb-3">
      <p className="text-[11px] text-ink-500">
        {ru ? `Правок: ${counts.write} · команд: ${counts.command} · чтений: ${counts.read}` : `Edits: ${counts.write} · commands: ${counts.command} · reads: ${counts.read}`}
        {total > 0 ? ` · ${formatCost(total)}` : ""}
      </p>
      {note && <p role="status" className="mt-1.5 text-[11px] text-red-300">{note}</p>}
      {groups.map((id) => (
        <div key={id} className="mt-3 border-t border-line pt-2">
          {changes[id] && (
            <div className="mb-1 text-[11px]">
              <button onClick={() => void undo(id).then((err) => setNote(err))} className="aide-underline text-ink-200">
                {ru ? `Отменить правки этого ответа (${changes[id].paths.length})` : `Undo this answer's edits (${changes[id].paths.length})`}
              </button>
            </div>
          )}
          {actions
            .filter((a) => a.messageId === id)
            .map((a, n) => (
              <div key={n} className="flex items-baseline gap-2 py-0.5" title={`${a.tool}: ${a.target}`}>
                <span className={"size-1.5 shrink-0 self-center rounded-full " + DOT[a.kind]} />
                <span className="shrink-0 text-[10.5px] text-ink-500">{a.tool}</span>
                <span className={"min-w-0 flex-1 truncate font-mono text-[10.5px] " + (a.status === "error" || a.status === "denied" ? "text-red-300" : "text-ink-200")}>{a.target}</span>
              </div>
            ))}
        </div>
      ))}
    </div>
  );
}
