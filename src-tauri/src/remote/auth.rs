//! Правила доступа удалённого управления. Чистая логика без сети и окон: так её можно проверить тестами.
//!
//! Порядок такой: на компьютере включают удалённое управление и получают одноразовый код (он лежит в адресе
//! после «#», на сервер не отправляется). Устройство отправляет код, а человек у компьютера подтверждает его
//! в системном окне, которое страница нажать не может. Только после этого выдаётся сессия: случайный токен
//! в cookie, живёт ограниченное время и одна на всё приложение.

use std::time::{Duration, Instant};

pub const CODE_TTL: Duration = Duration::from_secs(10 * 60);
pub const SESSION_MAX: Duration = Duration::from_secs(12 * 3600);
pub const SESSION_IDLE: Duration = Duration::from_secs(2 * 3600);
pub const MAX_FAILURES: u32 = 8;
const PAIR_WINDOW: Duration = Duration::from_secs(60);
const PAIR_PER_WINDOW: usize = 5;

#[derive(Debug, PartialEq)]
pub enum PairError {
    /// Код неверный, просрочен или уже использован.
    Rejected,
    /// Слишком много попыток: нужен новый код (его выдаёт только компьютер).
    Locked,
    /// Слишком часто: подождать.
    Slow,
}

struct Session {
    token: String,
    device: String,
    started: Instant,
    seen: Instant,
}

pub struct Auth {
    code: Option<(String, Instant)>,
    failures: u32,
    attempts: Vec<Instant>,
    session: Option<Session>,
}

/// Сравнение без раннего выхода: время не выдаёт, сколько знаков совпало.
pub fn same(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    let mut diff = (a.len() != b.len()) as u8;
    for i in 0..a.len().max(b.len()) {
        diff |= a.get(i).copied().unwrap_or(0) ^ b.get(i).copied().unwrap_or(0);
    }
    diff == 0
}

pub fn random_token() -> Result<String, String> {
    use base64::Engine;
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|_| "Нет случайных чисел".to_string())?;
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes))
}

impl Auth {
    pub fn new() -> Self {
        Self {
            code: None,
            failures: 0,
            attempts: Vec::new(),
            session: None,
        }
    }

    /// Новый одноразовый код; прежний, ошибки и счётчик попыток сбрасываются. Вызывается только с компьютера.
    pub fn issue_code(&mut self, now: Instant) -> Result<String, String> {
        let code = random_token()?;
        self.code = Some((code.clone(), now));
        self.failures = 0;
        self.attempts.clear();
        Ok(code)
    }

    /// Проверка кода от устройства. Верный код тут же сгорает: второе устройство с тем же кодом не пройдёт.
    pub fn take_code(&mut self, given: &str, now: Instant) -> Result<(), PairError> {
        self.attempts
            .retain(|t| now.duration_since(*t) < PAIR_WINDOW);
        if self.failures >= MAX_FAILURES {
            return Err(PairError::Locked);
        }
        if self.attempts.len() >= PAIR_PER_WINDOW {
            return Err(PairError::Slow);
        }
        self.attempts.push(now);
        let ok = match &self.code {
            Some((code, issued)) => same(code, given) && now.duration_since(*issued) < CODE_TTL,
            None => false,
        };
        if ok {
            self.code = None;
            Ok(())
        } else {
            self.failures += 1;
            Err(PairError::Rejected)
        }
    }

    /// Выдаёт сессию после подтверждения человеком. Прежняя сессия заменяется.
    pub fn grant(&mut self, device: &str, now: Instant) -> Result<String, String> {
        let token = random_token()?;
        self.session = Some(Session {
            token: token.clone(),
            device: device.chars().take(120).collect(),
            started: now,
            seen: now,
        });
        Ok(token)
    }

    /// Есть ли действующая сессия с таким токеном. Заодно продлевает «простой» и гасит просроченную.
    pub fn check(&mut self, token: &str, now: Instant) -> bool {
        let Some(s) = &mut self.session else {
            return false;
        };
        let expired = now.duration_since(s.started) >= SESSION_MAX
            || now.duration_since(s.seen) >= SESSION_IDLE;
        if expired {
            self.session = None;
            return false;
        }
        if !same(&s.token, token) {
            return false;
        }
        s.seen = now;
        true
    }

    pub fn device(&self) -> Option<&str> {
        self.session.as_ref().map(|s| s.device.as_str())
    }

    pub fn revoke(&mut self) {
        self.session = None;
    }

    #[cfg(test)]
    pub fn has_session(&self) -> bool {
        self.session.is_some()
    }

    pub fn pairing_locked(&self) -> bool {
        self.failures >= MAX_FAILURES
    }
}

/// Значение cookie нужного имени из заголовка `Cookie`.
pub fn cookie_value<'a>(header: &'a str, name: &str) -> Option<&'a str> {
    header.split(';').find_map(|part| {
        let (k, v) = part.trim().split_once('=')?;
        (k == name && !v.is_empty()).then_some(v)
    })
}

/// Допустимые имена хоста запроса. Запрос на чужой хост (подмена DNS) отклоняется.
///
/// Локальный адрес телефона формируется из фактического IP этого компьютера в локальной сети,
/// поэтому сюда передаются только loopback и этот адрес (с портом и без).
#[cfg(test)]
pub fn host_allowed(host: &str, port: u16, tunnel_host: Option<&str>) -> bool {
    host_allowed_with_lan(host, port, tunnel_host, None)
}

pub fn host_allowed_with_lan(
    host: &str,
    port: u16,
    tunnel_host: Option<&str>,
    lan_host: Option<&str>,
) -> bool {
    let host = host.trim();
    let local = [format!("127.0.0.1:{port}"), format!("localhost:{port}")];
    if local.iter().any(|h| h.eq_ignore_ascii_case(host)) {
        return true;
    }
    if let Some(lan) = lan_host.filter(|v| !v.trim().is_empty()) {
        let lan = lan.trim().trim_matches(|c| c == '[' || c == ']');
        if host.eq_ignore_ascii_case(lan) || host.eq_ignore_ascii_case(&format!("{lan}:{port}")) {
            return true;
        }
        if host.eq_ignore_ascii_case(&format!("[{lan}]:{port}")) {
            return true;
        }
    }
    tunnel_host.is_some_and(|t| t.eq_ignore_ascii_case(host))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(secs: u64, base: Instant) -> Instant {
        base + Duration::from_secs(secs)
    }

    #[test]
    fn a_code_works_once_and_only_while_fresh() {
        let t0 = Instant::now();
        let mut auth = Auth::new();
        let code = auth.issue_code(t0).unwrap();
        assert_eq!(auth.take_code("wrong", t0), Err(PairError::Rejected));
        assert_eq!(auth.take_code(&code, at(1, t0)), Ok(()));
        assert_eq!(
            auth.take_code(&code, at(2, t0)),
            Err(PairError::Rejected),
            "a spent code is dead"
        );

        let old = auth.issue_code(t0).unwrap();
        assert_eq!(
            auth.take_code(&old, at(11 * 60, t0)),
            Err(PairError::Rejected),
            "expired"
        );
        assert_eq!(
            Auth::new().take_code("anything", t0),
            Err(PairError::Rejected),
            "no code issued"
        );
    }

    #[test]
    fn guessing_locks_pairing_until_the_computer_issues_a_new_code() {
        let t0 = Instant::now();
        let mut auth = Auth::new();
        let code = auth.issue_code(t0).unwrap();
        let mut now = t0;
        let mut last = Ok(());
        for i in 0..MAX_FAILURES {
            now = at(i as u64 * 20, t0);
            last = auth.take_code("guess", now);
            assert_eq!(last, Err(PairError::Rejected));
        }
        let _ = last;
        assert!(auth.pairing_locked());
        assert_eq!(
            auth.take_code(&code, at(500, t0)),
            Err(PairError::Locked),
            "even the right code is refused"
        );
        let fresh = auth.issue_code(at(600, t0)).unwrap();
        assert_eq!(auth.take_code(&fresh, at(601, t0)), Ok(()));
        let _ = now;
    }

    #[test]
    fn fast_attempts_are_slowed() {
        let t0 = Instant::now();
        let mut auth = Auth::new();
        auth.issue_code(t0).unwrap();
        for _ in 0..PAIR_PER_WINDOW {
            assert_eq!(auth.take_code("x", t0), Err(PairError::Rejected));
        }
        assert_eq!(auth.take_code("x", t0), Err(PairError::Slow));
    }

    #[test]
    fn a_session_expires_and_can_be_revoked() {
        let t0 = Instant::now();
        let mut auth = Auth::new();
        let token = auth.grant("phone", t0).unwrap();
        assert!(auth.check(&token, at(10, t0)));
        assert!(!auth.check("other-token", at(11, t0)));
        assert!(
            !auth.check(&token, at(11 + SESSION_IDLE.as_secs(), t0)),
            "idle too long"
        );
        assert!(!auth.has_session());

        let token = auth.grant("phone", t0).unwrap();
        for hour in 1..12 {
            assert!(
                auth.check(&token, at(hour * 3600, t0)),
                "active use keeps it, hour {hour}"
            );
        }
        assert!(!auth.check(&token, at(12 * 3600 + 1, t0)), "the hard limit");

        let token = auth.grant("phone", t0).unwrap();
        auth.revoke();
        assert!(!auth.check(&token, t0));
    }

    #[test]
    fn a_new_grant_replaces_the_old_session() {
        let t0 = Instant::now();
        let mut auth = Auth::new();
        let first = auth.grant("a", t0).unwrap();
        let second = auth.grant("b", t0).unwrap();
        assert!(!auth.check(&first, t0) && auth.check(&second, t0));
        assert_eq!(auth.device(), Some("b"));
    }

    #[test]
    fn helpers() {
        assert!(same("abc", "abc") && !same("abc", "abd") && !same("abc", "ab"));
        assert_eq!(
            cookie_value("a=1; aide_rc=tok; b=2", "aide_rc"),
            Some("tok")
        );
        assert_eq!(cookie_value("xaide_rc=1", "aide_rc"), None);
        assert!(
            host_allowed("127.0.0.1:5000", 5000, None)
                && host_allowed("LOCALHOST:5000", 5000, None)
        );
        assert!(
            !host_allowed("evil.example", 5000, None)
                && !host_allowed("127.0.0.1:5001", 5000, None)
        );
        assert!(host_allowed(
            "abc.trycloudflare.com",
            5000,
            Some("abc.trycloudflare.com")
        ));
        assert!(!host_allowed(
            "abc.trycloudflare.com",
            5000,
            Some("other.trycloudflare.com")
        ));
        // Локальный адрес этого компьютера: телефон подключается по нему без туннеля.
        assert!(host_allowed_with_lan(
            "192.168.1.42:5000",
            5000,
            None,
            Some("192.168.1.42")
        ));
        assert!(host_allowed_with_lan(
            "192.168.1.42",
            5000,
            None,
            Some("192.168.1.42")
        ));
        assert!(!host_allowed_with_lan(
            "192.168.1.43:5000",
            5000,
            None,
            Some("192.168.1.42")
        ));
        assert!(!host_allowed_with_lan(
            "evil.example:5000",
            5000,
            None,
            Some("192.168.1.42")
        ));
    }
}
