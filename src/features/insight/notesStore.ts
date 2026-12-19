import { create } from "zustand";
import { fs } from "@/api/fs";
import { useWorkspace } from "@/stores/workspace";

// Блокнот проекта: свободный текст в `.aide/notes.md` рядом с кодом (его можно закоммитить и показать команде).
// Путь фиксирован — произвольный путь из интерфейса записать нельзя.

const DIR = ".aide";
const FILE = "notes.md";
const MAX_CHARS = 200_000;
const SAVE_DELAY = 800;

type SaveState = "idle" | "saving" | "saved" | "error";

interface NotesState {
  root: string | null;
  text: string;
  loaded: boolean;
  save: SaveState;
  error: string | null;
  load: () => Promise<void>;
  setText: (text: string) => void;
  /** Записать сразу (при закрытии вкладки блокнота). */
  flush: () => Promise<void>;
}

const sep = (root: string) => (root.includes("\\") ? "\\" : "/");
const dirPath = (root: string) => `${root.replace(/[\\/]+$/, "")}${sep(root)}${DIR}`;
const filePath = (root: string) => `${dirPath(root)}${sep(root)}${FILE}`;

let timer: number | undefined;
let dirty = false;

export const useNotes = create<NotesState>((set, get) => ({
  root: null,
  text: "",
  loaded: false,
  save: "idle",
  error: null,

  load: async () => {
    const root = useWorkspace.getState().root;
    if (!root) return set({ root: null, text: "", loaded: false });
    if (get().root === root && get().loaded) return;
    window.clearTimeout(timer);
    dirty = false;
    set({ root, text: "", loaded: false, save: "idle", error: null });
    let text = "";
    try {
      text = await fs.readFile(filePath(root));
    } catch {
      // Файла ещё нет — блокнот пустой, создадим при первой записи.
    }
    if (useWorkspace.getState().root !== root) return;
    set({ text: text.slice(0, MAX_CHARS), loaded: true });
  },

  setText: (text) => {
    if (!get().loaded) return;
    set({ text: text.slice(0, MAX_CHARS), save: "idle" });
    dirty = true;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void get().flush(), SAVE_DELAY);
  },

  flush: async () => {
    window.clearTimeout(timer);
    const { root, text } = get();
    if (!root || !dirty) return;
    dirty = false;
    set({ save: "saving" });
    try {
      try {
        await fs.createEntry(dirPath(root), true);
      } catch {
        // Папка уже есть.
      }
      await fs.writeFile(filePath(root), text);
      set({ save: "saved", error: null });
    } catch (e) {
      dirty = true;
      set({ save: "error", error: String(e) });
    }
  },
}));
