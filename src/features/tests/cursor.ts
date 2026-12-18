// Поиск теста, внутри которого стоит курсор: поднимаемся от строки курсора вверх до
// ближайшего объявления теста (vitest/jest, pytest, go test, cargo test, phpunit, JUnit).

/** Объявление теста в строке; группа 1 — имя теста для фильтра раннера. */
const DECLARATIONS: RegExp[] = [
  // it("имя", …) / test("имя", …) / test.each(...)("имя"…) / it.skip("имя"…)
  /\b(?:it|test|specify)(?:\.(?:only|skip|concurrent|sequential|todo|fails))?\s*(?:\.each\s*\([^)]*\))?\s*\(\s*(['"`])([^'"`\n]+)\1/,
  // describe("имя", …) — на случай, когда курсор стоит выше первого it, но внутри блока
  /\bdescribe(?:\.(?:only|skip))?\s*\(\s*(['"`])([^'"`\n]+)\1/,
  // pytest
  /^\s*(?:async\s+)?def\s+(test_\w+)\s*\(/,
  // go test
  /^\s*func\s+(Test\w+)\s*\(/,
  // phpunit
  /^\s*(?:public\s+)?function\s+(test\w+)\s*\(/,
];

const RUST_FN = /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)\s*\(/;
const TEST_ATTR = /^\s*#\[(?:\w+::)*test\b/;
const JUNIT_ATTR = /^\s*@Test\b/;
const JUNIT_METHOD = /^\s*(?:public\s+|protected\s+|private\s+)?(?:static\s+)?[\w<>[\], ]+\s+(\w+)\s*\([^)]*\)\s*(?:throws [\w, .]+)?\s*\{/;

/** Максимум строк, просматриваемых вверх: тест длиннее этого не ищем. */
const LOOKBACK = 400;

/** Имя теста для фильтра раннера; null — курсор не внутри объявления теста. */
export function testNameAtCursor(text: string, cursorLine: number): string | null {
  if (!text) return null;
  const lines = text.split("\n");
  const start = Math.min(Math.max(cursorLine - 1, 0), lines.length - 1);
  const stop = Math.max(0, start - LOOKBACK);

  for (let i = start; i >= stop; i -= 1) {
    const line = lines[i].replace(/\r$/, "");
    if (line.trim() === "") continue;

    // Rust и JUnit: имя стоит ниже атрибута #[test] / @Test
    if (TEST_ATTR.test(line) || JUNIT_ATTR.test(line)) {
      const name = firstDeclarationBelow(lines, i);
      if (name) return name;
      continue;
    }
    for (const re of DECLARATIONS) {
      const m = re.exec(line);
      if (m) return m[2] ?? m[1];
    }
  }
  return null;
}

/** Имя функции/метода ниже атрибута (в пределах пары значащих строк). */
function firstDeclarationBelow(lines: string[], attrIndex: number): string | null {
  for (let j = attrIndex + 1; j < Math.min(lines.length, attrIndex + 6); j += 1) {
    const line = lines[j].replace(/\r$/, "").trim();
    if (line === "" || line.startsWith("//") || line.startsWith("#") || line.startsWith("@")) continue;
    const rust = RUST_FN.exec(line);
    if (rust) return rust[1];
    const junit = JUNIT_METHOD.exec(line);
    if (junit) return junit[1];
    return null;
  }
  return null;
}
