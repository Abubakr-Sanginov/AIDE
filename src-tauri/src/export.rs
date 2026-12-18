//! Сохранение чата в Markdown. Путь выбирает пользователь в системном диалоге, webview передаёт только текст.

use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

const MAX_BYTES: usize = 16 * 1024 * 1024;

#[tauri::command(async)]
pub fn export_markdown(app: AppHandle, content: String) -> Result<(), String> {
    if content.len() > MAX_BYTES {
        return Err("Чат слишком большой для экспорта".into());
    }
    let Some(chosen) = app
        .dialog()
        .file()
        .add_filter("Markdown", &["md"])
        .set_file_name("aide-chat.md")
        .blocking_save_file()
    else {
        return Ok(()); // отменено
    };
    let mut path = chosen.into_path().map_err(|e| e.to_string())?;
    // Только .md: этой командой нельзя записать исполняемый файл.
    if !path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("md"))
    {
        path.as_mut_os_string().push(".md");
    }
    std::fs::write(path, content).map_err(|e| format!("Не удалось сохранить файл: {e}"))
}
