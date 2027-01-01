import { test } from "node:test";
import assert from "node:assert/strict";
import { parseBackdrop, parseTheme } from "../src/lib/appearance.ts";

test("неизвестная тема — mono; фон включается только явно", () => {
  assert.equal(parseTheme("warm"), "warm");
  assert.equal(parseTheme("neon"), "mono");
  assert.equal(parseTheme(null), "mono");
  assert.equal(parseBackdrop(null), false);
  assert.equal(parseBackdrop("off"), false);
  assert.equal(parseBackdrop("on"), true);
});
