import { create } from "zustand";
import { nextBookmark, parseBookmarks, toggleBookmark, type Bookmark } from "@/lib/bookmarks";
import { useTabs } from "@/stores/tabs";
import { useWorkspace } from "@/stores/workspace";

// Закладки проекта: список хранится в localStorage по корню проекта. Позиции — номера строк на момент постановки:
// при правках выше закладки строка не сдвигается, поэтому закладка помогает вернуться «примерно туда» (метка поясняет, куда).

const KEY = "aide.insight.bookmarks";

function loadAll(): Record<string, unknown> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as unknown;
    return raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function saveFor(root: string, list: Bookmark[]): void {
  try {
    const all = loadAll();
    if (list.length) all[root] = list;
    else delete all[root];
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Хранилище недоступно: закладки живут до перезапуска.
  }
}

/** Путь файла от корня проекта (прямые слэши) или null, если файл вне проекта. */
export function relativeToRoot(path: string, root: string | null): string | null {
  if (!root) return null;
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
  const abs = norm(path);
  const base = norm(root);
  return abs.toLowerCase().startsWith(base.toLowerCase() + "/") ? abs.slice(base.length + 1) : null;
}

interface BookmarksState {
  root: string | null;
  list: Bookmark[];
  /** Подгрузить закладки проекта (при смене корня). */
  sync: () => void;
  toggleAt: (path: string, line: number, label?: string) => boolean;
  /** Закладка на строке курсора открытого файла. */
  toggleCurrent: () => boolean;
  remove: (b: Bookmark) => void;
  rename: (b: Bookmark, label: string) => void;
  jump: (dir: 1 | -1) => void;
  linesIn: (path: string) => number[];
}

export const useBookmarks = create<BookmarksState>((set, get) => ({
  root: null,
  list: [],

  sync: () => {
    const root = useWorkspace.getState().root;
    if (root === get().root) return;
    set({ root, list: root ? parseBookmarks(loadAll()[root]) : [] });
  },

  toggleAt: (path, line, label) => {
    get().sync();
    const root = get().root;
    const rel = relativeToRoot(path, root);
    if (!root || !rel) return false;
    // Подпись по умолчанию — сама строка кода: по ней видно, куда ведёт закладка.
    const tab = useTabs.getState().tabs.find((t) => t.path === path);
    const text = label ?? (tab?.content.split(/\r?\n/)[line - 1] ?? "").trim();
    const res = toggleBookmark(get().list, { file: rel, line, label: text });
    saveFor(root, res.list);
    set({ list: res.list });
    return res.added;
  },

  toggleCurrent: () => {
    const tabs = useTabs.getState();
    const active = tabs.tabs.find((t) => t.id === tabs.activeId);
    if (!active) return false;
    return get().toggleAt(active.path, tabs.cursor.line);
  },

  remove: (b) => {
    const root = get().root;
    if (!root) return;
    const list = get().list.filter((x) => !(x.file === b.file && x.line === b.line));
    saveFor(root, list);
    set({ list });
  },

  rename: (b, label) => {
    const root = get().root;
    if (!root) return;
    const list = get().list.map((x) => (x.file === b.file && x.line === b.line ? { ...x, label: label.slice(0, 120) } : x));
    saveFor(root, list);
    set({ list });
  },

  jump: (dir) => {
    get().sync();
    const { root, list } = get();
    if (!root || !list.length) return;
    const tabs = useTabs.getState();
    const active = tabs.tabs.find((t) => t.id === tabs.activeId);
    const rel = active ? relativeToRoot(active.path, root) : null;
    const target = nextBookmark(list, rel ?? "", rel ? tabs.cursor.line : 0, dir);
    if (!target) return;
    const sep = root.includes("\\") ? "\\" : "/";
    void tabs.goto(`${root.replace(/[\\/]+$/, "")}${sep}${target.file.split("/").join(sep)}`, target.line, 1);
  },

  linesIn: (path) => {
    const rel = relativeToRoot(path, get().root);
    return rel ? get().list.filter((b) => b.file === rel).map((b) => b.line) : [];
  },
}));
