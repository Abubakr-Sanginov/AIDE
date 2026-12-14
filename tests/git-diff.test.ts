// Разбор `git diff`: куски, патч одного куска и строки для пометок в редакторе.
import assert from "node:assert/strict";
import { test } from "node:test";

import { buildHunkPatch, changedLines, parseUnifiedDiff, stripDiffPrefix, unquotePath } from "../src/lib/gitDiff.ts";

const DIFF = [
  "diff --git a/src/app.ts b/src/app.ts",
  "index 1a2b3c4..5d6e7f8 100644",
  "--- a/src/app.ts",
  "+++ b/src/app.ts",
  "@@ -1,5 +1,6 @@",
  " const a = 1;",
  "-const b = 2;",
  "+const b = 3;",
  "+const c = 4;",
  " const d = 5;",
  " const e = 6;",
  " const f = 7;",
  "@@ -20,3 +21,3 @@ export function run() {",
  "   one();",
  "-two();",
  "+three();",
  "   four();",
  "diff --git a/docs/readme.md b/docs/readme.md",
  "index 1111111..2222222 100644",
  "--- a/docs/readme.md",
  "+++ b/docs/readme.md",
  "@@ -1,2 +1,2 @@",
  " # Old",
  "-текст",
  "+новый текст",
  "",
].join("\n");

test("разбирает файлы, заголовки и куски", () => {
  const files = parseUnifiedDiff(DIFF);
  assert.equal(files.length, 2);
  assert.deepEqual(
    files.map((f) => f.path),
    ["src/app.ts", "docs/readme.md"],
  );
  assert.equal(files[0].prefix.length, 4);
  assert.equal(files[0].hunks.length, 2);
  const [first, second] = files[0].hunks;
  assert.deepEqual(
    { oldStart: first.oldStart, oldLines: first.oldLines, newStart: first.newStart, newLines: first.newLines },
    { oldStart: 1, oldLines: 5, newStart: 1, newLines: 6 },
  );
  assert.equal(second.newStart, 21);
  assert.ok(second.header.includes("export function run() {"));
  // Пустая строка после завершающего перевода в тело куска не попадает.
  assert.deepEqual(files[1].hunks[0].lines, [" # Old", "-текст", "+новый текст"]);
});

test("собирает патч ровно одного куска", () => {
  const file = parseUnifiedDiff(DIFF)[0];
  const patch = buildHunkPatch(file, file.hunks[1]);
  assert.equal(
    patch,
    [
      "diff --git a/src/app.ts b/src/app.ts",
      "index 1a2b3c4..5d6e7f8 100644",
      "--- a/src/app.ts",
      "+++ b/src/app.ts",
      "@@ -20,3 +21,3 @@ export function run() {",
      "   one();",
      "-two();",
      "+three();",
      "   four();",
      "",
    ].join("\n"),
  );
  assert.ok(!patch.includes("const b = 3"), "во втором куске нет правок из первого");
});

test("помечает замену, вставку и удаление", () => {
  const file = parseUnifiedDiff(DIFF)[0];
  assert.deepEqual(
    [...changedLines(file.hunks)],
    [
      [2, "modified"],
      [3, "added"],
      [22, "modified"],
    ],
  );
});

test("удаление без пары помечается на месте пропавшей строки", () => {
  const hunks = parseUnifiedDiff(
    ["diff --git a/a.txt b/a.txt", "--- a/a.txt", "+++ b/a.txt", "@@ -5,3 +5,2 @@", " keep", "-gone", " keep2", ""].join("\n"),
  )[0].hunks;
  assert.deepEqual([...changedLines(hunks)], [[6, "removed"]]);
});

test("пометка на конце файла не уезжает за последнюю строку", () => {
  const hunks = parseUnifiedDiff(
    ["diff --git a/a.txt b/a.txt", "--- a/a.txt", "+++ b/a.txt", "@@ -9,2 +9,1 @@", " one", "-two", " three", ""].join("\n"),
  )[0].hunks;
  assert.deepEqual([...changedLines(hunks, 10)], [[10, "removed"]]);
});

test("CRLF из репозитория остаётся в патче нетронутым", () => {
  const crlf = ["diff --git a/a.ts b/a.ts", "--- a/a.ts", "+++ b/a.ts", "@@ -1 +1 @@", "-one\r", "+two\r", ""].join("\n");
  const file = parseUnifiedDiff(crlf)[0];
  assert.equal(file.hunks[0].lines[0], "-one\r");
  assert.ok(buildHunkPatch(file, file.hunks[0]).includes("-one\r\n+two\r\n"));
});

test("пути с пробелами и кавычками", () => {
  assert.equal(stripDiffPrefix("b/docs/my file.md"), "docs/my file.md");
  // Не-ASCII имена приходят без экранирования (diff идёт с core.quotepath=false),
  // кавычки git ставит только вокруг путей со спецсимволами.
  assert.equal(stripDiffPrefix('"b/docs/\\"quo\\".md"'), 'docs/"quo".md');
  assert.equal(stripDiffPrefix("b/документы/файл.md"), "документы/файл.md");
  assert.equal(stripDiffPrefix("/dev/null"), "/dev/null");
  assert.equal(unquotePath('"b/x y.md"'), "b/x y.md");
});

test("пустой diff и diff без кусков", () => {
  assert.deepEqual(parseUnifiedDiff(""), []);
  const only = parseUnifiedDiff(["diff --git a/a b/a", "--- a/a", "+++ b/a", ""].join("\n"));
  assert.equal(only.length, 1);
  assert.equal(only[0].hunks.length, 0);
  assert.deepEqual([...changedLines(only[0].hunks)], []);
});
