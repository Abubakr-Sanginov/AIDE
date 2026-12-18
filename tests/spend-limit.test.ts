import { test } from "node:test";
import assert from "node:assert/strict";
import { addSpend, dayKey, limitReached, parseLedger, parseLimit, spentOn } from "../src/lib/spendLimit.ts";

test("the day rolls over at local midnight", () => {
  assert.equal(dayKey(new Date(2026, 0, 5, 23, 59)), "2026-01-05");
  assert.equal(dayKey(new Date(2026, 11, 31, 0, 0)), "2026-12-31");
});

test("a limit of zero or garbage means no limit", () => {
  assert.equal(parseLimit(null), 0);
  assert.equal(parseLimit(""), 0);
  assert.equal(parseLimit("0"), 0);
  assert.equal(parseLimit("-5"), 0);
  assert.equal(parseLimit("abc"), 0);
  assert.equal(parseLimit("Infinity"), 0);
  assert.equal(parseLimit("1000000"), 0);
  assert.equal(parseLimit("2.5"), 2.5);
});

test("only a well-formed ledger is trusted", () => {
  assert.equal(parseLedger(null), null);
  assert.equal(parseLedger("{oops"), null);
  assert.equal(parseLedger('{"day":"вчера","usd":1}'), null);
  assert.equal(parseLedger('{"day":"2026-01-05","usd":-1}'), null);
  assert.equal(parseLedger('{"day":"2026-01-05","usd":"1"}'), null);
  assert.deepEqual(parseLedger('{"day":"2026-01-05","usd":1.25}'), { day: "2026-01-05", usd: 1.25 });
});

test("spending adds up within a day and starts over the next day", () => {
  let ledger = addSpend(null, "2026-01-05", 0.25);
  ledger = addSpend(ledger, "2026-01-05", 0.5);
  assert.equal(spentOn(ledger, "2026-01-05"), 0.75);
  assert.equal(spentOn(ledger, "2026-01-06"), 0);

  const nextDay = addSpend(ledger, "2026-01-06", 0.1);
  assert.equal(spentOn(nextDay, "2026-01-06"), 0.1);
  assert.equal(spentOn(nextDay, "2026-01-05"), 0);
});

test("a negative or broken cost never lowers the counter", () => {
  const ledger = addSpend({ day: "2026-01-05", usd: 2 }, "2026-01-05", -3);
  assert.equal(ledger.usd, 2);
  assert.equal(spentOn(addSpend(null, "2026-01-05", Number.NaN), "2026-01-05"), 0);
});

test("the limit is reached only when it is set and the counter got to it", () => {
  assert.equal(limitReached(5, 0), false, "без лимита ничего не блокируется");
  assert.equal(limitReached(4.99, 5), false);
  assert.equal(limitReached(5, 5), true);
  assert.equal(limitReached(5.01, 5), true);
});
