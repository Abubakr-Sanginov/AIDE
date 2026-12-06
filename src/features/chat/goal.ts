import { create } from "zustand";
import { goalPrompt, MAX_GOAL_TURNS, verdictOf } from "@/lib/goal";
import { wrapCommand } from "@/lib/commandMessage";
import { useAi } from "@/stores/ai";

interface GoalState {
  goal: string | null;
  turn: number;
  /** The first request of the goal: when it is gone (another chat, cleared), the goal is dropped. */
  anchor: string | null;
  /** Why the last goal ended; shown until dismissed. */
  note: string | null;
}

export const useGoal = create<GoalState>(() => ({ goal: null, turn: 0, anchor: null, note: null }));

export function clearGoal(note: string | null = null): void {
  useGoal.setState({ goal: null, turn: 0, anchor: null, note });
}

function sendTurn(goal: string, turn: number): void {
  const before = useAi.getState().messages.length;
  useGoal.setState({ goal, turn, note: null });
  // Files the user is attaching to their next message stay with it, not with an automatic step.
  const held = turn > 1 ? useAi.getState().attachments : [];
  if (held.length > 0) useAi.setState({ attachments: [] });
  void useAi.getState().send(wrapCommand("goal", goal, goalPrompt(goal, turn)));
  if (held.length > 0) useAi.setState({ attachments: held });
  // send() adds the request and the answer at once, or nothing when it cannot start (no model, no sign-in).
  queueMicrotask(() => {
    const messages = useAi.getState().messages;
    if (messages.length <= before) return clearGoal("Цель не запущена: проверьте провайдера и модель");
    if (turn === 1) useGoal.setState({ anchor: messages[before]?.id ?? null });
  });
}

export function startGoal(goal: string): void {
  useAi.getState().setMode("agent");
  useGoal.setState({ anchor: null });
  sendTurn(goal, 1);
}

/** After every finished answer: stop, or ask the agent to go on. */
export function watchGoal(): () => void {
  let timer: number | undefined;
  const unsubscribe = useAi.subscribe((s, prev) => {
    const { goal, anchor } = useGoal.getState();
    if (!goal) return;
    if (anchor && !s.messages.some((m) => m.id === anchor)) return clearGoal();
    if (!prev.streaming || s.streaming) return;
    const answer = s.messages.find((m) => m.id === prev.streamingId);
    if (!answer || answer.summary) return;
    // Only a completed answer has its duration: Stop and errors end the goal.
    if (answer.error || answer.durationMs === undefined) return clearGoal("Цель остановлена: ответ прерван");
    const verdict = verdictOf(answer.content);
    if (verdict === "met") return clearGoal("Цель достигнута");
    if (verdict === "blocked") return clearGoal("Цель остановлена: агенту нужен ваш ответ");
    // A short pause lets a message the user queued go first.
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      const current = useGoal.getState();
      const ai = useAi.getState();
      if (!current.goal || ai.streaming) return;
      if (ai.mode !== "agent") return clearGoal("Цель остановлена: режим чата изменён");
      if (current.turn >= MAX_GOAL_TURNS) return clearGoal(`Цель не достигнута за ${MAX_GOAL_TURNS} шагов`);
      sendTurn(current.goal, current.turn + 1);
    }, 500);
  });
  return () => {
    window.clearTimeout(timer);
    unsubscribe();
  };
}
