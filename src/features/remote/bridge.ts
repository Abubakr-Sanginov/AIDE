import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import { usePermissionGate } from "@/features/chat/PermissionGate";
import { useQuestionGate } from "@/features/chat/QuestionGate";
import { basename } from "@/lib/fsUtils";
import { remoteSnapshot } from "@/lib/remoteSnapshot";
import { useAi } from "@/stores/ai";
import { useChats } from "@/stores/chats";
import { useUi, type AppMode, type SidebarPanel } from "@/stores/ui";
import { useWorkspace } from "@/stores/workspace";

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

// Everything the device may ask the window to do, checked here again: the server only relays,
// and its allowlists are the same ones, so a hand-made request cannot reach past this point.
const MODES: AppMode[] = ["ide", "design", "vibe"];
const PANELS: SidebarPanel[] = ["explorer", "search", "git", "snippets", "security", "tests", "settings"];
const RIGHT_TABS = ["chat", "context", "kins", "browser"];

/**
 * Connects the open chat with the remote screen: its messages and Stop come here, the chat goes there.
 * The device may also ask for another chat of this project, a recent project, or another section of
 * the window. The backend only relays; every request runs here, through the same allowlists, and a
 * project is opened only if it is one of the recents — the device never names an arbitrary path.
 */
export function watchRemote(): () => void {
  let timer: number | undefined;
  const push = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!useRemote.getState().status?.running) return;
      const s = useAi.getState();
      const chats = useChats.getState();
      const ws = useWorkspace.getState();
      const ui = useUi.getState();
      const active = chats.chats.find((c) => c.id === chats.activeId);
      void invoke("remote_push_state", {
        snapshot: remoteSnapshot(s.messages, s.streaming, s.streamingId, {
          chat: { id: chats.activeId, title: active?.title ?? "" },
          chats: chats.chats.map((c) => ({ id: c.id, title: c.title, updatedAt: c.updatedAt })),
          projects: ws.recents.map((root) => ({ root, name: basename(root) })),
          project: ws.root ?? "",
          mode: ui.mode,
          panel: ui.activePanel,
          rightTab: ui.rightTab,
          terminal: ui.terminalVisible,
        }),
      }).catch(() => {});
    }, 500);
  };
  const offs: (() => void)[] = [
    useAi.subscribe(push),
    useChats.subscribe(push),
    useWorkspace.subscribe(push),
    useUi.subscribe(push),
    useRemote.subscribe((s, p) => s.status?.running && !p.status?.running && push()),
  ];
  const un = [
    listen<{ text: string }>("remote-send", (e) => {
      const s = useAi.getState();
      // In "Full access" the agent runs commands without asking: a remote message would be a remote terminal.
      // That is allowed only when the terminal switch is on (and the person has seen the warning for it).
      if (s.permissionMode === "full" && !useRemote.getState().status?.allowTerminal) return;
      if (!s.streaming && typeof e.payload.text === "string") void s.send(e.payload.text);
    }),
    listen("remote-stop", () => useAi.getState().stop()),
    // Chat sessions of the open project: the same store the desktop list uses.
    listen<{ action: string; id: string }>("remote-chat", (e) => {
      const chats = useChats.getState();
      const action = String(e.payload?.action ?? "");
      const id = typeof e.payload?.id === "string" ? e.payload.id : "";
      if (action === "new") chats.newChat();
      else if (action === "open" && id) chats.openChat(id);
      else if (action === "delete" && id) chats.deleteChat(id);
    }),
    // Projects: only a folder this window already knows (recent list or the open one).
    listen<{ root: string }>("remote-project", (e) => {
      const ws = useWorkspace.getState();
      const root = typeof e.payload?.root === "string" ? e.payload.root : "";
      if (!root || (root !== ws.root && !ws.recents.includes(root))) return;
      if (root === ws.root) return;
      void ws.openPath(root).catch(() => {});
    }),
    // Sections of the window: mode, side panel, right tab, terminal.
    listen<{ mode?: string; panel?: string; right_tab?: string; terminal?: boolean }>("remote-section", (e) => {
      const p = e.payload ?? {};
      // The same path as the desktop's own navigation: the device picks a section, not a state.
      const ui = () => useUi.getState();
      if (typeof p.mode === "string" && MODES.includes(p.mode as AppMode)) {
        useUi.setState({ settingsOpen: false });
        ui().setMode(p.mode as AppMode);
      }
      if (typeof p.panel === "string" && PANELS.includes(p.panel as SidebarPanel)) {
        useUi.setState({ settingsOpen: false });
        ui().setPanel(p.panel as SidebarPanel);
      }
      if (typeof p.right_tab === "string" && RIGHT_TABS.includes(p.right_tab)) {
        // In Vibe and Design the browser and the context are the side dock, not a right-panel tab.
        if (p.right_tab === "browser" && ui().mode !== "ide") useUi.setState({ settingsOpen: false, browserDock: true, sideDockTab: "browser" });
        else if (p.right_tab === "context" && ui().mode !== "ide") useUi.setState({ settingsOpen: false, browserDock: true, sideDockTab: "context" });
        else useUi.setState({ settingsOpen: false, rightPanelVisible: true, rightTab: p.right_tab });
      }
      if (typeof p.terminal === "boolean") useUi.setState({ terminalVisible: p.terminal });
    }),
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
