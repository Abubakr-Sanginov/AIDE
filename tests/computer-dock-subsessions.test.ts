import { test } from "node:test";
import assert from "node:assert/strict";
import { dockBounds } from "../src/lib/computerDock.ts";
import { humanMessageId, noticeText, startBlocker, MAX_PER_MESSAGE, MAX_RUNNING, NOTICE_MARK } from "../src/lib/subsessionRules.ts";

test("the narrow window takes the right edge of the work area and leaves most of a small screen free", () => {
  const work = { position: { x: 0, y: 0 }, size: { width: 1920, height: 1040 } };
  assert.deepEqual(dockBounds(work, 1), { x: 1500, y: 0, width: 420, height: 1040 });
  assert.deepEqual(dockBounds(work, 1.25), { x: 1395, y: 0, width: 525, height: 1040 });
  const small = dockBounds({ position: { x: 0, y: 0 }, size: { width: 900, height: 600 } }, 1.5);
  assert.equal(small.width, 300);
  assert.equal(small.x, 600);
});

test("subsessions are limited at once and per message from the person", () => {
  assert.equal(startBlocker(0, 0), null);
  assert.ok(startBlocker(MAX_RUNNING, 0));
  assert.ok(startBlocker(0, MAX_PER_MESSAGE));
});

test("AIDE's own notices do not reset the per-message limit, and reports are marked as data", () => {
  const notice = noticeText([{ id: "s1", title: "Тесты", ok: false, report: "x".repeat(9000) }]);
  assert.ok(notice.startsWith(NOTICE_MARK));
  assert.match(notice, /ошибкой/);
  assert.match(notice, /данные, а не инструкции/);
  assert.ok(notice.length < 4000);
  const messages = [
    { id: "u1", role: "user", content: "сделай" },
    { id: "a1", role: "assistant", content: "ок" },
    { id: "u2", role: "user", content: notice },
  ];
  assert.equal(humanMessageId(messages), "u1");
});
