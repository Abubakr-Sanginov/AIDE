import { useI18n } from "@/i18n";
import { isRuLike } from "@/i18n/ruLike";

// Строки панели «Обзор проекта» (ru + en; таджикский использует русский).

const ru = {
  title: "Обзор проекта",
  shortcut: "Обзор проекта: заметки и статистика",
  cmdOpen: "Обзор проекта: открыть",
  cmdScan: "Обзор проекта: обновить заметки и статистику",
  tabTodos: "Заметки",
  tabStats: "Статистика",
  scan: "Проверить проект",
  rescan: "Обновить",
  stop: "Остановить",
  preparing: "Ищу файлы…",
  scanning: "Прочитано {done} из {total}",
  failed: "Не удалось обойти проект: {error}",
  retry: "Повторить",
  idleTitle: "Что осталось доделать",
  idleHint: "Соберу TODO, FIXME и другие заметки из комментариев и посчитаю код по языкам. Файлы никуда не отправляются.",
  openFolderHint: "Откройте папку проекта —",
  openFolderHint2: "здесь появятся заметки и статистика.",
  all: "Все",
  search: "Поиск по тексту и файлу",
  noTodosTitle: "Заметок в комментариях нет",
  noTodosHint: "Проверено файлов: {files}. Ищу TODO, FIXME, HACK, XXX, BUG, OPTIMIZE и NOTE только внутри комментариев.",
  noMatches: "Ничего не найдено",
  noMatchesHint: "Измените фильтр или поисковый запрос.",
  open: "Открыть",
  report: "Скопировать отчёт в Markdown",
  copied: "Отчёт скопирован",
  copyFailed: "Не удалось скопировать",
  checked: "Файлов проверено: {files}",
  truncated: "Показана часть проекта: лимит {limit} файлов.",
  language: "Язык",
  files: "Файлов",
  code: "Код",
  comments: "Комментарии",
  blank: "Пустые",
  lines: "строк",
  largest: "Самые большие файлы",
  total: "Всего",
  reportTitle: "Обзор проекта",
  reportNone: "Заметок нет.",
};

const en: typeof ru = {
  title: "Project overview",
  shortcut: "Project overview: notes and statistics",
  cmdOpen: "Project overview: open",
  cmdScan: "Project overview: refresh notes and statistics",
  tabTodos: "Notes",
  tabStats: "Statistics",
  scan: "Scan project",
  rescan: "Refresh",
  stop: "Stop",
  preparing: "Looking for files…",
  scanning: "Read {done} of {total}",
  failed: "Could not walk the project: {error}",
  retry: "Retry",
  idleTitle: "What is left to finish",
  idleHint: "Collects TODO, FIXME and other notes from comments and counts code by language. Files never leave your computer.",
  openFolderHint: "Open a project folder —",
  openFolderHint2: "notes and statistics will appear here.",
  all: "All",
  search: "Search text and file",
  noTodosTitle: "No notes in comments",
  noTodosHint: "Files checked: {files}. Looks for TODO, FIXME, HACK, XXX, BUG, OPTIMIZE and NOTE inside comments only.",
  noMatches: "Nothing found",
  noMatchesHint: "Change the filter or the search query.",
  open: "Open",
  report: "Copy Markdown report",
  copied: "Report copied",
  copyFailed: "Could not copy",
  checked: "Files checked: {files}",
  truncated: "Only part of the project is shown: limit of {limit} files.",
  language: "Language",
  files: "Files",
  code: "Code",
  comments: "Comments",
  blank: "Blank",
  lines: "lines",
  largest: "Largest files",
  total: "Total",
  reportTitle: "Project overview",
  reportNone: "No notes.",
};

export type InsightText = typeof ru;

export function insightText(lang: string): InsightText {
  return isRuLike(lang) ? ru : en;
}

export function useInsightText(): InsightText {
  const { lang } = useI18n();
  return insightText(lang);
}
