import { fs } from "@/api/fs";
import { isScannable, isSkippedDir } from "@/lib/securityAudit";

// Общий обход проекта для панелей, которым нужен список текстовых файлов (безопасность, обзор).

export interface WalkItem {
  abs: string;
  rel: string;
}

export interface WalkResult {
  items: WalkItem[];
  /** Все встреченные файлы, включая пропущенные при чтении (lock-файлы, бинарники). */
  present: string[];
}

export interface WalkLimits {
  maxFiles: number;
  maxDirs: number;
  maxDepth: number;
}

interface DirJob {
  abs: string;
  rel: string;
}

/** Обойти проект в ширину; `alive` возвращает false, когда запуск устарел или остановлен. */
export async function walkProject(
  root: string,
  alive: () => boolean,
  limits: WalkLimits,
): Promise<WalkResult | "stopped"> {
  const items: WalkItem[] = [];
  const present: string[] = [];
  // Абсолютные пути берём из самого листинга: корень может быть записан и через
  // прямой, и через обратный слэш, а склеивать их вручную — верный способ промахнуться.
  const queue: DirJob[] = [{ abs: root, rel: "" }];
  let visited = 0;
  while (queue.length && items.length < limits.maxFiles && visited < limits.maxDirs) {
    if (!alive()) return "stopped";
    const job = queue.shift() as DirJob;
    visited++;
    let entries;
    try {
      entries = await fs.listDir(job.abs);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!alive()) return "stopped";
      if (items.length >= limits.maxFiles) break;
      const entryRel = job.rel ? `${job.rel}/${entry.name}` : entry.name;
      if (entry.is_dir) {
        if (isSkippedDir(entry.name)) continue;
        if (entryRel.split("/").length >= limits.maxDepth) continue;
        queue.push({ rel: entryRel, abs: entry.path });
        continue;
      }
      present.push(entryRel);
      if (!isScannable(entryRel)) continue;
      items.push({ abs: entry.path, rel: entryRel });
    }
  }
  return { items, present };
}
