import { create } from "zustand";
import { getCurrentWindow, primaryMonitor, LogicalSize, PhysicalPosition, PhysicalSize } from "@tauri-apps/api/window";
import { useAi } from "@/stores/ai";
import { dockBounds } from "@/lib/computerDock";

// While the Computer agent works, AIDE shrinks to a narrow strip on the right edge and stays on top: the programs the
// agent drives get the rest of the screen, and the person still sees the chat, the questions and the Stop button.

const PREF = "aide.computerDock";
/** The size limits from tauri.conf.json, put back when the window grows again. */
const NORMAL_MIN = { width: 940, height: 600 };

export function dockEnabled(): boolean {
  try {
    return localStorage.getItem(PREF) !== "0";
  } catch {
    return true;
  }
}

export function setDockEnabled(on: boolean): void {
  try {
    localStorage.setItem(PREF, on ? "1" : "0");
  } catch {
    /* storage unavailable: the default stays */
  }
}

interface Saved {
  size: PhysicalSize;
  position: PhysicalPosition;
  maximized: boolean;
}

export const useDock = create<{ docked: boolean }>(() => ({ docked: false }));

let saved: Saved | null = null;
// Window calls are slow and asynchronous: they run one after another, so a quick stop cannot overtake the shrink.
let queue: Promise<void> = Promise.resolve();
const enqueue = (job: () => Promise<void>) => {
  queue = queue.then(job).catch(() => {});
  return queue;
};

export function dockWindow(): Promise<void> {
  return enqueue(async () => {
    if (saved) return;
    const win = getCurrentWindow();
    const monitor = await primaryMonitor();
    if (!monitor) return;
    const maximized = await win.isMaximized();
    if (maximized) await win.unmaximize();
    saved = { size: await win.innerSize(), position: await win.outerPosition(), maximized };
    useDock.setState({ docked: true });
    const b = dockBounds(monitor.workArea, monitor.scaleFactor);
    await win.setMinSize(new LogicalSize(320, 400));
    await win.setSize(new PhysicalSize(b.width, b.height));
    await win.setPosition(new PhysicalPosition(b.x, b.y));
    await win.setAlwaysOnTop(true);
  });
}

export function undockWindow(): Promise<void> {
  return enqueue(async () => {
    const back = saved;
    if (!back) return;
    saved = null;
    const win = getCurrentWindow();
    await win.setAlwaysOnTop(false);
    await win.setSize(back.size);
    await win.setPosition(back.position);
    await win.setMinSize(new LogicalSize(NORMAL_MIN.width, NORMAL_MIN.height));
    if (back.maximized) await win.maximize();
    useDock.setState({ docked: false });
  });
}

/** Shrinks the window when a Computer run starts and gives it back when the run ends. Returns the unsubscribe. */
export function watchComputerRuns(): () => void {
  const running = (s: { streaming: boolean; mode: string }) => s.streaming && s.mode === "computer";
  let timer = 0;
  const off = useAi.subscribe((now, before) => {
    if (running(now) && !running(before)) {
      window.clearTimeout(timer);
      if (dockEnabled()) void dockWindow();
    } else if (!now.streaming && before.streaming) {
      // A short wait: a queued message starts the next run at once, and the window stays where it is.
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void undockWindow(), 800);
    }
  });
  return () => {
    window.clearTimeout(timer);
    off();
    void undockWindow();
  };
}
