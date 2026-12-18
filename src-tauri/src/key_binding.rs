//! Каждый сохранённый ключ привязан к origin (схема, хост, порт) своего провайдера. Адрес запроса приходит из
//! webview, поэтому перед отправкой ключа он сверяется с привязкой: на чужой адрес ключ не уходит.
//! Привязки лежат в отдельной службе хранилища, куда команды webview напрямую писать не могут.

use tauri::AppHandle;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

const ORIGIN_SERVICE: &str = "aide-origin";

/// Встроенные провайдеры (см. BUILTIN_PROVIDERS в src/stores/ai.ts): их адрес известен заранее, поэтому ключи,
/// сохранённые прошлыми версиями без привязки, продолжают работать.
fn builtin_url(provider_id: &str) -> Option<&'static str> {
    Some(match provider_id {
        "openai" | "codex" => "https://api.openai.com",
        "anthropic" => "https://api.anthropic.com",
        "openrouter" => "https://openrouter.ai",
        "google" => "https://generativelanguage.googleapis.com",
        "groq" => "https://api.groq.com",
        "deepseek" => "https://api.deepseek.com",
        "mistral" => "https://api.mistral.ai",
        "xai" => "https://api.x.ai",
        "together" => "https://api.together.xyz",
        "puter" => crate::puter::ORIGIN,
        _ => return None,
    })
}

pub(crate) fn origin_of(base_url: &str) -> Result<String, String> {
    let url = url::Url::parse(base_url).map_err(|_| "Некорректный адрес провайдера".to_string())?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("Некорректный адрес провайдера".into());
    }
    Ok(url.origin().ascii_serialization())
}

/// Можно ли отправить ключ провайдера на `base_url`. Сохранённая привязка важнее встроенного адреса;
/// без той и другого — отказ.
fn check(bound: Option<&str>, provider_id: &str, base_url: &str) -> Result<(), String> {
    let requested = origin_of(base_url)?;
    let allowed = match bound {
        Some(origin) => origin.to_string(),
        None => origin_of(builtin_url(provider_id).ok_or(
            "Ключ этого провайдера не привязан к адресу. Введите ключ в Настройках заново или подключите провайдера ещё раз.",
        )?)?,
    };
    if requested == allowed {
        Ok(())
    } else {
        Err(format!(
            "Ключ привязан к {allowed} и не будет отправлен на {requested}. Если адрес сменился намеренно, введите ключ заново."
        ))
    }
}

fn entry(provider_id: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(ORIGIN_SERVICE, provider_id).map_err(|e| e.to_string())
}

pub(crate) fn ensure_allowed(provider_id: &str, base_url: &str) -> Result<(), String> {
    let bound = match entry(provider_id)?.get_password() {
        Ok(origin) => Some(origin),
        Err(keyring::Error::NoEntry) => None,
        Err(e) => return Err(e.to_string()),
    };
    check(bound.as_deref(), provider_id, base_url)
}

pub(crate) fn bind(provider_id: &str, base_url: &str) -> Result<(), String> {
    entry(provider_id)?
        .set_password(&origin_of(base_url)?)
        .map_err(|e| format!("Не удалось сохранить адрес ключа: {e}"))
}

pub(crate) fn unbind(provider_id: &str) -> Result<(), String> {
    match entry(provider_id)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

/// Системный диалог: webview не может нажать в нём кнопку. Нельзя вызывать из главного потока.
pub(crate) fn confirm(app: &AppHandle, message: String) -> Result<(), String> {
    let allowed = app
        .dialog()
        .message(message)
        .title("AIDE")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancel)
        .blocking_show();
    if allowed {
        Ok(())
    } else {
        Err("Отменено: ключ не сохранён".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builtin_keys_go_only_to_their_own_origin() {
        assert!(check(None, "openai", "https://api.openai.com/v1").is_ok());
        for bad in [
            "https://evil.example/v1",
            "http://api.openai.com/v1",
            "https://api.openai.com:8443/v1",
            "https://api.openai.com.evil.example",
            "https://api.openai.com@evil.example",
            "not a url",
        ] {
            assert!(check(None, "openai", bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn unbound_custom_keys_are_refused() {
        for id in ["agent-x-1", "opencode-zz", "mcp-env-1", "qoder"] {
            assert!(check(None, id, "https://evil.example").is_err(), "{id}");
        }
    }

    #[test]
    fn stored_binding_wins() {
        let bound = Some("https://proxy.example");
        assert!(check(bound, "openai", "https://proxy.example/v1").is_ok());
        assert!(check(bound, "openai", "https://api.openai.com/v1").is_err());
    }
}
