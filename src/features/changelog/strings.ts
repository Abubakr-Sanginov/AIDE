import { isRuLike } from "@/i18n/ruLike";
import { useI18n } from "@/i18n";

// Strings for the "What's new" screen (ru + en; other languages fall back to English,
// like the other feature-local string modules).

export interface ChangelogText {
  title: string;
  version: string;
  close: string;
  /** Заголовок для палитры команд. */
  command: string;
  loading: string;
  error: string;
}

const ru: ChangelogText = {
  title: "Что нового",
  version: "Версия {version}",
  close: "Понятно",
  command: "Что нового",
  loading: "Загружаю список изменений…",
  error: "Не удалось прочитать список изменений.",
};

const en: ChangelogText = {
  title: "What's new",
  version: "Version {version}",
  close: "Got it",
  command: "What's new",
  loading: "Loading the change list…",
  error: "Could not read the change list.",
};

export function changelogText(lang: string | null): ChangelogText {
  return isRuLike(lang) ? ru : en;
}

export function useChangelogText(): ChangelogText {
  const { lang } = useI18n();
  return changelogText(lang);
}

/** For code outside React (command palette, stores). */
export function currentChangelogText(): ChangelogText {
  try {
    return changelogText(localStorage.getItem("aide.lang"));
  } catch {
    return en;
  }
}
