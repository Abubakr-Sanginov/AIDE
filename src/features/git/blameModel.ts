// Pure helpers for the blame gutter and file history (no imports: covered by tests/git-blame.test.ts).

export interface BlameLineLike {
  /** 1-based line number in the file. */
  line: number;
  /** Short commit hash; empty for an uncommitted line. */
  hash: string;
  author: string;
  /** Commit time, unix seconds. */
  time: number;
  summary: string;
  uncommitted: boolean;
}

/** Label rendered in the gutter: line number plus what to show on it. */
export interface BlameRow {
  line: number;
  label: string;
  title: string;
}

const pad = (n: number) => (n < 10 ? `0${n}` : String(n));

/**
 * Compact age for the gutter: "42s", "5m", "3h", "12d", or "05.03.24" for commits
 * older than 60 days. Latin unit suffixes keep it language-neutral and narrow.
 */
export function shortAge(timeSec: number, nowSec: number): string {
  const diff = Math.max(0, nowSec - timeSec);
  if (diff < 60) return `${Math.floor(diff)}s`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  if (diff < 60 * 86400) return `${Math.floor(diff / 86400)}d`;
  const d = new Date(timeSec * 1000);
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${pad(d.getFullYear() % 100)}`;
}

/** Author name squeezed into the gutter: first word, at most `max` characters. */
export function blameAuthor(author: string, max = 14): string {
  const name = author.trim().split(/\s+/)[0] ?? "";
  if (name === "") return "—";
  return name.length > max ? name.slice(0, max - 1) + "…" : name;
}

/**
 * One label per line: the first line of a commit block shows "author · age",
 * the rest of the same block stays empty so the gutter is not noise.
 */
export function blameLabels(lines: BlameLineLike[], nowSec: number, uncommittedLabel: string): string[] {
  const out: string[] = [];
  let prevKey: string | null = null;
  for (const l of lines) {
    const key = l.uncommitted || l.hash === "" ? "~" : l.hash;
    if (key === prevKey) {
      out.push("");
      continue;
    }
    prevKey = key;
    out.push(key === "~" ? uncommittedLabel : `${blameAuthor(l.author)} · ${shortAge(l.time, nowSec)}`);
  }
  return out;
}

/** Blame lines → gutter rows with labels and hover tooltips. */
export function blameRows(
  lines: BlameLineLike[],
  nowSec: number,
  uncommittedLabel: string,
  formatTime: (timeSec: number) => string,
): BlameRow[] {
  const labels = blameLabels(lines, nowSec, uncommittedLabel);
  return lines.map((l, i) => {
    const pending = l.uncommitted || l.hash === "";
    const parts = [l.author, l.hash, formatTime(l.time)].filter((p) => p !== "");
    return {
      line: l.line,
      label: labels[i],
      title: pending ? uncommittedLabel : parts.join(" · ") + (l.summary ? ` — ${l.summary}` : ""),
    };
  });
}

/** Stable key of a commit in the history list. */
export function commitKey(hash: string): string {
  return hash.slice(0, 7);
}
