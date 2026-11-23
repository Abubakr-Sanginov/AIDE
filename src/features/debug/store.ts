import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useTabs } from "@/stores/tabs";
import { useUi } from "@/stores/ui";
import { canDebug, linesOf, setLines, toggleBreakpoint, toStartFiles, type Breakpoints } from "@/lib/breakpoints";

// Debugger state. The wire work (DAP over stdio to a Node adapter) is in src-tauri/src/dap.rs;
// everything here starts from an explicit user action (Debug button), never by itself.

export type DebugStatus = "idle" | "starting" | "running" | "paused";

export interface Frame {
  id: number;
  name: string;
  path?: string;
  file: string;
  line: number;
}
export interface Scope {
  name: string;
  ref: number;
}
export interface Variable {
  name: string;
  value: string;
  type?: string;
  ref: number;
}

interface DebugState {
  breakpoints: Breakpoints;
  status: DebugStatus;
  program: string | null;
  frames: Frame[];
  frameId: number;
  scopes: Scope[];
  /** variablesReference → children; loaded when a scope or a node is opened. */
  children: Record<number, Variable[]>;
  open: Record<number, boolean>;
  output: { text: string; err: boolean }[];
  error: string | null;
  /** Where the program is stopped now (the editor highlights this line). */
  current: { path: string; line: number } | null;

  toggleBreakpoint: (path: string, line: number) => void;
  /** The editor reports the lines of a file after edits moved them. */
  syncBreakpoints: (path: string, lines: number[]) => void;
  start: (tabId: string) => Promise<void>;
  control: (cmd: "continue" | "next" | "stepIn" | "stepOut" | "pause") => Promise<void>;
  stop: () => Promise<void>;
  selectFrame: (id: number) => Promise<void>;
  toggleNode: (ref: number) => Promise<void>;
  evaluate: (expression: string) => Promise<string | null>;
  clearOutput: () => void;
}

const MAX_OUTPUT = 1000;

function fileOf(path: string | undefined, name: string): string {
  return path ? (path.split(/[\\/]/).pop() ?? name) : name;
}

export const useDebug = create<DebugState>((set, get) => {
  const request = <T = any>(command: string, args: object = {}) =>
    invoke<T>("dap_request", { command, arguments: args });

  const syncRemote = (path: string) => {
    if (get().status === "idle" || get().status === "starting") return;
    void invoke("dap_set_breakpoints", { path, lines: linesOf(get().breakpoints, path) }).catch((e) =>
      set({ error: String(e) }),
    );
  };

  const loadScopes = async (frameId: number) => {
    const res = await request<{ scopes: { name: string; variablesReference: number }[] }>("scopes", { frameId });
    const scopes = res.scopes.map((s) => ({ name: s.name, ref: s.variablesReference }));
    set({ scopes, children: {}, open: {} });
    // The innermost scope is the interesting one: open it right away.
    if (scopes[0]) await get().toggleNode(scopes[0].ref);
  };

  const onStopped = async () => {
    set({ status: "paused", children: {}, open: {} });
    try {
      const res = await request<{
        stackFrames: { id: number; name: string; line: number; source?: { path?: string; name?: string } }[];
      }>("stackTrace", { threadId: 1 });
      const frames: Frame[] = res.stackFrames.map((f) => ({
        id: f.id,
        name: f.name,
        path: f.source?.path,
        file: fileOf(f.source?.path, f.source?.name ?? ""),
        line: f.line,
      }));
      set({ frames, frameId: frames[0]?.id ?? 0 });
      const top = frames.find((f) => f.path);
      if (top?.path) {
        set({ current: { path: top.path, line: top.line } });
        useUi.setState({ dockTab: "debug", terminalVisible: true });
        void useTabs.getState().goto(top.path, top.line, 1);
      }
      if (frames[0]) await loadScopes(frames[0].id);
    } catch (e) {
      set({ error: String(e) });
    }
  };

  const reset = (status: DebugStatus) =>
    set({ status, frames: [], scopes: [], children: {}, open: {}, current: null, frameId: 0 });

  let listening = false;
  const ensureListening = async () => {
    if (listening) return;
    listening = true;
    await listen<{ event: string; body: any }>("dap-event", (e) => {
      const { event, body } = e.payload;
      if (event === "stopped") void onStopped();
      else if (event === "continued") reset("running");
      else if (event === "output") {
        const text = String(body?.output ?? "");
        if (text) set((s) => ({ output: [...s.output, { text, err: body?.category === "stderr" }].slice(-MAX_OUTPUT) }));
      } else if (event === "terminated" || event === "adapter-exit") {
        if (get().status !== "idle") {
          reset("idle");
          void invoke("dap_stop").catch(() => {});
        }
      }
    });
  };

  return {
    breakpoints: {},
    status: "idle",
    program: null,
    frames: [],
    frameId: 0,
    scopes: [],
    children: {},
    open: {},
    output: [],
    error: null,
    current: null,

    toggleBreakpoint: (path, line) => {
      set((s) => ({ breakpoints: toggleBreakpoint(s.breakpoints, path, line) }));
      syncRemote(path);
    },
    syncBreakpoints: (path, lines) => {
      const next = setLines(get().breakpoints, path, lines);
      if (next === get().breakpoints) return;
      set({ breakpoints: next });
      syncRemote(path);
    },

    start: async (tabId) => {
      const tab = useTabs.getState().tabs.find((t) => t.id === tabId);
      if (!tab || !canDebug(tab.name) || get().status !== "idle") return;
      if (tab.dirty) await useTabs.getState().save(tabId);
      await ensureListening();
      set({ status: "starting", error: null, output: [], program: tab.path });
      useUi.setState({ dockTab: "debug", terminalVisible: true });
      try {
        await invoke("dap_start", { program: tab.path, breakpoints: toStartFiles(get().breakpoints) });
        if (get().status === "starting") set({ status: "running" });
      } catch (e) {
        set({ error: String(e) });
        reset("idle");
      }
    },

    control: async (cmd) => {
      const s = get().status;
      if (s === "idle" || s === "starting") return;
      if (cmd !== "pause" && s !== "paused") return;
      try {
        if (cmd !== "pause") reset("running");
        await request(cmd, { threadId: 1 });
      } catch (e) {
        set({ error: String(e) });
      }
    },

    stop: async () => {
      reset("idle");
      await invoke("dap_stop").catch(() => {});
    },

    selectFrame: async (id) => {
      set({ frameId: id });
      const f = get().frames.find((x) => x.id === id);
      if (f?.path) {
        set({ current: { path: f.path, line: f.line } });
        void useTabs.getState().goto(f.path, f.line, 1);
      }
      try {
        await loadScopes(id);
      } catch (e) {
        set({ error: String(e) });
      }
    },

    toggleNode: async (ref) => {
      const isOpen = !!get().open[ref];
      set((s) => ({ open: { ...s.open, [ref]: !isOpen } }));
      if (isOpen || get().children[ref]) return;
      try {
        const res = await request<{
          variables: { name: string; value: string; type?: string; variablesReference: number }[];
        }>("variables", { variablesReference: ref });
        const vars = res.variables.map((v) => ({ name: v.name, value: v.value, type: v.type, ref: v.variablesReference }));
        set((s) => ({ children: { ...s.children, [ref]: vars } }));
      } catch (e) {
        set({ error: String(e) });
      }
    },

    evaluate: async (expression) => {
      if (get().status !== "paused") return null;
      try {
        const res = await request<{ result: string }>("evaluate", {
          expression,
          context: "hover",
          frameId: get().frameId,
        });
        return res.result;
      } catch {
        return null;
      }
    },

    clearOutput: () => set({ output: [] }),
  };
});
