import { Target, X } from "@phosphor-icons/react";
import { clearGoal, useGoal } from "@/features/chat/goal";
import { MAX_GOAL_TURNS } from "@/lib/goal";

/** The active goal above the input, or why the last one ended. */
export function GoalBar({ ru }: { ru: boolean }) {
  const { goal, turn, note } = useGoal();
  if (!goal && !note) return null;
  const label = ru ? "Убрать цель" : "Drop the goal";
  return (
    <div role="status" className="mb-2 flex items-center gap-2 rounded-2xl border border-line-strong bg-raised px-3 py-1.5 text-[12.5px] text-ink-300">
      <Target size={13} className="shrink-0 text-teal-200" />
      <span className="min-w-0 flex-1 truncate" title={goal ?? note ?? ""}>
        {goal ? `${ru ? "Цель" : "Goal"} ${turn}/${MAX_GOAL_TURNS}: ${goal}` : note}
      </span>
      <button type="button" onClick={() => clearGoal()} title={label} aria-label={label} className="shrink-0 rounded p-0.5 text-ink-500 hover:text-ink-100">
        <X size={13} />
      </button>
    </div>
  );
}
