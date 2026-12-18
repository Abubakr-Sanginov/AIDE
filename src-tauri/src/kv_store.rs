//! Надёжное хранилище состояния приложения.
//!
//! Настройки, чаты и дизайны живут в `localStorage` окна, а оно привязано к адресу
//! и профилю WebView и может «потеряться» (другой запуск, сброс профиля). Поэтому
//! фронтенд дублирует свои ключи `aide.*` в один JSON-файл в каталоге конфигурации
//! приложения и восстанавливает их при старте.
//!
//! Безопасность: путь к файлу фиксирован, принимаются только ключи `aide.*`
//! из ограниченного набора символов, размеры значений и файла ограничены.

use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};

use tauri::{Manager, State};

const MAX_KEY_LEN: usize = 120;
const MAX_VALUE_BYTES: usize = 16 * 1024 * 1024;
const MAX_TOTAL_BYTES: usize = 64 * 1024 * 1024;

/// Сериализует доступ к файлу: чтение-изменение-запись должны быть атомарными.
#[derive(Default)]
pub struct KvLock(pub Mutex<()>);

/// Файл состояния — в ЛОКАЛЬНОМ каталоге данных, а не в roaming-профиле.
/// На сервере `%APPDATA%` часто переадресован в сетевую папку, и запись туда
/// вешала окно на секунды и минуты: команда шла на главном потоке WebView.
fn state_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .or_else(|_| app.path().app_config_dir())
        .map_err(|e| format!("Не удалось определить директорию данных: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("state.json"))
}

/// Прежнее место состояния (roaming-профиль): читаем один раз, чтобы не потерять настройки.
fn legacy_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|d| d.join("state.json"))
}

/// Атомарная запись: обрыв посреди записи не портит сохранённое.
/// Прежний файл остаётся рядом копией (`state.json.bak`): если после сбоя основной
/// файл пропадёт или повредится, настройки и чаты вернутся из неё.
fn write_all(path: &PathBuf, map: &BTreeMap<String, String>) -> Result<(), String> {
    let json = serde_json::to_string(map).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, json).map_err(|e| e.to_string())?;
    if path.exists() {
        let _ = fs::copy(path, backup_path(path));
    }
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

fn backup_path(path: &Path) -> PathBuf {
    path.with_extension("json.bak")
}

/// Переносит состояние из прежнего файла, если в новом месте его ещё нет.
fn migrate(app: &tauri::AppHandle, path: &PathBuf, map: &mut BTreeMap<String, String>) {
    // Новый файл существует, даже если пользователь удалил все ключи (`{}`):
    // в этом случае старый roaming-файл не должен воскрешать настройки при каждом запуске.
    if path.exists() || !map.is_empty() {
        return;
    }
    let Some(old) = legacy_path(app).filter(|p| p != path) else {
        return;
    };
    *map = read_all(&old);
    if map.is_empty() {
        return;
    }
    if write_all(path, map).is_ok() {
        // Убираем старый файл в сторону, чтобы он не вернулся, если новый потеряется или повредится.
        let _ = fs::rename(&old, old.with_extension("json.migrated"));
    }
}

fn valid_key(key: &str) -> bool {
    key.starts_with("aide.")
        && key.len() <= MAX_KEY_LEN
        && key
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

/// Читает файл. Повреждённый файл не затираем: откладываем его в сторону.
fn read_map(path: &PathBuf) -> Option<BTreeMap<String, String>> {
    let text = fs::read_to_string(path).ok()?;
    match serde_json::from_str::<BTreeMap<String, String>>(&text) {
        Ok(map) => Some(map),
        Err(_) => {
            let _ = fs::rename(path, path.with_extension("json.corrupt"));
            None
        }
    }
}

fn read_all(path: &PathBuf) -> BTreeMap<String, String> {
    read_map(path).unwrap_or_default()
}

/// Состояние приложения. Если основной файл пропал или повреждён, берётся последняя
/// удачная копия и возвращается на место — чтобы следующий запуск снова её видел.
fn load_state(path: &PathBuf) -> Option<BTreeMap<String, String>> {
    if let Some(map) = read_map(path) {
        return Some(map);
    }
    let bak = backup_path(path);
    let map = read_map(&bak)?;
    let _ = fs::copy(&bak, path);
    Some(map)
}

#[tauri::command(async)]
pub fn kv_load(
    app: tauri::AppHandle,
    lock: State<KvLock>,
) -> Result<BTreeMap<String, String>, String> {
    let _guard = lock.0.lock().map_err(|e| e.to_string())?;
    let path = state_path(&app)?;
    let mut map = load_state(&path).unwrap_or_default();
    migrate(&app, &path, &mut map);
    Ok(map)
}

/// `changes`: ключ → новое значение, либо `null` для удаления.
///
/// Команда обязана быть `async`: чтение и запись всего файла идут в пуле потоков.
/// Синхронный вариант выполнялся на главном потоке WebView и на медленном диске
/// (Windows Server, антивирус, переадресованный профиль) замораживал окно.
#[tauri::command(async)]
pub fn kv_save(
    app: tauri::AppHandle,
    lock: State<KvLock>,
    changes: BTreeMap<String, Option<String>>,
) -> Result<(), String> {
    let _guard = lock.0.lock().map_err(|e| e.to_string())?;
    let path = state_path(&app)?;
    let mut map = load_state(&path).unwrap_or_default();
    for (key, value) in changes {
        if !valid_key(&key) {
            continue;
        }
        match value {
            Some(v) if v.len() <= MAX_VALUE_BYTES => {
                map.insert(key, v);
            }
            Some(_) => {}
            None => {
                map.remove(&key);
            }
        }
    }
    let total: usize = map.iter().map(|(k, v)| k.len() + v.len()).sum();
    if total > MAX_TOTAL_BYTES {
        return Err("Состояние приложения слишком велико для сохранения".into());
    }
    write_all(&path, &map)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering};

    static N: AtomicU32 = AtomicU32::new(0);

    /// Отдельная папка на каждый тест: тесты идут параллельно.
    fn temp_state() -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "aide-kv-test-{}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir.join("state.json")
    }

    fn cleanup(path: &PathBuf) {
        if let Some(dir) = path.parent() {
            let _ = fs::remove_dir_all(dir);
        }
    }

    fn state(value: &str) -> BTreeMap<String, String> {
        BTreeMap::from([("aide.chats".to_string(), value.to_string())])
    }

    fn chats(map: &BTreeMap<String, String>) -> Option<&str> {
        map.get("aide.chats").map(String::as_str)
    }

    #[test]
    fn keeps_the_previous_state_as_a_backup() {
        let path = temp_state();
        write_all(&path, &state("one")).unwrap();
        assert!(
            !backup_path(&path).exists(),
            "первой записи нечего резервировать"
        );

        write_all(&path, &state("two")).unwrap();
        assert_eq!(chats(&read_map(&backup_path(&path)).unwrap()), Some("one"));
        assert_eq!(chats(&load_state(&path).unwrap()), Some("two"));
        cleanup(&path);
    }

    #[test]
    fn falls_back_to_the_backup_when_the_file_is_lost() {
        let path = temp_state();
        write_all(&path, &state("old")).unwrap();
        write_all(&path, &state("new")).unwrap();
        fs::remove_file(&path).unwrap();

        assert_eq!(chats(&load_state(&path).unwrap()), Some("old"));
        // Копия возвращена на место: следующий запуск читает обычный файл, а не резервную копию.
        assert!(path.exists());
        cleanup(&path);
    }

    #[test]
    fn recovers_from_a_corrupted_file() {
        let path = temp_state();
        write_all(&path, &state("old")).unwrap();
        write_all(&path, &state("new")).unwrap();
        fs::write(&path, "{not json").unwrap();

        assert_eq!(chats(&load_state(&path).unwrap()), Some("old"));
        assert!(
            path.with_extension("json.corrupt").exists(),
            "повреждённый файл отложен в сторону"
        );
        cleanup(&path);
    }

    #[test]
    fn a_fresh_install_has_no_state() {
        let path = temp_state();
        assert!(load_state(&path).is_none());
        cleanup(&path);
    }
}
