//! Puter по модели User Pays: пользователь входит в свой аккаунт Puter, расход списывается с него.
//!
//! Это не OpenAI-совместимый провайдер: OpenAI-адрес Puter требует платного тарифа, а всем аккаунтам доступен
//! Drivers API (`POST /drivers/call`, интерфейс `puter-chat-completion`, поток NDJSON). Формат сверен с открытым
//! исходным кодом Puter (github.com/HeyPuter/puter: puter-js/src/lib/networkUtils.js, init.cjs,
//! backend/drivers/ai/interfaces/chat/utils/Streaming.js).
//!
//! Вход — тот же, что у официального `getAuthToken()` для Node.js: в браузере открывается puter.com, а токен
//! возвращается на одноразовый локальный адрес 127.0.0.1 с проверкой случайного `state`. Токен хранится только в
//! хранилище учётных данных, отправляется только на `ORIGIN` (константа, адрес из webview не используется) и не
//! попадает в интерфейс, журналы и тексты ошибок.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;

use base64::Engine;
use futures_util::StreamExt;
use serde::Serialize;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use crate::ai_service::{self, SendCancellable, Usage};

pub(crate) const KIND: &str = "puter";
pub(crate) const PROVIDER_ID: &str = "puter";
pub(crate) const ORIGIN: &str = "https://api.puter.com";
const GUI_ORIGIN: &str = "https://puter.com";
const LOGIN_TIMEOUT: Duration = Duration::from_secs(180);
const MAX_LINE_BYTES: usize = 8 * 1024 * 1024;

/// Номер текущей попытки входа: новая попытка или «Отмена» прекращают прежнюю.
static LOGIN_ATTEMPT: AtomicU64 = AtomicU64::new(0);

/* ───────────── Токен ───────────── */

pub(crate) fn token() -> Result<String, String> {
    ai_service::api_key(PROVIDER_ID, ORIGIN).map_err(|_| {
        "Вы не вошли в Puter: откройте Настройки → Агент и нажмите «Войти в Puter»".into()
    })
}

fn client() -> Result<reqwest::Client, String> {
    // Без перенаправлений: токен не должен уйти на другой адрес.
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())
}

fn valid_model(model: &str) -> Result<&str, String> {
    let model = model.trim();
    if model.is_empty() {
        return Err("Не указана модель Puter: выберите или впишите её в Настройках → Агент".into());
    }
    if model.len() > 256 || model.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("Некорректное имя модели Puter".into());
    }
    Ok(model)
}

/* ───────────── Ошибки ───────────── */

/// Понятный текст по коду ответа. Тексты сервера не пересказываются: в них могут быть подробности запроса.
/// Номер статуса в тексте нужен общим правилам повторов (`ai_service::retryable`).
fn explain(status: u16, code: &str) -> String {
    if status == 401 || code == "token_auth_failed" {
        return "Puter (401): вход устарел. Выйдите и войдите в Puter заново в Настройках → Агент"
            .into();
    }
    if status == 402 || matches!(code, "insufficient_funds" | "subscription_required") {
        return "Puter: не хватает средств или лимита вашего аккаунта. Расход идёт с вашего аккаунта Puter: проверьте баланс или тариф на puter.com".into();
    }
    if status == 429 || matches!(code, "too_many_requests" | "upstream_rate_limited") {
        return "Puter (429): слишком много запросов. Подождите и повторите".into();
    }
    let safe: String = code
        .chars()
        .filter(|c| c.is_ascii_lowercase() || *c == '_')
        .take(60)
        .collect();
    match (status, safe.is_empty()) {
        (0, true) => "Puter: поток ответа прерван ошибкой".into(),
        (0, false) => format!("Puter: ошибка {safe}"),
        (_, true) => format!("Puter вернул ошибку {status}"),
        (_, false) => format!("Puter вернул ошибку {status} ({safe})"),
    }
}

/// Тело ошибки: `{code}`, `{error: {code}}` или `{success: false, error: …}`.
fn error_code(body: &Value) -> &str {
    body["code"]
        .as_str()
        .or_else(|| body["error"]["code"].as_str())
        .unwrap_or("")
}

/* ───────────── Поток ответа ───────────── */

#[derive(Debug, PartialEq)]
pub(crate) enum Event {
    Text(String),
    Thinking(String),
    Tool {
        id: String,
        name: String,
        input: Value,
        extra: Value,
    },
    /// Последняя строка полного ответа.
    Done(UsageNumbers),
    Failed(String),
    Other,
}

#[derive(Debug, PartialEq, Default, Clone, Copy)]
pub(crate) struct UsageNumbers {
    pub input: u64,
    pub output: u64,
    pub cached: u64,
}

fn usage_of(line: &Value) -> UsageNumbers {
    let num = |v: &Value, keys: &[&str]| keys.iter().find_map(|k| v[*k].as_u64()).unwrap_or(0);
    let details = &line["usageDetails"];
    if details.is_object() {
        let cached = num(details, &["cacheReadTokens"]);
        let written = num(details, &["cacheWrite5mTokens"]) + num(details, &["cacheWrite1hTokens"]);
        return UsageNumbers {
            input: num(details, &["inputTokens"]) + cached + written,
            output: num(details, &["outputTokens"]),
            cached,
        };
    }
    // Без usageDetails — поля конкретного поставщика модели.
    let u = &line["usage"];
    UsageNumbers {
        input: num(u, &["prompt_tokens", "input_tokens"]),
        output: num(u, &["completion_tokens", "output_tokens"]),
        cached: num(u, &["cached_tokens", "cache_read_input_tokens"]),
    }
}

pub(crate) fn parse_line(line: &str) -> Event {
    let Ok(v) = serde_json::from_str::<Value>(line.trim()) else {
        return Event::Other;
    };
    let text = |key: &str| v[key].as_str().unwrap_or("").to_string();
    match v["type"].as_str() {
        Some("text") => Event::Text(text("text")),
        Some("reasoning") => Event::Thinking(text("reasoning")),
        Some("tool_use") => Event::Tool {
            id: text("id"),
            name: text("name"),
            input: v["input"].clone(),
            extra: v["extra_content"].clone(),
        },
        Some("usage") => Event::Done(usage_of(&v)),
        Some("error") => Event::Failed(explain(0, error_code(&v))),
        _ if v["success"] == json!(false) => Event::Failed(explain(0, error_code(&v))),
        _ => Event::Other,
    }
}

/// Тело запроса. `tools` — в формате OpenAI (`{type: "function", function: {…}}`).
pub(crate) fn request_body(
    model: &str,
    messages: Vec<Value>,
    tools: Option<Value>,
) -> Result<Value, String> {
    let mut args = json!({ "model": valid_model(model)?, "messages": messages, "stream": true });
    if let Some(tools) = tools.filter(|t| t.as_array().is_some_and(|a| !a.is_empty())) {
        args["tools"] = tools;
    }
    Ok(
        json!({ "interface": "puter-chat-completion", "driver": "ai-chat", "method": "complete", "args": args }),
    )
}

/// Отправляет запрос и отдаёт события по мере прихода. Ответ считается полным только со строкой `usage`.
pub(crate) async fn stream(
    token: &str,
    body: &Value,
    cancel: &AtomicBool,
    mut on_event: impl FnMut(Event) -> Result<(), String>,
) -> Result<Usage, String> {
    let resp = client()?
        .post(format!("{ORIGIN}/drivers/call"))
        .bearer_auth(token)
        // Так отправляет официальный SDK.
        .header("Content-Type", "text/plain;actually=json")
        .body(body.to_string())
        .send_c(cancel)
        .await
        .map_err(|e| {
            if e == "canceled" {
                e
            } else {
                "Puter: нет соединения с api.puter.com (network)".to_string()
            }
        })?;
    let status = resp.status().as_u16();
    let ndjson = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|t| t.contains("ndjson"));
    if status != 200 || !ndjson {
        let body: Value = resp.json().await.unwrap_or(Value::Null);
        return Err(explain(status, error_code(&body)));
    }

    let mut stream = resp.bytes_stream();
    let mut buf: Vec<u8> = Vec::new();
    loop {
        let chunk = ai_service::next_or_cancel(&mut stream, cancel).await?;
        let ended = chunk.is_none();
        if let Some(c) = chunk {
            buf.extend_from_slice(&c);
        } else {
            buf.push(b'\n');
        }
        for line in ai_service::split_sse_lines(&mut buf) {
            match parse_line(&line) {
                Event::Done(u) => {
                    return Ok(Usage {
                        input: u.input,
                        output: u.output,
                        cached: u.cached,
                    })
                }
                Event::Failed(message) => return Err(message),
                event => on_event(event)?,
            }
        }
        if buf.len() > MAX_LINE_BYTES {
            return Err("Puter: слишком большой ответ".into());
        }
        if ended {
            return Err("incomplete provider stream".into());
        }
    }
}

/* ───────────── Вход ───────────── */

/// Разбирает строку запроса обратного вызова. Принимается только `GET /` с одним верным `state` и одним токеном.
pub(crate) fn token_from_callback(request_line: &str, state: &str) -> Option<String> {
    let mut parts = request_line.split_whitespace();
    if parts.next() != Some("GET") {
        return None;
    }
    let url = url::Url::parse("http://127.0.0.1/")
        .ok()?
        .join(parts.next()?)
        .ok()?;
    if url.path() != "/" || url.host_str() != Some("127.0.0.1") {
        return None;
    }
    let all = |key: &str| {
        url.query_pairs()
            .filter(|(k, _)| k == key)
            .map(|(_, v)| v.into_owned())
            .collect::<Vec<_>>()
    };
    let (states, tokens) = (all("state"), all("token"));
    if states.len() != 1 || states[0] != state || tokens.len() != 1 {
        return None;
    }
    let token = tokens.into_iter().next()?;
    (!token.is_empty()
        && token.len() <= 4096
        && token.chars().all(|c| c.is_ascii_graphic())
        && !token.starts_with('$'))
    .then_some(token)
}

pub(crate) fn sign_in_url(port: u16, state: &str) -> Result<String, String> {
    let mut callback =
        url::Url::parse(&format!("http://127.0.0.1:{port}/")).map_err(|e| e.to_string())?;
    callback.query_pairs_mut().append_pair("state", state);
    let mut sign_in = url::Url::parse(GUI_ORIGIN).map_err(|e| e.to_string())?;
    sign_in
        .query_pairs_mut()
        .append_pair("action", "authme")
        .append_pair("redirectURL", callback.as_str());
    Ok(sign_in.into())
}

/// Открывает адрес в браузере по умолчанию, без командной оболочки.
fn open_browser(url: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows::core::{w, PCWSTR};
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        let wide: Vec<u16> = url.encode_utf16().chain(std::iter::once(0)).collect();
        let r = unsafe {
            ShellExecuteW(
                None,
                w!("open"),
                PCWSTR(wide.as_ptr()),
                PCWSTR::null(),
                PCWSTR::null(),
                SW_SHOWNORMAL,
            )
        };
        if r.0 as usize <= 32 {
            return Err("Не удалось открыть браузер".into());
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let program = if cfg!(target_os = "macos") {
            "open"
        } else {
            "xdg-open"
        };
        std::process::Command::new(program)
            .arg(url)
            .spawn()
            .map(|_| ())
            .map_err(|_| "Не удалось открыть браузер".to_string())
    }
}

async fn wait_for_token(
    listener: tokio::net::TcpListener,
    state: &str,
    attempt: u64,
) -> Result<String, String> {
    let deadline = tokio::time::Instant::now() + LOGIN_TIMEOUT;
    loop {
        if LOGIN_ATTEMPT.load(Ordering::SeqCst) != attempt {
            return Err("Вход отменён".into());
        }
        if tokio::time::Instant::now() >= deadline {
            return Err("Время входа истекло: нажмите «Войти в Puter» ещё раз".into());
        }
        let Ok(accepted) =
            tokio::time::timeout(Duration::from_millis(200), listener.accept()).await
        else {
            continue;
        };
        let Ok((mut socket, _)) = accepted else {
            continue;
        };
        let mut buf = vec![0u8; 8192];
        let mut len = 0;
        // Нужна только первая строка запроса.
        while len < buf.len() && !buf[..len].contains(&b'\n') {
            match tokio::time::timeout(Duration::from_secs(5), socket.read(&mut buf[len..])).await {
                Ok(Ok(n)) if n > 0 => len += n,
                _ => break,
            }
        }
        let head = String::from_utf8_lossy(&buf[..len]);
        let found = token_from_callback(head.lines().next().unwrap_or(""), state);
        let (status, page) = if found.is_some() {
            ("200 OK", "<!doctype html><meta charset=utf-8><title>AIDE</title><p>Вход выполнен. Вернитесь в AIDE, эту вкладку можно закрыть.")
        } else {
            (
                "400 Bad Request",
                "<!doctype html><meta charset=utf-8><title>AIDE</title><p>Неверный запрос.",
            )
        };
        let response = format!(
            "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nContent-Security-Policy: default-src 'none'\r\nConnection: close\r\n\r\n{page}",
            page.len()
        );
        let _ = socket.write_all(response.as_bytes()).await;
        let _ = socket.shutdown().await;
        if let Some(token) = found {
            return Ok(token);
        }
    }
}

#[tauri::command]
pub async fn puter_login() -> Result<(), String> {
    let attempt = LOGIN_ATTEMPT.fetch_add(1, Ordering::SeqCst) + 1;
    let mut random = [0u8; 32];
    getrandom::fill(&mut random).map_err(|_| "Не удалось получить случайное число".to_string())?;
    let state = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(random);
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|e| format!("Не удалось начать вход: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    open_browser(&sign_in_url(port, &state)?)?;
    let token = wait_for_token(listener, &state, attempt).await?;
    ai_service::store_bound_key(PROVIDER_ID, &token, ORIGIN)
}

#[tauri::command]
pub fn puter_login_cancel() {
    LOGIN_ATTEMPT.fetch_add(1, Ordering::SeqCst);
}

#[tauri::command]
pub fn puter_logout() -> Result<(), String> {
    puter_login_cancel();
    ai_service::delete_api_key(PROVIDER_ID.into())
}

#[derive(Serialize, Default)]
pub struct PuterStatus {
    signed_in: bool,
    username: Option<String>,
    email: Option<String>,
    error: Option<String>,
}

#[tauri::command]
pub async fn puter_status() -> Result<PuterStatus, String> {
    let Ok(token) = token() else {
        return Ok(PuterStatus::default());
    };
    let mut status = PuterStatus {
        signed_in: true,
        ..Default::default()
    };
    match client()?
        .get(format!("{ORIGIN}/whoami"))
        .bearer_auth(token)
        .timeout(Duration::from_secs(20))
        .send()
        .await
    {
        Ok(resp) if resp.status().is_success() => {
            let body: Value = resp.json().await.unwrap_or(Value::Null);
            let field = |k: &str| {
                body[k]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .map(|s| s.chars().take(200).collect::<String>())
            };
            status.username = field("username");
            status.email = field("email");
        }
        Ok(resp) => status.error = Some(explain(resp.status().as_u16(), "")),
        Err(_) => status.error = Some("Нет соединения с api.puter.com".into()),
    }
    Ok(status)
}

/// Список моделей открыт без входа; токен не отправляется.
pub(crate) async fn list_models() -> Result<Vec<String>, String> {
    let resp = client()?
        .get(format!("{ORIGIN}/puterai/chat/models"))
        .timeout(Duration::from_secs(20))
        .send()
        .await
        .map_err(|_| "Puter: нет соединения с api.puter.com".to_string())?;
    let status = resp.status().as_u16();
    if status != 200 {
        return Err(explain(status, ""));
    }
    // Поток ответа ограничен по размеру.
    let mut body = Vec::new();
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        body.extend_from_slice(&chunk.map_err(|_| "Puter: список моделей не получен".to_string())?);
        if body.len() > MAX_LINE_BYTES {
            return Err("Puter: слишком большой список моделей".into());
        }
    }
    let value: Value = serde_json::from_slice(&body)
        .map_err(|_| "Puter: неожиданный список моделей".to_string())?;
    Ok(models_from(&value))
}

fn models_from(value: &Value) -> Vec<String> {
    value["models"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(Value::as_str)
                .filter(|m| valid_model(m).is_ok())
                .take(2000)
                .map(String::from)
                .collect()
        })
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stream_lines_are_parsed() {
        assert_eq!(
            parse_line(r#"{"type":"text","text":"Привет"}"#),
            Event::Text("Привет".into())
        );
        assert_eq!(
            parse_line(r#"{"type":"reasoning","reasoning":"hm"}"#),
            Event::Thinking("hm".into())
        );
        assert_eq!(
            parse_line(
                r#"{"type":"tool_use","id":"c1","name":"read_file","input":{"path":"a.txt"},"text":""}"#
            ),
            Event::Tool {
                id: "c1".into(),
                name: "read_file".into(),
                input: json!({"path":"a.txt"}),
                extra: Value::Null
            }
        );
        assert_eq!(parse_line("not json"), Event::Other);
        assert_eq!(parse_line(r#"{"type":"extra_content"}"#), Event::Other);
    }

    #[test]
    fn usage_comes_from_details_or_provider_fields() {
        assert_eq!(
            parse_line(
                r#"{"type":"usage","usageDetails":{"inputTokens":10,"outputTokens":5,"cacheReadTokens":3,"cacheWrite5mTokens":2}}"#
            ),
            Event::Done(UsageNumbers {
                input: 15,
                output: 5,
                cached: 3
            })
        );
        assert_eq!(
            parse_line(r#"{"type":"usage","usage":{"prompt_tokens":7,"completion_tokens":2}}"#),
            Event::Done(UsageNumbers {
                input: 7,
                output: 2,
                cached: 0
            })
        );
    }

    #[test]
    fn errors_are_readable_and_do_not_repeat_server_text() {
        let Event::Failed(m) = parse_line(
            r#"{"type":"error","code":"insufficient_funds","message":"secret-token-abc"}"#,
        ) else {
            panic!()
        };
        assert!(m.contains("аккаунта") && !m.contains("secret-token-abc"));
        assert!(explain(401, "").contains("войдите") && !ai_service::retryable(&explain(401, "")));
        assert!(!ai_service::retryable(&explain(
            402,
            "subscription_required"
        )));
        assert!(
            ai_service::retryable(&explain(429, "")) && ai_service::retryable(&explain(503, ""))
        );
        assert!(!explain(500, "<script>X</script>").contains('<'));
    }

    #[test]
    fn model_is_required_and_tools_are_passed() {
        assert!(request_body("  ", vec![], None).is_err());
        assert!(request_body("a b", vec![], None).is_err());
        let body = request_body(
            "openai/some-model",
            vec![json!({"role":"user","content":"hi"})],
            Some(json!([{"type":"function"}])),
        )
        .unwrap();
        assert_eq!(body["interface"], "puter-chat-completion");
        assert_eq!(body["method"], "complete");
        assert_eq!(body["args"]["tools"][0]["type"], "function");
        assert!(
            body.get("auth_token").is_none(),
            "token goes in the header only"
        );
        assert!(request_body("m", vec![], Some(json!([]))).unwrap()["args"]
            .get("tools")
            .is_none());
    }

    #[test]
    fn login_callback_requires_our_state_and_one_token() {
        assert_eq!(
            token_from_callback("GET /?state=S&token=abc.def HTTP/1.1", "S"),
            Some("abc.def".into())
        );
        for bad in [
            "POST /?state=S&token=t HTTP/1.1",
            "GET /other?state=S&token=t HTTP/1.1",
            "GET /?state=WRONG&token=t HTTP/1.1",
            "GET /?token=t HTTP/1.1",
            "GET /?state=S&token= HTTP/1.1",
            "GET /?state=S&token=a&token=b HTTP/1.1",
            "GET /?state=S&token=$HOME HTTP/1.1",
            "GET //evil.example/?state=S&token=t HTTP/1.1",
            "",
        ] {
            assert_eq!(token_from_callback(bad, "S"), None, "{bad}");
        }
        let url = sign_in_url(5000, "S").unwrap();
        assert!(url.starts_with("https://puter.com/?action=authme&redirectURL=http%3A%2F%2F127.0.0.1%3A5000%2F%3Fstate%3DS"));
    }

    #[test]
    fn model_list_keeps_only_sane_names() {
        assert_eq!(
            models_from(&json!({"models":["openai:openai/x","bad name",5]})),
            vec!["openai:openai/x"]
        );
    }

    #[tokio::test]
    async fn local_callback_ignores_wrong_requests_then_accepts() {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .unwrap();
        let port = listener.local_addr().unwrap().port();
        let attempt = LOGIN_ATTEMPT.load(Ordering::SeqCst);
        let browser = tokio::spawn(async move {
            for path in ["/favicon.ico", "/?state=S&token=test-token"] {
                let mut s = tokio::net::TcpStream::connect(("127.0.0.1", port))
                    .await
                    .unwrap();
                s.write_all(format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").as_bytes())
                    .await
                    .unwrap();
                let mut out = Vec::new();
                let _ = s.read_to_end(&mut out).await;
            }
        });
        assert_eq!(
            wait_for_token(listener, "S", attempt).await.unwrap(),
            "test-token"
        );
        browser.await.unwrap();
    }
}
