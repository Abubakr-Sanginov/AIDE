// What the remote screen sees of the chat: the last messages as plain text. No attachments, no thinking, no file
// contents; command messages show what the user typed, not the instructions of the command.
// The same snapshot carries the parts of the window the device may switch: chats of this project, recent projects
// and the current section. Text is cut to fixed lengths so one chat title cannot flood the snapshot.
import { displayText } from "./commandMessage.ts";

export interface SnapshotMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  tools?: { tool: string; status: string }[];
}

/** The window around the chat: what the phone may switch between. */
export interface SnapshotMenu {
  chat?: { id: string | null; title: string };
  chats?: { id: string; title: string; updatedAt: number }[];
  projects?: { root: string; name: string }[];
  project?: string;
  mode?: string;
  panel?: string;
  rightTab?: string;
  terminal?: boolean;
}

export const MAX_MESSAGES = 40;
export const MAX_CHARS = 6000;
export const MAX_CHATS = 40;
export const MAX_PROJECTS = 20;
const MAX_TITLE = 80;
const MAX_ROOT = 1024;
const MAX_WORD = 20;

const clipText = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

export function remoteSnapshot(
  messages: readonly SnapshotMessage[],
  streaming: boolean,
  streamingId: string | null,
  menu?: SnapshotMenu,
): string {
  const shown = messages.slice(-MAX_MESSAGES).map((m) => ({
    id: m.id,
    role: m.role,
    content: displayText(m.content).slice(0, MAX_CHARS),
    tools: (m.tools ?? []).slice(-20).map((t) => ({ tool: String(t.tool).slice(0, 60), status: String(t.status).slice(0, 20) })),
    ...(streaming && m.id === streamingId ? { pending: true } : {}),
  }));
  const snapshot: Record<string, unknown> = { messages: shown, streaming };
  if (menu) {
    snapshot.chat = { id: clipText(menu.chat?.id, MAX_TITLE) || null, title: clipText(menu.chat?.title, MAX_TITLE) };
    snapshot.chats = (menu.chats ?? []).slice(0, MAX_CHATS).map((c) => ({
      id: clipText(c.id, MAX_TITLE),
      title: clipText(c.title, MAX_TITLE),
      updatedAt: Number(c.updatedAt) || 0,
    }));
    snapshot.projects = (menu.projects ?? []).slice(0, MAX_PROJECTS).map((p) => ({
      root: clipText(p.root, MAX_ROOT),
      name: clipText(p.name, MAX_TITLE),
    }));
    snapshot.project = clipText(menu.project, MAX_ROOT);
    snapshot.mode = clipText(menu.mode, MAX_WORD);
    snapshot.panel = clipText(menu.panel, MAX_WORD);
    snapshot.rightTab = clipText(menu.rightTab, MAX_WORD);
    snapshot.terminal = !!menu.terminal;
  }
  return JSON.stringify(snapshot);
}
