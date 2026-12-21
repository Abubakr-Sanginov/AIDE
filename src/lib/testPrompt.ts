// Задача агенту: написать тесты для функции или класса. Имена и пути идут цитатой.

import { quote, type PromptLang } from "./fixPrompt.ts";

export interface TestPromptInput {
  lang: PromptLang;
  file: string;
  symbol: string;
  kind: string;
  line: number;
}

export function generateTestsPrompt(p: TestPromptInput): string {
  const at = `${p.file}:${p.line}`;
  if (p.lang === "ru") {
    return [
      "Напиши тесты для кода из проекта.",
      "",
      `Что тестируем: ${quote(p.kind)} \`${quote(p.symbol, 120)}\` в \`${quote(at)}\``,
      "",
      "1. Прочитай этот код и места, где его вызывают. Определи, чем в проекте пишут тесты (по package.json, конфигам и уже существующим тестам), и повтори их стиль и расположение файлов.",
      "2. Покрой основной сценарий, граничные случаи (пустой ввод, крайние значения, ошибки) и то, что ломалось бы при неверной правке. Без лишних моков: если можно проверить реальный результат, проверяй его.",
      "3. Не меняй сам тестируемый код. Если нашёл в нём ошибку, не чини молча: напиши тест, который её показывает, и сообщи мне.",
      "4. Запусти тесты и покажи результат; упавшие по твоей вине тесты исправь.",
    ].join("\n");
  }
  return [
    "Write tests for code in this project.",
    "",
    `Subject: ${quote(p.kind)} \`${quote(p.symbol, 120)}\` in \`${quote(at)}\``,
    "",
    "1. Read this code and where it is called. Find out how the project writes tests (from package.json, configs and existing tests) and follow their style and file layout.",
    "2. Cover the main scenario, edge cases (empty input, extreme values, errors) and what would break on a wrong edit. Avoid needless mocks: if you can check the real result, check it.",
    "3. Do not change the code under test. If you find a bug in it, do not fix it silently: write a test that exposes it and tell me.",
    "4. Run the tests and show the result; fix any that fail because of your own mistake.",
  ].join("\n");
}
