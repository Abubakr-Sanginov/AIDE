// Ranking of command palette items: fuzzy subsequence matching plus
// recently run commands kept on top.

export interface Rankable {
  id: string;
  title: string;
  hint?: string;
}

const WORD_START = /[\s/\-_.:]/;

/**
 * Score of matching `query` inside `title` as an ordered subsequence of
 * characters; null when some character is missing. Higher is better.
 */
export function fuzzyScore(query: string, title: string): number | null {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const t = title.toLowerCase();
  let from = 0;
  let prev = -2;
  let score = 0;
  for (const ch of q) {
    if (ch === " ") continue;
    const pos = t.indexOf(ch, from);
    if (pos === -1) return null;
    if (pos === 0) score += 20;
    else if (prev + 1 === pos) score += 8;
    if (pos > 0 && WORD_START.test(t[pos - 1])) score += 6;
    score -= Math.min(pos - from, 4);
    prev = pos;
    from = pos + 1;
  }
  if (t.startsWith(q)) score += 30;
  return score;
}

/**
 * Commands matching `query`, best first. An empty query lists recently run
 * commands first (in the order they were run), the rest in their original
 * order. `recentIds` also gives a small bonus to a recent command on a match.
 */
export function rankCommands<T extends Rankable>(
  items: readonly T[],
  query: string,
  recentIds: readonly string[] = [],
  limit = 50,
): T[] {
  const q = query.trim();
  if (!q) {
    const order = new Map(recentIds.map((id, i) => [id, i]));
    return [...items]
      .sort((a, b) => (order.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (order.get(b.id) ?? Number.MAX_SAFE_INTEGER))
      .slice(0, limit);
  }
  const scored: { item: T; score: number }[] = [];
  for (const item of items) {
    const s = fuzzyScore(q, item.title);
    if (s === null) continue;
    scored.push({ item, score: s + (recentIds.includes(item.id) ? 5 : 0) });
  }
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.item);
}

/** Puts `id` in front of the recent list, dropping duplicates and old tail entries. */
export function rememberCommand(recent: readonly string[], id: string, max = 6): string[] {
  return [id, ...recent.filter((x) => x !== id)].slice(0, max);
}
