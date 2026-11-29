import { test } from "node:test";
import assert from "node:assert/strict";
import { onWindowLeft } from "../src/lib/windowLeft.ts";

function fake() {
  let blur: (() => void) | null = null;
  let pending: (() => void) | null = null;
  const win = {
    addEventListener: (_: string, f: () => void) => void (blur = f),
    removeEventListener: () => void (blur = null),
    setTimeout: (f: () => void) => ((pending = f), 1),
    clearTimeout: () => void (pending = null),
  } as unknown as Window;
  return { win, blur: () => blur?.(), later: () => pending?.() };
}

test("a blink of focus does not close a menu, really leaving the window does", () => {
  for (const [focusedAgain, closes] of [[true, 0], [false, 1]] as const) {
    const w = fake();
    let closed = 0;
    const off = onWindowLeft(() => closed++, w.win, { hasFocus: () => focusedAgain });
    w.blur();
    assert.equal(closed, 0, "nothing closes at the moment of the blur");
    w.later();
    assert.equal(closed, closes);
    off();
  }
});
