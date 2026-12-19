// Экспорт отчёта аудита в SARIF 2.1.0: находки по коду и уязвимости зависимостей
// в одном файле, который понимают GitHub Code Scanning, VS Code и другие просмотрщики.

import type { AuditFinding, Severity } from "./securityAudit";
import type { DepSeverity, DepVulnerability } from "./depAudit";

export interface SarifInput {
  findings: readonly AuditFinding[];
  deps?: readonly DepVulnerability[];
  /** Корень проекта — попадает в свойства запуска, чтобы отчёт было к чему привязать. */
  root?: string | null;
  version?: string;
}

const LEVEL: Record<Severity | DepSeverity, "error" | "warning" | "note"> = {
  critical: "error",
  high: "error",
  medium: "warning",
  moderate: "warning",
  low: "note",
  info: "note",
};

function level(s: Severity | DepSeverity): "error" | "warning" | "note" {
  return LEVEL[s] ?? "note";
}

/** Строит документ SARIF 2.1.0 (как объект) по находкам аудита и уязвимостям зависимостей. */
export function buildSarif(input: SarifInput): Record<string, unknown> {
  const findings = input.findings ?? [];
  const deps = input.deps ?? [];
  const ruleIds = new Set<string>();
  const rules: Record<string, unknown>[] = [];
  const addRule = (id: string, helpUri?: string) => {
    if (ruleIds.has(id)) return;
    ruleIds.add(id);
    rules.push({
      id,
      name: id,
      shortDescription: { text: id },
      ...(helpUri ? { helpUri } : {}),
    });
  };
  const results: Record<string, unknown>[] = [];
  for (const f of findings) {
    addRule(f.ruleId);
    results.push({
      ruleId: f.ruleId,
      level: level(f.severity),
      message: { text: `${f.detail ? `${f.detail}: ` : ""}${f.snippet || f.ruleId}`.slice(0, 1000) },
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri: f.file.split("\\").join("/") },
            region: { startLine: Math.max(1, f.line), startColumn: Math.max(1, f.column) },
          },
        },
      ],
    });
  }
  for (const d of deps) {
    const ruleId = `dependency/${d.ecosystem}/${d.package}`;
    addRule(ruleId, d.url);
    const text = [
      `${d.package}${d.range ? ` (${d.range})` : ""}: ${d.title}`,
      d.fix ? `исправление: ${d.fix}` : "",
    ]
      .filter(Boolean)
      .join(" — ")
      .slice(0, 1000);
    results.push({
      ruleId,
      level: level(d.severity),
      message: { text },
      ...(d.url ? { helpUri: d.url } : {}),
      properties: { ecosystem: d.ecosystem, package: d.package, severity: d.severity },
    });
  }
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "AIDE",
            informationUri: "https://aide.dev",
            version: input.version ?? "0.0.0",
            rules,
          },
        },
        automationDetails: { id: "aide/security-audit" },
        properties: { root: input.root ?? "" },
        results,
      },
    ],
  };
}

/** Готовый к сохранению текст SARIF. */
export function sarifText(input: SarifInput): string {
  return JSON.stringify(buildSarif(input), null, 2);
}
