// Обзор проекта: заметки в комментариях (TODO, FIXME…) и статистика кода по языкам.
// Движок чистый — файлы читает стор, здесь только разбор текста.

export const TODO_TAGS = ["TODO", "FIXME", "HACK", "XXX", "BUG", "OPTIMIZE", "NOTE"] as const;
export type TodoTag = (typeof TODO_TAGS)[number];

export interface TodoItem {
  file: string;
  line: number;
  column: number;
  tag: TodoTag;
  text: string;
}

export interface InsightFile {
  path: string;
  text: string;
}

type CommentStyle = "slash" | "hash" | "html" | "dash" | "none";

interface Lang {
  name: string;
  style: CommentStyle;
}

const LANGS: Record<string, Lang> = {};
function reg(style: CommentStyle, name: string, exts: string): void {
  for (const e of exts.split(" ")) LANGS[e] = { name, style };
}
reg("slash", "TypeScript", "ts tsx mts cts");
reg("slash", "JavaScript", "js jsx mjs cjs");
reg("slash", "Rust", "rs");
reg("slash", "Go", "go");
reg("slash", "Java", "java");
reg("slash", "Kotlin", "kt kts");
reg("slash", "C#", "cs");
reg("slash", "C/C++", "c h cpp cc hpp cxx");
reg("slash", "Swift", "swift");
reg("slash", "PHP", "php");
reg("slash", "CSS", "css scss less");
reg("slash", "Vue/Svelte", "vue svelte");
reg("hash", "Python", "py");
reg("hash", "Ruby", "rb");
reg("hash", "Shell", "sh bash zsh ps1");
reg("hash", "YAML", "yml yaml");
reg("hash", "TOML", "toml");
reg("html", "HTML", "html htm");
reg("html", "XML", "xml svg");
reg("dash", "SQL", "sql");
reg("none", "JSON", "json jsonc");
reg("none", "Markdown", "md mdx");

export function langOf(path: string): Lang | null {
  const base = path.replace(/\\/g, "/").split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return null;
  return LANGS[base.slice(dot + 1).toLowerCase()] ?? null;
}

const LINE_PREFIX: Record<CommentStyle, string[]> = {
  slash: ["//"],
  hash: ["#"],
  html: [],
  dash: ["--"],
  none: [],
};

// Заметка считается заметкой, только если стоит в комментарии: перед тегом комментарный маркер,
// иначе идентификатор вроде `TODO_LIST` или строка «TODO» в данных дали бы ложные срабатывания.
const TODO_RE = new RegExp(
  String.raw`(?:\/\/+|#+|\/\*+|<!--|--|^\s*\*)\s*(` + TODO_TAGS.join("|") + String.raw`)\b(?:\([^)]*\))?\s*:?\s*(.*)$`,
);

function cleanTodoText(raw: string): string {
  return raw.replace(/\s*(?:\*\/|-->)\s*$/, "").trim();
}

/** Найти заметки TODO/FIXME/… в комментариях файла. */
export function findTodos(file: InsightFile, maxPerFile = 200): TodoItem[] {
  const lang = langOf(file.path);
  if (lang?.style === "none") return [];
  const out: TodoItem[] = [];
  const lines = file.text.split(/\r?\n/);
  for (let i = 0; i < lines.length && out.length < maxPerFile; i++) {
    const line = lines[i];
    if (line.length > 600 || !/[A-Z]{3,8}/.test(line)) continue;
    const m = TODO_RE.exec(line);
    if (!m) continue;
    out.push({
      file: file.path,
      line: i + 1,
      column: m.index + 1,
      tag: m[1] as TodoTag,
      text: cleanTodoText(m[2]),
    });
  }
  return out;
}

export interface LangStat {
  name: string;
  files: number;
  lines: number;
  code: number;
  comments: number;
  blank: number;
}

export interface FileStat {
  file: string;
  lines: number;
}

export interface Insight {
  todos: TodoItem[];
  languages: LangStat[];
  largest: FileStat[];
  totals: { files: number; lines: number; code: number; comments: number; blank: number };
}

/** Разложить файл на пустые, комментарные и кодовые строки (грубо: без разбора строк и регэкспов). */
export function countLines(text: string, style: CommentStyle): { lines: number; code: number; comments: number; blank: number } {
  const lines = text.split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  let code = 0;
  let comments = 0;
  let blank = 0;
  let inBlock = false;
  const prefixes = LINE_PREFIX[style];
  for (const raw of lines) {
    const l = raw.trim();
    if (l === "") {
      blank++;
      continue;
    }
    if (inBlock) {
      comments++;
      const end = style === "html" ? "-->" : "*/";
      if (l.includes(end)) inBlock = false;
      continue;
    }
    if (style === "slash" && l.startsWith("/*")) {
      comments++;
      if (!l.includes("*/", 2)) inBlock = true;
      continue;
    }
    if (style === "html" && l.startsWith("<!--")) {
      comments++;
      if (!l.includes("-->", 4)) inBlock = true;
      continue;
    }
    if (prefixes.some((p) => l.startsWith(p))) {
      // «#!» и «#include» — не комментарии.
      if (!l.startsWith("#!")) {
        comments++;
        continue;
      }
    }
    code++;
  }
  return { lines: lines.length, code, comments, blank };
}

/** Собрать заметки и статистику по набору файлов. */
export function analyse(files: InsightFile[], opts: { maxTodos?: number; topFiles?: number } = {}): Insight {
  const maxTodos = opts.maxTodos ?? 2000;
  const top = opts.topFiles ?? 10;
  const byLang = new Map<string, LangStat>();
  const sizes: FileStat[] = [];
  const todos: TodoItem[] = [];
  const totals = { files: 0, lines: 0, code: 0, comments: 0, blank: 0 };

  for (const file of files) {
    const lang = langOf(file.path);
    if (todos.length < maxTodos) todos.push(...findTodos(file, maxTodos - todos.length));
    if (!lang) continue;
    const c = countLines(file.text, lang.style);
    const stat = byLang.get(lang.name) ?? { name: lang.name, files: 0, lines: 0, code: 0, comments: 0, blank: 0 };
    stat.files++;
    stat.lines += c.lines;
    stat.code += c.code;
    stat.comments += c.comments;
    stat.blank += c.blank;
    byLang.set(lang.name, stat);
    sizes.push({ file: file.path, lines: c.lines });
    totals.files++;
    totals.lines += c.lines;
    totals.code += c.code;
    totals.comments += c.comments;
    totals.blank += c.blank;
  }

  return {
    todos: todos.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line),
    languages: [...byLang.values()].sort((a, b) => b.code - a.code || a.name.localeCompare(b.name)),
    largest: sizes.sort((a, b) => b.lines - a.lines || a.file.localeCompare(b.file)).slice(0, top),
    totals,
  };
}

export function countByTag(todos: TodoItem[]): Record<TodoTag, number> {
  const out = Object.fromEntries(TODO_TAGS.map((t) => [t, 0])) as Record<TodoTag, number>;
  for (const t of todos) out[t.tag]++;
  return out;
}

export function filterTodos(todos: TodoItem[], opts: { tag?: TodoTag; query?: string }): TodoItem[] {
  const q = (opts.query ?? "").trim().toLowerCase();
  return todos.filter(
    (t) => (!opts.tag || t.tag === opts.tag) && (!q || t.text.toLowerCase().includes(q) || t.file.toLowerCase().includes(q)),
  );
}

/** Отчёт в Markdown для вставки в задачу или чат. */
export function formatInsightReport(
  insight: Insight,
  labels: { title: string; todos: string; stats: string; none: string; language: string; files: string; code: string; comments: string; blank: string },
): string {
  const out: string[] = [`# ${labels.title}`, "", `## ${labels.stats}`, ""];
  out.push(`| ${labels.language} | ${labels.files} | ${labels.code} | ${labels.comments} | ${labels.blank} |`, "| --- | ---: | ---: | ---: | ---: |");
  for (const l of insight.languages) out.push(`| ${l.name} | ${l.files} | ${l.code} | ${l.comments} | ${l.blank} |`);
  out.push("", `## ${labels.todos}`, "");
  if (insight.todos.length === 0) out.push(labels.none);
  for (const t of insight.todos) out.push(`- **${t.tag}** \`${t.file}:${t.line}\` ${t.text}`.trimEnd());
  return out.join("\n") + "\n";
}
