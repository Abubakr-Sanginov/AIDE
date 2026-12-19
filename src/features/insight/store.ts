import { create } from "zustand";
import { fs } from "@/api/fs";
import { walkProject } from "@/lib/projectWalk";
import { gitBlame, gitLogFile, gitStatus } from "@/api/git";
import { pickCandidates, rankHotspots, type FileHistory, type Hotspot } from "@/lib/hotspots";
import { addSample, parseHistory, type QualitySample } from "@/lib/qualityTrend";
import { isTestPath } from "@/lib/securityAudit";
import { langOf } from "@/lib/projectInsight";
import { auditStructure, type StructureAudit } from "@/lib/structureAudit";
import { analyse, type Insight, type InsightFile, type TodoTag } from "@/lib/projectInsight";

// Обход проекта для панели «Обзор проекта». Разбор текста — в lib/projectInsight.ts.

const MAX_FILES = 2500;
const MAX_DIRS = 1500;
const MAX_DEPTH = 14;
const MAX_BYTES = 600_000;
const CONCURRENCY = 6;

export const INSIGHT_FILE_LIMIT = MAX_FILES;

const HISTORY_KEY = "aide.insight.history";
const HOTSPOT_CONCURRENCY = 4;
const MAX_AUTHOR_FILES = 40;

function loadHistory(root: string): QualitySample[] {
  try {
    const all = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "{}") as Record<string, unknown>;
    return parseHistory(all[root]);
  } catch {
    return [];
  }
}

function saveHistory(root: string, list: QualitySample[]): void {
  try {
    const all = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "{}") as Record<string, unknown>;
    all[root] = list;
    localStorage.setItem(HISTORY_KEY, JSON.stringify(all));
  } catch {
    // Хранилище недоступно: тренд живёт до перезапуска.
  }
}

/**
 * Пути для git считаются от корня репозитория, а он может быть выше папки проекта (монорепозиторий).
 * Возвращает корень репозитория и функцию «файл проекта → путь от корня репозитория»; null — это не репозиторий.
 */
async function gitPaths(root: string): Promise<{ top: string; rel: (file: string) => string } | null> {
  let top: string;
  try {
    const st = await gitStatus(root);
    if (!st) return null;
    top = st.top;
  } catch {
    return null;
  }
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
  const base = norm(root);
  const t = norm(top);
  const prefix = base.toLowerCase().startsWith(t.toLowerCase() + "/") ? base.slice(t.length + 1) : "";
  return { top, rel: (file) => (prefix ? `${prefix}/${file}` : file) };
}

export type HotspotStatus = "idle" | "loading" | "done" | "no-git";
export type AuthorsStatus = "idle" | "loading" | "done" | "error";
export interface TodoAuthor {
  author: string;
  /** Unix-секунды. */
  time: number;
}

export type InsightStatus = "idle" | "scanning" | "done" | "error";
export type InsightTab = "todos" | "stats" | "outline" | "quality" | "bookmarks" | "notepad";

interface InsightState {
  root: string | null;
  status: InsightStatus;
  insight: Insight | null;
  audit: StructureAudit | null;
  history: QualitySample[];
  hotspots: Hotspot[];
  hotspotStatus: HotspotStatus;
  authors: Record<string, TodoAuthor>;
  authorsStatus: AuthorsStatus;
  loadAuthors: () => Promise<void>;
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

/** Горячие точки: git log по самым большим файлам. Не репозиторий или нет git — просто пустой список. */
async function loadHotspots(
  files: InsightFile[],
  root: string,
  alive: () => boolean,
  set: (p: Partial<InsightState>) => void,
): Promise<void> {
  const rows = files
    .filter((f) => {
      const l = langOf(f.path);
      return l && l.style !== "none" && l.name !== "HTML" && l.name !== "XML" && l.name !== "YAML" && l.name !== "TOML";
    })
    .map((f) => ({ file: f.path, lines: f.text.split("\n").length }));
  const candidates = pickCandidates(rows, isTestPath);
  if (!candidates.length) return set({ hotspots: [], hotspotStatus: "done" });
  set({ hotspotStatus: "loading" });
  const histories: FileHistory[] = [];
  let next = 0;
  let failed = 0;
  const gp = await gitPaths(root);
  if (!gp) return set({ hotspots: [], hotspotStatus: "no-git" });
  const worker = async () => {
    while (alive()) {
      const c = candidates[next++];
      if (!c) return;
      try {
        const log = await gitLogFile(gp.top, gp.rel(c.file), 100);
        histories.push({ file: c.file, lines: c.lines, dates: log.map((e) => e.date) });
      } catch {
        failed++;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(HOTSPOT_CONCURRENCY, candidates.length) }, worker));
  if (!alive()) return;
  if (failed === candidates.length) return set({ hotspots: [], hotspotStatus: "no-git" });
  set({ hotspots: rankHotspots(histories), hotspotStatus: "done" });
}

export const useInsight = create<InsightState>((set, get) => ({
  root: null,
  status: "idle",
  insight: null,
  audit: null,
  history: [],
  hotspots: [],
  hotspotStatus: "idle",
  authors: {},
  authorsStatus: "idle",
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
    set({ root, history: root ? loadHistory(root) : [], hotspots: [], hotspotStatus: "idle", authors: {}, authorsStatus: "idle", status: "idle", insight: null, audit: null, scanned: 0, total: 0, truncated: false, scannedAt: null, error: null, tag: "all", query: "" });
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
      const done = get().audit;
      if (done) {
        const history = addSample(get().history, { t: Date.now(), score: done.score, issues: done.issues.length });
        saveHistory(root, history);
        set({ history });
      }
      void loadHotspots(files, root, alive, set);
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

  loadAuthors: async () => {
    const { root, insight, authorsStatus } = get();
    if (!root || !insight || authorsStatus === "loading") return;
    const files = [...new Set(insight.todos.map((t) => t.file))].slice(0, MAX_AUTHOR_FILES);
    set({ authorsStatus: "loading" });
    const authors: Record<string, TodoAuthor> = {};
    const gp = await gitPaths(root);
    if (!gp) return set({ authors: {}, authorsStatus: "error" });
    let next = 0;
    let ok = 0;
    const worker = async () => {
      for (;;) {
        const file = files[next++];
        if (!file) return;
        try {
          const lines = await gitBlame(gp.top, gp.rel(file));
          ok++;
          const byLine = new Map(lines.map((l) => [l.line, l]));
          for (const t of insight.todos) {
            if (t.file !== file) continue;
            const b = byLine.get(t.line);
            if (b && !b.uncommitted && b.author) authors[`${t.file}:${t.line}`] = { author: b.author, time: b.time };
          }
        } catch {
          // Файл не под git или не читается — у его заметок просто не будет автора.
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(HOTSPOT_CONCURRENCY, Math.max(1, files.length)) }, worker));
    if (get().root !== root) return;
    set({ authors, authorsStatus: ok > 0 || files.length === 0 ? "done" : "error" });
  },
}));
