//! Журнал запуска: след на машине, к которой нет доступа (Windows Server, RDP, антивирус).
//!
//! Пишем короткие строки в `startup.log` рядом с состоянием приложения (локальный
//! каталог данных, не roaming-профиль) и держим сторожевой поток: он замечает
//! команду, которая не вернулась, и замолчавший интерфейс. Данных пользователя в
//! журнале нет — только имена событий, команд и фаз интерфейса.

use std::collections::HashSet;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

/// Журнал не растёт бесконечно: слишком большой файл начинаем заново.
const MAX_BYTES: u64 = 512 * 1024;
/// Сколько ждать команду или тишину интерфейса, прежде чем написать предупреждение.
const STUCK_AFTER: Duration = Duration::from_secs(3);
const REPEAT_EVERY: Duration = Duration::from_secs(5);
/// Молчание интерфейса важно только на старте: позже окно может просто стоять свёрнутым.
const SILENCE_WINDOW: Duration = Duration::from_secs(120);
const MAX_TRACKED: usize = 64;

struct Trace {
    start: Instant,
    path: Option<PathBuf>,
}

static TRACE: OnceLock<Trace> = OnceLock::new();
/// Команды в работе: имя и время старта (стек: команды могут вкладываться).
static RUNNING: Mutex<Vec<(String, Instant)>> = Mutex::new(Vec::new());
/// Последний отклик интерфейса: когда и на какой фазе.
static PING: Mutex<Option<(Instant, String)>> = Mutex::new(None);

/// Вызывается первой строкой `run()` — до создания окна и WebView.
pub fn init() {
    let path = log_path();
    if let Some(p) = &path {
        if fs::metadata(p)
            .map(|m| m.len() > MAX_BYTES)
            .unwrap_or(false)
        {
            let _ = fs::write(p, "");
        }
    }
    let _ = TRACE.set(Trace {
        start: Instant::now(),
        path,
    });
    event(&format!(
        "--- запуск AIDE {} ---",
        env!("CARGO_PKG_VERSION")
    ));
    std::thread::spawn(watchdog);
}

/// Строка в журнал. Без инициализации (или без каталога данных) молча ничего не делает.
pub fn event(text: &str) {
    let Some(trace) = TRACE.get() else {
        return;
    };
    let Some(path) = &trace.path else {
        return;
    };
    let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) else {
        return;
    };
    let _ = writeln!(file, "+{:>6} мс  {text}", trace.start.elapsed().as_millis());
}

pub fn command_start(name: &str) {
    if let Ok(mut running) = RUNNING.lock() {
        if running.len() >= MAX_TRACKED {
            running.clear();
        }
        running.push((name.to_string(), Instant::now()));
    }
}

pub fn command_end(name: &str) {
    if let Ok(mut running) = RUNNING.lock() {
        if let Some(i) = running.iter().position(|(n, _)| n == name) {
            running.remove(i);
        }
    }
}

/// Отметка от интерфейса: он жив и находится на такой-то фазе.
pub fn ping(phase: &str) {
    if let Ok(mut last) = PING.lock() {
        *last = Some((Instant::now(), phase.to_string()));
    }
}

fn log_path() -> Option<PathBuf> {
    let dir = dirs_next::data_local_dir()?.join("dev.aide.app");
    fs::create_dir_all(&dir).ok()?;
    Some(dir.join("startup.log"))
}

/// Сторожевой поток: главный поток может быть занят, а он продолжает писать.
fn watchdog() {
    let mut reported: HashSet<String> = HashSet::new();
    let mut last = Instant::now();
    loop {
        std::thread::sleep(Duration::from_millis(500));
        let now = Instant::now();
        let problems = problems(now);
        if problems.is_empty() {
            reported.clear();
            continue;
        }
        let has_new = problems.iter().any(|p| !reported.contains(p));
        if has_new || now.duration_since(last) > REPEAT_EVERY {
            for p in &problems {
                event(&format!("ВНИМАНИЕ: {p}"));
                reported.insert(p.clone());
            }
            last = now;
        }
    }
}

/// Что сейчас не так: застрявшие команды и молчащий интерфейс.
fn problems(now: Instant) -> Vec<String> {
    let mut out = Vec::new();
    if let Ok(running) = RUNNING.lock() {
        for (name, since) in running.iter() {
            let spent = now.duration_since(*since);
            if spent >= STUCK_AFTER {
                out.push(format!("команда {name} идёт {} с", spent.as_secs()));
            }
        }
    }
    if let Some(trace) = TRACE.get() {
        if trace.start.elapsed() < SILENCE_WINDOW {
            if let Ok(ping) = PING.lock() {
                if let Some((at, phase)) = ping.as_ref() {
                    let idle = now.duration_since(*at);
                    if idle >= STUCK_AFTER {
                        out.push(format!(
                            "интерфейс молчит {} с (фаза: {phase})",
                            idle.as_secs()
                        ));
                    }
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn problems_name_a_command_that_never_returned() {
        command_start("kv_save");
        let now = Instant::now();
        if let Ok(mut running) = RUNNING.lock() {
            running.push(("kv_save".into(), now - Duration::from_secs(10)));
        }
        let found = problems(now);
        assert!(found.iter().any(|p| p.contains("kv_save")), "{found:?}");
        if let Ok(mut running) = RUNNING.lock() {
            running.retain(|(n, _)| n != "kv_save");
        }
        assert!(!problems(now).iter().any(|p| p.contains("kv_save")));
    }

    #[test]
    fn quiet_interface_is_reported_only_after_the_handshake() {
        if let Ok(mut ping) = PING.lock() {
            *ping = None;
        }
        // Пока интерфейс ни разу не отчитался, «молчание» не диагноз, а отсутствие данных.
        let found = problems(Instant::now());
        assert!(!found.iter().any(|p| p.contains("молчит")), "{found:?}");
    }
}
