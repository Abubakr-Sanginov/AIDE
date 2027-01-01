// Скрытые замечания «Качества» и общее задание агенту по самым важным из них. Чистая логика: хранит стор.

import { quote, type PromptLang } from "./fixPrompt.ts";

export interface IssueRef {
  id: string;
  file?: string;
  extra?: string;
}

/**
 * Ключ замечания. Номер строки и число в него не входят: после правок выше по файлу скрытое замечание
 * должно остаться скрытым. Имя (функция, экспорт) отличает соседние замечания одного файла.
 */
export function issueKey(i: IssueRef): string {
  return [i.id, i.file ?? "", i.extra ?? ""].join("|");
}

export function withoutIgnored<T extends IssueRef>(issues: readonly T[], ignored: readonly string[]): T[] {
  if (!ignored.length) return [...issues];
  const set = new Set(ignored);
  return issues.filter((i) => !set.has(issueKey(i)));
}

export interface FixItem {
  title: string;
  file?: string;
  line?: number;
}

export const MAX_FIX_ITEMS = 8;

/** Одно задание на несколько замечаний: агент идёт по ним по очереди и проверяет проект после каждого. */
export function fixAllPrompt(lang: PromptLang, items: readonly FixItem[]): string {
  const list = items.slice(0, MAX_FIX_ITEMS).map((it, n) => {
    const at = it.file ? ` — \`${quote(it.line ? `${it.file}:${it.line}` : it.file)}\`` : "";
    return `${n + 1}. ${quote(it.title)}${at}`;
  });
  if (lang === "ru") {
    return [
      "Исправь замечания из анализа структуры проекта по очереди, начиная с первого.",
      "",
      ...list,
      "",
      "Веди план через update_plan. Для каждого пункта прочитай код, сделай минимальную правку без изменения поведения и запусти проверки проекта (типы, тесты). Если проверка упала, почини или откати свою правку, прежде чем идти дальше. Замечание, которое оказалось ложным, не исправляй, а объясни почему.",
    ].join("\n");
  }
  return [
    "Fix these findings from the project structure analysis one by one, starting with the first.",
    "",
    ...list,
    "",
    "Track the plan with update_plan. For each item read the code, make the smallest change that keeps behaviour unchanged and run the project's checks (types, tests). If a check fails, fix or revert your change before moving on. Do not fix a finding that turns out to be false; explain why instead.",
  ].join("\n");
}
