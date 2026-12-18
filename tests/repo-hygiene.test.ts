import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";

// The repository must never track scratch scripts, harvested cookies or model weights:
// one `git add -A` is enough to drag them into the public history. These rules guard that.
function trackedFiles(): string[] | null {
  try {
    const out = execFileSync("git", ["ls-files"], { encoding: "utf8" });
    return out
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return null;
  }
}

const tracked = trackedFiles();

const FORBIDDEN: { pattern: RegExp; why: string }[] = [
  { pattern: /^[^/]+\.cjs$/, why: "ad-hoc probe script in the repository root" },
  { pattern: /^ml\//, why: "local model sandbox" },
  { pattern: /(^|\/)(cookie\.txt|cookies\.txt|ghcookies\.txt|headers\.txt|proxies\.txt|mail\.json)$/, why: "harvested session or mailbox data" },
  { pattern: /(^|\/)\.env($|\.(?!example$|sample$|template$))/, why: "local environment file" },
  { pattern: /\.(gguf|safetensors|onnx|pth)$/i, why: "model weights" },
];

test("the repository tracks no scratch scripts, harvested credentials or model weights", (t) => {
  if (!tracked) return t.skip("git is not available");
  const bad = tracked.filter((file) => FORBIDDEN.some((rule) => rule.pattern.test(file)));
  assert.deepEqual(
    bad,
    [],
    `remove from git or add to .gitignore: ${bad
      .map((file) => `${file} (${FORBIDDEN.find((rule) => rule.pattern.test(file))!.why})`)
      .join("; ")}`,
  );
});

test(".gitignore keeps probe scripts and local drafts out of commits", (t) => {
  if (!tracked) return t.skip("git is not available");
  const lines = readFileSync(".gitignore", "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim());
  for (const rule of ["/*.cjs", "/ml/", ".aide/codex-for-oss-application.md", ".aide/launch-announcement.md"]) {
    assert.ok(lines.includes(rule), `.gitignore lost the rule ${rule}`);
  }
});

const MAX_TRACKED_BYTES = 30 * 1024 * 1024;
// The site ships installers and the Android build on purpose; nothing else belongs in git at that size.
const BIG_FILE_ALLOWED = /^site\/downloads\//;

test("no huge binary sneaks into git outside the site downloads", (t) => {
  if (!tracked) return t.skip("git is not available");
  const big: string[] = [];
  for (const file of tracked) {
    if (BIG_FILE_ALLOWED.test(file)) continue;
    let size = 0;
    try {
      size = statSync(file).size;
    } catch {
      continue; // удалён в рабочей копии — проверять нечего
    }
    if (size > MAX_TRACKED_BYTES) big.push(`${file} (${Math.round(size / 1024 / 1024)} MB)`);
  }
  assert.deepEqual(big, [], `move large files out of git: ${big.join(", ")}`);
});
