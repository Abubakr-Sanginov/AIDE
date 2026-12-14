import { create } from "zustand";
import { appInfo } from "@/api/app";

// Экран «Что нового»: текст зашит в бинарник (RELEASE.md), версия — из Cargo.toml.
// Показывается один раз на новую версию; вручную открывается из палитры команд.

const SEEN_KEY = "aide.changelogSeen";

interface ChangelogState {
  open: boolean;
  version: string;
  /** Текст RELEASE.md; пустая строка, пока не загружен. */
  text: string;
  loading: boolean;
  error: string | null;
  /** Открыть по команде (загружает текст, если ещё нет). */
  show: () => Promise<void>;
  /** Открыть только если версия отличается от той, что человек уже видел. */
  check: () => Promise<void>;
  hide: () => void;
}

/** Один запрос за всё время: текст не меняется, пока приложение запущено. */
let inflight: Promise<void> | null = null;

export const useChangelog = create<ChangelogState>((set, get) => {
  const load = (): Promise<void> => {
    if (get().text !== "") return Promise.resolve();
    if (inflight) return inflight;
    set({ loading: true, error: null });
    inflight = appInfo()
      .then((info) => set({ version: info.version, text: info.changelog, loading: false }))
      .catch((e) => set({ loading: false, error: e instanceof Error ? e.message : String(e) }))
      .finally(() => {
        inflight = null;
      });
    return inflight;
  };

  return {
    open: false,
    version: "",
    text: "",
    loading: false,
    error: null,
    show: async () => {
      set({ open: true });
      await load();
    },
    check: async () => {
      await load();
      const { version, text } = get();
      if (!version || text === "") return;
      let seen: string | null = null;
      try {
        seen = localStorage.getItem(SEEN_KEY);
      } catch {
        return;
      }
      if (seen === version) return;
      try {
        localStorage.setItem(SEEN_KEY, version);
      } catch {
        // Без localStorage показываем каждый запуск — это лучше, чем молчать.
      }
      set({ open: true });
    },
    hide: () => set({ open: false }),
  };
});
