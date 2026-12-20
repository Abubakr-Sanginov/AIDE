import { useEffect } from "react";
import { Bookmark as BookmarkIcon, X } from "@phosphor-icons/react";
import { useTabs } from "@/stores/tabs";
import { useBookmarks } from "@/features/insight/bookmarksStore";
import type { InsightText } from "@/features/insight/strings";

function absolutePath(root: string, rel: string): string {
  const base = root.replace(/[\\/]+$/, "");
  const sep = root.includes("\\") ? "\\" : "/";
  return `${base}${sep}${rel.split("/").join(sep)}`;
}

/** Список закладок проекта: клик ведёт к строке, крестик удаляет. */
export function BookmarksView({ root, text }: { root: string; text: InsightText }) {
  const list = useBookmarks((s) => s.list);
  useEffect(() => useBookmarks.getState().sync(), [root]);

  if (!list.length) return <div className="px-5 py-10 text-center text-[12px] leading-5 text-ink-500">{text.bookmarksEmpty}</div>;
  return (
    <div role="list" className="px-2 pt-3 pb-3">
      {list.map((b) => (
        <div key={`${b.file}:${b.line}`} role="listitem" className="group relative rounded-md hover:bg-white/[0.05]">
          <button
            onClick={() => void useTabs.getState().goto(absolutePath(root, b.file), b.line, 1)}
            title={`${b.file}:${b.line}`}
            className="flex w-full items-start gap-2 px-2 py-1.5 pr-8 text-left"
          >
            <BookmarkIcon size={12} className="mt-[3px] shrink-0 text-amber-300" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[11.5px] text-ink-200">{b.label || "—"}</span>
              <span className="block truncate font-mono text-[10px] text-ink-500">
                {b.file}:{b.line}
              </span>
            </span>
          </button>
          <button
            title={text.bookmarkRemove}
            aria-label={text.bookmarkRemove}
            onClick={() => useBookmarks.getState().remove(b)}
            className="absolute right-1 top-1.5 flex size-5 items-center justify-center rounded text-ink-600 opacity-0 transition-opacity hover:bg-white/[0.08] hover:text-ink-200 focus:opacity-100 group-hover:opacity-100"
          >
            <X size={11} />
          </button>
        </div>
      ))}
    </div>
  );
}
