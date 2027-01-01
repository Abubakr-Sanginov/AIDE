import { useEffect, useState } from "react";
import { useAi } from "@/stores/ai";
import { useUi } from "@/stores/ui";
import { useI18n } from "@/i18n";
import { isRuLike } from "@/i18n/ruLike";
import { Select } from "@/ui/Select";
import { isLocalProvider } from "@/lib/localProviders";

// Первый запуск: выбрать провайдера, вставить ключ, проверить связь. Показывается один раз и только тому,
// у кого агент ещё не настроен. Ключ уходит в хранилище учётных данных системы тем же путём, что и из настроек.

const DONE_KEY = "aide.onboarded";

const done = (): boolean => {
  try {
    return localStorage.getItem(DONE_KEY) === "1";
  } catch {
    return true;
  }
};

export function Onboarding() {
  const { lang } = useI18n();
  const ru = isRuLike(lang);
  const { providers, providerId, setProvider, hasKey, models, model, setModel, saveKey, testConnection } = useAi();
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    if (done()) return;
    let alive = true;
    void useAi
      .getState()
      .refreshKey()
      .then(() => {
        if (alive && !useAi.getState().hasKey) setOpen(true);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (!open) return null;

  const close = () => {
    try {
      localStorage.setItem(DONE_KEY, "1");
    } catch {
      // Хранилище недоступно: окно покажется ещё раз при следующем запуске.
    }
    setOpen(false);
  };

  const local = isLocalProvider(providerId);
  const connect = async () => {
    setBusy(true);
    setResult(null);
    try {
      if (!local) await saveKey(key);
      setKey("");
      setResult(await testConnection());
    } catch (e) {
      setResult({ ok: false, message: String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-label={ru ? "Настройка агента" : "Set up the agent"} className="focus-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-6">
      <div className="focus-modal w-full max-w-[460px] rounded-2xl border border-line-strong bg-ink-900 p-7">
        <h2 className="focus-modal-title aide-display text-[30px] text-ink-50">{ru ? "Подключим агента" : "Connect the agent"}</h2>
        <p className="focus-modal-lead mt-2 text-[13px] font-light leading-6 text-ink-400">
          {ru
            ? "Выберите, кто будет отвечать. Ключ сохраняется в хранилище учётных данных системы, в файлы проекта он не попадает."
            : "Choose who answers. The key is kept in the system credential store, never in project files."}
        </p>

        <div className="mt-5 space-y-4">
          <Select variant="field" title={ru ? "Провайдер" : "Provider"} value={providerId} onChange={(v) => { setProvider(v); setKey(""); setResult(null); }} options={providers.map((p) => ({ value: p.id, label: p.name }))} />
          {!local && (
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder={ru ? "API-ключ" : "API key"}
              aria-label={ru ? "API-ключ" : "API key"}
              className="w-full border-b border-line-strong bg-transparent py-2 text-[14px] text-ink-100 outline-none placeholder:text-ink-600 focus:border-ink-200"
            />
          )}
          {hasKey && models.length > 0 && (
            <Select variant="field" title={ru ? "Модель" : "Model"} value={model} onChange={setModel} options={models.map((m) => ({ value: m, label: m }))} />
          )}
          {result && <p role="status" className={"text-[12px] leading-5 " + (result.ok ? "text-emerald-300" : "text-red-300")}>{result.message}</p>}
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-2">
          <button disabled={busy || (!local && !key.trim())} onClick={() => void connect()} className="focus-primary">
            {busy ? (ru ? "Проверяю…" : "Checking…") : ru ? "Подключить и проверить" : "Connect and check"}
          </button>
          {result?.ok && (
            <button onClick={close} className="focus-primary">
              {ru ? "Готово" : "Done"}
            </button>
          )}
          <button
            onClick={() => {
              close();
              useUi.getState().setPanel("settings");
            }}
            className="focus-ghost"
          >
            {ru ? "Все настройки" : "All settings"}
          </button>
          <button onClick={close} className="focus-ghost ml-auto">
            {ru ? "Позже" : "Later"}
          </button>
        </div>
      </div>
    </div>
  );
}
