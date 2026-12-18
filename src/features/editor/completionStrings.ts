import { isRuLike } from "@/i18n/ruLike";

const ru = {
  title: "ИИ-подсказка",
  cmdAsk: "ИИ-подсказка: запросить серый текст",
  cmdMute: "ИИ-подсказка: не подсказывать в этом файле",
  mutedOn: "{name}: подсказки выключены в этом файле",
  mutedOff: "{name}: подсказки снова включены",
  settingTitle: "Автодополнение кода от модели",
  settingHint:
    "Серый текст появляется после паузы: Tab — принять всё, Alt+↓ — следующую строку, Ctrl+→ — часть, Esc — убрать. Модель получает только код вокруг курсора; строки с секретами вырезаются, файлы .env и ключей не отправляются. Не больше {n} запросов в час, повторные ответы берутся из кэша.",
  modelTitle: "Модель для подсказок",
  modelHint: "Используется выбранный провайдер. «Как в чате» — та же модель, что в чате.",
  modelSame: "Как в чате ({model})",
  delayTitle: "Задержка перед запросом",
  delayHint: "Пауза после ввода или перемещения курсора.",
  delayFast: "400 мс — быстрее",
  delayNormal: "700 мс — обычно",
  delaySlow: "1200 мс — экономнее",
  cursorTitle: "Запрашивать при перемещении курсора",
  cursorHint: "Если выключено, подсказка запрашивается только после ввода. Ручной запуск — Alt+\\.",
  mutedHint: "В этом файле подсказки выключены. Вернуть — командой «ИИ-подсказка: не подсказывать в этом файле». Модель получает только код вокруг курсора; строки с секретами вырезаются, файлы .env и ключей не отправляются.",
  linesTitle: "Максимум строк в подсказке",
  linesHint: "Лишние строки отбрасываются до показа.",
  linesN: "{n} строк",
  status: {
    off: "Автодополнение выключено",
    muted: "В этом файле подсказки выключены",
    limit: "Часовой лимит подсказок исчерпан — подождите или отключите автодополнение",
    secret: "Файл с секретами не отправляется",
    noEditor: "Нет активного редактора",
    noKey: "Нет ключа у выбранного провайдера",
    noModel: "Не выбрана модель",
    waiting: "Подсказка появится после паузы",
    loading: "Запрос подсказки…",
    ready: "Подсказка готова: Tab — принять, Alt+↓ — строка, Ctrl+→ — часть",
    empty: "Модель не предложила продолжение",
    error: "Не удалось получить подсказку — проверьте ключ и модель",
    idle: "Автодополнение включено",
  },
  short: {
    off: "выкл",
    muted: "выкл в файле",
    limit: "лимит",
    secret: "секрет",
    noEditor: "нет редактора",
    noKey: "нет ключа",
    noModel: "нет модели",
    waiting: "пауза",
    loading: "запрос…",
    ready: "готово",
    empty: "пусто",
    error: "ошибка",
    idle: "вкл",
  },
};

const en: typeof ru = {
  title: "AI suggestion",
  cmdAsk: "AI suggestion: ask for grey text",
  cmdMute: "AI suggestion: mute in this file",
  mutedOn: "{name}: suggestions are off in this file",
  mutedOff: "{name}: suggestions are back on",
  settingTitle: "Code completion by the model",
  settingHint:
    "Grey text appears after a pause: Tab accepts all, Alt+↓ takes the next line, Ctrl+→ a part, Esc dismisses. The model gets only the code around the cursor; secret-looking lines are stripped, and .env/key files are never sent. At most {n} requests an hour, repeated answers come from the cache.",
  modelTitle: "Completion model",
  modelHint: "Uses the selected provider. “Same as chat” means the chat model.",
  modelSame: "Same as chat ({model})",
  delayTitle: "Delay before asking",
  delayHint: "The pause after typing or moving the cursor.",
  delayFast: "400 ms — faster",
  delayNormal: "700 ms — normal",
  delaySlow: "1200 ms — cheaper",
  cursorTitle: "Ask on cursor movement",
  cursorHint: "When off, suggestions are requested only after typing. Manual trigger — Alt+\\.",
  mutedHint: "Suggestions are switched off in this file. To bring them back, run “AI suggestion: mute in this file”. The model gets only the code around the cursor; secret-looking lines are stripped, and .env/key files are never sent.",
  linesTitle: "Maximum lines in a suggestion",
  linesHint: "Extra lines are trimmed before showing.",
  linesN: "{n} lines",
  status: {
    off: "Completion is switched off",
    muted: "Suggestions are switched off in this file",
    limit: "The hourly suggestion allowance is spent — wait or switch completion off",
    secret: "Secret files are never sent",
    noEditor: "No active editor",
    noKey: "The selected provider has no key",
    noModel: "No model is selected",
    waiting: "The suggestion will come after the pause",
    loading: "Asking for a suggestion…",
    ready: "Suggestion ready: Tab accepts, Alt+↓ takes a line, Ctrl+→ a part",
    empty: "The model offered no continuation",
    error: "Could not get a suggestion — check the key and model",
    idle: "Completion is on",
  },
  short: {
    off: "off",
    muted: "muted here",
    limit: "limit",
    secret: "secret",
    noEditor: "no editor",
    noKey: "no key",
    noModel: "no model",
    waiting: "pause",
    loading: "asking…",
    ready: "ready",
    empty: "empty",
    error: "error",
    idle: "on",
  },
};

export type CompletionStrings = typeof ru;

export function completionStrings(lang: string): CompletionStrings {
  return isRuLike(lang) ? ru : en;
}

/** For code outside React (command palette, status decisions). */
export function currentCompletionStrings(): CompletionStrings {
  try {
    return completionStrings(localStorage.getItem("aide.lang") || "en");
  } catch {
    return en;
  }
}
