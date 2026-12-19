// Закладки на строках кода. Хранятся по проекту; пути — от корня проекта, с прямыми слэшами.

export interface Bookmark {
  file: string;
  line: number;
  label: string;
}

export const MAX_BOOKMARKS = 200;

const sortKey = (a: Bookmark, b: Bookmark) => a.file.localeCompare(b.file) || a.line - b.line;

/** Поставить закладку, а если на этой строке уже есть — снять. `added` говорит, что произошло. */
export function toggleBookmark(list: Bookmark[], mark: Bookmark): { list: Bookmark[]; added: boolean } {
  const i = list.findIndex((b) => b.file === mark.file && b.line === mark.line);
  if (i >= 0) return { list: list.filter((_, k) => k !== i), added: false };
  if (list.length >= MAX_BOOKMARKS) return { list, added: false };
  return { list: [...list, { ...mark, label: mark.label.trim().slice(0, 120) }].sort(sortKey), added: true };
}

/** Закладка после той, что на (file, line), в порядке обхода по кругу; null, если закладок нет. */
export function nextBookmark(list: Bookmark[], file: string, line: number, dir: 1 | -1 = 1): Bookmark | null {
  if (!list.length) return null;
  const sorted = [...list].sort(sortKey);
  if (dir === 1) return sorted.find((b) => b.file.localeCompare(file) > 0 || (b.file === file && b.line > line)) ?? sorted[0];
  const before = sorted.filter((b) => b.file.localeCompare(file) < 0 || (b.file === file && b.line < line));
  return before[before.length - 1] ?? sorted[sorted.length - 1];
}

export function parseBookmarks(raw: unknown): Bookmark[] {
  if (!Array.isArray(raw)) return [];
  const out: Bookmark[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const { file, line, label } = r as Record<string, unknown>;
    if (typeof file === "string" && file && !file.includes("..") && typeof line === "number" && Number.isInteger(line) && line >= 1) {
      out.push({ file: file.replace(/\\/g, "/"), line, label: typeof label === "string" ? label.slice(0, 120) : "" });
    }
  }
  return out.sort(sortKey).slice(0, MAX_BOOKMARKS);
}
