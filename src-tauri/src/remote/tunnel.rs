//! Туннель Cloudflare (`cloudflared`, быстрый туннель без аккаунта): даёт адрес вида https://….trycloudflare.com,
//! который ведёт на локальный сервер AIDE. AIDE ничего не скачивает: если `cloudflared` не установлен, туннеля нет,
//! а в настройках показана команда установки. Трафик идёт через Cloudflare, и TLS заканчивается у них.

use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};

pub struct Tunnel {
    child: Option<Child>,
    url: Arc<Mutex<Option<String>>>,
    missing: bool,
    /// Был ли уже запуск: если cloudflared тогда не нашёлся, следующий `remote_start`
    /// обязан попробовать ещё раз (программу могли установить при работающем AIDE).
    attempted: bool,
}

/// Адрес быстрого туннеля в строке вывода `cloudflared`.
pub fn find_url(line: &str) -> Option<String> {
    let start = line.find("https://")?;
    let rest = &line[start..];
    let end = rest
        .find(|c: char| {
            !(c.is_ascii_alphanumeric() || c == '-' || c == '.' || c == ':' || c == '/')
        })
        .unwrap_or(rest.len());
    let url = &rest[..end];
    let host = url.strip_prefix("https://")?.trim_end_matches('/');
    let name = host.strip_suffix(".trycloudflare.com")?;
    (!name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
        .then(|| format!("https://{host}"))
}

impl Tunnel {
    pub fn start(port: u16, host: Arc<Mutex<Option<String>>>) -> Self {
        let url = Arc::new(Mutex::new(None));
        // Только из установленных программ (PATH и обычные папки), никогда из папки проекта.
        let Some(exe) = crate::lsp::find_program("cloudflared") else {
            return Self {
                child: None,
                url,
                missing: true,
                attempted: true,
            };
        };
        let mut cmd = Command::new(exe);
        cmd.args([
            "tunnel",
            "--no-autoupdate",
            "--url",
            &format!("http://127.0.0.1:{port}"),
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        let Ok(mut child) = cmd.spawn() else {
            return Self {
                child: None,
                url,
                missing: true,
                attempted: true,
            };
        };
        if let Some(stderr) = child.stderr.take() {
            let (url2, host2) = (url.clone(), host);
            std::thread::spawn(move || {
                for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                    if let Some(found) = find_url(&line) {
                        *host2.lock().unwrap() = found.strip_prefix("https://").map(String::from);
                        *url2.lock().unwrap() = Some(found);
                        break;
                    }
                }
                // Дальше вывод только читается, чтобы канал не переполнился.
            });
        }
        Self {
            child: Some(child),
            url,
            missing: false,
            attempted: true,
        }
    }

    pub fn url(&self) -> Option<String> {
        self.url.lock().unwrap().clone()
    }

    pub fn state(&self) -> &'static str {
        if self.missing {
            "missing"
        } else if self.url().is_some() {
            "ready"
        } else {
            "starting"
        }
    }

    /// Нужна повторная попытка запуска: туннель ещё не пытались поднять с этим состоянием
    /// или прошлая попытка не нашла программу (её могли установить при работающем AIDE).
    pub fn needs_retry(&self) -> bool {
        self.missing && self.attempted
    }

    pub fn stop(&mut self) {
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

impl Drop for Tunnel {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_quick_tunnel_addresses_are_taken() {
        assert_eq!(
            find_url("2026 INF |  https://quiet-river-1234.trycloudflare.com  |"),
            Some("https://quiet-river-1234.trycloudflare.com".into())
        );
        assert_eq!(find_url("visit https://evil.example/x"), None);
        assert_eq!(find_url("https://a.trycloudflare.com.evil.example"), None);
        assert_eq!(find_url("https://.trycloudflare.com"), None);
        assert_eq!(find_url("no address here"), None);
    }
}
