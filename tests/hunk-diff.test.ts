import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePreviewHunks } from "../src/lib/hunkDiff.ts";

const TWO_HUNKS = [
  "--- a/src/x.ts",
  "+++ b/src/x.ts",
  "@@ -1,3 +1,3 @@",
  " a",
  "-b",
  "+B",
  " c",
  "@@ -10,2 +10,3 @@",
  " j",
  "+K",
  " l",
  "",
].join("\n");

test("hunks are parsed in order with counts and file name", () => {
  const hunks = parsePreviewHunks(TWO_HUNKS);
  assert.equal(hunks.length, 2);
  assert.equal(hunks[0].file, "src/x.ts");
  assert.equal(hunks[0].header, "@@ -1,3 +1,3 @@");
  assert.equal(hunks[0].added, 1);
  assert.equal(hunks[0].removed, 1);
  assert.deepEqual(hunks[0].lines[1], { kind: "-", text: "b" });
  assert.equal(hunks[1].added, 1);
  assert.equal(hunks[1].removed, 0);
  assert.equal(hunks[1].lines.length, 3);
});

test("new and deleted files keep their real path", () => {
  const created = parsePreviewHunks("--- /dev/null\n+++ b/new.txt\n@@ -0,0 +1,1 @@\n+hello\n");
  assert.equal(created.length, 1);
  assert.equal(created[0].file, "new.txt");
  const deleted = parsePreviewHunks("--- a/old.txt\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-hello\n");
  assert.equal(deleted[0].file, "old.txt");
  assert.equal(deleted[0].removed, 1);
});

test("several files in one patch are numbered across files", () => {
  const both =
    "--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-x\n+X\n" +
    "--- a/b.txt\n+++ b/b.txt\n@@ -1 +1 @@\n-y\n+Y\n";
  const hunks = parsePreviewHunks(both);
  assert.equal(hunks.length, 2);
  assert.equal(hunks[0].file, "a.txt");
  assert.equal(hunks[1].file, "b.txt");
});

test("garbage without a diff header yields no hunks", () => {
  assert.deepEqual(parsePreviewHunks(""), []);
  assert.deepEqual(parsePreviewHunks("just some text\n"), []);
});
