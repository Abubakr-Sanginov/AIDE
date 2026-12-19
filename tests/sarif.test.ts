import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSarif } from "../src/lib/sarif.ts";

const findings = [
  { ruleId: "aws-key" as const, severity: "high" as const, file: "src/a.ts", line: 3, column: 5, snippet: "AKIA…", detail: "AWS key" },
  { ruleId: "aws-key" as const, severity: "low" as const, file: "src/b.ts", line: 1, column: 1, snippet: "AKIA…" },
  { ruleId: "eval" as const, severity: "medium" as const, file: "src/c.js", line: 9, column: 2, snippet: "eval(x)" },
];

test("rules are deduplicated and results keep line and level", () => {
  const sarif = buildSarif({ findings }) as { runs: { tool: { driver: { rules: { id: string }[] } }; results: Record<string, unknown>[] }[] };
  const run = sarif.runs[0];
  assert.deepEqual(run.tool.driver.rules.map((r) => r.id), ["aws-key", "eval"]);
  assert.equal(run.results.length, 3);
  assert.equal(run.results[0].level, "error");
  assert.equal(run.results[2].level, "warning");
  const loc = run.results[0].locations as { physicalLocation: { artifactLocation: { uri: string }; region: { startLine: number } } }[];
  assert.equal(loc[0].physicalLocation.artifactLocation.uri, "src/a.ts");
  assert.equal(loc[0].physicalLocation.region.startLine, 3);
});

test("dependency vulnerabilities become results with their own rules", () => {
  const sarif = buildSarif({
    findings: [],
    deps: [{ ecosystem: "npm", package: "left-pad", severity: "high", title: "Prototype pollution", fix: "обновить до 1.3.0", url: "https://example.invalid/1" }],
  }) as { runs: { tool: { driver: { rules: { id: string; helpUri?: string }[] } }; results: { ruleId: string; level: string; message: { text: string } }[] }[] };
  const run = sarif.runs[0];
  assert.equal(run.tool.driver.rules[0].id, "dependency/npm/left-pad");
  assert.equal(run.tool.driver.rules[0].helpUri, "https://example.invalid/1");
  assert.equal(run.results[0].ruleId, "dependency/npm/left-pad");
  assert.equal(run.results[0].level, "error");
  assert.match(run.results[0].message.text, /left-pad.*Prototype pollution.*1\.3\.0/);
});

test("empty report is still a valid SARIF document", () => {
  const sarif = buildSarif({ findings: [], version: "1.2.3" }) as { version: string; $schema: string; runs: { tool: { driver: { version: string; rules: unknown[] } }; results: unknown[] }[] };
  assert.equal(sarif.version, "2.1.0");
  assert.match(sarif.$schema, /sarif-2\.1\.0/);
  assert.equal(sarif.runs[0].tool.driver.version, "1.2.3");
  assert.deepEqual(sarif.runs[0].results, []);
});
