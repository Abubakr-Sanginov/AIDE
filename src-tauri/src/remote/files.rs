//! Чтение файлов проекта для удалённого экрана: только внутри открытого проекта, только текст, без файлов с секретами.

use std::path::Path;

use serde_json::{json, Value};

const MAX_ENTRIES: usize = 500;
const MAX_FILE_BYTES: u64 = 200 * 1024;
const MAX_OUTPUT_CHARS: usize = 20_000;
const HIDDEN_DIRS: [&str; 4] = [".git", "node_modules", "target", "dist"];

/// Файлы, которые обычно хранят секреты: их содержимое не отдаётся.
pub fn is_secret(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    n == ".env"
        || n.starts_with(".env.")
        || [".pem", ".key", ".pfx", ".p12", ".keystore", ".jks"]
            .iter()
            .any(|e| n.ends_with(e))
        || ["id_rsa", "id_ed25519", ".npmrc", ".pypirc", ".netrc"]
            .iter()
            .any(|p| n.starts_with(p))
        || n.contains("secret")
        || n.contains("credential")
}

pub fn clip(text: &str) -> String {
    text.chars().take(MAX_OUTPUT_CHARS).collect()
}

pub fn list(root: &Path, path: &str) -> Result<Value, String> {
    let dir = if path.is_empty() {
        root.to_path_buf()
    } else {
        crate::fs_commands::resolve_existing(root, path)?
    };
    if !dir.is_dir() {
        return Err("не папка".into());
    }
    let mut entries: Vec<(bool, String)> = std::fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            let is_dir = e.file_type().ok()?.is_dir();
            // Ссылки не разворачиваем: они могут вести за пределы проекта.
            (!e.file_type().ok()?.is_symlink() && !(is_dir && HIDDEN_DIRS.contains(&name.as_str())))
                .then_some((is_dir, name))
        })
        .collect();
    entries.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then(a.1.to_lowercase().cmp(&b.1.to_lowercase()))
    });
    entries.truncate(MAX_ENTRIES);
    Ok(json!(entries
        .into_iter()
        .map(|(dir, name)| json!({ "name": name, "dir": dir }))
        .collect::<Vec<_>>()))
}

pub fn read(root: &Path, path: &str) -> Result<String, &'static str> {
    let file = crate::fs_commands::resolve_existing(root, path).map_err(|_| "нет такого файла")?;
    let name = file
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    if is_secret(&name) {
        return Err("файл похож на хранилище секретов: не показывается");
    }
    let meta = std::fs::metadata(&file).map_err(|_| "нет такого файла")?;
    if !meta.is_file() {
        return Err("не файл");
    }
    if meta.len() > MAX_FILE_BYTES {
        return Err("файл больше 200 КБ");
    }
    let bytes = std::fs::read(&file).map_err(|_| "не читается")?;
    String::from_utf8(bytes).map_err(|_| "двоичный файл")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("aide-remote-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        crate::strip_verbatim(dir.canonicalize().unwrap())
    }

    #[test]
    fn secrets_are_recognised() {
        for name in [
            ".env",
            ".ENV.local",
            "server.pem",
            "id_rsa",
            "id_rsa.pub",
            "credentials.json",
            "my-secret.txt",
            ".npmrc",
        ] {
            assert!(is_secret(name), "{name}");
        }
        for name in ["main.rs", "environment.ts", "keys.ts", "README.md"] {
            assert!(!is_secret(name), "{name}");
        }
    }

    #[test]
    fn only_project_text_files_are_read() {
        let root = temp("read");
        std::fs::write(root.join("a.txt"), "hello").unwrap();
        std::fs::write(root.join(".env"), "KEY=1").unwrap();
        std::fs::write(root.join("bin.dat"), [0xff, 0xfe, 0x00]).unwrap();
        std::fs::write(root.join("big.txt"), vec![b'a'; 300 * 1024]).unwrap();
        std::fs::create_dir_all(root.join("node_modules")).unwrap();
        std::fs::create_dir_all(root.join("src")).unwrap();
        let outside = root
            .parent()
            .unwrap()
            .join(format!("aide-remote-outside-{}.txt", std::process::id()));
        std::fs::write(&outside, "private").unwrap();

        assert_eq!(read(&root, "a.txt").unwrap(), "hello");
        assert!(read(&root, ".env").is_err(), "secrets stay hidden");
        assert!(
            read(&root, "bin.dat").is_err()
                && read(&root, "big.txt").is_err()
                && read(&root, "src").is_err()
        );
        assert!(read(&root, "../outside.txt").is_err());
        assert!(
            read(&root, &outside.to_string_lossy()).is_err(),
            "an absolute path outside the project"
        );
        let names: Vec<String> = list(&root, "")
            .unwrap()
            .as_array()
            .unwrap()
            .iter()
            .map(|e| e["name"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(
            names.first().map(String::as_str),
            Some("src"),
            "folders first"
        );
        assert!(!names.contains(&"node_modules".to_string()));
        assert!(list(&root, "..").is_err());
        let _ = std::fs::remove_file(&outside);
        let _ = std::fs::remove_dir_all(&root);
    }
}
