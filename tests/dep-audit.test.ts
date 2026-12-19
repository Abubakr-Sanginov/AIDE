import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCargoAudit, parseNpmAudit, summarizeDeps } from "../src/lib/depAudit.ts";

const NPM_JSON = JSON.stringify({
  auditReportVersion: 2,
  vulnerabilities: {
    "left-pad": {
      name: "left-pad",
      severity: "moderate",
      range: "<1.3.0",
      via: [{ source: 1, title: "Prototype pollution", url: "https://example.invalid/1", severity: "high", range: "<1.3.0" }],
      fixAvailable: { name: "left-pad", version: "1.3.0", isSemVerMajor: false },
    },
    "old-dep": {
      name: "old-dep",
      severity: "low",
      range: ">=0.1.0",
      via: ["another-pkg"],
      fixAvailable: false,
    },
  },
});

test("npm audit: titles, worst severity and fix are extracted", () => {
  const deps = parseNpmAudit(NPM_JSON);
  assert.equal(deps.length, 2);
  const left = deps[0];
  assert.equal(left.ecosystem, "npm");
  assert.equal(left.package, "left-pad");
  assert.equal(left.severity, "high", "берётся худшая серьёзность из via");
  assert.equal(left.title, "Prototype pollution");
  assert.equal(left.range, "<1.3.0");
  assert.equal(left.fix, "обновить left-pad до 1.3.0");
  assert.equal(left.url, "https://example.invalid/1");
  const old = deps[1];
  assert.equal(old.severity, "low");
  assert.equal(old.title, "через another-pkg");
  assert.equal(old.fix, "исправленной версии нет");
});

const CARGO_JSON = JSON.stringify({
  vulnerabilities: {
    list: [
      {
        advisory: { id: "RUSTSEC-2024-0001", package: "time", title: "Segfault", severity: "medium", url: "https://rustsec.org/advisories/RUSTSEC-2024-0001" },
        versions: { patched: [">=0.3.36"] },
        package: { name: "time", version: "0.1.45" },
      },
      {
        advisory: { id: "RUSTSEC-2024-0002", package: "yaml", title: "Unsound", severity: null },
        versions: { patched: [] },
        package: { name: "yaml", version: "0.1.0" },
      },
    ],
  },
});

test("cargo audit: advisory id, patched versions and missing severity", () => {
  const deps = parseCargoAudit(CARGO_JSON);
  assert.equal(deps.length, 2);
  assert.equal(deps[0].ecosystem, "cargo");
  assert.equal(deps[0].package, "time");
  assert.equal(deps[0].severity, "moderate");
  assert.equal(deps[0].title, "RUSTSEC-2024-0001: Segfault");
  assert.equal(deps[0].fix, "обновить до >=0.3.36");
  assert.equal(deps[0].url, "https://rustsec.org/advisories/RUSTSEC-2024-0001");
  assert.equal(deps[1].severity, "low");
  assert.equal(deps[1].fix, "исправленной версии нет");
});

test("broken or unrelated JSON yields an empty list instead of throwing", () => {
  assert.deepEqual(parseNpmAudit("not json"), []);
  assert.deepEqual(parseNpmAudit("{}"), []);
  assert.deepEqual(parseCargoAudit("[]"), []);
  assert.deepEqual(parseCargoAudit(JSON.stringify({ vulnerabilities: { list: "x" } })), []);
});

test("summary counts by severity", () => {
  const deps = [...parseNpmAudit(NPM_JSON), ...parseCargoAudit(CARGO_JSON)];
  const s = summarizeDeps(deps);
  assert.deepEqual(s, { critical: 0, high: 1, moderate: 1, low: 2, info: 0 });
});
