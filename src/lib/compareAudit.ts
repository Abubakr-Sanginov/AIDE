// Что изменилось в находках по сравнению с последним коммитом.
import { issueKey } from "./qualityIgnore.ts";
import type { Issue } from "./structureAudit.ts";

export function compareIssues(before: readonly Issue[], after: readonly Issue[]): { added: Issue[]; fixed: Issue[] } {
  const had = new Set(before.map(issueKey));
  const has = new Set(after.map(issueKey));
  return { added: after.filter((i) => !had.has(issueKey(i))), fixed: before.filter((i) => !has.has(issueKey(i))) };
}

export interface ChangedFile {
  path: string;
  orig_path: string | null;
  index: string;
  worktree: string;
}

/** Тексты проекта, какими они были в коммите: изменённые берутся из `head`, новые убираются, удалённые возвращаются. */
export async function filesAtHead<T extends { path: string; text: string }>(
  files: readonly T[],
  changed: readonly ChangedFile[],
  head: (path: string) => Promise<string | null>,
): Promise<{ path: string; text: string }[]> {
  const out = new Map<string, string>(files.map((f) => [f.path, f.text]));
  for (const c of changed) {
    out.delete(c.path);
    const source = c.orig_path ?? c.path;
    if (c.index === "?" || c.index === "A") continue;
    const text = await head(source);
    if (text !== null) out.set(source, text);
  }
  return [...out].map(([path, text]) => ({ path, text }));
}
