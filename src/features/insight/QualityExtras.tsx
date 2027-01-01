import { useState } from "react";
import { fs } from "@/api/fs";
import { sarifText } from "@/lib/sarif";
import { useInsight } from "@/features/insight/store";
import type { InsightText } from "@/features/insight/strings";
import { fmt } from "@/i18n/features";

const SARIF_FILE = "aide-quality.sarif";
const SHOWN = 8;

/** Сравнение с коммитом, выгрузка SARIF и покрытие тестами под списком находок. */
export function QualityExtras({ text, title, onOpen }: { text: InsightText; title: (i: { id: string; value?: number; extra?: string; file?: string }) => string; onOpen: (file: string) => void }) {
  const { root, audit, coverage, compare, compareError } = useInsight();
  const [note, setNote] = useState("");
  if (!root || !audit) return null;

  const exportSarif = async () => {
    // Находки без файла в SARIF не к чему привязать.
    const findings = audit.issues.flatMap((i) => (i.file ? [{ ruleId: `structure/${i.id}`, severity: i.severity, detail: "", snippet: title(i), file: i.file, line: i.line ?? 1, column: 1 }] : []));
    try {
      await fs.writeFile(`${root.replace(/[\\/]$/, "")}/${SARIF_FILE}`, sarifText({ findings: findings as Parameters<typeof sarifText>[0]["findings"] }));
      setNote(fmt(text.exported, { file: SARIF_FILE }));
    } catch (e) {
      setNote(String(e));
    }
  };

  return (
    <div className="mt-4 text-[11.5px]">
      <div className="flex flex-wrap gap-4">
        <button onClick={() => void useInsight.getState().compareWithHead()} className="aide-underline text-ink-100">
          {text.compareHead}
        </button>
        <button onClick={() => void exportSarif()} className="aide-underline text-ink-100">
          {text.exportSarif}
        </button>
      </div>
      {note && <p role="status" className="mt-1.5 text-[11px] text-ink-500">{note}</p>}
      {compareError && (
        <p role="status" className="mt-1.5 text-[11px] text-ink-500">
          {compareError === "no-git" ? text.compareNoGit : compareError === "too-many" ? text.compareTooMany : compareError}
        </p>
      )}
      {compare && (
        <div className="mt-2 text-[11px]">
          <div className="text-ink-300">{fmt(text.compareResult, { base: compare.baseScore, now: audit.score })}</div>
          {!compare.added.length && !compare.fixed.length && <div className="text-ink-500">{text.compareSame}</div>}
          {([["added", text.compareAdded, "text-amber-300"], ["fixed", text.compareFixed, "text-emerald-300"]] as const).map(([key, label, tone]) =>
            compare[key].length ? (
              <div key={key} className="mt-1.5">
                <div className={tone}>
                  {label}: {compare[key].length}
                </div>
                {compare[key].slice(0, SHOWN).map((i, n) => (
                  <div key={n} className="truncate text-ink-500" title={i.file}>
                    {title(i)}
                    {i.file ? ` — ${i.file}` : ""}
                  </div>
                ))}
              </div>
            ) : null,
          )}
        </div>
      )}

      <div className="mt-4 text-[11px] font-medium text-ink-300">
        {text.coverageTitle}
        {coverage ? ` · ${coverage.percent}%` : ""}
      </div>
      {!coverage && <p className="mt-1 text-[11px] leading-5 text-ink-500">{text.coverageNone}</p>}
      {coverage?.files
        .filter((f) => f.hit < f.total)
        .slice(0, SHOWN)
        .map((f) => (
          <div key={f.file} className="mt-0.5 text-[10.5px]">
            <button onClick={() => onOpen(f.file)} title={fmt(text.uncovered, { n: f.total - f.hit })} className="flex w-full items-baseline gap-2 text-left hover:text-ink-100">
              <span className="min-w-0 flex-1 truncate font-mono text-ink-400">{f.file}</span>
              <span className="shrink-0 tabular-nums text-ink-500">{Math.floor((f.hit / f.total) * 100)}%</span>
            </button>
          </div>
        ))}
    </div>
  );
}
