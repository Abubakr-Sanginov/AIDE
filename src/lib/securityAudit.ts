// Аудит безопасности проекта: локальный статический разбор файлов по правилам
// из AGENTS.md (секреты в коде, опасные вызовы, конфигурация, зависимости).
//
// Модуль намеренно чистый: он не читает диск и не ходит в сеть — на вход подаются
// уже прочитанные файлы, на выходе находки. Так правила проверяются тестами.

export type Severity = "high" | "medium" | "low";

export const SEVERITIES: readonly Severity[] = ["high", "medium", "low"];
export const SEVERITY_RANK: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

export type RuleId =
  | "private-key"
  | "aws-key"
  | "github-token"
  | "provider-key"
  | "hardcoded-secret"
  | "url-credentials"
  | "eval"
  | "inner-html"
  | "dangerous-html"
  | "document-write"
  | "child-process-exec"
  | "shell-true"
  | "os-command"
  | "pickle"
  | "unsafe-yaml"
  | "tls-verify-off"
  | "cors-any"
  | "debug-on"
  | "sql-fstring"
  | "sql-template"
  | "token-in-storage"
  | "env-not-ignored"
  | "unpinned-deps"
  | "no-lockfile";

export interface AuditInputFile {
  /** Путь относительно корня проекта, с прямыми слэшами. */
  path: string;
  text: string;
}

export interface AuditFinding {
  ruleId: RuleId;
  severity: Severity;
  file: string;
  /** 1-based. */
  line: number;
  /** 1-based. */
  column: number;
  /** Строка кода с замаскированными секретами, не длиннее 200 символов. */
  snippet: string;
  /** Числовая подробность (например, сколько зависимостей не закреплено). */
  detail?: string;
}

export interface AuditReport {
  findings: AuditFinding[];
  summary: Record<Severity, number>;
  /** Сколько файлов реально разобрано. */
  files: number;
}

export interface AuditOptions {
  maxFindingsPerFile?: number;
  maxFindings?: number;
  /**
   * Все пути проекта, включая бинарники и lock-файлы: по ним проверяется
   * наличие lock-файла, хотя читать его целиком незачем.
   */
  presentFiles?: readonly string[];
}

const MAX_SNIPPET = 200;
const DEFAULT_MAX_PER_FILE = 40;
const DEFAULT_MAX_TOTAL = 1500;

// ---------------------------------------------------------------------------
// Какие файлы вообще смотрим
// ---------------------------------------------------------------------------

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".hg",
  ".svn",
  ".claude",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".turbo",
  ".cache",
  ".parcel-cache",
  "dist",
  "build",
  "out",
  "target",
  "coverage",
  "vendor",
  "pods",
  ".venv",
  "venv",
  "site-packages",
  "__pycache__",
  ".mypy_cache",
  ".pytest_cache",
  ".gradle",
  ".idea",
  "brag-output",
  "playwright-report",
  "test-results",
]);

const SKIP_FILE = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|composer\.lock|cargo\.lock|poetry\.lock|gemfile\.lock)$/i;

const SKIP_SUFFIX = /\.(?:min\.js|min\.css|map|lock|bundle\.js|chunk\.js|svg|png|jpe?g|gif|webp|ico|avif|bmp|woff2?|ttf|otf|eot|mp[34]|webm|mov|wav|mp3|ogg|pdf|zip|gz|tgz|7z|rar|exe|dll|so|dylib|class|jar|wasm|node|bin|dat|db|sqlite3?)$/i;

const TEXT_EXT = new Set([
  "ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts", "vue", "svelte", "astro",
  "py", "pyi", "go", "rs", "java", "kt", "kts", "cs", "php", "rb", "swift", "scala",
  "c", "h", "cc", "cpp", "cxx", "hpp", "hh", "m", "mm",
  "html", "htm", "xhtml", "css", "scss", "sass", "less",
  "json", "jsonc", "json5", "yaml", "yml", "toml", "ini", "cfg", "conf", "properties",
  "env", "sh", "bash", "zsh", "fish", "ps1", "bat", "cmd", "sql", "graphql", "gql",
  "xml", "gradle", "tf", "tfvars", "hcl", "dockerfile", "gitignore", "dockerignore",
  "nginx", "htaccess", "pem", "key", "crt", "cer", "csr",
]);

const TEXT_NAMES = new Set([
  "dockerfile", "makefile", "procfile", "gemfile", "rakefile", "brewfile",
  ".gitignore", ".dockerignore", ".npmrc", ".netrc", ".pypirc", ".git-credentials",
  ".env", ".env.local", ".env.production", ".env.development", ".htaccess",
]);

const MINIFIED_EXT = /\.(?:min\.js|min\.css)$/i;

/** Язык/семейство файла по имени — по нему правила решают, где применяться. */
export function langOf(path: string): string {
  const base = path.split("/").pop()?.toLowerCase() ?? "";
  if (base === "dockerfile" || base.startsWith("dockerfile.")) return "dockerfile";
  if (base === ".env" || base.startsWith(".env.")) return "env";
  if (base === ".gitignore" || base === ".dockerignore") return "gitignore";
  if (base === "package.json" || base === "package-lock.json") return "json";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1) : "";
}

/** Служебная ли папка (node_modules, dist, .git и т.п.) — внутрь не заходим. */
export function isSkippedDir(name: string): boolean {
  return SKIP_DIRS.has(name.toLowerCase());
}

/** По каким путям видно, что файл — тест или фикстура. */
const TEST_PATH = /(?:^|\/)(?:tests?|__tests__|__mocks__|spec|specs|fixtures?|testdata)\//i;
const TEST_FILE = /(?:\.(?:test|spec)\.[a-z0-9]+$|_test\.(?:py|go|rs|ts)$|^test_.*\.py$)/i;

/**
 * Файл — тест или фикстура. В них опасный код и поддельные ключи лежат
 * строками-примерами (`file("src/x.ts", ["eval(v);"])`), поэтому совпадение
 * внутри кавычек здесь считается образцом, а не настоящей уязвимостью.
 * Всё, что в тесте написано кодом, а не строкой, проверяется как обычно.
 */
export function isTestPath(path: string): boolean {
  const normalized = path.replace(/\\/g, "/");
  return TEST_PATH.test(normalized) || TEST_FILE.test(normalized);
}

/** Смотрим ли такой файл (бинарники, сгенерированное и чужие папки — нет). */
export function isScannable(path: string): boolean {
  const normalized = path.replace(/\\/g, "/");
  const segments = normalized.toLowerCase().split("/");
  const base = segments[segments.length - 1];
  if (!base) return false;
  if (segments.slice(0, -1).some((s) => SKIP_DIRS.has(s))) return false;
  if (SKIP_FILE.test(normalized) || SKIP_SUFFIX.test(base) || MINIFIED_EXT.test(base)) return false;
  if (TEXT_NAMES.has(base) || base.startsWith(".env.")) return true;
  if (base.startsWith(".") && !base.slice(1).includes(".")) return TEXT_NAMES.has(base);
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return TEXT_NAMES.has(base);
  return TEXT_EXT.has(base.slice(dot + 1));
}

// ---------------------------------------------------------------------------
// Маскировка
// ---------------------------------------------------------------------------

/**
 * Значение секрета для показа: несколько первых символов и конец.
 * Полное значение не должно попадать ни в интерфейс, ни в отчёт.
 */
export function maskValue(value: string): string {
  const inner = value.replace(/^["'`]/, "").replace(/["'`]$/, "");
  if (inner.length < 8) return "•••";
  return inner.slice(0, 3) + "•••" + inner.slice(-2);
}

const PLACEHOLDER = /^(?:\$\{.*\}|<.*>|\{\{.*\}\}|%.*%?|\$[A-Z_]+|process\.env\.[A-Z0-9_]+|os\.environ.*|import\.meta\.env\.[A-Z0-9_]+|env\.[A-Z0-9_]+|xxx+|your[_-].*|change[_-]?me|placeholder|redacted|dummy|example|sample|test[_-]?key|secret|password|pass|token|api[_-]?key|none|null|nil|true|false|undefined|string|\.\.\.|---+)$/i;

function isPlaceholder(value: string): boolean {
  const inner = value.replace(/^["'`]/, "").replace(/["'`]$/, "").trim();
  if (!inner) return true;
  if (PLACEHOLDER.test(inner)) return true;
  if (/^[*.\-_]+$/.test(inner)) return true;
  return false;
}

/** Плохие значения для URL-логинов: это примеры из документации, а не настоящие ключи. */
function isFakeCredential(user: string, pass: string): boolean {
  if (isPlaceholder(pass)) return true;
  const fakeUser = /^(?:user|username|login|admin|root|name|test|example|demo)$/i.test(user);
  const fakePass = /^(?:pass|password|passwd|pwd|secret|changeme|example|demo|test|1234|12345|123456)$/i.test(pass);
  return fakeUser && fakePass;
}

// ---------------------------------------------------------------------------
// Правила по строкам
// ---------------------------------------------------------------------------

interface LineRule {
  id: RuleId;
  severity: Severity;
  /** Обязательно с флагом g: по строке идём matchAll. */
  re: RegExp;
  /** Номер группы, которую надо замаскировать в сниппете. Без него строка показывается как есть. */
  mask?: number;
  /** Расширения, к которым правило применимо (пусто — ко всем текстовым). */
  langs?: string[];
  /** Не смотрим строки-комментарии (для правил про код). */
  skipComment?: boolean;
  /** Строка-пример или тестовая заглушка: для токенов такие совпадения не считаем. */
  skipLine?: RegExp;
  /** Файлы, которые правилу не интересны. */
  skipFiles?: RegExp;
  /** Дополнительный фильтр: вернуть false, чтобы не показывать находку. */
  accept?: (match: RegExpExecArray, line: string) => boolean;
  maxPerFile?: number;
}

const NO_ENV_LIKE = /(?:^|\/)\.env(?:\.|$)|\.(?:example|sample|template)$/i;
const DOCS = /\.(?:md|mdx|markdown|rst|txt|adoc)$/i;
/** Тестовые заглушки и примеры: токен в строке assert — это не утёкший ключ. */
const FIXTURE = /assert|expect\(|fixture|example|sample|dummy|fake|redact_secrets|looks_like_secret/i;

/**
 * Значение похоже на настоящий случайный ключ. Заглушки из тестов и примеров
 * (`sk-ant-oat01-AAAA…`, `sk-proj-abcdefghijklmnop…`) случайными не выглядят:
 * в них длинные повторы, алфавитные последовательности или слова-маркеры.
 * Иначе аудит находит собственные фикстуры и перестаёт быть полезным.
 */
export function isPlausibleToken(value: string): boolean {
  const body = value.replace(/^(?:sk-(?:ant-|proj-)?|github_pat_|gh[pousr]_|glpat-|xox[abprs]-|AKIA|ASIA|AIza)/, "");
  if (body.length < 16) return false;
  if (/(?:test|dummy|example|sample|fake|redact|placeholder|changeme|your[_-])/i.test(body)) return false;
  if (/(.)\1{5,}/.test(body)) return false;
  if (/(?:abcdefgh|ijklmnop|qrstuvwx|zyxwvuts|12345678|98765432|ABCDEFGH)/i.test(body)) return false;
  if (new Set(body).size < 8) return false;
  return true;
}

/**
 * Заголовок ключа без правдоподобного тела — макет. Настоящий PEM либо
 * заканчивается на этом заголовке (тело начнётся со следующей строки), либо
 * несёт длинную base64-строку сразу за ним.
 */
function looksLikeRealPem(line: string, match: RegExpExecArray): boolean {
  const rest = line.slice((match.index ?? 0) + match[0].length);
  if (!rest.replace(/^[\s"'`;,\\]+/, "")) return true;
  return /[A-Za-z0-9+/=]{40,}/.test(rest);
}

const RULES: LineRule[] = [
  {
    id: "private-key",
    severity: "high",
    re: /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/g,
    skipFiles: DOCS,
    accept: (m, line) => looksLikeRealPem(line, m),
  },
  {
    id: "aws-key",
    severity: "high",
    re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    mask: 0,
    accept: (m) => isPlausibleToken(m[0]),
    skipFiles: NO_ENV_LIKE,
    skipLine: FIXTURE,
  },
  {
    id: "github-token",
    severity: "high",
    re: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
    mask: 0,
    accept: (m) => isPlausibleToken(m[0]),
    skipFiles: NO_ENV_LIKE,
    skipLine: FIXTURE,
  },
  {
    id: "provider-key",
    severity: "high",
    re: /\b(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{30,}|xox[abprs]-[A-Za-z0-9-]{10,}|glpat-[A-Za-z0-9_-]{20,})\b/g,
    mask: 0,
    accept: (m) => isPlausibleToken(m[0]),
    skipFiles: NO_ENV_LIKE,
    skipLine: FIXTURE,
  },
  {
    id: "hardcoded-secret",
    severity: "high",
    re: /\b(?:api[_-]?key|access[_-]?key|secret(?:[_-]?key)?|client[_-]?secret|auth[_-]?token|private[_-]?key|password|passwd|pwd)\b\s*[:=]\s*("[^"\n]{8,}"|'[^'\n]{8,}'|`[^`\n]{8,}`)/gi,
    mask: 1,
    skipFiles: new RegExp(NO_ENV_LIKE.source + "|" + DOCS.source + "|" + String.raw`\.(?:lock|pem|key|crt|cer|p12|pfx|keystore|jks)$`, "i"),
    accept: (m) => !isPlaceholder(m[1] ?? ""),
  },
  {
    id: "url-credentials",
    severity: "medium",
    re: /\b[a-z][a-z0-9+.-]*:\/\/([^/\s:@]+):([^/\s@"'`]{3,})@/gi,
    mask: 2,
    skipFiles: DOCS,
    accept: (m) => !isFakeCredential(m[1] ?? "", m[2] ?? ""),
  },
  {
    id: "eval",
    severity: "high",
    re: /(?<![.\w])eval\s*\(/g,
    langs: ["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts", "vue", "svelte", "html", "htm"],
    skipComment: true,
  },
  {
    id: "inner-html",
    severity: "medium",
    re: /\.innerHTML\s*\+?=/g,
    langs: ["ts", "tsx", "js", "jsx", "mjs", "cjs", "vue", "svelte", "html", "htm"],
    skipComment: true,
  },
  {
    id: "dangerous-html",
    severity: "high",
    re: /dangerouslySetInnerHTML/g,
    langs: ["tsx", "jsx", "ts", "js", "mjs"],
    skipComment: true,
  },
  {
    id: "document-write",
    severity: "medium",
    re: /\bdocument\.write(?:ln)?\s*\(/g,
    langs: ["ts", "tsx", "js", "jsx", "mjs", "cjs", "html", "htm", "vue", "svelte"],
    skipComment: true,
  },
  {
    id: "child-process-exec",
    severity: "high",
    re: /child_process\s*\.\s*(?:exec|execSync)\s*\(/g,
    langs: ["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts"],
    skipComment: true,
  },
  {
    id: "shell-true",
    severity: "high",
    re: /\bsubprocess\.[A-Za-z_]+\([^)]*\bshell\s*=\s*True/g,
    langs: ["py", "pyi"],
    skipComment: true,
  },
  {
    id: "os-command",
    severity: "high",
    re: /\bos\.(?:system|popen|spawnl|spawnv|spawnlp)\s*\(/g,
    langs: ["py", "pyi"],
    skipComment: true,
  },
  {
    id: "pickle",
    severity: "high",
    re: /\bpickle\.loads?\s*\(/g,
    langs: ["py", "pyi"],
    skipComment: true,
  },
  {
    id: "unsafe-yaml",
    severity: "high",
    re: /\byaml\.load\s*\(/g,
    langs: ["py", "pyi"],
    skipComment: true,
    accept: () => true,
  },
  {
    id: "tls-verify-off",
    severity: "high",
    re: /(?:\bverify\s*=\s*False\b|\brejectUnauthorized\s*:\s*false\b|NODE_TLS_REJECT_UNAUTHORIZED\s*[=:]\s*['"]?0)/g,
    skipComment: true,
    skipFiles: DOCS,
  },
  {
    id: "cors-any",
    severity: "high",
    re: /(?:Access-Control-Allow-Origin['"]?\s*[:,]\s*['"]\*['"]|origin\s*:\s*['"]\*['"]|cors\(\s*\))/g,
    skipComment: true,
    skipFiles: DOCS,
  },
  {
    id: "debug-on",
    severity: "low",
    re: /(?:app\.run\([^)]*\bdebug\s*=\s*True|\bDEBUG\s*=\s*True\b)/g,
    skipComment: true,
    skipFiles: NO_ENV_LIKE,
  },
  {
    id: "sql-fstring",
    severity: "high",
    re: /\b(?:execute|executemany|raw)\s*\(\s*f["']/g,
    langs: ["py", "pyi"],
    skipComment: true,
  },
  {
    id: "sql-template",
    severity: "medium",
    re: /\.(?:query|execute|raw|exec)\s*\(\s*[`'][^`']*\$\{/g,
    langs: ["ts", "tsx", "js", "jsx", "mjs", "cjs"],
    skipComment: true,
  },
  {
    id: "token-in-storage",
    severity: "high",
    re: /localStorage\s*\.\s*(?:getItem|setItem|removeItem)\s*\(\s*['"](?:token|access[_-]?token|refresh[_-]?token|jwt|role|isAdmin|isLoggedIn|password)['"]/gi,
    langs: ["ts", "tsx", "js", "jsx", "mjs", "cjs", "vue", "svelte", "html"],
    skipComment: true,
  },
];

const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*|#(?!\!|include)|<!--|--\s|;)/;

/**
 * Правила, для которых совпадение внутри строки — это как раз секрет:
 * кавычки там не признак текста, а часть значения.
 */
const SECRET_IN_STRING: ReadonlySet<RuleId> = new Set<RuleId>([
  "private-key",
  "aws-key",
  "github-token",
  "provider-key",
  "hardcoded-secret",
  "url-credentials",
  "cors-any",
  "token-in-storage",
]);

/** Находится ли позиция внутри строкового литерала (грубая, но полезная проверка). */
export function insideStringLiteral(line: string, index: number): boolean {
  let single = false;
  let double = false;
  let tick = false;
  for (let i = 0; i < index && i < line.length; i++) {
    const ch = line[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "'") single = !single;
    else if (ch === '"') double = !double;
    else if (ch === "`") tick = !tick;
  }
  return single || double || tick;
}

/**
 * Совпадение внутри литерала регулярного выражения — это шаблон, а не вызов:
 * `re: /dangerouslySetInnerHTML/g` сам по себе ничего не рендерит, а `eval(`
 * в регулярке ничего не выполняет.
 */
export function insideRegexLiteral(line: string, index: number): boolean {
  let i = 0;
  while (i < index) {
    const ch = line[i];
    // Строки пропускаем целиком: в них и `//`, и `/.../` — просто текст.
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      i++;
      while (i < line.length && line[i] !== quote) {
        if (line[i] === "\\") i++;
        i++;
      }
      i++;
      continue;
    }
    if (ch !== "/") {
      i++;
      continue;
    }
    if (line[i + 1] === "/" || line[i + 1] === "*") return false;
    if (!canStartRegex(line, i)) {
      i++;
      continue;
    }
    let j = i + 1;
    let inClass = false;
    let closed = -1;
    while (j < line.length) {
      const c = line[j];
      if (c === "\\") {
        j += 2;
        continue;
      }
      if (c === "[") inClass = true;
      else if (c === "]") inClass = false;
      else if (c === "/" && !inClass) {
        closed = j;
        break;
      }
      j++;
    }
    if (closed < 0) {
      i++;
      continue;
    }
    if (index > i && index < closed) return true;
    i = closed + 1;
  }
  return false;
}

/** Перед `/` стоит то, после чего начинается литерал регулярного выражения. */
function canStartRegex(line: string, i: number): boolean {
  let k = i - 1;
  while (k >= 0 && /\s/.test(line[k])) k--;
  if (k < 0) return true;
  if (/[=(,:;[!&|?{}+\-*%<>~^]/.test(line[k])) return true;
  return /\b(?:return|typeof|case|in|of|new|delete|void|throw|else|do)$/.test(line.slice(0, k + 1));
}

/** Правило unsafe-yaml не должно срабатывать на безопасный загрузчик. */
function safeYaml(line: string): boolean {
  return /\bSafeLoader\b|\bsafe_load\b/.test(line);
}

function ruleApplies(rule: LineRule, path: string, lang: string): boolean {
  if (rule.skipFiles?.test(path)) return false;
  if (!rule.langs) return true;
  return rule.langs.includes(lang);
}

function trimSnippet(line: string, limit = MAX_SNIPPET): string {
  const compact = line.replace(/\t/g, "  ").trim();
  return compact.length > limit ? compact.slice(0, limit - 1) + "…" : compact;
}

interface FileContext {
  path: string;
  lang: string;
  counts: Map<RuleId, number>;
  maxPerFile: number;
}

function pushFinding(out: AuditFinding[], f: AuditFinding, ctx: FileContext, maxTotal: number): boolean {
  out.push(f);
  ctx.counts.set(f.ruleId, (ctx.counts.get(f.ruleId) ?? 0) + 1);
  return out.length < maxTotal;
}

function auditFile(file: AuditInputFile, ctx: FileContext, out: AuditFinding[], maxTotal: number): void {
  const lines = file.text.split(/\r?\n/);
  // Минифицированный файл: одна гигантская строка — разбирать бессмысленно.
  if (lines.length <= 3 && (lines[0]?.length ?? 0) > 4000) return;
  const applicable = RULES.filter((r) => ruleApplies(r, file.path, ctx.lang));
  const testFile = isTestPath(file.path);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.length > 4000) continue;
    const isComment = COMMENT_LINE.test(line);
    for (const rule of applicable) {
      if (rule.skipComment && isComment) continue;
      if (rule.skipLine?.test(line)) continue;
      if (rule.id === "unsafe-yaml" && safeYaml(line)) continue;
      const cap = rule.maxPerFile ?? DEFAULT_MAX_PER_FILE;
      if ((ctx.counts.get(rule.id) ?? 0) >= cap) continue;
      for (const match of line.matchAll(rule.re)) {
        if (match.index === undefined) continue;
        if (rule.accept && !rule.accept(match, line)) continue;
        // В тестах опасный код и ключи лежат строками-примерами: это образец, не нарушение.
        if (testFile && insideStringLiteral(line, match.index)) continue;
        if (!SECRET_IN_STRING.has(rule.id) && insideStringLiteral(line, match.index)) continue;
        // Шаблон внутри регулярного выражения ничего не вызывает и не рендерит.
        if (insideRegexLiteral(line, match.index)) continue;
        const groupIndex = rule.mask ?? 0;
        const secret = match[groupIndex] ?? match[0];
        const secretAt = line.indexOf(secret, match.index);
        const column = (secretAt >= 0 ? secretAt : match.index) + 1;
        const snippet = rule.mask === undefined
          ? trimSnippet(line)
          : trimSnippet(line.slice(0, secretAt) + maskValue(secret) + line.slice(secretAt + secret.length));
        const finding: AuditFinding = {
          ruleId: rule.id,
          severity: rule.severity,
          file: file.path,
          line: i + 1,
          column,
          snippet,
        };
        if (!pushFinding(out, finding, ctx, maxTotal)) return;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Проверки проекта целиком
// ---------------------------------------------------------------------------

function normalize(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\//, "");
}

function globToRegExp(pattern: string): RegExp {
  let out = "";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        // `**/` — любая глубина, включая корень; `**` — что угодно.
        if (pattern[i + 2] === "/") {
          out += "(?:.*/)?";
          i += 2;
        } else {
          out += ".*";
          i += 1;
        }
      } else {
        out += "[^/]*";
      }
    } else if (ch === "?") {
      out += "[^/]";
    } else if (/[.+^${}()|[\]\\]/.test(ch)) {
      out += "\\" + ch;
    } else {
      out += ch;
    }
  }
  return new RegExp("^" + out + "$");
}

/** Грубая, но честная проверка: покрывает ли .gitignore такой путь. */
export function gitignoreCovers(gitignore: string, path: string): boolean {
  const target = normalize(path).replace(/^\//, "");
  const base = target.split("/").pop() ?? target;
  for (const raw of gitignore.split(/\r?\n/)) {
    let pattern = raw.trim();
    if (!pattern || pattern.startsWith("#") || pattern.startsWith("!")) continue;
    if (pattern.endsWith("/")) pattern = pattern.slice(0, -1);
    if (pattern.startsWith("/")) pattern = pattern.slice(1);
    const re = globToRegExp(pattern);
    // Каталог целиком: `build/` закрывает всё внутри него.
    if (target === pattern || target.startsWith(pattern + "/")) return true;
    if (pattern.includes("/") ? re.test(target) : re.test(base) || re.test(target)) return true;
  }
  return false;
}

const LOCKFILES = ["package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml", "bun.lockb", "bun.lock"];

interface UnpinnedDeps {
  count: number;
  example: string;
}

function unpinnedDeps(text: string): UnpinnedDeps {
  let pkg: unknown;
  try {
    pkg = JSON.parse(text);
  } catch {
    return { count: 0, example: "" };
  }
  if (!pkg || typeof pkg !== "object") return { count: 0, example: "" };
  const record = pkg as Record<string, unknown>;
  let count = 0;
  let example = "";
  for (const field of ["dependencies", "devDependencies"] as const) {
    const deps = record[field];
    if (!deps || typeof deps !== "object") continue;
    for (const [name, value] of Object.entries(deps as Record<string, unknown>)) {
      if (typeof value !== "string") continue;
      const spec = value.trim();
      if (!spec) continue;
      if (/^(?:file:|link:|portal:|workspace:|git\+|git:|github:|https?:|npm:)/.test(spec)) continue;
      if (/^[\^~]|^[*x]$|^latest$|^>/.test(spec)) {
        count++;
        if (!example) example = `"${name}": "${spec}"`;
      }
    }
  }
  return { count, example };
}

export function summarize(findings: AuditFinding[]): Record<Severity, number> {
  const summary: Record<Severity, number> = { high: 0, medium: 0, low: 0 };
  for (const f of findings) summary[f.severity]++;
  return summary;
}

/** Ключ находки для списка скрытых (правило + файл + строка). */
export function findingKey(f: AuditFinding): string {
  return `${f.ruleId}|${f.file}|${f.line}`;
}

export function isIgnored(f: AuditFinding, ignored: readonly string[]): boolean {
  return ignored.includes(findingKey(f));
}

export function sortFindings(findings: AuditFinding[]): AuditFinding[] {
  return [...findings].sort(
    (a, b) =>
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      a.file.localeCompare(b.file) ||
      a.line - b.line ||
      a.ruleId.localeCompare(b.ruleId),
  );
}

export function auditProject(files: AuditInputFile[], options: AuditOptions = {}): AuditReport {
  const maxTotal = options.maxFindings ?? DEFAULT_MAX_TOTAL;
  const maxPerFile = options.maxFindingsPerFile ?? DEFAULT_MAX_PER_FILE;
  const findings: AuditFinding[] = [];

  const paths = new Set<string>();
  for (const raw of files) {
    const path = normalize(raw.path);
    if (!isScannable(path)) continue;
    paths.add(path);
  }

  for (const file of files) {
    const path = normalize(file.path);
    if (!paths.has(path)) continue;
    if (findings.length >= maxTotal) break;
    const ctx: FileContext = { path, lang: langOf(path), counts: new Map(), maxPerFile };
    auditFile({ path, text: file.text }, ctx, findings, maxTotal);
  }

  const byPath = new Map<string, string>();
  for (const file of files) byPath.set(normalize(file.path), file.text);
  const present = new Set((options.presentFiles ?? files.map((f) => f.path)).map(normalize));

  // .env лежит в проекте, но не закрыт .gitignore — значит, рискует уехать в репозиторий.
  const gitignore = byPath.get(".gitignore");
  for (const path of paths) {
    const base = path.split("/").pop() ?? "";
    if (!/^\.env(?:\.|$)/.test(base)) continue;
    if (/\.(?:example|sample|template)$/i.test(base)) continue;
    if (gitignore && gitignoreCovers(gitignore, path)) continue;
    findings.push({
      ruleId: "env-not-ignored",
      severity: "high",
      file: path,
      line: 1,
      column: 1,
      snippet: path,
    });
  }

  // Зависимости: версии закреплены и есть lock-файл.
  const manifestPath = [...paths].find((p) => p === "package.json" || p.endsWith("/package.json"));
  if (manifestPath) {
    const text = byPath.get(manifestPath) ?? "";
    const unpinned = unpinnedDeps(text);
    if (unpinned.count > 0) {
      findings.push({
        ruleId: "unpinned-deps",
        severity: "low",
        file: manifestPath,
        line: 1,
        column: 1,
        snippet: unpinned.example,
        detail: String(unpinned.count),
      });
    }
    const dir = manifestPath.slice(0, Math.max(0, manifestPath.lastIndexOf("/") + 1));
    const hasLock = [...present].some((p) => p.startsWith(dir) && LOCKFILES.includes(p.slice(dir.length)));
    if (!hasLock) {
      findings.push({
        ruleId: "no-lockfile",
        severity: "medium",
        file: manifestPath,
        line: 1,
        column: 1,
        snippet: manifestPath,
      });
    }
  }

  // Один и тот же токен не должен всплывать дважды: конкретное правило
  // (ключ провайдера, AWS, GitHub) уже назвало его точнее, чем общее.
  const tokenAt = new Set(
    findings
      .filter((f) => f.ruleId === "aws-key" || f.ruleId === "github-token" || f.ruleId === "provider-key")
      .map((f) => `${f.file}:${f.line}`),
  );
  const deduped = findings.filter((f) => f.ruleId !== "hardcoded-secret" || !tokenAt.has(`${f.file}:${f.line}`));

  const sorted = sortFindings(deduped).slice(0, maxTotal);
  return { findings: sorted, summary: summarize(sorted), files: paths.size };
}

// ---------------------------------------------------------------------------
// Фильтр и отчёт
// ---------------------------------------------------------------------------

export interface FindingFilter {
  severities?: readonly Severity[];
  query?: string;
  ignored?: readonly string[];
}

export function filterFindings(findings: readonly AuditFinding[], filter: FindingFilter = {}): AuditFinding[] {
  const severities = filter.severities;
  const query = filter.query?.trim().toLowerCase() ?? "";
  const ignored = filter.ignored ?? [];
  return findings.filter((f) => {
    if (severities && !severities.includes(f.severity)) return false;
    if (ignored.includes(findingKey(f))) return false;
    if (!query) return true;
    return (
      f.file.toLowerCase().includes(query) ||
      f.ruleId.includes(query) ||
      f.snippet.toLowerCase().includes(query)
    );
  });
}

export interface ReportLabels {
  title: string;
  project: string;
  generated: string;
  empty: string;
  summary: string;
  severity: Record<Severity, string>;
  rule: (id: RuleId) => string;
}

/** Markdown-отчёт по находкам. Секреты в нём уже замаскированы. */
export function formatReport(findings: readonly AuditFinding[], labels: ReportLabels): string {
  const head = [
    `# ${labels.title}`,
    "",
    `${labels.project}: ${labels.generated}`,
    "",
    labels.summary,
  ];
  if (!findings.length) return [...head, "", labels.empty, ""].join("\n");
  const body: string[] = [];
  for (const severity of SEVERITIES) {
    const group = findings.filter((f) => f.severity === severity);
    if (!group.length) continue;
    body.push("", `## ${labels.severity[severity]} (${group.length})`, "");
    for (const f of group) {
      body.push(`- \`${f.file}:${f.line}\` — ${labels.rule(f.ruleId)}`, "", "  ```", `  ${f.snippet}`, "  ```");
    }
  }
  return [...head, ...body, ""].join("\n");
}
