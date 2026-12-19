// Чистые преобразования текста для команд палитры: сортировка и очистка строк, смена регистра и стиля имён,
// статистика. Без DOM и CodeMirror — легко проверяются тестами.

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Сортировка строк (натуральная: «a2» раньше «a10»). Пустые строки уходят в конец. */
export function sortLines(text: string, dir: "asc" | "desc" = "asc"): string {
  const lines = text.split("\n");
  const filled = lines.filter((l) => l.trim() !== "");
  const empty = lines.length - filled.length;
  filled.sort((a, b) => (dir === "asc" ? collator.compare(a, b) : collator.compare(b, a)));
  return [...filled, ...Array<string>(empty).fill("")].join("\n");
}

/** Убрать повторяющиеся строки, оставив первое вхождение (пустые строки не трогаем). */
export function uniqueLines(text: string): string {
  const seen = new Set<string>();
  return text
    .split("\n")
    .filter((l) => {
      if (l.trim() === "") return true;
      if (seen.has(l)) return false;
      seen.add(l);
      return true;
    })
    .join("\n");
}

export function reverseLines(text: string): string {
  return text.split("\n").reverse().join("\n");
}

/** Убрать пробелы и табы в конце каждой строки (в том числе перед \r). */
export function trimTrailingWhitespace(text: string): string {
  return text.replace(/[ \t]+(?=\r?$)/gm, "");
}

/** Склеить строки в одну через пробел; отступы и пустые строки схлопываются. */
export function joinLines(text: string): string {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "")
    .join(" ");
}

/** Убрать пустые строки (в том числе из одних пробелов). */
export function removeBlankLines(text: string): string {
  return text.split("\n").filter((l) => l.trim() !== "").join("\n");
}

/** Разбить идентификатор или фразу на слова: camelCase, snake_case, kebab-case, пробелы. */
export function splitWords(text: string): string[] {
  return text
    .replace(/([a-zа-яё\d])([A-ZА-ЯЁ])/g, "$1 $2")
    .replace(/([A-ZА-ЯЁ]+)([A-ZА-ЯЁ][a-zа-яё])/g, "$1 $2")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();

export type NameStyle = "camel" | "pascal" | "snake" | "kebab" | "constant";

/** Привести идентификатор к выбранному стилю. Строка без слов возвращается как есть. */
export function convertName(text: string, style: NameStyle): string {
  const words = splitWords(text);
  if (words.length === 0) return text;
  const lower = words.map((w) => w.toLowerCase());
  switch (style) {
    case "camel":
      return lower[0] + lower.slice(1).map(cap).join("");
    case "pascal":
      return lower.map(cap).join("");
    case "snake":
      return lower.join("_");
    case "kebab":
      return lower.join("-");
    case "constant":
      return lower.join("_").toUpperCase();
  }
}

export function titleCase(text: string): string {
  return text.toLowerCase().replace(/(^|[^\p{L}\p{N}'’])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase());
}

export interface TextStats {
  chars: number;
  charsNoSpaces: number;
  words: number;
  lines: number;
}

export function textStats(text: string): TextStats {
  const words = text.match(/[\p{L}\p{N}_'’-]+/gu)?.length ?? 0;
  return {
    chars: [...text].length,
    charsNoSpaces: [...text.replace(/\s/g, "")].length,
    words,
    lines: text === "" ? 0 : text.split("\n").length,
  };
}

/** Закодировать/раскодировать выделенное: base64 (UTF-8) и URL. Ошибка разбора → null. */
export function base64Encode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function base64Decode(text: string): string | null {
  try {
    const bin = atob(text.trim());
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

export function urlDecode(text: string): string | null {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
}

/** Отформатировать JSON с отступом 2 или свернуть в одну строку. Невалидный JSON → null. */
export function formatJson(text: string, mode: "pretty" | "minify"): string | null {
  try {
    const value: unknown = JSON.parse(text);
    return mode === "pretty" ? JSON.stringify(value, null, 2) : JSON.stringify(value);
  } catch {
    return null;
  }
}
