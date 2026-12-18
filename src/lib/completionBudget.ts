// Rules of the hourly completion allowance and of "do not suggest in this file".
// Pure functions: storage glue lives in completionSettings.ts, so tests run in Node.

/** How many model requests the completion may make per rolling hour. */
export const COMPLETION_HOURLY_LIMIT = 120;
const HOUR_MS = 3_600_000;
const MAX_MUTED = 200;

/** Only hits of the last hour count, oldest first, junk dropped. */
export function pruneHits(hits: number[], now: number): number[] {
  if (!Array.isArray(hits)) return [];
  return hits.filter((t) => Number.isFinite(t) && t <= now && now - t < HOUR_MS).sort((a, b) => a - b);
}

export function parseHits(raw: string | null): number[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  } catch {
    return [];
  }
}

/** Reserves one request: `allowed: false` means the hour's allowance is already spent. */
export function takeHit(
  hits: number[],
  now: number,
  limit = COMPLETION_HOURLY_LIMIT,
): { hits: number[]; allowed: boolean } {
  const fresh = pruneHits(hits, now);
  const cap = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : COMPLETION_HOURLY_LIMIT;
  if (fresh.length >= cap) return { hits: fresh, allowed: false };
  return { hits: [...fresh, now], allowed: true };
}

export function hitsLeft(hits: number[], now: number, limit = COMPLETION_HOURLY_LIMIT): number {
  const cap = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : COMPLETION_HOURLY_LIMIT;
  return Math.max(0, cap - pruneHits(hits, now).length);
}

/** Paths compare regardless of case and slash direction (Windows and POSIX alike). */
export function pathKey(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/\/+$/, "").toLowerCase();
}

export function parseMuted(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === "string").slice(0, MAX_MUTED);
  } catch {
    return [];
  }
}

export function isMutedPath(list: string[], path: string): boolean {
  const key = pathKey(path);
  return key !== "" && list.some((p) => pathKey(p) === key);
}

/** Adds the path to the muted list or removes it; returns the new list. */
export function toggleMuted(list: string[], path: string): string[] {
  const key = pathKey(path);
  if (!key) return list;
  const rest = list.filter((p) => pathKey(p) !== key);
  if (rest.length !== list.length) return rest;
  return [...rest, key].slice(-MAX_MUTED);
}
