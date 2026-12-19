// Разбор унифицированного diff на куски (ханки) для окна разрешения агента:
// пользователь может одобрить правку не целиком, а только отмеченными кусками.

export type DiffLineKind = " " | "-" | "+";

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
}

export interface PreviewHunk {
  /** Путь файла, к которому относится кусок (без a/ и b/). */
  file: string;
  /** Строка заголовка @@ ... @@ как в diff. */
  header: string;
  lines: DiffLine[];
  added: number;
  removed: number;
}

function cleanPath(raw: string): string {
  const first = raw.split("\t")[0].trim();
  if (first === "/dev/null") return "";
  return first.replace(/^[ab]\//, "");
}

/**
 * Разбирает унифицированный diff в список кусков в том же порядке, в каком их нумерует
 * сервер (0 — первый кусок во всём патче). Незавершённый хвост игнорируется.
 */
export function parsePreviewHunks(diff: string): PreviewHunk[] {
  const hunks: PreviewHunk[] = [];
  let oldFile = "";
  let newFile = "";
  let cur: PreviewHunk | null = null;
  let oldLeft = 0;
  let newLeft = 0;
  const push = () => {
    if (cur) hunks.push(cur);
    cur = null;
  };
  for (const raw of diff.split("\n")) {
    if (raw.startsWith("--- ")) {
      push();
      oldFile = cleanPath(raw.slice(4));
      continue;
    }
    if (raw.startsWith("+++ ")) {
      push();
      newFile = cleanPath(raw.slice(4));
      continue;
    }
    if (newFile || oldFile) {
      const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(raw);
      if (m) {
        push();
        oldLeft = m[2] === undefined ? 1 : Number(m[2]);
        newLeft = m[4] === undefined ? 1 : Number(m[4]);
        cur = { file: newFile || oldFile, header: raw.trim(), lines: [], added: 0, removed: 0 };
        continue;
      }
      // Заголовки diff --git / index / new file ... пропускаем, пока не начался кусок.
      if (!cur || (oldLeft <= 0 && newLeft <= 0)) continue;
      if (raw.startsWith("\\")) continue; // "\ No newline at end of file"
      let kind: DiffLineKind;
      let text: string;
      if (raw.startsWith(" ")) {
        kind = " ";
        text = raw.slice(1);
        oldLeft -= 1;
        newLeft -= 1;
      } else if (raw.startsWith("-")) {
        kind = "-";
        text = raw.slice(1);
        oldLeft -= 1;
        cur.removed += 1;
      } else if (raw.startsWith("+")) {
        kind = "+";
        text = raw.slice(1);
        newLeft -= 1;
        cur.added += 1;
      } else if (raw === "") {
        kind = " ";
        text = "";
        oldLeft -= 1;
        newLeft -= 1;
      } else {
        continue;
      }
      cur.lines.push({ kind, text });
    }
  }
  push();
  return hunks;
}
