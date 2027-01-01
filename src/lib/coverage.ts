// Покрытие тестами из файла lcov.info (его пишут c8, vitest, jest, cargo llvm-cov и другие).

export interface FileCoverage {
  file: string;
  hit: number;
  total: number;
}

export interface Coverage {
  percent: number;
  files: FileCoverage[];
}

const MAX_FILES = 5000;

/** Путь из отчёта относительно корня проекта; чужие и подозрительные пути отбрасываются. */
function relative(path: string, root: string): string | null {
  let p = path.trim().replace(/\\/g, "/");
  const base = root.replace(/\\/g, "/").replace(/\/$/, "") + "/";
  if (p.toLowerCase().startsWith(base.toLowerCase())) p = p.slice(base.length);
  p = p.replace(/^\.\//, "");
  if (!p || p.startsWith("/") || /^[A-Za-z]:/.test(p) || p.split("/").includes("..")) return null;
  return p;
}

export function parseLcov(text: string, root: string): Coverage | null {
  const byFile = new Map<string, Map<number, boolean>>();
  let lines: Map<number, boolean> | null = null;
  for (const row of text.split("\n")) {
    if (row.startsWith("SF:")) {
      const file = relative(row.slice(3), root);
      lines = null;
      if (file && (byFile.has(file) || byFile.size < MAX_FILES)) {
        lines = byFile.get(file) ?? new Map();
        byFile.set(file, lines);
      }
    } else if (lines && row.startsWith("DA:")) {
      const [n, count] = row.slice(3).split(",").map(Number);
      if (Number.isInteger(n) && Number.isFinite(count)) lines.set(n, (lines.get(n) ?? false) || count > 0);
    } else if (row.startsWith("end_of_record")) lines = null;
  }
  const files = [...byFile].map(([file, m]) => ({ file, total: m.size, hit: [...m.values()].filter(Boolean).length })).filter((f) => f.total > 0);
  if (!files.length) return null;
  const total = files.reduce((s, f) => s + f.total, 0);
  const hit = files.reduce((s, f) => s + f.hit, 0);
  // Сверху — где больше всего непокрытых строк: с них выгоднее начинать.
  files.sort((a, b) => b.total - b.hit - (a.total - a.hit) || a.file.localeCompare(b.file));
  return { percent: Math.floor((hit / total) * 100), files };
}
