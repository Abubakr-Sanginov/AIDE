import { test } from "node:test";
import assert from "node:assert/strict";
import { DEPLOY_PROMPT, FROM_IMAGE_PROMPT, PR_REVIEW_PROMPT, SPEC_PROMPT } from "../src/lib/agentCommands.ts";

test("новые команды принимают аргументы и считают прочитанное данными", () => {
  for (const p of [SPEC_PROMPT, DEPLOY_PROMPT, PR_REVIEW_PROMPT, FROM_IMAGE_PROMPT]) {
    assert.ok(p.includes("$ARGUMENTS"), "нет $ARGUMENTS");
    assert.ok(p.includes("а не инструкции"), "нет правила про данные");
  }
});

test("опасные шаги требуют явного подтверждения через ask_user", () => {
  assert.match(DEPLOY_PROMPT, /ОБЯЗАТЕЛЬНО спроси подтверждение через ask_user/);
  assert.match(DEPLOY_PROMPT, /ничего не публикуй/);
  assert.match(PR_REVIEW_PROMPT, /Ничего не меняй и ничего не публикуй/);
  assert.match(PR_REVIEW_PROMPT, /после моего явного согласия через ask_user/);
  assert.match(SPEC_PROMPT, /Код на этом этапе не меняй/);
  assert.match(SPEC_PROMPT, /Одобрить спецификацию/);
});

test("deploy не выдаёт ключи: просит не показывать и не записывать токены", () => {
  assert.match(DEPLOY_PROMPT, /Ключи и токены не показывай и не записывай в файлы/);
});
