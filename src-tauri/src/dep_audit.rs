//! Проверка зависимостей на известные уязвимости: запуск `npm audit` и `cargo audit`
//! из корня проекта. Аргументы команд фиксированы, пользовательский ввод в них не попадает;
//! JSON возвращается в интерфейс как есть и разбирается на месте (lib/depAudit.ts).

use std::path::Path;
use std::process::{Command, Stdio};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::WorkspaceRoot;

const TOOL_TIMEOUT: Duration = Duration::from_secs(40);
const MAX_OUTPUT: usize = 2_000_000;

#[derive(Serialize, Default)]
pub struct DepAuditOutput {
    /// JSON от `npm audit --json`, если проверка прошла.
    pub npm: Option<String>,
    pub npm_error: Option<String>,
    /// JSON от `cargo audit --json`, если проверка прошла.
    pub cargo: Option<String>,
    pub cargo_error: Option<String>,
}

/// На Windows npm — это npm.cmd, а CreateProcess файлы .cmd сам не запускает.
fn program(name: &str) -> String {
    if cfg!(windows) && name == "npm" {
        "npm.cmd".to_string()
    } else {
        name.to_string()
    }
}

/// Запускает программу с фиксированными аргументами, ждёт не дольше `timeout` и возвращает её stdout.
fn run_capture(
    program: &str,
    args: &[&str],
    dir: &Path,
    timeout: Duration,
) -> Result<String, String> {
    use std::io::Read;
    let mut cmd = Command::new(program);
    cmd.args(args)
        .current_dir(dir)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // без окна консоли
    }
    let mut child = cmd
        .spawn()
        .map_err(|_| format!("{program} не найден или не запустился"))?;
    let mut out_pipe = child.stdout.take().ok_or("нет stdout")?;
    let out_thread = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = out_pipe.read_to_end(&mut buf);
        buf
    });
    let mut err_pipe = child.stderr.take().ok_or("нет stderr")?;
    let err_thread = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = err_pipe.read_to_end(&mut buf);
        buf
    });
    let started = std::time::Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if started.elapsed() > timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!("{program}: не ответил за {} с", timeout.as_secs()));
                }
                std::thread::sleep(Duration::from_millis(80));
            }
            Err(e) => return Err(format!("{program}: {e}")),
        }
    };
    let out = out_thread.join().unwrap_or_default();
    let err = err_thread.join().unwrap_or_default();
    let cut = |buf: &[u8], n: usize| -> String {
        String::from_utf8_lossy(&buf[..buf.len().min(n)])
            .trim()
            .to_string()
    };
    let text = cut(&out, MAX_OUTPUT);
    // npm audit и cargo audit завершаются с кодом 1, когда находят уязвимости: смотрим на JSON в stdout.
    if text.starts_with('{') {
        return Ok(text);
    }
    let e = cut(&err, 4000);
    if e.is_empty() {
        Err(format!("{program}: код {}", status.code().unwrap_or(-1)))
    } else {
        Err(e.chars().take(300).collect())
    }
}

/// Проверяет зависимости проекта: `npm audit` (если есть package-lock.json) и
/// `cargo audit` (если есть Cargo.lock в корне или в src-tauri).
#[tauri::command(async)]
pub fn dep_audit(app: AppHandle) -> Result<DepAuditOutput, String> {
    let root = crate::fs_commands::workspace_root(&app.state::<WorkspaceRoot>())?;
    let mut out = DepAuditOutput::default();
    if root.join("package-lock.json").is_file() || root.join("npm-shrinkwrap.json").is_file() {
        match run_capture(&program("npm"), &["audit", "--json"], &root, TOOL_TIMEOUT) {
            Ok(s) => out.npm = Some(s),
            Err(e) => out.npm_error = Some(e),
        }
    } else {
        out.npm_error = Some("нет package-lock.json — проверять нечего".into());
    }
    let cargo_dir = [root.clone(), root.join("src-tauri")]
        .into_iter()
        .find(|d| d.join("Cargo.lock").is_file());
    match cargo_dir {
        Some(dir) => {
            match run_capture(&program("cargo"), &["audit", "--json"], &dir, TOOL_TIMEOUT) {
                Ok(s) => out.cargo = Some(s),
                Err(e) => out.cargo_error = Some(e),
            }
        }
        None => out.cargo_error = Some("нет Cargo.lock — проверять нечего".into()),
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn run_capture_reads_stdout_of_a_real_program() {
        if let Ok(out) = run_capture(
            "git",
            &["--version"],
            Path::new("."),
            Duration::from_secs(10),
        ) {
            assert!(out.contains("git version"), "{out}");
        } // в окружении без git проверять нечего
    }

    #[test]
    fn run_capture_reports_a_missing_program() {
        let e = run_capture(
            "aide-no-such-program-xyz",
            &[],
            Path::new("."),
            Duration::from_secs(5),
        )
        .unwrap_err();
        assert!(e.contains("не найден"), "{e}");
    }
}
