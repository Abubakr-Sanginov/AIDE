//! Экран «Что нового»: текст CHANGELOG.md зашит в бинарник, поэтому работает и без сети.
//!
//! Это именно список изменений для человека. `RELEASE.md` — внутренняя инструкция по выпуску,
//! её в интерфейсе показывать нельзя.

use serde::Serialize;

#[derive(Serialize)]
pub struct AppInfo {
    /// Версия из Cargo.toml — та же, что в установщике и в заголовке окна.
    pub version: String,
    /// Содержимое CHANGELOG.md на момент сборки.
    pub changelog: String,
}

/// Версия и changelog одним вызовом: интерфейсу они нужны вместе.
#[tauri::command]
pub fn app_info() -> AppInfo {
    AppInfo {
        version: env!("CARGO_PKG_VERSION").to_string(),
        changelog: include_str!("../../CHANGELOG.md").to_string(),
    }
}
