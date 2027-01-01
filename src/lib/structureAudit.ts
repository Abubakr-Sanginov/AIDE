import { extractOutline } from "./outline.ts";
import { analyseGraph, functionComplexities } from "./codeGraph.ts";
import { langOf } from "./projectInsight.ts";
import { isTestPath } from "./securityAudit.ts";

// Анализ структуры проекта: что сделано хорошо и что стоит улучшить. Чистый движок — файлы читает стор.
// Проверки эвристические: это подсказки, а не приговор, поэтому у каждой есть порог и потолок штрафа.

export type Severity = "high" | "medium" | "low";

export type IssueId =
  | "big-file"
  | "long-function"
  | "complex-function"
  | "import-cycle"
  | "hub-file"
  | "unused-file"
  | "unused-export"
  | "deep-nesting"
  | "crowded-dir"
  | "crowded-root"
  | "deep-tree"
  | "no-readme"
  | "no-license"
  | "no-gitignore"
  | "no-tests"
  | "low-tests"
  | "no-ci"
  | "no-lockfile"
  | "mixed-naming"
  | "duplicates"
  | "dump-dir"
  | "junk-files";

export interface Issue {
  id: IssueId;
  severity: Severity;
  file?: string;
  line?: number;
  /** Число для подстановки в текст: строк, файлов, глубина, процент. */
  value?: number;
  /** Вторая строка для подстановки: имя функции, стили имён, пара дубликатов. */
  extra?: string;
}

export interface Strength {
  id: "readme" | "license" | "gitignore" | "tests" | "ci" | "lockfile" | "small-files" | "short-functions" | "naming" | "layout" | "no-cycles" | "simple-functions";
}

export type Grade = "good" | "fair" | "poor";

export interface StructureAudit {
  score: number;
  grade: Grade;
  issues: Issue[];
  strengths: Strength[];
  /** Сколько файлов и строк кода учтено. */
  files: number;
  codeLines: number;
}

export interface AuditFileInput {
  path: string;
  text: string;
}

export interface AuditOptions {
  /** Все пути проекта, включая нечитаемые (lock-файлы, бинарники). */
  present: string[];
  /** Обход дошёл до конца: если нет, проверки «чего-то нет» отключаются — файл мог остаться за лимитом. */
  complete: boolean;
}

export const LIMITS = {
  bigFile: 500,
  hugeFile: 1000,
  longFunction: 80,
  hugeFunction: 150,
  nesting: 8,
  complexity: 12,
  hugeComplexity: 20,
  hub: 25,
  crowdedDir: 40,
  crowdedRoot: 20,
  deepTree: 9,
  lowTestRatio: 0.05,
  dumpDir: 25,
} as const;

const WEIGHT: Record<Severity, number> = { high: 8, medium: 3, low: 1 };
const CAP_PER_ID = 10;
const MAX_PER_ID = 25;

const norm = (p: string) => p.replace(/\\/g, "/");
const baseOf = (p: string) => norm(p).split("/").pop() ?? "";
const dirOf = (p: string) => {
  const n = norm(p);
  const i = n.lastIndexOf("/");
  return i < 0 ? "" : n.slice(0, i);
};

/** Исходник на языке с кодом (не JSON, не Markdown, не разметка). */
function isCode(path: string): boolean {
  const l = langOf(path);
  return !!l && l.name !== "JSON" && l.name !== "Markdown" && l.name !== "HTML" && l.name !== "XML" && l.name !== "YAML" && l.name !== "TOML";
}

/** Глубина вложенности по отступам: единица отступа — наименьший ненулевой отступ файла (2..8). */
export function maxNesting(text: string): { depth: number; line: number } {
  const lines = text.split(/\r?\n/);
  let unit = 8;
  for (const l of lines) {
    const m = /^( +)\S/.exec(l);
    if (m && m[1].length < unit) unit = m[1].length;
  }
  unit = Math.min(8, Math.max(2, unit));
  let best = { depth: 0, line: 0 };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.trim() === "" || l.length > 400) continue;
    // Продолжение цепочки или условия на следующей строке — не вложенность.
    if (/^\s*(?:\.|\?|&&|\|\||[+\-*/]\s|:\s)/.test(l)) continue;
    const m = /^([ \t]*)/.exec(l) as RegExpExecArray;
    const tabs = (m[1].match(/\t/g) ?? []).length;
    const depth = tabs + Math.floor((m[1].length - tabs) / unit);
    if (depth > best.depth) best = { depth, line: i + 1 };
  }
  return best;
}

type NameStyle = "kebab" | "snake" | "camel" | "pascal";

function nameStyle(file: string): NameStyle | null {
  const stem = baseOf(file).replace(/\.[^.]+$/, "").replace(/\.(test|spec|d|config|module|stories)$/i, "");
  if (stem.length < 3 || /^(index|main|mod|lib|app|readme|license|makefile|dockerfile)$/i.test(stem)) return null;
  if (/^[a-z0-9]+(-[a-z0-9]+)+$/.test(stem)) return "kebab";
  if (/^[a-z0-9]+(_[a-z0-9]+)+$/.test(stem)) return "snake";
  if (/^[a-z][a-z0-9]*[A-Z][A-Za-z0-9]*$/.test(stem)) return "camel";
  if (/^[A-Z][a-z0-9]+([A-Z][a-z0-9]*)+$/.test(stem) || /^[A-Z][a-z0-9]{2,}$/.test(stem)) return "pascal";
  return null;
}

function push(issues: Issue[], issue: Issue): void {
  if (issues.filter((i) => i.id === issue.id).length < MAX_PER_ID) issues.push(issue);
}

/**
 * Оценка по списку замечаний: штраф за каждый вид ограничен потолком, чтобы одна беда не обнуляла всё, а общее
 * насыщение плавное. Отдельная функция, чтобы скрытые замечания не снижали оценку.
 */
export function scoreIssues(issues: readonly Issue[]): { score: number; grade: Grade } {
  const byId = new Map<IssueId, number>();
  for (const i of issues) byId.set(i.id, (byId.get(i.id) ?? 0) + WEIGHT[i.severity]);
  let penalty = 0;
  for (const v of byId.values()) penalty += Math.min(CAP_PER_ID, v);
  const score = Math.round(100 - 70 * (1 - Math.exp(-penalty / 50)));
  return { score, grade: score >= 90 ? "good" : score >= 70 ? "fair" : "poor" };
}

export function auditStructure(files: AuditFileInput[], opts: AuditOptions): StructureAudit {
  const issues: Issue[] = [];
  const present = opts.present.map(norm);
  const lowerPresent = new Set(present.map((p) => p.toLowerCase()));
  const rootHas = (re: RegExp) => present.some((p) => !p.includes("/") && re.test(p));
  const code = files.filter((f) => isCode(f.path));
  let codeLines = 0;
  let sawBigFile = false;
  let sawLongFn = false;
  let sawComplex = false;

  for (const f of code) {
    const lines = f.text.split(/\r?\n/).length;
    codeLines += lines;
    if (lines > LIMITS.bigFile) {
      sawBigFile = true;
      push(issues, { id: "big-file", severity: lines > LIMITS.hugeFile ? "medium" : "low", file: f.path, value: lines });
    }
    const all = extractOutline(f.path, f.text);
    for (const [i, s] of all.entries()) {
      if (s.kind !== "function" && s.kind !== "method") continue;
      let end = lines + 1;
      for (let j = i + 1; j < all.length; j++) {
        if (all[j].depth <= s.depth) {
          end = all[j].line;
          break;
        }
      }
      const len = end - s.line;
      if (len > LIMITS.longFunction) {
        sawLongFn = true;
        push(issues, { id: "long-function", severity: len > LIMITS.hugeFunction ? "medium" : "low", file: f.path, line: s.line, value: len, extra: s.name });
      }
    }
    for (const fc of functionComplexities(f)) {
      if (fc.complexity > LIMITS.complexity) {
        sawComplex = true;
        push(issues, { id: "complex-function", severity: fc.complexity > LIMITS.hugeComplexity ? "medium" : "low", file: f.path, line: fc.line, value: fc.complexity, extra: fc.name });
      }
    }
    const nest = maxNesting(f.text);
    if (nest.depth >= LIMITS.nesting) push(issues, { id: "deep-nesting", severity: "medium", file: f.path, line: nest.line, value: nest.depth });
  }

  // Зависимости между файлами: циклы и «хабы» видны всегда, «неиспользуемое» — только по полному обходу.
  const graph = analyseGraph(code, { hubMin: LIMITS.hub });
  for (const c of graph.cycles) {
    push(issues, { id: "import-cycle", severity: "medium", file: c[0], value: c.length, extra: c.slice(0, 3).join(" ⇄ ") + (c.length > 3 ? " …" : "") });
  }
  for (const h of graph.hubs) push(issues, { id: "hub-file", severity: "low", file: h.file, value: h.fanIn });
  if (opts.complete) {
    for (const p of graph.unusedFiles) push(issues, { id: "unused-file", severity: "low", file: p });
    for (const e of graph.unusedExports) push(issues, { id: "unused-export", severity: "low", file: e.file, line: e.line, extra: e.name });
  }

  // Папки: перегруженные, слишком глубокие, «свалки».
  const perDir = new Map<string, number>();
  for (const p of present) perDir.set(dirOf(p), (perDir.get(dirOf(p)) ?? 0) + 1);
  let crowded = false;
  for (const [dir, n] of perDir) {
    if (dir === "") {
      if (n > LIMITS.crowdedRoot) push(issues, { id: "crowded-root", severity: "low", value: n });
      continue;
    }
    if (n > LIMITS.crowdedDir) {
      crowded = true;
      push(issues, { id: "crowded-dir", severity: "low", file: dir, value: n });
    }
    const last = dir.split("/").pop() ?? "";
    if (n > LIMITS.dumpDir && /^(utils?|helpers?|misc|common|stuff|other)$/i.test(last)) push(issues, { id: "dump-dir", severity: "low", file: dir, value: n });
    const depth = dir.split("/").length;
    if (depth >= LIMITS.deepTree) push(issues, { id: "deep-tree", severity: "low", file: dir, value: depth });
  }

  // Что обычно есть в здоровом проекте.
  const hasReadme = rootHas(/^readme(\.\w+)?$/i);
  const hasLicense = rootHas(/^(licen[sc]e|copying)(\.\w+)?$/i);
  const hasGitignore = rootHas(/^\.gitignore$/i);
  const hasCi = [...lowerPresent].some((p) => p.startsWith(".github/workflows/") || p === ".gitlab-ci.yml" || p === ".circleci/config.yml" || p === "azure-pipelines.yml" || p === "jenkinsfile");
  const testFiles = present.filter(isTestPath);
  const sourceFiles = code.filter((f) => !isTestPath(f.path));
  const hasLock = rootHas(/^(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|cargo\.lock|poetry\.lock|go\.sum|composer\.lock|gemfile\.lock|uv\.lock)$/i);
  const needsLock = rootHas(/^(package\.json|cargo\.toml|go\.mod|composer\.json|gemfile|pyproject\.toml)$/i);

  const hasCode = sourceFiles.length > 0;
  if (opts.complete && hasCode) {
    if (!hasReadme) push(issues, { id: "no-readme", severity: "medium" });
    if (!hasLicense && sourceFiles.length >= 5) push(issues, { id: "no-license", severity: "low" });
    if (!hasGitignore && present.some((p) => p.includes(".git/") === false)) push(issues, { id: "no-gitignore", severity: "medium" });
    if (testFiles.length === 0 && sourceFiles.length >= 5) push(issues, { id: "no-tests", severity: "high" });
    else if (testFiles.length > 0 && sourceFiles.length >= 10) {
      const ratio = testFiles.length / sourceFiles.length;
      if (ratio < LIMITS.lowTestRatio) push(issues, { id: "low-tests", severity: "medium", value: Math.round(ratio * 100) });
    }
    if (!hasCi && sourceFiles.length >= 15) push(issues, { id: "no-ci", severity: "low" });
    if (needsLock && !hasLock) push(issues, { id: "no-lockfile", severity: "medium" });
  }

  // Единообразие имён файлов.
  const styles = new Map<NameStyle, number>();
  for (const f of sourceFiles) {
    const s = nameStyle(f.path);
    if (s) styles.set(s, (styles.get(s) ?? 0) + 1);
  }
  const styled = [...styles.values()].reduce((a, b) => a + b, 0);
  let namingOk = true;
  if (styled >= 8) {
    const top = [...styles.entries()].sort((a, b) => b[1] - a[1]);
    // PascalCase для компонентов рядом с kebab/camel — норма, поэтому мерим только против общей доли.
    const share = top[0][1] / styled;
    if (share < 0.7 && !(top.length === 2 && top.some(([s]) => s === "pascal") && share >= 0.55)) {
      namingOk = false;
      push(issues, { id: "mixed-naming", severity: "low", value: Math.round(share * 100), extra: top.map(([s, n]) => `${s} ${n}`).join(", ") });
    }
  }

  // Точные копии файлов.
  const seen = new Map<string, string>();
  for (const f of code) {
    if (f.text.length < 500) continue;
    const key = f.text.replace(/\s+/g, " ").trim();
    const first = seen.get(key);
    if (first) push(issues, { id: "duplicates", severity: "medium", file: f.path, extra: first });
    else seen.set(key, f.path);
  }

  // Мусор в дереве.
  for (const p of present) {
    if (/(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(p) || /\.(log|swp|orig|rej|bak)$/i.test(p)) push(issues, { id: "junk-files", severity: "low", file: p });
  }

  const { score, grade } = scoreIssues(issues);

  const strengths: Strength[] = [];
  if (opts.complete && hasCode) {
    if (hasReadme) strengths.push({ id: "readme" });
    if (hasLicense) strengths.push({ id: "license" });
    if (hasGitignore) strengths.push({ id: "gitignore" });
    if (testFiles.length > 0 && !issues.some((i) => i.id === "low-tests")) strengths.push({ id: "tests" });
    if (hasCi) strengths.push({ id: "ci" });
    if (needsLock && hasLock) strengths.push({ id: "lockfile" });
  }
  if (code.length >= 5 && !sawBigFile) strengths.push({ id: "small-files" });
  if (code.length >= 5 && !sawLongFn) strengths.push({ id: "short-functions" });
  if (code.length >= 5 && graph.cycles.length === 0) strengths.push({ id: "no-cycles" });
  if (code.length >= 5 && !sawComplex) strengths.push({ id: "simple-functions" });
  if (styled >= 8 && namingOk) strengths.push({ id: "naming" });
  if (hasCode && !crowded && !issues.some((i) => i.id === "crowded-root" || i.id === "deep-tree")) strengths.push({ id: "layout" });

  const order: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
  issues.sort((a, b) => order[a.severity] - order[b.severity] || (b.value ?? 0) - (a.value ?? 0));

  return {
    score,
    grade,
    issues,
    strengths,
    files: files.length,
    codeLines,
  };
}
