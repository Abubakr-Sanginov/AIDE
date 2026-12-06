//! Хуки пользователя: свои команды после правок агента (форматирование, линтер).
//!
//! Читаются только из `hooks.json` в папке настроек AIDE, который пользователь пишет сам. Из проекта хуки не
//! берутся: иначе открытая чужая папка запускала бы команды без спроса. Имя изменённого файла передаётся
//! переменной окружения `AIDE_FILE` и никогда не подставляется в текст команды.
//!
//! ```json
//! { "afterEdit": ["npx prettier --write \"%AIDE_FILE%\""] }
//! ```

use std::path::Path;

use serde::Deserialize;
use tauri::{AppHandle, Manager};

const MAX_HOOKS: usize = 10;
const TIMEOUT_SECS: u64 = 60;
const MAX_REPORT_CHARS: usize = 2_000;

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct Hooks {
    after_edit: Vec<String>,
}

fn parse(text: &str) -> Result<Hooks, String> {
    let hooks: Hooks = serde_json::from_str(text).map_err(|e| format!("hooks.json: {e}"))?;
    if hooks.after_edit.len() > MAX_HOOKS {
        return Err(format!("hooks.json: не больше {MAX_HOOKS} команд"));
    }
    Ok(hooks)
}

/// Путь файла как значение переменной окружения. Кавычки и переводы строк разорвали бы кавычки в команде.
fn safe_file(path: &str) -> Option<&str> {
    (!path.is_empty() && !path.chars().any(|c| c == '"' || c.is_control())).then_some(path)
}

/// Запускает хуки после правки файла. Возвращает сообщение для агента, если что-то не прошло.
pub fn after_edit(app: &AppHandle, root: &Path, file: &str) -> Option<String> {
    let path = app.path().app_config_dir().ok()?.join("hooks.json");
    let text = std::fs::read_to_string(path).ok()?;
    let hooks = match parse(&text) {
        Ok(h) => h,
        Err(e) => return Some(e),
    };
    let file = safe_file(file)?;
    run(root, &hooks, file)
}

fn run(root: &Path, hooks: &Hooks, file: &str) -> Option<String> {
    let mut report = String::new();
    for command in hooks.after_edit.iter().filter(|c| !c.trim().is_empty()) {
        match crate::terminal::run_shell_status(root, command, TIMEOUT_SECS, &[("AIDE_FILE", file)]) {
            Ok((Some(true), _)) => {}
            Ok((_, output)) => report.push_str(&format!("Хук не прошёл: {command}\n{output}\n")),
            Err(e) => report.push_str(&format!("Хук не запустился: {command}: {e}\n")),
        }
    }
    (!report.is_empty()).then(|| report.chars().take(MAX_REPORT_CHARS).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_fields_and_limits() {
        assert_eq!(parse(r#"{"afterEdit":["a"],"other":1}"#).unwrap().after_edit, vec!["a"]);
        assert!(parse("{}").unwrap().after_edit.is_empty());
        assert!(parse("not json").is_err());
        assert!(parse(&format!(r#"{{"afterEdit":[{}]}}"#, vec!["\"x\""; 11].join(","))).is_err());
    }

    #[test]
    fn file_name_cannot_break_out_of_quotes() {
        assert!(safe_file("src/a & b.ts").is_some());
        assert!(safe_file("a\"&calc").is_none());
        assert!(safe_file("a\nb").is_none());
    }

    #[test]
    fn failures_are_reported_and_the_file_is_in_the_environment() {
        let echo = if cfg!(windows) { "echo %AIDE_FILE% && exit 1" } else { "echo \"$AIDE_FILE\" && exit 1" };
        let report = run(&std::env::temp_dir(), &Hooks { after_edit: vec![echo.into()] }, "marker.ts").unwrap();
        assert!(report.contains("marker.ts"));
        assert!(run(&std::env::temp_dir(), &Hooks { after_edit: vec!["exit 0".into()] }, "a").is_none());
    }
}
