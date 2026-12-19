//! Unified-diff patches for the agent: parse, verify against the current file
//! contents, and apply all-or-nothing across files. Also generates unified
//! diffs for permission previews.

use std::fs;
use std::path::{Component, Path, PathBuf};

#[derive(Debug, Clone)]
pub struct Hunk {
    pub old_start: usize,
    /// (' ', '-', '+', text)
    pub lines: Vec<(char, String)>,
}

#[derive(Debug, Clone)]
pub struct FilePatch {
    pub old_path: Option<String>,
    pub new_path: Option<String>,
    pub hunks: Vec<Hunk>,
}

impl FilePatch {
    pub fn is_new(&self) -> bool {
        self.old_path.is_none()
    }
    pub fn is_delete(&self) -> bool {
        self.new_path.is_none()
    }
    /// Relative path inside the workspace this patch concerns.
    pub fn rel_path(&self) -> Option<&str> {
        self.new_path.as_deref().or(self.old_path.as_deref())
    }
}

fn parse_range(s: &str) -> Result<(usize, usize), String> {
    let mut it = s.split(',');
    let start: usize = it
        .next()
        .ok_or("пустой диапазон")?
        .trim()
        .parse()
        .map_err(|_| format!("плохой диапазон «{s}»"))?;
    let count: usize = match it.next() {
        Some(n) => n
            .trim()
            .parse()
            .map_err(|_| format!("плохой диапазон «{s}»"))?,
        None => 1,
    };
    Ok((start, count))
}

fn header_path(raw: &str) -> Option<String> {
    let raw = raw.trim();
    if raw == "/dev/null" {
        return None;
    }
    // "a/path" or "b/path"; timestamps after a tab are dropped.
    let first = raw.split('\t').next().unwrap_or(raw).trim();
    let stripped = first
        .strip_prefix("a/")
        .or_else(|| first.strip_prefix("b/"))
        .unwrap_or(first);
    Some(stripped.replace('\\', "/"))
}

/// Parses a unified diff (possibly several files). `\ No newline at end of file` lines are ignored.
pub fn parse_patch(diff: &str) -> Result<Vec<FilePatch>, String> {
    let mut patches: Vec<FilePatch> = Vec::new();
    let mut cur: Option<FilePatch> = None;
    let mut lines = diff.lines().peekable();
    while let Some(line) = lines.next() {
        if let Some(rest) = line.strip_prefix("diff --git ") {
            if let Some(prev) = cur.take() {
                patches.push(prev);
            }
            cur = Some(FilePatch {
                old_path: None,
                new_path: None,
                hunks: Vec::new(),
            });
            let parts: Vec<&str> = rest.split_whitespace().collect();
            if parts.len() >= 2 {
                if let Some(c) = cur.as_mut() {
                    c.old_path = header_path(parts[0]);
                    c.new_path = header_path(parts[1]);
                }
            }
            continue;
        }
        if let Some(rest) = line.strip_prefix("--- ") {
            if cur.is_none() || cur.as_ref().is_some_and(|c| !c.hunks.is_empty()) {
                if let Some(prev) = cur.take() {
                    patches.push(prev);
                }
                cur = Some(FilePatch {
                    old_path: None,
                    new_path: None,
                    hunks: Vec::new(),
                });
            }
            if let Some(c) = cur.as_mut() {
                c.old_path = header_path(rest);
            }
            continue;
        }
        if let Some(rest) = line.strip_prefix("+++ ") {
            let Some(c) = cur.as_mut() else {
                return Err("+++ без ---".into());
            };
            c.new_path = header_path(rest);
            continue;
        }
        if line.starts_with("@@") {
            let Some(c) = cur.as_mut() else {
                return Err("@@ без заголовков файла".into());
            };
            // @@ -a[,b] +c[,d] @@
            let body = line.trim_start_matches('@').trim();
            let mut old_start = 0usize;
            let mut old_count = 0usize;
            let mut new_count = 0usize;
            for part in body.split_whitespace() {
                if let Some(r) = part.strip_prefix('-') {
                    let (s, n) = parse_range(r)?;
                    old_start = s;
                    old_count = n;
                } else if let Some(r) = part.strip_prefix('+') {
                    let (_, n) = parse_range(r)?;
                    new_count = n;
                } else if part == "@@" {
                    break;
                }
            }
            let mut hunk = Hunk {
                old_start,
                lines: Vec::new(),
            };
            let mut need_old = old_count;
            let mut need_new = new_count;
            while need_old > 0 || need_new > 0 {
                let Some(l) = lines.next() else { break };
                if let Some(text) = l.strip_prefix('\\') {
                    let _ = text;
                    continue;
                }
                let (kind, text) = if let Some(t) = l.strip_prefix(' ') {
                    need_old = need_old.saturating_sub(1);
                    need_new = need_new.saturating_sub(1);
                    (' ', t.to_string())
                } else if let Some(t) = l.strip_prefix('-') {
                    need_old = need_old.saturating_sub(1);
                    ('-', t.to_string())
                } else if let Some(t) = l.strip_prefix('+') {
                    need_new = need_new.saturating_sub(1);
                    ('+', t.to_string())
                } else if l.is_empty() {
                    // A context line that lost its leading space to trimming.
                    need_old = need_old.saturating_sub(1);
                    need_new = need_new.saturating_sub(1);
                    (' ', String::new())
                } else {
                    return Err(format!("строка патча без префикса: «{l}»"));
                };
                hunk.lines.push((kind, text));
            }
            c.hunks.push(hunk);
            continue;
        }
        if line.starts_with("index ")
            || line.starts_with("new file")
            || line.starts_with("deleted file")
            || line.is_empty()
        {
            continue;
        }
        if cur.is_some() {
            return Err(format!(
                "неожиданная строка патча: «{l}»",
                l = line.chars().take(80).collect::<String>()
            ));
        }
    }
    if let Some(prev) = cur.take() {
        patches.push(prev);
    }
    let patches: Vec<FilePatch> = patches
        .into_iter()
        .filter(|p| !p.hunks.is_empty())
        .collect();
    if patches.is_empty() {
        return Err("В патче нет ни одного файла с ханками".into());
    }
    Ok(patches)
}

/// Оставляет в diff только выбранные пользователем ханки (сквозные номера с 0) и собирает
/// корректный унифицированный diff заново. Файлы, в которых не осталось ни одного ханка, отбрасываются.
/// Пустая строка в ответе — не выбран ни один кусок (применять нечего).
pub fn select_hunks(diff: &str, keep: &[u32]) -> Result<String, String> {
    let patches = parse_patch(diff)?;
    let mut out = String::new();
    let mut idx: u32 = 0;
    for p in &patches {
        // Сначала считаем номера всех ханков файла: нумерация сквозная по всему патчу.
        let mut kept: Vec<&Hunk> = Vec::new();
        for h in &p.hunks {
            if keep.contains(&idx) {
                kept.push(h);
            }
            idx += 1;
        }
        if kept.is_empty() {
            continue;
        }
        let old = match &p.old_path {
            Some(s) => format!("a/{s}"),
            None => "/dev/null".to_string(),
        };
        let new = match &p.new_path {
            Some(s) => format!("b/{s}"),
            None => "/dev/null".to_string(),
        };
        out.push_str(&format!("--- {old}\n+++ {new}\n"));
        for h in kept {
            let old_n = h.lines.iter().filter(|(k, _)| *k != '+').count();
            let new_n = h.lines.iter().filter(|(k, _)| *k != '-').count();
            // Начало в новом файле парсер не использует; пишем old_start, чтобы заголовок разбирался.
            out.push_str(&format!(
                "@@ -{},{} +{},{} @@\n",
                h.old_start, old_n, h.old_start, new_n
            ));
            for (k, t) in &h.lines {
                out.push(*k);
                out.push_str(t);
                out.push('\n');
            }
        }
    }
    Ok(out)
}

/// Applies one file's hunks to its current content (lines without trailing newline kept as-is).
pub fn apply_to_content(old: &str, patch: &FilePatch, label: &str) -> Result<String, String> {
    let trailing_nl = old.ends_with('\n');
    let mut old_lines: Vec<String> = if old.is_empty() {
        Vec::new()
    } else {
        old.lines().map(String::from).collect()
    };
    let mut out: Vec<String> = Vec::new();
    let mut cursor = 0usize; // next unconsumed old line
    for (hi, hunk) in patch.hunks.iter().enumerate() {
        let expected = hunk.old_start.saturating_sub(1);
        let want: Vec<&str> = hunk
            .lines
            .iter()
            .filter(|(k, _)| *k != '+')
            .map(|(_, t)| t.as_str())
            .collect();
        // Find the expected position, allowing a modest drift like `git apply`.
        let lo = expected.saturating_sub(50).max(cursor);
        let hi_bound = (expected + 50).min(old_lines.len().saturating_sub(want.len()).max(lo));
        let mut found: Option<usize> = None;
        let mut at = lo;
        while at <= hi_bound {
            if old_lines[at..at + want.len()] == want[..] {
                found = Some(at);
                break;
            }
            at += 1;
        }
        let Some(at) = found else {
            return Err(format!("{label}: ханк {} не совпал с текущим содержимым файла (контекст изменён) — перечитайте файл и поправьте патч", hi + 1));
        };
        out.extend(old_lines[cursor..at].iter().cloned());
        cursor = at;
        for (kind, text) in &hunk.lines {
            match kind {
                ' ' => {
                    out.push(text.clone());
                    cursor += 1;
                }
                '-' => {
                    cursor += 1;
                }
                '+' => out.push(text.clone()),
                _ => {}
            }
        }
    }
    out.extend(old_lines[cursor..].iter().cloned());
    let mut result = out.join("\n");
    if (trailing_nl || patch.is_new()) && !result.is_empty() && !result.ends_with('\n') {
        result.push('\n');
    }
    let _ = &mut old_lines;
    Ok(result)
}

fn safe_rel(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let p = Path::new(rel);
    if p.is_absolute() {
        return Err(format!("путь патча должен быть относительным: {rel}"));
    }
    for c in p.components() {
        match c {
            Component::Normal(_) | Component::CurDir => {}
            _ => return Err(format!("путь патча выходит за рабочую область: {rel}")),
        }
    }
    Ok(root.join(p))
}

/// Applies a whole patch: computes every file first, then writes — all or nothing.
pub fn apply_patch(root: &Path, diff: &str) -> Result<Vec<String>, String> {
    let patches = parse_patch(diff)?;
    enum Write {
        Put(PathBuf, String, String),
        Remove(PathBuf, String),
    }
    let mut writes: Vec<Write> = Vec::new();
    for patch in &patches {
        let Some(rel) = patch.rel_path().map(String::from) else {
            return Err("у патча нет пути файла".into());
        };
        if crate::secret_guard::is_secret_path(&rel) {
            return Err(format!("патч затрагивает файл, похожий на секреты: {rel}"));
        }
        let target = safe_rel(root, &rel)?;
        if patch.is_new() {
            if target.exists() {
                return Err(format!("{rel}: файл уже существует, патч его не создаст"));
            }
            let content = apply_to_content("", patch, &rel)?;
            writes.push(Write::Put(target, content, rel));
        } else if patch.is_delete() {
            if !target.is_file() {
                return Err(format!("{rel}: файл не найден"));
            }
            let old = fs::read_to_string(&target).map_err(|e| format!("{rel}: {e}"))?;
            let result = apply_to_content(&old, patch, &rel)?;
            if !result.trim().is_empty() {
                return Err(format!("{rel}: патч на удаление оставляет содержимое"));
            }
            writes.push(Write::Remove(target, rel));
        } else {
            if !target.is_file() {
                return Err(format!("{rel}: файл не найден"));
            }
            let old = fs::read_to_string(&target).map_err(|e| format!("{rel}: {e}"))?;
            let content = apply_to_content(&old, patch, &rel)?;
            writes.push(Write::Put(target, content, rel));
        }
    }
    let root_canon = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
    let mut done = Vec::new();
    for w in &writes {
        match w {
            Write::Put(path, content, rel) => {
                if let Some(parent) = path.parent() {
                    fs::create_dir_all(parent).map_err(|e| format!("{rel}: {e}"))?;
                    let pc = parent.canonicalize().map_err(|e| e.to_string())?;
                    if !pc.starts_with(&root_canon) {
                        return Err(format!("{rel}: путь выходит за рабочую область"));
                    }
                }
                fs::write(path, content).map_err(|e| format!("{rel}: {e}"))?;
                done.push(rel.clone());
            }
            Write::Remove(path, rel) => {
                fs::remove_file(path).map_err(|e| format!("{rel}: {e}"))?;
                done.push(rel.clone());
            }
        }
    }
    Ok(done)
}

/* ── Diff generation (permission previews) ─────────────────── */

enum Op {
    Same(String),
    Del(String),
    Add(String),
}

fn diff_ops(old: &[String], new_: &[String]) -> Vec<Op> {
    // LCS over lines; inputs are capped by the caller.
    let (n, m) = (old.len(), new_.len());
    let mut dp = vec![vec![0u32; m + 1]; n + 1];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            dp[i][j] = if old[i] == new_[j] {
                dp[i + 1][j + 1] + 1
            } else {
                dp[i + 1][j].max(dp[i][j + 1])
            };
        }
    }
    let mut ops = Vec::new();
    let (mut i, mut j) = (0usize, 0usize);
    while i < n && j < m {
        if old[i] == new_[j] {
            ops.push(Op::Same(old[i].clone()));
            i += 1;
            j += 1;
        } else if dp[i + 1][j] >= dp[i][j + 1] {
            ops.push(Op::Del(old[i].clone()));
            i += 1;
        } else {
            ops.push(Op::Add(new_[j].clone()));
            j += 1;
        }
    }
    while i < n {
        ops.push(Op::Del(old[i].clone()));
        i += 1;
    }
    while j < m {
        ops.push(Op::Add(new_[j].clone()));
        j += 1;
    }
    ops
}

/// Unified diff with 3 lines of context. `path` goes to the ---/+++ headers.
pub fn unified_diff(old: &str, new_: &str, path: &str) -> String {
    let a: Vec<String> = old.lines().map(String::from).collect();
    let b: Vec<String> = new_.lines().map(String::from).collect();
    if a.len() > 800 || b.len() > 800 {
        // Too big for LCS: one whole-file hunk.
        let mut s = format!(
            "--- a/{path}\n+++ b/{path}\n@@ -1,{} +1,{} @@\n",
            a.len(),
            b.len()
        );
        for l in &a {
            s.push_str(&format!("-{l}\n"));
        }
        for l in &b {
            s.push_str(&format!("+{l}\n"));
        }
        return s;
    }
    let ops = diff_ops(&a, &b);
    const CTX: usize = 3;
    let mut out = format!("--- a/{path}\n+++ b/{path}\n");
    // Positions in old/new for every op index.
    let mut old_pos = vec![0usize; ops.len() + 1];
    let mut new_pos = vec![0usize; ops.len() + 1];
    for (i, op) in ops.iter().enumerate() {
        old_pos[i + 1] = old_pos[i] + matches!(op, Op::Same(_) | Op::Del(_)) as usize;
        new_pos[i + 1] = new_pos[i] + matches!(op, Op::Same(_) | Op::Add(_)) as usize;
    }
    let mut i = 0usize;
    while i < ops.len() {
        // Find the next change, then expand by CTX on both sides.
        let Some(change) = ops[i..]
            .iter()
            .position(|op| !matches!(op, Op::Same(_)))
            .map(|p| p + i)
        else {
            break;
        };
        let start = change.saturating_sub(CTX);
        let mut end = ops.len();
        let mut j = change;
        while j < ops.len() {
            if matches!(ops[j], Op::Same(_)) {
                let mut run = 0;
                while j + run < ops.len() && matches!(ops[j + run], Op::Same(_)) {
                    run += 1;
                }
                if run > CTX * 2 {
                    end = j + CTX;
                    break;
                }
                j += run;
            } else {
                j += 1;
            }
        }
        let old_count = (start..end)
            .filter(|&k| matches!(ops[k], Op::Same(_) | Op::Del(_)))
            .count();
        let new_count = (start..end)
            .filter(|&k| matches!(ops[k], Op::Same(_) | Op::Add(_)))
            .count();
        out.push_str(&format!(
            "@@ -{},{} +{},{} @@\n",
            old_pos[start] + 1,
            old_count,
            new_pos[start] + 1,
            new_count
        ));
        for op in &ops[start..end] {
            match op {
                Op::Same(l) => out.push_str(&format!(" {l}\n")),
                Op::Del(l) => out.push_str(&format!("-{l}\n")),
                Op::Add(l) => out.push_str(&format!("+{l}\n")),
            }
        }
        i = end;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn patch_of(diff: &str) -> FilePatch {
        parse_patch(diff).unwrap().into_iter().next().unwrap()
    }

    #[test]
    fn applies_context_change() {
        let diff = "--- a/src/a.rs\n+++ b/src/a.rs\n@@ -1,3 +1,3 @@\n fn main() {\n-    old();\n+    new();\n }\n";
        let out =
            apply_to_content("fn main() {\n    old();\n}\n", &patch_of(diff), "a.rs").unwrap();
        assert_eq!(out, "fn main() {\n    new();\n}\n");
    }

    #[test]
    fn drifted_context_still_found() {
        let diff = "--- a/a.txt\n+++ b/a.txt\n@@ -1,2 +1,2 @@\n-two\n+TWO\n three\n";
        let out = apply_to_content("one\nextra\ntwo\nthree\n", &patch_of(diff), "a").unwrap();
        assert_eq!(out, "one\nextra\nTWO\nthree\n");
    }

    #[test]
    fn context_mismatch_is_an_error() {
        let diff = "--- a/a.txt\n+++ b/a.txt\n@@ -1,2 +1,2 @@\n-two\n+TWO\n three\n";
        assert!(apply_to_content("one\ntwoX\nthree\n", &patch_of(diff), "a").is_err());
    }

    #[test]
    fn generated_diff_roundtrips() {
        let old = "a\nb\nc\nd\ne\nf\ng\n";
        let new_ = "a\nB\nc\nd\ne\nF\ng\n";
        let diff = unified_diff(old, new_, "x.txt");
        let out = apply_to_content(old, &patch_of(&diff), "x").unwrap();
        assert_eq!(out, new_);
    }

    #[test]
    fn new_file_and_delete_headers() {
        let diff = "--- /dev/null\n+++ b/new.txt\n@@ -0,0 +1,1 @@\n+hello\n";
        let p = patch_of(diff);
        assert!(p.is_new());
        assert_eq!(apply_to_content("", &p, "new").unwrap(), "hello\n");
        let del = "--- a/old.txt\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-hello\n";
        let p = patch_of(del);
        assert!(p.is_delete());
    }

    #[test]
    fn apply_patch_rejects_secret_files_and_traversal() {
        let dir = std::env::temp_dir().join(format!("aide-patch-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let env_diff = "--- a/.env\n+++ b/.env\n@@ -1,1 +1,1 @@\n-OLD=1\n+OLD=2\n";
        fs::write(dir.join(".env"), "OLD=1\n").unwrap();
        assert!(apply_patch(&dir, env_diff).is_err());
        let trav = "--- a/../evil.txt\n+++ b/../evil.txt\n@@ -1,1 +1,1 @@\n-x\n+y\n";
        assert!(apply_patch(&dir, trav).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn select_hunks_keeps_only_chosen_ones() {
        let old = "a\nb\nc\nd\ne\nf\ng\nh\ni\nj\nk\nl\n";
        let new_ = "a\nB\nc\nd\ne\nf\ng\nh\ni\nj\nK\nl\n";
        let diff = unified_diff(old, new_, "x.txt");
        assert_eq!(parse_patch(&diff).unwrap()[0].hunks.len(), 2);
        let only_first = select_hunks(&diff, &[0]).unwrap();
        let out = apply_to_content(old, &patch_of(&only_first), "x").unwrap();
        assert_eq!(out, "a\nB\nc\nd\ne\nf\ng\nh\ni\nj\nk\nl\n");
        let only_second = select_hunks(&diff, &[1]).unwrap();
        let out2 = apply_to_content(old, &patch_of(&only_second), "x").unwrap();
        assert_eq!(out2, "a\nb\nc\nd\ne\nf\ng\nh\ni\nj\nK\nl\n");
        assert_eq!(select_hunks(&diff, &[]).unwrap(), "");
    }

    #[test]
    fn select_hunks_indexes_across_files() {
        let both = format!(
            "{}{}",
            unified_diff("x\n", "X\n", "a.txt"),
            unified_diff("y\n", "Y\n", "b.txt")
        );
        assert_eq!(parse_patch(&both).unwrap()[0].hunks.len(), 1);
        assert_eq!(parse_patch(&both).unwrap()[1].hunks.len(), 1);
        let only_b = select_hunks(&both, &[1]).unwrap();
        assert!(!only_b.contains("a/a.txt") && only_b.contains("b/b.txt"));
    }
}
