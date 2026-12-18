//! Фоновые команды агента: dev-сервер, тесты в режиме наблюдения. Агент запускает, читает вывод и
//! останавливает их; человек видит список в чате и может остановить любую.
//! Запуск требует того же разрешения, что и обычная команда терминала (см. `agent_service`). Всё, что
//! запущено, завершается при смене проекта и выходе из AIDE.

use std::io::Read;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

const MAX_RUNNING: usize = 5;
/// Хранится конец вывода: у долгих команд важно последнее.
const MAX_BUFFER: usize = 64 * 1024;
const MAX_READ_CHARS: usize = 8_000;

struct Task {
    id: u32,
    command: String,
    child: Child,
    output: Arc<Mutex<Vec<u8>>>,
}

#[derive(Default)]
pub struct BackgroundTasks {
    tasks: Mutex<Vec<Task>>,
    next: Mutex<u32>,
}

#[derive(Serialize, Clone)]
pub struct TaskInfo {
    id: u32,
    command: String,
    running: bool,
}

fn pump(mut reader: impl Read + Send + 'static, output: Arc<Mutex<Vec<u8>>>) {
    std::thread::spawn(move || {
        let mut chunk = [0u8; 4096];
        while let Ok(n) = reader.read(&mut chunk) {
            if n == 0 {
                break;
            }
            let Ok(mut buf) = output.lock() else { break };
            buf.extend_from_slice(&chunk[..n]);
            if buf.len() > MAX_BUFFER {
                let cut = buf.len() - MAX_BUFFER;
                buf.drain(..cut);
            }
        }
    });
}

/// Процесс и общий буфер его вывода.
type Spawned = (Child, Arc<Mutex<Vec<u8>>>);

fn spawn(cwd: &Path, command: &str) -> Result<Spawned, String> {
    // Как run_shell_status: команду, одобренную пользователем, получает оболочка без правок.
    #[cfg(windows)]
    let mut cmd = {
        use std::os::windows::process::CommandExt;
        let mut c = Command::new("cmd.exe");
        c.raw_arg("/D /S /C").raw_arg(format!("\"{command}\""));
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        c
    };
    #[cfg(not(windows))]
    let mut cmd = {
        use std::os::unix::process::CommandExt;
        let mut c = Command::new("sh");
        c.arg("-c").arg(command).process_group(0);
        c
    };
    let mut child = cmd
        .env("NO_COLOR", "1")
        .env("FORCE_COLOR", "0")
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Не удалось запустить команду: {e}"))?;
    let output = Arc::new(Mutex::new(Vec::new()));
    if let Some(out) = child.stdout.take() {
        pump(out, output.clone());
    }
    if let Some(err) = child.stderr.take() {
        pump(err, output.clone());
    }
    Ok((child, output))
}

/// Завершает команду вместе с тем, что она запустила.
fn kill(child: &mut Child) {
    if matches!(child.try_wait(), Ok(None)) {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            let _ = Command::new("taskkill")
                .args(["/PID", &child.id().to_string(), "/T", "/F"])
                .creation_flags(0x0800_0000)
                .status();
        }
        #[cfg(not(windows))]
        {
            let _ = Command::new("kill")
                .args(["-KILL", "--", &format!("-{}", child.id())])
                .status();
        }
        let _ = child.kill();
    }
    let _ = child.wait();
}

impl BackgroundTasks {
    pub fn start(&self, cwd: &Path, command: &str) -> Result<u32, String> {
        let command = command.trim();
        if command.is_empty() || command.chars().count() > 8_000 {
            return Err("Пустая или слишком длинная команда".into());
        }
        let mut tasks = self.tasks.lock().unwrap();
        // Завершившиеся освобождают место.
        if tasks.len() >= MAX_RUNNING {
            tasks.retain_mut(|t| matches!(t.child.try_wait(), Ok(None)));
        }
        if tasks.len() >= MAX_RUNNING {
            return Err(format!(
                "Уже работают {MAX_RUNNING} фоновых команд: остановите лишнюю"
            ));
        }
        let (child, output) = spawn(cwd, command)?;
        let id = {
            let mut next = self.next.lock().unwrap();
            *next += 1;
            *next
        };
        tasks.push(Task {
            id,
            command: command.to_string(),
            child,
            output,
        });
        Ok(id)
    }

    pub fn read(&self, id: u32) -> Result<String, String> {
        let mut tasks = self.tasks.lock().unwrap();
        let task = tasks
            .iter_mut()
            .find(|t| t.id == id)
            .ok_or("Нет фоновой команды с таким номером")?;
        let state = match task.child.try_wait() {
            Ok(None) => "работает".to_string(),
            Ok(Some(status)) => format!(
                "завершилась, код {}",
                status.code().map_or("?".into(), |c| c.to_string())
            ),
            Err(_) => "состояние неизвестно".to_string(),
        };
        let bytes = task.output.lock().map(|b| b.clone()).unwrap_or_default();
        let text = String::from_utf8_lossy(&bytes);
        let skip = text.chars().count().saturating_sub(MAX_READ_CHARS);
        let tail: String = text.chars().skip(skip).collect();
        Ok(format!(
            "Команда {id} ({state}): {}\n{}",
            task.command,
            if tail.trim().is_empty() {
                "(вывода пока нет)"
            } else {
                &tail
            }
        ))
    }

    pub fn stop(&self, id: u32) -> Result<(), String> {
        let mut tasks = self.tasks.lock().unwrap();
        let at = tasks
            .iter()
            .position(|t| t.id == id)
            .ok_or("Нет фоновой команды с таким номером")?;
        let mut task = tasks.remove(at);
        kill(&mut task.child);
        Ok(())
    }

    pub fn stop_all(&self) {
        for mut task in self.tasks.lock().unwrap().drain(..) {
            kill(&mut task.child);
        }
    }

    pub fn list(&self) -> Vec<TaskInfo> {
        self.tasks
            .lock()
            .unwrap()
            .iter_mut()
            .map(|t| TaskInfo {
                id: t.id,
                command: t.command.clone(),
                running: matches!(t.child.try_wait(), Ok(None)),
            })
            .collect()
    }
}

pub fn changed(app: &AppHandle) {
    let _ = app.emit("background-changed", app.state::<BackgroundTasks>().list());
}

pub fn stop_all(app: &AppHandle) {
    app.state::<BackgroundTasks>().stop_all();
    changed(app);
}

#[tauri::command]
pub fn background_list(state: State<BackgroundTasks>) -> Vec<TaskInfo> {
    state.list()
}

/// Вывод команды для вотчера в интерфейсе (тот же текст, что читает агент).
#[tauri::command]
pub fn background_read(state: State<BackgroundTasks>, id: u32) -> Result<String, String> {
    state.read(id)
}

#[tauri::command(async)]
pub fn background_stop(app: AppHandle, id: u32) -> Result<(), String> {
    app.state::<BackgroundTasks>().stop(id)?;
    changed(&app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    fn wait_for(tasks: &BackgroundTasks, id: u32, needle: &str) -> String {
        let start = Instant::now();
        loop {
            let text = tasks.read(id).unwrap();
            if text.contains(needle) || start.elapsed() > Duration::from_secs(10) {
                return text;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    #[test]
    fn starts_reads_and_stops() {
        let tasks = BackgroundTasks::default();
        let cwd = std::env::temp_dir();
        let done = tasks.start(&cwd, "echo hello-background").unwrap();
        assert!(wait_for(&tasks, done, "завершилась").contains("hello-background"));
        let long = tasks
            .start(
                &cwd,
                if cfg!(windows) {
                    "ping -n 30 127.0.0.1"
                } else {
                    "sleep 30"
                },
            )
            .unwrap();
        assert!(tasks.read(long).unwrap().contains("работает"));
        let begun = Instant::now();
        tasks.stop(long).unwrap();
        assert!(begun.elapsed() < Duration::from_secs(10));
        assert!(tasks.read(long).is_err());
        assert!(tasks.start(&cwd, "  ").is_err());
        tasks.stop_all();
        assert!(tasks.list().is_empty());
    }
}
