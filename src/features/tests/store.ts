import { create } from "zustand";
import { testsApi, type TestRunner } from "@/api/tests";
import { mergeRuns, parseSummary, parseTestOutput, type TestCase, type TestRunPart, type TestSummary } from "@/lib/testOutput";
import { loadHistory, MAX_HISTORY, saveRun, type TestRunRecord } from "@/features/tests/history";
import { failedCount, shouldRerunAfterSave, WATCH_DEBOUNCE_MS } from "@/lib/testWatch";

// Состояние панели «Тесты»: какие раннеры нашлись, что вышло в последнем прогоне.
// Разбор вывода — в lib/testOutput.ts, история между перезапусками — в tests/history.ts,
// запуск — в src-tauri/src/test_runner.rs.

export type { TestRunRecord };

export type TestsStatus = "idle" | "detecting" | "running" | "done" | "error";

/** Вывод держим целиком для панели, но не безгранично: сломанный раннер может лить часами. */
const MAX_OUTPUT = 400_000;

/** Больше этого числа имён «прогнать упавшие» за один раз не запускаем: каждый — отдельный прогон. */
const MAX_FAILED_RERUN = 12;

interface RunOptions {
  runnerId?: string | null;
  /** Имя теста для «прогнать только этот». */
  filter?: string | null;
  /** Файл для «прогнать только этот файл» (раннер выбирает файл сам). */
  file?: string | null;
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
  /** Файл последнего прогона, если гоняли только его. */
  ranFile: string | null;
  /** История прогонов этого проекта, новые впереди. */
  history: TestRunRecord[];
  reset: (root: string | null) => void;
  detect: () => Promise<void>;
  run: (opts?: RunOptions) => Promise<void>;
  /** Прогнать по одному разу каждое из имён (только упавшие из последнего прогона). */
  runFailed: () => Promise<void>;
  /** Повторить запись из истории: тот же фильтр, файл или список имён. */
  rerun: (record: TestRunRecord) => Promise<void>;
  /** Слежение: после сохранения файла перезапускать только упавшие тесты. */
  watch: boolean;
  setWatch: (on: boolean) => void;
  /** Вызывается при сохранении файла: перезапуск упавших, если слежение включено. */
  afterSave: () => void;
  setRunner: (id: string) => void;
  setFilter: (value: string) => void;
}

/** Новый прогон (или смена проекта) обязан заглушить ответ старого. */
let runId = 0;

const WATCH_KEY = "aide.tests.watch";
let watchTimer: ReturnType<typeof setTimeout> | null = null;
let lastAutoRerunAt = 0;

function loadWatch(): boolean {
  try {
    return localStorage.getItem(WATCH_KEY) === "1";
  } catch {
    return false;
  }
}

export const useTests = create<TestsState>((set, get) => {
  /** Прогон по списку имён: раннер вызывается по разу на имя, вывод сводится в один. */
  const runNames = async (id: string, names: string[]): Promise<void> => {
    const mine = ++runId;
    set({ status: "running", error: null, ranFilter: names.length === 1 ? names[0] : null, ranFile: null });
    const parts: TestRunPart[] = [];
    let durationMs = 0;
    let command = "";
    try {
      for (const name of names) {
        const res = await testsApi.run(id, name, null);
        if (mine !== runId) return;
        durationMs += res.duration_ms;
        command = res.command;
        parts.push({
          cases: parseTestOutput(res.output),
          summary: parseSummary(res.output),
          output: res.output,
          ok: res.ok,
        });
      }
      const merged = mergeRuns(parts);
      const record: TestRunRecord = {
        at: Date.now(),
        ok: merged.ok,
        passed: merged.summary?.passed ?? 0,
        failed: merged.summary?.failed ?? 0,
        skipped: merged.summary?.skipped ?? 0,
        durationMs,
        filter: null,
        runnerId: id,
        filters: names,
      };
      set({
        status: "done",
        cases: merged.cases,
        summary: merged.summary,
        ok: merged.ok,
        output: merged.output.slice(-MAX_OUTPUT),
        command,
        durationMs,
        ranAt: Date.now(),
        error: null,
        history: [record, ...get().history].slice(0, MAX_HISTORY),
      });
      saveRun(get().root, record);
    } catch (e) {
      if (mine !== runId) return;
      const record: TestRunRecord = {
        at: Date.now(),
        ok: null,
        passed: 0,
        failed: 0,
        skipped: 0,
        durationMs,
        filter: null,
        runnerId: id,
        filters: names,
      };
      set({
        status: "error",
        error: e instanceof Error ? e.message : String(e),
        cases: [],
        summary: null,
        ok: null,
        output: "",
        ranAt: Date.now(),
        history: [record, ...get().history].slice(0, MAX_HISTORY),
      });
      saveRun(get().root, record);
    }
  };

  return {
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
    ranFile: null,
    history: [],
    watch: loadWatch(),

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
        ranFile: null,
        history: loadHistory(root),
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
      const file = (opts?.file ?? "").trim();
      set({ status: "running", error: null, ranFilter: filter || null, ranFile: file || null });
      try {
        const res = await testsApi.run(id, filter || null, file || null);
        if (mine !== runId) return;
        const cases = parseTestOutput(res.output);
        const summary = parseSummary(res.output);
        const record: TestRunRecord = {
          at: Date.now(),
          ok: res.ok,
          passed: summary?.passed ?? 0,
          failed: summary?.failed ?? 0,
          skipped: summary?.skipped ?? 0,
          durationMs: res.duration_ms,
          filter: filter || null,
          runnerId: id,
        };
        if (file) record.file = file;
        set({
          status: "done",
          cases,
          summary,
          ok: res.ok,
          output: res.output.slice(-MAX_OUTPUT),
          command: res.command,
          durationMs: res.duration_ms,
          ranAt: record.at,
          error: null,
          history: [record, ...get().history].slice(0, MAX_HISTORY),
        });
        saveRun(get().root, record);
      } catch (e) {
        if (mine !== runId) return;
        const record: TestRunRecord = {
          at: Date.now(),
          ok: null,
          passed: 0,
          failed: 0,
          skipped: 0,
          durationMs: 0,
          filter: filter || null,
          runnerId: id,
        };
        if (file) record.file = file;
        set({
          status: "error",
          error: e instanceof Error ? e.message : String(e),
          cases: [],
          summary: null,
          ok: null,
          output: "",
          ranAt: record.at,
          history: [record, ...get().history].slice(0, MAX_HISTORY),
        });
        saveRun(get().root, record);
      }
    },

    setWatch: (on) => {
      try {
        localStorage.setItem(WATCH_KEY, on ? "1" : "0");
      } catch {
        /* хранилище недоступно: режим живёт до перезапуска */
      }
      set({ watch: on });
    },

    afterSave: () => {
      if (!get().watch) return;
      if (watchTimer) clearTimeout(watchTimer);
      watchTimer = setTimeout(() => {
        watchTimer = null;
        const st = get();
        const rerun = shouldRerunAfterSave({
          watching: st.watch,
          running: st.status === "running",
          failed: failedCount(st.summary),
          sinceLastMs: Date.now() - lastAutoRerunAt,
        });
        if (!rerun) return;
        lastAutoRerunAt = Date.now();
        void st.runFailed();
      }, WATCH_DEBOUNCE_MS);
    },

    runFailed: async () => {
      const st = get();
      const id = st.runnerId;
      if (!id) return;
      const runner = st.runners.find((r) => r.id === id);
      if (!runner?.filter) return;
      const names = [
        ...new Set(
          st.cases
            .filter((c) => c.status === "failed")
            .map((c) => c.name.trim())
            .filter(Boolean),
        ),
      ].slice(0, MAX_FAILED_RERUN);
      if (!names.length) return;
      await runNames(id, names);
    },

    rerun: async (record) => {
      if (record.filters?.length) {
        await runNames(record.runnerId, record.filters);
        return;
      }
      if (record.file) {
        await get().run({ runnerId: record.runnerId, file: record.file });
        return;
      }
      await get().run({ runnerId: record.runnerId, filter: record.filter });
    },

    setRunner: (id) => set({ runnerId: id }),
    setFilter: (value) => set({ filter: value }),
  };
});
