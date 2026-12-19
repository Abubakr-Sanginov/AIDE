// Структура файла: функции, классы, типы и заголовки. Разбор построчный, по шаблонам — без полноценного
// парсера, поэтому он быстрый и работает на недописанном коде. Вложенность определяется отступами.

export type SymbolKind =
  | "class"
  | "interface"
  | "type"
  | "enum"
  | "function"
  | "method"
  | "const"
  | "struct"
  | "trait"
  | "impl"
  | "module"
  | "heading";

export interface OutlineSymbol {
  name: string;
  kind: SymbolKind;
  /** Номер строки с 1. */
  line: number;
  /** Глубина вложенности (0 — верхний уровень). */
  depth: number;
}

interface Rule {
  re: RegExp;
  kind: SymbolKind;
  /** Номер группы с именем (по умолчанию 1). */
  group?: number;
}

const KEYWORDS = new Set(["if", "for", "while", "switch", "catch", "return", "function", "constructor_", "else", "do", "with", "super", "new", "typeof", "await", "yield"]);

const TS_RULES: Rule[] = [
  { re: /^(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/, kind: "class" },
  { re: /^(?:export\s+)?(?:declare\s+)?interface\s+([A-Za-z_$][\w$]*)/, kind: "interface" },
  { re: /^(?:export\s+)?(?:declare\s+)?type\s+([A-Za-z_$][\w$]*)\s*(?:<[^=]*>)?\s*=/, kind: "type" },
  { re: /^(?:export\s+)?(?:declare\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)/, kind: "enum" },
  { re: /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/, kind: "function" },
  {
    re: /^(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[A-Za-z_$][\w$]*\s*=>)/,
    kind: "function",
  },
  { re: /^(?:export\s+)?namespace\s+([A-Za-z_$][\w$.]*)/, kind: "module" },
];

const TS_METHOD = /^(?:(?:public|private|protected|static|async|readonly|override|abstract|get|set)\s+)*(#?[A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\([^;]*$/;

const RULES: Record<string, Rule[]> = {
  ts: TS_RULES,
  py: [
    { re: /^class\s+([A-Za-z_]\w*)/, kind: "class" },
    { re: /^(?:async\s+)?def\s+([A-Za-z_]\w*)/, kind: "function" },
  ],
  rs: [
    { re: /^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:const\s+)?(?:unsafe\s+)?fn\s+([A-Za-z_]\w*)/, kind: "function" },
    { re: /^(?:pub(?:\([^)]*\))?\s+)?struct\s+([A-Za-z_]\w*)/, kind: "struct" },
    { re: /^(?:pub(?:\([^)]*\))?\s+)?enum\s+([A-Za-z_]\w*)/, kind: "enum" },
    { re: /^(?:pub(?:\([^)]*\))?\s+)?(?:unsafe\s+)?trait\s+([A-Za-z_]\w*)/, kind: "trait" },
    { re: /^(?:pub(?:\([^)]*\))?\s+)?type\s+([A-Za-z_]\w*)/, kind: "type" },
    { re: /^(?:pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z_]\w*)/, kind: "module" },
    { re: /^(?:unsafe\s+)?impl(?:<[^>]*>)?\s+([^{]+?)\s*(?:\{|where\b|$)/, kind: "impl" },
  ],
  go: [
    { re: /^func\s+\(\s*\w+\s+\*?([A-Za-z_]\w*)[^)]*\)\s*([A-Za-z_]\w*)/, kind: "method", group: 0 },
    { re: /^func\s+([A-Za-z_]\w*)/, kind: "function" },
    { re: /^type\s+([A-Za-z_]\w*)\s+struct\b/, kind: "struct" },
    { re: /^type\s+([A-Za-z_]\w*)\s+interface\b/, kind: "interface" },
    { re: /^type\s+([A-Za-z_]\w*)/, kind: "type" },
  ],
  java: [
    { re: /^(?:(?:public|private|protected|static|final|abstract|sealed|data|open|internal)\s+)*(?:class|record|object)\s+([A-Za-z_]\w*)/, kind: "class" },
    { re: /^(?:(?:public|private|protected|static|sealed|internal)\s+)*interface\s+([A-Za-z_]\w*)/, kind: "interface" },
    { re: /^(?:(?:public|private|protected|static|internal)\s+)*enum\s+(?:class\s+)?([A-Za-z_]\w*)/, kind: "enum" },
    { re: /^(?:(?:public|private|protected|static|internal|override|suspend)\s+)*fun\s+(?:<[^>]*>\s*)?(?:[\w.]+\.)?([A-Za-z_]\w*)/, kind: "function" },
  ],
  rb: [
    { re: /^class\s+([A-Z]\w*)/, kind: "class" },
    { re: /^module\s+([A-Z]\w*)/, kind: "module" },
    { re: /^def\s+(?:self\.)?([A-Za-z_]\w*[?!=]?)/, kind: "function" },
  ],
};

const EXT_TO_SET: Record<string, string> = {
  ts: "ts", tsx: "ts", mts: "ts", cts: "ts", js: "ts", jsx: "ts", mjs: "ts", cjs: "ts",
  py: "py", rs: "rs", go: "go", java: "java", kt: "java", kts: "java", cs: "java", rb: "rb",
  md: "md", mdx: "md",
};

function extOf(path: string): string {
  const base = path.replace(/\\/g, "/").split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

/** Поддерживает ли файл разбор структуры. */
export function hasOutline(path: string): boolean {
  return extOf(path) in EXT_TO_SET;
}

function indentOf(line: string): number {
  let n = 0;
  for (const ch of line) {
    if (ch === " ") n++;
    else if (ch === "\t") n += 4;
    else break;
  }
  return n;
}

function markdownOutline(lines: string[], max: number): OutlineSymbol[] {
  const out: OutlineSymbol[] = [];
  let fence = false;
  for (let i = 0; i < lines.length && out.length < max; i++) {
    const l = lines[i];
    if (/^\s{0,3}(```|~~~)/.test(l)) {
      fence = !fence;
      continue;
    }
    if (fence) continue;
    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(l);
    if (m) out.push({ name: m[2], kind: "heading", line: i + 1, depth: m[1].length - 1 });
  }
  return out;
}

/** Структура файла. Неизвестный тип файла → пустой список. */
export function extractOutline(path: string, text: string, max = 2000): OutlineSymbol[] {
  const set = EXT_TO_SET[extOf(path)];
  if (!set) return [];
  const lines = text.split(/\r?\n/);
  if (set === "md") return markdownOutline(lines, max);
  const rules = RULES[set];
  const out: OutlineSymbol[] = [];
  /** Открытые символы с отступом: по ним считается вложенность и «мы внутри класса». */
  const stack: { indent: number; kind: SymbolKind }[] = [];
  let blockComment = false;

  for (let i = 0; i < lines.length && out.length < max; i++) {
    const raw = lines[i];
    if (raw.length > 400) continue;
    const t = raw.trim();
    if (t === "") continue;
    if (blockComment) {
      if (t.includes("*/")) blockComment = false;
      continue;
    }
    if (t.startsWith("/*")) {
      if (!t.includes("*/", 2)) blockComment = true;
      continue;
    }
    if (t.startsWith("//") || t.startsWith("*") || (set === "py" || set === "rb" ? t.startsWith("#") : false)) continue;

    const indent = indentOf(raw);
    // Закрывающая скобка на уровне символа закрывает его; прочие строки с меньшим отступом — тоже.
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    if (t.startsWith("}") || t.startsWith(")")) continue;

    let hit: OutlineSymbol | null = null;
    for (const rule of rules) {
      const m = rule.re.exec(t);
      if (!m) continue;
      const name = rule.group === 0 ? `${m[1]}.${m[2]}` : m[rule.group ?? 1];
      if (!name) continue;
      let kind = rule.kind;
      // Функция внутри класса — метод.
      if (kind === "function" && stack.length && ["class", "impl", "trait", "struct"].includes(stack[stack.length - 1].kind)) kind = "method";
      hit = { name: name.trim(), kind, line: i + 1, depth: stack.length };
      break;
    }
    if (!hit && set === "ts" && stack.length && stack[stack.length - 1].kind === "class") {
      const m = TS_METHOD.exec(t);
      if (m && !KEYWORDS.has(m[1]) && /[{]\s*$/.test(t)) hit = { name: m[1], kind: "method", line: i + 1, depth: stack.length };
    }
    if (hit) {
      out.push(hit);
      stack.push({ indent, kind: hit.kind });
    }
  }
  return out;
}

/** Индекс символа, внутри которого стоит курсор (последний, начавшийся не ниже строки), или -1. */
export function symbolAtLine(symbols: OutlineSymbol[], line: number): number {
  let found = -1;
  for (let i = 0; i < symbols.length; i++) {
    if (symbols[i].line <= line) found = i;
    else break;
  }
  return found;
}

export function filterOutline(symbols: OutlineSymbol[], query: string): OutlineSymbol[] {
  const q = query.trim().toLowerCase();
  return q ? symbols.filter((s) => s.name.toLowerCase().includes(q)) : symbols;
}
