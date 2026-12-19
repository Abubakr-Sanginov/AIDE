import { extractOutline } from "./outline.ts";
import { langOf } from "./projectInsight.ts";
import { isTestPath } from "./securityAudit.ts";

// Граф зависимостей между файлами и сложность функций. Разбор эвристический (регулярные выражения),
// поэтому всё, что отсюда выходит, — подсказки: динамические импорты и подключение по строке не видны.

export interface GraphFile {
  path: string;
  text: string;
}

const norm = (p: string) => p.replace(/\\/g, "/");
const dirOf = (p: string) => {
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
};
const extOf = (p: string) => {
  const b = p.split("/").pop() ?? "";
  const d = b.lastIndexOf(".");
  return d > 0 ? b.slice(d + 1).toLowerCase() : "";
};

/** Склеить путь с относительным: `a/b` + `../c` → `a/c`. Выход за корень → null. */
export function joinPath(base: string, rel: string): string | null {
  const out = base ? base.split("/") : [];
  for (const part of rel.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (!out.length) return null;
      out.pop();
    } else out.push(part);
  }
  return out.join("/");
}

// ---------- Сложность ----------

const BRANCH_C = /\b(?:if|for|while|case|catch)\b|&&|\|\||\?\?|\s\?\s/g;
const BRANCH_PY = /\b(?:if|elif|for|while|except|and|or|case)\b/g;
const BRANCH_RS = /\b(?:if|for|while|loop)\b|=>|&&|\|\|/g;

function stripNoise(line: string): string {
  return line
    .replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""')
    .replace(/\/\/.*$/, "")
    .replace(/\s#\s.*$|^\s*#.*$/, (m) => (m.trimStart().startsWith("#") ? "" : m));
}

/** Цикломатическая сложность куска кода: 1 + число ветвлений. */
export function complexityOf(code: string, ext: string): number {
  const re = ext === "py" ? BRANCH_PY : ext === "rs" ? BRANCH_RS : BRANCH_C;
  let n = 1;
  for (const raw of code.split(/\r?\n/)) {
    const t = raw.trim();
    if (t === "" || t.startsWith("//") || t.startsWith("*") || t.startsWith("/*")) continue;
    n += (stripNoise(raw).match(re) ?? []).length;
  }
  return n;
}

export interface FunctionComplexity {
  name: string;
  line: number;
  complexity: number;
  length: number;
}

/** Сложность каждой функции и метода файла (диапазон — до следующего символа того же или меньшего уровня). */
export function functionComplexities(file: GraphFile): FunctionComplexity[] {
  const ext = extOf(file.path);
  const symbols = extractOutline(file.path, file.text);
  if (!symbols.length) return [];
  const lines = file.text.split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  const out: FunctionComplexity[] = [];
  symbols.forEach((s, i) => {
    if (s.kind !== "function" && s.kind !== "method") return;
    let end = lines.length + 1;
    for (let j = i + 1; j < symbols.length; j++) {
      if (symbols[j].depth <= s.depth) {
        end = symbols[j].line;
        break;
      }
    }
    // Вложенные функции считаются отдельно, но входят и в тело внешней — как в большинстве линтеров.
    const body = lines.slice(s.line - 1, end - 1).join("\n");
    out.push({ name: s.name, line: s.line, complexity: complexityOf(body, ext), length: end - s.line });
  });
  return out;
}

// ---------- Импорты ----------

const TS_IMPORT = [
  /\bimport\s+(?:type\s+)?(?:[\w$*{}\s,]+?\s+from\s+)?["']([^"']+)["']/g,
  /\bexport\s+(?:type\s+)?(?:\*|\{[^}]*\})(?:\s+as\s+\w+)?\s+from\s+["']([^"']+)["']/g,
  /\brequire\(\s*["']([^"']+)["']\s*\)/g,
  /\bimport\(\s*["']([^"']+)["']\s*\)/g,
];

/** Что файл подключает: строки-спецификаторы (TS/JS), `.x`/`pkg.x` (Python), имена `mod` (Rust, с префиксом `mod:`). */
export function parseImports(path: string, text: string): string[] {
  const ext = extOf(path);
  const found = new Set<string>();
  if (["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts", "vue", "svelte"].includes(ext)) {
    for (const re of TS_IMPORT) for (const m of text.matchAll(re)) found.add(m[1]);
  } else if (ext === "py") {
    for (const m of text.matchAll(/^\s*from\s+(\.*[\w.]*)\s+import\s+([\w*, ()]+)/gm)) {
      const base = m[1];
      if (/^\.+$/.test(base)) {
        // `from . import a, b` — подключаются модули a и b рядом.
        for (const name of m[2].replace(/[()]/g, "").split(",")) {
          const n = name.trim().split(/\s+/)[0];
          if (n) found.add(base + n);
        }
      } else found.add(base);
    }
    for (const m of text.matchAll(/^\s*import\s+([\w.]+)/gm)) found.add(m[1]);
  } else if (ext === "rs") {
    for (const m of text.matchAll(/^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;/gm)) found.add("mod:" + m[1]);
  }
  return [...found];
}

/** Файл, на который указывает импорт, или null (внешний пакет, динамика, файла нет). */
export function resolveImport(from: string, spec: string, all: ReadonlySet<string>): string | null {
  const ext = extOf(from);
  const dir = dirOf(from);
  if (ext === "rs") {
    if (!spec.startsWith("mod:")) return null;
    const name = spec.slice(4);
    // mod.rs/lib.rs/main.rs объявляют модули рядом, остальные — во вложенной папке с именем файла.
    const base = from.split("/").pop() ?? "";
    const stem = base.replace(/\.rs$/, "");
    const homes = ["mod", "lib", "main"].includes(stem) ? [dir] : [joinPath(dir, stem) ?? "", dir];
    for (const h of homes) for (const c of [`${h}/${name}.rs`, `${h}/${name}/mod.rs`]) if (all.has(c.replace(/^\//, ""))) return c.replace(/^\//, "");
    return null;
  }
  if (ext === "py") {
    const dots = /^\.*/.exec(spec)?.[0].length ?? 0;
    const rest = spec.slice(dots).replace(/\./g, "/");
    const baseDir = dots ? (joinPath(dir, "../".repeat(Math.max(0, dots - 1))) ?? "") : "";
    const stem = joinPath(baseDir, rest);
    if (stem === null) return null;
    for (const c of [`${stem}.py`, `${stem}/__init__.py`]) if (all.has(c)) return c;
    return null;
  }
  // TS/JS
  let target: string | null;
  if (spec.startsWith("./") || spec.startsWith("../") || spec === "." || spec === "..") target = joinPath(dir, spec);
  else if (spec.startsWith("@/")) target = "src/" + spec.slice(2);
  else if (spec.startsWith("~/")) target = "src/" + spec.slice(2);
  else return null;
  if (target === null) return null;
  const noJs = target.replace(/\.(?:js|jsx|mjs|cjs)$/, "");
  const candidates = [target, ...["ts", "tsx", "js", "jsx", "mjs", "vue", "svelte"].map((e) => `${noJs}.${e}`), ...["ts", "tsx", "js", "jsx"].map((e) => `${target}/index.${e}`)];
  for (const c of candidates) if (all.has(c)) return c;
  return null;
}

export interface ImportGraph {
  /** Файл → файлы проекта, которые он подключает. */
  edges: Map<string, Set<string>>;
  /** Файл → сколько файлов его подключают. */
  fanIn: Map<string, number>;
}

export function buildGraph(files: GraphFile[]): ImportGraph {
  const paths = new Set(files.map((f) => norm(f.path)));
  const edges = new Map<string, Set<string>>();
  const fanIn = new Map<string, number>();
  for (const f of files) {
    const from = norm(f.path);
    const set = new Set<string>();
    for (const spec of parseImports(from, f.text)) {
      const to = resolveImport(from, spec, paths);
      if (to && to !== from) set.add(to);
    }
    edges.set(from, set);
    for (const to of set) fanIn.set(to, (fanIn.get(to) ?? 0) + 1);
  }
  return { edges, fanIn };
}

/** Группы файлов, которые зависят друг от друга по кругу (компоненты связности размера ≥ 2, алгоритм Тарьяна). */
export function findCycles(graph: ImportGraph, max = 20): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const cycles: string[][] = [];
  let counter = 0;
  // Итеративный обход: рекурсия на длинных цепочках переполнила бы стек.
  for (const root of graph.edges.keys()) {
    if (index.has(root)) continue;
    const work: { v: string; it: Iterator<string> }[] = [{ v: root, it: (graph.edges.get(root) ?? new Set()).values() }];
    index.set(root, counter);
    low.set(root, counter++);
    stack.push(root);
    onStack.add(root);
    while (work.length) {
      const top = work[work.length - 1];
      const next = top.it.next();
      if (!next.done) {
        const w = next.value;
        if (!index.has(w)) {
          index.set(w, counter);
          low.set(w, counter++);
          stack.push(w);
          onStack.add(w);
          work.push({ v: w, it: (graph.edges.get(w) ?? new Set()).values() });
        } else if (onStack.has(w)) low.set(top.v, Math.min(low.get(top.v) as number, index.get(w) as number));
        continue;
      }
      work.pop();
      if (work.length) {
        const parent = work[work.length - 1].v;
        low.set(parent, Math.min(low.get(parent) as number, low.get(top.v) as number));
      }
      if (low.get(top.v) === index.get(top.v)) {
        const comp: string[] = [];
        let w: string;
        do {
          w = stack.pop() as string;
          onStack.delete(w);
          comp.push(w);
        } while (w !== top.v);
        if (comp.length > 1 && cycles.length < max) cycles.push(comp.sort());
      }
    }
  }
  return cycles.sort((a, b) => b.length - a.length || a[0].localeCompare(b[0]));
}

const ENTRY =
  /(?:^|\/)(?:index|main|app|mod|lib|build|setup|conftest|__init__|__main__|vite-env\.d|globals?\.d)\.[a-z]+$|\.config\.[a-z]+$|\.d\.ts$|(?:^|\/)(?:bin|examples?|scripts?|migrations?|benches|stories)\//i;

/** Файлы кода, которые никто не подключает (кроме точек входа, тестов и конфигов). */
export function findUnusedFiles(files: GraphFile[], graph: ImportGraph, max = 50): string[] {
  const out: string[] = [];
  for (const f of files) {
    const p = norm(f.path);
    const ext = extOf(p);
    if (!["ts", "tsx", "js", "jsx", "mjs", "py", "rs", "vue", "svelte"].includes(ext)) continue;
    if (isTestPath(p) || ENTRY.test(p)) continue;
    if ((graph.fanIn.get(p) ?? 0) === 0) out.push(p);
    if (out.length >= max) break;
  }
  return out.sort();
}

export interface UnusedExport {
  file: string;
  line: number;
  name: string;
}

const EXPORT_DEF = /^\s*export\s+(?:declare\s+)?(?:async\s+)?(?:abstract\s+)?(?:function\*?|class|const|let|var|type|interface|enum)\s+([A-Za-z_$][\w$]*)/;

/** Экспорты TS/JS, чьё имя больше нигде в проекте не встречается. Имя в чужом файле — любое слово, поэтому ошибаемся в сторону «используется». */
export function findUnusedExports(files: GraphFile[], max = 50): UnusedExport[] {
  const code = files.filter((f) => ["ts", "tsx", "js", "jsx", "mjs", "vue", "svelte"].includes(extOf(f.path)));
  const usedIn = new Map<string, Set<string>>();
  for (const f of code) {
    const seen = new Set<string>();
    for (const m of f.text.matchAll(/[A-Za-z_$][\w$]*/g)) seen.add(m[0]);
    for (const w of seen) {
      let s = usedIn.get(w);
      if (!s) usedIn.set(w, (s = new Set()));
      s.add(norm(f.path));
    }
  }
  const out: UnusedExport[] = [];
  for (const f of code) {
    const p = norm(f.path);
    if (isTestPath(p) || ENTRY.test(p) || langOf(p) === null) continue;
    const lines = f.text.split(/\r?\n/);
    for (let i = 0; i < lines.length && out.length < max; i++) {
      const m = EXPORT_DEF.exec(lines[i]);
      if (!m) continue;
      const users = usedIn.get(m[1]);
      if (!users || [...users].every((u) => u === p)) out.push({ file: p, line: i + 1, name: m[1] });
    }
  }
  return out;
}

export interface GraphReport {
  edges: number;
  cycles: string[][];
  hubs: { file: string; fanIn: number }[];
  unusedFiles: string[];
  unusedExports: UnusedExport[];
}

export function analyseGraph(files: GraphFile[], opts: { hubMin?: number } = {}): GraphReport {
  const graph = buildGraph(files);
  const hubMin = opts.hubMin ?? 25;
  let edges = 0;
  for (const s of graph.edges.values()) edges += s.size;
  const hubs = [...graph.fanIn.entries()]
    .filter(([, n]) => n >= hubMin)
    .map(([file, fanIn]) => ({ file, fanIn }))
    .sort((a, b) => b.fanIn - a.fanIn);
  return { edges, cycles: findCycles(graph), hubs, unusedFiles: findUnusedFiles(files, graph), unusedExports: findUnusedExports(files) };
}
