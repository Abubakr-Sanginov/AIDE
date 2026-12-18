import { useI18n } from "@/i18n";
import { isRuLike } from "@/i18n/ruLike";

// Строки панели «Тесты» (ru + en; остальные языки — английский, как в соседних
// feature-модулях).

export interface TestsText {
  title: string;
  shortcut: string;
  run: string;
  runAgain: string;
  rerunOne: string;
  stopHint: string;
  refresh: string;
  runners: string;
  finding: string;
  filter: string;
  filterPlaceholder: string;
  noFilter: string;
  clearFilter: string;
  passed: string;
  failed: string;
  skipped: string;
  duration: string;
  counts: string;
  running: string;
  elapsed: string;
  idleTitle: string;
  idleHint: string;
  noRunners: string;
  noRunnersHint: string;
  neverRan: string;
  neverRanHint: string;
  allPassed: string;
  someFailed: string;
  emptyOutput: string;
  noCases: string;
  noCasesHint: string;
  timeout: string;
  failedRun: string;
  openFolder: string;
  openFolderHint: string;
  openFolderHint2: string;
  openCase: string;
  output: string;
  showOutput: string;
  hideOutput: string;
  failedOnly: string;
  all: string;
  cmdOpen: string;
  cmdRun: string;
  cmdRunAtCursor: string;
  noTestAtCursor: string;
  cmdRunFailed: string;
  cmdRunFile: string;
  noTestFile: string;
  fileUnsupported: string;
  runFailed: string;
  runFailedHint: string;
  watch: string;
  watchHint: string;
  runFile: string;
  runFileHint: string;
  history: string;
  historyHint: string;
  statusBar: string;
}

const ru: TestsText = {
  title: "Тесты",
  shortcut: "Тесты — прогон и разбор результата",
  run: "Прогнать",
  runAgain: "Прогнать снова",
  rerunOne: "Прогнать только этот тест",
  stopHint: "Остановить прогон нельзя: он прервётся сам через 5 минут",
  refresh: "Найти раннеры заново",
  runners: "Чем гонять",
  finding: "Ищу, чем гонять тесты…",
  filter: "Только тесты с именем",
  filterPlaceholder: "Имя теста или файла",
  noFilter: "Этот раннер гоняет все тесты сразу",
  clearFilter: "Сбросить фильтр",
  passed: "пройдено",
  failed: "упало",
  skipped: "пропущено",
  duration: "время",
  counts: "{passed} пройдено, {failed} упало",
  running: "Прогон…",
  elapsed: "идёт {sec} с",
  idleTitle: "Тестов здесь ещё не запускали",
  idleHint:
    "Панель нашла, чем гонять тесты, и запустит их по кнопке. Результат разбирается по строкам вывода: имена, статусы, файл и строка.",
  noRunners: "Тестовых раннеров в проекте нет",
  noRunnersHint:
    "Ищу package.json со скриптом test (или vitest, jest, mocha), Cargo.toml, pytest и go.mod. Добавьте скрипт test или откройте другой проект.",
  neverRan: "Ещё не запускали",
  neverRanHint: "Нажмите «Прогнать» — здесь появится список тестов.",
  allPassed: "Все тесты прошли",
  someFailed: "Есть упавшие тесты",
  emptyOutput: "Раннер ничего не напечатал",
  noCases: "Тесты в выводе не найдены",
  noCasesHint: "Прогон закончился, но имена тестов разобрать не удалось. Загляните в вывод целиком.",
  timeout: "Прогон прерван по таймауту (5 минут)",
  failedRun: "Не удалось прогнать тесты: {error}",
  openFolder: "Открыть папку проекта",
  openFolderHint: "Сначала откройте папку проекта.",
  openFolderHint2: "Тогда здесь появятся его тесты.",
  openCase: "Открыть {file}:{line}",
  output: "Вывод раннера",
  showOutput: "Показать вывод",
  hideOutput: "Скрыть вывод",
  failedOnly: "Только упавшие",
  all: "Все",
  cmdOpen: "Тесты: открыть панель",
  cmdRun: "Тесты: прогнать",
  cmdRunAtCursor: "Тесты: прогнать тест под курсором",
  noTestAtCursor: "Курсор не внутри теста — поставьте его в объявление теста",
  cmdRunFailed: "Тесты: прогнать только упавшие",
  cmdRunFile: "Тесты: прогнать файл активной вкладки",
  noTestFile: "Файл вне проекта — его тесты не прогнать",
  fileUnsupported: "Этот раннер не умеет гонять один файл",
  runFailed: "Упавшие ({n})",
  runFailedHint: "Прогнать заново только упавшие тесты",
  watch: "Слежу",
  watchHint: "После сохранения файла перезапускать только упавшие тесты",
  runFile: "Файл",
  runFileHint: "Прогнать только тесты этого файла",
  history: "История прогонов",
  historyHint: "Нажмите, чтобы прогнать снова",
  statusBar: "Тесты",
};

const en: TestsText = {
  title: "Tests",
  shortcut: "Tests — run the suite and read the result",
  run: "Run",
  runAgain: "Run again",
  rerunOne: "Run just this test",
  stopHint: "A run cannot be stopped early: it ends by itself after 5 minutes",
  refresh: "Find runners again",
  runners: "Runner",
  finding: "Looking for a test runner…",
  filter: "Only tests whose name matches",
  filterPlaceholder: "Test or file name",
  noFilter: "This runner always runs the whole suite",
  clearFilter: "Clear the filter",
  passed: "passed",
  failed: "failed",
  skipped: "skipped",
  duration: "time",
  counts: "{passed} passed, {failed} failed",
  running: "Running…",
  elapsed: "{sec}s elapsed",
  idleTitle: "No tests have run here yet",
  idleHint:
    "The panel found a way to run the tests and will start them on a button press. The result is parsed line by line: names, statuses, file and line.",
  noRunners: "No test runner in this project",
  noRunnersHint:
    "Looking for package.json with a test script (or vitest, jest, mocha), Cargo.toml, pytest and go.mod. Add a test script or open another project.",
  neverRan: "Never ran",
  neverRanHint: "Press “Run” and the test list appears here.",
  allPassed: "All tests passed",
  someFailed: "Some tests failed",
  emptyOutput: "The runner printed nothing",
  noCases: "No tests found in the output",
  noCasesHint: "The run finished, but the test names could not be parsed. Have a look at the full output.",
  timeout: "The run was stopped after the 5 minute timeout",
  failedRun: "Could not run the tests: {error}",
  openFolder: "Open a project folder",
  openFolderHint: "Open a project folder first.",
  openFolderHint2: "Its tests will show up here.",
  openCase: "Open {file}:{line}",
  output: "Runner output",
  showOutput: "Show output",
  hideOutput: "Hide output",
  failedOnly: "Failed only",
  all: "All",
  cmdOpen: "Tests: open the panel",
  cmdRun: "Tests: run the suite",
  cmdRunAtCursor: "Tests: run the test at cursor",
  noTestAtCursor: "No test at cursor — put the cursor inside a test declaration",
  cmdRunFailed: "Tests: run only the failed ones",
  cmdRunFile: "Tests: run the active file's tests",
  noTestFile: "The file is outside the project — its tests cannot be run",
  fileUnsupported: "This runner cannot run a single file",
  runFailed: "Failed ({n})",
  runFailedHint: "Run just the failed tests again",
  watch: "Watch",
  watchHint: "After a file is saved, rerun only the failed tests",
  runFile: "File",
  runFileHint: "Run just this file's tests",
  history: "Run history",
  historyHint: "Click to run again",
  statusBar: "Tests",
};

export function testsText(lang: string): TestsText {
  return isRuLike(lang) ? ru : en;
}

export function currentTestsText(): TestsText {
  try {
    return testsText(localStorage.getItem("aide.lang") ?? "en");
  } catch {
    return en;
  }
}

export function useTestsText(): TestsText {
  const { lang } = useI18n();
  return testsText(lang);
}
