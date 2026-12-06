// What the remote screen sees of the chat: the last messages as plain text. No attachments, no thinking, no file
// contents; command messages show what the user typed, not the instructions of the command.
import { displayText } from "./commandMessage.ts";

export interface SnapshotMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  tools?: { tool: string; status: string }[];
}

export const MAX_MESSAGES = 40;
export const MAX_CHARS = 6000;

export function remoteSnapshot(messages: readonly SnapshotMessage[], streaming: boolean, streamingId: string | null): string {
  const shown = messages.slice(-MAX_MESSAGES).map((m) => ({
    id: m.id,
    role: m.role,
    content: displayText(m.content).slice(0, MAX_CHARS),
    tools: (m.tools ?? []).slice(-20).map((t) => ({ tool: String(t.tool).slice(0, 60), status: String(t.status).slice(0, 20) })),
    ...(streaming && m.id === streamingId ? { pending: true } : {}),
  }));
  return JSON.stringify({ messages: shown, streaming });
}
