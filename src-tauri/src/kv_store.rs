//! Надёжное хранилище состояния приложения.
//!
//! Настройки, чаты и дизайны живут в `localStorage` окна, а оно привязано к адресу
//! и профилю WebView и может «потеряться» (другой запуск, сброс профиля). Поэтому
//! фронтенд дублирует свои ключи `aide.*` в один JSON-файл в каталоге конфигурации
//! приложения и восстанавливает их при старте.
//!
//! Безопасность: путь к файлу фиксирован, принимаются только ключи `aide.*`
//! из ограниченного набора символов, размеры значений и файла ограничены.

use std::{collections::BTreeMap, fs, path::PathBuf, sync::Mutex};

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
    app.path().app_config_dir().ok().map(|d| d.join("state.json"))
}

/// Атомарная запись: обрыв посреди записи не портит сохранённое.
fn write_all(path: &PathBuf, map: &BTreeMap<String, String>) -> Result<(), String> {
    let json = serde_json::to_string(map).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, json).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| e.to_string())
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
fn read_all(path: &PathBuf) -> BTreeMap<String, String> {
    let Ok(text) = fs::read_to_string(path) else {
        return BTreeMap::new();
    };
    match serde_json::from_str::<BTreeMap<String, String>>(&text) {
        Ok(map) => map,
        Err(_) => {
            let _ = fs::rename(path, path.with_extension("json.corrupt"));
            BTreeMap::new()
        }
    }
}

#[tauri::command(async)]
pub fn kv_load(app: tauri::AppHandle, lock: State<KvLock>) -> Result<BTreeMap<String, String>, String> {
    let _guard = lock.0.lock().map_err(|e| e.to_string())?;
    let path = state_path(&app)?;
    let mut map = read_all(&path);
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
    let mut map = read_all(&path);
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
