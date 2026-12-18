//! Защита секретов: файлы, похожие на хранилища ключей, агент не читает вовсе,
//! а в результатах инструментов значения секретов маскируются до отправки провайдеру.
//! Это не замена серверной авторизации, а страховка от случайной утечки в контекст модели.

use std::cell::Cell;
use std::sync::OnceLock;

struct Patterns {
    pem: regex::Regex,
    bearer: regex::Regex,
    url_creds: regex::Regex,
    jwt: regex::Regex,
    known: regex::Regex,
    assignment: regex::Regex,
}

fn patterns() -> &'static Patterns {
    static P: OnceLock<Patterns> = OnceLock::new();
    P.get_or_init(|| Patterns {
        pem: regex::Regex::new(r"(?s)-----BEGIN [^-]*PRIVATE KEY-----.*?-----END [^-]*PRIVATE KEY-----")
            .expect("pem pattern"),
        bearer: regex::Regex::new(r"(?i)\bBearer\s+[A-Za-z0-9._\-+/=]{8,}").expect("bearer pattern"),
        url_creds: regex::Regex::new(r"://([^/\s:@]+):([^/\s@]+)@").expect("url creds pattern"),
        jwt: regex::Regex::new(r"eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}").expect("jwt pattern"),
        known: regex::Regex::new(
            r"(?:sk-(?:ant-)?[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{20,})",
        )
        .expect("known token pattern"),
        assignment: regex::Regex::new(
            r#"(?i)\b(api[_-]?key|access[_-]?key|secret(?:[_-]?key)?|client[_-]?secret|auth[_-]?token|password|passwd)\b(\s*[:=]\s*)("[^"\n]*"|'[^'\n]*'|[^\s,;#]+)"#,
        )
        .expect("assignment pattern"),
    })
}

/// Имя файла похоже на хранилище секретов. Шаблоны `.env.example` и т.п. секретами не считаются.
pub fn is_secret_path(path: &str) -> bool {
    let normalized = path.replace('\\', "/");
    let base = normalized.rsplit('/').next().unwrap_or("").to_lowercase();
    if base.is_empty() {
        return false;
    }
    if base.starts_with(".env")
        && !base.ends_with(".example")
        && !base.ends_with(".sample")
        && !base.ends_with(".template")
    {
        return true;
    }
    const NAMES: [&str; 12] = [
        "id_rsa",
        "id_ed25519",
        "id_ecdsa",
        "id_dsa",
        "credentials",
        "credentials.json",
        ".git-credentials",
        ".npmrc",
        ".pypirc",
        ".netrc",
        "secrets.json",
        "secrets.yaml",
    ];
    if NAMES.contains(&base.as_str()) {
        return true;
    }
    if base.ends_with(".pem")
        || base.ends_with(".p12")
        || base.ends_with(".pfx")
        || base.ends_with(".keystore")
        || base.ends_with(".jks")
    {
        return true;
    }
    if base.ends_with(".key") && !base.ends_with(".pub.key") && base != "key.ts" {
        // `*.key` — почти всегда приватный ключ; публичные `.pub` не трогаем.
        if !base.ends_with(".pub") {
            return true;
        }
    }
    if base.contains("service-account") || base.contains("service_account") {
        return true;
    }
    // Каталоги домашних ключей/облачных учётных данных внутри проекта.
    normalized
        .split('/')
        .any(|c| c == ".aws" || c == ".ssh" || c == ".gnupg")
}

/// Похоже ли значение на секрет, а не на обычный идентификатор/вызов в коде.
fn looks_secret_value(v: &str) -> bool {
    let bare = v.trim_matches(|c| c == '"' || c == '\'');
    if bare.is_empty() || bare == "***" {
        return false;
    }
    // Вызовы и выражения в коде — не секрет (`const token = getToken()`).
    if bare.contains('(') || bare.contains('<') || bare.contains('{') {
        return false;
    }
    let quoted =
        (v.starts_with('"') && v.ends_with('"')) || (v.starts_with('\'') && v.ends_with('\''));
    if quoted {
        return bare.chars().count() >= 4;
    }
    // Без кавычек требуем длину и смесь символов, как у настоящих ключей.
    bare.chars().count() >= 12
        && bare.chars().any(|c| c.is_ascii_digit())
        && bare.chars().any(|c| c.is_ascii_alphabetic())
}

/// Маскирует значения секретов в тексте; возвращает (текст, сколько замен).
pub fn redact_secrets(text: &str) -> (String, usize) {
    let p = patterns();
    let count = Cell::new(0usize);
    let mut out = text.to_string();

    let pem = p
        .pem
        .replace_all(&out, "***REDACTED PRIVATE KEY***")
        .into_owned();
    if pem != out {
        count.set(count.get() + 1);
    }
    out = pem;

    out = p
        .assignment
        .replace_all(&out, |caps: &regex::Captures<'_>| {
            let value = caps.get(3).map(|m| m.as_str()).unwrap_or("");
            if looks_secret_value(value) {
                count.set(count.get() + 1);
                format!("{}{}***REDACTED***", &caps[1], &caps[2])
            } else {
                caps[0].to_string()
            }
        })
        .into_owned();

    out = p
        .bearer
        .replace_all(&out, |_: &regex::Captures<'_>| {
            count.set(count.get() + 1);
            "Bearer ***REDACTED***".to_string()
        })
        .into_owned();

    out = p
        .url_creds
        .replace_all(&out, |caps: &regex::Captures<'_>| {
            count.set(count.get() + 1);
            format!("://{}:***REDACTED***@", &caps[1])
        })
        .into_owned();

    for re in [&p.jwt, &p.known] {
        out = re
            .replace_all(&out, |_: &regex::Captures<'_>| {
                count.set(count.get() + 1);
                "***REDACTED***".to_string()
            })
            .into_owned();
    }

    (out, count.get())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secret_filenames_are_detected() {
        for p in [
            ".env",
            ".env.local",
            "config/.env.production",
            "keys/id_rsa",
            "certs/server.pem",
            "app.key",
            ".aws/credentials",
            "sa-service-account.json",
        ] {
            assert!(is_secret_path(p), "{p}");
        }
        for p in [
            ".env.example",
            ".env.sample",
            "src/index.ts",
            "public/key.pub",
            "src/key.ts",
        ] {
            assert!(!is_secret_path(p), "{p}");
        }
    }

    #[test]
    fn assignments_are_masked_but_code_survives() {
        let (out, n) = redact_secrets(
            "api_key = \"sk-live-1234567890abcdef\"\nconst token = getToken();\npassword: hunter2",
        );
        assert_eq!(n, 1, "{out}");
        assert!(out.contains("api_key = ***REDACTED***"));
        assert!(out.contains("getToken()"));
        assert!(
            out.contains("password: hunter2"),
            "short unquoted words are not treated as secrets: {out}"
        );
    }

    #[test]
    fn bearer_jwt_and_pem_are_masked() {
        let text = "Authorization: Bearer abcdefgh12345678\nkey=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3AAAA\n-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----";
        let (out, n) = redact_secrets(text);
        assert!(n >= 3, "{out}");
        assert!(!out.contains("abcdefgh12345678"));
        assert!(!out.contains("MIIabc"));
        assert!(out.contains("***REDACTED PRIVATE KEY***"));
    }

    #[test]
    fn clean_text_is_unchanged() {
        let text = "fn main() { let token_count = 42; }";
        let (out, n) = redact_secrets(text);
        assert_eq!(out, text);
        assert_eq!(n, 0);
    }
}
