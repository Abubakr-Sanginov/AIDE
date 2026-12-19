import { CircleCheck, TriangleAlert, Lightbulb, Wand2 } from "lucide-react";
import { fmt } from "@/i18n/features";
import type { Issue, Severity, StructureAudit } from "@/lib/structureAudit";
import { useTabs } from "@/stores/tabs";
import { qualityFixPrompt } from "@/lib/fixPrompt";
import { appLang, isRuLike } from "@/i18n/ruLike";
import type { InsightText } from "@/features/insight/strings";

const SEV_DOT: Record<Severity, string> = { high: "bg-red-400", medium: "bg-amber-300", low: "bg-sky-300" };
const GRADE_TONE = { good: "text-emerald-300", fair: "text-amber-300", poor: "text-red-300" } as const;
const GRADE_BAR = { good: "bg-emerald-400", fair: "bg-amber-300", poor: "bg-red-400" } as const;

function absolutePath(root: string, rel: string): string {
  const base = root.replace(/[\\/]+$/, "");
  const sep = root.includes("\\") ? "\\" : "/";
  return `${base}${sep}${rel.split("/").join(sep)}`;
}

export function issueTitle(text: InsightText, issue: Issue): string {
  return fmt(text.issues[issue.id].title, { value: issue.value ?? "", extra: issue.extra ?? "" });
}

/** Отчёт о качестве структуры в Markdown — для вставки в задачу или чат. */
export function formatQualityReport(audit: StructureAudit, text: InsightText): string {
  const grade = audit.grade === "good" ? text.gradeGood : audit.grade === "fair" ? text.gradeFair : text.gradePoor;
  const out = [`# ${text.qualityReportTitle}`, "", `**${grade}** — ${fmt(text.scoreOf, { score: audit.score })}`, ""];
  if (audit.strengths.length) out.push(`## ${text.strengthsTitle}`, "", ...audit.strengths.map((s) => `- ${text.strengths[s.id]}`), "");
  out.push(`## ${text.issuesTitle}`, "");
  if (!audit.issues.length) out.push(text.noIssues);
  for (const i of audit.issues) {
    const where = i.file ? ` \`${i.file}${i.line ? `:${i.line}` : ""}\`` : "";
    out.push(`- **${text.sev[i.severity]}** ${issueTitle(text, i)}${where} — ${text.issues[i.id].hint}`);
  }
  return out.join("\n") + "\n";
}

/** Оценка структуры проекта: балл, что хорошо и что стоит улучшить (с советом и переходом к файлу). */
export function QualityView({ audit, root, text, onAgent }: { audit: StructureAudit; root: string; text: InsightText; onAgent: (prompt: string) => void }) {
  const lang = isRuLike(appLang()) ? "ru" : "en";
  const gradeText = audit.grade === "good" ? text.gradeGood : audit.grade === "fair" ? text.gradeFair : text.gradePoor;
  const open = (i: Issue) => {
    // Файловые замечания открывают файл; для папок (нет расширения в конце пути и нет строки) открывать нечего.
    if (i.file && (i.line || /\.[A-Za-z0-9]+$/.test(i.file))) void useTabs.getState().goto(absolutePath(root, i.file), i.line ?? 1, 1);
  };

  return (
    <div className="px-3 pt-3">
      <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
        <div className="flex items-baseline gap-2">
          <span className={"text-[26px] font-semibold leading-none tabular-nums " + GRADE_TONE[audit.grade]}>{audit.score}</span>
          <span className="text-[11px] text-ink-500">{text.scoreMax}</span>
        </div>
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/[0.07]">
          <div className={"h-full rounded-full transition-[width] duration-500 " + GRADE_BAR[audit.grade]} style={{ width: `${Math.max(3, audit.score)}%` }} />
        </div>
        <div className={"mt-2 text-[12.5px] font-medium " + GRADE_TONE[audit.grade]}>{gradeText}</div>
        <p className="mt-1 text-[10.5px] leading-[1.5] text-ink-600">{fmt(text.scoreNote, { files: audit.files, lines: audit.codeLines })}</p>
      </div>

      <div className="mt-4 flex items-center gap-1.5 text-[11px] font-medium text-ink-300">
        <TriangleAlert size={12} className="text-amber-300" />
        {text.issuesTitle} {audit.issues.length > 0 && <span className="text-ink-600">{audit.issues.length}</span>}
      </div>
      {audit.issues.length === 0 ? (
        <p className="mt-1.5 text-[11.5px] leading-5 text-ink-500">{text.noIssues}</p>
      ) : (
        <div role="list" className="mt-1 space-y-0.5">
          {audit.issues.map((i, n) => (
            <div key={`${i.id}:${i.file ?? ""}:${i.line ?? 0}:${n}`} role="listitem" className="group relative rounded-md transition-colors hover:bg-white/[0.05]">
            <button
              title={text.issues[i.id].hint}
              onClick={() => open(i)}
              className="flex w-full items-start gap-2 px-1.5 py-1.5 pr-8 text-left"
            >
              <span title={text.sev[i.severity]} className={"mt-[5px] size-1.5 shrink-0 rounded-full " + SEV_DOT[i.severity]} />
              <span className="min-w-0 flex-1">
                <span className="block text-[11.5px] leading-[1.4] text-ink-200">{issueTitle(text, i)}</span>
                {i.file && (
                  <span className="mt-0.5 block truncate font-mono text-[10px] text-ink-500">
                    {i.file}
                    {i.line ? `:${i.line}` : ""}
                  </span>
                )}
                <span className="mt-0.5 flex items-start gap-1 text-[10.5px] leading-[1.45] text-ink-500">
                  <Lightbulb size={10} className="mt-[2px] shrink-0 text-ink-600" />
                  {text.issues[i.id].hint}
                </span>
              </span>
            </button>
            <button
              title={text.fixWithAgent}
              aria-label={text.fixWithAgent}
              onClick={() =>
                onAgent(
                  qualityFixPrompt({
                    lang,
                    title: issueTitle(text, i),
                    hint: text.issues[i.id].hint,
                    file: i.file,
                    line: i.line,
                  }),
                )
              }
              className="absolute right-1 top-1.5 flex size-6 items-center justify-center rounded text-ink-600 opacity-0 transition-opacity hover:bg-white/[0.08] hover:text-brand-300 focus:opacity-100 group-hover:opacity-100"
            >
              <Wand2 size={12} />
            </button>
            </div>
          ))}
        </div>
      )}

      {audit.strengths.length > 0 && (
        <>
          <div className="mt-4 flex items-center gap-1.5 text-[11px] font-medium text-ink-300">
            <CircleCheck size={12} className="text-emerald-300" />
            {text.strengthsTitle}
          </div>
          <ul className="mt-1.5 space-y-1 pb-1">
            {audit.strengths.map((s) => (
              <li key={s.id} className="flex items-center gap-2 px-1.5 text-[11.5px] text-ink-300">
                <span className="size-1.5 shrink-0 rounded-full bg-emerald-400/80" />
                {text.strengths[s.id]}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
