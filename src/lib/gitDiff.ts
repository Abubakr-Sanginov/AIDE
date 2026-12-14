// Разбор унифицированного diff из `git diff`: куски, строки для пометок в редакторе и
// сборка патча одного куска обратно для `git apply`. Без импортов — покрыто tests/git-diff.test.ts.

export type ChangeKind = "added" | "modified" | "removed";

export interface DiffHunk {
  /** Строка заголовка как её печатает git: `@@ -12,3 +12,5 @@ ...`. */
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  /** Тело куска: строки с префиксом " ", "+" или "-" (хвостовой \r сохранён). */
  lines: string[];
}

export interface FileDiff {
  /** Путь относительно корня репозитория, как в git. */
  path: string;
  /** Строки заголовка файла до первого куска: `diff --git`, `index`, `---`, `+++`. */
  prefix: string[];
  hunks: DiffHunk[];
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** Снимает кавычки, которые git ставит вокруг «неудобных» путей. Не-ASCII имена
 * приходят без экранирования: diff запрашивается с `core.quotepath=false`. */
export function unquotePath(value: string): string {
  const text = value.trim();
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) {
    return text.slice(1, -1).replace(/\\(["\\])/g, "$1");
  }
  return text;
}

/** `b/src/app.ts` → `src/app.ts`; `/dev/null` остаётся как есть. */
export function stripDiffPrefix(value: string): string {
  const text = unquotePath(value);
  return text.startsWith("a/") || text.startsWith("b/") ? text.slice(2) : text;
}

/**
 * Разбирает вывод `git diff` в файлы и куски. Строки тела сохраняются байт в байт
 * (включая `\r` у репозиториев с CRLF), чтобы собранный обратно патч применился без искажений.
 */
export function parseUnifiedDiff(text: string): FileDiff[] {
  const files: FileDiff[] = [];
  let file: FileDiff | null = null;
  let hunk: DiffHunk | null = null;

  for (const raw of text.split("\n")) {
    if (raw.startsWith("diff --git ")) {
      file = { path: "", prefix: [raw], hunks: [] };
      files.push(file);
      hunk = null;
      continue;
    }
    if (!file) continue;

    if (raw.startsWith("--- ") && !hunk) {
      const path = stripDiffPrefix(raw.slice(4));
      if (path !== "/dev/null" && !file.path) file.path = path;
      file.prefix.push(raw);
      continue;
    }
    if (raw.startsWith("+++ ") && !hunk) {
      const path = stripDiffPrefix(raw.slice(4));
      if (path !== "/dev/null") file.path = path;
      file.prefix.push(raw);
      continue;
    }

    const header = HUNK_HEADER.exec(raw);
    if (header) {
      hunk = {
        header: raw,
        oldStart: Number(header[1]),
        oldLines: header[2] === undefined ? 1 : Number(header[2]),
        newStart: Number(header[3]),
        newLines: header[4] === undefined ? 1 : Number(header[4]),
        lines: [],
      };
      file.hunks.push(hunk);
      continue;
    }

    if (hunk) {
      hunk.lines.push(raw);
      continue;
    }
    file.prefix.push(raw);
  }

  // Последний элемент split("\n") — пустая строка после завершающего перевода.
  for (const item of files) {
    for (const part of item.hunks) {
      while (part.lines.length > 0 && part.lines[part.lines.length - 1] === "") part.lines.pop();
    }
  }
  return files.filter((item) => item.path !== "");
}

/**
 * Патч одного куска: заголовки файла + сам кусок. Ровно это уходит на stage/discard —
 * бэкенд проверяет один путь и один кусок, поэтому «лишнего» в патч попасть не может.
 */
export function buildHunkPatch(file: FileDiff, hunk: DiffHunk): string {
  return [...file.prefix, hunk.header, ...hunk.lines].join("\n") + "\n";
}

/**
 * Номера строк нового файла и вид правки — для полосок в редакторе.
 * Удалённая строка помечается на том месте, где она была (для конца файла — на последней строке).
 */
export function changedLines(hunks: DiffHunk[], lineCount = Number.MAX_SAFE_INTEGER): Map<number, ChangeKind> {
  const marks = new Map<number, ChangeKind>();
  const rank: Record<ChangeKind, number> = { removed: 1, added: 2, modified: 3 };
  const mark = (line: number, kind: ChangeKind) => {
    const at = Math.max(1, Math.min(line, lineCount));
    const before = marks.get(at);
    if (!before || rank[kind] > rank[before]) marks.set(at, kind);
  };

  for (const hunk of hunks) {
    let line = hunk.newStart;
    let removed = 0;
    for (const raw of hunk.lines) {
      if (raw.startsWith("\\")) continue;
      if (raw.startsWith("-")) {
        removed += 1;
        continue;
      }
      if (raw.startsWith("+")) {
        // Первое добавление на месте удаления — это замена, следующие — вставка.
        const kind: ChangeKind = removed > 0 ? "modified" : "added";
        if (removed > 0) removed -= 1;
        mark(line, kind);
        line += 1;
        continue;
      }
      // Контекст: удаления без пары означают пропажу строки именно здесь.
      if (removed > 0) {
        mark(line, "removed");
        removed = 0;
      }
      line += 1;
    }
    if (removed > 0) mark(line - 1, "removed");
  }
  return marks;
}
