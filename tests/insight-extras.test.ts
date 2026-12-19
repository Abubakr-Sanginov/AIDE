import { test } from "node:test";
import assert from "node:assert/strict";
import { addSample, deltaOf, dropped, parseHistory, sparkline } from "../src/lib/qualityTrend.ts";
import { nextBookmark, parseBookmarks, toggleBookmark } from "../src/lib/bookmarks.ts";

test("история оценок: повтор обновляет время, лимит, дельта и падение", () => {
  let h = addSample([], { t: 1, score: 80, issues: 5 });
  h = addSample(h, { t: 2, score: 80, issues: 5 });
  assert.deepEqual(h, [{ t: 2, score: 80, issues: 5 }]);
  assert.equal(deltaOf(h), null);
  h = addSample(h, { t: 3, score: 70, issues: 8 });
  assert.equal(deltaOf(h), -10);
  assert.equal(dropped(h), true);
  assert.equal(dropped(addSample(h, { t: 4, score: 69, issues: 9 })), false);
  let long = h;
  for (let i = 0; i < 50; i++) long = addSample(long, { t: 10 + i, score: i % 100, issues: i });
  assert.equal(long.length, 30);
});

test("sparkline и parseHistory", () => {
  assert.equal(sparkline([0, 100], 10, 10), "M0.0 10.0 L10.0 0.0");
  assert.equal(sparkline([50], 10, 10), "M0 5.0 L10 5.0");
  assert.equal(sparkline([60, 60], 10, 10), "M0.0 5.0 L10.0 5.0");
  // ряд 78→58 растягивается на всю высоту, а не лежит почти плоско
  assert.equal(sparkline([78, 58], 10, 10), "M0.0 0.0 L10.0 10.0");
  assert.equal(sparkline([], 10, 10), "");
  assert.deepEqual(parseHistory([{ t: 1, score: 50, issues: 2 }, { t: 1, score: 500, issues: 2 }, "x", null, { t: "1", score: 1, issues: 1 }]), [{ t: 1, score: 50, issues: 2 }]);
  assert.deepEqual(parseHistory("nope"), []);
});

test("закладки: переключатель, обход по кругу, чтение из хранилища", () => {
  let l = toggleBookmark([], { file: "b.ts", line: 5, label: " x " });
  assert.equal(l.added, true);
  l = toggleBookmark(l.list, { file: "a.ts", line: 9, label: "" });
  assert.deepEqual(l.list.map((b) => `${b.file}:${b.line}`), ["a.ts:9", "b.ts:5"]);
  assert.equal(l.list[1].label, "x");
  assert.equal(nextBookmark(l.list, "a.ts", 9)?.file, "b.ts");
  assert.equal(nextBookmark(l.list, "b.ts", 5)?.file, "a.ts"); // по кругу
  assert.equal(nextBookmark(l.list, "b.ts", 5, -1)?.file, "a.ts");
  assert.equal(nextBookmark(l.list, "a.ts", 9, -1)?.file, "b.ts");
  const off = toggleBookmark(l.list, { file: "a.ts", line: 9, label: "" });
  assert.equal(off.added, false);
  assert.equal(off.list.length, 1);
  assert.deepEqual(parseBookmarks([{ file: "../etc", line: 1 }, { file: "a\\b.ts", line: 2, label: "k" }, { file: "c", line: 0 }]), [{ file: "a/b.ts", line: 2, label: "k" }]);
  assert.equal(nextBookmark([], "a", 1), null);
});
