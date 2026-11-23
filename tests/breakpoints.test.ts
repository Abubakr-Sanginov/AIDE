import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canDebug,
  hasBreakpoint,
  hoverExpression,
  linesOf,
  pathKey,
  setLines,
  toggleBreakpoint,
  toStartFiles,
  type Breakpoints,
} from "../src/lib/breakpoints.ts";

test("toggle adds, sorts and removes a breakpoint", () => {
  let b: Breakpoints = {};
  b = toggleBreakpoint(b, "D:\\p\\a.js", 5);
  b = toggleBreakpoint(b, "D:\\p\\a.js", 2);
  assert.deepEqual(linesOf(b, "D:\\p\\a.js"), [2, 5]);
  assert.ok(hasBreakpoint(b, "D:\\p\\a.js", 5));
  b = toggleBreakpoint(b, "D:\\p\\a.js", 5);
  assert.deepEqual(linesOf(b, "D:\\p\\a.js"), [2]);
  b = toggleBreakpoint(b, "D:\\p\\a.js", 2);
  assert.deepEqual(b, {}, "a file without breakpoints disappears");
});

test("the same Windows file is one entry whatever the spelling", () => {
  assert.equal(pathKey("D:\\Proj\\a.js"), pathKey("d:/proj/A.js"));
  let b: Breakpoints = {};
  b = toggleBreakpoint(b, "D:\\Proj\\a.js", 1);
  b = toggleBreakpoint(b, "d:/proj/a.js", 1);
  assert.deepEqual(b, {});
});

test("unix paths stay case sensitive", () => {
  assert.notEqual(pathKey("/p/A.js"), pathKey("/p/a.js"));
});

test("setLines cleans the list and keeps identity when nothing changed", () => {
  const b = setLines({}, "/p/a.js", [3, 3, 1, 0, -2, 1.5]);
  assert.deepEqual(linesOf(b, "/p/a.js"), [1, 3]);
  assert.equal(setLines(b, "/p/a.js", [3, 1]), b);
  assert.deepEqual(setLines(b, "/p/a.js", []), {});
});

test("start payload lists every file", () => {
  let b: Breakpoints = {};
  b = toggleBreakpoint(b, "/p/a.js", 4);
  b = toggleBreakpoint(b, "/p/b.js", 9);
  assert.deepEqual(toStartFiles(b), [
    { path: "/p/a.js", lines: [4] },
    { path: "/p/b.js", lines: [9] },
  ]);
});

test("only JavaScript files can be debugged", () => {
  assert.ok(canDebug("a.js") && canDebug("b.MJS") && canDebug("c.cjs"));
  assert.ok(!canDebug("a.py") && !canDebug("a.ts") && !canDebug("js"));
});

test("hover takes identifiers and property chains only", () => {
  const line = "  const total = order.items.length + count;";
  assert.equal(hoverExpression(line, line.indexOf("order") + 2), "order");
  assert.equal(hoverExpression(line, line.indexOf("items") + 1), "order.items", "the chain up to the hovered word");
  assert.equal(hoverExpression(line, line.indexOf("length")), "order.items.length");
  assert.equal(hoverExpression(line, line.indexOf("count")), "count");
  assert.equal(hoverExpression(line, line.indexOf("total") + 1), "total");
});

test("hover never yields calls, operators or keywords", () => {
  assert.equal(hoverExpression("x = f(a) + 1", 0), "x");
  assert.equal(hoverExpression("x = f(a) + 1", 5), "f", "the callee name is only a name, not a call");
  assert.equal(hoverExpression("return value", 2), null, "keyword");
  assert.equal(hoverExpression("a + b", 2), null, "operator");
  assert.equal(hoverExpression("1abc", 1), null, "starts with a digit");
  assert.equal(hoverExpression("a..b", 2), null);
  assert.equal(hoverExpression("", 0), null);
  assert.equal(hoverExpression("abc", 99), null);
});
