import { invoke } from "@tauri-apps/api/core";

// Тестовые раннеры проекта (src-tauri/src/test_runner.rs). id выбирается из
// найденных сервером, фильтр — имя теста: произвольную команду послать нельзя.

export interface TestRunner {
  id: string;
  /** «npm test», «cargo test», «pytest» — как это называется в списке панели. */
  label: string;
  /** Команда, которая уйдёт в оболочку; показываем до запуска. */
  command: string;
  /** Раннер умеет гонять отдельные тесты по имени. */
  filter: boolean;
}

export interface TestRun {
  id: string;
  command: string;
  /** null — прогон прерван по таймауту. */
  ok: boolean | null;
  output: string;
  duration_ms: number;
}

const MAX_FILTER = 120;

export const testsApi = {
  detect: () => invoke<TestRunner[]>("tests_detect"),
  run: (id: string, filter?: string | null) => {
    const name = (filter ?? "").trim().slice(0, MAX_FILTER);
    return invoke<TestRun>("tests_run", { id, filter: name ? name : null });
  },
};
