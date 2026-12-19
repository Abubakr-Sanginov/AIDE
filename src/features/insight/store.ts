import { create } from "zustand";
import { fs } from "@/api/fs";
import { walkProject } from "@/lib/projectWalk";
import { auditStructure, type StructureAudit } from "@/lib/structureAudit";
import { analyse, type Insight, type InsightFile, type TodoTag } from "@/lib/projectInsight";

// Обход проекта для панели «Обзор проекта». Разбор текста — в lib/projectInsight.ts.

const MAX_FILES = 2500;
const MAX_DIRS = 1500;
const MAX_DEPTH = 14;
const MAX_BYTES = 600_000;
const CONCURRENCY = 6;

export const INSIGHT_FILE_LIMIT = MAX_FILES;

export type InsightStatus = "idle" | "scanning" | "done" | "error";
export type InsightTab = "todos" | "stats" | "outline" | "quality";

interface InsightState {
  root: string | null;
  status: InsightStatus;
  insight: Insight | null;
  audit: StructureAudit | null;
  scanned: number;
  total: number;
  /** Обход упёрся в лимит файлов — отчёт неполный. */
  truncated: boolean;
  scannedAt: number | null;
  error: string | null;
  tab: InsightTab;
  tag: TodoTag | "all";
  query: string;
  reset: (root: string | null) => void;
  scan: () => Promise<void>;
  stop: () => void;
  setTab: (tab: InsightTab) => void;
  setTag: (tag: TodoTag | "all") => void;
  setQuery: (query: string) => void;
}

/** Текущий запуск: старый скан замолкает, когда начат новый или нажат «Остановить». */
let runId = 0;

export const useInsight = create<InsightState>((set, get) => ({
  root: null,
  status: "idle",
  insight: null,
  audit: null,
  scanned: 0,
  total: 0,
  truncated: false,
  scannedAt: null,
  error: null,
  tab: "todos",
  tag: "all",
  query: "",

  reset: (root) => {
    runId++;
    set({ root, status: "idle", insight: null, audit: null, scanned: 0, total: 0, truncated: false, scannedAt: null, error: null, tag: "all", query: "" });
  },

  scan: async () => {
    const root = get().root;
    if (!root || get().status === "scanning") return;
    const id = ++runId;
    const alive = () => id === runId;
    set({ status: "scanning", scanned: 0, total: 0, error: null });
    try {
      const walked = await walkProject(root, alive, { maxFiles: MAX_FILES, maxDirs: MAX_DIRS, maxDepth: MAX_DEPTH });
      if (walked === "stopped" || !alive()) return;
      set({ total: walked.items.length, truncated: walked.items.length >= MAX_FILES });
      const files: InsightFile[] = [];
      let next = 0;
      let read = 0;
      const worker = async () => {
        while (alive()) {
          const index = next++;
          if (index >= walked.items.length) return;
          const item = walked.items[index];
          try {
            const text = await fs.readFile(item.abs);
            if (text.length <= MAX_BYTES && !text.includes("\u0000")) files.push({ path: item.rel, text });
          } catch {
            // Файл занят или удалён — просто не участвует в обзоре.
          }
          read++;
          if (read % 8 === 0 || read === walked.items.length) set({ scanned: read });
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, Math.max(1, walked.items.length)) }, worker));
      if (!alive()) return;
      const complete = walked.items.length < MAX_FILES;
      set({ status: "done", insight: analyse(files), audit: auditStructure(files, { present: walked.present, complete }), scanned: walked.items.length, scannedAt: Date.now() });
    } catch (e) {
      if (!alive()) return;
      set({ status: "error", error: String(e), insight: null, audit: null });
    }
  },

  stop: () => {
    runId++;
    set({ status: "idle", scanned: 0, total: 0 });
  },

  setTab: (tab) => set({ tab }),
  setTag: (tag) => set({ tag }),
  setQuery: (query) => set({ query }),
}));
