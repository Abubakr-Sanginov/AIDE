import { create } from "zustand";
import { goalPrompt, MAX_GOAL_TURNS, parseCheck, verdictOf, VERIFIER_SYSTEM, verifierPrompt } from "@/lib/goal";
import { askModel } from "@/api/oneShot";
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

const GOAL_KEY = "aide.goal.v1";

function loadGoal(): Pick<GoalState, "goal" | "turn" | "anchor"> | null {
  try {
    const raw = JSON.parse(localStorage.getItem(GOAL_KEY) ?? "null") as { goal?: unknown; turn?: unknown; anchor?: unknown } | null;
    if (raw && typeof raw.goal === "string" && raw.goal) {
      return { goal: raw.goal, turn: typeof raw.turn === "number" ? raw.turn : 1, anchor: typeof raw.anchor === "string" ? raw.anchor : null };
    }
  } catch {
    /* storage unavailable */
  }
  return null;
}

function saveGoal(): void {
  try {
    const s = useGoal.getState();
    if (!s.goal) localStorage.removeItem(GOAL_KEY);
    else localStorage.setItem(GOAL_KEY, JSON.stringify({ goal: s.goal, turn: s.turn, anchor: s.anchor }));
  } catch {
    /* storage unavailable */
  }
}

export const useGoal = create<GoalState>(() => ({ goal: null, turn: 0, anchor: null, note: null, ...(loadGoal() ?? {}) }));

export function clearGoal(note: string | null = null): void {
  useGoal.setState({ goal: null, turn: 0, anchor: null, note });
  saveGoal();
}

function sendTurn(goal: string, turn: number, remark = ""): void {
  const before = useAi.getState().messages.length;
  useGoal.setState({ goal, turn, note: null });
  // Files the user is attaching to their next message stay with it, not with an automatic step.
  saveGoal();
  const held = turn > 1 ? useAi.getState().attachments : [];
  if (held.length > 0) useAi.setState({ attachments: [] });
  void useAi.getState().send(wrapCommand("goal", goal, goalPrompt(goal, turn) + (remark ? `

Проверяющий не согласился, что цель достигнута: ${remark}` : "")));
  if (held.length > 0) useAi.setState({ attachments: held });
  // send() adds the request and the answer at once, or nothing when it cannot start (no model, no sign-in).
  queueMicrotask(() => {
    const messages = useAi.getState().messages;
    if (messages.length <= before) return clearGoal("Цель не запущена: проверьте провайдера и модель");
    if (turn === 1) {
      useGoal.setState({ anchor: messages[before]?.id ?? null });
      saveGoal();
    }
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
    if (verdict === "blocked") return clearGoal("Цель остановлена: агенту нужен ваш ответ");
    const next = (remark: string) => {
      // A short pause lets a message the user queued go first.
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
      const current = useGoal.getState();
      const ai = useAi.getState();
      if (!current.goal || ai.streaming) return;
      if (ai.mode !== "agent") return clearGoal("Цель остановлена: режим чата изменён");
      if (current.turn >= MAX_GOAL_TURNS) return clearGoal(`Цель не достигнута за ${MAX_GOAL_TURNS} шагов`);
      sendTurn(current.goal, current.turn + 1, remark);
      }, 500);
    };
    if (verdict !== "met") return next("");
    // The agent says the goal is met: a separate request, with the tool results, has to agree.
    const checked = useGoal.getState().turn;
    void askModel(VERIFIER_SYSTEM, verifierPrompt(goal, answer.content, answer.tools ?? [])).then((reply) => {
      const current = useGoal.getState();
      if (current.goal !== goal || current.turn !== checked) return; // dropped or replaced meanwhile
      const check = parseCheck(reply ?? "");
      if (check.ok === false) next(check.reason);
      else clearGoal(check.ok ? "Цель достигнута, проверка подтвердила" : "Агент сообщил, что цель достигнута; отдельная проверка не получилась");
    });
  });
  return () => {
    window.clearTimeout(timer);
    unsubscribe();
  };
}
