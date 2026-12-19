//! Удалённое управление: открыть чат AIDE с телефона или другого компьютера.
//!
//! Устройство подключается к небольшому серверу AIDE: по локальной сети (адрес этого компьютера, plain http)
//! или через туннель Cloudflare. Подключение принимает человек у компьютера в системном окне; без этого сессию
//! не получить (см. `auth`). Сервер не выполняет
//! действий сам: сообщения и остановка передаются окну AIDE, а запросы разрешений агента отвечают на тот же
//! пути, что и кнопки в окне, поэтому режим разрешений остаётся таким, каким его выбрали на компьютере.
//!
//! Что видит удалённое устройство: переписку чата и ход работы агента. Чтение файлов проекта и терминал открываются
//! отдельными выключателями на компьютере (по умолчанию выключены): терминал даёт устройству выполнять любые команды.

mod auth;
mod files;
mod tunnel;

use std::convert::Infallible;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::extract::{DefaultBodyLimit, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::middleware::{self, Next};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Listener, Manager, State as TauriState};
use tokio::sync::{broadcast, oneshot};

use auth::{cookie_value, host_allowed_with_lan, Auth, PairError};

const COOKIE: &str = "aide_rc";
const MAX_SNAPSHOT_BYTES: usize = 2 * 1024 * 1024;
const MAX_TEXT_CHARS: usize = 8_000;
const FORWARDED: [&str; 8] = [
    "ai-chunk",
    "ai-thinking",
    "ai-tool",
    "ai-done",
    "ai-error",
    "ai-permission",
    "ai-question",
    "ai-retry",
];

const INDEX: &str = include_str!("web/index.html");
const SCRIPT: &str = include_str!("web/app.js");
const STYLE: &str = include_str!("web/app.css");

#[derive(Clone)]
struct Shared {
    app: AppHandle,
    auth: Arc<Mutex<Auth>>,
    port: u16,
    /// Фактический адрес этого компьютера в локальной сети (для телефона без туннеля).
    lan_host: Arc<Mutex<Option<String>>>,
    tunnel_host: Arc<Mutex<Option<String>>>,
    events: broadcast::Sender<String>,
    snapshot: Arc<Mutex<String>>,
    asking: Arc<AtomicBool>,
    /// Выключатели доступа, их меняют только на компьютере.
    files: Arc<AtomicBool>,
    terminal: Arc<AtomicBool>,
    /// Команда терминала одна за раз.
    running_command: Arc<AtomicBool>,
}

struct Running {
    shared: Shared,
    code: Arc<Mutex<Option<String>>>,
    shutdown: Option<oneshot::Sender<()>>,
    tunnel: tunnel::Tunnel,
    listeners: Vec<tauri::EventId>,
}

#[derive(Default)]
pub struct Remote(Mutex<Option<Running>>);

#[derive(Serialize)]
pub struct QrCodeData {
    size: usize,
    /// Строки по `size` символов: «1» тёмная клетка.
    rows: Vec<String>,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RemoteStatus {
    running: bool,
    tunnel: &'static str,
    local_url: Option<String>,
    remote_url: Option<String>,
    qr: Option<QrCodeData>,
    device: Option<String>,
    locked: bool,
    allow_files: bool,
    allow_terminal: bool,
}

fn qr_of(url: &str) -> Option<QrCodeData> {
    let code = qrcode::QrCode::new(url.as_bytes()).ok()?;
    let size = code.width();
    let colors = code.to_colors();
    let rows = colors
        .chunks(size)
        .map(|row| {
            row.iter()
                .map(|c| if *c == qrcode::Color::Dark { '1' } else { '0' })
                .collect()
        })
        .collect();
    Some(QrCodeData { size, rows })
}

/// Адрес этого компьютера в локальной сети, на который телефон в той же сети сможет подключиться.
/// UDP-сокет не отправляет пакетов наружу: connect к публичному адресу только выбирает исходящий интерфейс,
/// а его локальный адрес и нужен. Внешние/виртуальные адреса отсекаются, чтобы в QR не попал VPN или адаптер туннеля.
fn detect_lan_host() -> Option<String> {
    use std::net::UdpSocket;
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("8.8.8.8:80").ok()?;
    let ip = socket.local_addr().ok()?.ip();
    let std::net::IpAddr::V4(v4) = ip else {
        return None;
    };
    let [a, b, ..] = v4.octets();
    // В QR имеет смысл только адрес, достижимый из домашней/офисной сети.
    if v4.is_private() || v4.is_loopback() {
        return Some(v4.to_string());
    }
    if a == 100 && (64..=127).contains(&b) {
        return None; // CGNAT: с телефона в той же квартире такой адрес не откроется.
    }
    None
}

fn status_of(running: &Running) -> RemoteStatus {
    let code = running.code.lock().unwrap().clone();
    let tunnel_url = running.tunnel.url();
    let lan_host = running
        .shared
        .lan_host
        .lock()
        .unwrap()
        .clone()
        .unwrap_or_else(|| "127.0.0.1".into());
    let local_url = code
        .as_ref()
        .map(|c| format!("http://{lan_host}:{}/#{c}", running.shared.port));
    let remote_url = tunnel_url
        .as_ref()
        .zip(code.as_ref())
        .map(|(u, c)| format!("{u}/#{c}"));
    let auth = running.shared.auth.lock().unwrap();
    RemoteStatus {
        running: true,
        tunnel: running.tunnel.state(),
        qr: remote_url
            .as_deref()
            .or(local_url.as_deref())
            .and_then(qr_of),
        local_url,
        remote_url,
        device: auth.device().map(String::from),
        locked: auth.pairing_locked(),
        allow_files: running.shared.files.load(Ordering::SeqCst),
        allow_terminal: running.shared.terminal.load(Ordering::SeqCst),
    }
}

/* ───────────── Защита каждого запроса ───────────── */

fn forbidden(text: &'static str) -> Response {
    (StatusCode::FORBIDDEN, text).into_response()
}

fn harden(mut response: Response) -> Response {
    let h = response.headers_mut();
    for (k, v) in [
        ("content-security-policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"),
        ("x-content-type-options", "nosniff"),
        ("x-frame-options", "DENY"),
        ("referrer-policy", "no-referrer"),
        ("cache-control", "no-store"),
        ("permissions-policy", "camera=(), microphone=(), geolocation=()"),
    ] {
        h.insert(k, HeaderValue::from_static(v));
    }
    response
}

async fn guard(State(s): State<Shared>, req: Request, next: Next) -> Response {
    let headers = req.headers();
    let host = headers
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let tunnel_host = s.tunnel_host.lock().unwrap().clone();
    let lan_host = s.lan_host.lock().unwrap().clone();
    // Чужой хост: подмена DNS или прямое обращение по другому имени.
    if !host_allowed_with_lan(host, s.port, tunnel_host.as_deref(), lan_host.as_deref()) {
        return harden(forbidden("host"));
    }
    let path = req.uri().path().to_string();
    if path.starts_with("/api/") {
        // Запись только со своей страницы: свой заголовок (его не отправит чужая форма) и тот же Origin.
        if req.method() != axum::http::Method::GET {
            if headers.get("x-aide-remote").and_then(|v| v.to_str().ok()) != Some("1") {
                return harden(forbidden("header"));
            }
            if let Some(origin) = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok()) {
                let ours = origin
                    .strip_prefix("https://")
                    .or_else(|| origin.strip_prefix("http://"))
                    .unwrap_or("");
                if !ours.eq_ignore_ascii_case(host) {
                    return harden(forbidden("origin"));
                }
            }
        }
        if path != "/api/pair" {
            let token = headers
                .get(header::COOKIE)
                .and_then(|v| v.to_str().ok())
                .and_then(|c| cookie_value(c, COOKIE))
                .unwrap_or("");
            if !s.auth.lock().unwrap().check(token, Instant::now()) {
                return harden((StatusCode::UNAUTHORIZED, "login").into_response());
            }
        }
    }
    harden(next.run(req).await)
}

/* ───────────── Обработчики ───────────── */

fn page(body: &'static str, kind: &'static str) -> Response {
    ([(header::CONTENT_TYPE, kind)], body).into_response()
}

#[derive(Deserialize)]
struct PairBody {
    code: String,
}

fn clean_line(text: &str, max: usize) -> String {
    text.chars().filter(|c| !c.is_control()).take(max).collect()
}

/// Окно на компьютере: подтвердить или отклонить новое устройство. Страница не может его нажать.
async fn ask_computer(app: &AppHandle, device: String, extra: String) -> bool {
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
    let app = app.clone();
    let asked = tokio::task::spawn_blocking(move || {
        app.dialog()
            .message(format!("Устройство просит управлять AIDE удалённо:\n\n{device}\n\nОно сможет читать чат и отвечать на запросы агента.{extra}\n\nРазрешить?"))
            .title("AIDE: удалённое управление")
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom("Разрешить".into(), "Отклонить".into()))
            .blocking_show()
    });
    matches!(
        tokio::time::timeout(Duration::from_secs(120), asked).await,
        Ok(Ok(true))
    )
}

async fn pair(State(s): State<Shared>, headers: HeaderMap, Json(body): Json<PairBody>) -> Response {
    if body.code.len() > 200 {
        return (StatusCode::BAD_REQUEST, "code").into_response();
    }
    match s.auth.lock().unwrap().take_code(&body.code, Instant::now()) {
        Ok(()) => {}
        Err(PairError::Rejected) => return (StatusCode::FORBIDDEN, "rejected").into_response(),
        Err(PairError::Locked) => return (StatusCode::LOCKED, "locked").into_response(),
        Err(PairError::Slow) => return (StatusCode::TOO_MANY_REQUESTS, "slow").into_response(),
    }
    // Одно окно подтверждения за раз.
    if s.asking.swap(true, Ordering::SeqCst) {
        return (StatusCode::TOO_MANY_REQUESTS, "busy").into_response();
    }
    let text = |name: &str, max| {
        headers
            .get(name)
            .and_then(|v| v.to_str().ok())
            .map(|v| clean_line(v, max))
            .unwrap_or_default()
    };
    let device = format!(
        "{}\nадрес: {}",
        text("user-agent", 100),
        text("cf-connecting-ip", 45)
    );
    let mut extra = String::new();
    if s.files.load(Ordering::SeqCst) {
        extra.push_str("\nЧтение файлов проекта разрешено.");
    }
    if s.terminal.load(Ordering::SeqCst) {
        extra.push_str(
            "\nТЕРМИНАЛ ВКЛЮЧЁН: устройство сможет выполнять любые команды на этом компьютере.",
        );
    }
    let approved = ask_computer(&s.app, device.clone(), extra).await;
    s.asking.store(false, Ordering::SeqCst);
    if !approved {
        return (StatusCode::FORBIDDEN, "denied").into_response();
    }
    let Ok(token) = s
        .auth
        .lock()
        .unwrap()
        .grant(&device.replace('\n', " · "), Instant::now())
    else {
        return (StatusCode::INTERNAL_SERVER_ERROR, "token").into_response();
    };
    // Туннель идёт по https — cookie защищена. Локальный адрес идёт по plain http,
    // и браузер/приложение такой cookie не примет: для него Secure нельзя ставить.
    let secure = if s.tunnel_host.lock().unwrap().is_some() {
        "; Secure"
    } else {
        ""
    };
    let cookie = format!(
        "{COOKIE}={token}; HttpOnly{secure}; SameSite=Strict; Path=/; Max-Age={}",
        auth::SESSION_MAX.as_secs()
    );
    ([(header::SET_COOKIE, cookie)], "ok").into_response()
}

async fn state(State(s): State<Shared>) -> Response {
    let snapshot = s.snapshot.lock().unwrap().clone();
    (
        [(header::CONTENT_TYPE, "application/json")],
        if snapshot.is_empty() {
            "{}".to_string()
        } else {
            snapshot
        },
    )
        .into_response()
}

async fn events(State(s): State<Shared>, headers: HeaderMap) -> Response {
    let token = headers
        .get(header::COOKIE)
        .and_then(|v| v.to_str().ok())
        .and_then(|c| cookie_value(c, COOKIE))
        .unwrap_or("")
        .to_string();
    let rx = s.events.subscribe();
    let tick = tokio::time::interval(Duration::from_secs(15));
    let stream = futures_util::stream::unfold(
        (rx, tick, s.auth.clone(), token),
        |(mut rx, mut tick, auth, token)| async move {
            loop {
                tokio::select! {
                    message = rx.recv() => match message {
                        Ok(m) => return Some((Ok::<_, Infallible>(Event::default().data(m)), (rx, tick, auth, token))),
                        Err(broadcast::error::RecvError::Lagged(_)) => continue,
                        Err(_) => return None,
                    },
                    _ = tick.tick() => {
                        // Отозванная или просроченная сессия закрывает и открытый поток.
                        if !auth.lock().unwrap().check(&token, Instant::now()) {
                            return None;
                        }
                    }
                }
            }
        },
    );
    Sse::new(stream)
        .keep_alive(KeepAlive::default())
        .into_response()
}

#[derive(Deserialize)]
struct SendBody {
    text: String,
}

async fn send(State(s): State<Shared>, Json(body): Json<SendBody>) -> Response {
    let text = body.text.trim();
    if text.is_empty() || text.chars().count() > MAX_TEXT_CHARS {
        return (StatusCode::BAD_REQUEST, "text").into_response();
    }
    let _ = s.app.emit("remote-send", json!({ "text": text }));
    StatusCode::ACCEPTED.into_response()
}

async fn stop(State(s): State<Shared>) -> Response {
    let _ = s.app.emit("remote-stop", json!({}));
    StatusCode::ACCEPTED.into_response()
}

/* ───────────── Чаты, проекты и разделы ───────────── */

/// Разделы окна на компьютере. Устройство просит только из этих списков; окно проверяет ещё раз.
const SECTION_MODES: [&str; 3] = ["ide", "design", "vibe"];
const SECTION_PANELS: [&str; 5] = ["explorer", "search", "git", "snippets", "settings"];
const SECTION_TABS: [&str; 4] = ["chat", "context", "kins", "browser"];
const MAX_ROOT_CHARS: usize = 1024;

#[derive(Deserialize)]
struct ChatBody {
    action: String,
    #[serde(default)]
    id: String,
}

async fn chat(State(s): State<Shared>, Json(body): Json<ChatBody>) -> Response {
    let action = body.action.as_str();
    if !matches!(action, "new" | "open" | "delete") {
        return (StatusCode::BAD_REQUEST, "action").into_response();
    }
    // Открыть и удалить можно только чат с нормальным id; новый чат id не несёт.
    if action != "new" && !valid_id(&body.id) {
        return (StatusCode::BAD_REQUEST, "id").into_response();
    }
    let _ = s
        .app
        .emit("remote-chat", json!({ "action": action, "id": body.id }));
    StatusCode::ACCEPTED.into_response()
}

#[derive(Deserialize)]
struct ProjectBody {
    root: String,
}

async fn project(State(s): State<Shared>, Json(body): Json<ProjectBody>) -> Response {
    let root = body.root.trim();
    // Сам по себе путь ничего не разрешает: окно откроет только папку из списка недавних.
    if root.is_empty()
        || root.chars().count() > MAX_ROOT_CHARS
        || root.chars().any(char::is_control)
    {
        return (StatusCode::BAD_REQUEST, "root").into_response();
    }
    let _ = s.app.emit("remote-project", json!({ "root": root }));
    StatusCode::ACCEPTED.into_response()
}

#[derive(Deserialize)]
struct SectionBody {
    #[serde(default)]
    mode: Option<String>,
    #[serde(default)]
    panel: Option<String>,
    #[serde(default)]
    right_tab: Option<String>,
    #[serde(default)]
    terminal: Option<bool>,
}

async fn section(State(s): State<Shared>, Json(body): Json<SectionBody>) -> Response {
    let mut patch = serde_json::Map::new();
    if let Some(mode) = body.mode {
        if !SECTION_MODES.contains(&mode.as_str()) {
            return (StatusCode::BAD_REQUEST, "mode").into_response();
        }
        patch.insert("mode".into(), json!(mode));
    }
    if let Some(panel) = body.panel {
        if !SECTION_PANELS.contains(&panel.as_str()) {
            return (StatusCode::BAD_REQUEST, "panel").into_response();
        }
        patch.insert("panel".into(), json!(panel));
    }
    if let Some(tab) = body.right_tab {
        if !SECTION_TABS.contains(&tab.as_str()) {
            return (StatusCode::BAD_REQUEST, "right_tab").into_response();
        }
        patch.insert("right_tab".into(), json!(tab));
    }
    if let Some(on) = body.terminal {
        patch.insert("terminal".into(), json!(on));
    }
    if patch.is_empty() {
        return (StatusCode::BAD_REQUEST, "empty").into_response();
    }
    let _ = s.app.emit("remote-section", Value::Object(patch));
    StatusCode::ACCEPTED.into_response()
}

#[derive(Deserialize)]
struct PermissionBody {
    request_id: String,
    allow: bool,
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 80
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

async fn permission(State(s): State<Shared>, Json(body): Json<PermissionBody>) -> Response {
    if !valid_id(&body.request_id) {
        return (StatusCode::BAD_REQUEST, "id").into_response();
    }
    let _ = crate::terminal::respond_permission(
        s.app.state(),
        body.request_id.clone(),
        body.allow,
        None,
    );
    // Окно на компьютере убирает свою карточку.
    let _ = s
        .app
        .emit("remote-resolved", json!({ "requestId": body.request_id }));
    StatusCode::ACCEPTED.into_response()
}

#[derive(Deserialize)]
struct AnswerBody {
    request_id: String,
    answers: Vec<crate::agent_service::QuestionAnswer>,
}

async fn answer(State(s): State<Shared>, Json(body): Json<AnswerBody>) -> Response {
    if !valid_id(&body.request_id) {
        return (StatusCode::BAD_REQUEST, "id").into_response();
    }
    if crate::terminal::respond_question(s.app.state(), body.request_id.clone(), body.answers)
        .is_err()
    {
        return (StatusCode::BAD_REQUEST, "answers").into_response();
    }
    let _ = s
        .app
        .emit("remote-resolved", json!({ "requestId": body.request_id }));
    StatusCode::ACCEPTED.into_response()
}

async fn access(State(s): State<Shared>) -> Json<Value> {
    Json(
        json!({ "files": s.files.load(Ordering::SeqCst), "terminal": s.terminal.load(Ordering::SeqCst) }),
    )
}

#[derive(Deserialize)]
struct PathQuery {
    #[serde(default)]
    path: String,
}

#[allow(clippy::result_large_err)]
fn open_root(s: &Shared) -> Result<std::path::PathBuf, Response> {
    if !s.files.load(Ordering::SeqCst) {
        return Err(forbidden("files are off"));
    }
    crate::fs_commands::workspace_root(&s.app.state::<crate::WorkspaceRoot>())
        .map_err(|_| (StatusCode::NOT_FOUND, "no project").into_response())
}

async fn list_files(
    State(s): State<Shared>,
    axum::extract::Query(q): axum::extract::Query<PathQuery>,
) -> Response {
    let root = match open_root(&s) {
        Ok(r) => r,
        Err(e) => return e,
    };
    match tokio::task::spawn_blocking(move || files::list(&root, &q.path)).await {
        Ok(Ok(v)) => Json(v).into_response(),
        _ => (StatusCode::BAD_REQUEST, "path").into_response(),
    }
}

async fn read_file(
    State(s): State<Shared>,
    axum::extract::Query(q): axum::extract::Query<PathQuery>,
) -> Response {
    let root = match open_root(&s) {
        Ok(r) => r,
        Err(e) => return e,
    };
    match tokio::task::spawn_blocking(move || files::read(&root, &q.path)).await {
        Ok(Ok(text)) => {
            ([(header::CONTENT_TYPE, "text/plain; charset=utf-8")], text).into_response()
        }
        Ok(Err(why)) => (StatusCode::UNPROCESSABLE_ENTITY, why).into_response(),
        Err(_) => (StatusCode::INTERNAL_SERVER_ERROR, "read").into_response(),
    }
}

#[derive(Deserialize)]
struct RunBody {
    command: String,
}

async fn run_command(State(s): State<Shared>, Json(body): Json<RunBody>) -> Response {
    if !s.terminal.load(Ordering::SeqCst) {
        return forbidden("terminal is off");
    }
    let command = body.command.trim().to_string();
    if command.is_empty() || command.chars().count() > 2000 || command.chars().any(|c| c == '\0') {
        return (StatusCode::BAD_REQUEST, "command").into_response();
    }
    if s.running_command.swap(true, Ordering::SeqCst) {
        return (StatusCode::TOO_MANY_REQUESTS, "busy").into_response();
    }
    let Ok(root) = crate::fs_commands::workspace_root(&s.app.state::<crate::WorkspaceRoot>())
    else {
        s.running_command.store(false, Ordering::SeqCst);
        return (StatusCode::NOT_FOUND, "no project").into_response();
    };
    // Каждая удалённая команда видна в терминале на компьютере.
    let _ = s.app.emit(
        "terminal-output",
        crate::terminal::terminal_output_payload(&format!("> {command}  [удалённо]\n"), false),
    );
    let shown = command.clone();
    let result =
        tokio::task::spawn_blocking(move || crate::terminal::run_shell_command(&root, &shown, 60))
            .await;
    s.running_command.store(false, Ordering::SeqCst);
    let output = match result {
        Ok(Ok(text)) => text,
        Ok(Err(e)) => e,
        Err(_) => "команда завершилась аварийно".to_string(),
    };
    let _ = s.app.emit(
        "terminal-output",
        crate::terminal::terminal_output_payload(&output, false),
    );
    (
        [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
        files::clip(&output),
    )
        .into_response()
}

async fn logout(State(s): State<Shared>) -> Response {
    s.auth.lock().unwrap().revoke();
    // Сброс cookie должен совпадать с установкой: у туннеля с Secure, у локального адреса без.
    let secure = if s.tunnel_host.lock().unwrap().is_some() {
        "; Secure"
    } else {
        ""
    };
    let clear = format!("{COOKIE}=; HttpOnly{secure}; SameSite=Strict; Path=/; Max-Age=0");
    ([(header::SET_COOKIE, clear)], "bye").into_response()
}

fn router(shared: Shared) -> Router {
    Router::new()
        .route(
            "/",
            get(|| async { page(INDEX, "text/html; charset=utf-8") }),
        )
        .route(
            "/app.js",
            get(|| async { page(SCRIPT, "text/javascript; charset=utf-8") }),
        )
        .route(
            "/app.css",
            get(|| async { page(STYLE, "text/css; charset=utf-8") }),
        )
        .route("/api/pair", post(pair))
        .route("/api/state", get(state))
        .route("/api/events", get(events))
        .route("/api/send", post(send))
        .route("/api/stop", post(stop))
        .route("/api/chat", post(chat))
        .route("/api/project", post(project))
        .route("/api/section", post(section))
        .route("/api/permission", post(permission))
        .route("/api/answer", post(answer))
        .route("/api/logout", post(logout))
        .route("/api/access", get(access))
        .route("/api/files", get(list_files))
        .route("/api/file", get(read_file))
        .route("/api/run", post(run_command))
        .layer(DefaultBodyLimit::max(64 * 1024))
        .layer(middleware::from_fn_with_state(shared.clone(), guard))
        .with_state(shared)
}

/* ───────────── Команды для окна AIDE ───────────── */

#[tauri::command]
pub async fn remote_start(
    app: AppHandle,
    remote: TauriState<'_, Remote>,
) -> Result<RemoteStatus, String> {
    {
        let mut guard = remote.0.lock().unwrap();
        if let Some(running) = guard.as_mut() {
            // Сервер уже включён, но туннель в прошлый раз не поднялся (cloudflared не нашёлся
            // или ещё не успел получить адрес): повторяем попытку, а не показываем старый статус.
            // Программу могли установить уже при работающем AIDE — новый запуск её найдёт.
            if running.tunnel.needs_retry() {
                let port = running.shared.port;
                let host = running.shared.tunnel_host.clone();
                running.tunnel.stop();
                running.tunnel = tunnel::Tunnel::start(port, host);
            }
            return Ok(status_of(running));
        }
    }
    let listener = tokio::net::TcpListener::bind(("0.0.0.0", 0))
        .await
        .map_err(|e| format!("Не удалось запустить сервер: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let (events, _) = broadcast::channel::<String>(256);
    let mut auth = Auth::new();
    let code = auth.issue_code(Instant::now())?;
    let shared = Shared {
        app: app.clone(),
        auth: Arc::new(Mutex::new(auth)),
        port,
        lan_host: Arc::new(Mutex::new(detect_lan_host())),
        tunnel_host: Arc::new(Mutex::new(None)),
        events: events.clone(),
        snapshot: Arc::new(Mutex::new(String::new())),
        asking: Arc::new(AtomicBool::new(false)),
        files: Arc::new(AtomicBool::new(false)),
        terminal: Arc::new(AtomicBool::new(false)),
        running_command: Arc::new(AtomicBool::new(false)),
    };
    let (stop_tx, stop_rx) = oneshot::channel::<()>();
    let served = router(shared.clone());
    tauri::async_runtime::spawn(async move {
        let _ = axum::serve(listener, served)
            .with_graceful_shutdown(async {
                let _ = stop_rx.await;
            })
            .await;
    });

    // События агента идут на удалённый экран. Их приносит окно AIDE: Rust только пересылает.
    let listeners = FORWARDED
        .iter()
        .map(|name| {
            let tx = events.clone();
            let name = *name;
            app.listen(name, move |event| {
                if let Ok(payload) = serde_json::from_str::<Value>(event.payload()) {
                    let _ = tx.send(json!({ "t": name, "d": payload }).to_string());
                }
            })
        })
        .collect();

    let tunnel = tunnel::Tunnel::start(port, shared.tunnel_host.clone());
    let running = Running {
        shared,
        code: Arc::new(Mutex::new(Some(code))),
        shutdown: Some(stop_tx),
        tunnel,
        listeners,
    };
    let status = status_of(&running);
    *remote.0.lock().unwrap() = Some(running);
    Ok(status)
}

fn stop_running(app: &AppHandle, mut running: Running) {
    running.shared.auth.lock().unwrap().revoke();
    for id in running.listeners.drain(..) {
        app.unlisten(id);
    }
    if let Some(tx) = running.shutdown.take() {
        let _ = tx.send(());
    }
    running.tunnel.stop();
}

#[tauri::command]
pub fn remote_stop(app: AppHandle, remote: TauriState<Remote>) {
    if let Some(running) = remote.0.lock().unwrap().take() {
        stop_running(&app, running);
    }
}

/// Выключает всё при выходе из AIDE.
pub fn shutdown(app: &AppHandle) {
    if let Some(running) = app.state::<Remote>().0.lock().unwrap().take() {
        stop_running(app, running);
    }
}

#[tauri::command]
pub fn remote_status(remote: TauriState<Remote>) -> RemoteStatus {
    remote
        .0
        .lock()
        .unwrap()
        .as_ref()
        .map(status_of)
        .unwrap_or_default()
}

/// Новый одноразовый код (старый перестаёт работать, блокировка после неудачных попыток снимается).
#[tauri::command]
pub fn remote_new_code(remote: TauriState<Remote>) -> Result<RemoteStatus, String> {
    let guard = remote.0.lock().unwrap();
    let running = guard.as_ref().ok_or("Удалённое управление выключено")?;
    let code = running
        .shared
        .auth
        .lock()
        .unwrap()
        .issue_code(Instant::now())?;
    *running.code.lock().unwrap() = Some(code);
    Ok(status_of(running))
}

/// Выключатели доступа к файлам и терминалу. Действуют сразу, в том числе для уже подключённого устройства.
#[tauri::command]
pub fn remote_set_access(
    remote: TauriState<Remote>,
    files: bool,
    terminal: bool,
) -> Result<RemoteStatus, String> {
    let guard = remote.0.lock().unwrap();
    let running = guard.as_ref().ok_or("Удалённое управление выключено")?;
    running.shared.files.store(files, Ordering::SeqCst);
    running.shared.terminal.store(terminal, Ordering::SeqCst);
    Ok(status_of(running))
}

#[tauri::command]
pub fn remote_disconnect(remote: TauriState<Remote>) {
    if let Some(running) = remote.0.lock().unwrap().as_ref() {
        running.shared.auth.lock().unwrap().revoke();
    }
}

/// Окно присылает снимок чата для удалённого экрана. Хранится только в памяти и только пока включено.
#[tauri::command]
pub fn remote_push_state(remote: TauriState<Remote>, snapshot: String) -> Result<(), String> {
    if snapshot.len() > MAX_SNAPSHOT_BYTES
        || serde_json::from_str::<Value>(&snapshot)
            .map(|v| !v.is_object())
            .unwrap_or(true)
    {
        return Err("Некорректный снимок чата".into());
    }
    if let Some(running) = remote.0.lock().unwrap().as_ref() {
        *running.shared.snapshot.lock().unwrap() = snapshot;
    }
    Ok(())
}
