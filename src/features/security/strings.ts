import { useI18n } from "@/i18n";
import { isRuLike } from "@/i18n/ruLike";
import type { RuleId, Severity } from "@/lib/securityAudit";
import type { DepSeverity } from "@/lib/depAudit";

// Строки центра безопасности (ru + en; остальные языки — английский, как в
// соседних feature-модулях).

export interface SecurityText {
  title: string;
  shortcut: string;
  scan: string;
  rescan: string;
  stop: string;
  scanning: string;
  preparing: string;
  failed: string;
  retry: string;
  idleTitle: string;
  idleHint: string;
  cleanTitle: string;
  cleanHint: string;
  openFolder: string;
  openFolderHint: string;
  openFolderHint2: string;
  checked: string;
  all: string;
  severity: Record<Severity, string>;
  severityOne: Record<Severity, string>;
  search: string;
  noMatches: string;
  noMatchesHint: string;
  hidden: string;
  restoreHidden: string;
  ignore: string;
  open: string;
  report: string;
  copied: string;
  copyFailed: string;
  reportTitle: string;
  reportProject: string;
  reportGenerated: string;
  reportSummary: string;
  reportEmpty: string;
  cmdOpen: string;
  cmdScan: string;
  cmdReport: string;
  statusBar: string;
  rules: Record<RuleId, string>;
  hints: Record<RuleId, string>;
  depsTitle: string;
  depsHint: string;
  depsCheck: string;
  depsAgain: string;
  depsChecking: string;
  depsFound: string;
  depsNone: string;
  depSeverity: Record<DepSeverity, string>;
  exportSarif: string;
}

const RULE_IDS: RuleId[] = [
  "private-key",
  "aws-key",
  "github-token",
  "provider-key",
  "hardcoded-secret",
  "url-credentials",
  "eval",
  "inner-html",
  "dangerous-html",
  "document-write",
  "child-process-exec",
  "shell-true",
  "os-command",
  "pickle",
  "unsafe-yaml",
  "tls-verify-off",
  "cors-any",
  "debug-on",
  "sql-fstring",
  "sql-template",
  "token-in-storage",
  "env-not-ignored",
  "unpinned-deps",
  "no-lockfile",
];

const ru: SecurityText = {
  title: "Безопасность",
  shortcut: "Безопасность — аудит проекта",
  scan: "Проверить проект",
  rescan: "Проверить снова",
  stop: "Остановить",
  scanning: "Проверка… {done} из {total} файлов",
  preparing: "Собираю список файлов…",
  failed: "Не удалось прочитать проект: {error}",
  retry: "Повторить",
  idleTitle: "Аудит безопасности",
  idleHint:
    "Проверяет код по правилам безопасной разработки: ключи и пароли в коде, опасные вызовы, настройки TLS и CORS, зависимости. Всё считается локально — файлы никуда не отправляются, секреты в находках замаскированы.",
  cleanTitle: "Проблем не найдено",
  cleanHint: "Проверено файлов: {files}. Секретов в коде и опасных шаблонов не видно.",
  openFolder: "Открыть папку проекта",
  openFolderHint: "Сначала откройте папку проекта.",
  openFolderHint2: "Тогда здесь появится аудит безопасности.",
  checked: "Проверено файлов: {files}",
  all: "Все",
  severity: { high: "Высокие", medium: "Средние", low: "Низкие" },
  severityOne: { high: "высокий", medium: "средний", low: "низкий" },
  search: "Поиск по находкам",
  noMatches: "Ничего не найдено",
  noMatchesHint: "Измените фильтр или строку поиска.",
  hidden: "Скрыто: {n}",
  restoreHidden: "Вернуть скрытые",
  ignore: "Скрыть находку",
  open: "Открыть файл",
  report: "Скопировать отчёт",
  copied: "Отчёт скопирован в буфер обмена",
  copyFailed: "Не удалось скопировать отчёт",
  reportTitle: "Аудит безопасности AIDE",
  reportProject: "Проект",
  reportGenerated: "Дата",
  reportSummary: "Высоких: {high}, средних: {medium}, низких: {low}",
  reportEmpty: "Проблем не найдено.",
  cmdOpen: "Безопасность: открыть аудит",
  cmdScan: "Безопасность: проверить проект",
  cmdReport: "Безопасность: скопировать отчёт",
  statusBar: "Находки безопасности: {n}",
  rules: {
    "private-key": "Приватный ключ в файле",
    "aws-key": "Ключ доступа AWS",
    "github-token": "Токен GitHub",
    "provider-key": "Ключ AI-провайдера",
    "hardcoded-secret": "Пароль или ключ прямо в коде",
    "url-credentials": "Логин и пароль в URL",
    eval: "eval() на входных данных",
    "inner-html": "innerHTML: риск XSS",
    "dangerous-html": "dangerouslySetInnerHTML",
    "document-write": "document.write",
    "child-process-exec": "exec() из child_process",
    "shell-true": "subprocess с shell=True",
    "os-command": "os.system / os.popen",
    pickle: "pickle.loads на чужих данных",
    "unsafe-yaml": "yaml.load без SafeLoader",
    "tls-verify-off": "Проверка TLS отключена",
    "cors-any": "CORS открыт для всех",
    "debug-on": "Отладка включена",
    "sql-fstring": "SQL из f-строки",
    "sql-template": "SQL из шаблонной строки",
    "token-in-storage": "Токен в localStorage",
    "env-not-ignored": ".env не закрыт .gitignore",
    "unpinned-deps": "Версии зависимостей не закреплены",
    "no-lockfile": "Нет lock-файла",
  },
  hints: {
    "private-key": "Уберите ключ из репозитория, перевыпустите и положите в секрет-менеджер.",
    "aws-key": "Замените ключ: он уже мог попасть в историю и в контекст модели.",
    "github-token": "Отзовите токен в GitHub и храните его в переменных окружения.",
    "provider-key": "Ключ провайдера держите на сервере, не в коде.",
    "hardcoded-secret": "Читайте значение из переменной окружения или секрет-менеджера.",
    "url-credentials": "Собирайте строку подключения из переменных окружения.",
    eval: "Не выполняйте код из данных: используйте разбор или allowlist.",
    "inner-html": "Вставляйте текст через textContent или экранируйте его.",
    "dangerous-html": "Рендерите через безопасный компонент или санитайзер.",
    "document-write": "Стройте DOM через createElement/textContent.",
    "child-process-exec": "Запускайте процесс без shell, массивом аргументов.",
    "shell-true": "Уберите shell=True и передайте список аргументов.",
    "os-command": "Используйте subprocess с shell=False и списком аргументов.",
    pickle: "Для данных используйте json или подписанный формат.",
    "unsafe-yaml": "Загружайте через safe_load или Loader=SafeLoader.",
    "tls-verify-off": "Не отключайте проверку сертификата.",
    "cors-any": "Перечислите разрешённые источники явно.",
    "debug-on": "Выключите отладку в production.",
    "sql-fstring": "Передавайте значения параметрами запроса.",
    "sql-template": "Используйте параметризованный запрос, а не шаблон.",
    "token-in-storage": "Храните сессию в httpOnly-cookie, а не в localStorage.",
    "env-not-ignored": "Добавьте .env в .gitignore и удалите его из индекса git.",
    "unpinned-deps": "Закрепите точные версии и коммитьте lock-файл.",
    "no-lockfile": "Сгенерируйте и закоммитьте lock-файл пакетного менеджера.",
  },
  depsTitle: "Уязвимые зависимости",
  depsHint: "npm audit и cargo audit сверяют lock-файлы с базами уязвимостей (нужна сеть).",
  depsCheck: "Проверить",
  depsAgain: "Проверить снова",
  depsChecking: "Проверяю…",
  depsFound: "Найдено: {n}",
  depsNone: "Известных уязвимостей в зависимостях не найдено.",
  depSeverity: { critical: "критично", high: "высокая", moderate: "средняя", low: "низкая", info: "инфо" },
  exportSarif: "Экспорт SARIF",
};

const en: SecurityText = {
  title: "Security",
  shortcut: "Security — project audit",
  scan: "Audit project",
  rescan: "Audit again",
  stop: "Stop",
  scanning: "Scanning… {done} of {total} files",
  preparing: "Collecting the file list…",
  failed: "Could not read the project: {error}",
  retry: "Retry",
  idleTitle: "Security audit",
  idleHint:
    "Checks the code against secure-development rules: keys and passwords in source, dangerous calls, TLS and CORS settings, dependencies. Everything runs locally — no file leaves the machine, secrets in findings are masked.",
  cleanTitle: "No issues found",
  cleanHint: "Files checked: {files}. No secrets in source or dangerous patterns.",
  openFolder: "Open project folder",
  openFolderHint: "Open a project folder first.",
  openFolderHint2: "The security audit will appear here.",
  checked: "Files checked: {files}",
  all: "All",
  severity: { high: "High", medium: "Medium", low: "Low" },
  severityOne: { high: "high", medium: "medium", low: "low" },
  search: "Search findings",
  noMatches: "Nothing found",
  noMatchesHint: "Change the filter or the search text.",
  hidden: "Hidden: {n}",
  restoreHidden: "Restore hidden",
  ignore: "Hide this finding",
  open: "Open file",
  report: "Copy report",
  copied: "Report copied to the clipboard",
  copyFailed: "Could not copy the report",
  reportTitle: "AIDE security audit",
  reportProject: "Project",
  reportGenerated: "Date",
  reportSummary: "High: {high}, medium: {medium}, low: {low}",
  reportEmpty: "No issues found.",
  cmdOpen: "Security: open the audit",
  cmdScan: "Security: audit the project",
  cmdReport: "Security: copy the report",
  statusBar: "Security findings: {n}",
  rules: {
    "private-key": "Private key committed",
    "aws-key": "AWS access key",
    "github-token": "GitHub token",
    "provider-key": "AI provider key",
    "hardcoded-secret": "Password or key in source",
    "url-credentials": "Login and password in a URL",
    eval: "eval() on input data",
    "inner-html": "innerHTML: XSS risk",
    "dangerous-html": "dangerouslySetInnerHTML",
    "document-write": "document.write",
    "child-process-exec": "child_process exec()",
    "shell-true": "subprocess with shell=True",
    "os-command": "os.system / os.popen",
    pickle: "pickle.loads on untrusted data",
    "unsafe-yaml": "yaml.load without SafeLoader",
    "tls-verify-off": "TLS verification disabled",
    "cors-any": "CORS open to everyone",
    "debug-on": "Debug mode enabled",
    "sql-fstring": "SQL from an f-string",
    "sql-template": "SQL from a template string",
    "token-in-storage": "Token in localStorage",
    "env-not-ignored": ".env not covered by .gitignore",
    "unpinned-deps": "Dependency versions not pinned",
    "no-lockfile": "No lockfile",
  },
  hints: {
    "private-key": "Remove the key, rotate it and keep it in a secret manager.",
    "aws-key": "Rotate the key: it may already be in git history and model context.",
    "github-token": "Revoke the token on GitHub and keep it in the environment.",
    "provider-key": "Keep provider keys on the server, never in code.",
    "hardcoded-secret": "Read the value from the environment or a secret manager.",
    "url-credentials": "Build the connection string from environment variables.",
    eval: "Do not execute data: parse it or use an allowlist.",
    "inner-html": "Insert text with textContent or escape it.",
    "dangerous-html": "Render through a safe component or a sanitizer.",
    "document-write": "Build the DOM with createElement/textContent.",
    "child-process-exec": "Run the process without a shell, passing an argument array.",
    "shell-true": "Drop shell=True and pass an argument list.",
    "os-command": "Use subprocess with shell=False and an argument list.",
    pickle: "Use json or a signed format for data.",
    "unsafe-yaml": "Load with safe_load or Loader=SafeLoader.",
    "tls-verify-off": "Never turn certificate verification off.",
    "cors-any": "List the allowed origins explicitly.",
    "debug-on": "Turn debugging off in production.",
    "sql-fstring": "Pass values as query parameters.",
    "sql-template": "Use a parameterized query instead of a template.",
    "token-in-storage": "Keep the session in an httpOnly cookie, not in localStorage.",
    "env-not-ignored": "Add .env to .gitignore and remove it from the git index.",
    "unpinned-deps": "Pin exact versions and commit the lockfile.",
    "no-lockfile": "Generate and commit the package manager lockfile.",
  },
  depsTitle: "Vulnerable dependencies",
  depsHint: "npm audit and cargo audit check lockfiles against vulnerability databases (network needed).",
  depsCheck: "Check",
  depsAgain: "Check again",
  depsChecking: "Checking…",
  depsFound: "Found: {n}",
  depsNone: "No known vulnerabilities in dependencies.",
  depSeverity: { critical: "critical", high: "high", moderate: "moderate", low: "low", info: "info" },
  exportSarif: "Export SARIF",
};

/** Порядок правил для подсказок и отчёта. */
export const RULE_ORDER = RULE_IDS;

export function securityText(lang: string): SecurityText {
  return isRuLike(lang) ? ru : en;
}

export function useSecurityText(): SecurityText {
  const { lang } = useI18n();
  return securityText(lang);
}

export function currentSecurityText(): SecurityText {
  try {
    return securityText(localStorage.getItem("aide.lang") ?? "en");
  } catch {
    return en;
  }
}
