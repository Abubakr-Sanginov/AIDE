//! Изолированные подсессии: отдельная рабочая копия проекта (git worktree) на своей ветке `aide/sub-…`.
//! Помощник правит файлы там, поэтому два помощника не мешают друг другу и открытому проекту. Ветка остаётся
//! после работы: просмотреть и влить её решает человек (`git merge aide/sub-…`), рабочая копия лежит в папке
//! данных AIDE и удаляется командой `git worktree remove`.

use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Serialize;
use tauri::{AppHandle, Manager};

fn base(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("worktrees"))
}

/// Рабочая копия подсессии: путь обязан лежать внутри папки worktrees AIDE (имя приходит от интерфейса).
pub(crate) fn resolve_dir(app: &AppHandle, dir: &str) -> Result<PathBuf, String> {
    let base = base(app)?
        .canonicalize()
        .map_err(|_| "Рабочих копий подсессий нет".to_string())?;
    let path = PathBuf::from(dir)
        .canonicalize()
        .map_err(|_| "Рабочая копия не найдена".to_string())?;
    let (base, path) = (crate::strip_verbatim(base), crate::strip_verbatim(path));
    if path.parent() == Some(base.as_path()) && path.is_dir() {
        Ok(path)
    } else {
        Err("Рабочая копия вне папки AIDE".into())
    }
}

pub(crate) fn valid_id(id: &str) -> bool {
    (4..=16).contains(&id.len())
        && id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
}

fn git(root: &Path, args: &[&str]) -> Result<String, String> {
    let mut cmd = Command::new("git");
    cmd.arg("-C").arg(root).args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let out = cmd.output().map_err(|_| "git не найден".to_string())?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    } else {
        Err(String::from_utf8_lossy(&out.stderr)
            .trim()
            .chars()
            .take(300)
            .collect())
    }
}

#[derive(Serialize)]
pub struct Worktree {
    pub path: String,
    pub branch: String,
}

#[derive(Serialize)]
pub struct WorktreeCommit {
    /// Был ли создан коммит (false — в копии нечего было коммитить).
    pub committed: bool,
    pub hash: String,
    /// Сколько файлов попало в коммит.
    pub files: u64,
}

#[derive(Serialize)]
pub struct WorktreeItem {
    /// Имя папки внутри worktrees AIDE (для показа).
    pub dir: String,
    /// Полный путь рабочей копии — он же ключ для удаления.
    pub path: String,
    pub branch: String,
    /// В копии есть несохранённые правки (git status не пуст).
    pub dirty: bool,
}

/// Рабочие копии в папке worktrees. Обычные папки и битые копии пропускаются:
/// признак worktree — файл `.git` (а не каталог) внутри.
fn list_in(base: &Path) -> Vec<WorktreeItem> {
    let Ok(entries) = std::fs::read_dir(base) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for e in entries.flatten() {
        let path = e.path();
        if !path.is_dir() || !path.join(".git").is_file() {
            continue;
        }
        let Ok(branch) = git(&path, &["rev-parse", "--abbrev-ref", "HEAD"]) else {
            continue;
        };
        let Ok(status) = git(&path, &["status", "--porcelain"]) else {
            continue;
        };
        out.push(WorktreeItem {
            dir: e.file_name().to_string_lossy().to_string(),
            path: crate::strip_verbatim(path.canonicalize().unwrap_or(path))
                .to_string_lossy()
                .to_string(),
            branch,
            dirty: !status.is_empty(),
        });
    }
    out.sort_by(|a, b| a.dir.cmp(&b.dir));
    out
}

/// Коммитит все изменения рабочей копии в её ветку: тогда работу помощника можно посмотреть
/// и влить (`git merge aide/sub-…`), а не искать в незакоммиченной папке.
fn commit_in(dir: &Path, message: &str) -> Result<WorktreeCommit, String> {
    let status = git(dir, &["status", "--porcelain"])?;
    if status.is_empty() {
        return Ok(WorktreeCommit {
            committed: false,
            hash: String::new(),
            files: 0,
        });
    }
    let files = status.lines().count() as u64;
    git(dir, &["add", "-A"])?;
    let commit = |args: &[&str]| git(dir, args);
    if commit(&["commit", "-q", "-m", message]).is_err() {
        // В рабочей копии может не быть настроенного автора (git config user.name/email):
        // коммитим от имени AIDE, только если обычный коммит не прошёл.
        commit(&[
            "-c",
            "user.name=AIDE",
            "-c",
            "user.email=aide@localhost",
            "commit",
            "-q",
            "-m",
            message,
        ])
        .map_err(|e| format!("Не удалось закоммитить изменения: {e}"))?;
    }
    let hash = git(dir, &["rev-parse", "--short", "HEAD"])?;
    Ok(WorktreeCommit {
        committed: true,
        hash,
        files,
    })
}

/// Коммит изменений рабочей копии подсессии в её ветку. Сообщение приходит с клиента:
/// обрезаем длину, убираем управляющие символы, подставляем разумное по умолчанию.
#[tauri::command(async)]
pub fn worktree_commit(
    app: AppHandle,
    dir: String,
    message: String,
) -> Result<WorktreeCommit, String> {
    let path = resolve_dir(&app, &dir)?;
    let clean: String = message
        .chars()
        .filter(|c| !c.is_control())
        .take(200)
        .collect::<String>()
        .trim()
        .to_string();
    let msg = if clean.is_empty() {
        "aide: подсессия".to_string()
    } else {
        clean
    };
    commit_in(&path, &msg)
}

/// Удаляет рабочую копию из основного репозитория. Несохранённые правки теряются
/// только с явным подтверждением (`force`); ветка при удалении копии остаётся.
fn remove_from(root: &Path, dir: &Path, force: bool) -> Result<(), String> {
    if !force {
        let clean = git(dir, &["status", "--porcelain"])
            .map(|s| s.is_empty())
            .unwrap_or(false);
        if !clean {
            return Err("В рабочей копии есть несохранённые изменения".into());
        }
    }
    let mut args = vec!["worktree".to_string(), "remove".to_string()];
    if force {
        args.push("--force".into());
    }
    args.push(dir.to_string_lossy().to_string());
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    match git(root, &refs) {
        Ok(_) => Ok(()),
        Err(_) if force => {
            // Основной репозиторий мог смениться — папку убираем сами, записи чистим prune.
            std::fs::remove_dir_all(dir)
                .map_err(|_| "Не удалось удалить рабочую копию".to_string())?;
            let _ = git(root, &["worktree", "prune"]);
            Ok(())
        }
        Err(_) => Err("Не удалось удалить рабочую копию".into()),
    }
}

/// Список рабочих копий подсессий в папке данных AIDE.
#[tauri::command(async)]
pub fn worktree_list(app: AppHandle) -> Result<Vec<WorktreeItem>, String> {
    let Ok(base) = base(&app) else {
        return Ok(Vec::new());
    };
    Ok(list_in(&base))
}

/// Удаление рабочей копии подсессии. Путь обязан лежать внутри папки worktrees AIDE.
#[tauri::command(async)]
pub fn worktree_remove(app: AppHandle, dir: String, force: bool) -> Result<(), String> {
    let path = resolve_dir(&app, &dir)?;
    let root = crate::fs_commands::workspace_root(&app.state::<crate::WorkspaceRoot>())?;
    remove_from(&root, &path, force)
}

/// Создаёт копию текущего коммита на новой ветке. Несохранённые правки открытого проекта в неё не попадают.
#[tauri::command(async)]
pub fn worktree_create(app: AppHandle, id: String) -> Result<Worktree, String> {
    if !valid_id(&id) {
        return Err("Некорректный номер подсессии".into());
    }
    let root = crate::fs_commands::workspace_root(&app.state::<crate::WorkspaceRoot>())?;
    git(&root, &["rev-parse", "--verify", "HEAD"]).map_err(|_| {
        "Для изолированной работы нужен git-репозиторий хотя бы с одним коммитом".to_string()
    })?;
    let dir = base(&app)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(&id);
    let branch = format!("aide/sub-{id}");
    git(
        &root,
        &[
            "worktree",
            "add",
            "-b",
            &branch,
            &path.to_string_lossy(),
            "HEAD",
        ],
    )?;
    Ok(Worktree {
        path: crate::strip_verbatim(path.canonicalize().map_err(|e| e.to_string())?)
            .to_string_lossy()
            .to_string(),
        branch,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_short_lowercase_words() {
        assert!(valid_id("a1b2c3d4"));
        for bad in [
            "",
            "abc",
            "A1B2C3D4",
            "../x/y/z",
            "a b c d e",
            &"a".repeat(17),
        ] {
            assert!(!valid_id(bad), "{bad}");
        }
    }

    #[test]
    fn a_worktree_is_a_separate_branch_copy() {
        let tmp = std::env::temp_dir().join(format!("aide-wt-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(&tmp).unwrap();
        let repo = tmp.join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        if git(&repo, &["init", "-q"]).is_err() {
            return; // no git here
        }
        let _ = git(&repo, &["config", "user.email", "t@example.com"]);
        let _ = git(&repo, &["config", "user.name", "t"]);
        std::fs::write(repo.join("a.txt"), "one").unwrap();
        git(&repo, &["add", "."]).unwrap();
        git(&repo, &["commit", "-q", "-m", "first"]).unwrap();
        let copy = tmp.join("copy");
        git(
            &repo,
            &[
                "worktree",
                "add",
                "-b",
                "aide/sub-test",
                &copy.to_string_lossy(),
                "HEAD",
            ],
        )
        .unwrap();
        std::fs::write(copy.join("a.txt"), "two").unwrap();
        assert_eq!(
            std::fs::read_to_string(repo.join("a.txt")).unwrap(),
            "one",
            "the open project is untouched"
        );
        assert_eq!(
            git(&copy, &["rev-parse", "--abbrev-ref", "HEAD"]).unwrap(),
            "aide/sub-test"
        );
        let _ = git(
            &repo,
            &["worktree", "remove", "--force", &copy.to_string_lossy()],
        );
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn list_and_remove_respect_uncommitted_changes() {
        let tmp = std::env::temp_dir().join(format!("aide-wt-list-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(&tmp).unwrap();
        let repo = tmp.join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        if git(&repo, &["init", "-q"]).is_err() {
            return; // no git here
        }
        let _ = git(&repo, &["config", "user.email", "t@example.com"]);
        let _ = git(&repo, &["config", "user.name", "t"]);
        std::fs::write(repo.join("a.txt"), "one").unwrap();
        git(&repo, &["add", "."]).unwrap();
        git(&repo, &["commit", "-q", "-m", "first"]).unwrap();
        let copy = tmp.join("copy");
        git(
            &repo,
            &[
                "worktree",
                "add",
                "-b",
                "aide/sub-list",
                &copy.to_string_lossy(),
                "HEAD",
            ],
        )
        .unwrap();
        std::fs::write(copy.join("a.txt"), "two").unwrap();

        let items = list_in(&tmp);
        assert_eq!(items.len(), 1, "обычные папки (repo) в список не попадают");
        assert_eq!(items[0].branch, "aide/sub-list");
        assert!(items[0].dirty);
        assert!(
            remove_from(&repo, &copy, false).is_err(),
            "грязная копия без подтверждения не удаляется"
        );
        assert!(copy.is_dir());
        remove_from(&repo, &copy, true).unwrap();
        assert!(!copy.exists());
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn commit_in_puts_changes_on_the_branch() {
        let tmp = std::env::temp_dir().join(format!("aide-wt-commit-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(&tmp).unwrap();
        let repo = tmp.join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        if git(&repo, &["init", "-q"]).is_err() {
            return; // no git here
        }
        let _ = git(&repo, &["config", "user.email", "t@example.com"]);
        let _ = git(&repo, &["config", "user.name", "t"]);
        std::fs::write(repo.join("a.txt"), "one").unwrap();
        git(&repo, &["add", "."]).unwrap();
        git(&repo, &["commit", "-q", "-m", "first"]).unwrap();
        let copy = tmp.join("copy");
        git(
            &repo,
            &[
                "worktree",
                "add",
                "-b",
                "aide/sub-commit",
                &copy.to_string_lossy(),
                "HEAD",
            ],
        )
        .unwrap();

        let empty = commit_in(&copy, "aide: sub").unwrap();
        assert!(!empty.committed, "нечего коммитить — коммита нет");

        std::fs::write(copy.join("a.txt"), "two").unwrap();
        let done = commit_in(&copy, "aide: sub").unwrap();
        assert!(done.committed);
        assert!(!done.hash.is_empty());
        assert_eq!(done.files, 1);
        assert_eq!(
            git(&copy, &["log", "-1", "--pretty=%s"]).unwrap(),
            "aide: sub"
        );
        assert_eq!(
            git(&repo, &["rev-parse", "--abbrev-ref", "aide/sub-commit"]).unwrap(),
            "aide/sub-commit",
            "коммит лежит на ветке подсессии, а не в основном проекте"
        );
        assert_eq!(
            git(&repo, &["log", "-1", "--pretty=%s", "aide/sub-commit"]).unwrap(),
            "aide: sub"
        );
        assert!(
            !commit_in(&copy, "aide: sub").unwrap().committed,
            "повторный вызов не создаёт пустой коммит"
        );
        let _ = git(
            &repo,
            &["worktree", "remove", "--force", &copy.to_string_lossy()],
        );
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
