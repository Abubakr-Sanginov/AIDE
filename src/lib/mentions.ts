// "@file" in the chat input: finding the mention being typed and the files that match it.

export interface Mention {
  /** Index of the "@". */
  start: number;
  query: string;
}

export interface ProjectEntry {
  /** Path from the project root with "/" separators; folders end with "/". */
  path: string;
  isDir: boolean;
  /** When set, this row is a code-index symbol, not a file (path is its display label). */
  symbol?: { name: string; path: string; line: number };
}

export const SKIPPED_DIRS = new Set([".git", "node_modules", "target", "dist", "build", ".venv", "__pycache__", ".next", "coverage"]);

/** The mention that ends at the caret; an "@" inside a word (an e-mail address) is not one. */
export function mentionAt(text: string, caret: number): Mention | null {
  const m = /(^|\s)@([^\s@]*)$/.exec(text.slice(0, caret));
  return m ? { start: caret - m[2].length - 1, query: m[2] } : null;
}

/** Name starts with the query, then name contains it, then the path contains it; shorter paths first. */
export function matchEntries(entries: readonly ProjectEntry[], query: string, limit = 12): ProjectEntry[] {
  const q = query.toLowerCase().replace(/\\/g, "/");
  const scored: { e: ProjectEntry; score: number }[] = [];
  for (const e of entries) {
    const path = e.path.toLowerCase();
    const name = path.replace(/\/$/, "").split("/").pop() ?? "";
    const score = !q || name.startsWith(q) ? 0 : name.includes(q) ? 1 : path.includes(q) ? 2 : -1;
    if (score >= 0) scored.push({ e, score });
  }
  return scored.sort((a, b) => a.score - b.score || a.e.path.length - b.e.path.length || a.e.path.localeCompare(b.e.path)).slice(0, limit).map((s) => s.e);
}

/** Replaces the typed mention with the chosen path. */
export function insertMention(text: string, mention: Mention, path: string): { text: string; caret: number } {
  const end = mention.start + 1 + mention.query.length;
  const inserted = `@${path} `;
  return { text: text.slice(0, mention.start) + inserted + text.slice(end).replace(/^ /, ""), caret: mention.start + inserted.length };
}
