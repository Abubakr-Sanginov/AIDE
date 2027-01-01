import { useAi } from "@/stores/ai";
import { useI18n } from "@/i18n";
import { isRuLike } from "@/i18n/ruLike";

// Заготовки для пустого чата Vibe: текст подставляется в поле ввода, отправляет человек сам.

const TEMPLATES = [
  {
    ru: ["Лендинг", "Сделай одностраничный лендинг для <что за продукт>: первый экран, преимущества, отзывы, форма заявки. Адаптивный, без внешних зависимостей. Запусти и покажи."],
    en: ["Landing page", "Build a one-page landing for <product>: hero, benefits, reviews, contact form. Responsive, no external dependencies. Run it and show me."],
  },
  {
    ru: ["Телеграм-бот", "Сделай телеграм-бота, который <что должен делать>. Токен читай из переменной окружения, не записывай в код. Объясни, как запустить."],
    en: ["Telegram bot", "Build a Telegram bot that <does what>. Read the token from an environment variable, never put it in code. Explain how to run it."],
  },
  {
    ru: ["Админка", "Сделай админ-панель для <какие данные>: таблица с поиском и сортировкой, создание и правка записей. Доступ только после входа, права проверяются на сервере."],
    en: ["Admin panel", "Build an admin panel for <data>: a searchable sortable table, create and edit records. Sign-in required, permissions checked on the server."],
  },
  {
    ru: ["Портфолио", "Сделай сайт-портфолио для <имя и профессия>: о себе, работы с картинками-заглушками, контакты. Тёмный минималистичный стиль."],
    en: ["Portfolio", "Build a portfolio site for <name and profession>: about, works with placeholder images, contacts. Dark minimal style."],
  },
] as const;

export function VibeTemplates() {
  const empty = useAi((s) => s.messages.length === 0);
  const { lang } = useI18n();
  const ru = isRuLike(lang);
  if (!empty) return null;
  return (
    <div className="flex shrink-0 flex-wrap justify-center gap-x-6 gap-y-2 px-4 pb-3 text-[12px]">
      {TEMPLATES.map((t) => {
        const [label, prompt] = ru ? t.ru : t.en;
        return (
          <button key={label} onClick={() => window.dispatchEvent(new CustomEvent("aide-restore-input", { detail: prompt }))} className="aide-underline text-[12px] text-ink-200">
            {label}
          </button>
        );
      })}
    </div>
  );
}
