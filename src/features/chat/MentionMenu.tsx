import { useEffect, useRef } from "react";
import { BracketsCurly as Braces, FileText, FolderSimple as Folder } from "@phosphor-icons/react";
import { fs } from "@/api/fs";
import { SKIPPED_DIRS, type ProjectEntry } from "@/lib/mentions";
import { joinPath } from "@/lib/fsUtils";

const MAX_ENTRIES = 4000;
const MAX_DEPTH = 8;

/** Files and folders of the project, breadth first, so that a limit cuts the deepest ones. */
export async function listProject(root: string): Promise<ProjectEntry[]> {
  const out: ProjectEntry[] = [];
  const queue: { abs: string; rel: string; depth: number }[] = [{ abs: root, rel: "", depth: 0 }];
  while (queue.length > 0 && out.length < MAX_ENTRIES) {
    const dir = queue.shift()!;
    const entries = await fs.listDir(dir.abs).catch(() => []);
    for (const e of entries) {
      if (out.length >= MAX_ENTRIES) break;
      if (e.is_dir && SKIPPED_DIRS.has(e.name)) continue;
      const rel = dir.rel + e.name;
      out.push({ path: e.is_dir ? rel + "/" : rel, isDir: e.is_dir });
      if (e.is_dir && dir.depth < MAX_DEPTH) queue.push({ abs: joinPath(dir.abs, e.name), rel: rel + "/", depth: dir.depth + 1 });
    }
  }
  return out;
}

export function MentionMenu({ rows, index, onPick, onHover }: { rows: ProjectEntry[]; index: number; onPick: (i: number) => void; onHover: (i: number) => void }) {
  const sel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    sel.current?.scrollIntoView({ block: "nearest" });
  }, [index]);
  return (
    <div role="listbox" className="aide-scroll aide-rise absolute bottom-full left-0 right-0 z-30 mb-1.5 max-h-72 overflow-y-auto rounded-2xl border border-line-strong bg-overlay p-1.5 shadow-[0_12px_40px_rgba(0,0,0,0.45)]">
      {rows.map((row, i) => (
        <button
          key={row.path}
          ref={i === index ? sel : undefined}
          role="option"
          aria-selected={i === index}
          // mouseDown, so the textarea keeps focus
          onMouseDown={(e) => {
            e.preventDefault();
            onPick(i);
          }}
          onMouseEnter={() => onHover(i)}
          className={"flex w-full items-center gap-2 rounded-xl px-3 py-1.5 text-left text-[13px] " + (i === index ? "bg-white/[0.09] text-ink-50" : "text-ink-200")}
        >
          {row.symbol ? <Braces size={13} className="shrink-0 text-brand-300" /> : row.isDir ? <Folder size={13} className="shrink-0" /> : <FileText size={13} className="shrink-0" />}
          <span className="min-w-0 truncate font-mono">{row.path}</span>
        </button>
      ))}
    </div>
  );
}
