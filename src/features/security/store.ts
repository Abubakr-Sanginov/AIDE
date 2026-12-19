import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { fs } from "@/api/fs";
import { walkProject } from "@/lib/projectWalk";
import {
  parseCargoAudit,
  parseNpmAudit,
  severityRank,
  type DepVulnerability,
} from "@/lib/depAudit";
import {
  auditProject,
  findingKey,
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

export type DepsStatus = "idle" | "running" | "done" | "error";

/** Сырой ответ dep_audit.rs: JSON инструментов и тексты ошибок по каждому. */
interface DepAuditOutput {
  npm?: string | null;
  npm_error?: string | null;
  cargo?: string | null;
  cargo_error?: string | null;
}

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
  /** Проверка зависимостей (npm audit / cargo audit) — по кнопке, не автоматически. */
  depsStatus: DepsStatus;
  deps: DepVulnerability[];
  depsNotes: string[];
  depsCheckedAt: number | null;
  checkDeps: () => Promise<void>;
  reset: (root: string | null) => void;
  scan: () => Promise<void>;
  stop: () => void;
  ignore: (finding: AuditFinding) => void;
  restoreHidden: () => void;
  setSeverity: (severity: Severity | "all") => void;
  setQuery: (query: string) => void;
}

/** Текущий запуск: старый скан обязан замолчать, когда начат новый или нажат «Остановить». */
let runId = 0;

function walk(root: string, alive: () => boolean) {
  return walkProject(root, alive, { maxFiles: MAX_FILES, maxDirs: MAX_DIRS, maxDepth: MAX_DEPTH });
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
  depsStatus: "idle",
  deps: [],
  depsNotes: [],
  depsCheckedAt: null,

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
      depsStatus: "idle",
      deps: [],
      depsNotes: [],
      depsCheckedAt: null,
    });
  },

  checkDeps: async () => {
    if (!get().root || get().depsStatus === "running") return;
    set({ depsStatus: "running", depsNotes: [] });
    try {
      const out = await invoke<DepAuditOutput>("dep_audit");
      const deps = [...parseNpmAudit(out.npm ?? ""), ...parseCargoAudit(out.cargo ?? "")].sort(
        (a, b) =>
          severityRank(b.severity) - severityRank(a.severity) || a.package.localeCompare(b.package),
      );
      const notes: string[] = [];
      if (out.npm_error) notes.push(`npm audit: ${out.npm_error}`);
      if (out.cargo_error) notes.push(`cargo audit: ${out.cargo_error}`);
      set({ depsStatus: "done", deps, depsNotes: notes, depsCheckedAt: Date.now() });
    } catch (e) {
      set({
        depsStatus: "error",
        deps: [],
        depsNotes: [String(e).slice(0, 300)],
        depsCheckedAt: Date.now(),
      });
    }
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
