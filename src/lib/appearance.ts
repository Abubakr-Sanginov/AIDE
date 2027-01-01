// Оформление: цветовая тема и фон из пыли. Выбор живёт в localStorage, тема — в <html data-theme>.

export const THEMES = ["mono", "warm", "green"] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_KEY = "aide.theme";
export const BACKDROP_KEY = "aide.backdrop";

export const parseTheme = (v: string | null): Theme => (THEMES as readonly string[]).includes(v ?? "") ? (v as Theme) : "mono";
/** Фон выключен по умолчанию: плоский тёмный интерфейс без фоновой отрисовки. */
export const parseBackdrop = (v: string | null): boolean => v === "on";
