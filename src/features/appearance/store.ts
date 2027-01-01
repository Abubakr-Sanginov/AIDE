import { create } from "zustand";
import { BACKDROP_KEY, parseBackdrop, parseTheme, THEME_KEY, type Theme } from "@/lib/appearance";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Хранилище недоступно: выбор действует до перезапуска.
  }
}

const show = (theme: Theme) => {
  document.documentElement.dataset.theme = theme;
};

interface AppearanceState {
  theme: Theme;
  /** Фон из пыли под окном; выключение — «лёгкий режим» для слабых компьютеров. */
  backdrop: boolean;
  setTheme: (theme: Theme) => void;
  setBackdrop: (on: boolean) => void;
}

export const useAppearance = create<AppearanceState>((set) => ({
  theme: parseTheme(read(THEME_KEY)),
  backdrop: parseBackdrop(read(BACKDROP_KEY)),
  setTheme: (theme) => {
    write(THEME_KEY, theme);
    show(theme);
    set({ theme });
  },
  setBackdrop: (backdrop) => {
    write(BACKDROP_KEY, backdrop ? "on" : "off");
    set({ backdrop });
  },
}));

/** Вызывается при запуске после восстановления хранилища. */
export function applyAppearance(): void {
  const theme = parseTheme(read(THEME_KEY));
  show(theme);
  useAppearance.setState({ theme, backdrop: parseBackdrop(read(BACKDROP_KEY)) });
}
