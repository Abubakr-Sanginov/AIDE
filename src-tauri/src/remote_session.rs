//! Удалённый рабочий стол (RDP, серверы без видеокарты): там отрисовка окна через видеокарту может намертво
//! подвешивать приложение, поэтому в такой сессии WebView2 запускается с программной отрисовкой.

const VAR: &str = "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS";

/// Что записать в переменную: только в удалённой сессии и только если человек не задал свои параметры.
fn webview_args(remote: bool, already: Option<&str>) -> Option<&'static str> {
    (remote && already.map_or(true, |v| v.trim().is_empty())).then_some("--disable-gpu")
}

/// Вызывается до создания окна.
pub fn prepare_webview() {
    #[cfg(windows)]
    {
        use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_REMOTESESSION};
        let remote = unsafe { GetSystemMetrics(SM_REMOTESESSION) } != 0;
        if let Some(args) = webview_args(remote, std::env::var(VAR).ok().as_deref()) {
            std::env::set_var(VAR, args);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn graphics_card_is_off_only_in_a_remote_session_without_own_settings() {
        assert_eq!(webview_args(true, None), Some("--disable-gpu"));
        assert_eq!(webview_args(true, Some("  ")), Some("--disable-gpu"));
        assert_eq!(webview_args(true, Some("--remote-debugging-port=9333")), None);
        assert_eq!(webview_args(false, None), None);
    }
}
