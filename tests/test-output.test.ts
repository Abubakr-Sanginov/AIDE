import { test } from "node:test";
import assert from "node:assert/strict";
import {
  groupCases,
  lastLines,
  parseSummary,
  parseTestOutput,
  testTotals,
} from "../src/lib/testOutput.ts";

// Образцы вывода взяты с настоящих прогонов: node --test (spec и TAP), vitest, pytest,
// cargo test, go test. Панель «Тесты» различает их одной функцией, поэтому проверяем
// каждую форму отдельно.

const NODE_SPEC = [
  "✔ passes fine (3.4273ms)",
  "✖ a broken case (3.5162ms)",
  "﹣ skipped case (2.7227ms) # SKIP",
  "ℹ tests 3",
  "ℹ suites 0",
  "ℹ pass 1",
  "ℹ fail 1",
  "ℹ cancelled 0",
  "ℹ skipped 1",
  "ℹ todo 0",
  "ℹ duration_ms 713.326",
  "",
  "✖ failing tests:",
  "",
  "test at tests\\sample-formats.test.mjs:8:1",
  "✖ a broken case (3.5162ms)",
  "  AssertionError [ERR_ASSERTION]: 1 == 2",
  "      at TestContext.<anonymous> (file:///D:/Projects/AIDE/tests/sample-formats.test.mjs:9:10)",
].join("\n");

test("node --test: имена, статусы и переход к строке", () => {
  const cases = parseTestOutput(NODE_SPEC);
  assert.deepEqual(
    cases.map((c) => [c.name, c.status]),
    [
      ["passes fine", "passed"],
      ["a broken case", "failed"],
      ["skipped case", "skipped"],
    ],
  );
  // Повтор из блока «failing tests» не задваивает тест, зато приносит файл и строку.
  assert.equal(cases.filter((c) => c.name === "a broken case").length, 1);
  assert.deepEqual(cases[1].position, { file: "tests/sample-formats.test.mjs", line: 8 });
  assert.deepEqual(testTotals(cases), { passed: 1, failed: 1, skipped: 1 });
});

test("node --test: итоговые числа читаются, даже если тестов не разобрали", () => {
  assert.deepEqual(parseSummary(NODE_SPEC), { passed: 1, failed: 1, skipped: 1 });
  assert.equal(parseSummary("ничего полезного"), null);
});

test("vitest: файл из заголовка, длительность одного файла не ломает разбор", () => {
  const output = [
    " ✓ tests/a.test.ts (3 tests) 12ms",
    "   ✓ adds two numbers 2ms",
    "   × rejects junk 5ms",
    "   ↓ skipped on purpose",
    "",
    " FAIL  tests/a.test.ts > rejects junk",
    "Tests  1 failed | 2 passed | 1 skipped (4)",
  ].join("\n");
  const cases = parseTestOutput(output);
  assert.deepEqual(
    cases.map((c) => [c.file, c.name, c.status]),
    [
      ["tests/a.test.ts", "adds two numbers", "passed"],
      ["tests/a.test.ts", "rejects junk", "failed"],
      ["tests/a.test.ts", "skipped on purpose", "skipped"],
    ],
  );
  assert.deepEqual(parseSummary(output), { passed: 2, failed: 1, skipped: 1 });
});

test("pytest: file::test и итоговая строка", () => {
  const output = [
    "tests/test_app.py::test_ok PASSED                     [ 50%]",
    "tests/test_app.py::test_bad FAILED                    [100%]",
    "=== 1 failed, 1 passed in 0.42s ===",
  ].join("\n");
  const cases = parseTestOutput(output);
  assert.deepEqual(
    cases.map((c) => [c.file, c.name, c.status]),
    [
      ["tests/test_app.py", "test_ok", "passed"],
      ["tests/test_app.py", "test_bad", "failed"],
    ],
  );
  assert.deepEqual(parseSummary(output), { passed: 1, failed: 1, skipped: 0 });
});

test("cargo test: файл из Running, статусы и итог", () => {
  const output = [
    "   Running unittests src/lib.rs (target/debug/deps/app-1234)",
    "test tests::adds ... ok",
    "test tests::rejects ... FAILED",
    "test result: FAILED. 1 passed; 1 failed; 0 ignored",
  ].join("\n");
  const cases = parseTestOutput(output);
  assert.deepEqual(
    cases.map((c) => [c.file, c.name, c.status]),
    [
      ["src/lib.rs", "tests::adds", "passed"],
      ["src/lib.rs", "tests::rejects", "failed"],
    ],
  );
  assert.deepEqual(parseSummary(output), { passed: 1, failed: 1, skipped: 0 });
});

test("go test: файла нет — один список, а не выдуманные группы", () => {
  const output = ["--- PASS: TestAdd (0.00s)", "--- FAIL: TestJunk (0.00s)", "FAIL"].join("\n");
  const cases = parseTestOutput(output);
  assert.deepEqual(
    cases.map((c) => [c.name, c.status]),
    [
      ["TestAdd", "passed"],
      ["TestJunk", "failed"],
    ],
  );
  assert.equal(groupCases(cases).length, 1);
  assert.equal(groupCases(cases)[0].file, "");
});

test("TAP: ok / not ok с директивой", () => {
  const cases = parseTestOutput(["ok 1 - first", "not ok 2 - second", "ok 3 - third # SKIP"].join("\n"));
  assert.deepEqual(
    cases.map((c) => [c.name, c.status]),
    [
      ["first", "passed"],
      ["second", "failed"],
      ["third", "skipped"],
    ],
  );
});

test("цвет и пустой вывод не мешают", () => {
  assert.deepEqual(parseTestOutput("\u001b[32m✔ green (1ms)\u001b[0m"), [
    { file: "", name: "green", status: "passed", ms: 1 },
  ]);
  assert.deepEqual(parseTestOutput(""), []);
});

test("группы по файлам появляются только когда файлы известны у всех", () => {
  const mixed = groupCases([
    { file: "a.test.ts", name: "one", status: "passed" },
    { file: "", name: "two", status: "passed" },
  ]);
  assert.equal(mixed.length, 1);
  assert.equal(mixed[0].file, "");

  const grouped = groupCases([
    { file: "a.test.ts", name: "one", status: "passed" },
    { file: "b.test.ts", name: "two", status: "failed" },
    { file: "a.test.ts", name: "three", status: "passed" },
  ]);
  assert.deepEqual(grouped.map((g) => [g.file, g.cases.length]), [
    ["a.test.ts", 2],
    ["b.test.ts", 1],
  ]);
});

test("lastLines отдаёт хвост вывода, а не весь лог", () => {
  const lines = Array.from({ length: 100 }, (_, i) => `line ${i}`).join("\n");
  const tail = lastLines(lines, 5);
  assert.equal(tail.split("\n").length, 5);
  assert.ok(tail.endsWith("line 99"));
});
