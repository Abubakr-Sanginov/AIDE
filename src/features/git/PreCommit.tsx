import { useState } from "react";
import { useTests } from "@/features/tests/store";
import { useSecurity } from "@/features/security/store";
import { handOffToAgent } from "@/features/insight/agent";
import { REVIEW_PROMPT } from "@/lib/agentCommands";
import { wrapCommand } from "@/lib/commandMessage";
import { useI18n } from "@/i18n";
import { isRuLike } from "@/i18n/ruLike";

interface Line {
  ok: boolean | null;
  text: string;
}

/** Одна кнопка перед коммитом: тесты проекта и аудит секретов, затем при желании ревью агентом. */
export function PreCommit({ root }: { root: string }) {
  const { lang } = useI18n();
  const ru = isRuLike(lang);
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<Line[] | null>(null);
  const [note, setNote] = useState("");

  const run = async () => {
    setBusy(true);
    setNote("");
    const out: Line[] = [];
    try {
      if (useTests.getState().root !== root) useTests.getState().reset(root);
      if (!useTests.getState().runnerId) await useTests.getState().detect();
      if (useTests.getState().runnerId) {
        await useTests.getState().run({});
        const s = useTests.getState();
        // Код возврата раннера и итог по сводке важнее распознанных кейсов: отчёт может не разобраться (ошибка сборки, паника).
        const failed = s.cases.filter((c) => c.status === "failed").length;
        const bad = Math.max(failed, s.summary?.failed ?? 0);
        const ok = s.status === "done" && s.ok === true && bad === 0;
        out.push({
          ok,
          text: ok
            ? ru ? "Тесты прошли" : "Tests passed"
            : bad
              ? ru ? `Упавших тестов: ${bad}` : `Failed tests: ${bad}`
              : s.ok === null
                ? ru ? "Тесты прерваны по таймауту" : "Tests timed out"
                : ru ? "Тесты не прошли" : "Tests failed",
        });
      } else out.push({ ok: null, text: ru ? "Тесты в проекте не найдены" : "No tests found in the project" });

      if (useSecurity.getState().root !== root) useSecurity.getState().reset(root);
      await useSecurity.getState().scan();
      const sec = useSecurity.getState();
      const high = sec.summary.high;
      out.push({
        ok: sec.status === "done" ? high === 0 : null,
        text: sec.status !== "done" ? (ru ? "Аудит не выполнен" : "Audit did not run") : high ? (ru ? `Критичных находок аудита: ${high}` : `High-severity findings: ${high}`) : ru ? "Секретов и опасных мест не найдено" : "No secrets or dangerous spots found",
      });
    } catch (e) {
      out.push({ ok: false, text: String(e) });
    }
    setLines(out);
    setBusy(false);
  };

  const review = () => {
    const r = handOffToAgent(wrapCommand("review", "", REVIEW_PROMPT));
    setNote(r === "sent" ? (ru ? "Ревью отправлено агенту" : "Review sent to the agent") : r === "busy" ? (ru ? "Агент сейчас отвечает" : "The agent is replying") : ru ? "Агент не настроен" : "The agent is not set up");
  };

  const verdict = lines && (lines.some((l) => l.ok === false) ? false : lines.every((l) => l.ok === true) ? true : null);

  return (
    <div className="px-3 pb-2">
      <div className="flex flex-wrap items-baseline gap-4 text-[11.5px]">
        <button disabled={busy} onClick={() => void run()} className="aide-underline text-[11.5px] text-ink-100 disabled:opacity-40">
          {busy ? (ru ? "Проверяю…" : "Checking…") : ru ? "Проверить перед коммитом" : "Check before commit"}
        </button>
        {lines && (
          <button onClick={review} className="aide-underline text-[11.5px] text-ink-100">
            {ru ? "Ревью агентом" : "Review with the agent"}
          </button>
        )}
      </div>
      {lines && (
        <div role="status" className="mt-2 space-y-0.5 text-[11px]">
          {lines.map((l, i) => (
            <div key={i} className={l.ok === false ? "text-red-300" : l.ok ? "text-emerald-300" : "text-ink-500"}>
              {l.text}
            </div>
          ))}
          <div className="pt-1 font-medium text-ink-100">
            {verdict === true ? (ru ? "Можно коммитить" : "Good to commit") : verdict === false ? (ru ? "Есть что исправить" : "Something to fix") : ru ? "Проверено не всё" : "Not everything was checked"}
          </div>
          {note && <div className="text-ink-500">{note}</div>}
        </div>
      )}
    </div>
  );
}
