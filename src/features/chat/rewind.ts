import { rewindPlan, type RewindPlan } from "@/lib/rewind";
import { persistMessages, useAi } from "@/stores/ai";
import { useChanges } from "@/stores/changes";

export function planFor(questionId: string): RewindPlan | null {
  const changes = useChanges.getState();
  return rewindPlan(useAi.getState().messages, questionId, changes.byRequest, changes.undone);
}

/** Undoes the files first; the chat is cut only when that succeeded, so that nothing is lost on an error. */
export async function rewindTo(questionId: string): Promise<string | null> {
  if (useAi.getState().streaming) return "streaming";
  const plan = planFor(questionId);
  if (!plan) return null;
  for (const id of plan.undo) {
    const error = await useChanges.getState().undo(id);
    if (error) return error;
  }
  const messages = useAi.getState().messages.slice(0, plan.keep);
  useAi.setState({ messages, error: null });
  persistMessages(messages);
  return null;
}
