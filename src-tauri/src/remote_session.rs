//! Удалённый рабочий стол (RDP) и серверная Windows: там аппаратная отрисовка окна может
//! намертво подвешивать приложение, поэтому в такой сессии WebView2 запускается с
//! программной отрисовкой (процессором).

const VAR: &str = "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS";
const SOFTWARE: &str = "--disable-gpu";

/// Явный выбор человека важнее догадок: `AIDE_SOFTWARE_RENDER=1` — только процессор,
/// `AIDE_GPU=1` — только видеокарта.
fn forced() -> Option<bool> {
    let on = |name: &str| {
        std::env::var(name)
            .map(|v| !v.trim().is_empty() && v.trim() != "0")
            .unwrap_or(false)
    };
    if on("AIDE_SOFTWARE_RENDER") {
        return Some(true);
    }
    if on("AIDE_GPU") {
        return Some(false);
    }
    None
}

/// Что записать в переменную: программная отрисовка нужна в RDP и на серверной Windows
/// (у неё, как правило, нет своей видеокарты), и только если человек не задал свои параметры.
fn webview_args(
    remote: bool,
    server: bool,
    forced: Option<bool>,
    already: Option<&str>,
) -> Option<&'static str> {
    let software = forced.unwrap_or(remote || server);
    let free = already.map_or(true, |v| v.trim().is_empty());
    (software && free).then_some(SOFTWARE)
}

/// Вызывается до создания окна.
pub fn prepare_webview() {
    #[cfg(windows)]
    {
        use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_REMOTESESSION};
        let remote = unsafe { GetSystemMetrics(SM_REMOTESESSION) } != 0;
        let server = is_server();
        let args = webview_args(remote, server, forced(), std::env::var(VAR).ok().as_deref());
        let name = product_name().unwrap_or_default();
        crate::startup_log::event(&format!(
            "отрисовка: {}, rdp={remote}, server={server}, система={name}",
            if args.is_some() {
                "процессор"
            } else {
                "по умолчанию"
            }
        ));
        if let Some(args) = args {
            std::env::set_var(VAR, args);
        }
    }
}

/// Windows Server выдаёт себя строкой ProductName в реестре: «Windows Server 2019 Standard».
#[cfg(windows)]
fn is_server() -> bool {
    product_name()
        .map(|n| n.contains("Server"))
        .unwrap_or(false)
}

#[cfg(windows)]
fn product_name() -> Option<String> {
    use windows::core::w;
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ};

    let mut buf = [0u16; 128];
    let mut size = std::mem::size_of_val(&buf) as u32;
    let status = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            w!("SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion"),
            w!("ProductName"),
            RRF_RT_REG_SZ,
            None,
            Some(buf.as_mut_ptr().cast()),
            Some(&mut size),
        )
    };
    if status.0 != 0 {
        return None;
    }
    let len = (size as usize / 2).saturating_sub(1).min(buf.len());
    Some(String::from_utf16_lossy(&buf[..len]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn graphics_card_is_off_in_remote_and_server_sessions_without_own_settings() {
        assert_eq!(webview_args(true, false, None, None), Some(SOFTWARE));
        assert_eq!(webview_args(false, true, None, None), Some(SOFTWARE));
        assert_eq!(webview_args(true, true, None, Some("  ")), Some(SOFTWARE));
        assert_eq!(
            webview_args(true, false, None, Some("--remote-debugging-port=9333")),
            None
        );
        assert_eq!(webview_args(false, false, None, None), None);
    }

    #[test]
    fn explicit_choice_beats_detection() {
        assert_eq!(webview_args(false, false, Some(true), None), Some(SOFTWARE));
        assert_eq!(webview_args(true, true, Some(false), None), None);
    }
}
