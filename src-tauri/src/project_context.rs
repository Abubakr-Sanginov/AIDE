//! Контекст для агента: правила проекта (AGENTS.md, CLAUDE.md в корне открытой папки) и личная
//! «память» пользователя (заметки о предпочтениях в папке данных приложения).
//!
//! Файлы читаются заново на каждый запрос, только из рабочей области (та же проверка границ, что у
//! инструментов), с лимитом размера. Это инструкции владельца проекта, но не команды выше защиты:
//! агент по-прежнему работает через гейт разрешений и откат правок.

use std::fs;

use tauri::{AppHandle, Manager};

const MAX_RULES_CHARS: usize = 12_000;
const MAX_MEMORY_CHARS: usize = 20_000;
const RULE_FILES: [&str; 2] = ["AGENTS.md", "CLAUDE.md"];

fn memory_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let d = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d.join("memory.md"))
}

#[tauri::command(async)]
pub fn memory_get(app: AppHandle) -> String {
    memory_path(&app)
        .ok()
        .and_then(|p| fs::read_to_string(p).ok())
        .unwrap_or_default()
}

#[tauri::command]
pub fn memory_set(app: AppHandle, text: String) -> Result<(), String> {
    if text.chars().count() > MAX_MEMORY_CHARS {
        return Err(format!("Память: не больше {MAX_MEMORY_CHARS} символов"));
    }
    fs::write(memory_path(&app)?, text).map_err(|e| e.to_string())
}

/// Проектная память агента: `.aide/memory.md` в корне открытой папки.
pub(crate) const PROJECT_MEMORY_REL: &str = ".aide/memory.md";

/// Дописывает новые строки (дословные дубли отбрасываются), старые при переполнении сбрасываются с начала.
fn append_lines(existing: &str, text: &str, cap: usize) -> String {
    let mut lines: Vec<String> = existing.lines().map(|l| l.to_string()).collect();
    let seen: std::collections::HashSet<String> =
        lines.iter().map(|l| l.trim().to_string()).collect();
    let mut fresh: Vec<String> = Vec::new();
    for line in text.lines() {
        let t = line.trim();
        if t.is_empty() || seen.contains(t) {
            continue;
        }
        fresh.push(line.trim_end().to_string());
    }
    lines.extend(fresh);
    let mut joined = lines.join("\n");
    while joined.chars().count() > cap && !lines.is_empty() {
        lines.remove(0);
        joined = lines.join("\n");
    }
    if !joined.is_empty() {
        joined.push('\n');
    }
    joined
}

/// Дописывает факт в личную память пользователя (данные приложения). Возвращает итоговый текст.
pub(crate) fn memory_append(app: &AppHandle, text: &str) -> Result<String, String> {
    let path = memory_path(app)?;
    let existing = memory_get(app.clone());
    let merged = append_lines(&existing, text, MAX_MEMORY_CHARS);
    fs::write(&path, &merged).map_err(|e| e.to_string())?;
    Ok(merged)
}

/// Дописывает факт в проектную память (`.aide/memory.md` внутри рабочей области). Возвращает итоговый текст.
pub(crate) fn project_memory_append(root: &std::path::Path, text: &str) -> Result<String, String> {
    let path = crate::fs_commands::resolve_new(root, PROJECT_MEMORY_REL)
        .or_else(|_| Ok::<std::path::PathBuf, String>(root.join(PROJECT_MEMORY_REL)))?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let existing = fs::read_to_string(&path).unwrap_or_default();
    let merged = append_lines(&existing, text, MAX_MEMORY_CHARS);
    fs::write(&path, &merged).map_err(|e| e.to_string())?;
    Ok(merged)
}

/// Обрезает текст до лимита по границе строки и говорит, что он сокращён.
pub(crate) fn cut_with_note(text: &str, limit: usize, what: &str) -> String {
    if text.chars().count() <= limit {
        return text.to_string();
    }
    let head: String = text.chars().take(limit).collect();
    let head = match head.rfind('\n') {
        Some(i) if i > limit / 2 => head[..i].to_string(),
        _ => head,
    };
    format!("{head}
…[{what} сокращены для экономии контекста; при необходимости прочитай файл целиком через read_file]")
}

/// Собирает дополнение к промпту: память и правила проекта, каждое не длиннее своего лимита.
pub(crate) fn build_extra(
    memory: &str,
    rules: &[(&str, String)],
    memory_limit: usize,
    rules_limit: usize,
) -> String {
    let mut out = String::new();
    if !memory.trim().is_empty() {
        out.push_str(
            "

Память пользователя (его заметки и предпочтения):
",
        );
        out.push_str(&cut_with_note(memory, memory_limit, "заметки"));
    }
    for (name, text) in rules {
        out.push_str(&format!(
            "

Правила проекта ({name}, их написал владелец проекта; следуй им в рамках задачи):
"
        ));
        out.push_str(&cut_with_note(text, rules_limit, "правила"));
    }
    out
}

/// Папка с правилами для отдельных частей проекта: `.aide/rules/*.md`.
pub(crate) const RULES_DIR_REL: &str = ".aide/rules";
const MAX_FOLDER_RULES: usize = 20;
const MAX_RULE_FILE_BYTES: u64 = 64 * 1024;

/// Правило из `.aide/rules/<имя>.md`. Без `paths` оно действует всегда; с `paths` — только для файлов под масками.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct FolderRule {
    pub file: String,
    pub description: String,
    pub paths: Vec<String>,
    pub body: String,
}

/// Разбирает файл правила. В начале может быть блок `---` с ключами `description:` и `paths:` (маски через запятую).
pub(crate) fn parse_folder_rule(file: &str, text: &str) -> FolderRule {
    let text = text.replace("\r\n", "\n");
    let mut description = String::new();
    let mut paths: Vec<String> = Vec::new();
    let mut body = text.as_str();
    if let Some(rest) = text.strip_prefix("---\n") {
        if let Some(end) = rest.find("\n---") {
            let head = &rest[..end];
            let after = &rest[end + 4..];
            body = after.strip_prefix('\n').unwrap_or(after);
            for line in head.lines() {
                let Some((key, value)) = line.split_once(':') else {
                    continue;
                };
                let value = value
                    .trim()
                    .trim_matches(|c| c == '"' || c == '\'' || c == '[' || c == ']');
                match key.trim() {
                    "description" => description = value.trim().to_string(),
                    "paths" | "globs" => {
                        paths = value
                            .split(',')
                            .map(|x| x.trim().trim_matches(|c| c == '"' || c == '\'').to_string())
                            .filter(|x| !x.is_empty())
                            .collect();
                    }
                    _ => {}
                }
            }
        }
    }
    FolderRule {
        file: file.to_string(),
        description,
        paths,
        body: body.trim().to_string(),
    }
}

/// Текст для промпта: правила без масок целиком (с лимитом), правила с масками — списком, чтобы агент прочитал нужное,
/// когда доберётся до подходящих файлов (так лишнее не раздувает каждый запрос).
pub(crate) fn render_folder_rules(rules: &[FolderRule], limit: usize) -> String {
    let mut out = String::new();
    let mut scoped: Vec<&FolderRule> = Vec::new();
    for r in rules {
        if r.body.is_empty() {
            continue;
        }
        if r.paths.is_empty() {
            out.push_str(&format!(
                "\n\nПравила проекта ({}, их написал владелец проекта; следуй им в рамках задачи):\n",
                r.file
            ));
            out.push_str(&cut_with_note(&r.body, limit, "правила"));
        } else {
            scoped.push(r);
        }
    }
    if !scoped.is_empty() {
        out.push_str(
            "\n\nПравила для отдельных частей проекта (их написал владелец). Перед правкой файлов, подходящих под маску, \
             прочитай нужный файл через read_file и следуй ему:\n",
        );
        for r in scoped {
            let about = if r.description.is_empty() {
                String::new()
            } else {
                format!(" — {}", r.description)
            };
            out.push_str(&format!(
                "- {}{} (маски: {})\n",
                r.file,
                about,
                r.paths.join(", ")
            ));
        }
    }
    out
}

fn load_folder_rules(root: &std::path::Path) -> Vec<FolderRule> {
    let Ok(dir) = crate::fs_commands::resolve_existing(root, RULES_DIR_REL) else {
        return Vec::new();
    };
    let Ok(entries) = fs::read_dir(&dir) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries
        .flatten()
        .filter(|e| e.file_type().map(|t| t.is_file()).unwrap_or(false))
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| n.to_lowercase().ends_with(".md"))
        .collect();
    names.sort();
    names.truncate(MAX_FOLDER_RULES);
    let mut out = Vec::new();
    for name in names {
        let path = dir.join(&name);
        if fs::metadata(&path)
            .map(|m| m.len() > MAX_RULE_FILE_BYTES)
            .unwrap_or(true)
        {
            continue;
        }
        if let Ok(text) = fs::read_to_string(&path) {
            out.push(parse_folder_rule(&format!("{RULES_DIR_REL}/{name}"), &text));
        }
    }
    out
}

fn extra_prompt_limited(app: &AppHandle, memory_limit: usize, rules_limit: usize) -> String {
    let memory = memory_get(app.clone());
    let mut rules: Vec<(&str, String)> = Vec::new();
    if let Ok(root) = crate::fs_commands::workspace_root(&app.state::<crate::WorkspaceRoot>()) {
        for name in RULE_FILES {
            let Ok(p) = crate::fs_commands::resolve_existing(&root, name) else {
                continue;
            };
            let Ok(text) = fs::read_to_string(&p) else {
                continue;
            };
            if !text.trim().is_empty() {
                rules.push((name, text));
            }
        }
        if let Ok(p) = crate::fs_commands::resolve_existing(&root, PROJECT_MEMORY_REL) {
            if let Ok(text) = fs::read_to_string(&p) {
                if !text.trim().is_empty() {
                    rules.push((".aide/memory.md (память проекта)", text));
                }
            }
        }
    }
    let mut out = build_extra(&memory, &rules, memory_limit, rules_limit);
    if let Ok(root) = crate::fs_commands::workspace_root(&app.state::<crate::WorkspaceRoot>()) {
        out.push_str(&render_folder_rules(&load_folder_rules(&root), rules_limit));
    }
    out
}

/// Текст, который добавляется к системному промпту агента.
pub fn extra_prompt(app: &AppHandle) -> String {
    extra_prompt_limited(app, MAX_MEMORY_CHARS, MAX_RULES_CHARS)
}

/// Что именно уходит в запрос из памяти и правил проекта: (название, текст после сокращения). Нужно панели «Контекст».
pub fn sent_parts(app: &AppHandle, compact: bool) -> Vec<(String, String)> {
    let (memory_limit, rules_limit) = if compact {
        (1_200, 2_500)
    } else {
        (MAX_MEMORY_CHARS, MAX_RULES_CHARS)
    };
    let mut out = Vec::new();
    let memory = memory_get(app.clone());
    if !memory.trim().is_empty() {
        out.push((
            "memory.md".to_string(),
            cut_with_note(&memory, memory_limit, "заметки"),
        ));
    }
    if let Ok(root) = crate::fs_commands::workspace_root(&app.state::<crate::WorkspaceRoot>()) {
        for name in RULE_FILES {
            let Ok(p) = crate::fs_commands::resolve_existing(&root, name) else {
                continue;
            };
            let Ok(text) = fs::read_to_string(&p) else {
                continue;
            };
            if !text.trim().is_empty() {
                out.push((
                    name.to_string(),
                    cut_with_note(&text, rules_limit, "правила"),
                ));
            }
        }
        if let Ok(p) = crate::fs_commands::resolve_existing(&root, PROJECT_MEMORY_REL) {
            if let Ok(text) = fs::read_to_string(&p) {
                if !text.trim().is_empty() {
                    out.push((
                        ".aide/memory.md (память проекта)".to_string(),
                        cut_with_note(&text, rules_limit, "правила"),
                    ));
                }
            }
        }
    }
    if let Ok(root) = crate::fs_commands::workspace_root(&app.state::<crate::WorkspaceRoot>()) {
        let rendered = render_folder_rules(&load_folder_rules(&root), rules_limit);
        if !rendered.trim().is_empty() {
            out.push((
                ".aide/rules (правила частей проекта)".to_string(),
                rendered.trim().to_string(),
            ));
        }
    }
    out
}

/// То же для небольших моделей с маленьким контекстом (локальные Ollama и LM Studio): правила и память короче.
pub fn extra_prompt_compact(app: &AppHandle) -> String {
    extra_prompt_limited(app, 1_200, 2_500)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn short_text_is_kept_as_is() {
        assert_eq!(cut_with_note("abc", 10, "правила"), "abc");
    }

    #[test]
    fn long_text_is_cut_on_a_line_boundary_with_a_note() {
        let text = (1..=200)
            .map(|i| format!("rule number {i}"))
            .collect::<Vec<_>>()
            .join(
                "
",
            );
        let cut = cut_with_note(&text, 300, "правила");
        let body = cut
            .split(
                "
…[",
            )
            .next()
            .unwrap();
        assert!(body.chars().count() <= 300);
        assert!(
            body.ends_with(|c: char| c.is_ascii_digit()),
            "режем по целой строке: {body}"
        );
        assert!(cut.contains("правила сокращены") && cut.contains("read_file"));
        // кириллица режется по символам, а не по байтам
        let ru = "я".repeat(500);
        assert!(cut_with_note(&ru, 100, "заметки").starts_with(&"я".repeat(100)));
    }

    #[test]
    fn extra_prompt_respects_both_limits() {
        let rules = vec![(
            "AGENTS.md",
            "x
"
            .repeat(5000),
        )];
        let full = build_extra(
            &"m
"
            .repeat(5000),
            &rules,
            20_000,
            12_000,
        );
        let compact = build_extra(
            &"m
"
            .repeat(5000),
            &rules,
            1_200,
            2_500,
        );
        // Лимиты считаются в символах, а не в байтах (кириллица — два байта на символ).
        assert!(full.chars().count() > 9_000);
        assert!(
            compact.chars().count() < 4_200,
            "{}",
            compact.chars().count()
        );
        assert!(
            compact.contains("Правила проекта (AGENTS.md")
                && compact.contains("Память пользователя")
        );
        assert_eq!(build_extra("", &[], 10, 10), "");
    }

    #[test]
    fn folder_rule_with_front_matter_is_parsed() {
        let r = parse_folder_rule(
            ".aide/rules/api.md",
            "---\ndescription: Правила API\npaths: src/api/**, \"src/server/**\"\n---\nВсегда валидируй вход.\n",
        );
        assert_eq!(r.description, "Правила API");
        assert_eq!(
            r.paths,
            vec!["src/api/**".to_string(), "src/server/**".to_string()]
        );
        assert_eq!(r.body, "Всегда валидируй вход.");
    }

    #[test]
    fn folder_rule_without_front_matter_is_always_on() {
        let r = parse_folder_rule(".aide/rules/style.md", "Пиши коротко.");
        assert!(r.paths.is_empty());
        assert_eq!(r.body, "Пиши коротко.");
        let rendered = render_folder_rules(&[r], 1000);
        assert!(rendered.contains("Пиши коротко."));
        assert!(rendered.contains(".aide/rules/style.md"));
    }

    #[test]
    fn scoped_rules_are_listed_not_inlined() {
        let r = parse_folder_rule(
            ".aide/rules/api.md",
            "---\npaths: src/api/**\n---\nСекретный текст правила",
        );
        let rendered = render_folder_rules(&[r], 1000);
        assert!(rendered.contains("src/api/**"));
        assert!(rendered.contains("read_file"));
        assert!(!rendered.contains("Секретный текст правила"));
    }

    #[test]
    fn unclosed_front_matter_is_kept_as_text_and_crlf_is_handled() {
        let r = parse_folder_rule("a.md", "---\r\ndescription: x\r\nтекст без закрытия");
        assert!(r.paths.is_empty());
        assert!(r.body.contains("текст без закрытия"));
    }
}
