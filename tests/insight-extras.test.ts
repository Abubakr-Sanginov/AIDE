import { test } from "node:test";
import assert from "node:assert/strict";
import { addSample, deltaOf, dropped, parseHistory, sparkline } from "../src/lib/qualityTrend.ts";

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
