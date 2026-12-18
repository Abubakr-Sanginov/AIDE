import { test } from "node:test";
import assert from "node:assert/strict";
import { failedCount, shouldRerunAfterSave, WATCH_DEBOUNCE_MS, WATCH_MIN_GAP_MS } from "../src/lib/testWatch.ts";

test("watch reruns only after a save when the last run had failures", () => {
  const base = { watching: true, running: false, failed: 2, sinceLastMs: WATCH_MIN_GAP_MS };
  assert.equal(shouldRerunAfterSave(base), true);
  assert.equal(shouldRerunAfterSave({ ...base, watching: false }), false, "слежение выключено");
  assert.equal(shouldRerunAfterSave({ ...base, running: true }), false, "прогон уже идёт");
  assert.equal(shouldRerunAfterSave({ ...base, failed: 0 }), false, "упавших нет — гонять нечего");
});

test("a burst of saves does not start runs back to back", () => {
  const base = { watching: true, running: false, failed: 1 };
  assert.equal(shouldRerunAfterSave({ ...base, sinceLastMs: 0 }), false);
  assert.equal(shouldRerunAfterSave({ ...base, sinceLastMs: WATCH_MIN_GAP_MS - 1 }), false);
  assert.equal(shouldRerunAfterSave({ ...base, sinceLastMs: WATCH_MIN_GAP_MS }), true);
  assert.ok(WATCH_DEBOUNCE_MS > 0 && WATCH_DEBOUNCE_MS < WATCH_MIN_GAP_MS);
});

test("a broken or missing summary counts as no failures", () => {
  assert.equal(failedCount(null), 0);
  assert.equal(failedCount({}), 0);
  assert.equal(failedCount({ failed: -1 }), 0);
  assert.equal(failedCount({ failed: Number.NaN }), 0);
  assert.equal(failedCount({ failed: 3 }), 3);
});
