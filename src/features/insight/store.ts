import { git } from "@/api/git";
import { compareIssues, filesAtHead } from "@/lib/compareAudit";
import { parseLcov, type Coverage } from "@/lib/coverage";
import { create } from "zustand";
import { fs } from "@/api/fs";
import { walkProject } from "@/lib/projectWalk";
import { gitBlame, gitLogFile, gitStatus } from "@/api/git";
import { pickCandidates, rankHotspots, type FileHistory, type Hotspot } from "@/lib/hotspots";
import { addSample, parseHistory, type QualitySample } from "@/lib/qualityTrend";
import { isTestPath } from "@/lib/securityAudit";
import { langOf } from "@/lib/projectInsight";
import { issueKey, withoutIgnored } from "@/lib/qualityIgnore";
import { auditStructure, scoreIssues, type Issue, type StructureAudit } from "@/lib/structureAudit";
import { analyse, type Insight, type InsightFile, type TodoTag } from "@/lib/projectInsight";

// Обход проекта для панели «Обзор проекта». Разбор текста — в lib/projectInsight.ts.

const MAX_FILES = 2500;
const MAX_DIRS = 1500;
const MAX_DEPTH = 14;
const MAX_BYTES = 600_000;
const CONCURRENCY = 6;

export const INSIGHT_FILE_LIMIT = MAX_FILES;

const HISTORY_KEY = "aide.insight.history";
const IGNORED_KEY = "aide.insight.ignored";

function loadIgnored(root: string): string[] {
  try {
    const all = JSON.parse(localStorage.getItem(IGNORED_KEY) ?? "{}") as Record<string, unknown>;
    const list = all[root];
    return Array.isArray(list) ? list.filter((k): k is string => typeof k === "string") : [];
  } catch {
    return [];
  }
}

function saveIgnored(root: string, list: string[]): void {
  try {
    const all = JSON.parse(localStorage.getItem(IGNORED_KEY) ?? "{}") as Record<string, unknown>;
    if (list.length) all[root] = list;
    else delete all[root];
    localStorage.setItem(IGNORED_KEY, JSON.stringify(all));
  } catch {
    // Хранилище недоступно: скрытые замечания помнятся до перезапуска.
  }
}

/** Отчёт без скрытых замечаний: и список, и балл. */
function visibleAudit(raw: StructureAudit, ignored: string[]): StructureAudit {
  const issues = withoutIgnored(raw.issues, ignored);
  return { ...raw, issues, ...scoreIssues(issues) };
}
const HOTSPOT_CONCURRENCY = 4;

/** Тексты последнего обзора: нужны для сравнения с коммитом; в состоянии не хранятся, чтобы не перерисовывать. */
let scannedFiles: { files: InsightFile[]; present: Parameters<typeof auditStructure>[1]["present"]; complete: boolean } | null = null;

const COVERAGE_PATHS = ["coverage/lcov.info", "lcov.info"];
const samePath = (a: string, b: string) => a.replace(/\\/g, "/").replace(/\/$/, "").toLowerCase() === b.replace(/\\/g, "/").replace(/\/$/, "").toLowerCase();

async function readCoverage(root: string): Promise<Coverage | null> {
  for (const path of COVERAGE_PATHS) {
    try {
      const text = await fs.readFile(`${root.replace(/[\\/]$/, "")}/${path}`);
      const parsed = parseLcov(text, root);
      if (parsed) return parsed;
    } catch {
      // Отчёта по этому пути нет.
    }
  }
  return null;
}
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
export type InsightTab = "todos" | "stats" | "outline" | "quality" | "bookmarks" | "notepad" | "timeline";

interface InsightState {
  root: string | null;
  status: InsightStatus;
  insight: Insight | null;
  audit: StructureAudit | null;
  /** Отчёт со всеми замечаниями; `audit` — без скрытых. */
  rawAudit: StructureAudit | null;
  coverage: Coverage | null;
  /** Отличия от последнего коммита; null — ещё не сравнивали. */
  compare: { added: Issue[]; fixed: Issue[]; baseScore: number } | null;
  compareError: string | null;
  compareWithHead: () => Promise<void>;
  ignored: string[];
  ignoreIssue: (issue: Issue) => void;
  restoreIgnored: () => void;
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
  rawAudit: null,
  ignored: [],
  coverage: null,
  compare: null,
  compareError: null,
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
    scannedFiles = null;
    set({ root, coverage: null, compare: null, compareError: null, rawAudit: null, ignored: root ? loadIgnored(root) : [], history: root ? loadHistory(root) : [], hotspots: [], hotspotStatus: "idle", authors: {}, authorsStatus: "idle", status: "idle", insight: null, audit: null, scanned: 0, total: 0, truncated: false, scannedAt: null, error: null, tag: "all", query: "" });
  },

  scan: async () => {
    const root = get().root;
    if (!root || get().status === "scanning") return;
    const id = ++runId;
    const alive = () => id === runId;
    set({ status: "scanning", scanned: 0, total: 0, error: null, compare: null, compareError: null });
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
      const raw = auditStructure(files, { present: walked.present, complete });
      scannedFiles = { files, present: walked.present, complete };
      void readCoverage(root).then((coverage) => alive() && set({ coverage }));
      set({ status: "done", insight: analyse(files), rawAudit: raw, audit: visibleAudit(raw, get().ignored), scanned: walked.items.length, scannedAt: Date.now() });
      const done = get().audit;
      if (done) {
        const history = addSample(get().history, { t: Date.now(), score: done.score, issues: done.issues.length });
        saveHistory(root, history);
        set({ history });
      }
      void loadHotspots(files, root, alive, set);
    } catch (e) {
      if (!alive()) return;
      set({ status: "error", error: String(e), insight: null, audit: null, rawAudit: null });
    }
  },

  stop: () => {
    runId++;
    set({ status: "idle", scanned: 0, total: 0 });
  },

  setTab: (tab) => set({ tab }),
  setTag: (tag) => set({ tag }),
  setQuery: (query) => set({ query }),

  compareWithHead: async () => {
    const { root, rawAudit } = get();
    const snapshot = scannedFiles;
    if (!root || !rawAudit || !snapshot) return;
    // Пока шёл git, могли сменить проект, пересканировать или скрыть находку — тогда ответ уже не к месту.
    const stale = () => get().root !== root || scannedFiles !== snapshot;
    set({ compare: null, compareError: null });
    try {
      const status = await gitStatus(root);
      if (stale()) return;
      if (!status || !samePath(status.top, root)) return set({ compareError: "no-git" });
      if (status.truncated) return set({ compareError: "too-many" });
      const before = await filesAtHead(snapshot.files, status.files, (path) => git.show(path, "head"));
      if (stale()) return;
      const ignored = get().ignored;
      const base = auditStructure(before, { present: snapshot.present, complete: snapshot.complete });
      const was = visibleAudit(base, ignored);
      const diff = compareIssues(was.issues, visibleAudit(rawAudit, ignored).issues);
      set({ compare: { ...diff, baseScore: was.score } });
    } catch (e) {
      if (!stale()) set({ compareError: String(e) });
    }
  },

  ignoreIssue: (issue) => {
    const { root, rawAudit, ignored } = get();
    const key = issueKey(issue);
    if (!root || !rawAudit || ignored.includes(key)) return;
    const next = [...ignored, key];
    saveIgnored(root, next);
    // Сравнение считалось по прежнему набору скрытых — его нужно построить заново.
    set({ ignored: next, audit: visibleAudit(rawAudit, next), compare: null });
  },

  restoreIgnored: () => {
    const { root, rawAudit } = get();
    if (!root) return;
    saveIgnored(root, []);
    set({ ignored: [], audit: rawAudit, compare: null });
  },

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
