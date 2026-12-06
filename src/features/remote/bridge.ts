import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import { usePermissionGate } from "@/features/chat/PermissionGate";
import { useQuestionGate } from "@/features/chat/QuestionGate";
import { remoteSnapshot } from "@/lib/remoteSnapshot";
import { useAi } from "@/stores/ai";

export interface RemoteStatus {
  running: boolean;
  tunnel: "none" | "starting" | "ready" | "missing";
  localUrl: string | null;
  remoteUrl: string | null;
  qr: { size: number; rows: string[] } | null;
  device: string | null;
  locked: boolean;
  allowFiles: boolean;
  allowTerminal: boolean;
}

export const useRemote = create<{ status: RemoteStatus | null; refresh: () => Promise<void> }>((set) => ({
  status: null,
  refresh: async () => set({ status: await invoke<RemoteStatus>("remote_status") }),
}));

/**
 * Connects the open chat with the remote screen: its messages and Stop come here, the chat goes there.
 * The backend only relays; a request to send runs the same code path as typing in this window.
 */
export function watchRemote(): () => void {
  let timer: number | undefined;
  const push = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!useRemote.getState().status?.running) return;
      const s = useAi.getState();
      void invoke("remote_push_state", { snapshot: remoteSnapshot(s.messages, s.streaming, s.streamingId) }).catch(() => {});
    }, 500);
  };
  const offs: (() => void)[] = [useAi.subscribe(push), useRemote.subscribe((s, p) => s.status?.running && !p.status?.running && push())];
  const un = [
    listen<{ text: string }>("remote-send", (e) => {
      const s = useAi.getState();
      // In "Full access" the agent runs commands without asking: a remote message would be a remote terminal.
      // That is allowed only when the terminal switch is on (and the person has seen the warning for it).
      if (s.permissionMode === "full" && !useRemote.getState().status?.allowTerminal) return;
      if (!s.streaming && typeof e.payload.text === "string") void s.send(e.payload.text);
    }),
    listen("remote-stop", () => useAi.getState().stop()),
    listen<{ requestId: string }>("remote-resolved", (e) => {
      usePermissionGate.getState().forget(e.payload.requestId);
      useQuestionGate.getState().forget(e.payload.requestId);
    }),
  ];
  void useRemote.getState().refresh().catch(() => {});
  return () => {
    window.clearTimeout(timer);
    offs.forEach((f) => f());
    un.forEach((p) => void p.then((f) => f()));
  };
}
