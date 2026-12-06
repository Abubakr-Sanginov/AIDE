// "Rewind to here": the chat and the files go back to the moment before a question.

export interface RewindMessage {
  id: string;
  role: "user" | "assistant";
  tools?: { tool: string; status: string }[];
}

const EDIT_TOOLS = new Set(["write_file", "create_file", "delete_file", "apply_edit"]);

export interface RewindPlan {
  /** Messages that stay. */
  keep: number;
  /** Answers whose file changes are undone, newest first. */
  undo: string[];
  /** Answers that changed files but have no checkpoint any more (app restarted, too old, too large). */
  lost: number;
}

export function rewindPlan(messages: readonly RewindMessage[], questionId: string, checkpoints: Record<string, { allRestorable: boolean }>, undone: Record<string, unknown>): RewindPlan | null {
  const at = messages.findIndex((m) => m.id === questionId);
  if (at < 0 || messages[at].role !== "user") return null;
  const undo: string[] = [];
  let lost = 0;
  for (const m of messages.slice(at).reverse()) {
    if (m.role !== "assistant" || undone[m.id]) continue;
    const saved = checkpoints[m.id];
    if (saved) {
      undo.push(m.id);
      if (!saved.allRestorable) lost++;
    } else if (m.tools?.some((t) => EDIT_TOOLS.has(t.tool) && t.status === "ok")) lost++;
  }
  return { keep: at, undo, lost };
}
