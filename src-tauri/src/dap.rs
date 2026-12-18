//! Отладчик (клиент DAP — Debug Adapter Protocol): запуск Node.js-программы с точками останова,
//! шаги, стек вызовов, переменные, вычисление выражений.
//!
//! Устройство:
//! - AIDE запускает «адаптер отладки» — небольшой скрипт (`dap_node_adapter.js`, вшит в программу),
//!   который говорит на DAP через stdio (кадры `Content-Length`, как и у LSP), а отлаживаемую программу
//!   запускает как `node --inspect-brk` и управляет ею через встроенный инспектор Node (DevTools Protocol).
//!   Внешних пакетов скачивать не нужно: нужен только Node.js 22+. Формат DAP универсален, поэтому
//!   другие языки (Python — debugpy) добавляются отдельным адаптером без переделки клиента.
//! - События DAP (stopped, output, terminated, …) уходят во фронтенд событием `dap-event`.
//!
//! Безопасность: ничего не запускается без явной команды пользователя (кнопка «Отладка»);
//! программа и файлы точек останова проверяются против корня открытого проекта (`resolve_existing`);
//! `node` берётся только из установленных программ (PATH), а не из папки проекта; адаптер пишется в
//! папку данных приложения; фронтенду доступен лишь фиксированный набор DAP-команд; размер сообщений ограничен.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State};

const ADAPTER_JS: &str = include_str!("dap_node_adapter.js");
const MAX_MESSAGE_BYTES: usize = 16 * 1024 * 1024;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(20);
const START_TIMEOUT: Duration = Duration::from_secs(40);
const MAX_ARGS: usize = 32;
const MAX_ARG_LEN: usize = 1024;
const MAX_BREAKPOINTS_PER_FILE: usize = 500;
const MAX_BREAKPOINT_FILES: usize = 200;
const MAX_LINE: u64 = 10_000_000;

/// Куда отправлять события адаптера (в приложении — `app.emit`, в тестах — собственный сборщик).
type Sink = Arc<dyn Fn(Value) + Send + Sync>;

/* ───────────── Кадры DAP ───────────── */

/// Сообщение → байты с заголовком `Content-Length`.
pub(crate) fn encode_message(msg: &Value) -> Vec<u8> {
    let body = serde_json::to_vec(msg).unwrap_or_default();
    let mut out = format!("Content-Length: {}\r\n\r\n", body.len()).into_bytes();
    out.extend_from_slice(&body);
    out
}

/// Читает одно сообщение. `Ok(None)` — поток закончился; `Err` — нарушен формат (слишком большое, не JSON).
pub(crate) fn read_message(reader: &mut impl BufRead) -> Result<Option<Value>, String> {
    let mut len: Option<usize> = None;
    let mut got_any = false;
    loop {
        let mut line = String::new();
        let n = reader.read_line(&mut line).map_err(|e| e.to_string())?;
        if n == 0 {
            return if got_any {
                Err("обрыв заголовка DAP".into())
            } else {
                Ok(None)
            };
        }
        got_any = true;
        let line = line.trim_end();
        if line.is_empty() {
            break;
        }
        if let Some((name, v)) = line.split_once(':') {
            if name.trim().eq_ignore_ascii_case("content-length") {
                len = Some(
                    v.trim()
                        .parse()
                        .map_err(|_| "некорректный Content-Length".to_string())?,
                );
            }
        }
    }
    let len = len.ok_or("в заголовке DAP нет Content-Length")?;
    if len > MAX_MESSAGE_BYTES {
        return Err(format!("сообщение DAP слишком большое: {len} байт"));
    }
    let mut buf = vec![0u8; len];
    reader.read_exact(&mut buf).map_err(|e| e.to_string())?;
    serde_json::from_slice(&buf)
        .map(Some)
        .map_err(|e| format!("DAP: не JSON: {e}"))
}

/* ───────────── Проверка входных данных ───────────── */

/// Программа для запуска: существующий файл .js/.mjs/.cjs внутри проекта.
pub(crate) fn validate_program(root: &Path, program: &str) -> Result<PathBuf, String> {
    if program.is_empty() || program.contains('\0') {
        return Err("Не указана программа для отладки".into());
    }
    let p = crate::fs_commands::resolve_existing(root, program)?;
    if !p.is_file() {
        return Err("Отлаживать можно только файл".into());
    }
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !matches!(ext.as_str(), "js" | "mjs" | "cjs") {
        return Err(
            "Отладка поддерживает файлы JavaScript (.js, .mjs, .cjs); другие языки — позже".into(),
        );
    }
    Ok(p)
}

pub(crate) fn validate_args(args: &[String]) -> Result<(), String> {
    if args.len() > MAX_ARGS {
        return Err(format!("Слишком много аргументов (максимум {MAX_ARGS})"));
    }
    if args
        .iter()
        .any(|a| a.len() > MAX_ARG_LEN || a.contains('\0'))
    {
        return Err("Некорректный аргумент программы".into());
    }
    Ok(())
}

/// Строки точек останова одного файла: 1-based, без повторов, в разумных пределах.
pub(crate) fn validate_lines(lines: &[u64]) -> Result<Vec<u64>, String> {
    if lines.len() > MAX_BREAKPOINTS_PER_FILE {
        return Err(format!(
            "Слишком много точек останова в файле (максимум {MAX_BREAKPOINTS_PER_FILE})"
        ));
    }
    let mut out: Vec<u64> = Vec::with_capacity(lines.len());
    for &l in lines {
        if l == 0 || l > MAX_LINE {
            return Err("Некорректный номер строки".into());
        }
        if !out.contains(&l) {
            out.push(l);
        }
    }
    out.sort_unstable();
    Ok(out)
}

/// Команды, которые фронтенд может передать адаптеру напрямую.
const ALLOWED_REQUESTS: &[&str] = &[
    "continue",
    "next",
    "stepIn",
    "stepOut",
    "pause",
    "threads",
    "stackTrace",
    "scopes",
    "variables",
    "evaluate",
];

pub(crate) fn validate_request(command: &str, args: &Value) -> Result<(), String> {
    if !ALLOWED_REQUESTS.contains(&command) {
        return Err(format!("Команда отладчика не поддерживается: {command}"));
    }
    if command == "evaluate" {
        let ctx = args["context"].as_str().unwrap_or("");
        if !matches!(ctx, "hover" | "watch" | "repl") {
            return Err("evaluate: неизвестный контекст".into());
        }
        if args["expression"]
            .as_str()
            .map(|e| e.len() > 4096)
            .unwrap_or(true)
        {
            return Err("evaluate: некорректное выражение".into());
        }
    }
    Ok(())
}

/* ───────────── Сессия ───────────── */

struct Session {
    stdin: Mutex<ChildStdin>,
    child: Mutex<Child>,
    pending: Mutex<HashMap<u64, mpsc::Sender<Value>>>,
    next_seq: AtomicU64,
    alive: AtomicBool,
    /// Событие `initialized` приходит один раз после launch.
    initialized: Mutex<Option<mpsc::Sender<()>>>,
    stderr_tail: Mutex<String>,
}

impl Session {
    fn write(&self, msg: &Value) -> Result<(), String> {
        let bytes = encode_message(msg);
        let mut w = self.stdin.lock().map_err(|_| "DAP: канал недоступен")?;
        w.write_all(&bytes).map_err(|e| e.to_string())?;
        w.flush().map_err(|e| e.to_string())
    }

    fn send(
        &self,
        command: &str,
        arguments: Value,
    ) -> Result<(u64, mpsc::Receiver<Value>), String> {
        let seq = self.next_seq.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        self.pending.lock().unwrap().insert(seq, tx);
        let sent = self.write(
            &json!({ "seq": seq, "type": "request", "command": command, "arguments": arguments }),
        );
        if let Err(e) = sent {
            self.pending.lock().unwrap().remove(&seq);
            return Err(e);
        }
        Ok((seq, rx))
    }

    fn wait(
        &self,
        seq: u64,
        rx: &mpsc::Receiver<Value>,
        command: &str,
        timeout: Duration,
    ) -> Result<Value, String> {
        let resp = rx.recv_timeout(timeout).map_err(|e| {
            self.pending.lock().unwrap().remove(&seq);
            match e {
                mpsc::RecvTimeoutError::Disconnected => {
                    let tail = self
                        .stderr_tail
                        .lock()
                        .map(|t| t.trim().to_string())
                        .unwrap_or_default();
                    if tail.is_empty() {
                        "Отладчик завершился".to_string()
                    } else {
                        format!("Отладчик завершился: {tail}")
                    }
                }
                mpsc::RecvTimeoutError::Timeout => format!("Отладчик не ответил на {command}"),
            }
        })?;
        if resp["success"].as_bool() == Some(true) {
            Ok(resp.get("body").cloned().unwrap_or(Value::Null))
        } else {
            Err(resp["message"]
                .as_str()
                .unwrap_or("ошибка отладчика")
                .to_string())
        }
    }

    fn request(&self, command: &str, arguments: Value, timeout: Duration) -> Result<Value, String> {
        let (seq, rx) = self.send(command, arguments)?;
        self.wait(seq, &rx, command, timeout)
    }

    fn kill(&self) {
        if self.alive.swap(false, Ordering::Relaxed) {
            let _ = self.write(&json!({ "seq": self.next_seq.fetch_add(1, Ordering::Relaxed), "type": "request", "command": "disconnect", "arguments": {} }));
        }
        if let Ok(mut c) = self.child.lock() {
            // Даём адаптеру закрыть отлаживаемый процесс самому; иначе — принудительно.
            for _ in 0..10 {
                if matches!(c.try_wait(), Ok(Some(_))) {
                    return;
                }
                std::thread::sleep(Duration::from_millis(30));
            }
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}

fn reader_loop(session: Arc<Session>, stdout: impl Read, sink: Sink) {
    let mut reader = BufReader::new(stdout);
    loop {
        match read_message(&mut reader) {
            Ok(Some(msg)) => match msg["type"].as_str() {
                Some("response") => {
                    if let Some(seq) = msg["request_seq"].as_u64() {
                        if let Some(tx) = session.pending.lock().unwrap().remove(&seq) {
                            let _ = tx.send(msg);
                        }
                    }
                }
                Some("event") => {
                    if msg["event"] == "initialized" {
                        if let Some(tx) = session.initialized.lock().unwrap().take() {
                            let _ = tx.send(());
                        }
                    }
                    sink(json!({ "event": msg["event"], "body": msg["body"] }));
                }
                Some("request") => {
                    // Обратные запросы адаптера (runInTerminal и т.п.) не поддерживаются: отвечаем отказом.
                    let _ = session.write(&json!({
                        "seq": session.next_seq.fetch_add(1, Ordering::Relaxed), "type": "response",
                        "request_seq": msg["seq"], "success": false, "command": msg["command"],
                        "message": "not supported"
                    }));
                }
                _ => {}
            },
            Ok(None) | Err(_) => break,
        }
    }
    std::thread::sleep(Duration::from_millis(100));
    session.pending.lock().unwrap().clear(); // ожидающие запросы получают «Отладчик завершился»
    if session.alive.swap(false, Ordering::Relaxed) {
        sink(json!({ "event": "adapter-exit", "body": {} }));
    }
}

fn spawn_session(
    node: &Path,
    adapter: &Path,
    cwd: &Path,
    sink: Sink,
) -> Result<Arc<Session>, String> {
    let mut cmd = Command::new(node);
    cmd.arg(adapter)
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Не удалось запустить Node.js: {e}"))?;
    let stdin = child.stdin.take().ok_or("stdin недоступен")?;
    let stdout = child.stdout.take().ok_or("stdout недоступен")?;
    let stderr = child.stderr.take();
    let session = Arc::new(Session {
        stdin: Mutex::new(stdin),
        child: Mutex::new(child),
        pending: Mutex::new(HashMap::new()),
        next_seq: AtomicU64::new(1),
        alive: AtomicBool::new(true),
        initialized: Mutex::new(None),
        stderr_tail: Mutex::new(String::new()),
    });
    let s2 = session.clone();
    std::thread::spawn(move || reader_loop(s2, stdout, sink));
    if let Some(mut err) = stderr {
        let s3 = session.clone();
        std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            while let Ok(n) = err.read(&mut buf) {
                if n == 0 {
                    break;
                }
                if let Ok(mut tail) = s3.stderr_tail.lock() {
                    tail.push_str(&String::from_utf8_lossy(&buf[..n]));
                    if tail.len() > 600 {
                        let cut = tail.len() - 600;
                        let cut = (cut..tail.len())
                            .find(|i| tail.is_char_boundary(*i))
                            .unwrap_or(tail.len());
                        tail.drain(..cut);
                    }
                }
            }
        });
    }
    Ok(session)
}

/// Файл с точками останова: путь уже проверен, строки — 1-based.
pub(crate) struct FileBreakpoints {
    pub path: PathBuf,
    pub lines: Vec<u64>,
}

fn source_breakpoints(
    session: &Session,
    bp: &FileBreakpoints,
    timeout: Duration,
) -> Result<Value, String> {
    let list: Vec<Value> = bp.lines.iter().map(|l| json!({ "line": l })).collect();
    session.request(
        "setBreakpoints",
        json!({ "source": { "path": bp.path.to_string_lossy() }, "breakpoints": list, "lines": bp.lines }),
        timeout,
    )
}

/// Полное рукопожатие: initialize → launch → (initialized) → setBreakpoints → configurationDone.
fn run_handshake(
    session: &Session,
    program: &Path,
    cwd: &Path,
    args: &[String],
    stop_on_entry: bool,
    bps: &[FileBreakpoints],
) -> Result<(), String> {
    session.request(
        "initialize",
        json!({ "clientID": "aide", "clientName": "AIDE", "adapterID": "node", "linesStartAt1": true, "columnsStartAt1": true, "pathFormat": "path" }),
        REQUEST_TIMEOUT,
    )?;
    let (init_tx, init_rx) = mpsc::channel();
    *session.initialized.lock().unwrap() = Some(init_tx);
    let (seq, launch_rx) = session.send(
        "launch",
        json!({ "program": program.to_string_lossy(), "cwd": cwd.to_string_lossy(), "args": args, "stopOnEntry": stop_on_entry }),
    )?;
    init_rx.recv_timeout(START_TIMEOUT).map_err(|_| {
        let tail = session
            .stderr_tail
            .lock()
            .map(|t| t.trim().to_string())
            .unwrap_or_default();
        if tail.is_empty() {
            "Отладчик не запустился".to_string()
        } else {
            format!("Отладчик не запустился: {tail}")
        }
    })?;
    for bp in bps {
        source_breakpoints(session, bp, REQUEST_TIMEOUT)?;
    }
    session.request("configurationDone", json!({}), REQUEST_TIMEOUT)?;
    session.wait(seq, &launch_rx, "launch", START_TIMEOUT)?;
    Ok(())
}

/* ───────────── Состояние и команды ───────────── */

#[derive(Default)]
pub struct DapState {
    session: Mutex<Option<Arc<Session>>>,
}

fn workspace_root(app: &AppHandle) -> Result<PathBuf, String> {
    let state = app.state::<crate::WorkspaceRoot>();
    crate::fs_commands::workspace_root(&state)
}

/// Записывает адаптер в папку данных приложения (перезаписывает, если содержимое отличается).
fn adapter_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("dap");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file = dir.join("node-adapter.js");
    if std::fs::read_to_string(&file)
        .map(|c| c != ADAPTER_JS)
        .unwrap_or(true)
    {
        std::fs::write(&file, ADAPTER_JS).map_err(|e| e.to_string())?;
    }
    Ok(file)
}

fn current(state: &DapState) -> Result<Arc<Session>, String> {
    state
        .session
        .lock()
        .unwrap()
        .clone()
        .filter(|s| s.alive.load(Ordering::Relaxed))
        .ok_or_else(|| "Отладка не запущена".to_string())
}

/// Останавливает отладку (смена проекта, выход из приложения).
pub fn stop(app: &AppHandle) {
    let session = app.state::<DapState>().session.lock().unwrap().take();
    if let Some(s) = session {
        std::thread::spawn(move || s.kill());
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BreakpointFile {
    path: String,
    lines: Vec<u64>,
}

fn check_breakpoints(root: &Path, list: &[BreakpointFile]) -> Result<Vec<FileBreakpoints>, String> {
    if list.len() > MAX_BREAKPOINT_FILES {
        return Err("Слишком много файлов с точками останова".into());
    }
    list.iter()
        .filter(|b| !b.lines.is_empty())
        .map(|b| {
            Ok(FileBreakpoints {
                path: crate::fs_commands::resolve_existing(root, &b.path)?,
                lines: validate_lines(&b.lines)?,
            })
        })
        .collect()
}

/// Запуск отладки по нажатию «Отладка»: поднимает адаптер, запускает программу и ставит точки останова.
#[tauri::command]
pub async fn dap_start(
    app: AppHandle,
    program: String,
    args: Option<Vec<String>>,
    stop_on_entry: Option<bool>,
    breakpoints: Vec<BreakpointFile>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = workspace_root(&app)?;
        let program = validate_program(&root, &program)?;
        let args = args.unwrap_or_default();
        validate_args(&args)?;
        let bps = check_breakpoints(&root, &breakpoints)?;
        let node = crate::lsp::find_program("node")
            .ok_or("Node.js не найден. Установите Node.js 22 или новее")?;
        let adapter = adapter_path(&app)?;
        stop(&app);
        let sink: Sink = {
            let app = app.clone();
            Arc::new(move |v| {
                let _ = app.emit("dap-event", v);
            })
        };
        let session = spawn_session(&node, &adapter, &root, sink)?;
        *app.state::<DapState>().session.lock().unwrap() = Some(session.clone());
        if let Err(e) = run_handshake(
            &session,
            &program,
            &root,
            &args,
            stop_on_entry.unwrap_or(false),
            &bps,
        ) {
            let s2 = session.clone();
            app.state::<DapState>().session.lock().unwrap().take();
            std::thread::spawn(move || s2.kill());
            return Err(e);
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Обновляет точки останова одного файла на лету (клик по полю слева от строки во время отладки).
#[tauri::command]
pub async fn dap_set_breakpoints(
    app: AppHandle,
    state: State<'_, DapState>,
    path: String,
    lines: Vec<u64>,
) -> Result<Value, String> {
    let session = current(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let root = workspace_root(&app)?;
        let bp = FileBreakpoints {
            path: crate::fs_commands::resolve_existing(&root, &path)?,
            lines: validate_lines(&lines)?,
        };
        source_breakpoints(&session, &bp, REQUEST_TIMEOUT)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Шаги, стек, переменные, вычисление: только команды из белого списка.
#[tauri::command]
pub async fn dap_request(
    state: State<'_, DapState>,
    command: String,
    arguments: Option<Value>,
) -> Result<Value, String> {
    let args = arguments.unwrap_or_else(|| json!({}));
    validate_request(&command, &args)?;
    let session = current(&state)?;
    tauri::async_runtime::spawn_blocking(move || session.request(&command, args, REQUEST_TIMEOUT))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn dap_stop(app: AppHandle) {
    stop(&app);
}

/* ───────────── Агент: запуск и шаги отладки ───────────── */

/// Запуск отладки от имени агента (та же сессия, что у редактора; блокирующая).
pub fn agent_debug_launch(
    app: &AppHandle,
    program: &str,
    lines: &[u64],
    stop_on_entry: bool,
) -> Result<String, String> {
    let root = workspace_root(app)?;
    let program_path = validate_program(&root, program)?;
    let bps = if lines.is_empty() {
        Vec::new()
    } else {
        vec![FileBreakpoints {
            path: crate::fs_commands::resolve_existing(&root, program)?,
            lines: validate_lines(lines)?,
        }]
    };
    let node = crate::lsp::find_program("node")
        .ok_or("Node.js не найден. Установите Node.js 22 или новее")?;
    let adapter = adapter_path(app)?;
    stop(app);
    let sink: Sink = {
        let app = app.clone();
        Arc::new(move |v| {
            let _ = app.emit("dap-event", v);
        })
    };
    let session = spawn_session(&node, &adapter, &root, sink)?;
    *app.state::<DapState>().session.lock().unwrap() = Some(session.clone());
    if let Err(e) = run_handshake(&session, &program_path, &root, &[], stop_on_entry, &bps) {
        let s2 = session.clone();
        app.state::<DapState>().session.lock().unwrap().take();
        std::thread::spawn(move || s2.kill());
        return Err(e);
    }
    Ok(format!(
        "Отладка запущена: {program}{}. Дальше: debug_request со stackTrace/scopes/variables/evaluate, шаги next/stepIn/stepOut/pause, continue; debug_stop — остановить.",
        if bps.is_empty() { String::new() } else { format!(" (точек останова: {})", lines.len()) }
    ))
}

/// Одна DAP-команда текущей сессии (белый список — validate_request).
pub fn agent_debug_request(
    app: &AppHandle,
    command: &str,
    arguments: &Value,
) -> Result<String, String> {
    validate_request(command, arguments)?;
    let state = app.state::<DapState>();
    let session = current(&state)?;
    let result = session.request(command, arguments.clone(), REQUEST_TIMEOUT)?;
    serde_json::to_string_pretty(&result).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn frame_roundtrip() {
        let msg = json!({ "seq": 1, "type": "request", "command": "initialize", "arguments": { "name": "Привет" } });
        let bytes = encode_message(&msg);
        let text = String::from_utf8_lossy(&bytes);
        assert!(text.starts_with("Content-Length: "));
        let back = read_message(&mut Cursor::new(bytes)).unwrap().unwrap();
        assert_eq!(back, msg);
    }

    #[test]
    fn reads_two_messages_and_eof() {
        let mut data = encode_message(&json!({ "a": 1 }));
        data.extend(encode_message(&json!({ "b": 2 })));
        let mut c = Cursor::new(data);
        assert_eq!(read_message(&mut c).unwrap().unwrap()["a"], 1);
        assert_eq!(read_message(&mut c).unwrap().unwrap()["b"], 2);
        assert!(read_message(&mut c).unwrap().is_none());
    }

    #[test]
    fn header_is_case_insensitive_and_extra_headers_ignored() {
        let body = br#"{"ok":true}"#;
        let mut data =
            format!("content-type: x\r\ncontent-length: {}\r\n\r\n", body.len()).into_bytes();
        data.extend_from_slice(body);
        assert_eq!(
            read_message(&mut Cursor::new(data)).unwrap().unwrap()["ok"],
            true
        );
    }

    #[test]
    fn rejects_bad_frames() {
        assert!(
            read_message(&mut Cursor::new(b"X: 1\r\n\r\n{}".to_vec())).is_err(),
            "no Content-Length"
        );
        assert!(read_message(&mut Cursor::new(b"Content-Length: abc\r\n\r\n".to_vec())).is_err());
        let huge = format!("Content-Length: {}\r\n\r\n", MAX_MESSAGE_BYTES + 1);
        assert!(
            read_message(&mut Cursor::new(huge.into_bytes())).is_err(),
            "too big"
        );
        assert!(
            read_message(&mut Cursor::new(b"Content-Length: 5\r\n\r\nabc".to_vec())).is_err(),
            "truncated body"
        );
        assert!(
            read_message(&mut Cursor::new(b"Content-Length: 3\r\n\r\nabc".to_vec())).is_err(),
            "not json"
        );
        assert!(
            read_message(&mut Cursor::new(b"Content-Length: 5".to_vec())).is_err(),
            "cut header"
        );
    }

    fn temp_project(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("aide-dap-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        crate::strip_verbatim(dir.canonicalize().unwrap())
    }

    #[test]
    fn program_must_be_a_js_file_inside_the_project() {
        let root = temp_project("prog");
        std::fs::write(root.join("a.js"), "1").unwrap();
        std::fs::write(root.join("b.py"), "1").unwrap();
        std::fs::create_dir_all(root.join("sub")).unwrap();
        let outside = root
            .parent()
            .unwrap()
            .join(format!("aide-dap-outside-{}.js", std::process::id()));
        std::fs::write(&outside, "1").unwrap();

        assert!(validate_program(&root, "a.js").is_ok(), "relative file");
        assert!(
            validate_program(&root, &root.join("a.js").to_string_lossy()).is_ok(),
            "absolute file"
        );
        assert!(validate_program(&root, "b.py").is_err(), "not javascript");
        assert!(validate_program(&root, "sub").is_err(), "a directory");
        assert!(validate_program(&root, "missing.js").is_err(), "missing");
        assert!(validate_program(&root, "").is_err(), "empty");
        assert!(
            validate_program(&root, &outside.to_string_lossy()).is_err(),
            "outside, absolute"
        );
        let rel_out = format!("../{}", outside.file_name().unwrap().to_string_lossy());
        assert!(
            validate_program(&root, &rel_out).is_err(),
            "outside, via .."
        );
        let _ = std::fs::remove_file(&outside);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn breakpoint_files_are_checked_against_the_project() {
        let root = temp_project("bp");
        std::fs::write(root.join("a.js"), "1").unwrap();
        let ok = [BreakpointFile {
            path: "a.js".into(),
            lines: vec![3, 1, 3],
        }];
        let r = check_breakpoints(&root, &ok).unwrap();
        assert_eq!(r[0].lines, vec![1, 3], "sorted, deduplicated");
        let bad = [BreakpointFile {
            path: "../etc/passwd".into(),
            lines: vec![1],
        }];
        assert!(check_breakpoints(&root, &bad).is_err());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn lines_args_and_commands_are_validated() {
        assert!(validate_lines(&[0]).is_err());
        assert!(validate_lines(&[MAX_LINE + 1]).is_err());
        assert!(validate_lines(&vec![1; MAX_BREAKPOINTS_PER_FILE + 1]).is_err());
        assert_eq!(validate_lines(&[]).unwrap(), Vec::<u64>::new());
        assert!(validate_args(&vec!["x".to_string(); MAX_ARGS + 1]).is_err());
        assert!(validate_args(&["a\0b".to_string()]).is_err());
        assert!(validate_args(&["--flag".to_string()]).is_ok());
        assert!(validate_request("next", &json!({})).is_ok());
        assert!(
            validate_request("launch", &json!({})).is_err(),
            "launch only through dap_start"
        );
        assert!(validate_request("setBreakpoints", &json!({})).is_err());
        assert!(validate_request(
            "evaluate",
            &json!({ "expression": "1", "context": "hover" })
        )
        .is_ok());
        assert!(
            validate_request("evaluate", &json!({ "expression": "1", "context": "x" })).is_err()
        );
        assert!(validate_request("evaluate", &json!({ "context": "repl" })).is_err());
    }

    /// Сквозной тест с настоящим Node.js: точка останова, стек, переменные, hover, шаг, завершение.
    /// Пропускается, если Node.js 22+ не найден.
    #[test]
    fn debug_a_real_node_script() {
        let Some(node) = crate::lsp::find_program("node") else {
            eprintln!("node not found, skipping");
            return;
        };
        let ver = Command::new(&node)
            .arg("-p")
            .arg("process.versions.node.split('.')[0]")
            .output()
            .ok();
        let major: u32 = ver
            .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().parse().ok())
            .unwrap_or(0);
        if major < 22 {
            eprintln!("node < 22, skipping");
            return;
        }
        let root = temp_project("e2e");
        let script = root.join("app.js");
        std::fs::write(
            &script,
            "function add(a, b) {\n  const sum = a + b;\n  return sum;\n}\nconst obj = { x: 1, y: [1, 2] };\nconst r = add(2, 3);\nconsole.log('result', r);\n",
        )
        .unwrap();
        let adapter = root.join("node-adapter.js");
        std::fs::write(&adapter, ADAPTER_JS).unwrap();

        let events: Arc<Mutex<Vec<Value>>> = Arc::new(Mutex::new(Vec::new()));
        let sink: Sink = {
            let events = events.clone();
            Arc::new(move |v| events.lock().unwrap().push(v))
        };
        let s = spawn_session(&node, &adapter, &root, sink).unwrap();
        let bps = [FileBreakpoints {
            path: script.clone(),
            lines: vec![3],
        }];
        run_handshake(&s, &script, &root, &[], false, &bps).unwrap();

        let wait_event = |name: &str| -> Value {
            for _ in 0..200 {
                if let Some(e) = events.lock().unwrap().iter().find(|e| e["event"] == name) {
                    return e.clone();
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            panic!("no {name} event; got {:?}", events.lock().unwrap());
        };
        let stopped = wait_event("stopped");
        assert_eq!(stopped["body"]["reason"], "breakpoint");

        let st = s
            .request("stackTrace", json!({ "threadId": 1 }), REQUEST_TIMEOUT)
            .unwrap();
        let top = &st["stackFrames"][0];
        assert_eq!(top["name"], "add");
        assert_eq!(top["line"], 3);
        assert!(top["source"]["path"].as_str().unwrap().ends_with("app.js"));

        let sc = s
            .request("scopes", json!({ "frameId": top["id"] }), REQUEST_TIMEOUT)
            .unwrap();
        let local = sc["scopes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|x| x["name"].as_str().unwrap().starts_with("Local"))
            .unwrap();
        let vars = s
            .request(
                "variables",
                json!({ "variablesReference": local["variablesReference"] }),
                REQUEST_TIMEOUT,
            )
            .unwrap();
        let get = |n: &str| {
            vars["variables"]
                .as_array()
                .unwrap()
                .iter()
                .find(|v| v["name"] == n)
                .unwrap_or_else(|| panic!("no var {n}: {vars}"))
                .clone()
        };
        assert_eq!(get("a")["value"], "2");
        assert_eq!(get("b")["value"], "3");
        assert_eq!(get("sum")["value"], "5");

        let ev = s
            .request(
                "evaluate",
                json!({ "expression": "a * b", "context": "hover", "frameId": 0 }),
                REQUEST_TIMEOUT,
            )
            .unwrap();
        assert_eq!(ev["result"], "6");
        assert!(s
            .request(
                "evaluate",
                json!({ "expression": "nope.x", "context": "hover", "frameId": 0 }),
                REQUEST_TIMEOUT
            )
            .is_err());

        events.lock().unwrap().clear();
        s.request("next", json!({ "threadId": 1 }), REQUEST_TIMEOUT)
            .unwrap();
        let stepped = wait_event("stopped");
        assert_eq!(stepped["body"]["reason"], "step");
        let st = s
            .request("stackTrace", json!({ "threadId": 1 }), REQUEST_TIMEOUT)
            .unwrap();
        assert_eq!(
            st["stackFrames"][0]["line"], 7,
            "stepping over `return sum;` lands in the caller, on console.log"
        );

        events.lock().unwrap().clear();
        s.request("continue", json!({ "threadId": 1 }), REQUEST_TIMEOUT)
            .unwrap();
        wait_event("terminated");
        let out: String = events
            .lock()
            .unwrap()
            .iter()
            .filter(|e| e["event"] == "output")
            .map(|e| e["body"]["output"].as_str().unwrap_or("").to_string())
            .collect();
        assert!(
            out.contains("result 5"),
            "program output reaches the client: {out:?}"
        );
        s.kill();
        let _ = std::fs::remove_dir_all(&root);
    }
}
