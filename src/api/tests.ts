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
  /** Раннер умеет гонять один файл целиком. */
  file: boolean;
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
const MAX_FILE = 300;

/** Путь файла от корня проекта: прямые слэши, без «..» и управляющих символов. */
export function cleanTestFile(file: string | null | undefined): string | null {
  const path = (file ?? "").trim().replace(/\\/g, "/").slice(0, MAX_FILE);
  if (!path || path.startsWith("/") || /^[A-Za-z]:/.test(path)) return null;
  if (path.split("/").some((part) => part === ".." || part === "")) return null;
  if (!/^[\w.@ /-]+$/.test(path)) return null;
  return path;
}

export const testsApi = {
  detect: () => invoke<TestRunner[]>("tests_detect"),
  run: (id: string, filter?: string | null, file?: string | null) => {
    const name = (filter ?? "").trim().slice(0, MAX_FILTER);
    return invoke<TestRun>("tests_run", { id, filter: name ? name : null, file: cleanTestFile(file) });
  },
};
