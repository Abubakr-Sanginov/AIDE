import { test } from "node:test";
import assert from "node:assert/strict";
import { addPiece, estimateTokens, newMeter, tokensPerSecond } from "../src/lib/tokenSpeed.ts";

test("token estimate depends on the script", () => {
  assert.equal(estimateTokens("abcdefgh"), 2);
  assert.equal(estimateTokens("привет!!"), 3.5);
});

test("speed counts generation time and leaves out pauses", () => {
  const m = newMeter();
  addPiece(m, "x".repeat(40), 1000); // starts the clock
  assert.equal(tokensPerSecond(m), undefined);
  addPiece(m, "x".repeat(40), 2000);
  addPiece(m, "x".repeat(400), 60_000); // after a tool run: only restarts the clock
  addPiece(m, "x".repeat(40), 61_000);
  assert.equal(tokensPerSecond(m), 10);
});
