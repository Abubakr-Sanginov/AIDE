import { test } from "node:test";
import assert from "node:assert/strict";
import { parseLcov } from "../src/lib/coverage.ts";
import { compareIssues, filesAtHead } from "../src/lib/compareAudit.ts";

test("lcov: процент, пути от корня, чужие пути отброшены", () => {
  const c = parseLcov("SF:D:\\p\\src\\a.ts\nDA:1,1\nDA:2,0\nend_of_record\nSF:../secret\nDA:1,0\nend_of_record\nSF:src/b.ts\nDA:1,3\nend_of_record\n", "D:/p");
  assert.equal(c?.percent, 66);
  assert.deepEqual(c?.files.map((f) => f.file), ["src/a.ts", "src/b.ts"]);
  assert.equal(parseLcov("garbage", "D:/p"), null);
});

test("сравнение с коммитом: появившиеся, исправленные и восстановление файлов", async () => {
  const d = compareIssues([{ id: "big-file", severity: "high", file: "a" }], [{ id: "big-file", severity: "high", file: "b" }]);
  assert.equal(d.added[0].file, "b");
  assert.equal(d.fixed[0].file, "a");
  const files = await filesAtHead(
    [{ path: "m", text: "new" }, { path: "n", text: "x" }, { path: "keep", text: "k" }],
    [
      { path: "m", orig_path: null, index: " ", worktree: "M" },
      { path: "n", orig_path: null, index: "?", worktree: "?" },
      { path: "gone", orig_path: null, index: "D", worktree: " " },
    ],
    async (p) => "old " + p,
  );
  assert.deepEqual(files.sort((a, b) => a.path.localeCompare(b.path)), [{ path: "gone", text: "old gone" }, { path: "keep", text: "k" }, { path: "m", text: "old m" }]);
});
