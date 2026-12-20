import { isRuLike } from "@/i18n/ruLike";
import { useI18n } from "@/i18n";

// Strings of the project search panel (replace in project). ru + en; other
// languages fall back to English, like the other feature-local string modules.

export interface SearchText {
  replaceToggle: string;
  replacePlaceholder: string;
  replaceAll: string;
  counting: string;
  confirmCount: (matches: number, files: number) => string;
  confirmApply: string;
  cancel: string;
  nothingToReplace: string;
  done: (matches: number, files: number) => string;
  failed: string;
}

/** Russian plural: 1 совпадение, 2 совпадения, 5 совпадений. */
function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

const ruMatch = (n: number): string => plural(n, "совпадение", "совпадения", "совпадений");
const ruFile = (n: number): string => plural(n, "файле", "файлах", "файлах");

const ru: SearchText = {
  replaceToggle: "Заменить…",
  replacePlaceholder: "Заменить на…",
  replaceAll: "Заменить все",
  counting: "Считаю…",
  confirmCount: (m, f) => `Найдено ${m} ${ruMatch(m)} в ${f} ${ruFile(f)}. Заменить?`,
  confirmApply: "Заменить",
  cancel: "Отмена",
  nothingToReplace: "Нет совпадений для замены",
  done: (m, f) => `Заменено ${m} ${ruMatch(m)} в ${f} ${ruFile(f)}`,
  failed: "Не удалось записать: {list}",
};

const en: SearchText = {
  replaceToggle: "Replace…",
  replacePlaceholder: "Replace with…",
  replaceAll: "Replace all",
  counting: "Counting…",
  confirmCount: (m, f) => `Found ${m} ${m === 1 ? "match" : "matches"} in ${f} ${f === 1 ? "file" : "files"}. Replace them?`,
  confirmApply: "Replace",
  cancel: "Cancel",
  nothingToReplace: "Nothing to replace",
  done: (m, f) => `Replaced ${m} ${m === 1 ? "match" : "matches"} in ${f} ${f === 1 ? "file" : "files"}`,
  failed: "Could not write: {list}",
};

export function searchText(lang: string | null): SearchText {
  return isRuLike(lang) ? ru : en;
}

export function useSearchText(): SearchText {
  const { lang } = useI18n();
  return searchText(lang);
}

export function fmt(text: string, vars: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);
}
