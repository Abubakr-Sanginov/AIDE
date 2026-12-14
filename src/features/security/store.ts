import { create } from "zustand";
import { fs } from "@/api/fs";
import {
  auditProject,
  findingKey,
  isScannable,
  isSkippedDir,
  summarize,
  type AuditFinding,
  type AuditInputFile,
  type Severity,
} from "@/lib/securityAudit";

// Обход проекта и запуск аудита. Движок правил живёт в lib/securityAudit.ts и
// ничего не читает сам: здесь только диск, прогресс и список скрытых находок.

const IGNORED_KEY = "aide.security.ignored";
const MAX_FILES = 1200;
const MAX_DIRS = 800;
const MAX_DEPTH = 14;
const MAX_BYTES = 400_000;
const CONCURRENCY = 6;

export type SecurityStatus = "idle" | "scanning" | "done" | "error";

interface IgnoredMap {
  [root: string]: string[];
}

type Summary = Record<Severity, number>;

const EMPTY_SUMMARY: Summary = { high: 0, medium: 0, low: 0 };

function loadIgnored(root: string): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(IGNORED_KEY) ?? "{}") as IgnoredMap;
    const list = raw[root];
    return Array.isArray(list) ? list.filter((k) => typeof k === "string") : [];
  } catch {
    return [];
  }
}

function saveIgnored(root: string, list: string[]): void {
  try {
    const raw = JSON.parse(localStorage.getItem(IGNORED_KEY) ?? "{}") as IgnoredMap;
    const next: IgnoredMap = { ...raw, [root]: list };
    if (!list.length) delete next[root];
    localStorage.setItem(IGNORED_KEY, JSON.stringify(next));
  } catch {
    // Приватный режим или переполненное хранилище: находки просто не запомнятся.
  }
}

interface SecurityState {
  /** Корень проекта, к которому относится отчёт. */
  root: string | null;
  status: SecurityStatus;
  findings: AuditFinding[];
  summary: Summary;
  /** Сколько файлов уже прочитано и сколько всего намечено. */
  scanned: number;
  total: number;
  /** Сколько файлов разобрал движок. */
  analysed: number;
  scannedAt: number | null;
  error: string | null;
  ignored: string[];
  severity: Severity | "all";
  query: string;
  reset: (root: string | null) => void;
  scan: () => Promise<void>;
  stop: () => void;
  ignore: (finding: AuditFinding) => void;
  restoreHidden: () => void;
  setSeverity: (severity: Severity | "all") => void;
  setQuery: (query: string) => void;
}

interface WalkItem {
  abs: string;
  rel: string;
}

interface WalkResult {
  items: WalkItem[];
  /** Все встреченные файлы, включая пропущенные при чтении (lock-файлы, бинарники). */
  present: string[];
}

interface DirJob {
  abs: string;
  rel: string;
}

/** Текущий запуск: старый скан обязан замолчать, когда начат новый или нажат «Остановить». */
let runId = 0;

async function walk(
  root: string,
  alive: () => boolean,
): Promise<WalkResult | "stopped"> {
  const items: WalkItem[] = [];
  const present: string[] = [];
  // Абсолютные пути берём из самого листинга: корень может быть записан и через
  // прямой, и через обратный слэш, а склеивать их вручную — верный способ промахнуться.
  const queue: DirJob[] = [{ abs: root, rel: "" }];
  let visited = 0;
  while (queue.length && items.length < MAX_FILES && visited < MAX_DIRS) {
    if (!alive()) return "stopped";
    const job = queue.shift() as DirJob;
    visited++;
    let entries;
    try {
      entries = await fs.listDir(job.abs);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!alive()) return "stopped";
      if (items.length >= MAX_FILES) break;
      const entryRel = job.rel ? `${job.rel}/${entry.name}` : entry.name;
      if (entry.is_dir) {
        if (isSkippedDir(entry.name)) continue;
        if (entryRel.split("/").length >= MAX_DEPTH) continue;
        queue.push({ rel: entryRel, abs: entry.path });
        continue;
      }
      present.push(entryRel);
      if (!isScannable(entryRel)) continue;
      items.push({ abs: entry.path, rel: entryRel });
    }
  }
  return { items, present };
}

export const useSecurity = create<SecurityState>((set, get) => ({
  root: null,
  status: "idle",
  findings: [],
  summary: EMPTY_SUMMARY,
  scanned: 0,
  total: 0,
  analysed: 0,
  scannedAt: null,
  error: null,
  ignored: [],
  severity: "all",
  query: "",

  reset: (root) => {
    runId++;
    set({
      root,
      status: "idle",
      findings: [],
      summary: EMPTY_SUMMARY,
      scanned: 0,
      total: 0,
      analysed: 0,
      scannedAt: null,
      error: null,
      ignored: root ? loadIgnored(root) : [],
      severity: "all",
      query: "",
    });
  },

  scan: async () => {
    const root = get().root;
    if (!root || get().status === "scanning") return;
    const id = ++runId;
    const alive = () => id === runId;
    set({ status: "scanning", scanned: 0, total: 0, error: null });

    try {
      const walked = await walk(root, alive);
      if (walked === "stopped" || !alive()) return;
      set({ total: walked.items.length });
      if (!walked.items.length) {
        set({ status: "done", findings: [], summary: EMPTY_SUMMARY, analysed: 0, scannedAt: Date.now() });
        return;
      }

      const inputs: AuditInputFile[] = [];
      let next = 0;
      let read = 0;
      const worker = async () => {
        while (alive()) {
          const index = next++;
          if (index >= walked.items.length) return;
          const item = walked.items[index];
          try {
            const text = await fs.readFile(item.abs);
            if (text.length <= MAX_BYTES && !text.includes("\u0000")) {
              inputs.push({ path: item.rel, text });
            }
          } catch {
            // Файл занят, удалён или не текст — просто не участвует в проверке.
          }
          read++;
          if (read % 4 === 0 || read === walked.items.length) set({ scanned: read });
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, walked.items.length) }, worker));
      if (!alive()) return;

      const report = auditProject(inputs, { presentFiles: walked.present });
      const ignored = get().ignored;
      const active = report.findings.filter((f) => !ignored.includes(findingKey(f)));
      set({
        status: "done",
        findings: report.findings,
        summary: summarize(active),
        analysed: report.files,
        scanned: walked.items.length,
        total: walked.items.length,
        scannedAt: Date.now(),
      });
    } catch (e) {
      if (!alive()) return;
      set({ status: "error", error: String(e), summary: EMPTY_SUMMARY, findings: [] });
    }
  },

  stop: () => {
    runId++;
    set({ status: "idle", scanned: 0, total: 0 });
  },

  ignore: (finding) => {
    const root = get().root;
    if (!root) return;
    const key = findingKey(finding);
    const ignored = get().ignored;
    if (ignored.includes(key)) return;
    const next = [...ignored, key];
    saveIgnored(root, next);
    set({ ignored: next, summary: summarize(get().findings.filter((f) => !next.includes(findingKey(f)))) });
  },

  restoreHidden: () => {
    const root = get().root;
    if (!root) return;
    saveIgnored(root, []);
    set({ ignored: [], summary: summarize(get().findings) });
  },

  setSeverity: (severity) => set({ severity }),
  setQuery: (query) => set({ query }),
}));
