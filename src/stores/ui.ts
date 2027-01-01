import { create } from "zustand";
import { dirOf, withViewTransitions, type VtDir, type VtRegion } from "@/lib/motion";

export type SidebarPanel = "explorer" | "search" | "git" | "snippets" | "security" | "tests" | "insight" | "settings";

export type AppMode = "ide" | "design" | "vibe";

// Order of things on screen, so a switch slides the way the eye expects.
const MODE_ORDER: AppMode[] = ["vibe", "ide", "design"];
const PANEL_ORDER: SidebarPanel[] = ["explorer", "search", "git", "snippets", "security", "tests", "insight"];
const RIGHT_ORDER = ["chat", "computer", "studio", "kins", "context", "browser"];
const DOCK_ORDER: DockTab[] = ["problems", "output", "terminal", "debug", "agent"];

/** Which switch a state change is, if any (see withViewTransitions). */
function transitionOf(prev: UiState, next: Partial<UiState>): { region: VtRegion; dir?: VtDir } | null {
  const changed = (k: keyof UiState) => k in next && next[k] !== prev[k];
  if (changed("settingsOpen")) return { region: "main", dir: next.settingsOpen ? "zoom" : "unzoom" };
  if (changed("mode")) return { region: "main", dir: dirOf(MODE_ORDER, prev.mode, next.mode as AppMode) };
  if (changed("sidebarVisible") || changed("rightPanelVisible") || changed("terminalVisible") || changed("browserDock")) return { region: "layout" };
  if (changed("activePanel")) return { region: "sidebar", dir: dirOf(PANEL_ORDER, prev.activePanel, next.activePanel as SidebarPanel) };
  if (changed("rightTab")) return { region: "right", dir: dirOf(RIGHT_ORDER, prev.rightTab, next.rightTab as string) };
  if (changed("dockTab")) return { region: "dock", dir: dirOf(DOCK_ORDER, prev.dockTab, next.dockTab as DockTab) };
  return null;
}
/** "chat", "kins", "browser", or the id of an extension webview. */
export type RightTab = string;
export type DockTab = "problems" | "output" | "terminal" | "debug" | "agent";
/** The side dock of Vibe and Design: the context panel (plan, window fill) or the page. */
export type SideDockTab = "context" | "browser";

interface UiState {
  mode: AppMode;
  rightTab: RightTab;
  dockTab: DockTab;
  setDockTab: (t: DockTab) => void;
  /** Built-in browser as a side panel in Vibe and Design (IDE uses a tab of the right panel). */
  browserDock: boolean;
  setBrowserDock: (open: boolean) => void;
  /** Which tab the side dock shows: the context panel or the page. */
  sideDockTab: SideDockTab;
  setSideDockTab: (t: SideDockTab) => void;
  setRightTab: (t: RightTab) => void;
  settingsOpen: boolean;
  closeSettings: () => void;
  setMode: (mode: AppMode) => void;
  /** Vibe: the task list is folded away by default; this opens it. */
  vibeSidebar: boolean;
  toggleVibeSidebar: () => void;
  /** Vibe: width of the chat column; the result pane (browser) takes the rest. */
  vibeChatWidth: number;
  setVibeChatWidth: (width: number) => void;
  sidebarVisible: boolean;
  sidebarWidth: number;
  activePanel: SidebarPanel;
  toggleSidebar: () => void;
  setSidebarWidth: (width: number) => void;
  setPanel: (panel: SidebarPanel) => void;
  rightPanelVisible: boolean;
  rightPanelWidth: number;
  toggleRightPanel: () => void;
  setRightPanelWidth: (width: number) => void;
  terminalVisible: boolean;
  terminalHeight: number;
  toggleTerminal: () => void;
  setTerminalHeight: (height: number) => void;
  /** Режим фокуса: панели, док и статус-бар скрыты, остаётся только код. */
  zen: boolean;
  toggleZen: () => void;
}

let zenBackup: { sidebar: boolean; right: boolean; terminal: boolean } | null = null;

export const useUi = create<UiState>(withViewTransitions<UiState>(transitionOf, (set) => ({
  mode: "ide",
  rightTab: "chat",
  dockTab: "terminal",
  setDockTab: (dockTab) => set({ dockTab }),
  browserDock: false,
  // Opening the dock from the title bar shows the page; the context panel is one click away.
  setBrowserDock: (browserDock) => set(browserDock ? { browserDock, sideDockTab: "browser" } : { browserDock }),
  sideDockTab: "context",
  setSideDockTab: (sideDockTab) => set({ sideDockTab }),
  setRightTab: (rightTab) => set({ rightTab }),
  settingsOpen: false,
  closeSettings: () => set({ settingsOpen: false }),
  // Vibe is "chat + live result": entering it opens the result pane (the browser dock) beside the chat.
  setMode: (mode) => set(mode === "vibe" ? { mode, browserDock: true, sideDockTab: "browser" } : { mode }),
  vibeSidebar: false,
  toggleVibeSidebar: () => set((s) => ({ vibeSidebar: !s.vibeSidebar })),
  vibeChatWidth: 460,
  setVibeChatWidth: (width) => set({ vibeChatWidth: Math.min(900, Math.max(320, Math.round(width))) }),
  sidebarVisible: true,
  sidebarWidth: 224,
  activePanel: "explorer",
  toggleSidebar: () => set((s) => ({ sidebarVisible: !s.sidebarVisible })),
  setSidebarWidth: (width) =>
    set({ sidebarWidth: Math.min(480, Math.max(180, Math.round(width))) }),
  // "settings" opens the full settings page; other panels live in the sidebar.
  setPanel: (panel) =>
    panel === "settings"
      ? set({ settingsOpen: true, mode: "ide" })
      : set({ activePanel: panel, sidebarVisible: true, settingsOpen: false }),
  rightPanelVisible: false,
  rightPanelWidth: 380,
  toggleRightPanel: () => set((s) => ({ rightPanelVisible: !s.rightPanelVisible })),
  setRightPanelWidth: (width) =>
    set({ rightPanelWidth: Math.min(680, Math.max(320, Math.round(width))) }),
  terminalVisible: false,
  terminalHeight: 224,
  toggleTerminal: () => set((s) => ({ terminalVisible: !s.terminalVisible })),
  setTerminalHeight: (height) =>
    set({ terminalHeight: Math.min(480, Math.max(120, Math.round(height))) }),
  zen: false,
  // Запоминаем, что было открыто, чтобы выйти из фокуса в прежнюю раскладку.
  toggleZen: () =>
    set((s) => {
      if (!s.zen) {
        zenBackup = { sidebar: s.sidebarVisible, right: s.rightPanelVisible, terminal: s.terminalVisible };
        return { zen: true, sidebarVisible: false, rightPanelVisible: false, terminalVisible: false };
      }
      const back = zenBackup ?? { sidebar: true, right: true, terminal: false };
      zenBackup = null;
      return { zen: false, sidebarVisible: back.sidebar, rightPanelVisible: back.right, terminalVisible: back.terminal };
    }),
})));
