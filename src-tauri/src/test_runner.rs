use std::path::Path;
use std::time::Instant;

use serde::Serialize;
use tauri::State;

use crate::fs_commands::workspace_root;
use crate::terminal;
use crate::WorkspaceRoot;

// Панель «Тесты»: найти раннер тестов в открытом проекте и прогнать его.
//
// Клиент присылает только id раннера из allowlist и необязательный фильтр по имени
// теста. Строку команды собирает сервер и запускает её сам, поэтому выполнить
// произвольную команду с webview нельзя. Фильтр проходит проверку символов и
// подставляется одним аргументом в кавычках (без `"`, `%`, `!`, `^` — cmd.exe
// ничего в нём не раскроет). Разбор вывода живёт в src/lib/testOutput.ts.

/// Найденный в проекте способ запустить тесты.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct TestRunner {
    /// id из allowlist сервера.
    pub id: String,
    /// Что видно в списке панели: «npm test», «cargo test», «pytest».
    pub label: String,
    /// Та же команда, что уйдёт в оболочку — показываем человеку до запуска.
    pub command: String,
    /// Умеет ли этот раннер выбрать отдельные тесты по имени («повторить упавшие»).
    pub filter: bool,
    /// Умеет ли этот раннер прогнать один файл целиком.
    pub file: bool,
}

#[derive(Serialize)]
pub struct TestRun {
    pub id: String,
    pub command: String,
    /// Some(true/false) — код возврата известен; None — прогон прерван по таймауту.
    pub ok: Option<bool>,
    pub output: String,
    pub duration_ms: u64,
}

/// Дольше панель не ждёт: это быстрая проверка, а не ночной прогон.
const RUN_TIMEOUT_SECS: u64 = 300;
/// Фильтр — имя теста или файла, а не программа: длина и алфавит ограничены.
const MAX_FILTER_CHARS: usize = 120;
/// Символы, которые можно подставить в команду. Ни кавычек, ни `& | < > ^ % ! $ ;`,
/// ни скобок: оболочке нечего раскрывать и нечем разделить команды.
const FILTER_EXTRA: &str = " _-.:/,#+@";

fn runner(id: &str, label: &str, filter: bool) -> TestRunner {
    TestRunner {
        id: id.to_string(),
        label: label.to_string(),
        command: command_for(id, None).unwrap_or_default(),
        filter,
        file: command_for_file(id, "tests/a.test.ts").is_some(),
    }
}

fn read_text(path: &Path) -> String {
    std::fs::read_to_string(path).unwrap_or_default()
}

/// Раннеры из package.json: сперва собственный скрипт test, потом то, что лежит в зависимостях.
fn package_runners(root: &Path) -> Vec<TestRunner> {
    let text = read_text(&root.join("package.json"));
    if text.is_empty() {
        return Vec::new();
    }
    let Ok(json) = serde_json::from_str::<serde_json::Value>(&text) else {
        return Vec::new();
    };

    let has_dep = |name: &str| {
        ["dependencies", "devDependencies", "peerDependencies"]
            .iter()
            .any(|key| {
                json.get(key)
                    .and_then(|v| v.as_object())
                    .is_some_and(|deps| deps.contains_key(name))
            })
    };
    let script = json
        .get("scripts")
        .and_then(|s| s.get("test"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_lowercase();

    let mut out = Vec::new();
    if !script.is_empty() {
        // По тексту скрипта видно, чей это раннер: от этого зависит, как передать ему имя теста.
        let id = if script.contains("vitest") {
            "npm-test-vitest"
        } else if script.contains("jest") {
            "npm-test-jest"
        } else if script.contains("mocha") {
            "npm-test-mocha"
        } else if script.contains("--test") {
            // node --test и его товарищи понимают --test-name-pattern.
            "npm-test-node"
        } else {
            "npm-test"
        };
        out.push(runner(id, "npm test", id != "npm-test"));
    }
    if has_dep("vitest") {
        out.push(runner("vitest", "Vitest", true));
    }
    if has_dep("jest") && !has_dep("vitest") {
        out.push(runner("jest", "Jest", true));
    }
    if has_dep("mocha") {
        out.push(runner("mocha", "Mocha", true));
    }
    out
}

fn python_runner(root: &Path) -> Option<TestRunner> {
    // pytest узнаём по его файлам: без них «python -m pytest» в пустом проекте бесполезен.
    let markers = ["pytest.ini", "conftest.py", "tox.ini"];
    let has_pyproject = root.join("pyproject.toml").is_file();
    if !markers.iter().any(|m| root.join(m).is_file()) && !has_pyproject {
        return None;
    }
    let text = if has_pyproject {
        read_text(&root.join("pyproject.toml")).to_lowercase()
    } else {
        String::new()
    };
    let declared = markers.iter().any(|m| root.join(m).is_file())
        || text.contains("[tool.pytest")
        || text.contains("pytest");
    declared.then(|| runner("pytest", "pytest", true))
}

/// Все раннеры проекта, в порядке «сначала самое вероятное».
fn detect(root: &Path) -> Vec<TestRunner> {
    let mut out = package_runners(root);
    if root.join("Cargo.toml").is_file() {
        out.push(runner("cargo", "cargo test", true));
    }
    if let Some(py) = python_runner(root) {
        out.push(py);
    }
    if root.join("go.mod").is_file() {
        out.push(runner("go", "go test", true));
    }
    out
}

/// Команда по id: только из этого списка, ничего из запроса.
fn command_for(id: &str, needle: Option<&str>) -> Option<String> {
    let base = match id {
        "npm-test" => "npm test",
        "npm-test-vitest" | "npm-test-jest" => "npm test -- -t",
        "npm-test-mocha" => "npm test -- --grep",
        "npm-test-node" => "npm test -- --test-name-pattern",
        "vitest" => "npx --no-install vitest run",
        "jest" => "npx --no-install jest",
        "mocha" => "npx --no-install mocha",
        "cargo" => "cargo test --color never",
        "pytest" => "python -m pytest -q",
        "go" => "go test ./...",
        _ => return None,
    };
    Some(match needle {
        Some(name) => format!("{base} \"{name}\""),
        None => base.to_string(),
    })
}

/// Команда «прогнать только этот файл». Путь уже проверен safe_filter: без кавычек и
/// оболочки, только буквы, цифры и `_-.:/,#+@`. `None` — раннер так не умеет.
fn command_for_file(id: &str, file: &str) -> Option<String> {
    let path = file.trim_matches('/');
    if path.is_empty() || path.split('/').any(|part| part == "..") {
        return None;
    }
    Some(match id {
        "npm-test-vitest" | "npm-test-jest" | "npm-test-mocha" => format!("npm test -- \"{path}\""),
        "vitest" => format!("npx --no-install vitest run \"{path}\""),
        "jest" => format!("npx --no-install jest \"{path}\""),
        "mocha" => format!("npx --no-install mocha \"{path}\""),
        "pytest" => format!("python -m pytest -q \"{path}\""),
        "go" => {
            let dir = path
                .rsplit_once('/')
                .map(|(d, _)| d)
                .filter(|d| !d.is_empty())
                .unwrap_or(".");
            format!("go test ./{dir}/...")
        }
        // cargo не принимает файл: имя файла интеграционных тестов совпадает с именем
        // теста-крейта, а для src/*.rs подходит имя модуля.
        "cargo" => {
            let stem = path
                .rsplit('/')
                .next()
                .unwrap_or(path)
                .trim_end_matches(".rs");
            format!("cargo test --color never \"{stem}\"")
        }
        _ => return None,
    })
}

/// Фильтр по имени теста: обрезаем, проверяем алфавит. Пустой — значит «все тесты».
fn safe_filter(raw: &str) -> Result<Option<String>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.chars().count() > MAX_FILTER_CHARS {
        return Err(format!(
            "Слишком длинный фильтр: не больше {MAX_FILTER_CHARS} символов"
        ));
    }
    if !trimmed
        .chars()
        .all(|c| c.is_alphanumeric() || FILTER_EXTRA.contains(c))
    {
        return Err("В фильтре допустимы только буквы, цифры и знаки _-.:/,#+@".into());
    }
    Ok(Some(trimmed.to_string()))
}

#[tauri::command(async)]
pub fn tests_detect(state: State<'_, WorkspaceRoot>) -> Result<Vec<TestRunner>, String> {
    let root = workspace_root(&state)?;
    Ok(detect(&root))
}

#[tauri::command(async)]
pub fn tests_run(
    state: State<'_, WorkspaceRoot>,
    id: String,
    filter: Option<String>,
    file: Option<String>,
) -> Result<TestRun, String> {
    let root = workspace_root(&state)?;
    // Повторная проверка: проект мог измениться с момента обнаружения.
    let found = detect(&root);
    let runner = found
        .into_iter()
        .find(|r| r.id == id)
        .ok_or("Такого раннера тестов в проекте нет")?;
    let target = match file {
        Some(raw) => safe_filter(&raw)?,
        None => None,
    };
    let command = match target.filter(|_| runner.file) {
        Some(path) => {
            command_for_file(&runner.id, &path).ok_or("Этот раннер не умеет гонять один файл")?
        }
        None => {
            let needle = match filter {
                Some(raw) => safe_filter(&raw)?,
                None => None,
            };
            let needle = needle.filter(|_| runner.filter);
            command_for(&runner.id, needle.as_deref()).ok_or("Неизвестный раннер")?
        }
    };

    let started = Instant::now();
    // CI=1 и NO_COLOR: раннеры не рисуют прогресс-бары и цвет, вывод проще разобрать.
    let (ok, output) = terminal::run_shell_status(
        &root,
        &command,
        RUN_TIMEOUT_SECS,
        &[("CI", "1"), ("NO_COLOR", "1")],
    )?;
    Ok(TestRun {
        id: runner.id,
        command,
        ok,
        output,
        duration_ms: started.elapsed().as_millis() as u64,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filter_keeps_plain_names_and_rejects_shell_metacharacters() {
        assert_eq!(
            safe_filter("  login works ").unwrap(),
            Some("login works".into())
        );
        assert_eq!(safe_filter("").unwrap(), None);
        assert!(safe_filter("name && rm -rf /").is_err());
        assert!(safe_filter("name\"|calc").is_err());
        assert!(safe_filter("%PATH%").is_err());
        assert!(safe_filter(&"a".repeat(MAX_FILTER_CHARS + 1)).is_err());
    }

    #[test]
    fn commands_come_from_the_allowlist_only() {
        assert!(command_for("rm -rf /", None).is_none());
        assert_eq!(
            command_for("cargo", None).unwrap(),
            "cargo test --color never"
        );
        assert_eq!(
            command_for("npm-test-node", Some("login")).unwrap(),
            "npm test -- --test-name-pattern \"login\""
        );
    }

    #[test]
    fn detects_package_script_and_its_flavour() {
        let dir = std::env::temp_dir().join(format!("aide-tests-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("package.json"),
            r#"{"scripts":{"test":"node --test \"tests/*.test.ts\""},"devDependencies":{"vitest":"1"}}"#,
        )
        .unwrap();
        let found = detect(&dir);
        let ids: Vec<&str> = found.iter().map(|r| r.id.as_str()).collect();
        assert_eq!(ids, vec!["npm-test-node", "vitest"]);
        assert!(found[0].filter);
        assert!(!found[0].file);
        assert!(found[1].file);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_single_file_runs_only_where_the_runner_can() {
        assert_eq!(
            command_for_file("vitest", "tests/a.test.ts").unwrap(),
            "npx --no-install vitest run \"tests/a.test.ts\""
        );
        assert_eq!(
            command_for_file("pytest", "tests/test_a.py").unwrap(),
            "python -m pytest -q \"tests/test_a.py\""
        );
        assert_eq!(
            command_for_file("go", "pkg/a_test.go").unwrap(),
            "go test ./pkg/..."
        );
        assert_eq!(
            command_for_file("cargo", "tests/a.rs").unwrap(),
            "cargo test --color never \"a\""
        );
        assert!(command_for_file("npm-test-node", "tests/a.test.ts").is_none());
        assert!(command_for_file("vitest", "../secret.ts").is_none());
    }
}
