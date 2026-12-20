import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { CircleNotch as Loader2, ArrowsClockwise as RefreshCw } from "@phosphor-icons/react";
import { useI18n } from "@/i18n";
import { isRuLike } from "@/i18n/ruLike";
import { ai } from "@/api/ai";
import { Btn, Row, inputClass } from "@/features/settings/SettingsPanel";
import { useAi } from "@/stores/ai";

interface PuterStatus {
  signed_in: boolean;
  username: string | null;
  email: string | null;
  error: string | null;
}

const ORIGIN = "https://api.puter.com";

const TEXT = {
  en: {
    title: "Puter account",
    how: "No API key: you sign in to your own Puter account and requests are paid from it (a free monthly allowance, then your balance or plan).",
    out: "Not signed in",
    in: "Signed in",
    login: "Sign in to Puter",
    waiting: "Finish signing in in the browser…",
    cancel: "Cancel",
    logout: "Sign out",
    refresh: "Check again",
    manual: "Or paste your Puter auth token",
    save: "Save",
    model: "Pick a model in the list below or type its name.",
  },
  ru: {
    title: "Аккаунт Puter",
    how: "Ключ API не нужен: вы входите в свой аккаунт Puter, и запросы оплачиваются с него (бесплатный месячный лимит, дальше ваш баланс или тариф).",
    out: "Вход не выполнен",
    in: "Вход выполнен",
    login: "Войти в Puter",
    waiting: "Завершите вход в браузере…",
    cancel: "Отмена",
    logout: "Выйти",
    refresh: "Проверить снова",
    manual: "Или вставьте свой токен Puter",
    save: "Сохранить",
    model: "Выберите модель в списке ниже или впишите её имя.",
  },
};

export function PuterProviderRow() {
  const { lang } = useI18n();
  const L = isRuLike(lang) ? TEXT.ru : TEXT.en;
  const refreshKey = useAi((s) => s.refreshKey);
  const [status, setStatus] = useState<PuterStatus | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const alive = useRef(true);

  const load = useCallback(async () => {
    const next = await invoke<PuterStatus>("puter_status");
    if (alive.current) setStatus(next);
    await refreshKey();
  }, [refreshKey]);

  useEffect(() => {
    alive.current = true;
    void load().catch((e) => setError(String(e)));
    return () => {
      alive.current = false;
    };
  }, [load]);

  const run = (fn: () => Promise<unknown>) => {
    setError("");
    void fn()
      .then(load)
      .catch((e) => alive.current && setError(String(e)));
  };

  const login = () =>
    run(async () => {
      setWaiting(true);
      try {
        await invoke("puter_login");
      } finally {
        if (alive.current) setWaiting(false);
      }
    });

  return (
    <Row title={L.title} hint={L.how}>
      <div className="space-y-2 text-[12.5px] text-ink-300">
        {status && (
          <p className={status.signed_in ? "text-teal-200" : ""}>
            {status.signed_in ? [L.in, status.email ?? status.username].filter(Boolean).join(": ") : L.out}
          </p>
        )}
        {status?.error && <p className="text-amber-200">{status.error}</p>}
        <div className="flex flex-wrap items-center gap-2">
          {waiting ? (
            <>
              <Loader2 size={13} className="animate-spin" />
              <span>{L.waiting}</span>
              <Btn onClick={() => void invoke("puter_login_cancel")}>{L.cancel}</Btn>
            </>
          ) : status?.signed_in ? (
            <Btn variant="danger" onClick={() => run(() => invoke("puter_logout"))}>
              {L.logout}
            </Btn>
          ) : (
            <Btn variant="primary" onClick={login}>
              {L.login}
            </Btn>
          )}
          <Btn onClick={() => run(async () => {})}>
            <RefreshCw size={13} />
            {L.refresh}
          </Btn>
        </div>
        {status && !status.signed_in && !waiting && (
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!token.trim()) return;
              run(async () => {
                await ai.setApiKey("puter", token.trim(), ORIGIN);
                setToken("");
              });
            }}
          >
            <input type="password" value={token} autoComplete="off" spellCheck={false} aria-label={L.manual} placeholder={L.manual} onChange={(e) => setToken(e.target.value)} className={inputClass} />
            <Btn type="submit" disabled={!token.trim()}>
              {L.save}
            </Btn>
          </form>
        )}
        {error && (
          <p role="alert" className="break-words text-red-400">
            {error}
          </p>
        )}
        <p className="text-ink-500">{L.model}</p>
      </div>
    </Row>
  );
}
