import { EyeOff as EyeSlash } from "lucide-react";
import { CircleCheck, Flame, Loader2, TriangleAlert, Lightbulb, Wand2 } from "lucide-react";
import { fmt } from "@/i18n/features";
import type { Issue, Severity, StructureAudit } from "@/lib/structureAudit";
import { useTabs } from "@/stores/tabs";
import { hotspotFixPrompt, qualityFixPrompt } from "@/lib/fixPrompt";
import { fixAllPrompt, MAX_FIX_ITEMS } from "@/lib/qualityIgnore";
import { useInsight } from "@/features/insight/store";
import { deltaOf, sparkline, type QualitySample } from "@/lib/qualityTrend";
import type { Hotspot } from "@/lib/hotspots";
import type { HotspotStatus } from "@/features/insight/store";
import { appLang, isRuLike } from "@/i18n/ruLike";
import type { InsightText } from "@/features/insight/strings";
import { QualityExtras } from "@/features/insight/QualityExtras";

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
interface QualityViewProps {
  audit: StructureAudit;
  root: string;
  text: InsightText;
  onAgent: (prompt: string) => void;
  history: QualitySample[];
  hotspots: Hotspot[];
  hotspotStatus: HotspotStatus;
}

export function QualityView({ audit, root, text, onAgent, history, hotspots, hotspotStatus }: QualityViewProps) {
  const hidden = useInsight((s) => s.ignored.length);
  const delta = deltaOf(history);
  const trendText = delta === null ? text.trendFirst : delta > 0 ? fmt(text.trendUp, { n: delta }) : delta < 0 ? fmt(text.trendDown, { n: -delta }) : text.trendSame;
  const trendTone = delta === null || delta === 0 ? "text-ink-500" : delta > 0 ? "text-emerald-300" : "text-red-300";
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

      <div className="mt-3 rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
        <div className="text-[11px] font-medium text-ink-300">{text.trendTitle}</div>
        {history.length > 1 && (
          <svg viewBox="0 0 200 36" preserveAspectRatio="none" className="mt-2 h-9 w-full" role="img" aria-label={text.trendTitle}>
            <path d={sparkline(history.map((h) => h.score), 200, 36)} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" className={trendTone === "text-ink-500" ? "text-brand-300" : trendTone} />
          </svg>
        )}
        <div className={"mt-1 text-[11px] " + trendTone}>{trendText}</div>
      </div>

      <div className="mt-4 flex items-center gap-1.5 text-[11px] font-medium text-ink-300">
        <TriangleAlert size={12} className="text-amber-300" />
        {text.issuesTitle} {audit.issues.length > 0 && <span className="text-ink-600">{audit.issues.length}</span>}
      </div>
      {audit.issues.length > 1 && (
        <div className="mt-2 text-[11.5px]">
          <button
            onClick={() => onAgent(fixAllPrompt(lang, audit.issues.slice(0, MAX_FIX_ITEMS).map((i) => ({ title: issueTitle(text, i), file: i.file, line: i.line }))))}
            className="aide-underline text-ink-100"
          >
            {fmt(text.fixTop, { n: Math.min(audit.issues.length, MAX_FIX_ITEMS) })}
          </button>
        </div>
      )}
      {hidden > 0 && (
        <div className="mt-2 flex items-center gap-2 text-[10.5px] text-ink-600">
          <span>{fmt(text.hiddenCount, { n: hidden })}</span>
          <button onClick={() => useInsight.getState().restoreIgnored()} className="text-ink-400 underline underline-offset-2 hover:text-ink-100">
            {text.restoreHidden}
          </button>
        </div>
      )}
      {audit.issues.length === 0 ? (
        <p className="mt-1.5 text-[11.5px] leading-5 text-ink-500">{text.noIssues}</p>
      ) : (
        <div role="list" className="mt-1 space-y-0.5">
          {audit.issues.map((i, n) => (
            <div key={`${i.id}:${i.file ?? ""}:${i.line ?? 0}:${n}`} role="listitem" className="group relative rounded-md transition-colors hover:bg-white/[0.05]">
            <button
              title={text.issues[i.id].hint}
              onClick={() => open(i)}
              className="flex w-full items-start gap-2 px-1.5 py-1.5 pr-14 text-left"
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
            <button
              title={text.hideIssue}
              aria-label={text.hideIssue}
              onClick={() => useInsight.getState().ignoreIssue(i)}
              className="absolute right-8 top-1.5 flex size-6 items-center justify-center rounded text-ink-600 opacity-0 transition-opacity hover:bg-white/[0.08] hover:text-ink-100 focus:opacity-100 group-hover:opacity-100"
            >
              <EyeSlash size={12} />
            </button>
            </div>
          ))}
        </div>
      )}

      <div className="mt-4 flex items-center gap-1.5 text-[11px] font-medium text-ink-300">
        <Flame size={12} className="text-orange-300" />
        {text.hotspotsTitle}
      </div>
      <p className="mt-1 text-[10.5px] leading-[1.5] text-ink-600">{text.hotspotsHint}</p>
      {hotspotStatus === "loading" && (
        <div className="mt-2 flex items-center gap-2 text-[11px] text-ink-500">
          <Loader2 size={12} className="animate-spin" /> {text.hotspotsLoading}
        </div>
      )}
      {hotspotStatus === "no-git" && <p className="mt-2 text-[11px] text-ink-500">{text.hotspotsNoGit}</p>}
      {hotspotStatus === "done" && hotspots.length === 0 && <p className="mt-2 text-[11px] text-ink-500">{text.hotspotsNone}</p>}
      {hotspots.length > 0 && (
        <div role="list" className="mt-1 space-y-0.5">
          {hotspots.map((h) => (
            <div key={h.file} role="listitem" className="group relative rounded-md hover:bg-white/[0.05]">
              <button onClick={() => void useTabs.getState().goto(absolutePath(root, h.file), 1, 1)} title={h.file} className="block w-full px-1.5 py-1.5 pr-8 text-left">
                <span className="block truncate font-mono text-[11px] text-ink-200">{h.file}</span>
                <span className="mt-0.5 block text-[10.5px] text-ink-500">{fmt(text.hotspotRow, { commits: h.commits, recent: h.recent, lines: h.lines })}</span>
                <span className="mt-1 block h-0.5 rounded-full bg-white/[0.06]">
                  <span className="block h-full rounded-full bg-orange-300/80" style={{ width: `${Math.max(6, Math.round((h.score / hotspots[0].score) * 100))}%` }} />
                </span>
              </button>
              <button
                title={text.fixWithAgent}
                aria-label={text.fixWithAgent}
                onClick={() => onAgent(hotspotFixPrompt({ lang, file: h.file, commits: h.commits, recent: h.recent, lines: h.lines }))}
                className="absolute right-1 top-1.5 flex size-6 items-center justify-center rounded text-ink-600 opacity-0 transition-opacity hover:bg-white/[0.08] hover:text-brand-300 focus:opacity-100 group-hover:opacity-100"
              >
                <Wand2 size={12} />
              </button>
            </div>
          ))}
        </div>
      )}

      <QualityExtras
        text={text}
        title={(i) => issueTitle(text, i as Issue)}
        onOpen={(file) => void open({ id: "big-file", severity: "low", file })}
      />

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
