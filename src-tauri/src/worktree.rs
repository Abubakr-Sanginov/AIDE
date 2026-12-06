//! Изолированные подсессии: отдельная рабочая копия проекта (git worktree) на своей ветке `aide/sub-…`.
//! Помощник правит файлы там, поэтому два помощника не мешают друг другу и открытому проекту. Ветка остаётся
//! после работы: просмотреть и влить её решает человек (`git merge aide/sub-…`), рабочая копия лежит в папке
//! данных AIDE и удаляется командой `git worktree remove`.

use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Serialize;
use tauri::{AppHandle, Manager};

fn base(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("worktrees"))
}

/// Рабочая копия подсессии: путь обязан лежать внутри папки worktrees AIDE (имя приходит от интерфейса).
pub(crate) fn resolve_dir(app: &AppHandle, dir: &str) -> Result<PathBuf, String> {
    let base = base(app)?.canonicalize().map_err(|_| "Рабочих копий подсессий нет".to_string())?;
    let path = PathBuf::from(dir).canonicalize().map_err(|_| "Рабочая копия не найдена".to_string())?;
    let (base, path) = (crate::strip_verbatim(base), crate::strip_verbatim(path));
    if path.parent() == Some(base.as_path()) && path.is_dir() {
        Ok(path)
    } else {
        Err("Рабочая копия вне папки AIDE".into())
    }
}

pub(crate) fn valid_id(id: &str) -> bool {
    (4..=16).contains(&id.len()) && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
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
        Err(String::from_utf8_lossy(&out.stderr).trim().chars().take(300).collect())
    }
}

#[derive(Serialize)]
pub struct Worktree {
    pub path: String,
    pub branch: String,
}

/// Создаёт копию текущего коммита на новой ветке. Несохранённые правки открытого проекта в неё не попадают.
#[tauri::command(async)]
pub fn worktree_create(app: AppHandle, id: String) -> Result<Worktree, String> {
    if !valid_id(&id) {
        return Err("Некорректный номер подсессии".into());
    }
    let root = crate::fs_commands::workspace_root(&app.state::<crate::WorkspaceRoot>())?;
    git(&root, &["rev-parse", "--verify", "HEAD"]).map_err(|_| "Для изолированной работы нужен git-репозиторий хотя бы с одним коммитом".to_string())?;
    let dir = base(&app)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(&id);
    let branch = format!("aide/sub-{id}");
    git(&root, &["worktree", "add", "-b", &branch, &path.to_string_lossy(), "HEAD"])?;
    Ok(Worktree { path: crate::strip_verbatim(path.canonicalize().map_err(|e| e.to_string())?).to_string_lossy().to_string(), branch })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_short_lowercase_words() {
        assert!(valid_id("a1b2c3d4"));
        for bad in ["", "abc", "A1B2C3D4", "../x/y/z", "a b c d e", &"a".repeat(17)] {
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
        git(&repo, &["worktree", "add", "-b", "aide/sub-test", &copy.to_string_lossy(), "HEAD"]).unwrap();
        std::fs::write(copy.join("a.txt"), "two").unwrap();
        assert_eq!(std::fs::read_to_string(repo.join("a.txt")).unwrap(), "one", "the open project is untouched");
        assert_eq!(git(&copy, &["rev-parse", "--abbrev-ref", "HEAD"]).unwrap(), "aide/sub-test");
        let _ = git(&repo, &["worktree", "remove", "--force", &copy.to_string_lossy()]);
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
