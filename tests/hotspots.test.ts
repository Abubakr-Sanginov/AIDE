import { test } from "node:test";
import assert from "node:assert/strict";
import { pickCandidates, rankHotspots } from "../src/lib/hotspots.ts";

const NOW = Date.parse("2026-12-19T00:00:00Z");
const day = (n: number) => new Date(NOW - n * 86_400_000).toISOString();

test("pickCandidates: самые большие, без тестов и мелочи", () => {
  const files = [
    { file: "a.ts", lines: 500 },
    { file: "b.ts", lines: 900 },
    { file: "c.test.ts", lines: 2000 },
    { file: "tiny.ts", lines: 10 },
  ];
  const got = pickCandidates(files, (p) => p.includes(".test."), 2);
  assert.deepEqual(got.map((f) => f.file), ["b.ts", "a.ts"]);
});

test("rankHotspots: свежие правки весят больше, один коммит — не горячая точка", () => {
  const rows = [
    { file: "old.ts", lines: 1000, dates: [day(400), day(380), day(300), day(200)] },
    { file: "fresh.ts", lines: 1000, dates: [day(1), day(5), day(9), day(400)] },
    { file: "once.ts", lines: 9999, dates: [day(1)] },
    { file: "small.ts", lines: 100, dates: [day(1), day(2), day(3), day(4)] },
  ];
  const r = rankHotspots(rows, NOW);
  assert.deepEqual(r.map((h) => h.file), ["fresh.ts", "small.ts", "old.ts"]);
  assert.equal(r[0].recent, 3);
  assert.equal(r[0].commits, 4);
  assert.equal(rankHotspots(rows, NOW, 1).length, 1);
});
