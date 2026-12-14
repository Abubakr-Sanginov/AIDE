import { create } from "zustand";
import { testsApi, type TestRunner } from "@/api/tests";
import { parseSummary, parseTestOutput, type TestCase, type TestSummary } from "@/lib/testOutput";

// Состояние панели «Тесты»: какие раннеры нашлись, что вышло в последнем прогоне.
// Разбор вывода — в lib/testOutput.ts, запуск — в src-tauri/src/test_runner.rs.

export type TestsStatus = "idle" | "detecting" | "running" | "done" | "error";

/** Вывод держим целиком для панели, но не безгранично: сломанный раннер может лить часами. */
const MAX_OUTPUT = 400_000;

interface RunOptions {
  runnerId?: string | null;
  /** Имя теста для «прогнать только этот». */
  filter?: string | null;
}

interface TestsState {
  /** Корень проекта, к которому относится результат. */
  root: string | null;
  runners: TestRunner[];
  runnerId: string | null;
  status: TestsStatus;
  cases: TestCase[];
  summary: TestSummary | null;
  /** Код возврата: null — прогон прерван по таймауту. */
  ok: boolean | null;
  output: string;
  command: string;
  durationMs: number;
  ranAt: number | null;
  error: string | null;
  /** Фильтр в поле ввода; он же уходит в раннер. */
  filter: string;
  /** Фильтр последнего прогона (для подписи «прогнан только …»). */
  ranFilter: string | null;
  reset: (root: string | null) => void;
  detect: () => Promise<void>;
  run: (opts?: RunOptions) => Promise<void>;
  setRunner: (id: string) => void;
  setFilter: (value: string) => void;
}

/** Новый прогон (или смена проекта) обязан заглушить ответ старого. */
let runId = 0;

export const useTests = create<TestsState>((set, get) => ({
  root: null,
  runners: [],
  runnerId: null,
  status: "idle",
  cases: [],
  summary: null,
  ok: null,
  output: "",
  command: "",
  durationMs: 0,
  ranAt: null,
  error: null,
  filter: "",
  ranFilter: null,

  reset: (root) => {
    runId += 1;
    set({
      root,
      runners: [],
      runnerId: null,
      status: root ? "detecting" : "idle",
      cases: [],
      summary: null,
      ok: null,
      output: "",
      command: "",
      durationMs: 0,
      ranAt: null,
      error: null,
      ranFilter: null,
    });
  },

  detect: async () => {
    const mine = ++runId;
    set({ status: "detecting", error: null });
    try {
      const runners = await testsApi.detect();
      if (mine !== runId) return;
      const current = get().runnerId;
      const runnerId = runners.some((r) => r.id === current) ? current : (runners[0]?.id ?? null);
      set({ runners, runnerId, status: "idle" });
    } catch (e) {
      if (mine !== runId) return;
      set({ runners: [], runnerId: null, status: "error", error: String(e) });
    }
  },

  run: async (opts) => {
    const id = opts?.runnerId ?? get().runnerId;
    if (!id) return;
    const mine = ++runId;
    const filter = (opts?.filter ?? "").trim();
    set({ status: "running", error: null, ranFilter: filter || null });
    try {
      const res = await testsApi.run(id, filter || null);
      if (mine !== runId) return;
      const cases = parseTestOutput(res.output);
      set({
        status: "done",
        cases,
        summary: parseSummary(res.output),
        ok: res.ok,
        output: res.output.slice(-MAX_OUTPUT),
        command: res.command,
        durationMs: res.duration_ms,
        ranAt: Date.now(),
        error: null,
      });
    } catch (e) {
      if (mine !== runId) return;
      set({
        status: "error",
        error: e instanceof Error ? e.message : String(e),
        cases: [],
        summary: null,
        ok: null,
        output: "",
        ranAt: Date.now(),
      });
    }
  },

  setRunner: (id) => set({ runnerId: id }),
  setFilter: (value) => set({ filter: value }),
}));
