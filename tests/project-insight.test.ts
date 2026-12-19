import { test } from "node:test";
import assert from "node:assert/strict";
import { analyse, countByTag, countLines, filterTodos, findTodos, formatInsightReport, langOf } from "../src/lib/projectInsight.ts";

test("findTodos: только в комментариях, с тегом, автором и текстом", () => {
  const text = [
    "const TODO_LIST = [];",
    'const s = "TODO later";',
    "// TODO: сделать кэш",
    "  # FIXME(ivan) сломано на Windows",
    "/* HACK обход бага */",
    " * NOTE: вторая строка блока",
    "<!-- XXX удалить -->",
    "x = 1 // BUG   ",
  ].join("\n");
  const got = findTodos({ path: "src/a.ts", text }).map((t) => [t.line, t.tag, t.text]);
  assert.deepEqual(got, [
    [3, "TODO", "сделать кэш"],
    [4, "FIXME", "сломано на Windows"],
    [5, "HACK", "обход бага"],
    [6, "NOTE", "вторая строка блока"],
    [7, "XXX", "удалить"],
    [8, "BUG", ""],
  ]);
});

test("findTodos пропускает JSON и сверхдлинные строки", () => {
  assert.deepEqual(findTodos({ path: "a.json", text: "// TODO x" }), []);
  assert.deepEqual(findTodos({ path: "a.ts", text: "// TODO " + "x".repeat(700) }), []);
});

test("countLines: код, комментарии, пустые, блоки", () => {
  const c = countLines("// c\n\nlet a;\n/* x\n y */\nlet b;\n", "slash");
  assert.deepEqual(c, { lines: 6, code: 2, comments: 3, blank: 1 });
  assert.deepEqual(countLines("#!/bin/sh\n# c\necho 1", "hash"), { lines: 3, code: 2, comments: 1, blank: 0 });
  assert.deepEqual(countLines("<!-- a\nb -->\n<p></p>", "html"), { lines: 3, code: 1, comments: 2, blank: 0 });
});

test("langOf по расширению", () => {
  assert.equal(langOf("src/a.TSX")?.name, "TypeScript");
  assert.equal(langOf("Makefile"), null);
});

test("analyse: сводка, порядок языков, крупнейшие файлы, отчёт", () => {
  const files = [
    { path: "a.ts", text: "let a;\nlet b;\n// TODO: x\n" },
    { path: "b.py", text: "x = 1\n" },
    { path: "c.md", text: "# T\n" },
    { path: "d.bin", text: "zzz" },
  ];
  const r = analyse(files, { topFiles: 2 });
  assert.equal(r.totals.files, 3);
  assert.deepEqual(r.languages.map((l) => l.name), ["TypeScript", "Markdown", "Python"]);
  assert.equal(r.largest[0].file, "a.ts");
  assert.equal(r.largest.length, 2);
  assert.equal(countByTag(r.todos).TODO, 1);
  assert.equal(filterTodos(r.todos, { query: "X" }).length, 1);
  assert.equal(filterTodos(r.todos, { tag: "BUG" }).length, 0);
  const md = formatInsightReport(r, { title: "T", todos: "Todos", stats: "Stats", none: "none", language: "Lang", files: "F", code: "C", comments: "Cm", blank: "B" });
  assert.match(md, /- \*\*TODO\*\* `a\.ts:3` x/);
  assert.match(md, /\| TypeScript \| 1 \| 2 \| 1 \| 0 \|/);
});
