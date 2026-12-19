// Горячие точки: файлы, которые и большие, и часто меняются. Именно там чаще всего появляются ошибки,
// поэтому рефакторить стоит в первую очередь их. Движок чистый — историю даёт git, считает он.

export interface HotspotCandidate {
  file: string;
  lines: number;
}

export interface FileHistory {
  file: string;
  lines: number;
  /** Даты коммитов, ISO 8601. */
  dates: string[];
}

export interface Hotspot {
  file: string;
  lines: number;
  commits: number;
  /** Коммитов за последние 90 дней. */
  recent: number;
  score: number;
}

const DAY = 86_400_000;

/** Какие файлы стоит проверять по истории: самые большие (git log по каждому файлу — не бесплатный). */
export function pickCandidates(files: HotspotCandidate[], isTest: (p: string) => boolean, limit = 25): HotspotCandidate[] {
  return files
    .filter((f) => f.lines >= 80 && !isTest(f.file))
    .sort((a, b) => b.lines - a.lines || a.file.localeCompare(b.file))
    .slice(0, limit);
}

/** Рейтинг: свежие изменения весят вдвое, размер — по логарифму (файл вдвое больше — не вдвое опаснее). Без правок — не горячая точка. */
export function rankHotspots(rows: FileHistory[], now = Date.now(), top = 10): Hotspot[] {
  const out: Hotspot[] = [];
  for (const r of rows) {
    const commits = r.dates.length;
    if (commits < 2) continue;
    const recent = r.dates.filter((d) => now - Date.parse(d) <= 90 * DAY).length;
    const score = (recent * 2 + (commits - recent)) * Math.log2(1 + r.lines);
    out.push({ file: r.file, lines: r.lines, commits, recent, score: Math.round(score * 10) / 10 });
  }
  return out.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file)).slice(0, top);
}
