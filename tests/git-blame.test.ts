import { test } from "node:test";
import assert from "node:assert/strict";
import { blameAuthor, blameLabels, blameRows, shortAge } from "../src/features/git/blameModel.ts";

const line = (n: number, hash: string, author = "Иван Петров", time = 1_700_000_000, uncommitted = false) => ({
  line: n,
  hash,
  author,
  time,
  summary: "fix: правка",
  uncommitted,
});

test("shortAge picks a compact unit", () => {
  const now = 1_700_000_000;
  assert.equal(shortAge(now, now), "0s");
  assert.equal(shortAge(now - 42, now), "42s");
  assert.equal(shortAge(now - 5 * 60, now), "5m");
  assert.equal(shortAge(now - 3 * 3600, now), "3h");
  assert.equal(shortAge(now - 12 * 86400, now), "12d");
  // Будущее время не даёт отрицательных значений.
  assert.equal(shortAge(now + 500, now), "0s");
  // Старше 60 дней — дата дд.мм.гг.
  const old = Date.parse("2024-03-05T12:00:00Z") / 1000;
  const label = shortAge(old, Date.parse("2024-12-01T12:00:00Z") / 1000);
  assert.match(label, /^\d{2}\.\d{2}\.\d{2}$/);
});

test("blameAuthor keeps the first word and shortens long names", () => {
  assert.equal(blameAuthor("Иван Петров"), "Иван");
  assert.equal(blameAuthor("  AIDE   Test "), "AIDE");
  assert.equal(blameAuthor(""), "—");
  assert.equal(blameAuthor("ОченьДлинноеИмяАвтора"), "ОченьДлинноеИ…");
  assert.equal(blameAuthor("Александр", 5), "Алек…");
});

test("blameLabels shows only the first line of a commit block", () => {
  const now = 1_700_000_000 + 3 * 3600;
  const labels = blameLabels([line(1, "aaaa1111", "Иван Петров", now - 3 * 3600), line(2, "aaaa1111", "Иван Петров", now - 3 * 3600), line(3, "bbbb2222", "Мария", now - 600)], now, "не закоммичено");
  assert.deepEqual(labels, ["Иван · 3h", "", "Мария · 10m"]);
});

test("uncommitted lines collapse into one label and carry their own tooltip", () => {
  const now = 1_700_000_000;
  const rows = blameRows(
    [line(1, "aaaa1111"), line(2, ""), line(3, "", "Not Committed Yet", now, true)],
    now,
    "не закоммичено",
    (t) => new Date(t * 1000).toISOString(),
  );
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => r.label), ["Иван · 0s", "не закоммичено", ""]);
  assert.match(rows[0].title, /Иван Петров · aaaa1111 · 2023-11-14T22:13:20.000Z — fix: правка/);
  assert.equal(rows[1].title, "не закоммичено");
  // Номера строк сохраняются: полоса редактора ставит подписи по ним.
  assert.deepEqual(rows.map((r) => r.line), [1, 2, 3]);
});

test("labels are computed from the time, not from the clock of the test run", () => {
  const now = 1_700_000_000 + 7200;
  const rows = blameRows([line(1, "aaaa1111", "Мария", now - 7200)], now, "не закоммичено", String);
  assert.equal(rows[0].label, "Мария · 2h");
});
