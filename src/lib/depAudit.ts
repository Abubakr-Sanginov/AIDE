// Разбор ответов `npm audit --json` и `cargo audit --json` в один список уязвимостей.
// Чистые функции: сеть и процессы — забота бэкенда (dep_audit.rs).

export type DepSeverity = "critical" | "high" | "moderate" | "low" | "info";

export interface DepVulnerability {
  ecosystem: "npm" | "cargo";
  package: string;
  severity: DepSeverity;
  title: string;
  /** Уязвимый диапазон версий, если инструмент его назвал. */
  range?: string;
  /** Что сделать: версия с исправлением или пояснение, что его нет. */
  fix?: string;
  url?: string;
}

const RANK: Record<DepSeverity, number> = { critical: 4, high: 3, moderate: 2, low: 1, info: 0 };

export function severityRank(s: DepSeverity): number {
  return RANK[s];
}

function sev(raw: unknown): DepSeverity {
  const s = typeof raw === "string" ? raw.toLowerCase() : "";
  if (s === "critical" || s === "high" || s === "moderate" || s === "low" || s === "info") return s;
  if (s === "medium") return "moderate";
  // В RUSTSEC у многих предупреждений серьёзность не указана: считаем их низкими, но не прячем.
  return "low";
}

function parseJson(json: string): Record<string, unknown> | null {
  try {
    const data: unknown = JSON.parse(json);
    return data && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** `npm audit --json` (auditReportVersion 2): vulnerabilities[name] -> запись. */
export function parseNpmAudit(json: string): DepVulnerability[] {
  const data = parseJson(json);
  const vulns = data?.vulnerabilities;
  if (!vulns || typeof vulns !== "object") return [];
  const out: DepVulnerability[] = [];
  for (const [name, raw] of Object.entries(vulns as Record<string, unknown>)) {
    if (!raw || typeof raw !== "object") continue;
    const v = raw as Record<string, unknown>;
    let severity = sev(v.severity);
    let range = typeof v.range === "string" ? v.range : "";
    const titles: string[] = [];
    let url: string | undefined;
    const via = Array.isArray(v.via) ? v.via : [];
    for (const item of via) {
      if (typeof item === "string") {
        titles.push(`через ${item}`);
      } else if (item && typeof item === "object") {
        const o = item as Record<string, unknown>;
        if (typeof o.title === "string") titles.push(o.title);
        if (typeof o.url === "string" && !url) url = o.url;
        if (typeof o.range === "string" && !range) range = o.range;
        const s = sev(o.severity);
        if (RANK[s] > RANK[severity]) severity = s;
      }
    }
    let fix: string | undefined;
    const fa = v.fixAvailable;
    if (fa === true) fix = "есть обновление";
    else if (fa && typeof fa === "object") {
      const f = fa as Record<string, unknown>;
      if (typeof f.name === "string" && typeof f.version === "string") fix = `обновить ${f.name} до ${f.version}`;
      else if (typeof f.version === "string") fix = `обновить до ${f.version}`;
    } else if (fa === false) fix = "исправленной версии нет";
    out.push({
      ecosystem: "npm",
      package: name,
      severity,
      title: titles.join("; ") || "уязвимость зависимости",
      range: range || undefined,
      fix,
      url,
    });
  }
  out.sort((a, b) => RANK[b.severity] - RANK[a.severity] || a.package.localeCompare(b.package));
  return out;
}

/** `cargo audit --json`: vulnerabilities.list[] с advisory и package. */
export function parseCargoAudit(json: string): DepVulnerability[] {
  const data = parseJson(json);
  const vulns = data?.vulnerabilities;
  const list = vulns && typeof vulns === "object" ? (vulns as { list?: unknown }).list : undefined;
  if (!Array.isArray(list)) return [];
  const out: DepVulnerability[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const adv = o.advisory && typeof o.advisory === "object" ? (o.advisory as Record<string, unknown>) : {};
    const pkg = o.package && typeof o.package === "object" ? (o.package as Record<string, unknown>) : {};
    const versionsRaw = [o.versions, adv.versions].find((v) => v && typeof v === "object") as
      | Record<string, unknown>
      | undefined;
    const patched = Array.isArray(versionsRaw?.patched)
      ? (versionsRaw.patched as unknown[]).filter((x): x is string => typeof x === "string")
      : [];
    const name =
      typeof pkg.name === "string" ? pkg.name : typeof adv.package === "string" ? adv.package : "?";
    const id = typeof adv.id === "string" ? adv.id : "";
    out.push({
      ecosystem: "cargo",
      package: name,
      severity: sev(adv.severity),
      title: typeof adv.title === "string" ? `${id ? `${id}: ` : ""}${adv.title}` : id || "уязвимость зависимости",
      fix: patched.length ? `обновить до ${patched.join(", ")}` : "исправленной версии нет",
      url: typeof adv.url === "string" ? adv.url : undefined,
    });
  }
  out.sort((a, b) => RANK[b.severity] - RANK[a.severity] || a.package.localeCompare(b.package));
  return out;
}

/** Сводка по серьёзности для шапки панели. */
export function summarizeDeps(deps: readonly DepVulnerability[]): Record<DepSeverity, number> {
  const out: Record<DepSeverity, number> = { critical: 0, high: 0, moderate: 0, low: 0, info: 0 };
  for (const d of deps) out[d.severity] += 1;
  return out;
}
