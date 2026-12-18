//! Хуки пользователя: свои команды после правок агента (форматирование, линтер).
//!
//! Читаются только из `hooks.json` в папке настроек AIDE, который пользователь пишет сам. Из проекта хуки не
//! берутся: иначе открытая чужая папка запускала бы команды без спроса. Имя изменённого файла передаётся
//! переменной окружения `AIDE_FILE` и никогда не подставляется в текст команды.
//!
//! ```json
//! { "afterEdit": ["npx prettier --write \"%AIDE_FILE%\""], "beforeCommand": ["node check-command.js"] }
//! ```
//!
//! `beforeCommand` запускается перед командой терминала агента (в том числе фоновой); команда лежит во временном файле,
//! путь к которому в `AIDE_COMMAND_FILE` (в текст хука её подставлять нельзя: в ней могут быть любые символы).
//! Код выхода не 0 запрещает команду, и вывод хука возвращается агенту.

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
    before_command: Vec<String>,
}

fn parse(text: &str) -> Result<Hooks, String> {
    let hooks: Hooks = serde_json::from_str(text).map_err(|e| format!("hooks.json: {e}"))?;
    if hooks.after_edit.len() > MAX_HOOKS || hooks.before_command.len() > MAX_HOOKS {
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
    let hooks = match load(app)? {
        Ok(h) => h,
        Err(e) => return Some(e),
    };
    let file = safe_file(file)?;
    run(root, &hooks, file)
}

fn load(app: &AppHandle) -> Option<Result<Hooks, String>> {
    let path = app.path().app_config_dir().ok()?.join("hooks.json");
    Some(parse(&std::fs::read_to_string(path).ok()?))
}

/// Проверка перед командой. `Err` — команду запускать нельзя, текст объясняет почему.
pub fn before_command(app: &AppHandle, root: &Path, command: &str) -> Result<(), String> {
    let hooks = match load(app) {
        None => return Ok(()),
        Some(Ok(h)) => h,
        Some(Err(e)) => return Err(e),
    };
    check_command(root, &hooks, command, &std::env::temp_dir())
}

fn check_command(root: &Path, hooks: &Hooks, command: &str, temp: &Path) -> Result<(), String> {
    if hooks.before_command.iter().all(|c| c.trim().is_empty()) {
        return Ok(());
    }
    let mut random = [0u8; 8];
    getrandom::fill(&mut random).map_err(|_| "Хук не запущен: нет случайного числа".to_string())?;
    let file = temp.join(format!(
        "aide-command-{}.txt",
        random
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>()
    ));
    std::fs::write(&file, command).map_err(|e| format!("Хук не запущен: {e}"))?;
    let file_text = file.to_string_lossy().to_string();
    let mut blocked = String::new();
    for hook in hooks.before_command.iter().filter(|c| !c.trim().is_empty()) {
        match crate::terminal::run_shell_status(
            root,
            hook,
            TIMEOUT_SECS,
            &[("AIDE_COMMAND_FILE", &file_text)],
        ) {
            Ok((Some(true), _)) => {}
            Ok((_, output)) => blocked.push_str(&format!(
                "Хук запретил команду: {hook}
{output}
"
            )),
            Err(e) => blocked.push_str(&format!(
                "Хук не запустился, команда не выполнена: {hook}: {e}
"
            )),
        }
    }
    let _ = std::fs::remove_file(&file);
    if blocked.is_empty() {
        Ok(())
    } else {
        Err(blocked.chars().take(MAX_REPORT_CHARS).collect())
    }
}

fn run(root: &Path, hooks: &Hooks, file: &str) -> Option<String> {
    let mut report = String::new();
    for command in hooks.after_edit.iter().filter(|c| !c.trim().is_empty()) {
        match crate::terminal::run_shell_status(root, command, TIMEOUT_SECS, &[("AIDE_FILE", file)])
        {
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
        assert_eq!(
            parse(r#"{"afterEdit":["a"],"beforeCommand":["b"],"other":1}"#)
                .unwrap()
                .before_command,
            vec!["b"]
        );
        assert!(parse("{}").unwrap().after_edit.is_empty());
        assert!(parse("not json").is_err());
        assert!(parse(&format!(
            r#"{{"afterEdit":[{}]}}"#,
            vec!["\"x\""; 11].join(",")
        ))
        .is_err());
    }

    #[test]
    fn file_name_cannot_break_out_of_quotes() {
        assert!(safe_file("src/a & b.ts").is_some());
        assert!(safe_file("a\"&calc").is_none());
        assert!(safe_file("a\nb").is_none());
    }

    #[test]
    fn failures_are_reported_and_the_file_is_in_the_environment() {
        let echo = if cfg!(windows) {
            "echo %AIDE_FILE% && exit 1"
        } else {
            "echo \"$AIDE_FILE\" && exit 1"
        };
        let report = run(
            &std::env::temp_dir(),
            &Hooks {
                after_edit: vec![echo.into()],
                ..Default::default()
            },
            "marker.ts",
        )
        .unwrap();
        assert!(report.contains("marker.ts"));
        assert!(run(
            &std::env::temp_dir(),
            &Hooks {
                after_edit: vec!["exit 0".into()],
                ..Default::default()
            },
            "a"
        )
        .is_none());
    }

    #[test]
    fn a_failing_hook_blocks_the_command_and_the_command_text_stays_out_of_the_hook() {
        let temp = std::env::temp_dir();
        let deny = Hooks {
            before_command: vec!["exit 3".into()],
            ..Default::default()
        };
        let allow = Hooks {
            before_command: vec!["exit 0".into()],
            ..Default::default()
        };
        assert!(check_command(&temp, &deny, "rm -rf /", &temp)
            .unwrap_err()
            .contains("запретил"));
        assert!(check_command(&temp, &allow, "ls", &temp).is_ok());
        assert!(check_command(&temp, &Hooks::default(), "ls", &temp).is_ok());
        // The hook sees the command only through the file, which is removed afterwards.
        let probe = if cfg!(windows) {
            "type \"%AIDE_COMMAND_FILE%\" | findstr /C:\"danger & stuff\""
        } else {
            "grep -F 'danger & stuff' \"$AIDE_COMMAND_FILE\""
        };
        let seen = Hooks {
            before_command: vec![probe.into()],
            ..Default::default()
        };
        assert!(check_command(&temp, &seen, "danger & stuff", &temp).is_ok());
        assert!(std::fs::read_dir(&temp)
            .unwrap()
            .flatten()
            .all(|e| !e.file_name().to_string_lossy().starts_with("aide-command-")));
    }
}
