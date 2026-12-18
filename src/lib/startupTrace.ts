import { invoke } from "@tauri-apps/api/core";

// След запуска для журнала (src-tauri/src/startup_log.rs): фазы интерфейса и признак
// жизни раз в секунду. Если окно замрёт на чужой машине, в startup.log будет видно
// последнюю фазу, застрявшую команду и сколько длилась тишина. Данных пользователя
// здесь нет — только название фазы.

let phase = "boot";
let heartbeat: ReturnType<typeof setInterval> | null = null;
let started = 0;
// Бэкенд следит за тишиной только первые две минуты (SILENCE_WINDOW в startup_log.rs).
const WATCH_MS = 120_000;

function send(next: string) {
  phase = next;
  void invoke("startup_ping", { phase: next }).catch(() => {
    /* нет бэкенда (превью в браузере) — журнала тоже нет */
  });
}

/** Останавливает сердцебиение: после отрисовки окна постоянный опрос не нужен. */
export function stopStartupTrace() {
  if (heartbeat) {
    clearInterval(heartbeat);
    heartbeat = null;
  }
}

/** Отмечает первую фазу и начинает сердцебиение. */
export function startStartupTrace() {
  send("hydrate");
  started = Date.now();
  stopStartupTrace();
  heartbeat = setInterval(() => {
    if (Date.now() - started >= WATCH_MS) {
      stopStartupTrace();
      return;
    }
    void invoke("startup_ping", { phase }).catch(() => {});
  }, 1000);
}

/** Отмечает, что интерфейс дошёл до такой-то фазы. */
export function tracePhase(next: string) {
  send(next);
}
