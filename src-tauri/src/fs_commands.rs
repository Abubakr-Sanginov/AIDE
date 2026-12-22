use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

use tauri::State;

use crate::WorkspaceRoot;

#[derive(Serialize, Clone)]
pub struct FsEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
}

pub(crate) fn workspace_root(state: &WorkspaceRoot) -> Result<PathBuf, String> {
    state
        .0
        .lock()
        .unwrap()
        .clone()
        .ok_or_else(|| "Сначала откройте папку проекта".to_string())
}

pub(crate) fn ensure_within(root: &Path, p: &Path) -> Result<(), String> {
    if p.starts_with(root) {
        Ok(())
    } else {
        Err("Путь вне рабочей области".into())
    }
}

/// Путь к существующему объекту: канонизируем и проверяем границы рабочей области.
/// Относительные пути (их передают ИИ-инструменты) резолвим от корня рабочей
/// области, а не от CWD процесса (он не совпадает с проектом).
pub(crate) fn resolve_existing(root: &Path, path: &str) -> Result<PathBuf, String> {
    let raw = Path::new(path);
    let full = if raw.is_absolute() {
        raw.to_path_buf()
    } else {
        root.join(raw)
    };
    let p = full
        .canonicalize()
        .map_err(|e| format!("путь недоступен: {e}"))?;
    let p = crate::strip_verbatim(p);
    ensure_within(root, &p)?;
    Ok(p)
}

/// Путь к ещё не существующему объекту (создание/переименование):
/// канонизируем родителя и присоединяем имя.
pub(crate) fn resolve_new(root: &Path, path: &str) -> Result<PathBuf, String> {
    let raw = Path::new(path);
    let full = if raw.is_absolute() {
        raw.to_path_buf()
    } else {
        root.join(raw)
    };
    let name = full.file_name().ok_or("Некорректное имя")?;
    let parent = full.parent().ok_or("Нет родительской папки")?;
    let parent = crate::strip_verbatim(parent.canonicalize().map_err(|e| e.to_string())?);
    ensure_within(root, &parent)?;
    Ok(parent.join(name))
}

pub(crate) fn read_dir_entries(root: &Path, path: &str) -> Result<Vec<FsEntry>, String> {
    let dir = resolve_existing(root, path)?;
    let mut entries = Vec::new();
    for entry in fs::read_dir(&dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().to_string();
        if name == ".git" {
            continue;
        }
        entries.push(FsEntry {
            name,
            path: entry.path().to_string_lossy().to_string(),
            is_dir: entry.file_type().map(|t| t.is_dir()).unwrap_or(false),
        });
    }
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(entries)
}

#[tauri::command(async)]
pub fn list_dir(state: State<WorkspaceRoot>, path: String) -> Result<Vec<FsEntry>, String> {
    let root = workspace_root(&state)?;
    read_dir_entries(&root, &path)
}

#[tauri::command(async)]
pub fn read_file(state: State<WorkspaceRoot>, path: String) -> Result<String, String> {
    let root = workspace_root(&state)?;
    let p = resolve_existing(&root, &path)?;
    fs::read_to_string(p).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn write_file(
    state: State<WorkspaceRoot>,
    path: String,
    content: String,
) -> Result<(), String> {
    let root = workspace_root(&state)?;
    let p = resolve_existing(&root, &path)?;
    fs::write(p, content).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn create_entry(state: State<WorkspaceRoot>, path: String, is_dir: bool) -> Result<(), String> {
    let root = workspace_root(&state)?;
    let p = resolve_new(&root, &path)?;
    if p.exists() {
        return Err("Объект с таким именем уже существует".into());
    }
    if is_dir {
        fs::create_dir_all(&p).map_err(|e| e.to_string())
    } else {
        fs::File::create(&p).map(|_| ()).map_err(|e| e.to_string())
    }
}

#[tauri::command(async)]
pub fn delete_entry(state: State<WorkspaceRoot>, path: String) -> Result<(), String> {
    let root = workspace_root(&state)?;
    let p = resolve_existing(&root, &path)?;
    if p == root {
        return Err("Нельзя удалить корень рабочей области".into());
    }
    let meta = fs::symlink_metadata(&p).map_err(|e| e.to_string())?;
    let result = if meta.is_dir() {
        fs::remove_dir_all(&p)
    } else {
        fs::remove_file(&p)
    };
    result.map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn rename_entry(
    state: State<WorkspaceRoot>,
    path: String,
    new_name: String,
) -> Result<(), String> {
    let root = workspace_root(&state)?;
    let old = resolve_existing(&root, &path)?;
    if new_name.trim().is_empty() || new_name.contains('/') || new_name.contains('\\') {
        return Err("Имя не может быть пустым или содержать разделители пути".into());
    }
    let parent = old.parent().ok_or("Нет родительской папки")?.to_path_buf();
    let new = parent.join(&new_name);
    ensure_within(&root, &new)?;
    if new.exists() {
        return Err("Объект с таким именем уже существует".into());
    }
    fs::rename(&old, &new).map_err(|e| e.to_string())
}

#[derive(Serialize)]
pub struct ProjectMatch {
    pub path: String,
    pub line: usize,
    pub column: usize,
    pub text: String,
}

/// Директории, которые не стоит обходить при глобальном поиске:
/// их тысячи файлов, а результат почти никогда не нужен пользователю.
const SEARCH_IGNORE_DIRS: [&str; 6] = ["node_modules", ".git", "dist", "target", ".next", ".cargo"];

/// Глобальный поиск по содержимому файлов открытого проекта.
/// Возвращает первые `max_results` совпадений в порядке обхода дерева.
#[tauri::command(async)]
pub fn search_project(
    state: State<WorkspaceRoot>,
    query: String,
    case_sensitive: bool,
    whole_word: bool,
) -> Result<Vec<ProjectMatch>, String> {
    let root = workspace_root(&state)?;
    let query = query.trim().to_string();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    const MAX_RESULTS: usize = 500;
    const MAX_FILE_BYTES: u64 = 512 * 1024;

    let needle = if case_sensitive {
        query.clone()
    } else {
        query.to_lowercase()
    };
    let mut results = Vec::new();

    let mut stack = vec![root.clone()];
    while let Some(dir) = stack.pop() {
        if let Some(name) = dir.file_name().and_then(|n| n.to_str()) {
            if SEARCH_IGNORE_DIRS.contains(&name) {
                continue;
            }
        }
        let entries = match fs::read_dir(&dir) {
            Ok(e) => e,
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let file_type = match entry.file_type() {
                Ok(t) => t,
                Err(_) => continue,
            };
            if file_type.is_dir() {
                stack.push(path);
            } else if file_type.is_file() {
                let meta = match fs::metadata(&path) {
                    Ok(m) => m,
                    Err(_) => continue,
                };
                // Огромные файлы (бандлы, карты, дампы) не читаем.
                if meta.len() > MAX_FILE_BYTES {
                    continue;
                }
                let Ok(content) = fs::read_to_string(&path) else {
                    continue; // не текстовый файл или бинарник
                };
                let rel = path
                    .strip_prefix(&root)
                    .unwrap_or(&path)
                    .to_string_lossy()
                    .to_string();
                for (i, raw) in content.lines().enumerate() {
                    let hay = if case_sensitive {
                        raw.to_string()
                    } else {
                        raw.to_lowercase()
                    };
                    let mut from = 0;
                    while let Some(pos) = hay[from..].find(&needle) {
                        let start = from + pos;
                        if !whole_word || is_whole_word(&hay, start, needle.len()) {
                            results.push(ProjectMatch {
                                path: rel.clone(),
                                line: i + 1,
                                column: start + 1,
                                text: raw.to_string(),
                            });
                            if results.len() >= MAX_RESULTS {
                                return Ok(results);
                            }
                        }
                        from += pos + needle.len();
                    }
                }
            }
        }
    }
    Ok(results)
}

/// Проверка границ слова для режима «целое слово».
/// Word-символом считаем букву/цифру или подчёркивание.
fn is_whole_word(hay: &str, start: usize, len: usize) -> bool {
    let is_word_char = |c: char| c.is_alphanumeric() || c == '_';
    let before_ok = start == 0
        || !hay[..start]
            .chars()
            .next_back()
            .map(is_word_char)
            .unwrap_or(false);
    let end = start.saturating_add(len);
    let after_ok =
        end >= hay.len() || !hay[end..].chars().next().map(is_word_char).unwrap_or(false);
    before_ok && after_ok
}

/* ───────────── Замена по проекту ───────────── */

#[derive(Serialize)]
pub struct ReplaceReport {
    /// Сколько файлов содержат совпадения (при записи — сколько удалось записать).
    pub files: usize,
    /// Сколько совпадений найдено (при записи — сколько заменено).
    pub matches: usize,
    /// true — изменения записаны на диск, false — только подсчёт (предпросмотр).
    pub applied: bool,
    /// Файлы, которые не удалось записать (путь: ошибка).
    pub failed: Vec<String>,
}

const MAX_REPLACE_FILES: usize = 200;
const MAX_REPLACE_MATCHES: usize = 5000;
const MAX_QUERY_CHARS: usize = 500;
const MAX_REPLACEMENT_CHARS: usize = 20_000;

/// Границы символов строки в нижнем регистре и соответствующие им границы
/// в исходной строке. Нужны, чтобы регистронезависимый поиск не резал символы,
/// у которых нижний регистр длиннее (`İ` → `i̇`).
fn lower_bounds(s: &str) -> (String, Vec<usize>, Vec<usize>) {
    let mut lower = String::with_capacity(s.len());
    let mut lb = vec![0usize];
    let mut ob = vec![0usize];
    for (idx, ch) in s.char_indices() {
        lower.extend(ch.to_lowercase());
        lb.push(lower.len());
        ob.push(idx + ch.len_utf8());
    }
    (lower, lb, ob)
}

/// Байтовые диапазоны неперекрывающихся совпадений `needle` в `content`.
fn find_ranges(
    content: &str,
    needle: &str,
    case_sensitive: bool,
    whole_word: bool,
) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    if needle.is_empty() {
        return out;
    }
    if case_sensitive {
        let mut from = 0;
        while let Some(pos) = content[from..].find(needle) {
            let start = from + pos;
            let end = start + needle.len();
            if !whole_word || is_whole_word(content, start, needle.len()) {
                out.push((start, end));
            }
            from = end;
        }
        return out;
    }
    let needle_l = needle.to_lowercase();
    if needle_l.is_empty() {
        return out;
    }
    let (lower, lb, ob) = lower_bounds(content);
    let mut from = 0;
    while from + needle_l.len() <= lower.len() {
        let Some(pos) = lower[from..].find(&needle_l) else {
            break;
        };
        let start = from + pos;
        let end = start + needle_l.len();
        // Сдвиг на следующий символ строки в нижнем регистре.
        let mut next = start + 1;
        while next < lower.len() && !lower.is_char_boundary(next) {
            next += 1;
        }
        from = next;
        // Совпадение должно лежать на границах символов исходной строки.
        let (Ok(i), Ok(j)) = (lb.binary_search(&start), lb.binary_search(&end)) else {
            continue;
        };
        let (os, oe) = (ob[i], ob[j]);
        if !whole_word || is_whole_word(content, os, oe - os) {
            out.push((os, oe));
            from = end;
        }
    }
    out
}

/// Текст с заменами по диапазонам (`$1` и прочие группы не поддерживаются — замена буквальная).
fn apply_ranges(content: &str, ranges: &[(usize, usize)], replacement: &str) -> String {
    let mut out = String::with_capacity(content.len());
    let mut at = 0;
    for &(s, e) in ranges {
        out.push_str(&content[at..s]);
        out.push_str(replacement);
        at = e;
    }
    out.push_str(&content[at..]);
    out
}

fn replace_in_root(
    root: &Path,
    query: &str,
    replacement: &str,
    case_sensitive: bool,
    whole_word: bool,
    apply: bool,
) -> Result<ReplaceReport, String> {
    let query = query.trim();
    if query.is_empty() {
        return Err("Пустой запрос".into());
    }
    if query.contains('\n') || query.contains('\r') {
        return Err("Запрос не должен содержать перевод строки".into());
    }
    if query.chars().count() > MAX_QUERY_CHARS {
        return Err(format!(
            "Слишком длинный запрос (больше {MAX_QUERY_CHARS} символов)"
        ));
    }
    if replacement.chars().count() > MAX_REPLACEMENT_CHARS {
        return Err(format!(
            "Слишком длинная замена (больше {MAX_REPLACEMENT_CHARS} символов)"
        ));
    }
    const MAX_FILE_BYTES: u64 = 512 * 1024;
    let mut report = ReplaceReport {
        files: 0,
        matches: 0,
        applied: apply,
        failed: Vec::new(),
    };
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        if let Some(name) = dir.file_name().and_then(|n| n.to_str()) {
            if SEARCH_IGNORE_DIRS.contains(&name) {
                continue;
            }
        }
        let entries = match fs::read_dir(&dir) {
            Ok(e) => e,
            Err(_) => continue,
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let file_type = match entry.file_type() {
                Ok(t) => t,
                Err(_) => continue,
            };
            if file_type.is_dir() {
                stack.push(path);
                continue;
            }
            if !file_type.is_file() {
                continue;
            }
            let meta = match fs::metadata(&path) {
                Ok(m) => m,
                Err(_) => continue,
            };
            if meta.len() > MAX_FILE_BYTES {
                continue;
            }
            let Ok(content) = fs::read_to_string(&path) else {
                continue; // не текстовый файл или бинарник
            };
            let ranges = find_ranges(&content, query, case_sensitive, whole_word);
            if ranges.is_empty() {
                continue;
            }
            if report.files + 1 > MAX_REPLACE_FILES {
                return Err(format!(
                    "Слишком много файлов с совпадениями (больше {MAX_REPLACE_FILES}): уточните запрос"
                ));
            }
            if report.matches + ranges.len() > MAX_REPLACE_MATCHES {
                return Err(format!(
                    "Слишком много совпадений для замены (больше {MAX_REPLACE_MATCHES}): уточните запрос"
                ));
            }
            let rel = path
                .strip_prefix(root)
                .unwrap_or(&path)
                .to_string_lossy()
                .to_string();
            let count = ranges.len();
            if apply {
                let next = apply_ranges(&content, &ranges, replacement);
                match fs::write(&path, next) {
                    Ok(()) => {
                        report.files += 1;
                        report.matches += count;
                    }
                    Err(e) => report.failed.push(format!("{rel}: {e}")),
                }
            } else {
                report.files += 1;
                report.matches += count;
            }
        }
    }
    Ok(report)
}

/// Замена по всем текстовым файлам проекта. `apply = false` — только подсчёт
/// (предпросмотр), `apply = true` — запись на диск. Файлы больше 512 КБ,
/// бинарники и служебные папки (node_modules, .git, target…) пропускаются.
#[tauri::command(async)]
pub fn replace_project(
    state: State<WorkspaceRoot>,
    query: String,
    replacement: String,
    case_sensitive: bool,
    whole_word: bool,
    apply: bool,
) -> Result<ReplaceReport, String> {
    let root = workspace_root(&state)?;
    replace_in_root(
        &root,
        &query,
        &replacement,
        case_sensitive,
        whole_word,
        apply,
    )
}

/* ───────────── Удаление нескольких объектов: корзина и насовсем ───────────── */

/// Больше стольких объектов за раз не удаляем: это защита от случайного «выделить всё и удалить» в огромном проекте.
const MAX_DELETE_ITEMS: usize = 2000;

#[derive(Serialize)]
pub struct DeleteReport {
    /// Что удалено.
    pub done: Vec<String>,
    /// Что не удалось, с причиной (имя: ошибка).
    pub failed: Vec<String>,
}

/// Без повторов и без вложенных: если выбрана папка и файл в ней, удаляется только папка.
fn drop_nested(mut paths: Vec<PathBuf>) -> Vec<PathBuf> {
    paths.sort();
    paths.dedup();
    let all = paths.clone();
    paths.retain(|p| !all.iter().any(|q| q != p && p.starts_with(q)));
    paths
}

/// Проверенные цели удаления: внутри рабочей области, не корень, без вложенных.
fn delete_targets(root: &Path, paths: &[String]) -> Result<Vec<PathBuf>, String> {
    if paths.is_empty() {
        return Err("Ничего не выбрано".into());
    }
    if paths.len() > MAX_DELETE_ITEMS {
        return Err(format!(
            "Слишком много объектов за раз (больше {MAX_DELETE_ITEMS})"
        ));
    }
    let mut out = Vec::new();
    for p in paths {
        let resolved = resolve_existing(root, p)?;
        if resolved == root {
            return Err("Нельзя удалить корень рабочей области".into());
        }
        out.push(resolved);
    }
    Ok(drop_nested(out))
}

fn display_name(p: &Path) -> String {
    p.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| p.to_string_lossy().into_owned())
}

/// Удаляет выбранное навсегда (Shift+Delete). Ошибка одного объекта не мешает остальным.
#[tauri::command(async)]
pub fn delete_entries(
    state: State<WorkspaceRoot>,
    paths: Vec<String>,
) -> Result<DeleteReport, String> {
    let root = workspace_root(&state)?;
    let targets = delete_targets(&root, &paths)?;
    let mut report = DeleteReport {
        done: Vec::new(),
        failed: Vec::new(),
    };
    for p in targets {
        let result = match fs::symlink_metadata(&p) {
            Ok(meta) if meta.is_dir() => fs::remove_dir_all(&p),
            Ok(_) => fs::remove_file(&p),
            Err(e) => Err(e),
        };
        match result {
            Ok(()) => report.done.push(p.to_string_lossy().into_owned()),
            Err(e) => report.failed.push(format!("{}: {e}", display_name(&p))),
        }
    }
    Ok(report)
}

/// Список путей для SHFileOperation: каждый путь заканчивается нулём, весь список — ещё одним нулём.
#[cfg_attr(not(windows), allow(dead_code))]
fn double_null_list(paths: &[PathBuf]) -> Vec<u16> {
    let mut wide: Vec<u16> = Vec::new();
    for p in paths {
        wide.extend(p.to_string_lossy().encode_utf16());
        wide.push(0);
    }
    wide.push(0);
    wide
}

/// Отправляет выбранное в корзину Windows (Delete): файлы можно вернуть из корзины.
#[tauri::command(async)]
pub fn trash_entries(
    state: State<WorkspaceRoot>,
    paths: Vec<String>,
) -> Result<DeleteReport, String> {
    let root = workspace_root(&state)?;
    let targets = delete_targets(&root, &paths)?;
    trash(&targets)?;
    let mut report = DeleteReport {
        done: Vec::new(),
        failed: Vec::new(),
    };
    for p in targets {
        // Проверяем по факту: Windows мог пропустить часть объектов (например, занятые другой программой).
        if p.exists() {
            report.failed.push(format!(
                "{}: не удалось переместить в корзину",
                display_name(&p)
            ));
        } else {
            report.done.push(p.to_string_lossy().into_owned());
        }
    }
    Ok(report)
}

#[cfg(windows)]
fn trash(targets: &[PathBuf]) -> Result<(), String> {
    use windows::core::PCWSTR;
    use windows::Win32::UI::Shell::{
        SHFileOperationW, FOF_ALLOWUNDO, FOF_NOERRORUI, FOF_SILENT, FOF_WANTNUKEWARNING, FO_DELETE,
        SHFILEOPSTRUCTW,
    };
    let from = double_null_list(targets);
    let mut op = SHFILEOPSTRUCTW {
        wFunc: FO_DELETE,
        pFrom: PCWSTR(from.as_ptr()),
        // Без FOF_NOCONFIRMATION: если объект слишком велик для корзины, Windows сама спросит, удалять ли его насовсем.
        fFlags: (FOF_ALLOWUNDO.0 | FOF_NOERRORUI.0 | FOF_SILENT.0 | FOF_WANTNUKEWARNING.0) as u16,
        ..Default::default()
    };
    let code = unsafe { SHFileOperationW(&mut op) };
    if code != 0 {
        return Err(format!("Корзина Windows не приняла файлы (код {code:#x})"));
    }
    if op.fAnyOperationsAborted.as_bool() {
        return Err("Удаление отменено".into());
    }
    Ok(())
}

#[cfg(not(windows))]
fn trash(_targets: &[PathBuf]) -> Result<(), String> {
    Err("Корзина доступна только в Windows: используйте Shift+Delete".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use notify::Watcher;

    #[test]
    fn resolve_existing_roundtrip() {
        let dir = std::env::temp_dir().join(format!("aide-resolve-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("src")).unwrap();
        let canonical_root = crate::strip_verbatim(dir.canonicalize().unwrap());
        let p = resolve_existing(&canonical_root, &canonical_root.to_string_lossy()).unwrap();
        assert_eq!(p, canonical_root, "root itself resolves");
        let src = resolve_existing(&canonical_root, "src").unwrap();
        assert!(src.starts_with(&canonical_root), "child within root");
        assert!(
            resolve_existing(&canonical_root, "..").is_err(),
            "outside rejected"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn relative_paths_resolve_from_root() {
        let dir = std::env::temp_dir().join(format!("aide-rel-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("src/app")).unwrap();
        fs::create_dir_all(dir.join("dist")).unwrap();
        fs::write(dir.join("src/app/App.tsx"), "x").unwrap();
        let root = crate::strip_verbatim(dir.canonicalize().unwrap());
        let src = resolve_existing(&root, "src").unwrap();
        assert!(
            src.starts_with(&root) && src.ends_with("src"),
            "relative dir"
        );
        let app = resolve_existing(&root, "src/app/App.tsx").unwrap();
        assert!(app.ends_with("App.tsx"), "relative nested file");
        assert!(resolve_existing(&root, "..").is_err(), "relative escape");
        let f = resolve_new(&root, "dist/probe_new_file.txt").unwrap();
        assert!(
            f.starts_with(&root) && f.ends_with("probe_new_file.txt"),
            "resolve_new relative"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn watcher_can_watch_project() {
        let dir = std::env::temp_dir().join(format!("aide-watch-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let mut watcher = notify::recommended_watcher(|_| {}).unwrap();
        watcher
            .watch(&dir, notify::RecursiveMode::Recursive)
            .unwrap();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn nested_and_repeated_targets_collapse() {
        // Пути строим через Path::join, чтобы тест не зависел от разделителя ОС.
        let p = std::env::temp_dir().join("p");
        let v = vec![
            p.join("src").join("x.ts"),
            p.join("src"),
            p.join("a.txt"),
            p.join("a.txt"),
            p.join("srcx"),
        ];
        let out = drop_nested(v);
        assert_eq!(out, vec![p.join("a.txt"), p.join("src"), p.join("srcx")]);
    }

    #[test]
    fn shell_path_list_ends_with_two_zeros() {
        let w = double_null_list(&[PathBuf::from("C:\\a"), PathBuf::from("C:\\bб")]);
        let text: Vec<String> = w.split(|c| *c == 0).map(String::from_utf16_lossy).collect();
        assert_eq!(text, vec!["C:\\a", "C:\\bб", "", ""]);
        assert_eq!(&w[w.len() - 2..], &[0, 0]);
    }

    #[test]
    fn delete_targets_refuse_the_root_and_outsiders() {
        let dir = std::env::temp_dir().join(format!("aide-del-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("sub")).unwrap();
        fs::write(dir.join("a.txt"), "x").unwrap();
        fs::write(dir.join("sub").join("b.txt"), "x").unwrap();
        let root = crate::strip_verbatim(dir.canonicalize().unwrap());
        let s = |p: &Path| p.to_string_lossy().into_owned();
        assert!(delete_targets(&root, &[]).is_err());
        assert!(delete_targets(&root, &[s(&root)])
            .unwrap_err()
            .contains("корень"));
        assert!(delete_targets(&root, &[s(&root.join("missing"))]).is_err());
        assert!(delete_targets(&root, &[s(&std::env::temp_dir())]).is_err());
        let ok = delete_targets(
            &root,
            &[
                s(&root.join("sub")),
                s(&root.join("sub").join("b.txt")),
                "a.txt".into(),
            ],
        )
        .unwrap();
        assert_eq!(ok.len(), 2, "{ok:?}");
        let many: Vec<String> = (0..MAX_DELETE_ITEMS + 1).map(|i| format!("f{i}")).collect();
        assert!(delete_targets(&root, &many)
            .unwrap_err()
            .contains("Слишком много"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn replace_ranges_handle_case_and_word_bounds() {
        let text = "Todo: todo TODOs. todo is handled.";
        let sensitive = find_ranges(text, "todo", true, true);
        assert_eq!(sensitive.len(), 2, "{sensitive:?}");
        assert_eq!(&text[sensitive[0].0..sensitive[0].1], "todo");
        let insensitive = find_ranges(text, "Todo", false, true);
        assert_eq!(insensitive.len(), 3, "{insensitive:?}");
        let all = find_ranges(text, "todo", false, false);
        assert_eq!(all.len(), 4, "{all:?}");
        let done = apply_ranges(text, &all, "done");
        assert_eq!(done, "done: done dones. done is handled.");
    }

    #[test]
    fn replace_ranges_keep_unicode_chars_intact() {
        // 'İ' в нижнем регистре — два кода: поиск по одному коду не должен резать символ.
        let text = "İstanbul istanbul";
        assert!(find_ranges("İstanbul", "i", false, false).is_empty());
        assert_eq!(
            find_ranges(text, "i", false, false).len(),
            1,
            "обычная i находится"
        );
        let ru = "Привет, привет! Приветик";
        let hits = find_ranges(ru, "привет", false, true);
        assert_eq!(hits.len(), 2, "{hits:?}");
        assert_eq!(apply_ranges(ru, &hits, "пока"), "пока, пока! Приветик");
    }

    #[test]
    fn replace_in_root_previews_then_applies() {
        let dir = std::env::temp_dir().join(format!("aide-replace-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("src")).unwrap();
        fs::create_dir_all(dir.join("node_modules").join("dep")).unwrap();
        fs::write(dir.join("src/a.txt"), "old value, Old value, older").unwrap();
        fs::write(dir.join("src/b.txt"), "нет совпадений").unwrap();
        fs::write(dir.join("node_modules/dep/c.js"), "old value").unwrap();
        fs::write(dir.join("src/bin.dat"), [0xff, 0xfe, 0x00, 0x6f]).unwrap();
        let root = crate::strip_verbatim(dir.canonicalize().unwrap());

        let preview = replace_in_root(&root, "old", "new", false, true, false).unwrap();
        assert_eq!(
            (preview.files, preview.matches),
            (1, 2),
            "{}",
            preview.matches
        );
        assert!(!preview.applied);
        assert_eq!(
            fs::read_to_string(root.join("src/a.txt")).unwrap(),
            "old value, Old value, older",
            "предпросмотр не пишет на диск"
        );

        let applied = replace_in_root(&root, "old", "new", false, true, true).unwrap();
        assert!(applied.applied);
        assert_eq!((applied.files, applied.matches), (1, 2));
        assert!(applied.failed.is_empty());
        assert_eq!(
            fs::read_to_string(root.join("src/a.txt")).unwrap(),
            "new value, new value, older"
        );
        assert_eq!(
            fs::read_to_string(root.join("node_modules/dep/c.js")).unwrap(),
            "old value",
            "служебные папки пропускаются"
        );
        assert!(replace_in_root(&root, "  ", "x", false, false, true).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    /// Живая проверка корзины Windows на этом компьютере (запуск вручную: cargo test --lib fs_commands::tests::live_trash -- --ignored).
    /// Создаёт три временных объекта и отправляет их в корзину: после проверки там останутся несколько пустячных файлов.
    #[cfg(windows)]
    #[test]
    #[ignore]
    fn live_trash() {
        let dir = std::env::temp_dir().join(format!("aide-trash-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("folder")).unwrap();
        fs::write(dir.join("a.txt"), "aide test").unwrap();
        fs::write(dir.join("folder").join("b.txt"), "aide test").unwrap();
        fs::write(dir.join("с кириллицей.txt"), "aide test").unwrap();
        let targets = vec![
            dir.join("a.txt"),
            dir.join("folder"),
            dir.join("с кириллицей.txt"),
        ];
        trash(&targets).expect("корзина");
        for t in &targets {
            assert!(!t.exists(), "{t:?} остался на месте");
        }
        let _ = fs::remove_dir_all(&dir);
    }
}

/// Текущая ветка git открытого проекта (читаем `.git/HEAD`, процессы не запускаем).
#[tauri::command(async)]
pub fn git_branch(state: State<WorkspaceRoot>) -> Option<String> {
    let root = workspace_root(&state).ok()?;
    let mut git = root.join(".git");
    if git.is_file() {
        // рабочее дерево (worktree): файл `.git` содержит `gitdir: <путь>`
        let text = fs::read_to_string(&git).ok()?;
        let p = text.trim().strip_prefix("gitdir:")?.trim().to_string();
        git = if std::path::Path::new(&p).is_absolute() {
            PathBuf::from(p)
        } else {
            root.join(p)
        };
    }
    let head = fs::read_to_string(git.join("HEAD")).ok()?;
    let head = head.trim();
    Some(match head.strip_prefix("ref: refs/heads/") {
        Some(branch) => branch.chars().take(60).collect(),
        None => head.chars().take(8).collect(),
    })
}
